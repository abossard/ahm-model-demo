extern alias AgentApp;

using System.Net;
using System.Reflection;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using Azure.Core;
using DecGenUiLab.Core;
using DecGenUiLab.Core.A2ui;
using Json.Schema;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Logging.Abstractions;
using Xunit;
using Executor = AgentApp::DecGenUiLab.Agent.A2ui.A2uiBuilderToolExecutor;
using Generator = AgentApp::DecGenUiLab.Agent.A2ui.A2uiBuilderModelTurnGenerator;
using Prompt = AgentApp::DecGenUiLab.Agent.A2ui.A2uiBuilderPrompt;

namespace DecGenUiLab.Backend.Tests;

/// <summary>The model side of the builder: the prompt, the tool declarations and the Responses loop, with a scripted HTTP model.</summary>
public sealed class A2uiBuilderModelLoopTests
{
    private const string BadReserved = """{"version":"1.0","updateDataModel":{"surfaceId":"health-builder","path":"/model/entities","value":[]}}""";

    private static readonly string[] FrozenTools = ["read_builder_state", "update_health_model_domain", "submit_a2ui_messages"];

    // ---- prompt and tool declarations ----

    [Fact]
    public async Task TheExampleInThePromptIsValidA2uiAndTeachesTheExistingSurfaceRule()
    {
        var examples = Prompt.ExampleMessages.Select(text => JsonDocument.Parse(text).RootElement.Clone()).ToList();

        Assert.Empty(A2uiProtocolValidator.ValidateAgentMessages(examples, null));
        Assert.Contains(Prompt.ExampleMessages[0], Prompt.System);

        // On the revision-0 surface the model sends only the second and third message. Another createSurface is rejected.
        var surface = (await A2uiBuilderContractTests.CreateDocument(new A2uiBuilderTestHost())).State.Surface;
        Assert.Empty(A2uiProtocolValidator.ValidateAgentMessages([examples[1], examples[2]], surface));
        Assert.Contains(A2uiProtocolValidator.ValidateAgentMessages(examples, surface), error => error.Path == "/messages/0/createSurface/surfaceId");
    }

    [Theory]
    [InlineData("contoso")]
    [InlineData("ahm-model")]
    [InlineData("decgenui-agent")]
    [InlineData("rg-")]
    public void ThePromptTeachesGeneralArchitectureInferenceWithoutDemoNames(string forbidden) =>
        Assert.DoesNotContain(forbidden, Prompt.System, StringComparison.OrdinalIgnoreCase);

    [Theory]
    [InlineData("read_builder_state")]
    [InlineData("update_health_model_domain")]
    [InlineData("submit_a2ui_messages")]
    [InlineData("https://decgenui-lab.local/a2ui/catalogs/health-builder/catalog.json")]
    [InlineData("/model, /diff, /signals, /gaps, /readiness, /milestones, /resources or /stage")]
    [InlineData("at most three repairs")]
    [InlineData("A call to update_health_model_domain is ATOMIC")]
    [InlineData("Send the COMPLETE fixed batch again: select_resources, set_model_identity, set_workload, set_outcomes, every add_flow")]
    [InlineData("you MUST select the core workload resources")]
    [InlineData("as a SIBLING of \"definition\"")]
    [InlineData("Text.variant is ONLY \"body\" or \"caption\"")]
    [InlineData("Button.variant is ONLY \"default\", \"primary\" or \"borderless\"")]
    [InlineData("ChoicePicker.value is ALWAYS an array of strings")]
    [InlineData("rejects it with MISSING_REQUIRED_COMPONENT")]
    [InlineData("Map EVERY selected resource to a component")]
    [InlineData("Never list all discovered resources on the surface")]
    [InlineData("ALWAYS call update_health_model_domain with one record_planning_answer for each value")]
    [InlineData("use set_impact with Limited or Suppressed")]
    public void ThePromptStatesTheWorkflowAndTheOwnershipRules(string expected) => Assert.Contains(expected, Prompt.System);

    [Theory]
    [InlineData(0, "MetricSignal")]
    [InlineData(1, "ResourceHealthSignal")]
    public void ThePromptShowsSignalsThatTheStateSchemaAccepts(int index, string definition)
    {
        using var signal = JsonDocument.Parse(Prompt.ExampleSignals[index]);

        Assert.Empty(A2uiSchemaRegistry.Shared.ValidateStateDefinition(definition, signal.RootElement));
        Assert.Contains(Prompt.ExampleSignals[index], Prompt.System);
    }

    [Fact]
    public void TheMetricSignalShapeHoldsItsEvaluationRulesBesideTheDefinitionNotOnlyInsideIt()
    {
        var signal = JsonNode.Parse(Prompt.ExampleSignals[0])!.AsObject();
        Assert.NotNull(signal["evaluationRules"]?["unhealthyRule"]);
        Assert.Null(signal["definition"]!["evaluationRules"]);

        // The rules inside the definition alone are the mistake of the live turn.
        var inside = signal.DeepClone().AsObject();
        inside["definition"]!["evaluationRules"] = inside["evaluationRules"]!.DeepClone();
        inside.Remove("evaluationRules");
        Assert.NotEmpty(A2uiSchemaRegistry.Shared.ValidateStateDefinition("MetricSignal", A2uiJson.ToElement(inside)));
    }

    [Fact]
    public void DeclaresTheFrozenToolsAsSelfContainedSchemas()
    {
        var tools = Executor.Declarations;
        using var frozen = JsonDocument.Parse(File.ReadAllText(Path.Combine(AppContext.BaseDirectory, "a2ui", "health-builder-agent-tools.schema.json")));

        Assert.Equal(frozen.RootElement.GetProperty("x-openai-tools").EnumerateArray().Select(tool => tool.GetProperty("name").GetString()).ToArray(), FrozenTools);
        Assert.Equal(FrozenTools, tools.Select(tool => tool!["name"]!.GetValue<string>()).ToArray());
        Assert.All(tools, tool => Assert.Equal("function", tool!["type"]!.GetValue<string>()));

        foreach (var tool in tools)
        {
            var parameters = tool!["parameters"]!.ToJsonString();
            Assert.DoesNotContain("\"discriminator\"", parameters);
            Assert.DoesNotContain("\"x-", parameters);
            Assert.DoesNotContain("health-builder-state.schema.json", parameters);
            Assert.DoesNotContain("v1_0/", parameters);
            var defs = tool["parameters"]!["$defs"]?.AsObject().Select(pair => pair.Key).ToHashSet() ?? [];
            foreach (var reference in References(tool["parameters"]!))
                Assert.True(reference.StartsWith("#/$defs/", StringComparison.Ordinal) && defs.Contains(reference["#/$defs/".Length..]), $"{tool["name"]}: dangling {reference}");
        }
    }

