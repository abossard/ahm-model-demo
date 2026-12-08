using System.Diagnostics;
using System.Net.Http.Headers;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using Azure.Core;
using DecGenUiLab.Core;

namespace DecGenUiLab.Agent;

public sealed class FoundryModelTurnGenerator : IModelTurnGenerator
{
    private const int MaxToolRounds = 8;
    private const int MaxInvalidPatchAttempts = 3;
    private static readonly string[] FoundryScopes = ["https://ai.azure.com/.default"];

    private readonly HttpClient httpClient;
    private readonly TokenCredential credential;
    private readonly Uri responsesEndpoint;
    private readonly string modelDeployment;
    private readonly UiCatalog catalog;
    private readonly ILogger<FoundryModelTurnGenerator> logger;

    public FoundryModelTurnGenerator(
        HttpClient httpClient,
        TokenCredential credential,
        string projectEndpoint,
        string modelDeployment,
        UiCatalog catalog,
        ILogger<FoundryModelTurnGenerator> logger)
    {
        this.httpClient = httpClient;
        this.credential = credential;
        responsesEndpoint = new Uri($"{projectEndpoint.TrimEnd('/')}/openai/v1/responses");
        this.modelDeployment = modelDeployment;
        this.catalog = catalog;
        this.logger = logger;
    }

