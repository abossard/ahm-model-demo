using System.Text.Json;
using System.Text.Json.Nodes;

namespace DecGenUiLab.Core.A2ui;

/// <summary>
/// Checks A2UI messages before the server accepts them: schema, version, catalog, data-model ownership and surface graph.
/// Errors name the failing field and say how to repair it. Paths point into the submitted array as /messages/{index}/...
/// </summary>
public static class A2uiProtocolValidator
{
    public const int MaxMessages = 128;
    public const int MaxRepairAttempts = 3;

    private static readonly Dictionary<string, string> AgentMessageDefinitions = new(StringComparer.Ordinal)
    {
        ["createSurface"] = "CreateSurfaceMessage",
        ["updateComponents"] = "UpdateComponentsMessage",
        ["updateDataModel"] = "UpdateDataModelMessage",
        ["deleteSurface"] = "DeleteSurfaceMessage",
        ["callRendererFunction"] = "CallRendererFunctionMessage",
        ["agentFunctionResponse"] = "AgentFunctionResponseMessage"
    };

    private static readonly string[] RendererKinds = ["action", "callAgentFunction", "rendererFunctionResponse", "error"];

    /// <summary>An empty result means the messages are accepted. The next surface comes from A2uiSurfaceReducer.</summary>
    public static IReadOnlyList<SubmitMessageError> ValidateAgentMessages(
        IReadOnlyList<JsonElement> messages,
        CommittedSurface? currentSurface,
        int repairAttempt = 0,
        A2uiSchemaRegistry? schemas = null)
    {
        var registry = schemas ?? A2uiSchemaRegistry.Shared;
        var errors = new List<SubmitMessageError>();
        if (messages.Count is 0 or > MaxMessages)
            errors.Add(new("A2UI_VALIDATION", "/messages", $"Submit between 1 and {MaxMessages} messages.", repairAttempt, repairAttempt < MaxRepairAttempts));

        for (var i = 0; i < Math.Min(messages.Count, MaxMessages); i++)
            errors.AddRange(CheckMessage(registry, messages[i], $"/messages/{i}", repairAttempt));

        return errors.Count > 0
            ? errors
            : A2uiSurfaceReducer.Apply(currentSurface, messages, new JsonObject(), repairAttempt: repairAttempt).Errors;
    }

    public static IReadOnlyList<SubmitMessageError> ValidateRendererMessage(
        JsonElement message,
        int repairAttempt = 0,
        A2uiSchemaRegistry? schemas = null)
    {
        SubmitMessageError Error(string path, string text) =>
            new("A2UI_VALIDATION", path.Length == 0 ? "/" : path, text, repairAttempt, repairAttempt < MaxRepairAttempts);

        if (message.ValueKind != JsonValueKind.Object)
            return [Error("", "A renderer message is an object.")];

        var errors = new List<SubmitMessageError>();
        if (VersionProblem(message) is { } version)
            errors.Add(Error("/version", version));

        var present = RendererKinds.Where(kind => message.TryGetProperty(kind, out _)).ToArray();
        errors.AddRange((schemas ?? A2uiSchemaRegistry.Shared).ValidateRendererMessage(message)
            .Where(issue => issue.InstancePath != "/version")
            // The schema is a oneOf. When one kind is present, the "missing" reports of the other kinds are noise.
            .Where(issue => present.Length != 1 || !(issue.InstancePath.Length == 0
                && RendererKinds.Where(kind => kind != present[0]).Any(kind => issue.Message.Contains($"\"{kind}\"", StringComparison.Ordinal))))
            .Select(issue => Error(issue.InstancePath, issue.Message)));
        return errors;
    }

