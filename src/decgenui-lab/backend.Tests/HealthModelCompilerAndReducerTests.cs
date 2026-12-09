using System.Text.Json;
using System.Text.Json.Nodes;
using DecGenUiLab.Core;
using DecGenUiLab.Core.A2ui;
using Json.Schema;
using Xunit;

namespace DecGenUiLab.Backend.Tests;

public sealed class HealthModelCompilerAndReducerTests
{
    private const string Sub = "/subscriptions/00000000-0000-4000-8000-000000000001/resourceGroups/rg-contoso-commerce-prod/providers/";
    private const string Storefront = Sub + "Microsoft.Cdn/profiles/fd-contoso-global/afdEndpoints/storefront";
    private const string App = Sub + "Microsoft.Web/sites/app-contoso-store";
    private const string Sql = Sub + "Microsoft.Sql/servers/sql-contoso-store/databases/commerce";
    private const string Redis = Sub + "Microsoft.Cache/Redis/cache-contoso-prod";
    private const string Storage = Sub + "Microsoft.Storage/storageAccounts/stcontosoprod01";
    private const string Workspace = "/subscriptions/00000000-0000-4000-8000-000000000001/resourceGroups/rg-contoso-commerce-prod/providers/Microsoft.OperationalInsights/workspaces/law-contoso";

    private static readonly DateTimeOffset Now = new(2026, 12, 9, 0, 0, 0, TimeSpan.Zero);

    private static readonly StarterWorkloadCatalog Starter =
        StarterWorkloadCatalog.Parse(File.ReadAllText(Path.Combine(AppContext.BaseDirectory, "a2ui", "starter-workloads.json")));

    private static HealthBuilderState Fresh() => HealthBuilderState.FromStarter(Starter, "contoso-commerce", "contoso-commerce-prod", Now);

    private static JsonElement Raw(DomainMutation mutation) => A2uiJson.ToElement(mutation);

    private static (HealthBuilderState Next, IReadOnlyList<DomainError> Errors) Apply(HealthBuilderState state, params DomainMutation[] mutations) =>
        HealthBuilderReducer.Apply(state, [.. mutations.Select(Raw)], Now);

    private static HealthBuilderState Ok(HealthBuilderState state, params DomainMutation[] mutations)
    {
        var (next, errors) = Apply(state, mutations);
        Assert.True(errors.Count == 0, string.Join("; ", errors.Select(error => $"{error.Code} {error.Path} {error.Message}")));
        return next;
    }

    private static MetricSignalSpec Metric(HealthBuilderState state, string id, string resourceId, string metricId)
    {
        var resource = state.AvailableResources.Single(item => item.Id == resourceId);
        var metric = resource.Metrics.Single(item => item.Id == metricId);
        return new MetricSignalSpec(id, metric.DisplayName, resource.Id, metric, metric.EvaluationRules!);
    }

    private static EvaluationRules Rules() => new(new EvaluationRule("GreaterThan", 5), new EvaluationRule("GreaterThan", 1));

    /// <summary>Three resources mapped through one flow of three components. Every reading exists in the inventory.</summary>
    private static HealthBuilderState Modeled(string stage = "model")
    {
        var fresh = Fresh();
        return Ok(fresh,
            new SelectResourcesMutation([Storefront, App, Sql]),
            new AddFlowMutation(new HealthFlow(
                "browse", "Browse and buy", "Customers browse and pay.",
                [
                    new HealthComponent("edge", "Edge", [new ResourceBinding("b-edge", Storefront, "Serves pages", "Standard")],
                        [Metric(fresh, "s-origin", Storefront, "origin-health")], "Delivers the storefront"),
                    new HealthComponent("web", "Web app", [new ResourceBinding("b-web", App, "Runs the shop", "Standard")],
                        [Metric(fresh, "s-fivexx", App, "http-five-xx"), new ResourceHealthSignalSpec("s-health", "App availability", App)]),
                    new HealthComponent("data", "Data", [new ResourceBinding("b-data", Sql, "Stores orders", "Limited")], [])
                ],
                "Checkout fails", 99.9)),
            new SetStageMutation(stage));
    }

    // ---- scope hash ----

    [Theory]
    [InlineData("interactive", "spa")]
    [InlineData(" Interactive ", "SPA")]
    public void ScopeHashMatchesThePlanningGraphAndIgnoresCaseAndOrder(string workload, string architecture)
    {
        const string Rg = "/subscriptions/00000000-0000-4000-8000-000000000001/resourceGroups/rg/providers/";
        string[] types = ["Microsoft.Web/sites", "Microsoft.Sql/servers/databases"];
        string[] ids = [Rg + "Microsoft.Web/sites/App", Rg + "Microsoft.Sql/servers/s/databases/db"];

        Assert.Equal("d741da686a5ebbf1", ScopeHashCalculator.Compute(workload, architecture, types, ids));
        Assert.Equal("d741da686a5ebbf1", ScopeHashCalculator.Compute(
            workload, architecture, types.Reverse().Select(type => type.ToUpperInvariant()), ids.Reverse().Select(id => id.ToLowerInvariant())));
    }

    [Theory]
    [InlineData("batch", "other", "", "85c35a8c40f0e44a")]
    [InlineData("batch", "unknown", "", "85c35a8c40f0e44a")]
    [InlineData("batch", "", "", "85c35a8c40f0e44a")]
    public void ScopeHashTreatsUnknownArchitectureAsNone(string workload, string architecture, string types, string expected) =>
        Assert.Equal(expected, ScopeHashCalculator.Compute(workload, architecture, types.Split(',', StringSplitOptions.RemoveEmptyEntries), []));

    [Fact]
    public void ScopeHashOfOneResourceMatchesThePlanningGraph() =>
        Assert.Equal("587ee950d59b2b98", ScopeHashCalculator.Compute(
            "interactive", "spa", ["microsoft.web/sites"],
            ["/subscriptions/00000000-0000-4000-8000-000000000001/resourceGroups/rg/providers/Microsoft.Web/sites/App"]));

    [Theory]
    [InlineData("not-an-id")]
    [InlineData("/subscriptions")]
    [InlineData("/subscriptions/abc/")]
    [InlineData("/resourceGroups/rg/providers/Microsoft.Web/sites/app")]
    [InlineData("/subscriptions/abc/resource Groups/rg")]
    public void ScopeHashRejectsMalformedResourceIds(string id) =>
        Assert.Throws<ArgumentException>(() => ScopeHashCalculator.Compute("batch", "", [], [id]));

    [Fact]
    public void ScopeHashChangesWhenTheSelectionChanges()
    {
        var state = Fresh();
        Assert.NotEqual(ScopeHashCalculator.Compute(state), ScopeHashCalculator.Compute(Ok(state, new SelectResourcesMutation([App]))));
        Assert.NotEqual(ScopeHashCalculator.Compute(state), ScopeHashCalculator.Compute(Ok(state, new SetWorkloadMutation("workflow", "spa"))));
    }

    // ---- data-model policy and pointers ----

    [Theory]
    [InlineData("/model", RootOwnership.ServerOwned)]
    [InlineData("/diff/changes/0", RootOwnership.ServerOwned)]
    [InlineData("/stage", RootOwnership.ServerOwned)]
    [InlineData("/resources/0/name", RootOwnership.ServerOwned)]
    [InlineData("/draft", RootOwnership.AgentOwned)]
    [InlineData("/ui/a~1b~0c", RootOwnership.AgentOwned)]
    [InlineData("/scratch", RootOwnership.Unknown)]
    [InlineData("/draft/a~2", RootOwnership.Unknown)]
    [InlineData("/draft/__proto__", RootOwnership.Unknown)]
    [InlineData("/ui/a/constructor", RootOwnership.Unknown)]
    [InlineData("draft", RootOwnership.Unknown)]
    [InlineData("/", RootOwnership.Unknown)]
    [InlineData("", RootOwnership.Unknown)]
    [InlineData(null, RootOwnership.Unknown)]
    public void PolicyClassifiesTheRootOfAPointer(string? pointer, RootOwnership expected) =>
        Assert.Equal(expected, DataModelRootPolicy.Classify(pointer));

