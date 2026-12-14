# Question Graph Research Summary

**Scope:** Synthesis of the eight question-graph research lenses completed on
30 November 2026. This summary governs the local playground contract only. It
does not define the production builder backend or authorize Azure writes.

## Shared model

First choose a workload class, then optionally an architecture flavor and any
known Azure types. The class and flavor are separate choices.
An **outcome** is the result a user or business wants, not an implementation.
A **scenario candidate** is a possible implementation or dependency pattern.
An outcome can suggest a scenario, but does not require that scenario.

Trace an outcome's own decisions, or separately explore a candidate:

`scenario candidate -> user or system flow -> component -> Azure resource -> signal/evidence -> health and policy decision -> planning question`

Generic outcomes have no Azure type requirements. A resource-specific outcome
is shown only when every requirement group matches at least one selected type.
A candidate needs a relevant workload class and at least one distinctive
trigger type. A complete type match is still a hypothesis, never a confirmed
architecture. Reader evidence can resolve factual gaps only. A proposed value
remains an assumption until an accountable user accepts it, and an accepted
value is still not live telemetry verification.

The local graph schema is `2.0.0` because workload classes, scenario triggers
and outcome requirements change its graph contract. The serialized planning
question contract is unchanged. Unread Reader evidence starts Unknown.

## Decision boundaries

| Concept | Resolved by |
|---|---|
| Resource identity, type, configuration, scope, and configured links | Inventory or direct Reader lookup |
| Platform availability, metric definitions, diagnostic destinations, control-plane history | Reader lookup with explicit observed, absent, denied, unsupported, or unknown state |
| Numeric signal availability, units, sample count, dimensions, and newest point | A scoped measurement |
| Workload outcome, critical route, failure meaning, objective, fallback behavior, ownership, alert policy, recipient, and consent | User intent |
| Reversible window, refresh, initial rollup proposal, or operating starting point | Visible assumption |

Reader-visible configuration is evidence about what exists. It is not proof
that a dependency is active, that a user flow matters, or that no missing
resource exists outside the readable scope.

## Scenario families

The graph uses six soft-unlock families:

1. Synchronous request path: edge, app, database, or cache.
2. Multi-region continuity: global entry, regional compute, and state that may
   be replicated.
3. API and queue: acceptance, durable processing, backlog, and completion.
4. Data ingestion: stream or pipeline to a named business destination.
5. Batch and finite work: schedule, execution, deadline, and output.
6. Managed AI: caller, model, retrieval, state, and answer policy.

Each family asks a disconfirming question before thresholds. The same
resource-type combination can support several architectures, while nearby
resources can be unrelated.

## Signal rules

- Prefer platform Resource Health only where the resource type is supported.
- For critical flows, pair a failure signal with an idle-emitting liveness or
  synthetic signal.
- Do not use filtered error metrics, percentiles, or ratios as the only signal
  until live probing proves quiet-period behavior.
- Scalar failure queries should return `0` when there is no matching event;
  never use a grouped time bin if the health signal reads one record.
- Align evaluation windows with source ingestion and probe cadence.
- Treat availability, failure, throttling, backlog, latency, saturation,
  dependency, and data-plane correctness as separate signal families.
- Preserve observation time, query scope, identity, unit, window, sample count,
  verification state, and evidence limitations.

## Unknown, impact, and rollup

Unknown is insufficient evidence. It must remain distinct from Healthy,
Unhealthy, absent, denied, and unsupported.

Child impact is an entity-level property across all parents:

- Standard propagates the child state.
- Limited maps child Unhealthy to parent Degraded.
- Suppressed leaves the child visible without changing its parent.

WorstOf treats Unknown as the lowest severity, so `ignoreUnknown: false` has no
effect under WorstOf. Use an explicit heartbeat or an appropriate
threshold-based strategy when missing evidence must escalate. Validate
rollup equality boundaries and all-Unknown cases in the target API.

## Alert policy

Alerts belong to entity states, not individual signals. A root-only Unhealthy
alert misses a Limited child failure when the root becomes Degraded.

Choose placement, alert states, severity, recipient, and existing-rule
disposition separately. Reader inventory can find rules and action groups but
cannot prove who owns the incident or who currently receives a notification.

No native health-model alert state represents Unknown. A desired
missing-evidence page needs a separate, explicit design.

## Question planning contract

The playground keeps graph-only metadata outside the serialized planner
question:

- `decisionKey` for semantic equivalence
- `dependsOn` for hard prerequisites
- `resolutionChannel`
- `answerState`
- `proposalMode`
- explainable priority factors

Question selection is:

1. Suppress resolved, Reader-answered, safely assumed, duplicate, unknown, and
   declined questions from the active round.
2. Deduplicate by decision semantics, not text or `gap_refs`.
3. Keep only questions on the selected outcome or scenario path.
4. Mark a question ready when all hard prerequisites are satisfied.
5. Rank ready questions by decision impact, downstream gain, uncertainty, and
   answer burden.
6. Show at most three ready questions in the active round.
7. Retain blocked, suppressed, and assumed decisions for inspection.

Unknown or declined suppresses another prompt for the current scope but does
not resolve the underlying gap.

## Experience contract

The playground pairs the typed graph with an inspectable question ledger:

- source basis and confidence stay separate;
- the focused trace shows the selected route, prerequisites, ready decisions
  and blocked decisions, with prerequisite-to-question arrows;
- the full map includes only compatible roots and selected-resource paths,
  groups topics into semantic lanes, and routes the selected node's links;
- pan, zoom, fit, drag, keyboard movement, reset and a node index are local;
  rearranged nodes snap into their lane without overlapping;
- scenario candidates show matched and missing prerequisites without changing
  the selected outcome;
- safe assumptions remain visible and rateable;
- the inspector exposes evidence, dependencies, status, and connections;
- mobile layout preserves the graph, controls, index, question path, and rating;
- JSON export captures workload class, architecture flavor, selected outcome,
  active focus, queue state, resource types, questions, and local review ratings.

Ratings tune the prototype. They are not production confidence or approval.

## Production integration boundary

The current production builder owns Task results, resource inventory, metric
observations, preview documents, session storage, and the final write
boundary. A future production implementation should add questions to that
accepted result and persist responses append-only. It should reuse the
existing plan graph and export surfaces rather than create a second plan store.

The playground deliberately does not implement backend persistence, response
submission, live Azure reads, or deployment.

## Research lenses

1. [Health-model ontology](01-health-ontology.md)
2. [Reader evidence](02-reader-evidence.md)
3. [Signal selection](03-signal-selection.md)
4. [Resource scenarios](04-resource-scenarios.md)
5. [Question priority](05-question-priority.md)
6. [Alert and rollup semantics](06-alert-rollup.md)
7. [Repository integration](07-repo-integration.md)
8. [Graph experience](08-graph-experience.md)
