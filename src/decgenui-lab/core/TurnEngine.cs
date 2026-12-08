using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;

namespace DecGenUiLab.Core;

public sealed class StateTransaction
{
    public const int MaxStateBytes = 512 * 1024;

    private readonly SessionDocument? baseline;
    private JsonObject stagedState;

    public StateTransaction(string ownerId, string sessionId, SessionDocument? baseline)
    {
        OwnerId = ownerId;
        SessionId = sessionId;
        this.baseline = baseline;
        stagedState = baseline?.State is not null
            ? (JsonObject)baseline.State.DeepClone()
            : new JsonObject();
        Title = baseline?.Title ?? "Untitled session";
        Domain = baseline?.Domain ?? "general";
        Summary = string.Empty;
    }

    public string OwnerId { get; }
    public string SessionId { get; }
    public int BaseRevision => baseline?.Revision ?? 0;
    public UiSpec BaseUiSpec => baseline?.UiSpec ?? UiSpec.Empty;
    public JsonObject StagedState => (JsonObject)stagedState.DeepClone();
    public string Title { get; private set; }
    public string Domain { get; private set; }
    public string Summary { get; private set; }
    public bool HasStateMutation { get; private set; }

    public string ReadAuthoritativeSnapshotJson()
    {
        var payload = new
        {
            sessionId = SessionId,
            revision = BaseRevision,
            title = Title,
            domain = Domain,
            state = stagedState,
            uiSpec = BaseUiSpec,
            recentHistory = (baseline?.History ?? []).TakeLast(10).ToArray()
        };
        return JsonSerializer.Serialize(payload, UiJson.Options);
    }

    // Merge updates onto a clone of the committed state; keys are deleted only when named in removeKeys.
    public string StageStateUpdate(
        JsonObject setFields,
        string summary,
        IReadOnlyList<string>? removeKeys = null,
        string? title = null,
        string? domain = null)
    {
        if (string.IsNullOrWhiteSpace(summary) || summary.Length > 400)
            throw new InvalidOperationException("Provide a concise summary of 1 to 400 characters.");

        var candidate = (JsonObject)stagedState.DeepClone();
        if (removeKeys is not null)
        {
            foreach (var key in removeKeys)
            {
                if (!string.IsNullOrWhiteSpace(key))
                    candidate.Remove(key);
            }
        }

        foreach (var (key, value) in setFields)
        {
            if (string.IsNullOrWhiteSpace(key) || key is "__proto__" or "constructor" or "prototype")
                throw new InvalidOperationException($"Invalid state key: {key}.");
            candidate[key] = value?.DeepClone();
        }

        var serialized = candidate.ToJsonString(UiJson.Options);
        if (Encoding.UTF8.GetByteCount(serialized) > MaxStateBytes)
            throw new InvalidOperationException($"Canonical state exceeds {MaxStateBytes} bytes.");

        stagedState = candidate;
        Summary = summary.Trim();
        if (!string.IsNullOrWhiteSpace(title))
            Title = title.Trim()[..Math.Min(title.Trim().Length, 120)];
        if (!string.IsNullOrWhiteSpace(domain))
            Domain = domain.Trim()[..Math.Min(domain.Trim().Length, 64)];
        HasStateMutation = true;

        return JsonSerializer.Serialize(new
        {
            staged = true,
            nextRevision = BaseRevision + 1,
            title = Title,
            domain = Domain,
            summary = Summary,
            state = stagedState
        }, UiJson.Options);
    }
}

public sealed record ModelTurnContext(
    string SessionId,
    string Kind,
    string? Prompt,
    string? ActionId,
    JsonElement? Payload,
    UiSpec BaseUiSpec,
    int BaseRevision);

public sealed record ModelTurnProposal(
    IReadOnlyList<string> PatchLines,
    string Summary,
    TurnUsage? Usage = null);

public interface IModelTurnGenerator
{
    Task<ModelTurnProposal> GenerateTurnAsync(
        ModelTurnContext context,
        StateTransaction transaction,
        CancellationToken cancellationToken,
        Func<TurnProgressEvent, ValueTask>? onProgress = null);
}

