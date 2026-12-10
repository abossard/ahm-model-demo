using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using DecGenUiLab.Core.A2ui;

namespace DecGenUiLab.Agent.A2ui;

/// <summary>
/// The three tools of A2UIBuilderAgent, declared from the frozen tool contract and run against one transaction.
/// A tool never throws for a model mistake. It returns the exact output with path-aware errors so the model can repair it.
/// </summary>
public sealed partial class A2uiBuilderToolExecutor(A2uiBuilderTransaction transaction)
{
    public const string ReadStateTool = "read_builder_state";
    public const string UpdateDomainTool = "update_health_model_domain";
    public const string SubmitMessagesTool = "submit_a2ui_messages";

    private const int ChatEntriesShown = 20;

    // The server validates the full A2UI schema and names the failing path. The model gets this short shape instead of three catalogs.
    private const string MessageItemSchema = """
        {"type":"object","description":"One A2UI v1.0 agent_to_renderer message: version \"1.0\" plus exactly one of createSurface, updateComponents, updateDataModel, deleteSurface.",
         "properties":{"version":{"const":"1.0"},
           "createSurface":{"type":"object","description":"surfaceId, catalogId (the health builder catalog), an optional dataModel with only /draft and /ui keys, and optional components."},
           "updateComponents":{"type":"object","description":"surfaceId and components: a flat list that always holds \"root\" and every component that root reaches."},
           "updateDataModel":{"type":"object","description":"surfaceId, a path below /draft or /ui, and a value."},
           "deleteSurface":{"type":"object","description":"surfaceId."}},
         "required":["version"]}
        """;

    private static readonly Lazy<JsonArray> declarations = new(() => BuildDeclarations(Path.Combine(AppContext.BaseDirectory, "a2ui")));

    /// <summary>The Responses function tools. Each call returns a fresh copy.</summary>
    public static JsonArray Declarations => (JsonArray)declarations.Value.DeepClone();

    public string Execute(string toolName, string argumentsJson)
    {
        try
        {
            using var document = JsonDocument.Parse(string.IsNullOrWhiteSpace(argumentsJson) ? "{}" : argumentsJson);
            var arguments = document.RootElement;
            return toolName switch
            {
                ReadStateTool => Serialize(ReadState()),
                UpdateDomainTool => DomainResult(UpdateDomain(arguments)),
                SubmitMessagesTool => Serialize(SubmitMessages(arguments)),
                _ => Serialize(new { error = $"Unknown tool: {toolName}. Use {ReadStateTool}, {UpdateDomainTool} or {SubmitMessagesTool}." })
            };
        }
        catch (JsonException exception)
        {
            var problem = $"The tool arguments are not valid JSON: {exception.Message}";
            return toolName switch
            {
                UpdateDomainTool => DomainResult(Unstaged(problem)),
                SubmitMessagesTool => Serialize(transaction.Reject(0, [Submission("/", problem)])),
                _ => Serialize(new { error = problem })
            };
        }
    }

    /// <summary>The model reads agent-owned surface state and recent chat. The session keeps the full durable truth.</summary>
    private ReadBuilderStateOutput ReadState()
    {
        var read = transaction.Read();
        var state = read.State with
        {
            ChatHistory = [.. read.State.ChatHistory.TakeLast(ChatEntriesShown)],
            Surface = read.State.Surface is { } surface
                ? surface with
                {
                    Components = [.. surface.Components.Where(component =>
                        !(component["id"]?.GetValue<string>().StartsWith("hg-", StringComparison.Ordinal) ?? false))],
                    DataModel = AgentDataModel(surface.DataModel),
                    Messages = []
                }
                : null
        };
        return read with { State = state };
    }

    private static JsonObject AgentDataModel(JsonObject dataModel)
    {
        var agentOwned = new JsonObject();
        foreach (var root in new[] { "draft", "ui" })
            if (dataModel[root] is { } value)
                agentOwned[root] = value.DeepClone();
        return agentOwned;
    }

    private UpdateHealthModelDomainOutput UpdateDomain(JsonElement arguments) =>
        arguments.ValueKind == JsonValueKind.Object && arguments.TryGetProperty("mutations", out var mutations) && mutations.ValueKind == JsonValueKind.Array
            ? transaction.StageDomain([.. mutations.EnumerateArray().Select(mutation => mutation.Clone())])
            : Unstaged("mutations is an array of 1 to 32 typed mutations.");

    private UpdateHealthModelDomainOutput Unstaged(string problem) =>
        transaction.StageDomain([]) with { DomainErrors = [new DomainError("INVALID_MUTATION", problem, "/mutations", true)] };

    /// <summary>
    /// A rejected batch stages nothing, and models then tend to resend only the mutations that failed. That loses the rest of the model.
    /// The hint says in the output that the batch is atomic.
    /// </summary>
    private static string DomainResult(UpdateHealthModelDomainOutput output)
    {
        var node = (JsonObject)A2uiJson.ToNode(output)!;
        if (!output.Accepted)
        {
            var hint = "Nothing was staged: the batch is atomic and was rolled back. Fix every domainError, then send the COMPLETE batch again, "
                + "with every mutation of this turn (select_resources, set_model_identity, set_workload, set_outcomes, add_flow and the rest), not only the failed ones.";
            if (output.DomainErrors.Any(error => error.Message.Contains("evaluationRules", StringComparison.Ordinal) || error.Path?.Contains("evaluationRules", StringComparison.Ordinal) == true))
                hint += " A metric signal needs evaluationRules at the top level of the signal, as a sibling of definition: {\"unhealthyRule\":{\"operator\":\"GreaterThan\",\"threshold\":90}}.";
            node["hint"] = hint;
        }

        return node.ToJsonString(A2uiJson.Options);
    }

