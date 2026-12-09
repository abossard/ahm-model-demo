extern alias AgentApp;

using System.Net;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using DecGenUiLab.Core;
using DecGenUiLab.Core.A2ui;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.Extensions.Configuration;
using Xunit;
using Executor = AgentApp::DecGenUiLab.Agent.A2ui.A2uiBuilderToolExecutor;

namespace DecGenUiLab.Backend.Tests;

public sealed class A2uiBuilderContractTests
{
    private static readonly TimeSpan TestTimeout = TimeSpan.FromSeconds(30);
    private const string Subscription = "11111111-1111-4111-8111-111111111111";
    private const string Group = "rg-live-demo";

    private static readonly StarterWorkloadCatalog Starters =
        StarterWorkloadCatalog.Parse(File.ReadAllText(Path.Combine(AppContext.BaseDirectory, "a2ui", "starter-workloads.json")));

    // ---- messages the scripted model submits ----

    private const string Strip = """{"id":"strip","component":"HealthMilestoneStrip","milestones":{"@path":"/milestones"},"selectAction":{"event":{"name":"select_stage","context":{}}}}""";
    private const string Bar = """{"id":"readiness","component":"HealthReadinessBar","readiness":{"@path":"/readiness"}}""";
    private const string Preview = """{"id":"preview","component":"HealthModelPreview","model":{"@path":"/model"},"diff":{"@path":"/diff"}}""";
    private const string Ledger = """{"id":"ledger","component":"HealthDiffLedger","diff":{"@path":"/diff"},"model":{"@path":"/model"}}""";

    private static string Components(string root, params string[] components) =>
        $$$"""{"version":"1.0","updateComponents":{"surfaceId":"health-builder","components":[{{{string.Join(",", components.Prepend(root))}}}]}}""";

    private const string Decision = """{"id":"decide","component":"Button","child":"decide-label","variant":"primary","action":{"event":{"name":"answer_question","userMessage":"Save my answer.","context":{}}}}""";
    private const string DecisionLabel = """{"id":"decide-label","component":"Text","text":"Save answer"}""";

    internal static readonly string GoodSurface = Components(
        """{"id":"root","component":"Column","children":["strip","readiness","summary","decide","preview","ledger"]}""",
        Strip, Bar, """{"id":"summary","component":"Text","text":"Reviewing the model."}""", Decision, DecisionLabel, Preview, Ledger);

    private static string NextSurface(string label) => Components(
        """{"id":"root","component":"Column","children":["strip","readiness","summary","decide","preview","ledger"]}""",
        Strip, Bar, $$"""{"id":"summary","component":"Text","text":"{{label}}"}""", Decision, DecisionLabel, Preview, Ledger);

    private static readonly string[] GraphParts =
    [
        """{"id":"graph","component":"HealthGraphCanvas","children":["web","db"],"edges":["web-db"],"selectAction":{"event":{"name":"inspect_entity","context":{}}}}""",
        """{"id":"web","component":"HealthEntityNode","label":"Web app","state":"Healthy","children":["web-p95"]}""",
        """{"id":"db","component":"HealthEntityNode","label":"Database","state":"Degraded"}""",
        """{"id":"web-p95","component":"HealthSignalRow","label":"P95 latency","state":"Healthy","value":"120 ms"}""",
        """{"id":"web-db","component":"HealthRelationshipEdge","source":"web","target":"db","label":"reads","rollup":"WorstOf"}"""
    ];

    private static readonly string GraphSurface = Components(
        """{"id":"root","component":"Column","children":["strip","readiness","summary","decide","preview","ledger","graph"]}""",
        [Strip, Bar, """{"id":"summary","component":"Text","text":"Reviewing the model."}""", Decision, DecisionLabel, Preview, Ledger, .. GraphParts]);

    public static IEnumerable<object[]> BadSubmissions() =>
    [
        ["write to a server root", """{"version":"1.0","updateDataModel":{"surfaceId":"health-builder","path":"/model/entities","value":[]}}""", "RESERVED_DATA_PATH", "/messages/0/updateDataModel/path"],
        ["write of the whole data model", """{"version":"1.0","updateDataModel":{"surfaceId":"health-builder","value":{"draft":{}}}}""", "RESERVED_DATA_PATH", "/messages/0/updateDataModel/path"],
        ["unknown component", Components("""{"id":"root","component":"Gauge"}"""), "CATALOG_VALIDATION", "/messages/0/updateComponents/components/0/component"],
        ["wrong protocol version", GoodSurface.Replace("\"1.0\"", "\"0.8\""), "A2UI_VALIDATION", "/messages/0/version"],
        ["createSurface on an existing surface", """{"version":"1.0","createSurface":{"surfaceId":"health-builder","catalogId":"https://decgenui-lab.local/a2ui/catalogs/health-builder/catalog.json"}}""", "A2UI_VALIDATION", "/messages/0/createSurface/surfaceId"],
        ["orphan component", Components("""{"id":"root","component":"Column","children":["strip","readiness"]}""", Strip, Bar, """{"id":"lost","component":"Text","text":"x"}"""), "GRAPH_INVALID", "/components/lost"],
        ["surface without the readiness bar", Components("""{"id":"root","component":"Column","children":["strip"]}""", Strip), "A2UI_VALIDATION", "/components"],
        ["not an object", "[1]", "A2UI_VALIDATION", "/messages/0"]
    ];

    // ---- the scripted model ----

    private sealed class Player(A2uiBuilderTransaction transaction, List<string> log)
    {
        private readonly Executor executor = new(transaction);

        public JsonNode Call(string tool, string arguments)
        {
            log.Add(tool);
            return JsonNode.Parse(executor.Execute(tool, arguments))!;
        }

        public JsonNode Submit(string message, string reply = "I updated the model.") =>
            Call("submit_a2ui_messages", new JsonObject
            {
                ["messages"] = new JsonArray(JsonNode.Parse(message)),
                ["assistantReply"] = reply,
                ["summary"] = "Updated the builder."
            }.ToJsonString());
    }

    private static string Mutations(params DomainMutation[] mutations) =>
        new JsonObject { ["mutations"] = new JsonArray([.. mutations.Select(mutation => A2uiJson.ToNode(mutation))]) }.ToJsonString();

    internal static string ModelDomain(HealthBuilderState state)
    {
        var storefront = state.AvailableResources.Single(resource => resource.Type == "Microsoft.Cdn/profiles/afdEndpoints");
        var app = state.AvailableResources.Single(resource => resource.Type == "Microsoft.Web/sites");
        MetricSignalSpec Metric(string id, AzureResourceRecord resource, string metricId)
        {
            var metric = resource.Metrics.Single(item => item.Id == metricId);
            return new MetricSignalSpec(id, metric.DisplayName, resource.Id, metric, metric.EvaluationRules!);
        }

        return Mutations(
            new SelectResourcesMutation([storefront.Id, app.Id]),
            new AddFlowMutation(new HealthFlow("browse", "Browse and buy", "Customers browse and pay.",
            [
                new HealthComponent("edge", "Edge", [new ResourceBinding("b-edge", storefront.Id, "Serves pages", "Standard")], [Metric("s-origin", storefront, "origin-health")]),
                new HealthComponent("web", "Web app", [new ResourceBinding("b-web", app.Id, "Runs the shop", "Standard")],
                    [Metric("s-fivexx", app, "http-five-xx"), new ResourceHealthSignalSpec("s-health", "App availability", app.Id)])
            ], "Checkout fails", 99.9)),
            new RecordPlanningAnswerMutation("Q_CRITICAL_OUTCOME", "known", "user", JsonValue.Create("availability")),
            new SetStageMutation("model"));
    }

    /// <summary>The three tool calls of a model turn: read, edit the domain, submit. Failed submissions come first.</summary>
    private static BuilderScript ToolTurn(List<string> log, string submission, params string[] failedFirst) =>
        (_, transaction, _, _) =>
        {
            var model = new Player(transaction, log);
            model.Call("read_builder_state", "{}");
            var update = model.Call("update_health_model_domain", ModelDomain(transaction.Staged));
            Assert.True(update["accepted"]!.GetValue<bool>(), update.ToJsonString());
            foreach (var bad in failedFirst)
                Assert.False(model.Submit(bad)["accepted"]!.GetValue<bool>());

            var accepted = model.Submit(submission);
            return Task.FromResult(accepted["accepted"]!.GetValue<bool>()
                ? transaction.Accepted!
                : throw new A2uiBuilderTurnException("The scripted model gave up.", [.. accepted["errors"]!.AsArray().Select(error => error.Deserialize<SubmitMessageError>(A2uiJson.Options)!)]));
        };

    /// <summary>Submits bad messages until the repairs run out, as a model that cannot repair would.</summary>
    private static BuilderScript NeverValid(List<string> log, string bad) =>
        (_, transaction, _, _) =>
        {
            var model = new Player(transaction, log);
            model.Call("update_health_model_domain", ModelDomain(transaction.Staged));
            while (!transaction.RepairsExhausted)
                model.Submit(bad);
            throw new A2uiBuilderTurnException("The model failed A2UI validation after all repair attempts.", transaction.LastErrors);
        };

    private static A2uiBuilderTestHost HostWith(BuilderScript script, FakeAzureDiscovery? discovery = null) =>
        new(new ScriptedBuilderGenerator(script), discovery);

    // ---- requests ----

    private static JsonObject ActionMessage(string name, string? userMessage = null, string surfaceId = "health-builder", string source = "hero-go")
    {
        var action = new JsonObject
        {
            ["name"] = name,
            ["surfaceId"] = surfaceId,
            ["sourceComponentId"] = source,
            ["timestamp"] = "2026-12-09T00:00:00Z",
            ["context"] = new JsonObject()
        };
        if (userMessage is not null)
            action["userMessage"] = userMessage;
        return new JsonObject { ["version"] = "1.0", ["action"] = action };
    }

    private static JsonObject Chat(string text) => ActionMessage("chat_message", text, source: "chat-rail");

    private static JsonObject TurnBody(string turnId, int expectedRevision, JsonObject message) => new()
    {
        ["turnId"] = turnId,
        ["expectedRevision"] = expectedRevision,
        ["message"] = message
    };

    private static Task<HttpResponseMessage> Post(HttpClient client, string url, JsonNode body, CancellationToken ct) =>
        client.PostAsync(url, new StringContent(body.ToJsonString(), Encoding.UTF8, "application/json"), ct);

    private static async Task<(HttpClient Client, string SessionId, JsonElement Created)> CreateAsync(A2uiBuilderTestHost host, string workload = "contoso-commerce")
    {
        var client = host.CreateCookieClient();
        using var response = await Post(client, "/api/a2ui-builder/sessions", new JsonObject { ["workloadId"] = workload }, CancellationToken.None);
        Assert.Equal(HttpStatusCode.Created, response.StatusCode);
        var created = await ContractJson.ReadAsync(response, CancellationToken.None);
        return (client, created.GetProperty("sessionId").GetString()!, created);
    }

    private static async Task<JsonElement> SnapshotAsync(HttpClient client, string sessionId)
    {
        using var response = await client.GetAsync($"/api/a2ui-builder/sessions/{sessionId}");
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        return await ContractJson.ReadAsync(response, CancellationToken.None);
    }

    private static void Valid(string definition, JsonElement value)
    {
        var issues = A2uiSchemaRegistry.Shared.ValidateWire(definition, value);
        Assert.True(issues.Count == 0, $"{definition}: {string.Join("; ", issues.Take(6).Select(issue => $"{issue.InstancePath} {issue.Message}"))}");
    }