public sealed class TurnEngine(
    UiCatalog catalog,
    ISessionStateStore store,
    IModelTurnGenerator generator,
    TimeProvider? timeProvider = null)
{
    private const int MaxHistoryEntries = 50;
    private const int MaxTurnReceipts = 25;
    private readonly TimeProvider clock = timeProvider ?? TimeProvider.System;

    public async Task<AgentTurnResponse> ExecuteAsync(
        AgentRequestEnvelope request,
        CancellationToken cancellationToken,
        Func<TurnProgressEvent, ValueTask>? onProgress = null)
    {
        if (!SessionIdentifiers.IsValidSessionId(request.SessionId)
            || !SessionIdentifiers.IsValidOwnerId(request.OwnerId))
            return new AgentTurnResponse("failed", request.SessionId ?? "", 0, Error: "Invalid session or owner identifier.");

        if (request.Op == "turn" && onProgress is not null)
            await onProgress(new TurnProgressEvent("reading_state", "Reading committed session state from durable store"));

        var existing = await store.GetAsync(request.OwnerId, request.SessionId, cancellationToken);
        if (existing is not null && !string.Equals(existing.Document.OwnerId, request.OwnerId, StringComparison.Ordinal))
            return new AgentTurnResponse("not_found", request.SessionId, 0, Error: "Session not found.");

        return request.Op switch
        {
            "create_session" => await HandleCreateSessionAsync(request, existing, cancellationToken),
            "get_session" => HandleGetSession(request.SessionId, existing),
            "turn" => await HandleTurnAsync(request, existing, onProgress, cancellationToken),
            _ => new AgentTurnResponse("failed", request.SessionId, existing?.Document.Revision ?? 0, Error: "Unsupported operation.")
        };
    }

    private async Task<AgentTurnResponse> HandleCreateSessionAsync(
        AgentRequestEnvelope request,
        SessionStoreSnapshot? existing,
        CancellationToken cancellationToken)
    {
        if (existing is not null)
            return HandleGetSession(request.SessionId, existing);

        var now = clock.GetUtcNow();
        var doc = new SessionDocument(
            SessionId: request.SessionId,
            OwnerId: request.OwnerId,
            Revision: 0,
            CatalogVersion: catalog.Version,
            LastTurnId: null,
            LastTurnPatches: [],
            ConversationId: request.ConversationId,
            Title: "New session",
            Domain: "general",
            State: new JsonObject(),
            UiSpec: UiSpec.Empty,
            History: [],
            TurnReceipts: [],
            UpdatedAtUtc: now);

        try
        {
            var created = await store.CreateAsync(doc, cancellationToken);
            return HandleGetSession(request.SessionId, created);
        }
        catch (SessionConflictException)
        {
            var latest = await store.GetAsync(request.OwnerId, request.SessionId, cancellationToken);
            if (latest is not null && string.Equals(latest.Document.OwnerId, request.OwnerId, StringComparison.Ordinal))
                return HandleGetSession(request.SessionId, latest);
            return new AgentTurnResponse("conflict", request.SessionId, 0, Error: "Session identifier conflict.");
        }
    }

    private static AgentTurnResponse HandleGetSession(string sessionId, SessionStoreSnapshot? existing)
    {
        if (existing is null)
            return new AgentTurnResponse("not_found", sessionId, 0, Error: "Session not found.");

        var doc = existing.Document;
        return new AgentTurnResponse(
            Status: "ok",
            SessionId: doc.SessionId,
            Revision: doc.Revision,
            Etag: existing.Etag,
            TurnId: doc.LastTurnId,
            BaseRevision: doc.Revision > 0 ? doc.Revision - 1 : 0,
            CatalogVersion: doc.CatalogVersion,
            ConversationId: doc.ConversationId,
            Title: doc.Title,
            Domain: doc.Domain,
            Summary: doc.History.LastOrDefault()?.OutputSummary,
            State: (JsonObject)doc.State.DeepClone(),
            UiSpec: doc.UiSpec,
            Patches: doc.LastTurnPatches,
            History: doc.History);
    }

    private async Task<AgentTurnResponse> HandleTurnAsync(
        AgentRequestEnvelope request,
        SessionStoreSnapshot? existing,
        Func<TurnProgressEvent, ValueTask>? onProgress,
        CancellationToken cancellationToken)
    {
        if (!SessionIdentifiers.IsValidTurnId(request.TurnId))
            return new AgentTurnResponse("failed", request.SessionId, existing?.Document.Revision ?? 0, Error: "Missing or invalid turnId.");
        if (request.Kind is not ("prompt" or "action"))
            return new AgentTurnResponse("failed", request.SessionId, existing?.Document.Revision ?? 0, Error: "Turn kind must be prompt or action.");
        if (request.Kind == "prompt" && (string.IsNullOrWhiteSpace(request.Prompt) || request.Prompt.Length > 4_000))
            return new AgentTurnResponse("failed", request.SessionId, existing?.Document.Revision ?? 0, Error: "Prompt must be 1 to 4,000 characters.");
        if (request.Kind == "action" && (string.IsNullOrWhiteSpace(request.ActionId) || request.ActionId.Length > 64))
            return new AgentTurnResponse("failed", request.SessionId, existing?.Document.Revision ?? 0, Error: "Action turns require a valid actionId.");
        if (request.ExpectedRevision is null or < 0)
            return new AgentTurnResponse("failed", request.SessionId, existing?.Document.Revision ?? 0, Error: "expectedRevision must be a non-negative integer.");

        var currentRevision = existing?.Document.Revision ?? 0;
        var fingerprint = ComputeInputFingerprint(request);

        // Idempotency check across recent durable turn receipts before mutating or re-running inference.
        if (existing is not null)
        {
            var priorReceipt = (existing.Document.TurnReceipts ?? [])
                .FirstOrDefault(r => string.Equals(r.TurnId, request.TurnId, StringComparison.Ordinal));
            if (priorReceipt is not null)
            {
                if (priorReceipt.BaseRevision == request.ExpectedRevision.Value
                    && string.Equals(priorReceipt.InputFingerprint, fingerprint, StringComparison.Ordinal))
                {
                    return ResponseForReceipt(existing, priorReceipt);
                }

                return new AgentTurnResponse(
                    Status: "conflict",
                    SessionId: request.SessionId,
                    Revision: currentRevision,
                    Etag: existing.Etag,
                    Error: $"Turn ID {request.TurnId} was already used with a different request or base revision.");
            }
        }

        if (request.ExpectedRevision.Value != currentRevision)
        {
            return new AgentTurnResponse(
                Status: "conflict",
                SessionId: request.SessionId,
                Revision: currentRevision,
                Etag: existing?.Etag,
                Error: $"Revision conflict: expected {request.ExpectedRevision.Value}, current is {currentRevision}.");
        }

        if (existing is not null
            && !string.IsNullOrEmpty(existing.Document.CatalogVersion)
            && !string.Equals(existing.Document.CatalogVersion, catalog.Version, StringComparison.Ordinal))
        {
            return new AgentTurnResponse(
                Status: "failed",
                SessionId: request.SessionId,
                Revision: currentRevision,
                Error: $"Session catalog version {existing.Document.CatalogVersion} does not match active catalog {catalog.Version}.");
        }

        var transaction = new StateTransaction(request.OwnerId, request.SessionId, existing?.Document);
        var turnContext = new ModelTurnContext(
            SessionId: request.SessionId,
            Kind: request.Kind,
            Prompt: request.Prompt?.Trim(),
            ActionId: request.ActionId?.Trim(),
            Payload: request.Payload,
            BaseUiSpec: transaction.BaseUiSpec,
            BaseRevision: currentRevision);

        ModelTurnProposal proposal;
        IReadOnlyList<string> normalizedPatches;
        UiSpec nextSpec;
        try
        {
            proposal = await generator.GenerateTurnAsync(turnContext, transaction, cancellationToken, onProgress);
            if (onProgress is not null)
                await onProgress(new TurnProgressEvent(
                    "validating",
                    $"Verifying {proposal.PatchLines.Count} RFC 6902 patches against catalog",
                    TokensIn: proposal.Usage?.InputTokens,
                    TokensOut: proposal.Usage?.OutputTokens,
                    TokensTotal: proposal.Usage?.TotalTokens,
                    ElapsedMs: proposal.Usage?.LatencyMs));
            (normalizedPatches, nextSpec) = PatchTree.ValidateAll(catalog, transaction.BaseUiSpec, proposal.PatchLines);
        }
        catch (InvalidUiStreamException ex)
        {
            return new AgentTurnResponse("failed", request.SessionId, currentRevision, Error: ex.Message);
        }
        catch (OperationCanceledException)
        {
            throw;
        }
        catch (Exception ex)
        {
            return new AgentTurnResponse("failed", request.SessionId, currentRevision, Error: ex.Message);
        }

        var now = clock.GetUtcNow();
        var nextRevision = currentRevision + 1;
        var summary = !string.IsNullOrWhiteSpace(transaction.Summary)
            ? transaction.Summary
            : (!string.IsNullOrWhiteSpace(proposal.Summary) ? proposal.Summary.Trim() : "Updated interface");
        var inputSummary = request.Kind == "prompt"
            ? Truncate(request.Prompt!.Trim(), 180)
            : $"action:{request.ActionId}";

        var nextHistory = (existing?.Document.History ?? [])
            .Append(new SessionTurnRecord(request.TurnId!, nextRevision, request.Kind, inputSummary, Truncate(summary, 240), now, proposal.Usage))
            .TakeLast(MaxHistoryEntries)
            .ToArray();

        var receipt = new CommittedTurnReceipt(
            request.TurnId!,
            currentRevision,
            nextRevision,
            fingerprint,
            normalizedPatches,
            summary);

        var nextReceipts = (existing?.Document.TurnReceipts ?? [])
            .Append(receipt)
            .TakeLast(MaxTurnReceipts)
            .ToArray();

        var nextDocument = new SessionDocument(
            SessionId: request.SessionId,
            OwnerId: request.OwnerId,
            Revision: nextRevision,
            CatalogVersion: catalog.Version,
            LastTurnId: request.TurnId,
            LastTurnPatches: normalizedPatches,
            ConversationId: existing?.Document.ConversationId ?? request.ConversationId,
            Title: transaction.Title,
            Domain: transaction.Domain,
            State: transaction.StagedState,
            UiSpec: nextSpec,
            History: nextHistory,
            TurnReceipts: nextReceipts,
            UpdatedAtUtc: now);

        try
        {
            if (onProgress is not null)
                await onProgress(new TurnProgressEvent(
                    "committing",
                    $"Committing revision {nextRevision} with ETag check",
                    TokensIn: proposal.Usage?.InputTokens,
                    TokensOut: proposal.Usage?.OutputTokens,
                    TokensTotal: proposal.Usage?.TotalTokens,
                    ElapsedMs: proposal.Usage?.LatencyMs));

            var committed = existing is null
                ? await store.CreateAsync(nextDocument, cancellationToken)
                : await store.ReplaceAsync(nextDocument, existing.Etag, cancellationToken);

            return new AgentTurnResponse(
                Status: "ok",
                SessionId: committed.Document.SessionId,
                Revision: committed.Document.Revision,
                Etag: committed.Etag,
                TurnId: committed.Document.LastTurnId,
                BaseRevision: currentRevision,
                CatalogVersion: committed.Document.CatalogVersion,
                ConversationId: committed.Document.ConversationId,
                Title: committed.Document.Title,
                Domain: committed.Document.Domain,
                Summary: summary,
                State: (JsonObject)committed.Document.State.DeepClone(),
                UiSpec: committed.Document.UiSpec,
                Patches: normalizedPatches,
                History: committed.Document.History,
                Usage: proposal.Usage);
        }
        catch (SessionConflictException ex)
        {
            var latest = await store.GetAsync(request.OwnerId, request.SessionId, cancellationToken);
            if (latest is not null)
            {
                // Concurrent identical turnId retry resolves cleanly to the winning committed receipt.
                var wonReceipt = (latest.Document.TurnReceipts ?? [])
                    .FirstOrDefault(r => string.Equals(r.TurnId, request.TurnId, StringComparison.Ordinal)
                        && r.BaseRevision == request.ExpectedRevision.Value
                        && string.Equals(r.InputFingerprint, fingerprint, StringComparison.Ordinal));
                if (wonReceipt is not null)
                    return ResponseForReceipt(latest, wonReceipt);
            }

            var latestRevision = latest?.Document.Revision ?? ex.CurrentRevision;
            return new AgentTurnResponse(
                Status: "conflict",
                SessionId: request.SessionId,
                Revision: latestRevision,
                Etag: latest?.Etag ?? ex.CurrentEtag,
                Error: ex.Message);
        }
    }

    private static AgentTurnResponse ResponseForReceipt(SessionStoreSnapshot snapshot, CommittedTurnReceipt receipt)
    {
        var doc = snapshot.Document;
        return new AgentTurnResponse(
            Status: "ok",
            SessionId: doc.SessionId,
            Revision: receipt.CommittedRevision,
            Etag: snapshot.Etag,
            TurnId: receipt.TurnId,
            BaseRevision: receipt.BaseRevision,
            CatalogVersion: doc.CatalogVersion,
            ConversationId: doc.ConversationId,
            Title: doc.Title,
            Domain: doc.Domain,
            Summary: receipt.Summary,
            State: (JsonObject)doc.State.DeepClone(),
            UiSpec: doc.UiSpec,
            Patches: receipt.Patches,
            History: doc.History);
    }

    private static string ComputeInputFingerprint(AgentRequestEnvelope request)
    {
        var canonical = JsonSerializer.Serialize(new
        {
            kind = request.Kind,
            prompt = request.Prompt?.Trim(),
            actionId = request.ActionId?.Trim(),
            payload = request.Payload.HasValue ? request.Payload.Value.GetRawText() : null
        }, UiJson.Options);
        return Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(canonical))).ToLowerInvariant();
    }

    private static string Truncate(string text, int maxLength) =>
        text.Length <= maxLength ? text : text[..(maxLength - 1)] + "…";
}
