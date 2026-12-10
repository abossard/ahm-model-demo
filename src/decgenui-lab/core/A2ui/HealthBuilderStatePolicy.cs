using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;

namespace DecGenUiLab.Core.A2ui;

public enum RootOwnership { Unknown, ServerOwned, AgentOwned }

public sealed record DataModelViolation(string Code, string Path, string Message);

/// <summary>Who may write each root of the surface data model. The server derives its roots. The agent writes only /draft and /ui.</summary>
public static class DataModelRootPolicy
{
    public const string ReservedPathCode = "RESERVED_DATA_PATH";
    public const string InvalidPointerCode = "A2UI_VALIDATION";

    public static readonly IReadOnlyList<string> ServerOwnedRoots =
        [
            "model",
            "diff",
            "signals",
            "gaps",
            "readiness",
            "milestones",
            "resources",
            "stage",
            "intentHypotheses",
            "questionList",
            "planDocuments"
        ];

    public static readonly IReadOnlyList<string> AgentOwnedRoots = ["draft", "ui"];

    /// <summary>A whole-model pointer ("", "/" or null), a malformed pointer or an unlisted root is Unknown.</summary>
    public static RootOwnership Classify(string? pointer)
    {
        if (pointer is null || !DataModelPointer.TryParse(pointer, out var tokens) || tokens.Length == 0)
            return RootOwnership.Unknown;
        return ClassifyRoot(tokens[0]);
    }

    public static RootOwnership ClassifyRoot(string root) =>
        ServerOwnedRoots.Contains(root, StringComparer.Ordinal) ? RootOwnership.ServerOwned
        : AgentOwnedRoots.Contains(root, StringComparer.Ordinal) ? RootOwnership.AgentOwned
        : RootOwnership.Unknown;

    /// <summary>
    /// Check an updateDataModel write. The path is required and lies below /draft or /ui, so no update replaces the whole model.
    /// Neither the path nor any key of the value may be a prototype-pollution key.
    /// </summary>
    public static DataModelViolation? CheckUpdate(string? path, JsonNode? value)
    {
        if (path is null or "" or "/")
            return new(ReservedPathCode, "/updateDataModel/path", "An update needs a path below /draft or /ui. The whole data model is not writable.");

        if (!DataModelPointer.TryParse(path, out var tokens))
            return DataModelPointer.ReservedKey(path) is { } reserved
                ? new(ReservedPathCode, "/updateDataModel/path", ReservedKeyMessage(reserved))
                : new(InvalidPointerCode, "/updateDataModel/path", $"'{path}' is not a valid RFC 6901 JSON Pointer.");

        return ClassifyRoot(tokens[0]) switch
        {
            RootOwnership.AgentOwned when tokens.Length == 1 && value is not (null or JsonObject) =>
                new("A2UI_VALIDATION", "/updateDataModel/value", $"'/{tokens[0]}' holds an object."),
            RootOwnership.AgentOwned => CheckKeys(value, "/updateDataModel/value"),
            RootOwnership.ServerOwned => new(ReservedPathCode, "/updateDataModel/path",
                $"'/{tokens[0]}' is derived by the server. Write only below /draft or /ui."),
            _ => new(ReservedPathCode, "/updateDataModel/path",
                $"'/{tokens[0]}' is not a data-model root. Write only below /draft or /ui.")
        };
    }

    /// <summary>Check the inline model of createSurface.</summary>
    public static DataModelViolation? CheckInitialModel(JsonObject? dataModel) =>
        dataModel is null ? null : CheckRoots(dataModel, "/createSurface/dataModel");

    /// <summary>An object key of the value that no pointer may name, at any depth.</summary>
    private static DataModelViolation? CheckKeys(JsonNode? node, string path)
    {
        switch (node)
        {
            case JsonObject obj:
                foreach (var (key, child) in obj)
                {
                    var at = $"{path}/{DataModelPointer.Escape(key)}";
                    if (DataModelPointer.IsReservedKey(key))
                        return new(ReservedPathCode, at, ReservedKeyMessage(key));
                    if (CheckKeys(child, at) is { } nested)
                        return nested;
                }

                break;
            case JsonArray array:
                for (var i = 0; i < array.Count; i++)
                    if (CheckKeys(array[i], $"{path}/{i}") is { } nested)
                        return nested;
                break;
        }

        return null;
    }

    internal static string ReservedKeyMessage(string key) => $"'{key}' is a reserved key. Use another name.";

