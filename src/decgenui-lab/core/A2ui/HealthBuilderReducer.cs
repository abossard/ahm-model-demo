using System.Text.Json;
using System.Text.Json.Nodes;

namespace DecGenUiLab.Core.A2ui;

public sealed record CurrentAnswer(AnswerLedgerEntry Entry, bool Stale);

/// <summary>
/// Committed builder state plus typed mutations to the next state. Pure: no I/O and no clock.
/// A batch is atomic. When any mutation or final invariant fails, the next state is the current one and every error is listed.
/// </summary>
public static class HealthBuilderReducer
{
    public const int MaxModelNameLength = 64;

    private static readonly string[] Impacts = ["Standard", "Limited", "Suppressed"];

    private sealed record Fault(string Code, string Path, string Message);

    public static (HealthBuilderState Next, IReadOnlyList<DomainError> Errors) Apply(
        HealthBuilderState current,
        IReadOnlyList<JsonElement> rawMutations,
        DateTimeOffset nowUtc,
        A2uiSchemaRegistry? schemas = null)
    {
        var errors = new List<DomainError>();
        var working = current;
        for (var index = 0; index < rawMutations.Count; index++)
        {
            var (mutation, issues) = DomainMutationParser.Parse(rawMutations[index], schemas);
            if (mutation is null)
            {
                errors.AddRange(issues.Select(issue =>
                    new DomainError("INVALID_MUTATION", issue.Message, $"/mutations/{index}{issue.InstancePath}", true)));
                continue;
            }

            var (next, fault) = Reduce(working, mutation, nowUtc);
            if (fault is null)
                working = next;
            else
                errors.Add(new DomainError(
                    fault.Code,
                    fault.Message,
                    fault.Code == "INTENT_INCOMPLETE" ? fault.Path : $"/mutations/{index}{fault.Path}",
                    true));
        }

        errors.AddRange(CheckInvariants(working));
        return errors.Count > 0 ? (current, errors) : (working with { OpenGaps = DeriveGaps(working) }, []);
    }

    /// <summary>The latest ledger entry of each question. An entry is stale when its scope differs from the scope now.</summary>
    public static IReadOnlyList<CurrentAnswer> CurrentAnswers(HealthBuilderState state)
    {
        var scope = ScopeHashCalculator.Compute(state);
        return [.. state.AnswerLedger
            .GroupBy(entry => entry.QuestionId, StringComparer.Ordinal)
            .Select(group => group.MaxBy(entry => entry.Sequence)!)
            .OrderBy(entry => entry.Sequence)
            .Select(entry => new CurrentAnswer(entry, entry.ScopeHash != scope))];
    }

