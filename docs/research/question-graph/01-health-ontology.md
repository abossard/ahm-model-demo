# Question Graph 01: Health-Model Ontology and Decision Inventory

**Evidence cutoff:** 2026-11-30. Primary evidence is Microsoft Learn and the
stable `Microsoft.CloudHealth` `2026-11-01` API. Repository evidence comes from
the current `healthmodel-skills` and `ahm-model-demo` working trees. No live
Azure behavior was tested for this report.

## Primary finding

Start with **what must work for whom**, not with the Azure resource inventory.
Reader-visible IDs, types, configuration, relationships, and telemetry can
establish identity and observed behavior. They cannot establish outcome
importance, business commitments, required fallback behavior, or who should
respond.

Relevant evidence:

- [Health-modeling customer commitments](https://learn.microsoft.com/en-us/azure/azure-monitor/health-models/health-modeling#customer-commitments-define-health)
- [Resource Graph permission and partial-result behavior](https://learn.microsoft.com/en-us/azure/governance/resource-graph/overview#permissions-in-azure-resource-graph)

## Decision inventory

| Domain | What the model represents | User-owned or unresolved input |
|---|---|---|
| Outcome | The customer or operator result represented by the root entity | Who benefits, which environments or cohorts matter, and what successful completion means |
| Flow | A user or system path that contributes to an outcome | Which normal, idle, asynchronous, regional, and failure paths are in scope |
| Entity | A logical journey, system component, aggregate, Azure resource, or nested model | Durable names and the functional role of otherwise opaque resources |
| Relationship | A child-to-parent dependency or aggregation edge | Whether configuration permits a connection or telemetry proves it is active |
| Signal | Existing metric, KQL, PromQL, Resource Health, or external evidence | What directly proves outcome health, with source, unit, window, thresholds, and identity |
| State | Healthy, Degraded, Unhealthy, or Unknown | Observable customer behavior for each meaningful state |
| Impact | Child setting across all its parents: Standard, Limited, or Suppressed | Whether a failed child stops, reduces, or does not change the parent outcome |
| Rollup | WorstOf, BestOf, MinHealthy, or MaxNotHealthy across dependencies | Whether any, every, or a quorum of children is required; Unknown membership |
| Objective | Optional percentage of time an entity is expected to be healthy | Target, reporting policy, and whether the commitment includes degradation or Unknown |
| Alert | Entity-state notification on Degraded, Unhealthy, or both | Placement, states, severity, owner, recipient, action group, and runbook |

Primary contracts:

- [Health-model concepts](https://learn.microsoft.com/en-us/azure/azure-monitor/health-models/concepts)
- [Health-model designer relationships](https://learn.microsoft.com/en-us/azure/azure-monitor/health-models/designer#relationships)
- [Stable entity API](https://learn.microsoft.com/en-us/azure/templates/microsoft.cloudhealth/2026-11-01/healthmodels/entities)
- [Health-model signals](https://learn.microsoft.com/en-us/azure/azure-monitor/health-models/signals)
- [Health-model alerts](https://learn.microsoft.com/en-us/azure/azure-monitor/health-models/alerts)

## Canonical graph chain

Record a scenario as:

`outcome -> flow -> entity -> signal/evidence -> state meaning -> impact -> rollup -> alert decision`

Each edge needs a reason. Configuration can prove that a connection is
permitted, but only scoped telemetry or an explicit decision proves that the
connection is meaningful for the selected outcome. Resource matching therefore
unlocks a candidate branch; it does not prove the branch applies.

## Required state scenarios

Test at least these scenario classes:

1. Normal and idle traffic.
2. Required child failure.
3. Failure with a working fallback and failure without one.
4. Optional or suppressed child failure.
5. Quorum, regional, and tenant-specific failure.
6. Missing, denied, stale, or expired evidence.
7. Nested child-model failure.
8. Recovery after degradation or failure.
9. An unaffected flow as a control.

For every scenario, record the expected entity states, root state, alert
transition, and the evidence or assumption that supports it.

## Evidence boundaries

- **Observed:** configured inventory, links, thresholds, telemetry, and
  existing alerts.
- **Inferred:** a likely functional role, dependency, fallback, or workload
  meaning derived from names and configuration.
- **Recommended:** a reversible default or proposal.
- **User input:** a commitment, business objective, failure meaning,
  ownership decision, recipient, or consent.
- **Unknown:** inaccessible, incomplete, stale, unsupported, or contradictory
  evidence.

A proposed answer is not accepted intent. An accepted answer is not live
telemetry verification. Missing data must never be silently treated as
success.

## Product checks that can change a model

- Validate `MinHealthy` and `MaxNotHealthy` equality boundaries in the target
  API. Microsoft Learn examples and the stable schema can disagree at the
  cutoff.
- Treat impact as child-level behavior across parents, not an edge weight.
- Use separate contextual entities when one child has different impact on
  different outcomes.
- Keep signal aggregation groups separate from child dependency rollup.
- Keep `Unknown` observable. `ignoreUnknown` changes threshold calculation; it
  does not create a health value for missing evidence.
- A health objective does not create an alert, and `Unknown` behavior in the
  objective denominator is not established by the reviewed sources.
- Verify evaluator access on represented resources and queried workspaces.
  Reader access and correct configuration do not prove data-plane behavior.

## Planner implication

Ask only one named, outcome-changing decision at a time. Resolve discoverable
facts before asking, expose the evidence basis for inferred roles, and keep
technical assumptions visible and reversible. The question backlog should
connect each unresolved decision to the scenario and graph node that it can
change.
