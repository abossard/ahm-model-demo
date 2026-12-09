using System.Text.Json;
using System.Text.Json.Nodes;

namespace DecGenUiLab.Core.A2ui;

/// <summary>
/// Accepted A2UI messages to the next committed surface. Pure: no I/O and no clock.
/// The server roots of the data model come from the caller and always win. A batch is atomic.
/// </summary>
public static class A2uiSurfaceReducer
{
    private sealed class Working(string surfaceId, string catalogId, List<JsonObject> components, JsonObject dataModel)
    {
        public string SurfaceId { get; } = surfaceId;
        public string CatalogId { get; } = catalogId;
        public List<JsonObject> Components { get; } = components;
        public JsonObject DataModel { get; set; } = dataModel;

        /// <summary>The ids the batch sent. Only these may not end up unreachable.</summary>
        public HashSet<string> Submitted { get; } = new(StringComparer.Ordinal);
    }

    private sealed record Problem(string Code, string Path, string Message);

    private readonly record struct Edge(string Path, string Target, string? TemplatePath = null, string? Expected = null);

    private const int MaxSurfaceIdLength = 128;

    private static readonly string[] InputComponents = ["TextField", "CheckBox", "ChoicePicker", "Slider"];

    private const string GraphCanvas = "HealthGraphCanvas";
    private const string GraphNode = "HealthEntityNode";
    private const string GraphEdge = "HealthRelationshipEdge";

    // The names that every object has through its prototype. An entity with one of them breaks a renderer that keeps entities in a plain object.
    private static readonly HashSet<string> InheritedKeys = new(StringComparer.Ordinal)
    {
        "__proto__", "constructor", "prototype", "hasOwnProperty", "isPrototypeOf", "propertyIsEnumerable", "toLocaleString", "toString", "valueOf",
        "__defineGetter__", "__defineSetter__", "__lookupGetter__", "__lookupSetter__"
    };

