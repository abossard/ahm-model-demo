using System.Text;
using System.Text.Json.Nodes;
using Json.Schema;

namespace DecGenUiLab.Core.A2ui;

internal sealed record SignalReading(string Query, string Status, JsonNode? Value, string? Error);

/// <summary>A signal is verified only when the inventory holds a reading for it. A missing reading is never invented.</summary>
internal static class SignalReadings
{
    public static SignalReading Read(IReadOnlyDictionary<string, AzureResourceRecord> lookup, HealthSignalSpec signal)
    {
        switch (signal)
        {
            case MetricSignalSpec metric:
                var query = $"{metric.Definition.MetricNamespace} / {metric.Definition.MetricName} ({metric.Definition.AggregationType}, {metric.Definition.TimeGrain})";
                if (!lookup.TryGetValue(metric.ResourceId, out var owner))
                    return new SignalReading(query, "unknown", null, "The resource is not in availableResources.");

                var observed = owner.Metrics.FirstOrDefault(item => item.Id == metric.Definition.Id)
                    ?? owner.Metrics.FirstOrDefault(item =>
                        string.Equals(item.MetricNamespace, metric.Definition.MetricNamespace, StringComparison.OrdinalIgnoreCase)
                        && string.Equals(item.MetricName, metric.Definition.MetricName, StringComparison.OrdinalIgnoreCase)
                        && string.Equals(item.AggregationType, metric.Definition.AggregationType, StringComparison.OrdinalIgnoreCase));
                return observed?.ObservedValue is { } value
                    ? new SignalReading(query, "verified", JsonValue.Create(value), null)
                    : new SignalReading(query, "not_run", null, "No observed reading exists for this metric on the resource.");

            case ResourceHealthSignalSpec health:
                return Availability(lookup, health.ResourceId);

            case LogSignalSpec log:
                return new SignalReading(log.QueryText, "not_run", null, "The builder does not run queries. Run it in the workspace to verify it.");

            case PrometheusSignalSpec prometheus:
                return new SignalReading(prometheus.QueryText, "not_run", null, "The builder does not run queries. Run it in the workspace to verify it.");

            default:
                return new SignalReading("", "unsupported", null, "The signal kind is not supported.");
        }
    }

    public static SignalReading Availability(IReadOnlyDictionary<string, AzureResourceRecord> lookup, string resourceId) =>
        !lookup.TryGetValue(resourceId, out var resource)
            ? new SignalReading(resourceId, "unknown", null, "The resource is not in availableResources.")
            : resource.AvailabilityState == "Unknown"
                ? new SignalReading(resourceId, "not_run", null, "Resource Graph returned no availability reading. Platform availability stays Unknown.")
                : new SignalReading(resourceId, "verified", JsonValue.Create(resource.AvailabilityState), null);
}

/// <summary>
/// Builder state to the CloudHealth model, its diff to a baseline, readiness and milestones. Pure: no I/O.
/// The model is a tree: root, flows, components, then one entity per resource binding.
/// </summary>
public static class HealthModelCompiler
{
    private const string AuthenticationSetting = "auth-system";
    private static readonly string[] LegacyStages = ["resources", "model", "review"];
    private static readonly string[] IntentStages = ["intent", "analysis", "plan", "review"];

