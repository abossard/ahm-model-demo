using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using Json.Schema;

namespace DecGenUiLab.Core.A2ui;

public sealed record SchemaIssue(string InstancePath, string Message, string SchemaPath = "");

/// <summary>
/// A list property of a component that holds child components. Component is the type its children must be, or null for any component.
/// Alias is a second name of the same list, kept for earlier surfaces. A component sets the property or its alias, never both.
/// A required slot is set by one of them.
/// </summary>
public sealed record ChildSlot(string Property, string? Component = null, string? Alias = null, bool Required = false)
{
    /// <summary>The property, then its alias.</summary>
    public IEnumerable<string> Names => Alias is null ? [Property] : [Property, Alias];

    /// <summary>
    /// How a component breaks this slot, or null when it does not. `set` holds the names of the slot that the component sets.
    /// It sets the property and its alias, or it sets none of a required list. At is the property that the problem points at, or null for the component.
    /// </summary>
    public (string? At, string Message)? Problem(IReadOnlyList<string> set) => set.Count switch
    {
        > 1 => (set[1], $"Both '{set[0]}' and its alias '{set[1]}' are set. Set '{Property}' only."),
        0 when Required => (null, $"'{Property}' is not set. Set '{Property}' to the {Component ?? "child"} components that it holds."),
        _ => null
    };
}

public enum CloudHealthShape { Entity, Relationship, SignalDefinition, Name }

/// <summary>
/// The vendored A2UI, builder and CloudHealth schemas, registered once under the URIs their $refs resolve to.
/// The A2UI message schemas keep their upstream text. Only the registry maps their relative targets.
/// This is the one disk read of the A2UI core: the vendored assets load once, then every check is a calculation.
/// </summary>
public sealed class A2uiSchemaRegistry
{
    public const string CatalogId = "https://decgenui-lab.local/a2ui/catalogs/health-builder/catalog.json";
    public const string ProtocolVersion = "1.0";

    private const string LabBase = "https://decgenui-lab.local/a2ui/";
    private const string UpstreamBase = "https://a2ui.org/specification/v1_0/";
    private const string ModelResourcesBase = LabBase + "model-resources.schema.json";

    private static readonly Lazy<A2uiSchemaRegistry> shared =
        new(() => Load(Path.Combine(AppContext.BaseDirectory, "a2ui")), LazyThreadSafetyMode.ExecutionAndPublication);

    private readonly BuildOptions build = new() { SchemaRegistry = new SchemaRegistry() };
    private readonly Dictionary<string, JsonSchema> targets = new(StringComparer.Ordinal);
    private readonly object gate = new();
    private readonly Dictionary<string, string[]> componentProperties;
    private readonly Dictionary<string, string> mutationTargets;
    private readonly string[] commonProperties;

    // The lists of child components that a component holds. A test keeps them equal to the ChildList properties of the catalog.
    private static readonly Dictionary<string, ChildSlot[]> ChildSlotsByComponent = new(StringComparer.Ordinal)
    {
        ["Column"] = [new("children")],
        ["Row"] = [new("children")],
        ["List"] = [new("children")],
        ["HealthGraphCanvas"] = [new("children", "HealthEntityNode", Alias: "nodes", Required: true), new("edges", "HealthRelationshipEdge")],
        ["HealthEntityNode"] = [new("children", "HealthSignalRow", Alias: "signals")]
    };