    private static async Task AssertProblemAsync(HttpResponseMessage response, HttpStatusCode status)
    {
        Assert.Equal(status, response.StatusCode);
        Assert.Equal("application/problem+json", response.Content.Headers.ContentType?.MediaType);
        var problem = await ContractJson.ReadAsync(response, CancellationToken.None);
        Valid("ProblemDetails", problem);
        Assert.Equal((int)status, problem.GetProperty("status").GetInt32());
    }

    private static IReadOnlyList<AzureResourceRecord> LiveResources(string subscription, string group, params string[] extraTypes)
    {
        AzureResourceRecord Live(AzureResourceRecord source) =>
            source with { Id = $"/subscriptions/{subscription}/resourceGroups/{group}{source.Id[source.Id.IndexOf("/providers/", StringComparison.Ordinal)..]}", ResourceGroup = group };

        var kept = new[] { "Microsoft.Web/sites", "Microsoft.Storage/storageAccounts", "Microsoft.DocumentDB/databaseAccounts" }
            .Select(type => Live(Starters.Resources.First(resource => resource.Type == type)))
            .ToList();
        kept.AddRange(extraTypes.Select((type, index) => new AzureResourceRecord(
            $"/subscriptions/{subscription}/resourceGroups/{group}/providers/{type}/existing-{index}", $"existing-{index}", type, group, "eastus2", "Unknown", [])));
        return kept;
    }

    // ---- sessions ----

    [Theory]
    [InlineData("contoso-commerce")]
    [InlineData("contoso-orders")]
    public async Task CreatesAValidRevisionZeroSessionFromAStarterWorkload(string workload)
    {
        using var host = new A2uiBuilderTestHost();
        var (client, sessionId, created) = await CreateAsync(host, workload);
        using var _ = client;

        Valid("CreateSessionResponse", created);
        Assert.Equal(0, created.GetProperty("revision").GetInt32());
        Assert.Equal("health-builder", created.GetProperty("surfaceId").GetString());
        var snapshot = created.GetProperty("snapshot");
        Assert.Equal(sessionId, snapshot.GetProperty("sessionId").GetString());
        Assert.Equal(Starters.Workloads.Single(item => item.Id == workload).ResourceIds.Count, snapshot.GetProperty("state").GetProperty("availableResources").GetArrayLength());
        Assert.Equal(0, snapshot.GetProperty("state").GetProperty("selectedResourceIds").GetArrayLength());
        Assert.Equal(2, snapshot.GetProperty("transcript").GetArrayLength());
        Assert.All(snapshot.GetProperty("transcript").EnumerateArray(), record => Assert.Equal("agent_to_renderer", record.GetProperty("direction").GetString()));
        Assert.Equal("assistant", snapshot.GetProperty("chatHistory")[0].GetProperty("role").GetString());

        // The revision-0 surface is already complete: chrome, a first action and the resources in scope.
        var components = snapshot.GetProperty("surface").GetProperty("components").EnumerateArray().Select(item => item.GetProperty("component").GetString()).ToArray();
        Assert.Contains("HealthMilestoneStrip", components);
        Assert.Contains("HealthReadinessBar", components);
        Assert.Contains("Button", components);

        // A reload returns the same snapshot.
        var loaded = await SnapshotAsync(client, sessionId);
        Valid("BuilderSessionSnapshot", loaded);
        ContractJson.Equal(snapshot, loaded);
    }

    [Theory]
    [InlineData("Microsoft.CloudHealth/healthmodels")]
    [InlineData("microsoft.cloudhealth/healthmodels")]
    [InlineData("Microsoft.CloudHealth/healthmodels/entities")]
    [InlineData("Microsoft.CloudHealth/discoveryRules")]
    public async Task CreatesASessionFromLiveAzureScopeAndNeverSeesHealthModels(string healthModelType)
    {
        var discovery = new FakeAzureDiscovery { Resources = (subscription, group) => LiveResources(subscription, group, healthModelType) };
        using var host = new A2uiBuilderTestHost(discovery: discovery);
        using var client = host.CreateCookieClient();

        using var response = await Post(client, "/api/a2ui-builder/sessions", new JsonObject
        {
            ["customScope"] = new JsonObject { ["subscriptionId"] = Subscription, ["resourceGroup"] = Group }
        }, CancellationToken.None);
        Assert.Equal(HttpStatusCode.Created, response.StatusCode);
        var created = await ContractJson.ReadAsync(response, CancellationToken.None);
        Valid("CreateSessionResponse", created);

        var state = created.GetProperty("snapshot").GetProperty("state");
        var types = state.GetProperty("availableResources").EnumerateArray().Select(resource => resource.GetProperty("type").GetString()).ToArray();
        Assert.Equal(3, types.Length);
        Assert.DoesNotContain(types, type => type!.StartsWith("Microsoft.CloudHealth/healthmodels", StringComparison.OrdinalIgnoreCase));
        Assert.Equal(Group, state.GetProperty("resourceGroup").GetString());
        Assert.Equal(Group, Assert.Single(discovery.Calls).Group);
        Assert.Equal("unclassified", state.GetProperty("workloadClass").GetString());
    }

    [Fact]
    public async Task CreatesASessionFromChosenResourceIdsAndListsOnlyTheirGroups()
    {
        var discovery = new FakeAzureDiscovery { Resources = (subscription, group) => LiveResources(subscription, group) };
        using var host = new A2uiBuilderTestHost(discovery: discovery);
        using var client = host.CreateCookieClient();
        var chosen = LiveResources(Subscription, "rg-other").Take(2).Select(resource => resource.Id).ToArray();

        using var response = await Post(client, "/api/a2ui-builder/sessions", new JsonObject
        {
            ["customScope"] = new JsonObject { ["subscriptionId"] = Subscription, ["resourceIds"] = new JsonArray([.. chosen.Select(id => (JsonNode)id)]) }
        }, CancellationToken.None);

        Assert.Equal(HttpStatusCode.Created, response.StatusCode);
        var state = (await ContractJson.ReadAsync(response, CancellationToken.None)).GetProperty("snapshot").GetProperty("state");
        Assert.Equal(chosen.Order(), state.GetProperty("availableResources").EnumerateArray().Select(resource => resource.GetProperty("id").GetString()!).Order());
        Assert.Equal("rg-other", Assert.Single(discovery.Calls).Group);
    }

    public static IEnumerable<object[]> RejectedCreates() =>
    [
        ["both workload and scope", """{"workloadId":"contoso-commerce","customScope":{"subscriptionId":"11111111-1111-4111-8111-111111111111","resourceGroup":"rg"}}""", HttpStatusCode.BadRequest],
        ["unknown property", """{"workloadId":"contoso-commerce","extra":1}""", HttpStatusCode.BadRequest],
        ["not JSON", "{", HttpStatusCode.BadRequest],
        ["scope subscription is not a GUID", """{"customScope":{"subscriptionId":"abc","resourceGroup":"rg"}}""", HttpStatusCode.BadRequest],
        ["scope subscription without hyphens", """{"customScope":{"subscriptionId":"11111111111141118111111111111111","resourceGroup":"rg"}}""", HttpStatusCode.BadRequest],
        ["scope group that climbs out of the group", """{"customScope":{"subscriptionId":"11111111-1111-4111-8111-111111111111","resourceGroup":".."}}""", HttpStatusCode.BadRequest],
        ["scope group of one dot", """{"customScope":{"subscriptionId":"11111111-1111-4111-8111-111111111111","resourceGroup":"."}}""", HttpStatusCode.BadRequest],
        ["scope group that ends with a dot", """{"customScope":{"subscriptionId":"11111111-1111-4111-8111-111111111111","resourceGroup":"rg."}}""", HttpStatusCode.BadRequest],
        ["resource id with a group that climbs out of the group", """{"customScope":{"subscriptionId":"11111111-1111-4111-8111-111111111111","resourceIds":["/subscriptions/11111111-1111-4111-8111-111111111111/resourceGroups/../providers/Microsoft.Web/sites/a"]}}""", HttpStatusCode.BadRequest],
        ["resource id with a group that ends with a dot", """{"customScope":{"subscriptionId":"11111111-1111-4111-8111-111111111111","resourceIds":["/subscriptions/11111111-1111-4111-8111-111111111111/resourceGroups/rg./providers/Microsoft.Web/sites/a"]}}""", HttpStatusCode.BadRequest],
        ["resource id with a dot-dot segment", """{"customScope":{"subscriptionId":"11111111-1111-4111-8111-111111111111","resourceIds":["/subscriptions/11111111-1111-4111-8111-111111111111/resourceGroups/rg/providers/Microsoft.Web/sites/../a"]}}""", HttpStatusCode.BadRequest],
        ["scope with neither group nor ids", """{"customScope":{"subscriptionId":"11111111-1111-4111-8111-111111111111"}}""", HttpStatusCode.BadRequest],
        ["resource id of another subscription", """{"customScope":{"subscriptionId":"11111111-1111-4111-8111-111111111111","resourceIds":["/subscriptions/22222222-2222-4222-8222-222222222222/resourceGroups/rg/providers/Microsoft.Web/sites/a"]}}""", HttpStatusCode.BadRequest],
        ["empty request", "{}", HttpStatusCode.UnprocessableEntity],
        ["unknown workload", """{"workloadId":"no-such-workload"}""", HttpStatusCode.UnprocessableEntity],
        ["resource id that is not in the group", """{"customScope":{"subscriptionId":"11111111-1111-4111-8111-111111111111","resourceIds":["/subscriptions/11111111-1111-4111-8111-111111111111/resourceGroups/rg-live-demo/providers/Microsoft.Web/sites/missing"]}}""", HttpStatusCode.UnprocessableEntity]
    ];

    [Theory]
    [MemberData(nameof(RejectedCreates))]
    public async Task RejectsInvalidCreateRequests(string name, string body, HttpStatusCode status)
    {
        using var host = new A2uiBuilderTestHost(discovery: new FakeAzureDiscovery { Resources = (subscription, group) => LiveResources(subscription, group) });
        using var client = host.CreateCookieClient();

        using var response = await client.PostAsync("/api/a2ui-builder/sessions", new StringContent(body, Encoding.UTF8, "application/json"));
        await AssertProblemAsync(response, status);
        if (status == HttpStatusCode.BadRequest)
        {
            Assert.True(host.Builder.Calls.All(call => call.Op != "create_session"), $"{name} must not reach the agent.");
            Assert.True(host.Discovery.Calls.Count == 0, $"{name} must not reach Azure.");
        }
    }

    [Fact]
    public async Task ReportsAnEmptyScopeWhenEveryResourceIsAHealthModel()
    {
        var discovery = new FakeAzureDiscovery
        {
            Resources = (subscription, group) => [.. LiveResources(subscription, group, "Microsoft.CloudHealth/healthmodels").Where(resource => resource.Type.Contains("CloudHealth"))]
        };
        using var host = new A2uiBuilderTestHost(discovery: discovery);
        using var client = host.CreateCookieClient();

        using var response = await Post(client, "/api/a2ui-builder/sessions", new JsonObject
        {
            ["customScope"] = new JsonObject { ["subscriptionId"] = Subscription, ["resourceGroup"] = Group }
        }, CancellationToken.None);

        await AssertProblemAsync(response, HttpStatusCode.UnprocessableEntity);
    }

    // ---- route separation ----