    /// <param name="modelResourcesSchema">A definition-only CloudHealth schema with $defs entity, relationship and signalDefinition, and armName for names. The vendored one by default.</param>
    /// <param name="compiledAtUtc">The compile time. The time of the last compile when omitted, so the result depends on the state only.</param>
    /// <param name="baseline">The model the diff starts from. A new model holds only its root with no properties.</param>
    public static CompiledPreview Compile(
        HealthBuilderState state,
        JsonSchema? modelResourcesSchema = null,
        DateTimeOffset? compiledAtUtc = null,
        PreviewModel? baseline = null)
    {
        var scope = ScopeHashCalculator.Compute(state);
        var tree = BuildTree(state);

        var model = new PreviewModel(tree.Entities, tree.Relationships, tree.Definitions);
        var domainErrors = tree.Errors.Concat(CheckShapes(model, modelResourcesSchema)).ToList();
        domainErrors.AddRange(CheckGraph(model).Select(problem => new DomainError("MODEL_GRAPH", problem, "/model/relationships", false)));

        var changes = Diff(model, baseline ?? new PreviewModel([new PreviewEntity(state.ModelName, new JsonObject())], [], []), tree.Reasons);
        var findings = tree.Findings.Concat(CoverageFindings(state, tree)).ToArray();
        var diff = new HealthDiff(Summarize(changes), changes, tree.Verification, findings);

        var signals = state.Flows.SelectMany(flow => flow.Components).SelectMany(component => component.Signals).ToArray();
        var readiness = ReadinessOf(state, findings, domainErrors);
        var compiled = compiledAtUtc ?? state.CompiledPreview.CompiledAtUtc;
        var preview = new CompiledPreview(
            CompiledPreview.CurrentSchemaVersion,
            scope,
            compiled,
            model,
            diff,
            signals,
            readiness,
            MilestonesOf(state, scope, changes.Count),
            domainErrors,
            Topology: tree.ToTopologyIndex());
        return state.Stage is "plan" or "review"
            ? preview with { PlanDocuments = HealthPlanMarkdownProjector.Project(state, preview, compiled) }
            : preview;
    }

    public static ModelTopologyIndex BuildTopologyIndex(HealthBuilderState state) =>
        BuildTree(state).ToTopologyIndex();

    private static ModelTree BuildTree(HealthBuilderState state)
    {
        var lookup = state.AvailableResources.ToDictionary(resource => resource.Id, StringComparer.OrdinalIgnoreCase);
        var tree = new ModelTree(state, lookup);
        tree.Build();
        return tree;
    }

    /// <summary>The server-owned roots of the surface data model, ready to merge over /draft and /ui.</summary>
    public static JsonObject BuildServerDataRoots(HealthBuilderState state, CompiledPreview preview)
    {
        var roots = new JsonObject
        {
            ["model"] = A2uiJson.ToNode(preview.Model),
            ["diff"] = A2uiJson.ToNode(preview.Diff),
            ["signals"] = A2uiJson.ToNode(preview.Signals),
            ["gaps"] = A2uiJson.ToNode(state.OpenGaps),
            ["readiness"] = A2uiJson.ToNode(preview.Readiness),
            ["milestones"] = A2uiJson.ToNode(preview.Milestones),
            ["resources"] = A2uiJson.ToNode(state.AvailableResources),
            ["stage"] = JsonValue.Create(state.Stage),
            ["intentHypotheses"] = A2uiJson.ToNode(state.IntentHypotheses ?? []),
            ["questionList"] = A2uiJson.ToNode(state.QuestionList ?? [])
        };
        if (preview.PlanDocuments is not null)
            roots["planDocuments"] = A2uiJson.ToNode(preview.PlanDocuments);
        return roots;
    }

    /// <summary>Duplicate names, relationships to missing entities, and cycles. ARM compares names without case.</summary>
    public static IReadOnlyList<string> CheckGraph(PreviewModel model)
    {
        var problems = new List<string>();
        var names = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        foreach (var entity in model.Entities.Where(entity => !names.Add(entity.Name)))
            problems.Add($"Entity '{entity.Name}' is defined more than once.");

        var linkNames = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        var children = names.ToDictionary(name => name, _ => new List<string>(), StringComparer.OrdinalIgnoreCase);
        var parents = names.ToDictionary(name => name, _ => 0, StringComparer.OrdinalIgnoreCase);
        foreach (var link in model.Relationships)
        {
            if (!linkNames.Add(link.Name))
                problems.Add($"Relationship '{link.Name}' is defined more than once.");

            var parent = link.Properties["parentEntityName"]?.GetValue<string>() ?? "";
            var child = link.Properties["childEntityName"]?.GetValue<string>() ?? "";
            var known = true;
            foreach (var endpoint in new[] { parent, child }.Where(endpoint => !names.Contains(endpoint)))
            {
                problems.Add($"Relationship '{link.Name}' names '{endpoint}', which is not an entity.");
                known = false;
            }

            if (!known)
                continue;
            children[parent].Add(child);
            parents[child]++;
        }

        // Kahn's algorithm: what remains after every parentless entity is peeled off lies on a cycle.
        var ready = new Queue<string>(parents.Where(pair => pair.Value == 0).Select(pair => pair.Key));
        var peeled = 0;
        while (ready.TryDequeue(out var name))
        {
            peeled++;
            foreach (var child in children[name])
                if (--parents[child] == 0)
                    ready.Enqueue(child);
        }

        if (peeled < parents.Count)
            problems.Add($"Entities form a cycle: {string.Join(", ", parents.Where(pair => pair.Value > 0).Select(pair => pair.Key).Order(StringComparer.Ordinal))}.");
        return problems;
    }