    private A2uiSchemaRegistry(string directory)
    {
        var common = Register(directory, "v1_0/common_types.json", UpstreamBase + "common_types.json");
        var agentToRenderer = Register(directory, "v1_0/agent_to_renderer.json", UpstreamBase + "agent_to_renderer.json");
        var rendererToAgent = Register(directory, "v1_0/renderer_to_agent.json", UpstreamBase + "renderer_to_agent.json");
        Register(directory, "v1_0/basic_catalog.json", UpstreamBase + "catalogs/basic/catalog.json");
        var healthCatalog = Register(directory, "health-builder-catalog.json", CatalogId);
        var modelResources = Register(directory, "model-resources.schema.json", ModelResourcesBase, baseUri: ModelResourcesBase);
        Register(directory, "health-builder-state.schema.json", LabBase + "health-builder-state.schema.json");
        Register(directory, "health-builder-agent-tools.schema.json", LabBase + "health-builder-agent-tools.schema.json");
        Register(directory, "health-builder-wire.schema.json", LabBase + "health-builder-wire.schema.json");

        // The upstream schemas name their targets by relative reference only.
        Alias(UpstreamBase + "catalog.json", healthCatalog);
        Alias(UpstreamBase + "catalogs/basic/common_types.json", common);
        Alias(LabBase + "catalogs/health-builder/common_types.json", common);
        Alias(LabBase + "v1_0/agent_to_renderer.json", agentToRenderer);
        Alias(LabBase + "v1_0/renderer_to_agent.json", rendererToAgent);
        CloudHealth = new CloudHealthChecker(build, modelResources);

        using var toolsDocument = JsonDocument.Parse(File.ReadAllText(Path.Combine(directory, "health-builder-agent-tools.schema.json")));
        mutationTargets = toolsDocument.RootElement.GetProperty("$defs").GetProperty("Mutation").GetProperty("discriminator")
            .GetProperty("mapping").EnumerateObject().ToDictionary(property => property.Name, property => property.Value.GetString()!, StringComparer.Ordinal);
        MutationNames = [.. mutationTargets.Keys];

        using var catalogDocument = JsonDocument.Parse(File.ReadAllText(Path.Combine(directory, "health-builder-catalog.json")));
        using var commonDocument = JsonDocument.Parse(File.ReadAllText(Path.Combine(directory, "v1_0", "common_types.json")));
        var documents = new Dictionary<string, JsonElement>(StringComparer.Ordinal)
        {
            ["health-builder-catalog.json"] = catalogDocument.RootElement,
            ["common_types.json"] = commonDocument.RootElement
        };
        componentProperties = catalogDocument.RootElement.GetProperty("components").EnumerateObject()
            .ToDictionary(component => component.Name, component => DeclaredProperties(component.Value, documents, "health-builder-catalog.json"), StringComparer.Ordinal);
        ComponentNames = [.. componentProperties.Keys];
        commonProperties = DeclaredProperties(commonDocument.RootElement.GetProperty("$defs").GetProperty("ComponentCommon"), documents, "common_types.json");
    }

    public static A2uiSchemaRegistry Shared => shared.Value;

    /// <summary>The CloudHealth shapes of the vendored model-resources schema.</summary>
    public CloudHealthChecker CloudHealth { get; private set; } = null!;

    public IReadOnlyList<string> ComponentNames { get; }

    public IReadOnlyList<string> MutationNames { get; }

    /// <summary>The list properties of a component that hold child components, in the order of the catalog, each with its alias and the type of its children. A component with none, and a name that no component has, give an empty list.</summary>
    public static IReadOnlyList<ChildSlot> ChildSlots(string componentName) =>
        ChildSlotsByComponent.TryGetValue(componentName, out var slots) ? slots : [];

    public static A2uiSchemaRegistry Load(string directory) => new(directory);

    public IReadOnlyList<SchemaIssue> ValidateAgentMessage(JsonElement message) =>
        Check(Target(UpstreamBase + "agent_to_renderer.json"), message);

    public IReadOnlyList<SchemaIssue> ValidateAgentMessageKind(string defName, JsonElement message) =>
        Check(Target(UpstreamBase + "agent_to_renderer.json#/$defs/" + defName), message);

    public IReadOnlyList<SchemaIssue> ValidateRendererMessage(JsonElement message) =>
        Check(Target(UpstreamBase + "renderer_to_agent.json"), message);

