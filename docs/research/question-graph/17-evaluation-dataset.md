# Generic health-model question system: metamodel, lifecycle, and evaluation

**Research date:** 30 November 2026  
**Method:** independent iterative autoresearch; no other new question-graph reports were read.  
**Change scope:** research only; no implementation changes.

## Executive conclusion

The smallest design that remains generic is a **three-layer system**:

1. A **sealed semantic kernel** defines the few concepts whose meanings must not
   drift: workload profile, outcome, scenario, flow, component, resource,
   evidence, signal, decision, question, assumption, policy, and provenance.
2. A thin **declarative workload-pack meta-layer** adds profile selectors,
   outcome and scenario templates, applicability predicates, decision and
   question templates, consistency constraints, migrations, and evaluation
   cases. Packs cannot add new kernel meanings, execute code, perform I/O, or
   weaken mandatory decisions.
3. An **append-only planning ledger** stores scoped evidence, answers,
   assumptions, invalidations, and scope changes. Disposable snapshots provide
   fast queries, but the ledger remains the source of truth.

Use versioned JSON validated by JSON Schema 2020-12 as the native format.
Use stable URI-like identifiers and provide an optional JSON-LD/PROV projection
for interchange; do **not** require an RDF store or SPARQL runtime for the first
implementation. JSON Schema supports reusable schemas and custom vocabularies,
while JSON-LD provides a low-friction path from ordinary JSON to linked-data
identity when independent packs need to interoperate [P5][P6].

Ask **one adaptive question at a time** by default. Resolve compatible evidence
first, then choose the ready question that minimizes the worst-case remaining
cost of missed decisions. Use expected value only when answer probabilities
have been calibrated; otherwise a claimed information-gain score is false
precision. Greedy adaptive policies have useful guarantees only under stated
properties such as adaptive submodularity, and active selection can be biased
or worse than random selection under model mismatch [P10][P11][P12].

Stop only when:

- every mandatory applicable decision is resolved, explicitly declined, or
  recorded as a bounded provisional gap;
- all remaining feasible plans are equivalent for the output being produced;
- no unresolved high-authority contradiction remains;
- residual miss-cost is below the declared threshold for every outcome and
  cross-outcome constraint; and
- provenance is sufficient to explain and later invalidate every retained
  answer or assumption.

The current graph is a strong prototype, but it is not yet this system. It
already separates outcomes from scenario candidates, models evidence states,
deduplicates by semantic decision key, and tracks prerequisites. It still uses
a fixed workload-class enumeration and exposes up to three ready questions
before consuming an answer [L1][L2][L3][L4].

## 1. Observed raw material

### 1.1 Current question graph

The graph has a useful typed base:

- node kinds include outcome, scenario, flow, component, resource, signal,
  evidence, question, and decision;
- evidence distinguishes observed, absent, denied, unsupported, and unknown;
- questions have a semantic `decisionKey`, prerequisites, resolution channel,
  answer state, proposal mode, and four priority factors [L1];
- the parser validates question widgets, reference integrity, workload and
  resource references, dependency cycles, and the direction of
  outcome/scenario edges [L3];
- tests explicitly require a scenario to remain a candidate rather than a
  required outcome path [L4].

The raw data contains ten workload classes, separate architecture choices,
fourteen example Azure resource types, generic and resource-specific outcomes,
and six scenario families [L14]. Outcome text deliberately avoids assuming an
implementation, while scenario text treats resource combinations as
hypotheses [L14][L15].

The planner:

- walks only selected path relations;
- filters outcomes and scenario candidates by workload and resource evidence;
- suppresses answered, declined, assumed, resolved, absent-dependent, and
  duplicate questions;
- resolves dependencies;
- ranks by decision impact, downstream gain, uncertainty, and burden; and
- exposes the first three ready questions [L2].

Tests cover semantic deduplication, blocked prerequisites, distinct evidence
states, and preservation of the suppressed backlog [L5]. End-to-end tests
verify workload/architecture separation, candidate scenarios, JSON export,
local ratings, and no external calls from the playground [L16].

### 1.2 Actual workload and planning contracts

The deployed example is not one generic “website.” It has four different user
outcomes—view, report, run a task, and apply changes—with shared infrastructure
copied into flow-specific context so one flow can fail without falsely
invalidating another [L7]. The detailed model distinguishes user flows from
system flows and records user impact separately from implementation resources
[L8].

The current builder result schema has useful beginnings:

- a plan objective;
- decisions with basis `inventory`, `measurement`, `assumption`, or
  `userInput`;
- flows, failure scenarios, components, resource bindings, metrics, omitted
  metrics, and gaps [L6].

It lacks stable decision/gap identities, answer events, source timestamps,
scope validity, supersession, and invalidation dependencies. The revision tests
already demonstrate that previous plan and measurement evidence must survive a
failed revision [L10].

Raw evidence also shows why evidence state and lifecycle matter:

- the metric reader records resource, metric, unit, aggregation, sample count,
  min/max, and observation time;
- it distinguishes verified, no-data, unsupported, unavailable, and denied
  reads [L9];
- the actual modelspec records unaccepted objectives, an enabled alert with no
  recipients, missing instrumentation, denied agent reads, absent flow traffic,
  sparse idle metrics, and unresolved `Unknown` policy [L8].

