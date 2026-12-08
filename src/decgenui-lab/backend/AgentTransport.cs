using System.Net;
using System.Net.Http.Headers;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using Azure.Core;
using DecGenUiLab.Core;

namespace DecGenUiLab;

public interface IAgentTransport
{
    string Mode { get; }
    Task<string?> CreateConversationAsync(CancellationToken cancellationToken);
    Task<AgentTurnResponse> SendAsync(
        AgentRequestEnvelope envelope,
        string? conversationId,
        bool attachConversation,
        CancellationToken cancellationToken);
    Task<AgentTurnResponse> SendStreamingAsync(
        AgentRequestEnvelope envelope,
        string? conversationId,
        bool attachConversation,
        Func<TurnProgressEvent, ValueTask> onProgress,
        CancellationToken cancellationToken) =>
        SendAsync(envelope, conversationId, attachConversation, cancellationToken);
}

internal sealed class AgentTransportOptions
{
    public string Mode { get; init; } = "LocalContainer";
    public string LocalEndpoint { get; init; } = "http://127.0.0.1:8088";
    public string ProjectEndpoint { get; init; } = "";
    public string AgentName { get; init; } = "decgenui-agent";
}

internal sealed class FoundryResponsesTransport : IAgentTransport
{
    private const string ApiVersion = "v1";
    private static readonly string[] FoundryScopes = ["https://ai.azure.com/.default"];

    private readonly HttpClient httpClient;
    private readonly TokenCredential? credential;
    private readonly AgentTransportOptions options;
    private readonly ILogger<FoundryResponsesTransport> logger;

    public FoundryResponsesTransport(
        HttpClient httpClient,
        TokenCredential? credential,
        AgentTransportOptions options,
        ILogger<FoundryResponsesTransport> logger)
    {
        this.httpClient = httpClient;
        this.credential = credential;
        this.options = options;
        this.logger = logger;
    }

    public string Mode => options.Mode;

    private bool IsFoundry => string.Equals(options.Mode, "Foundry", StringComparison.OrdinalIgnoreCase);

    private Uri ConversationsUri =>
        new($"{options.ProjectEndpoint.TrimEnd('/')}/agents/{Uri.EscapeDataString(options.AgentName)}/endpoint/protocols/openai/conversations?api-version={ApiVersion}");

    private Uri ResponsesUri => IsFoundry
        ? new($"{options.ProjectEndpoint.TrimEnd('/')}/agents/{Uri.EscapeDataString(options.AgentName)}/endpoint/protocols/openai/responses?api-version={ApiVersion}")
        : new($"{options.LocalEndpoint.TrimEnd('/')}/responses");

    public async Task<string?> CreateConversationAsync(CancellationToken cancellationToken)
    {
        if (!IsFoundry)
            return null;

        using var request = await BuildRequestAsync(ConversationsUri, "{}", cancellationToken);
        using var response = await httpClient.SendAsync(request, cancellationToken);
        var raw = await response.Content.ReadAsStringAsync(cancellationToken);
        if (!response.IsSuccessStatusCode)
        {
            logger.LogWarning("Foundry conversation creation failed HTTP {Status}: {Body}", (int)response.StatusCode, raw);
            throw new HttpRequestException($"Foundry conversation creation failed with HTTP {(int)response.StatusCode}.");
        }

        using var doc = JsonDocument.Parse(raw);
        if (doc.RootElement.TryGetProperty("id", out var idProp) && idProp.ValueKind == JsonValueKind.String)
            return idProp.GetString();

        throw new InvalidOperationException("Foundry did not return a conversation id.");
    }

