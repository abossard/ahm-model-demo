using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;

namespace DecGenUiLab.Core.A2ui;

public sealed record A2uiCustomScope(
    string SubscriptionId,
    string? ResourceGroup = null,
    string? Location = null,
    IReadOnlyList<string>? ResourceIds = null);

public sealed record A2uiCreateSessionRequest(string? WorkloadId = null, A2uiCustomScope? CustomScope = null);

/// <summary>The session as the browser reads it. The state repeats surface, preview and chat on purpose: the wire contract names all four.</summary>
public sealed record BuilderSessionSnapshot(
    string SessionId,
    int Revision,
    string Etag,
    DateTimeOffset UpdatedAtUtc,
    HealthBuilderState State,
    CommittedSurface Surface,
    CompiledPreview CompiledPreview,
    IReadOnlyList<ChatEntry> ChatHistory,
    IReadOnlyList<A2uiTranscriptEntry> Transcript)
{
    public static BuilderSessionSnapshot From(A2uiBuilderSessionDocument document, string etag) => new(
        document.SessionId,
        document.Revision,
        etag,
        document.UpdatedAtUtc,
        document.State,
        document.State.Surface!,
        document.State.CompiledPreview,
        document.State.ChatHistory,
        document.Transcript);
}

/// <summary>Status is ok, not_found, conflict, invalid or failed. Only the fields of that status are set.</summary>
public sealed record A2uiBuilderResponse(
    string Status,
    string SessionId,
    int Revision,
    string? Etag = null,
    string? TurnId = null,
    int? BaseRevision = null,
    string? ConversationId = null,
    string? Summary = null,
    string? AssistantReply = null,
    IReadOnlyList<JsonObject>? Messages = null,
    int RepairAttempts = 0,
    BuilderSessionSnapshot? Snapshot = null,
    IReadOnlyList<A2uiTranscriptEntry>? Transcript = null,
    TurnUsage? Usage = null,
    string? Error = null,
    IReadOnlyList<SubmitMessageError>? Errors = null)
{
    /// <summary>The hosted agent answers every route with AgentTurnResponse. The builder payload rides inside it.</summary>
    public AgentTurnResponse ToTransport() => new(
        Status, SessionId, Revision, Etag, TurnId, BaseRevision, A2uiBuilderSessions.CatalogVersion, ConversationId,
        Summary: Summary, Usage: Usage, Error: Error, Builder: this);
}