    private static IEnumerable<DomainError> CheckShapes(PreviewModel model, JsonSchema? modelResourcesSchema)
    {
        // A custom schema owns every shape, names included. The vendored registry loads only when no schema is given.
        var shapes = modelResourcesSchema is null ? A2uiSchemaRegistry.Shared.CloudHealth : CloudHealthChecker.For(modelResourcesSchema);
        var errors = new List<DomainError>();

        void Check(CloudHealthChecker checker, CloudHealthShape shape, string path, JsonNode? value, bool repairable = false) =>
            errors.AddRange(checker.Validate(shape, A2uiJson.ToElement(value))
                .Select(issue => new DomainError("CLOUDHEALTH_SCHEMA", issue.Message, path + issue.InstancePath, repairable)));

        for (var i = 0; i < model.Entities.Count; i++)
        {
            Check(shapes, CloudHealthShape.Name, $"/model/entities/{i}/name", JsonValue.Create(model.Entities[i].Name));
            Check(shapes, CloudHealthShape.Entity, $"/model/entities/{i}/properties", model.Entities[i].Properties);
        }

        for (var i = 0; i < model.Relationships.Count; i++)
        {
            Check(shapes, CloudHealthShape.Name, $"/model/relationships/{i}/name", JsonValue.Create(model.Relationships[i].Name));
            Check(shapes, CloudHealthShape.Relationship, $"/model/relationships/{i}/properties", model.Relationships[i].Properties);
        }

        for (var i = 0; i < model.SignalDefinitions.Count; i++)
        {
            Check(shapes, CloudHealthShape.Name, $"/model/signalDefinitions/{i}/name", JsonValue.Create(model.SignalDefinitions[i].Name));
            Check(shapes, CloudHealthShape.SignalDefinition, $"/model/signalDefinitions/{i}/properties", model.SignalDefinitions[i].Properties);
        }

        return errors;
    }

    private static IReadOnlyList<DiffChange> Diff(PreviewModel after, PreviewModel before, IReadOnlyDictionary<string, string> reasons)
    {
        var changes = new List<DiffChange>();

        void Compare(string kind, string idPrefix, IReadOnlyList<(string Name, JsonObject Properties)> was, IReadOnlyList<(string Name, JsonObject Properties)> now)
        {
            var previous = was.ToDictionary(item => item.Name, item => item.Properties, StringComparer.Ordinal);
            var current = now.Select(item => item.Name).ToHashSet(StringComparer.Ordinal);
            foreach (var (name, properties) in now)
            {
                var reason = reasons.GetValueOrDefault(kind + ":" + name, "Compiled from the builder state.");
                if (!previous.TryGetValue(name, out var old))
                    changes.Add(new DiffChange($"{idPrefix}-{name}", "add", kind, name, reason, After: properties.DeepClone()));
                else if (!SemanticEqual(kind, old, properties))
                    changes.Add(new DiffChange($"{idPrefix}-{name}", "change", kind, name, reason, old.DeepClone(), properties.DeepClone()));
            }

            foreach (var (name, properties) in was.Where(item => !current.Contains(item.Name)))
                changes.Add(new DiffChange($"{idPrefix}-{name}", "remove", kind, name, "The builder model no longer holds it.", properties.DeepClone()));
        }

        Compare("entity", "entity", [.. before.Entities.Select(item => (item.Name, item.Properties))], [.. after.Entities.Select(item => (item.Name, item.Properties))]);
        Compare("relationship", "relationship", [.. before.Relationships.Select(item => (item.Name, item.Properties))], [.. after.Relationships.Select(item => (item.Name, item.Properties))]);
        Compare("signalDefinition", "signal-definition", [.. before.SignalDefinitions.Select(item => (item.Name, item.Properties))], [.. after.SignalDefinitions.Select(item => (item.Name, item.Properties))]);
        return changes;
    }