    /// <param name="validatedMessages">Messages that passed the schema. Paths in errors point into this list as /messages/{index}.</param>
    /// <param name="serverDataRoots">Values for any of the server-owned roots. Roots it omits keep their value from the current surface.</param>
    /// <param name="nowUtc">The update time. The previous time is kept when omitted.</param>
    public static (CommittedSurface? Next, IReadOnlyList<SubmitMessageError> Errors) Apply(
        CommittedSurface? current,
        IReadOnlyList<JsonElement> validatedMessages,
        JsonObject serverDataRoots,
        DateTimeOffset? nowUtc = null,
        int repairAttempt = 0)
    {
        foreach (var key in serverDataRoots.Select(pair => pair.Key).Where(key => DataModelRootPolicy.ClassifyRoot(key) != RootOwnership.ServerOwned))
            throw new ArgumentException($"'{key}' is not a server-owned data-model root.", nameof(serverDataRoots));

        var problems = new List<Problem>();
        var working = current is null ? null : new Working(
            current.SurfaceId,
            current.CatalogId,
            [.. current.Components.Select(component => (JsonObject)component.DeepClone())],
            AgentRoots(current.DataModel));
        var created = false;

        for (var i = 0; i < validatedMessages.Count; i++)
        {
            var at = $"/messages/{i}";
            var message = validatedMessages[i];
            var before = problems.Count;

            if (message.TryGetProperty("createSurface", out var create))
            {
                if (working is not null)
                    problems.Add(new("A2UI_VALIDATION", $"{at}/createSurface/surfaceId",
                        $"Surface '{working.SurfaceId}' exists. Send deleteSurface before createSurface."));
                else if (create.GetProperty("surfaceId").GetString() is not { } surfaceId || surfaceId.EnumerateRunes().Count() is 0 or > MaxSurfaceIdLength)
                    problems.Add(new("A2UI_VALIDATION", $"{at}/createSurface/surfaceId", $"A surfaceId has 1 to {MaxSurfaceIdLength} characters."));
                else
                {
                    JsonElement? inline = create.TryGetProperty("dataModel", out var model) && model.ValueKind == JsonValueKind.Object ? model : null;
                    var violation = inline is { } initial ? DataModelRootPolicy.FindDuplicateKey(initial, "/createSurface/dataModel") : null;
                    var dataModel = violation is null && inline is { } json ? Node(json) as JsonObject : null;
                    violation ??= DataModelRootPolicy.CheckInitialModel(dataModel);
                    if (violation is not null)
                        problems.Add(new(violation.Code, at + violation.Path, violation.Message));
                    else
                    {
                        working = new Working(
                            surfaceId,
                            create.TryGetProperty("catalogId", out var catalog) ? catalog.GetString()! : A2uiSchemaRegistry.CatalogId,
                            [],
                            AgentRoots(dataModel));
                        created = true;
                        if (create.TryGetProperty("components", out var components))
                            AddComponents(working, components, $"{at}/createSurface/components", problems);
                    }
                }
            }
            else if (message.TryGetProperty("updateComponents", out var update))
            {
                if (Surface(working, update, at + "/updateComponents", problems))
                    AddComponents(working!, update.GetProperty("components"), at + "/updateComponents/components", problems);
            }
            else if (message.TryGetProperty("updateDataModel", out var data))
            {
                if (Surface(working, data, at + "/updateDataModel", problems))
                    WriteDataModel(working!, data, at, problems);
            }
            else if (message.TryGetProperty("deleteSurface", out var delete))
            {
                if (Surface(working, delete, at + "/deleteSurface", problems))
                    working = null;
            }
            else
                problems.Add(new("A2UI_VALIDATION", at, "The builder surface applies createSurface, updateComponents, updateDataModel and deleteSurface only."));

            if (problems.Count > before)
                break;
        }

        // The data model that the batch commits, with the server roots. The relationships of a graph are read from it.
        var dataModelNext = new JsonObject();
        if (problems.Count == 0 && working is not null)
        {
            Prune(working);
            foreach (var root in DataModelRootPolicy.AgentOwnedRoots)
                dataModelNext[root] = working.DataModel[root]?.DeepClone() ?? new JsonObject();
            foreach (var root in DataModelRootPolicy.ServerOwnedRoots)
                if (serverDataRoots.TryGetPropertyValue(root, out var server))
                    dataModelNext[root] = server?.DeepClone();
                else if (current?.DataModel.TryGetPropertyValue(root, out var kept) == true)
                    dataModelNext[root] = kept?.DeepClone();
            problems.AddRange(CheckGraph(working.Components, dataModelNext));
        }

        var errors = problems.Select(problem => new SubmitMessageError(
            problem.Code,
            problem.Path,
            problem.Message,
            repairAttempt,
            repairAttempt < A2uiProtocolValidator.MaxRepairAttempts,
            working?.SurfaceId ?? current?.SurfaceId)).ToArray();
        if (errors.Length > 0)
            return (current, errors);
        if (working is null)
            return (null, []);

        var next = new CommittedSurface(
            working.SurfaceId,
            working.CatalogId,
            created || current is null ? 0 : current.Revision + 1,
            [.. working.Components],
            dataModelNext,
            [Replay(working, dataModelNext)],
            nowUtc ?? current?.UpdatedAtUtc ?? DateTimeOffset.UnixEpoch);
        return (next, []);
    }

    private static JsonObject AgentRoots(JsonObject? dataModel)
    {
        var roots = new JsonObject();
        foreach (var root in DataModelRootPolicy.AgentOwnedRoots)
            roots[root] = dataModel?[root]?.DeepClone() ?? new JsonObject();
        return roots;
    }

    private static bool Surface(Working? working, JsonElement body, string at, List<Problem> problems)
    {
        var surfaceId = body.TryGetProperty("surfaceId", out var id) ? id.GetString() : null;
        if (working is null)
            problems.Add(new("A2UI_VALIDATION", at + "/surfaceId", $"Surface '{surfaceId}' does not exist. Send createSurface first."));
        else if (surfaceId != working.SurfaceId)
            problems.Add(new("A2UI_VALIDATION", at + "/surfaceId", $"Surface '{surfaceId}' is not the session surface '{working.SurfaceId}'."));
        else
            return true;
        return false;
    }