    public async Task<ModelTurnProposal> GenerateTurnAsync(
        ModelTurnContext context,
        StateTransaction transaction,
        CancellationToken cancellationToken,
        Func<TurnProgressEvent, ValueTask>? onProgress = null)
    {
        var inputItems = new JsonArray
        {
            new JsonObject
            {
                ["role"] = "user",
                ["content"] = BuildTurnInputText(context, transaction)
            }
        };

        ModelTurnProposal? accepted = null;
        var invalidPatchAttempts = 0;
        var stopwatch = Stopwatch.StartNew();
        var totalInputTokens = 0;
        var totalOutputTokens = 0;
        var totalTokens = 0;
        var totalCachedTokens = 0;
        var totalReasoningTokens = 0;

        for (var round = 0; round < MaxToolRounds && accepted is null; round++)
        {
            if (onProgress is not null)
            {
                await onProgress(new TurnProgressEvent(
                    "model_round",
                    $"Calling {modelDeployment} (round {round + 1})",
                    Round: round + 1,
                    TokensIn: totalInputTokens > 0 ? totalInputTokens : null,
                    TokensOut: totalOutputTokens > 0 ? totalOutputTokens : null,
                    TokensTotal: totalTokens > 0 ? totalTokens : null,
                    ElapsedMs: stopwatch.ElapsedMilliseconds));
            }

            var body = new JsonObject
            {
                ["model"] = modelDeployment,
                ["instructions"] = catalog.AgentSystemPrompt,
                ["input"] = inputItems.DeepClone(),
                ["tools"] = BuildToolDefinitions(),
                ["tool_choice"] = "required",
                ["parallel_tool_calls"] = false,
                ["store"] = false,
                ["max_output_tokens"] = 4096
            };

            using var responseDoc = await PostResponsesAsync(body, cancellationToken);
            var root = responseDoc.RootElement;
            if (root.TryGetProperty("usage", out var usageEl) && usageEl.ValueKind == JsonValueKind.Object)
            {
                if (usageEl.TryGetProperty("input_tokens", out var inEl) && inEl.TryGetInt32(out var inTok))
                    totalInputTokens += inTok;
                if (usageEl.TryGetProperty("output_tokens", out var outEl) && outEl.TryGetInt32(out var outTok))
                    totalOutputTokens += outTok;
                if (usageEl.TryGetProperty("total_tokens", out var totEl) && totEl.TryGetInt32(out var totTok))
                    totalTokens += totTok;
                if (usageEl.TryGetProperty("input_tokens_details", out var inDetails) && inDetails.ValueKind == JsonValueKind.Object
                    && inDetails.TryGetProperty("cached_tokens", out var cachedEl) && cachedEl.TryGetInt32(out var cachedTok))
                    totalCachedTokens += cachedTok;
                if (usageEl.TryGetProperty("output_tokens_details", out var outDetails) && outDetails.ValueKind == JsonValueKind.Object
                    && outDetails.TryGetProperty("reasoning_tokens", out var reasonEl) && reasonEl.TryGetInt32(out var reasonTok))
                    totalReasoningTokens += reasonTok;
            }

            if (!root.TryGetProperty("output", out var outputArray) || outputArray.ValueKind != JsonValueKind.Array)
                throw new InvalidUiStreamException("The Foundry model response did not include an output array.");

            var toolCallsHandled = 0;
            var pendingOutputs = new List<JsonObject>();
            foreach (var item in outputArray.EnumerateArray())
            {
                if (!item.TryGetProperty("type", out var typeProp) || typeProp.ValueKind != JsonValueKind.String)
                    continue;

                var itemType = typeProp.GetString();
                if (itemType is "reasoning" or "function_call")
                    inputItems.Add(JsonNode.Parse(item.GetRawText()));

                if (itemType == "function_call")
                {
                    toolCallsHandled++;
                    var callId = item.GetProperty("call_id").GetString() ?? "";
                    var name = item.GetProperty("name").GetString() ?? "";
                    var argsJson = item.TryGetProperty("arguments", out var argsProp) && argsProp.ValueKind == JsonValueKind.String
                        ? argsProp.GetString()!
                        : "{}";

                    if (onProgress is not null)
                    {
                        var label = name switch
                        {
                            "read_session_state" => "Reading canonical session state",
                            "stage_state_update" => "Staging canonical state update",
                            "submit_ui_patches" => "Validating RFC 6902 UI patches",
                            _ => $"Running tool {name}"
                        };
                        await onProgress(new TurnProgressEvent(
                            "tool_call",
                            label,
                            Round: round + 1,
                            TokensIn: totalInputTokens,
                            TokensOut: totalOutputTokens,
                            TokensTotal: totalTokens > 0 ? totalTokens : totalInputTokens + totalOutputTokens,
                            ElapsedMs: stopwatch.ElapsedMilliseconds));
                    }

                    var toolOutput = ExecuteTool(
                        name,
                        argsJson,
                        context,
                        transaction,
                        ref accepted,
                        ref invalidPatchAttempts);

                    pendingOutputs.Add(new JsonObject
                    {
                        ["type"] = "function_call_output",
                        ["call_id"] = callId,
                        ["output"] = toolOutput
                    });

                    if (accepted is not null)
                    {
                        stopwatch.Stop();
                        var usage = new TurnUsage(
                            totalInputTokens,
                            totalOutputTokens,
                            totalTokens > 0 ? totalTokens : totalInputTokens + totalOutputTokens,
                            stopwatch.ElapsedMilliseconds,
                            totalCachedTokens,
                            totalReasoningTokens);
                        return accepted with { Usage = usage };
                    }

                    if (invalidPatchAttempts >= MaxInvalidPatchAttempts)
                        throw new InvalidUiStreamException("The model failed UI patch validation after repeated attempts.");
                }
            }

            foreach (var output in pendingOutputs)
                inputItems.Add(output);

            if (toolCallsHandled == 0)
            {
                // Fallback: if the model emitted raw NDJSON patches as text, validate them directly.
                var outputText = ExtractOutputText(outputArray);
                if (!string.IsNullOrWhiteSpace(outputText))
                {
                    var lines = outputText.Split('\n', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries);
                    var (validatedLines, _) = PatchTree.ValidateAll(catalog, context.BaseUiSpec, lines);
                    stopwatch.Stop();
                    var usage = new TurnUsage(
                        totalInputTokens,
                        totalOutputTokens,
                        totalTokens > 0 ? totalTokens : totalInputTokens + totalOutputTokens,
                        stopwatch.ElapsedMilliseconds,
                        totalCachedTokens,
                        totalReasoningTokens);
                    return new ModelTurnProposal(validatedLines, transaction.Summary, usage);
                }

                throw new InvalidUiStreamException("The model ended the turn without submitting validated UI patches.");
            }
        }

        if (accepted is not null)
        {
            stopwatch.Stop();
            var usage = new TurnUsage(
                totalInputTokens,
                totalOutputTokens,
                totalTokens > 0 ? totalTokens : totalInputTokens + totalOutputTokens,
                stopwatch.ElapsedMilliseconds,
                totalCachedTokens,
                totalReasoningTokens);
            return accepted with { Usage = usage };
        }

        throw new InvalidUiStreamException("The model exceeded the turn tool budget without submitting valid UI patches.");
    }

