using System.Globalization;
using System.Runtime.CompilerServices;
using System.Security.Cryptography;
using System.Text.Json;
using DecGenUiLab.Core;
using Microsoft.Extensions.AI;

namespace DecGenUiLab;

internal sealed record ResourceOption(string Id, string Label);

internal sealed record ReviewedPlan(string Title, ResourceOption[] Resources, string Answer,
    JsonElement Before, JsonElement After, JsonElement Diff)
{
    private const string PreviewPath = "/elements/model-preview";
    private const string ActionPath = "/elements/revision-action";
    private const string BasicCatalog = "https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json";
    private string Revision { get; init; } = "";

    public static ReviewedPlan Load(string path)
    {
        var bytes = File.ReadAllBytes(path);
        var plan = JsonSerializer.Deserialize<ReviewedPlan>(bytes, UiJson.Options);
        if (plan is null || string.IsNullOrWhiteSpace(plan.Title) || string.IsNullOrWhiteSpace(plan.Answer)
            || plan.Resources is not { Length: > 0 }
            || plan.Resources.Any(resource => resource is null || string.IsNullOrWhiteSpace(resource.Id)
                || string.IsNullOrWhiteSpace(resource.Label))
            || plan.Resources.Select(resource => resource.Id).Distinct(StringComparer.Ordinal).Count() != plan.Resources.Length
            || plan.Before.ValueKind != JsonValueKind.Object || plan.After.ValueKind != JsonValueKind.Object
            || plan.Diff.ValueKind != JsonValueKind.Object)
            throw new InvalidOperationException("The reviewed-plan fixture is missing its scope, answer, or model data.");

        return plan with { Revision = "reviewed-plan-" + Convert.ToHexString(SHA256.HashData(bytes))[..16] };
    }

    public IEnumerable<UiPatch> InitialPatches()
    {
        var card = new UiElement("Card", new { title = Title, description = "Review the proposed changes before you confirm them." });
        yield return new("add", "/elements/review", card);
        yield return new("add", "/elements/root", new UiElement("LayoutGrid", new { columns = 1 }, ["review"]));
        yield return new("add", "/root", "root");
        yield return new("add", "/elements/resources", new UiElement("Metric",
            new { label = "Resources in scope", value = Resources.Length.ToString(CultureInfo.InvariantCulture) }));
        yield return new("add", PreviewPath, ModelTable(Before));
        yield return new("add", ActionPath, Button("Preview revision", "preview-revision"));
        yield return new("replace", "/elements/review", card with { Children = ["resources", "model-preview", "revision-action"] });
    }

    public IResult HandleAction(UiActionRequest action, UiCatalog catalog)
    {
        if (action.Payload.ValueKind != JsonValueKind.Object)
            return Invalid("payload", "An action payload must be a JSON object.");

        switch (action.ActionId)
        {
            case "acknowledge":
                return Results.Ok(new { action.ActionId, status = "confirmed" });
            case "preview-revision":
                if (!MatchesScope(action.Payload))
                    return Invalid("payload.resourceIds", "Select all resources in the demo plan.");
                if (!action.Payload.TryGetProperty("answer", out var answer) || answer.ValueKind != JsonValueKind.String
                    || !string.Equals(Answer, answer.GetString()?.Trim(), StringComparison.Ordinal))
                    return Invalid("payload.answer", "Use the prepared answer for this demo.");

                UiPatch[] patches =
                [
                    new("replace", PreviewPath, ModelTable(After)),
                    new("replace", ActionPath, Button("Confirm revision", "confirm-revision"))
                ];
                foreach (var patch in patches)
                    catalog.ValidateElement(JsonSerializer.SerializeToElement(patch.Value, UiJson.Options));
                return Results.Ok(new { action.ActionId, Revision, patches, Diff });
            case "confirm-revision":
                if (!action.Payload.TryGetProperty("revision", out var revision) || revision.ValueKind != JsonValueKind.String)
                    return Invalid("payload.revision", "Provide the revision returned by preview-revision.");
                if (!string.Equals(revision.GetString(), Revision, StringComparison.Ordinal))
                    return Results.Problem(statusCode: StatusCodes.Status409Conflict, title: "Unknown or stale revision",
                        detail: "Preview this fixture revision again before confirming.");
                return Results.Ok(new { action.ActionId, Revision, status = "confirmed" });
            default:
                return Invalid("actionId", "Unknown action.");
        }
    }

    public IEnumerable<object> A2uiReplay()
    {
        const string version = "1.0";
        const string surfaceId = "reviewed-plan";
        yield return new { version, createSurface = new { surfaceId, catalogId = BasicCatalog } };
        yield return new
        {
            version,
            updateDataModel = new { surfaceId, path = "/preview", value = new { summary = Summary(Before), model = Before } }
        };
        yield return new
        {
            version,
            updateComponents = new
            {
                surfaceId,
                components = new object[]
                {
                    new { id = "root", component = "Column", children = new[] { "summary" } },
                    new { id = "summary", component = "Text", text = new Dictionary<string, string> { ["@path"] = "/preview/summary" } }
                }
            }
        };
        yield return new
        {
            version,
            updateDataModel = new { surfaceId, path = "/preview", value = new { summary = Summary(After), model = After, diff = Diff } }
        };
    }

    private bool MatchesScope(JsonElement payload)
    {
        if (!payload.TryGetProperty("resourceIds", out var ids) || ids.ValueKind != JsonValueKind.Array
            || ids.GetArrayLength() != Resources.Length)
            return false;

        var expected = Resources.Select(resource => resource.Id).ToHashSet(StringComparer.Ordinal);
        return ids.EnumerateArray().All(id => id.ValueKind == JsonValueKind.String && expected.Remove(id.GetString()!));
    }

    private string Summary(JsonElement model)
    {
        var entities = model.GetProperty("entities").GetArrayLength();
        var relationships = model.GetProperty("relationships").GetArrayLength();
        return FormattableString.Invariant($"{Title}: {entities} {(entities == 1 ? "entity" : "entities")}, {relationships} {(relationships == 1 ? "relationship" : "relationships")}");
    }

    private static UiElement ModelTable(JsonElement model) => new("DataTable",
        new { headers = new[] { "Kind", "Name / parent", "Child" }, rows = ModelRows(model).ToArray() });

    private static IEnumerable<string[]> ModelRows(JsonElement model)
    {
        foreach (var entity in model.GetProperty("entities").EnumerateArray())
            yield return ["Entity", entity.GetProperty("name").GetString()!, ""];
        foreach (var relationship in model.GetProperty("relationships").EnumerateArray())
        {
            var properties = relationship.GetProperty("properties");
            yield return ["Relationship", properties.GetProperty("parentEntityName").GetString()!,
                properties.GetProperty("childEntityName").GetString()!];
        }
        foreach (var signal in model.GetProperty("signalDefinitions").EnumerateArray())
            yield return ["Signal", signal.GetProperty("name").GetString()!, ""];
    }

    private static UiElement Button(string label, string actionId) =>
        new("ActionButton", new { label, actionId, variant = "primary" });

    private static IResult Invalid(string field, string message) =>
        Results.ValidationProblem(new Dictionary<string, string[]> { [field] = [message] });
}

