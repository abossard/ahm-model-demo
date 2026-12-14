# Glossary

Approved terms across the skills for health models. Each term has one meaning.

| Term | Meaning |
|------|---------|
| Health model | An Azure Monitor resource that aggregates lower-level signals into workload health. |
| Root entity | The top entity created with the health model. It shares the model name. |
| Entity | One node in a health model: a user flow, a system component, or an Azure resource entity. |
| User flow | A virtual entity that represents a result callers or operators rely on. |
| System component | A virtual entity under a user flow that represents one functional part of the system. |
| Azure resource entity | A leaf entity bound to one concrete Azure resource ID. |
| Virtual entity | An entity with no direct Azure resource binding. It rolls up child entities or query signals. |
| Leaf entity | An entity with no child entities. It requires at least one signal to evaluate. |
| Relationship | A directed parent-to-child link that rolls child health into parent health. |
| Signal | A measured value paired with evaluation rules that produce Healthy, Degraded, or Unhealthy. |
| Signal definition | A reusable signal stored by name on the health model so entities can share it. |
| Signal aggregation group | A named group of signals on an entity with its own rollup rule. |
| Health state | The evaluated condition of an entity or signal: Healthy, Degraded, Unhealthy, or Unknown. |
| Healthy | Working within expected rules. |
| Degraded | Reduced function or performance that stays above the unhealthy limit. |
| Unhealthy | Failed or outside acceptable limits. |
| Unknown | Insufficient evidence because data is missing, stale, or blocked by an error. |
| Health objective | The target availability or performance goal for a user flow or entity. |
| Impact | How strongly a child entity affects its parent: Standard, Limited, or Suppressed. |
| Standard impact | Child Degraded and Unhealthy states propagate directly to the parent. |
| Limited impact | Child Unhealthy propagates as Degraded at most, limiting blast radius. |
| Suppressed impact | Child health does not change the parent state. |
| Rollup | The rule that computes a parent state from its signals and child entities. |
| Gap | Missing evidence or an unresolved decision recorded with its required follow-up type. |
| Assumption | A sensible default chosen when evidence is absent, kept visible for user review. |
| Provenance | The source category of a fact: verified Azure evidence, inferred hypothesis, user input, or assumption. |
| Intent hypothesis | A tentative workload class, goal, outcome, or scope candidate that awaits user confirmation. |
| Modelspec | The structured technical specification of entities, relationships, signals, gaps, and sources. |
| Plan | The plain summary for stakeholders that explains the health model, failure scenarios, and assumptions. |
| Baseline | The read-only snapshot of an existing model before any change begins. |
| Discovered entity | An entity managed by a discovery rule (`discoveredBy`). Users cannot delete it manually. |
| Fresh read | A signal status read with no error and a recent `reportedAt` timestamp. |
| Stale read | A signal status read whose `reportedAt` timestamp is older than expected evaluation intervals. |
| Approval block | The exact summary of planned Azure writes ending with a yes or no confirmation question. |
| Nested model | An entity bound to another health model. Its root state rolls into the parent model. |
| Observability source | Telemetry infrastructure (such as Log Analytics or Application Insights) used as a signal source, not a workload entity. |