    [Theory]
    [InlineData("""{"a":{"b":1}}""", "/a/b", "1")]
    [InlineData("""{"a":[10,20]}""", "/a/1", "20")]
    [InlineData("""{"a/b":{"c~d":true}}""", "/a~1b/c~0d", "true")]
    [InlineData("""{"a":null}""", "/a", "null")]
    [InlineData("""{"a":1}""", "/b", null)]
    [InlineData("""{"a":[1]}""", "/a/5", null)]
    [InlineData("""{"a":[1]}""", "/a/01", null)]
    [InlineData("""{"a":1}""", "/a~2", null)]
    public void PointerGetReadsEscapedTokens(string json, string pointer, string? expected)
    {
        var found = DataModelPointer.TryGet(JsonNode.Parse(json), pointer, out var value);
        Assert.Equal(expected is not null, found);
        if (expected is not null)
            Assert.Equal(expected, value?.ToJsonString() ?? "null");
        if (!pointer.Contains("~2", StringComparison.Ordinal))
            Assert.Equal(value?.ToJsonString(), DataModelPointer.Get(JsonNode.Parse(json), pointer)?.ToJsonString());
        else
            Assert.Throws<ArgumentException>(() => DataModelPointer.Get(JsonNode.Parse(json), pointer));
    }

    [Theory]
    [InlineData("""{}""", "/a/b", "1", """{"a":{"b":1}}""")]
    [InlineData("""{"a":[1,2]}""", "/a/0", "9", """{"a":[9,2]}""")]
    [InlineData("""{"a":[1,2]}""", "/a/2", "3", """{"a":[1,2,3]}""")]
    [InlineData("""{"a":[1,2]}""", "/a/-", "3", """{"a":[1,2,3]}""")]
    [InlineData("""{"a/b":1}""", "/a~1b", "2", """{"a/b":2}""")]
    [InlineData("""{"a":{"b":1,"c":2}}""", "/a/b", null, """{"a":{"c":2}}""")]
    [InlineData("""{"a":[1,2,3]}""", "/a/1", null, """{"a":[1,3]}""")]
    [InlineData("""{"a":1}""", "/missing/x", null, """{"a":1}""")]
    public void PointerSetAndRemoveReturnANewObject(string json, string pointer, string? value, string expected)
    {
        var root = (JsonObject)JsonNode.Parse(json)!;
        var before = root.ToJsonString();
        var next = DataModelPointer.Set(root, pointer, value is null ? null : JsonNode.Parse(value));
        Assert.Equal(expected, next.ToJsonString());
        Assert.Equal(before, root.ToJsonString());
        if (value is null)
            Assert.Equal(expected, DataModelPointer.Remove(root, pointer).ToJsonString());
    }

    [Theory]
    [InlineData("""{"a":1}""", "/a/b", "1")]
    [InlineData("""{"a":[1]}""", "/a/3", "1")]
    [InlineData("""{"a":[1]}""", "/a/x", "1")]
    [InlineData("""{"a":1}""", "/a~2", "1")]
    [InlineData("""{"a":1}""", "", "1")]
    [InlineData("""{"a":1}""", "/__proto__/x", "1")]
    [InlineData("""{"a":{}}""", "/a/constructor", "1")]
    [InlineData("""{"a":{}}""", "/a/prototype/x", "1")]
    [InlineData("""{"a":{}}""", "/a/constructor", "null")]
    public void PointerSetRefusesWhatItCannotReach(string json, string pointer, string value)
    {
        var root = (JsonObject)JsonNode.Parse(json)!;
        Assert.False(DataModelPointer.TrySet(root, pointer, JsonNode.Parse(value), out var next, out var error));
        Assert.NotEmpty(error);
        Assert.Same(root, next);
        Assert.Throws<ArgumentException>(() => DataModelPointer.Set(root, pointer, JsonNode.Parse(value)));
    }

    // ---- legacy planning answers ----

    [Theory]
    [InlineData("answered", "known")]
    [InlineData("unknown", "unknown")]
    [InlineData("declined", "declined")]
    [InlineData("cleared", "cleared")]
    [InlineData("deferred", null)]
    [InlineData("known", null)]
    public void PlanningAdapterMapsLegacyStates(string legacy, string? expected) =>
        Assert.Equal(expected, HealthBuilderPlanningAdapter.MapState(legacy));

    [Theory]
    [InlineData("userInput", "user")]
    [InlineData("user", "user")]
    [InlineData("inventory", "inventory")]
    [InlineData("reader", "reader")]
    [InlineData("measurement", "measurement")]
    [InlineData("assumption", "assumption")]
    [InlineData("azure_verified", null)]
    [InlineData("inferred", null)]
    public void PlanningAdapterMapsLegacyProvenance(string legacy, string? expected) =>
        Assert.Equal(expected, HealthBuilderPlanningAdapter.MapProvenance(legacy));

    [Theory]
    [InlineData("""{"kind":"answer","questionId":"Q_WORKLOAD","response":{"state":"answered","value":"interactive"},"scopeHash":"d741da686a5ebbf1","ts":"2026-12-08T10:00:00Z","seq":4,"provenance":"userInput"}""", "known", "user", "interactive", null)]
    [InlineData("""{"kind":"answer","questionId":"Q_SLO","state":"unknown","scopeHash":"d741da686a5ebbf1","recordedAt":"2026-12-08T10:00:00Z"}""", "unknown", "user", null, null)]
    [InlineData("""{"kind":"answer","questionId":"Q_SLO","response":{"state":"declined"},"scopeHash":"d741da686a5ebbf1","ts":"2026-12-08T10:00:00Z","provenance":"assumption"}""", "declined", "assumption", null, null)]
    [InlineData("""{"kind":"clear","questionId":"Q_SLO","decisionKey":"k","scopeHash":"d741da686a5ebbf1","ts":"2026-12-08T10:00:00Z"}""", "cleared", "user", null, null)]
    [InlineData("""{"kind":"answer","questionId":"Q_SLO","response":{"state":"answered","value":1},"scopeHash":"d741da686a5ebbf1","ts":"2026-12-08T10:00:00Z","provenance":"azure_verified"}""", null, null, null, "INVALID_LEGACY_ANSWER")]
    [InlineData("""{"kind":"answer","questionId":"Q_SLO","response":{"state":"deferred"},"scopeHash":"d741da686a5ebbf1","ts":"2026-12-08T10:00:00Z"}""", null, null, null, "INVALID_LEGACY_ANSWER")]
    [InlineData("""{"kind":"answer","questionId":"Q_SLO","response":{"state":"answered"},"scopeHash":"d741da686a5ebbf1","ts":"2026-12-08T10:00:00Z"}""", null, null, null, "INVALID_LEGACY_ANSWER")]
    [InlineData("""{"kind":"answer","questionId":"slo","state":"unknown","scopeHash":"d741da686a5ebbf1","ts":"2026-12-08T10:00:00Z"}""", null, null, null, "INVALID_LEGACY_ANSWER")]
    [InlineData("""{"kind":"answer","questionId":"Q_SLO\n","state":"unknown","scopeHash":"d741da686a5ebbf1","ts":"2026-12-08T10:00:00Z"}""", null, null, null, "INVALID_LEGACY_ANSWER")]
    [InlineData("""{"kind":"answer","questionId":"Q_SLO","state":"unknown","scopeHash":"d741da686a5ebbf1\n","ts":"2026-12-08T10:00:00Z"}""", null, null, null, "INVALID_LEGACY_ANSWER")]
    [InlineData("""{"kind":"answer","questionId":"Q_SLO","state":"unknown","scopeHash":"not-a-hash","ts":"2026-12-08T10:00:00Z"}""", null, null, null, "INVALID_LEGACY_ANSWER")]
    public void PlanningAdapterMapsAnswersAndKeepsTheScopeHash(string legacy, string? state, string? provenance, string? value, string? errorCode)
    {
        var (entry, error) = HealthBuilderPlanningAdapter.MapAnswer(JsonDocument.Parse(legacy).RootElement);
        Assert.Equal(errorCode, error?.Code);
        if (errorCode is not null)
            return;

        Assert.Equal(state, entry!.State);
        Assert.Equal(provenance, entry.Provenance);
        Assert.Equal("d741da686a5ebbf1", entry.ScopeHash);
        Assert.Equal(value, entry.Value?.GetValue<string>());
    }