    private static bool SemanticEqual(string kind, JsonObject before, JsonObject after)
    {
        if (kind != "entity")
            return JsonNode.DeepEquals(before, after);
        var left = (JsonObject)before.DeepClone();
        var right = (JsonObject)after.DeepClone();
        left.Remove("canvasPosition");
        right.Remove("canvasPosition");
        return JsonNode.DeepEquals(left, right);
    }

    private static string Summarize(IReadOnlyList<DiffChange> changes) => changes.Count == 0
        ? "The model matches its baseline."
        : $"{changes.Count(change => change.Op == "add")} added, {changes.Count(change => change.Op == "change")} changed, "
          + $"{changes.Count(change => change.Op == "remove")} removed across {changes.Count} model parts.";

    private static IEnumerable<Finding> CoverageFindings(HealthBuilderState state, ModelTree tree)
    {
        var selected = state.SelectedResourceIds.ToHashSet(StringComparer.OrdinalIgnoreCase);
        var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        foreach (var (resourceId, entity) in tree.ResourceEntities)
        {
            var label = tree.Lookup.TryGetValue(resourceId, out var resource) ? resource.Name : resourceId;
            if (!selected.Contains(resourceId))
                yield return new Finding("blocking", entity, $"{label} is bound but not selected.", [$"entity-{entity}"]);
            else if (!seen.Add(resourceId))
                yield return new Finding("medium", entity, $"{label} is bound more than once.", [$"entity-{entity}"]);
        }

        if (state.Flows.Count == 0)
            yield break;
        foreach (var id in state.SelectedResourceIds.Where(id => !tree.ResourceEntities.Any(item => ArmResourceIds.Same(item.ResourceId, id))))
            yield return new Finding("high", state.ModelName,
                $"{(tree.Lookup.TryGetValue(id, out var resource) ? resource.Name : id)} is selected but no component maps it.", [$"entity-{state.ModelName}"]);
    }

    private static Readiness ReadinessOf(HealthBuilderState state, IReadOnlyList<Finding> findings, IReadOnlyList<DomainError> domainErrors)
    {
        var selected = state.SelectedResourceIds.Count;
        var bound = state.Flows.SelectMany(flow => flow.Components).SelectMany(component => component.ResourceBindings)
            .Select(binding => binding.ResourceId).ToHashSet(StringComparer.OrdinalIgnoreCase);
        var covered = state.SelectedResourceIds.Count(bound.Contains);
        var mapped = state.Flows.Any(flow => flow.Components.Count > 0);
        var captured = state.WorkloadClass.Trim().ToLowerInvariant() is not ("" or "unknown" or "other" or "unspecified");

        var score = (selected > 0 ? 20 : 0)
            + (captured ? 10 : 0)
            + (state.Outcomes.Count > 0 ? 10 : 0)
            + (mapped ? 15 : 0)
            + (selected > 0 ? 25.0 * covered / selected : 0)
            + (mapped ? Math.Max(0, 20 - 5 * state.OpenGaps.Count) : 0);

        var blockers = findings.Count(finding => finding.Severity == "blocking") + domainErrors.Count;
        var eligible = blockers == 0 && mapped && selected > 0 && covered == selected;
        return new Readiness(
            Math.Round(score, 1),
            100,
            selected == 0 ? "empty" : !mapped ? "resource_only" : eligible ? "review_ready" : "outcome_oriented",
            CurrentAnswersKnown(state),
            state.OpenGaps.Count,
            blockers,
            findings.Count - findings.Count(finding => finding.Severity == "blocking"),
            eligible);
    }