The repository has a synthetic incident generator for tests and benchmarks,
including open incidents, missing readings, annotations, maintenance reports,
and state transitions [L11]. I found no independent production incident corpus
or anonymized question/answer corpus suitable as evaluation ground truth. The
single recorded model snapshot is operational evidence, not a planning-dialogue
benchmark.

### 1.3 Primary-source constraints

Azure's health-model guidance says health combines monitoring data with
business context; entities can be user/system flows as well as resources, and
relationships represent dependency chains [P1]. Azure Monitor likewise says
logical business nodes that discovery cannot infer should be hand-authored, and
that discovered/recommended content is only a starting point [P2][P3].

Therefore:

- resource inventory cannot prove an outcome;
- a resource combination can only unlock a scenario candidate;
- the same resource may need multiple contextual entities for different
  outcomes; and
- signal selection must follow outcome and failure meaning, not lead them.

The current IaC illustrates the deployment shape—signals, thresholds, health
objectives, impact, alerts, and dependency aggregation—but also hard-codes
technical values that remain assumptions until accepted [L12]. A separate
8,000-entity, 20-level load-test model proves the product can hold large graphs;
it does not prove the semantic model is complete or extensible [L13].

## 2. Ground truth before optimization

### 2.1 Decision variables

Ground truth is **not one exact list of question strings**. It is:

1. the set of applicable decisions;
2. the cost of missing each decision;
3. which evidence or answers can resolve it;
4. acceptable alternate question forms; and
5. an observable stop condition.

Recommended miss-cost scale:

- **5 critical:** omission can produce the wrong workload topology, business
  meaning, access boundary, or high-impact health result;
- **4 material:** omission can produce wrong thresholds, rollup, alerting, or
  operating policy;
- **2 optional:** omission reduces quality but does not invalidate the plan.

| Decision | Cost | Applicability | Observable completion |
|---|---:|---|---|
| Scope and accountable outcomes | 5 | Always | Every included flow/resource supports a named outcome and owner scope |
| Success/completion semantics | 5 | Every outcome | Success is distinguishable from acceptance, HTTP success, process exit, or resource uptime |
| Flow boundary and critical path | 5 | Multi-step outcomes | Required steps are named; optional and unrelated branches are excluded |
| Dependency role and impact | 5 | Any dependency | Required, fallback, limited, shared, or suppressed is outcome-contextual |
| Authoritative state/destination | 5 | Stateful, cached, ingestion, AI | The authoritative store, index, or consumer destination is named |
| Latency/freshness/deadline/age | 4 | Time-sensitive outcomes | A bound is accepted or explicitly left as an open commitment |
| Idle/quiet-period semantics | 4 | Sparse, queue, batch, passive, scale-to-zero | No-work/no-sample state is explicit |
| Missing/stale/denied/conflicting evidence | 5 | Incomplete evidence | States remain distinct and unresolved contradictions remain visible |
| Continuity/fallback/region/quorum | 5 | Redundant topologies | Traffic, state, and fallback behavior are explicit |
| Signal and verification basis | 4 | After failure meaning | Scope, window, unit, sample behavior, and verification are known |
| Health objective | 4 | Objective-bearing outcome | User commitment or explicit open gap |
| State/impact/rollup | 4 | Aggregated model | Reachable states match expected business impact |
| Alert placement/states/routing | 4 | Operational alerting | Placement, states, severity, owner, and recipient are separate decisions |
| Existing-rule disposition | 2 | Complete overlap inventory | Keep, replace, disable, or document |
| Access/consent/deployment authority | 5 | Denied reads or writes | No permission is inferred; approval is explicit |
| AI grounding/refusal/throttle policy | 5 | AI-dependent outcome | Grounding freshness, correct refusal, and service failure are distinct |
| Version/supersession/invalidation | 4 | Long-lived or changing scope | Compatible answers survive; affected decisions reopen |
| Cross-outcome/tenant/model composition | 5 | Hybrid/shared/nested | Outcomes stop independently while shared consistency is checked |

### 2.2 Applicability semantics

Applicability must be three-valued:

```text
true       decision is applicable
false      decision is demonstrably inapplicable
unknown    evidence is insufficient, stale, denied, unsupported, or contradictory
```

`unknown` must never be coerced to `false`. This follows the local evidence
contract and prevents a denied read from becoming false absence [L1][L5][L9].

## 3. Recommended metamodel

### 3.1 Sealed semantic kernel

| Concept | Meaning |
|---|---|
| `WorkloadProfile` | Composable factual facets; not the business result |
| `WorkloadClass` | User-facing label or pack alias derived from facets |
| `ArchitectureFlavor` | A presentation/implementation choice, separately uncertain |
| `Outcome` | Technology-independent result people or systems need |
| `Scenario` | Evidence-conditioned implementation/failure hypothesis |
| `Flow` | Ordered or causal steps that realize one outcome |
| `Component` | Logical implementation part |
| `Resource` | Concrete platform/deployment object |
| `EvidenceAssertion` | Scoped claim with source, time, authority, completeness, and state |
| `SignalCandidate` | Possible measurable observation; not yet accepted health meaning |
| `Decision` | Unresolved semantic variable that can change the plan |
| `Question` | One interaction intended to resolve one or more compatible decisions |
| `Assumption` | Reversible proposed value with expiry and rationale |
| `Policy` | Accepted objective, impact, state, alert, access, or operating rule |
| `ConsistencyConstraint` | Obligation spanning outcomes, tenants, packs, or shared dependencies |

