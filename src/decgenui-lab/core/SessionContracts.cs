using System.Text.Json;
using System.Text.Json.Nodes;
using DecGenUiLab.Core.A2ui;

namespace DecGenUiLab.Core;

public sealed record TurnProgressEvent(
    string Stage,
    string Message,
    int? Round = null,
    int? TokensIn = null,
    int? TokensOut = null,
    int? TokensTotal = null,
    long? ElapsedMs = null);

public sealed record TurnUsage(
    int InputTokens,
    int OutputTokens,
    int TotalTokens,
    long LatencyMs,
    int CachedTokens = 0,
    int ReasoningTokens = 0);

public sealed record SessionTurnRecord(
    string TurnId,
    int Revision,
    string Kind,
    string InputSummary,
    string OutputSummary,
    DateTimeOffset TimestampUtc,
    TurnUsage? Usage = null);

public sealed record CommittedTurnReceipt(
    string TurnId,
    int BaseRevision,
    int CommittedRevision,
    string InputFingerprint,
    IReadOnlyList<string> Patches,
    string Summary);

public sealed record SessionDocument(
    string SessionId,
    string OwnerId,
    int Revision,
    string CatalogVersion,
    string? LastTurnId,
    IReadOnlyList<string> LastTurnPatches,
    string? ConversationId,
    string Title,
    string Domain,
    JsonObject State,
    UiSpec UiSpec,
    IReadOnlyList<SessionTurnRecord> History,
    IReadOnlyList<CommittedTurnReceipt> TurnReceipts,
    DateTimeOffset UpdatedAtUtc);

public sealed record SessionStoreSnapshot(SessionDocument Document, string Etag);

public sealed class SessionConflictException(int currentRevision, string? currentEtag, string message)
    : Exception(message)
{
    public int CurrentRevision { get; } = currentRevision;
    public string? CurrentEtag { get; } = currentEtag;
}

public sealed record AgentRequestEnvelope(
    string Op,
    string SessionId,
    string OwnerId,
    string? TurnId = null,
    string? Kind = null,
    string? Prompt = null,
    string? ActionId = null,
    JsonElement? Payload = null,
    int? ExpectedRevision = null,
    string? ConversationId = null,
    string? AgentRoute = null,
    JsonObject? BuilderPayload = null);

public sealed record AgentTurnResponse(
    string Status,
    string SessionId,
    int Revision,
    string? Etag = null,
    string? TurnId = null,
    int? BaseRevision = null,
    string? CatalogVersion = null,
    string? ConversationId = null,
    string? Title = null,
    string? Domain = null,
    string? Summary = null,
    JsonObject? State = null,
    UiSpec? UiSpec = null,
    IReadOnlyList<string>? Patches = null,
    IReadOnlyList<SessionTurnRecord>? History = null,
    TurnUsage? Usage = null,
    string? Error = null,
    A2uiBuilderResponse? Builder = null);

public interface ISessionStateStore
{
    Task<SessionStoreSnapshot?> GetAsync(string ownerId, string sessionId, CancellationToken cancellationToken);
    Task<SessionStoreSnapshot> CreateAsync(SessionDocument document, CancellationToken cancellationToken);
    Task<SessionStoreSnapshot> ReplaceAsync(SessionDocument document, string expectedEtag, CancellationToken cancellationToken);
}

public static class SessionIdentifiers
{
    public static bool IsValidSessionId(string? value) =>
        value is { Length: >= 8 and <= 64 }
        && value.All(c => char.IsAsciiLetterOrDigit(c) || c is '-' or '_');

    public static bool IsValidOwnerId(string? value) =>
        value is { Length: >= 8 and <= 128 }
        && value.All(c => char.IsAsciiLetterOrDigit(c) || c is '-' or '_' or ':' or '.');

    public static bool IsValidTurnId(string? value) =>
        value is { Length: >= 4 and <= 64 }
        && value.All(c => char.IsAsciiLetterOrDigit(c) || c is '-' or '_');
}