    private static int CurrentAnswersKnown(HealthBuilderState state) =>
        HealthBuilderReducer.CurrentAnswers(state).Count(answer => !answer.Stale && answer.Entry.State == "known");

    /// <summary>
    /// The stage is active, earlier stages are done and later ones pending. When the last committed compile held a model
    /// and its scope differs from the scope now, the model and review stages are stale.
    /// </summary>
    private static IReadOnlyList<Milestone> MilestonesOf(HealthBuilderState state, string scope, int changeCount)
    {
        var stages = state.Stage is "intent" or "analysis" or "plan" or "review"
            ? IntentStages
            : LegacyStages;
        var stage = Math.Max(0, Array.IndexOf(stages, state.Stage));
        var drifted = state.CompiledPreview.Model.Entities.Count > 1 && state.CompiledPreview.ScopeHash != scope;
        var bound = state.Flows.SelectMany(flow => flow.Components).SelectMany(component => component.ResourceBindings)
            .Select(binding => binding.ResourceId).ToHashSet(StringComparer.OrdinalIgnoreCase);
        const string staleNotice = "The resources or workload changed after the model was built. Review the flows and bindings.";

        string[] labels = stages == LegacyStages
            ? ["Resources", "Model", "Review"]
            : ["Intent & questions", "Deep analysis", "Build plan", "Review"];
        string[] details = stages == LegacyStages
            ?
            [
                $"{state.SelectedResourceIds.Count} of {state.AvailableResources.Count} resources selected",
                $"{state.Flows.Count} flows, {state.SelectedResourceIds.Count(bound.Contains)} of {state.SelectedResourceIds.Count} selected resources mapped",
                $"{changeCount} model changes, {state.OpenGaps.Count} open gaps"
            ]
            :
            [
                $"{state.IntentHypotheses?.Count ?? 0} intent hypotheses, {(state.QuestionList ?? []).Count(question => question.Status == "open")} open questions",
                state.DeepAnalysisCompleted ? "Live resource analysis completed" : $"{state.AvailableResources.Count} resources await deep analysis",
                $"{state.Flows.Count} flows, {state.SelectedResourceIds.Count(bound.Contains)} of {state.SelectedResourceIds.Count} selected resources mapped",
                $"{changeCount} model changes, {state.OpenGaps.Count} open gaps"
            ];
        return [.. stages.Select((id, index) => new Milestone(
            id,
            labels[index],
            drifted && index > 0 ? "stale" : index < stage ? "done" : index == stage ? "active" : "pending",
            drifted && index > 0 ? staleNotice : details[index]))];
    }

    // ARM compares resource names without case, so a slug is lower case.
    private static string Slug(string text, int maxLength = 80)
    {
        var builder = new StringBuilder();
        foreach (var character in text)
            builder.Append(char.IsAsciiLetterOrDigit(character) ? char.ToLowerInvariant(character) : '-');
        var slug = string.Join('-', builder.ToString().Split('-', StringSplitOptions.RemoveEmptyEntries));
        return slug.Length == 0 ? "x" : slug.Length > maxLength ? slug[..maxLength].TrimEnd('-') : slug;
    }

    private sealed class ModelTree(HealthBuilderState state, IReadOnlyDictionary<string, AzureResourceRecord> lookup)
    {
        private readonly HashSet<string> usedNames = new(StringComparer.OrdinalIgnoreCase);
        private int resourceCount;

