using System.Text.Json;
using System.Text.Json.Nodes;

namespace DecGenUiLab.Core.A2ui;

public static class A2uiBuilderSessions
{
    public const string CatalogVersion = "health-builder-1.0.0";
    public const string SurfaceId = "health-builder";
    public const string InitialTurnId = "init";
    public const int MaxTranscriptEntries = 2000;
}

/// <summary>One renderer-to-agent message, checked and read. Only an action or an error can start a builder turn.</summary>
public sealed record RendererTurnInput(string Kind, string Name, string? UserMessage, string? SurfaceId, JsonObject Message);

public static class A2uiRendererTurns
{
    /// <summary>The upstream renderer schema and the builder wire rules, such as the required fields of a chat message.</summary>
    public static (RendererTurnInput? Input, IReadOnlyList<SubmitMessageError> Errors) Parse(JsonElement message, A2uiSchemaRegistry? schemas = null)
    {
        var registry = schemas ?? A2uiSchemaRegistry.Shared;
        var errors = A2uiProtocolValidator.ValidateRendererMessage(message, schemas: registry).ToList();
        if (message.ValueKind == JsonValueKind.Object)
            foreach (var issue in registry.ValidateWire("RendererTurnMessage", message))
                if (!errors.Any(error => error.Path == (issue.InstancePath.Length == 0 ? "/" : issue.InstancePath) && error.Message == issue.Message))
                    errors.Add(new SubmitMessageError("A2UI_VALIDATION", issue.InstancePath.Length == 0 ? "/" : issue.InstancePath, issue.Message, 0, true));
        if (errors.Count > 0)
            return (null, errors);

        var node = (JsonObject)JsonNode.Parse(message.GetRawText())!;
        if (node["action"] is JsonObject action)
            return (new RendererTurnInput("action", action["name"]!.GetValue<string>(), action["userMessage"]?.GetValue<string>(),
                action["surfaceId"]?.GetValue<string>(), node), []);

        var error = (JsonObject)node["error"]!;
        return (new RendererTurnInput("error", error["code"]?.GetValue<string>() ?? "error", null, error["surfaceId"]?.GetValue<string>(), node), []);
    }
}

public sealed record A2uiBuilderTurnContext(
    string SessionId,
    string TurnId,
    int BaseRevision,
    RendererTurnInput Input);

/// <summary>The messages the generator proposes. The engine validates them again before it commits.</summary>
public sealed record A2uiBuilderTurnProposal(
    IReadOnlyList<JsonElement> Messages,
    string AssistantReply,
    string Summary,
    int RepairAttempts = 0,
    TurnUsage? Usage = null);

public interface IA2uiBuilderTurnGenerator
{
    Task<A2uiBuilderTurnProposal> GenerateTurnAsync(
        A2uiBuilderTurnContext context,
        A2uiBuilderTransaction transaction,
        CancellationToken cancellationToken,
        Func<TurnProgressEvent, ValueTask>? onProgress = null);
}

/// <summary>The generator could not produce a valid turn. The engine commits nothing.</summary>
public sealed class A2uiBuilderTurnException(string message, IReadOnlyList<SubmitMessageError>? errors = null) : Exception(message)
{
    public IReadOnlyList<SubmitMessageError> Errors { get; } = errors ?? [];
}

public sealed record PreparedTurn(CompiledPreview Preview, CommittedSurface Surface, IReadOnlyList<JsonElement> EffectiveMessages);

/// <summary>
/// The pure check behind every submission and the final commit: compile the staged domain, validate the messages,
/// reduce the surface over the server roots. Nothing here writes.
/// </summary>
public static class A2uiBuilderCommit
{
    private static readonly string[] RequiredChrome = ["HealthMilestoneStrip", "HealthReadinessBar"];
    private static readonly string[] PreviewComponents = ["HealthModelPreview", "HealthGraphCanvas"];
    private static readonly string[] InteractiveComponents = ["ChoicePicker", "TextField", "CheckBox", "Button"];

