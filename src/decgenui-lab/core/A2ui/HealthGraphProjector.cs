using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;

namespace DecGenUiLab.Core.A2ui;

public static class HealthGraphProjector
{
    public static JsonElement ProjectIncrementalPatch(
        CommittedSurface? previousSurface,
        HealthBuilderState nextState,
        CompiledPreview nextPreview,
        PreviewModel? previousModel)
    {
        var previous = new Dictionary<string, JsonObject>(StringComparer.Ordinal);
        if (previousSurface is not null)
            foreach (var component in previousSurface.Components)
                previous.TryAdd(component["id"]?.GetValue<string>() ?? "", component);

        var desired = nextState.Stage == "intent" && nextState.Flows.Count == 0
            ? IntentSkeleton(nextState, previousModel)
            : ModeledGraph(nextState, nextPreview, previous, previousModel);
        var changed = desired.Where(component =>
            !previous.TryGetValue(component["id"]!.GetValue<string>(), out var old)
            || !JsonNode.DeepEquals(old, component)).ToArray();

        var message = new JsonObject
        {
            ["version"] = "1.0",
            ["updateComponents"] = new JsonObject
            {
                ["surfaceId"] = A2uiBuilderSessions.SurfaceId,
                ["components"] = new JsonArray([.. changed.Select(component => component.DeepClone())])
            }
        };
        return A2uiJson.ToElement(message);
    }

    public static IReadOnlyList<JsonElement> BindServerGraph(
        HealthBuilderState staged,
        CommittedSurface? baseSurface,
        IReadOnlyList<JsonElement> messages,
        CompiledPreview preview,
        PreviewModel? baseline)
    {
        const string graphId = "health-graph";
        var lists = new Dictionary<int, (string Kind, JsonObject Message, JsonObject Body, JsonArray Components)>();
        var outgoing = new Dictionary<string, HashSet<string>>(StringComparer.Ordinal);
        var incoming = new Dictionary<string, HashSet<string>>(StringComparer.Ordinal);
        var componentIds = new HashSet<string>(StringComparer.Ordinal);
        var referencesGraph = baseSurface?.Components.Any(component =>
            Text(component["id"]) == graphId) == true;

        for (var i = 0; i < messages.Count; i++)
        {
            if (messages[i].ValueKind != JsonValueKind.Object
                || JsonNode.Parse(messages[i].GetRawText()) is not JsonObject message)
                continue;

            var kind = message.ContainsKey("updateComponents") ? "updateComponents"
                : message.ContainsKey("createSurface") ? "createSurface"
                : null;
            if (kind is null || message[kind] is not JsonObject body || body["components"] is not JsonArray components)
                continue;

            lists[i] = (kind, message, body, components);
            foreach (var component in components.OfType<JsonObject>())
            {
                if (Text(component["id"]) is not { } id)
                    continue;

                componentIds.Add(id);
                var targets = GetOrAdd(outgoing, id);
                foreach (var target in ComponentReferences(component))
                {
                    targets.Add(target);
                    GetOrAdd(incoming, target).Add(id);
                }
                referencesGraph |= id == graphId || targets.Contains(graphId);
            }
        }

        if (!referencesGraph)
            return messages;

        var stripIds = new HashSet<string>(StringComparer.Ordinal);
        if (componentIds.Contains(graphId))
        {
            var remainingParents = incoming.ToDictionary(
                pair => pair.Key,
                pair => pair.Value.Count,
                StringComparer.Ordinal);
            var pending = new Queue<string>([graphId]);
            stripIds.Add(graphId);
            while (pending.TryDequeue(out var parent))
                if (outgoing.TryGetValue(parent, out var targets))
                    foreach (var target in targets.Where(componentIds.Contains))
                        if (!stripIds.Contains(target) && --remainingParents[target] == 0)
                        {
                            stripIds.Add(target);
                            pending.Enqueue(target);
                        }
        }

        var effective = new List<JsonElement>(messages.Count + 1);
        for (var i = 0; i < messages.Count; i++)
        {
            if (!lists.TryGetValue(i, out var list)
                || stripIds.Count == 0
                || !list.Components.Any(item => ComponentId(item) is { } id && stripIds.Contains(id)))
            {
                effective.Add(messages[i]);
                continue;
            }

            var components = new JsonArray([.. list.Components
                .Where(item => ComponentId(item) is not { } id || !stripIds.Contains(id))
                .Select(item => item!.DeepClone())]);
            if (components.Count > 0)
            {
                list.Body["components"] = components;
                effective.Add(A2uiJson.ToElement(list.Message));
            }
            else if (list.Kind == "createSurface")
            {
                list.Body.Remove("components");
                effective.Add(A2uiJson.ToElement(list.Message));
            }
        }

        var patch = ProjectIncrementalPatch(baseSurface, staged, preview, baseline);
        if (patch.GetProperty("updateComponents").GetProperty("components").GetArrayLength() > 0)
            effective.Add(patch);
        return effective;

        static HashSet<string> GetOrAdd(Dictionary<string, HashSet<string>> index, string key)
        {
            if (!index.TryGetValue(key, out var values))
                index[key] = values = new(StringComparer.Ordinal);
            return values;
        }

        static IEnumerable<string> ComponentReferences(JsonObject component)
        {
            foreach (var property in new[] { "children", "nodes", "edges", "signals", "child", "trigger", "content" })
                foreach (var reference in References(component[property]))
                    yield return reference;
            if (component["tabs"] is JsonArray tabs)
                foreach (var tab in tabs.OfType<JsonObject>())
                    foreach (var reference in References(tab["child"]))
                        yield return reference;
        }

        static IEnumerable<string> References(JsonNode? node)
        {
            switch (node)
            {
                case JsonValue value when value.TryGetValue<string>(out var id):
                    yield return id;
                    break;
                case JsonArray items:
                    foreach (var item in items.SelectMany(References))
                        yield return item;
                    break;
                case JsonObject template:
                    foreach (var reference in References(template["componentId"]))
                        yield return reference;
                    break;
            }
        }

        static string? ComponentId(JsonNode? node) => node is JsonObject component ? Text(component["id"]) : null;

        static string? Text(JsonNode? node) =>
            node is JsonValue value && value.TryGetValue<string>(out var text) ? text : null;
    }