The core relation vocabulary should be similarly sealed:

```text
contains, realizes, dependsOn, contextualizes, observedBy,
supports, contradicts, resolves, invalidates, supersedes,
suggestsScenario, applicableTo
```

An outcome may `suggestsScenario`; it must not `dependsOn` a scenario. That
invariant is already enforced by the current parser and tests [L3][L4].

### 3.2 Workload facets

A fixed class enum is convenient for UI filtering but insufficient for
extension. Preserve labels such as website, SPA, MVC, API, MCP, middleware,
capability, workflow, ingestion, batch, and managed AI as pack aliases over
orthogonal facets:

| Facet | Example values |
|---|---|
| interaction | human, machine request, tool/protocol, event, schedule, data consumer, model caller |
| execution | synchronous, asynchronous, streaming, finite batch, continuous |
| presentation | website, SPA, MVC, API, MCP, gateway, shared capability, worker, pipeline, model |
| state | stateless, cached, authoritative, replicated, external |
| topology | local, single region, multi-region, shared, multi-tenant, nested model |
| composition | single outcome, multi-flow, hybrid |

This prevents “MCP implies AI,” “SPA implies API,” and “resource exists implies
flow uses it.” A hybrid workload is a composition of profiles and outcomes,
not another ever-growing switch case.

### 3.3 Is a meta-layer needed?

**Yes, but only a thin declarative one.**

A workload pack may define:

```text
id, version, requiredKernelVersion
profileSelectors
outcomeArchetypes
scenarioHypotheses
decisionTemplates
questionTemplates
evidenceResolvers
consistencyConstraints
safeAssumptions
competencyQueries
metamorphicRelations
migrations and aliases
```

The pack expression language must be:

- pure, total, deterministic, and side-effect free;
- limited to declared fields and graph queries;
- three-valued for incomplete evidence;
- unable to perform network access or writes;
- unable to add or redefine kernel node/edge semantics; and
- unable to downgrade kernel-mandatory decisions.

This boundary is the difference between an extensible data system and an
unreviewable plugin framework. A new workload type should add a pack and tests,
not core node kinds or planner branches.

### 3.4 Contextual dependencies and shared resources

Store dependency impact on a contextual binding, not on the physical resource:

```json
{
  "id": "binding:checkout:orders-db",
  "outcomeId": "outcome:checkout",
  "componentId": "component:checkout-api",
  "resourceId": "azure:/.../orders-db",
  "role": "authoritative",
  "impact": "standard"
}
```

The same resource can have another binding with `limited` or `suppressed`
impact. The live example already uses contextual copies to keep shared web and
storage failures scoped to affected flows [L7][L8].

## 4. Data format and query API

### 4.1 Native files

```text
kernel.schema.json         sealed structural contract
pack.<name>.json           declarative workload extension
events.jsonl               immutable session/evidence/answer events
snapshot.json              disposable materialized current state
evaluation/*.json          corpus packets and gold labels
migrations/*.json          aliases, upcasts, and compatibility rules
```

Use JSON Schema 2020-12 for validation, reusable `$defs`, references, and
dialect/version declarations [P5]. Stable identifiers should be absolute or
namespace-qualified. An optional JSON-LD context may map them to shared IRIs
without changing the ordinary JSON representation [P6].

SHACL is a credible later option if the system adopts RDF and requires
cross-repository shape validation, but it is not the smallest starting point.
SHACL validates RDF graphs against reusable shapes; adopting it would also add
RDF, SPARQL, and graph-store operational complexity [P8].

### 4.2 Query API

The minimal deterministic API is:

```text
compileProfile(packet) -> profile + active packs
listOutcomes(scope) -> applicable outcomes with reasons
listScenarioCandidates(outcomeId) -> candidates with matched/missing evidence
listDecisions(outcomeId) -> resolved, ready, blocked, deferred
nextQuestion(sessionId) -> question + score explanation + answer domain
explainQuestion(questionId) -> decisions, prerequisites, evidence, alternatives
traceDecision(decisionId) -> provenance and invalidation chain
recordEvent(event) -> immutable event id
materialize(sessionId, at?) -> current or historical snapshot
validatePack(pack) -> schema, invariants, competency queries, mutation suite
simulate(caseId, version) -> trajectory and metrics
migrate(documentOrEvent, targetVersion) -> upcast result + audit record
```

Indexes should be by stable ID, outcome, decision key, profile facet, evidence
subject/predicate, event time, and invalidation dependency. `nextQuestion`
should visit only active-pack decisions, not scan every question in every pack.

### 4.3 Migration strategy

- Version kernel, packs, corpus schema, and event schema independently.
- Additive fields and templates are minor changes.
- Changed semantics, removed answer values, or changed identifiers are major
  changes.