    public static (PreparedTurn? Prepared, IReadOnlyList<SubmitMessageError> Errors) Prepare(
        HealthBuilderState staged,
        CommittedSurface? baseSurface,
        IReadOnlyList<JsonElement> messages,
        DateTimeOffset nowUtc,
        int repairAttempt = 0,
        A2uiSchemaRegistry? schemas = null,
        PreviewModel? baseline = null)
    {
        SubmitMessageError Error(string code, string path, string text) =>
            new(code, path, text, repairAttempt, repairAttempt < A2uiProtocolValidator.MaxRepairAttempts, baseSurface?.SurfaceId);

        var preview = HealthModelCompiler.Compile(staged, compiledAtUtc: nowUtc, baseline: baseline);
        if (preview.DomainErrors.Count > 0)
            return (null, [Error("DOMAIN_NOT_READY", "/domain",
                $"The staged model has {preview.DomainErrors.Count} domain error(s): "
                + string.Join(" ", preview.DomainErrors.Take(5).Select(error => $"[{error.Code} {error.Path}] {error.Message}"))
                + " Repair them with update_health_model_domain, then submit again.")]);

        var effectiveMessages = HealthGraphProjector.BindServerGraph(staged, baseSurface, messages, preview, baseline);
        var errors = A2uiProtocolValidator.ValidateAgentMessages(effectiveMessages, baseSurface, repairAttempt, schemas);
        if (errors.Count > 0)
            return (null, errors);

        var (surface, surfaceErrors) = A2uiSurfaceReducer.Apply(baseSurface, effectiveMessages, HealthModelCompiler.BuildServerDataRoots(staged, preview), nowUtc, repairAttempt);
        if (surfaceErrors.Count > 0)
            return (null, surfaceErrors);
        if (surface is null)
            return (null, [Error("A2UI_VALIDATION", "/messages", "The messages delete the surface and leave none. Send createSurface after deleteSurface.")]);

        var present = surface.Components.Select(component => component["component"]?.GetValue<string>()).ToHashSet();
        var missing = RequiredChrome.Where(name => !present.Contains(name)).ToArray();
        return missing.Length > 0
            ? (null, [Error("A2UI_VALIDATION", "/components", $"The surface must keep {string.Join(" and ", missing)}. Add them to the tree below root.")])
            : (new PreparedTurn(preview, surface, effectiveMessages), []);
    }

    /// <summary>
    /// A model that has resources to work on must show a preview and one interactive input on the surface.
    /// In intent stage with open questions, a freeform TextField is also required so the user can always state custom intent.
    /// </summary>
    public static IReadOnlyList<SubmitMessageError> MissingRequiredComponents(HealthBuilderState staged, PreparedTurn prepared, int repairAttempt)
    {
        var hasIntentContent = (staged.QuestionList?.Count ?? 0) > 0 || (staged.IntentHypotheses?.Count ?? 0) > 0;
        if (staged.AvailableResources.Count == 0
            || (prepared.Preview.Model.Entities.Count <= 1 && staged.Stage is "resources" or "intent" && !hasIntentContent))
            return [];

        var present = prepared.Surface.Components.Select(component => component["component"]?.GetValue<string>()).ToHashSet();
        var repairable = repairAttempt < A2uiProtocolValidator.MaxRepairAttempts;
        List<SubmitMessageError> errors = [];
        if (!PreviewComponents.Any(present.Contains))
            errors.Add(new("MISSING_REQUIRED_COMPONENT", "/components",
                "The surface must show the live model graph. Add \"health-graph\" inside root or a Tabs tab (the server automatically projects HealthGraphCanvas, HealthEntityNode, HealthSignalRow and HealthRelationshipEdge for \"health-graph\"), or add HealthModelPreview.",
                repairAttempt, repairable, prepared.Surface.SurfaceId));
        if (!InteractiveComponents.Any(present.Contains))
            errors.Add(new("MISSING_REQUIRED_COMPONENT", "/components",
                "The surface must let the person act. Include a Button (for example Continue to deep analysis, Create build plan, or Revise model), ChoicePicker, or TextField reachable from root.",
                repairAttempt, repairable, prepared.Surface.SurfaceId));
        if (staged.Stage == "intent"
            && (staged.QuestionList ?? []).Any(q => q.Status == "open")
            && !present.Contains("TextField"))
            errors.Add(new("MISSING_REQUIRED_COMPONENT", "/components",
                "In intent stage with open questions, include a freeform TextField bound to /draft/... beside the ChoicePicker so the person can write custom intent.",
                repairAttempt, repairable, prepared.Surface.SurfaceId));
        return errors;
    }
}