    // ---- reducer: every mutation kind ----

    private static object[] Kind(string name, Func<HealthBuilderState, DomainMutation[]> mutations, Func<HealthBuilderState, object?> observe, object? expected) =>
        [name, mutations, observe, expected!];

    private static object[] Rejected(string name, Func<HealthBuilderState, JsonElement[]> mutations, string code, string path) =>
        [name, mutations, code, path];

    private static object[] Step(string name, Func<HealthBuilderState> build, string maturity, double min, double max, bool eligible, string[] milestones) =>
        [name, build, maturity, min, max, eligible, milestones];

    public static IEnumerable<object[]> MutationKinds() =>
    [
        Kind("select_resources", _ => [new SelectResourcesMutation([Redis.ToUpperInvariant().Replace("/SUBSCRIPTIONS/", "/subscriptions/")])],
            s => s.SelectedResourceIds.Count, 4),
        Kind("deselect_resources", _ => new DomainMutation[] { new SelectResourcesMutation([Redis]), new DeselectResourcesMutation([Redis]) },
            s => s.SelectedResourceIds.Count, 3),
        Kind("set_model_identity", _ => new DomainMutation[] { new SetModelIdentityMutation("renamed-model", "rg-other", "westeurope") },
            s => $"{s.ModelName}/{s.ResourceGroup}/{s.Location}", "renamed-model/rg-other/westeurope"),
        Kind("set_workload", _ => new DomainMutation[] { new SetWorkloadMutation("workflow", "queue") }, s => $"{s.WorkloadClass}/{s.ArchitectureFlavor}", "workflow/queue"),
        Kind("set_outcomes", _ => new DomainMutation[] { new SetOutcomesMutation([new Outcome("O_A", "A"), new Outcome("O_B", "B", "Second", 99)]) }, s => s.Outcomes.Count, 2),
        Kind("set_impact component", _ => new DomainMutation[] { new SetImpactMutation("component", "browse", "Limited", "web") },
            s => s.Flows[0].Components[1].Impact, "Limited"),
        Kind("set_impact flow", _ => new DomainMutation[] { new SetImpactMutation("flow", "browse", "Suppressed") },
            s => s.Flows[0].Components.Count(component => component.Impact == "Suppressed"), 3),
        Kind("set_impact resourceBinding", _ => new DomainMutation[] { new SetImpactMutation("resourceBinding", "browse", "Suppressed", "web", "b-web") },
            s => s.Flows[0].Components[1].ResourceBindings[0].Impact, "Suppressed"),
        Kind("clear_impact component", _ => new DomainMutation[] { new SetImpactMutation("component", "browse", "Limited", "web"), new ClearImpactMutation("component", "browse", "web") },
            s => s.Flows[0].Components[1].Impact, null),
        Kind("clear_impact resourceBinding", _ => new DomainMutation[] { new ClearImpactMutation("resourceBinding", "browse", "data", "b-data") },
            s => s.Flows[0].Components[2].ResourceBindings[0].Impact, "Standard"),
        Kind("add_flow", _ => new DomainMutation[] { new AddFlowMutation(new HealthFlow("pay", "Pay", "Customers pay.", [])) }, s => s.Flows.Count, 2),
        Kind("update_flow", _ => new DomainMutation[] { new UpdateFlowMutation("browse", new FlowPatch(Name: "Renamed", HealthObjective: 95)) },
            s => $"{s.Flows[0].Name}/{s.Flows[0].HealthObjective}/{s.Flows[0].Objective}", "Renamed/95/Customers browse and pay."),
        Kind("remove_flow", _ => new DomainMutation[] { new RemoveFlowMutation("browse") }, s => s.Flows.Count, 0),
        Kind("add_component", _ => new DomainMutation[] { new AddComponentMutation("browse", new HealthComponent("cache", "Cache", [], [])) }, s => s.Flows[0].Components.Count, 4),
        Kind("update_component", _ => new DomainMutation[] { new UpdateComponentMutation("browse", "web", new ComponentPatch(Name: "Web tier", Purpose: "Serves pages")) },
            s => $"{s.Flows[0].Components[1].Name}/{s.Flows[0].Components[1].Purpose}", "Web tier/Serves pages"),
        Kind("remove_component", _ => new DomainMutation[] { new RemoveComponentMutation("browse", "data") }, s => s.Flows[0].Components.Count, 2),
        Kind("add_resource_binding", _ => new DomainMutation[] { new SelectResourcesMutation([Redis]), new AddResourceBindingMutation("browse", "data", new ResourceBinding("b-cache", Redis, "Caches reads", "Standard")) },
            s => s.Flows[0].Components[2].ResourceBindings.Count, 2),
        Kind("update_resource_binding", _ => new DomainMutation[] { new UpdateResourceBindingMutation("browse", "data", "b-data", new BindingPatch(Purpose: "Holds orders", Impact: "Suppressed")) },
            s => $"{s.Flows[0].Components[2].ResourceBindings[0].Purpose}/{s.Flows[0].Components[2].ResourceBindings[0].Impact}", "Holds orders/Suppressed"),
        Kind("remove_resource_binding", _ => new DomainMutation[] { new RemoveResourceBindingMutation("browse", "data", "b-data") }, s => s.Flows[0].Components[2].ResourceBindings.Count, 0),
        Kind("add_signal", _ => new DomainMutation[] { new AddSignalMutation("browse", "edge", new ResourceHealthSignalSpec("s-edge-health", "Edge availability", Storefront)) },
            s => s.Flows[0].Components[0].Signals.Count, 2),
        Kind("update_signal", _ => new DomainMutation[] { new UpdateSignalMutation("browse", "web", "s-health", new ResourceHealthSignalSpec("s-health", "Renamed", App.ToLowerInvariant())) },
            s => $"{s.Flows[0].Components[1].Signals[1].Name}/{((ResourceHealthSignalSpec)s.Flows[0].Components[1].Signals[1]).ResourceId}", "Renamed/" + App),
        Kind("remove_signal", _ => new DomainMutation[] { new RemoveSignalMutation("browse", "web", "s-health") }, s => s.Flows[0].Components[1].Signals.Count, 1),
        Kind("record_planning_answer", _ => new DomainMutation[] { new RecordPlanningAnswerMutation("Q_SLO", "known", "user", JsonValue.Create(99.9)) },
            s => $"{s.AnswerLedger.Count}/{s.AnswerLedger[0].Sequence}/{s.AnswerLedger[0].State}/{s.AnswerLedger[0].Value}", "1/1/known/99.9"),
        Kind("set_stage", _ => new DomainMutation[] { new SetStageMutation("review") }, s => s.Stage, "review"),
    ];

    [Theory]
    [MemberData(nameof(MutationKinds))]
    public void AppliesEveryMutationKind(string name, Func<HealthBuilderState, DomainMutation[]> mutations, Func<HealthBuilderState, object?> observe, object? expected)
    {
        var before = Modeled();
        var after = Ok(before, mutations(before));
        Assert.Equal(expected, observe(after));
        Assert.NotEmpty(name);
    }