    [Fact]
    public async Task LegacyAndBuilderSessionsNeverInterfere()
    {
        using var host = new A2uiBuilderTestHost();
        var (client, builderId, _) = await CreateAsync(host);
        using var _ = client;

        using var legacyCreated = await client.PostAsync("/api/sessions", content: null);
        Assert.Equal(HttpStatusCode.Created, legacyCreated.StatusCode);
        var legacyId = (await ContractJson.ReadAsync(legacyCreated, CancellationToken.None)).GetProperty("sessionId").GetString()!;

        using var legacyGetsBuilder = await client.GetAsync($"/api/sessions/{builderId}");
        using var builderGetsLegacy = await client.GetAsync($"/api/a2ui-builder/sessions/{legacyId}");
        Assert.Equal(HttpStatusCode.NotFound, legacyGetsBuilder.StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, builderGetsLegacy.StatusCode);

        using var legacyOwn = await client.GetAsync($"/api/sessions/{legacyId}");
        Assert.Equal(HttpStatusCode.OK, legacyOwn.StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await client.GetAsync($"/api/a2ui-builder/sessions/{builderId}")).StatusCode);

        Assert.All(host.Legacy.Calls, call => Assert.Null(call.Route));
        Assert.All(host.Builder.Calls, call => Assert.Equal("a2ui-builder", call.Route));
        Assert.Contains(host.Legacy.Calls, call => call.Op == "create_session");
        Assert.DoesNotContain(host.Builder.Calls, call => call.Op == "turn");
    }

    [Fact]
    public async Task RoutesByAgentRouteAndKeepsLegacyDispatchWhenItIsAbsent()
    {
        using var host = new A2uiBuilderTestHost();
        var dispatcher = new AgentApp::DecGenUiLab.Agent.AgentRouteDispatcher(
            new TurnEngine(UiCatalog.Load(Path.Combine(AppContext.BaseDirectory, "component-catalog.json")), new InMemorySessionStateStore(), new NoLegacyTurns()),
            host.Agent);
        const string Owner = "own_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";

        var legacyReply = await dispatcher.ExecuteAsync(new AgentRequestEnvelope("create_session", "ses_legacy0001", Owner), CancellationToken.None);
        Assert.Equal("ok", legacyReply.Status);
        Assert.Null(legacyReply.Builder);
        Assert.NotNull(legacyReply.CatalogVersion);

        using var payload = JsonDocument.Parse("""{"workloadId":"contoso-orders"}""");
        var builderReply = await dispatcher.ExecuteAsync(
            new AgentRequestEnvelope("create_session", "ses_builder001", Owner, AgentRoute: "a2ui-builder", Payload: payload.RootElement.Clone()), CancellationToken.None);
        Assert.Equal("ok", builderReply.Status);
        Assert.Equal("ok", builderReply.Builder!.Status);
        Assert.Equal(0, builderReply.Builder.Snapshot!.Revision);

        var unknown = await dispatcher.ExecuteAsync(new AgentRequestEnvelope("get_session", "ses_builder001", Owner, AgentRoute: "other"), CancellationToken.None);
        Assert.Equal("failed", unknown.Status);

        // Neither engine saw the other's session.
        Assert.Equal("not_found", (await dispatcher.ExecuteAsync(new AgentRequestEnvelope("get_session", "ses_builder001", Owner), CancellationToken.None)).Status);
        Assert.Equal("not_found", (await dispatcher.ExecuteAsync(new AgentRequestEnvelope("get_session", "ses_legacy0001", Owner, AgentRoute: "a2ui-builder"), CancellationToken.None)).Builder!.Status);
    }

    private sealed class NoLegacyTurns : IModelTurnGenerator
    {
        public Task<ModelTurnProposal> GenerateTurnAsync(ModelTurnContext context, StateTransaction transaction, CancellationToken cancellationToken, Func<TurnProgressEvent, ValueTask>? onProgress = null) =>
            throw new InvalidOperationException("No legacy turn runs here.");
    }

    // ---- turns ----

    [Fact]
    public async Task RunsAFullToolTurnAndCommitsStateSurfaceChatAndTranscriptAtOneRevision()
    {
        var log = new List<string>();
        using var host = HostWith(ToolTurn(log, GoodSurface));
        var (client, sessionId, _) = await CreateAsync(host);
        using var _ = client;

        using var response = await Post(client, $"/api/a2ui-builder/sessions/{sessionId}/turns",
            TurnBody("trn_0001", 0, ActionMessage("analyze_workload", "Analyze this workload.")), CancellationToken.None);

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        Assert.Equal("application/json", response.Content.Headers.ContentType?.MediaType);
        Assert.Equal("1", response.Headers.GetValues("X-Session-Revision").Single());
        Assert.Equal("0", response.Headers.GetValues("X-Session-Base-Revision").Single());
        Assert.Equal("trn_0001", response.Headers.GetValues("X-Turn-Id").Single());
        var turn = await ContractJson.ReadAsync(response, CancellationToken.None);
        Valid("TurnResponse", turn);
        Assert.Equal(new[] { "read_builder_state", "update_health_model_domain", "submit_a2ui_messages" }, log);
        Assert.Equal(0, turn.GetProperty("repairAttempts").GetInt32());
        Assert.Equal(1, turn.GetProperty("messages").GetArrayLength());

        var snapshot = await SnapshotAsync(client, sessionId);
        Valid("BuilderSessionSnapshot", snapshot);
        ContractJson.Equal(turn.GetProperty("snapshot"), snapshot);
        var state = snapshot.GetProperty("state");
        Assert.Equal(1, snapshot.GetProperty("revision").GetInt32());
        Assert.Equal(2, state.GetProperty("selectedResourceIds").GetArrayLength());
        Assert.Equal("browse", Assert.Single(state.GetProperty("flows").EnumerateArray()).GetProperty("id").GetString());
        Assert.Equal("model", state.GetProperty("stage").GetString());
        Assert.Equal("Q_CRITICAL_OUTCOME", Assert.Single(state.GetProperty("answerLedger").EnumerateArray()).GetProperty("questionId").GetString());
        Assert.Equal(1, snapshot.GetProperty("surface").GetProperty("revision").GetInt32());
        Assert.True(snapshot.GetProperty("compiledPreview").GetProperty("model").GetProperty("entities").GetArrayLength() > 3);

        // The browser data model carries the server roots of this revision.
        var roots = snapshot.GetProperty("surface").GetProperty("dataModel");
        Assert.Equal("model", roots.GetProperty("stage").GetString());
        ContractJson.Equal(snapshot.GetProperty("compiledPreview").GetProperty("model"), roots.GetProperty("model"));

        Assert.Equal(new[] { "assistant", "user", "assistant" }, snapshot.GetProperty("chatHistory").EnumerateArray().Select(entry => entry.GetProperty("role").GetString()).ToArray());
        var directions = snapshot.GetProperty("transcript").EnumerateArray()
            .Where(record => record.GetProperty("revision").GetInt32() == 1).Select(record => record.GetProperty("direction").GetString()).ToArray();
        Assert.Equal(new[] { "renderer_to_agent", "agent_to_renderer" }, directions);

        // The turn binds the Foundry conversation. Detached reads never do.
        Assert.Contains(host.Builder.Calls, call => call.Op == "turn" && call.AttachConversation && call.ConversationId == "conv_builder_01");
        Assert.All(host.Builder.Calls.Where(call => call.Op is "get_session" or "get_transcript"), call => Assert.False(call.AttachConversation));
    }

    [Theory]
    [MemberData(nameof(BadSubmissions))]
    public async Task RepairsABadSubmissionWithinTheBudgetAndCommitsTheSecond(string name, string bad, string code, string path)
    {
        var log = new List<string>();
        using var host = HostWith(ToolTurn(log, GoodSurface, bad));
        var (client, sessionId, _) = await CreateAsync(host);
        using var _ = client;

        using var response = await Post(client, $"/api/a2ui-builder/sessions/{sessionId}/turns", TurnBody("trn_0001", 0, ActionMessage("analyze_workload")), CancellationToken.None);

        Assert.True(response.StatusCode == HttpStatusCode.OK, $"{name} ({code} at {path}): {await response.Content.ReadAsStringAsync()}");
        var turn = await ContractJson.ReadAsync(response, CancellationToken.None);
        Valid("TurnResponse", turn);
        Assert.Equal(1, turn.GetProperty("repairAttempts").GetInt32());
        Assert.Equal(new[] { "read_builder_state", "update_health_model_domain", "submit_a2ui_messages", "submit_a2ui_messages" }, log);
        Assert.Equal(1, (await SnapshotAsync(client, sessionId)).GetProperty("revision").GetInt32());
    }

    [Theory]
    [MemberData(nameof(BadSubmissions))]
    public async Task NamesTheCodeAndPathOfEachBadSubmission(string name, string bad, string code, string path)
    {
        using var host = new A2uiBuilderTestHost();
        var transaction = new A2uiBuilderTransaction(await CreateDocument(host), DateTimeOffset.UnixEpoch);

        var result = new Player(transaction, []).Submit(bad);

        Assert.False(result["accepted"]!.GetValue<bool>(), name);
        var error = result["errors"]!.AsArray().Select(item => item!.Deserialize<SubmitMessageError>(A2uiJson.Options)!).First();
        Assert.Equal(code, error.Code);
        Assert.StartsWith(path, error.Path, StringComparison.Ordinal);
        Assert.Equal(0, error.RepairAttempt);
        Assert.True(error.Repairable);
        Assert.Equal(1, transaction.RepairAttempts);
    }

    internal static async Task<A2uiBuilderSessionDocument> CreateDocument(A2uiBuilderTestHost host, string owner = "own_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", string session = "ses_seed000001")
    {
        using var payload = JsonDocument.Parse("""{"workloadId":"contoso-commerce"}""");
        var reply = await host.Agent.ExecuteAsync(
            new AgentRequestEnvelope("create_session", session, owner, AgentRoute: "a2ui-builder", Payload: payload.RootElement.Clone()), CancellationToken.None);
        Assert.Equal("ok", reply.Status);
        return (await host.Store.GetAsync(owner, session, CancellationToken.None))!.Document;
    }

    [Theory]
    [MemberData(nameof(BadSubmissions))]
    public async Task RollsBackEverythingWhenEveryRepairFails(string name, string bad, string code, string path)
    {
        var log = new List<string>();
        using var host = HostWith(NeverValid(log, bad));
        var (client, sessionId, _) = await CreateAsync(host);
        using var _ = client;
        var before = await ContractJson.ReadAsync(await client.GetAsync($"/api/a2ui-builder/sessions/{sessionId}"), CancellationToken.None);

        using var response = await Post(client, $"/api/a2ui-builder/sessions/{sessionId}/turns", TurnBody("trn_0001", 0, ActionMessage("analyze_workload", "Go.")), CancellationToken.None);

        await AssertProblemAsync(response, HttpStatusCode.BadGateway);
        Assert.True(log.Count == 1 + 4, $"{name} ({code} at {path}): update_health_model_domain, then one submission and three repairs, got {string.Join(",", log)}.");
        var after = await SnapshotAsync(client, sessionId);
        ContractJson.Equal(before, after);
        Assert.Equal(0, after.GetProperty("revision").GetInt32());
        Assert.Equal(0, after.GetProperty("state").GetProperty("flows").GetArrayLength());
        Assert.Equal(0, after.GetProperty("state").GetProperty("selectedResourceIds").GetArrayLength());
        Assert.Equal(0, after.GetProperty("state").GetProperty("answerLedger").GetArrayLength());
        Assert.Equal(1, after.GetProperty("chatHistory").GetArrayLength());
        Assert.Equal(2, after.GetProperty("transcript").GetArrayLength());
    }

    public static IEnumerable<object[]> NestedGraphSurfaces() =>
    [
        ["valid nested graph", GraphSurface, ""],
        ["entity that lists a missing signal row", GraphSurface.Replace("\"children\":[\"web-p95\"]", "\"children\":[\"ghost\"]"), "/components/web/"],
        ["edge that names an unknown entity", GraphSurface.Replace("\"target\":\"db\"", "\"target\":\"ghost\""), "/components/web-db/target"]
    ];

    [Theory]
    [MemberData(nameof(NestedGraphSurfaces))]
    public async Task CommitsANestedHealthGraphOrRollsBackABrokenOneWithoutAWrite(string name, string surface, string failedPath)
    {
        var log = new List<string>();
        using var host = HostWith(failedPath.Length == 0 ? ToolTurn(log, surface) : NeverValid(log, surface));
        var (client, sessionId, _) = await CreateAsync(host);
        using var _ = client;
        var before = await SnapshotAsync(client, sessionId);

        using var response = await Post(client, $"/api/a2ui-builder/sessions/{sessionId}/turns", TurnBody("trn_0001", 0, ActionMessage("analyze_workload", "Show the graph.")), CancellationToken.None);

        var after = await SnapshotAsync(client, sessionId);
        if (failedPath.Length == 0)
        {
            Assert.True(response.StatusCode == HttpStatusCode.OK, $"{name}: {await response.Content.ReadAsStringAsync()}");
            Valid("TurnResponse", await ContractJson.ReadAsync(response, CancellationToken.None));
            Assert.Equal(1, after.GetProperty("revision").GetInt32());
            var drawn = after.GetProperty("surface").GetProperty("components").EnumerateArray().Select(component => component.GetProperty("component").GetString()).ToArray();
            Assert.All(new[] { "HealthGraphCanvas", "HealthEntityNode", "HealthSignalRow", "HealthRelationshipEdge" }, type => Assert.Contains(type, drawn));
            return;
        }

        await AssertProblemAsync(response, HttpStatusCode.BadGateway);
        var problem = await ContractJson.ReadAsync(response, CancellationToken.None);
        Assert.Contains(problem.GetProperty("errors").EnumerateObject(), error => error.Name.StartsWith(failedPath, StringComparison.Ordinal));
        ContractJson.Equal(before, after);
        Assert.Equal(0, after.GetProperty("revision").GetInt32());
        Assert.Equal(0, after.GetProperty("state").GetProperty("flows").GetArrayLength());
    }

    [Fact]
    public async Task ReportsRepairAttemptsAndPathsOfAFailedTurn()
    {
        using var host = HostWith(NeverValid([], """{"version":"1.0","updateDataModel":{"surfaceId":"health-builder","path":"/diff","value":1}}"""));
        var (client, sessionId, _) = await CreateAsync(host);
        using var _ = client;

        using var response = await Post(client, $"/api/a2ui-builder/sessions/{sessionId}/turns", TurnBody("trn_0001", 0, ActionMessage("analyze_workload")), CancellationToken.None);

        await AssertProblemAsync(response, HttpStatusCode.BadGateway);
        var problem = await ContractJson.ReadAsync(response, CancellationToken.None);
        Assert.Equal(3, problem.GetProperty("repairAttempt").GetInt32());
        Assert.Contains("/messages/0/updateDataModel/path", problem.GetProperty("errors").EnumerateObject().Select(property => property.Name));
    }

    [Fact]
    public async Task RejectsAStaleRevisionWithTheCurrentRevisionAndEtag()
    {
        var log = new List<string>();
        using var host = HostWith(ToolTurn(log, GoodSurface));
        var (client, sessionId, _) = await CreateAsync(host);
        using var _ = client;
        (await Post(client, $"/api/a2ui-builder/sessions/{sessionId}/turns", TurnBody("trn_0001", 0, ActionMessage("analyze_workload")), CancellationToken.None)).Dispose();
        var calls = host.Generator.Calls;

        using var stale = await Post(client, $"/api/a2ui-builder/sessions/{sessionId}/turns", TurnBody("trn_0002", 0, Chat("Why?")), CancellationToken.None);

        await AssertProblemAsync(stale, HttpStatusCode.Conflict);
        var problem = await ContractJson.ReadAsync(stale, CancellationToken.None);
        Assert.Equal(1, problem.GetProperty("currentRevision").GetInt32());
        Assert.Equal((await SnapshotAsync(client, sessionId)).GetProperty("etag").GetString(), problem.GetProperty("currentEtag").GetString());
        Assert.Equal(calls, host.Generator.Calls);
    }

    [Fact]
    public async Task LetsOnlyOneOfTwoConcurrentTurnsCommit()
    {
        var started = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var release = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var log = new List<string>();
        var inner = ToolTurn(log, GoodSurface);
        using var host = HostWith(async (context, transaction, ct, progress) =>
        {
            if (context.TurnId == "trn_slow")
            {
                started.TrySetResult();
                await release.Task.WaitAsync(ct);
            }

            return await inner(context, transaction, ct, progress);
        });
        var (client, sessionId, _) = await CreateAsync(host);
        using var _ = client;

        var slow = Post(client, $"/api/a2ui-builder/sessions/{sessionId}/turns", TurnBody("trn_slow", 0, ActionMessage("analyze_workload")), CancellationToken.None);
        await started.Task.WaitAsync(TestTimeout);
        using var fast = await Post(client, $"/api/a2ui-builder/sessions/{sessionId}/turns", TurnBody("trn_fast", 0, ActionMessage("analyze_workload", "Again.")), CancellationToken.None);
        Assert.Equal(HttpStatusCode.OK, fast.StatusCode);
        release.SetResult();
        using var lost = await slow;

        await AssertProblemAsync(lost, HttpStatusCode.Conflict);
        var snapshot = await SnapshotAsync(client, sessionId);
        Assert.Equal(1, snapshot.GetProperty("revision").GetInt32());
        Assert.Contains("trn_fast", snapshot.GetProperty("chatHistory").EnumerateArray().Select(entry => entry.GetProperty("turnId").GetString()));
        Assert.DoesNotContain("trn_slow", snapshot.GetProperty("chatHistory").EnumerateArray().Select(entry => entry.GetProperty("turnId").GetString()));
    }

    [Fact]
    public async Task ReplaysACommittedTurnWithoutCallingTheModelAgain()
    {
        var log = new List<string>();
        using var host = HostWith(ToolTurn(log, GoodSurface));
        var (client, sessionId, _) = await CreateAsync(host);
        using var _ = client;
        var body = TurnBody("trn_0001", 0, ActionMessage("analyze_workload", "Analyze."));

        using var first = await Post(client, $"/api/a2ui-builder/sessions/{sessionId}/turns", body, CancellationToken.None);
        var committed = await ContractJson.ReadAsync(first, CancellationToken.None);
        // A retry carries a new client timestamp but the same turn.
        body["message"]!["action"]!["timestamp"] = "2026-12-09T00:00:09Z";
        using var replay = await Post(client, $"/api/a2ui-builder/sessions/{sessionId}/turns", body, CancellationToken.None);

        Assert.Equal(HttpStatusCode.OK, replay.StatusCode);
        var replayed = await ContractJson.ReadAsync(replay, CancellationToken.None);
        Valid("TurnResponse", replayed);
        Assert.Equal(1, host.Generator.Calls);
        Assert.Equal(1, replayed.GetProperty("revision").GetInt32());
        ContractJson.Equal(committed.GetProperty("messages"), replayed.GetProperty("messages"));
        Assert.Equal(committed.GetProperty("assistantReply").GetString(), replayed.GetProperty("assistantReply").GetString());
        Assert.Equal(1, (await SnapshotAsync(client, sessionId)).GetProperty("revision").GetInt32());

        // The same turn id with another message or another base revision is a conflict, not a replay.
        using var different = await Post(client, $"/api/a2ui-builder/sessions/{sessionId}/turns", TurnBody("trn_0001", 0, Chat("Something else.")), CancellationToken.None);
        await AssertProblemAsync(different, HttpStatusCode.Conflict);
        Assert.Equal(1, host.Generator.Calls);
    }

    /// <summary>The first turn builds the model. Every later turn only reads the state and submits a new surface.</summary>
    private static BuilderScript ChainedTurns(List<string> log)
    {
        var turn = 0;
        return (context, transaction, ct, progress) =>
        {
            if (Interlocked.Increment(ref turn) == 1)
                return ToolTurn(log, GoodSurface)(context, transaction, ct, progress);
            var model = new Player(transaction, log);
            model.Call("read_builder_state", "{}");
            return Task.FromResult(model.Submit(NextSurface($"Turn {turn}"), $"Reply {turn}")["accepted"]!.GetValue<bool>() ? transaction.Accepted! : throw new InvalidOperationException());
        };
    }

    [Fact]
    public async Task ChainsTurnsAndKeepsTheSurfaceRevisionInStepWithTheSession()
    {
        var log = new List<string>();
        using var host = HostWith(ChainedTurns(log));
        var (client, sessionId, _) = await CreateAsync(host);
        using var _ = client;

        using var one = await Post(client, $"/api/a2ui-builder/sessions/{sessionId}/turns", TurnBody("trn_0001", 0, ActionMessage("analyze_workload")), CancellationToken.None);
        using var two = await Post(client, $"/api/a2ui-builder/sessions/{sessionId}/turns", TurnBody("trn_0002", 1, Chat("Explain the edge.")), CancellationToken.None);

        Assert.Equal(HttpStatusCode.OK, two.StatusCode);
        var snapshot = await SnapshotAsync(client, sessionId);
        Assert.Equal(2, snapshot.GetProperty("revision").GetInt32());
        Assert.Equal(2, snapshot.GetProperty("surface").GetProperty("revision").GetInt32());
        Assert.Equal(new[] { "assistant", "assistant", "user", "assistant" }, snapshot.GetProperty("chatHistory").EnumerateArray().Select(entry => entry.GetProperty("role").GetString()).ToArray());
        Assert.Equal("Turn 2", snapshot.GetProperty("surface").GetProperty("components").EnumerateArray().Single(component => component.GetProperty("id").GetString() == "summary").GetProperty("text").GetString());
        // The domain edits of turn 1 stay in the state of turn 2.
        Assert.Equal(1, snapshot.GetProperty("state").GetProperty("flows").GetArrayLength());
    }

    public static IEnumerable<object[]> ReplayedTurns() =>
    [
        ["the latest turn", "trn_0002", 1, HttpStatusCode.OK],
        ["an earlier turn", "trn_0001", 0, HttpStatusCode.Conflict]
    ];

    [Theory]
    [MemberData(nameof(ReplayedTurns))]
    public async Task ReplaysOnlyTheLatestTurnAndSendsAStaleOneTheCurrentRevisionAndEtag(string name, string turnId, int baseRevision, HttpStatusCode status)
    {
        using var host = HostWith(ChainedTurns([]));
        var (client, sessionId, _) = await CreateAsync(host);
        using var _ = client;
        var messages = new Dictionary<string, Func<JsonObject>> { ["trn_0001"] = () => ActionMessage("analyze_workload"), ["trn_0002"] = () => Chat("Explain the edge.") };
        (await Post(client, $"/api/a2ui-builder/sessions/{sessionId}/turns", TurnBody("trn_0001", 0, messages["trn_0001"]()), CancellationToken.None)).Dispose();
        (await Post(client, $"/api/a2ui-builder/sessions/{sessionId}/turns", TurnBody("trn_0002", 1, messages["trn_0002"]()), CancellationToken.None)).Dispose();

        using var replay = await Post(client, $"/api/a2ui-builder/sessions/{sessionId}/turns", TurnBody(turnId, baseRevision, messages[turnId]()), CancellationToken.None);

        var snapshot = await SnapshotAsync(client, sessionId);
        Assert.Equal(2, host.Generator.Calls);
        Assert.True(replay.StatusCode == status, $"{name}: {replay.StatusCode}");
        if (status == HttpStatusCode.OK)
        {
            var replayed = await ContractJson.ReadAsync(replay, CancellationToken.None);
            Valid("TurnResponse", replayed);
            Assert.Equal(snapshot.GetProperty("revision").GetInt32(), replayed.GetProperty("revision").GetInt32());
            Assert.Equal(snapshot.GetProperty("etag").GetString(), replayed.GetProperty("etag").GetString());
            return;
        }

        await AssertProblemAsync(replay, status);
        var problem = await ContractJson.ReadAsync(replay, CancellationToken.None);
        Assert.Equal(snapshot.GetProperty("revision").GetInt32(), problem.GetProperty("currentRevision").GetInt32());
        Assert.Equal(snapshot.GetProperty("etag").GetString(), problem.GetProperty("currentEtag").GetString());
    }

    public static IEnumerable<object[]> TranscriptSizes() =>
    [
        [2],
        [A2uiBuilderSessions.MaxTranscriptEntries - 3],
        [A2uiBuilderSessions.MaxTranscriptEntries - 2],
        [A2uiBuilderSessions.MaxTranscriptEntries],
        [A2uiBuilderSessions.MaxTranscriptEntries + 500]
    ];

    [Theory]
    [MemberData(nameof(TranscriptSizes))]
    public async Task CapsTheTranscriptAndKeepsTheCreateSurfaceThatOpensIt(int existing)
    {
        const string owner = "own_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
        const string session = "ses_cap0000001";
        using var host = HostWith(ToolTurn([], GoodSurface));
        var seed = await CreateDocument(host, owner, session);
        var etag = (await host.Store.GetAsync(owner, session, CancellationToken.None))!.Etag;
        var older = Enumerable.Range(0, existing - seed.Transcript.Count).Select(index => new A2uiTranscriptEntry("agent_to_renderer", "init", 0,
            new JsonObject { ["version"] = "1.0", ["updateDataModel"] = new JsonObject { ["surfaceId"] = "health-builder", ["path"] = "/draft/note", ["value"] = $"older {index}" } }));
        await host.Store.ReplaceAsync(seed with { Transcript = [.. seed.Transcript, .. older] }, etag, CancellationToken.None);

        var reply = await host.Agent.ExecuteAsync(
            new AgentRequestEnvelope("turn", session, owner, "trn_0001", "action", ActionId: "analyze_workload",
                Payload: JsonSerializer.SerializeToElement(ActionMessage("analyze_workload", "Analyze.")), ExpectedRevision: 0, AgentRoute: "a2ui-builder"),
            CancellationToken.None);

        Assert.Equal("ok", reply.Status);
        var transcript = (await host.Store.GetAsync(owner, session, CancellationToken.None))!.Document.Transcript;
        Assert.Equal(Math.Min(existing + 2, A2uiBuilderSessions.MaxTranscriptEntries), transcript.Count);
        Assert.True(transcript[0].Message.ContainsKey("createSurface"));
        var latest = transcript.TakeLast(2).ToArray();
        Assert.Equal(new[] { "renderer_to_agent", "agent_to_renderer" }, latest.Select(entry => entry.Direction).ToArray());
        Assert.All(latest, entry => Assert.Equal("trn_0001", entry.TurnId));
    }

    public static IEnumerable<object[]> TurnActionIds() =>
    [
        ["an action", ActionMessage("analyze_workload").ToJsonString(), "analyze_workload"],
        ["an error", """{"version":"1.0","error":{"code":"VALIDATION_FAILED","surfaceId":"health-builder","path":"/components/0/text","message":"Bad."}}""", "VALIDATION_FAILED"],
        ["an error code with spaces around it", """{"version":"1.0","error":{"code":"  RENDER_CRASH ","surfaceId":"health-builder","message":"Failed."}}""", "RENDER_CRASH"],
        ["an error code of 80 characters", $$$"""{"version":"1.0","error":{"code":"{{{new string('E', 80)}}}","surfaceId":"health-builder","message":"Failed."}}""", new string('E', 64)],
        ["an error code of spaces", """{"version":"1.0","error":{"code":"   ","surfaceId":"health-builder","message":"Failed."}}""", "renderer_error"]
    ];

    [Theory]
    [MemberData(nameof(TurnActionIds))]
    public async Task NamesTheActionOfEveryTurnRequestSoItFitsTheAgentRequestContract(string name, string message, string actionId)
    {
        using var host = HostWith(ToolTurn([], GoodSurface));
        var (client, sessionId, _) = await CreateAsync(host);
        using var _ = client;

        using var response = await Post(client, $"/api/a2ui-builder/sessions/{sessionId}/turns", TurnBody("trn_0001", 0, (JsonObject)JsonNode.Parse(message)!), CancellationToken.None);

        Assert.True(response.StatusCode == HttpStatusCode.OK, $"{name}: {await response.Content.ReadAsStringAsync()}");
        var envelope = host.Builder.Calls.Single(call => call.Op == "turn").Envelope!;
        Assert.Equal(actionId, envelope.ActionId);
        Assert.InRange(envelope.ActionId!.Length, 1, 64);
    }

    // ---- transaction rules ----

    public static IEnumerable<object[]> InvalidReplies() =>
    [
        ["an empty reply", "", "Updated the builder.", "/assistantReply"],
        ["a blank reply", "   ", "Updated the builder.", "/assistantReply"],
        ["a reply of 16001 characters", new string('r', 16001), "Updated the builder.", "/assistantReply"],
        ["an empty summary", "Done.", "", "/summary"],
        ["a summary of 401 characters", "Done.", new string('s', 401), "/summary"]
    ];

    [Theory]
    [MemberData(nameof(InvalidReplies))]
    public async Task RejectsASubmissionWithoutAValidReplyOrSummary(string name, string reply, string summary, string path)
    {
        using var host = new A2uiBuilderTestHost();
        var transaction = new A2uiBuilderTransaction(await CreateDocument(host), DateTimeOffset.UnixEpoch);

        var output = transaction.Submit([JsonDocument.Parse(GoodSurface).RootElement.Clone()], reply, summary);

        Assert.False(output.Accepted, name);
        Assert.Equal(path, Assert.Single(output.Errors).Path);
        Assert.Null(transaction.Accepted);
        Assert.Equal(1, transaction.RepairAttempts);
    }

    [Theory]
    [InlineData(0)]
    [InlineData(33)]
    public async Task RejectsDomainEditsOutsideTheMutationBudget(int count)
    {
        using var host = new A2uiBuilderTestHost();
        var document = await CreateDocument(host);
        var transaction = new A2uiBuilderTransaction(document, DateTimeOffset.UnixEpoch);
        var mutation = JsonDocument.Parse("""{"type":"set_stage","stage":"model"}""").RootElement.Clone();

        var output = transaction.StageDomain([.. Enumerable.Repeat(mutation, count)]);

        Assert.False(output.Accepted);
        Assert.Equal("/mutations", Assert.Single(output.DomainErrors).Path);
        Assert.Equal("resources", transaction.Staged.Stage);
        Assert.Empty(output.ChangedDomainPaths);
    }

    [Fact]
    public async Task ReportsWhichDomainPathsAMutationBatchChanged()
    {
        using var host = new A2uiBuilderTestHost();
        var document = await CreateDocument(host);
        var transaction = new A2uiBuilderTransaction(document, DateTimeOffset.UnixEpoch);

        var output = transaction.StageDomain([JsonDocument.Parse(ModelDomain(document.State)).RootElement.GetProperty("mutations").EnumerateArray().First().Clone()]);

        Assert.True(output.Accepted);
        Assert.Equal(new[] { "/selectedResourceIds" }, output.ChangedDomainPaths);
        Assert.Equal(document.State.CompiledPreview.ScopeHash.Length, output.ScopeHash.Length);
        Assert.NotEqual(document.State.CompiledPreview.ScopeHash, output.ScopeHash);
        Assert.Equal(1, output.NextRevision);
    }

    [Fact]
    public async Task RefusesToCommitASurfaceOverAModelThatFailsItsOwnChecks()
    {
        using var host = new A2uiBuilderTestHost();
        var document = await CreateDocument(host);
        var app = document.State.AvailableResources.Single(resource => resource.Type == "Microsoft.Web/sites");
        var other = document.State.AvailableResources.Single(resource => resource.Type == "Microsoft.Storage/storageAccounts");
        // A signal that reads a resource its component does not bind. The reducer refuses this edit, so the state is built by hand.
        var broken = document.State with
        {
            SelectedResourceIds = [app.Id, other.Id],
            Flows =
            [
                new HealthFlow("flow", "Flow", "Objective",
                [
                    new HealthComponent("web", "Web", [new ResourceBinding("b-web", app.Id, "Runs", "Standard")], [new ResourceHealthSignalSpec("s-other", "Other", other.Id)])
                ])
            ]
        };

        var (prepared, errors) = A2uiBuilderCommit.Prepare(broken, document.State.Surface, [JsonDocument.Parse(GoodSurface).RootElement.Clone()], DateTimeOffset.UnixEpoch);

        Assert.Null(prepared);
        var error = Assert.Single(errors);
        Assert.Equal("DOMAIN_NOT_READY", error.Code);
        Assert.Equal("/domain", error.Path);
        Assert.Contains("SIGNAL_UNBOUND", error.Message);
    }

    public static IEnumerable<object[]> SurfacesWithoutAWorkingModelView() =>
    [
        ["a text-only surface",
         Components("""{"id":"root","component":"Column","children":["strip","readiness","summary"]}""", Strip, Bar, """{"id":"summary","component":"Text","text":"Done."}"""),
         new[] { "HealthModelPreview", "ChoicePicker" }],
        ["a preview and a ledger without an input",
         Components("""{"id":"root","component":"Column","children":["strip","readiness","preview","ledger"]}""", Strip, Bar, Preview, Ledger),
         new[] { "ChoicePicker" }],
        ["an input without a preview",
         Components("""{"id":"root","component":"Column","children":["strip","readiness","decide","ledger"]}""", Strip, Bar, Decision, DecisionLabel, Ledger),
         new[] { "HealthModelPreview" }]
    ];

    [Theory]
    [MemberData(nameof(SurfacesWithoutAWorkingModelView))]
    public async Task AsksTheModelToAddThePreviewAndAnInputBeforeItCommitsASurfaceOverARealModel(string name, string surface, string[] missing)
    {
        using var host = new A2uiBuilderTestHost();
        var document = await CreateDocument(host);
        var transaction = new A2uiBuilderTransaction(document, DateTimeOffset.UnixEpoch);
        var model = new Player(transaction, []);
        Assert.True(model.Call("update_health_model_domain", ModelDomain(document.State))["accepted"]!.GetValue<bool>());

        var output = model.Submit(surface);

        Assert.False(output["accepted"]!.GetValue<bool>(), name);
        var errors = output["errors"]!.AsArray();
        Assert.Equal(missing.Length, errors.Count);
        Assert.All(errors, error =>
        {
            Assert.Equal("MISSING_REQUIRED_COMPONENT", error!["code"]!.GetValue<string>());
            Assert.True(error["repairable"]!.GetValue<bool>());
        });
        Assert.All(missing, expected => Assert.Contains(errors, error => error!["message"]!.GetValue<string>().Contains(expected, StringComparison.Ordinal)));
        Assert.Null(transaction.Accepted);
        Assert.Equal(1, transaction.RepairAttempts);

        Assert.True(model.Submit(GoodSurface)["accepted"]!.GetValue<bool>());
    }

    public static IEnumerable<object[]> SurfacesThatNeedNoWorkingModelView() =>
    [
        ["before the model has entities", false, Components("""{"id":"root","component":"Column","children":["strip","readiness","summary"]}""", Strip, Bar, """{"id":"summary","component":"Text","text":"Done."}""")],
        ["a text field as the input", true, Components("""{"id":"root","component":"Column","children":["strip","readiness","note","preview"]}""", Strip, Bar,
            """{"id":"note","component":"TextField","label":"Notes","value":{"@path":"/draft/note"}}""", Preview)]
    ];

    [Theory]
    [MemberData(nameof(SurfacesThatNeedNoWorkingModelView))]
    public async Task KeepsTheRuleOffWhenThereIsNoModelAndTakesAnyInputControl(string name, bool stageModel, string surface)
    {
        using var host = new A2uiBuilderTestHost();
        var document = await CreateDocument(host);
        var model = new Player(new A2uiBuilderTransaction(document, DateTimeOffset.UnixEpoch), []);
        if (stageModel)
            Assert.True(model.Call("update_health_model_domain", ModelDomain(document.State))["accepted"]!.GetValue<bool>());

        Assert.True(model.Submit(surface)["accepted"]!.GetValue<bool>(), name);
    }

    [Fact]
    public async Task CarriesACommittedTurnAcrossTheAgentWireWithoutLoss()
    {
        var log = new List<string>();
        using var host = HostWith(ToolTurn(log, GoodSurface));
        var created = await CreateDocument(host);
        using var message = JsonDocument.Parse(ActionMessage("analyze_workload", "Analyze.").ToJsonString());

        var reply = await host.Agent.ExecuteAsync(
            new AgentRequestEnvelope("turn", created.SessionId, created.OwnerId, "trn_0001", "action", ActionId: "analyze_workload",
                Payload: message.RootElement.Clone(), ExpectedRevision: 0, AgentRoute: "a2ui-builder"),
            CancellationToken.None);
        Assert.Equal("ok", reply.Status);

        // The hosted agent serializes AgentTurnResponse with UiJson.Options and the BFF reads it back the same way.
        var wire = JsonSerializer.Serialize(reply.ToTransport(), UiJson.Options);
        var received = JsonSerializer.Deserialize<AgentTurnResponse>(wire, UiJson.Options)!.Builder!;

        Assert.Equal("ok", received.Status);
        Assert.NotEmpty(reply.Snapshot!.State.Flows.Single().Components.SelectMany(component => component.Signals));
        Assert.True(JsonNode.DeepEquals(A2uiJson.ToNode(reply), A2uiJson.ToNode(received)));
        Valid("BuilderSessionSnapshot", A2uiJson.ToElement(received.Snapshot!));
    }

    // ---- owner isolation ----

    [Fact]
    public async Task HidesASessionFromEveryOtherOwner()
    {
        var log = new List<string>();
        using var host = HostWith(ToolTurn(log, GoodSurface));
        var (owner, sessionId, _) = await CreateAsync(host);
        using var _o = owner;
        var (other, otherSessionId, _) = await CreateAsync(host, "contoso-orders");
        using var _p = other;
        using var anonymous = host.CreateCookieClient();
        var turn = TurnBody("trn_0001", 0, ActionMessage("analyze_workload"));

        foreach (var client in new[] { anonymous, other })
        {
            using var get = await client.GetAsync($"/api/a2ui-builder/sessions/{sessionId}");
            using var transcript = await client.GetAsync($"/api/a2ui-builder/sessions/{sessionId}/transcript");
            using var post = await Post(client, $"/api/a2ui-builder/sessions/{sessionId}/turns", turn, CancellationToken.None);
            using var stream = await Post(client, $"/api/a2ui-builder/sessions/{sessionId}/turns/stream", turn, CancellationToken.None);
            foreach (var response in new[] { get, transcript, post, stream })
                await AssertProblemAsync(response, HttpStatusCode.NotFound);
        }

        Assert.Equal(0, host.Generator.Calls);
        Assert.Equal(HttpStatusCode.OK, (await owner.GetAsync($"/api/a2ui-builder/sessions/{sessionId}")).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await other.GetAsync($"/api/a2ui-builder/sessions/{otherSessionId}")).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await owner.GetAsync($"/api/a2ui-builder/sessions/{otherSessionId}")).StatusCode);
    }

    [Fact]
    public async Task StoreIsolatesOwnersEvenWhenSessionIdsCollide()
    {
        using var host = new A2uiBuilderTestHost();
        var document = await CreateDocument(host, "own_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", "ses_shared0001");

        Assert.Null(await host.Store.GetAsync("own_bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb", "ses_shared0001", CancellationToken.None));
        var other = await host.Store.CreateAsync(document with { OwnerId = "own_bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb" }, CancellationToken.None);
        Assert.Equal("own_bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb", other.Document.OwnerId);
        Assert.Equal("own_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", (await host.Store.GetAsync("own_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", "ses_shared0001", CancellationToken.None))!.Document.OwnerId);
    }

    // ---- streaming ----

    private static List<(string Event, JsonElement Data)> ParseSse(string body) =>
        [.. body.Split("\n\n", StringSplitOptions.RemoveEmptyEntries).Select(block =>
        {
            var lines = block.Split('\n');
            return (lines.Single(line => line.StartsWith("event: ", StringComparison.Ordinal))[7..], ContractJson.Parse(lines.Single(line => line.StartsWith("data: ", StringComparison.Ordinal))[6..]));
        })];

    [Fact]
    public async Task StreamsProgressMessagesReplyAndTheCommittedSnapshotInOrder()
    {
        var log = new List<string>();
        using var host = HostWith(ToolTurn(log, GoodSurface));
        var (client, sessionId, _) = await CreateAsync(host);
        using var _ = client;

        using var response = await Post(client, $"/api/a2ui-builder/sessions/{sessionId}/turns/stream", TurnBody("trn_0001", 0, ActionMessage("analyze_workload")), CancellationToken.None);

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        Assert.Equal("text/event-stream", response.Content.Headers.ContentType?.MediaType);
        var events = ParseSse(await response.Content.ReadAsStringAsync());
        var names = events.Select(item => item.Event).ToArray();
        Assert.Equal(new[] { "progress", "a2ui_message", "assistant_reply", "committed" }, names.Distinct().ToArray());
        Assert.Equal(names.OrderBy(name => Array.IndexOf(new[] { "progress", "a2ui_message", "assistant_reply", "committed" }, name)), names);
        Assert.Equal(new[] { "reading_state", "validating_a2ui", "committing" }, events.Where(item => item.Event == "progress").Select(item => item.Data.GetProperty("stage").GetString()).ToArray());
        foreach (var (name, data) in events)
            Valid("SseEvent", ContractJson.Parse(new JsonObject { ["event"] = name, ["data"] = JsonNode.Parse(data.GetRawText()) }.ToJsonString()));

        var message = events.Single(item => item.Event == "a2ui_message").Data;
        Assert.Equal(0, message.GetProperty("index").GetInt32());
        Assert.Equal(1, message.GetProperty("total").GetInt32());
        var committed = events.Last().Data;
        Assert.Equal(1, committed.GetProperty("revision").GetInt32());
        Assert.Equal("I updated the model.", events.Single(item => item.Event == "assistant_reply").Data.GetProperty("text").GetString());
        ContractJson.Equal(await SnapshotAsync(client, sessionId), committed.GetProperty("snapshot"));
    }

    [Fact]
    public async Task StreamedTurnsStillAnswerStaleRevisionsWithAnHttpConflict()
    {
        var log = new List<string>();
        using var host = HostWith(ToolTurn(log, GoodSurface));
        var (client, sessionId, _) = await CreateAsync(host);
        using var _ = client;
        (await Post(client, $"/api/a2ui-builder/sessions/{sessionId}/turns/stream", TurnBody("trn_0001", 0, ActionMessage("analyze_workload")), CancellationToken.None)).Dispose();

        using var stale = await Post(client, $"/api/a2ui-builder/sessions/{sessionId}/turns/stream", TurnBody("trn_0002", 0, Chat("Why?")), CancellationToken.None);

        await AssertProblemAsync(stale, HttpStatusCode.Conflict);
    }

    [Fact]
    public async Task StreamsAFailureAsAFailedEventAfterProgress()
    {
        using var host = HostWith(NeverValid([], """{"version":"1.0","deleteSurface":{"surfaceId":"health-builder"}}"""));
        var (client, sessionId, _) = await CreateAsync(host);
        using var _ = client;

        using var response = await Post(client, $"/api/a2ui-builder/sessions/{sessionId}/turns/stream", TurnBody("trn_0001", 0, ActionMessage("analyze_workload")), CancellationToken.None);

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var events = ParseSse(await response.Content.ReadAsStringAsync());
        Assert.Equal("progress", events[0].Event);
        Assert.Equal("failed", events[^1].Event);
        Valid("ProblemDetails", events[^1].Data);
        Assert.Equal(502, events[^1].Data.GetProperty("status").GetInt32());
        Assert.DoesNotContain(events, item => item.Event is "a2ui_message" or "committed");
    }

    // ---- renderer messages ----

    public static IEnumerable<object[]> AcceptedRendererMessages() =>
    [
        ["action without a user message", ActionMessage("analyze_workload").ToJsonString()],
        ["chat message", Chat("Why is the edge limited?").ToJsonString()],
        ["action with context", """{"version":"1.0","action":{"name":"answer_question","surfaceId":"health-builder","sourceComponentId":"q-go","timestamp":"2026-12-09T00:00:00Z","context":{"outcome":["latency"],"note":"x"}}}"""],
        ["validation error", """{"version":"1.0","error":{"code":"VALIDATION_FAILED","surfaceId":"health-builder","path":"/components/0/text","message":"Bad text."}}"""],
        ["generic error", """{"version":"1.0","error":{"code":"RENDER_CRASH","surfaceId":"health-builder","message":"The renderer failed."}}"""]
    ];

    [Theory]
    [MemberData(nameof(AcceptedRendererMessages))]
    public async Task AcceptsActionsAndErrorsFromTheRenderer(string name, string message)
    {
        var log = new List<string>();
        using var host = HostWith(ToolTurn(log, GoodSurface));
        var (client, sessionId, _) = await CreateAsync(host);
        using var _ = client;

        using var response = await Post(client, $"/api/a2ui-builder/sessions/{sessionId}/turns", TurnBody("trn_0001", 0, (JsonObject)JsonNode.Parse(message)!), CancellationToken.None);

        Assert.True(response.StatusCode == HttpStatusCode.OK, $"{name}: {await response.Content.ReadAsStringAsync()}");
        var transcript = (await SnapshotAsync(client, sessionId)).GetProperty("transcript").EnumerateArray().Single(record => record.GetProperty("direction").GetString() == "renderer_to_agent");
        Valid("TranscriptRecord", transcript);
        var chatTexts = (await SnapshotAsync(client, sessionId)).GetProperty("chatHistory").EnumerateArray().Where(entry => entry.GetProperty("role").GetString() == "user").ToArray();
        Assert.Equal(name == "chat message" ? 1 : 0, chatTexts.Length);
    }

    public static IEnumerable<object[]> RejectedRendererMessages() =>
    [
        ["chat message without userMessage", ActionMessage("chat_message", source: "chat-rail").ToJsonString()],
        ["chat message with an empty userMessage", Chat("").ToJsonString()],
        ["chat message from another component", ActionMessage("chat_message", "Hi", source: "hero-go").ToJsonString()],
        ["action without a timestamp", """{"version":"1.0","action":{"name":"go","surfaceId":"health-builder","sourceComponentId":"x","context":{}}}"""],
        ["action without context", """{"version":"1.0","action":{"name":"go","surfaceId":"health-builder","sourceComponentId":"x","timestamp":"2026-12-09T00:00:00Z"}}"""],
        ["wrong protocol version", """{"version":"0.8","action":{"name":"go","surfaceId":"health-builder","sourceComponentId":"x","timestamp":"2026-12-09T00:00:00Z","context":{}}}"""],
        ["function call from the renderer", """{"version":"1.0","callAgentFunction":{"surfaceId":"health-builder","functionCallId":"call-1","callFunction":{"call":"required","args":{"value":1}}}}"""],
        ["action and error together", """{"version":"1.0","action":{"name":"go","surfaceId":"health-builder","sourceComponentId":"x","timestamp":"2026-12-09T00:00:00Z","context":{}},"error":{"code":"X","message":"m","surfaceId":"health-builder"}}"""],
        ["unknown top-level property", """{"version":"1.0","hello":1,"action":{"name":"go","surfaceId":"health-builder","sourceComponentId":"x","timestamp":"2026-12-09T00:00:00Z","context":{}}}"""],
        ["validation error without a path", """{"version":"1.0","error":{"code":"VALIDATION_FAILED","surfaceId":"health-builder","message":"m"}}"""],
        ["empty message", "{}"],
        ["message that is not an object", "[]"]
    ];

    [Theory]
    [MemberData(nameof(RejectedRendererMessages))]
    public async Task RejectsMalformedRendererMessagesBeforeTheAgentRuns(string name, string message)
    {
        var log = new List<string>();
        using var host = HostWith(ToolTurn(log, GoodSurface));
        var (client, sessionId, _) = await CreateAsync(host);
        using var _ = client;
        var body = new JsonObject { ["turnId"] = "trn_0001", ["expectedRevision"] = 0, ["message"] = JsonNode.Parse(message) };

        using var response = await Post(client, $"/api/a2ui-builder/sessions/{sessionId}/turns", body, CancellationToken.None);
        using var stream = await Post(client, $"/api/a2ui-builder/sessions/{sessionId}/turns/stream", body, CancellationToken.None);

        await AssertProblemAsync(response, HttpStatusCode.BadRequest);
        await AssertProblemAsync(stream, HttpStatusCode.BadRequest);
        Assert.Equal(0, host.Generator.Calls);
        Assert.True(host.Builder.Calls.All(call => call.Op != "turn"), name);
    }

    [Theory]
    [InlineData("""{"expectedRevision":0,"message":{}}""")]
    [InlineData("""{"turnId":"x","expectedRevision":0,"message":{}}""")]
    [InlineData("""{"turnId":"trn_0001","expectedRevision":-1,"message":{"version":"1.0","action":{"name":"go","surfaceId":"s","sourceComponentId":"x","timestamp":"2026-12-09T00:00:00Z","context":{}}}}""")]
    [InlineData("""{"turnId":"trn_0001","message":{"version":"1.0","action":{"name":"go","surfaceId":"s","sourceComponentId":"x","timestamp":"2026-12-09T00:00:00Z","context":{}}}}""")]
    [InlineData("""{"turnId":"trn_0001","expectedRevision":99999999999,"message":{"version":"1.0","action":{"name":"go","surfaceId":"s","sourceComponentId":"x","timestamp":"2026-12-09T00:00:00Z","context":{}}}}""")]
    public async Task RejectsTurnRequestsWithoutAValidEnvelope(string body)
    {
        using var host = new A2uiBuilderTestHost();
        var (client, sessionId, _) = await CreateAsync(host);
        using var _ = client;

        using var response = await client.PostAsync($"/api/a2ui-builder/sessions/{sessionId}/turns", new StringContent(body, Encoding.UTF8, "application/json"));

        await AssertProblemAsync(response, HttpStatusCode.BadRequest);
    }

    [Fact]
    public async Task RejectsAnActionForAnotherSurface()
    {
        var log = new List<string>();
        using var host = HostWith(ToolTurn(log, GoodSurface));
        var (client, sessionId, _) = await CreateAsync(host);
        using var _ = client;

        using var response = await Post(client, $"/api/a2ui-builder/sessions/{sessionId}/turns", TurnBody("trn_0001", 0, ActionMessage("go", surfaceId: "other-surface")), CancellationToken.None);

        await AssertProblemAsync(response, HttpStatusCode.BadRequest);
        Assert.Equal(0, host.Generator.Calls);
    }

    // ---- transcript ----

    [Fact]
    public async Task ServesTheTranscriptAsNdjsonInBothDirections()
    {
        var log = new List<string>();
        using var host = HostWith(ToolTurn(log, GoodSurface));
        var (client, sessionId, _) = await CreateAsync(host);
        using var owned = client;
        (await Post(client, $"/api/a2ui-builder/sessions/{sessionId}/turns", TurnBody("trn_0001", 0, Chat("Start here.")), CancellationToken.None)).Dispose();

        using var all = await client.GetAsync($"/api/a2ui-builder/sessions/{sessionId}/transcript");
        using var agent = await client.GetAsync($"/api/a2ui-builder/sessions/{sessionId}/transcript?direction=agent_to_renderer");
        using var renderer = await client.GetAsync($"/api/a2ui-builder/sessions/{sessionId}/transcript?direction=renderer_to_agent");

        Assert.All(new[] { all, agent, renderer }, response =>
        {
            Assert.Equal(HttpStatusCode.OK, response.StatusCode);
            Assert.Equal("application/x-ndjson", response.Content.Headers.ContentType?.MediaType);
        });
        var wrapped = await ContractJson.ReadNdjsonAsync(all, CancellationToken.None);
        var agentLines = await ContractJson.ReadNdjsonAsync(agent, CancellationToken.None);
        var rendererLines = await ContractJson.ReadNdjsonAsync(renderer, CancellationToken.None);

        Assert.Equal(4, wrapped.Length);
        Assert.Equal(3, agentLines.Length);
        Assert.Single(rendererLines);
        Assert.All(wrapped, record => Valid("TranscriptRecord", record));
        Assert.All(agentLines, message => Assert.Empty(A2uiSchemaRegistry.Shared.ValidateAgentMessage(message)));
        Assert.All(rendererLines, message => Valid("RendererTurnMessage", message));
        Assert.Equal("chat_message", rendererLines[0].GetProperty("action").GetProperty("name").GetString());
        Assert.Equal(new[] { "agent_to_renderer", "agent_to_renderer", "renderer_to_agent", "agent_to_renderer" }, wrapped.Select(record => record.GetProperty("direction").GetString()).ToArray());
        Assert.Equal(new[] { 0, 0, 1, 1 }, wrapped.Select(record => record.GetProperty("revision").GetInt32()).ToArray());
        Assert.All(agentLines, message => Assert.True(message.TryGetProperty("createSurface", out _) || message.TryGetProperty("updateComponents", out _)));

        using var bad = await client.GetAsync($"/api/a2ui-builder/sessions/{sessionId}/transcript?direction=sideways");
        await AssertProblemAsync(bad, HttpStatusCode.BadRequest);
    }

    // ---- static routes ----

    [Fact]
    public async Task ServesTheCatalogAndTheStarterWorkloads()
    {
        using var host = new A2uiBuilderTestHost();
        using var client = host.CreateCookieClient();

        using var catalog = await client.GetAsync("/api/a2ui-builder/catalog");
        using var workloads = await client.GetAsync("/api/a2ui-builder/workloads");

        Assert.Equal(HttpStatusCode.OK, catalog.StatusCode);
        var catalogJson = await ContractJson.ReadAsync(catalog, CancellationToken.None);
        Valid("CatalogDocument", catalogJson);
        Assert.Equal(A2uiSchemaRegistry.CatalogId, catalogJson.GetProperty("catalogId").GetString());
        var workloadJson = await ContractJson.ReadAsync(workloads, CancellationToken.None);
        Valid("StarterWorkloadCatalog", workloadJson);
        Assert.False(workloadJson.TryGetProperty("defaultAzureScope", out _));
        Assert.Equal(HttpStatusCode.NotFound, (await client.GetAsync("/api/a2ui-builder/azure/default-scope")).StatusCode);
    }

    [Fact]
    public async Task OffersTheConfiguredDefaultAzureScope()
    {
        using var host = new A2uiBuilderTestHost(discovery: new FakeAzureDiscovery { DefaultScope = new AzureDefaultScope(Subscription, Group) });
        using var client = host.CreateCookieClient();

        using var scope = await client.GetAsync("/api/a2ui-builder/azure/default-scope");
        using var workloads = await client.GetAsync("/api/a2ui-builder/workloads");

        Assert.Equal(HttpStatusCode.OK, scope.StatusCode);
        var scopeJson = await ContractJson.ReadAsync(scope, CancellationToken.None);
        Valid("DefaultAzureScope", scopeJson);
        Assert.Equal(Group, scopeJson.GetProperty("resourceGroup").GetString());
        var workloadJson = await ContractJson.ReadAsync(workloads, CancellationToken.None);
        Valid("StarterWorkloadCatalog", workloadJson);
        ContractJson.Equal(scopeJson, workloadJson.GetProperty("defaultAzureScope"));
    }

    [Fact]
    public async Task ListsReadableAzureResourceGroupsAgainstTheWireContract()
    {
        var discovery = new FakeAzureDiscovery
        {
            AllowAnyScope = true,
            DefaultScope = new AzureDefaultScope(Subscription, Group),
            ResourceGroups = () =>
            [
                new AzureResourceGroupRecord(Subscription, "rg-alpha", "swedencentral", "Demo Sub"),
                new AzureResourceGroupRecord(Subscription, Group, "eastus2", "Demo Sub")
            ]
        };
        using var host = new A2uiBuilderTestHost(discovery: discovery);
        using var client = host.CreateCookieClient();

        using var response = await client.GetAsync("/api/a2ui-builder/azure/resource-groups");

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var list = await ContractJson.ReadAsync(response, CancellationToken.None);
        Valid("AzureResourceGroupList", list);
        Assert.True(list.GetProperty("allowAnyScope").GetBoolean());
        Assert.Equal(Group, list.GetProperty("defaultScope").GetProperty("resourceGroup").GetString());
        Assert.Equal(2, list.GetProperty("resourceGroups").GetArrayLength());
    }

    [Fact]
    public async Task ListsAzureResourcesWithoutHealthModels()
    {
        using var host = new A2uiBuilderTestHost(discovery: new FakeAzureDiscovery { Resources = (subscription, group) => LiveResources(subscription, group, "Microsoft.CloudHealth/healthmodels") });
        using var client = host.CreateCookieClient();

        using var response = await client.GetAsync($"/api/a2ui-builder/azure/resources?subscriptionId={Subscription}&resourceGroup={Group}");

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var list = await ContractJson.ReadAsync(response, CancellationToken.None);
        Valid("AzureResourceList", list);
        Assert.Equal(3, list.GetProperty("resources").GetArrayLength());
        Assert.DoesNotContain("CloudHealth", list.GetProperty("resources").GetRawText());
    }

    [Theory]
    [InlineData("subscriptionId=abc&resourceGroup=rg", HttpStatusCode.BadRequest)]
    [InlineData("subscriptionId=11111111111141118111111111111111&resourceGroup=rg", HttpStatusCode.BadRequest)]
    [InlineData("resourceGroup=rg", HttpStatusCode.BadRequest)]
    [InlineData("subscriptionId=11111111-1111-4111-8111-111111111111&resourceGroup=bad/group", HttpStatusCode.BadRequest)]
    [InlineData("subscriptionId=11111111-1111-4111-8111-111111111111&resourceGroup=..", HttpStatusCode.BadRequest)]
    [InlineData("subscriptionId=11111111-1111-4111-8111-111111111111&resourceGroup=.", HttpStatusCode.BadRequest)]
    [InlineData("subscriptionId=11111111-1111-4111-8111-111111111111&resourceGroup=rg.", HttpStatusCode.BadRequest)]
    [InlineData("subscriptionId=11111111-1111-4111-8111-111111111111", HttpStatusCode.BadRequest)]
    public async Task ValidatesAzureResourceQueries(string query, HttpStatusCode status)
    {
        using var host = new A2uiBuilderTestHost();
        using var client = host.CreateCookieClient();

        using var response = await client.GetAsync($"/api/a2ui-builder/azure/resources?{query}");

        await AssertProblemAsync(response, status);
        Assert.Empty(host.Discovery.Calls);
    }

    [Theory]
    [InlineData(HttpStatusCode.BadRequest, HttpStatusCode.BadRequest)]
    [InlineData(HttpStatusCode.Forbidden, HttpStatusCode.Forbidden)]
    [InlineData(HttpStatusCode.NotFound, HttpStatusCode.NotFound)]
    [InlineData(HttpStatusCode.BadGateway, HttpStatusCode.BadGateway)]
    public async Task MapsDiscoveryFailuresToProblems(HttpStatusCode discovered, HttpStatusCode expected)
    {
        using var host = new A2uiBuilderTestHost(discovery: new FakeAzureDiscovery { Failure = new AzureDiscoveryException(discovered, "Discovery said no.") });
        using var client = host.CreateCookieClient();

        using var listing = await client.GetAsync($"/api/a2ui-builder/azure/resources?subscriptionId={Subscription}&resourceGroup={Group}");
        using var groups = await client.GetAsync("/api/a2ui-builder/azure/resource-groups");
        using var create = await Post(client, "/api/a2ui-builder/sessions", new JsonObject
        {
            ["customScope"] = new JsonObject { ["subscriptionId"] = Subscription, ["resourceGroup"] = Group }
        }, CancellationToken.None);

        await AssertProblemAsync(listing, expected);
        await AssertProblemAsync(groups, expected);
        await AssertProblemAsync(create, expected);
    }

    // ---- access key ----

    [Theory]
    [InlineData("/healthz", "none", HttpStatusCode.OK)]
    [InlineData("/", "none", HttpStatusCode.Unauthorized)]
    [InlineData("/", "wrong-query", HttpStatusCode.Unauthorized)]
    [InlineData("/api/a2ui-builder/workloads", "none", HttpStatusCode.Unauthorized)]
    [InlineData("/api/a2ui-builder/workloads", "wrong-query", HttpStatusCode.Unauthorized)]
    [InlineData("/api/a2ui-builder/workloads", "wrong-header", HttpStatusCode.Unauthorized)]
    [InlineData("/api/a2ui-builder/workloads", "wrong-cookie", HttpStatusCode.Unauthorized)]
    [InlineData("/?harness=health-graph", "query", HttpStatusCode.Found)]
    [InlineData("/api/a2ui-builder/workloads", "query", HttpStatusCode.OK)]
    [InlineData("/api/a2ui-builder/workloads", "header", HttpStatusCode.OK)]
    [InlineData("/api/a2ui-builder/workloads", "cookie", HttpStatusCode.OK)]
    public async Task GatesTheAppBehindTheAccessKey(string path, string credential, HttpStatusCode expected)
    {
        const string secret = "test-access-key";
        using var host = new A2uiBuilderTestHost();
        using var gated = host.WithWebHostBuilder(builder => builder.ConfigureAppConfiguration((_, config) =>
            config.AddInMemoryCollection(new Dictionary<string, string?> { ["DECGENUI_ACCESS_KEY"] = $" {secret} " })));
        using var client = gated.CreateClient(new WebApplicationFactoryClientOptions { AllowAutoRedirect = false });

        string WithKey(string key) => path.Contains('?') ? path.Replace("?", $"?key={key}&") : $"{path}?key={key}";
        using var request = new HttpRequestMessage(HttpMethod.Get, credential switch
        {
            "query" => WithKey(secret),
            "wrong-query" => WithKey("wrong"),
            _ => path
        });
        switch (credential)
        {
            case "header": request.Headers.Add("X-Access-Key", secret); break;
            case "wrong-header": request.Headers.Add("X-Access-Key", "wrong"); break;
            case "wrong-cookie": request.Headers.Add("Cookie", "decgenui_access=deadbeef"); break;
            case "cookie":
                using (var signIn = await client.GetAsync($"/?key={secret}"))
                    request.Headers.Add("Cookie", signIn.Headers.GetValues("Set-Cookie").Single().Split(';')[0]);
                break;
        }

        using var response = await client.SendAsync(request);

        Assert.Equal(expected, response.StatusCode);
        if (expected == HttpStatusCode.Found)
        {
            Assert.Equal("/?harness=health-graph", response.Headers.Location?.OriginalString);
            var cookie = response.Headers.GetValues("Set-Cookie").Single();
            Assert.StartsWith("decgenui_access=", cookie);
            Assert.Contains("httponly", cookie, StringComparison.OrdinalIgnoreCase);
            Assert.Contains("samesite=lax", cookie, StringComparison.OrdinalIgnoreCase);
            Assert.DoesNotContain(secret, cookie);
        }
        else if (expected == HttpStatusCode.Unauthorized && path.StartsWith("/api/"))
        {
            await AssertProblemAsync(response, expected);
            Assert.Equal("no-store", response.Headers.CacheControl?.ToString());
        }
        else if (expected == HttpStatusCode.Unauthorized)
        {
            Assert.Equal("text/html", response.Content.Headers.ContentType?.MediaType);
            Assert.Equal("no-store", response.Headers.CacheControl?.ToString());
        }
    }

    // ---- engine ----

    [Fact]
    public async Task DropsHealthModelsThatACallerSendsStraightToTheEngine()
    {
        using var host = new A2uiBuilderTestHost();
        using var payload = JsonDocument.Parse($$$"""{"customScope":{"subscriptionId":"{{{Subscription}}}","resourceGroup":"{{{Group}}}"}}""");
        var resources = LiveResources(Subscription, Group, "Microsoft.CloudHealth/healthmodels", "microsoft.cloudhealth/healthmodels/entities");

        var reply = await host.Agent.ExecuteAsync(
            new AgentRequestEnvelope("create_session", "ses_engine0001", "own_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", AgentRoute: "a2ui-builder",
                Payload: payload.RootElement.Clone(), BuilderPayload: new JsonObject { ["availableResources"] = JsonSerializer.SerializeToNode(resources, A2uiJson.Options) }),
            CancellationToken.None);

        Assert.Equal("ok", reply.Status);
        Assert.Equal(3, reply.Snapshot!.State.AvailableResources.Count);
        Assert.DoesNotContain(reply.Snapshot.State.AvailableResources, resource => A2uiBuilderAgent.IsHealthModel(resource.Type));
    }

    [Fact]
    public async Task AnswersTranscriptAndSessionReadsOnlyForTheOwner()
    {
        using var host = new A2uiBuilderTestHost();
        var document = await CreateDocument(host);

        foreach (var op in new[] { "get_session", "get_transcript" })
        {
            var own = await host.Agent.ExecuteAsync(new AgentRequestEnvelope(op, document.SessionId, document.OwnerId, AgentRoute: "a2ui-builder"), CancellationToken.None);
            var foreign = await host.Agent.ExecuteAsync(new AgentRequestEnvelope(op, document.SessionId, "own_bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb", AgentRoute: "a2ui-builder"), CancellationToken.None);
            Assert.Equal("ok", own.Status);
            Assert.Equal("not_found", foreign.Status);
        }

        var transcript = await host.Agent.ExecuteAsync(new AgentRequestEnvelope("get_transcript", document.SessionId, document.OwnerId, AgentRoute: "a2ui-builder"), CancellationToken.None);
        Assert.Equal(document.Transcript.Count, transcript.Transcript!.Count);
    }

    // ---- store ----

    public static IEnumerable<object[]> Stores() => [["in-memory"], ["foundry-local-file"]];

    [Theory]
    [MemberData(nameof(Stores))]
    public async Task StoresEnforceEtagsAndOwnerIsolation(string kind)
    {
        var root = Path.Combine(AppContext.BaseDirectory, $"builder-state-{Guid.NewGuid():N}");
        var previousRoot = Environment.GetEnvironmentVariable("AGENTSERVER_STATE_ROOT");
        var previousHosting = Environment.GetEnvironmentVariable("FOUNDRY_HOSTING_ENVIRONMENT");
        try
        {
            IA2uiBuilderSessionStore store;
            if (kind == "in-memory")
                store = new InMemoryA2uiBuilderSessionStore();
            else
            {
                Directory.CreateDirectory(root);
                Environment.SetEnvironmentVariable("AGENTSERVER_STATE_ROOT", root);
                Environment.SetEnvironmentVariable("FOUNDRY_HOSTING_ENVIRONMENT", null);
                store = new AgentApp::DecGenUiLab.Agent.A2ui.FoundryA2uiBuilderSessionStore(new DummyCredential(), $"decgenui-test-{Guid.NewGuid():N}", isHostedInFoundry: false);
            }

            using var host = new A2uiBuilderTestHost();
            var seed = await CreateDocument(host, "own_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", "ses_store00001");
            var first = await store.CreateAsync(seed, CancellationToken.None);
            Assert.False(string.IsNullOrWhiteSpace(first.Etag));
            Assert.Equal(seed.Transcript.Count, first.Document.Transcript.Count);
            await Assert.ThrowsAsync<SessionConflictException>(() => store.CreateAsync(seed, CancellationToken.None));

            var second = await store.ReplaceAsync(seed with { Revision = 1, LastTurnId = "trn_0001" }, first.Etag, CancellationToken.None);
            Assert.NotEqual(first.Etag, second.Etag);
            var third = await store.ReplaceAsync(second.Document with { Revision = 2 }, second.Etag, CancellationToken.None);
            Assert.Equal(2, third.Document.Revision);

            // A stale ETag, a wildcard and a missing document write nothing.
            await Assert.ThrowsAsync<SessionConflictException>(() => store.ReplaceAsync(third.Document with { Revision = 3 }, first.Etag, CancellationToken.None));
            await Assert.ThrowsAsync<SessionConflictException>(() => store.ReplaceAsync(third.Document with { Revision = 3 }, "*", CancellationToken.None));
            await Assert.ThrowsAsync<SessionConflictException>(() => store.ReplaceAsync(third.Document with { SessionId = "ses_missing0001", Revision = 3 }, third.Etag, CancellationToken.None));
            Assert.Equal(2, (await store.GetAsync("own_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", "ses_store00001", CancellationToken.None))!.Document.Revision);

            // Another owner sees nothing, and a document of one owner never loads under another.
            Assert.Null(await store.GetAsync("own_bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb", "ses_store00001", CancellationToken.None));

            // The whole document survives the store: surface, preview, ledger, transcript and receipts.
            var loaded = (await store.GetAsync("own_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", "ses_store00001", CancellationToken.None))!.Document;
            Assert.Empty(A2uiSchemaRegistry.Shared.ValidateState(A2uiJson.ToElement(loaded.State)));
            Assert.Equal(seed.State.Surface!.Components.Count, loaded.State.Surface!.Components.Count);
            Assert.Equal(A2uiBuilderSessions.CatalogVersion, loaded.CatalogVersion);
        }
        finally
        {
            Environment.SetEnvironmentVariable("AGENTSERVER_STATE_ROOT", previousRoot);
            Environment.SetEnvironmentVariable("FOUNDRY_HOSTING_ENVIRONMENT", previousHosting);
            if (Directory.Exists(root))
                Directory.Delete(root, recursive: true);
        }
    }

    private sealed class DummyCredential : Azure.Core.TokenCredential
    {
        public override Azure.Core.AccessToken GetToken(Azure.Core.TokenRequestContext requestContext, CancellationToken cancellationToken) =>
            new("unused", DateTimeOffset.UtcNow.AddHours(1));

        public override ValueTask<Azure.Core.AccessToken> GetTokenAsync(Azure.Core.TokenRequestContext requestContext, CancellationToken cancellationToken) =>
            ValueTask.FromResult(new Azure.Core.AccessToken("unused", DateTimeOffset.UtcNow.AddHours(1)));
    }
}