    private static void AddComponents(Working working, JsonElement components, string at, List<Problem> problems)
    {
        var seen = new HashSet<string>(StringComparer.Ordinal);
        var index = 0;
        foreach (var raw in components.EnumerateArray())
        {
            var location = $"{at}/{index++}";
            if (DataModelRootPolicy.FindDuplicateKey(raw, location) is { } duplicate)
            {
                problems.Add(new(duplicate.Code, duplicate.Path, duplicate.Message));
                continue;
            }

            var component = (JsonObject)Node(raw)!;
            var id = component["id"] is JsonValue value && value.TryGetValue<string>(out var text) ? text : "";
            if (id.Length == 0)
            {
                problems.Add(new("A2UI_VALIDATION", $"{location}/id", "A component id has at least one character."));
                continue;
            }

            if (!seen.Add(id))
            {
                problems.Add(new("GRAPH_INVALID", $"{location}/id", $"Component id '{id}' appears more than once in this message."));
                continue;
            }

            var existing = working.Components.FindIndex(item => item["id"]?.GetValue<string>() == id);
            if (existing >= 0)
                working.Components[existing] = component;
            else
                working.Components.Add(component);
            working.Submitted.Add(id);
        }
    }

    private static void WriteDataModel(Working working, JsonElement body, string at, List<Problem> problems)
    {
        var path = body.TryGetProperty("path", out var raw) ? raw.GetString() : null;
        var json = body.GetProperty("value");
        var violation = DataModelRootPolicy.FindDuplicateKey(json, "/updateDataModel/value");
        var value = violation is null ? Node(json) : null;
        violation ??= DataModelRootPolicy.CheckUpdate(path, value);
        if (violation is not null)
        {
            problems.Add(new(violation.Code, at + violation.Path, violation.Message));
            return;
        }

        DataModelPointer.TryParse(path!, out var tokens);
        if (tokens.Length == 1)
        {
            working.DataModel[tokens[0]] = value?.DeepClone() ?? new JsonObject();
            return;
        }

        if (DataModelPointer.TrySet(working.DataModel, path!, value, out var next, out var error))
            working.DataModel = next;
        else
            problems.Add(new("A2UI_VALIDATION", at + "/updateDataModel/path", error));
    }

    /// <summary>One createSurface message that rebuilds the committed surface, components and data model included.</summary>
    private static JsonObject Replay(Working working, JsonObject dataModel) => new()
    {
        ["version"] = A2uiSchemaRegistry.ProtocolVersion,
        ["createSurface"] = new JsonObject
        {
            ["surfaceId"] = working.SurfaceId,
            ["catalogId"] = working.CatalogId,
            ["components"] = new JsonArray([.. working.Components.Select(component => component.DeepClone())]),
            ["dataModel"] = dataModel.DeepClone()
        }
    };

    private static JsonNode? Node(JsonElement element) => JsonSerializer.Deserialize<JsonNode>(element);

    private static Dictionary<string, JsonObject> Index(IEnumerable<JsonObject> components)
    {
        var byId = new Dictionary<string, JsonObject>(StringComparer.Ordinal);
        foreach (var component in components)
            byId.TryAdd(component["id"]?.GetValue<string>() ?? "", component);
        return byId;
    }

    /// <summary>
    /// The components reachable from root, each with the data path its enclosing template gives it. A component outside every template has none.
    /// Broken references are skipped here. CheckGraph reports them.
    /// </summary>
    private static Dictionary<string, string[]?> Reachable(IReadOnlyDictionary<string, JsonObject> byId)
    {
        var scopes = new Dictionary<string, string[]?>(StringComparer.Ordinal);
        if (!byId.ContainsKey("root"))
            return scopes;

        scopes["root"] = null;
        var pending = new Queue<string>(["root"]);
        while (pending.TryDequeue(out var id))
            foreach (var edge in References(id, byId[id]))
                if (byId.ContainsKey(edge.Target) && !scopes.ContainsKey(edge.Target))
                {
                    scopes[edge.Target] = edge.TemplatePath is { } template ? TemplateScope(template, scopes[id]) : scopes[id];
                    pending.Enqueue(edge.Target);
                }

        return scopes;
    }

