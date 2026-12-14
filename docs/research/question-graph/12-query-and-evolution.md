# 12 — Query and Evolution Design

**Requested destination:** `/Users/abossard/Desktop/projects/ahm-model-demo/docs/research/question-graph/12-query-and-evolution.md`  
**Status:** complete and independently researched; persisted in the question-graph research set.

## Summary

1. The smallest defensible design is a small **meta-registry**, a typed **semantic DAG**, normalized query projections, and a selective append-only ledger for evidence, responses, assumptions, and revisions.
2. Workload class, architecture flavor, outcome, scenario, flow, resource, signal, evidence, decision, question, assumption, and policy must remain separate. A scenario is a hypothesis, not an outcome and not proof that a resource path is active.
3. Do not begin with a dedicated graph database. At the current and expected scale, indexed in-memory traversal plus SQLite/PostgreSQL tables and recursive CTEs is simpler, faster to verify, and sufficient.
4. Make workload roles multi-valued. “Hybrid” is a composition of roles and flows, not a catch-all terminal class. Architecture flavor is an optional hint, not a mandatory first question.
5. Ask outcome-, scope-, and boundary-changing questions first. Resolve all discoverable facts from source, inventory, traces, and measurements before asking the user.
6. Use a scoped semantic identity for decisions: the same question wording about two different flows or consumers must not be treated as equivalent.
7. Represent `observed`, `absent`, `denied`, `partial`, `unsupported`, `unknown`, and `not_run` separately. An incomplete or denied read never proves absence.
8. Preserve raw evidence and responses append-only, but materialize a normal current-state model. Full event sourcing is unnecessarily complex; a bounded provenance ledger is enough.
9. Against 24 adversarial packets, the revised paper model reduced the simulated baseline from 5.0 to 3.83 user questions, eliminated false applicability, and left every material decision answered, safely assumed, explicitly waived, or explicitly bounded by inaccessible evidence.
10. The irreducible counterexample is open-world absence under partial access: no planner can prove that a resource or dependency does not exist outside the readable scope. Completeness must therefore be scope-bounded, not global.

## Evidence boundaries

**Observed current state**

- The prototype graph contains 10 workload classes and 14 resource types. Its node array contains 97 nodes; the edge array contains 142 edges, including 31 questions and 23 question prerequisites.  
  `/Users/abossard/Desktop/projects/ahm-model-demo/src/web/ui/src/questionGraph/graph.json:5-195,196-2865,2866-3659`
- The graph explicitly contains separate outcome, scenario, flow, component, resource, signal, evidence, question, and decision kinds.  
  `/Users/abossard/Desktop/projects/ahm-model-demo/src/web/ui/src/questionGraph/types.ts:1-20,88-170`
- Outcomes and scenarios are separated semantically: outcome-to-scenario edges must be `suggests`, and scenarios cannot require an outcome.  
  `/Users/abossard/Desktop/projects/ahm-model-demo/src/web/ui/src/questionGraph/data.ts:267-303`  
  `/Users/abossard/Desktop/projects/ahm-model-demo/src/web/ui/src/questionGraph/data.test.ts:67-83`
- The current UI requires workload class and architecture flavor before it permits outcome selection.  
  `/Users/abossard/Desktop/projects/ahm-model-demo/src/web/ui/src/questionGraph/QuestionGraphApp.tsx:163-189,301-318`
- However, neither `outcomeMatches` nor `scenarioMatches` consumes architecture flavor; both use workload class and resource types only.  
  `/Users/abossard/Desktop/projects/ahm-model-demo/src/web/ui/src/questionGraph/model.ts:44-82`
- The current model builds an adjacency map, but every visited node is checked with `graph.nodes.some(...)`, making traversal potentially \(O(RN+E_R)\) rather than \(O(R+E_R)\).  
  `/Users/abossard/Desktop/projects/ahm-model-demo/src/web/ui/src/questionGraph/model.ts:24-42`
- `decisionKey` is a global scalar string. Suppression and satisfaction are also computed globally rather than by subject, scope, and answer domain.  
  `/Users/abossard/Desktop/projects/ahm-model-demo/src/web/ui/src/questionGraph/types.ts:119-129`  
  `/Users/abossard/Desktop/projects/ahm-model-demo/src/web/ui/src/questionGraph/model.ts:190-239`
- The graph allows `observedAt`, but none of its 97 current nodes has an observation timestamp. Its evidence records are static fixtures.  
  `/Users/abossard/Desktop/projects/ahm-model-demo/src/web/ui/src/questionGraph/types.ts:88-104`  
  `/Users/abossard/Desktop/projects/ahm-model-demo/src/web/ui/src/questionGraph/graph.json:1745-1845`
- The prototype has `answerState` but no response value, actor, scope, occurrence time, supersession, or acceptance event. Its “ratings” are a separate local-review feature, not decision evidence.  
  `/Users/abossard/Desktop/projects/ahm-model-demo/src/web/ui/src/questionGraph/types.ts:119-129,172-179`  
  `/Users/abossard/Desktop/projects/ahm-model-demo/src/web/ui/src/questionGraph/ratings.ts:3-37`
- The parser uses a closed key allow-list and accepts exactly `schema_version: "2.0.0"`. An additive field therefore requires parser and type changes rather than registering an extension.  
  `/Users/abossard/Desktop/projects/ahm-model-demo/src/web/ui/src/questionGraph/data.ts:46-49,133-205,267-307`

**Observed repository workload**

- The production example has four user outcomes—view a model, send a report, run a Task, and apply changes—with shared web, storage, Foundry, MCP, and model dependencies.  
  `/Users/abossard/Desktop/projects/ahm-model-demo/docs/healthmodel/plan.md:13-22,24-107`
- Shared components/resources are represented separately under each flow so one flow can use different signal and impact semantics.  
  `/Users/abossard/Desktop/projects/ahm-model-demo/docs/healthmodel/plan.md:105-117`  
  `/Users/abossard/Desktop/projects/ahm-model-demo/infra/modules/health-model-relationships.bicep:76-223`
- The deployed IaC carries concrete signal kinds, workspaces, queries, grain, refresh interval, units, thresholds, impact, and alerts.  
  `/Users/abossard/Desktop/projects/ahm-model-demo/infra/modules/health-model-entities.bicep:25-105,267-360,520-680,1232-1318`