    public async Task<AgentTurnResponse> SendAsync(
        AgentRequestEnvelope envelope,
        string? conversationId,
        bool attachConversation,
        CancellationToken cancellationToken)
    {
        var inputJson = JsonSerializer.Serialize(envelope, UiJson.Options);
        var activeConversation = IsFoundry && attachConversation ? conversationId : null;

        for (var attempt = 0; attempt < 2; attempt++)
        {
            var payload = new JsonObject
            {
                ["input"] = inputJson,
                ["stream"] = false
            };

            if (!string.IsNullOrWhiteSpace(activeConversation))
            {
                payload["conversation"] = activeConversation;
            }
            else
            {
                // Detached read or local invocation: do not append to conversation history.
                payload["store"] = false;
            }

            using var request = await BuildRequestAsync(ResponsesUri, payload.ToJsonString(UiJson.Options), cancellationToken);
            using var response = await httpClient.SendAsync(request, cancellationToken);
            var raw = await response.Content.ReadAsStringAsync(cancellationToken);

            if (!response.IsSuccessStatusCode)
            {
                if (IsFoundry && attachConversation && attempt == 0 && IsMissingConversation(response.StatusCode, raw))
                {
                    logger.LogInformation("Foundry conversation missing; creating a fresh conversation and retrying once.");
                    activeConversation = await CreateConversationAsync(cancellationToken);
                    envelope = envelope with { ConversationId = activeConversation };
                    inputJson = JsonSerializer.Serialize(envelope, UiJson.Options);
                    continue;
                }

                logger.LogWarning("Hosted agent request failed HTTP {Status}: {Body}", (int)response.StatusCode, raw);
                return new AgentTurnResponse(
                    "failed",
                    envelope.SessionId,
                    envelope.ExpectedRevision ?? 0,
                    Error: $"Hosted agent returned HTTP {(int)response.StatusCode}.");
            }

            var parsed = ExtractTurnResponse(raw, envelope.SessionId);
            return parsed with { ConversationId = parsed.ConversationId ?? activeConversation };
        }

        return new AgentTurnResponse("failed", envelope.SessionId, envelope.ExpectedRevision ?? 0, Error: "Hosted agent call failed.");
    }

    public async Task<AgentTurnResponse> SendStreamingAsync(
        AgentRequestEnvelope envelope,
        string? conversationId,
        bool attachConversation,
        Func<TurnProgressEvent, ValueTask> onProgress,
        CancellationToken cancellationToken)
    {
        var inputJson = JsonSerializer.Serialize(envelope, UiJson.Options);
        var activeConversation = IsFoundry && attachConversation ? conversationId : null;

        for (var attempt = 0; attempt < 2; attempt++)
        {
            var payload = new JsonObject
            {
                ["input"] = inputJson,
                ["stream"] = true
            };

            if (!string.IsNullOrWhiteSpace(activeConversation))
                payload["conversation"] = activeConversation;
            else
                payload["store"] = false;

            using var request = await BuildRequestAsync(ResponsesUri, payload.ToJsonString(UiJson.Options), cancellationToken);
            request.Headers.Accept.Add(new MediaTypeWithQualityHeaderValue("text/event-stream"));
            request.Headers.Accept.Add(new MediaTypeWithQualityHeaderValue("application/json"));

            using var response = await httpClient.SendAsync(request, HttpCompletionOption.ResponseHeadersRead, cancellationToken);
            if (!response.IsSuccessStatusCode)
            {
                var rawError = await response.Content.ReadAsStringAsync(cancellationToken);
                if (IsFoundry && attachConversation && attempt == 0 && IsMissingConversation(response.StatusCode, rawError))
                {
                    logger.LogInformation("Foundry conversation missing on stream; creating a fresh conversation and retrying once.");
                    activeConversation = await CreateConversationAsync(cancellationToken);
                    envelope = envelope with { ConversationId = activeConversation };
                    inputJson = JsonSerializer.Serialize(envelope, UiJson.Options);
                    continue;
                }

                logger.LogWarning("Hosted agent stream failed HTTP {Status}: {Body}", (int)response.StatusCode, rawError);
                return new AgentTurnResponse(
                    "failed",
                    envelope.SessionId,
                    envelope.ExpectedRevision ?? 0,
                    Error: $"Hosted agent returned HTTP {(int)response.StatusCode}.");
            }

            var mediaType = response.Content.Headers.ContentType?.MediaType ?? "";
            if (!mediaType.Equals("text/event-stream", StringComparison.OrdinalIgnoreCase))
            {
                var raw = await response.Content.ReadAsStringAsync(cancellationToken);
                var parsed = ExtractTurnResponse(raw, envelope.SessionId);
                return parsed with { ConversationId = parsed.ConversationId ?? activeConversation };
            }

            await using var stream = await response.Content.ReadAsStreamAsync(cancellationToken);
            using var reader = new StreamReader(stream, Encoding.UTF8);
            var deltaBuffer = new StringBuilder();
            AgentTurnResponse? finalResult = null;
            string? currentEvent = null;
            var dataLines = new List<string>();

            while (await reader.ReadLineAsync(cancellationToken) is { } line)
            {
                if (line.Length == 0)
                {
                    if (dataLines.Count > 0)
                    {
                        var data = string.Join("\n", dataLines).Trim();
                        dataLines.Clear();
                        finalResult = await ProcessSseFrameAsync(
                            currentEvent, data, deltaBuffer, finalResult, onProgress) ?? finalResult;
                    }
                    currentEvent = null;
                    continue;
                }

                if (line.StartsWith(':'))
                    continue;
                if (line.StartsWith("event:", StringComparison.Ordinal))
                    currentEvent = line[6..].Trim();
                else if (line.StartsWith("data:", StringComparison.Ordinal))
                    dataLines.Add(line[5..].TrimStart());
            }

            if (dataLines.Count > 0)
            {
                var data = string.Join("\n", dataLines).Trim();
                finalResult = await ProcessSseFrameAsync(currentEvent, data, deltaBuffer, finalResult, onProgress) ?? finalResult;
            }

            if (finalResult is null && deltaBuffer.Length > 0)
            {
                finalResult = await DrainLineBufferAsync(deltaBuffer, onProgress, flushTail: true);
            }

            return (finalResult ?? new AgentTurnResponse("failed", envelope.SessionId, envelope.ExpectedRevision ?? 0, Error: "Hosted agent stream ended without a final turn result."))
                with { ConversationId = finalResult?.ConversationId ?? activeConversation };
        }

        return new AgentTurnResponse("failed", envelope.SessionId, envelope.ExpectedRevision ?? 0, Error: "Hosted agent stream failed.");
    }