        public IReadOnlyDictionary<string, AzureResourceRecord> Lookup { get; } = lookup;
        public List<PreviewEntity> Entities { get; } = [];
        public List<PreviewRelationship> Relationships { get; } = [];
        public List<PreviewSignalDefinition> Definitions { get; } = [];
        public List<SignalVerification> Verification { get; } = [];
        public List<Finding> Findings { get; } = [];
        public List<DomainError> Errors { get; } = [];
        public Dictionary<string, string> Reasons { get; } = new(StringComparer.Ordinal);
        public List<(string ResourceId, string Entity)> ResourceEntities { get; } = [];
        public string RootEntityName { get; private set; } = "";
        public Dictionary<string, string> FlowEntities { get; } = new(StringComparer.Ordinal);
        public Dictionary<(string FlowId, string ComponentId), string> ComponentEntities { get; } = [];
        public Dictionary<(string FlowId, string ComponentId, string BindingId), string> BindingEntities { get; } = [];
        public Dictionary<string, string> LinkNames { get; } = new(StringComparer.Ordinal);

        public void Build()
        {
            var root = state.ModelName;
            RootEntityName = root;
            var total = Math.Max(1, state.Flows.Sum(Slots));
            AddEntity(root, new JsonObject
            {
                ["displayName"] = root,
                ["canvasPosition"] = Position(Center(0, total), 40),
                ["signalGroups"] = new JsonObject { ["dependencies"] = Dependencies() }
            }, $"Root of the {state.WorkloadClass} health model.");

            var slot = 0;
            for (var f = 0; f < state.Flows.Count; f++)
            {
                var flow = state.Flows[f];
                var flowName = $"{root}-flow-{f + 1}";
                FlowEntities[flow.Id] = flowName;
                var flowProperties = new JsonObject
                {
                    ["displayName"] = flow.Name,
                    ["impact"] = "Standard",
                    ["canvasPosition"] = Position(Center(slot, Slots(flow)), 210),
                    ["signalGroups"] = new JsonObject { ["dependencies"] = Dependencies() }
                };
                if (flow.HealthObjective is { } objective)
                    flowProperties["healthObjective"] = objective;
                AddEntity(flowName, flowProperties, flow.Objective);
                Link(root, flowName, flow.Name);

                for (var c = 0; c < flow.Components.Count; c++)
                {
                    var component = flow.Components[c];
                    var componentName = $"{root}-component-{f + 1}-{c + 1}";
                    ComponentEntities[(flow.Id, component.Id)] = componentName;
                    var groups = new JsonObject { ["dependencies"] = Dependencies() };
                    AddQueryGroups(componentName, component, groups);
                    AddEntity(componentName, new JsonObject
                    {
                        ["displayName"] = component.Name,
                        ["impact"] = component.Impact ?? "Standard",
                        ["canvasPosition"] = Position(Center(slot, Slots(component)), 380),
                        ["signalGroups"] = groups
                    }, component.Purpose ?? $"Supports {flow.Name}.");
                    Link(flowName, componentName, component.Name);

                    var pending = component.Signals.Where(signal => HealthBuilderReducer.SignalResourceId(signal) is not null)
                        .GroupBy(signal => HealthBuilderReducer.SignalResourceId(signal)!, StringComparer.OrdinalIgnoreCase)
                        .ToDictionary(group => group.Key, group => group.ToList(), StringComparer.OrdinalIgnoreCase);
                    foreach (var binding in component.ResourceBindings)
                    {
                        pending.Remove(binding.ResourceId, out var signals);
                        AddResource(flow.Id, component.Id, componentName, binding, signals ?? [], slot);
                        slot++;
                    }

                    foreach (var (resourceId, orphans) in pending)
                        Errors.Add(new DomainError("SIGNAL_UNBOUND",
                            $"Signals {string.Join(", ", orphans.Select(signal => $"'{signal.Id}'"))} read '{resourceId}', which component '{component.Id}' does not bind.",
                            $"/flows/{f}/components/{c}/signals", true));

                    if (component.ResourceBindings.Count == 0)
                        slot++;
                }

                if (flow.Components.Count == 0)
                    slot++;
            }
        }

        public ModelTopologyIndex ToTopologyIndex() => new(
            RootEntityName,
            FlowEntities,
            ComponentEntities,
            BindingEntities,
            LinkNames);

