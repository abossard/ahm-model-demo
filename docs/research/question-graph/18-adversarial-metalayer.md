# Question Graph 18: Adversarial Review of Meta-Layer Architectures and Unified System Design for Health-Model Planning

- **Research date:** 30 November 2026
- **Scope:** Independent end-to-end architecture, adversarial critique, formal ground-truth definition, 24-workload simulation, SQLite query benchmarking, 12-mutant completeness verification, provenance/lifecycle semantics, migration strategy, and holdout/shadow evaluation protocol for health-model planning questions across `ahm-model-demo` and `healthmodel-skills`.
- **Independence & non-interference:** Derived strictly from raw repository artifacts (`src/web/ui/src/questionGraph/*`, `src/web/app/*`, `src/agent/*`, `docs/adr/*`, `docs/healthmodel/*`, `healthmodel-skills/skills/*`, `healthmodel-skills/evals/*`, `healthmodel-skills/results/*`, `healthmodel-skills/.arm_blob/*`) and independent primary standards/literature. No sibling `09–17` reports were read or consulted; inter-agent agreement is never used as evidence. Implementation files were not modified.
- **Epistemic labels:** **`[F]`** Observed fact (verified in raw code, test/eval output, or primary specification); **`[I]`** Inferred hypothesis or analytical consequence; **`[R]`** Concrete engineering recommendation; **`[U]`** Unresolved boundary or open empirical unknown.

---

## Executive Verdict

**Reject a universal generic meta-layer** (an open-world OWL ontology, generic `MetaNode`/`MetaEdge` EAV property graph, free-form production rules engine, or exact Bayesian influence diagram above the question graph). **Also reject a flat hand-wired graph with no meta-structure** (the current `v2.0.0` `graph.json` design).

**Recommend a Narrow Faceted Closed-World Meta-Layer (`v3.0.0`)**: keep a **closed, strictly typed 11-sort domain core** (`Outcome`, `WorkloadClass`, `ArchitectureFlavor`, `ScenarioCandidate`, `AzureResource`, `Evidence`, `Signal`, `Decision`, `Question`, `Assumption`, `Policy`), and introduce **declarative Orthogonal Aspect Packs** as the *only* meta-layer—solely to bind cross-cutting policies (alerting, quiet/Unknown handling, rollup impact, access denials) and multi-dimensional workload facets (`workload_class`, `arch_flavor`, `interaction_mode`, `transport_trait`, `topology`, `auth_mode`, `resource_type`) with explicit `requires_any` and `excludes` polarities, compiled ahead-of-time into **indexed closed-world relational/JSON tables** queried via stratified Datalog / SQLite CTEs and ranked by **2-step gate-lookahead equivalence-class splitting** over an **append-only epoch-scoped provenance ledger**.

Why both extremes fail in raw evidence:
1. **`[F]` Why the current flat graph (`v2.0.0`, 97 nodes / 142 edges) fails without faceted composition:** Mechanical inspection of `ahm-model-demo:src/web/ui/src/questionGraph/graph.json:1-1589` and `model.ts:13-48` reveals **7 concrete defects**: `F_CHECKOUT` is completely orphaned from all 14 outcomes/scenarios (`graph.json:1538` uses `relation: "suggests"`, excluded by `PATH_RELATIONS` at `model.ts:13`); **12 of 14 roots** lack both `D_ALERT_POLICY` and `D_SIGNAL_POLICY` because cross-cutting edges were manually wired only to `O_WEBSITE_AVAILABLE` and `S_WEBSITE_AVAILABILITY`; `O_AZURE_SQL_AVAILABILITY` reaches **0 questions**; **23 of 23 non-trivial `architecture` flavors** (`spa`, `static`, `server-rendered`, `grpc`, `remote`, `local`, `gateway`, etc.) are dead UI state never passed to `outcomeMatches`, `scenarioMatches`, `pathNodeIds`, or `questionPlan` (`QuestionGraphApp.tsx:206-245`); `mcp`, `middleware`, and `capability` have zero dedicated scenarios or questions; **9 flow/resource questions** use unparameterized global `decisionKey` strings (`request.latencyLimit`, `request.cacheRole`) that collide and suppress distinct per-flow decisions in hybrid apps; and `Q_ALERT_SEVERITY` (`graph.json:779-796`) emits `"0".."3"` whereas `Microsoft.CloudHealth` `2026-11-01` uses `"Sev0".."Sev4"`.
2. **`[F]` Why a generic universal meta-layer fails:**
   - *False universality & hidden Azure contradictions:* `Microsoft.CloudHealth` (`2026-11-01`) makes child `impact` (`Standard | Limited | Suppressed`) an **entity-wide property across all parents**, not an edge weight, and defines `WorstOf` with `Unknown = 0` as **lowest severity** so `ignoreUnknown: false` has zero observable effect (`Azure/azure-rest-api-specs:.../CloudHealth/main.tsp:631-636`; live failure `G11` in `ahm-model-demo:docs/healthmodel/modelspec.md:690`). A generic meta-graph with edge weights or symmetrical three-valued rollup compiles to invalid or silently broken Azure models.
   - *Open-world vs. closed-world contradiction:* OWL ontologies assume the Open World Assumption (missing alert receivers or missing telemetry is consistent with unstated receivers existing), whereas health-model planning requires **closed-world completeness** (W3C SHACL 1.2 Core) paired with a **5-valued epistemic state** (`observed | absent | denied | unsupported | unknown`) so `403 denied` is never conflated with verified `absent`. Moreover, OWL 2 EL explicitly bans numeric/boolean datatypes (`xsd:double`, `xsd:int`, `xsd:boolean`) required for threshold validation (`W3C OWL 2 Profiles §2.2.6`).
   - *Query & validation blowup:* In an executable SQLite benchmark over 5,000 nodes (`2,000` questions, `2,000` evidence records), a generic EAV meta-graph (`meta_nodes` + `meta_props` + `meta_edges`) required **8 index self-joins** and took **1,116.16 ms** per transitive ready-frontier query, versus **1.518 ms** on typed core + facet tables (**735.3× slower**), while forfeiting static JSON Schema / CEL type checking (`task-result.schema.json` requires `additionalProperties: false`).
   - *Decision-network & greedy VOI breakdown:* Computing exact Value of Information (VOI) in graphical models is $\text{NP}^{\text{PP}}$-hard even on polytrees and `#P`-complete on Naive Bayes (Krause & Guestrin 2009), while 1-step myopic VOI yields **zero gain** on complementary gate pairs (e.g., asking regional roles without state replication).

---

## 1. Raw Baseline Audit & Real Failure Evidence

### 1.1 Mechanical Audit of Raw `questionGraph` (`v2.0.0`) and `question_graph.schema.json` (`v1.0.0`)

Inspection and programmatic traversal of `ahm-model-demo:src/web/ui/src/questionGraph/{types.ts,data.ts,model.ts,graph.json,QuestionGraphApp.tsx,GraphCanvas.tsx}` and `healthmodel-skills:skills/healthmodel-plan/templates/{question_graph.schema.json,request_for_answers.schema.json}` establish the following observed facts:

| ID | Raw Artifact & Locator | Observed Defect `[F]` | Architectural Root Cause `[I]` |
|---|---|---|---|
| **C1** | `ahm:src/web/ui/src/questionGraph/graph.json:1538`, `model.ts:13` | `F_CHECKOUT` (`"Submit an order"`) is **unreachable from all 14 outcomes and scenarios** (`0` paths). `checkout-outcome-flow` uses `relation: "suggests"`, which `PATH_RELATIONS` (`requires`, `measures`, `answers`, `details`) drops. Its 4 outgoing edges (`checkout-web`, `checkout-data`, `checkout-rollup`, `checkout-observability`) are dead data. | Separating `Outcome` from `Scenario` by changing an edge label without a reachability invariant orphaned the entire checkout flow subgraph. |
| **C2** | `ahm:src/web/ui/src/questionGraph/graph.json:1095-1542` | **12 of 14 roots** (`O_REGIONAL_CONTINUITY`, `O_COMPLETE_CHECKOUT`, `O_FINISH_JOBS`, `O_FRESH_DATA`, `O_FINISH_BATCH`, `O_GROUNDED_AI`, `O_AZURE_SQL_AVAILABILITY`, `S_REGIONAL_FAILOVER`, `S_ASYNC_WORK`, `S_DATA_INGESTION`, `S_BATCH_WORK`, `S_MANAGED_AI`) miss **both** `D_ALERT_POLICY` and `D_SIGNAL_POLICY`. `O_AZURE_SQL_AVAILABILITY` reaches **0 questions** (`qs = []`). `O_FINISH_JOBS` reaches **1 question** (`Q_WORK_COMPLETION`). | Cross-cutting policies (alerting, quiet/Unknown handling, objectives) are hand-wired point-to-point instead of attached via orthogonal policy facets. |
| **C3** | `ahm:src/web/ui/src/questionGraph/QuestionGraphApp.tsx:206-245`, `graph.json:5-115` | **23 of 23 non-trivial `architecture` flavors** across 10 workload classes (`spa`, `static`, `server-rendered`, `rest`, `graphql`, `grpc`, `remote`, `local`, `gateway`, `integration`, `service`, `embedded`, `queue`, `event`, `orchestrated`, `streaming`, `etl`, `batch`, `scheduled`, `on-demand`, `model`, `grounded`, `orchestration`) are **100% inert**: `architectureId` only unlocks a UI gate (`ready = Boolean(workload && architectureId)`) and never enters graph filtering or question selection. | Enumerative UI taxonomy was bolted above an untagged node graph with no facet-binding semantics. |
| **C4** | `ahm:src/web/ui/src/questionGraph/graph.json:232-357, 945-1065` | **8 of 9 named workload classes** have zero dedicated narrow outcomes/scenarios (`<= 3` classes). Specifically, `mcp`, `middleware`, and `capability` have **zero specific scenarios, components, signals, or questions** anywhere in the 97-node graph, falling back to website/queue generics. | Scenario coverage grew by ad-hoc Azure resource combinations rather than systematic facet coverage across workload classes. |
| **C5** | `ahm:src/web/ui/src/questionGraph/graph.json:807-1055`, `model.ts:169-189` | **9 flow/resource-scoped questions** (`Q_LATENCY`, `Q_IMPACT`, `Q_CACHE_ROLE`, `Q_AUTHORITATIVE_STORE`, `Q_QUEUE_OUTCOME`, `Q_QUEUE_AGE`, `Q_QUEUE_DEADLETTER`, `Q_INGESTION_POINT`, `Q_INGESTION_LAG`) use **unparameterized global `decisionKey` strings** (e.g., `request.latencyLimit`). In any multi-flow path, `questionPlan()` merges and suppresses flow 2's threshold/impact question into flow 1's! | `decisionKey` is an opaque string literal instead of a structured tuple `(domain, subjectScope, subjectRole, attribute)`. |
| **C6** | `ahm:graph.json:779-796` vs. `hms:.arm_blob/request_for_answers.json:118-124` & `hms:request_for_answers.schema.json:173-190` | `Q_ALERT_SEVERITY` emits `"0".."3"`, whereas `.arm_blob/request_for_answers.json` and `Microsoft.CloudHealth` `AlertSeverity` use `"Sev0".."Sev4"`. `request_for_answers.schema.json` leaves `response.value` completely untyped, accepting text answers for boolean widgets or `min > max`. | Hand-maintained schema copies across `hms` (`1.0.0`) and `ahm` (`2.0.0`) lack shared canonical domain types and closed-world response-fit validation. |
| **C7** | `ahm:graph.json:475-490, 1020-1040, 1106` & `ADR 0012`/`0014` | `O_GROUNDED_AI` unconditionally asks `Q_AI_RETRIEVAL` even when `architecture = "model"` and no `Microsoft.Search/searchServices` exists. Meanwhile `Q_LATENCY` proposes `3s` (`graph.json:834`), which marks `playground-mcp`'s healthy 25-second `wait_for_change` MCP long-poll (`docs/adr/0014-a-view-learns-of-a-change-by-a-long-poll-tool.md:3-14`) permanently `Unhealthy`! | Absence of negative facet guards (`excludes`) allows generic defaults to poison specialized architectures. |