    /// <summary>The data path of the items of a template. A relative path continues the scope of the enclosing template.</summary>
    private static string[] TemplateScope(string path, string[]? enclosing)
    {
        if (path.StartsWith('/'))
            return DataModelPointer.TryParse(path, out var absolute) ? absolute : [];
        return DataModelPointer.TryParse("/" + path, out var relative) ? [.. enclosing ?? [], .. relative] : [];
    }

    /// <summary>
    /// A component that lost its parent leaves the surface, so a committed surface never holds a dead component.
    /// One that this batch sent again stays. CheckGraph reports it, because the batch sent a component that nothing uses.
    /// </summary>
    private static void Prune(Working working)
    {
        var reached = Reachable(Index(working.Components));
        if (reached.Count == 0)
            return;

        working.Components.RemoveAll(component =>
            component["id"]?.GetValue<string>() is { } id && !reached.ContainsKey(id) && !working.Submitted.Contains(id));
    }

    private static List<Problem> CheckGraph(IReadOnlyList<JsonObject> components, JsonObject data)
    {
        var problems = new List<Problem>();
        var byId = Index(components);

        if (!byId.ContainsKey("root"))
            problems.Add(new("GRAPH_INVALID", "/components", "The surface needs a component with the id 'root'."));

        var scopes = Reachable(byId);
        var parents = new Dictionary<string, string>(StringComparer.Ordinal);
        var edges = new Dictionary<string, List<string>>(StringComparer.Ordinal);
        foreach (var (id, component) in byId)
        {
            edges[id] = [];
            foreach (var (path, target, _, expected) in References(id, component))
            {
                if (target == "root")
                    problems.Add(new("GRAPH_INVALID", path, "'root' is the top of the surface. No component can hold it as a child."));
                else if (!byId.ContainsKey(target))
                    problems.Add(new("GRAPH_INVALID", path, $"The reference '{target}' names no component."));
                else if (expected is not null && TypeOf(byId[target]) != expected)
                    problems.Add(new("GRAPH_INVALID", path, $"'{target}' is a {TypeOf(byId[target])}. This list of {TypeOf(component)} '{id}' holds {expected} components."));
                else if (!parents.TryAdd(target, id))
                    problems.Add(new("GRAPH_INVALID", path, $"Component '{target}' has more than one parent: '{parents[target]}' and '{id}'."));
                else
                    edges[id].Add(target);
            }

            var at = $"/components/{DataModelPointer.Escape(id)}";
            ScanBindings(component, at, at, TypeOf(component), scopes.GetValueOrDefault(id), problems);
            if (byId.ContainsKey("root") && !scopes.ContainsKey(id))
                problems.Add(new("GRAPH_INVALID", at, $"Component '{id}' is not reachable from 'root'. Reference it from a parent or remove it."));
            problems.AddRange(CheckSlots(id, component));
            if (TypeOf(component) == GraphCanvas)
                problems.AddRange(CheckRelationships(id, component, byId, data));
        }

        var state = new Dictionary<string, int>(StringComparer.Ordinal);
        foreach (var id in edges.Keys)
            if (FindCycle(id, edges, state, []) is { } cycle)
            {
                problems.Add(new("GRAPH_INVALID", $"/components/{DataModelPointer.Escape(cycle[0])}", $"Components form a cycle: {string.Join(" > ", cycle)}."));
                break;
            }

        return problems;
    }

    private static string? TypeOf(JsonObject component) => component["component"]?.GetValue<string>();

