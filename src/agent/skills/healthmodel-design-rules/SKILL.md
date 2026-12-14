---
name: healthmodel-design-rules
description: "Read-only proposal invariants for entities, signals, and updates in Design and Review tasks. Use when proposing diffs for a health model without running deployment."
---

# Rules for the entities and signals you propose

Read [GLOSSARY.md](../GLOSSARY.md) for the approved terms. Use these invariants when proposing read-only changes to a health model.

## Signals

- Verify every new or changed metric or KQL signal read-only against real data before proposing it. Mark PromQL signals `not_run` when no PromQL reader is available.
- Confirm that each metric exists on the target resource with the chosen aggregation and time grain and returns recent values.
- Confirm that each KQL query returns one numeric row, including zero during quiet periods.
- Compare observed values and thresholds in the same unit because `dataUnit` is only a display label.
- Adjust assumed thresholds that fire on normal traffic to the observed baseline and explain the adjustment in `reason`.
- Swap signals that lack live data to the closest available telemetry while keeping the original intent.
- Bind every stated flow objective to a measuring signal or record an explicit `unmeasured` gap.
- Never generate traffic or send health reports to verify a signal.

## Resource entities

- Point top-level relationships to the existing root entity by model name. Never create a second root.
- Use `UserFlow` icons for user flows and `SystemComponent` icons for system components.
- Bind `azureResourceId` to the parent resource listed in its resource group, not a child path such as `.../default`.
- Use one data source per type of signal group on each entity, and create separate signal definitions when entities need different thresholds.
- Attach alerts only to an action group named in the instruction, and avoid `Dynamic` thresholds unless documented for the pinned API version.

## Updating an existing model

- Read each entity before editing and retain every property you do not intend to change.
- Account for every discovered resource; never drop a resource silently. Every deletion needs an explicit `remove`, plus a `remove` for every relationship that references the entity.
- Do not modify or delete discovered entities (`discoveredBy`).

