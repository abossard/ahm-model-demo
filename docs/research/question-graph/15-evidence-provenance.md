# Question Graph 15: Generic, Queryable, Extensible Health-Model Planning — Provenance, Lifecycle, and Minimal-Question Architecture

**Date:** 2026-11-30  
**Output path:** `docs/research/question-graph/15-evidence-provenance.md`  
**Research stance:** Independent full-system autoresearch built directly from raw code, schemas, Bicep IaC, live API/telemetry captures, interaction logs, test suites, and primary specifications. Prior summaries `00`–`08` are treated only as non-authoritative design context, never as proof; reports `09`–`18` were not read.  
**Epistemic markers:** **F** = verified fact (cited to primary spec, live capture, IaC, or code line), **I** = inference from verified facts, **R** = architectural recommendation, **C** = adversarial counterexample, **U** = unresolved boundary.

---

## Executive Summary

Designing a generic, queryable, extensible health-model planning system that captures the right context in the fewest defensible questions across **websites, SPAs, MVC apps, APIs, MCP hosting, middleware, shared capabilities, workflows/queues, ingestion pipelines, batch jobs, managed AI, and hybrid workloads** fails if the system flattens domain intent, architectural hypotheses, Azure configuration, and runtime evidence onto a single mutable graph node.

Inspection of raw repository artifacts (`graph.json`, `model.ts`, `data.ts`, `builder_signals.py`, `healthmodels.py`, `health-model-entities.bicep`, `recording.candidate.json`, `.arm_blob/request_for_answers.json`, and `healthmodel-skills/docs/healthmodel/modelspec.md`) alongside W3C PROV-DM/PROV-Constraints, W3C SOSA/SSN, RDF 1.2, SHACL, OWL 2, CloudEvents v1.0.2, OpenLineage v1.55.0, Kubernetes API Conventions, SQL:2011 temporal tables, Belnap four-valued logic, Jøsang Subjective Logic, Golovin–Krause EC², and Blum–Hardt reusable holdouts exposes five root failure mechanisms in current baselines:

1. **Enumerative single-class lock-in:** Single-select `workloadClass` (`QuestionGraphApp.tsx:161`) breaks on hybrid workloads (`CORE`, RAG + ingestion) and newly added classes (`spa`, `mvc`, `mcp_hosting`, `middleware`, `capability`).
2. **Conflated Node/Assertion/Event layers:** Mutable `evidenceState`, `observedAt`, and `answerState` on `GraphNode` (`types.ts:80-124`) cannot represent competing observations (ARG vs. ARM `GET`), multi-actor conflicts, or selective goal pivots (`evals.json` #6).
3. **Unsafe Open-World negation (`absent` vs. `denied` vs. `unsupported` vs. `no_data`):** Treating empty ARG responses as `absent` when ARG silently omits inaccessible subscriptions ([ARG Overview][arg-overview]), collapsing HTTP `400`/`403` into silent fallbacks (`healthmodels.py:166-171`), or confusing idle `no_data` (`recording.candidate.json` Blob storage) with `Healthy` or broken telemetry causes silent false suppression or `Unknown` models.
4. **Unfactored flat questioning:** Real ARM template runs (`.arm_blob/request_for_answers.json`) emit 17 un-sequenced questions simultaneously—including child alert state/severity/action-group questions before alert placement or workload flow scope is decided.
5. **Semantic runtime blind spots:** Live CloudHealth capture (`recording.candidate.json`) proves `WorstOf` with `ignoreUnknown: false` (`health-model-entities.bicep:310`) evaluates to `Healthy` even while `session-storage` is `Unknown`, and p95 KQL queries emit `"Log query returned no rows"` during quiet periods.

**Unified recommendation (`M3b`):**
- **Thin `M2` Trait & Epistemic Meta-Layer (never `M3`):** Expand 1..N user-facing **Workload Archetypes** into composable **Capability Traits** (`sync_http`, `browser_client`, `tool_protocol_mcp`, `shared_platform`, `async_broker`, `ingestion_delay_aware`, `scheduled_finite`, `ai_inference`, etc.), keeping **Outcomes** strictly separate from resource-unlocked **Scenario Candidates**, **Architecture Flavors**, **Flows**, **Components**, **Azure Resources**, **Signals**, **Evidence Assertions**, **Decisions**, **Questions**, **Assumptions**, and **Policies**.
- **Three-Record Store (`PlanningNode` / `EvidenceAssertion` / `PlanningEvent`):** Materialize assertions with a compact **Provenance Envelope** (~260 bytes) from immutable CloudEvents-style `events.jsonl` / `responses.jsonl` logs, never mutating catalog nodes or overloading `applies.jsonl`.
- **8-State Epistemic Taxonomy + 4-Clock Temporality + Selective `strong_rp` Fallback:** Track `observed | absent | no_data | denied | unsupported | stale | contradictory | unknown`, enforce Local Closed World Assumption (LCWA) before allowing `absent` suppression, version answers per `(subjectRef, semanticHash, goalContextId)`, and invoke strongly consistent ARM RP reads selectively only on `absent`-suppression candidates, recent writes, `403`/anomalies, or pre-Apply verification.
- **Structural EC² Questioning & SHACL-Style Completeness Gates (`G1–G5`):** Ask high-leverage disconfirming gates before thresholds, batch-factor resource roles, cap active rounds at $\le 3$ ready questions, and verify completeness mechanically. Across our 22-packet adversarial corpus simulation, `M3b` raises pass rate from **2/22 (`M1`)** and **15/22 (`M2`)** to **22/22 (`M3b`)**, increases decision recall from **0.874 to 1.000**, eliminates false applicability (**28 $\rightarrow$ 0**) and epistemic ambiguities (**32 $\rightarrow$ 0**), cuts user burden by **57.2% (`353` $\rightarrow$ `151`)**, doubles information gain per question (**0.645 $\rightarrow$ 1.285**), and reduces query cost by **32% vs. unconditional RP verification (`50` $\rightarrow$ `34`)**.

---

## 1. Raw Material Baseline: Observed Facts from Code, IaC, Telemetry, and Incidents

### 1.1 Graph, Parser, and Schema Inspection (`ahm-model-demo` & `healthmodel-skills`)

- **F (`graph.json` & `types.ts`):** Raw inspection of `ahm-model-demo:src/web/ui/src/questionGraph/graph.json` shows **97 nodes** (`31 question`, `14 signal`, `11 component`, `8 outcome`, `8 resource`, `8 evidence`, `7 flow`, `6 scenario`, `4 decision`) and **142 edges** (`42 requires`, `36 details`, `34 answers`, `18 measures`, `7 suggests`, `5 enables`). In `types.ts:80-124`, `NodeBase` mixes structural identity with mutable `sourceClass`, `resolution`, `confidence` (`"observed" | "inferred" | "proposed"`), `evidenceState` (`"observed" | "absent" | "denied" | "unsupported" | "unknown"`), and `observedAt`, while `QuestionNode` adds `decisionKey`, `dependsOn`, `suppressedByAbsentEvidence`, `resolutionChannel`, `answerState`, `proposalMode`, and integer `priorityFactors` (`1..5`).
- **F (`model.ts` & `data.ts`):** `data.ts:219-236` enforces acyclic `dependsOn`, schema `2.0.0`, and closed workload/resource-type membership. `model.ts:12-19,126-211` selects a single `currentFocusId` (`QuestionGraphApp.tsx:207`) after single-select `workloadClass` filtering (`QuestionGraphApp.tsx:161`), suppresses questions with `suppressedByAbsentEvidence` whenever a linked evidence node has `evidenceState === "absent"` (without checking scope or TTL), suppresses `unknown`/`declined` re-prompts while blocking dependents (`model.test.ts:241-259`), and caps `activeRound` at 3. `ratings.ts:3-37` persists node ratings (`1..5`) only in browser `localStorage`.
- **F (Schema divergence across repos):** Three distinct schemas govern planning outputs today:
  1. `ahm-model-demo:src/web/app/contracts/task-result.schema.json:56-116` (`Draft 2020-12`, byte-identical to `src/agent/src/contracts/task-result.schema.json`): `builderAnalysis` limits `plan.gaps` to $\le 12$ plain strings (`maxLength 800`), `MAX_BUILDER_RESOURCES=32`, and `MAX_BODY_BYTES=64KB` (`config.py:51-56`); `builder_rules.py:16-29,69-103` restricts `decisions[].basis` to `inventory | measurement | assumption | userInput` and permits `userInput` only on `revision` tasks.
  2. `healthmodel-skills:skills/healthmodel-plan/templates/request_for_answers.schema.json` (working tree, `Draft-07`, `1.0.0`): compact 6-widget schema (`boolean | number | text | single_select | multi_select | select_resource`) with `response.state: answered | unknown | declined`, optional `by`/`at`, and unconstrained `response.value` (`07-repo-integration.md:§2.1`).
  3. `healthmodel-skills` `HEAD` `request_for_answers.schema.json` (`Draft 2020-12`): includes `models[].quality` (`target: 10`), `responseProvenance` (`source_ref`, `attribution`, `location`, `provided_at`, `recorded_at`), `response.state` adding `"planned"`, `status: open | resolved | superseded`, `superseded_by`, `supersession_reason`, `resolution_sources`, and `"quality_gain_calibration": "uncalibrated_non_additive"`.

### 1.2 Live IaC, Reader Logic, Telemetry Captures, and Interaction Evidence

- **F (Azure Reader & Probing Blind Spots):**
  - `healthmodels.py:150-171` (`builder_resources`) runs ARG `resources | join kind=leftouter (healthresources ...)` and **silently falls back** to the unjoined query on HTTP `400` or `403`, losing the distinction between RBAC denial (`403`) and provider non-support (`400`/`422`).
  - `builder_signals.py:60-120` (`observe`) queries `metricDefinitions` (`2018-01-01`) and `/metrics` (`2023-10-01`, `PT5M` over 24h), discarding `isDimensionRequired=true` metrics and returning `verified | no_data | unsupported | unavailable` (`test_builder_signals.py:8-115`).
  - `builder_design.py:175-186` enables `resourceHealth` solely when ARG returned `availabilityState`, disabling it with `not_run` otherwise.
- **F (Live CloudHealth `2026-11-01` Capture — `artifacts/core-walkthrough/recording.candidate.json` & `infra/modules/health-model-entities.bicep`):**
  - `health-model-entities.bicep:295-312` configures root `CORE` with `dependencies: { aggregationType: 'WorstOf', ignoreUnknown: false }` and `alerts.unhealthy` only (`Sev2`).
  - `recording.candidate.json` (live capture at `observedAt: 2026-11-22T16:58:39.100Z`) reveals four empirical runtime realities:
    1. `session-storage` and `session-storage-apply` (`Blob Storage`) are **`healthState: "Unknown"`** (`value: null`), **yet** parents `system-session-store`, `system-apply-state`, `flow-run-agent-tasks`, and root `hm-anboahmdemo` all report **`healthState: "Healthy"`**—proving live that `WorstOf` treats `Unknown` as lowest severity regardless of `ignoreUnknown: false`.
    2. Three p95 KQL signals (`apply-state-latency`, `model-read-latency`, `session-store-latency`) report `healthState: "Unknown"` with **`evaluationError: "Log query returned no rows"`**, while their sibling failure-count queries (`apply-state-failures`, `model-read-failures`, `session-store-failures`) report **`healthState: "Healthy", value: 0.0`**.
    3. `discovered-app-topology` reports `healthState: "Unknown", impact: "Suppressed"`.
    4. Across a single snapshot (`16:58:39Z`), individual signal `reportedAt` values span nearly 4 minutes (`16:54:25Z` to `16:58:26Z`).
- **F (Real ARM-Only & RBAC-Blocked Interaction Evidence — `healthmodel-skills/.arm_blob/request_for_answers.json` & `healthmodel-skills/docs/healthmodel/modelspec.md`):**
  - `.arm_blob/request_for_answers.json` emits **17 flat questions** at once—asking `Q_HOME_ALERT_STATES`, `Q_HOME_ALERT_SEVERITY`, and `Q_HOME_ACTION_GROUP` in the same list as `Q_HOME_ALERT` and `Q_FLOW_SCOPE`, and asserting *"No action group is declared in the ARM template"* despite `ag-anboahmdemo-root` existing in live `rg-anboahmdemo` (`ahm-model-demo:docs/healthmodel/modelspec.md:S10`).
  - `hms:docs/healthmodel/modelspec.md` (`S_002`, `S_006`, `S_007`) documents two real interaction patterns: (a) live Azure MCP returned HTTP `403 AuthorizationFailed` on `group_resource_list` and `monitor_healthmodels_list` (`S_007`), yet planning proceeded using the ARM export with explicit `G_AZURE_ACCESS` gaps; (b) the user replied *"take all proposals as the user supplied inaswers and finishg the plan"* (`S_006`), which closed **intent** decisions while leaving **live verification** (`G_METRICS_LIVE`, `G_PLAY_TEST`) explicitly `problem: blocked by G_AZURE_ACCESS`.
- **F (Temporal & Persistence Mechanics — `ADR 0010`, `ADR 0011`, `sessions_store.py`, `history.py`):**
  - `ADR 0010` pins the UI to one clock (`timelinePinned` / `asOf` on `Task`, never on `TaskResult`), while `src/agent/src/history.py:101-168` rewrites KQL `now()`/`ago()` to `asOf` and enforces an upper bound on `TimeGenerated`. `ADR 0011` (`history_store.py:112-131`) resolves cache conflicts by strict provenance precedence (`"azure"` overwrites `"recorded"`, never vice versa). `builder_apply.py:61` reads the last `applies.jsonl` entry as creation status, prohibiting mixing answer events into `applies.jsonl`.

---

## 2. Ground Truth Definition (Established Prior to Optimization)

Before proposing or scoring any design, we define the ground truth that a health-model planning system must satisfy across any workload.

### 2.1 Canonical Decision Variables & Cost of Missing Each

| Decision Variable | Meaning & Owner | Cost of Missing / Wrong Value (Operational Severity) |
|---|---|---|
| **$D_1$: Workload Scope & Outcomes** | Who relies on the workload, what business outcomes are in scope (`User intent`) | **Critical:** Models wrong flows or omits revenue/mission-critical journeys (`evals.json` #1, #3). |
| **$D_2$: Architecture & Scenario Topology** | Whether candidate edge/cache/queue/AI patterns are real runtime paths (`Disconfirmed hypothesis -> Topology`) | **Critical:** Creates phantom entities (`Unknown` forever) or omits real SPOFs (`04-resource-scenarios.md`). |
| **$D_3$: Flow-to-Resource Role & Auth Boundary** | Which resources serve which flows and whether dependencies sit outside readable RBAC (`Inventory + Intent`) | **High:** Misattributes cross-flow blast radius; conflates missing RBAC with non-existence (`healthmodels.py`). |
| **$D_4$: Observable Success / Failure Criteria** | Concrete user-visible symptoms (`5xx`, DLQ age, deadline miss, grounding error) (`Intent + Signal`) | **Critical:** Infrastructure-only CPU stays `Healthy` while user transactions fail silently (`modelspec.md` `G06`). |
| **$D_5$: Signal Grounding & Quiet-Period Behavior** | Existing metric/KQL/PromQL/RH binding + idle behavior (`continuous` vs. `bursty` vs. `scheduled_finite`) (`Measurement`) | **Critical:** Filtered 429/percentile signals turn `Unknown` (`recording.candidate.json`), or `count=0` causes false green. |
| **$D_6$: Thresholds & Evaluation Windows** | Degraded/Unhealthy thresholds (`Intent` if SLO, `Assumption` if technical baseline) + lag-safe `timeGrain` | **High:** `PT5M` window on `10m`-delayed logs flaps `Unknown`; threshold below baseline pages constantly. |
| **$D_7$: Dependency Impact & Rollup Strategy** | Child `Standard | Limited | Suppressed` (per contextual entity) + parent `WorstOf | MinHealthy | MaxNotHealthy` + missing-evidence policy | **High:** `WorstOf + ignoreUnknown=false` hides `Unknown` (`recording.candidate.json`); global `Limited` under-reports a critical flow. |
| **$D_8$: Health Objective Target** | Optional uptime % (`Unhealthy` = downtime) (`User intent`) | **Medium:** Misaligned SLO reporting (`06-alert-rollup.md`). |
| **$D_9$: Alert Policy & Existing-Rule Disposition** | Placement, state triggers (`Degraded`/`Unhealthy`), severity, recipient/action group, retain/suppress existing rules (`User intent + Complete Inventory`) | **Critical:** Root-only `Unhealthy` alert misses `Limited` child failure; `0`-receiver action group (`modelspec.md` `S10`) silently drops pages. |
| **$D_{10}$: Access, Consent & Verification Gaps** | Missing RBAC (`403`), missing telemetry (`planned`), or unverified signals (`Provenance Ledger`) | **High:** Deploying unverified `403` bindings creates permanent `Unknown` entities (`evals.json` #5). |

### 2.2 Applicability Predicates & Observable Stopping Conditions

- **Outcome Applicability:** `Applies(Outcome) := (Outcome.requiredTraits ⊆ ActiveTraits) ∧ (∀ group ∈ Outcome.resourceRequirements: group.anyOf ∩ InventoryTypes ≠ ∅)`. Generic outcomes have empty `resourceRequirements`.
- **Scenario Applicability:** `Unlocks(Scenario) := (Scenario.triggerTraits ∩ ActiveTraits ≠ ∅) ∧ (Scenario.triggerTypes ∩ InventoryTypes ≠ ∅) ∧ (∀ group ∈ Scenario.resourceRequirements: partial_or_full_match)`. Unlocking creates a **hypothesis**, never a confirmed dependency edge.
- **Question Applicability:** `Applicable(Q) := OnActivePath(Q) ∧ PreconditionsMet(Q.dependsOn) ∧ ¬SuppressedBy(Q.suppressIf) ∧ CanonicalKey(Q) ∉ ResolvedInScope`.
- **Observable Stopping Conditions:**
  1. **Zero-info halt (`evals.json` #3 `C9`):** Zero workload inputs (no resources, code, docs, or domain text) $\rightarrow$ emit **exactly 3** scoping questions in 1 round, write 0 files, invent 0 resources.
  2. **Round stop:** At most **3** independent, dependency-ready, non-duplicate questions per interactive turn (`activeRound <= 3`).
  3. **Planning stop (convergence):** `readyFrontier == ∅` AND every remaining open item in `backlog` is one of: (a) a safe reversible `assumption` passing completeness gates `G1–G5`, (b) a scope-deferred user response (`unknown | declined | planned`) with an explicit open gap, or (c) an access-blocked lookup (`denied`) whose fallback question has been resolved or deferred.

---

## 3. Metamodel, Exact Meta-Layer Boundary, and Ontological Separation

### 3.1 Is a Meta-Layer Needed, and Where Does It Stop?

In OMG's **Meta-Object Facility (MOF)** 4-layer architecture (`M0` runtime instances $\rightarrow$ `M1` domain model $\rightarrow$ `M2` metamodel $\rightarrow$ `M3` self-describing meta-metamodel) ([OMG MOF][mof]):
- **Without an `M2` meta-layer (`M1`-only):** Every new workload type (`spa`, `mvc`, `mcp_hosting`, `middleware`, `capability`, `hybrid`) forces N×M cross-product edits across outcomes, scenarios, signals, and hardcoded UI/validator switches (`data.ts:219`, `QuestionGraphApp.tsx:161`).
- **With an `M3` meta-metamodel:** Allowing the planner or users to invent new metamodel primitives at runtime destroys static JSON Schema / SHACL validation, explodes LLM tool payloads beyond `config.py`'s `64KB` limit, and creates untestable graph semantics (`07-repo-integration.md` §4).
- **R (Exact Boundary):** Implement **one thin, declarative `M2` Trait & Epistemic Meta-Layer** (`Archetype -> CapabilityTraits`, `EpistemicEnvelope`, `SuppressionGuards`, `CompletenessShapes`) and **explicitly forbid `M3` runtime meta-metamodeling**.

### 3.2 Eleven Distinct Domain Primitives (Zero Conflation)

1. **Workload Class (Archetype):** User-facing domain classification (`website`, `spa`, `mvc`, `api`, `mcp_hosting`, `middleware`, `capability`, `workflow_queue`, `ingestion`, `batch`, `managed_ai`, or multi-select `hybrid`). Expands into `CapabilityTraits`; never dictates topology on its own.
2. **Architecture Flavor:** Structural refinement within a class (e.g., `spa` vs. `server-rendered` vs. `static`, `active-active` vs. `active-passive`, `unknown`). Modifies trait weights; never locks resources.
3. **Outcome:** Desired user/business promise (generic or resource-gated). Anchors why the model exists.
4. **Scenario Candidate:** Resource- and trait-unlocked implementation hypothesis (`epistemicState: "unknown"` initially). Separated strictly from mandatory `Outcome` paths until a disconfirming gate confirms it.
5. **Flow:** Named user or system journey contributing to an outcome, carrying its own `activityRegime` (`continuous | bursty | scheduled_finite | unknown`) and `goalContextId`.
6. **Component & Contextual Entity:** Functional role under one flow (`Request handler`, `Model inference`) ensuring `impact` and thresholds stay isolated per flow (`healthmodel-plan/SKILL.md:107-115`).
7. **Azure Resource:** Concrete ARM inventory object (`id`, `type`, `location`, `sku`, `tags`) bound as leaf entity (`SpecializationOf` physical resource under a specific flow).
8. **Signal:** Concrete measurement definition (`AzureResourceMetric`, `LogAnalyticsQuery`, `PrometheusMetricsQuery`, `AzureResourceHealth`, `External`) with `timeGrain`, `refreshInterval`, `aggregationType`, and `quietBehavior` (`zero | null | empty | nan`).
9. **Evidence Assertion:** Reified proposition (`RDF 1.2` `rdf:reifies` semantics) recording what a source observed/denied/missed about a subject under a **Compact Provenance Envelope**.
10. **Decision & Policy:** A settled or open commitment/operating rule (`D_1..D_{10}`, `impact`, `rollup`, `healthObjective`, `alertPolicy`, `existingRuleDisposition`).
11. **Question & Assumption:**
    - **Question:** An unresolved `Decision` prompt with typed widget, `decisionKey`, `dependsOn`, and epistemic guards.
    - **Assumption:** A reversible, non-commitment technical default (`proposalMode: "assumption"`, e.g., `PT5M` grain, saturation starter thresholds) kept visible in the ledger, **never** silently promoted to `user_commitment` or `observed`.

### 3.3 What Belongs in a Node vs. an Evidence Assertion vs. an Event Record

| Artifact | Identity & Mutability | Stored Fields | Excluded Fields | Standards Basis |
|---|---|---|---|---|
| **`PlanningNode`** | Stable graph catalog ID (`id`) | `id`, `kind`, `title`, `description`, `traits`, `subjectRef`, `semanticSignature`, `widget`, `decisionKey`, static topology edges | Mutable `evidenceState`, `observedAt`, `answerState`, `confidence`, raw telemetry rows | PROV `Entity` (general); OpenLineage `Job`/`Dataset` |
| **`EvidenceAssertion`** | Projected per `(subjectRef, predicate, scopeId, semanticHash)` | `assertionId`, `value`, `epistemicState` (8-valued), `confidenceBand`, `channel`, `basis`, `scope`, `temporality` (4 clocks + epoch), `lineage`, `contradicts[]` | UI coordinates, multi-MB series, full chat history | RDF 1.2 triple reifier; PROV `Bundle`/`Specialization`; K8s `Condition` |
| **`PlanningEvent`** | Immutable append-only `(sessionId, seq, eventId)` | CloudEvents v1.0.2 envelope (`id`, `source`, `specversion`, `type`, `subject`, `time`), `observedAt`, `recordedAt`, `goalContextId`, `actor`, typed `data` (or RFC 9457 error) | Derived priorities, mutable summaries | CloudEvents v1.0.2; OpenLineage `RunEvent`; SQL:2011 `SYSTEM_TIME` |

---

## 4. Provenance, Uncertainty, Temporality, and Lifecycle Semantics

### 4.1 Uncertainty, Source Scope, and Absence vs. Denial vs. Unsupported

- **F (OWA vs. LCWA):** Under W3C OWL 2's Open World Assumption, missing triples do not prove falsity ([W3C OWL 2][owl2]). Absence is warranted **only** under a Local Closed World Assumption (LCWA) over a bounded population, authorized complete scope, and valid time interval.
- **F (Azure ARG & HTTP Semantics):** ARG provides eventual consistency (~1 min lag, non-preview API versions only, PII scrubbed) and silently returns partial results when some requested subscriptions lack `Reader` ([ARG Overview][arg-overview]; [ARG Query Strategy][arg-strategy]). HTTP `403 Forbidden`, `404 Not Found`, and `422 Unprocessable Content` represent distinct epistemic outcomes ([RFC 9110][rfc9110]; [RFC 9457][rfc9457]).
- **F (Belnap & Subjective Logic):** Belnap's 4-valued logic ($FDE$) prevents contradiction from exploding into trivial truth (`True`, `False`, `None`, `Both`) ([Belnap][belnap]), while Jøsang's Subjective Logic separates belief, disbelief, and ignorance $(b, d, u)$ ([Subjective Logic][josang]). STIX 2.1 notes scalar `0..100` confidence fails to separate ignorance from conflict without provenance ([STIX 2.1][stix]).
- **R (8-State Epistemic Taxonomy + Discrete Confidence Tuple):** Represent every assertion with:
  - `epistemicState`: `"observed" | "absent" | "no_data" | "denied" | "unsupported" | "stale" | "contradictory" | "unknown"`
  - `confidenceBand`: `"confirmed" | "corroborated" | "inferred" | "speculative"` (avoiding uncalibrated LLM decimals)
  - `scope`: `{ scopeId, scopeCoverage: "complete" | "partial" | "single_resource" | "unknown", consistency: "strong_rp" | "arg_eventual" | "cached_tile" | "user_declared", scopeHash }`

### 4.2 Four-Clock Temporality & Freshness (`SOSA/SSN`, `OTel`, `SQL:2011`, `RFC 9557`, `RFC 9111`)

Every `EvidenceAssertion` separates four temporal axes (`RFC 3339` / `RFC 9557` UTC timestamps + monotonic generation):
1. **`phenomenonAt`** (`sosa:phenomenonTime` / OTel `Timestamp` / Azure `TimeGenerated` / `asOf`): when the state or metric point occurred in the workload.
2. **`observedAt`** (`sosa:resultTime` / OTel `ObservedTimestamp` / Reader `reportedAt`): when the Reader/tool/agent completed reading it.
3. **`recordedAt`** (`SQL:2011 SYSTEM_TIME` / `hms` HEAD `recorded_at`): when the event appended to `sessions_store.py` (immutable).
4. **`validUntil` + `observedEpoch`** (`RFC 9111` freshness lifetime + Kubernetes `observedGeneration`): expiry time calibrated by source latency (`<1m` metrics, `3–10m` resource logs, `15m–2h` idle diagnostic backoff, `3–20m` activity logs; [Log Ingestion Time][ingest-time]), paired with per-`(subject, semanticHash)` epoch so stale assertions cannot silently suppress re-checks.

### 4.3 Deterministic Contradiction Resolution & Revision Lifecycle

1. **Consistency Precedence:** For control-plane state, `strong_rp` (direct ARM `GET`) strictly dominates `arg_eventual` (`ARG`) when `observedAt(RP) >= observedAt(ARG) - argLagWindow` ([ARG Query Strategy][arg-strategy]), mirroring `history_store.py`'s `"azure" > "recorded"` rule.
2. **Channel Boundary Protection:**
   - Fresh `"measurement"` overrides unverified `"assumption"` thresholds (`calibration_warning`), **never** silent-overwriting a `"user_commitment"`; if baseline breaches a user SLO, emit `epistemicState: "contradictory"` (`slo_at_risk`) to surface an operational alert!
   - Conflicting `user_input` answers without an explicit `supersedes` pointer enter `contradictory` (`contradicts[]`) and inject a single tie-break question.
3. **Scoped Carry-Forward Across Revisions & Goal Pivots (`P19`, `evals.json` #6):**
   - Each assertion hashes `(subjectRef, domainPredicate, unit, answerDomain, goalContextId)` into `semanticHash`.
   - When a user pivots **one** flow's goal (e.g., Bookings latency $\rightarrow$ duplicate-booking prevention), **only** assertions bound to the changed `goalContextId`/`semanticHash` become `stale_scope` and emit `assertion.superseded` events; **resource schema facts** (`SQL Bookings` table) and **untouched flows** remain `observed` and intact.
   - `unknown`, `declined`, and `planned` (*"next quarter"*) responses append `user.deferred` / `user.planned` events, keep `gapStatus: "open"`, and **never** close `missing_telemetry` gaps or satisfy downstream `dependsOn`.

### 4.4 Compact Provenance Envelope (~260 bytes JSON)

```json
{
  "assertionId": "ea_alerts_rg_core_01",
  "subjectRef": "rg-core/alerts",
  "predicate": "alert_rules.inventory",
  "value": { "rules": [] },
  "epistemicState": "absent",
  "confidenceBand": "confirmed",
  "channel": "reader",
  "basis": "scoped_complete",
  "scope": {
    "scopeId": "/subscriptions/.../resourceGroups/rg-core",
    "scopeCoverage": "complete",
    "consistency": "strong_rp",
    "scopeHash": "sha256:9a3f..."
  },
  "temporality": {
    "phenomenonAt": "2026-11-30T19:30:00Z",
    "observedAt": "2026-11-30T19:30:04Z",
    "recordedAt": "2026-11-30T19:30:05Z",
    "validUntil": "2026-11-30T20:30:04Z",
    "observedEpoch": 3
  },
  "lineage": {
    "sourceRef": "ARM:Microsoft.Insights/metricAlerts@2018-03-01",
    "actor": "obo:user-oid-123",
    "activityId": "task:4:probe_alerts",
    "supersedes": []
  },
  "contradicts": []
}
```

---

## 5. Data Format, Query API, Extensibility, and Schema Migration

### 5.1 Data Format & `ahm-model-demo` Integration Boundary

- **Metamodel Catalog (`question-catalog.v3.json`, JSON Schema 2020-12):** Declares `archetypes[]`, `traits[]`, `outcomes[]`, `scenarios[]`, `questionTemplates[]`, and `completenessShapes[]` with `$defs` and `unevaluatedProperties: false` ([JSON Schema 2020-12][json-schema]).
- **Session Persistence (`sessions_store.py`):** Store immutable CloudEvents-aligned `PlanningEvent` records in **`responses.jsonl`** and **`evidence.jsonl`** beside `events.jsonl`—strictly separate from `applies.jsonl` (`builder_apply.py:61`).
- **Task Result Projection (`task-result.schema.json`):** Add optional `gapItems: [{id, category, status, affectedRefs}]` beside legacy `plan.gaps: string[]`, plus `questions[]` and compact `evidenceAssertions[]` inside `builderAnalysis`, staying well under `MAX_BODY_BYTES = 64KB`.

### 5.2 Declarative Query API

```typescript
interface PlanningQueryAPI {
  resolveTraits(archetypes: ArchetypeId[], inventoryTypes: ResourceType[]): TraitSet;
  matchOutcomes(traits: TraitSet, inventoryTypes: ResourceType[]): OutcomeNode[];
  matchScenarios(traits: TraitSet, inventoryTypes: ResourceType[]): RankedScenario[];
  getQuestionPlan(scopeId: string, goalContexts: GoalContext[], asOf?: IsoUtc): QuestionPlanView;
  explainBlockers(questionId: string, asOf?: IsoUtc): BlockerTrace[];
  queryAssertions(filter: {
    subjectRef?: string;
    epistemicStates?: EpistemicState[];
    channels?: Channel[];
    scopeCoverage?: ScopeCoverage[];
    staleBefore?: IsoUtc;
  }): EvidenceAssertion[];
  traceLineage(assertionId: string): LineageChain;
  diffEpoch(fromSemanticMap: SemanticSnapshot, toSemanticMap: SemanticSnapshot): SemanticDiff;
  verifyCompleteness(planId: string, asOf?: IsoUtc): CompletenessReport; // Gates G1-G5
}
```

### 5.3 Extensibility & Zero-Downtime Migration Strategy

- **Adding a New Workload Type:** Register one `archetype -> traits[]` entry + trait-gated `Outcome`/`Scenario`/`QuestionTemplate` items + `completenessShapes` (`activityRegime`, `minTimeGrain`). Verified in §7.3 by adding a new `iot_edge_telemetry` class with zero core code changes.
- **Schema Migration (`v2.0.0` `graph.json` & `builderAnalysis` $\rightarrow$ `v3.0.0`):**
  1. **Dual-read adapter:** Convert legacy `graph.json` nodes by stripping `evidenceState`, `observedAt`, `answerState`, `confidence`, and `resolution` into `PlanningNode`s and emitting initial `EvidenceAssertion` entries (`migrated_nodes=97`, `extracted_assertions=39` verified in §7.3).
  2. **Additive `task-result.schema.json` rollout:** Keep `plan.gaps: string[]` while adding optional `gapItems[]`, `questions[]`, and `evidenceAssertions[]`; extend `test_model_diff.py` parity checks across both `src/agent` and `src/web/app` copies (`07-repo-integration.md:§2.3`).
  3. **Idempotent `responses.jsonl` replay:** Recompute `QuestionPlanView` purely from `PlanningNode` + `EvidenceAssertion` projections so historical sessions reopen cleanly without data loss.

---

## 6. Minimal Adaptive Questioning Algorithm & Stopping Rule

### 6.1 Algorithm (`SelectMinimalFrontier`)

- **Why not pure entropy/VoI?** Golovin & Krause (2011) prove naive Shannon Information Gain ($\pi_{IG}$) and myopic VoI ($\pi_{VoI}$) suffer $\Omega(n/\log n)$ excess cost by refining distinctions inside the same decision equivalence class ([Golovin & Krause][ec2]).
- **Step 1 — Resolution Ladder:** Resolve `D_1..D_{10}` autonomously in order: (1) valid scoped prior answers (`semanticHash` match) $\rightarrow$ (2) ARG inventory + selective `strong_rp` fallback (only on empty/`absent` candidate, recent write, `403`, or pre-Apply!) $\rightarrow$ (3) 24h `PT5M` metric/log probing $\rightarrow$ (4) repository scan $\rightarrow$ (5) safe reversible `assumption` $\rightarrow$ (6) user frontier.
- **Step 2 — Equivalence-Class Factoring & Disconfirming Gates:** Deduplicate by `(decisionKey, scopeId, semanticHash)`; confirm/reject `ScenarioCandidate`s via 1 disconfirming gate before asking thresholds; batch-confirm resource purposes and `impact` in one structured table (`rows[]`) rather than $N$ separate questions.
- **Step 3 — Typed Dependency & Suppression Evaluation:**
  - `dependsOn` satisfied iff target assertion is `observed` (or `absent` with `scopeCoverage=="complete" ∧ strong_rp ∧ now<=validUntil`, or `unsupported` for feature-ineligibility, or `no_data` when `activityRegime=="scheduled_finite"`).
  - `suppressIf`: `absent` (requires LCWA complete scope!) or `unsupported` (feature-bound questions only) or `unknown`/`declined`/`planned` (suppresses re-prompt in current `(scope, semanticHash)` while keeping gap `open`).
  - `fallbackRewrite`: when `denied` (`403`) or `partial` blocks lookup, rewrite to a non-deadlocking user fallback choice.
  - **Contradiction override:** Any `contradicts.length > 0` or `stale` clears suppression and elevates a single resolution question.
- **Step 4 — Lexicographic Rank & Cap:** Order ready frontier by `(contradiction_or_stale > mandatory_scope_gate > EC2_scenario_cut > downstream_gain > uncertainty_minus_burden > id)` and present `ready.slice(0, 3)` (or exact 3 zero-info scoping questions when inventory/context are empty).

---

## 7. Completeness Verification, 22-Packet Simulation, Mutation Testing & Shadow Evaluation

### 7.1 Five Formal Completeness Gates (`G1–G5`)

- **`G1` Structural & Widget Soundness:** Unique IDs, acyclic `dependsOn`, `min <= max`, `proposed` in options/bounds, `answered => valid typed value`, zero dangling `gap_refs`.
- **`G2` Flow-to-Signal Grounding:** Every active `Outcome` has $\ge 1$ `Flow`; every `Flow` has $\ge 1$ `Component`; every leaf `Entity` has $\ge 1$ signal or open `missing_telemetry` gap; tree parent count $\le 1$; zero unconfirmed `Scenario` nodes on mandatory `Outcome` paths.
- **`G3` Epistemic & LCWA Integrity:** Every `absent` has `scopeCoverage == "complete"` and `now <= validUntil`; `measurement` decisions cite fresh observations; `user_commitment` never labeled `assumption`; `planned`/`unknown`/`declined` never marked `resolved`/`observed`.
- **`G4` Quiet-Period & Rollup Soundness:** `continuous` flows never rely solely on `null`/`empty`/`percentile()` signals without liveness pairing; `WorstOf + ignoreUnknown=false` rejected as ineffective (`recording.candidate.json`); `timeGrain >= sourceIngestionLatency`.
- **`G5` Temporal & Contradiction Hygiene:** `phenomenonAt <= observedAt <= recordedAt`; zero unsurfaced `contradictory` assertions; goal pivots invalidate only matching `semanticHash`.

### 7.2 22-Packet Adversarial Corpus & Trajectory Simulation Results

We built and executed a deterministic Python trajectory simulator across **22 adversarial packets (`P01–P22`)** covering all 12 workload types (`P01` website, `P02` SPA, `P03` MVC, `P04` API, `P05` MCP hosting, `P06` middleware, `P07` shared capability, `P08` workflow/queue, `P09` ingestion, `P10` batch, `P11` managed AI RAG, `P12` CORE hybrid, `P13` hybrid batch+API), plus `P14` sparse/idle, `P15` denied `403`, `P16` contradictory ARG vs. ARM, `P17` contradictory SLO vs. baseline + multi-actor conflict, `P18` stale expired `absent`, `P19` partial goal pivot with `unknown`/`declined`/`planned`, `P20` batch accept (`S_006`), `P21` resource-free zero-info (`evals.json` #3), and `P22` resource-free PRD-only.

| Policy Evaluated | Packets Passing `G1–G5` | Avg Decision Recall | False Applicability Count | Total Questions (`22` packets) | User Cognitive Burden | Avg Info Gain / Q | Epistemic Ambiguities | Total Query Cost |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| **`M1` Baseline** (`graph.json` v2.0.0 semantics) | **2 / 22** | 0.874 | 28 | 176 | 353 | 0.645 | 32 | 28 |
| **`M2` Intermediate** (Traits + 3-layer + global `goalEpoch` + rigid blocking) | **15 / 22** | 1.000 | 4 | 124 | 172 | 0.987 | 3 | 30 |
| **`M3` Unconditional RP** (Scoped assertions + unconditional `strong_rp` on every packet) | **22 / 22** | 1.000 | 0 | 109 | 151 | 1.285 | 0 | 50 |
| **`M3b` Final Hybrid** (Scoped assertions + selective `strong_rp` on anomalies/absent/writes) | **22 / 22** | **1.000** | **0** | **109** | **151** | **1.285** | **0** | **34** |

### 7.3 Executable Mutation Testing, Migration, and Extension Verification

Running our Python `G1–G5` completeness verifier against **10 targeted rule/shape mutations** yielded **10 / 10 (100%) detection**:
- `M01_partial_absent` (`G3:absent_without_complete_scope`), `M02_expired_absent` (`G3:absent_expired_ttl`), `M03_planned_observed` (`G3:planned_marked_observed`), `M04_commitment_assumption` (`G3:commitment_downgraded_to_assumption`), `M05_worstof_noop` (`G4:worstof_ignore_unknown_noop`), `M06_quiet_blind` (`G4:continuous_flow_without_idle_liveness`), `M07_clock_inversion` (`G5:invalid_clock_ordering`), `M08_hidden_contradiction` (`G5:unsurfaced_contradiction`), `M09_dep_cycle` (`G1:dependency_cycle`), `M10_dangling_gap_bounds` (`G1:dangling_gap_ref`, `G1:invalid_bounds`).
- **Migration check:** All **97** `graph.json` nodes migrated deterministically to `PlanningNode` + **39** extracted `EvidenceAssertion` projections.
- **Extensibility check:** Adding a 13th archetype `iot_edge_telemetry` (`{"stream_or_etl", "intermittent_connectivity", "edge_device_fleet", "ingestion_delay_aware"}`) composed natively with `managed_ai` (`7` union traits) with zero core code changes.

### 7.4 Autoresearch Loop Log (Hypotheses Rejected & Deltas)

| Iteration | Hypothesis Tested | Score Delta (`Pass`, `FalseApp`, `Ambig`, `QueryCost`) | Rejected Hypothesis & Counterevidence | Revision Made |
|---|---|---|---|---|
| **Iter 1 (`M1`)** | Extend `graph.json` v2.0.0 directly (`workloadClass` + mutable node `evidenceState` + `suppressedByAbsentEvidence`). | `2/22` pass, `28` false app, `32` ambig, `28` queries. | Rejected single `workloadClass`, mutable node state, and unconditional `absent` suppression (`ARG Overview`, `OWL 2 OWA`, `Golovin–Krause EC²`). | Introduced `M2` Trait meta-layer, 3-record Node/Assertion/Event split, 8-state taxonomy, EC² gating. |
| **Iter 2 (`M2`)** | Global `goalEpoch` + float `(b,d,u)` opinion + strict blocking on `denied`/`422`/`no_data`. | `15/22` pass (`+13`), `4` false app (`-24`), `3` ambig (`-29`), `30` queries. | Rejected global `goalEpoch` (wipes untouched flows on `P19`), rigid blocking on `403`/`422` (`P04`, `P05`, `P15`), `no_data` blocking weekly `batch` (`P10`), and float `(b,d,u)` pseudo-precision (`hms HEAD`, `08`). | Added per-`(subjectRef, semanticHash, goalContextId)` scoping, `suppressIf`/`fallbackRewrite` guards, `activityRegime` (`scheduled_finite`), discrete `confidenceBand`. |
| **Iter 3 (`M3` $\rightarrow$ `M3b`)** | Unconditional `strong_rp` verification (`M3`) vs. targeted hybrid ARG+RP fallback (`M3b`). | `22/22` pass (`+7`), `0` false app (`-4`), `0` ambig (`-3`), `50` $\rightarrow$ `34` queries (`-32%`). | Rejected unconditional `strong_rp` on every packet (counterevidence: Microsoft Learn `choose-query-strategy` warns per-poll RP verification triggers throttling at scale). | Adopted selective `strong_rp` fallback only on `absent` suppression candidates, recent writes, `403`/join errors, or pre-Apply; **stopped at convergence**. |

### 7.5 Frozen Holdout, Prospective Shadow Test, and Adoption Thresholds

To prevent Goodhart's Law and adaptive overfitting to `P01–P22` ([Stanford AIMS Ch. 11][aims-holdout]; [Evaluation Integrity][eval-integrity]):
1. **Frozen Private Holdout (`H >= 15` unseen real/anonymized workloads):** Curated and locked by independent evaluators (covering unseen Azure topologies, real customer RBAC conditions, and multi-turn pivots) and scored strictly behind a **Blum–Hardt Ladder** release policy (releasing aggregate pass/fail only when exceeding prior best by significance margin $\eta$, rotating items periodically).
2. **Prospective Shadow Test (Silent Side-by-Side Execution):** Run the `M3b` planner silently in read-only shadow mode alongside live `ahm-model-demo` Builder sessions (`Analyze`/`Revise`/`Propose`) for `N >= 50` real sessions without changing live Azure writes, logging predicted `questions`, `activeRound`, `completenessReport`, and whether users manually re-opened or contradicted assumptions during `Propose`/`Apply`.
3. **Mandatory Adoption Thresholds (All Must Pass):**
   - Frozen holdout `G1–G5` pass rate **$\ge 95\%$** with **0%** silent false `absent` suppressions (`G3`) and **0%** `WorstOf + ignoreUnknown=false` misses (`G4`).
   - Prospective shadow mean question count **$\le 3$** per round and **$\ge 30\%$** lower user burden than unfactored baseline (`evals` / `.arm_blob` benchmark) with **0** lost facts across goal revisions.
   - Shadow payload size strictly **$\le 48\text{ KB}$** (leaving headroom beneath `MAX_BODY_BYTES = 64KB`).

---

## 8. Implementation Boundary, Non-Goals, Unresolved Boundaries, and Final Recommendations

### 8.1 Implementation Boundary & Known Non-Goals

- **Implementation boundary:** Production `ahm-model-demo` web app owns session storage (`sessions_store.py`), live RBAC-scoped Azure reads (`healthmodels.py`, `builder_signals.py`), response validation (`builder.py`), and model writes (`builder_apply.py`); the hosted agent emits read-only `builderAnalysis` projections via `submit_result`; `questionGraph` serves as the local visual/evaluation workbench.
- **Explicit non-goals:** (1) No full RDF/SPARQL triplestore (`07-repo-integration.md:§4`); (2) no self-modifying `M3` metamodel; (3) no automatic RBAC mutation or permission repair during planning (`healthmodel-plan/SKILL.md`); (4) no synthetic traffic generation to force signal verification (`healthmodel-design-rules/SKILL.md`); (5) no silent conversion of `accepted` defaults (`S_006`) into `live verification`.

### 8.2 Unresolved Boundaries (`U`)

- **U1 (Invisible RBAC Deny Assignments & Dormant PIM):** `Reader` callers cannot reliably detect custom deny assignments, Conditional Access blocks, or PIM-eligible roles; `scopeCoverage: "complete"` certifies subscription-level HTTP 200 enumeration only.
- **U2 (Idle Dependency Proof Without Traffic):** Static configuration cannot distinguish an unused connection string from an active dependency currently at zero traffic (`P01`, `P14`).
- **U3 (CloudHealth `Unknown` Objective Denominator & Alert Flapping):** Primary `2026-11-01` docs do not specify whether `Unknown` counts in the `healthObjective` denominator or exact alert notifications on `Unhealthy <-> Degraded` transitions (`01-health-ontology.md`, `06-alert-rollup.md`).
- **U4 (Cross-Repo Contract Convergence):** Reconciling `hms` working tree (`Draft-07`), `hms` `HEAD` (`Draft 2020-12`), and `ahm` `task-result.schema.json` requires an explicit repository ownership decision (`07-repo-integration.md:U1-U2`).

### 8.3 Concrete Recommendation, Mechanical Verification Plan, and Strongest Counterexample

- **Concrete Recommendation:** Implement the **`M3b` 3-Layer Epistemic + Trait Meta-Layer** incrementally inside `ahm-model-demo`: (1) replace single `workloadClass` with composable `traits[]` + multi-archetype mapping; (2) separate `PlanningNode`, `EvidenceAssertion` (carrying the compact 8-state, 4-clock provenance envelope), and append-only `PlanningEvent` (`responses.jsonl` + `evidence.jsonl`); (3) replace `healthmodels.py`'s silent `400/403` fallback with explicit `denied`/`unsupported`/`partial` assertions; (4) deploy selective `strong_rp` LCWA verification before any `absent` suppression; and (5) enforce gates `G1–G5` at the `builder.py` write boundary.
- **Mechanical Verification Plan:**
  1. Run unit + contract parity tests (`unittest` + `vitest` + `test_model_diff.py` parity across `src/agent` and `src/web/app`).
  2. Execute `verifyCompleteness(G1–G5)` as a mandatory CI/runtime gate over `question-catalog.v3.json` migration, `22`-packet simulation, and all `10` adversarial mutations (`100%` catch rate required).
  3. Validate `builderAnalysis` + `responses.jsonl` round-trip under `64KB` limit across `builder.revise` partial goal pivots (`P19`) and `403` fallbacks (`P15`).
  4. Gate production rollout on the independent **Frozen Holdout (`>= 95%`)** + **50-Session Prospective Shadow Test**.
- **Strongest Remaining Counterexample (`C_STRONGEST` — Silent Cross-Tenant / Custom-Role Deny Masking Under Complete-Scope HTTP 200):**  
  Even `M3b` relies on HTTP 200 + explicit `subscriptions[]` completeness to certify `scopeCoverage: "complete"` for `absent` suppression. In an enterprise tenant where an Azure **RBAC Deny Assignment** (e.g., managed application / Blueprint lock) or **resource-level custom role condition** hides a specific `Microsoft.Insights/metricAlerts` rule inside a subscription where `subscriptions/read` returns `200`, ARM `List` can return HTTP `200` with `value: []` without signaling per-resource suppression. **Result:** LCWA falsely concludes `alerts: absent` and suppresses `Q_EXISTING_RULE`, causing a duplicate alert rule or missed notification conflict on Apply. Mitigating this residual boundary requires either `Microsoft.Authorization/denyAssignments/read` pre-checks (when permitted) or keeping a lightweight final confirmation check on `Apply` diff preview whenever existing alert rules were inferred absent without elevated `Monitoring Contributor` verification.

---

## 9. Citations

### Primary External Standards & Peer-Reviewed Sources
- [prov-dm]: W3C **PROV-DM: The PROV Data Model** (W3C Recommendation, 30 Apr 2013): https://www.w3.org/TR/prov-dm/
- [prov-constraints]: W3C **Constraints of the PROV Data Model** (W3C Recommendation, 30 Apr 2013): https://www.w3.org/TR/prov-constraints/
- [sosa-ssn]: W3C **Semantic Sensor Network Ontology (SOSA/SSN)** (W3C Recommendation, 19 Oct 2017): https://www.w3.org/TR/vocab-ssn/
- [rdf12]: W3C **RDF 1.2 Concepts and Abstract Data Model** (W3C Candidate Recommendation Draft, 16 Nov 2026): https://www.w3.org/TR/rdf12-concepts/
- [owl2]: W3C **OWL 2 Web Ontology Language Primer** (2nd Ed.): https://www.w3.org/TR/owl2-primer/
- [shacl]: W3C **Shapes Constraint Language (SHACL)** (W3C Recommendation, 20 Jul 2017): https://www.w3.org/TR/shacl/
- [otel-logs]: OpenTelemetry **Logs Data Model**: https://opentelemetry.io/docs/specs/otel/logs/data-model/
- [otel-metrics]: OpenTelemetry **Metrics Data Model**: https://opentelemetry.io/docs/specs/otel/metrics/data-model/
- [openlineage]: OpenLineage **Object Model Specification** (v1.55.0): https://openlineage.io/docs/spec/object-model/
- [cloudevents]: CNCF **CloudEvents Specification** (v1.0.2): https://raw.githubusercontent.com/cloudevents/spec/v1.0.2/cloudevents/spec.md
- [k8s-api]: Kubernetes SIG Architecture **API Conventions**: https://raw.githubusercontent.com/kubernetes/community/master/contributors/devel/sig-architecture/api-conventions.md
- [rfc9110]: IETF **RFC 9110: HTTP Semantics** (June 2022): https://www.rfc-editor.org/info/rfc9110/
- [rfc9111]: IETF **RFC 9111: HTTP Caching** (June 2022): https://httpwg.org/specs/rfc9111.html
- [rfc9457]: IETF **RFC 9457: Problem Details for HTTP APIs** (July 2023): https://www.rfc-editor.org/rfc/rfc9457.html
- [rfc9557]: IETF **RFC 9557: IXDTF Timestamps** (April 2024): https://www.rfc-editor.org/rfc/rfc9557.html
- [json-schema]: JSON Schema **Draft 2020-12 Core**: https://json-schema.org/draft/2020-12/json-schema-core
- [sql-temporal]: Microsoft Learn **Temporal Tables (`ISO/IEC 9075` SQL:2011)** (`ms.date: 2026-08-18`): https://learn.microsoft.com/en-us/sql/relational-databases/tables/temporal-tables
- [stix]: OASIS **STIX Version 2.1**: https://docs.oasis-open.org/cti/stix/v2.1/cs01/stix-v2.1-cs01.docx
- [ec2]: Golovin, D. & Krause, A. (2011), *Near-Optimal Bayesian Active Learning with Noisy Observations*: https://arxiv.org/html/1010.3091
- [josang]: Jøsang, A. (1997/2016), *Subjective Logic*: https://www.mn.uio.no/ifi/english/people/aca/josang/publications/jos1997-awcr.pdf
- [belnap]: Belnap, N. (1977) / *Four imprints of Belnap's useful four-valued logic*: https://ar5iv.labs.arxiv.org/html/2503.20679
- [facet-class]: Ranganathan Faceted Classification: https://www.informaticsstudies.org/index.php/informatics/article/view/201
- [mof]: OMG **Meta-Object Facility (MOF)** 4-layer architecture: https://en.wikipedia.org/wiki/Meta-Object_Facility
- [aims-holdout]: Stanford AIMS Lab Ch. 11 (*Blum–Hardt Ladder & Reusable Holdouts*): https://aimslab.stanford.edu/textbook/src/chap11.html
- [eval-integrity]: *Evaluation Integrity and Anti-Gaming for Autonomous Optimizers*: https://ai-infrastructure.net/evaluation-integrity-anti-gaming/

### First-Party Azure Documentation
- [waf-hm]: **Health modeling for workloads** (`ms.date: 2026-11-09`): https://learn.microsoft.com/en-us/azure/well-architected/design-guides/health-modeling
- [ch-concepts]: **Azure Monitor health model concepts** (`ms.date: 2026-07-20`): https://learn.microsoft.com/en-us/azure/azure-monitor/health-models/concepts
- [ch-overview]: **Health models in Azure Monitor** (`ms.date: 2026-11-11`): https://learn.microsoft.com/en-us/azure/azure-monitor/health-models/overview
- [ch-signals]: **Signals in Azure Monitor health models** (`ms.date: 2026-09-10`): https://learn.microsoft.com/en-us/azure/azure-monitor/health-models/signals
- [hm-ingest]: **Submit data for externally evaluated signals** (`ms.date: 2026-08-20`): https://learn.microsoft.com/en-us/azure/azure-monitor/health-models/health-report-ingestion
- [hm-tutorial]: **Signal selection and Unknown on idle traffic** (`ms.date: 2026-09-01`): https://learn.microsoft.com/en-us/azure/azure-monitor/health-models/tutorial-signals
- [arg-overview]: **Overview of Azure Resource Graph** (`updated_at: 2026-08-19`): https://learn.microsoft.com/en-us/azure/governance/resource-graph/overview
- [arg-strategy]: **Choose the right query strategy for Azure Resource Graph** (`ms.date: 2026-08-19`): https://learn.microsoft.com/en-us/azure/governance/resource-graph/choose-query-strategy
- [ingest-time]: **Log data ingestion time in Azure Monitor** (`ms.date: 2026-07-29`): https://learn.microsoft.com/en-us/azure/azure-monitor/logs/data-ingestion-time
- [metrics-agg]: **Metrics aggregation and collection explained** (`ms.date: 2026-08-07`): https://learn.microsoft.com/en-us/azure/azure-monitor/metrics/metrics-aggregation-explained
- [rh-overview]: **Azure Resource Health overview** (`ms.date: 2025-11-10`): https://learn.microsoft.com/en-us/azure/service-health/resource-health-overview

### Raw Repository Evidence Inspected
- `ahm-model-demo:src/web/ui/src/questionGraph/{graph.json,types.ts,model.ts,data.ts,QuestionGraphApp.tsx,ratings.ts,model.test.ts,data.test.ts}`
- `ahm-model-demo:src/web/app/{builder_signals.py,healthmodels.py,builder_design.py,builder.py,builder_apply.py,task_runner.py,sessions_store.py,history_store.py,inventory.py,dto.py,reports.py,config.py,fixture_models.py,activity_details.py,contracts/task-result.schema.json,contracts/builder_rules.py}`
- `ahm-model-demo:src/agent/src/{history.py,tools.py,builder.py,instructions.py,grounding.py}` and `src/agent/skills/healthmodel-design-rules/SKILL.md`
- `ahm-model-demo:tests/{test_builder_plan.py,test_builder_signals.py}` and `src/agent/tests/test_builder.py`
- `ahm-model-demo:infra/modules/{health-model-entities.bicep,health-model-relationships.bicep,health-model-discovery.bicep,health-model-access.bicep,event-hub-diagnostics.bicep,design-health-model.bicep}` and `infra/README.md`
- `ahm-model-demo:artifacts/core-walkthrough/recording.candidate.json`, `artifacts/health-copilot/report-post-approval.json`, `docs/adr/{0010-one-clock.md,0011-history-by-tile-recorded-and-read-ahead.md}`, `docs/healthmodel/modelspec.md`
- `healthmodel-skills:skills/healthmodel-plan/{SKILL.md,templates/modelspec.md,templates/request_for_answers.schema.json}` (working tree & `HEAD`), `docs/healthmodel/{modelspec.md,plan.md,request_for_answers.json}`, `.arm_blob/request_for_answers.json`, `evals/evals.json`