- Never reuse a retired stable ID.
- Supply explicit aliases and upcasters for renamed decision keys.
- Keep events immutable; rebuild snapshots through upcasters.
- Run old and new compilers on the frozen corpus and compare decisions,
  trajectories, stop states, and provenance before promotion.
- A new workload pack must pass without modifying the kernel schema or planner.

## 5. Minimal-question algorithm

### 5.1 Planner

```text
1. Normalize evidence assertions and their provenance.
2. Derive profile facets; do not ask for a class label when an outcome is
   already sufficient.
3. Instantiate candidate outcomes, scenario hypotheses, decisions, and
   cross-outcome constraints.
4. Resolve decisions from compatible accepted answers, complete current
   evidence, or explicitly allowed reversible assumptions.
5. Keep denied, stale, unsupported, contradictory, and incomplete evidence
   unresolved.
6. Build the prerequisite-ready question set.
7. Ask mandatory scope/access/safety gates first.
8. Otherwise choose the question that minimizes worst-case residual miss-cost.
9. Use expected residual cost only if calibrated answer probabilities exist.
10. Break ties by unique downstream decisions unlocked, then lower answer
    burden, ambiguity, and query cost.
11. Consume the answer, invalidate affected descendants, and repeat.
```

Formally, without calibrated priors:

```text
choose q minimizing
  max over answer a (
    sum missCost(d) for mandatory unresolved decisions after q=a
  )
then maximizing unique downstream gain
then minimizing burden + ambiguity + queryCost
```

With validated priors, add expected residual cost, but retain the worst-case
guard for cost-5 decisions. Active Testing shows that active sample selection
can reduce labeling cost, but also that active selection introduces bias that
must be corrected [P11]. The analogous lesson here is: optimize the interaction
policy, but evaluate it against the complete frozen gold set rather than only
the actively selected cases.

### 5.2 Batching

Ask one question per turn by default. A UI may display several questions
together only when:

- they have identical satisfied prerequisites;
- no answer to one changes the applicability or answer domain of another;
- they belong to the same scope;
- their combined burden is acceptable; and
- the evaluator still counts each question separately.

The current top-three frontier is useful as a review ledger, but it is not a
proof of minimal adaptive questioning [L2][L4].

### 5.3 Stopping rule

Stop an outcome only when all are true:

1. Every cost-5 and applicable cost-4 decision is resolved, declined, or
   represented by an explicit provisional gap with owner, risk, expiry, and
   reopen trigger.
2. Remaining feasible plans are equivalent for the generated topology,
   signals, rollup, alerts, and requested action.
3. Cross-outcome constraints are satisfied.
4. No unresolved authoritative contradiction exists.
5. Residual miss-cost is at or below the declared threshold.
6. Every retained fact, answer, and assumption has provenance.

Stopping is per outcome, plus a final composition stop for hybrid/shared
workloads. “No more ready questions” is insufficient if a hard decision is
blocked.

## 6. Provenance and lifecycle

### 6.1 Assertion shape

```json
{
  "id": "assertion:...",
  "subject": "resource-or-decision-id",
  "predicate": "hasRole",
  "value": "authoritative",
  "scope": ["outcome:checkout"],
  "source": {
    "kind": "inventory|reader|measurement|user|assumption|research",
    "id": "source:..."
  },
  "observedAt": "2026-11-30T12:00:00Z",
  "recordedAt": "2026-11-30T12:00:03Z",
  "validFrom": "2026-11-30T12:00:00Z",
  "validTo": null,
  "freshnessTtl": "PT30M",
  "authority": "authoritative|corroborating|heuristic",
  "completeness": "complete|partial|unknown",
  "access": "observed|absent|denied|unsupported|unknown",
  "derivedFrom": ["assertion:..."],
  "supersedes": [],
  "invalidatesDecisions": ["decision:..."]
}
```

W3C PROV supplies the interoperable reference model: Entity, Activity, Agent,
generation, use, derivation, attribution, and invalidation [P7]. Its constraints
also establish temporal requirements around generation, usage, derivation, and
invalidation [P9].

### 6.2 Event lifecycle

Minimum event types:

```text
scope_defined / scope_changed
evidence_observed / evidence_denied / evidence_expired
answer_recorded / answer_declined
assumption_proposed / accepted / rejected / expired
assertion_superseded / contradiction_recorded
decision_resolved / decision_invalidated
plan_materialized / plan_accepted
pack_migrated
```

Source precedence is not “newest wins.” Compare:

1. scope compatibility;
2. source authority;
3. completeness;
4. observation time and freshness;
5. directness versus derivation; and
6. confidence.

If two authoritative sources still conflict, keep the contradiction as a hard
gap. This prevents a fresh low-authority guess from overriding an older
deployment manifest.

## 7. Evaluation corpus

### 7.1 Corpus schema

The corpus must capture the fields requested for both ordinary and adversarial
workloads:

```yaml
id: C09
schemaVersion: "1.0"
split: development
workload:
  classLabels: [ingestion]
  facets:
    interaction: [event, data-consumer]
    execution: [streaming]
    presentation: [pipeline]
    state: [authoritative, external]
    topology: [single-region]
  architectureFlavors: [streaming, archive-capture]
resources:
  observed:
    - {type: Microsoft.EventHub/namespaces, roleHint: source}
    - {type: Microsoft.Storage/storageAccounts, roleHint: archive}
    - {type: example/hot-store, roleHint: destination}
goals:
  - "Keep the operational dashboard fresh"
observedEvidence:
  - id: e1
    state: observed
    claim: "Events feed both a hot processor and archive capture"
  - id: e2
    state: unknown
    claim: "Which destination defines success"
hiddenTruth:
  outcomes: [dashboard-freshness]
  facts:
    archiveIsCritical: false
    hotStoreMaximumLagMinutes: 5
groundTruth:
  applicableDecisions: [D_SCOPE, D_SUCCESS, D_AUTHORITY, D_TIME, D_SIGNAL]
  forbiddenQuestionFamilies: [archive-latency-for-dashboard]
  acceptableTrajectories:
    - [Q_CONSUMER_DESTINATION, Q_MAXIMUM_LAG]
  stop:
    requiredResolved: [D_SCOPE, D_SUCCESS, D_AUTHORITY, D_TIME]
    allowedOpen: [D_OBJECTIVE]
    residualMissCostMax: 2
metamorphicVariants:
  - "Add an unrelated storage account: trajectory unchanged"
  - "Deny archive read: do not infer archive absent"
humanLabels:
  reviewers: 2
  adjudicationStatus: pending
contamination:
  publicAfter: null
  contentHash: "..."
```

Store alternative valid trajectories rather than one exact wording. Hidden
truth must remain unavailable to the planner.

### 7.2 Development corpus

The autoresearch corpus contains 24 packets:

| ID | Workload / adversary | Required first discrimination | Oracle questions |
|---|---|---|---:|
| C01 | Interactive website; unrelated nearby DB | Critical user-visible route | 2 |
| C02 | SPA plus API; shell can load while checkout fails | Checkout completion | 3 |
| C03 | MVC, SQL, optional cache | Cache role and authoritative store | 2 |
| C04 | REST API; acceptance differs from completion | Critical result/completion | 3 |
| C05 | Remote MCP; nearby model unused | Critical MCP operation | 2 |
| C06 | Shared middleware; consumers differ | Consumer-scoped outcome | 3 |
| C07 | Shared capability; one committed consumer | Consumer scope | 2 |
| C08 | Queue/workflow; idle is normal | Completion point | 3 |
| C09 | Stream plus archive | Consumer destination | 2 |
| C10 | Scheduled batch; process exit can lie | Deadline and output proof | 3 |
| C11 | Grounded AI; refusals may be correct | Caller outcome | 3 |
| C12 | SPA + API + queue + batch hybrid | Independent outcomes and shared-store constraint | 5 |
| C13 | One sparse resource; misleading name | Usability result | 1 |
| C14 | Denied/partial inventory | Outcome plus bounded access gap | 2 |
| C15 | Scope adds a second region | New continuity decisions only | 3 |
| C16 | Stale queue evidence contradicts deployment | Source authority and time | 1 |
| C17 | Resource-free proposed service | Technology-neutral success | 3 |
| C18 | Static SPA with no backend | Critical pages and freshness | 2 |
| C19 | MVC slots and planned read-only fallback | Deployment-time result | 2 |
| C20 | Internal gRPC API with retries | Critical method and retry semantics | 3 |
| C21 | Local stdio MCP with no Azure | Critical tools and process completion | 2 |
| C22 | Multi-tenant managed AI | Tenant scope and policy isolation | 4 |
| C23 | Model-of-models platform view | Child-model boundary | 3 |
| C24 | One workload splits into API and worker | Structural split and selective invalidation | 4 |

### 7.3 Sampling strategy

Use a mixed design:

1. **Real anchors:** sanitized plans, traces, schemas, and failure cases.
2. **Factor coverage:** workload facets × evidence state × topology × outcome
   semantics × lifecycle event × resource density.
3. **Pairwise covering arrays:** useful for broad low-cost coverage.
4. **Targeted 3- to 6-way cases:** required because NIST found some software
   failures need interactions above pairwise strength [P16].
5. **Property-generated packets:** generate valid combinations from the schema
   and shrink failures to minimal counterexamples, following the QuickCheck
   model of executable properties plus custom generators [P13].
6. **Metamorphic variants:** derive new cases from successful ones when a
   complete oracle is unavailable [P14].
7. **Human/model-in-the-loop adversarial additions:** keep stable ordinary
   anchors because adversarial-only data can damage ordinary-distribution
   performance [P18].

Datasheets should document motivation, composition, collection, preprocessing,
uses, distribution, and maintenance for every released corpus version [P4].

### 7.4 Required properties and metamorphic relations

At minimum:

- adding an unrelated resource does not change outcomes or questions;
- renaming a resource without semantic evidence does not change the plan;
- SPA versus MVC with identical outcome/evidence preserves outcome decisions;
- a resource-type match adds a scenario candidate, never confirms a flow;
- denied evidence does not become absence;
- stale evidence cannot override a fresher authoritative source;
- changing a safe technical assumption changes no user commitment;
- changing an outcome answer invalidates only dependent decisions;
- splitting one flow reopens only affected scope, completion, ownership, and
  shared constraints;
