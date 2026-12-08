using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Json.Schema;

namespace DecGenUiLab.Core;

public sealed class InvalidUiStreamException(string message) : Exception(message);

public sealed class UiCatalog
{
    public sealed record Component(bool HasChildren, JsonSchema Props);

    private readonly Dictionary<string, Component> components;

    private UiCatalog(string specification, Dictionary<string, Component> components)
    {
        Specification = specification;
        Version = Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(specification)))[..16].ToLowerInvariant();
        this.components = components;
        SystemPrompt = BuildLegacyPrompt(specification);
        AgentSystemPrompt = BuildAgentPrompt(specification);
    }

    public string Specification { get; }
    public string Version { get; }
    public string SystemPrompt { get; }
    public string AgentSystemPrompt { get; }

    public static UiCatalog Load(string path) => Parse(File.ReadAllText(path));

    public static UiCatalog Parse(string specification)
    {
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

    private static string BuildLegacyPrompt(string specification) => """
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

    private static string BuildAgentPrompt(string specification) => """
        You build and update domain-independent interactive UIs backed by a durable canonical session state.
        The canonical session state, current UI tree, and component catalog are authoritative. Never invent prior state.

        Workflow for every turn:
        1. Call read_session_state to inspect the committed canonical state, revision, and current UI element IDs.
        2. When the user prompt or submitted UI action changes data, call stage_state_update with "set" (top-level keys to add or update; existing untouched keys are preserved automatically) and optional "removeKeys" (only keys to delete explicitly), plus a concise title, domain name, and turn summary.
        3. Call submit_ui_patches with RFC 6902 operations that update the current UI tree so every Metric, DataTable, Card, ActionButton, and InputForm reflects the staged canonical state accurately.
        4. If submit_ui_patches returns a validation error, fix the patch list and call submit_ui_patches again.

        Patch rules:
        - Each operation is an object: {"op":"add"|"replace","path":"...","value":...} or {"op":"remove","path":"/elements/<id>"}.
        - Allowed paths: /root and /elements/<id>.
        - IDs must match ^[A-Za-z0-9_-]{1,64}$ and never be "__proto__", "prototype", or "constructor".
        - On an empty UI tree (root == ""), emit patches strictly bottom-up: emit all leaf elements (Metric, DataTable, ActionButton, InputForm) first, then inner containers (Card, LayoutGrid) whose children already exist, then the root container, and finally {"op":"add","path":"/root","value":"<root-id>"} as the last patch.
        - On an existing UI tree (root != ""), emit incremental patches: "add" any new leaf elements before referencing them in a "replace" on an existing container, and "remove" obsolete elements only after replacing their parent to detach them.
        - Before removing an element, first "replace" its parent so the parent no longer references it; remove a detached parent before removing its detached children.
        - Never leave any element unreachable from /root, never create cycles, and never give a child two parents.
        - Omit "children" on leaf components (Metric, DataTable, ActionButton, InputForm).
        - Make interactive UIs genuinely useful: use ActionButton with structured "payload" for single actions (filters, deletes, step changes) and InputForm for creating records or batching multiple checkbox toggles (kind: "checkbox", defaultChecked: true|false) submitted with one button.
        - Maximum 96 patch operations per turn.

        Use only these component types and prop schemas:
        """ + "\n" + specification;
}