    [Fact]
    public async Task TheDomainToolSchemaAcceptsEveryMutationOfTheContractAndRejectsBadOnes()
    {
        var update = Executor.Declarations.Single(tool => tool!["name"]!.GetValue<string>() == "update_health_model_domain")!;
        var schema = JsonSchema.FromText(update["parameters"]!.ToJsonString());
        var state = (await A2uiBuilderContractTests.CreateDocument(new A2uiBuilderTestHost())).State;
        using var valid = JsonDocument.Parse(A2uiBuilderContractTests.ModelDomain(state));

        Assert.True(schema.Evaluate(valid.RootElement).IsValid);
        Assert.Equal(A2uiSchemaRegistry.Shared.MutationNames.Count, update["parameters"]!["$defs"]!["Mutation"]!["oneOf"]!.AsArray().Count);
        foreach (var bad in new[]
        {
            """{"mutations":[]}""",
            """{"mutations":[{"type":"add_flow"}]}""",
            """{"mutations":[{"type":"set_stage","stage":"done"}]}""",
            """{"mutations":[{"type":"select_resources","resourceIds":["not-an-id"]}]}""",
            """{}"""
        })
        {
            using var document = JsonDocument.Parse(bad);
            Assert.False(schema.Evaluate(document.RootElement).IsValid, bad);
        }
    }

    [Fact]
    public void TheSubmitToolKeepsTheFrozenEnvelopeAndALeanMessageShape()
    {
        var submit = Executor.Declarations.Single(tool => tool!["name"]!.GetValue<string>() == "submit_a2ui_messages")!["parameters"]!;

        Assert.Equal(["messages", "assistantReply", "summary"], submit["required"]!.AsArray().Select(item => item!.GetValue<string>()).ToArray());
        Assert.Equal(128, submit["properties"]!["messages"]!["maxItems"]!.GetValue<int>());
        Assert.Equal("1.0", submit["properties"]!["messages"]!["items"]!["properties"]!["version"]!["const"]!.GetValue<string>());
        Assert.True(submit.ToJsonString().Length < 4000, "The message schema stays small. The server reports exact paths.");
    }

    private static IEnumerable<string> References(JsonNode? node) => node switch
    {
        JsonObject obj => obj.SelectMany(pair => pair.Key == "$ref" && pair.Value is JsonValue value ? [value.GetValue<string>()] : References(pair.Value)),
        JsonArray array => array.SelectMany(References),
        _ => []
    };

    // ---- the Responses loop ----

    private sealed class ScriptedModel(IEnumerable<(HttpStatusCode Status, string Body)> responses, Exception? failure = null) : HttpMessageHandler
    {
        private readonly Queue<(HttpStatusCode Status, string Body)> queue = new(responses);
        public List<JsonNode> Requests { get; } = [];
        public List<string?> Tokens { get; } = [];

        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
        {
            Requests.Add(JsonNode.Parse(await request.Content!.ReadAsStringAsync(cancellationToken))!);
            Tokens.Add(request.Headers.Authorization?.Parameter);
            if (failure is not null)
                throw failure;
            var (status, body) = queue.Dequeue();
            return new HttpResponseMessage(status) { Content = new StringContent(body, Encoding.UTF8, "application/json") };
        }
    }

    private static string ToolCall(string name, string arguments, int input = 100, int output = 20) => new JsonObject
    {
        ["output"] = new JsonArray(
            new JsonObject { ["type"] = "reasoning", ["id"] = "rs_" + name, ["summary"] = new JsonArray() },
            new JsonObject { ["type"] = "function_call", ["call_id"] = "call_" + name, ["name"] = name, ["arguments"] = arguments }),
        ["usage"] = new JsonObject
        {
            ["input_tokens"] = input,
            ["output_tokens"] = output,
            ["total_tokens"] = input + output,
            ["input_tokens_details"] = new JsonObject { ["cached_tokens"] = 10 },
            ["output_tokens_details"] = new JsonObject { ["reasoning_tokens"] = 5 }
        }
    }.ToJsonString();

    private static string SubmitArguments(string message, string reply = "I updated the model.") => new JsonObject
    {
        ["messages"] = new JsonArray(JsonNode.Parse(message)),
        ["assistantReply"] = reply,
        ["summary"] = "Updated the builder."
    }.ToJsonString();

    private static (HttpStatusCode, string) Ok(string body) => (HttpStatusCode.OK, body);

    private static Task<(Generator Model, A2uiBuilderTransaction Transaction, A2uiBuilderTurnContext Context, ScriptedModel Handler)> SetUpAsync(params (HttpStatusCode, string)[] responses) =>
        SetUpAsync(null, responses);

    private static async Task<(Generator Model, A2uiBuilderTransaction Transaction, A2uiBuilderTurnContext Context, ScriptedModel Handler)> SetUpAsync(Exception? failure, params (HttpStatusCode, string)[] responses)
    {
        var document = await A2uiBuilderContractTests.CreateDocument(new A2uiBuilderTestHost());
        var handler = new ScriptedModel(responses, failure);
        var (input, errors) = A2uiRendererTurns.Parse(JsonDocument.Parse("""{"version":"1.0","action":{"name":"analyze_workload","userMessage":"Analyze.","surfaceId":"health-builder","sourceComponentId":"hero-go","timestamp":"2026-12-09T00:00:00Z","context":{}}}""").RootElement);
        Assert.Empty(errors);
        return (
            new Generator(new HttpClient(handler), new DummyCredential(), "https://example.test/api/projects/p/", "gpt-test", NullLogger<Generator>.Instance),
            new A2uiBuilderTransaction(document, DateTimeOffset.UnixEpoch),
            new A2uiBuilderTurnContext(document.SessionId, "trn_0001", 0, input!),
            handler);
    }