    private string ExecuteTool(
        string name,
        string argsJson,
        ModelTurnContext context,
        StateTransaction transaction,
        ref ModelTurnProposal? accepted,
        ref int invalidPatchAttempts)
    {
        try
        {
            using var argsDoc = JsonDocument.Parse(string.IsNullOrWhiteSpace(argsJson) ? "{}" : argsJson);
            var args = argsDoc.RootElement;

            switch (name)
            {
                case "read_session_state":
                    return transaction.ReadAuthoritativeSnapshotJson();

                case "stage_state_update":
                {
                    var hasSet = args.TryGetProperty("set", out var setEl) && setEl.ValueKind == JsonValueKind.Object;
                    var hasLegacyState = !hasSet && args.TryGetProperty("state", out setEl) && setEl.ValueKind == JsonValueKind.Object;
                    if (!hasSet && !hasLegacyState)
                        return JsonSerializer.Serialize(new { staged = false, error = "Provide a 'set' JSON object with keys to add or update." }, UiJson.Options);

                    var summary = args.TryGetProperty("summary", out var summaryEl) && summaryEl.ValueKind == JsonValueKind.String
                        ? summaryEl.GetString()!
                        : "";
                    var title = args.TryGetProperty("title", out var titleEl) && titleEl.ValueKind == JsonValueKind.String
                        ? titleEl.GetString()
                        : null;
                    var domain = args.TryGetProperty("domain", out var domainEl) && domainEl.ValueKind == JsonValueKind.String
                        ? domainEl.GetString()
                        : null;

                    List<string>? removeKeys = null;
                    if (args.TryGetProperty("removeKeys", out var removeEl) && removeEl.ValueKind == JsonValueKind.Array)
                    {
                        removeKeys = [];
                        foreach (var keyEl in removeEl.EnumerateArray())
                        {
                            if (keyEl.ValueKind == JsonValueKind.String && !string.IsNullOrWhiteSpace(keyEl.GetString()))
                                removeKeys.Add(keyEl.GetString()!);
                        }
                    }

                    var setFields = JsonNode.Parse(setEl.GetRawText()) as JsonObject
                        ?? throw new InvalidOperationException("'set' must be a valid JSON object.");

                    return transaction.StageStateUpdate(setFields, summary, removeKeys, title, domain);
                }

                case "submit_ui_patches":
                {
                    if (!args.TryGetProperty("patches", out var patchesEl) || patchesEl.ValueKind != JsonValueKind.Array)
                    {
                        invalidPatchAttempts++;
                        return JsonSerializer.Serialize(new { accepted = false, error = "patches must be a JSON array of RFC 6902 objects." }, UiJson.Options);
                    }

                    var summary = args.TryGetProperty("summary", out var summaryEl) && summaryEl.ValueKind == JsonValueKind.String
                        ? summaryEl.GetString()!
                        : transaction.Summary;

                    var rawLines = new List<string>();
                    foreach (var patchEl in patchesEl.EnumerateArray())
                        rawLines.Add(patchEl.GetRawText());

                    try
                    {
                        var (validatedLines, _) = PatchTree.ValidateAll(catalog, context.BaseUiSpec, rawLines);
                        accepted = new ModelTurnProposal(validatedLines, summary);
                        return JsonSerializer.Serialize(new { accepted = true, patchCount = validatedLines.Count }, UiJson.Options);
                    }
                    catch (InvalidUiStreamException ex)
                    {
                        invalidPatchAttempts++;
                        logger.LogWarning("Rejected candidate patches on attempt {Attempt}: {Error}", invalidPatchAttempts, ex.Message);
                        return JsonSerializer.Serialize(new { accepted = false, error = ex.Message }, UiJson.Options);
                    }
                }

                default:
                    return JsonSerializer.Serialize(new { error = $"Unknown tool: {name}" }, UiJson.Options);
            }
        }
        catch (Exception ex) when (ex is JsonException or InvalidOperationException)
        {
            return JsonSerializer.Serialize(new { error = ex.Message }, UiJson.Options);
        }
    }

    private async Task<JsonDocument> PostResponsesAsync(JsonObject body, CancellationToken cancellationToken)
    {
        var token = await credential.GetTokenAsync(new TokenRequestContext(FoundryScopes), cancellationToken);
        using var request = new HttpRequestMessage(HttpMethod.Post, responsesEndpoint)
        {
            Content = new StringContent(body.ToJsonString(UiJson.Options), Encoding.UTF8, "application/json")
        };
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token.Token);

        using var response = await httpClient.SendAsync(request, cancellationToken);
        var raw = await response.Content.ReadAsStringAsync(cancellationToken);
        if (!response.IsSuccessStatusCode)
        {
            logger.LogWarning("Foundry model call failed HTTP {Status}: {Body}", (int)response.StatusCode, raw);
            throw new InvalidUiStreamException($"Foundry model request failed with HTTP {(int)response.StatusCode}.");
        }

