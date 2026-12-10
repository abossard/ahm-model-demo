using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.Json.Serialization;

namespace DecGenUiLab.Core.A2ui;

/// <summary>JSON options for the builder records. Discriminators may follow other properties.</summary>
public static class A2uiJson
{
    public static readonly JsonSerializerOptions Options = new(UiJson.Options) { AllowOutOfOrderMetadataProperties = true };

    public static JsonNode? ToNode<T>(T value) => JsonSerializer.SerializeToNode(value, Options);

    public static JsonElement ToElement<T>(T value) => JsonSerializer.SerializeToElement(value, Options);
}

public static class A2uiBuilderRoute
{
    public const string Name = "a2ui-builder";

    public static bool IsBuilder(AgentRequestEnvelope envelope) => envelope.AgentRoute == Name;
}

// ---- Azure inventory ----

public sealed record EvaluationRule(string Operator, double? Threshold = null, string? Sensitivity = null);

public sealed record EvaluationRules(EvaluationRule UnhealthyRule, EvaluationRule? DegradedRule = null);

public sealed record MetricDefinitionRecord(
    string Id,
    string DisplayName,
    string MetricNamespace,
    string MetricName,
    string AggregationType,
    string TimeGrain,
    string RefreshInterval,
    string DataUnit,
    string? DimensionFilter = null,
    double? ObservedValue = null,
    DateTimeOffset? ObservedAtUtc = null,
    EvaluationRules? EvaluationRules = null);

public sealed record AzureResourceRecord(
    string Id,
    string Name,
    string Type,
    string ResourceGroup,
    string Location,
    string AvailabilityState,
    IReadOnlyList<MetricDefinitionRecord> Metrics,
    DateTimeOffset? AvailabilityObservedAtUtc = null,
    IReadOnlyDictionary<string, string>? Tags = null);

// ---- Builder domain ----

public sealed record Outcome(string Id, string Name, string? Summary = null, double? HealthObjective = null);

public sealed record ResourceBinding(string Id, string ResourceId, string Purpose, string Impact);

public sealed record ResourceOverride(string Purpose, string Impact, string Provenance);

[JsonPolymorphic(TypeDiscriminatorPropertyName = "kind")]
[JsonDerivedType(typeof(MetricSignalSpec), "AzureResourceMetric")]
[JsonDerivedType(typeof(LogSignalSpec), "LogAnalyticsQuery")]
[JsonDerivedType(typeof(PrometheusSignalSpec), "PrometheusMetricsQuery")]
[JsonDerivedType(typeof(ResourceHealthSignalSpec), "AzureResourceHealth")]
public abstract record HealthSignalSpec(string Id, string Name, string? Provenance);

public sealed record MetricSignalSpec(
    string Id,
    string Name,
    string ResourceId,
    MetricDefinitionRecord Definition,
    EvaluationRules EvaluationRules,
    string? Provenance = null) : HealthSignalSpec(Id, Name, Provenance);

public sealed record LogSignalSpec(
    string Id,
    string Name,
    string WorkspaceResourceId,
    string QueryText,
    EvaluationRules EvaluationRules,
    string? ValueColumnName = null,
    string? TimeGrain = null,
    string? RefreshInterval = null,
    string? DataUnit = null,
    string? Provenance = null) : HealthSignalSpec(Id, Name, Provenance);

public sealed record PrometheusSignalSpec(
    string Id,
    string Name,
    string WorkspaceResourceId,
    string QueryText,
    EvaluationRules EvaluationRules,
    string? TimeGrain = null,
    string? RefreshInterval = null,
    string? DataUnit = null,
    string? Provenance = null) : HealthSignalSpec(Id, Name, Provenance);

public sealed record ResourceHealthSignalSpec(
    string Id,
    string Name,
    string ResourceId,
    string? Provenance = null) : HealthSignalSpec(Id, Name, Provenance);

public sealed record HealthComponent(
    string Id,
    string Name,
    IReadOnlyList<ResourceBinding> ResourceBindings,
    IReadOnlyList<HealthSignalSpec> Signals,
    string? Purpose = null,
    string? Impact = null);

public sealed record HealthFlow(
    string Id,
    string Name,
    string Objective,
    IReadOnlyList<HealthComponent> Components,
    string? FailureScenario = null,
    double? HealthObjective = null);

