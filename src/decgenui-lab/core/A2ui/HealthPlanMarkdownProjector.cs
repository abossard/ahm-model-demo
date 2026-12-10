using System.Globalization;
using System.Text;
using System.Text.Json.Nodes;

namespace DecGenUiLab.Core.A2ui;

public static class HealthPlanMarkdownProjector
{
    public static PlanDocuments Project(HealthBuilderState state, CompiledPreview preview, DateTimeOffset nowUtc)
    {
        var plan = new StringBuilder();
        AppendPlan(plan, state);

        var modelSpec = new StringBuilder();
        AppendModelSpec(modelSpec, state, preview);
        return new PlanDocuments(plan.ToString(), modelSpec.ToString(), nowUtc);
    }

    private static void AppendPlan(StringBuilder markdown, HealthBuilderState state)
    {
        markdown.AppendLine($"# Health model plan: {Inline(state.ModelName)}");
        markdown.AppendLine();
        markdown.AppendLine("## Workload summary");
        markdown.AppendLine();
        markdown.AppendLine($"- Model: {Inline(state.ModelName)}");
        markdown.AppendLine($"- Resource group: {Inline(state.ResourceGroup)}");
        markdown.AppendLine($"- Location: {Inline(state.Location)}");
        markdown.AppendLine($"- Workload class: {Inline(state.WorkloadClass)}");
        markdown.AppendLine($"- Workload confirmation: {(state.WorkloadConfirmed ? "confirmed" : "not confirmed")}");
        markdown.AppendLine("- Outcomes:");
        if (state.Outcomes.Count == 0)
            markdown.AppendLine("  - No outcome is recorded.");
        else
            foreach (var outcome in state.Outcomes)
                markdown.Append("  - ").Append(Inline(outcome.Name)).Append(": ")
                    .Append(Inline(outcome.Summary ?? "No summary is recorded."))
                    .AppendLine(outcome.HealthObjective is { } objective
                        ? $" Health objective: {objective.ToString("0.###", CultureInfo.InvariantCulture)}%."
                        : "");

        markdown.AppendLine();
        markdown.AppendLine("## User flows");
        markdown.AppendLine();
        if (state.Flows.Count == 0)
            markdown.AppendLine("No user flow is defined yet.");
        else
        {
            markdown.AppendLine("| Flow | Objective | Health objective | Components | Bound resources |");
            markdown.AppendLine("|---|---|---|---|---|");
            foreach (var flow in state.Flows)
            {
                var components = flow.Components.Count == 0
                    ? "None"
                    : string.Join(", ", flow.Components.Select(component =>
                        $"{Inline(component.Name)} ({Inline(component.Impact ?? "Standard")})"));
                var resources = flow.Components.SelectMany(component => component.ResourceBindings)
                    .Select(binding => $"{ResourceLabel(state, binding.ResourceId)} ({Inline(binding.Impact)})")
                    .Distinct(StringComparer.Ordinal)
                    .ToArray();
                markdown.Append("| ")
                    .Append(Table(flow.Name)).Append(" | ")
                    .Append(Table(flow.Objective)).Append(" | ")
                    .Append(flow.HealthObjective is { } objective ? objective.ToString("0.###", CultureInfo.InvariantCulture) + "%" : "Not set")
                    .Append(" | ")
                    .Append(Table(components)).Append(" | ")
                    .Append(Table(resources.Length == 0 ? "None" : string.Join(", ", resources)))
                    .AppendLine(" |");
            }
        }

        markdown.AppendLine();
        markdown.AppendLine("## System diagram");
        markdown.AppendLine();
        AppendDiagram(markdown, state);

        markdown.AppendLine();
        markdown.AppendLine("## Break and failure scenarios");
        markdown.AppendLine();
        if (state.Flows.Count == 0)
            markdown.AppendLine("No failure scenario is defined yet.");
        else
        {
            markdown.AppendLine("| User flow | Failure scenario |");
            markdown.AppendLine("|---|---|");
            foreach (var flow in state.Flows)
            {
                var scenario = string.IsNullOrWhiteSpace(flow.FailureScenario)
                    ? "Resource-loss fallback: the model reports the flow as unhealthy when a required resource is unavailable."
                    : flow.FailureScenario;
                markdown.Append("| ").Append(Table(flow.Name)).Append(" | ").Append(Table(scenario)).AppendLine(" |");
            }
        }

        markdown.AppendLine();
        markdown.AppendLine("## Intent decisions and open assumptions");
        markdown.AppendLine();
        AppendQuestions(markdown, state);
        AppendLedger(markdown, state);
        AppendOpenGaps(markdown, state.OpenGaps);
    }