    public static IEnumerable<object[]> RejectedMutations() =>
    [
        Rejected("unknown resource to select", _ => [Raw(new SelectResourcesMutation([Sub + "Microsoft.Web/sites/other"]))], "UNKNOWN_RESOURCE", "/mutations/0/resourceIds/0"),
        Rejected("unknown resource to bind", s => [Raw(new AddResourceBindingMutation("browse", "data", new ResourceBinding("b-x", Sub + "Microsoft.Web/sites/other", "x", "Standard")))], "UNKNOWN_RESOURCE", "/flows/0/components/2/resourceBindings/1/resourceId"),
        Rejected("deselect of a bound resource", s => [Raw(new DeselectResourcesMutation([App]))], "RESOURCE_BOUND", "/mutations/0/resourceIds/0"),
        Rejected("duplicate flow id", s => [Raw(new AddFlowMutation(new HealthFlow("browse", "Again", "Again.", [])))], "DUPLICATE_ID", "/flows/1/id"),
        Rejected("duplicate component id across flows", s => [Raw(new AddFlowMutation(new HealthFlow("pay", "Pay", "Pay.", [new HealthComponent("web", "Web", [], [])])))], "DUPLICATE_ID", "/flows/1/components/0/id"),
        Rejected("duplicate signal id", s => [Raw(new AddSignalMutation("browse", "edge", new ResourceHealthSignalSpec("s-health", "Again", Storefront)))], "DUPLICATE_ID", "/flows/0/components/1/signals/1/id"),
        Rejected("duplicate binding id", s => [Raw(new AddResourceBindingMutation("browse", "edge", new ResourceBinding("b-web", Storefront, "x", "Standard")))], "DUPLICATE_ID", "/flows/0/components/1/resourceBindings/0/id"),
        Rejected("duplicate outcome id", s => [Raw(new SetOutcomesMutation([new Outcome("O_A", "A"), new Outcome("O_A", "B")]))], "DUPLICATE_ID", "/mutations/0/outcomes/1/id"),
        Rejected("signal on an unbound resource", s => [Raw(new AddSignalMutation("browse", "edge", new ResourceHealthSignalSpec("s-new", "New", App)))], "SIGNAL_UNBOUND", "/flows/0/components/0/signals/1/resourceId"),
        Rejected("binding removed under its signal", s => [Raw(new RemoveResourceBindingMutation("browse", "web", "b-web"))], "SIGNAL_UNBOUND", "/flows/0/components/1/signals/0/resourceId"),
        Rejected("signal id changed on update", s => [Raw(new UpdateSignalMutation("browse", "web", "s-health", new ResourceHealthSignalSpec("s-other", "x", App)))], "ID_MISMATCH", "/mutations/0/signal/id"),
        Rejected("unknown flow", s => [Raw(new RemoveFlowMutation("nope"))], "NOT_FOUND", "/mutations/0/flowId"),
        Rejected("unknown component", s => [Raw(new UpdateComponentMutation("browse", "nope", new ComponentPatch(Name: "x")))], "NOT_FOUND", "/mutations/0/componentId"),
        Rejected("unknown binding", s => [Raw(new RemoveResourceBindingMutation("browse", "web", "nope"))], "NOT_FOUND", "/mutations/0/bindingId"),
        Rejected("unknown signal", s => [Raw(new RemoveSignalMutation("browse", "web", "nope"))], "NOT_FOUND", "/mutations/0/signalId"),
        Rejected("model name too long", s => [Raw(new SetModelIdentityMutation(new string('a', 65)))], "INVALID_VALUE", "/mutations/0/modelName"),
        Rejected("known answer without a value", s => [Raw(new RecordPlanningAnswerMutation("Q_SLO", "known", "user"))], "INVALID_MUTATION", "/mutations/0"),
        Rejected("unknown mutation type", s => [JsonDocument.Parse("""{"type":"delete_everything"}""").RootElement], "INVALID_MUTATION", "/mutations/0/type"),
        Rejected("empty mutation type", s => [JsonDocument.Parse("""{"type":""}""").RootElement], "INVALID_MUTATION", "/mutations/0/type"),
        Rejected("mutation type with a double underscore", s => [JsonDocument.Parse("""{"type":"add__flow"}""").RootElement], "INVALID_MUTATION", "/mutations/0/type"),
        Rejected("mutation type with a leading underscore", s => [JsonDocument.Parse("""{"type":"_add_flow"}""").RootElement], "INVALID_MUTATION", "/mutations/0/type"),
        Rejected("mutation type with a trailing underscore", s => [JsonDocument.Parse("""{"type":"add_flow_"}""").RootElement], "INVALID_MUTATION", "/mutations/0/type"),
        Rejected("mutation type with a trailing newline", s => [JsonDocument.Parse("""{"type":"set_stage\n","stage":"review"}""").RootElement], "INVALID_MUTATION", "/mutations/0/type"),
        Rejected("flow id with a trailing newline", s => [JsonDocument.Parse("""{"type":"remove_flow","flowId":"browse\n"}""").RootElement], "INVALID_MUTATION", "/mutations/0/flowId"),
        Rejected("model name with a trailing newline", s => [JsonDocument.Parse("""{"type":"set_model_identity","modelName":"valid-name\n"}""").RootElement], "INVALID_MUTATION", "/mutations/0/modelName"),
        Rejected("question id with a trailing newline", s => [JsonDocument.Parse("""{"type":"record_planning_answer","questionId":"Q_SLO\n","state":"unknown","provenance":"user"}""").RootElement], "INVALID_MUTATION", "/mutations/0/questionId"),
        Rejected("ARM id with a trailing newline", s => [JsonDocument.Parse("""{"type":"select_resources","resourceIds":["%STOREFRONT%\n"]}""".Replace("%STOREFRONT%", Storefront)).RootElement], "INVALID_MUTATION", "/mutations/0/resourceIds/0"),
        Rejected("missing type", s => [JsonDocument.Parse("""{"resourceIds":[]}""").RootElement], "INVALID_MUTATION", "/mutations/0/type"),
        Rejected("impact outside the enum", s => [JsonDocument.Parse("""{"type":"set_impact","targetKind":"component","flowId":"browse","componentId":"web","impact":"High"}""").RootElement], "INVALID_MUTATION", "/mutations/0/impact"),
        Rejected("component impact without a component id", s => [JsonDocument.Parse("""{"type":"set_impact","targetKind":"component","flowId":"browse","impact":"Limited"}""").RootElement], "INVALID_MUTATION", "/mutations/0"),
        Rejected("signal with an unknown kind", s => [JsonDocument.Parse("""{"type":"add_signal","flowId":"browse","componentId":"edge","signal":{"id":"s-x","name":"x","kind":"Nope"}}""").RootElement], "INVALID_MUTATION", "/mutations/0/signal/kind"),
        Rejected("metric signal without a definition", s => [JsonDocument.Parse("""{"type":"add_signal","flowId":"browse","componentId":"edge","signal":{"id":"s-x","name":"x","kind":"AzureResourceMetric","resourceId":"%STOREFRONT%"}}""".Replace("%STOREFRONT%", Storefront)).RootElement], "INVALID_MUTATION", "/mutations/0/signal"),
        Rejected("extra property", s => [JsonDocument.Parse("""{"type":"set_stage","stage":"review","force":true}""").RootElement], "INVALID_MUTATION", "/mutations/0"),
        Rejected("bad ARM id", s => [JsonDocument.Parse("""{"type":"select_resources","resourceIds":["storefront"]}""").RootElement], "INVALID_MUTATION", "/mutations/0/resourceIds/0"),
        Rejected("bad flow id", s => [JsonDocument.Parse("""{"type":"remove_flow","flowId":"has space"}""").RootElement], "INVALID_MUTATION", "/mutations/0/flowId"),
        Rejected("bad model name", s => [JsonDocument.Parse("""{"type":"set_model_identity","modelName":"-bad"}""").RootElement], "INVALID_MUTATION", "/mutations/0/modelName"),
        Rejected("bad stage", s => [JsonDocument.Parse("""{"type":"set_stage","stage":"done"}""").RootElement], "INVALID_MUTATION", "/mutations/0/stage"),
    ];