        return JsonDocument.Parse(raw);
    }

    private static string BuildTurnInputText(ModelTurnContext context, StateTransaction transaction)
    {
        var envelope = new
        {
            turnKind = context.Kind,
            baseRevision = context.BaseRevision,
            hasExistingUi = !context.BaseUiSpec.IsEmpty,
            existingElementIds = context.BaseUiSpec.Elements.Keys.Order(StringComparer.Ordinal).ToArray(),
            committedState = transaction.StagedState,
            committedTitle = transaction.Title,
            committedDomain = transaction.Domain,
            prompt = context.Prompt,
            actionId = context.ActionId,
            payload = context.Payload,
            instruction = context.BaseRevision == 0
                ? "Initialize canonical session state via stage_state_update(set, summary, title, domain) and emit a complete interactive UI via submit_ui_patches."
                : "Update canonical state via stage_state_update(set, removeKeys?, summary) preserving unaffected keys in committedState, and emit incremental RFC 6902 patches via submit_ui_patches."
        };
        return JsonSerializer.Serialize(envelope, UiJson.Options);
    }

    private static string ExtractOutputText(JsonElement outputArray)
    {
        var sb = new StringBuilder();
        foreach (var item in outputArray.EnumerateArray())
        {
            if (item.TryGetProperty("type", out var t) && t.GetString() == "message"
                && item.TryGetProperty("content", out var content) && content.ValueKind == JsonValueKind.Array)
            {
                foreach (var part in content.EnumerateArray())
                {
                    if (part.TryGetProperty("text", out var text) && text.ValueKind == JsonValueKind.String)
                        sb.AppendLine(text.GetString());
                }
            }
        }
        return sb.ToString().Trim();
    }

    private static JsonArray BuildToolDefinitions() =>
    [
        new JsonObject
        {
            ["type"] = "function",
            ["name"] = "read_session_state",
            ["description"] = "Read the authoritative committed canonical state, revision, active UI spec, and recent turn history for the current session.",
            ["parameters"] = new JsonObject
            {
                ["type"] = "object",
                ["properties"] = new JsonObject(),
                ["additionalProperties"] = false
            }
        },
        new JsonObject
        {
            ["type"] = "function",
            ["name"] = "stage_state_update",
            ["description"] = "Merge top-level key updates into a clone of the committed canonical session state. Untouched keys are preserved unless explicitly named in removeKeys. Committed atomically only after UI patches pass validation.",
            ["parameters"] = new JsonObject
            {
                ["type"] = "object",
                ["properties"] = new JsonObject
                {
                    ["set"] = new JsonObject
                    {
                        ["type"] = "object",
                        ["description"] = "Top-level keys and values to add or replace on the canonical session state."
                    },
                    ["removeKeys"] = new JsonObject
                    {
                        ["type"] = "array",
                        ["description"] = "Optional list of top-level keys to remove explicitly from canonical state.",
                        ["items"] = new JsonObject { ["type"] = "string" }
                    },
                    ["summary"] = new JsonObject
                    {
                        ["type"] = "string",
                        ["description"] = "Short summary of what changed in this turn."
                    },
                    ["title"] = new JsonObject
                    {
                        ["type"] = "string",
                        ["description"] = "Short workspace title for this session."
                    },
                    ["domain"] = new JsonObject
                    {
                        ["type"] = "string",
                        ["description"] = "Short domain label (for example incident-triage, trip-budget, study-checklist)."
                    }
                },
                ["required"] = new JsonArray("set", "summary"),
                ["additionalProperties"] = false
            }
        },
        new JsonObject
        {
            ["type"] = "function",
            ["name"] = "submit_ui_patches",
            ["description"] = "Validate and submit RFC 6902 UI patch operations against the current UI spec.",
            ["parameters"] = new JsonObject
            {
                ["type"] = "object",
                ["properties"] = new JsonObject
                {
                    ["patches"] = new JsonObject
                    {
                        ["type"] = "array",
                        ["description"] = "Ordered RFC 6902 patch objects ({op, path, value} for add/replace; {op, path} for remove).",
                        ["items"] = new JsonObject
                        {
                            ["type"] = "object",
                            ["properties"] = new JsonObject
                            {
                                ["op"] = new JsonObject { ["type"] = "string", ["enum"] = new JsonArray("add", "replace", "remove") },
                                ["path"] = new JsonObject { ["type"] = "string" },
                                ["value"] = new JsonObject()
                            },
                            ["required"] = new JsonArray("op", "path")
                        }
                    },
                    ["summary"] = new JsonObject
                    {
                        ["type"] = "string",
                        ["description"] = "Short summary of the UI update."
                    }
                },
                ["required"] = new JsonArray("patches", "summary"),
                ["additionalProperties"] = false
            }
        }
    ];
}