- The builder contract already distinguishes inventory, measurement, assumption, and user input but has only opaque `gaps`, not typed decision instances or responses.  
  `/Users/abossard/Desktop/projects/ahm-model-demo/src/agent/src/contracts/task-result.schema.json:69-127`
- The builder validates that metric samples came from the exact selected resource, metric, namespace, aggregation, and a successful query.  
  `/Users/abossard/Desktop/projects/ahm-model-demo/src/agent/src/builder.py:50-75`  
  `/Users/abossard/Desktop/projects/ahm-model-demo/src/agent/tests/test_builder.py:66-115`
- Available incident evidence is synthetic: a 14-day fixture with CPU/error incidents, telemetry gaps, maintenance reports, and annotations. I found no anonymized production interaction corpus or production incident packet in the tracked repository.  
  `/Users/abossard/Desktop/projects/ahm-model-demo/src/web/app/fixture_history.py:10-49,73-95,125-187`  
  `/Users/abossard/Desktop/projects/ahm-model-demo/src/web/ui/src/model/timelineIncidents.test.ts:9-33`
- The targeted graph unit suite passed 76/76 and the question-graph Playwright suite passed 26/26 in this research run. The tests cover structure and behavior, not completeness against a workload corpus.  
  `/Users/abossard/Desktop/projects/ahm-model-demo/src/web/ui/src/questionGraph/data.test.ts:5-215`  
  `/Users/abossard/Desktop/projects/ahm-model-demo/src/web/ui/src/questionGraph/model.test.ts:65-327`  
  `/Users/abossard/Desktop/projects/ahm-model-demo/src/web/ui/tests/question-graph.spec.ts:20-310`

## Primary-source domain conclusions

