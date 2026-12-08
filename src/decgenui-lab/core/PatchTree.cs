using System.Text.Json;

namespace DecGenUiLab.Core;

public sealed class PatchTree
{
    public const int MaxPatches = 96;
    public const int MaxLineLength = 64 * 1024;
    private const string ElementPrefix = "/elements/";

    private readonly UiCatalog catalog;
    private readonly Dictionary<string, JsonElement> elementJson = new(StringComparer.Ordinal);
    private readonly Dictionary<string, string[]> elementChildren = new(StringComparer.Ordinal);
    private string? root;
    private int count;

    public PatchTree(UiCatalog catalog, UiSpec? baseSpec = null)
    {
        this.catalog = catalog;
        if (baseSpec is null || baseSpec.IsEmpty)
            return;

        foreach (var (id, element) in baseSpec.Elements)
        {
            if (!IsId(id))
                throw new InvalidUiStreamException($"Base UI spec contains an invalid element ID: {id}.");
            elementJson[id] = element.Clone();
            elementChildren[id] = catalog.ValidateElement(element);
        }

        if (!string.IsNullOrEmpty(baseSpec.Root))
        {
            if (!elementJson.ContainsKey(baseSpec.Root))
                throw new InvalidUiStreamException("Base UI spec root does not exist in elements.");
            root = baseSpec.Root;
        }

        CheckTopology();
        if (root is not null)
            VerifyReachability();
    }

    public static (IReadOnlyList<string> Lines, UiSpec NextSpec) ValidateAll(
        UiCatalog catalog,
        UiSpec? baseSpec,
        IEnumerable<string> rawLines)
    {
        var tree = new PatchTree(catalog, baseSpec);
        var accepted = new List<string>();
        foreach (var raw in rawLines)
        {
            var trimmed = raw.Trim();
            if (trimmed.Length == 0)
                continue;
            if (trimmed.Length > MaxLineLength)
                throw new InvalidUiStreamException("A patch exceeded the maximum line length.");
            accepted.Add(tree.Accept(trimmed));
        }

        if (accepted.Count == 0)
            throw new InvalidUiStreamException("At least one RFC 6902 patch operation is required.");

        tree.Complete();
        return (accepted, tree.BuildSpec());
    }

    public string Accept(string line)
    {
        if (++count > MaxPatches)
            throw new InvalidUiStreamException($"The response exceeded {MaxPatches} patches.");

        try
        {
            using var document = JsonDocument.Parse(line, new JsonDocumentOptions { MaxDepth = 24 });
            var patch = document.RootElement;
            CheckUniqueKeys(patch);
            if (patch.ValueKind != JsonValueKind.Object
                || !patch.TryGetProperty("op", out var opProp) || opProp.ValueKind != JsonValueKind.String
                || !patch.TryGetProperty("path", out var pathProp) || pathProp.ValueKind != JsonValueKind.String)
                throw new InvalidUiStreamException("Expected an RFC 6902 operation with string op and path.");

            var op = opProp.GetString()!;
            var path = pathProp.GetString()!;
            var propCount = patch.EnumerateObject().Count();

            if (op == "remove")
            {
                if (propCount != 2)
                    throw new InvalidUiStreamException("A remove operation must contain only op and path.");
                ApplyRemove(path);
                return JsonSerializer.Serialize(patch, UiJson.Options);
            }

            if (op is not ("add" or "replace") || propCount != 3 || !patch.TryGetProperty("value", out var value))
                throw new InvalidUiStreamException("Expected one RFC 6902 add or replace operation with op, path, and value.");

            ApplyUpsert(op, path, value);
            return JsonSerializer.Serialize(patch, UiJson.Options);
        }
        catch (JsonException)
        {
            throw new InvalidUiStreamException("A patch record was not valid JSON.");
        }
    }

    public void Complete()
    {
        if (root is null)
            throw new InvalidUiStreamException("The stream did not mount a root element.");
        VerifyReachability();
    }

    public UiSpec BuildSpec()
    {
        Complete();
        var cloned = elementJson.ToDictionary(
            pair => pair.Key,
            pair => pair.Value.Clone(),
            StringComparer.Ordinal);
        return new UiSpec(root!, cloned);
    }