public sealed record AnswerLedgerEntry(
    string QuestionId,
    string State,
    string Provenance,
    string ScopeHash,
    DateTimeOffset TimestampUtc,
    int Sequence,
    JsonNode? Value = null);

public sealed record OpenGap(
    string Id,
    string Summary,
    string Provenance,
    string? QuestionId = null,
    string? TargetEntityId = null,
    IReadOnlyList<string>? TargetResourceIds = null,
    string? Severity = null);

public sealed record IntentHypothesis(
    string Id,
    string Kind,
    string Title,
    string? Rationale = null,
    string? SuggestedValue = null,
    string Status = "proposed");

public sealed record PlanningQuestionItem(
    string Id,
    string Topic,
    string Prompt,
    string? Rationale = null,
    IReadOnlyList<string>? Options = null,
    bool AllowFreeform = true,
    string? DefaultOption = null,
    string Status = "open",
    IReadOnlyList<string>? SelectedOptions = null,
    string? FreeformText = null);

public sealed record ChatEntry(string Id, string Role, string Text, string TurnId, int Revision, DateTimeOffset TimestampUtc);

public sealed record DomainError(string Code, string Message, string? Path = null, bool? Repairable = null);

// ---- Compiled CloudHealth preview ----

public sealed record PreviewEntity(string Name, JsonObject Properties);

public sealed record PreviewRelationship(string Name, JsonObject Properties);

public sealed record PreviewSignalDefinition(string Name, JsonObject Properties);

public sealed record PreviewModel(
    IReadOnlyList<PreviewEntity> Entities,
    IReadOnlyList<PreviewRelationship> Relationships,
    IReadOnlyList<PreviewSignalDefinition> SignalDefinitions)
{
    public static PreviewModel Empty { get; } = new([], [], []);
}

public sealed record DiffChange(string Id, string Op, string Kind, string Name, string Reason, JsonNode? Before = null, JsonNode? After = null);

public sealed record SignalVerification(string Entity, string Signal, string Query, string Status, JsonNode? Value = null, string? Error = null);

public sealed record Finding(string Severity, string Entity, string Text, IReadOnlyList<string>? ChangeIds = null);

public sealed record HealthDiff(
    string Summary,
    IReadOnlyList<DiffChange> Changes,
    IReadOnlyList<SignalVerification> Verification,
    IReadOnlyList<Finding> Findings)
{
    public string Kind => "diff";
}

public sealed record Readiness(
    double Score,
    double MaxScore,
    string Maturity,
    int AnsweredCount,
    int OpenGapCount,
    int BlockerCount,
    int WarningCount,
    bool ApplyEligible);

public sealed record Milestone(string Id, string Label, string Status, string? Detail = null);

public sealed record PlanDocuments(string PlanMarkdown, string ModelSpecMarkdown, DateTimeOffset GeneratedAtUtc);

public sealed record ModelTopologyIndex(
    string RootEntityName,
    IReadOnlyDictionary<string, string> FlowEntities,
    IReadOnlyDictionary<(string FlowId, string ComponentId), string> ComponentEntities,
    IReadOnlyDictionary<(string FlowId, string ComponentId, string BindingId), string> BindingEntities,
    IReadOnlyDictionary<string, string> LinkNames);

public sealed record CompiledPreview(
    string SchemaVersion,
    string ScopeHash,
    DateTimeOffset CompiledAtUtc,
    PreviewModel Model,
    HealthDiff Diff,
    IReadOnlyList<HealthSignalSpec> Signals,
    Readiness Readiness,
    IReadOnlyList<Milestone> Milestones,
    IReadOnlyList<DomainError> DomainErrors,
    PlanDocuments? PlanDocuments = null,
    [property: JsonIgnore] ModelTopologyIndex? Topology = null)
{
    public const string CurrentSchemaVersion = "1.0.0";

    public static CompiledPreview Empty(string scopeHash, DateTimeOffset compiledAtUtc) => new(
        CurrentSchemaVersion,
        scopeHash,
        compiledAtUtc,
        PreviewModel.Empty,
        new HealthDiff("No model changes yet.", [], [], []),
        [],
        new Readiness(0, 100, "empty", 0, 0, 0, 0, false),
        [
            new Milestone("intent", "Intent & questions", "active"),
            new Milestone("analysis", "Deep analysis", "pending"),
            new Milestone("plan", "Build plan", "pending"),
            new Milestone("review", "Review", "pending")
        ],
        []);
}