        private void AddResource(
            string flowId,
            string componentId,
            string parent,
            ResourceBinding binding,
            IReadOnlyList<HealthSignalSpec> signals,
            int slot)
        {
            var name = $"{state.ModelName}-resource-{++resourceCount}";
            BindingEntities[(flowId, componentId, binding.Id)] = name;
            Lookup.TryGetValue(binding.ResourceId, out var resource);
            ResourceEntities.Add((binding.ResourceId, name));

            var azureResource = new JsonObject
            {
                ["authenticationSetting"] = AuthenticationSetting,
                ["azureResourceId"] = binding.ResourceId
            };
            var hasHealthSignal = signals.OfType<ResourceHealthSignalSpec>().Any();
            var availability = SignalReadings.Availability(Lookup, binding.ResourceId);
            azureResource["resourceHealth"] = new JsonObject
            {
                ["enabled"] = hasHealthSignal || availability.Status == "verified" ? "Enabled" : "Disabled"
            };

            var bindings = new JsonArray();
            foreach (var signal in signals)
            {
                var reading = SignalReadings.Read(Lookup, signal);
                Verify(name, signal.Name, reading);
                if (signal is MetricSignalSpec metric)
                    bindings.Add(AddDefinition(metric, MetricDefinition(metric), "AzureResourceMetric"));
            }

            if (!hasHealthSignal)
                Verify(name, "Azure Resource Health", availability);
            if (bindings.Count > 0)
                azureResource["signals"] = bindings;

            AddEntity(name, new JsonObject
            {
                ["displayName"] = resource?.Name ?? binding.ResourceId,
                ["impact"] = binding.Impact,
                ["canvasPosition"] = Position(Center(slot, 1), 550),
                ["signalGroups"] = new JsonObject { ["dependencies"] = Dependencies(), ["azureResource"] = azureResource }
            }, binding.Purpose);
            Link(parent, name, resource?.Name ?? binding.ResourceId);
        }

        /// <summary>Query signals read a workspace, not a resource. They attach to the component entity.</summary>
        private void AddQueryGroups(string entity, HealthComponent component, JsonObject groups)
        {
            foreach (var (signals, kind, key, workspaceKey) in new[]
            {
                (component.Signals.OfType<LogSignalSpec>().Cast<HealthSignalSpec>().ToArray(), "LogAnalyticsQuery", "azureLogAnalytics", "logAnalyticsWorkspaceResourceId"),
                (component.Signals.OfType<PrometheusSignalSpec>().Cast<HealthSignalSpec>().ToArray(), "PrometheusMetricsQuery", "azureMonitorWorkspace", "azureMonitorWorkspaceResourceId")
            })
            {
                if (signals.Length == 0)
                    continue;

                var workspace = signals[0] is LogSignalSpec log ? log.WorkspaceResourceId : ((PrometheusSignalSpec)signals[0]).WorkspaceResourceId;
                var bindings = new JsonArray();
                foreach (var signal in signals)
                {
                    var signalWorkspace = signal is LogSignalSpec l ? l.WorkspaceResourceId : ((PrometheusSignalSpec)signal).WorkspaceResourceId;
                    if (!ArmResourceIds.Same(signalWorkspace, workspace))
                    {
                        Errors.Add(new DomainError("MULTIPLE_WORKSPACES",
                            $"Signal '{signal.Id}' reads another workspace than the first {kind} signal of entity '{entity}'. An entity reads one workspace per signal group.",
                            null, true));
                        continue;
                    }

                    Verify(entity, signal.Name, SignalReadings.Read(Lookup, signal));
                    bindings.Add(AddDefinition(signal, QueryDefinition(signal), kind));
                }

                groups[key] = new JsonObject
                {
                    ["authenticationSetting"] = AuthenticationSetting,
                    [workspaceKey] = workspace,
                    ["signals"] = bindings
                };
            }
        }