    [Fact]
    public async Task RunsTheReadUpdateSubmitLoopAndReportsProgressAndUsage()
    {
        var document = await A2uiBuilderContractTests.CreateDocument(new A2uiBuilderTestHost());
        var (model, transaction, context, handler) = await SetUpAsync(
            Ok(ToolCall("read_builder_state", "{}", 1000, 10)),
            Ok(ToolCall("update_health_model_domain", A2uiBuilderContractTests.ModelDomain(document.State), 1200, 300)),
            Ok(ToolCall("submit_a2ui_messages", SubmitArguments(A2uiBuilderContractTests.GoodSurface), 1500, 400)));
        var progress = new List<TurnProgressEvent>();

        var proposal = await model.GenerateTurnAsync(context, transaction, CancellationToken.None, item => { progress.Add(item); return ValueTask.CompletedTask; });

        Assert.Single(proposal.Messages);
        Assert.Equal("I updated the model.", proposal.AssistantReply);
        Assert.Equal(0, proposal.RepairAttempts);
        Assert.Equal(new[] { "model_round", "tool_call", "model_round", "tool_call", "compiling_preview", "model_round", "tool_call", "validating_a2ui" }, progress.Select(item => item.Stage).ToArray());
        Assert.Equal(new int?[] { 1, 1, 2, 2, 2, 3, 3, 3 }, progress.Select(item => item.Round).ToArray());
        Assert.Equal(new TurnUsage(3700, 710, 4410, proposal.Usage!.LatencyMs, 30, 15), proposal.Usage);
        Assert.NotNull(transaction.Accepted);

        // Every request holds the frozen loop settings, the three tools and the growing tool history.
        Assert.Equal(3, handler.Requests.Count);
        Assert.All(handler.Requests, request =>
        {
            Assert.Equal("gpt-test", request["model"]!.GetValue<string>());
            Assert.Equal("required", request["tool_choice"]!.GetValue<string>());
            Assert.False(request["parallel_tool_calls"]!.GetValue<bool>());
            Assert.False(request["store"]!.GetValue<bool>());
            Assert.Equal(16384, request["max_output_tokens"]!.GetValue<int>());
            Assert.Equal(Prompt.System, request["instructions"]!.GetValue<string>());
            Assert.Equal(FrozenTools, request["tools"]!.AsArray().Select(tool => tool!["name"]!.GetValue<string>()).ToArray());
        });
        Assert.Equal(4, handler.Requests[1]["input"]!.AsArray().Count); // the turn input, then reasoning, call and output of round 1
        Assert.Contains("\"baseRevision\":0", handler.Requests[0]["input"]![0]!["content"]!.GetValue<string>());
        Assert.Contains("analyze_workload", handler.Requests[0]["input"]![0]!["content"]!.GetValue<string>());
        var output = handler.Requests[2]["input"]!.AsArray().Last()!;
        Assert.Equal("function_call_output", output["type"]!.GetValue<string>());
        Assert.True(JsonNode.Parse(output["output"]!.GetValue<string>())!["accepted"]!.GetValue<bool>());
        Assert.All(handler.Tokens, token => Assert.Equal("unused", token));
    }

    [Fact]
    public async Task FeedsExactErrorsBackAndAcceptsTheRepair()
    {
        var (model, transaction, context, handler) = await SetUpAsync(
            Ok(ToolCall("submit_a2ui_messages", SubmitArguments(BadReserved))),
            Ok(ToolCall("submit_a2ui_messages", "{\"messages\":")),
            Ok(ToolCall("submit_a2ui_messages", SubmitArguments(A2uiBuilderContractTests.GoodSurface))));

        var proposal = await model.GenerateTurnAsync(context, transaction, CancellationToken.None);

        Assert.Equal(2, proposal.RepairAttempts);
        var first = JsonNode.Parse(handler.Requests[1]["input"]!.AsArray().Last()!["output"]!.GetValue<string>())!;
        Assert.False(first["accepted"]!.GetValue<bool>());
        Assert.Equal("RESERVED_DATA_PATH", first["errors"]![0]!["code"]!.GetValue<string>());
        Assert.Equal("/messages/0/updateDataModel/path", first["errors"]![0]!["path"]!.GetValue<string>());
        Assert.Equal(0, first["repairAttempt"]!.GetValue<int>());
        var second = JsonNode.Parse(handler.Requests[2]["input"]!.AsArray().Last()!["output"]!.GetValue<string>())!;
        Assert.Equal(1, second["repairAttempt"]!.GetValue<int>());
        Assert.Contains("not valid JSON", second["errors"]![0]!["message"]!.GetValue<string>());
    }

    public static IEnumerable<object[]> FailedLoops()
    {
        string Read() => ToolCall("read_builder_state", "{}");
        string Bad() => ToolCall("submit_a2ui_messages", SubmitArguments(BadReserved));
        return
        [
            ["four rejected submissions", new[] { Bad(), Bad(), Bad(), Bad() }, 4, "repair attempts"],
            ["max rounds without a submission", Enumerable.Range(0, 14).Select(_ => Read()).ToArray(), 14, "tool rounds"],
            ["a text answer without a tool call", new[] { TextAnswer, TextAnswer, TextAnswer }, 3, "without submitting"],
            ["an output without an array", new[] { """{"usage":{}}""" }, 1, "output array"],
            ["a response that is not an object", new[] { "[]" }, 1, "output array"],
            ["a response that is not JSON", new[] { "<html>secret-host.internal</html>" }, 1, "not valid JSON"]
        ];
    }

    private const string TextAnswer = """{"output":[{"type":"reasoning","id":"rs_text","summary":[]},{"type":"message","content":[{"type":"output_text","text":"Done."}]}]}""";

    [Theory]
    [InlineData(1)]
    [InlineData(2)]
    public async Task NudgesAModelThatAnswersWithoutAToolCallAndAcceptsItsNextSubmission(int nudges)
    {
        var (model, transaction, context, handler) = await SetUpAsync([.. Enumerable.Repeat(Ok(TextAnswer), nudges), Ok(ToolCall("submit_a2ui_messages", SubmitArguments(A2uiBuilderContractTests.GoodSurface)))]);

        var proposal = await model.GenerateTurnAsync(context, transaction, CancellationToken.None);

        Assert.Single(proposal.Messages);
        Assert.Equal(nudges + 1, handler.Requests.Count);
        var input = handler.Requests[^1]["input"]!.AsArray();
        var nudge = input.Skip(1).ToArray();
        Assert.Equal(nudges, nudge.Length); // the turn input, then only the nudges: the reasoning of a round without a tool call is dropped
        Assert.All(nudge, item =>
        {
            Assert.Equal("user", item!["role"]!.GetValue<string>());
            Assert.Equal("You did not invoke a tool. Call update_health_model_domain or submit_a2ui_messages now.", item["content"]!.GetValue<string>());
        });
    }

