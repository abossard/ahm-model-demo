using System.Text.Json;
using System.Text.Json.Serialization;

namespace DecGenUiLab.Core;

public static class UiJson
{
    public static readonly JsonSerializerOptions Options = new(JsonSerializerDefaults.Web)
    {
        DefaultIgnoreCondition = JsonIgnoreCondition.WhenWritingNull
    };
}

public sealed record UiElement(
    string Type,
    object Props,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] string[]? Children = null);

public sealed record UiPatch(
    string Op,
    string Path,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] object? Value = null);

public sealed record UiSpec(
    string Root,
    IReadOnlyDictionary<string, JsonElement> Elements)
{
    public static UiSpec Empty { get; } = new("", new Dictionary<string, JsonElement>(StringComparer.Ordinal));

    public bool IsEmpty => string.IsNullOrEmpty(Root) && Elements.Count == 0;
}
