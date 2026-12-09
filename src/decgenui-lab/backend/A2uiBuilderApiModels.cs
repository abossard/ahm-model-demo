using System.Text.Json;
using System.Text.Json.Nodes;
using DecGenUiLab.Core;
using DecGenUiLab.Core.A2ui;

namespace DecGenUiLab;

/// <summary>The HTTP shapes of the builder endpoints. Each one mirrors a definition of health-builder-wire.schema.json.</summary>
internal sealed record BuilderCreateSessionResponse(
    string SessionId,
    int Revision,
    string Etag,
    string SurfaceId,
    string CatalogId,
    BuilderSessionSnapshot Snapshot);

internal sealed record BuilderTurnResponse(
    string Status,
    string SessionId,
    string TurnId,
    int BaseRevision,
    int Revision,
    string Etag,
    string Summary,
    string AssistantReply,
    IReadOnlyList<JsonObject> Messages,
    int RepairAttempts,
    BuilderSessionSnapshot Snapshot,
    TurnUsage? Usage);

internal sealed record BuilderProgressData(
    string Stage,
    string Message,
    int? Round = null,
    int? Revision = null,
    int? TokensIn = null,
    int? TokensOut = null,
    int? TokensTotal = null,
    long? ElapsedMs = null);

internal sealed record BuilderMessageData(int Index, int Total, JsonObject Message);

internal sealed record BuilderAssistantData(string Text);

internal sealed record BuilderProblem(
    string Type,
    string Title,
    int Status,
    string Detail,
    IReadOnlyDictionary<string, string[]>? Errors = null,
    int? CurrentRevision = null,
    string? CurrentEtag = null,
    int? RepairAttempt = null);

internal sealed record BuilderTranscriptRecord(string Direction, string TurnId, int Revision, JsonObject Message);

internal sealed record BuilderAzureResources(string SubscriptionId, string ResourceGroup, IReadOnlyList<AzureResourceRecord> Resources);

internal sealed record BuilderAzureResourceGroups(
    bool AllowAnyScope,
    AzureDefaultScope? DefaultScope,
    IReadOnlyList<AzureResourceGroupRecord> ResourceGroups);

/// <summary>Agent responses to wire shapes. Pure: no I/O.</summary>
internal static class BuilderWire
{
    public static BuilderCreateSessionResponse Created(A2uiBuilderResponse reply) => new(
        reply.SessionId,
        reply.Revision,
        reply.Etag!,
        reply.Snapshot!.Surface.SurfaceId,
        reply.Snapshot.Surface.CatalogId,
        reply.Snapshot);

    public static BuilderTurnResponse Turn(A2uiBuilderResponse reply) => new(
        "ok",
        reply.SessionId,
        reply.TurnId!,
        reply.BaseRevision ?? 0,
        reply.Revision,
        reply.Etag!,
        reply.Summary ?? "Updated the builder.",
        reply.AssistantReply!,
        reply.Messages!,
        reply.RepairAttempts,
        reply.Snapshot!,
        reply.Usage);

    public static BuilderProgressData Progress(TurnProgressEvent progress) =>
        new(progress.Stage, progress.Message, progress.Round, null, progress.TokensIn, progress.TokensOut, progress.TokensTotal, progress.ElapsedMs);

    public static IEnumerable<BuilderTranscriptRecord> Transcript(IEnumerable<A2uiTranscriptEntry> entries) =>
        entries.Select(entry => new BuilderTranscriptRecord(entry.Direction, entry.TurnId, entry.Revision, entry.Message));

    /// <summary>The problem for a reply that did not commit. The status says which problem it is.</summary>
    public static BuilderProblem ProblemOf(A2uiBuilderResponse reply, int invalidStatus = StatusCodes.Status400BadRequest)
    {
        var detail = reply.Error ?? "The builder could not complete the request.";
        var errors = reply.Errors is { Count: > 0 } list ? ErrorMap(list) : null;
        return reply.Status switch
        {
            "conflict" => Problem(StatusCodes.Status409Conflict, "Stale session revision", detail, currentRevision: reply.Revision, currentEtag: reply.Etag),
            "not_found" => Problem(StatusCodes.Status404NotFound, "Session not found", "Session not found."),
            "invalid" => Problem(invalidStatus, "The request is not valid", detail, errors),
            _ => Problem(StatusCodes.Status502BadGateway, "Turn failed", detail, errors,
                repairAttempt: reply.Errors is { Count: > 0 } ? reply.Errors.Max(error => error.RepairAttempt) : null)
        };
    }

    public static BuilderProblem Problem(
        int status,
        string title,
        string detail,
        IReadOnlyDictionary<string, string[]>? errors = null,
        int? currentRevision = null,
        string? currentEtag = null,
        int? repairAttempt = null) =>
        new(TypeUri(status), title, status, detail, errors, currentRevision, currentEtag, repairAttempt);

    public static Dictionary<string, string[]> ErrorMap(IEnumerable<SubmitMessageError> errors) =>
        errors.GroupBy(error => error.Path, StringComparer.Ordinal)
            .ToDictionary(group => group.Key, group => group.Select(error => $"{error.Code}: {error.Message}").ToArray(), StringComparer.Ordinal);

    private static string TypeUri(int status) => status switch
    {
        400 => "https://tools.ietf.org/html/rfc9110#section-15.5.1",
        401 => "https://tools.ietf.org/html/rfc9110#section-15.5.2",
        403 => "https://tools.ietf.org/html/rfc9110#section-15.5.4",
        404 => "https://tools.ietf.org/html/rfc9110#section-15.5.5",
        409 => "https://tools.ietf.org/html/rfc9110#section-15.5.10",
        422 => "https://tools.ietf.org/html/rfc9110#section-15.5.21",
        429 => "https://tools.ietf.org/html/rfc9110#section-15.5.30",
        502 => "https://tools.ietf.org/html/rfc9110#section-15.6.3",
        _ => "https://tools.ietf.org/html/rfc9110#section-15.6.1"
    };

    public static string Serialize<T>(T value) => JsonSerializer.Serialize(value, A2uiJson.Options);
}