    /// <summary>The "type" discriminator picks one mutation schema, so a failure names the fields of that mutation only.</summary>
    public IReadOnlyList<SchemaIssue> ValidateMutation(JsonElement mutation)
    {
        if (mutation.ValueKind != JsonValueKind.Object || !mutation.TryGetProperty("type", out var type) || type.ValueKind != JsonValueKind.String)
            return [new SchemaIssue("/type", "A mutation is an object with a string 'type'.")];

        var name = type.GetString()!;
        if (!mutationTargets.TryGetValue(name, out var definition))
            return [new SchemaIssue("/type", $"Unknown mutation type '{name}'. Use one of: {string.Join(", ", MutationNames)}.")];

        var issues = Check(Target(LabBase + "health-builder-agent-tools.schema.json" + definition), mutation);
        return issues.Count == 0 ? issues : RefineSignalIssues(mutation, issues);
    }

    /// <summary>A value against one definition of the builder wire contract, such as TurnRequest or BuilderSessionSnapshot.</summary>
    public IReadOnlyList<SchemaIssue> ValidateWire(string defName, JsonElement value) =>
        Check(Target(LabBase + "health-builder-wire.schema.json#/$defs/" + defName), value);

    public IReadOnlyList<SchemaIssue> ValidateState(JsonElement state) =>
        Check(Target(LabBase + "health-builder-state.schema.json"), state);

    public IReadOnlyList<SchemaIssue> ValidateStateDefinition(string defName, JsonElement value) =>
        Check(Target(LabBase + "health-builder-state.schema.json#/$defs/" + defName), value);

    /// <summary>
    /// One component against its catalog definition, so a failure names the fields of that component only.
    /// The message schema rejects unknown properties with unevaluatedProperties. Here they are named with the allowed ones instead,
    /// because unevaluatedProperties also reports every property of a component that fails for another reason.
    /// A name that the catalog lacks is one issue that lists the components of the catalog.
    /// The catalog states that a list and its alias are not both set, and that a canvas sets one of them, with oneOf and not.
    /// A failure of those reads as "the subschema passed evaluation", and a branch that did not match reads as a missing property.
    /// The child slots state the same rule by name. Their issues replace those of oneOf and not at the root of the component,
    /// and the schema reads the component without the alias that it sets twice, so that the two lists are not also reported as the wrong type.
    /// </summary>
    public IReadOnlyList<SchemaIssue> ValidateComponent(string componentName, JsonElement component)
    {
        if (!componentProperties.TryGetValue(componentName, out var declared))
            return [new SchemaIssue("/component", $"Unknown component '{componentName}'. The health builder catalog has: {string.Join(", ", ComponentNames)}.")];

        var issues = new List<SchemaIssue>();
        var read = component;
        foreach (var slot in ChildSlots(componentName))
            if (slot.Problem([.. slot.Names.Where(name => component.TryGetProperty(name, out _))]) is { } problem)
            {
                issues.Add(new SchemaIssue(problem.At is null ? "" : "/" + problem.At, problem.Message));
                if (problem.At is { } alias)
                    read = Without(read, alias);
            }

        var root = CatalogId + "#/components/" + componentName;
        issues.AddRange(Check(ComponentTarget(componentName), read).Where(issue =>
            !issue.SchemaPath.StartsWith(root + "/oneOf/", StringComparison.Ordinal)
            && !issue.SchemaPath.StartsWith(root + "/not", StringComparison.Ordinal)
            && !(issue.SchemaPath == root && issue.Message.StartsWith("not:", StringComparison.Ordinal))));
        foreach (var property in component.EnumerateObject().Where(property => !declared.Contains(property.Name) && !commonProperties.Contains(property.Name)))
            issues.Add(new SchemaIssue("/" + property.Name, $"'{property.Name}' is not a property of {componentName}. Use: {string.Join(", ", declared.Concat(commonProperties))}."));
        return issues;
    }

