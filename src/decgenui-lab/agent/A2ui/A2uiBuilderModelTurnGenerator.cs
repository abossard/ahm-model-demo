using System.Diagnostics;
using System.Net.Http.Headers;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using Azure.Core;
using Azure.Identity;
using DecGenUiLab.Core;
using DecGenUiLab.Core.A2ui;

namespace DecGenUiLab.Agent.A2ui;

/// <summary>
/// The Responses tool loop of A2UIBuilderAgent. The model reads the state, edits the domain and submits A2UI messages.
/// The loop ends at the first accepted submission. It fails when the tool rounds or the repairs run out.
/// </summary>
public sealed class A2uiBuilderModelTurnGenerator : IA2uiBuilderTurnGenerator
{
    public const int MaxToolRounds = 10;
    public const int MaxInvalidSubmitAttempts = A2uiProtocolValidator.MaxRepairAttempts;
    public const int MaxOutputTokens = 8192;
    public const int MaxNudges = 2;
    public const string NudgeMessage = "You did not invoke a tool. Call update_health_model_domain or submit_a2ui_messages now.";

    private static readonly string[] FoundryScopes = ["https://ai.azure.com/.default"];

    private readonly HttpClient httpClient;
    private readonly TokenCredential credential;
    private readonly Uri responsesEndpoint;
    private readonly string modelDeployment;
    private readonly ILogger<A2uiBuilderModelTurnGenerator> logger;

    public A2uiBuilderModelTurnGenerator(
        HttpClient httpClient,
        TokenCredential credential,
        string projectEndpoint,
        string modelDeployment,
        ILogger<A2uiBuilderModelTurnGenerator> logger)
    {
        this.httpClient = httpClient;
        this.credential = credential;
        responsesEndpoint = new Uri($"{projectEndpoint.TrimEnd('/')}/openai/v1/responses");
        this.modelDeployment = modelDeployment;
        this.logger = logger;
    }

    public async Task<A2uiBuilderTurnProposal> GenerateTurnAsync(
        A2uiBuilderTurnContext context,
        A2uiBuilderTransaction transaction,
        CancellationToken cancellationToken,
        Func<TurnProgressEvent, ValueTask>? onProgress = null)
    {
        var executor = new A2uiBuilderToolExecutor(transaction);
        var input = new JsonArray { new JsonObject { ["role"] = "user", ["content"] = A2uiBuilderPrompt.TurnInput(context) } };
        var tools = A2uiBuilderToolExecutor.Declarations;
        var tally = new UsageTally();
        var clock = Stopwatch.StartNew();
        var nudges = 0;

        for (var round = 1; round <= MaxToolRounds; round++)
        {
            await Report(onProgress, "model_round", $"Calling {modelDeployment} (round {round})", round, tally, clock);

            var body = new JsonObject
            {
                ["model"] = modelDeployment,
                ["instructions"] = A2uiBuilderPrompt.System,
                ["input"] = input.DeepClone(),
                ["tools"] = tools.DeepClone(),
                ["tool_choice"] = "required",
                ["parallel_tool_calls"] = false,
                ["store"] = false,
                ["max_output_tokens"] = MaxOutputTokens
            };

            using var response = await PostResponsesAsync(body, cancellationToken);
            var root = response.RootElement;
            if (root.ValueKind != JsonValueKind.Object || !root.TryGetProperty("output", out var output) || output.ValueKind != JsonValueKind.Array)
                throw new A2uiBuilderTurnException("The Foundry model response did not include an output array.");
            tally.Add(root);

            var calls = 0;
            var echoed = new List<JsonNode?>();
            var results = new List<JsonObject>();
            foreach (var item in output.EnumerateArray())
            {
                var type = item.TryGetProperty("type", out var typeElement) && typeElement.ValueKind == JsonValueKind.String ? typeElement.GetString() : null;
                if (type is "reasoning" or "function_call")
                    echoed.Add(JsonNode.Parse(item.GetRawText()));
                if (type != "function_call")
                    continue;

                calls++;
                var name = item.GetProperty("name").GetString() ?? "";
                var arguments = item.TryGetProperty("arguments", out var argumentsElement) && argumentsElement.ValueKind == JsonValueKind.String ? argumentsElement.GetString()! : "{}";
                await Report(onProgress, "tool_call", Describe(name), round, tally, clock);
                if (name == A2uiBuilderToolExecutor.UpdateDomainTool)
                    await Report(onProgress, "compiling_preview", "Compiling the CloudHealth preview", round, tally, clock);
                else if (name == A2uiBuilderToolExecutor.SubmitMessagesTool)
                    await Report(onProgress, "validating_a2ui", "Validating A2UI messages", round, tally, clock);

                results.Add(new JsonObject
                {
                    ["type"] = "function_call_output",
                    ["call_id"] = item.GetProperty("call_id").GetString() ?? "",
                    ["output"] = executor.Execute(name, arguments)
                });

                if (transaction.Accepted is { } accepted)
                    return accepted with { Usage = tally.Usage(clock.ElapsedMilliseconds) };
                if (transaction.RepairsExhausted)
                {
                    logger.LogWarning("The model used all {Repairs} repairs without a valid submission.", MaxInvalidSubmitAttempts);
                    throw new A2uiBuilderTurnException("The model failed A2UI validation after all repair attempts.", transaction.LastErrors);
                }
            }

            if (calls == 0)
            {
                if (nudges >= MaxNudges || round == MaxToolRounds)
                    throw new A2uiBuilderTurnException("The model ended the turn without submitting A2UI messages.", transaction.LastErrors);

                // The reasoning items of a round without a tool call are dropped: the API rejects a reasoning item that no output item follows.
                nudges++;
                input.Add(new JsonObject { ["role"] = "user", ["content"] = NudgeMessage });
                continue;
            }

            foreach (var item in echoed)
                input.Add(item);
            foreach (var result in results)
                input.Add(result);
        }

        throw new A2uiBuilderTurnException("The model used all tool rounds without a valid submission.", transaction.LastErrors);
    }

