---
name: healthmodel-plan
description: "Plan an Azure Monitor health model for a workload. Explain concepts of health modeling. Derive user flows, system components, Azure resource entities, signals, and alerts from code, infrastructure, inventory, and docs. Keep verified evidence, tentative hypotheses, and user decisions separate. Produce a structured modelspec and a plain-language plan. Use whenever the user wants to design, plan, scope, review, or update a health model, or asks how health modeling works."
---

# Health model plan

Design one complete, readable Azure Monitor health model from verified workload evidence and explicit user decisions. Read [GLOSSARY.md](../GLOSSARY.md) for the approved terms in this skill.

## What this skill owns

- This skill owns planning and design method for health models.
- `healthmodel-build` owns live signal verification and Azure deployment.
- `healthmodel-analyze` owns read-only health inspection and diagnosis.
- Each host application owns its own interface controls, layout, wire contracts, and output transport. Keep host-specific schemas out of this method.

## Where to look things up

Do not guess Azure Monitor schema fields, metric names, or table schemas. Look them up when needed.

| What | Where |
|------|-------|
| Method for health modeling | [Azure Well-Architected health modeling](https://learn.microsoft.com/en-us/azure/well-architected/design-guides/health-modeling) |
| Concepts and signals | [concepts](https://learn.microsoft.com/en-us/azure/azure-monitor/health-models/concepts), [signals](https://learn.microsoft.com/azure/azure-monitor/health-models/signals) |
| Platform metrics by resource type | [supported metrics](https://learn.microsoft.com/azure/azure-monitor/reference/supported-metrics/metrics-index) |
| Log and telemetry schemas | [data model of Application Insights](https://learn.microsoft.com/azure/azure-monitor/app/data-model-complete) |

## Workflow

Show the user a short checklist and keep it current.

1. Check available context
2. Confirm workload identity and intent
3. Cover every user flow
4. Account for every resource and impact
5. Define signals and objectives
6. Check failure scenarios and alerts
7. Produce the plan and modelspec

### Check available context

- Inspect the conversation, repository, infrastructure files, and discovered Azure inventory first.
- Answer concept-only questions directly from [GLOSSARY.md](../GLOSSARY.md) without starting a full plan.
- If no workload context exists at all, ask what the workload does, who uses it, and what main operational result matters, or ask for code or architecture docs.
- Record missing discoverable facts as `research/lookup` gaps, missing user decisions as `user input` gaps, and chosen defaults as `assumption` gaps.

### Confirm workload identity and intent

- Never assume a company name, product name, or industry vertical from opaque resource names or codes of a resource group.
- When the context has no confirmed application title, ask the user for the project or application title and optional industry first.
- Propose candidate classes of workload, goals, outcomes, and scope as tentative **Intent hypotheses**.
- Keep every Intent hypothesis tentative until the user confirms, edits, or rejects it.
- Ask only for user-owned decisions that available evidence cannot settle.
- Keep skipped decisions visible as explicit assumptions rather than silent omissions.

### Cover every user flow

- Build a single-parent tree with three layers under the root entity:
  1. **User flows**: virtual entities that describe what callers or operators rely on.
  2. **System components**: virtual entities under each user flow named by functional role, not by Azure service type.
  3. **Azure resource entities**: leaf entities under each system component bound to concrete Azure resource IDs, named clearly and uniquely with technical resource names.
- Keep the model small enough to read at a glance. Group similar user actions into one flow and keep related signals together on one entity.
- Give an entity its own node only when it has distinct user meaning, ownership, impact, health objective, or alert routing.
- Separate synchronous interactive user flows from asynchronous queue, stream, event, indexing, or batch system flows.
- Give each flow its own component and resource copies when flows share infrastructure, so each flow keeps independent rollup and thresholds.
- Never restate one user flow as a single system component. Avoid virtual entities with only one virtual child, except a system component over its single Azure resource entity.
- Keep observability sources (Log Analytics workspaces, Application Insights components, web tests) and infrastructure noise (network interfaces, disks, virtual networks, diagnostic settings, action groups) outside workload entities unless the user asks to model them.
- Never drop a flow because it lacks custom telemetry. Back it with platform metrics of its resources and record the missing flow-level signal as a gap.
- Model deployed or default-enabled capabilities. List disabled optional features under excluded items so the user can opt them in.
- When updating an existing model, preserve existing entity names so health history remains intact. Mark parent or child changes as relationship replacements because Azure treats relationships as immutable.

### Account for every resource and impact

- Conserve every discovered resource. Map each resource to a component, record an explicit user exclusion with its reason, or classify it as an observability source or infrastructure noise.
- Never drop or deselect an in-scope resource silently to satisfy a validation gate.
- Disambiguate multiple discovered resources of the same Azure resource type individually by resource name and observed evidence. Never collapse distinct instances into one combined decision.
- Enumerate all realistic ingress-to-compute paths when edge or gateway tiers coexist with multiple compute tiers.
- Separate distinct messaging brokers, transactional databases, and object stores by actual role.
- Use `Standard` impact for required critical-path dependencies, `Limited` impact for degraded-only or secondary dependencies, and `Suppressed` impact only when the user wants visibility without parent rollup.
- Apply an impact edit only to the named resource instance and keep its component and resource binding impact aligned. Never downgrade or alter sibling resources automatically.

### Define signals

- Build signals on data that exists today: Azure Monitor platform metrics and existing Log Analytics or Application Insights tables.
- Verify that every leaf entity has at least one signal, and never copy a child signal onto a parent entity.
- Start with simple failure or availability signals on components that serve a flow, and add latency, throttling, or capacity signals where user objectives require them.
- Write query signals so quiet periods return a numeric zero rather than empty results, preventing false `Unknown` states.
- Avoid metric dimension filters that emit no data during healthy operation. Pair traffic-dependent signals with a signal that reports during quiet windows.
- Return measured values from queries and keep thresholds inside evaluation rules so rules stay tunable per entity.
- Bind every stated flow objective (availability, latency, freshness, or error rate) to a concrete signal that measures it, or record an explicit `unmeasured` gap.
- Do not use hardcoded preset target ladders or fixed threshold values. Ask for numeric targets and units that match each metric's unit, and mark any proposed starting value as an `assumption`.
- Preserve every number that the user gives without substitution. Treat user-provided numbers as confirmed user input, never as assumptions.
- Treat signals that require new application instrumentation as `user input` gaps that name the code change, and pair them with existing signals so entities do not start `Unknown`.

### Check failure scenarios and alerts

- Walk through representative failure scenarios across the tree. Confirm that rollup produces the expected state on each affected flow and on the root entity.
- Inspect existing alert rules in scope when readable. Present multiple candidate rules to the user, record incomplete reads as `research/lookup` gaps, and never guess an action group.
- Check coverage before finishing: every flow has underlying signals, every leaf entity has at least one signal, every stated objective has a measuring signal or `unmeasured` gap, every discovered resource is accounted for, and every entity has one parent.

### Produce the plan and modelspec

- When working in a repository, read [templates/modelspec.md](templates/modelspec.md) and [templates/plan.md](templates/plan.md). Write only `modelspec.md` and `plan.md` in the folder for health models (`docs/healthmodel/` by default).
- Treat `modelspec.md` as structured technical source: stable identities, explicit provenance, exact signal specs, and gaps with minimal prose.
- Write `plan.md` in plain language for stakeholders: plain entity names, readable tables, clear diagram, concrete failure scenarios, and a short assumptions list. Keep technical names on Azure resource boxes only.
- When running inside a hosted builder application, supply structured domain state and let the host handle presentation and document projection.
- Once the user accepts the plan, point to `healthmodel-build` to verify signals against live data and deploy the model.

## Rules that keep the user safe

- Planning is strictly read-only toward Azure. Change no Azure resources during planning.
- Keep verified Azure evidence, inferred hypotheses, user decisions, and assumptions separate at all times.
- Never invent resources, telemetry, or user commitments.
- Never silently drop resources or substitute user-chosen numbers.