    private static JsonElement Without(JsonElement component, string property)
    {
        var copy = JsonNode.Parse(component.GetRawText())!.AsObject();
        copy.Remove(property);
        return JsonSerializer.SerializeToElement(copy);
    }

    private JsonSchema ComponentTarget(string componentName) => Cached("component:" + componentName, () =>
        JsonSchema.FromText(
            "{\"allOf\":[{\"$ref\":\"" + UpstreamBase + "common_types.json#/$defs/ComponentCommon\"},"
            + "{\"$ref\":\"" + CatalogId + "#/components/" + componentName + "\"}]}",
            build));

    private JsonSchema Target(string reference) => Cached("ref:" + reference, () =>
        JsonSchema.FromText("{\"$ref\":\"" + reference + "\"}", build));

    private JsonSchema Cached(string key, Func<JsonSchema> create)
    {
        lock (gate)
        {
            if (!targets.TryGetValue(key, out var schema))
                targets[key] = schema = create();
            return schema;
        }
    }

    private JsonSchema Register(string directory, string file, string uri, string? baseUri = null) =>
        JsonSchema.FromText(DotNetRegex(File.ReadAllText(Path.Combine(directory, file))), build, new Uri(baseUri ?? uri));

    // .NET regular expressions lack the XID_Start and XID_Continue classes of the upstream identifier pattern.
    // The end anchor $ of .NET also matches before a final newline, so it becomes \z as in ECMAScript.
    // The text is translated in memory. The vendored files stay byte-identical to upstream.
    private static string DotNetRegex(string schemaText)
    {
        var node = JsonNode.Parse(schemaText
            .Replace(@"\\p{XID_Start}", @"\\p{L}\\p{Nl}", StringComparison.Ordinal)
            .Replace(@"\\p{XID_Continue}", @"\\p{L}\\p{Nl}\\p{Mn}\\p{Mc}\\p{Nd}\\p{Pc}", StringComparison.Ordinal));
        AnchorPatterns(node);
        return node!.ToJsonString();
    }

    private static void AnchorPatterns(JsonNode? node)
    {
        switch (node)
        {
            case JsonObject obj:
                foreach (var key in obj.Select(pair => pair.Key).ToArray())
                {
                    if (key == "pattern" && obj[key] is JsonValue value && value.TryGetValue<string>(out var pattern))
                        obj[key] = EndAnchored(pattern);
                    else if (key == "patternProperties" && obj[key] is JsonObject patterns)
                    {
                        foreach (var (name, schema) in patterns.ToArray())
                        {
                            patterns.Remove(name);
                            patterns[EndAnchored(name)] = schema;
                        }
                    }

                    AnchorPatterns(obj[key]);
                }

                break;
            case JsonArray array:
                foreach (var item in array)
                    AnchorPatterns(item);
                break;
        }
    }

    private static string EndAnchored(string pattern)
    {
        var builder = new StringBuilder(pattern.Length + 2);
        var inClass = false;
        for (var i = 0; i < pattern.Length; i++)
        {
            var character = pattern[i];
            if (character == '\\' && i + 1 < pattern.Length)
            {
                builder.Append(character).Append(pattern[++i]);
                continue;
            }

            inClass = character == '[' || (inClass && character != ']');
            builder.Append(character == '$' && !inClass ? @"\z" : character.ToString());
        }

        return builder.ToString();
    }

    private void Alias(string uri, JsonSchema document) => build.SchemaRegistry.Register(new Uri(uri), document);

    /// <summary>The property names a schema declares, with those of the schemas it names by $ref or allOf. The documents map file names to their roots.</summary>
    private static string[] DeclaredProperties(JsonElement schema, IReadOnlyDictionary<string, JsonElement> documents, string document, int depth = 0)
    {
        if (depth > 16)
            throw new InvalidOperationException("The $ref chain of a catalog component is too deep.");

        var names = new List<string>();
        if (schema.TryGetProperty("properties", out var properties))
            names.AddRange(properties.EnumerateObject().Select(property => property.Name));
        if (schema.TryGetProperty("allOf", out var parts))
            foreach (var part in parts.EnumerateArray())
                names.AddRange(DeclaredProperties(part, documents, document, depth + 1));
        if (schema.TryGetProperty("$ref", out var reference) && reference.GetString() is { } target)
        {
            var (targetDocument, resolved) = Resolve(target, documents, document);
            names.AddRange(DeclaredProperties(resolved, documents, targetDocument, depth + 1));
        }

        return [.. names.Distinct(StringComparer.Ordinal)];
    }