    private static (HealthBuilderState Next, Fault? Fault) Reduce(HealthBuilderState state, DomainMutation mutation, DateTimeOffset nowUtc)
    {
        var lookup = Lookup(state);
        return mutation switch
        {
            SelectResourcesMutation m => SelectResources(state, m, lookup),
            DeselectResourcesMutation m => DeselectResources(state, m, lookup),
            SetModelIdentityMutation m => m.ModelName.Length > MaxModelNameLength
                ? Reject(state, "INVALID_VALUE", "/modelName", $"A model name has at most {MaxModelNameLength} characters. Entity names extend it.")
                : (state with
                {
                    ModelName = m.ModelName,
                    ResourceGroup = m.ResourceGroup ?? state.ResourceGroup,
                    Location = m.Location ?? state.Location
                }, null),
            SetWorkloadMutation m => (state with
            {
                WorkloadClass = m.WorkloadClass,
                ArchitectureFlavor = m.ArchitectureFlavor,
                WorkloadConfirmed = m.Confirmed ?? state.WorkloadConfirmed
            }, null),
            ProposeIntentHypothesesMutation m => ProposeIntentHypotheses(state, m),
            ResolveIntentHypothesisMutation m => ResolveIntentHypothesis(state, m),
            SetQuestionListMutation m => SetQuestionList(state, m),
            ResolveQuestionMutation m => ResolveQuestion(state, m, nowUtc),
            SetOutcomesMutation m => SetOutcomes(state, m),
            SetImpactMutation m => EditImpact(state, m.TargetKind, m.FlowId, m.ComponentId, m.BindingId, m.Impact),
            ClearImpactMutation m => EditImpact(state, m.TargetKind, m.FlowId, m.ComponentId, m.BindingId, null),
            AddFlowMutation m => (state with { Flows = [.. state.Flows, Normalize(m.Flow, lookup)] }, null),
            UpdateFlowMutation m => EditFlow(state, m.FlowId, flow => (flow with
            {
                Name = m.Patch.Name ?? flow.Name,
                Objective = m.Patch.Objective ?? flow.Objective,
                FailureScenario = m.Patch.FailureScenario ?? flow.FailureScenario,
                HealthObjective = m.Patch.HealthObjective ?? flow.HealthObjective
            }, null)),
            RemoveFlowMutation m => state.Flows.Any(flow => flow.Id == m.FlowId)
                ? (state with { Flows = [.. state.Flows.Where(flow => flow.Id != m.FlowId)] }, null)
                : Reject(state, "NOT_FOUND", "/flowId", $"Flow '{m.FlowId}' does not exist."),
            AddComponentMutation m => EditFlow(state, m.FlowId, flow =>
                (flow with { Components = [.. flow.Components, Normalize(m.Component, lookup)] }, null)),
            UpdateComponentMutation m => EditComponent(state, m.FlowId, m.ComponentId, component => (component with
            {
                Name = m.Patch.Name ?? component.Name,
                Purpose = m.Patch.Purpose ?? component.Purpose,
                Impact = m.Patch.Impact ?? component.Impact
            }, null)),
            RemoveComponentMutation m => EditFlow(state, m.FlowId, flow => flow.Components.Any(component => component.Id == m.ComponentId)
                ? (flow with { Components = [.. flow.Components.Where(component => component.Id != m.ComponentId)] }, null)
                : (flow, new Fault("NOT_FOUND", "/componentId", $"Component '{m.ComponentId}' does not exist in flow '{m.FlowId}'."))),
            AddResourceBindingMutation m => EditComponent(state, m.FlowId, m.ComponentId, component =>
                (component with { ResourceBindings = [.. component.ResourceBindings, NormalizeBinding(m.Binding, lookup)] }, null)),
            UpdateResourceBindingMutation m => EditComponent(state, m.FlowId, m.ComponentId, component =>
                component.ResourceBindings.Any(binding => binding.Id == m.BindingId)
                    ? (component with
                    {
                        ResourceBindings = [.. component.ResourceBindings.Select(binding => binding.Id != m.BindingId ? binding : binding with
                        {
                            ResourceId = m.Patch.ResourceId is { } id ? Canonical(id, lookup) : binding.ResourceId,
                            Purpose = m.Patch.Purpose ?? binding.Purpose,
                            Impact = m.Patch.Impact ?? binding.Impact
                        })]
                    }, null)
                    : (component, new Fault("NOT_FOUND", "/bindingId", $"Binding '{m.BindingId}' does not exist in component '{m.ComponentId}'."))),
            RemoveResourceBindingMutation m => EditComponent(state, m.FlowId, m.ComponentId, component =>
                component.ResourceBindings.Any(binding => binding.Id == m.BindingId)
                    ? (component with { ResourceBindings = [.. component.ResourceBindings.Where(binding => binding.Id != m.BindingId)] }, null)
                    : (component, new Fault("NOT_FOUND", "/bindingId", $"Binding '{m.BindingId}' does not exist in component '{m.ComponentId}'."))),
            AddSignalMutation m => EditComponent(state, m.FlowId, m.ComponentId, component =>
                (component with { Signals = [.. component.Signals, NormalizeSignal(m.Signal, lookup)] }, null)),
            UpdateSignalMutation m => EditComponent(state, m.FlowId, m.ComponentId, component =>
                m.Signal.Id != m.SignalId
                    ? (component, new Fault("ID_MISMATCH", "/signal/id", $"The signal id '{m.Signal.Id}' must equal signalId '{m.SignalId}'."))
                    : component.Signals.Any(signal => signal.Id == m.SignalId)
                        ? (component with { Signals = [.. component.Signals.Select(signal => signal.Id == m.SignalId ? NormalizeSignal(m.Signal, lookup) : signal)] }, null)
                        : (component, new Fault("NOT_FOUND", "/signalId", $"Signal '{m.SignalId}' does not exist in component '{m.ComponentId}'."))),
            RemoveSignalMutation m => EditComponent(state, m.FlowId, m.ComponentId, component =>
                component.Signals.Any(signal => signal.Id == m.SignalId)
                    ? (component with { Signals = [.. component.Signals.Where(signal => signal.Id != m.SignalId)] }, null)
                    : (component, new Fault("NOT_FOUND", "/signalId", $"Signal '{m.SignalId}' does not exist in component '{m.ComponentId}'."))),
            RecordPlanningAnswerMutation m => RecordAnswer(state, m, nowUtc),
            SetStageMutation m when m.Stage is "analysis" or "plan" or "review"
                && (state.QuestionList ?? []).Any(question => question.Status == "open") =>
                Reject(state, "INTENT_INCOMPLETE", "/stage", "Resolve or skip all open questions in the Question list before advancing past intent."),
            SetStageMutation m when m.Stage is "plan" or "review"
                && (state.Flows.Count == 0
                    || state.Flows.Any(flow => flow.Components.Count == 0
                        || flow.Components.All(component => component.Signals.Count == 0))) =>
                Reject(state, "MODEL_INCOMPLETE", "/stage", "Add at least one flow with components, bound resources and signals before entering plan or review."),
            SetStageMutation m when m.Stage == "review"
                && UnboundSelectedResourceIds(state) is { Count: > 0 } unbound =>
                Reject(state, "MODEL_INCOMPLETE", "/stage",
                    $"Map every selected resource to a component or deselect it before entering review. Unbound selected resourceIds: {string.Join(", ", unbound)}."),
            SetStageMutation m => (state with { Stage = m.Stage }, null),
            _ => Reject(state, "INVALID_MUTATION", "", "The mutation type is not supported.")
        };
    }