    private void ApplyUpsert(string op, string path, JsonElement value)
    {
        if (path == "/root")
        {
            var expectedRootOp = root is null ? "add" : "replace";
            if (op != expectedRootOp || value.ValueKind != JsonValueKind.String
                || !elementJson.ContainsKey(value.GetString()!))
                throw new InvalidUiStreamException($"Patch #{count} (/root): use {expectedRootOp} /root with an already-declared element ID string (emit /root last).");
            root = value.GetString();
        }
        else
        {
            var id = ExtractElementId(path);
            var exists = elementJson.ContainsKey(id);
            var expectedOp = exists ? "replace" : "add";
            if (op != expectedOp)
                throw new InvalidUiStreamException("Add new elements and replace only existing elements.");

                var children = catalog.ValidateElement(value);
                var missingChild = children.FirstOrDefault(child => !elementJson.ContainsKey(child));
                if (missingChild is not null)
                    throw new InvalidUiStreamException($"Patch #{count} ({path}): child '{missingChild}' is not declared yet. Emit leaf elements before their parent containers.");

            elementJson[id] = value.Clone();
            elementChildren[id] = children;
        }

        CheckTopology();
    }

    private void ApplyRemove(string path)
    {
        if (path == "/root")
            throw new InvalidUiStreamException("The /root element cannot be removed.");

        var id = ExtractElementId(path);
        if (!elementJson.ContainsKey(id))
            throw new InvalidUiStreamException($"Cannot remove missing element {id}.");
        if (string.Equals(id, root, StringComparison.Ordinal))
            throw new InvalidUiStreamException("Cannot remove the mounted root element.");

        foreach (var (parentId, children) in elementChildren)
        {
            if (children.Contains(id, StringComparer.Ordinal))
                throw new InvalidUiStreamException($"Detach element {id} from parent {parentId} before removing it.");
        }

        elementJson.Remove(id);
        elementChildren.Remove(id);
        CheckTopology();
    }

    private void CheckTopology()
    {
        var parents = new Dictionary<string, string>(StringComparer.Ordinal);
        foreach (var (id, children) in elementChildren)
        {
            foreach (var child in children)
            {
                if (!elementChildren.ContainsKey(child))
                    throw new InvalidUiStreamException($"Element {id} references missing child {child}.");
                if (child == root || !parents.TryAdd(child, id))
                    throw new InvalidUiStreamException("The root cannot be a child and each child must have one parent.");
            }
        }

        foreach (var id in parents.Keys)
        {
            var current = id;
            for (var depth = 0; parents.TryGetValue(current, out var parent); depth++)
            {
                if (depth >= elementChildren.Count)
                    throw new InvalidUiStreamException("Element children form a cycle.");
                current = parent;
            }
        }
    }

    private void VerifyReachability()
    {
        var pending = new Stack<string>();
        pending.Push(root!);
        var visited = 0;
        while (pending.TryPop(out var id))
        {
            visited++;
            foreach (var child in elementChildren[id])
                pending.Push(child);
        }

        if (visited != elementChildren.Count)
            throw new InvalidUiStreamException("The completed UI contains elements outside the root tree.");
    }

    private static string ExtractElementId(string path)
    {
        if (!path.StartsWith(ElementPrefix, StringComparison.Ordinal) || !IsId(path[ElementPrefix.Length..]))
            throw new InvalidUiStreamException("Only /root and direct /elements/<id> paths are supported.");
        return path[ElementPrefix.Length..];
    }

    public static bool IsId(string id) =>
        id.Length is >= 1 and <= 64
        && id is not ("__proto__" or "constructor" or "prototype")
        && id.All(character => char.IsAsciiLetterOrDigit(character) || character is '-' or '_');

    private static void CheckUniqueKeys(JsonElement value)
    {
        if (value.ValueKind == JsonValueKind.Object)
        {
            var names = new HashSet<string>(StringComparer.Ordinal);
            foreach (var property in value.EnumerateObject())
            {
                if (!names.Add(property.Name))
                    throw new InvalidUiStreamException("Duplicate JSON object members are not supported.");
                CheckUniqueKeys(property.Value);
            }
        }
        else if (value.ValueKind == JsonValueKind.Array)
        {
            foreach (var item in value.EnumerateArray())
                CheckUniqueKeys(item);
        }
    }
}