    [Theory]
    [MemberData(nameof(RejectedMutations))]
    public void RejectsInvalidMutationsAtomically(string name, Func<HealthBuilderState, JsonElement[]> mutations, string code, string path)
    {
        var before = Modeled();
        var (next, errors) = HealthBuilderReducer.Apply(before, mutations(before), Now);

        Assert.True(errors.Any(error => error.Code == code && error.Path?.StartsWith(path, StringComparison.Ordinal) == true),
            $"{name}: expected {code} at {path}, got {string.Join("; ", errors.Select(error => $"{error.Code} {error.Path} {error.Message}"))}");
        Assert.Same(before, next);
        Assert.All(errors, error => Assert.StartsWith("/", error.Path));
    }

    [Fact]
    public void ASignalFailureNamesOnlyTheSchemaOfItsKind()
    {
        var raw = JsonDocument.Parse("""{"type":"add_signal","flowId":"browse","componentId":"edge","signal":{"id":"s-x","name":"x","kind":"AzureResourceMetric","resourceId":"%STOREFRONT%"}}"""
            .Replace("%STOREFRONT%", Storefront)).RootElement;
        var error = Assert.Single(HealthBuilderReducer.Apply(Modeled(), [raw], Now).Errors);
        Assert.Contains("definition", error.Message, StringComparison.Ordinal);
        Assert.Contains("evaluationRules", error.Message, StringComparison.Ordinal);
    }

    [Fact]
    public void RawMutationsMayPutTheirDiscriminatorsAnywhere()
    {
        var raw = JsonDocument.Parse("""{"signal":{"resourceId":"%STOREFRONT%","name":"Edge availability","id":"s-edge-health","kind":"AzureResourceHealth"},"componentId":"edge","flowId":"browse","type":"add_signal"}"""
            .Replace("%STOREFRONT%", Storefront)).RootElement;
        var (next, errors) = HealthBuilderReducer.Apply(Modeled(), [raw], Now);
        Assert.Empty(errors);
        Assert.IsType<ResourceHealthSignalSpec>(next.Flows[0].Components[0].Signals[1]);
    }

    [Fact]
    public void AFailingMutationBlocksTheWholeBatchAndEveryErrorIsListed()
    {
        var before = Modeled();
        var (next, errors) = Apply(before, new SetStageMutation("review"), new RemoveFlowMutation("nope"), new RemoveSignalMutation("browse", "web", "nope"));
        Assert.Same(before, next);
        Assert.Equal(["/mutations/1/flowId", "/mutations/2/signalId"], errors.Select(error => error.Path).Order());
    }

    // ---- answer ledger, staleness and gaps ----

    [Fact]
    public void TheLedgerIsAppendOnlyAndKeepsTheScopeOfEachAnswer()
    {
        var state = Modeled();
        var first = Ok(state, new RecordPlanningAnswerMutation("Q_SLO", "known", "user", JsonValue.Create(99.9)));
        var second = Ok(first, new RecordPlanningAnswerMutation("Q_SLO", "known", "assumption", JsonValue.Create(99.5)),
            new RecordPlanningAnswerMutation("Q_ALERTS", "declined", "user"));

        Assert.Equal([1, 2, 3], second.AnswerLedger.Select(entry => entry.Sequence));
        Assert.Equal(first.AnswerLedger[0], second.AnswerLedger[0]);
        Assert.All(second.AnswerLedger, entry => Assert.Equal(ScopeHashCalculator.Compute(state), entry.ScopeHash));
        Assert.All(second.AnswerLedger, entry => Assert.Equal(Now, entry.TimestampUtc));

        var current = HealthBuilderReducer.CurrentAnswers(second);
        Assert.Equal(["Q_SLO", "Q_ALERTS"], current.Select(answer => answer.Entry.QuestionId));
        Assert.Equal(99.5, current[0].Entry.Value!.GetValue<double>());
    }

    [Theory]
    [InlineData("select")]
    [InlineData("workload")]
    [InlineData("deselect")]
    public void AnswersGoStaleWhenTheScopeChanges(string change)
    {
        var answered = Ok(Modeled(),
            new SelectResourcesMutation([Redis]),
            new RecordPlanningAnswerMutation("Q_SLO", "known", "user", JsonValue.Create(99.9)));
        Assert.All(HealthBuilderReducer.CurrentAnswers(answered), answer => Assert.False(answer.Stale));
        Assert.Equal(1, Compiler(answered).Readiness.AnsweredCount);

        var next = Ok(answered, change switch
        {
            "select" => new SelectResourcesMutation([Storage]),
            "workload" => new SetWorkloadMutation("workflow", "queue"),
            _ => new DeselectResourcesMutation([Redis])
        });
        Assert.All(HealthBuilderReducer.CurrentAnswers(next), answer => Assert.True(answer.Stale));
        Assert.Contains(next.OpenGaps, gap => gap.Id == "gap-Q_SLO" && gap.Summary.Contains("different scope", StringComparison.Ordinal));
        Assert.Equal(0, Compiler(next).Readiness.AnsweredCount);
    }

    [Theory]
    [InlineData("unknown", "warning", true)]
    [InlineData("declined", "info", true)]
    [InlineData("cleared", "warning", true)]
    [InlineData("known", null, false)]
    public void AnswersThatLeaveAQuestionOpenBecomeGaps(string state, string? severity, bool gap)
    {
        var next = Ok(Modeled(), new RecordPlanningAnswerMutation("Q_SLO", state, "user", state == "known" ? JsonValue.Create(1) : null));
        Assert.Equal(gap, next.OpenGaps.Any(item => item.Id == "gap-Q_SLO"));
        Assert.Equal(severity, next.OpenGaps.SingleOrDefault(item => item.Id == "gap-Q_SLO")?.Severity);
    }

    [Fact]
    public void ALaterKnownAnswerClosesTheGap()
    {
        var open = Ok(Modeled(), new RecordPlanningAnswerMutation("Q_SLO", "unknown", "user"));
        Assert.Contains(open.OpenGaps, gap => gap.QuestionId == "Q_SLO");
        var closed = Ok(open, new RecordPlanningAnswerMutation("Q_SLO", "known", "user", JsonValue.Create(99.9)));
        Assert.DoesNotContain(closed.OpenGaps, gap => gap.QuestionId == "Q_SLO");
    }

    [Fact]
    public void SelectedResourcesNoComponentMapsBecomeGapsOnlyOnceAModelExists()
    {
        var selected = Ok(Fresh(), new SelectResourcesMutation([Redis]));
        Assert.Empty(selected.OpenGaps);

        var modeled = Ok(Modeled(), new SelectResourcesMutation([Redis]));
        var gap = Assert.Single(modeled.OpenGaps, item => item.Id.StartsWith("gap-unbound-", StringComparison.Ordinal));
        Assert.Equal([Redis], gap.TargetResourceIds);
    }

    // ---- compiler ----

    private static CompiledPreview Compiler(HealthBuilderState state) => HealthModelCompiler.Compile(state);

    [Fact]
    public void CompilesTheModelTreeAsAValidCloudHealthModel()
    {
        var state = Modeled();
        var preview = HealthModelCompiler.Compile(state, compiledAtUtc: Now);

        Assert.Empty(preview.DomainErrors);
        Assert.Equal(ScopeHashCalculator.Compute(state), preview.ScopeHash);
        Assert.Equal(
            ["contoso-commerce-prod", "contoso-commerce-prod-flow-1",
                "contoso-commerce-prod-component-1-1", "contoso-commerce-prod-resource-1",
                "contoso-commerce-prod-component-1-2", "contoso-commerce-prod-resource-2",
                "contoso-commerce-prod-component-1-3", "contoso-commerce-prod-resource-3"],
            preview.Model.Entities.Select(entity => entity.Name));
        Assert.Equal(7, preview.Model.Relationships.Count);
        Assert.Equal(["sd-s-fivexx", "sd-s-origin"], preview.Model.SignalDefinitions.Select(definition => definition.Name).Order(StringComparer.Ordinal));
        Assert.Empty(HealthModelCompiler.CheckGraph(preview.Model));

        var resourceEntities = preview.Model.Entities.Where(entity => entity.Name.Contains("-resource-", StringComparison.Ordinal)).ToArray();
        Assert.Equal([Storefront, App, Sql], resourceEntities.Select(entity => entity.Properties["signalGroups"]!["azureResource"]!["azureResourceId"]!.GetValue<string>()));
        Assert.Equal("Limited", resourceEntities[2].Properties["impact"]!.GetValue<string>());
        Assert.Equal("Enabled", resourceEntities[1].Properties["signalGroups"]!["azureResource"]!["resourceHealth"]!["enabled"]!.GetValue<string>());
        Assert.Equal(99.9, preview.Model.Entities[1].Properties["healthObjective"]!.GetValue<double>());
    }