    private static (HealthBuilderState, Fault?) SelectResources(HealthBuilderState state, SelectResourcesMutation mutation, Dictionary<string, AzureResourceRecord> lookup)
    {
        var selected = state.SelectedResourceIds.ToList();
        for (var i = 0; i < mutation.ResourceIds.Count; i++)
        {
            if (!lookup.TryGetValue(mutation.ResourceIds[i].Trim(), out var resource))
                return Reject(state, "UNKNOWN_RESOURCE", $"/resourceIds/{i}", $"'{mutation.ResourceIds[i]}' is not in availableResources.");
            if (!selected.Contains(resource.Id, StringComparer.OrdinalIgnoreCase))
                selected.Add(resource.Id);
        }

        return (state with { SelectedResourceIds = selected }, null);
    }

    private static (HealthBuilderState, Fault?) DeselectResources(HealthBuilderState state, DeselectResourcesMutation mutation, Dictionary<string, AzureResourceRecord> lookup)
    {
        var bound = state.Flows.SelectMany(flow => flow.Components.SelectMany(component => component.ResourceBindings.Select(binding => (flow, component, binding))))
            .ToArray();
        var removed = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        for (var i = 0; i < mutation.ResourceIds.Count; i++)
        {
            if (!lookup.TryGetValue(mutation.ResourceIds[i].Trim(), out var resource))
                return Reject(state, "UNKNOWN_RESOURCE", $"/resourceIds/{i}", $"'{mutation.ResourceIds[i]}' is not in availableResources.");
            if (bound.FirstOrDefault(item => ArmResourceIds.Same(item.binding.ResourceId, resource.Id)) is { binding: not null } use)
                return Reject(state, "RESOURCE_BOUND", $"/resourceIds/{i}",
                    $"'{resource.Name}' is bound by '{use.binding.Id}' in component '{use.component.Id}'. Remove the binding first.");
            removed.Add(resource.Id);
        }

        return (state with
        {
            SelectedResourceIds = [.. state.SelectedResourceIds.Where(id => !removed.Contains(id))],
            ResourceOverrides = state.ResourceOverrides.Where(pair => !removed.Contains(pair.Key))
                .ToDictionary(pair => pair.Key, pair => pair.Value, StringComparer.OrdinalIgnoreCase)
        }, null);
    }