    private static IReadOnlyList<JsonObject> IntentSkeleton(
        HealthBuilderState state,
        PreviewModel? previousModel)
    {
        var components = new List<JsonObject>();
        var nodeIds = new List<string> { "hg-entity-root" };
        var edgeIds = new List<string>();

        var root = Entity(
            "hg-entity-root",
            state.ModelName,
            state.ModelName,
            "Unknown",
            "root",
            badge: EntityBadge(
                previousModel,
                previewName: state.ModelName,
                properties: null,
                skeleton: true));
        components.Add(root);

        foreach (var resource in state.AvailableResources)
        {
            var nodeId = SkeletonResourceNodeId(resource.Id);
            var edgeId = "hg-edge-res-" + Slug(resource.Id);
            nodeIds.Add(nodeId);
            edgeIds.Add(edgeId);
            components.Add(Entity(
                nodeId,
                resource.Id,
                resource.Name,
                MapAvailabilityToHealth(resource.AvailabilityState),
                IconForType(resource.Type),
                badge: "added"));
            components.Add(new JsonObject
            {
                ["id"] = edgeId,
                ["component"] = "HealthRelationshipEdge",
                ["source"] = state.ModelName,
                ["target"] = resource.Id,
                ["badge"] = "added"
            });
        }

        components.Insert(0, Canvas(nodeIds, edgeIds));
        return components;
    }