    [Fact]
    public void ValidatesEveryCompiledShapeAgainstTheDefinitionOnlyCloudHealthSchema()
    {
        var strict = JsonSchema.FromText(
            """{"$defs":{"entity":{"maxProperties":1},"relationship":{"maxProperties":1},"signalDefinition":{"maxProperties":1}}}""",
            null, new Uri("https://example.test/strict-model-resources.json"));
        var preview = HealthModelCompiler.Compile(Modeled(), strict);
        var anonymous = HealthModelCompiler.Compile(Modeled(), JsonSchema.FromText(
            """{"$defs":{"entity":{"maxProperties":1},"relationship":true,"signalDefinition":true}}"""));

        Assert.Contains(anonymous.DomainErrors, error => error.Code == "CLOUDHEALTH_SCHEMA" && error.Path!.StartsWith("/model/entities/0/properties", StringComparison.Ordinal));
        Assert.DoesNotContain(anonymous.DomainErrors, error => error.Path!.StartsWith("/model/relationships", StringComparison.Ordinal));
        Assert.Contains(preview.DomainErrors, error => error.Code == "CLOUDHEALTH_SCHEMA" && error.Path!.StartsWith("/model/entities/0/properties", StringComparison.Ordinal));
        Assert.Contains(preview.DomainErrors, error => error.Code == "CLOUDHEALTH_SCHEMA" && error.Path!.StartsWith("/model/relationships/0/properties", StringComparison.Ordinal));
        Assert.Contains(preview.DomainErrors, error => error.Code == "CLOUDHEALTH_SCHEMA" && error.Path!.StartsWith("/model/signalDefinitions/0/properties", StringComparison.Ordinal));
        Assert.False(preview.Readiness.ApplyEligible);
        Assert.True(preview.Readiness.BlockerCount >= preview.DomainErrors.Count);
    }

    [Fact]
    public void ChecksCloudHealthNamesAndEmitsTheErrorsInThePreview()
    {
        var preview = HealthModelCompiler.Compile(Modeled() with { ModelName = "-" });
        Assert.Contains(preview.DomainErrors, error => error.Code == "CLOUDHEALTH_SCHEMA" && error.Path == "/model/entities/0/name");
    }

    [Theory]
    [InlineData("""{"$defs":{"entity":true,"relationship":true,"signalDefinition":true,"armName":{"maxLength":3}}}""", "contoso-commerce-prod", true)]
    [InlineData("""{"$defs":{"entity":true,"relationship":true,"signalDefinition":true}}""", "-", false)]
    public void ACustomCloudHealthSchemaOwnsTheNameChecksToo(string schema, string modelName, bool namesFail)
    {
        var preview = HealthModelCompiler.Compile(Modeled() with { ModelName = modelName }, JsonSchema.FromText(schema));
        Assert.Equal(namesFail, preview.DomainErrors.Any(error => error.Code == "CLOUDHEALTH_SCHEMA" && error.Path!.EndsWith("/name", StringComparison.Ordinal)));
    }

    [Theory]
    [InlineData("valid-name", true)]
    [InlineData("valid-name\n", false)]
    [InlineData("valid-name\r\n", false)]
    [InlineData("\nvalid-name", false)]
    public void ArmNamesRefuseLineBreaks(string name, bool valid) =>
        Assert.Equal(valid, A2uiSchemaRegistry.Shared.CloudHealth.Validate(CloudHealthShape.Name, JsonSerializer.SerializeToElement(name)).Count == 0);

    [Theory]
    [InlineData("SIG_WEB.REQ", "sig_web.req")]
    [InlineData("Req", "req")]
    [InlineData("a-B", "A-b")]
    public void SignalAndDefinitionNamesNeverCollideWithoutCase(string first, string second)
    {
        var fresh = Fresh();
        var state = Ok(Modeled(),
            new AddSignalMutation("browse", "web", Metric(fresh, first, App, "http-five-xx")),
            new AddSignalMutation("browse", "web", Metric(fresh, second, App, "http-five-xx")));
        var preview = HealthModelCompiler.Compile(state);

        Assert.Empty(preview.DomainErrors);
        var signals = preview.Model.Entities
            .SelectMany(entity => entity.Properties["signalGroups"]!["azureResource"]?["signals"]?.AsArray() ?? new JsonArray())
            .Select(signal => signal!["name"]!.GetValue<string>()).ToArray();
        var definitions = preview.Model.SignalDefinitions.Select(definition => definition.Name).ToArray();
        Assert.Equal(4, signals.Length);
        Assert.Equal(signals.Length, signals.Distinct(StringComparer.OrdinalIgnoreCase).Count());
        Assert.Equal(definitions.Length, definitions.Distinct(StringComparer.OrdinalIgnoreCase).Count());
        Assert.All(signals.Concat(definitions), name => Assert.Equal(name.ToLowerInvariant(), name));
    }

    [Fact]
    public void QuerySignalsAttachToTheComponentEntityAndStayUnverified()
    {
        var state = Ok(Modeled(),
            new AddSignalMutation("browse", "web", new LogSignalSpec("s-logs", "Failed requests", Workspace, "AppRequests | where Success == false | count", Rules(), ValueColumnName: "Count", TimeGrain: "PT5M", RefreshInterval: "PT5M")),
            new AddSignalMutation("browse", "web", new PrometheusSignalSpec("s-prom", "Request rate", Workspace, "sum(rate(http_requests_total[5m]))", Rules())));
        var preview = HealthModelCompiler.Compile(state);

        Assert.Empty(preview.DomainErrors);
        var component = preview.Model.Entities.Single(entity => entity.Name == "contoso-commerce-prod-component-1-2").Properties["signalGroups"]!;
        Assert.Equal(Workspace, component["azureLogAnalytics"]!["logAnalyticsWorkspaceResourceId"]!.GetValue<string>());
        Assert.Equal(Workspace, component["azureMonitorWorkspace"]!["azureMonitorWorkspaceResourceId"]!.GetValue<string>());
        Assert.Contains(preview.Model.SignalDefinitions, definition => definition.Properties["signalKind"]!.GetValue<string>() == "LogAnalyticsQuery");
        Assert.Contains(preview.Model.SignalDefinitions, definition => definition.Properties["signalKind"]!.GetValue<string>() == "PrometheusMetricsQuery");
        Assert.All(preview.Diff.Verification.Where(item => item.Signal is "Failed requests" or "Request rate"), item => Assert.Equal("not_run", item.Status));
    }

    [Fact]
    public void AMetricIsVerifiedOnlyWhenTheInventoryHoldsItsReading()
    {
        var verified = Compiler(Modeled());
        Assert.Equal(["verified"], verified.Diff.Verification.Select(item => item.Status).Distinct());
        Assert.Empty(verified.Diff.Findings);

        var silent = Modeled() with
        {
            AvailableResources = [.. Modeled().AvailableResources.Select(resource => resource.Id switch
            {
                App => resource with { AvailabilityState = "Unknown", Metrics = [.. resource.Metrics.Select(metric => metric with { ObservedValue = null })] },
                Storefront => resource with { Metrics = [] },
                _ => resource
            })]
        };
        var preview = Compiler(silent);
        var rows = preview.Diff.Verification.ToDictionary(item => $"{item.Entity}/{item.Signal}");
        Assert.Equal("not_run", rows["contoso-commerce-prod-resource-2/App availability"].Status);
        Assert.Null(rows["contoso-commerce-prod-resource-2/App availability"].Value);
        Assert.Equal("not_run", rows.Values.Single(item => item.Entity.EndsWith("resource-2", StringComparison.Ordinal) && item.Signal != "App availability").Status);
        Assert.Equal("not_run", rows.Values.Single(item => item.Entity.EndsWith("resource-1", StringComparison.Ordinal) && item.Query.Contains("OriginHealthPercentage", StringComparison.Ordinal)).Status);
        Assert.Equal(3, preview.Diff.Findings.Count(finding => finding.Severity == "medium"));
        Assert.Equal(3, preview.Readiness.WarningCount);
        Assert.All(preview.Diff.Findings, finding => Assert.NotEmpty(finding.ChangeIds!));

        var gaps = HealthBuilderReducer.Apply(silent, [Raw(new SetStageMutation("model"))], Now).Next.OpenGaps;
        Assert.Equal(3, gaps.Count(gap => gap.Id.StartsWith("gap-signal-", StringComparison.Ordinal)));
    }