    private static void AppendModelSpec(StringBuilder markdown, HealthBuilderState state, CompiledPreview preview)
    {
        markdown.AppendLine($"# Health model specification: {Inline(state.ModelName)}");
        markdown.AppendLine();
        markdown.AppendLine("## Stable IDs");
        markdown.AppendLine();
        markdown.AppendLine("| Kind | Stable ID | Name or target |");
        markdown.AppendLine("|---|---|---|");
        markdown.Append("| Model | ").Append(Table(state.ModelName)).Append(" | ").Append(Table(state.ModelName)).AppendLine(" |");
        foreach (var flow in state.Flows)
        {
            markdown.Append("| Flow | ").Append(Table(flow.Id)).Append(" | ").Append(Table(flow.Name)).AppendLine(" |");
            foreach (var component in flow.Components)
            {
                markdown.Append("| Component | ").Append(Table(component.Id)).Append(" | ")
                    .Append(Table(component.Name)).AppendLine(" |");
                foreach (var binding in component.ResourceBindings)
                    markdown.Append("| Resource | ").Append(Table(binding.ResourceId)).Append(" | ")
                        .Append(Table(ResourceLabel(state, binding.ResourceId))).AppendLine(" |");
            }
        }

        markdown.AppendLine();
        markdown.AppendLine("## High-level health model diagram");
        markdown.AppendLine();
        AppendDiagram(markdown, state);

        markdown.AppendLine();
        markdown.AppendLine("## Intent hypotheses");
        markdown.AppendLine();
        var hypotheses = state.IntentHypotheses ?? [];
        if (hypotheses.Count == 0)
            markdown.AppendLine("No intent hypothesis is recorded.");
        else
        {
            markdown.AppendLine("| Hypothesis | Kind | Title | Rationale | Suggested value | Status |");
            markdown.AppendLine("|---|---|---|---|---|---|");
            foreach (var hypothesis in hypotheses)
                markdown.Append("| ").Append(Table(hypothesis.Id)).Append(" | ")
                    .Append(Table(hypothesis.Kind)).Append(" | ")
                    .Append(Table(hypothesis.Title)).Append(" | ")
                    .Append(Table(hypothesis.Rationale ?? "Not recorded")).Append(" | ")
                    .Append(Table(hypothesis.SuggestedValue ?? "Not recorded")).Append(" | ")
                    .Append(Table(hypothesis.Status)).AppendLine(" |");
        }

        markdown.AppendLine();
        markdown.AppendLine("## Derived entity plan");
        markdown.AppendLine();
        markdown.AppendLine("### Entities");
        markdown.AppendLine();
        markdown.AppendLine("| Stable entity | Display name | Properties |");
        markdown.AppendLine("|---|---|---|");
        foreach (var entity in preview.Model.Entities)
            markdown.Append("| ").Append(Table(entity.Name)).Append(" | ")
                .Append(Table(entity.Properties["displayName"]?.GetValue<string>() ?? entity.Name)).Append(" | ")
                .Append(Table(entity.Properties.ToJsonString())).AppendLine(" |");

        markdown.AppendLine();
        markdown.AppendLine("### Relationships");
        markdown.AppendLine();
        markdown.AppendLine("| Relationship | Parent | Child |");
        markdown.AppendLine("|---|---|---|");
        foreach (var relationship in preview.Model.Relationships)
            markdown.Append("| ").Append(Table(relationship.Name)).Append(" | ")
                .Append(Table(relationship.Properties["parentEntityName"]?.GetValue<string>() ?? "")).Append(" | ")
                .Append(Table(relationship.Properties["childEntityName"]?.GetValue<string>() ?? "")).AppendLine(" |");

        markdown.AppendLine();
        markdown.AppendLine("## Signals");
        markdown.AppendLine();
        var signals = state.Flows.SelectMany(flow => flow.Components).SelectMany(component => component.Signals).ToArray();
        if (signals.Length == 0)
            markdown.AppendLine("No signal is defined.");
        else
        {
            markdown.AppendLine("| Signal | Kind | Target resource | Thresholds | Verification status | Observed value |");
            markdown.AppendLine("|---|---|---|---|---|---|");
            foreach (var signal in signals)
            {
                var verification = preview.Diff.Verification.FirstOrDefault(item => item.Signal == signal.Name);
                markdown.Append("| ").Append(Table(signal.Name)).Append(" | ")
                    .Append(Table(SignalKind(signal))).Append(" | ")
                    .Append(Table(SignalTarget(signal))).Append(" | ")
                    .Append(Table(SignalThresholds(signal))).Append(" | ")
                    .Append(Table(verification?.Status ?? "not_run")).Append(" | ")
                    .Append(Table(NodeText(verification?.Value))).AppendLine(" |");
            }
        }

        markdown.AppendLine();
        markdown.AppendLine("## Gaps");
        markdown.AppendLine();
        AppendOpenGaps(markdown, state.OpenGaps);

        markdown.AppendLine();
        markdown.AppendLine("## Intent acceptance");
        markdown.AppendLine();
        markdown.AppendLine($"- Readiness score: {preview.Readiness.Score.ToString("0.#", CultureInfo.InvariantCulture)}"
            + $" of {preview.Readiness.MaxScore.ToString("0.#", CultureInfo.InvariantCulture)}.");
        markdown.AppendLine($"- Maturity: {Inline(preview.Readiness.Maturity)}.");
        markdown.AppendLine($"- Workload class: {(state.WorkloadConfirmed ? "confirmed" : "not confirmed")}.");
        markdown.AppendLine($"- Open planning questions: {(state.QuestionList ?? []).Count(question => question.Status == "open")}.");
        markdown.AppendLine($"- Open gaps: {state.OpenGaps.Count}.");
        markdown.AppendLine($"- Apply readiness: {(preview.Readiness.ApplyEligible ? "eligible" : "not eligible")}.");
        markdown.AppendLine();
        markdown.AppendLine("| Check | Status |");
        markdown.AppendLine("|---|---|");
        markdown.Append("| Workload classification | ")
            .Append(state.WorkloadConfirmed ? "Confirmed" : "Pending").AppendLine(" |");
        markdown.Append("| Planning questions | ")
            .Append((state.QuestionList ?? []).All(question => question.Status != "open") ? "Complete" : "Open")
            .AppendLine(" |");
        markdown.Append("| Entity and signal plan | ")
            .Append(preview.Model.Entities.Count > 1 && preview.Model.SignalDefinitions.Count > 0 ? "Present" : "Incomplete")
            .AppendLine(" |");
        markdown.Append("| Review eligibility | ")
            .Append(preview.Readiness.ApplyEligible ? "Eligible" : "Blocked").AppendLine(" |");
    }

    private static void AppendDiagram(StringBuilder markdown, HealthBuilderState state)
    {
        markdown.AppendLine("```mermaid");
        markdown.AppendLine("flowchart TB");
        markdown.Append("    M[\"").Append(Mermaid(state.ModelName)).AppendLine("<br/>Health model\"]:::model");

        var resourceIndex = 0;
        for (var f = 0; f < state.Flows.Count; f++)
        {
            var flow = state.Flows[f];
            var flowNode = $"F{f}";
            markdown.Append("    ").Append(flowNode).Append("[\"").Append(Mermaid(flow.Name))
                .Append("<br/>").Append(Mermaid(flow.Objective)).AppendLine("\"]:::flow");
            markdown.Append("    M --> ").AppendLine(flowNode);
            for (var c = 0; c < flow.Components.Count; c++)
            {
                var component = flow.Components[c];
                var componentNode = $"C{f}_{c}";
                markdown.Append("    ").Append(componentNode).Append("[\"").Append(Mermaid(component.Name))
                    .Append("<br/>System component\"]:::component").AppendLine();
                markdown.Append("    ").Append(flowNode).Append(" --> ").AppendLine(componentNode);
                foreach (var binding in component.ResourceBindings)
                {
                    var resourceNode = $"R{resourceIndex++}";
                    markdown.Append("    ").Append(resourceNode).Append("[\"").Append(Mermaid(ResourceLabel(state, binding.ResourceId)))
                        .Append("<br/>Azure resource\"]:::resource").AppendLine();
                    markdown.Append("    ").Append(componentNode).Append(" --> ").AppendLine(resourceNode);
                }
            }
        }

        markdown.AppendLine("    classDef model fill:#0f172a,stroke:#38bdf8,color:#f8fafc,stroke-width:2px");
        markdown.AppendLine("    classDef flow fill:#052e16,stroke:#4ade80,color:#dcfce7,stroke-width:2px");
        markdown.AppendLine("    classDef component fill:#172554,stroke:#60a5fa,color:#dbeafe");
        markdown.AppendLine("    classDef resource fill:#1f2937,stroke:#94a3b8,color:#f8fafc");
        markdown.AppendLine("```");
    }

    private static void AppendQuestions(StringBuilder markdown, HealthBuilderState state)
    {
        var questions = state.QuestionList ?? [];
        markdown.AppendLine("### Planning questions");
        markdown.AppendLine();
        if (questions.Count == 0)
        {
            markdown.AppendLine("No planning question is recorded.");
            return;
        }

        markdown.AppendLine("| Question | Topic | Status | Answer |");
        markdown.AppendLine("|---|---|---|---|");
        foreach (var question in questions)
        {
            var answers = (question.SelectedOptions ?? []).ToList();
            if (!string.IsNullOrWhiteSpace(question.FreeformText))
                answers.Add(question.FreeformText);
            markdown.Append("| ").Append(Table(question.Id + ": " + question.Prompt)).Append(" | ")
                .Append(Table(question.Topic)).Append(" | ")
                .Append(Table(question.Status)).Append(" | ")
                .Append(Table(answers.Count == 0 ? "Open or not supplied" : string.Join("; ", answers)))
                .AppendLine(" |");
        }
    }

    private static void AppendLedger(StringBuilder markdown, HealthBuilderState state)
    {
        markdown.AppendLine();
        markdown.AppendLine("### Answer ledger");
        markdown.AppendLine();
        var current = HealthBuilderReducer.CurrentAnswers(state);
        if (current.Count == 0)
        {
            markdown.AppendLine("No answer is recorded.");
            return;
        }

        markdown.AppendLine("| Question | State | Provenance | Value |");
        markdown.AppendLine("|---|---|---|---|");
        foreach (var (entry, stale) in current)
            markdown.Append("| ").Append(Table(entry.QuestionId)).Append(" | ")
                .Append(Table(stale ? $"{entry.State} (stale)" : entry.State)).Append(" | ")
                .Append(Table(entry.Provenance)).Append(" | ")
                .Append(Table(NodeText(entry.Value))).AppendLine(" |");
    }

    private static void AppendOpenGaps(StringBuilder markdown, IReadOnlyList<OpenGap> gaps)
    {
        markdown.AppendLine();
        markdown.AppendLine("### Open assumptions");
        markdown.AppendLine();
        if (gaps.Count == 0)
        {
            markdown.AppendLine("No open gap is recorded.");
            return;
        }

        foreach (var gap in gaps)
            markdown.Append("- ").Append(Inline(gap.Id)).Append(": ").Append(Inline(gap.Summary))
                .Append(" (").Append(Inline(gap.Provenance)).AppendLine(").");
    }

    private static string SignalKind(HealthSignalSpec signal) => signal switch
    {
        MetricSignalSpec => "AzureResourceMetric",
        LogSignalSpec => "LogAnalyticsQuery",
        PrometheusSignalSpec => "PrometheusMetricsQuery",
        ResourceHealthSignalSpec => "AzureResourceHealth",
        _ => "Unknown"
    };

    private static string SignalTarget(HealthSignalSpec signal) => signal switch
    {
        MetricSignalSpec metric => metric.ResourceId,
        ResourceHealthSignalSpec health => health.ResourceId,
        LogSignalSpec log => log.WorkspaceResourceId,
        PrometheusSignalSpec prometheus => prometheus.WorkspaceResourceId,
        _ => ""
    };

    private static string SignalThresholds(HealthSignalSpec signal) => signal switch
    {
        MetricSignalSpec metric => Rules(metric.EvaluationRules),
        LogSignalSpec log => Rules(log.EvaluationRules),
        PrometheusSignalSpec prometheus => Rules(prometheus.EvaluationRules),
        ResourceHealthSignalSpec => "Unhealthy when resource availability is Unavailable",
        _ => "Not specified"
    };

    private static string Rules(EvaluationRules rules) =>
        $"{Rule("Degraded", rules.DegradedRule)}; {Rule("Unhealthy", rules.UnhealthyRule)}";

    private static string Rule(string name, EvaluationRule? rule)
    {
        if (rule is null)
            return $"{name}: not set";
        var threshold = rule.Threshold?.ToString("0.###", CultureInfo.InvariantCulture);
        var sensitivity = string.IsNullOrWhiteSpace(rule.Sensitivity) ? "" : $", sensitivity {rule.Sensitivity}";
        return $"{name}: {rule.Operator}{(threshold is null ? "" : " " + threshold)}{sensitivity}";
    }

    private static string ResourceLabel(HealthBuilderState state, string resourceId)
    {
        var resource = state.AvailableResources.FirstOrDefault(item => ArmResourceIds.Same(item.Id, resourceId));
        return resource is null ? resourceId : $"{resource.Name} ({resource.Type})";
    }

    private static string NodeText(JsonNode? value) =>
        value is null ? "No observed value"
            : value is JsonValue text && text.TryGetValue<string>(out var literal) ? literal
            : value.ToJsonString();

    private static string Inline(string value) => string.Join(' ', value.Split(default(string[]), StringSplitOptions.RemoveEmptyEntries));

    private static string Table(string value) => Inline(value).Replace("|", @"\|", StringComparison.Ordinal);

    private static string Mermaid(string value) =>
        Inline(value)
            .Replace("\\", "\\\\", StringComparison.Ordinal)
            .Replace("\"", "&quot;", StringComparison.Ordinal)
            .Replace("<", "&lt;", StringComparison.Ordinal)
            .Replace(">", "&gt;", StringComparison.Ordinal);
}