    private static IReadOnlyList<JsonObject> ModeledGraph(
        HealthBuilderState state,
        CompiledPreview preview,
        IReadOnlyDictionary<string, JsonObject> previous,
        PreviewModel? previousModel)
    {
        var components = new List<JsonObject>();
        var entities = preview.Model.Entities.ToDictionary(entity => entity.Name, StringComparer.Ordinal);
        var relationships = preview.Model.Relationships.ToDictionary(relationship => relationship.Name, StringComparer.Ordinal);
        var topology = preview.Topology ?? HealthModelCompiler.BuildTopologyIndex(state);
        var nodeIds = new List<string>();
        var edgeIds = new List<string>();

        void AddEntity(JsonObject component)
        {
            nodeIds.Add(component["id"]!.GetValue<string>());
            components.Add(component);
        }

        void AddEdge(string id, PreviewRelationship relationship, string? label)
        {
            edgeIds.Add(id);
            var edge = new JsonObject
            {
                ["id"] = id,
                ["component"] = "HealthRelationshipEdge",
                ["source"] = relationship.Properties["parentEntityName"]?.DeepClone(),
                ["target"] = relationship.Properties["childEntityName"]?.DeepClone()
            };
            if (!string.IsNullOrWhiteSpace(label))
                edge["label"] = label;
            var badge = RelationshipBadge(relationship, previousModel);
            if (badge is not null)
                edge["badge"] = badge;
            components.Add(edge);
        }

        if (entities.TryGetValue(topology.RootEntityName, out var rootEntity))
        {
            var rootId = "hg-entity-root";
            var root = EntityFromPreview(rootId, rootEntity, "Unknown", "root");
            SetBadge(root, EntityBadge(previousModel, rootEntity));
            AddEntity(root);
        }

        foreach (var flow in state.Flows)
        {
            if (!topology.FlowEntities.TryGetValue(flow.Id, out var flowEntityName)
                || !entities.TryGetValue(flowEntityName, out var flowEntity))
                continue;

            var flowComponentId = $"hg-entity-flow-{flow.Id}";
            var flowNode = EntityFromPreview(flowComponentId, flowEntity, "Unknown", "flow");
            SetBadge(flowNode, EntityBadge(previousModel, flowEntity));
            AddEntity(flowNode);

            if (topology.LinkNames.TryGetValue(flowEntityName, out var rootFlowLink)
                && relationships.TryGetValue(rootFlowLink, out var rootFlowRelationship))
                AddEdge($"hg-edge-flow-{flow.Id}", rootFlowRelationship, flow.Name);

            foreach (var component in flow.Components)
            {
                if (!topology.ComponentEntities.TryGetValue((flow.Id, component.Id), out var componentEntityName)
                    || !entities.TryGetValue(componentEntityName, out var componentEntity))
                    continue;

                var componentNodeId = $"hg-entity-comp-{flow.Id}-{component.Id}";
                var signalOwner = new Dictionary<string, string>(StringComparer.Ordinal);
                foreach (var binding in component.ResourceBindings)
                    if (topology.BindingEntities.TryGetValue((flow.Id, component.Id, binding.Id), out var bindingEntityName))
                        signalOwner[binding.ResourceId] = bindingEntityName;
                var signalRows = component.Signals
                    .Select(signal =>
                    {
                        var rowId = $"hg-sig-{component.Id}-{signal.Id}";
                        return SignalRow(rowId, signal, preview, SignalOwner(signal, componentEntityName, signalOwner));
                    })
                    .ToArray();
                var componentSignals = signalRows.Select(row => row["id"]!.GetValue<string>()).ToArray();
                var componentNode = EntityFromPreview(
                    componentNodeId,
                    componentEntity,
                    "Unknown",
                    ComponentIcon(state, component),
                    componentSignals);
                SetBadge(componentNode,
                    EntityBadge(previousModel, componentEntity)
                    ?? (previousModel is not null && SignalRowsChanged(signalRows, previous) ? "changed" : null));
                AddEntity(componentNode);
                components.AddRange(signalRows);

                if (topology.LinkNames.TryGetValue(componentEntityName, out var flowComponentLink)
                    && relationships.TryGetValue(flowComponentLink, out var flowComponentRelationship))
                    AddEdge($"hg-edge-comp-{flow.Id}-{component.Id}", flowComponentRelationship, component.Name);

                foreach (var binding in component.ResourceBindings)
                {
                    if (!topology.BindingEntities.TryGetValue((flow.Id, component.Id, binding.Id), out var resourceEntityName)
                        || !entities.TryGetValue(resourceEntityName, out var resourceEntity))
                        continue;
                    var resource = state.AvailableResources.FirstOrDefault(item => ArmResourceIds.Same(item.Id, binding.ResourceId));
                    var resourceNodeId = $"hg-entity-res-{flow.Id}-{component.Id}-{binding.Id}";
                    var resourceNode = EntityFromPreview(
                        resourceNodeId,
                        resourceEntity,
                        resource is null ? "Unknown" : MapAvailabilityToHealth(resource.AvailabilityState),
                        resource is null ? "cube" : IconForType(resource.Type));
                    SetBadge(resourceNode, EntityBadge(previousModel, resourceEntity));
                    AddEntity(resourceNode);

                    if (topology.LinkNames.TryGetValue(resourceEntityName, out var componentResourceLink)
                        && relationships.TryGetValue(componentResourceLink, out var componentResourceRelationship))
                        AddEdge(
                            $"hg-edge-res-{flow.Id}-{component.Id}-{binding.Id}",
                            componentResourceRelationship,
                            resource?.Name ?? binding.ResourceId);
                }
            }
        }

        components.Insert(0, Canvas(nodeIds, edgeIds));
        return components;
    }