    [Theory]
    [MemberData(nameof(FailedLoops))]
    public async Task StopsWithoutAProposalWhenTheModelCannotFinish(string name, string[] bodies, int requests, string expectedMessage)
    {
        var (model, transaction, context, handler) = await SetUpAsync([.. bodies.Select(Ok)]);

        var failure = await Assert.ThrowsAsync<A2uiBuilderTurnException>(() => model.GenerateTurnAsync(context, transaction, CancellationToken.None));

        Assert.Contains(expectedMessage, failure.Message);
        Assert.DoesNotContain("secret-host", failure.Message);
        Assert.True(requests == handler.Requests.Count, $"{name}: {handler.Requests.Count} requests.");
        Assert.Null(transaction.Accepted);
        if (name == "four rejected submissions")
        {
            Assert.Equal(3, failure.Errors.Max(error => error.RepairAttempt));
            Assert.All(failure.Errors, error => Assert.False(error.Repairable));
        }
    }

    [Fact]
    public async Task FailsWhenTheModelEndpointFails()
    {
        var (model, transaction, context, _) = await SetUpAsync((HttpStatusCode.InternalServerError, """{"error":"boom"}"""));

        var failure = await Assert.ThrowsAsync<A2uiBuilderTurnException>(() => model.GenerateTurnAsync(context, transaction, CancellationToken.None));

        Assert.Contains("HTTP 500", failure.Message);
    }

    [Theory]
    [InlineData("unreachable")]
    [InlineData("timeout")]
    public async Task ReportsTransportFailuresWithoutLeakingTheEndpoint(string kind)
    {
        Exception failure = kind == "unreachable" ? new HttpRequestException("no route to secret-host.internal") : new TaskCanceledException("timed out at secret-host.internal");
        var (model, transaction, context, _) = await SetUpAsync(failure);

        var thrown = await Assert.ThrowsAsync<A2uiBuilderTurnException>(() => model.GenerateTurnAsync(context, transaction, CancellationToken.None));

        Assert.DoesNotContain("secret-host", thrown.Message);
        Assert.Contains(kind == "unreachable" ? "unreachable" : "timed out", thrown.Message);
    }

    [Theory]
    [InlineData("unavailable")]
    [InlineData("failed")]
    public async Task ReportsAFailedSignInToFoundryWithoutLeakingIt(string kind)
    {
        Exception failure = SignInFailure(typeof(TokenCredential).Assembly, kind);
        var (_, transaction, context, handler) = await SetUpAsync(Ok("{}"));
        var model = new Generator(new HttpClient(handler), new ThrowingCredential(failure), "https://example.test/api/projects/p/", "gpt-test", NullLogger<Generator>.Instance);

        var thrown = await Assert.ThrowsAsync<A2uiBuilderTurnException>(() => model.GenerateTurnAsync(context, transaction, CancellationToken.None));

        Assert.DoesNotContain("secret-host", thrown.Message);
        Assert.Contains("sign-in", thrown.Message);
        Assert.Empty(handler.Requests);
    }

    [Fact]
    public async Task AnswersUnknownToolsAndBadArgumentsWithoutThrowing()
    {
        var document = await A2uiBuilderContractTests.CreateDocument(new A2uiBuilderTestHost());
        var executor = new Executor(new A2uiBuilderTransaction(document, DateTimeOffset.UnixEpoch));

        Assert.Contains("Unknown tool", executor.Execute("delete_everything", "{}"));
        var update = JsonNode.Parse(executor.Execute("update_health_model_domain", "{\"mutations\":[{\"type\":\"select_resources\",\"resourceIds\":[\"/subscriptions/x/resourceGroups/y/providers/Microsoft.Web/sites/nope\"]}]}"))!;
        Assert.False(update["accepted"]!.GetValue<bool>());
        Assert.Equal("UNKNOWN_RESOURCE", update["domainErrors"]![0]!["code"]!.GetValue<string>());
        Assert.Equal("/mutations/0/resourceIds/0", update["domainErrors"]![0]!["path"]!.GetValue<string>());
        var none = JsonNode.Parse(executor.Execute("update_health_model_domain", "{}"))!;
        Assert.Equal("/mutations", none["domainErrors"]![0]!["path"]!.GetValue<string>());
        Assert.False(JsonNode.Parse(executor.Execute("update_health_model_domain", "{\"mutations\":["))!["accepted"]!.GetValue<bool>());

        // The state the model reads keeps the surface components and cuts the replayed messages.
        var read = JsonNode.Parse(executor.Execute("read_builder_state", "{}"))!;
        Assert.Equal(0, read["revision"]!.GetValue<int>());
        Assert.Empty(read["state"]!["surface"]!["messages"]!.AsArray());
        Assert.True(read["state"]!["surface"]!["components"]!.AsArray().Count > 5);
        Assert.Empty(A2uiSchemaRegistry.Shared.ValidateWire("BuilderSessionSnapshot", JsonDocument.Parse(JsonSerializer.Serialize(BuilderSnapshot(document), A2uiJson.Options)).RootElement));
    }

    public static IEnumerable<object[]> RejectedDomainBatches() =>
    [
        ["an unknown resource", """{"mutations":[{"type":"select_resources","resourceIds":["/subscriptions/x/resourceGroups/y/providers/Microsoft.Web/sites/nope"]}]}""", false],
        ["a metric signal with its rules only inside the definition",
         """{"mutations":[{"type":"add_signal","flowId":"f","componentId":"c","signal":{"id":"s-1","name":"x","kind":"AzureResourceMetric","resourceId":"/subscriptions/x/resourceGroups/y/providers/Microsoft.Web/sites/nope","definition":{"id":"m","displayName":"m","metricNamespace":"n","metricName":"n","aggregationType":"Total","timeGrain":"PT5M","refreshInterval":"PT5M","dataUnit":"Count","evaluationRules":{"unhealthyRule":{"operator":"GreaterThan","threshold":1}}}}}]}""",
         true],
        ["arguments that are not JSON", "{\"mutations\":[", false],
        ["no mutations", "{}", false]
    ];

    [Theory]
    [MemberData(nameof(RejectedDomainBatches))]
    public async Task TellsTheModelThatARejectedDomainBatchIsAtomicAndMustBeSentWholeAgain(string name, string arguments, bool mentionsSiblingRules)
    {
        var executor = new Executor(new A2uiBuilderTransaction(await A2uiBuilderContractTests.CreateDocument(new A2uiBuilderTestHost()), DateTimeOffset.UnixEpoch));

        var output = JsonNode.Parse(executor.Execute("update_health_model_domain", arguments))!;

        Assert.False(output["accepted"]!.GetValue<bool>(), name);
        var hint = output["hint"]!.GetValue<string>();
        Assert.Contains("rolled back", hint);
        Assert.Contains("COMPLETE batch", hint);
        Assert.True(mentionsSiblingRules == hint.Contains("evaluationRules at the top level of the signal, as a sibling of definition"), $"{name}: {hint}");
    }