/// <summary>
/// One builder turn in memory. The domain edits and the proposed messages stay staged here until the engine commits them.
/// A failed submission uses up one repair. The turn ends once the repairs are gone.
/// </summary>
public sealed class A2uiBuilderTransaction
{
    private static readonly string[] DerivedPaths = ["compiledPreview", "surface", "chatHistory", "dataModelOwnership", "openGaps"];

    private readonly A2uiSchemaRegistry? schemas;
    private readonly DateTimeOffset nowUtc;
    private int failedSubmissions;
    private IReadOnlyList<DomainError>? lastFailedDomainErrors;

    public A2uiBuilderTransaction(A2uiBuilderSessionDocument baseline, DateTimeOffset nowUtc, A2uiSchemaRegistry? schemas = null)
    {
        SessionId = baseline.SessionId;
        BaseRevision = baseline.Revision;
        Staged = baseline.State;
        BaseSurface = baseline.State.Surface;
        BaselineModel = baseline.Revision > 0 ? baseline.State.CompiledPreview.Model : null;
        this.nowUtc = nowUtc;
        this.schemas = schemas;
    }

    public string SessionId { get; }
    public int BaseRevision { get; }
    public HealthBuilderState Staged { get; private set; }
    public CommittedSurface? BaseSurface { get; }
    public PreviewModel? BaselineModel { get; }
    public A2uiBuilderTurnProposal? Accepted { get; private set; }

    /// <summary>The errors of the latest rejected submission. A turn that ends without a valid submission reports them.</summary>
    public IReadOnlyList<SubmitMessageError> LastErrors { get; private set; } = [];

    /// <summary>Failed submissions so far. The next submission is repair attempt number RepairAttempts.</summary>
    public int RepairAttempts => failedSubmissions;

    public bool RepairsExhausted => failedSubmissions > A2uiProtocolValidator.MaxRepairAttempts;

    public ReadBuilderStateOutput Read() =>
        new(SessionId, BaseRevision, ScopeHashCalculator.Compute(Staged), Staged, DataModelOwnership.Frozen);

    public const int MaxMutations = 32;

    public UpdateHealthModelDomainOutput StageDomain(IReadOnlyList<JsonElement> mutations)
    {
        var (next, errors) = HealthBuilderReducer.Apply(Staged, mutations.Count is 0 or > MaxMutations ? [] : mutations, nowUtc, schemas);
        if (mutations.Count is 0 or > MaxMutations)
            errors = [new DomainError("INVALID_MUTATION", $"Send between 1 and {MaxMutations} mutations.", "/mutations", true)];
        if (errors.Count > 0)
        {
            lastFailedDomainErrors = errors;
            return new UpdateHealthModelDomainOutput(
                false,
                BaseRevision + 1,
                ScopeHashCalculator.Compute(Staged),
                Clip($"Rejected {errors.Count} error(s). The staged model is unchanged. Repair the mutations and send them again."),
                Staged.CompiledPreview,
                errors,
                []);
        }

        lastFailedDomainErrors = null;
        var preview = HealthModelCompiler.Compile(next, compiledAtUtc: nowUtc, baseline: BaselineModel);
        var changed = ChangedPaths(Staged, next);
        Staged = next with { CompiledPreview = preview };
        var summary = $"{preview.Model.Entities.Count} entities, {preview.Diff.Changes.Count} changes, readiness {preview.Readiness.Score:0}/{preview.Readiness.MaxScore:0} ({preview.Readiness.Maturity}), {preview.DomainErrors.Count} domain error(s).";
        return new UpdateHealthModelDomainOutput(true, BaseRevision + 1, preview.ScopeHash, Clip(summary), preview, preview.DomainErrors, changed);
    }