    private static DataModelViolation? CheckRoots(JsonObject model, string path)
    {
        foreach (var (key, root) in model)
        {
            var ownership = ClassifyRoot(key);
            if (ownership == RootOwnership.AgentOwned)
            {
                if (root is not (null or JsonObject))
                    return new("A2UI_VALIDATION", $"{path}/{DataModelPointer.Escape(key)}", $"'/{key}' holds an object.");
                if (CheckKeys(root, $"{path}/{DataModelPointer.Escape(key)}") is { } reserved)
                    return reserved;
                continue;
            }

            return new(ReservedPathCode, $"{path}/{DataModelPointer.Escape(key)}", ownership == RootOwnership.ServerOwned
                ? $"'/{key}' is derived by the server. Write only below /draft or /ui."
                : $"'/{key}' is not a data-model root. Write only below /draft or /ui.");
        }

        return null;
    }

    /// <summary>Duplicate keys of an object. JsonNode cannot hold them, so they are found on the parsed element before it converts.</summary>
    public static DataModelViolation? FindDuplicateKey(JsonElement element, string path)
    {
        switch (element.ValueKind)
        {
            case JsonValueKind.Object:
                var seen = new HashSet<string>(StringComparer.Ordinal);
                foreach (var property in element.EnumerateObject())
                {
                    var at = $"{path}/{DataModelPointer.Escape(property.Name)}";
                    if (!seen.Add(property.Name))
                        return new("A2UI_VALIDATION", at, $"The key '{property.Name}' appears more than once in this object.");
                    if (FindDuplicateKey(property.Value, at) is { } nested)
                        return nested;
                }

                break;
            case JsonValueKind.Array:
                var index = 0;
                foreach (var item in element.EnumerateArray())
                    if (FindDuplicateKey(item, $"{path}/{index++}") is { } nested)
                        return nested;
                break;
        }

        return null;
    }
}

/// <summary>RFC 6901 JSON Pointer operations. Every write returns a new object and never changes its input.</summary>
public static class DataModelPointer
{
    public static string Escape(string token) => token.Replace("~", "~0", StringComparison.Ordinal).Replace("/", "~1", StringComparison.Ordinal);

    private static readonly HashSet<string> ReservedKeys = new(StringComparer.Ordinal) { "__proto__", "constructor", "prototype" };

    /// <summary>A key a renderer may read as an object prototype member. No pointer may name it.</summary>
    public static bool IsReservedKey(string key) => ReservedKeys.Contains(key);

    /// <summary>The first reserved key among the segments of an absolute or relative pointer, or null.</summary>
    public static string? ReservedKey(string pointer)
    {
        foreach (var raw in (pointer.StartsWith('/') ? pointer[1..] : pointer).Split('/'))
            if (TryUnescape(raw, out var token) && IsReservedKey(token))
                return token;
        return null;
    }

    /// <summary>"" is the whole document. Any other pointer starts with "/". Only ~0 and ~1 may follow "~". A reserved key is no segment.</summary>
    public static bool TryParse(string pointer, out string[] tokens)
    {
        if (TryParseSyntax(pointer, out tokens) && !tokens.Any(IsReservedKey))
            return true;
        tokens = [];
        return false;
    }

    /// <summary>The RFC 6901 syntax of a pointer alone. Use it for pointers that are not data-model paths.</summary>
    public static bool TryParseSyntax(string pointer, out string[] tokens)
    {
        tokens = [];
        if (pointer.Length == 0)
            return true;
        if (pointer[0] != '/')
            return false;

        var parsed = new List<string>();
        foreach (var raw in pointer[1..].Split('/'))
        {
            if (!TryUnescape(raw, out var token))
                return false;
            parsed.Add(token);
        }

        tokens = [.. parsed];
        return true;
    }

    private static string Invalid(string pointer) => ReservedKey(pointer) is { } key
        ? DataModelRootPolicy.ReservedKeyMessage(key)
        : $"'{pointer}' is not a valid RFC 6901 JSON Pointer.";

    /// <summary>A component binding is an absolute pointer, or a relative path of escaped segments inside a template.</summary>
    public static bool IsValidBinding(string path) =>
        path.Length > 0 && (path[0] == '/' ? TryParse(path, out _) : TryParse("/" + path, out _));

    /// <summary>The node at the pointer, or null when it does not exist. A malformed pointer throws.</summary>
    public static JsonNode? Get(JsonNode? root, string pointer) =>
        !TryParse(pointer, out _) ? throw new ArgumentException(Invalid(pointer), nameof(pointer))
        : TryGet(root, pointer, out var value) ? value : null;

    /// <summary>A copy of root with the value set. A null value removes, as in A2UI v1.0. An unreachable pointer throws.</summary>
    public static JsonObject Set(JsonObject root, string pointer, JsonNode? value) =>
        TrySet(root, pointer, value, out var next, out var error) ? next : throw new ArgumentException(error, nameof(pointer));