    private SubmitA2uiMessagesOutput SubmitMessages(JsonElement arguments)
    {
        if (arguments.ValueKind != JsonValueKind.Object || !arguments.TryGetProperty("messages", out var messages) || messages.ValueKind != JsonValueKind.Array)
            return transaction.Reject(0, [Submission("/messages", "messages is an array of 1 to 128 A2UI v1.0 messages.")]);

        var reply = arguments.TryGetProperty("assistantReply", out var replyElement) && replyElement.ValueKind == JsonValueKind.String ? replyElement.GetString()! : "";
        var summary = arguments.TryGetProperty("summary", out var summaryElement) && summaryElement.ValueKind == JsonValueKind.String ? summaryElement.GetString()! : "";
        return transaction.Submit([.. messages.EnumerateArray().Select(message => message.Clone())], reply, summary, requireWorkingSurface: true);
    }

    private SubmitMessageError Submission(string path, string message) =>
        new("A2UI_VALIDATION", path, message, Math.Min(transaction.RepairAttempts, A2uiProtocolValidator.MaxRepairAttempts),
            transaction.RepairAttempts < A2uiProtocolValidator.MaxRepairAttempts);

    private static string Serialize<T>(T output) => JsonSerializer.Serialize(output, A2uiJson.Options);

    // ---- declarations ----

    /// <summary>
    /// Declares the tools of the frozen contract as self-contained JSON Schema: every $ref is copied into the tool's own $defs.
    /// The A2UI message schema is not copied. It spans three catalogs, so the model gets a short shape and the server reports the exact path.
    /// </summary>
    public static JsonArray BuildDeclarations(string schemaDirectory)
    {
        JsonNode Load(string file) => JsonNode.Parse(File.ReadAllText(Path.Combine(schemaDirectory, file)))!;
        var bundler = new Bundler(Load("health-builder-agent-tools.schema.json"), Load("health-builder-state.schema.json"), Load("model-resources.schema.json"));

        var result = new JsonArray();
        foreach (var tool in bundler.Tools.OfType<JsonObject>())
        {
            var name = tool["name"]!.GetValue<string>();
            result.Add(new JsonObject
            {
                ["type"] = "function",
                ["name"] = name,
                ["description"] = tool["description"]!.GetValue<string>(),
                ["parameters"] = name == SubmitMessagesTool
                    ? SubmitParameters((JsonObject)tool["parameters"]!)
                    : bundler.WithDefs(tool["parameters"]!)
            });
        }

        return result;
    }

    private static JsonNode SubmitParameters(JsonObject frozen)
    {
        var parameters = (JsonObject)frozen.DeepClone();
        parameters["properties"]!["messages"]!["items"] = JsonNode.Parse(MessageItemSchema);
        parameters.Remove("$comment");
        return parameters;
    }

    private sealed partial class Bundler(JsonNode tools, JsonNode state, JsonNode resources)
    {
        private readonly Dictionary<string, JsonNode?> bundle = new(StringComparer.Ordinal);
        private readonly Queue<(JsonNode Document, string Definition, string Name)> pending = new();

        [GeneratedRegex(@"^(?<file>[^#]*)#/\$defs/(?<definition>.+)$")]
        private static partial Regex DefinitionReference();

        public JsonArray Tools => (JsonArray)tools["x-openai-tools"]!;

        public JsonNode WithDefs(JsonNode parameters)
        {
            bundle.Clear();
            var rewritten = (JsonObject)Rewrite(parameters, tools)!;
            while (pending.TryDequeue(out var next))
                bundle[next.Name] = Rewrite(next.Document["$defs"]![next.Definition], next.Document);
            if (bundle.Count > 0)
                rewritten["$defs"] = new JsonObject(bundle);
            return rewritten;
        }

        private JsonNode? Rewrite(JsonNode? node, JsonNode document)
        {
            switch (node)
            {
                case JsonObject obj:
                    var copy = new JsonObject();
                    foreach (var (key, value) in obj)
                    {
                        if (key is "discriminator" or "$comment" || key.StartsWith("x-", StringComparison.Ordinal))
                            continue;
                        if (key == "$ref" && value is JsonValue reference)
                            Reference(copy, reference.GetValue<string>(), document);
                        else
                            copy[key] = Rewrite(value, document);
                    }

                    return copy;
                case JsonArray array:
                    return new JsonArray(array.Select(item => Rewrite(item, document)).ToArray());
                default:
                    return node?.DeepClone();
            }
        }

        private void Reference(JsonObject target, string reference, JsonNode document)
        {
            var match = DefinitionReference().Match(reference);
            var file = match.Groups["file"].Value;
            JsonNode? source = null;
            var prefix = "";
            if (match.Success)
            {
                if (file.Length == 0)
                {
                    source = document;
                    prefix = ReferenceEquals(document, tools) ? "" : ReferenceEquals(document, state) ? "state_" : "res_";
                }
                else if (file.Contains("model-resources", StringComparison.Ordinal))
                    (source, prefix) = (resources, "res_");
                else if (file.Contains("health-builder-state", StringComparison.Ordinal))
                    (source, prefix) = (state, "state_");
            }

            if (source is null)
            {
                target["type"] = "object";
                return;
            }

            var definition = match.Groups["definition"].Value;
            var name = prefix + definition;
            if (bundle.TryAdd(name, null))
                pending.Enqueue((source, definition, name));
            target["$ref"] = "#/$defs/" + name;
        }
    }
}