    private static (HealthBuilderState, Fault?) SetOutcomes(HealthBuilderState state, SetOutcomesMutation mutation)
    {
        var seen = new HashSet<string>(StringComparer.Ordinal);
        for (var i = 0; i < mutation.Outcomes.Count; i++)
            if (!seen.Add(mutation.Outcomes[i].Id))
                return Reject(state, "DUPLICATE_ID", $"/outcomes/{i}/id", $"Outcome id '{mutation.Outcomes[i].Id}' is used more than once.");
        return (state with { Outcomes = mutation.Outcomes }, null);
    }

    private static (HealthBuilderState, Fault?) ProposeIntentHypotheses(
        HealthBuilderState state,
        ProposeIntentHypothesesMutation mutation)
    {
        var hypotheses = (state.IntentHypotheses ?? []).ToList();
        foreach (var proposed in mutation.Hypotheses)
        {
            var index = hypotheses.FindIndex(existing => existing.Id == proposed.Id);
            if (index < 0)
                hypotheses.Add(proposed);
            else if (hypotheses[index].Status is "accepted" or "edited" or "rejected")
                hypotheses[index] = proposed with
                {
                    Status = hypotheses[index].Status,
                    SuggestedValue = hypotheses[index].SuggestedValue
                };
            else
                hypotheses[index] = proposed;
        }

        return (state with { IntentHypotheses = hypotheses }, null);
    }

    private static (HealthBuilderState, Fault?) ResolveIntentHypothesis(
        HealthBuilderState state,
        ResolveIntentHypothesisMutation mutation)
    {
        var hypotheses = (state.IntentHypotheses ?? []).ToList();
        var index = hypotheses.FindIndex(hypothesis => hypothesis.Id == mutation.HypothesisId);
        if (index < 0)
            return Reject(state, "NOT_FOUND", "/hypothesisId", $"Intent hypothesis '{mutation.HypothesisId}' does not exist.");

        var hypothesis = hypotheses[index];
        var updated = hypothesis with
        {
            Status = mutation.Status,
            SuggestedValue = mutation.EditedValue ?? hypothesis.SuggestedValue
        };
        hypotheses[index] = updated;

        var confirmsWorkload = hypothesis.Kind == "workload_class" && mutation.Status is "accepted" or "edited";
        var rejectsWorkload = hypothesis.Kind == "workload_class" && mutation.Status == "rejected"
            && !hypotheses.Any(item => item.Kind == "workload_class" && item.Status is "accepted" or "edited");
        var workloadClass = confirmsWorkload
            ? FirstNonBlank(mutation.EditedValue, updated.SuggestedValue, updated.Title) ?? state.WorkloadClass
            : state.WorkloadClass;
        return (state with
        {
            IntentHypotheses = hypotheses,
            WorkloadClass = workloadClass,
            WorkloadConfirmed = confirmsWorkload || (state.WorkloadConfirmed && !rejectsWorkload)
        }, null);
    }

    private static (HealthBuilderState, Fault?) SetQuestionList(
        HealthBuilderState state,
        SetQuestionListMutation mutation)
    {
        var previous = state.QuestionList ?? [];
        var questions = mutation.Questions.Select(question =>
        {
            var resolved = previous.FirstOrDefault(existing =>
                existing.Id == question.Id && existing.Status is "answered" or "skipped");
            return resolved is null ? question : question with
            {
                Status = resolved.Status,
                SelectedOptions = resolved.SelectedOptions,
                FreeformText = resolved.FreeformText
            };
        }).ToArray();
        return (state with { QuestionList = questions }, null);
    }