    /// <summary>A component sets a child list by its property or by its alias, never by both, so that one list has one source. A required list is set by one of them.</summary>
    private static IEnumerable<Problem> CheckSlots(string id, JsonObject component)
    {
        var type = TypeOf(component) ?? "";
        var at = $"/components/{DataModelPointer.Escape(id)}";
        foreach (var slot in A2uiSchemaRegistry.ChildSlots(type))
            if (slot.Problem([.. slot.Names.Where(component.ContainsKey)]) is { } problem)
                yield return new("GRAPH_INVALID", problem.At is null ? at : $"{at}/{problem.At}", $"{type} '{id}': {problem.Message}");
    }

    /// <summary>
    /// The entities and the edges that the renderer draws from a canvas, read as the renderer reads them: the lists and the templates over the committed data,
    /// with the fields that a @path binds. An entity has a key that is not blank and that no object has through its prototype, and no two entities have one key.
    /// An edge joins two different entities of the canvas, and no cycle closes.
    /// </summary>
    private static IEnumerable<Problem> CheckRelationships(string canvasId, JsonObject canvas, IReadOnlyDictionary<string, JsonObject> byId, JsonObject data)
    {
        // A reference of the wrong type is reported by CheckGraph.
        var references = References(canvasId, canvas).Where(reference => byId.TryGetValue(reference.Target, out var target) && TypeOf(target) == reference.Expected).ToArray();
        var entities = new Dictionary<string, string>(StringComparer.Ordinal);
        foreach (var node in references.Where(reference => reference.Expected == GraphNode))
            foreach (var scope in Instances(node, data))
            {
                var component = byId[node.Target];
                var key = Name(component["entityId"], scope, data) ?? (node.TemplatePath is null ? node.Target : Pointer(scope));
                var at = $"/components/{DataModelPointer.Escape(node.Target)}" + (component["entityId"] is null ? "" : "/entityId");
                if (string.IsNullOrWhiteSpace(key) || InheritedKeys.Contains(key))
                    yield return new("GRAPH_INVALID", at, $"The entity key '{key}' of '{node.Target}'{ItemAt(scope, node)} is blank or the name of an object member. Give the entity another entityId.");
                else if (!entities.TryAdd(key, at))
                    yield return new("GRAPH_INVALID", at, $"The entity key '{key}' of '{node.Target}'{ItemAt(scope, node)} is the key of another entity at {entities[key]}. Give each entity its own entityId.");
            }

        var children = new Dictionary<string, List<string>>(StringComparer.Ordinal);
        var closing = new Dictionary<(string Source, string Target), string>();
        foreach (var edge in references.Where(reference => reference.Expected == GraphEdge))
            foreach (var scope in Instances(edge, data))
            {
                var at = $"/components/{DataModelPointer.Escape(edge.Target)}";
                var ends = new[] { "source", "target" }.Select(end => (End: end, Name: Name(byId[edge.Target][end], scope, data))).ToArray();
                foreach (var (end, name) in ends)
                    if (string.IsNullOrWhiteSpace(name))
                        yield return new("GRAPH_INVALID", $"{at}/{end}", $"The {end} of edge '{edge.Target}'{ItemAt(scope, edge)} is blank. Name an entity of '{canvasId}'.");
                    else if (!entities.ContainsKey(name))
                        yield return new("GRAPH_INVALID", $"{at}/{end}",
                            $"The {end} '{name}' of edge '{edge.Target}'{ItemAt(scope, edge)} is not an entity of '{canvasId}'. Use one of: {string.Join(", ", entities.Keys.Order(StringComparer.Ordinal).Take(20))}.");

                if (ends[0].Name is { } source && ends[1].Name is { } target && entities.ContainsKey(source) && entities.ContainsKey(target))
                {
                    if (source == target)
                    {
                        yield return new("GRAPH_INVALID", at, $"The edge '{edge.Target}'{ItemAt(scope, edge)} joins the entity '{source}' to itself. An edge joins two different entities.");
                        continue;
                    }

                    children.TryAdd(source, []);
                    children.TryAdd(target, []);
                    children[source].Add(target);
                    closing[(source, target)] = at;
                }
            }

        var state = new Dictionary<string, int>(StringComparer.Ordinal);
        foreach (var entity in children.Keys)
            if (FindCycle(entity, children, state, []) is { } cycle)
            {
                yield return new("GRAPH_INVALID", closing[(cycle[^2], cycle[^1])], $"The relationships of '{canvasId}' form a cycle: {string.Join(" > ", cycle)}.");
                yield break;
            }
    }