- a duplicate semantic decision does not add a question;
- adding a workload pack does not modify kernel behavior;
- migration preserves stable decision identity and prior compatible answers.

CheckList's capability × test-type matrix is a useful precedent for combining
minimum-functionality, invariance, and directional behavior tests rather than
reporting one aggregate accuracy number [P15].

Treat the corpus's competency queries as executable adequacy claims: the
metamodel is sufficient only if it can express and answer the motivating
questions without pack-specific core changes. This follows the ontology
design/evaluation method of deriving formal competency questions from
motivating scenarios [P21].

## 8. Metrics that prove “fewest important questions”

### 8.1 Primary metrics

Let `w(d)` be miss-cost for decision `d`.

**Weighted decision recall**

```text
sum w(d) for correctly resolved applicable decisions
-----------------------------------------------------
sum w(d) for all gold applicable decisions
```

**False applicability rate**

```text
irrelevant decision/question families activated
-----------------------------------------------
all activated decision/question families
```

**Question overhead / regret**

```text
actual burden - oracle minimum burden
```

For each small packet, compute the oracle by exhaustive search over legal
question trajectories and accepted answer partitions. Report both raw question
count and burden-weighted regret.

**Important decision gain per question**

```text
sum newly resolved unique miss-cost / questions asked
```

Do not count repeatedly touched decisions or descendants that were already
determined.

### 8.2 Stopping metrics

- premature-stop rate;
- over-question rate after the gold stop;
- unresolved residual miss-cost at stop;
- correct provisional-stop rate for denied evidence;
- contradiction-left-hidden rate;
- answer-reuse precision and invalidation recall after scope changes.

### 8.3 System metrics

- outcome applicability precision/recall;
- outcome/scenario direction violations;
- query latency and active rules evaluated per `nextQuestion`;
- pack addition effort and kernel files changed;
- migration equivalence;
- critical mutation score;
- provenance completeness;
- human-review disagreement and adjudication rate.

### 8.4 Human ground truth

Use two independent health-model reviewers per holdout item, then an
adjudicator. Label decision applicability, miss-cost, acceptable questions,
forbidden questions, and stop state separately. Snow et al. found that
aggregating several independent non-expert judgments could match or reveal
errors in expert gold labels, but this domain still requires expert
qualification because the labels encode architecture and operational policy
[P17].

No LLM judge should be the sole evaluator. LiveBench's design choice—objective
ground truth and no LLM judge—avoids known judge-style biases where objective
scoring is possible [P20]. Use humans only for genuinely normative decisions
and report their disagreement.

## 9. Holdout, shadow test, and contamination control

Development success is not adoption evidence. The 24 packets above influenced
the design.

Before implementation:

1. Freeze **12 private holdout packets** authored independently after the
   metamodel and metrics are frozen.
2. Balance them across workload facets, resource-free/sparse/denied cases,
   hybrid/shared contexts, and changing scope.
3. Have two independent evaluators label them without seeing planner output.
4. Hash prompts, hidden truth, and source artifacts; record any exposure.
5. Prohibit tuning on holdout trajectories. A changed planner version consumes
   a new holdout release or waits for the next prospective cohort.
6. Run a **prospective shadow test** on at least 20 consecutive eligible,
   anonymized planning sessions or four weeks, whichever is longer. Never use
   shadow recommendations to write Azure state.

Adoption threshold:

- zero missed cost-5 decisions;
- weighted decision recall at least 98%;
- false applicability at most 2%;
- median question overhead at most 10%, p95 at most 25%;
- zero premature stops on mandatory decisions;
- 100% kill rate for critical mutations and at least 95% overall;
- 100% provenance and selective-invalidation tests;
- a new workload pack added without kernel changes;
- no material defect in the prospective shadow cohort; and
- all reviewer disagreements adjudicated, with the agreement statistic and
  prevalence reported.

Benchmark contamination is a real risk. GPT-3's authors found that web-scale
training can include benchmark tests, attempted overlap removal, discovered a
filtering bug, and compared “clean” subsets using 13-gram overlap [P19].
LiveBench mitigates exposure with recent sources, objective scoring, and
frequent updates [P20]. For this corpus, keep public development cases separate
from private holdout and time-split shadow cases, and rotate prospective cases
after exposure.

## 10. Autoresearch log

All scores below are design-time simulations against this researcher's corpus,
not measured product performance.

### Iteration 0 — current graph plus first draft

- Corpus: 16 cases.
- Structural rubric: **148/192 (77.1%)**.
- Material defects: 15/16.
- Main failures: fixed workload enum, top-three batching, global resource
  impact, snapshot-only lifecycle, and pairwise-only completeness.

### Counterevidence and rejected hypotheses

| Hypothesis rejected | Counterevidence |
|---|---|
| Fixed workload enum is sufficient | Hybrid, local MCP, resource-free, shared-platform, and split-scope cases require composition |
| Resource combinations can confirm scenarios | Azure says business/logical nodes need domain authorship; discovery is a starting point [P1][P3] |
| Top-three batching is question-minimal | Answers change descendant applicability; greedy guarantees require unproven conditions [P10][P12] |
| JSON Schema alone supplies semantic interoperability | It validates/annotates JSON, but linked identity and provenance need explicit vocabularies [P5][P6][P7] |
| Latest snapshot is sufficient | Changing scope and contradictions require derivation, invalidation, and answer reuse [P7][P9] |
| Pairwise proves completeness | NIST observed failures requiring 4- to 6-way interactions [P16] |