    [Fact]
    public async Task AddsNoHintToAnAcceptedDomainBatch()
    {
        var document = await A2uiBuilderContractTests.CreateDocument(new A2uiBuilderTestHost());
        var executor = new Executor(new A2uiBuilderTransaction(document, DateTimeOffset.UnixEpoch));

        var output = JsonNode.Parse(executor.Execute("update_health_model_domain", A2uiBuilderContractTests.ModelDomain(document.State)))!;

        Assert.True(output["accepted"]!.GetValue<bool>());
        Assert.Null(output["hint"]);
    }

    private static BuilderSessionSnapshot BuilderSnapshot(A2uiBuilderSessionDocument document) => BuilderSessionSnapshot.From(document, "\"1\"");

    // ---- Azure discovery ----

    private sealed class ArmHandler(Func<HttpRequestMessage, (HttpStatusCode, string)> respond) : HttpMessageHandler
    {
        public List<(HttpMethod Method, string Url, string? Token)> Requests { get; } = [];

        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
        {
            Requests.Add((request.Method, request.RequestUri!.ToString(), request.Headers.Authorization?.Parameter));
            var (status, body) = respond(request);
            return Task.FromResult(new HttpResponseMessage(status) { Content = new StringContent(body, Encoding.UTF8, "application/json") });
        }
    }

    private const string Sub = "11111111-1111-4111-8111-111111111111";
    private const string Rg = "rg-live-demo";

    private static string Item(string type, string name, string? tags = null) =>
        "{\"id\":\"" + $"/subscriptions/{Sub}/resourceGroups/{Rg}/providers/{type}/{name}" + "\",\"name\":\"" + name + "\",\"type\":\"" + type + "\",\"location\":\"eastus2\""
        + (tags is null ? "" : ",\"tags\":" + tags) + "}";

    private static string Page(string[] items, string? next = null) =>
        "{\"value\":[" + string.Join(",", items) + "]" + (next is null ? "" : ",\"nextLink\":\"" + next + "\"") + "}";

    private static AzureResourceDiscoveryService Service(ArmHandler handler, params (string Key, string? Value)[] settings) =>
        new(new HttpClient(handler), new DummyCredential(), new ConfigurationBuilder().AddInMemoryCollection(settings.ToDictionary(item => item.Key, item => item.Value)).Build());

    [Fact]
    public async Task DiscoversAResourceGroupReadOnlyAcrossPagesWithoutHealthModels()
    {
        var handler = new ArmHandler(request => request.RequestUri!.Query.Contains("page=2")
            ? (HttpStatusCode.OK, Page([Item("Microsoft.Storage/storageAccounts", "stdata"), Item("microsoft.cloudhealth/healthmodels", "hm-two"), Item("Microsoft.CloudHealth/healthmodels/entities", "e1")]))
            : (HttpStatusCode.OK, Page(
                [Item("Microsoft.App/containerApps", "api", "{\"env\":\"prod\",\"role\":\"custom\"}"), Item("Microsoft.CloudHealth/healthmodels", "hm-one"),
                 "{\"id\":\"nope\",\"name\":\"bad\",\"type\":\"X/y\"}", "42", "null", Item("Microsoft.Network/networkInterfaces", "nic1")],
                "https://management.azure.com/next?page=2")));
        var service = Service(handler);
        var configured = Service(handler, ("A2uiBuilder:AllowAnyScope", "true"));

        Assert.Null(service.DefaultScope);
        var resources = await configured.DiscoverAsync(Sub, Rg, CancellationToken.None);

        Assert.Equal(new[] { "api", "nic1", "stdata" }, resources.Select(resource => resource.Name).Order().ToArray());
        Assert.DoesNotContain(resources, resource => A2uiBuilderAgent.IsHealthModel(resource.Type));
        Assert.All(handler.Requests, request => Assert.Equal(HttpMethod.Get, request.Method));
        Assert.All(handler.Requests, request => Assert.Equal("unused", request.Token));
        Assert.Equal($"https://management.azure.com/subscriptions/{Sub}/resourceGroups/{Rg}/resources?api-version=2024-03-01", handler.Requests[0].Url);
        Assert.Equal(2, handler.Requests.Count);

        var api = resources.Single(resource => resource.Name == "api");
        Assert.Equal(Rg, api.ResourceGroup);
        Assert.Equal("Unknown", api.AvailabilityState);
        Assert.Equal("prod", api.Tags!["env"]);
        Assert.Equal("custom", api.Tags["role"]);
        Assert.Equal("other", resources.Single(resource => resource.Name == "nic1").Tags!["role"]);
        Assert.Equal("data", resources.Single(resource => resource.Name == "stdata").Tags!["role"]);
        Assert.NotEmpty(api.Metrics);
        Assert.All(api.Metrics, metric => Assert.Null(metric.ObservedValue));
        Assert.Empty(resources.Single(resource => resource.Name == "nic1").Metrics);
        foreach (var resource in resources)
            Assert.Empty(A2uiSchemaRegistry.Shared.ValidateStateDefinition("AzureResource", A2uiJson.ToElement(resource)));
    }

    [Theory]
    [InlineData("https://evil.example/steal")]
    [InlineData("http://management.azure.com/next")]
    [InlineData("https://management.azure.com:8443/next")]
    [InlineData("https://user:secret@management.azure.com/next")]
    public async Task DoesNotFollowAPageLinkThatCouldCarryTheTokenAway(string nextLink)
    {
        var handler = new ArmHandler(_ => (HttpStatusCode.OK, Page([Item("Microsoft.Storage/storageAccounts", "stdata")], nextLink)));

        var resources = await Service(handler, ("A2uiBuilder:AllowAnyScope", "true")).DiscoverAsync(Sub, Rg, CancellationToken.None);

        Assert.Single(resources);
        Assert.Single(handler.Requests);
    }