### 1.2 Empirical Interaction & Live Deployment Failures in Repository History

- **`[F]` Un-gated question dumping vs. under-asking on identical ARM input:** On the same `ahm-model-demo` ARM export, `hms:.arm_blob/request_for_answers.json:1-178` emitted **17 simultaneous questions**—asking `Q_HOME_ALERT_STATES`, `Q_HOME_ALERT_SEVERITY`, `Q_HOME_ACTION_GROUP`, `Q_MCP_ALERT`, `Q_MCP_ALERT_STATES`, `Q_MCP_ALERT_SEVERITY`, and `Q_MCP_ACTION_GROUP` *before* `Q_FLOW_SCOPE` or `Q_HOME_ALERT` was answered—whereas `hms:docs/healthmodel/request_for_answers.json:1-31` emitted only **2 questions** (`Q_ALERT_RECIPIENT`, `Q_OWNER`), omitting flow scope and objectives entirely.
- **`[F]` High-token prose reasoning still misses deterministic graph/signal math:** In `hms:results/2026-11-13T130258.062/gpt-6.1-sol.json:19-40,122-135,254-268` (`eval_id: run-1794567799`), an agent consumed **10,095,801 input tokens across 118 turns (79.4 minutes)** yet failed two mechanical checks: (1) it dropped data-less blob-count signals onto generic Storage `Availability`, losing empty-store failure meaning without a semantic replacement (`line 132`); and (2) when 24/24 signals started `Unknown`, it failed to report whether the root could show `Healthy` (green) while most children were `Unknown` (`line 264`).
- **`[F]` Live telemetry & control-plane traps in `CORE` (`hm-anboahmdemo`):** `ahm:docs/healthmodel/modelspec.md:148-155,645-692` documents live Azure traps that any planning question system must model as first-class facts:
  1. `ACTION_CORE` (`ag-anboahmdemo-root`) is `Enabled` in ARM yet has **zero notification receivers** (`G02`, `modelspec.md:148,681`)—proving ARM existence of an Action Group never closes `alert.recipient`.
  2. Blob Storage `Availability` and `SuccessE2ELatency` returned **only 2 points in 24 hours** when idle (`SG24–SG25`, `G09`, `modelspec.md:645-646,688`), turning `Unknown` overnight.
  3. Cognitive Services `ModelRequests` filtered to `StatusCode eq '429'` returned **0 datapoints in 24 hours** (`SG35`, `modelspec.md:656`), whereas unfiltered `ClientErrors` returned `288/288` points.
  4. Foundry hosted-agent container status returned **`403` (`accounts/AIServices/agents/read`)** (`G07`, `modelspec.md:686`), while FastAPI route `5xx` stayed green during partial `Apply` rejections (`G06`, `modelspec.md:685`).

---

## 2. Formal Ground Truth: Ontological Sorts, Decision Space, Cost Model, and Stopping Rule

Before optimizing any metamodel or algorithm, we establish formal ground truth so "completeness" and "fewest defensible questions" are mechanically measurable rather than subjective.

### 2.1 Strict Separation of the 11 Domain Sorts

A valid planning system **must keep 11 sorts disjoint** (`kind` discriminated union, never collapsed into one `MetaConcept` or conflated in prose):

| # | Sort | Exact Semantic Role | Mutability & Owner | What It Must NEVER Be Conflated With |
|---|---|---|---|---|
| 1 | **`Outcome`** | User- or business-valued commitment (`"Shopper completes checkout"`, `"Consumer reads data <15m old"`). | User intent | `ScenarioCandidate` (an implementation pattern) or `AzureResource` (unless user explicitly asks to watch one resource). |
| 2 | **`WorkloadClass`** | Functional category of work; modeled as a **non-empty set** $W_c \subseteq \mathcal{C}$ so hybrids (`W22`: `{interactive, api, mcp, ai}`) are native. | User / repo evidence | Single-select mutually exclusive tree (`QuestionGraphApp.tsx:297`), which breaks hybrid apps. |
| 3 | **`ArchitectureFlavor`** | Structural realization per class (e.g., `interactive -> static | spa | server-rendered | unknown`; `mcp -> remote | local | unknown`). | User / repo / IaC | `WorkloadClass` (`api + grpc` vs `api + rest` share outcomes but differ in ingress/PromQL signals). |
| 4 | **`ScenarioCandidate`** | Falsifiable architectural/failure hypothesis (`S_REGIONAL_FAILOVER`, `S_MCP_LONGPOLL_VIEW`, `S_DUAL_SPEED_INGEST`). | System hypothesis | Confirmed `Flow` or `Outcome`—a resource-type match only unlocks its **disconfirming question**. |
| 5 | **`AzureResource`** | Concrete ARM resource ID, type, location, SKU, sub-resource, and configured links. | Reader / Inventory | Logical `Component` (components survive resource replacement to preserve CloudHealth history). |
| 6 | **`Evidence`** | Provenance-stamped lookup/probe record with 5-valued epistemic state $\Sigma_E = \{\text{observed}, \text{absent}, \text{denied}, \text{unsupported}, \text{unknown}\}$. | Reader / Probe | `Assumption` or `Decision`; `denied`/`unknown` never implies `absent`. |
| 7 | **`Signal`** | Executable numeric/state check (`AzureResourceMetric`, `LogAnalyticsQuery`, `PrometheusMetricsQuery`, `ResourceHealth`, `External`). | Verified binding | `Alert` (alerts live on entities, never signals) or unverified prose wish (`promised_future_work`). |
| 8 | **`Decision`** | Canonical model-shaping variable $d = (\text{domain}, \text{scope}, \text{role}, \text{attribute})$ whose value alters compiled topology, signals, rollup, or alerts. | Planner state | `Question` (many decisions resolve via Reader, measurement, or safe assumption without asking!). |
| 9 | **`Question`** | Single-decision user prompt + typed `QuestionWidget` emitted *only* when $d$ is user-owned, applicable, unresolved, and dependency-ready. | Request backlog | `Task` (`GLOSSARY.md:23-26` calls Tasks "Questions" in workspace UI; planning uses *Planning question*). |
| 10 | **`Assumption`** | Explicit, reversible starting value (`PT5M` grain, `80%/95%` CPU saturation, `99%` draft objective) with recorded rationale and invalidation trigger. | Planner default | Accepted user commitment (`userInput`) or verified live telemetry (`measurement`). |
| 11 | **`Policy`** | Cross-cutting operational rule over reachable states: child `impact`, parent `rollup`/`ignoreUnknown`, `healthObjective`, `alert` placement/states/severity/routing, and quiet/missing-evidence behavior. | User policy + compiler check | Point-to-point scenario prose (must apply orthogonally to every active outcome/flow). |

### 2.2 Decision Variables, Asymmetric Miss Cost $C_{\text{miss}}$, and Ask Burden $C_{\text{ask}}$

Let $\mathcal{D}(W)$ be the ground-truth set of material decisions for workload $W$. Each decision $d \in \mathcal{D}(W)$ has:
- **Asymmetric Miss Cost $C_{\text{miss}}(d) \in [1, 10]$**: operational harm of compiling a health model with $d$ wrong or omitted:
  - **Tier S ($C_{\text{miss}} = 9\text{–}10$, Silent Outage / Page-to-Nowhere / Wrong Architecture):** Modeling an unmonitored flow (`scope.flows`), alerting an empty 0-receiver action group (`alert.recipient`), placing an Unhealthy-only root alert above a `Limited`-impact child (`alert.placement`), assuming secondary SQL state replicates when it uses a regional server (`regional.state_rep`), treating a derived Redis cache as system-of-record or vice versa (`state.cache_role`), or slapping a `3s` HTTP latency failure rule onto a `25s` MCP long-poll endpoint (`mcp.longpoll_or_stream`).
  - **Tier A ($C_{\text{miss}} = 7\text{–}8$, Chronic False Positives / Blind Quiet Periods / Semantic Misclassification):** Missing quiet-period liveness alongside sparse metrics (`signal.quiet_liveness`), ignoring KEDA worker DB saturation (`async.db_backpressure`), counting accepted OpenAI `content_filter` 400s as model downtime (`ai.filter_policy`), or conflating caller OBO `403` with MCP server failure (`mcp.obo_vs_host_fault`).
  - **Tier B ($C_{\text{miss}} = 5\text{–}6$, Suboptimal Policy Tuning):** Draft health objective (`99%` vs `99.9%`), alert severity (`Sev1` vs `Sev2`), overlapping existing alert rule disposition (`correlate` vs `retain`).
  - **Tier C ($C_{\text{miss}} = 1\text{–}3$, Reversible Technical Parameter — NEVER ASK BY DEFAULT):** Metric `timeGrain` (`PT5M` vs `PT15M`, derived from source latency), `refreshInterval`, container CPU/memory starting cutoffs (`80%/95%`). Whenever $C_{\text{miss}}^{\text{net}}(d \mid \text{assumption}) \le \tau_{\text{assume}}$ and $d$ is not a business commitment or permission gate, $d$ **must resolve via `Assumption` (`proposalMode = "assumption"`), asking 0 questions**.
- **Cognitive Ask Burden $C_{\text{ask}}(q) \in [1, 4]$**:
  - `1`: `boolean` or `single_select` ($\le 4$ plain options) with an evidence-backed `proposed` prefill.
  - `2`: `number` with unit/bounds, `multi_select`, or scoped `select_resource` picker populated from Reader inventory.
  - `3`: Unprefilled `text` naming one concrete operation, deadline, or owner.
  - `4`: Compound or cross-subject free-text prompt (**banned by schema invariant**).

### 2.3 Closed-World + 5-Valued Epistemic Applicability Predicate $\alpha(d, F, E, \mathcal{H}_t)$