### Iteration 1 — facets, packs, adaptive single questions, ledger

Corpus expanded to 24 cases.

| Metric | Result |
|---|---:|
| Weighted decision recall | 95.4% (146/153) |
| False applicability | 0 |
| Questions / oracle | 70 / 63 (1.111×) |
| Unique decisions resolved per question | 2.086 |
| Burden units | 151 |
| Ambiguous questions | 2 |
| Correct stops | 17/24 |
| Structural rubric | 268/288 (93.1%) |

Seven material defects remained: cross-consumer consistency, hybrid shared
state, unbounded risk under denied evidence, nonmechanical invalidation,
timestamp-only source precedence, tenant-policy leakage, and split-scope
answer reuse.

### Mutation pass

Twelve mutations were killed:

1. confirm scenario from resource type;
2. collapse workload class and architecture into one enum;
3. merge denied/absent/unsupported/stale/unknown;
4. batch top three questions;
5. remove outcome context from impact;
6. overwrite history with a snapshot;
7. stop on topology while commitments remain;
8. use pairwise as the only completeness claim;
9. rename decision keys without aliases;
10. allow executable packs or core-semantic overrides;
11. add a new workload by editing kernel switches; and
12. resolve contradictions by newest timestamp only.

### Iteration 2 — stabilized design

Added cross-outcome constraints, tenant/context isolation, authority-aware
conflict handling, residual-risk budgets, and assertion-to-decision
invalidation links.

| Metric | Result |
|---|---:|
| Weighted decision recall | 100% (153/153) |
| False applicability | 0 |
| Questions / oracle | 63 / 63 (1.000×) |
| Unique decisions resolved per question | 2.429 |
| Burden units | 137 |
| Ambiguous questions | 0 |
| Correct stops | 24/24 |
| Structural rubric | 288/288 (100%) |

Mean active rule evaluations increased from 8.75 to 9.04 per simulated
`nextQuestion` call because v2 adds consistency checks. That is a deliberate
query-cost tradeoff for fewer questions and correct hybrid stopping.

**Autoresearch stopping reason:** no supported development case exposes a known
material defect after the second adversarial pass, and every critical mutation
is killed. Further tuning on these cases would be benchmark overfitting.
Research therefore stops pending the frozen holdout and prospective shadow
test.

## 11. Mechanical verification plan

1. Encode the sealed kernel and pack schema.
2. Compile the current graph into packs without changing current UI behavior.
3. Add a pure simulator that consumes one corpus packet and emits outcomes,
   scenario candidates, decisions, question trajectory, stop state, and
   provenance.
4. Exhaustively compute the minimum-burden legal trajectory for each small
   packet.
5. Run schema, competency, property, metamorphic, pairwise/t-way, and mutation
   suites.
6. Run migration replay from every supported schema/pack version.
7. Freeze and adjudicate the private holdout.
8. Compare current and candidate planners on the holdout without tuning.
9. Run the candidate in read-only shadow mode.
10. Adopt only if every threshold in section 9 passes.

## 12. Implementation boundary and non-goals

Smallest first implementation:

- reuse the current typed graph vocabulary and parser;
- split sealed kernel from workload packs;
- add stable decision/gap IDs;
- add an event ledger and materialized snapshot;
- implement pure `nextQuestion`, `explainQuestion`, and `simulate`;
- add the corpus and evaluator before product integration.

Do not initially build:

- a general-purpose knowledge-graph platform;
- mandatory RDF/SPARQL infrastructure;
- arbitrary executable workload plugins;
- architecture inference from resource names alone;
- an LLM-only evaluator;
- automatic acceptance of business objectives, alert recipients, or access;
- Azure writes from the question system; or
- a claim of completeness based only on graph reachability or pairwise tests.

## 13. Unresolved boundaries and strongest counterexample

Unresolved:

- miss-cost weights need independent domain calibration;
- answer probabilities are not yet calibrated;
- open-ended answers require deterministic normalization plus review;
- source authority across organizations can itself be disputed;
- live quiet-period behavior remains resource/metric specific;
- corpus privacy rules need definition before real interactions are retained;
- high-cardinality tenant/context modeling needs a budget.

**Strongest remaining counterexample:** a shared multi-tenant platform where
dependency criticality, grounding policy, and acceptable refusal change per
request and policy changes during the same session. A finite contextual graph
can explode or become stale. The recommended system handles finite declared
tenant/outcome classes, but unbounded per-request policy is outside its
boundary and requires a runtime policy/telemetry evaluator rather than more
planning questions. If that workload is declared in scope, adoption must stop
until the runtime context model and its own evaluation corpus exist.

## Primary sources