    private static List<SubmitMessageError> CheckMessage(A2uiSchemaRegistry registry, JsonElement message, string at, int repairAttempt)
    {
        var errors = new List<SubmitMessageError>();
        string? surfaceId = null;

        void Error(string code, string path, string text) =>
            errors.Add(new SubmitMessageError(code, path, text, repairAttempt, repairAttempt < MaxRepairAttempts, surfaceId));

        if (message.ValueKind != JsonValueKind.Object)
        {
            Error("A2UI_VALIDATION", at, "A message is an object.");
            return errors;
        }

        var present = AgentMessageDefinitions.Keys.Where(kind => message.TryGetProperty(kind, out _)).ToArray();
        var kind = present.Length == 1 ? present[0] : null;
        var body = kind is null ? default : message.GetProperty(kind);
        if (body.ValueKind == JsonValueKind.Object && body.TryGetProperty("surfaceId", out var id) && id.ValueKind == JsonValueKind.String)
            surfaceId = id.GetString();

        var schemaValid = registry.ValidateAgentMessage(message).Count == 0;

        if (VersionProblem(message) is { } version)
            Error("A2UI_VALIDATION", at + "/version", version);

        if (kind is null)
            Error("A2UI_VALIDATION", at, present.Length == 0
                ? $"A message holds one of {string.Join(", ", AgentMessageDefinitions.Keys)}."
                : $"A message holds exactly one of {string.Join(", ", AgentMessageDefinitions.Keys)}, not {string.Join(" and ", present)}.");

        if (body.ValueKind == JsonValueKind.Object)
        {
            if (kind == "createSurface")
                CheckCatalogId(body, at, Error);
            if (kind is "createSurface" or "updateComponents" && body.TryGetProperty("components", out var components) && components.ValueKind == JsonValueKind.Array)
            {
                var index = 0;
                foreach (var component in components.EnumerateArray())
                    CheckComponent(registry, component, $"{at}/{kind}/components/{index++}", Error);
            }

            if (kind == "createSurface" && body.TryGetProperty("dataModel", out var inline) && inline.ValueKind == JsonValueKind.Object
                && (DataModelRootPolicy.FindDuplicateKey(inline, "/createSurface/dataModel")
                    ?? DataModelRootPolicy.CheckInitialModel(JsonSerializer.Deserialize<JsonObject>(inline))) is { } initial)
                Error(initial.Code, at + initial.Path, initial.Message);

            if (kind == "updateDataModel" && body.TryGetProperty("value", out var value))
            {
                var path = body.TryGetProperty("path", out var raw) && raw.ValueKind == JsonValueKind.String ? raw.GetString() : null;
                if ((DataModelRootPolicy.FindDuplicateKey(value, "/updateDataModel/value")
                        ?? DataModelRootPolicy.CheckUpdate(path, JsonSerializer.Deserialize<JsonNode>(value))) is { } write)
                    Error(write.Code, at + write.Path, write.Message);
            }
        }

        if (!schemaValid && kind is not null)
        {
            // Version, catalog and component problems were reported above with their own wording.
            foreach (var issue in registry.ValidateAgentMessageKind(AgentMessageDefinitions[kind], message).Where(issue =>
                         issue.InstancePath != "/version"
                         && issue.InstancePath != "/createSurface/catalogId"
                         && !issue.InstancePath.StartsWith($"/{kind}/components/", StringComparison.Ordinal)))
                Error("A2UI_VALIDATION", at + issue.InstancePath, issue.Message);
        }

        if (!schemaValid && errors.Count == 0)
            Error("A2UI_VALIDATION", at, "The message does not match the A2UI v1.0 message schema.");
        return errors;
    }

    private static void CheckCatalogId(JsonElement createSurface, string at, Action<string, string, string> error)
    {
        var path = at + "/createSurface/catalogId";
        if (!createSurface.TryGetProperty("catalogId", out var catalog))
            error("CATALOG_VALIDATION", path, $"catalogId is required. Use \"{A2uiSchemaRegistry.CatalogId}\".");
        else if (catalog.ValueKind != JsonValueKind.String || catalog.GetString() != A2uiSchemaRegistry.CatalogId)
            error("CATALOG_VALIDATION", path, $"catalogId must be \"{A2uiSchemaRegistry.CatalogId}\".");
    }

    private static void CheckComponent(A2uiSchemaRegistry registry, JsonElement component, string at, Action<string, string, string> error)
    {
        if (component.ValueKind != JsonValueKind.Object)
        {
            error("A2UI_VALIDATION", at, "A component is an object.");
            return;
        }

        if (!component.TryGetProperty("component", out var nameElement) || nameElement.ValueKind != JsonValueKind.String)
        {
            error("A2UI_VALIDATION", at + "/component", "component names a catalog component.");
            return;
        }

        var name = nameElement.GetString()!;
        if (name == "Surface")
        {
            error("CATALOG_VALIDATION", at + "/component", "'Surface' is reserved. The renderer creates it.");
            return;
        }

        if (!registry.ComponentNames.Contains(name))
        {
            error("CATALOG_VALIDATION", at + "/component",
                $"Unknown component '{name}'. The health builder catalog has: {string.Join(", ", registry.ComponentNames)}.");
            return;
        }

        if (component.TryGetProperty("@catalogId", out var catalog) && (catalog.ValueKind != JsonValueKind.String || catalog.GetString() != A2uiSchemaRegistry.CatalogId))
            error("CATALOG_VALIDATION", at + "/@catalogId", $"@catalogId must be \"{A2uiSchemaRegistry.CatalogId}\" or absent.");

        foreach (var issue in registry.ValidateComponent(name, component))
            error("A2UI_VALIDATION", at + issue.InstancePath, $"{name}: {issue.Message}");

        if (name is "ChoicePicker" or "TextField" or "CheckBox" or "Slider")
            CheckWritableInputValue(name, component, at, error);
    }

    private static void CheckWritableInputValue(string name, JsonElement component, string at, Action<string, string, string> error)
    {
        if (!component.TryGetProperty("value", out var value))
            return;
        if (value.ValueKind == JsonValueKind.Object
            && value.TryGetProperty("@path", out var pathElement)
            && pathElement.ValueKind == JsonValueKind.String)
        {
            var path = pathElement.GetString() ?? "";
            if (path.StartsWith("/draft/", StringComparison.Ordinal) || path.StartsWith("/ui/", StringComparison.Ordinal))
                return;
        }

        error("A2UI_VALIDATION", at + "/value",
            $"{name}.value must be a writable {{\"@path\":\"/draft/...\"}} binding so the user can interact with it; put initial values in updateDataModel.");
    }

    private static string? VersionProblem(JsonElement message) =>
        message.TryGetProperty("version", out var version) && version.ValueKind == JsonValueKind.String && version.GetString() == A2uiSchemaRegistry.ProtocolVersion
            ? null
            : $"version must be \"{A2uiSchemaRegistry.ProtocolVersion}\".";
}