    [Theory]
    [InlineData("unselected binding", "blocking", false)]
    [InlineData("duplicate binding", "medium", true)]
    [InlineData("unmapped selection", "high", false)]
    public void ReportsResourceCoverageProblemsAsFindings(string scenario, string severity, bool stillEligible)
    {
        var state = scenario switch
        {
            "unselected binding" => Ok(Modeled(), new AddResourceBindingMutation("browse", "data", new ResourceBinding("b-cache", Redis, "Caches", "Standard"))),
            "duplicate binding" => Ok(Modeled(), new AddResourceBindingMutation("browse", "data", new ResourceBinding("b-again", Sql, "Again", "Standard"))),
            _ => Ok(Modeled(), new SelectResourcesMutation([Redis]))
        };
        var preview = Compiler(state);

        Assert.Contains(preview.Diff.Findings, finding => finding.Severity == severity);
        Assert.Equal(stillEligible, preview.Readiness.ApplyEligible);
        Assert.Empty(preview.DomainErrors);
    }

    public static IEnumerable<object[]> ModelGraphs() =>
    [
        ["tree", new[] { "a", "b", "c" }, new[] { "a>b", "b>c" }, ""],
        ["diamond", new[] { "a", "b", "c", "d" }, new[] { "a>b", "a>c", "b>d", "c>d" }, ""],
        ["cycle", new[] { "a", "b", "c" }, new[] { "a>b", "b>c", "c>b" }, "cycle: b, c"],
        ["self loop", new[] { "a", "b" }, new[] { "a>b", "b>b" }, "cycle: b"],
        ["dangling child", new[] { "a" }, new[] { "a>x" }, "'x', which is not an entity"],
        ["dangling parent", new[] { "a" }, new[] { "x>a" }, "'x', which is not an entity"],
        ["duplicate entity", new[] { "a", "a" }, Array.Empty<string>(), "'a' is defined more than once"],
        ["duplicate entity that differs by case", new[] { "a", "A" }, Array.Empty<string>(), "'A' is defined more than once"],
        ["duplicate relationship that differs by case", new[] { "a", "b" }, new[] { "a>b", "A>b" }, "'link-A>b' is defined more than once"],
        ["endpoint that differs by case", new[] { "a", "b" }, new[] { "A>B" }, ""],
        ["cycle through endpoints that differ by case", new[] { "a", "b" }, new[] { "a>b", "B>A" }, "cycle: "],
    ];

    [Theory]
    [MemberData(nameof(ModelGraphs))]
    public void ChecksTheModelGraphForCyclesAndDanglingEndpoints(string name, string[] entities, string[] links, string expected)
    {
        var model = new PreviewModel(
            [.. entities.Select(entity => new PreviewEntity(entity, new JsonObject()))],
            [.. links.Select(link => new PreviewRelationship($"link-{link}", new JsonObject { ["parentEntityName"] = link.Split('>')[0], ["childEntityName"] = link.Split('>')[1] }))],
            []);
        var problems = HealthModelCompiler.CheckGraph(model);
        Assert.True(expected.Length == 0 ? problems.Count == 0 : problems.Any(problem => problem.Contains(expected, StringComparison.Ordinal)), $"{name}: {string.Join("; ", problems)}");
    }

    [Fact]
    public void TheDiffAgainstABaselineNamesAddedChangedAndRemovedParts()
    {
        var before = Modeled();
        var baseline = HealthModelCompiler.Compile(before).Model;
        var after = Ok(before,
            new UpdateFlowMutation("browse", new FlowPatch(Name: "Browse")),
            new RemoveComponentMutation("browse", "data"),
            new AddComponentMutation("browse", new HealthComponent("cache", "Cache", [], [])));

        var diff = HealthModelCompiler.Compile(after, baseline: baseline).Diff;
        var changes = diff.Changes.ToDictionary(change => change.Id);

        Assert.Equal("change", changes["entity-contoso-commerce-prod-flow-1"].Op);
        Assert.Equal("Browse and buy", changes["entity-contoso-commerce-prod-flow-1"].Before!["displayName"]!.GetValue<string>());
        Assert.Equal("Browse", changes["entity-contoso-commerce-prod-flow-1"].After!["displayName"]!.GetValue<string>());
        Assert.Equal("change", changes["entity-contoso-commerce-prod-component-1-3"].Op);
        Assert.Equal("remove", changes["entity-contoso-commerce-prod-resource-3"].Op);
        Assert.Equal("remove", changes["relationship-link-contoso-commerce-prod-resource-3"].Op);
        Assert.Null(changes["entity-contoso-commerce-prod-resource-3"].After);
        Assert.Equal(diff.Changes.Select(change => change.Id).Distinct().Count(), diff.Changes.Count);
        Assert.Contains("removed", diff.Summary, StringComparison.Ordinal);
    }

    [Fact]
    public void TheDefaultBaselineIsANewModelWithOnlyItsRoot()
    {
        var diff = Compiler(Modeled()).Diff;
        var root = diff.Changes.Single(change => change.Id == "entity-contoso-commerce-prod");
        Assert.Equal("change", root.Op);
        Assert.Empty(root.Before!.AsObject());
        Assert.All(diff.Changes.Where(change => change != root), change => Assert.Equal("add", change.Op));
        Assert.All(diff.Changes, change => Assert.NotEmpty(change.Reason));
    }

    [Fact]
    public void CompilingIsDeterministic()
    {
        var state = Modeled();
        Assert.Equal(JsonSerializer.Serialize(Compiler(state), A2uiJson.Options), JsonSerializer.Serialize(Compiler(state), A2uiJson.Options));
    }

    public static IEnumerable<object[]> ReadinessSteps() =>
    [
        Step("fresh", Fresh, "empty", 20.0, 20.0, false, new[] { "active", "pending", "pending" }),
        Step("resources selected", () => Ok(Fresh(), new SelectResourcesMutation([Storefront, App, Sql])), "resource_only", 40.0, 40.0, false, new[] { "active", "pending", "pending" }),
        Step("model mapped", () => Modeled(), "review_ready", 100.0, 100.0, true, new[] { "done", "active", "pending" }),
        Step("in review", () => Modeled("review"), "review_ready", 100.0, 100.0, true, new[] { "done", "done", "active" }),
        Step("a selected resource is unmapped", () => Ok(Modeled(), new SelectResourcesMutation([Redis])), "outcome_oriented", 80.0, 99.0, false, new[] { "done", "active", "pending" }),
        Step("an open question", () => Ok(Modeled(), new RecordPlanningAnswerMutation("Q_SLO", "unknown", "user")), "review_ready", 90.0, 99.0, true, new[] { "done", "active", "pending" }),
    ];

    [Theory]
    [MemberData(nameof(ReadinessSteps))]
    public void ReadinessAndMilestonesFollowTheBuild(string name, Func<HealthBuilderState> build, string maturity, double minScore, double maxScore, bool eligible, string[] milestones)
    {
        var preview = Compiler(build());
        Assert.Equal(maturity, preview.Readiness.Maturity);
        Assert.InRange(preview.Readiness.Score, minScore, maxScore);
        Assert.Equal(100, preview.Readiness.MaxScore);
        Assert.Equal(eligible, preview.Readiness.ApplyEligible);
        Assert.Equal(milestones, preview.Milestones.Select(milestone => milestone.Status));
        Assert.Equal(["resources", "model", "review"], preview.Milestones.Select(milestone => milestone.Id));
        Assert.NotEmpty(name);
    }

