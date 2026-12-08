using System.Text.Json;
using System.Text.Json.Serialization;
using Json.Schema;

namespace DecGenUiLab;

internal static class UiJson
{
    public static readonly JsonSerializerOptions Options = new(JsonSerializerDefaults.Web)
    {
        DefaultIgnoreCondition = JsonIgnoreCondition.WhenWritingNull
    };
}

internal sealed record UiElement(string Type, object Props,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] string[]? Children = null);
internal sealed record UiPatch(string Op, string Path, object Value);

internal sealed class UiCatalog(string specification, Dictionary<string, UiCatalog.Component> components)
{
    internal sealed record Component(bool HasChildren, JsonSchema Props);

    public static UiCatalog Load(string path)
    {
        var specification = File.ReadAllText(path);
        using var document = JsonDocument.Parse(specification);
        var components = document.RootElement.GetProperty("components").EnumerateObject().ToDictionary(
            component => component.Name,
            component => new Component(
                component.Value.GetProperty("hasChildren").GetBoolean(),
                JsonSchema.FromText(component.Value.GetProperty("props").GetRawText())),
            StringComparer.Ordinal);
        if (components.Count == 0)
            throw new InvalidOperationException("The UI catalog must define at least one component.");
        return new UiCatalog(specification, components);
    }

    public string SystemPrompt { get; } = """
        Produce a UI for the user's prompt. Write only newline-delimited RFC 6902 JSON Patch operations.
        No Markdown, prose, arrays of operations, or comments. Emit each operation on its own line.
        The starting document is {"root":"","elements":{}}.
        Use add /elements/<id> for new elements, replace /elements/<id> for existing elements,
        and add /root exactly once to mount an existing element. Emit the root early for progressive rendering.
        IDs must use 1-64 ASCII letters, digits, '-' or '_'; don't use "__proto__", "prototype" or "constructor".
        Each element is {"type":"CatalogName","props":{...},"children":["existing-child-id"]}.
        Omit children on leaves. A child must exist before it is referenced, and may have only one parent.
        Never reference the root as a child. Finish with every element reachable from the root.
        End after at most 96 operations. ActionButton may use actionId "acknowledge" for a local receipt.
        Use only these types and props from the component catalog:
        """ + "\n" + specification;

    public string[] ValidateElement(JsonElement element)
    {
        if (element.ValueKind != JsonValueKind.Object
            || element.EnumerateObject().Any(property => property.Name is not ("type" or "props" or "children"))
            || !element.TryGetProperty("type", out var type)
            || type.ValueKind != JsonValueKind.String
            || !components.TryGetValue(type.GetString()!, out var definition))
            throw new InvalidUiStreamException("An element must use a known catalog type and fields.");

        if (!element.TryGetProperty("props", out var props) || props.ValueKind != JsonValueKind.Object
            || !definition.Props.Evaluate(props).IsValid)
            throw new InvalidUiStreamException("The element props do not match the component catalog.");

        if (!element.TryGetProperty("children", out var children))
            return [];

        if (!definition.HasChildren || children.ValueKind != JsonValueKind.Array
            || children.EnumerateArray().Any(child => child.ValueKind != JsonValueKind.String))
            throw new InvalidUiStreamException("Children must be element IDs on a container component.");

        return children.EnumerateArray().Select(child => child.GetString()!).ToArray();
    }
}
