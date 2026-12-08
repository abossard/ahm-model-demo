using System.Runtime.CompilerServices;
using System.Text;
using System.Text.Json;
using Microsoft.Extensions.AI;

namespace DecGenUiLab;

internal sealed class InvalidUiStreamException(string message) : Exception(message);

internal sealed class UiStream(UiCatalog catalog, IChatClient chat)
{
    private const int MaxLineLength = 64 * 1024;

    public async IAsyncEnumerable<string> GenerateAsync(string prompt,
        [EnumeratorCancellation] CancellationToken cancellationToken)
    {
        ChatMessage[] messages = [new(ChatRole.System, catalog.SystemPrompt), new(ChatRole.User, prompt)];
        var tree = new PatchTree(catalog);
        var buffer = new StringBuilder();

        await foreach (var update in chat.GetStreamingResponseAsync(messages,
            new ChatOptions { MaxOutputTokens = 4_096 }, cancellationToken))
        {
            var text = update.Text;
            for (var start = 0; start < text.Length;)
            {
                var newline = text.IndexOf('\n', start);
                var end = newline < 0 ? text.Length : newline;
                if (end - start > MaxLineLength - buffer.Length)
                    throw new InvalidUiStreamException("A patch exceeded the maximum line length.");

                buffer.Append(text, start, end - start);
                if (newline < 0)
                    break;

                var line = buffer.ToString().Trim();
                buffer.Clear();
                if (line.Length > 0)
                    yield return tree.Accept(line);
                start = end + 1;
            }
        }

        var tail = buffer.ToString().Trim();
        if (tail.Length > 0)
            yield return tree.Accept(tail);

        tree.Complete();
    }

    private sealed class PatchTree(UiCatalog catalog)
    {
        private readonly Dictionary<string, string[]> elements = new(StringComparer.Ordinal);
        private string? root;
        private int count;

        public string Accept(string line)
        {
            if (++count > 96)
                throw new InvalidUiStreamException("The response exceeded 96 patches.");

            try
            {
                using var document = JsonDocument.Parse(line, new JsonDocumentOptions { MaxDepth = 24 });
                var patch = document.RootElement;
                CheckUniqueKeys(patch);
                if (patch.ValueKind != JsonValueKind.Object
                    || patch.EnumerateObject().Count() != 3
                    || !patch.TryGetProperty("op", out var op) || op.ValueKind != JsonValueKind.String
                    || !patch.TryGetProperty("path", out var path) || path.ValueKind != JsonValueKind.String
                    || !patch.TryGetProperty("value", out var value))
                    throw new InvalidUiStreamException("Expected one RFC 6902 operation with op, path, and value.");

                Apply(op.GetString()!, path.GetString()!, value);
                return JsonSerializer.Serialize(patch, UiJson.Options);
            }
            catch (JsonException)
            {
                throw new InvalidUiStreamException("A patch record was not valid JSON.");
            }
        }

        private void Apply(string op, string path, JsonElement value)
        {
            if (path == "/root")
            {
                if (op != "add" || root is not null || value.ValueKind != JsonValueKind.String
                    || !elements.ContainsKey(value.GetString()!))
                    throw new InvalidUiStreamException("Add /root once, referencing an existing element.");
                root = value.GetString();
            }
            else
            {
                const string prefix = "/elements/";
                if (!path.StartsWith(prefix, StringComparison.Ordinal) || !IsId(path[prefix.Length..]))
                    throw new InvalidUiStreamException("Only /root and direct /elements/<id> paths are supported.");

                var id = path[prefix.Length..];
                var expectedOp = elements.ContainsKey(id) ? "replace" : "add";
                if (op != expectedOp)
                    throw new InvalidUiStreamException("Add new elements and replace only existing elements.");

                var children = catalog.ValidateElement(value);
                if (children.Any(child => !elements.ContainsKey(child)))
                    throw new InvalidUiStreamException("An element references an undeclared child.");
                elements[id] = children;
            }

            CheckTopology();
        }

        private void CheckTopology()
        {
            var parents = new Dictionary<string, string>(StringComparer.Ordinal);
            foreach (var (id, children) in elements)
                foreach (var child in children)
                    if (child == root || !parents.TryAdd(child, id))
                        throw new InvalidUiStreamException("The root cannot be a child and each child must have one parent.");

            foreach (var id in parents.Keys)
            {
                var current = id;
                for (var depth = 0; parents.TryGetValue(current, out var parent); depth++)
                {
                    if (depth >= elements.Count)
                        throw new InvalidUiStreamException("Element children form a cycle.");
                    current = parent;
                }
            }
        }

        public void Complete()
        {
            if (root is null)
                throw new InvalidUiStreamException("The stream did not mount a root element.");

            var pending = new Stack<string>();
            pending.Push(root);
            var visited = 0;
            while (pending.TryPop(out var id))
            {
                visited++;
                foreach (var child in elements[id])
                    pending.Push(child);
            }

            if (visited != elements.Count)
                throw new InvalidUiStreamException("The completed UI contains elements outside the root tree.");
        }

        private static bool IsId(string id) =>
            id.Length is >= 1 and <= 64 && id is not ("__proto__" or "constructor" or "prototype")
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
}