/// <summary>
/// The builder agent: one request to one response. A turn stages domain edits and A2UI messages in a transaction,
/// validates them again, and commits the whole session with one conditional write. Any failure commits nothing.
/// </summary>
public sealed class A2uiBuilderAgent(
    IA2uiBuilderSessionStore store,
    IA2uiBuilderTurnGenerator generator,
    StarterWorkloadCatalog starters,
    TimeProvider? timeProvider = null,
    A2uiSchemaRegistry? schemas = null)
{
    private const int MaxChatEntries = 200;
    private const int MaxTurnReceipts = 25;
    private const string HealthModelTypePrefix = "Microsoft.CloudHealth/healthmodels";
    private const string CloudHealthProviderPrefix = "Microsoft.CloudHealth/";
    private const string CloudHealthIdSegment = "/providers/Microsoft.CloudHealth/";

    private readonly TimeProvider clock = timeProvider ?? TimeProvider.System;
    private readonly A2uiSchemaRegistry registry = schemas ?? A2uiSchemaRegistry.Shared;

    public async Task<A2uiBuilderResponse> ExecuteAsync(
        AgentRequestEnvelope request,
        CancellationToken cancellationToken,
        Func<TurnProgressEvent, ValueTask>? onProgress = null)
    {
        if (!A2uiBuilderRoute.IsBuilder(request))
            return Failed(request.SessionId, 0, "The request is not for the a2ui-builder route.");
        if (!SessionIdentifiers.IsValidSessionId(request.SessionId) || !SessionIdentifiers.IsValidOwnerId(request.OwnerId))
            return Failed(request.SessionId ?? "", 0, "Invalid session or owner identifier.");

        var existing = await store.GetAsync(request.OwnerId, request.SessionId, cancellationToken);
        if (existing is not null && !string.Equals(existing.Document.OwnerId, request.OwnerId, StringComparison.Ordinal))
            existing = null;

        try
        {
            return request.Op switch
            {
                "create_session" => await CreateAsync(request, existing, cancellationToken),
                "get_session" => existing is null ? NotFound(request.SessionId) : Ok(existing),
                "get_transcript" => existing is null
                    ? NotFound(request.SessionId)
                    : new A2uiBuilderResponse("ok", request.SessionId, existing.Document.Revision, existing.Etag,
                        ConversationId: existing.Document.ConversationId, Transcript: existing.Document.Transcript),
                "turn" => await TurnAsync(request, existing, onProgress, cancellationToken),
                _ => Failed(request.SessionId, existing?.Document.Revision ?? 0, "Unsupported operation.")
            };
        }
        catch (OperationCanceledException)
        {
            throw;
        }
        catch (Exception exception)
        {
            return Failed(request.SessionId, existing?.Document.Revision ?? 0, exception.Message);
        }
    }

    // ---- create_session ----

    private async Task<A2uiBuilderResponse> CreateAsync(AgentRequestEnvelope request, A2uiBuilderStoreSnapshot? existing, CancellationToken cancellationToken)
    {
        if (existing is not null)
            return Ok(existing);

        if (request.Payload is not { } payload)
            return Invalid(request.SessionId, 0, "create_session carries a CreateSessionRequest in payload.");
        var issues = registry.ValidateWire("CreateSessionRequest", payload);
        if (issues.Count > 0)
            return Invalid(request.SessionId, 0, "The create request is not valid.", [.. issues.Select(issue =>
                new SubmitMessageError("A2UI_VALIDATION", issue.InstancePath.Length == 0 ? "/" : issue.InstancePath, issue.Message, 0, false))]);

        var create = payload.Deserialize<A2uiCreateSessionRequest>(A2uiJson.Options)!;
        var now = clock.GetUtcNow();
        var (state, problem) = create.WorkloadId is { } workloadId
            ? FromStarter(workloadId, now)
            : FromScope(create.CustomScope!, request.BuilderPayload, now);
        if (state is null)
            return Invalid(request.SessionId, 0, problem!);

        var (prepared, errors) = A2uiBuilderCommit.Prepare(state, null, InitialSurface.Messages, now, schemas: registry);
        if (prepared is null)
            throw new InvalidOperationException($"The initial surface is not valid: {errors[0].Path} {errors[0].Message}");

        var welcome = new ChatEntry($"{A2uiBuilderSessions.InitialTurnId}-assistant", "assistant", InitialSurface.Welcome(state),
            A2uiBuilderSessions.InitialTurnId, 0, now);
        state = state with { CompiledPreview = prepared.Preview, Surface = prepared.Surface, ChatHistory = [welcome] };
        if (StateIssues(state) is { } stateProblem)
            throw new InvalidOperationException(stateProblem);

        var document = new A2uiBuilderSessionDocument(
            request.SessionId, request.OwnerId, 0, null, request.ConversationId, state,
            [.. InitialSurface.Messages.Select(message => Entry("agent_to_renderer", A2uiBuilderSessions.InitialTurnId, 0, message))], now);
        try
        {
            return Ok(await store.CreateAsync(document, cancellationToken));
        }
        catch (SessionConflictException)
        {
            var latest = await store.GetAsync(request.OwnerId, request.SessionId, cancellationToken);
            return latest is not null && latest.Document.OwnerId == request.OwnerId
                ? Ok(latest)
                : Conflict(request.SessionId, 0, null, "Session identifier conflict.");
        }
    }

    private (HealthBuilderState? State, string? Problem) FromStarter(string workloadId, DateTimeOffset now) =>
        starters.Workloads.FirstOrDefault(workload => workload.Id == workloadId) is { } workload
            ? (HealthBuilderState.FromStarter(
                starters,
                workloadId,
                ModelName(string.Equals(workload.WorkloadClass, "unclassified", StringComparison.OrdinalIgnoreCase)
                    ? workload.ResourceGroup
                    : workloadId),
                now), null)
            : (null, $"Unknown workload '{workloadId}'. Use one of: {string.Join(", ", starters.Workloads.Select(workload => workload.Id))}.");

    /// <summary>A health model is never an input of the builder. Its resources are dropped here even when the caller sends them.</summary>
    private static (HealthBuilderState? State, string? Problem) FromScope(A2uiCustomScope scope, JsonObject? builderPayload, DateTimeOffset now)
    {
        var supplied = builderPayload?["availableResources"]?.Deserialize<List<AzureResourceRecord>>(A2uiJson.Options) ?? [];
        var resources = supplied
            .Where(resource => !IsHealthModel(resource))
            .GroupBy(resource => resource.Id, StringComparer.OrdinalIgnoreCase).Select(group => group.First())
            .ToList();
        if (scope.ResourceIds is { Count: > 0 } wanted)
        {
            var missing = wanted.Where(id => !resources.Any(resource => ArmResourceIds.Same(resource.Id, id))).ToArray();
            if (missing.Length > 0)
                return (null, $"These resources are not in the scope: {string.Join(", ", missing)}.");
            resources = [.. resources.Where(resource => wanted.Any(id => ArmResourceIds.Same(resource.Id, id)))];
        }

        if (resources.Count == 0)
            return (null, supplied.Count > 0
                ? "The scope contains only existing health models, which are excluded."
                : "The scope has no Azure resources the builder can use.");

        var group = scope.ResourceGroup ?? resources[0].ResourceGroup;
        var location = scope.Location
            ?? resources.Where(resource => !string.Equals(resource.Location, "global", StringComparison.OrdinalIgnoreCase))
                .GroupBy(resource => resource.Location, StringComparer.OrdinalIgnoreCase).OrderByDescending(item => item.Count()).Select(item => item.Key).FirstOrDefault()
            ?? "global";
        var state = new HealthBuilderState(
            ModelName(group), group, location, "unclassified", "unknown", [], resources, [],
            new Dictionary<string, ResourceOverride>(StringComparer.OrdinalIgnoreCase), [], [], [], "intent", [],
            CompiledPreview.Empty("", now), DataModelOwnership.Frozen,
            IntentHypotheses: [],
            QuestionList: [],
            WorkloadConfirmed: false);
        return (state with { CompiledPreview = CompiledPreview.Empty(ScopeHashCalculator.Compute(state), now) }, null);
    }

    public static bool IsHealthModel(string type) =>
        type.StartsWith(HealthModelTypePrefix, StringComparison.OrdinalIgnoreCase)
        || type.StartsWith(CloudHealthProviderPrefix, StringComparison.OrdinalIgnoreCase);

    public static bool IsHealthModel(AzureResourceRecord resource) =>
        IsHealthModel(resource.Type)
        || resource.Id.Contains(CloudHealthIdSegment, StringComparison.OrdinalIgnoreCase);

    private static IReadOnlyList<AzureResourceRecord> MergeEnrichedResources(
        IReadOnlyList<AzureResourceRecord> current,
        IReadOnlyList<AzureResourceRecord> enriched)
    {
        var merged = current.Where(resource => !IsHealthModel(resource)).ToList();
        foreach (var resource in enriched.Where(resource => !IsHealthModel(resource)))
        {
            var index = merged.FindIndex(existing => ArmResourceIds.Same(existing.Id, resource.Id));
            if (index < 0)
                merged.Add(resource);
            else
                merged[index] = resource;
        }
        return merged;
    }

    /// <summary>An ARM name: letters, digits and hyphens, 3 to 64 characters, starting and ending with a letter or digit.</summary>
    private static string ModelName(string seed)
    {
        var cleaned = new string([.. $"hm-{seed}".Select(character => char.IsAsciiLetterOrDigit(character) ? character : '-')]);
        cleaned = cleaned[..Math.Min(cleaned.Length, HealthBuilderReducer.MaxModelNameLength)].Trim('-');
        return cleaned.Length >= 3 ? cleaned : "hm-model";
    }

    // ---- turn ----

    private async Task<A2uiBuilderResponse> TurnAsync(
        AgentRequestEnvelope request,
        A2uiBuilderStoreSnapshot? existing,
        Func<TurnProgressEvent, ValueTask>? onProgress,
        CancellationToken cancellationToken)
    {
        if (existing is null)
            return NotFound(request.SessionId);

        var document = existing.Document;
        if (!SessionIdentifiers.IsValidTurnId(request.TurnId))
            return Invalid(request.SessionId, document.Revision, "Missing or invalid turnId.");
        if (request.ExpectedRevision is null or < 0)
            return Invalid(request.SessionId, document.Revision, "expectedRevision must be a non-negative integer.");
        if (request.Payload is not { } payload)
            return Invalid(request.SessionId, document.Revision, "A turn carries one renderer message in payload.");

        var (input, errors) = A2uiRendererTurns.Parse(payload, registry);
        if (input is null)
            return Invalid(request.SessionId, document.Revision, "The renderer message is not valid.", errors);
        if (input.SurfaceId is not null && input.SurfaceId != document.State.Surface!.SurfaceId)
            return Invalid(request.SessionId, document.Revision, $"surfaceId must be '{document.State.Surface.SurfaceId}'.");

        var turnId = request.TurnId!;
        var fingerprint = Fingerprint(input.Message);
        if (document.Receipts.FirstOrDefault(item => item.TurnId == turnId) is { } receipt)
            return receipt.BaseRevision == request.ExpectedRevision && receipt.InputFingerprint == fingerprint
                ? Replay(existing, receipt)
                : Conflict(request.SessionId, document.Revision, existing.Etag, $"Turn ID {turnId} was already used with a different request or base revision.");

        if (request.ExpectedRevision != document.Revision)
            return Conflict(request.SessionId, document.Revision, existing.Etag,
                $"Revision conflict: expected {request.ExpectedRevision}, current is {document.Revision}.");
        if (document.CatalogVersion != A2uiBuilderSessions.CatalogVersion)
            return Failed(request.SessionId, document.Revision,
                $"Session catalog version {document.CatalogVersion} does not match active catalog {A2uiBuilderSessions.CatalogVersion}.");

        if (onProgress is not null)
            await onProgress(new TurnProgressEvent("reading_state", "Reading committed builder session"));

        var now = clock.GetUtcNow();
        if (request.BuilderPayload is { } builderPayload && builderPayload.ContainsKey("enrichedResources"))
        {
            var enriched = builderPayload["enrichedResources"]?
                .Deserialize<List<AzureResourceRecord>>(A2uiJson.Options) ?? [];
            document = document with
            {
                State = document.State with
                {
                    AvailableResources = MergeEnrichedResources(document.State.AvailableResources, enriched),
                    DeepAnalysisCompleted = true
                }
            };
        }
        var transaction = new A2uiBuilderTransaction(document, now, registry);
        if (IntentPlanningActions.TryBuildMutations(input, out var userMutations, out var parseErrors))
        {
            if (parseErrors.Count > 0)
                return Invalid(request.SessionId, document.Revision, "The intent planning update is not valid.", parseErrors);

            var domainErrors = transaction.StageUserMutations(userMutations);
            if (domainErrors.Count > 0)
                return Invalid(
                    request.SessionId,
                    document.Revision,
                    "The intent planning update failed domain validation.",
                    [.. domainErrors.Select(error => new SubmitMessageError(error.Code, error.Path ?? "/action/context", error.Message, 0, false, input.SurfaceId))]);
        }

        A2uiBuilderTurnProposal proposal;
        PreparedTurn prepared;
        try
        {
            proposal = await generator.GenerateTurnAsync(new A2uiBuilderTurnContext(request.SessionId, turnId, document.Revision, input), transaction, cancellationToken, onProgress);
            if (onProgress is not null)
                await onProgress(new TurnProgressEvent("validating_a2ui", $"Verifying {proposal.Messages.Count} A2UI message(s) against the catalog",
                    TokensIn: proposal.Usage?.InputTokens, TokensOut: proposal.Usage?.OutputTokens, TokensTotal: proposal.Usage?.TotalTokens));

            var (result, final) = A2uiBuilderCommit.Prepare(
                transaction.Staged, document.State.Surface, proposal.Messages, now, proposal.RepairAttempts, registry,
                transaction.BaselineModel);
            if (result is null)
                return Failed(request.SessionId, document.Revision, "The final A2UI messages are not valid.", final);
            prepared = result;
        }
        catch (A2uiBuilderTurnException exception)
        {
            return Failed(request.SessionId, document.Revision, exception.Message, exception.Errors);
        }

        var next = document.Revision + 1;
        var chat = document.State.ChatHistory.ToList();
        if (input.UserMessage is { } userText)
            chat.Add(new ChatEntry($"{turnId}-user", "user", userText, turnId, next, now));
        chat.Add(new ChatEntry($"{turnId}-assistant", "assistant", proposal.AssistantReply, turnId, next, now));

        var state = transaction.Staged with { CompiledPreview = prepared.Preview, Surface = prepared.Surface, ChatHistory = [.. chat.TakeLast(MaxChatEntries)] };
        if (StateIssues(state) is { } stateProblem)
            return Failed(request.SessionId, document.Revision, stateProblem);

        var messages = prepared.EffectiveMessages.Select(message => (JsonObject)JsonNode.Parse(message.GetRawText())!).ToArray();
        var nextDocument = document with
        {
            Revision = next,
            LastTurnId = turnId,
            State = state,
            Transcript = CappedTranscript(
            [
                .. document.Transcript,
                Entry("renderer_to_agent", turnId, next, input.Message),
                .. messages.Select(message => Entry("agent_to_renderer", turnId, next, message))
            ]),
            UpdatedAtUtc = now,
            TurnReceipts = [.. document.Receipts.Append(new A2uiBuilderTurnReceipt(turnId, document.Revision, next, fingerprint, proposal.Summary, proposal.AssistantReply, proposal.RepairAttempts)).TakeLast(MaxTurnReceipts)]
        };

        try
        {
            if (onProgress is not null)
                await onProgress(new TurnProgressEvent("committing", $"Committing revision {next} with ETag check",
                    TokensIn: proposal.Usage?.InputTokens, TokensOut: proposal.Usage?.OutputTokens, TokensTotal: proposal.Usage?.TotalTokens));

            var committed = await store.ReplaceAsync(nextDocument, existing.Etag, cancellationToken);
            return new A2uiBuilderResponse("ok", request.SessionId, next, committed.Etag, turnId, document.Revision, document.ConversationId,
                proposal.Summary, proposal.AssistantReply, messages, proposal.RepairAttempts, BuilderSessionSnapshot.From(committed.Document, committed.Etag), Usage: proposal.Usage);
        }
        catch (SessionConflictException exception)
        {
            var latest = await store.GetAsync(request.OwnerId, request.SessionId, cancellationToken);
            if (latest?.Document.Receipts.FirstOrDefault(item => item.TurnId == turnId && item.BaseRevision == request.ExpectedRevision && item.InputFingerprint == fingerprint) is { } won)
                return Replay(latest, won);
            return Conflict(request.SessionId, latest?.Document.Revision ?? exception.CurrentRevision, latest?.Etag ?? exception.CurrentEtag, exception.Message);
        }
    }

    /// <summary>The transcript keeps its first entry, the createSurface that opens every stream, and the newest entries.</summary>
    private static IReadOnlyList<A2uiTranscriptEntry> CappedTranscript(IReadOnlyList<A2uiTranscriptEntry> entries) =>
        entries.Count <= A2uiBuilderSessions.MaxTranscriptEntries
            ? entries
            : [entries[0], .. entries.TakeLast(A2uiBuilderSessions.MaxTranscriptEntries - 1)];

    private string? StateIssues(HealthBuilderState state)
    {
        var issues = registry.ValidateState(A2uiJson.ToElement(state));
        return issues.Count == 0
            ? null
            : $"The state would break the state schema: {string.Join("; ", issues.Take(3).Select(issue => $"{issue.InstancePath} {issue.Message}"))}";
    }

    // ---- responses ----

    private static A2uiBuilderResponse Ok(A2uiBuilderStoreSnapshot snapshot)
    {
        var document = snapshot.Document;
        return new A2uiBuilderResponse("ok", document.SessionId, document.Revision, snapshot.Etag, document.LastTurnId,
            document.Revision > 0 ? document.Revision - 1 : 0, document.ConversationId, document.Receipts.LastOrDefault()?.Summary,
            Snapshot: BuilderSessionSnapshot.From(document, snapshot.Etag));
    }

    /// <summary>
    /// A replay returns the stored reply of the turn with the ETag of the session. The reply and the ETag agree only while the turn is the
    /// latest commit. After a later commit the caller is stale, so it gets the conflict with the current revision and ETag.
    /// </summary>
    private static A2uiBuilderResponse Replay(A2uiBuilderStoreSnapshot snapshot, A2uiBuilderTurnReceipt receipt)
    {
        var document = snapshot.Document;
        if (receipt.CommittedRevision != document.Revision)
            return Conflict(document.SessionId, document.Revision, snapshot.Etag,
                $"Turn ID {receipt.TurnId} was committed at revision {receipt.CommittedRevision}. The session is at revision {document.Revision} now.");

        return new A2uiBuilderResponse("ok", document.SessionId, receipt.CommittedRevision, snapshot.Etag, receipt.TurnId, receipt.BaseRevision,
            document.ConversationId, receipt.Summary, receipt.AssistantReply,
            [.. document.Transcript.Where(entry => entry.TurnId == receipt.TurnId && entry.Direction == "agent_to_renderer").Select(entry => (JsonObject)entry.Message.DeepClone())],
            receipt.RepairAttempts, BuilderSessionSnapshot.From(document, snapshot.Etag));
    }

    private static A2uiBuilderResponse NotFound(string sessionId) => new("not_found", sessionId, 0, Error: "Session not found.");

    private static A2uiBuilderResponse Conflict(string sessionId, int revision, string? etag, string error) =>
        new("conflict", sessionId, revision, etag, Error: error);

    private static A2uiBuilderResponse Invalid(string sessionId, int revision, string error, IReadOnlyList<SubmitMessageError>? errors = null) =>
        new("invalid", sessionId, revision, Error: error, Errors: errors);

    private static A2uiBuilderResponse Failed(string sessionId, int revision, string error, IReadOnlyList<SubmitMessageError>? errors = null) =>
        new("failed", sessionId, revision, Error: error, Errors: errors);

    private static A2uiTranscriptEntry Entry(string direction, string turnId, int revision, JsonObject message) =>
        new(direction, turnId, revision, (JsonObject)message.DeepClone());

    private static A2uiTranscriptEntry Entry(string direction, string turnId, int revision, JsonElement message) =>
        Entry(direction, turnId, revision, (JsonObject)JsonNode.Parse(message.GetRawText())!);

    /// <summary>The same message always gets the same fingerprint. The renderer clock is not part of it.</summary>
    private static string Fingerprint(JsonObject message)
    {
        var copy = (JsonObject)message.DeepClone();
        (copy["action"] as JsonObject)?.Remove("timestamp");
        return Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(copy.ToJsonString()))).ToLowerInvariant();
    }
}