    private static (HealthBuilderState, Fault?) ResolveQuestion(
        HealthBuilderState state,
        ResolveQuestionMutation mutation,
        DateTimeOffset nowUtc)
    {
        var questions = (state.QuestionList ?? []).ToList();
        var index = questions.FindIndex(question => question.Id == mutation.QuestionId);
        if (index < 0)
            return Reject(state, "NOT_FOUND", "/questionId", $"Question '{mutation.QuestionId}' does not exist in the Question list.");

        var selected = (mutation.SelectedOptions ?? [])
            .Where(option => !string.IsNullOrWhiteSpace(option))
            .ToArray();
        var hasFreeform = !string.IsNullOrWhiteSpace(mutation.FreeformText);
        if (mutation.Status == "answered" && selected.Length == 0 && !hasFreeform)
            return Reject(state, "INVALID_VALUE", "/selectedOptions",
                "An answered question needs at least one selected option or non-blank freeform text.");

        questions[index] = questions[index] with
        {
            Status = mutation.Status,
            SelectedOptions = mutation.SelectedOptions,
            FreeformText = mutation.FreeformText
        };
        var ledgerState = mutation.Status == "answered" ? "known" : "unknown";
        var entry = new AnswerLedgerEntry(
            mutation.QuestionId,
            ledgerState,
            mutation.Provenance ?? (mutation.Status == "answered" ? "user" : "assumption"),
            ScopeHashCalculator.Compute(state),
            nowUtc,
            state.AnswerLedger.Count == 0 ? 1 : state.AnswerLedger.Max(item => item.Sequence) + 1,
            mutation.Status == "answered" ? CombinedAnswer(selected, mutation.FreeformText) : null);
        return (state with
        {
            QuestionList = questions,
            AnswerLedger = [.. state.AnswerLedger, entry]
        }, null);
    }

    /// <summary>A flow has no impact of its own. Its impact is the impact of its components.</summary>
    private static (HealthBuilderState, Fault?) EditImpact(
        HealthBuilderState state, string targetKind, string flowId, string? componentId, string? bindingId, string? impact)
    {
        if (impact is not null && !Impacts.Contains(impact))
            return Reject(state, "INVALID_VALUE", "/impact", $"Impact '{impact}' is not one of {string.Join(", ", Impacts)}.");

        return targetKind switch
        {
            "flow" => EditFlow(state, flowId, flow => (flow with
            {
                Components = [.. flow.Components.Select(component => component with
                {
                    Impact = impact,
                    ResourceBindings = [.. component.ResourceBindings.Select(binding => binding with { Impact = impact ?? "Standard" })]
                })]
            }, null)),
            "component" when componentId is not null => EditComponent(state, flowId, componentId, component => (component with
            {
                Impact = impact,
                ResourceBindings = [.. component.ResourceBindings.Select(binding => binding with { Impact = impact ?? "Standard" })]
            }, null)),
            "resourceBinding" when componentId is not null && bindingId is not null => EditComponent(state, flowId, componentId, component =>
            {
                if (!component.ResourceBindings.Any(binding => binding.Id == bindingId))
                    return (component, new Fault("NOT_FOUND", "/bindingId", $"Binding '{bindingId}' does not exist in component '{componentId}'."));
                var updatedBindings = component.ResourceBindings
                    .Select(binding => binding.Id == bindingId ? binding with { Impact = impact ?? "Standard" } : binding)
                    .ToArray();
                return (component with
                {
                    Impact = StrongestImpact(updatedBindings),
                    ResourceBindings = updatedBindings
                }, null);
            }),
            _ => Reject(state, "INVALID_VALUE", "/targetKind", "The target needs the component and binding ids its kind names.")
        };
    }

    private static string StrongestImpact(IReadOnlyList<ResourceBinding> bindings) =>
        bindings.Any(binding => binding.Impact == "Standard") ? "Standard"
        : bindings.Any(binding => binding.Impact == "Limited") ? "Limited"
        : "Suppressed";