    /// <summary>The data path of each item that a reference makes. A reference to one component makes one item with no path, a template makes one for each item of its list.</summary>
    private static IEnumerable<string[]> Instances(Edge reference, JsonObject data)
    {
        if (reference.TemplatePath is not { } template)
        {
            yield return [];
            yield break;
        }

        var list = TemplateScope(template, null);
        if (DataModelPointer.TryGet(data, Pointer(list), out var items) && items is JsonArray array)
            for (var i = 0; i < array.Count; i++)
                yield return [.. list, i.ToString(System.Globalization.CultureInfo.InvariantCulture)];
    }

    /// <summary>A literal, or the value that a @path binding points to inside the item at scope, as text. A number is its digits. A path to nothing, a function call and any other value give null.</summary>
    private static string? Name(JsonNode? value, string[] scope, JsonObject data)
    {
        if (value is not JsonObject bound)
            return Text(value);
        if (bound["@path"] is not JsonValue path || !path.TryGetValue<string>(out var text) || !DataModelPointer.TryParse(text.StartsWith('/') ? text : "/" + text, out var tokens))
            return null;
        return DataModelPointer.TryGet(data, Pointer(text.StartsWith('/') ? tokens : [.. scope, .. tokens]), out var found) ? Text(found) : null;
    }

    private static string? Text(JsonNode? value) =>
        value is JsonValue literal
            ? literal.TryGetValue<string>(out var word) ? word : literal.GetValueKind() == JsonValueKind.Number ? literal.ToJsonString() : null
            : null;

    private static string Pointer(string[] tokens) => string.Concat(tokens.Select(token => "/" + DataModelPointer.Escape(token)));

    private static string ItemAt(string[] scope, Edge reference) => reference.TemplatePath is null ? "" : $" at {Pointer(scope)}";

    private static List<string>? FindCycle(string id, Dictionary<string, List<string>> edges, Dictionary<string, int> state, List<string> stack)
    {
        if (state.GetValueOrDefault(id) == 2)
            return null;
        if (state.GetValueOrDefault(id) == 1)
            return [.. stack[stack.IndexOf(id)..], id];

        state[id] = 1;
        stack.Add(id);
        foreach (var child in edges[id])
            if (FindCycle(child, edges, state, stack) is { } cycle)
                return cycle;
        stack.RemoveAt(stack.Count - 1);
        state[id] = 2;
        return null;
    }

    /// <summary>
    /// The child references of a component, with the path of each. The registry names the child lists of a component, each by a property and an alias.
    /// A component that sets both is reported by CheckSlots. The property wins here, so that the report names the conflict alone.
    /// Which other fields hold a reference depends on the component.
    /// </summary>
    private static IEnumerable<Edge> References(string id, JsonObject component)
    {
        var at = $"/components/{DataModelPointer.Escape(id)}";
        var type = TypeOf(component) ?? "";
        foreach (var slot in A2uiSchemaRegistry.ChildSlots(type))
        {
            var name = slot.Names.FirstOrDefault(candidate => component.ContainsKey(candidate)) ?? slot.Property;
            foreach (var reference in ChildList(at, name, component[name], slot.Component))
                yield return reference;
        }

        switch (type)
        {
            case "Card" or "Button":
                if (component["child"]?.GetValue<string>() is { } only)
                    yield return new($"{at}/child", only);
                break;
            case "Tabs":
                if (component["tabs"] is JsonArray tabs)
                    for (var i = 0; i < tabs.Count; i++)
                        if (tabs[i]?["child"]?.GetValue<string>() is { } tabChild)
                            yield return new($"{at}/tabs/{i}/child", tabChild);
                break;
            case "Modal":
                foreach (var field in new[] { "trigger", "content" })
                    if (component[field]?.GetValue<string>() is { } target)
                        yield return new($"{at}/{field}", target);
                break;
        }
    }

