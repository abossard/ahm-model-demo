using System.Globalization;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace DecGenUiLab.Core.A2ui;

/// <summary>Legacy planning_graph.py answer events to canonical ledger entries. The scope hash passes through unchanged.</summary>
public static partial class HealthBuilderPlanningAdapter
{
    public const string InvalidAnswerCode = "INVALID_LEGACY_ANSWER";

    [GeneratedRegex(@"^Q_[A-Z0-9_]+\z")]
    private static partial Regex QuestionIdShape();

    [GeneratedRegex(@"^[0-9a-f]{16}\z")]
    private static partial Regex ScopeHashShape();

    public static string? MapState(string? legacyState) => legacyState switch
    {
        "answered" => "known",
        "unknown" => "unknown",
        "declined" => "declined",
        "cleared" => "cleared",
        _ => null
    };

    public static string? MapProvenance(string? legacyProvenance) => legacyProvenance switch
    {
        "userInput" or "user" => "user",
        "inventory" or "reader" or "measurement" or "assumption" => legacyProvenance,
        _ => null
    };

    /// <summary>Map an answer or clear event. A missing provenance means "user", as in the legacy ledger.</summary>
    public static (AnswerLedgerEntry? Entry, DomainError? Error) MapAnswer(JsonElement legacyEvent, int fallbackSequence = 1)
    {
        if (legacyEvent.ValueKind != JsonValueKind.Object)
            return Reject("A legacy answer event is an object.");

        var kind = Text(legacyEvent, "kind");
        var response = legacyEvent.TryGetProperty("response", out var nested) && nested.ValueKind == JsonValueKind.Object ? nested : legacyEvent;
        var legacyState = kind == "clear" ? "cleared" : Text(response, "state");
        var state = MapState(legacyState);
        if (state is null)
            return Reject($"The legacy answer state '{legacyState}' has no canonical value.");

        var provenance = MapProvenance(Text(legacyEvent, "provenance") ?? "user");
        if (provenance is null)
            return Reject($"The legacy provenance '{Text(legacyEvent, "provenance")}' has no canonical value.");

        var questionId = Text(legacyEvent, "questionId");
        if (questionId is null || !QuestionIdShape().IsMatch(questionId))
            return Reject("The legacy answer needs a questionId such as Q_WORKLOAD.");

        var scopeHash = Text(legacyEvent, "scopeHash");
        if (scopeHash is null || !ScopeHashShape().IsMatch(scopeHash))
            return Reject("The legacy answer needs the 16-character scopeHash it was recorded under.");

        if (!DateTimeOffset.TryParse(Text(legacyEvent, "recordedAt") ?? Text(legacyEvent, "ts"), CultureInfo.InvariantCulture,
                DateTimeStyles.AssumeUniversal | DateTimeStyles.RoundtripKind, out var timestamp))
            return Reject("The legacy answer needs a recordedAt or ts timestamp.");

        var sequence = legacyEvent.TryGetProperty("seq", out var seq) && seq.TryGetInt32(out var number) ? number : fallbackSequence;
        if (sequence < 1)
            return Reject("The legacy sequence starts at 1.");

        JsonNode? value = null;
        if (state == "known")
        {
            if (!response.TryGetProperty("value", out var raw) || raw.ValueKind == JsonValueKind.Null)
                return Reject("A known answer needs a value.");
            value = JsonNode.Parse(raw.GetRawText());
        }

        return (new AnswerLedgerEntry(questionId, state, provenance, scopeHash, timestamp, sequence, value), null);
    }

    private static string? Text(JsonElement element, string name) =>
        element.TryGetProperty(name, out var value) && value.ValueKind == JsonValueKind.String ? value.GetString() : null;

    private static (AnswerLedgerEntry?, DomainError?) Reject(string message) => (null, new DomainError(InvalidAnswerCode, message, Repairable: false));
}