// ---- Committed surface and session ----

/// <summary>The accepted A2UI surface. Components, data model and messages stay raw JSON so the catalog owns their shape.</summary>
public sealed record CommittedSurface(
    string SurfaceId,
    string CatalogId,
    int Revision,
    IReadOnlyList<JsonObject> Components,
    JsonObject DataModel,
    IReadOnlyList<JsonObject> Messages,
    DateTimeOffset UpdatedAtUtc);

public sealed record DataModelOwnership(
    IReadOnlyList<string> ServerOwnedPaths,
    IReadOnlyList<string> SurfaceOwnedPaths,
    string AgentWriteRule)
{
    public static DataModelOwnership Frozen { get; } = new(
        [.. DataModelRootPolicy.ServerOwnedRoots.Select(root => "/" + root)],
        [.. DataModelRootPolicy.AgentOwnedRoots.Select(root => "/" + root)],
        "A2UIBuilderAgent may submit updateDataModel writes only below /draft or /ui. The server derives every server-owned root.");
}

/// <summary>The durable truth of one builder session. Surface stays null until the first accepted submission.</summary>
public sealed record HealthBuilderState(
    string ModelName,
    string ResourceGroup,
    string Location,
    string WorkloadClass,
    string ArchitectureFlavor,
    IReadOnlyList<Outcome> Outcomes,
    IReadOnlyList<AzureResourceRecord> AvailableResources,
    IReadOnlyList<string> SelectedResourceIds,
    IReadOnlyDictionary<string, ResourceOverride> ResourceOverrides,
    IReadOnlyList<HealthFlow> Flows,
    IReadOnlyList<AnswerLedgerEntry> AnswerLedger,
    IReadOnlyList<OpenGap> OpenGaps,
    string Stage,
    IReadOnlyList<ChatEntry> ChatHistory,
    CompiledPreview CompiledPreview,
    DataModelOwnership DataModelOwnership,
    CommittedSurface? Surface = null,
    bool WorkloadConfirmed = false,
    IReadOnlyList<IntentHypothesis>? IntentHypotheses = null,
    IReadOnlyList<PlanningQuestionItem>? QuestionList = null,
    bool DeepAnalysisCompleted = false)
{
    /// <summary>A new state for a starter workload. No resource is selected yet.</summary>
    public static HealthBuilderState FromStarter(StarterWorkloadCatalog catalog, string workloadId, string modelName, DateTimeOffset nowUtc)
    {
        var workload = catalog.Workloads.Single(item => item.Id == workloadId);
        var members = workload.ResourceIds.ToHashSet(StringComparer.OrdinalIgnoreCase);
        var blind = string.Equals(workload.WorkloadClass, "unclassified", StringComparison.OrdinalIgnoreCase);
        var state = new HealthBuilderState(
            modelName,
            workload.ResourceGroup,
            workload.Location,
            workload.WorkloadClass,
            blind ? "unknown" : workload.ArchitectureFlavor,
            blind ? [] : workload.Outcomes,
            [.. catalog.Resources.Where(resource => members.Contains(resource.Id))],
            [],
            new Dictionary<string, ResourceOverride>(StringComparer.OrdinalIgnoreCase),
            [],
            [],
            [],
            "intent",
            [],
            CompiledPreview.Empty("", nowUtc),
            DataModelOwnership.Frozen,
            IntentHypotheses: [],
            QuestionList: [],
            WorkloadConfirmed: false);
        return state with { CompiledPreview = CompiledPreview.Empty(ScopeHashCalculator.Compute(state), nowUtc) };
    }
}

public sealed record A2uiTranscriptEntry(string Direction, string TurnId, int Revision, JsonObject Message);

/// <summary>The committed outcome of one turn. A replay of the same turn returns it without a model call.</summary>
public sealed record A2uiBuilderTurnReceipt(
    string TurnId,
    int BaseRevision,
    int CommittedRevision,
    string InputFingerprint,
    string Summary,
    string AssistantReply,
    int RepairAttempts);