    private static string Describe(string tool) => tool switch
    {
        A2uiBuilderToolExecutor.ReadStateTool => "Reading the builder state",
        A2uiBuilderToolExecutor.UpdateDomainTool => "Updating the health model domain",
        A2uiBuilderToolExecutor.SubmitMessagesTool => "Submitting A2UI messages",
        _ => $"Running tool {tool}"
    };

    private static async Task Report(Func<TurnProgressEvent, ValueTask>? onProgress, string stage, string message, int round, UsageTally tally, Stopwatch clock)
    {
        if (onProgress is null)
            return;
        await onProgress(new TurnProgressEvent(
            stage, message, round,
            tally.Input > 0 ? tally.Input : null,
            tally.Output > 0 ? tally.Output : null,
            tally.Total > 0 ? tally.Total : null,
            clock.ElapsedMilliseconds));
    }

    private async Task<JsonDocument> PostResponsesAsync(JsonObject body, CancellationToken cancellationToken)
    {
        try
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
                throw new A2uiBuilderTurnException($"Foundry model request failed with HTTP {(int)response.StatusCode}.");
            }

            return JsonDocument.Parse(raw);
        }
        catch (AuthenticationFailedException exception)
        {
            logger.LogWarning(exception, "The sign-in to the Foundry model endpoint failed.");
            throw new A2uiBuilderTurnException("The sign-in to the Foundry model endpoint failed.");
        }
        catch (HttpRequestException exception)
        {
            logger.LogWarning(exception, "Foundry model endpoint is unreachable.");
            throw new A2uiBuilderTurnException("The Foundry model endpoint is unreachable.");
        }
        catch (JsonException exception)
        {
            logger.LogWarning(exception, "The Foundry model response is not valid JSON.");
            throw new A2uiBuilderTurnException("The Foundry model response is not valid JSON.");
        }
        catch (OperationCanceledException) when (!cancellationToken.IsCancellationRequested)
        {
            throw new A2uiBuilderTurnException("The Foundry model request timed out.");
        }
    }

    private sealed class UsageTally
    {
        public int Input { get; private set; }
        public int Output { get; private set; }
        public int Total { get; private set; }
        private int cached;
        private int reasoning;

        public void Add(JsonElement response)
        {
            if (!response.TryGetProperty("usage", out var usage) || usage.ValueKind != JsonValueKind.Object)
                return;
            Input += Number(usage, "input_tokens");
            Output += Number(usage, "output_tokens");
            Total += Number(usage, "total_tokens");
            cached += usage.TryGetProperty("input_tokens_details", out var inputDetails) ? Number(inputDetails, "cached_tokens") : 0;
            reasoning += usage.TryGetProperty("output_tokens_details", out var outputDetails) ? Number(outputDetails, "reasoning_tokens") : 0;
        }

        public TurnUsage Usage(long latencyMs) => new(Input, Output, Total > 0 ? Total : Input + Output, latencyMs, cached, reasoning);

        private static int Number(JsonElement element, string name) =>
            element.ValueKind == JsonValueKind.Object && element.TryGetProperty(name, out var value) && value.TryGetInt32(out var number) ? number : 0;
    }
}