    private static (HealthBuilderState, Fault?) RecordAnswer(HealthBuilderState state, RecordPlanningAnswerMutation mutation, DateTimeOffset nowUtc)
    {
        if (mutation.State == "known" && mutation.Value is null)
            return Reject(state, "INVALID_VALUE", "/value", "A known answer needs a value.");

        var entry = new AnswerLedgerEntry(
            mutation.QuestionId,
            mutation.State,
            mutation.Provenance,
            ScopeHashCalculator.Compute(state),
            nowUtc,
            state.AnswerLedger.Count == 0 ? 1 : state.AnswerLedger.Max(item => item.Sequence) + 1,
            mutation.State == "known" ? mutation.Value : null);
        var questions = state.QuestionList ?? [];
        var syncedStatus = mutation.State switch
        {
            "known" => "answered",
            "unknown" or "declined" => "skipped",
            _ => null
        };
        if (syncedStatus is not null)
            questions = [.. questions.Select(question =>
                question.Id == mutation.QuestionId ? question with { Status = syncedStatus } : question)];
        return (state with
        {
            AnswerLedger = [.. state.AnswerLedger, entry],
            QuestionList = questions
        }, null);
    }

    private static (HealthBuilderState, Fault?) EditFlow(HealthBuilderState state, string flowId, Func<HealthFlow, (HealthFlow, Fault?)> edit)
    {
        var index = state.Flows.ToList().FindIndex(flow => flow.Id == flowId);
        if (index < 0)
            return Reject(state, "NOT_FOUND", "/flowId", $"Flow '{flowId}' does not exist.");

        var (edited, fault) = edit(state.Flows[index]);
        if (fault is not null)
            return (state, fault);

        var flows = state.Flows.ToList();
        flows[index] = edited;
        return (state with { Flows = flows }, null);
    }

    private static (HealthBuilderState, Fault?) EditComponent(
        HealthBuilderState state, string flowId, string componentId, Func<HealthComponent, (HealthComponent, Fault?)> edit) =>
        EditFlow(state, flowId, flow =>
        {
            var index = flow.Components.ToList().FindIndex(component => component.Id == componentId);
            if (index < 0)
                return (flow, new Fault("NOT_FOUND", "/componentId", $"Component '{componentId}' does not exist in flow '{flowId}'."));

            var (edited, fault) = edit(flow.Components[index]);
            if (fault is not null)
                return (flow, fault);

            var components = flow.Components.ToList();
            components[index] = edited;
            return (flow with { Components = components }, null);
        });

    private static (HealthBuilderState, Fault?) Reject(HealthBuilderState state, string code, string path, string message) =>
        (state, new Fault(code, path, message));

    private static string? FirstNonBlank(params string?[] values) =>
        values.FirstOrDefault(value => !string.IsNullOrWhiteSpace(value));

    private static IReadOnlyList<string> UnboundSelectedResourceIds(HealthBuilderState state)
    {
        if (state.SelectedResourceIds.Count == 0)
            return [];
        var bound = state.Flows
            .SelectMany(flow => flow.Components)
            .SelectMany(component => component.ResourceBindings)
            .Select(binding => binding.ResourceId)
            .ToHashSet(StringComparer.OrdinalIgnoreCase);
        return [.. state.SelectedResourceIds.Where(id => !bound.Contains(id))];
    }

    private static JsonNode? CombinedAnswer(IReadOnlyList<string> selectedOptions, string? freeformText)
    {
        var hasFreeform = !string.IsNullOrWhiteSpace(freeformText);
        if (selectedOptions.Count == 1 && !hasFreeform)
            return JsonValue.Create(selectedOptions[0]);
        if (selectedOptions.Count == 0 && hasFreeform)
            return JsonValue.Create(freeformText);
        if (selectedOptions.Count > 1 && !hasFreeform)
        {
            var choices = new JsonArray();
            foreach (var option in selectedOptions)
                choices.Add(option);
            return choices;
        }

        var answer = new JsonObject();
        if (selectedOptions.Count > 0)
        {
            var choices = new JsonArray();
            foreach (var option in selectedOptions)
                choices.Add(option);
            answer["selectedOptions"] = choices;
        }
        if (hasFreeform)
            answer["freeformText"] = freeformText;
        return answer;
    }

    private static Dictionary<string, AzureResourceRecord> Lookup(HealthBuilderState state) =>
        state.AvailableResources.ToDictionary(resource => resource.Id, StringComparer.OrdinalIgnoreCase);