    [Fact]
    public void MilestonesGoStaleWhenTheScopeChangesAfterTheModelWasBuilt()
    {
        var modeled = Modeled();
        var committed = modeled with { CompiledPreview = Compiler(modeled) };
        Assert.DoesNotContain(Compiler(committed).Milestones, milestone => milestone.Status == "stale");

        var changed = Ok(committed, new SelectResourcesMutation([Redis]));
        var milestones = Compiler(changed).Milestones;
        Assert.Equal(["done", "stale", "stale"], milestones.Select(milestone => milestone.Status));
        Assert.Contains("changed after the model was built", milestones[1].Detail, StringComparison.Ordinal);

        var beforeAnyModel = Ok(Fresh(), new SelectResourcesMutation([App]));
        Assert.DoesNotContain(Compiler(beforeAnyModel).Milestones, milestone => milestone.Status == "stale");
    }

    [Fact]
    public void ServerDataRootsHoldTheCompiledTruthForEveryServerOwnedRoot()
    {
        var state = Ok(Modeled(), new RecordPlanningAnswerMutation("Q_SLO", "unknown", "user"));
        var preview = Compiler(state);
        var roots = HealthModelCompiler.BuildServerDataRoots(state, preview);

        Assert.Equal(DataModelRootPolicy.ServerOwnedRoots, roots.Select(pair => pair.Key));
        Assert.Equal(state.Stage, roots["stage"]!.GetValue<string>());
        Assert.Equal(preview.Model.Entities.Count, roots["model"]!["entities"]!.AsArray().Count);
        Assert.Equal(preview.Diff.Changes.Count, roots["diff"]!["changes"]!.AsArray().Count);
        Assert.Equal(3, roots["signals"]!.AsArray().Count);
        Assert.Equal(state.OpenGaps.Count, roots["gaps"]!.AsArray().Count);
        Assert.Equal(state.AvailableResources.Count, roots["resources"]!.AsArray().Count);
        Assert.Equal(3, roots["milestones"]!.AsArray().Count);
        Assert.Equal(100, roots["readiness"]!["maxScore"]!.GetValue<int>());
        Assert.Equal(DataModelOwnership.Frozen.ServerOwnedPaths, DataModelRootPolicy.ServerOwnedRoots.Select(root => "/" + root));
    }

    [Fact]
    public void TheStateAndItsPreviewMatchTheStateSchema()
    {
        var state = Ok(Modeled(), new SelectResourcesMutation([Redis]), new RecordPlanningAnswerMutation("Q_SLO", "unknown", "user"));
        Assert.Equal(2, state.OpenGaps.Count);
        var preview = Compiler(state);
        var committed = state with { CompiledPreview = preview, ChatHistory = [new ChatEntry("m1", "user", "Hello", "turn-1", 1, Now)] };

        Assert.Empty(A2uiSchemaRegistry.Shared.ValidateStateDefinition("CompiledPreview", A2uiJson.ToElement(preview)));
        Assert.Empty(A2uiSchemaRegistry.Shared.ValidateStateDefinition("HealthDiff", A2uiJson.ToElement(preview.Diff)));
        Assert.Empty(A2uiSchemaRegistry.Shared.ValidateStateDefinition("Flow", A2uiJson.ToElement(state.Flows[0])));
        Assert.All(state.AnswerLedger, entry => Assert.Empty(A2uiSchemaRegistry.Shared.ValidateStateDefinition("AnswerLedgerEntry", A2uiJson.ToElement(entry))));
        Assert.All(state.OpenGaps, gap => Assert.Empty(A2uiSchemaRegistry.Shared.ValidateStateDefinition("OpenGap", A2uiJson.ToElement(gap))));
        Assert.All(committed.ChatHistory, chat => Assert.Empty(A2uiSchemaRegistry.Shared.ValidateStateDefinition("ChatEntry", A2uiJson.ToElement(chat))));
        Assert.All(committed.AvailableResources, resource => Assert.Empty(A2uiSchemaRegistry.Shared.ValidateStateDefinition("AzureResource", A2uiJson.ToElement(resource))));
        Assert.All(preview.Signals, signal => Assert.Empty(A2uiSchemaRegistry.Shared.ValidateStateDefinition("HealthSignal", A2uiJson.ToElement(signal))));
    }

    [Fact]
    public void AFullCommittedStateMatchesTheFrozenStateSchema()
    {
        var state = Ok(Modeled(), new RecordPlanningAnswerMutation("Q_SLO", "unknown", "user"));
        var preview = Compiler(state);
        var roots = HealthModelCompiler.BuildServerDataRoots(state, preview);
        var (surface, errors) = A2uiSurfaceReducer.Apply(null, [
            JsonDocument.Parse("""{"version":"1.0","createSurface":{"surfaceId":"builder","catalogId":"https://decgenui-lab.local/a2ui/catalogs/health-builder/catalog.json"}}""").RootElement,
            JsonDocument.Parse("""{"version":"1.0","updateComponents":{"surfaceId":"builder","components":[{"id":"root","component":"Column","children":["preview","ledger","strip","bar"]},{"id":"preview","component":"HealthModelPreview","model":{"@path":"/model"},"diff":{"@path":"/diff"}},{"id":"ledger","component":"HealthDiffLedger","diff":{"@path":"/diff"},"model":{"@path":"/model"}},{"id":"strip","component":"HealthMilestoneStrip","milestones":{"@path":"/milestones"}},{"id":"bar","component":"HealthReadinessBar","readiness":{"@path":"/readiness"}}]}}""").RootElement
        ], roots, Now);
        Assert.Empty(errors);

        var committed = state with
        {
            CompiledPreview = preview,
            Surface = surface,
            ChatHistory = [new ChatEntry("m1", "user", "Hello", "turn-1", 1, Now)]
        };
        var issues = A2uiSchemaRegistry.Shared.ValidateState(A2uiJson.ToElement(committed));
        Assert.True(issues.Count == 0, string.Join("; ", issues.Take(5).Select(issue => $"{issue.InstancePath} {issue.Message}")));

        var broken = A2uiJson.ToNode(committed)!;
        broken["surface"]!["dataModel"]!.AsObject().Remove("stage");
        broken["flows"]![0]!["components"]![0]!["impact"] = "High";
        Assert.True(A2uiSchemaRegistry.Shared.ValidateState(JsonSerializer.SerializeToElement(broken)).Count > 0);

        var roundTrip = JsonSerializer.Deserialize<HealthBuilderState>(JsonSerializer.Serialize(committed, A2uiJson.Options), A2uiJson.Options)!;
        Assert.Equal(JsonSerializer.Serialize(committed, A2uiJson.Options), JsonSerializer.Serialize(roundTrip, A2uiJson.Options));
    }

    [Fact]
    public void TheRequestEnvelopeKeepsLegacyDispatchWhenTheRouteIsAbsent()
    {
        var legacy = new AgentRequestEnvelope("turn", "session-123", "owner-12345", Prompt: "hi");
        Assert.False(A2uiBuilderRoute.IsBuilder(legacy));
        Assert.Null(legacy.AgentRoute);
        Assert.DoesNotContain("agentRoute", JsonSerializer.Serialize(legacy, UiJson.Options), StringComparison.Ordinal);

        var builder = legacy with { AgentRoute = A2uiBuilderRoute.Name, BuilderPayload = new JsonObject { ["workloadId"] = "contoso-commerce" } };
        Assert.True(A2uiBuilderRoute.IsBuilder(builder));
        Assert.Contains("\"agentRoute\":\"a2ui-builder\"", JsonSerializer.Serialize(builder, UiJson.Options), StringComparison.Ordinal);
    }
}