    public static IEnumerable<object[]> UnsafeScopes() =>
    [
        ["a group of two dots", Sub, ".."],
        ["a group of one dot", Sub, "."],
        ["a group that ends with a dot", Sub, "rg."],
        ["a group with a slash", Sub, "a/b"],
        ["a group with a backslash", Sub, "a\\b"],
        ["an empty group", Sub, ""],
        ["a group of 91 characters", Sub, new string('g', 91)],
        ["a subscription that is not a GUID", "not-a-guid", Rg],
        ["a subscription in braces", "{" + Sub + "}", Rg],
        ["a subscription without hyphens", Sub.Replace("-", ""), Rg],
        ["a subscription with a path", Sub + "/..", Rg]
    ];

    [Theory]
    [MemberData(nameof(UnsafeScopes))]
    public async Task RefusesAScopeThatCouldChangeTheArmPathBeforeItSendsAnyRequest(string name, string subscription, string group)
    {
        var handler = new ArmHandler(_ => (HttpStatusCode.OK, """{"value":[]}"""));

        var failure = await Assert.ThrowsAsync<AzureDiscoveryException>(() =>
            Service(handler, ("A2uiBuilder:AllowAnyScope", "true")).DiscoverAsync(subscription, group, CancellationToken.None));

        Assert.True(failure.Status == HttpStatusCode.BadRequest, name);
        Assert.Empty(handler.Requests);
    }

    [Theory]
    [InlineData("credential unavailable")]
    [InlineData("authentication failed")]
    [InlineData("network failure")]
    [InlineData("timeout")]
    [InlineData("reply that is not JSON")]
    [InlineData("reply that is not an object")]
    public async Task MapsIdentityNetworkAndReplyFailuresToABadGatewayWithoutLeakingThem(string kind)
    {
        var handler = new ArmHandler(_ => kind switch
        {
            "network failure" => throw new HttpRequestException("no route to secret-host.internal"),
            "timeout" => throw new TaskCanceledException("timed out at secret-host.internal"),
            "reply that is not JSON" => (HttpStatusCode.OK, "<html>secret-host.internal</html>"),
            "reply that is not an object" => (HttpStatusCode.OK, "[1]"),
            _ => (HttpStatusCode.OK, """{"value":[]}""")
        });
        TokenCredential credential = kind switch
        {
            "credential unavailable" => new ThrowingCredential(SignInFailure(Assembly.Load("Azure.Identity"), "unavailable")),
            "authentication failed" => new ThrowingCredential(SignInFailure(Assembly.Load("Azure.Identity"), "failed")),
            _ => new DummyCredential()
        };
        var service = new AzureResourceDiscoveryService(new HttpClient(handler), credential,
            new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?> { ["A2uiBuilder:AllowAnyScope"] = "true" }).Build());

        var failure = await Assert.ThrowsAsync<AzureDiscoveryException>(() => service.DiscoverAsync(Sub, Rg, CancellationToken.None));