    /// <param name="requireWorkingSurface">The model loop asks for a preview and an input on the surface. Other callers keep the plain check.</param>
    public SubmitA2uiMessagesOutput Submit(IReadOnlyList<JsonElement> messages, string assistantReply, string summary, bool requireWorkingSurface = false)
    {
        var attempt = Math.Min(failedSubmissions, A2uiProtocolValidator.MaxRepairAttempts);
        if (RepairsExhausted)
            return Rejected(messages.Count, attempt, [new SubmitMessageError("A2UI_VALIDATION", "/messages",
                "The repair limit is reached. The turn fails and the server commits nothing.", attempt, false)]);

        var errors = new List<SubmitMessageError>();
        if (requireWorkingSurface && lastFailedDomainErrors is { Count: > 0 } failedDomain)
            errors.Add(new("DOMAIN_BATCH_FAILED", "/domain",
                "Your last update_health_model_domain batch failed and rolled back all its mutations: "
                + string.Join(" ", failedDomain.Take(4).Select(error => $"[{error.Code} {error.Path}] {error.Message}"))
                + " Fix and call update_health_model_domain until accepted:true before calling submit_a2ui_messages.",
                attempt, attempt < A2uiProtocolValidator.MaxRepairAttempts));
        if (string.IsNullOrWhiteSpace(assistantReply) || assistantReply.Length > 16000)
            errors.Add(new("A2UI_VALIDATION", "/assistantReply", "assistantReply has 1 to 16000 characters.", attempt, attempt < A2uiProtocolValidator.MaxRepairAttempts));
        if (string.IsNullOrWhiteSpace(summary) || summary.Length > 400)
            errors.Add(new("A2UI_VALIDATION", "/summary", "summary has 1 to 400 characters.", attempt, attempt < A2uiProtocolValidator.MaxRepairAttempts));
        if (errors.Count == 0)
        {
            var (prepared, prepareErrors) = A2uiBuilderCommit.Prepare(
                Staged, BaseSurface, messages, nowUtc, attempt, schemas, BaselineModel);
            errors.AddRange(prepareErrors);
            if (prepared is not null && requireWorkingSurface)
                errors.AddRange(A2uiBuilderCommit.MissingRequiredComponents(Staged, prepared, attempt));
        }

        if (errors.Count > 0)
            return Reject(messages.Count, errors);

        Accepted = new A2uiBuilderTurnProposal(messages, assistantReply.Trim(), summary.Trim(), attempt);
        return new SubmitA2uiMessagesOutput(true, messages.Count, attempt, A2uiProtocolValidator.MaxRepairAttempts, [],
            BaseRevision + 1, Accepted.AssistantReply, Clip($"Accepted {messages.Count} message(s). The server commits revision {BaseRevision + 1} when the turn ends.", 400));
    }

    /// <summary>A submission that failed before it reached validation, such as unreadable tool arguments. It uses up one repair too.</summary>
    public SubmitA2uiMessagesOutput Reject(int messageCount, IReadOnlyList<SubmitMessageError> errors)
    {
        var attempt = Math.Min(failedSubmissions, A2uiProtocolValidator.MaxRepairAttempts);
        failedSubmissions++;
        return Rejected(messageCount, attempt, errors);
    }

    private SubmitA2uiMessagesOutput Rejected(int count, int attempt, IReadOnlyList<SubmitMessageError> errors)
    {
        LastErrors = errors;
        return new SubmitA2uiMessagesOutput(false, Math.Min(count, A2uiProtocolValidator.MaxMessages), attempt, A2uiProtocolValidator.MaxRepairAttempts, errors, null, null,
            Clip($"Rejected with {errors.Count} error(s). Repair attempt {attempt} of {A2uiProtocolValidator.MaxRepairAttempts}.", 400));
    }

    private static IReadOnlyList<string> ChangedPaths(HealthBuilderState before, HealthBuilderState after)
    {
        var old = (JsonObject)A2uiJson.ToNode(before)!;
        var current = (JsonObject)A2uiJson.ToNode(after)!;
        return [.. current.Select(pair => pair.Key)
            .Where(key => !DerivedPaths.Contains(key) && !JsonNode.DeepEquals(old[key], current[key]))
            .Select(key => "/" + key)];
    }

    private static string Clip(string text, int max = 2000) => text.Length <= max ? text : text[..max];
}