    private static JsonObject Canvas(IReadOnlyList<string> nodeIds, IReadOnlyList<string> edgeIds) => new()
    {
        ["id"] = "health-graph",
        ["component"] = "HealthGraphCanvas",
        ["children"] = Strings(nodeIds),
        ["edges"] = Strings(edgeIds),
        ["selectAction"] = new JsonObject
        {
            ["event"] = new JsonObject
            {
                ["name"] = "inspect_entity",
                ["context"] = new JsonObject()
            }
        }
    };

    private static JsonObject Entity(
        string id,
        string entityId,
        string label,
        string state,
        string icon,
        string? impact = null,
        JsonNode? position = null,
        IReadOnlyList<string>? children = null,
        string? badge = null)
    {
        var node = new JsonObject
        {
            ["id"] = id,
            ["component"] = "HealthEntityNode",
            ["entityId"] = entityId,
            ["label"] = label,
            ["state"] = state,
            ["icon"] = icon
        };
        if (!string.IsNullOrWhiteSpace(impact))
            node["impact"] = impact;
        if (position is not null)
            node["position"] = position.DeepClone();
        if (children is { Count: > 0 })
            node["children"] = Strings(children);
        if (badge is not null)
            node["badge"] = badge;
        return node;
    }

    private static JsonObject EntityFromPreview(
        string id,
        PreviewEntity entity,
        string state,
        string icon,
        IReadOnlyList<string>? children = null) =>
        Entity(
            id,
            entity.Name,
            entity.Properties["displayName"]?.GetValue<string>() ?? entity.Name,
            state,
            icon,
            entity.Properties["impact"]?.GetValue<string>(),
            entity.Properties["canvasPosition"],
            children);

    private static JsonObject SignalRow(
        string id,
        HealthSignalSpec signal,
        CompiledPreview preview,
        string preferredEntity)
    {
        var verification = preview.Diff.Verification.FirstOrDefault(item =>
            item.Signal == signal.Name && item.Entity == preferredEntity)
            ?? preview.Diff.Verification.FirstOrDefault(item => item.Signal == signal.Name);
        var status = verification?.Status ?? "not_run";
        var row = new JsonObject
        {
            ["id"] = id,
            ["component"] = "HealthSignalRow",
            ["label"] = signal.Name,
            ["signalKind"] = SignalKind(signal),
            ["verification"] = status,
            ["state"] = SignalState(signal, verification)
        };
        if (verification?.Status == "verified"
            && verification.Value is JsonValue value
            && (TryNumber(value, out _) || value.TryGetValue<string>(out _)))
            row["value"] = verification.Value.DeepClone();
        if (verification?.Status == "verified" && SignalUnit(signal) is { } unit)
            row["unit"] = unit;
        return row;
    }