    private static string Canonical(string id, Dictionary<string, AzureResourceRecord> lookup) =>
        lookup.TryGetValue(id.Trim(), out var resource) ? resource.Id : id;

    private static ResourceBinding NormalizeBinding(ResourceBinding binding, Dictionary<string, AzureResourceRecord> lookup) =>
        binding with { ResourceId = Canonical(binding.ResourceId, lookup) };

    private static HealthSignalSpec NormalizeSignal(HealthSignalSpec signal, Dictionary<string, AzureResourceRecord> lookup) => signal switch
    {
        MetricSignalSpec metric => metric with { ResourceId = Canonical(metric.ResourceId, lookup) },
        ResourceHealthSignalSpec health => health with { ResourceId = Canonical(health.ResourceId, lookup) },
        _ => signal
    };

    private static HealthComponent Normalize(HealthComponent component, Dictionary<string, AzureResourceRecord> lookup) => component with
    {
        ResourceBindings = [.. component.ResourceBindings.Select(binding => NormalizeBinding(binding, lookup))],
        Signals = [.. component.Signals.Select(signal => NormalizeSignal(signal, lookup))]
    };

    private static HealthFlow Normalize(HealthFlow flow, Dictionary<string, AzureResourceRecord> lookup) =>
        flow with { Components = [.. flow.Components.Select(component => Normalize(component, lookup))] };

    /// <summary>Rules that hold for every reachable state: unique IDs, known resources, valid impact, and signals on bound resources.</summary>
    private static IEnumerable<DomainError> CheckInvariants(HealthBuilderState state)
    {
        var lookup = Lookup(state);
        var flowIds = new HashSet<string>(StringComparer.Ordinal);
        var flowNames = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        var componentIds = new HashSet<string>(StringComparer.Ordinal);
        var bindingIds = new HashSet<string>(StringComparer.Ordinal);
        var signalIds = new HashSet<string>(StringComparer.Ordinal);

        DomainError Error(string code, string path, string message) => new(code, message, path, true);

        for (var f = 0; f < state.Flows.Count; f++)
        {
            var flow = state.Flows[f];
            if (!flowIds.Add(flow.Id))
                yield return Error("DUPLICATE_ID", $"/flows/{f}/id", $"Flow id '{flow.Id}' is used more than once.");
            if (!string.IsNullOrWhiteSpace(flow.Name) && !flowNames.Add(flow.Name.Trim()))
                yield return Error("DUPLICATE_FLOW", $"/flows/{f}/name", $"Flow '{flow.Name}' already exists. Use update_flow or remove_flow instead of duplicating it.");

            for (var c = 0; c < flow.Components.Count; c++)
            {
                var component = flow.Components[c];
                var at = $"/flows/{f}/components/{c}";
                if (!componentIds.Add(component.Id))
                    yield return Error("DUPLICATE_ID", $"{at}/id", $"Component id '{component.Id}' is used more than once.");
                if (component.Impact is not null && !Impacts.Contains(component.Impact))
                    yield return Error("INVALID_VALUE", $"{at}/impact", $"Impact '{component.Impact}' is not one of {string.Join(", ", Impacts)}.");

                var componentResourceIds = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
                for (var b = 0; b < component.ResourceBindings.Count; b++)
                {
                    var binding = component.ResourceBindings[b];
                    if (!bindingIds.Add(binding.Id))
                        yield return Error("DUPLICATE_ID", $"{at}/resourceBindings/{b}/id", $"Binding id '{binding.Id}' is used more than once.");
                    if (!componentResourceIds.Add(binding.ResourceId))
                        yield return Error("DUPLICATE_BINDING", $"{at}/resourceBindings/{b}/resourceId",
                            $"Resource '{binding.ResourceId}' is already bound in component '{component.Id}'.");
                    if (!lookup.ContainsKey(binding.ResourceId))
                        yield return Error("UNKNOWN_RESOURCE", $"{at}/resourceBindings/{b}/resourceId", $"'{binding.ResourceId}' is not in availableResources.");
                    if (!Impacts.Contains(binding.Impact))
                        yield return Error("INVALID_VALUE", $"{at}/resourceBindings/{b}/impact", $"Impact '{binding.Impact}' is not one of {string.Join(", ", Impacts)}.");
                }

                for (var s = 0; s < component.Signals.Count; s++)
                {
                    var signal = component.Signals[s];
                    if (!signalIds.Add(signal.Id))
                        yield return Error("DUPLICATE_ID", $"{at}/signals/{s}/id", $"Signal id '{signal.Id}' is used more than once.");

                    var resourceId = SignalResourceId(signal);
                    if (resourceId is null)
                        continue;
                    if (!lookup.ContainsKey(resourceId))
                        yield return Error("UNKNOWN_RESOURCE", $"{at}/signals/{s}/resourceId", $"'{resourceId}' is not in availableResources.");
                    else if (!component.ResourceBindings.Any(binding => ArmResourceIds.Same(binding.ResourceId, resourceId)))
                        yield return Error("SIGNAL_UNBOUND", $"{at}/signals/{s}/resourceId",
                            $"Signal '{signal.Id}' reads '{resourceId}', which component '{component.Id}' does not bind.");
                }
            }
        }
    }