Under our 5-valued epistemic lattice $\Sigma_E = \{\text{observed}, \text{absent}, \text{denied}, \text{unsupported}, \text{unknown}\}$ (extending Belnap's four-valued epistemic logic $\mathcal{FOUR}$ and Kleene strong three-valued logic $K_3$ to separate RBAC denial from provider non-support):
- **Verified Fact Closure:** Evidence $e$ closes a factual gap iff $\text{state}(e) \in \{\text{observed}, \text{absent}\}$ under a **complete scoped read** (`partialScope = false`).
- **Epistemic Non-Collapse Invariant:** $\text{state}(e) \in \{\text{denied}, \text{unsupported}, \text{unknown}\}$ **never** evaluates `suppress_if_absent(e)` to `true`. Instead, `denied` activates `access.denied_scope`, while `unsupported` (e.g., HTTP 422 on Container Apps Resource Health, or unrunnable PromQL in MCP) activates deterministic signal fallback (`Q7` swap) without blaming the workload.
- **Applicability Predicate:** Decision $d$ is applicable at epoch $t$ iff:
  $$\alpha(d, F_t, E_t, \mathcal{A}_t) \iff \Big(\forall f \in \text{req}(d): F_t[f] \cap \text{req}(d)[f] \neq \emptyset\Big) \land \Big(\forall f \in \text{exc}(d): F_t[f] \cap \text{exc}(d)[f] = \emptyset\Big) \land \neg\exists e \in \text{supAbs}(d): \text{state}(e) = \text{absent}$$

### 2.4 Observable Stopping Condition

The questioning loop **terminates deterministically** at state $\mathcal{S}_t$ when the active ready user-question set is empty:
$$\text{Stop}(\mathcal{S}_t) \iff \Big\{ q \in \mathcal{Q}(\mathcal{S}_t) \;\Big|\; \alpha(q) \land \text{channel}(q) = \text{user} \land \text{state}_t(q) = \text{unanswered} \land \text{proposalMode}(q) \neq \text{assumption} \land \text{prereqsMet}_t(q) \land \Delta R(q \mid \mathcal{S}_t) > C_{\text{ask}}(q) \Big\} = \emptyset$$
Note two critical properties:
1. If blocked questions remain solely because a prerequisite was answered `unknown` or `declined` (or blocked by `denied` Reader access that the user cannot grant), `Stop` holds **for the current scope**: blocked items remain inspectable in `blocked` and open as `G_` gaps in `modelspec.md`, never looping infinitely.
2. Within any single interactive turn, at most **$K_{\max} = 3$ pairwise-independent frontier questions** are surfaced (`activeRound`), while non-interactive runs continue planning immediately using visible `Assumption` records and serialize the full ranked `backlog` into `request_for_answers.json`.

---

## 3. Primary-Source Adversarial Comparison of Candidate Paradigms

We evaluate five architectural paradigms against primary specifications and executable benchmarks:

| Criterion | 1. Universal Ontology / EAV Meta-Graph (`OWL` / `MetaNode`) | 2. Probabilistic Decision Network (`Influence Diagram` / Exact VOI) | 3. Production Rules Engine (`Rete` Forward Chaining) | 4. No Meta-Layer (Imperative Code + Flat `v2.0.0` Graph) | 5. **Narrow Faceted Closed-World Core + Aspect Packs (`H3-v3`)** |
|---|---|---|---|---|---|
| **World Assumption** | **Open-World (OWA)** (`W3C OWL 2`): missing receiver/signal is non-violating; OWL 2 EL bans `double`/`int`/`boolean` (`w3.org/TR/owl2-profiles`). | Closed distribution over pre-enumerated random variables; requires calibrated priors $P(\theta)$ that do not exist for novel repos. | Operational working-memory mutation; non-monotonic `retract` depends on rule Agenda conflict-resolution priority (Forgy 1982). | Implicit ad-hoc TypeScript checks (`model.ts`); silent omission when edges are forgotten (`12/14` roots in `v2.0.0`). | **Closed-World (SHACL-like)** over schema + explicit **5-valued epistemic state** (`observed`, `absent`, `denied`, `unsupported`, `unknown`). |
| **Computational & Query Complexity** | OWL 2 DL consistency is **2-NExpTime-complete**; SQLite EAV 5k-node frontier query = **1,116.16 ms** (8 self-joins). | Exact VOI is **$\text{NP}^{\text{PP}}$-hard** even on polytrees; VOI evaluation is **$\#\text{P}$-complete** on Naive Bayes (Krause & Guestrin 2009). | Active rule termination & confluence are **undecidable** in general (Aiken, Widom & Hellerstein 1992). | `O(V + E)` in JS memory, **not declaratively queryable** across tasks/sessions without custom code per query. | Stratified Datalog / SQLite CTE = **`PTIME` (linear $O(\|R\|+\|F\|)$** via Extended Magic); 5k-node query = **1.518 ms (735.3× faster)**. |
| **Domain Contradiction Safety** | **Low:** generic edge weights hide `CloudHealth` child-wide `impact` and `WorstOf` `Unknown=0` semantics (`main.tsp:631-636`). | **Medium:** models utility, but collapses hard ARM/TypeSpec structural constraints into soft expected utilities. | **Low–Medium:** implicit rule cascades obscure why a question disappeared or why two rules conflicted. | **Low:** allowed `F_CHECKOUT` orphan, `"0".."3"` severity drift, and `3s` latency on `25s` MCP long-poll. | **High:** domain invariants (`CloudHealth` impact/rollup, widget-value fit, `excludes` guards) are first-class typed compiler checks. |
| **Adding a New Workload Type (e.g., `iot_edge`)** | Easy to insert triples, **hard to validate**—arbitrary keys bypass JSON Schema (`additionalProperties` open). | Hard: requires conditional probability tables $P(E \mid W, \theta)$ across all existing variables. | Medium: new rules can silently shadow or cycle with existing salience rules. | **Hard:** requires editing `WorkloadClass` enums, hand-wiring $O(\|P\|)$ policy edges, and updating UI/backend code. | **Data-only Pack addition (0 engine changes):** declare facet values + decision pack; universal policy facets attach automatically. |
| **Contract & Schema Compatibility** | **Breaks** `task-result.schema.json` (`additionalProperties: false`, byte-identical agent/web parity). | Requires shipping probability tables & solver into browser + Python web app. | Requires shipping/synchronizing Rete engine in Python (`src/web/app`) and TS (`src/web/ui`). | Already drifts across 3 hand-copied schemas (`hms` `1.0.0`, `ahm` `2.0.0`, `builder/types.ts`). | **Compiles cleanly** to existing `request_for_answers.json` (`1.0.0`), `task-result.schema.json`, and SQLite/TS views. |

### Key Primary-Source Counterevidence Against Over-Abstraction

1. **`[F]` W3C OWL 2 vs. W3C SHACL 1.2 Core Impedance (`https://www.w3.org/TR/owl2-profiles/`, `https://www.w3.org/TR/shacl12-core/`):** OWL is an *inference* language under the Open-World Assumption (OWA) and Non-Unique Name Assumption: if an `ActionGroup` has zero `emailReceivers` in the graph, an OWL reasoner cannot conclude the alert notifies nobody because an unstated receiver might exist elsewhere. Conversely, W3C SHACL 1.2 Core validates immutable data graphs idempotently under the Closed-World Assumption (CWA), but literature on SHACL + OWL interaction proves that combining open-world entailment with closed-world constraint checking requires non-trivial model completions and loses tractable SQL rewriting. Furthermore, OWL 2 EL achieves `PTIME` classification specifically by **prohibiting** `xsd:double`, `xsd:float`, `xsd:int`, and `xsd:boolean`—the exact types required for health-model signal thresholds and boolean widgets!
2. **`[F]` Kubernetes CRD Structural Schema & CEL Cost Mandate (`https://kubernetes.io/docs/reference/using-api/cel/`, `https://kubernetes.io/blog/2022/09/23/crd-validation-rules-beta/`):** Kubernetes tried schemaless extension blobs (`x-kubernetes-preserve-unknown-fields`) and explicitly deprecated/banned them at CRD roots in `apiextensions.k8s.io/v1`: unknown generic fields are **invisible to type-checked CEL validation rules** and defeat static worst-case cost estimation (which relies on explicit `maxItems`, `maxProperties`, and `maxLength` bounds—identical to `ahm-model-demo`'s `MAX_BUILDER_RESOURCES = 32` and `maxItems: 12` in `task-result.schema.json`).
3. **`[F]` OpenTelemetry Weaver Two-Level Registry Limit (`https://opentelemetry.io/docs/specs/semconv/general/semantic-convention-groups/`, `https://opentelemetry.io/blog/2025/otel-weaver/`):** Managing 900+ attributes across 70+ observability domains, OpenTelemetry explicitly avoided deep multi-layer metamodel inheritance (such as OMG's 4-layer MOF `M0–M3`), restricting Weaver registries to **at most two levels** (a typed core semantic convention registry + one domain overlay registry) compiled into self-contained resolved schemas (**Schema v2**) for type-safe code generation.
4. **`[F]` Complexity & Myopia Pitfalls in Decision Networks (`Krause & Guestrin, JAIR 35:557–591, 2009`; `Cooper, AIJ 42:393–405, 1990`; `Golovin & Krause, JAIR 42:427–486, 2011`):** Exact Bayesian network inference is `NP`-hard (Cooper 1990), computing decision-theoretic VOI is `#P`-complete even on Naive Bayes, and optimizing non-myopic VOI is $\text{NP}^{\text{PP}}$-hard even on polytrees (Krause & Guestrin 2009). Adaptive greedy selection enjoys a $(\ln |\mathcal{H}| + 1)$ near-optimality guarantee **if and only if** the objective is *adaptive submodular* and *strongly adaptive monotone*—such as equivalence-class version-space reduction in Generalized Binary Search (Golovin & Krause 2011, Theorem 9.1). When two questions form a **complementary gate** (e.g., `regional.roles` $\land$ `regional.state_rep` before regional continuity is decidable), naive 1-step myopic utility assigns `0` standalone model-change gain to the first question unless **gate-pair lookahead** or **version-space hypothesis mass splitting** is used.
5. **`[F]` Faceted Classification vs. Enumerative Hierarchies (`Condorcet 1794`; `Ranganathan 1933`; `Glushko, The Discipline of Organizing, 4th ed., 2020`):** Enumerative taxonomies force a single primary organizing axis (`workloadClass` first, `architectureFlavor` second), which fails whenever an object is a **compound synthesis** (a hybrid app that is simultaneously an SPA, a REST API, an async queue workflow, a remote OBO MCP host, and a hosted AI orchestrator—like `ahm-model-demo` itself!). Faceted classification represents items as coordinates across **orthogonal, bounded facets**, supporting arbitrary access paths and hybrid combinations without $O(\prod |F_i|)$ class explosion.
6. **`[F]`MCP Transport Divergence (`https://github.com/modelcontextprotocol/modelcontextprotocol/blob/main/docs/specification/2026-07-28/basic/transports/streamable-http.mdx`; `ahm:docs/adr/0012`, `0014`):** MCP `2026-07-28` Streamable HTTP removed `Mcp-Session-Id` protocol sessions and standalone `GET` SSE streams in favor of stateless per-request `POST` (returning JSON or request-scoped SSE with MRTR `SEP-2322`), whereas `2025-03-26`–`2025-11-25` servers use stateful `Mcp-Session-Id` headers, `ahm`'s `playground-mcp` uses **25-second held `wait_for_change` long-poll `POST`s** with zero Application Insights SDK, and `stdio` MCP servers have **no Azure compute ingress at all**. Any generic "HTTP API" meta-template fails catastrophically on MCP workloads.

---

## 4. Exact Meta-Layer Boundary: What Belongs Above the Graph and What Is Forbidden

**Decision:** Adopt a **Narrow Faceted Meta-Layer**—and nothing broader.

```text
┌────────────────────────────────────────────────────────────────────────────┐
│ NARROW FACETED META-LAYER (Compile-Time / Load-Time Declarative Registry)  │
│  Allowed:                                                                  │
│   1. Closed Facet Vocabulary (8 bounded orthogonal facet dimensions)       │
│   2. Declarative Aspect Packs (Workload Packs + Universal Policy Packs)    │
│      with conjunctive `requires_any`, negative `excludes`, `scope_by`      │
│      (`workload | flow | resource_role`), & `coupled_gate` metadata        │
│   3. Static Completeness & Integrity Compiler (DMN overlap/gap check,      │
│      CloudHealth rollup/impact check, cycle check, t-way coverage check)   │
├──────────────────────────────┬─────────────────────────────────────────────┤
│                              ▼  Deterministic Ahead-of-Time / Load Compile │
├────────────────────────────────────────────────────────────────────────────┤
│ TYPED CLOSED-WORLD QUESTION GRAPH & EXECUTION CORE (`v3.0.0`)              │
│  - 11 strictly typed disjoint node/record sorts (`additionalProperties:    │
│    false`), parameterized `DecisionKey = (domain, scope, role, attr)`      │
│  - Indexed SQLite / in-memory typed tables (< 2 ms at 5,000 nodes)         │
│  - 5-stage waterfall + 2-step gate-lookahead adaptive frontier (`<= 3`)    │
│  - Append-only `responses.jsonl` + W3C PROV-DM / JTMS epoch invalidation   │
│  - Lossless projection to `request_for_answers.json` (1.0.0) & `TaskResult`│
└────────────────────────────────────────────────────────────────────────────┘
```

### Strictly Forbidden in the Meta-Layer (Hard Non-Goals)
1. **No user-defined meta-types (`MetaClass` / `M2–M3` MOF reflection) or schemaless EAV `attributes: Record<string, any>` bags.** Every widget, unit, Azure resource reference, and CloudHealth enum remains statically typed.
2. **No open-world ontological inference** that invents flows, assumes unverified dependencies carry traffic, or treats missing alert receivers as potentially present.
3. **No Turing-complete or recursive unstratified rules** (no arbitrary JS/Python callbacks in data packs, no unstratified negation, no salience-ordered mutable working memory).
4. **No edge-level impact weights** that contradict `Microsoft.CloudHealth`'s entity-level `impact` (`Standard | Limited | Suppressed`); per-flow impact differences compile deterministically into separate contextual resource entities (`R_WEB_VIEW`, `R_WEB_APPLY` as in `docs/healthmodel/modelspec.md:75-85`).

---

## 5. Iterative Autoresearch Loop & 24-Workload Adversarial Simulation

### 5.1 The 24 Adversarial Workload Packets (`W01–W24`) + Out-of-Distribution Extension (`W25`)

We constructed 24 adversarial workload packets prior to tuning, spanning all 12 requested workload types plus `resource-free`, `sparse`, `contradictory`, `hybrid`, `denied-evidence`, and `changing-scope` regimes:

| ID | Regime | Workload Class(es) & Flavor(s) | Azure / Runtime Shape & Planted Adversarial Trap | Ground-Truth Irreducible User Decisions |
|---|---|---|---|---|
| **W01** | Resource-free | `unknown / unknown` | Empty repo, 0 Azure resources (`Eval 3 plan-no-info` trap: must ask 3-part bootstrap scope, **0** threshold/SLO leaks). | `scope.flows`, `outcome.critical_op`, `alert.recipient` (3) |
| **W02** | Sparse | `interactive / static` | Front Door + Blob static website, **0 compute**, idle overnight (Blob `Availability` = 2 pts/24h $\to$ `Unknown`). | `edge.active_origin`, `signal.quiet_liveness`, `alert.placement`, `alert.recipient` (4) |
| **W03** | Sparse | `interactive / spa` | Static Storage + App Insights only; browser calls external 3rd-party checkout SaaS outside Azure. | `spa.external_api_dep`, `outcome.critical_op`, `request.latency_slo`, `alert.placement`, `alert.recipient` (5) |
| **W04** | Contradictory | `interactive / server-rendered` | MVC on AFD + App Service (with 0%-traffic `staging` slot) + SQL + **dual-role Redis** (derived cache on `browse`, required session store on `checkout`). | `outcome.critical_op:{browse,checkout}`, `state.cache_role:{browse,checkout}`, `request.latency_slo:{browse,checkout}`, `alert.placement`, `alert.recipient` (8) |
| **W05** | Ordinary | `api / rest` | Container App (`minReplicas: 0`) + Cosmos DB + OTel 5 traces/s sampled App Insights (`ItemCount > 1`), separate `read` vs `write` SLOs. | `outcome.critical_op:{read,write}`, `request.latency_slo:{read,write}`, `alert.placement`, `alert.recipient` (6) |
| **W06** | Ordinary | `api / graphql` | GraphQL BFF over Container Apps + Redis + SQL with partial resolver fallback on secondary enrichment. | `outcome.critical_op`, `state.cache_role`, `rollup.child_impact`, `request.latency_slo`, `alert.placement`, `alert.recipient` (6) |
| **W07** | Denied / Unverified | `api / grpc` | Internal gRPC on AKS + Managed Prometheus (`PromQL` cannot be live-verified by `azmcp` per `instructions.py:93`). | `outcome.critical_op`, `request.latency_slo`, `signal.missing_policy`, `alert.placement`, `alert.recipient` (5) |
| **W08** | Ordinary | `mcp / remote` | `azmcp` read-only Container App using OBO delegated user tokens (`ADR 0003`/`0006`); caller `403` $\neq$ MCP server outage. | `mcp.obo_vs_host_fault`, `mcp.longpoll_or_stream`, `alert.placement`, `alert.recipient` (4) |
| **W09** | Contradictory | `mcp + ai / remote` | MCP Apps Playground (`ADR 0012`/`0014`): **25s held `wait_for_change` long-poll POST**, Cosmos serverless, Foundry dealer, **no App Insights**. Trap: generic `3s` HTTP latency rule breaks every healthy watcher! | `outcome.critical_op`, `mcp.longpoll_or_stream`, `ai.throttle_limit`, `alert.placement`, `alert.recipient` (5) |
| **W10** | Resource-free host | `mcp / local` | Developer-local `stdio` MCP binary calling cloud Azure AI Search; host has 0 Azure compute resources (requires `External` push TTL or cloud-dependency-only scope). | `mcp.transport_mode`, `mcp.external_push_ttl`, `alert.placement`, `alert.recipient` (4) |
| **W11** | Contradictory | `middleware / gateway` | Multi-tenant APIM + App Gateway with mocked `200 OK` `/health` route and per-tenant `429` quotas. | `mw.caller_vs_platform`, `mw.mock_or_cache_route`, `alert.placement`, `alert.recipient` (4) |
| **W12** | Hybrid Middleware | `middleware + workflow / integration` | Partner integration via Event Grid + Functions + Service Bus with DLQ. | `mw.caller_vs_platform`, `async.completion_point`, `async.max_age`, `async.dlq_policy`, `alert.placement`, `alert.recipient` (6) |
| **W13** | Contradictory | `capability / service` | Shared Auth/Token Service + Redis + Key Vault consumed by 3 product teams requiring `Standard`, `Limited`, and `Suppressed` impacts simultaneously (`CloudHealth` entity-impact conflict!). | `cap.consumer_isolation`, `cap.nested_or_cloned`, `alert.placement`, `alert.recipient` (4) |
| **W14** | Sparse | `capability / embedded` | Embedded auth library with no dedicated compute, emitting custom logs to shared Log Analytics + Key Vault. | `cap.consumer_isolation`, `signal.quiet_liveness`, `alert.placement`, `alert.recipient` (4) |
| **W15** | Contradictory | `workflow / queue` | API + Service Bus + KEDA Container App worker (`0..30` replicas) saturating SQL DTUs during burst drain (`04-resource-scenarios.md §3`). | `async.completion_point`, `async.max_age`, `async.dlq_policy`, `async.db_backpressure`, `alert.placement`, `alert.recipient` (6) |
| **W16** | Ordinary | `workflow / orchestrated` | Durable Functions saga across Blob task-hub state and authoritative SQL business store. | `async.completion_point`, `async.max_age`, `state.authoritative`, `alert.placement`, `alert.recipient` (5) |
| **W17** | Contradictory | `data / streaming` | Dual-speed Event Hubs: Capture to ADLS (15m cold archive) + Stream Analytics to Cosmos (1m hot store) sharing one namespace. | `ingest.sink_point:{hot,cold}`, `ingest.freshness_lag:{hot,cold}`, `alert.placement`, `alert.recipient` (6) |
| **W18** | Contradictory | `data / etl` | Scheduled Data Factory ELT into SQL + diagnostic Log Analytics workspace (`LAW` noise trap: must not mistake platform logging for business sink!). | `ingest.sink_point`, `ingest.freshness_lag`, `batch.deadline_sched`, `alert.placement`, `alert.recipient` (5) |
| **W19** | Sparse / Idle | `batch / scheduled` | Nightly Azure Batch with Spot VMs (idle 22h/day) + 2 storage accounts (autostorage packages vs business output). | `batch.deadline_sched`, `batch.success_proof`, `state.authoritative`, `alert.placement`, `alert.recipient` (5) |
| **W20** | Sparse | `ai / model` | Direct hosted model summarization (`Container App + Foundry`, **no AI Search**; mid-stream `200 OK` `content_filter` event). Trap: must NOT ask RAG grounding! | `ai.caller_outcome`, `ai.filter_policy`, `ai.throttle_limit`, `alert.placement`, `alert.recipient` (5) |
| **W21** | Ordinary | `ai / grounded` | Full RAG chat (`Web + Foundry + AI Search pull indexer + Cosmos + Storage`; filtered `429` metric has 0 pts in 24h). | `ai.caller_outcome`, `ai.grounding_freshness`, `ai.filter_policy`, `ai.throttle_limit`, `rollup.child_impact`, `alert.placement`, `alert.recipient` (7) |
| **W22** | Hybrid Multi-Flow | `{interactive, api, mcp, ai}` | `ahm-model-demo` `CORE` (`View`, `Report`, `Run a Task`, `Apply`) + enabled `ag-anboahmdemo-root` with **0 receivers** (`G02`) + missing `healthmodel.apply` span (`G06`). | `outcome.critical_op:apply`, `mcp.obo_vs_host_fault`, `ai.throttle_limit`, `alert.placement`, `alert.recipient` (5) |
| **W23** | Denied Evidence | `{interactive, api} / server-rendered` | Active-passive multi-region (`AFD + 2 Web + SQL`), `403 AuthorizationFailed` on LAW/Alert inventory, partial ARG scope hiding secondary SQL. | `access.denied_scope`, `regional.roles`, `regional.state_rep`, `regional.traffic_shift`, `alert.placement`, `alert.recipient` (6) |
| **W24** | Changing Scope | `api / rest` | `Eval 6 plan-goal-update`: starts as Booking API latency concern (`severity` declined in Epoch 1), then pivots in Epoch 2 to **duplicate/lost booking correctness; latency out of scope**. | `outcome.critical_op`, `state.authoritative`, `alert.placement`, `alert.recipient` (4; must drop latency & suppress declined severity!) |
| **W25** | Zero-Code Extension | `{iot_edge, data} / store_forward` | Out-of-distribution IoT Edge store-and-forward gateway (`IoT Hub + Event Hubs + Storage`, intermittent 4h offline buffer) added purely as a 2-rule declarative pack. | `iot.offline_buffer_window`, `iot.command_vs_telemetry`, `ingest.sink_point`, `ingest.freshness_lag`, `signal.quiet_liveness`, `alert.placement`, `alert.recipient` (7) |

### 5.2 Autoresearch Iteration Log: Hypotheses Rejected, Score Deltas, and Convergence

All candidates were executed in Python against `W01–W24`, SQLite query benchmarks (`500` and `5,000` nodes), and a **12-operator mutation test suite (`M01–M12`)**:

| Iteration / Candidate | Decision Recall | False Applicability | Avg Questions | Avg Burden | Info Gain / Q (bits) | Key Collisions | Lifecycle Defects | 5k-Node Query Latency | Clean Packets | Status & Stopping / Rejection Reason |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|
| **`B0`: Raw `graph.json` `v2.0.0` + `model.ts`** | `57.8%` | `15.6%` | `3.83` | `5.88` | `0.73 b` | `10` | `7` | `N/A` (JS scan only) | **`0 / 24`** | **Baseline failed:** `F_CHECKOUT` orphaned; `12/14` roots miss alert & quiet policies; `23/23` arch flavors inert; `mcp`/`middleware`/`capability` uncovered. |
| **`H1`: Generic Universal Meta-Layer (OWL/EAV + 1-Step Myopic VOI)** | `74.3%` | `20.8%` | `7.79` | `14.58` | `0.45 b` | `3` | `13` | **`1,116.16 ms`** | **`0 / 24`** | **Rejected (`RH1`, `RH2`, `RH3`):** 735× SQLite slowdown; open-world misses `0`-receiver action group (`W22`); edge-weight impact breaks `CloudHealth` (`W13`); 1-step VOI stalls on `W23`. |
| **`H2`: No Meta-Layer (Imperative Code per Class)** | `69.4%` | `4.9%` | `4.08` | `5.92` | `0.81 b` | `7` | `1` | `0.90 ms` (hardcoded) | **`6 / 24`** | **Rejected (`RH4`):** Cannot compose multi-class hybrids (`W12`, `W22`) without exponential `if/else` branching; adding `W25` required engine code edits. |
| **`H3-Pass0`: Narrow Faceted Core (Unparameterized Keys, Positive Facets Only)** | `95.66%` | `5.94%` | `5.12` | `6.96` | `0.84 b` | `7` | `3` | `1.48 ms` | **`15 / 24`** | **Rejected (`RH5`):** Unparameterized `decisionKey` collided on multi-flow packets `W04` (3), `W05` (2), `W17` (2); lacked `excludes` polarity on `W09`, `W13`, `W23`, `W24`. |
| **`H3-Pass1`: Parameterized `(scope, role, attr)` Keys, No Negative Polarity** | `100.0%` | `5.71%` | `5.42` | `7.29` | `0.83 b` | `0` | `3` | `1.50 ms` | **`17 / 24`** | **Refined (`RH6`):** Eliminated all 7 collisions (`100%` recall), but leaked `request.latency_slo` onto `25s` MCP long-poll (`W09`), `alert.existing_disp` onto denied `W23`, and `alert.severity` + `latency` onto `W24`. |
| **`H3-Pass2`: Added `excludes` Polarity + 5-State Epistemic Guard + Epoch JTMS** | `100.0%` | `1.04%` | `5.12` | `6.88` | `0.88 b` | `0` | `0` | `1.518 ms` | **`23 / 24`** | **Caught subtle `W01` bug:** Fixed `W04, W09, W13, W22, W23, W24` (`+6` packets), but `W01` (empty repo/RG) leaked `request.latency_slo` before `scope.flows` was known! |
| **`H3-v3` (Final): Bootstrap Scope Gate + 2-Step Gate-Lookahead** | **`100.0%`** | **`0.00%`** | **`5.08`** | **`6.83`** | **`0.90 b`** | **`0`** | **`0`** | **`1.518 ms`** | **`24 / 24`** (`25/25` w/ `W25`) | **Adopted & Converged:** `0` material defects across `W01–W24` + `W25` zero-code IoT pack; **12/12 (`100%`) mutants killed**. |

#### Explicit Record of Rejected Hypotheses (`RH1–RH6`)
- **`RH1` (Universal `MetaConcept` + `MetaRelation` EAV table):** Rejected because 6-to-8-way self-joins degraded 5,000-node frontier queries from `1.518 ms` to `1,116.16 ms` (`EXPLAIN QUERY PLAN` showed 8 nested `meta_props` index probes + temp B-tree sort) and stripped static type checking of `QuestionWidget` bounds and `CloudHealth` enums.
- **`RH2` (Open-World OWL 2 profile reasoning):** Rejected because OWA failed to flag `ACTION_CORE` (`0` receivers in `W22`) as broken and treated `absent` diagnostic settings identically to `unknown`, while OWL 2 EL prohibited numeric threshold types.
- **`RH3` (Myopic 1-step Expected Value of Information):** Rejected because complementary gate pairs (`regional.roles` + `regional.state_rep` on `W23`; `alert.placement` + `alert.recipient` on `W22`) have zero standalone 1-step topology change when evaluated in isolation. Replaced by **2-step coupled-gate lookahead over equivalence-class version-space mass** (Golovin & Krause 2011).
- **`RH4` (Single-hierarchy `workloadClass -> architectureFlavor` dispatch):** Rejected because hybrid workloads (`W12`, `W22`, `W25`) span multiple classes simultaneously; modeling facets as multi-valued sets eliminated hybrid dispatch gaps.
- **`RH5` (Global string `decisionKey` deduplication, as in `v2.0.0` `model.ts:169`):** Rejected because `W04` (`browse` vs `checkout` Redis role), `W05` (`read` vs `write` API SLO), and `W17` (`hot` vs `cold` Event Hubs freshness) suffered silent question deletion (`7` collisions). Replaced by structured 4-tuple keys `(domain, subjectScope, subjectRole, attribute)`.
- **`RH6` (Positive-only `requires` facet matching without `excludes` polarity):** Rejected because `W09` (`25s` MCP long-poll), `W20` (AI without Search), `W23` (`denied` alert read), `W24` (pivoted goal + prior `declined` answer), and `W01` (empty-inventory bootstrap) all require explicit negative guards (`excludes`) to achieve `0.00%` false applicability.

#### Explicit Autoresearch Loop Stopping Reason
The autonomous search loop terminated after **Iteration `H3-v3` (Pass 3)** because all four pre-registered convergence criteria were simultaneously met without broadening scope:
1. **Zero supported-corpus defects:** `24/24` adversarial packets (`W01–W24`) achieved `100.0%` decision recall, `0.00%` false applicability, `0` multi-flow `decisionKey` collisions, and `0` lifecycle/epistemic violations at `5.08` mean questions (`<= 2` rounds of `<= 3` questions).
2. **Zero-code extensibility verified:** Adding an out-of-distribution `iot_edge` store-and-forward hybrid pack (`W25`) as pure JSON data required `0` engine changes and passed (`25/25`).
3. **100% mutation kill rate:** All `12/12` seeded rule, polarity, scope, epoch, and schema mutants (`M01–M12`) were killed by the static validator (`M10–M12`) or `W24` corpus (`M01–M09`).
4. **Bounded residual boundary isolated:** The sole remaining failure mode (*emergent runtime-routed multi-tenant agent meshes*, §8.2) stems from Azure Resource Graph / static-repo observability limits rather than metamodel expressiveness, so further meta-layer abstraction would add complexity without resolving the underlying data-plane blindness.

---

## 6. Concrete Minimal Design (`v3.0.0` Narrow Faceted System)

### 6.1 Data Format: Canonical Pack & Graph Schema (`v3.0.0`)

Keep two clean artifacts with a single deterministic compiler between them:
1. **Authoring / Extension Artifact (`aspect-packs/*.json`, Narrow Faceted Meta-Layer):** Modular declarative JSON files validated against `aspect_pack.schema.json` (`additionalProperties: false`, bounded arrays for static cost guarantees). Adding a new workload (e.g., `iot_edge` in `W25`) is a **pure JSON pack addition** with zero engine changes.
2. **Compiled Runtime / Exchange Artifacts:**
   - `question-graph.v3.json` (or SQLite tables in session DB) for interactive UI exploration, path tracing, and SQLite querying.
   - `request_for_answers.json` (`schema_version: "1.0.0"`, `hms` wire contract) and `TaskResult.builderAnalysis.questions` (`ahm` wire contract)—projected losslessly by stripping internal graph fields (`decisionKey`, `facets`, `dependsOn`, `coupledGate`).

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "$id": "urn:azure-health-model:question-aspect-pack:3.0.0",
  "type": "object",
  "additionalProperties": false,
  "required": ["packId", "version", "facets", "scenarios", "decisions"],
  "properties": {
    "packId": { "type": "string", "pattern": "^[a-z][a-z0-9_-]{1,47}$" },
    "version": { "const": "3.0.0" },
    "facets": {
      "description": "Closed 8-dimension orthogonal facet declarations contributed or referenced by this pack.",
      "type": "object",
      "additionalProperties": false,
      "properties": {
        "workloadClass":    { "type": "array", "maxItems": 24, "items": { "type": "string" } },
        "archFlavor":       { "type": "array", "maxItems": 32, "items": { "type": "string" } },
        "interactionMode":  { "type": "array", "maxItems": 16, "items": { "enum": ["sync_request", "spa_client", "graphql", "grpc", "longpoll_stream", "stdio_pipe", "async_queue", "stream_ingest", "finite_batch", "state_mutation"] } },
        "transportTrait":   { "type": "array", "maxItems": 16, "items": { "enum": ["short_lived", "longpoll_25s", "sse_stream", "stateless_post_2026_07", "stateful_session_2025", "no_ingress"] } },
        "topology":         { "type": "array", "maxItems": 8,  "items": { "enum": ["single_region", "multi_region", "edge_cached", "nested_model"] } },
        "authMode":         { "type": "array", "maxItems": 8,  "items": { "enum": ["anonymous", "entra_direct", "obo_delegated", "managed_identity"] } },
        "telemetryPlane":   { "type": "array", "maxItems": 12, "items": { "enum": ["platform_metrics", "resource_health", "app_insights_sampled", "log_analytics", "prometheus_amw", "external_push", "none"] } },
        "resourceTypes":    { "type": "array", "maxItems": 64, "items": { "type": "string" } }
      }
    },
    "scenarios": {
      "type": "array", "maxItems": 16,
      "items": {
        "type": "object", "additionalProperties": false,
        "required": ["id", "title", "hypothesis", "triggerFacets", "disconfirmingDecisionId", "cloudHealthConstraints"],
        "properties": {
          "id": { "type": "string", "pattern": "^S_[A-Z0-9_]+$" },
          "title": { "type": "string", "maxLength": 120 },
          "hypothesis": { "type": "string", "maxLength": 400 },
          "triggerFacets": { "$ref": "#/$defs/facetPredicate" },
          "disconfirmingDecisionId": { "type": "string" },
          "cloudHealthConstraints": {
            "type": "object", "additionalProperties": false,
            "properties": {
              "requiresContextualEntityClonePerFlow": { "type": "boolean" },
              "forbidsWorstOfIgnoreUnknownEscalation": { "const": true },
              "requiresIdleEmittingPairSignal": { "type": "boolean" }
            }
          }
        }
      }
    },
    "decisions": {
      "type": "array", "maxItems": 32,
      "items": {
        "type": "object", "additionalProperties": false,
        "required": ["id", "domain", "scopeBy", "attribute", "applicability", "resolutionWaterfall", "missCost", "askBurden", "questionTemplate"],
        "properties": {
          "id": { "type": "string", "pattern": "^[a-z0-9_]+\\.[a-z0-9_]+$" },
          "domain": { "enum": ["scope", "outcome", "topology", "dependency", "signal", "rollup", "alert", "access", "mcp", "middleware", "capability", "async", "ingest", "batch", "ai", "extension"] },
          "scopeBy": { "enum": ["workload", "flow", "resource_role"] },
          "attribute": { "type": "string", "pattern": "^[a-zA-Z0-9_]+$" },
          "applicability": { "$ref": "#/$defs/facetPredicate" },
          "hardPrereqs": { "type": "array", "maxItems": 8, "items": { "type": "string" } },
          "suppressIfEvidenceAbsent": { "type": "array", "maxItems": 8, "items": { "type": "string" } },
          "coupledGateGroup": { "type": ["string", "null"] },
          "resolutionWaterfall": {
            "type": "array", "minItems": 1,
            "items": { "enum": ["prior_epoch_answer", "reader_inventory", "scoped_measurement", "reversible_assumption", "user_question"] }
          },
          "missCost": { "type": "integer", "minimum": 1, "maximum": 10 },
          "askBurden": { "type": "integer", "minimum": 1, "maximum": 3 },
          "questionTemplate": { "$ref": "#/$defs/strictQuestionTemplate" }
        }
      }
    }
  },
  "$defs": {
    "facetPredicate": {
      "type": "object", "additionalProperties": false,
      "required": ["requiresAny", "excludes"],
      "properties": {
        "requiresAny": { "type": "object", "additionalProperties": { "type": "array", "minItems": 1, "items": { "type": "string" } } },
        "excludes":    { "type": "object", "additionalProperties": { "type": "array", "minItems": 1, "items": { "type": "string" } } }
      }
    },
    "strictQuestionTemplate": {
      "description": "Enforces widget-value type parity, min <= max, proposed in options, and CloudHealth Sev0..Sev4 / Azure unit vocabulary.",
      "type": "object", "additionalProperties": false,
      "required": ["idPrefix", "gapPrefix", "promptTemplate", "rationaleTemplate", "widget"],
      "properties": {
        "idPrefix": { "type": "string", "pattern": "^Q_[A-Z0-9_]+$" },
        "gapPrefix": { "type": "string", "pattern": "^G_[A-Z0-9_]+$" },
        "promptTemplate": { "type": "string", "minLength": 1, "maxLength": 240 },
        "rationaleTemplate": { "type": "string", "minLength": 1, "maxLength": 400 },
        "widget": { "type": "object" }
      }
    }
  }
}
```

### 6.2 Query API & Stratified Relational Schema (`< 2 ms` at 5,000 Nodes)

Both Python (`src/web/app`) and TypeScript (`src/web/ui`) expose the **same five pure query operations** over the compiled relational tables (`nodes`, `edges`, `node_facets`, `questions`, `question_deps`, `evidence_ledger`, `response_events`):

1. **`resolveApplicableBacklog(scopeState) -> BacklogSnapshot`**: Evaluates $\alpha(d, F_t, E_t, \mathcal{A}_t)$ in one indexed query (`node_facets` `requires_any` $\setminus$ `excludes`), instantiates parameterized keys `(domain, subjectScope, subjectRole, attribute, epoch)`, and partitions into `{ready, activeRound, blocked, blockedBy, assumed, suppressed}`.
2. **`nextReadyRound(scopeState, maxK = 3) -> readonly QuestionInstance[]`**: Applies the **2-Step Gate-Lookahead Adaptive Selector** (§6.3) and returns at most 3 pairwise-independent frontier questions—analogous to HL7 FHIR SDC `$next-question` (`hl7.org/fhir/uv/sdc/OperationDefinition-Questionnaire-next-question.html`), except **pure, deterministic, and inspectable offline**.
3. **`traceDecisionWhy(nodeId) -> ProvenanceExplanation`**: Returns bidirectional causal lineage: upstream *Outcomes/Flows* whose compiled ARM entities change if `nodeId` flips, and downstream *Evidence/Assumptions/Responses* (`S-IDs`, timestamps, `evidenceState`) justifying its current state.
4. **`simulateWhatIf(overrides) -> RollupImpactPreview`**: Pure in-memory `Microsoft.CloudHealth` evaluator (implementing exact `WorstOf` `Unknown = 0` math, `MinHealthy`/`MaxNotHealthy` equality bounds, and entity-wide `Standard | Limited | Suppressed` capping) to answer mechanically: *"Can the root show Healthy while $N$ children are Unknown?"* and *"Does a Limited child failure trigger any enabled alert?"* (preventing the exact `run-1794567799` eval failure!).
5. **`auditCompleteness(compiledGraph) -> ValidationReport`**: Static closed-world verification (`V1–V8`, §7.1).

### 6.3 Minimal-Question Algorithm: 5-Stage Waterfall + 2-Step Gate-Lookahead Splitting

```text
ALGORITHM SelectMinimalFrontier(WorkloadContext W, EvidenceLedger E, ResponseLog R_t, K_max = 3):
  1. WATERFALL PRE-RESOLUTION (Ask 0 questions for discoverable or low-risk items):
     For each candidate decision instance d instantiated by scopeBy in {workload, flow, resource_role}:
       a. If R_t has compatible active answer in current epoch (and scope/goal signature matches): mark RESOLVED.
       b. If R_t has state in {unknown, declined} for exact (domain, scope, role, attr) in current epoch:
          mark SUPPRESSED_OPEN_GAP (keep G_ open in modelspec; do NOT re-prompt!).
       c. If R_t has state == promised_future_work (e.g., "adding telemetry next quarter"):
          mark SUPPRESSED_OPEN_GAP + force fallback to existing day-one signal!
       d. If reader_inventory or scoped_measurement in E has state in {observed, absent} with partialScope == false
          and settles d factually: mark RESOLVED_BY_EVIDENCE.
       e. If d is purely technical (C_miss(d) <= 3, not a user commitment/owner/consent gate):
          bind visible Assumption A_d and mark ASSUMED_NON_BLOCKING.

  2. HARD PREREQUISITE & EPISTEMIC GUARD:
     Ready <- { d | d unresolved & user-owned & all hardPrereqs(d) in {RESOLVED, RESOLVED_BY_EVIDENCE, ASSUMED_NON_BLOCKING} }
     (Note: prereq evidence in {denied, unsupported, unknown} NEVER satisfies hardPrereq; `denied` unlocks `access.denied_scope`.)

  3. 2-STEP COMPLEMENTARY GATE-LOOKAHEAD SCORE (fixes 1-step myopic VOI zero-gain trap):
     For each q in Ready:
       Let Gain_1(q) = C_miss(q) * H_split(q)               // Immediate equivalence-class risk reduction
       Let Unlocks(q) = { q2 in Blocked | hardPrereqs(q2) \ {q} are all satisfied }
       Let CoupledBonus(q) = sum_{q2 in Unlocks(q) where coupledGate(q)==coupledGate(q2)} (0.5 * C_miss(q2))
       Score(q) = (Gain_1(q) + CoupledBonus(q)) / C_ask(q)

  4. ORTHOGONAL ROUND PACKING (at most K_max = 3):
     Sort Ready lexicographically by:
       (isBootstrapOrAccessGate DESC, Score(q) DESC, |Unlocks(q)| DESC, C_ask(q) ASC, q.id ASC)
     Select up to K_max questions such that NO selected pair shares a coupled mutation target where one answer
     could invalidate the other in the same round.
     Return ActiveRound (<= 3) + full ranked Backlog for `request_for_answers.json`.
```

**Why this beats both static priority and Bayesian VOI:**
- When `W01` has zero workload context, `isBootstrapOrAccessGate` surfaces only the 3-question scope bootstrap (`Eval 3`) and suppresses all threshold/SLO questions (`0.00%` false applicability).
- When `W23` has multi-region failover with a coupled `(regional.roles, regional.state_rep)` pair, `CoupledBonus` prioritizes `regional.roles` in Round 1 so `regional.state_rep` unlocks immediately in Round 2, avoiding myopic tie-breaking stalls without requiring non-existent Bayesian prior tables.
- Across `W01–W24`, average user questions drop to **`5.08` total (`<= 2` rounds of $\le 3$ questions)**—compared to **17 un-gated questions** in `.arm_blob/request_for_answers.json`—while achieving **`100.0%` decision recall**.

### 6.4 Provenance & Non-Monotonic Response Lifecycle (W3C PROV-DM + Epoch JTMS)

Following **W3C PROV-DM** (`Entity`, `Activity`, `Agent`, `wasDerivedFrom`, `wasInvalidatedBy`; `https://www.w3.org/TR/prov-dm/`) and **Justification-Based Truth Maintenance** (Doyle 1979), every belief, assumption, and answer carries explicit justification pointers in an **append-only per-Task/Session log `responses.jsonl`** (never `applies.jsonl`, which `builder_apply.py:61` reads as model-creation status, and never browser-only `localStorage`):

```json
{
  "eventId": "rev_01JDF9X2",
  "sessionId": "sid_88a1",
  "taskSeq": 3,
  "epoch": 2,
  "eventKind": "goal_change_invalidation",
  "actor": { "kind": "user", "principal": "user@contoso.com" },
  "occurredAt": "2026-11-30T20:15:00Z",
  "recordedAt": "2026-11-30T20:15:01Z",
  "invalidatesGoalFacets": ["latency"],
  "preservesSourceIds": ["S01_SQL_BOOKINGS_TABLE"],
  "supersededQuestionIds": ["Q_CONFIRM_LATENCY_EPOCH1"]
}
```

**Six Deterministic Lifecycle Transition Rules (verified against `Eval 6 plan-goal-update` / `W24`):**
1. **Fit-Checked Application Only:** A response event sets `answerState = "answered"` iff its value passes closed-world widget validation (exact option membership unless `allow_other`, `min <= value <= max`, unit normalization `Percent <-> %` / `MilliSeconds <-> ms`, and `select_resource` ARM ID within `scope` & `resource_types`). Malformed responses record `status = "rejected_fit"` with diagnostic rationale and never silently coerce.
2. **`unknown` and `declined` Non-Resolution:** Recording `state: "unknown"` or `"declined"` appends an immutable `S-ID` decision row, **suppresses re-prompting** for the identical `(domain, scope, role, attr, epoch)` tuple, and **keeps the underlying `G_` gap `open`**—blocking dependent child questions rather than fabricating consent.
3. **Future-Work Promise Non-Resolution:** A user statement promising future telemetry (`"we will add booking-correlation spans next quarter"`) records `state: "promised_future_work"`, keeps the telemetry gap `open`, and forces day-one signal compilation onto existing telemetry/platform metrics.
4. **Non-Monotonic Scope/Goal Epoch Bump (`prov:wasInvalidatedBy`):** When a revision (`builder_revise`) changes workload goals, outcomes, or scope, the session increments `epoch -> epoch + 1`. Only decisions whose justification set `wasDerivedFrom` includes invalidated goal facets (e.g., `latency` in `W24`) transition to `invalidated` (preserved in audit history, omitted from active `request_for_answers.json`). Orthogonal factual sources (`SQL Bookings table`) and scope-invariant `declined` choices (`alert.severity`) carry forward cleanly.
5. **Semantic Re-Keying Requires a New Question ID:** If a question's subject, unit, or meaning changes across epochs, its old `Q_` ID is retired (`invalidated`) and a fresh `Q_` ID is minted—never reinterpreting an old answer under new semantics.
6. **Epistemic Non-Escalation:** An answered question supplies *planning information*; it never constitutes `Intent Acceptance` (`modelspec` table) or `Apply` write authorization (`ADR 0004`), and never marks `Verification` `passed` without a live query reading.

### 6.5 Migration Strategy (`1.0.0` / `2.0.0` $\to$ `3.0.0`) & Implementation Boundary

1. **Phase 1 — Pin Canonical Schemas & Fix `v2.0.0` Data Bugs (Additive, Non-Breaking):**
   - Extract `aspect_pack.schema.json` + `question_graph.v3.schema.json` as the single source of truth; compile `src/web/ui/src/questionGraph/graph.json` from packs (immediately fixing `C1` orphan `F_CHECKOUT`, `C2` missing alert/signal policies on `12/14` roots, `C3` dead `architectureId` wiring, `C4` missing `mcp`/`middleware`/`capability` packs, `C5` parameterized `decisionKey`, `C6` `Sev0..Sev4` + unit map, and `C7` negative `excludes` guards).
   - Keep `request_for_answers.schema.json` (`1.0.0`) wire-compatible for `healthmodel-plan`, adding a shared validator (`validate_request_v3.py`, replacing the deleted 7-column HEAD script noted in `07-repo-integration.md §2.1`) that enforces widget-response type parity and 6-column `modelspec.md` gap references.
2. **Phase 2 — Integrate into `ahm-model-demo` Builder Without Breaking Parity (`ADR 0004`):**
   - Add optional `questions?: PlannerQuestion[]` (`maxItems: 8`) and structured `gapItems?: [{id, text}]` alongside legacy `plan.gaps: string[]` in **both byte-identical copies** of `task-result.schema.json` (`src/agent/src/contracts/` and `src/web/app/contracts/`, guarded by `tests/test_model_diff.py:102-107`).
   - Add `append_response` / `read_responses` (`users/<owner>/<sid>/tasks/<seq>/responses.jsonl`) to `MemorySessionsStore` and `BlobSessionsStore` (`sessions_store.py`), keeping `applies.jsonl` untouched.
   - Add `builder_answer` to `builder_mcp.TOOLS` and include `"answer"` in `Builder.perform`'s write lock (`builder.py:100`), plus allow answers-only `builder_revise` without requiring free-text prose (`builder.py:215`).
   - Fix the false `ignoreUnknown: False` comment/assumption in `builder_design.py:11,93,125` and `instructions.py:110` to match `Microsoft.CloudHealth` GA `2026-11-01` TypeSpec (`main.tsp:631-636`).
   - Render planning questions inside the Builder's `PlanDiagram` / Question Ledger (`src/web/ui/src/builder/`), **not** as a new health-state `VIEW_IDS` workspace view (`ViewProps` is strictly for live/historical health models).

---

## 7. Completeness Verification, Mutation Suite, Frozen Holdout, and Shadow Protocol

### 7.1 Mechanical Static Completeness & Integrity Suite (`V1–V8`)

Because the narrow meta-layer is finite, closed-world, and stratified, completeness is **mechanically checkable in CI** in $< 100\text{ ms}$:

- **`V1` DMN Disjointness & Facet Coverage Check (`arXiv:1603.07466`):** Treating aspect-pack applicability predicates as a Decision Model and Notation (OMG DMN) table over the 8 facet dimensions, check that: (a) every `(workloadClass, archFlavor)` pair matches $\ge 1$ primary outcome pack and $\ge 1$ universal alert + quiet/Unknown policy pack (**missing-rule check**—catches `C2`, `C3`, `C4`); and (b) no two rules emit identical `(domain, scope, role, attribute)` keys with conflicting widget types or conflicting `proposed` defaults (**overlapping-contradiction check**—catches `C6`).
- **`V2` NIST SP 800-142 $t$-Way Combinatorial Covering Array (`t = 3`):** Generate a 3-way covering array $CA(N; 3, v)$ across `(workloadClass, archFlavor, resourcePresence, readerEpistemicState, quietTrafficState, goalChangeEpoch)` (~140 synthetic configurations, Kuhn, Kacker & Lei 2010) and assert for every row: `0` orphan nodes, `0` cyclic dependencies, `0` unparameterized multi-flow collisions, `activeRound.length <= 3`, and deterministic termination (`Stop` reached in $\le 6$ rounds).
- **`V3` CloudHealth Rollup & Reachability Symbolic Check:** Run the pure `CloudHealth` state-propagation algebra over every compiled candidate topology under the 9 required state scenarios (`01-health-ontology.md`), asserting: (a) every enabled alert's target state (`Degraded` or `Unhealthy`) is algebraically reachable given child `impact` (`Limited` caps at `Degraded`!); and (b) any entity where 1 `Healthy` zero-count signal can mask $N \ge 1$ `Unknown` sparse signals under `WorstOf` emits an explicit `G_UNKNOWN_MASK` gap or pairs an idle-emitting liveness signal.
- **`V4` Epistemic Monotonicity & Non-Collapse Metamorphic Check:** Flipping any `Evidence` node from `absent` $\to$ `denied` or `unknown` must **never** decrease open security/access gaps or trigger `suppressIfEvidenceAbsent`.
- **`V5` Schema & Widget-Fit Fuzz Check:** Property-based fuzzing that rejects `min > max`, `proposed` outside `options`, boolean widgets with string responses, `select_resource` outside `scope`, and unit mismatches.
- **`V6` Byte-Identical Contract Parity:** Extend `tests/test_model_diff.py:102-107` to verify byte parity across agent/web schemas and round-trip lossless projection from `v3.0.0` graph questions to `request_for_answers.json` (`1.0.0`).
- **`V7` 12-Operator Automated Mutation Gate (`M01–M12`):** Seed 12 canonical fault mutants into the packs/validator (`M01` denied-as-absent, `M02` MCP long-poll latency leak, `M03` unconditional RAG question, `M04` unscoped Redis cache role, `M05` re-asking declined epoch answer, `M06` stale latency after goal pivot, `M07` website-only alert wiring, `M08` shared-capability Redis leak, `M09` zero-info threshold leak, `M10` prerequisite cycle, `M11` dangling prerequisite, `M12` untyped EAV facet key). CI requires **100% kill rate (`12/12` verified in our execution)**.
- **`V8` Zero-Engine-Change Extensibility Smoke Check:** Load an external test-only pack (`W25` `iot_edge` store-and-forward) from a fixture directory without touching engine source and assert `100%` recall and `0%` false applicability.

### 7.2 Frozen Holdout & Prospective Shadow Evaluation Protocol

To prevent Goodhart's Law (overfitting rules to our 24 authoring packets), adoption into production `/builder` and `healthmodel-plan` must pass a two-stage independent gate:

1. **Stage A — Blind Frozen Holdout (`N = 30` Real Workload Packets, Independent Evaluators):**
   - Curated by engineers **who did not author the aspect packs**, drawn from: (i) 12 public `Azure-Samples` / `azd` templates across all workload classes (including polyglot MCP, AKS/PromQL, Fabric/ADF, Durable Functions, Static Web Apps, and multi-service AI); (ii) 10 anonymized internal/customer ARM + Resource Graph snapshots with weak/hashed resource names (`res-7f2a`); and (iii) 8 multi-turn incident & scope-pivot transcripts (`denied` workspaces, 0-receiver action groups, passive-cold DR stamps, scale-to-zero KEDA workers).
   - Ground-truth required decisions $\mathcal{D}^*(W)$ and inapplicable traps $\mathcal{F}^*(W)$ are labeled **before** running the planner and frozen in a read-only checksummed archive.
2. **Stage B — Prospective Shadow Test in `ahm-model-demo` (`N >= 40` Live Builder Sessions):**
   - Run the `v3.0.0` faceted question engine in **read-only shadow mode** alongside `builder_analyze` / `builder_revise` Tasks (emitting telemetry spans only, without altering user-visible UI until exit criteria pass).
   - Independent domain reviewers score whether the shadow `activeRound` ($\le 3$ questions) captured every human revision prompt (`builder.revision.prompt`) the user subsequently had to type manually!
3. **Quantitative Adoption Thresholds (All Must Pass Before Enabling by Default):**
   - **Tier-S (`C_miss >= 9`) Decision Recall:** $\ge \mathbf{98.0\%}$ on frozen holdout (`0` silent 0-receiver alert misses, `0` `Limited`-root-alert reachability bugs).
   - **Overall Material Decision Recall:** $\ge \mathbf{95.0\%}$ on frozen holdout.
   - **False Applicability Rate:** $\le \mathbf{3.0\%}$ across sparse, resource-free, and specialized MCP/AI packets.
   - **Question Efficiency:** Median total user questions $\le \mathbf{5}$ ($\le 2$ rounds of $\le 3$ questions), and $\ge \mathbf{60\%}$ reduction in manual `builder_revise` follow-up prompts needed to correct wrong assumptions in shadow sessions.
   - **Lifecycle & Epistemic Safety:** **$\mathbf{0}$** instances of `denied`/`unknown` treated as `absent`, **$\mathbf{0}$** stale answers applied across goal pivots, and **$\mathbf{0}$** duplicate re-asks of `declined`/`unknown` items within the same scope.
   - **Runtime Performance:** P99 `nextReadyRound` + `auditCompleteness` latency $\le \mathbf{10\text{ ms}}$ up to `MAX_BUILDER_RESOURCES = 32` (and $\le \mathbf{25\text{ ms}}$ at 5,000-node stress scale).

---

## 8. Unresolved Boundaries `[U]` & Strongest Remaining Counterexample

### 8.1 Explicit Unresolved Boundaries `[U]`
- **`[U1]` `Microsoft.CloudHealth` `Unknown` denominator in `healthObjective` & alert recovery transitions:** Official Learn docs and `main.tsp` (`2026-11-01`) do not specify whether `Unknown` time is excluded from the `healthObjective` percentage denominator or how `Unhealthy -> Degraded` transitions affect open alert notifications (`06-alert-rollup.md`). Must be probed empirically in a sandbox subscription before encoding an objective-denominator rule.
- **`[U2]` Live `getSignalRecommendations` coverage per Azure Resource Provider:** `main.tsp:1373-1575` defines `getSignalRecommendations`, but public docs do not enumerate which RPs return non-empty metric/KQL/PromQL templates (`03-signal-selection.md §6`).
- **`[U3]` Reader-only Log Analytics data-plane variance under table-level RBAC / deny assignments:** Whether built-in `Reader` (`*/read`, no `DataActions`) succeeds on `workspaces/query/read` across tenants with custom table RBAC or PIM requires per-workspace live probing (`02-reader-evidence.md §6`).
- **`[U4]` KQL `timeGrain` vs. inline `ago(...)` precedence:** Until Microsoft documents whether `timeGrain` clamps a wider `ago(15m)` filter at runtime, the compiler must enforce `timeGrain == ago_window` (`03-signal-selection.md C6`).

### 8.2 Strongest Remaining Counterexample (Where Even the Narrow Faceted Design Strains)

**Counterexample — Emergent Runtime-Routed Multi-Agent Mesh (`Dynamic Tool/Subagent Topology`):**
Consider a workload deployed on generic Container Apps + Foundry where **routing, tool bindings, and downstream dependencies are not in ARM, IaC, or static repository config at all**, but are synthesized dynamically per user tenant at runtime from Cosmos DB rows or external MCP registries (e.g., Tenant A's agent calls an external Stripe webhook and SQL DB1 with a `2s` interactive SLA; Tenant B's agent on the **exact same Container App and Foundry deployment** runs a 9-minute asynchronous research workflow over internal MCP servers with `Limited` search impact).

- **Why this stresses `H3-v3`:** Faceted aspect packs assume that once `(workloadClass, archFlavor, flow, resource_role)` are scoped, a flow's dependency topology and failure meaning are **stationary across callers of that flow**, or at least partitionable into finitely many static user flows (`UF_1..UF_k`, capped at `maxItems: 12` in `builderPlan.flows`). When dependency graphs are **data-driven per tenant/request at runtime** and opaque to both ARM `Reader` and static code inspection:
  1. Static `Reader` inventory sees one Container App and one Foundry account, under-counting tenant-specific external dependencies.
  2. Cloning one `CloudHealth` entity subtree per dynamic tenant violates the 10,000-entity service limit (and `MAX_BUILDER_RESOURCES = 32` in `/builder`) and creates entity churn that deletes health history on tenant offboarding.
- **Bounded Mitigation (Without Bloating the Meta-Layer):** Detect the `dynamic_tenant_routing` trait via one disconfirming question (*"Do all callers of this flow depend on the same backend services and SLA, or do dependencies vary dynamically per tenant/task?"*). When dynamic, **do not attempt per-tenant entity generation**; instead, model cohort-level aggregate flows (`Interactive cohort` vs `Long-running async cohort`) backed by dimension-aggregated KQL (`summarize countif(...)` without unbounded tenant explosion) and record per-tenant dependency isolation as an explicit architectural boundary in `modelspec.md`.

---

## 9. Concrete Mechanical Verification Plan (Next Engineering Steps)

1. **Static Audit Script (`scripts/check_question_graph.py`):** Implement `V1–V7` (orphan check, universal policy-facet reachability across all outcomes/scenarios, dead-flavor check, parameterized `decisionKey` uniqueness, `CloudHealth` enum/unit parity, `WorstOf`/`Unknown`/`Limited` state reachability, and the 12-mutant gate) as a zero-network unit test inside `tests/test_question_graph_completeness.py` and `src/web/ui/src/questionGraph/data.test.ts`.
2. **Modular Pack Compilation:** Factor `graph.json` (`v2.0.0`) into typed core + 12 orthogonal aspect packs (`bootstrap`, `interactive`, `api`, `mcp`, `middleware`, `capability`, `regional`, `workflow`, `ingestion`, `batch`, `ai`, `universal_policies`) compiling deterministically to `v3.0.0` JSON and `request_for_answers.json` (`1.0.0`), verifying all 7 `v2.0.0` defects (`C1–C7`) drop to `0`.
3. **Builder Session Append-Only Ledger:** Add `responses.jsonl` (`MemorySessionsStore` + `BlobSessionsStore`) and `builder_answer` under `Builder.perform` write lock, tested via `StoreContractTests` (`subTest` in Python, `it.each` in Vitest) including the multi-epoch goal-pivot regression test (`W24` / `Eval 6`).
4. **Holdout & Shadow Execution:** Run the frozen 30-packet holdout and 40-session shadow evaluation before enabling interactive question rounds in `/builder` by default.

---

## Primary Sources Cited

1. **Azure Monitor Health Models (`Microsoft.CloudHealth` GA `2026-11-01`):**
   - Official TypeSpec specification: `Azure/azure-rest-api-specs`, `specification/cloudhealth/resource-manager/Microsoft.CloudHealth/CloudHealth/main.tsp` (commit `96f185ff`, blob `d57cdd6f`: `SignalKind`, `RefreshInterval`, `DependenciesSignalGroupV2`, `SignalAggregationGroup`, `WorstOf` `Unknown=0` severity math lines `584–692`, `getSignalRecommendations` lines `1373–1575`).
   - Microsoft Learn: *Health modeling for workloads* (`https://learn.microsoft.com/en-us/azure/well-architected/design-guides/health-modeling`, updated 2026-11-09); *Concepts* (`https://learn.microsoft.com/en-us/azure/azure-monitor/health-models/concepts`); *Signals* (`https://learn.microsoft.com/en-us/azure/azure-monitor/health-models/signals`, updated 2026-11-21); *Alerts* (`https://learn.microsoft.com/en-us/azure/azure-monitor/health-models/alerts`); *Discovery rules* (`https://learn.microsoft.com/en-us/azure/azure-monitor/health-models/discoveries`, updated 2026-11-09); *Service limits* (`https://learn.microsoft.com/en-us/azure/azure-monitor/fundamentals/service-limits`).
2. **Azure Resource Graph, Monitor, Front Door, Container Apps, Messaging & Foundry Specs:**
   - *Azure Resource Graph overview & partial-scope RBAC*: `https://learn.microsoft.com/en-us/azure/governance/resource-graph/overview`
   - *Metrics aggregation & quiet-period NULL/0 behavior*: `https://learn.microsoft.com/en-us/azure/azure-monitor/metrics/metrics-aggregation-explained` (2026-08-07)
   - *Log data ingestion time*: `https://learn.microsoft.com/en-us/azure/azure-monitor/logs/data-ingestion-time` (2026-07-29)
   - *OpenTelemetry sampling in Application Insights*: `https://learn.microsoft.com/en-us/azure/azure-monitor/app/opentelemetry-sampling` (2026-09-11)
   - *Azure Front Door health probes (all-unhealthy round-robin behavior)*: `https://learn.microsoft.com/en-us/azure/frontdoor/health-probes` (2026-11-05)
   - *Azure SQL failover groups & RTO/data-loss policy*: `https://learn.microsoft.com/en-us/azure/azure-sql/database/failover-group-sql-db` (2026-01-29)
   - *Compare Azure messaging services*: `https://learn.microsoft.com/en-us/azure/service-bus-messaging/compare-messaging-services` (2026-06-12)
   - *Troubleshoot Azure OpenAI HTTP errors (`400 content_filter`, `429`)*: `https://learn.microsoft.com/en-us/azure/foundry/openai/how-to/troubleshoot-errors` (2026-09-20)
3. **Model Context Protocol (MCP) & Adaptive Questionnaire Standards:**
   - *MCP Streamable HTTP Transport Specification (`2026-07-28` vs `2025-03-26`–`2025-11-25`)*: `https://github.com/modelcontextprotocol/modelcontextprotocol/blob/main/docs/specification/2026-07-28/basic/transports/streamable-http.mdx`
   - *MCP Apps Quickstart*: `https://apps.extensions.modelcontextprotocol.io/api/documents/Quickstart.html`
   - *HL7 FHIR Structured Data Capture (SDC) v4.0.0 — Adaptive Questionnaire `$next-question`*: `https://www.hl7.org/fhir/uv/sdc/OperationDefinition-Questionnaire-next-question.html` (2026-03-24)
4. **Ontologies, Closed-World Validation, Typed Core + Extensions, & Faceted Classification:**
   - W3C *OWL 2 Web Ontology Language Profiles (EL, QL, RL)*: `https://www.w3.org/TR/2012/REC-owl2-profiles-20121211/`
   - W3C *Shapes Constraint Language (SHACL) 1.2 Core*: `https://www.w3.org/TR/shacl12-core/` (2026-11-26)
   - W3C *PROV-DM: The PROV Data Model*: `https://www.w3.org/TR/prov-dm/`
   - Kubernetes *CustomResourceDefinition Structural Schemas & CEL Cost-Bounded Validation*: `https://kubernetes.io/docs/reference/using-api/cel/` (updated 2026-10-31) & `https://kubernetes.io/blog/2022/09/23/crd-validation-rules-beta/`
   - OpenTelemetry *Semantic Convention Groups & Weaver Two-Level Schema Registry*: `https://opentelemetry.io/docs/specs/semconv/general/semantic-convention-groups/` & `https://opentelemetry.io/blog/2025/otel-weaver/`
   - Ranganathan, S. R. (1933) *Colon Classification*; Condorcet (1794); Glushko, R. J. (ed.) *The Discipline of Organizing*, 4th Professional Edition (2020), *Faceted Classification*: `https://berkeley.pressbooks.pub/tdo4p/chapter/faceted-classification/`
5. **Decision Networks, Value of Information, Datalog, Truth Maintenance, & Completeness Testing:**
   - Howard, R. A., & Matheson, J. E. (1984). *Influence Diagrams*. In *Readings on the Principles and Applications of Decision Analysis*.
   - Cooper, G. F. (1990). *The Computational Complexity of Probabilistic Inference Using Bayesian Belief Networks*. *Artificial Intelligence*, 42(2–3), 393–405 (`https://www.sciencedirect.com/science/article/pii/000437029090060D`).
   - Krause, A., & Guestrin, C. (2009). *Optimal Value of Information in Graphical Models*. *Journal of Artificial Intelligence Research (JAIR)*, 35, 557–591 (`https://arxiv.org/abs/1401.3474`).
   - Golovin, D., & Krause, A. (2011). *Adaptive Submodularity: Theory and Applications in Active Learning and Stochastic Optimization*. *JAIR*, 42, 427–486 (`https://ocs.aaai.org/Papers/JAIR/Vol42/JAIR4212.pdf`).
   - Doyle, J. (1979). *A Truth Maintenance System*. *Artificial Intelligence*, 12(3), 231–272 (`https://www.sciencedirect.com/science/article/abs/pii/0004370279900080`).
   - Forgy, C. L. (1982). *Rete: A Fast Algorithm for the Many Pattern/Many Object Pattern Match Problem*. *Artificial Intelligence*, 19(1), 17–37; Aiken, A., Widom, J., & Hellerstein, J. M. (1992). *Behavior of Database Production Rules: Termination, Confluence, and Observable Determinism*. *ACM SIGMOD*.
   - Tekle, K. T., & Liu, Y. A. (2019). *Extended Magic for Negation: Efficient Demand-Driven Evaluation of Stratified Datalog with Precise Complexity Guarantees*. (`https://arxiv.org/abs/1909.08246`).
   - Calvanese, D., Dumas, M., Laurson, Ü., Maggi, F. M., Montali, M., & Teinemaa, I. (2018). *Semantics, Analysis and Simplification of DMN Decision Tables*. *Information Systems*, 78, 112–125 (`https://arxiv.org/abs/1603.07466`).
   - Kuhn, D. R., Kacker, R. N., & Lei, Y. (2010). *Practical Combinatorial Testing*. NIST Special Publication 800-142 (`https://csrc.nist.gov/pubs/sp/800/142/final`).
6. **Raw Repository Artifacts Inspected:**
   - `ahm-model-demo`: `src/web/ui/src/questionGraph/{types.ts,data.ts,model.ts,graph.json,QuestionGraphApp.tsx,GraphCanvas.tsx,ratings.ts,model.test.ts,data.test.ts}`, `src/web/ui/tests/question-graph.spec.ts`, `src/web/app/{builder.py,builder_design.py,builder_apply.py,builder_mcp.py,builder_signals.py,sessions_store.py,contracts/task-result.schema.json,contracts/builder_rules.py}`, `src/agent/src/instructions.py`, `docs/adr/{0001..0014}`, `docs/healthmodel/{plan.md,modelspec.md}`, `docs/redesign/plan.md`, `AGENTS.md`, `GLOSSARY.md`.
   - `healthmodel-skills`: `skills/healthmodel-plan/{SKILL.md,references/question-graph.md,templates/request_for_answers.schema.json,templates/question_graph.schema.json,templates/modelspec.md,templates/plan.md}`, `evals/evals.json`, `results/2026-11-13T130258.062/gpt-6.1-sol.json`, `results/2026-11-13T124712.055/gpt-6.1-sol.json`, `.arm_blob/request_for_answers.json`, `docs/healthmodel/request_for_answers.json`.