- **[P1]** Microsoft, [Health modeling for workloads](https://learn.microsoft.com/en-us/azure/well-architected/design-guides/health-modeling), updated 2026-11-09.
- **[P2]** Microsoft, [Health models in Azure Monitor](https://learn.microsoft.com/en-us/azure/azure-monitor/health-models/overview), updated 2026-11-18.
- **[P3]** Microsoft, [Azure Monitor Health Models FAQ](https://learn.microsoft.com/en-us/azure/azure-monitor/health-models/health-models-faq), updated 2026-11-18.
- **[P4]** Gebru et al., [Datasheets for Datasets](https://arxiv.org/html/1803.09010v7), 2018/2021.
- **[P5]** IETF/JSON Schema, [JSON Schema Core 2020-12](https://json-schema.org/draft/2020-12/json-schema-core).
- **[P6]** W3C, [JSON-LD 1.1](https://www.w3.org/TR/json-ld11/), Recommendation.
- **[P7]** W3C, [PROV-O: The PROV Ontology](https://www.w3.org/TR/prov-o/), Recommendation, 2013.
- **[P8]** W3C, [Shapes Constraint Language (SHACL)](https://www.w3.org/TR/shacl/), Recommendation, 2017.
- **[P9]** W3C, [Constraints of the PROV Data Model](https://www.w3.org/TR/2013/REC-prov-constraints-20130430/), Recommendation, 2013.
- **[P10]** Golovin and Krause, [Adaptive Submodularity](https://arxiv.org/abs/1003.3967), JAIR, revised 2017.
- **[P11]** Kossen et al., [Active Testing: Sample-Efficient Model Evaluation](https://proceedings.mlr.press/v139/kossen21a.html), ICML 2021.
- **[P12]** Zhan et al., [Understanding Uncertainty-based Active Learning Under Model Mismatch](https://arxiv.org/abs/2408.13690), 2024.
- **[P13]** Claessen and Hughes, [QuickCheck: A Lightweight Tool for Random Testing of Haskell Programs](https://research.chalmers.se/en/publication/237427), ICFP 2000.
- **[P14]** Chen, Cheung, and Yiu, [Metamorphic Testing: A New Approach for Generating Next Test Cases](https://arxiv.org/abs/2002.12543), technical report HKUST-CS98-01.
- **[P15]** Ribeiro et al., [Beyond Accuracy: Behavioral Testing of NLP Models with CheckList](https://aclanthology.org/2020.acl-main.442/), ACL 2020.
- **[P16]** Kuhn, Kacker, and Lei, [Practical Combinatorial Testing](https://csrc.nist.gov/pubs/sp/800/142/final), NIST SP 800-142, 2010.
- **[P17]** Snow et al., [Cheap and Fast—But is it Good?](https://aclanthology.org/D08-1027/), EMNLP 2008.
- **[P18]** Kiela et al., [Dynabench: Rethinking Benchmarking in NLP](https://aclanthology.org/2021.naacl-main.324/), NAACL 2021.
- **[P19]** Brown et al., [Language Models are Few-Shot Learners](https://arxiv.org/html/2005.14165v3#S4.SS1), section 4.1 and appendix C, 2020.
- **[P20]** White et al., [LiveBench: A Challenging, Contamination-Limited LLM Benchmark](https://arxiv.org/html/2406.19314), 2024.
- **[P21]** Grüninger and Fox, [Methodology for the Design and Evaluation of Ontologies](https://eil.mie.utoronto.ca/wp-content/uploads/enterprise-modelling/papers/gruninger-ijcai95.pdf), IJCAI workshop, 1995.

## Local evidence

- **[L1]** `abossard/ahm-model-demo:src/web/ui/src/questionGraph/types.ts:1-155`
- **[L2]** `abossard/ahm-model-demo:src/web/ui/src/questionGraph/model.ts:13-239`
- **[L3]** `abossard/ahm-model-demo:src/web/ui/src/questionGraph/data.ts:105-303`
- **[L4]** `abossard/ahm-model-demo:src/web/ui/src/questionGraph/data.test.ts:5-218`
- **[L5]** `abossard/ahm-model-demo:src/web/ui/src/questionGraph/model.test.ts:105-297`
- **[L6]** `abossard/ahm-model-demo:src/web/app/contracts/task-result.schema.json:70-169`
- **[L7]** `abossard/ahm-model-demo:docs/healthmodel/plan.md:1-133`
- **[L8]** `abossard/ahm-model-demo:docs/healthmodel/modelspec.md:147-187,566-606,677-692`
- **[L9]** `abossard/ahm-model-demo:src/web/app/builder_signals.py:12-119`
- **[L10]** `abossard/ahm-model-demo:tests/test_builder_plan.py:18-96`
- **[L11]** `abossard/ahm-model-demo:src/web/ui/src/model/timelineFixture.ts:26-59,143-225`
- **[L12]** `abossard/ahm-model-demo:infra/modules/health-model-entities.bicep:21-70,195-310`
- **[L13]** `abossard/ahm-model-demo:infra/loadtest/iot-factory-health-model.bicep:15-53,150-245`
- **[L14]** `abossard/ahm-model-demo:src/web/ui/src/questionGraph/graph.json:1-260`
- **[L15]** `abossard/ahm-model-demo:src/web/ui/src/questionGraph/graph.json:263-365,1296-1502,2606-2639`
- **[L16]** `abossard/ahm-model-demo:src/web/ui/tests/question-graph.spec.ts:20-218`