    private static async Task<AgentTurnResponse?> ProcessSseFrameAsync(
        string? eventName,
        string data,
        StringBuilder deltaBuffer,
        AgentTurnResponse? existingResult,
        Func<TurnProgressEvent, ValueTask> onProgress)
    {
        if (string.IsNullOrEmpty(data) || data == "[DONE]")
            return null;

        try
        {
            using var doc = JsonDocument.Parse(data);
            var root = doc.RootElement;
            var type = root.TryGetProperty("type", out var t) && t.ValueKind == JsonValueKind.String
                ? t.GetString()
                : eventName;

            if (type == "response.output_text.delta"
                && root.TryGetProperty("delta", out var deltaProp)
                && deltaProp.ValueKind == JsonValueKind.String)
            {
                deltaBuffer.Append(deltaProp.GetString());
                return await DrainLineBufferAsync(deltaBuffer, onProgress, flushTail: false);
            }

            if (existingResult is null && type == "response.output_text.done"
                && root.TryGetProperty("text", out var textProp)
                && textProp.ValueKind == JsonValueKind.String)
            {
                var text = textProp.GetString()!;
                return TryExtractFromText(text);
            }

            if (existingResult is null && type == "response.completed"
                && root.TryGetProperty("response", out var respProp))
            {
                return ExtractTurnResponse(respProp.GetRawText(), "");
            }

            if (type is "error" or "response.failed")
            {
                var msg = root.TryGetProperty("error", out var errEl) && errEl.TryGetProperty("message", out var m)
                    ? m.GetString()
                    : "Hosted agent stream reported an error.";
                return new AgentTurnResponse("failed", "", 0, Error: msg);
            }
        }
        catch (JsonException)
        {
            // Ignore malformed non-JSON comments/keepalives.
        }

        return null;
    }

    private static async Task<AgentTurnResponse?> DrainLineBufferAsync(
        StringBuilder buffer,
        Func<TurnProgressEvent, ValueTask> onProgress,
        bool flushTail)
    {
        AgentTurnResponse? result = null;
        while (true)
        {
            var text = buffer.ToString();
            var nl = text.IndexOf('\n');
            if (nl < 0)
            {
                if (!flushTail || string.IsNullOrWhiteSpace(text))
                    break;
                buffer.Clear();
                result = await HandleStreamLineAsync(text.Trim(), onProgress) ?? result;
                break;
            }

            var line = text[..nl].Trim();
            buffer.Remove(0, nl + 1);
            if (line.Length > 0)
                result = await HandleStreamLineAsync(line, onProgress) ?? result;
        }

        return result;
    }