internal sealed class FixtureChatClient : IChatClient
{
    private readonly LazyReviewedPlan planSource;
    private readonly int delayMilliseconds;

    public FixtureChatClient(LazyReviewedPlan planSource, int delayMilliseconds)
    {
        if (delayMilliseconds is < 0 or > 1_000)
            throw new InvalidOperationException("Generator:MockDelayMilliseconds must be between 0 and 1,000.");

        this.planSource = planSource;
        this.delayMilliseconds = delayMilliseconds;
    }

    public Task<ChatResponse> GetResponseAsync(IEnumerable<ChatMessage> messages, ChatOptions? options = null,
        CancellationToken cancellationToken = default)
    {
        cancellationToken.ThrowIfCancellationRequested();
        return Task.FromResult(new ChatResponse(new ChatMessage(ChatRole.Assistant, string.Concat(Lines()))));
    }

    public async IAsyncEnumerable<ChatResponseUpdate> GetStreamingResponseAsync(IEnumerable<ChatMessage> messages,
        ChatOptions? options = null, [EnumeratorCancellation] CancellationToken cancellationToken = default)
    {
        var first = true;
        foreach (var line in Lines())
        {
            cancellationToken.ThrowIfCancellationRequested();
            if (!first)
                await Task.Delay(delayMilliseconds, cancellationToken);
            first = false;
            yield return new ChatResponseUpdate(ChatRole.Assistant, line);
        }
    }

    public object? GetService(Type serviceType, object? serviceKey = null) =>
        serviceKey is null && serviceType.IsInstanceOfType(this) ? this : null;

    public void Dispose() { }

    private IEnumerable<string> Lines()
    {
        var plan = planSource.TryGet()
            ?? throw new InvalidUiStreamException("The reviewed-plan fixture is not available.");
        return plan.InitialPatches().Select(patch => JsonSerializer.Serialize(patch, UiJson.Options) + "\n");
    }
}