    internal static string? SignalResourceId(HealthSignalSpec signal) => signal switch
    {
        MetricSignalSpec metric => metric.ResourceId,
        ResourceHealthSignalSpec health => health.ResourceId,
        _ => null
    };

    /// <summary>Gaps follow from the answer ledger, selected resources no component maps, and signals without a reading.</summary>
    private static IReadOnlyList<OpenGap> DeriveGaps(HealthBuilderState state)
    {
        var gaps = new List<OpenGap>();
        foreach (var (entry, stale) in CurrentAnswers(state))
        {
            var (summary, severity) = stale
                ? ($"The answer to {entry.QuestionId} was recorded for a different scope. Review it.", "warning")
                : entry.State switch
                {
                    "unknown" => ($"{entry.QuestionId} is unknown.", "warning"),
                    "declined" => ($"{entry.QuestionId} was declined.", "info"),
                    "cleared" => ($"{entry.QuestionId} was cleared and is open again.", "warning"),
                    _ => ("", "")
                };
            if (summary.Length > 0)
                gaps.Add(new OpenGap($"gap-{entry.QuestionId}", summary, entry.Provenance, entry.QuestionId, Severity: severity));
        }

        foreach (var question in (state.QuestionList ?? []).Where(question => question.Status == "open"))
            if (!gaps.Any(gap => gap.QuestionId == question.Id))
                gaps.Add(new OpenGap(
                    $"gap-question-{ScopeHashCalculator.Fnv1a(question.Id)}",
                    question.Prompt,
                    "user",
                    question.Id,
                    Severity: "warning"));

        if (state.Flows.Count == 0)
            return gaps;

        var lookup = Lookup(state);
        var bound = state.Flows.SelectMany(flow => flow.Components).SelectMany(component => component.ResourceBindings)
            .Select(binding => binding.ResourceId).ToHashSet(StringComparer.OrdinalIgnoreCase);
        foreach (var id in state.SelectedResourceIds.Where(id => !bound.Contains(id)))
            gaps.Add(new OpenGap($"gap-unbound-{ScopeHashCalculator.Fnv1a(ArmResourceIds.Canonical(id))}",
                $"{(lookup.TryGetValue(id, out var resource) ? resource.Name : id)} is selected but no component maps it.",
                "inventory", TargetResourceIds: [id], Severity: "warning"));

        foreach (var signal in state.Flows.SelectMany(flow => flow.Components).SelectMany(component => component.Signals))
        {
            var reading = SignalReadings.Read(lookup, signal);
            if (reading.Status != "verified")
                gaps.Add(new OpenGap($"gap-signal-{ScopeHashCalculator.Fnv1a(signal.Id)}",
                    $"Signal '{signal.Name}' has no reading. {reading.Error}",
                    "measurement",
                    TargetResourceIds: SignalResourceId(signal) is { } resourceId ? [resourceId] : null,
                    Severity: "info"));
        }

        return gaps;
    }
}