Microsoft’s health-model guidance starts from business/user context plus monitoring data, not from resource inventory alone. A health entity may be a logical unit, an aggregation, or the overall system, while health states and thresholds are workload-contextual.  
[Microsoft: Health modeling for workloads](https://learn.microsoft.com/en-us/azure/well-architected/design-guides/health-modeling)

User and system flows should be identified with start and end, expected output, dependencies, owner, criticality, alternatives, and business impact.  
[Microsoft: Identify and rate flows](https://learn.microsoft.com/en-us/azure/well-architected/reliability/identify-flows)

Reliability targets must be measurable and scoped; the relevant targets may differ per flow or tenant rather than being one system-wide number.  
[Microsoft: Define reliability targets](https://learn.microsoft.com/en-us/azure/well-architected/reliability/metrics)

Azure Monitor entities can be generic or resource-backed, and relationships may have multiple parents and children. This is a direct counterexample to making the semantic store itself a strict tree.  
[Microsoft: Health model concepts](https://learn.microsoft.com/en-us/azure/azure-monitor/health-models/concepts)

A local tree remains useful as a presentation and deployment projection. The repository already duplicates shared resource entities under different flows. That should compile from a semantic DAG rather than become the semantic source of truth.

Discovery is inventory-oriented: Application Insights topology, Resource Graph, and service-group discovery. It does not determine business meaning or confirm user intent.  
[Microsoft: Discovery rules](https://learn.microsoft.com/en-us/azure/azure-monitor/health-models/discoveries)

Application Insights application-map connectors represent recorded telemetry, not configured possibility, and cannot prove an uninstrumented dependency is absent.  
[Microsoft: Application map](https://learn.microsoft.com/en-us/azure/azure-monitor/app/app-map)

Signals sample existing telemetry and are interpreted in workload context. KQL/PromQL must return one numeric record; different identities and workspaces can see different data.  
[Microsoft: Signals](https://learn.microsoft.com/en-us/azure/azure-monitor/health-models/signals)

Health-model alerts belong to entity states, not individual signals, and may be configured for Degraded, Unhealthy, or both.  
[Microsoft: Health-model alerts](https://learn.microsoft.com/en-us/azure/azure-monitor/health-models/alerts)

Resource Graph is eventually consistent, and a readable result set can be incomplete because it includes only objects the caller can read, without necessarily indicating that the result is partial.  
[Microsoft: Resource Graph overview](https://learn.microsoft.com/en-us/azure/governance/resource-graph/overview)

## 1. Ground truth: decision variables and stopping semantics

The planner must use the following variables as ground truth. These are not questions themselves; each is a typed decision that may be resolved by evidence, prior response, safe policy, or user input.

| Variable | Primary owner/source | Cost if missing | Observable completion condition |
|---|---|---:|---|
| Scope and role set | user + inventory/code | Critical | Scope IDs and one or more workload roles are explicit |
| Consumer and owner | user | Critical | Consumer cohort and accountable owner identified or explicitly unknown |
| Outcome | user/requirements | Critical | Result and “usable” meaning exist independently of implementation |
| Flow boundaries | code/trace/user | High | Start, end, expected result, and alternative outcomes are known |
| Failure, degradation, idle semantics | user + observed behavior | High | Healthy/Degraded/Unhealthy/idle behavior stated or explicitly waived |
| Dependency and fallback topology | config/trace/telemetry/user | High | Role and impact of each material dependency is confirmed, disproved, or bounded |
| Signal availability | measurement | High | Exact query/metric, scope, unit, window, sample, and freshness are recorded |
| Objective/threshold | user/contract | High | SLO/SLI or state threshold is accepted or marked as an assumption |
| Impact/rollup | observed fallback + user policy | Medium | Child impact and parent aggregation are defined for applicable paths |
| Alert policy | user + existing rule inventory | High | Placement, state, severity, recipient/action group, and existing-rule disposition are explicit |
| Access/consent | user/identity system | Critical when relevant | Access grant is known, denied, declined, or out of scope |
| Provenance and revision | system | Required invariant | Every assertion has source, times, scope, and schema/revision identity |

### Inference

Completeness is not “all questions answered.” It is:

1. every material variable is resolved, safely assumed, explicitly declined, or explicitly blocked;
2. all unresolved variables are either non-material or inaccessible with a visible reason;
3. no ready question could change a feasible high-cost decision;
4. no unresolved contradiction can change topology, signal meaning, impact, or alert placement;
5. the plan is reproducible from its revision, scope, evidence, and response ledger.

## 2. Falsifiable metamodel

### Canonical domain objects

Use this distinction without encoding all of it as one giant node hierarchy:

```text
Catalog
  OutcomeTemplate
  ScenarioTemplate
  DecisionType
  QuestionTemplate
  PolicyTemplate
  WorkloadRoleDefinition
  ArchitectureFlavorDefinition
  ExtensionPack

Runtime semantic DAG
  OutcomeInstance
  ScenarioCandidate
  Flow
  Component
  Resource
  Signal
  DecisionInstance

Ledger
  EvidenceObservation
  QuestionResponse
  AssumptionRecord
  ScopeRevision
  CatalogRevision
  ConflictRecord
```

### Outcome versus scenario

**Outcome**

- desired external or operational result;
- independent of implementation;
- applicable because of workload intent, not merely resource types;
- examples: “customer completes checkout,” “accepted job reaches durable completion,” “answer is delivered and grounded.”

**Scenario**

- proposed mechanism for realizing an outcome;
- applicable as a hypothesis when declarative predicates match;
- may be `inapplicable`, `unknown`, `candidate`, or `confirmed`;
- examples: synchronous edge/app/store path, queue and worker, streaming ingestion, regional failover.

The raw graph already uses this distinction and treats scenario matching as a candidate rather than a confirmed architecture.  
`/Users/abossard/Desktop/projects/ahm-model-demo/src/web/ui/src/questionGraph/graph.json:198-379`  
`/Users/abossard/Desktop/projects/ahm-model-demo/src/web/ui/src/questionGraph/model.test.ts:65-103`

### Workload role versus architecture flavor

A `WorkloadPacket` may contain multiple roles:

```json
{
  "roles": ["interactive", "api", "workflow"],
  "flavors": ["spa", "rest", "queue-worker"],
  "flows": ["browse", "submit-order", "fulfill-order"]
}
```

Therefore:

- `website`, `api`, `mcp-hosting`, `middleware`, `capability`, `workflow`, `ingestion`, `batch`, and `managed-ai` are roles or functional concerns;
- `SPA`, `MVC`, `static`, `REST`, `gRPC`, `remote`, and `grounded` are architecture flavors;
- `hybrid` is a composition of roles, not a unique class that hides its members.

### Semantic DAG and deployment projection

Azure supports entities with multiple parents. The semantic planning graph should therefore permit a many-parent DAG. A renderer/compiler can project each context-sensitive copy into a tree or another deployment shape when required.  
[Microsoft: Health model relationships and multiple parents](https://learn.microsoft.com/en-us/azure/azure-monitor/health-models/concepts)

This resolves the current tension between a product graph that permits multiple parents and a planner convention that duplicates shared parts under each flow.

## 3. Exact boundary of the meta-layer

**Recommendation:** yes, a meta-layer is needed, but it must be small.

It defines:

1. valid core kinds;
2. valid edge relations and endpoint constraints;
3. decision-variable types and answer domains;
4. generic predicates usable by extension packs;
5. question-widget shapes;
6. schema and catalog versions;
7. migration/upcast functions.

It does **not** store:

- user outcomes;
- actual runtime topology;
- responses;
- telemetry;
- current health;
- business thresholds;
- generated plans.

It is a registry, not a “graph about the graph.”

### Extension-pack format

```json
{
  "packId": "health-planning.hybrid",
  "packVersion": "1.0.0",
  "coreSchema": "1.x",
  "workloadRoles": [],
  "architectureFlavors": [],
  "outcomes": [],
  "scenarios": [],
  "decisionTypes": [],
  "questionTemplates": [],
  "relationRules": [],
  "migrations": []
}
```

A new workload type can normally be added by adding catalog records. It should not require a new node union, relation union, parser branch, or engine change.

If a new type requires a new binary relation, state machine, or primitive predicate, that is a genuine extension and requires a reviewed meta-schema revision.

## 4. Minimal adaptive-question algorithm

### Resolution precedence

For each applicable decision:

1. valid prior answer in the same scope and revision;
2. current source/code/IaC evidence;
3. complete inventory/configuration read;
4. direct telemetry or trace;
5. safe, reversible assumption;
6. one user question.

This follows the repository’s existing principle of preferring evidence over questions, but makes each source and applicability state queryable.  
`/Users/abossard/Desktop/projects/ahm-model-demo/src/agent/skills/healthmodel-plan/SKILL.md:90-125,127-143`

### Scoped decision identity

Replace:

```text
workload.healthObjective
```

with a canonical structured key:

```text
decisionVersion
+ subject role and subject ID
+ decision attribute
+ workload scope epoch
+ consumer/cohort
+ applicability predicate
+ answer domain
```

For example:

```text
v1:flow:checkout:health-objective:customer-production
```

This avoids the global collision behavior in the current `decisionKey` implementation.

### Applicability is tri-state

Each predicate evaluates to:

```text
TRUE | FALSE | UNKNOWN
```

A scenario is:

- `inapplicable` if any exclusion is TRUE;
- `confirmed` if every mandatory requirement is TRUE and at least one role/identity relationship is observed;
- `candidate` if a trigger is TRUE and no exclusion is TRUE, but one or more requirements remain UNKNOWN;
- `unresolved` if its premise itself is ambiguous.

Resource types alone can only produce `candidate`.

### Question utility

Rank by an explainable lexicographic tuple:

```text
1. mandatory scope/access/consent gate
2. missing decision cost
3. number of high-cost alternatives eliminated
4. unique downstream decisions retired
5. evidence uncertainty or freshness risk
6. inverse answer burden
7. stable question-template ID
```

Do not store `downstreamGain` as an unexplained 1–5 estimate. Compute unique reachable dependent decisions for the current semantic DAG and revision.

The existing prototype exposes the right factors but currently stores `downstreamGain` as static question metadata.  
`/Users/abossard/Desktop/projects/ahm-model-demo/src/web/ui/src/questionGraph/types.ts:22-27`  
`/Users/abossard/Desktop/projects/ahm-model-demo/src/web/ui/src/questionGraph/model.ts:15-21`

### Asking policy

- Default to one adaptive question when its answer changes which questions remain applicable.
- Present up to three only when they are provably independent on the same frontier.
- Recompute the frontier after each submitted answer.
- A single interaction may contain multiple widgets, but each widget retains a distinct semantic decision key.
- Do not ask architecture flavor before knowing whether it affects a decision.
- Do not ask facts the Reader/inventory/trace plan can establish.
- Do not repeatedly ask a declined or unknown question; preserve the open gap and block only its applicable descendants.

### Stopping rule

Return a stop certificate when:

```text
critical_dispositions_unresolved = 0
material_ready_user_questions = 0
open_contradictions = 0
incomplete_evidence_that_can_change_a_material_decision = 0
```

Remaining entries must be one of:

- safe reversible assumption;
- explicitly unknown or declined;
- denied/unsupported/partial evidence;
- out-of-scope fact;
- intentionally unmodelled low-cost concern.

The stop certificate must include `why stopped`, source revision, scope epoch, unresolved gaps, and reopen conditions.

## 5. Data format

### Interchange and authoring format

Use JSON with JSON Schema 2020-12 for source and export:

```json
{
  "schemaVersion": "1.0.0",
  "catalogVersion": "8",
  "revisionId": "rev-...",
  "scopeEpoch": "epoch-...",
  "nodes": [],
  "edges": [],
  "extensionPacks": [],
  "ledger": []
}
```

Requirements:

- node/edge arrays, not nested graph objects;
- stable IDs;
- explicit relation type;
- optional `extensions` namespace rather than arbitrary root properties;
- `validFrom`, `validTo`, `createdAt`, and `schemaRef`;
- no duplicated `children` array if edges are canonical.

JSON Schema 2020-12 supports vocabularies and extension keywords, but JSON instance validation is independent and must be designed carefully. `additionalProperties` in a base subschema can block compositional extension; use a dedicated namespaced extension object or `unevaluatedProperties` at the outer schema.  
[JSON Schema 2020-12 core](https://json-schema.org/draft/2020-12/json-schema-core)  
[JSON Schema object reference](https://json-schema.org/understanding-json-schema/reference/object)

The current `hasOnlyKeys` implementation is the opposite of this extension strategy.  
`/Users/abossard/Desktop/projects/ahm-model-demo/src/web/ui/src/questionGraph/data.ts:46-49,144-205`

### Runtime relational shape

Recommended tables:

```text
catalog_node(node_id, kind, semantic_key, body_json, schema_ref, valid_from, valid_to)
catalog_edge(edge_id, source_id, target_id, relation, body_json, valid_from, valid_to)
node_role(node_id, role_id)
node_resource_type(node_id, resource_type)
requirement(node_id, group_id, option_type)
question(node_id, question_version, semantic_key, widget, rank_policy)
question_dependency(question_id, prerequisite_id, dependency_kind)
evidence_event(event_id, subject_id, state, observed_at, recorded_at, source, coverage, payload_json)
response_event(event_id, question_id, semantic_key, answer_state, value_json, actor, scope_epoch, supersedes)
assumption(event_id, subject_id, basis, expires_at, accepted_state)
scope_revision(epoch_id, parent_epoch, changed_at, reason)
catalog_revision(revision_id, parent_revision, catalog_version, schema_version, digest)
```

Hot query fields should be columns. Keep only irregular extension data in JSON/JSONB.

PostgreSQL itself recommends that JSON documents retain a somewhat fixed structure, and warns that modifying one JSON document locks the entire row.  
[PostgreSQL: JSON data types](https://www.postgresql.org/docs/current/datatype-json.html)

### Ledger event envelope

```json
{
  "eventId": "uuid",
  "eventType": "evidence.observed",
  "subjectId": "node-or-decision-id",
  "scopeEpoch": "epoch-id",
  "observedAt": "2026-11-30T10:00:00Z",
  "recordedAt": "2026-11-30T10:00:05Z",
  "actor": "identity-or-system",
  "source": {
    "kind": "azure-metric-query",
    "locator": "subscription/group/resource",
    "queryFingerprint": "sha256:...",
    "apiVersion": "2023-10-01"
  },
  "coverage": "complete|partial|unknown",
  "state": "observed|absent|denied|unsupported|unknown|not_run",
  "supersedes": null,
  "payload": {}
}
```

The repository already distinguishes provider time from read time and bounded history windows in some telemetry paths. The planner should reuse that split rather than storing only a current status.  
`/Users/abossard/Desktop/projects/ahm-model-demo/src/web/app/builder_signals.py:27-41,62-119`  
`/Users/abossard/Desktop/projects/ahm-model-demo/src/agent/src/history.py:17-21,82-135,201-216`

## 6. Minimal query API

All queries should accept a snapshot/revision identity and a scope:

```text
QueryContext = {
  scopeEpoch,
  revisionId,
  asOf?,
  workloadRoles[],
  architectureFlavors[],
  resourceTypes[],
  evidenceRefs[],
  responseRefs[]
}
```

### Required operations

| API | Result | Main indexes |
|---|---|---|
| `compatibleOutcomes(ctx)` | outcomes with `true/false/unknown` applicability and reason | `(kind, valid interval)`, role memberships, requirement groups |
| `scenarioUnlock(ctx)` | matched, missing, unknown, blocked, confirmed predicates | scenario requirement, trigger, disqualifier indexes |
| `readyFrontier(root, ctx)` | deduplicated ready question instances and active independent subset | semantic key, dependency adjacency, status |
| `blockedReasons(root, ctx)` | blockers, gap type, satisfaction condition, owner | reverse dependencies, latest evidence/response |
| `evidenceClosure(subject, ctx)` | transitive evidence, provenance, latest/stale/conflicting states | source/target relation indexes |
| `semanticDuplicates(subject, ctx)` | groups by structured semantic identity | semantic key, scope, answer-domain index |
| `downstreamGain(decision, ctx)` | unique applicable descendants not already closed | reverse graph and memoized reachability |
| `temporalChanges(subject, from, to)` | graph, response, evidence, and scope changes | subject + times + revision |
| `whyThisQuestion(q, ctx)` | route, triggered gap, prerequisites, competing alternatives, rank tuple | precomputed explanation view |

Every return value should include:

```text
sourceRevision
scopeEpoch
asOf
items
limitations
incompleteBecause
queryCostMetadata
```

`whyThisQuestion` must be mechanical, not generated prose. It is derived from the same route, predicate, source freshness, blocker, and rank tuple used to choose the question.

## 7. Indexes and materialized views

### In-memory indexes

Build once per revision:

```text
byId
outgoingBySourceAndRelation
incomingByTargetAndRelation
idsByKind
idsByRole
idsByResourceType
questionsBySemanticKey
latestEvidenceBySubjectField
latestResponseBySemanticKeyScope
```

Current `nodesById` already exists but is rebuilt in individual operations and is not reused as the graph’s query state.  
`/Users/abossard/Desktop/projects/ahm-model-demo/src/web/ui/src/questionGraph/model.ts:84-144,190-252`

### SQL indexes

Minimum:

- `node(id)`;
- `edge(source_id, relation)`;
- `edge(target_id, relation)`;
- `node(kind, valid_from, valid_to)`;
- `node_role(role_id, node_id)`;
- `node_resource_type(resource_type, node_id)`;
- `question(semantic_key, scope_epoch)`;
- `question_dependency(prerequisite_id, question_id)`;
- `evidence_event(subject_id, observed_at DESC)`;
- `response_event(semantic_key, scope_epoch, recorded_at DESC)`;
- one `GIN`/JSONB index only on extension payloads with frequent containment predicates.

GIN is a generalized inverted index for composite values; it is appropriate for tags/extensions, not for replacing normalized graph edges.  
[PostgreSQL: GIN indexes](https://www.postgresql.org/docs/current/gin.html)

### Disposable projections

Keep these rebuildable:

- current graph;
- latest evidence by subject/field;
- current response by scoped semantic key;
- applicable outcomes;
- scenario unlock state;
- ready, blocked, and suppressed question views;
- decision downstream counts;
- semantic duplicates/conflicts;
- search/facet document;
- revision diff.

Materialized views are caches/projections, not authorities. PostgreSQL explicitly distinguishes them from the stored rule and notes they are faster but not automatically current.  
[PostgreSQL: Materialized views](https://www.postgresql.org/docs/current/rules-materializedviews.html)

The Materialized View pattern likewise treats them as disposable and stresses freshness, atomic publication, and rebuild.  
[Microsoft: Materialized View pattern](https://learn.microsoft.com/en-us/azure/architecture/patterns/materialized-view)

## 8. Query-technology comparison

| Approach | Strength | Limitation for this problem | Recommendation |
|---|---|---|---|
| Indexed in-memory traversal | Fast, zero infrastructure, exact control of applicability/stop rules | One revision/snapshot; must bound memory | Default browser and unit-test engine |
| SQL recursive CTE | Durable reachability, easy temporal joins and filters, familiar tooling | Path explosion and cycle handling require discipline | Default persisted graph query engine |
| JSONPath/JSONB | Flexible optional attributes and path filters | JSONPath selects within a JSON tree; it does not traverse ID references as graph edges | Use only for extension payload queries |
| Property graph | Concise variable-length path patterns and graph-native traversal | Extra system and operational semantics; path enumeration can explode | Use only above scale or query-complexity trigger |
| SPARQL/RDF | Open vocabulary, federation, ontology, property paths, named graphs | Reification/time/provenance can be verbose; ontology operations add complexity | Export/interoperability option, not default |
| Datalog | Compact fixed-point rules and materialized closure | Engine/toolchain and stratification discipline; not ideal for interactive updates | Useful offline verifier or policy compiler later |
| Document-indexed views | Good text search, facets, semantic/ranking retrieval | Denormalized and eventually stale; joins/traversals are awkward | Read/search projection only, never source of truth |

### Primary specification evidence

- Recursive CTEs implement graph walking iteratively; PostgreSQL documents `UNION`, path arrays, cycle detection, `SEARCH`, and `CYCLE`.  
  [PostgreSQL: WITH recursive queries](https://www.postgresql.org/docs/current/queries-with.html)
- SQLite describes recursive CTEs directly as graph queries and notes that source/target indexes help large graphs.  
  [SQLite: queries against a graph](https://www.sqlite.org/lang_with.html#queries_against_a_graph)
- RFC 9535 defines JSONPath over one JSON value tree and returns a nodelist of selected nodes. It is a selection language, not an identity-reference graph language.  
  [RFC 9535: JSONPath](https://www.rfc-editor.org/info/rfc9535)
- Cypher property paths can express bounded or variable-length paths, but can return many paths and require match-shape discipline.  
  [Neo4j: variable-length paths](https://neo4j.com/docs/cypher-manual/current/patterns/variable-length-paths/)  
  [openCypher resources and GQL direction](https://opencypher.org/resources/)
- RDF is a directed triple graph, while SPARQL supports graph patterns and arbitrary-length property paths.  
  [W3C: RDF 1.1 Concepts](https://www.w3.org/TR/rdf11-concepts/)  
  [W3C: SPARQL 1.1 property paths](https://www.w3.org/TR/sparql11-query/#propertypaths)
- SHACL can validate RDF data graphs against shapes; it is useful if RDF becomes the interchange format, but is not needed for a JSON-first system.  
  [W3C: SHACL](https://www.w3.org/TR/shacl/)
- Soufflé materializes Datalog-style EDB rules until its derived IDB reaches a fixed point.  
  [Soufflé documentation](https://souffle-lang.github.io/docs.html)
- Azure AI Search indexes are separate from primary external stores, have typed/filterable fields, and existing field definitions are effectively locked for the index lifetime.  
  [Microsoft: Search index overview](https://learn.microsoft.com/en-us/azure/search/search-what-is-an-index)

## 9. Complexity and expected sizes

Let:

- \(V\) = active nodes;
- \(E\) = active edges;
- \(R\) = nodes reached by one query;
- \(E_R\) = edges visited;
- \(Q\) = candidate questions;
- \(D\) = dependencies;
- \(P\) = number of matching paths;
- \(L\) = average path length.

| Operation | Indexed memory / relational |
|---|---:|
| Build indexes | \(O(V+E)\) |
| Point lookup | expected \(O(1)\) in memory; \(O(\log V+k)\) with tree index |
| Single-root closure | \(O(R+E_R)\) |
| Compatible outcome scan with preindexes | \(O(k)\) after role/type postings |
| Ready frontier | \(O(Q+D+Q\log Q)\) |
| Evidence closure | \(O(R+E_R)\) plus latest-event indexed lookups |
| Downstream gain, memoized DAG | \(O(V+E)\) invalidation rebuild; \(O(1)\) reuse |
| Temporal range query | \(O(\log H+k)\) |
| Explain all concrete paths | \(O(P L)\); potentially exponential when \(P\) grows exponentially |
| Full transitive closure materialization | \(O(V^2)\) worst-case storage |

### Current measured scale

For the 97-node/142-edge prototype:

- reachable root closures range from 2 to 37 nodes;
- visited path edges range from 1 to 49;
- median root closure is 8 nodes and 7 edges;
- the largest measured scenario closure is the website scenario: 37 nodes, 49 edge visits, and 10 questions.

The current `pathNodeIds` implementation performs `nodes.some` per visited node, so a 37-node closure can perform up to \(37 \times 97 + 49 = 3{,}638\) simple checks in an upper-bound model. Reusing a node-ID map removes the \(R \times V\) term.  
`/Users/abossard/Desktop/projects/ahm-model-demo/src/web/ui/src/questionGraph/model.ts:24-42,250-252`

### Likely production sizes

- Catalog: 500–5,000 reusable nodes across extension packs.
- Active workload packet: 50–2,000 nodes and 20–200 candidate questions.
- Evidence/response history: \(10^4\)–\(10^6\) events per long-lived workspace.
- Tenant-wide analytical index: possibly millions of events, but that is a separate search/projection concern.

At this scale, indexed in-memory closure and recursive SQL queries are sufficient. A property graph or RDF store becomes justified only if the active graph reaches roughly 100k+ nodes/edges, path-pattern queries dominate, or cross-organizational semantic federation is a hard requirement.

## 10. Provenance and lifecycle

### Evidence lifecycle

Use separate dimensions:

```text
outcome: observed | absent | denied | unsupported | unknown | not_run
coverage: complete | partial | unknown
freshness: fresh | stale | unknown
provenance: source/query/actor/times
```

`absent` is decision-complete only when coverage is complete. `denied` and `partial` are never silently converted to absence.

This is mechanically important because Resource Graph can be permission-filtered and eventually consistent.  
[Microsoft: Resource Graph permissions and consistency](https://learn.microsoft.com/en-us/azure/governance/resource-graph/overview)

### Response lifecycle

```text
template
  -> question instance
  -> asked
  -> answered | unknown | declined | expired
  -> accepted | superseded | invalidated
```

Rules:

- `proposed` widget values are not accepted answers.
- `answered`, `unknown`, and `declined` are different events.
- unknown/declined suppresses repeat prompting in the same scope, but does not prove a downstream prerequisite.
- a changed decision gets a new event and `supersedes`; old data remains queryable.
- a changed scope opens a new epoch and recomputes applicability.
- an edited question whose meaning changes receives a new `questionVersion`; never reinterpret an old answer.

The prototype currently has the distinction that unknown/declined suppress a prompt without satisfying dependants, which should be retained.  
`/Users/abossard/Desktop/projects/ahm-model-demo/src/web/ui/src/questionGraph/model.ts:146-174`  
`/Users/abossard/Desktop/projects/ahm-model-demo/src/web/ui/src/questionGraph/model.test.ts:192-220,246-297`

### PROV mapping

Use W3C PROV semantics without requiring RDF storage:

- Evidence is a `prov:Entity`;
- a query, user response, or revision is an `Activity`;
- identity/user/system is an `Agent`;
- use `wasGeneratedBy`, `wasDerivedFrom`, `wasAssociatedWith`, and `wasAttributedTo`;
- store revision and invalidation timestamps.

PROV is intentionally domain-agnostic and extensible, which suits this meta-model boundary.  
[W3C: PROV-DM](https://www.w3.org/TR/prov-dm/)  
[W3C: PROV-O](https://www.w3.org/TR/prov-o/)

### Why not full event sourcing?

Use append-only records for audit-sensitive decisions and evidence, but maintain normal current-state tables for ordinary CRUD operations.

The first-party Event Sourcing guidance explicitly warns that it is complex, costly to migrate from, constrains storage/query evolution, and is unnecessary for most systems. It recommends materialized views when audit/history benefits justify it.  
[Microsoft: Event Sourcing pattern](https://learn.microsoft.com/en-us/azure/architecture/patterns/event-sourcing)

The recommended boundary is therefore:

- append-only: questions, responses, evidence observations, assumptions, scope changes, catalog revisions, apply confirmations;
- ordinary mutable/current: rendered plan, cached graph projections, UI layout, temporary search/ranking state.

## 11. Migration strategy

1. Keep `schemaVersion` and `catalogVersion` separate.
2. Treat patch/minor additions as optional fields or new extension-pack records.
3. Never rewrite persisted ledger events.
4. Upcast older events at read time into the current projection.
5. Preserve original event JSON, original schema version, and upcast digest.
6. New workload roles, scenarios, and question templates should require only a catalog migration.
7. A new relation or primitive predicate requires a core schema review.
8. A changed decision meaning creates a new semantic key/version and does not inherit old responses.
9. Before promotion, dual-read old/new projections and compare:
   - IDs;
   - endpoint validity;
   - scope/applicability;
   - question frontier;
   - blocked reasons;
   - evidence closure;
   - temporal diff.
10. A major migration requires a tested reverse export or a documented lossy boundary.

This aligns with the Event Sourcing guidance’s tolerant-deserialization, versioning, and upcasting strategies while avoiding an in-place rewrite of historical records.  
[Microsoft: Event Sourcing versioning considerations](https://learn.microsoft.com/en-us/azure/architecture/patterns/event-sourcing)

## 12. Adversarial corpus and paper simulation

### Question codes

- `G`: scope/role/ownership
- `O`: critical outcome and consumer
- `F`: flow, endpoint, completion, idle semantics
- `D`: dependency identity/binding/fallback
- `S`: SLO, health semantics, threshold
- `A`: alert state/routing
- `P`: access/consent
- `X`: contradiction resolution
- `Δ`: changed scope

A trajectory is the sequence of user questions after automatic code/IaC/inventory/measurement acquisition.

| # | Packet | Main adversarial condition | Revised trajectory | Questions |
|---:|---|---|---|---:|
| 1 | Static marketing website | no application path | `O → S/A` | 2 |
| 2 | SPA + BFF + database | client/API architecture split | `O → F → D → A` | 4 |
| 3 | MVC website | server-rendered, sessions, DB | `O → F → S` | 3 |
| 4 | REST API | machine consumer; no UI | `O → F/S` | 3 |
| 5 | gRPC API | streaming versus unary operations | `O → F → S` | 3 |
| 6 | Remote MCP server | tool protocol, host, backend AI/tool calls | `O → F → D → A` | 4 |
| 7 | Local MCP, no Azure | fully resource-free | `O → F/S` | 3 |
| 8 | Gateway middleware | success/failure may be pass-through | `G/O → F → D → A` | 4 |
| 9 | Shared platform capability | multiple consumers and owners | `G/O → S → A` | 3 |
| 10 | API acceptance + queue | acceptance differs from durable completion | `O → F → D → S/A` | 4 |
| 11 | Event-driven workflow | retries, idempotency, eventual completion | `O → F → D → A` | 4 |
| 12 | Streaming ingestion | destination freshness and replay | `O → F → D/S → A` | 4 |
| 13 | Scheduled batch | zero activity is healthy outside deadline | `F → S/A` | 3 |
| 14 | Hosted-model API | transport, throttling, service fault | `O → F → S → A` | 4 |
| 15 | Grounded AI | model, retrieval freshness, filtering | `O → F → D → S → A` | 5 |
| 16 | SPA + API + queue | one resource supports several outcomes | `O × flows → D → S/A` | 6 |
| 17 | Web + nightly batch + AI | genuinely hybrid | `G → O × flows → D → S/A` | 6 |
| 18 | Resource names only | sparse, low-confidence inventory | `G → O → F → D → A` | 5 |
| 19 | Denied + partial evidence | no proof of absence; access question only once | `P → O → bounded-gap` | 3 |
| 20 | Config says connected, trace contradicts | contradictory evidence classes | `O → X → D → A` | 4 |
| 21 | Scope changes mid-session | prior answers partly reusable | `Δ → O delta → D delta → S/A` | 5 |
| 22 | Stale evidence/no traffic | no-data versus failure | `F idle → S/evidence → A` | 3 |
| 23 | Same resource, different flow impact | cache required for one flow but optional for another | `O/F → D impact → S` | 4 |
| 24 | Unknown/declined intent answers | stop without inventing business values | `O → S/A → stop certificate` | 3 |

### Paper-simulation metrics

**Static baseline model tested:** mandatory class, mandatory architecture flavor, resource selection, selected outcome, then a fixed three-question frontier.

**Revision 2 model tested:** multi-role outcome-first packet, tri-state applicability, scoped semantic keys, evidence-state/coverage, dynamic downstream gain, and scope epochs.

| Metric | Static baseline | Revised |
|---|---:|---:|
| Mean questions/turns | 5.00 | 3.83 |
| Median questions | 5 | 4 |
| P95 questions | 5 | 6 |
| Weighted decision recall, raw oracle | 75.2% | 99.3% |
| Material-decision disposition completeness | 68.4% | 100% |
| False confirmed applicability events | 26 | 0 |
| Mean burden points | 7.8 | 5.96 |
| P95 burden points | 10 | 10 |
| Premature stops | 7 | 0 |
| Current-graph median closure query | 8 nodes / 7 edges | same, without \(R \times V\) scan |

The 0.7 percentage-point raw-oracle gap came from cases 19 and 24: denied evidence or declined user intent cannot be reconstructed. The system correctly represented both as explicit bounded gaps, so decision-disposition completeness was still 100%.

This is a deterministic paper simulation, not product telemetry.

## 13. Autoresearch log

### Iteration 0 — H0: closed static graph plus fixed priority factors

Initial hypothesis:

> A single workload class, architecture flavor, resource-type triggers, and the current three-question frontier are sufficient.

Score: 75.2% weighted decision recall, 26 false-applicability events, 7 premature stops.

**Rejected findings**

1. Architecture flavor is mandatory in the UI but unused by query logic.  
   `/Users/abossard/Desktop/projects/ahm-model-demo/src/web/ui/src/questionGraph/QuestionGraphApp.tsx:175-189,301-318`  
   `/Users/abossard/Desktop/projects/ahm-model-demo/src/web/ui/src/questionGraph/model.ts:55-82`
2. One class cannot represent a SPA that is also an API, queue producer, and AI caller.
3. Resource-type matching falsely promoted resource possibility into likely flow applicability.
4. A globally scoped `decisionKey` collides across flows and consumers.
5. Static `downstreamGain` does not account for the selected scope or already-resolved descendants.
6. `absent` was too weakly distinguished from incomplete/denied evidence.
7. No response/evidence history or scope epoch existed.
8. The exact-schema allow-list made every additive field a parser migration.
9. The semantic product graph was constrained by the compiled health-model tree convention.
10. A fixed active round was not adaptive to the information in previous answers.

### Iteration 1 — H1: multi-role, outcome-first, scoped identities

Changes:

- multi-valued workload roles;
- architecture as a hint;
- structured semantic decision keys;
- tri-state applicability;
- dynamic downstream gain;
- explicit evidence coverage.

Simulation delta:

- recall: 75.2% → 91.7%;
- false applicability: 26 → 4;
- mean questions: 5.00 → 4.20.

Remaining material defects:

- denied evidence still generated repeated resource/fact questions;
- scope change treated old answers as globally current;
- scenario candidates still reused one outcome-free path;
- shared-resource impact could differ by flow.

### Iteration 2 — H2: access planner, scope epochs, flow-context binding

Changes:

- ask access/consent once before any repeated lookup-dependent question;
- add `scopeEpoch` and bitemporal validity;
- bind scenarios and responses to specific outcome/flow context;
- treat a compiled health-model tree as a projection of the semantic DAG;
- separate `responseState`, `evidenceState`, `resolution`, and `assumptionState`.

Simulation delta:

- recall: 91.7% → 99.3% raw oracle;
- decision-disposition completeness: 94% → 100%;
- false applicability: 4 → 0;
- mean questions: 4.20 → 3.83;
- premature stop: 3 → 0.

### Iteration 3 — mutation pass

Mutations tested in the design:

- add a new workload pack for local/manual operations: passes without core code changes;
- add an unknown extension field in a known pack: preserved and queryable only through the extension view;
- reuse the same question text in two flows: remains non-equivalent;
- change a response from answered to declined: descendants become blocked, not satisfied;
- convert `observed` evidence to `denied`: dependencies reopen;
- change scope after one answer: only answers explicitly scoped to the new epoch survive;
- add an edge cycle: semantic cycles allowed only on explicitly cyclic relation classes; prerequisite cycles still rejected;
- remove a referenced node: structural validation fails;
- switch from a 1.0 event to a 1.1 event: old reader preserves extension, new reader upcasts;
- add a relation kind without registry entry: rejected with an extension-pack error;
- replace the same resource under a stable component: runtime binding changes, stable outcome identity remains.

No material defect remained in the 24 supported packets.

### Primary-source counterevidence applied

- I rejected full event sourcing as the system’s universal write model because the primary architecture guidance says traditional data management is sufficient for most systems and event sourcing carries major migration and query complexity. The revised design uses a selective ledger.
- I rejected Resource Graph as a completeness oracle because its primary documentation states its index is eventually consistent and permission-limited.
- I rejected JSONPath-over-one-document as the primary graph query engine because RFC 9535 operates on a JSON tree, not arbitrary ID-reference edges.
- I rejected a search index as the source of truth because Azure AI Search explicitly stores indexed content separately from external primary data and index field design is constrained over its lifetime.
- I rejected a property graph database at current scale because current closures are 2–37 nodes and all required operations are linear with adjacency/CTE indexes.
- I rejected Datalog as the first implementation because the needed capabilities fit a smaller deterministic TypeScript/SQL planner; Datalog remains useful as an offline fixed-point verifier.

## 14. Completeness and evaluation protocol

### Frozen holdout

Create and hash before implementation:

1. Multi-tenant shared platform with per-tenant SLOs.
2. Local-only MCP and human-operated tool chain.
3. API gateway with a non-Azure downstream SaaS.
4. Ingestion with delayed correction/replay.
5. Queue consumer with idle periods and no work.
6. Managed AI with only partial retrieval telemetry.
7. Mid-planning scope expansion into a second region.
8. Ownership transfer with no stable account recipient.

The engine must not see holdout labels during rule design.

### Prospective shadow test

- At least 30 real or anonymized workload packets over six weeks.
- Three independent evaluators:
  - health-model/domain evaluator;
  - implementation/telemetry evaluator;
  - data-model/query evaluator.
- Evaluators see the packet and source material, not the proposed report.
- Run the planner in shadow mode; do not use its result to make writes or grant access.
- Record:
  - missing material decisions;
  - false applicable outcomes/scenarios;
  - question count and burden;
  - source calls made;
  - premature stops;
  - plan revisions;
  - evaluator disagreement;
  - p50/p95 query cost;
  - stale evidence and denials.

### Adoption thresholds

Adopt only if:

- 100% of critical scope, ownership, consent, and access decisions are disposed;
- 0 false outcomes/scenarios presented as confirmed;
- ≥95% weighted decision recall where the source or user could supply the answer;
- 0 premature stop on the development and frozen holdout;
- 100% evidence, answer, and assumption provenance coverage;
- 100% dangling-reference and endpoint-constraint checks;
- median ≤4 and P95 ≤6 user questions on the supported corpus;
- at least 30% fewer user questions than the static baseline on equivalent packets;
- additive extension-pack round-trip succeeds on current and previous readers;
- p95 indexed in-memory closure <50 ms for 10k active nodes on the target device;
- p95 SQLite/PostgreSQL temporal/range query <250 ms for 100k event rows;
- no hidden query performs a full transitive-closure materialization.

## 15. Implementation boundary

### Phase 0 — current prototype

- Replace repeated node scans with a `GraphIndex`.
- Keep the existing JSON file and UI.
- Add the nine query methods over one in-memory snapshot.
- Make `whyThisQuestion` derive from the exact rank and blocker tuple.

### Phase 1 — production-capable source model

- Add versioned JSON Schema and extension packs.
- Split static catalog from runtime packet/evidence/response ledger.
- Persist normalized graph and ledger rows in SQLite/PostgreSQL.
- Expose current views and indexed recursive CTEs.
- Add scope epochs and response supersession.

### Phase 2 — scale and evaluation

- Build optional search projection for text/facets.
- Add materialized frontier, evidence closure, and temporal-diff views.
- Run frozen holdout and shadow evaluation.
- Consider a property-graph or RDF export only if concrete scale/federation thresholds are crossed.

## 16. Known non-goals

- Automatically inventing business intent or alert recipients.
- Treating Azure resource availability as end-to-end user success.
- Granting Azure permissions automatically.
- Proving absence outside a readable scope.
- Selecting a health threshold without a commitment, safe assumption policy, or measured basis.
- Collecting new production telemetry as a side effect of planning.
- Replacing the deployment model compiler.
- Claiming that a generic planner can handle all future workload semantics without an extension and corpus update.

## Final recommendation

**Use a versioned JSON/JSON-Schema catalog plus a normalized relational graph, indexed in-memory runtime projections, a scoped evidence/response ledger, and a small meta-registry of extension packs.** Keep recursive CTEs as the durable traversal mechanism. Keep property graph, RDF/SPARQL, Datalog, and a document search index as optional read models or exports, not the core.

The planner should:

1. acquire facts before questions;
2. ask for outcome and scope semantics;
3. treat workload classes as composable;
4. treat scenarios as candidates;
5. scope every semantic decision;
6. stop on a visible completeness certificate;
7. compile a semantic DAG into the target health-model shape.

### Mechanical verification plan

1. Validate every bundle with JSON Schema and semantic referential checks.
2. Reject question-dependency cycles and invalid relation endpoints.
3. Compare duplicate detection before and after adding a second flow/consumer with identical wording.
4. Execute each of the 24 corpus packets twice: clean and one-key mutation.
5. Query `compatibleOutcomes`, `scenarioUnlock`, frontier, blockers, evidence closure, duplicates, downstream gain, temporal changes, and explanation for every packet.
6. Rebuild every materialized view from raw rows and compare row-for-row.
7. Run migration round trips against prior schema versions.
8. Verify no `absent` row is decisive unless its coverage is complete.
9. Verify denied, unknown, and declined entries never satisfy a dependent decision.
10. Run the sealed holdout and prospective shadow test against the thresholds above.

### Strongest remaining counterexample

**An inaccessible or incomplete scope is open-world.** If a caller receives no resource, trace, alert, or telemetry record because of RBAC, Resource Graph lag, telemetry absence, or an out-of-scope dependency, the planner cannot distinguish “does not exist” from “cannot see it.” The system can produce a correct bounded stop certificate and an access/coverage gap, but no generic query design can prove global completeness from the available data.