    private static async Task<AgentTurnResponse?> HandleStreamLineAsync(
        string line,
        Func<TurnProgressEvent, ValueTask> onProgress)
    {
        try
        {
            using var doc = JsonDocument.Parse(line);
            var root = doc.RootElement;
            if (root.TryGetProperty("kind", out var kindProp) && kindProp.ValueKind == JsonValueKind.String)
            {
                var kind = kindProp.GetString();
                if (kind == "progress" && root.TryGetProperty("progress", out var progEl))
                {
                    var progress = JsonSerializer.Deserialize<TurnProgressEvent>(progEl.GetRawText(), UiJson.Options);
                    if (progress is not null)
                        await onProgress(progress);
                    return null;
                }
                if (kind == "result" && root.TryGetProperty("result", out var resEl))
                {
                    return JsonSerializer.Deserialize<AgentTurnResponse>(resEl.GetRawText(), UiJson.Options);
                }
            }

            if (root.TryGetProperty("status", out _))
                return JsonSerializer.Deserialize<AgentTurnResponse>(line, UiJson.Options);
        }
        catch (JsonException)
        {
            // Ignore partial/non-JSON line.
        }

        return null;
    }

    private static AgentTurnResponse? TryExtractFromText(string text)
    {
        foreach (var rawLine in text.Split('\n', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries).Reverse())
        {
            try
            {
                using var doc = JsonDocument.Parse(rawLine);
                if (doc.RootElement.TryGetProperty("kind", out var k) && k.GetString() == "result"
                    && doc.RootElement.TryGetProperty("result", out var r))
                    return JsonSerializer.Deserialize<AgentTurnResponse>(r.GetRawText(), UiJson.Options);
                if (doc.RootElement.TryGetProperty("status", out _))
                    return JsonSerializer.Deserialize<AgentTurnResponse>(rawLine, UiJson.Options);
            }
            catch (JsonException)
            {
                // Continue scanning lines.
            }
        }

        return null;
    }

    private async Task<HttpRequestMessage> BuildRequestAsync(Uri uri, string jsonBody, CancellationToken cancellationToken)
    {
        var request = new HttpRequestMessage(HttpMethod.Post, uri)
        {
            Content = new StringContent(jsonBody, Encoding.UTF8, "application/json")
        };

        if (IsFoundry)
        {
            if (credential is null)
                throw new InvalidOperationException("A TokenCredential is required in Foundry mode.");
            var token = await credential.GetTokenAsync(new TokenRequestContext(FoundryScopes), cancellationToken);
            request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token.Token);
        }

        return request;
    }

    private static bool IsMissingConversation(HttpStatusCode status, string body)
    {
        if (body.Contains("conversation_not_found", StringComparison.OrdinalIgnoreCase))
            return true;

        if (status == HttpStatusCode.NotFound
            && body.Contains("conversation", StringComparison.OrdinalIgnoreCase)
            && (body.Contains("not found", StringComparison.OrdinalIgnoreCase)
                || body.Contains("does not exist", StringComparison.OrdinalIgnoreCase)))
            return true;

        return false;
    }

    private static AgentTurnResponse ExtractTurnResponse(string rawBody, string sessionId)
    {
        using var doc = JsonDocument.Parse(rawBody);
        var root = doc.RootElement;
        if (root.TryGetProperty("output", out var output) && output.ValueKind == JsonValueKind.Array)
        {
            foreach (var item in output.EnumerateArray())
            {
                if (item.TryGetProperty("type", out var typeProp) && typeProp.GetString() == "message"
                    && item.TryGetProperty("content", out var content) && content.ValueKind == JsonValueKind.Array)
                {
                    foreach (var part in content.EnumerateArray())
                    {
                        if (part.TryGetProperty("text", out var textProp) && textProp.ValueKind == JsonValueKind.String)
                        {
                            var text = textProp.GetString()!;
                            var turn = JsonSerializer.Deserialize<AgentTurnResponse>(text, UiJson.Options);
                            if (turn is not null)
                                return turn;
                        }
                    }
                }
            }
        }

        return new AgentTurnResponse("failed", sessionId, 0, Error: "Hosted agent response did not include a structured turn payload.");
    }
}

public sealed class InProcessAgentTransport(TurnEngine engine) : IAgentTransport
{
    public string Mode => "InProcess";

    public Task<string?> CreateConversationAsync(CancellationToken cancellationToken) =>
        Task.FromResult<string?>(null);

    public Task<AgentTurnResponse> SendAsync(
        AgentRequestEnvelope envelope,
        string? conversationId,
        bool attachConversation,
        CancellationToken cancellationToken) =>
        engine.ExecuteAsync(envelope, cancellationToken);

    public Task<AgentTurnResponse> SendStreamingAsync(
        AgentRequestEnvelope envelope,
        string? conversationId,
        bool attachConversation,
        Func<TurnProgressEvent, ValueTask> onProgress,
        CancellationToken cancellationToken) =>
        engine.ExecuteAsync(envelope, cancellationToken, onProgress);
}
