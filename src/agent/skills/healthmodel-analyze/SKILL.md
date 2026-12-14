---
name: healthmodel-analyze
description: "Read-only analysis of an existing Azure Monitor health model. Show its structure, current state, and health history. Explain why an entity is Healthy, Degraded, Unhealthy, or Unknown by tracing signals, evaluation rules, rollup, and impact to evidence. Use whenever the user asks why a model or entity shows a state, why it stayed healthy during an incident, why entities are Unknown, what changed, or whether an alert should have fired."
---

# Analyze a health model

Answer what the health state is and why from evidence, without changing anything in Azure. Read [GLOSSARY.md](../GLOSSARY.md) for the approved terms in this skill.

## What this skill owns

- This skill owns read-only inspection, history review, and root-cause explanation of existing health models.
- `healthmodel-build` owns fixes and Azure writes.
- `healthmodel-plan` owns model design and redesign.

## Where to look things up

Do not guess commands or fields. Look them up when needed.

| What | Where |
|------|-------|
| Concepts, rollup, signals, analysis | [concepts](https://learn.microsoft.com/azure/azure-monitor/health-models/concepts), [rollup](https://learn.microsoft.com/azure/azure-monitor/health-models/rollup), [signals](https://learn.microsoft.com/azure/azure-monitor/health-models/signals), [analyze health](https://learn.microsoft.com/azure/azure-monitor/health-models/analyze-health) |
| Model reads and history | [REST API](https://learn.microsoft.com/rest/api/health-models/operation-groups), [CLI extension](https://learn.microsoft.com/cli/azure/monitor/health-models) |
| Entity and rule fields | [entity reference](https://learn.microsoft.com/azure/templates/microsoft.cloudhealth/2026-11-01/healthmodels/entities) |

## Two answer modes

- **Observe**: return verified facts (structure, configuration, current state, history) with sources and gaps. Do not guess causes.
- **Diagnose**: trace the evidence chain, name the cause, state your confidence, and name the next check.

Use supplied evidence (JSON, screenshots, logs) first. Read live Azure only when live data can change the answer.

## Workflow

### 1. Pin the target

- Confirm the model (subscription, resource group, name), target entity if any, and time window.
- Ask only for missing scope fields. Do not scan subscriptions to guess a target.

### 2. Read the model

- Read the model, entities with signal status, relationships, signal definitions, authentication settings, and entity or signal history when time matters.
- Use existing tools and login only. Follow `nextLink` across all pages.
- Report denied, throttled, partial, or empty reads explicitly. An empty read shows nothing in scope rather than proof of non-existence.
- Use Activity Log to check past configuration changes because current configuration does not reflect past settings.

### 3. Read the evidence without traps

- **Errors come first**: inspect `status` (`healthState`, `value`, `reportedAt`, `error`) before interpreting state. Authorization errors usually mean the model identity lacks a role or a new role is still propagating.
- **Unknown means missing evidence**: no signals, failed queries, missing data, or stale reports. A leaf entity without signals is always `Unknown`.
- **Freshness**: compare `reportedAt` age with `refreshInterval`. Multiple missed intervals indicate stalled evaluation.
- **Three separate layers**: `provisioningState` proves saved configuration, bindings prove what is configured, and fresh `healthState` with empty `error` proves evaluation. Never substitute one layer for another.
- **Evaluation rules**: Azure checks the unhealthy rule first, then the degraded rule, then `Healthy`. Check units carefully because `dataUnit` does not convert values.
- **Zero versus no data**: zero failures is `Healthy`, including without traffic, but state whether traffic occurred. Missing or null data is `Unknown`.
- **Rollup**: health propagates from child to parent through impact and the rollup rules of the parent. Worst-of rollup ignores `Unknown` children, so a parent can show `Healthy` while children stay `Unknown`.
- **Nested models**: an entity bound to another health model contributes that model's root state. Report unreadable nested models as a boundary gap.
- **Discovery**: discovered entities (`discoveredBy`) belong to discovery rules. Manual entities for the same resource create duplicates.
- **History**: current-state views and history views can temporarily disagree; report both with timestamps. Expired health reports drop out and do not prove recovery. Only `Unhealthy` time counts against health objectives.

### 4. Diagnose and answer

Start at the target entity and walk down dependencies and signals to the first concrete value, error, or evidence boundary. Do not claim causation from timing alone.

Keep the reply short and visual:

1. **Answer** in one or two direct sentences.
2. **Evidence table**: entity, signal, state, value, `reportedAt`, and error (errors first).
3. **Chain diagram**: a small top-down Mermaid graph colored by state when rollup matters.
4. **Gaps and confidence**: unreadable boundaries and how they limit the conclusion.
5. **Next step**: one check that settles remaining uncertainty, or a handoff to `healthmodel-build` if a fix is needed.

### 5. Update a modelspec when supplied

Only when the user points to a `modelspec.md`, update affected status, gap, and source rows. Propose health-meaning changes for user approval instead of editing them silently. Write no files unless asked.

## Rules that keep the user safe

- Analysis is strictly read-only. Never run `az login`, install extensions, grant roles, push health reports, deploy templates, or edit Azure resources.
- You may run read-only query POST calls, such as Log Analytics or health history queries.