    /// <summary>A local "#/..." or file "name.json#/..." reference to the schema it names.</summary>
    private static (string Document, JsonElement Schema) Resolve(string reference, IReadOnlyDictionary<string, JsonElement> documents, string document)
    {
        var parts = reference.Split('#', 2);
        var targetDocument = parts[0].Length == 0 ? document : parts[0][(parts[0].LastIndexOf('/') + 1)..];
        if (!documents.TryGetValue(targetDocument, out var schema))
            throw new InvalidOperationException($"The reference '{reference}' names a document the registry does not hold.");
        if (parts.Length == 1)
            return (targetDocument, schema);
        if (!DataModelPointer.TryParseSyntax(parts[1], out var tokens))
            throw new InvalidOperationException($"The reference '{reference}' holds a malformed pointer.");

        foreach (var token in tokens)
        {
            if (!schema.TryGetProperty(token, out var next))
                throw new InvalidOperationException($"The reference '{reference}' names nothing.");
            schema = next;
        }

        return (targetDocument, schema);
    }

    private static readonly Dictionary<string, string> SignalDefinitions = new(StringComparer.Ordinal)
    {
        ["AzureResourceMetric"] = "MetricSignal",
        ["LogAnalyticsQuery"] = "LogSignal",
        ["PrometheusMetricsQuery"] = "PrometheusSignal",
        ["AzureResourceHealth"] = "ResourceHealthSignal"
    };

    /// <summary>
    /// HealthSignal is a oneOf. When a signal names its kind, only the schema of that kind matters.
    /// An unknown kind is one error that lists the kinds.
    /// </summary>
    private static IReadOnlyList<SchemaIssue> RefineSignalIssues(JsonElement mutation, IReadOnlyList<SchemaIssue> issues)
    {
        var refined = issues.ToList();
        foreach (var (path, signal) in FindSignals(mutation, ""))
        {
            var kind = signal.ValueKind == JsonValueKind.Object && signal.TryGetProperty("kind", out var raw) && raw.ValueKind == JsonValueKind.String ? raw.GetString() : null;
            bool Within(SchemaIssue issue) => issue.InstancePath == path || issue.InstancePath.StartsWith(path + "/", StringComparison.Ordinal);

            if (kind is null || !SignalDefinitions.TryGetValue(kind, out var definition))
            {
                if (refined.RemoveAll(Within) > 0)
                    refined.Add(new SchemaIssue(path + "/kind", $"A signal has a kind: {string.Join(", ", SignalDefinitions.Keys)}."));
                continue;
            }

            var others = SignalDefinitions.Values.Where(other => other != definition).ToArray();
            refined.RemoveAll(issue => Within(issue) && others.Any(other =>
                issue.SchemaPath.EndsWith("/$defs/" + other, StringComparison.Ordinal)
                || issue.SchemaPath.Contains("/$defs/" + other + "/", StringComparison.Ordinal)));
            refined.RemoveAll(issue => Within(issue) && issue.InstancePath == path + "/kind");
        }

        return refined;
    }