public sealed record A2uiBuilderSessionDocument(
    string SessionId,
    string OwnerId,
    int Revision,
    string? LastTurnId,
    string? ConversationId,
    HealthBuilderState State,
    IReadOnlyList<A2uiTranscriptEntry> Transcript,
    DateTimeOffset UpdatedAtUtc,
    string CatalogVersion = A2uiBuilderSessions.CatalogVersion,
    IReadOnlyList<A2uiBuilderTurnReceipt>? TurnReceipts = null)
{
    [JsonIgnore]
    public IReadOnlyList<A2uiBuilderTurnReceipt> Receipts => TurnReceipts ?? [];
}

public sealed record StarterWorkload(
    string Id,
    string Name,
    string Description,
    string ResourceGroup,
    string Location,
    string WorkloadClass,
    string ArchitectureFlavor,
    IReadOnlyList<Outcome> Outcomes,
    IReadOnlyList<string> ResourceIds);

public sealed record StarterWorkloadCatalog(
    string SchemaVersion,
    string SubscriptionId,
    IReadOnlyList<StarterWorkload> Workloads,
    IReadOnlyList<AzureResourceRecord> Resources)
{
    public static StarterWorkloadCatalog Parse(string json) =>
        JsonSerializer.Deserialize<StarterWorkloadCatalog>(json, A2uiJson.Options)
        ?? throw new JsonException("The starter workload catalog is empty.");
}

// ---- Tool results ----

public sealed record SubmitMessageError(
    string Code,
    string Path,
    string Message,
    int RepairAttempt,
    bool Repairable,
    string? SurfaceId = null);

public sealed record ReadBuilderStateOutput(
    string SessionId,
    int Revision,
    string ScopeHash,
    HealthBuilderState State,
    DataModelOwnership Ownership);

public sealed record UpdateHealthModelDomainOutput(
    bool Accepted,
    int NextRevision,
    string ScopeHash,
    string CompiledSummary,
    CompiledPreview CompiledPreview,
    IReadOnlyList<DomainError> DomainErrors,
    IReadOnlyList<string> ChangedDomainPaths);

public sealed record SubmitA2uiMessagesOutput(
    bool Accepted,
    int MessageCount,
    int RepairAttempt,
    int MaxRepairAttempts,
    IReadOnlyList<SubmitMessageError> Errors,
    int? CommittedRevision,
    string? AssistantReply,
    string Summary);

// ---- Mutations ----

[JsonPolymorphic(TypeDiscriminatorPropertyName = "type")]
[JsonDerivedType(typeof(SelectResourcesMutation), "select_resources")]
[JsonDerivedType(typeof(DeselectResourcesMutation), "deselect_resources")]
[JsonDerivedType(typeof(SetModelIdentityMutation), "set_model_identity")]
[JsonDerivedType(typeof(SetWorkloadMutation), "set_workload")]
[JsonDerivedType(typeof(ProposeIntentHypothesesMutation), "propose_intent_hypotheses")]
[JsonDerivedType(typeof(ResolveIntentHypothesisMutation), "resolve_intent_hypothesis")]
[JsonDerivedType(typeof(SetQuestionListMutation), "set_question_list")]
[JsonDerivedType(typeof(ResolveQuestionMutation), "resolve_question")]
[JsonDerivedType(typeof(SetOutcomesMutation), "set_outcomes")]
[JsonDerivedType(typeof(SetImpactMutation), "set_impact")]
[JsonDerivedType(typeof(ClearImpactMutation), "clear_impact")]
[JsonDerivedType(typeof(AddFlowMutation), "add_flow")]
[JsonDerivedType(typeof(UpdateFlowMutation), "update_flow")]
[JsonDerivedType(typeof(RemoveFlowMutation), "remove_flow")]
[JsonDerivedType(typeof(AddComponentMutation), "add_component")]
[JsonDerivedType(typeof(UpdateComponentMutation), "update_component")]
[JsonDerivedType(typeof(RemoveComponentMutation), "remove_component")]
[JsonDerivedType(typeof(AddResourceBindingMutation), "add_resource_binding")]
[JsonDerivedType(typeof(UpdateResourceBindingMutation), "update_resource_binding")]
[JsonDerivedType(typeof(RemoveResourceBindingMutation), "remove_resource_binding")]
[JsonDerivedType(typeof(AddSignalMutation), "add_signal")]
[JsonDerivedType(typeof(UpdateSignalMutation), "update_signal")]
[JsonDerivedType(typeof(RemoveSignalMutation), "remove_signal")]
[JsonDerivedType(typeof(RecordPlanningAnswerMutation), "record_planning_answer")]
[JsonDerivedType(typeof(SetStageMutation), "set_stage")]
public abstract record DomainMutation;