    /// <summary>A copy of root without the key or element. An unreachable pointer throws.</summary>
    public static JsonObject Remove(JsonObject root, string pointer) =>
        TryRemove(root, pointer, out var next, out var error) ? next : throw new ArgumentException(error, nameof(pointer));

    public static bool TryGet(JsonNode? root, string pointer, out JsonNode? value)
    {
        value = root;
        if (!TryParse(pointer, out var tokens))
            return false;

        foreach (var token in tokens)
        {
            switch (value)
            {
                case JsonObject obj when obj.TryGetPropertyValue(token, out var child):
                    value = child;
                    break;
                case JsonArray array when TryIndex(token, out var index) && index < array.Count:
                    value = array[index];
                    break;
                default:
                    value = null;
                    return false;
            }
        }

        return true;
    }

    /// <summary>Set a value. A JSON null value removes the key or element, as A2UI v1.0 defines. Missing object keys on the way are created.</summary>
    public static bool TrySet(JsonObject root, string pointer, JsonNode? value, out JsonObject next, out string error)
    {
        next = root;
        if (value is null)
            return TryRemove(root, pointer, out next, out error);
        if (!TryParse(pointer, out var tokens))
            return Fail(Invalid(pointer), out error);
        if (tokens.Length == 0)
            return Fail("The root pointer cannot be set. Replace the whole object instead.", out error);

        var clone = (JsonObject)root.DeepClone();
        JsonNode current = clone;
        for (var i = 0; i < tokens.Length - 1; i++)
        {
            var step = Step(current, tokens[i], create: true);
            if (step is null)
                return Fail($"'{pointer}' does not lead through an object or array at '{tokens[i]}'.", out error);
            current = step;
        }

        var last = tokens[^1];
        switch (current)
        {
            case JsonObject obj:
                obj[last] = value.DeepClone();
                break;
            case JsonArray array when last == "-":
                array.Add(value.DeepClone());
                break;
            case JsonArray array when TryIndex(last, out var index) && index < array.Count:
                array[index] = value.DeepClone();
                break;
            case JsonArray array when TryIndex(last, out var index) && index == array.Count:
                array.Add(value.DeepClone());
                break;
            default:
                return Fail($"'{last}' is not a valid index of the array at '{pointer}'.", out error);
        }

        next = clone;
        error = "";
        return true;
    }

    /// <summary>Remove a key or element. A missing target is not an error.</summary>
    public static bool TryRemove(JsonObject root, string pointer, out JsonObject next, out string error)
    {
        next = root;
        if (!TryParse(pointer, out var tokens))
            return Fail(Invalid(pointer), out error);
        if (tokens.Length == 0)
            return Fail("The root pointer cannot be removed.", out error);

        var clone = (JsonObject)root.DeepClone();
        JsonNode? current = clone;
        for (var i = 0; i < tokens.Length - 1 && current is not null; i++)
            current = Step(current, tokens[i], create: false);

        switch (current)
        {
            case JsonObject obj:
                obj.Remove(tokens[^1]);
                break;
            case JsonArray array when TryIndex(tokens[^1], out var index):
                if (index < array.Count)
                    array.RemoveAt(index);
                break;
            case JsonArray:
                return Fail($"'{tokens[^1]}' is not a valid array index.", out error);
        }

        next = clone;
        error = "";
        return true;
    }

    private static JsonNode? Step(JsonNode node, string token, bool create)
    {
        switch (node)
        {
            case JsonObject obj:
                if (obj.TryGetPropertyValue(token, out var child) && child is not null)
                    return child is JsonObject or JsonArray ? child : null;
                if (!create)
                    return null;
                var made = new JsonObject();
                obj[token] = made;
                return made;
            case JsonArray array when TryIndex(token, out var index) && index < array.Count:
                return array[index] is JsonObject or JsonArray ? array[index] : null;
            default:
                return null;
        }
    }

    private static bool TryIndex(string token, out int index)
    {
        index = 0;
        return token.Length > 0 && token.All(char.IsAsciiDigit) && (token.Length == 1 || token[0] != '0')
            && int.TryParse(token, out index);
    }

    private static bool TryUnescape(string raw, out string token)
    {
        var builder = new StringBuilder(raw.Length);
        for (var i = 0; i < raw.Length; i++)
        {
            if (raw[i] != '~')
            {
                builder.Append(raw[i]);
                continue;
            }

            if (i + 1 >= raw.Length || raw[i + 1] is not ('0' or '1'))
            {
                token = "";
                return false;
            }

            builder.Append(raw[++i] == '0' ? '~' : '/');
        }

        token = builder.ToString();
        return true;
    }

    private static bool Fail(string message, out string error)
    {
        error = message;
        return false;
    }
}