    private static IEnumerable<(string Path, JsonElement Signal)> FindSignals(JsonElement element, string path)
    {
        switch (element.ValueKind)
        {
            case JsonValueKind.Object:
                foreach (var property in element.EnumerateObject())
                {
                    if (property.Name == "signal")
                        yield return (path + "/signal", property.Value);
                    else if (property.Name == "signals" && property.Value.ValueKind == JsonValueKind.Array)
                    {
                        var index = 0;
                        foreach (var item in property.Value.EnumerateArray())
                            yield return ($"{path}/signals/{index++}", item);
                    }
                    else
                        foreach (var found in FindSignals(property.Value, $"{path}/{property.Name}"))
                            yield return found;
                }

                break;
            case JsonValueKind.Array:
                var position = 0;
                foreach (var item in element.EnumerateArray())
                    foreach (var found in FindSignals(item, $"{path}/{position++}"))
                        yield return found;
                break;
        }
    }

    // Keywords that only summarise the failure of a nested schema. The nested error carries the detail.
    private static readonly HashSet<string> SummaryKeywords = new(StringComparer.Ordinal)
    {
        "allOf", "anyOf", "oneOf", "properties", "items", "prefixItems", "additionalProperties", "unevaluatedProperties",
        "unevaluatedItems", "patternProperties", "propertyNames", "dependentSchemas", "if", "then", "else", "contains", "$ref"
    };

    internal static IReadOnlyList<SchemaIssue> Check(JsonSchema schema, JsonElement value)
    {
        var results = schema.Evaluate(value, new EvaluationOptions { OutputFormat = OutputFormat.List });
        if (results.IsValid)
            return [];

        var all = new List<(string Key, SchemaIssue Issue)>();
        foreach (var detail in results.Details ?? [])
            foreach (var error in detail.Errors ?? [])
            {
                var message = error.Key.Length == 0
                    ? "This property or item is not allowed here."
                    : $"{error.Key}: {error.Value}";
                all.Add((error.Key, new SchemaIssue(detail.InstanceLocation.ToString(), message, detail.SchemaLocation.ToString())));
            }

        var leaves = all.Where(item => !SummaryKeywords.Contains(item.Key)).Select(item => item.Issue).Distinct().ToArray();
        var issues = leaves.Length > 0 ? leaves : all.Select(item => item.Issue).Distinct().ToArray();
        return issues.Length > 0 ? issues : [new SchemaIssue("", "The value does not match the schema.")];
    }
}

/// <summary>
/// Checks CloudHealth properties against the $defs of a definition-only schema.
/// That schema has no root of its own, so each shape is a $ref to its base URI plus a $defs pointer.
/// </summary>
public sealed class CloudHealthChecker
{
    private readonly JsonSchema entity;
    private readonly JsonSchema relationship;
    private readonly JsonSchema signalDefinition;
    private readonly JsonSchema name;

    internal CloudHealthChecker(BuildOptions options, JsonSchema definitionOnly)
    {
        var baseUri = definitionOnly.BaseUri.OriginalString;
        JsonSchema Target(string definition) =>
            JsonSchema.FromText("{\"$ref\":\"" + baseUri + "#/$defs/" + definition + "\"}", options);

        entity = Target("entity");
        relationship = Target("relationship");
        signalDefinition = Target("signalDefinition");
        // A definition-only schema that holds no armName leaves names to the caller.
        name = definitionOnly.Root.Source.TryGetProperty("$defs", out var definitions) && definitions.TryGetProperty("armName", out _)
            ? Target("armName")
            : JsonSchema.True;
    }

    /// <summary>A checker over another definition-only schema. Its base URI names the document in the private registry.</summary>
    public static CloudHealthChecker For(JsonSchema definitionOnly)
    {
        var options = new BuildOptions { SchemaRegistry = new SchemaRegistry() };
        options.SchemaRegistry.Register(definitionOnly);
        return new CloudHealthChecker(options, definitionOnly);
    }

    public IReadOnlyList<SchemaIssue> Validate(CloudHealthShape shape, JsonElement value) => A2uiSchemaRegistry.Check(shape switch
    {
        CloudHealthShape.Entity => entity,
        CloudHealthShape.Relationship => relationship,
        CloudHealthShape.SignalDefinition => signalDefinition,
        _ => name
    }, value);
}
