# Question Graph 06: Alert, Impact, and Rollup Semantics

**Evidence cutoff:** 2026-11-30. Primary evidence is Microsoft Learn and the
stable `Microsoft.CloudHealth` `2026-11-01` API. Local demo configuration is
historical evidence, not proof of current tenant state.

## Primary findings

Health-model alerts are configured **per entity** for Degraded, Unhealthy, or
both. They are not configured per signal. Severity and action groups may differ
by entity state. Child impact and parent rollup determine which states are
reachable, so alert placement must be evaluated after topology is settled.

A root-only Unhealthy alert can miss a Limited-impact child failure when the
root becomes Degraded. Unknown does not trigger a native health-model alert.

Primary contracts:

- [Health-model alerts](https://learn.microsoft.com/en-us/azure/azure-monitor/health-models/alerts)
- [Impact, rollup, objectives, and alerts](https://learn.microsoft.com/en-us/azure/azure-monitor/health-models/concepts)
- [Stable entity API](https://learn.microsoft.com/en-us/azure/templates/microsoft.cloudhealth/2026-11-01/healthmodels/entities)
- [Azure Monitor alert processing rules](https://learn.microsoft.com/en-us/azure/azure-monitor/alerts/alerts-processing-rules)

## Product facts

- An entity can define `alerts.degraded` and `alerts.unhealthy`, each with
  severity and up to five action-group IDs.
- **Standard** propagates the child state.
- **Limited** maps child Degraded to Healthy and child Unhealthy to Degraded.
- **Suppressed** prevents the child from changing parent state but does not
  erase the child's own health.
- Impact belongs to the child across all parents.
- Parent dependency rollup defaults to WorstOf; the stable API also supports
  BestOf, MinHealthy, and MaxNotHealthy.
- Alerts resolve when the entity returns to Healthy. Exact behavior for
  Unhealthy to Degraded, Unknown, flapping, and every notification channel is
  not established by the reviewed documentation.
- Existing resource alert rules continue independently.
- Alert-processing suppression removes action groups from fired alerts but
  does not replay suppressed actions later.

## Dependency chain

```mermaid
flowchart TD
    A["Outcome and state meanings"] --> B["Signal thresholds and windows"]
    A --> C["Child impact"]
    C --> D["Parent rollup"]
    D --> E["Reachable entity states"]
    A --> F["Optional health objective"]
    E --> G["Alert placement"]
    G --> H["Alert states"]
    H --> I["Severity by state"]
    H --> J["Action groups and recipient"]
    G --> K["Recovery and closure route"]
    L["Existing alert inventory"] --> M["Retain, migrate, correlate, or suppress"]
    G --> M
    H --> M
```

An objective is not a prerequisite for an alert. If no alert state is selected,
skip severity and routing for that entity. Threshold and percentage questions
belong only to threshold-based rollup; separately validate that the selected
Degraded or Unhealthy state is actually reachable.

## Decision inventory

| Decision | Classification |
|---|---|
| Customer-visible Degraded and Unhealthy meaning | User intent unless already committed |
| Measure, direction, unit, threshold, and sustained window | Business commitment when it expresses user policy; technical choice otherwise |
| Health objective and target | User intent; the entity contract does not contain a reporting-period field |
| Child impact | Actual fallback behavior plus user intent |
| Dependency tolerance and Unknown handling | User tolerance plus technical encoding |
| Alert placement | User action policy and ownership |
| Alert states | User intent |
| Severity for each enabled state | User response policy |
| Recipient, action group, and automation | User intent; group existence and receivers are Reader facts |
| Recovery communication | User intent |
| Overlapping-rule disposition | User intent after complete scoped inventory |

## Rollup cautions

Validate equality cases before selecting numeric thresholds. Microsoft Learn
examples and the stable API disagree at some boundaries:

- The API describes MinHealthy as firing at or below its threshold.
- The API describes MaxNotHealthy as firing at or above its threshold.
- Some Learn examples use ordinary-language boundaries such as "more than."

Exercise at least one, zero, threshold, threshold-plus-one, and all-Unknown
cases for the chosen strategy. Also verify percentage conversion and numeric
precision in the selected deployment surface.

## Objective semantics

A health objective is an optional percentage target. Unhealthy counts as
downtime and Degraded does not. The reviewed sources do not define Unknown's
effect on the objective denominator. Do not infer a request-success SLO, alert
policy, or reporting period from an objective alone.

## Existing-rule boundary

Before replacing or suppressing a rule, compare:

1. Monitored object and entity scope.
2. Signal and evaluation window.
3. Reachable state and severity.
4. Enabled state and receiver/action groups.
5. Alert-processing rules.
6. Current delivery recipients and runbook.

Inventory proves that routing infrastructure exists. It does not prove who is
responsible or who will receive the notification.

## Local demo implications

- `platform-context` is configured with Limited impact. If it becomes
  Unhealthy while every other root child is Healthy, the root becomes Degraded.
- The demo root is configured for Unhealthy alerts only, so that isolated
  Limited child failure does not trigger the root alert.
- The demo's root action group, receiver set, and effective processing rules
  require fresh verification before they can support a routing decision.
- Four flow objectives and the 99% targets are repository configuration, not
  evidence of accepted business commitments.

## Validation scenarios

At minimum, verify:

- Healthy -> Degraded -> Unhealthy -> Degraded -> Healthy.
- Unknown with each rollup and `ignoreUnknown` choice.
- One required child failure.
- One Limited child failure.
- Working and unavailable fallback.
- Simultaneous failures across flows.
- A second flow failing while the root is already Unhealthy.
- Alert condition, receiver, runbook, incident correlation, suppression, and
  recovery behavior.

Remaining unknowns include the current action-group receivers and processing
rules, exact recovery-notification and flapping behavior, Unknown's objective
denominator, deployment-surface threshold boundaries, and downstream alert
deduplication behavior.