        private JsonObject AddDefinition(HealthSignalSpec signal, JsonObject definition, string kind)
        {
            var definitionName = Unique("sd-" + Slug(signal.Id));
            var signalName = Unique("sig-" + Slug(signal.Id));
            Definitions.Add(new PreviewSignalDefinition(definitionName, definition));
            Reasons["signalDefinition:" + definitionName] = $"Defines signal '{signal.Name}'.";
            return new JsonObject
            {
                ["name"] = signalName,
                ["signalKind"] = kind,
                ["signalDefinitionName"] = definitionName,
                ["displayName"] = signal.Name
            };
        }

        private static JsonObject MetricDefinition(MetricSignalSpec signal)
        {
            var definition = new JsonObject
            {
                ["signalKind"] = "AzureResourceMetric",
                ["displayName"] = signal.Name,
                ["dataUnit"] = signal.Definition.DataUnit,
                ["timeGrain"] = signal.Definition.TimeGrain,
                ["refreshInterval"] = signal.Definition.RefreshInterval,
                ["evaluationRules"] = A2uiJson.ToNode(signal.EvaluationRules),
                ["metricNamespace"] = signal.Definition.MetricNamespace,
                ["metricName"] = signal.Definition.MetricName,
                ["aggregationType"] = signal.Definition.AggregationType
            };
            if (signal.Definition.DimensionFilter is { } filter)
                definition["dimensionFilter"] = filter;
            return definition;
        }

        private static JsonObject QueryDefinition(HealthSignalSpec signal)
        {
            var (kind, query, rules, grain, interval, unit, column) = signal switch
            {
                LogSignalSpec log => ("LogAnalyticsQuery", log.QueryText, log.EvaluationRules, log.TimeGrain, log.RefreshInterval, log.DataUnit, log.ValueColumnName),
                PrometheusSignalSpec prometheus => ("PrometheusMetricsQuery", prometheus.QueryText, prometheus.EvaluationRules, prometheus.TimeGrain, prometheus.RefreshInterval, prometheus.DataUnit, null),
                _ => throw new ArgumentException("Only query signals have a query definition.", nameof(signal))
            };
            var definition = new JsonObject
            {
                ["signalKind"] = kind,
                ["displayName"] = signal.Name,
                ["evaluationRules"] = A2uiJson.ToNode(rules),
                ["queryText"] = query
            };
            foreach (var (key, value) in new[] { ("timeGrain", grain), ("refreshInterval", interval), ("dataUnit", unit), ("valueColumnName", column) })
                if (value is not null)
                    definition[key] = value;
            return definition;
        }

        private void Verify(string entity, string signal, SignalReading reading)
        {
            Verification.Add(new SignalVerification(entity, signal, reading.Query, reading.Status, reading.Value, reading.Error));
            if (reading.Status != "verified")
                Findings.Add(new Finding("medium", entity, $"{signal}: {reading.Error}", [$"entity-{entity}"]));
        }

        private void AddEntity(string name, JsonObject properties, string reason)
        {
            Entities.Add(new PreviewEntity(name, properties));
            Reasons["entity:" + name] = reason;
        }

        private void Link(string parent, string child, string childLabel)
        {
            var name = $"link-{child}";
            LinkNames[child] = name;
            Relationships.Add(new PreviewRelationship(name, new JsonObject { ["parentEntityName"] = parent, ["childEntityName"] = child }));
            Reasons["relationship:" + name] = $"{childLabel} is a dependency of {parent}.";
        }

        private string Unique(string name)
        {
            var candidate = name;
            for (var n = 2; !usedNames.Add(candidate); n++)
                candidate = $"{name}-{n}";
            return candidate;
        }

        private static int Slots(HealthComponent component) => Math.Max(1, component.ResourceBindings.Count);

        private static int Slots(HealthFlow flow) => Math.Max(1, flow.Components.Sum(Slots));

        private static double Center(int first, int count) => 40 + 240 * first + 120 * (count - 1);

        private static JsonObject Position(double x, double y) => new() { ["x"] = x, ["y"] = y };

        private static JsonObject Dependencies() => new() { ["aggregationType"] = "WorstOf", ["ignoreUnknown"] = false };
    }
}