public sealed record FlowPatch(string? Name = null, string? Objective = null, string? FailureScenario = null, double? HealthObjective = null);

public sealed record ComponentPatch(string? Name = null, string? Purpose = null, string? Impact = null);

public sealed record BindingPatch(string? ResourceId = null, string? Purpose = null, string? Impact = null);

public sealed record SelectResourcesMutation(IReadOnlyList<string> ResourceIds) : DomainMutation;

public sealed record DeselectResourcesMutation(IReadOnlyList<string> ResourceIds) : DomainMutation;

public sealed record SetModelIdentityMutation(string ModelName, string? ResourceGroup = null, string? Location = null) : DomainMutation;

public sealed record SetWorkloadMutation(string WorkloadClass, string ArchitectureFlavor, bool? Confirmed = null) : DomainMutation;

public sealed record ProposeIntentHypothesesMutation(IReadOnlyList<IntentHypothesis> Hypotheses) : DomainMutation;

public sealed record ResolveIntentHypothesisMutation(string HypothesisId, string Status, string? EditedValue = null) : DomainMutation;

public sealed record SetQuestionListMutation(IReadOnlyList<PlanningQuestionItem> Questions) : DomainMutation;

public sealed record ResolveQuestionMutation(
    string QuestionId,
    string Status,
    IReadOnlyList<string>? SelectedOptions = null,
    string? FreeformText = null,
    string? Provenance = null) : DomainMutation;

public sealed record SetOutcomesMutation(IReadOnlyList<Outcome> Outcomes) : DomainMutation;

public sealed record SetImpactMutation(string TargetKind, string FlowId, string Impact, string? ComponentId = null, string? BindingId = null) : DomainMutation;

public sealed record ClearImpactMutation(string TargetKind, string FlowId, string? ComponentId = null, string? BindingId = null) : DomainMutation;

public sealed record AddFlowMutation(HealthFlow Flow) : DomainMutation;

public sealed record UpdateFlowMutation(string FlowId, FlowPatch Patch) : DomainMutation;

public sealed record RemoveFlowMutation(string FlowId) : DomainMutation;

public sealed record AddComponentMutation(string FlowId, HealthComponent Component) : DomainMutation;

public sealed record UpdateComponentMutation(string FlowId, string ComponentId, ComponentPatch Patch) : DomainMutation;

public sealed record RemoveComponentMutation(string FlowId, string ComponentId) : DomainMutation;

public sealed record AddResourceBindingMutation(string FlowId, string ComponentId, ResourceBinding Binding) : DomainMutation;

public sealed record UpdateResourceBindingMutation(string FlowId, string ComponentId, string BindingId, BindingPatch Patch) : DomainMutation;

public sealed record RemoveResourceBindingMutation(string FlowId, string ComponentId, string BindingId) : DomainMutation;

public sealed record AddSignalMutation(string FlowId, string ComponentId, HealthSignalSpec Signal) : DomainMutation;

public sealed record UpdateSignalMutation(string FlowId, string ComponentId, string SignalId, HealthSignalSpec Signal) : DomainMutation;

public sealed record RemoveSignalMutation(string FlowId, string ComponentId, string SignalId) : DomainMutation;

public sealed record RecordPlanningAnswerMutation(string QuestionId, string State, string Provenance, JsonNode? Value = null) : DomainMutation;

public sealed record SetStageMutation(string Stage) : DomainMutation;

/// <summary>Raw tool JSON to a typed mutation. The tool schema decides what is well formed.</summary>
public static class DomainMutationParser
{
    public static (DomainMutation? Mutation, IReadOnlyList<SchemaIssue> Issues) Parse(JsonElement raw, A2uiSchemaRegistry? schemas = null)
    {
        var issues = (schemas ?? A2uiSchemaRegistry.Shared).ValidateMutation(raw);
        if (issues.Count > 0)
            return (null, issues);

        try
        {
            return (JsonSerializer.Deserialize<DomainMutation>(raw, A2uiJson.Options), []);
        }
        catch (JsonException exception)
        {
            return (null, [new SchemaIssue("", exception.Message)]);
        }
    }
}