    private static string SignalOwner(
        HealthSignalSpec signal,
        string componentEntity,
        IReadOnlyDictionary<string, string> resourceOwners) =>
        signal switch
        {
            MetricSignalSpec metric => resourceOwners.GetValueOrDefault(metric.ResourceId, componentEntity),
            ResourceHealthSignalSpec health => resourceOwners.GetValueOrDefault(health.ResourceId, componentEntity),
            _ => componentEntity
        };

    private static string SignalKind(HealthSignalSpec signal) => signal switch
    {
        MetricSignalSpec => "AzureResourceMetric",
        LogSignalSpec => "LogAnalyticsQuery",
        PrometheusSignalSpec => "PrometheusMetricsQuery",
        ResourceHealthSignalSpec => "AzureResourceHealth",
        _ => "AzureResourceMetric"
    };

    private static string? SignalUnit(HealthSignalSpec signal) => signal switch
    {
        MetricSignalSpec metric => metric.Definition.DataUnit,
        LogSignalSpec log => log.DataUnit,
        PrometheusSignalSpec prometheus => prometheus.DataUnit,
        _ => null
    };

    private static string SignalState(HealthSignalSpec signal, SignalVerification? verification)
    {
        if (verification?.Status != "verified" || verification.Value is null)
            return "Unknown";
        if (verification.Value is JsonValue value && value.TryGetValue<string>(out var text))
            return MapAvailabilityToHealth(text);
        if (verification.Value is JsonValue number && TryNumber(number, out var observed))
            return ThresholdState(signal, observed);
        return "Unknown";
    }

    private static bool TryNumber(JsonValue value, out double number)
    {
        if (value.TryGetValue<double>(out number))
            return true;
        if (value.TryGetValue<float>(out var single))
        {
            number = single;
            return true;
        }
        if (value.TryGetValue<decimal>(out var decimalValue))
        {
            number = (double)decimalValue;
            return true;
        }
        if (value.TryGetValue<long>(out var integer))
        {
            number = integer;
            return true;
        }
        if (value.TryGetValue<int>(out var intValue))
        {
            number = intValue;
            return true;
        }
        number = 0;
        return false;
    }

    private static string ThresholdState(HealthSignalSpec signal, double value)
    {
        var rules = signal switch
        {
            MetricSignalSpec metric => metric.EvaluationRules,
            LogSignalSpec log => log.EvaluationRules,
            PrometheusSignalSpec prometheus => prometheus.EvaluationRules,
            _ => null
        };
        if (rules is null)
            return "Unknown";
        if (Matches(rules.UnhealthyRule, value) == true)
            return "Unhealthy";
        if (Matches(rules.DegradedRule, value) == true)
            return "Degraded";
        return rules.UnhealthyRule.Operator == "Dynamic" ? "Unknown" : "Healthy";
    }

    private static bool? Matches(EvaluationRule? rule, double value)
    {
        if (rule?.Threshold is not { } threshold)
            return null;
        return rule.Operator switch
        {
            "Equal" => value == threshold,
            "GreaterThan" => value > threshold,
            "GreaterThanOrEqual" => value >= threshold,
            "LessThan" => value < threshold,
            "LessThanOrEqual" => value <= threshold,
            "NotEqual" => value != threshold,
            _ => null
        };
    }

    private static string? EntityBadge(
        PreviewModel? previousModel,
        PreviewEntity entity) =>
        EntityBadge(previousModel, entity.Name, entity.Properties, false);

    private static string? EntityBadge(
        PreviewModel? previousModel,
        string previewName,
        JsonObject? properties,
        bool skeleton)
    {
        if (previousModel is null)
            return skeleton ? "added" : null;
        var old = previousModel.Entities.FirstOrDefault(entity => entity.Name == previewName);
        if (old is null)
            return "added";
        if (properties is not null && !JsonNode.DeepEquals(old.Properties, properties))
            return "changed";
        return null;
    }