        Assert.Equal(HttpStatusCode.BadGateway, failure.Status);
        Assert.DoesNotContain("secret", failure.Message);
    }

    [Fact]
    public async Task LetsTheCancellationOfTheCallerThrough()
    {
        using var caller = new CancellationTokenSource();
        var handler = new ArmHandler(_ =>
        {
            caller.Cancel();
            throw new TaskCanceledException();
        });

        await Assert.ThrowsAnyAsync<OperationCanceledException>(() =>
            Service(handler, ("A2uiBuilder:AllowAnyScope", "true")).DiscoverAsync(Sub, Rg, caller.Token));
    }

    public static IEnumerable<object?[]> Scopes() =>
    [
        ["configured and matching", Sub, Rg, Sub, Rg, null, true],
        ["configured and matching with other case", Sub, "RG-LIVE-DEMO", Sub.ToUpperInvariant(), Rg, null, true],
        ["configured and another group", Sub, "rg-other", Sub, Rg, null, false],
        ["configured and another subscription", "22222222-2222-4222-8222-222222222222", Rg, Sub, Rg, null, false],
        ["not configured", Sub, Rg, null, null, null, false],
        ["only the subscription configured", Sub, Rg, Sub, null, null, false],
        ["not configured but any scope allowed", Sub, Rg, null, null, "true", true],
        ["configured and any scope allowed", "22222222-2222-4222-8222-222222222222", "rg-other", Sub, Rg, "true", true]
    ];

    [Theory]
    [MemberData(nameof(Scopes))]
    public async Task LimitsDiscoveryToTheConfiguredScope(string name, string subscription, string group, string? defaultSubscription, string? defaultGroup, string? allowAny, bool allowed)
    {
        var handler = new ArmHandler(_ => (HttpStatusCode.OK, """{"value":[]}"""));
        var service = Service(handler, ("AZURE_SUBSCRIPTION_ID", defaultSubscription), ("AZURE_RESOURCE_GROUP", defaultGroup), ("A2uiBuilder:AllowAnyScope", allowAny));

        if (allowed)
            Assert.Empty(await service.DiscoverAsync(subscription, group, CancellationToken.None));
        else
        {
            var failure = await Assert.ThrowsAsync<AzureDiscoveryException>(() => service.DiscoverAsync(subscription, group, CancellationToken.None));
            Assert.Equal(HttpStatusCode.Forbidden, failure.Status);
            Assert.Empty(handler.Requests);
        }

        Assert.True((defaultSubscription is not null && defaultGroup is not null) == (service.DefaultScope is not null), name);
    }

    [Fact]
    public async Task ListsAllReadableResourceGroupsAcrossEnabledSubscriptionsWhenAnyScopeIsAllowed()
    {
        const string sub2 = "22222222-2222-4222-8222-222222222222";
        const string disabledSub = "33333333-3333-4333-8333-333333333333";
        var handler = new ArmHandler(request =>
        {
            var url = request.RequestUri!.ToString();
            if (url.Contains("/subscriptions?api-version="))
            {
                return (HttpStatusCode.OK,
                    $$"""{"value":[{"subscriptionId":"{{Sub}}","displayName":"Primary","state":"Enabled"},{"subscriptionId":"{{sub2}}","displayName":"Blocked","state":"Enabled"},{"subscriptionId":"{{disabledSub}}","displayName":"Disabled","state":"Disabled"}]}""");
            }
            if (url.Contains($"/subscriptions/{Sub}/resourcegroups"))
            {
                return url.Contains("page=2")
                    ? (HttpStatusCode.OK, """{"value":[{"name":"rg-alpha","location":"swedencentral"}]}""")
                    : (HttpStatusCode.OK, """{"value":[{"name":"rg-zeta","location":"eastus2"}],"nextLink":"https://management.azure.com/subscriptions/""" + Sub + """/resourcegroups?page=2"}""");
            }
            if (url.Contains($"/subscriptions/{sub2}/resourcegroups"))
                return (HttpStatusCode.Forbidden, """{"error":{"code":"AuthorizationFailed"}}""");
            return (HttpStatusCode.NotFound, "{}");
        });

        var groups = await Service(handler, ("A2uiBuilder:AllowAnyScope", "true")).ListResourceGroupsAsync(CancellationToken.None);

        Assert.Equal(new[] { "rg-alpha", "rg-zeta" }, groups.Select(group => group.ResourceGroup).ToArray());
        Assert.All(groups, group => Assert.Equal("Primary", group.SubscriptionName));
        Assert.All(handler.Requests, request => Assert.Equal(HttpMethod.Get, request.Method));
        Assert.DoesNotContain(handler.Requests, request => request.Url.Contains(disabledSub));
    }

    [Fact]
    public async Task ListsOnlyDefaultScopeWhenAnyScopeIsDisabled()
    {
        var handler = new ArmHandler(_ => (HttpStatusCode.OK, """{"value":[]}"""));

        var groups = await Service(handler, ("AZURE_SUBSCRIPTION_ID", Sub), ("AZURE_RESOURCE_GROUP", Rg)).ListResourceGroupsAsync(CancellationToken.None);

        var single = Assert.Single(groups);
        Assert.Equal(Sub, single.SubscriptionId);
        Assert.Equal(Rg, single.ResourceGroup);
        Assert.Empty(handler.Requests);

        var unconfigured = await Assert.ThrowsAsync<AzureDiscoveryException>(() => Service(handler).ListResourceGroupsAsync(CancellationToken.None));
        Assert.Equal(HttpStatusCode.Forbidden, unconfigured.Status);
    }

    [Theory]
    [InlineData(HttpStatusCode.NotFound, HttpStatusCode.NotFound)]
    [InlineData(HttpStatusCode.Forbidden, HttpStatusCode.BadGateway)]
    [InlineData(HttpStatusCode.InternalServerError, HttpStatusCode.BadGateway)]
    public async Task MapsAzureErrorsWithoutLeakingTheirBodies(HttpStatusCode azure, HttpStatusCode expected)
    {
        var handler = new ArmHandler(_ => (azure, """{"error":{"message":"secret detail"}}"""));

        var failure = await Assert.ThrowsAsync<AzureDiscoveryException>(() =>
            Service(handler, ("A2uiBuilder:AllowAnyScope", "true")).DiscoverAsync(Sub, Rg, CancellationToken.None));

        Assert.Equal(expected, failure.Status);
        Assert.DoesNotContain("secret", failure.Message);
    }

    [Fact]
    public async Task OffersTheDefaultScopeThatTheEnvironmentNames()
    {
        var service = Service(new ArmHandler(_ => (HttpStatusCode.OK, "{}")), ("AZURE_SUBSCRIPTION_ID", Sub), ("AZURE_RESOURCE_GROUP", Rg));

        Assert.Equal(new AzureDefaultScope(Sub, Rg), service.DefaultScope);
        await Task.CompletedTask;
    }

    // ---- Entra OBO ----

    private const string HomeTenant = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
    private const string GuestTenant = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
    private const string ClientId = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
    private const string UserOid = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";

    private static string Base64Url(byte[] bytes) =>
        Convert.ToBase64String(bytes).TrimEnd('=').Replace('+', '-').Replace('/', '_');

    private static string SignJwt(System.Security.Cryptography.RSA rsa, string kid, object payload)
    {
        var headerJson = JsonSerializer.Serialize(new { alg = "RS256", typ = "JWT", kid });
        var payloadJson = JsonSerializer.Serialize(payload);
        var head = Base64Url(Encoding.UTF8.GetBytes(headerJson));
        var body = Base64Url(Encoding.UTF8.GetBytes(payloadJson));
        var sig = rsa.SignData(Encoding.ASCII.GetBytes($"{head}.{body}"), System.Security.Cryptography.HashAlgorithmName.SHA256, System.Security.Cryptography.RSASignaturePadding.Pkcs1);
        return $"{head}.{body}.{Base64Url(sig)}";
    }

    public static IEnumerable<object[]> RejectedEntraClaims()
    {
        var now = DateTimeOffset.UtcNow.ToUnixTimeSeconds();
        return
        [
            ["personal Microsoft account", new { tid = EntraTokenRules.ConsumersTenantId, iss = $"{EntraTokenRules.AuthorityHost}/{EntraTokenRules.ConsumersTenantId}/v2.0", aud = $"api://{ClientId}", oid = UserOid, scp = "access_as_user", exp = now + 600 }, HttpStatusCode.Forbidden, "personal_account"],
            ["disallowed tenant", new { tid = GuestTenant, iss = $"{EntraTokenRules.AuthorityHost}/{GuestTenant}/v2.0", aud = ClientId, oid = UserOid, scp = "access_as_user", exp = now + 600 }, HttpStatusCode.Forbidden, "tenant_not_allowed"],
            ["wrong issuer", new { tid = HomeTenant, iss = "https://evil.example/v2.0", aud = ClientId, oid = UserOid, scp = "access_as_user", exp = now + 600 }, HttpStatusCode.Unauthorized, "issuer"],
            ["wrong audience", new { tid = HomeTenant, iss = $"{EntraTokenRules.AuthorityHost}/{HomeTenant}/v2.0", aud = "other-app", oid = UserOid, scp = "access_as_user", exp = now + 600 }, HttpStatusCode.Unauthorized, "audience"],
            ["expired token", new { tid = HomeTenant, iss = $"{EntraTokenRules.AuthorityHost}/{HomeTenant}/v2.0", aud = ClientId, oid = UserOid, scp = "access_as_user", exp = now - 600 }, HttpStatusCode.Unauthorized, "expired"],
            ["app-only token", new { tid = HomeTenant, iss = $"{EntraTokenRules.AuthorityHost}/{HomeTenant}/v2.0", aud = ClientId, oid = UserOid, idtyp = "app", roles = new[] { "Admin" }, exp = now + 600 }, HttpStatusCode.Unauthorized, "app_only"],
            ["missing scope", new { tid = HomeTenant, iss = $"{EntraTokenRules.AuthorityHost}/{HomeTenant}/v2.0", aud = ClientId, oid = UserOid, scp = "other_scope", exp = now + 600 }, HttpStatusCode.Unauthorized, "scope"]
        ];
    }

    [Theory]
    [MemberData(nameof(RejectedEntraClaims))]
    public void RejectsInvalidEntraTokenClaims(string name, object payload, HttpStatusCode expectedStatus, string expectedCode)
    {
        var rules = new EntraTokenRules(HomeTenant, ClientId, "access_as_user", new HashSet<string>(StringComparer.OrdinalIgnoreCase) { HomeTenant });
        using var doc = JsonDocument.Parse(JsonSerializer.Serialize(payload));

        var ex = Assert.Throws<EntraAuthException>(() => EntraJwtChecks.CheckClaims(doc.RootElement, "raw", rules, DateTimeOffset.UtcNow));

        Assert.True(ex.Status == expectedStatus, name);
        Assert.Equal(expectedCode, ex.ErrorCode);
    }

    [Fact]
    public async Task ValidatesRs256BearerTokenAndExchangesForArmTokenUsingFederatedManagedIdentityAssertion()
    {
        using var rsa = System.Security.Cryptography.RSA.Create(2048);
        var pub = rsa.ExportParameters(false);
        var now = DateTimeOffset.UtcNow.ToUnixTimeSeconds();
        var userJwt = SignJwt(rsa, "kid-1", new
        {
            tid = HomeTenant,
            iss = $"{EntraTokenRules.AuthorityHost}/{HomeTenant}/v2.0",
            aud = $"api://{ClientId}",
            oid = UserOid,
            scp = "access_as_user",
            name = "Ada Lovelace",
            exp = now + 1800
        });

        var oboBodies = new List<string>();
        var oboHandler = new ArmHandler(request =>
        {
            oboBodies.Add(request.Content!.ReadAsStringAsync().GetAwaiter().GetResult());
            return (HttpStatusCode.OK, """{"access_token":"arm-obo-token","expires_in":3600}""");
        });
        var config = new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?>
        {
            ["ENTRA_TENANT_ID"] = HomeTenant,
            ["ENTRA_CLIENT_ID"] = ClientId,
            ["ENTRA_API_SCOPE"] = $"api://{ClientId}/access_as_user"
        }).Build();

        var obo = new EntraOboService(
            new HttpClient(oboHandler),
            config,
            assertionCredential: new DummyCredential(),
            keyResolver: (kid, _) => Task.FromResult<System.Security.Cryptography.RSAParameters?>(kid == "kid-1" ? pub : null));

        Assert.True(obo.IsEntraEnabled);
        Assert.Equal("entra", obo.Config.AuthMode);

        var httpContext = new Microsoft.AspNetCore.Http.DefaultHttpContext();
        httpContext.Request.Headers.Authorization = $"Bearer {userJwt}";
        var userCredential = await obo.ResolveUserAzureCredentialAsync(httpContext, CancellationToken.None);
        Assert.NotNull(userCredential);

        // User OBO credential lists resource groups via ARM even when AllowAnyScope is false on the service.
        var armHandler = new ArmHandler(request =>
        {
            var url = request.RequestUri!.ToString();
            if (url.Contains("/subscriptions?api-version="))
                return (HttpStatusCode.OK, $$"""{"value":[{"subscriptionId":"{{Sub}}","displayName":"My Sub","state":"Enabled"}]}""");
            return (HttpStatusCode.OK, """{"value":[{"name":"rg-my-own","location":"swedencentral"}]}""");
        });
        var discovery = Service(armHandler);

        var groups = await discovery.ListResourceGroupsAsync(CancellationToken.None, userCredential);

        var only = Assert.Single(groups);
        Assert.Equal("rg-my-own", only.ResourceGroup);
        Assert.All(armHandler.Requests, req => Assert.Equal("arm-obo-token", req.Token));
        Assert.Single(oboBodies);
        Assert.Contains("grant_type=urn%3Aietf%3Aparams%3Aoauth%3Agrant-type%3Ajwt-bearer", oboBodies[0]);
        Assert.Contains("requested_token_use=on_behalf_of", oboBodies[0]);
        Assert.Contains("client_assertion=unused", oboBodies[0]);
        Assert.Contains("scope=https%3A%2F%2Fmanagement.azure.com%2Fuser_impersonation", oboBodies[0]);

        // Second call uses the cached OBO ARM token without hitting Entra again.
        await discovery.ListResourceGroupsAsync(CancellationToken.None, userCredential);
        Assert.Single(oboBodies);
    }

    [Theory]
    [InlineData("""{"error":"consent_required","error_codes":[65001]}""", HttpStatusCode.Forbidden, "consent_required", false)]
    [InlineData("""{"error":"interaction_required","error_codes":[50076],"claims":"{\"access_token\":{\"acrs\":{\"essential\":true}}}"}""", HttpStatusCode.Unauthorized, "interaction_required", true)]
    public void MapsEntraOboErrorPayloadsToStructuredFailures(string json, HttpStatusCode expectedStatus, string expectedCode, bool hasClaims)
    {
        using var doc = JsonDocument.Parse(json);

        var ex = EntraOboService.MapOboFailure(doc.RootElement);

        Assert.Equal(expectedStatus, ex.Status);
        Assert.Equal(expectedCode, ex.ErrorCode);
        Assert.Equal(hasClaims, !string.IsNullOrEmpty(ex.Claims));
    }

    private sealed class DummyCredential : TokenCredential
    {
        public override AccessToken GetToken(TokenRequestContext requestContext, CancellationToken cancellationToken) =>
            new("unused", DateTimeOffset.UtcNow.AddHours(1));

        public override ValueTask<AccessToken> GetTokenAsync(TokenRequestContext requestContext, CancellationToken cancellationToken) =>
            ValueTask.FromResult(new AccessToken("unused", DateTimeOffset.UtcNow.AddHours(1)));
    }

    private sealed class ThrowingCredential(Exception failure) : TokenCredential
    {
        public override AccessToken GetToken(TokenRequestContext requestContext, CancellationToken cancellationToken) => throw failure;

        public override ValueTask<AccessToken> GetTokenAsync(TokenRequestContext requestContext, CancellationToken cancellationToken) => throw failure;
    }

    /// <summary>
    /// The test project sees two copies of the sign-in exceptions: one in Azure.Core 1.65 and one in Azure.Identity 1.18.
    /// The agent is built against the first copy and the API against the second, so the test makes the copy that its target catches.
    /// </summary>
    private static Exception SignInFailure(Assembly assembly, string kind) => (Exception)Activator.CreateInstance(
        assembly.GetType(kind == "unavailable" ? "Azure.Identity.CredentialUnavailableException" : "Azure.Identity.AuthenticationFailedException", throwOnError: true)!,
        "no login for secret-host.internal")!;
}
