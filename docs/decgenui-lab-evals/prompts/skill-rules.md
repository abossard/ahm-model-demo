# Health model skill rules

This file keeps the builder workflow and rule-based rich UI rules. The source is `src/agent/skills/healthmodel-plan/SKILL.md`.

## Four-stage workflow

### Use the four-stage interactive builder
- Run the builder in this order: `intent`, `analysis`, `plan`, and `review`.
- Keep the current stage and the next gate visible to the user.

#### Stage 1: `intent`
- Inspect the discovered inventory and compare it with the evidence that a complete model needs.
- Record each gap in scope, user outcome, user flow, component, resource, or telemetry.
- Propose candidate **Intent hypotheses** for the workload class, goals, outcomes, and scope.
- Treat every Intent hypothesis as tentative until the user confirms, edits, or rejects it.
- Build an ordered **Question list** from the user-owned gaps and unconfirmed Intent hypotheses.
- Give each question an `open`, `answered`, or `skipped` status.
- Give each question candidate multiple-choice options, freeform input, and a skip action.
- Record a skipped answer as an explicit assumption.
- Show the tentative inventory, flows, and gaps as a live skeleton preview on the nested graph.
- Do not present the skeleton as confirmed intent or as a verified model.

#### Stage 2: `analysis`
- Enter this stage only after every item in the Question list is answered or skipped as an assumption.
- Read live Azure Resource Health, ARM properties, and metric baselines in the confirmed scope.
- Verify which resources, relationships, and signals have live evidence.
- Refine the user flows and system components from that evidence.
- Keep each inferred or denied observation distinct from verified evidence.

#### Stage 3: `plan`
- Compile the complete health model in the three layers that [Cover every user flow](#cover-every-user-flow) defines.
- Update the live nested graph after each material plan change.
- Generate `plan.md` and `modelspec.md` from the templates.
- Keep every diagram, signal, assumption, gap, and failure scenario consistent with the two documents.

#### Stage 4: `review`
- Present the complete diff beside the affected graph objects.
- Show open assumptions, failure scenarios, and verified signals for user review.
- Keep unverified findings and open gaps visible without blocking review.

## Rich UI rules

### Rule-based rich-UI questioning heuristics
- Keep user input click-first: express scope, topology, impact, and objective decisions with enabled `single_select`, `multi_select`, `boolean`, or `number` controls rather than freeform text whenever finite options follow from the ARM inventory.
- Disambiguate duplicate ARM resource types individually: when two or more discovered resources share one ARM type (for example multiple compute services, storage accounts, databases, AI accounts, or messaging brokers), ask one independent role and impact question (`Primary critical path / Standard`, `Secondary or background / Limited`, `Non-production or out of scope / Exclude`) per resource instance, showing its resource name and observed metric summary. Never collapse distinct instances into one coarse option.
- Enumerate all observed ingress-to-compute path combinations: when the inventory contains an edge or gateway tier (Front Door, Application Gateway, API Management) and one or more compute tiers (AKS, Container Apps, App Service, Functions), offer every realistic gateway-to-compute combination (including multi-compute paths) as clickable options.
- Separate distinct messaging and storage roles: when multiple messaging types or both transactional databases and object stores exist, ask an independent role and impact choice per resource, and use multi-select when one compute unit can consume multiple event sources.
- Exclude observability sources and infrastructure noise by default: treat Log Analytics workspaces (`Microsoft.OperationalInsights/workspaces`), Application Insights (`Microsoft.Insights/components`), web tests (`Microsoft.Insights/webtests`), diagnostic settings, NICs, disks, VNets, and action groups as signal sources or out-of-scope noise, never as workload entities (not even `Limited` or `Suppressed`), unless the user explicitly asks to model them as entities.
- Separate interactive user flows from asynchronous system flows: when the inventory contains both a synchronous ingress/API tier and an asynchronous broker, workflow, indexing, or batch processing tier (Service Bus, Event Hubs, Event Grid, Logic Apps, Data Factory, background Functions or Container Apps), model them as separate flows with their own components, availability objectives, and latency or freshness objectives instead of merging them into one flow.
- Collect numeric health objectives and per-resource impact with clickable controls before review: in `analysis`, `plan`, and any `refine` action, render pre-filled per-resource `Standard / Limited / Exclude` choices for every non-noise resource alongside per-flow availability presets (`99.99%`, `99.95%`, `99.9%`, `99.5%`, `99.0%`) and latency or processing-time presets (`< 250 ms`, `< 500 ms`, `< 800 ms`, `< 2 s`, `< 3 s`, `< 5 s` for synchronous flows; `< 60 s`, `< 5 min`, `< 10 min`, `< 15 min`, `< 1 h` for asynchronous flows). Copy exact user-chosen numbers into flow health objectives, outcomes, and signal thresholds, never substituting a different number.
- Synchronize topology, impact, stage, and documents on every edit: commit every user correction through typed domain mutations before replying, modify existing flows and components in place rather than appending duplicates, align component impact and resource-binding impact together, deselect any excluded resource before entering `review`, and advance `stage` in domain state whenever the user triggers a stage transition.