    private static string? RelationshipBadge(PreviewRelationship relationship, PreviewModel? previousModel)
    {
        if (previousModel is null)
            return null;
        var old = previousModel.Relationships.FirstOrDefault(item => item.Name == relationship.Name);
        return old is null ? "added" : JsonNode.DeepEquals(old.Properties, relationship.Properties) ? null : "changed";
    }

    private static void SetBadge(JsonObject component, string? badge)
    {
        if (badge is not null)
            component["badge"] = badge;
    }

    private static bool SignalRowsChanged(
        IReadOnlyList<JsonObject> desired,
        IReadOnlyDictionary<string, JsonObject> previous) =>
        desired.Any(row =>
            !previous.TryGetValue(row["id"]!.GetValue<string>(), out var old)
            || !JsonNode.DeepEquals(old, row));

    private static string ComponentIcon(HealthBuilderState state, HealthComponent component)
    {
        var resourceId = component.ResourceBindings.FirstOrDefault()?.ResourceId;
        return state.AvailableResources.FirstOrDefault(item => ArmResourceIds.Same(item.Id, resourceId ?? "")) is { } resource
            ? IconForType(resource.Type)
            : "app";
    }

    public static string MapAvailabilityToHealth(string availabilityState) => availabilityState switch
    {
        "Available" => "Healthy",
        "Healthy" => "Healthy",
        "Degraded" => "Degraded",
        "Unavailable" => "Unhealthy",
        "Unhealthy" => "Unhealthy",
        _ => "Unknown"
    };

    public static string IconForType(string resourceType)
    {
        var type = resourceType.ToLowerInvariant();
        if (type.Contains("keyvault", StringComparison.Ordinal))
            return "shield";
        if (type.Contains("redis", StringComparison.Ordinal) || type.Contains("/cache", StringComparison.Ordinal))
            return "cache";
        if (type.Contains("servicebus", StringComparison.Ordinal) || type.Contains("eventhub", StringComparison.Ordinal))
            return "queue";
        if (type.Contains("sql", StringComparison.Ordinal) || type.Contains("database", StringComparison.Ordinal)
            || type.Contains("documentdb", StringComparison.Ordinal) || type.Contains("postgres", StringComparison.Ordinal)
            || type.Contains("mysql", StringComparison.Ordinal))
            return "db";
        if (type.Contains("storage", StringComparison.Ordinal))
            return "cube";
        if (type.Contains("operationalinsights", StringComparison.Ordinal) || type.Contains("monitor", StringComparison.Ordinal)
            || type.Contains("insights", StringComparison.Ordinal))
            return "analytics";
        if (type.Contains("kubernetes", StringComparison.Ordinal) || type.Contains("containerregistry", StringComparison.Ordinal))
            return "ship";
        if (type.Contains("function", StringComparison.Ordinal))
            return "bolt";
        if (type.Contains("cdn", StringComparison.Ordinal) || type.Contains("frontdoor", StringComparison.Ordinal)
            || type.Contains("applicationgateways", StringComparison.Ordinal) || type.Contains("microsoft.web/sites", StringComparison.Ordinal))
            return "web";
        if (type.Contains("containerapps", StringComparison.Ordinal) || type.Contains("compute", StringComparison.Ordinal)
            || type.Contains("microsoft.app", StringComparison.Ordinal))
            return "app";
        return "cube";
    }

    private static JsonArray Strings(IEnumerable<string> values)
    {
        var array = new JsonArray();
        foreach (var value in values)
            array.Add(value);
        return array;
    }

    private static string SkeletonResourceNodeId(string resourceId) => "hg-entity-res-" + Slug(resourceId);

    private static string Slug(string value)
    {
        var result = new StringBuilder();
        var separator = false;
        foreach (var character in value)
        {
            if (char.IsAsciiLetterOrDigit(character))
            {
                result.Append(char.ToLowerInvariant(character));
                separator = false;
            }
            else if (!separator && result.Length > 0)
            {
                result.Append('-');
                separator = true;
            }
        }

        if (separator && result.Length > 0)
            result.Length--;
        return result.Length == 0 ? "resource" : result.ToString();
    }
}