    /// <summary>The references of a ChildList: an array of ids, or a template over a data list. A typed slot names the component its children must be.</summary>
    private static IEnumerable<Edge> ChildList(string at, string slot, JsonNode? list, string? expected = null)
    {
        if (list is JsonArray ids)
        {
            for (var i = 0; i < ids.Count; i++)
                if (ids[i]?.GetValue<string>() is { } child)
                    yield return new($"{at}/{slot}/{i}", child, Expected: expected);
        }
        else if (list is JsonObject template && template["componentId"]?.GetValue<string>() is { } templateId)
            yield return new($"{at}/{slot}/componentId", templateId, template["path"]?.GetValue<string>() ?? "", expected);
    }

    /// <summary>
    /// Every @path and template path must be a valid pointer. Only the value of an input control is written. Any other binding is read only.
    /// </summary>
    /// <param name="componentAt">The path of the component. Only the exact property at componentAt/value of an input control is written.</param>
    /// <param name="scope">The data path of the template that instantiates the component, or null outside every template.</param>
    private static void ScanBindings(JsonNode? node, string at, string componentAt, string? component, string[]? scope, List<Problem> problems)
    {
        switch (node)
        {
            case JsonObject obj:
                foreach (var (key, value) in obj)
                {
                    var path = $"{at}/{DataModelPointer.Escape(key)}";
                    if (key == "@path" && value is JsonValue binding && binding.TryGetValue<string>(out var text))
                        CheckBinding(text, path, at == componentAt + "/value" && InputComponents.Contains(component), scope, problems);
                    else if (key == "path" && A2uiSchemaRegistry.ChildSlots(component ?? "").Any(slot => slot.Names.Any(name => at == $"{componentAt}/{name}")) && value is JsonValue template && template.TryGetValue<string>(out var templatePath))
                        CheckBinding(templatePath, path, false, scope, problems);
                    else
                        ScanBindings(value, path, componentAt, component, scope, problems);
                }

                break;
            case JsonArray array:
                for (var i = 0; i < array.Count; i++)
                    ScanBindings(array[i], $"{at}/{i}", componentAt, component, scope, problems);
                break;
        }
    }

    private static void CheckBinding(string text, string path, bool writable, string[]? scope, List<Problem> problems)
    {
        if (DataModelPointer.ReservedKey(text) is { } reserved)
            problems.Add(new(DataModelRootPolicy.ReservedPathCode, path, DataModelRootPolicy.ReservedKeyMessage(reserved)));
        else if (!DataModelPointer.IsValidBinding(text))
            problems.Add(new("GRAPH_INVALID", path, $"'{text}' is not a valid RFC 6901 JSON Pointer."));
        else if (writable && !WritesBelowAgentRoot(text, scope))
            problems.Add(new(DataModelRootPolicy.ReservedPathCode, path,
                $"An input control writes its value. '{text}' must be an absolute pointer below /draft or /ui, such as /draft/name, "
                + "or a relative path inside a template over a list below /draft or /ui."));
    }

    /// <summary>An absolute pointer, or the scope of the enclosing template for a relative path, lies strictly below /draft or /ui.</summary>
    private static bool WritesBelowAgentRoot(string text, string[]? scope)
    {
        static bool Below(string[] tokens) => tokens.Length >= 2 && DataModelRootPolicy.ClassifyRoot(tokens[0]) == RootOwnership.AgentOwned;
        if (text.StartsWith('/'))
            return DataModelPointer.TryParse(text, out var tokens) && Below(tokens);
        return scope is not null && Below(scope);
    }
}
