# Question Graph 10: Generic, Queryable, Extensible Adaptive Questioning for Health-Model Planning

**Target path:** `docs/research/question-graph/10-adaptive-questioning.md`  
**Research date:** 2026-11-30  
**Methodology:** Independent multi-iteration autoresearch grounded in raw repository artifacts, live anonymized interaction/eval traces, Azure IaC/telemetry shapes, primary academic literature (decision theory, active learning, adaptive submodularity, adaptive testing, survey methodology, metamodeling, provenance), and an executable 24-packet adversarial simulation + 12-test mutation/migration suite.  
**Specialty lens emphasized:** Minimal adaptive questioning, decision-theoretic Value of Information (VOI), dependency-aware frontier ranking, burden minimization, stopping rules, and anti-overfitting defenses — applied across the full six-dimension architecture.

---

## Executive Summary

**Core thesis:** Obtaining the highest-value health-model context in the fewest defensible questions across websites, SPAs, MVCs, APIs, MCP hosting, middleware, shared capabilities, workflows/queues, ingestion, batch, managed AI, and hybrid workloads requires replacing the current single-choice taxonomy and static lexicographic graph with a **two-layer Compositional Trait-Decision System**:

1. **A small, fixed, closed-world linguistic meta-layer** (JSON Schema Draft 2020-12 + a guaranteed-terminating declarative predicate AST) governing 11 strictly distinct domain concepts (`Outcome`, `WorkloadClass`, `ArchitectureFlavor`, `Scenario`, `AzureResource`, `Evidence`, `Signal`, `Decision`, `Question`, `Assumption`, `Policy`).
2. **An extensible ontological data layer** of declarative **Workload Packs** where workload classes are multi-select presets over orthogonal behavioral/observability **Traits** (supporting hybrids natively and enabling new workload classes with zero engine edits).
3. **A Coarse VOI-Efficiency Adaptive Frontier (`v5`)** that separates **hard structural prerequisites** (`requires`), **value-dependent applicability predicates** (`when`), and **soft ordering priors** (`soft_depends`); computes dynamic 2-hop graph unlock/prune gain; applies submodular intra-round diversity discounting (defeating BatchBALD-style redundancy); uses scope-first policy inheritance ("Baseline + Exception") to prevent $O(F \times D)$ multi-flow question explosions; handles `unknown`/`declined` prerequisites via explicit fallback branches without falsely closing gaps; prevents prefill anchoring on user commitments; and stops via an observable **Minimum Viable Health Model (MVHM) + Minimax-Regret / Marginal VOI-per-Burden** gate.

**Empirical verification from raw material and iterative simulation:**
- Raw inspection of `healthmodel-skills:.arm_blob/request_for_answers.json:1-190` and `healthmodel-skills:docs/healthmodel/modelspec.md:106-140` exposes the exact failure mode in real data: dumping 17 unconditioned per-flow questions caused a real user to satisfice and rubber-stamp every default (*“take all proposals as the user supplied inaswers and finishg the plan”*, `S_006`).
- Raw inspection of `ahm-model-demo:src/web/ui/src/questionGraph/graph.json` and `model.ts` exposes five structural defects: (a) a mandatory dead-end `architectureId` dropdown with zero Value of Information (`QuestionGraphApp.tsx:161-177`), (b) single-select `workloadId` breaking hybrid workloads (`QuestionGraphApp.tsx:160,295-307`), (c) priority-factor ceiling compression (`22/31` questions at `decisionImpact=5`, `21/31` questions with hand-typed `downstreamGain >= 2` despite `0` actual dependent questions), (d) unconditional `dependsOn` that activates alert child questions even after `alert.placement = "none"`, and (e) permanent cascading deadlock on `unknown`/`declined` prerequisites (`model.ts:144-156`).
- Across a **24-packet adversarial workload corpus** (`P01`–`P24`) defined before optimization, five autoresearch iterations (`v0` baseline $\rightarrow$ `v5` converged) improved **Loss-Weighted Decision Recall** from **0.782 (12/24 perfect)** to **1.000 (24/24)**, cut **False Applicability Rate** from **0.169 (0/24 clean)** to **0.000 (24/24 clean)**, increased **Decision Gain per Question** from **1.56** to **5.88** (+277%), cut **Mean Question Count** from **13.92 (max 24)** to **6.38 (max 13)** (and **1 question** for local `stdio` MCP, **3 questions in 1 round** for greenfield/Eval 3), cut **Weighted Burden** from **18.07** to **8.12** (-55%), eliminated **Ambiguity/Anchoring Hazards** (**227 $\rightarrow$ 0**), raised **Round-1 Gain Share** from **29.9% (`v4`)** to **57.2% (`v5`)**, and ran in **0.108 ms/packet** (2.835 ms on a 200-question, 10-flow stress test).
- A **12-test mutation, migration, and extensibility suite** achieved **8/8 (100%) injected-fault kill rate**, migrated all **31/31** questions from `ahm-model-demo`'s `graph.json` without semantic loss, compressed `.arm_blob`'s 17 flat questions by **47%** (to 9 total, 3 in Round 1), and added a brand-new 13th workload class (`realtime_iot_telemetry` + `edge_offline_buffering`) with **zero engine code edits**.

---

## 1. Raw-Material Audit & Observed Facts vs. Hypotheses

### 1.1 Observed Facts from Raw Repository Artifacts

Every baseline diagnosis below was verified directly from source files (no prior summary relied upon without checking raw artifacts):

1. **Multi-flow question explosion & real-world satisficing (`healthmodel-skills`):**
   - `healthmodel-skills:.arm_blob/request_for_answers.json:1-190` emits **17 flat questions** for a 2-flow subset (`home`, `mcp_health`) of an ARM template because objective, Degraded threshold, Unhealthy threshold, alert toggle, alert states, alert severity, and action group are duplicated per flow (`7 × F + 3`), with conditional logic smuggled into English prose (*"if enabled"* at lines 158, 224).
   - `healthmodel-skills:docs/healthmodel/modelspec.md:106-140` (`S_006`) records actual user behavior under this burden: *"take all proposals as the user supplied inaswers and finishg the plan"*, passively accepting 10 prefilled proposals at once (including `Sev3 Informational` across all three user flows). This is empirical confirmation of survey satisficing (Krosnick, 1991) and default-effect rubber-stamping (Johnson & Goldstein, 2003) inside the target product.
   - `healthmodel-skills:docs/healthmodel/modelspec.md:111-116` (`S_007`) documents live RBAC denial (`HTTP 403 AuthorizationFailed` on `group_resource_list` and `monitor_healthmodels_list`), proving planning must remain functional under denied Reader access.
   - `healthmodel-skills:docs/healthmodel/modelspec.md:113` separates occurrence time (*"Original time unavailable"*) from recording time (*"recorded at 2026-11-27T13:58:51+01:00"*), demonstrating the necessity of bitemporal provenance.

2. **Signal-verification & operational blind spots (`ahm-model-demo` & `healthmodel-skills/results`):**
   - `ahm-model-demo:docs/healthmodel/modelspec.md:616-691` provides live 24-hour Azure telemetry facts: Container Apps metrics emitted `288/288` `PT5M` points only because synthetic probes kept replicas warm (`SG03–SG06`, `:618-621`); Blob Storage `Availability`/`SuccessE2ELatency` returned only `2` points in 24h when idle (`SG24–SG25`, `:645-646`); filtered Foundry `ModelRequests` (`StatusCode eq '429'`) returned **0 datapoints in 24h** and had to be dropped (`SG35`, `:656`); `ACTION_CORE` was an enabled Action Group with **zero receivers** (`G02`, `:682`); HTTP 5xx missed partial Apply failures (`G06`, `:686`); and Foundry hosted-agent data-plane reads returned `403` (`G07`, `:687`).
   - `healthmodel-skills:results/2026-11-13T130258.062/gpt-6.1-sol.json:103-116` (`build-deploy`, check `04`) records a real eval failure where network-blocked `BlobCount` signals were dropped and collapsed into account `Availability`, which cannot detect an empty document store — proving that silent signal substitution loses health meaning unless tracked as an open decision/coverage gap.
   - `ahm-model-demo:src/web/app/builder_signals.py:62-119` probes only dimension-free platform metrics at `PT5M` over 24h, returning `verified | no_data | unsupported | unavailable` and preserving `observedAt` (`:41`), while `ahm-model-demo:src/web/app/healthmodels.py:165-171` catches both HTTP `400` and `403` identically when falling back from the `healthresources` join, conflating `unsupported` and `denied`.

3. **Concrete structural defects in the existing Question Graph v2.0.0 (`ahm-model-demo:src/web/ui/src/questionGraph/`):**
   - **Dead-end mandatory question (`VOI = 0`):** `QuestionGraphApp.tsx:161,169,309-316` forces the user to select `architectureId` before the graph renders, yet `architectureId` is never passed to `outcomeMatches`, `scenarioMatches`, `pathNodeIds`, or `questionPlan` (`QuestionGraphApp.tsx:170-191`, `model.ts:24-77`); it appears only in `exportReview` (`:252`).
   - **Single-select taxonomy breaks hybrids:** `QuestionGraphApp.tsx:160,295-307` restricts `workloadId` to one string. A hybrid workload such as `Azure-Samples/azure-search-openai-demo` (`healthmodel-skills:evals/evals.json:3`, SPA + REST API + Managed AI RAG + nightly batch ingestion) cannot select both `"interactive"` and `"batch"` or `"ai"`; selecting `"interactive"` silently hides `O_FINISH_BATCH`, `S_ASYNC_WORK`, `S_DATA_INGESTION`, and `S_BATCH_WORK` (`graph.json` reachability audit).
   - **Priority-factor ceiling compression & drift:** Across all 31 questions in `graph.json`, `decisionImpact` is `5` for 22/31 (71%) and `4` for 8/31 (26%); `uncertainty` is `4` or `5` for 27/31 (87%); and 21/31 questions declare hand-authored `downstreamGain` of `2–5` despite having **0 direct dependent questions** in `dependsOn` (e.g., `Q_HEALTH_OBJECTIVE` `:818-856` declares `downstreamGain: 4`, `Q_AUTHORITATIVE_STORE` `:2202-2245` declares `5`, `Q_STATE_REPLICATION` `:1196-1252` declares `5` — all have 0 outgoing `dependsOn` edges).
   - **Non-compensatory lexicographic ranking:** `model.ts:15-22` sorts strictly by `(decisionImpact, downstreamGain, uncertainty, -answerBurden, priority, id)`, omitting the mandatory gate rule documented in `05-question-priority.md` and allowing a high-burden, low-uncertainty `impact=5` question to dominate a 1-click, high-uncertainty `impact=4` disconfirming question.
   - **Unconditional `dependsOn` (no value-dependent pruning):** `model.ts:144-166` marks any `answerState === "answered"` prerequisite as satisfied regardless of value, so answering `Q_ALERT_PLACEMENT = "none"` or `Q_REGIONS = "single-region"` still unblocks `Q_ALERT_STATES`, `Q_ALERT_SEVERITY`, `Q_ALERT_RECIPIENT`, and failover questions.
   - **Hard deadlock on `unknown`/`declined` prerequisites:** `model.ts:144-149` and `model.test.ts:242-260` suppress a prerequisite answered `unknown` or `declined` while returning `isSatisfied = false`, permanently freezing every transitive descendant with no safe-assumption fallback or proxy question.
   - **Schema drift & cross-field gaps:** `healthmodel-skills:skills/healthmodel-plan/templates/question_graph.schema.json:1-220` is draft-07 schema `1.0.0` (lacking `workloadClasses`, `triggerTypes`, `suggests`), while `ahm-model-demo:src/web/ui/src/questionGraph/data.ts:227-255` enforces schema `2.0.0` via a 255-line hand-rolled TypeScript parser. Meanwhile, `request_for_answers.schema.json` (draft-07) lacks cross-field checks (`min > max`, `proposed` outside `options`, `answered` with missing `value`, mismatched widget/response value types), and severity vocabularies drift (`Sev0..Sev4` in `.arm_blob/request_for_answers.json:145-151` vs `0..3` in `graph.json:929-945`).

### 1.2 Epistemic Classification Used in This Report

- **Observed Fact:** Directly read from raw repo code/configs/eval logs, live telemetry records in `modelspec.md`, or verified primary specifications/peer-reviewed papers.
- **Inferred Hypothesis:** Engineering or mathematical generalization proposed to solve observed defects, tested via simulation and mutation testing.
- **Recommendation:** Concrete, bounded design choice backed by theory and passing all 24 adversarial packets and 12 mutation/migration checks.
- **Unresolved Boundary / Non-Goal:** Explicit scope limit or empirical question that cannot be settled by simulation alone and requires prospective human shadow testing.

---

## 2. Ground Truth Definition (Established Before Optimization)

### 2.1 Strict 11-Concept Separation

Every object in the system MUST belong to exactly one of 11 non-overlapping semantic layers; conflating any two layers is a validation error:

| # | Concept | Semantic Role | Authority / Owner | Must NEVER Be Conflated With |
|---|---|---|---|---|
| 1 | **Outcome** | Customer or business result that must hold (implementation-agnostic) | User intent | Scenario, Azure Resource, or Architecture Flavor |
| 2 | **Workload Class** | Human-facing preset label (`website`, `spa`, `mvc`, `api`, `mcp_remote`, `mcp_local`, `middleware`, `capability`, `workflow`, `ingestion`, `batch`, `managed_ai`, plus multi-select **hybrid** combinations) | Catalog preset expanding to **Traits** | Mutually exclusive silo or proof of architecture |
| 3 | **Architecture Flavor** | Optional structural/protocol refinement tag (`spa`, `ssr_mvc`, `static`, `rest`, `graphql`, `grpc`, `streamable_http`, `stdio`, `active_active`, `active_passive`, `rag`) | Inferred or user-confirmed **only when $VOI > 0$** | Mandatory dead-end UI dropdown |
| 4 | **Scenario** | Candidate architectural/failure-mode hypothesis softly unlocked by traits and/or Azure resource combinations | Research catalog (low-confidence hypothesis until confirmed) | Confirmed topology or required outcome path |
| 5 | **Azure Resource** | Concrete ARM resource ID, type, sub-resource, SKU, location, and configured links | Inventory / ARM / IaC | Active user flow or runtime traffic proof |
| 6 | **Evidence** | Scoped factual observation with strict 5-state epistemic taxonomy (`observed`, `absent`, `denied`, `unsupported`, `unknown`) + bitemporal timestamps + TTL | Reader / ARG / Metrics / Logs / Code / IaC | Business commitment or absence-on-403 |
| 7 | **Signal** | Executable measurement binding (`AzureResourceMetric`, `LogAnalyticsQuery`, `PrometheusMetricsQuery`, `ResourceHealth`, `External`) + quiet-period semantics + grain + verification state | Technical design verified against live data | Alert rule or business SLO |
| 8 | **Decision** | Canonical target slot identified by `decisionKey`, answer domain, loss cost $L(d)$, and affected entities/signals/policies | Semantic contract | UI question wording or `gap_refs` |
| 9 | **Question** | User-facing elicitation prompt targeting unresolved `Decision`(s), with typed widget, cognitive burden $B(q)$, `requires`, `when`, `soft_depends`, and anti-anchoring proposal policy | Frontier planner | Accepted answer or persistent truth |
| 10 | **Assumption** | Explicit, reversible, time-bounded working default filling a `Decision` with visible basis `assumption` and provenance | Planner (replaceable by user) | User-accepted commitment or verified telemetry |
| 11 | **Policy** | Durable operational rule: `Impact` (`Standard`/`Limited`/`Suppressed`), `Rollup` (`WorstOf`/`BestOf`/`MinHealthy`/`MaxNotHealthy` + `ignoreUnknown`), `Objective`, `Alert` placement/states/severity/routing, and existing-rule disposition | Accountable workload owner | Technical default or Reader inventory |

### 2.2 Ground-Truth Decision Variables & Cost of Missing Each Decision $L(d)$

Following Dawes (1979) on the robustness of coarse weights over over-fitted continuous parameters in low-data expert settings, ground-truth decision loss $L(d)$ is defined on a **4-level geometric scale** anchored directly to observable Azure Monitor Health Model failure modes (`Microsoft.CloudHealth` GA `2026-11-01` and Microsoft Learn):

| Loss Tier $L(d)$ | Severity Class | Concrete Health-Model Failure Prevented | Ground-Truth Decision Examples |
|---|---|---|---|
| **$L = 8$** | **Catastrophic / Model-Invalid** | Monitors wrong workload; false green during total outage; silent `Unknown` under `WorstOf`; alert notifies nobody; continuous probe alerts constantly on idle batch; HTTP 200 masks MCP/GraphQL faults; unresolved user-vs-telemetry contradiction; unaddressed RBAC 403 blocking core queries. | `workload.purpose/callers` (greenfield), `workload.criticalOutcome`, `mcp.localScope`, `conflict.*`, `access.workspaceFallback`, `request.cacheRole`, `protocol.envelopeErrors` (MCP `isError: true`/JSON-RPC, GraphQL/gRPC), `async.completionPoint`, `ingestion.freshnessTarget`, `batch.deadlineAndProof`, `ai.failureAndFilterPolicy`, `regional.roles`, `regional.stateContinuity`, `workload.missingEvidencePolicy`, `alert.recipient` (incl. non-empty Action Group receivers). |
| **$L = 4$** | **Major Health-Meaning / Policy** | Misstates degradation vs outage, misses Limited-child root Degraded alerts, hides browser/SPA failures behind CDN, conflates proxy vs backend blame, ignores nested-model boundaries, mis-scopes multi-flow SLO/impact differences. | `edge.cacheHidesOrigin`, `spa.clientBoundary`, `request.authoritativeStore`, `middleware.downstreamImpact`, `capability.nestedContract`, `async.maxAge`, `policy.flowVariance`, `policy.healthObjective`, `alert.placement`, `alert.states`, `access.alertsFallback`. |
| **$L = 2$** | **Moderate Operational Tuning** | Suboptimal alert urgency, parallel legacy alert overlap, fine-grained percentile threshold tuning; reversible post-deployment without breaking model validity. | `alert.severity`, `alert.existingRule`, secondary p95/p99 latency tuning (`tuning.latP95`, `tuning.latP99`). |
| **$L = 1$** | **Safe Reversible Technical Default** | Conventional evaluation window, refresh interval, CPU/memory saturation baselines; **never** asked interactively unless user requests deep tuning. | `platform.timeGrain` (`PT5M`/`PT15M`), `platform.refreshInterval`, `platform.cpuSaturation` (`80%/95%`). |

### 2.3 Applicability Predicates & Observable Stopping Conditions

- **Applicability Predicate:** Every `Question` and `Scenario` carries a pure boolean AST `when` over `(traits, resource_types, evidence, effective_decisions, conflicts, flow_count, session_mode)`. Evaluated under a **Closed-World Assumption** (Knublauch & Kontokostas, 2017, W3C SHACL), any predicate evaluates deterministically in $O(\text{AST size})$ time with static reference verification.
- **Observable Stopping Conditions:** Elicitation terminates for the current planning cycle when **either**:
  1. **Disconfirming Root Exit:** A root scope gate establishes that no cloud health model applies (e.g., `mcp.localScope = local_dev_out_of_cloud_model`) or greenfield has zero resources/code and the 3 scoping questions (`purpose`, `callers`, `criticalOutcome`) have been emitted (`healthmodel-skills:evals/evals.json:38-46`, Eval 3); **OR**
  2. **MVHM Sufficiency + Marginal VOI-Efficiency Cutoff:**
     - Zero unresolved $L = 8$ mandatory gates, active conflicts, or blocking `denied` access channels remain without either a user response or an authorized fallback assumption; **AND**
     - Every ready non-gate question $q \in \mathcal{F}(s)$ has effective marginal score $S_{\text{eff}}(q \mid s) < \tau_{\text{stop}}$ (default $\tau_{\text{stop}} = 1.60$, which automatically retires $L \le 2$ tunable operational defaults into visible reversible assumptions while preserving all $L \ge 4$ unresolved user commitments); **AND**
     - For a single interactive round, at most $K_{\max} = 3$ diverse questions are surfaced; in `async_busy` mode, Round 1 surfaces the top 3 asks in `plan.md` while retaining the full ordered $L \ge 4$ backlog in `request_for_answers.json`.

---

## 3. Core Dimension 1: Domain, Metamodel & Outcome-vs-Scenario Architecture

### 3.1 Is a Meta-Layer Needed? Exact Boundary

**Recommendation: Yes — a minimal, fixed, closed-world *linguistic* meta-layer, strictly rejecting a general-purpose *ontological* M3/OWL inference layer.**

Primary grounding comes from two foundational results:
1. **Atkinson & Kühne (2003)** (*Model-Driven Development: A Metamodeling Foundation*, IEEE Software 20(5):36–41) prove that conflating **linguistic metamodeling** (the grammar of modeling primitives) with **ontological metamodeling** (domain classification hierarchies) causes rigid, brittle metamodels. Keeping the linguistic meta-layer tiny and closed while expressing domain archetypes as data eliminates engine changes when new workload types appear.
2. **W3C OWL (Open-World Assumption) vs. W3C SHACL (Closed-World Assumption)** (Knublauch & Kontokostas, 2017, `https://www.w3.org/TR/shacl/`): OWL is built for open-world taxonomic inference and will *not* flag missing mandatory fields or malformed decision graphs as completeness failures because under OWA missing triples might simply be unknown. A health-model planning system needs **closed-world constraint validation** (missing prerequisite, dangling predicate reference, unverified signal, empty receiver list) paired with **explicit 5-state epistemic values** (`observed`, `absent`, `denied`, `unsupported`, `unknown`) at the data level so incomplete Azure reads are never confused with absence.

**Exact meta-layer boundary:**
- **Inside the fixed meta-layer (Engine + JSON Schema Draft 2020-12):** The 11 typed record schemas, the 14-operator non-Turing-complete predicate AST (`all`, `any`, `not`, `has_trait`, `has_resource`, `has_any_resources`, `evidence_in`, `decision_eq`, `decision_neq`, `decision_in`, `decision_set`, `has_conflict`, `min_flows`, `session_mode`), the dependency DAG & cycle checker, the provenance/bitemporal assertion store, and the adaptive frontier ranker.
- **Outside the meta-layer (Extensible Domain Packs):** All workload presets, traits, Azure resource-type mappings, scenario candidates, signal patterns, and decision/question definitions.
- **Explicit non-goal:** No RDF triple store, no OWL-DL reasoner, no custom Turing-complete scripting inside packs, and no multi-level M3/M2/M1 reflection stack.

### 3.2 Orthogonal Trait Composition vs. Rigid Workload Taxonomies

Grounded in **Kang et al. (1990)** (*Feature-Oriented Domain Analysis (FODA)*, CMU/SEI-90-TR-21) and **Google SRE Workbook Ch. 2, Table 2-1** (`https://sre.google/workbook/implementing-slos/` — which maps a *single hybrid mobile-game workload* simultaneously onto Request-driven [Availability, Latency, Quality], Pipeline [Freshness, Correctness, Coverage], and Storage [Durability] SLIs), the metamodel models every workload as a **set of orthogonal behavioral and observability Traits**:

| Workload Archetype (Preset) | Expanded Orthogonal Traits | Distinctive Health-Model Decisions Unlocked |
|---|---|---|
| **Interactive Website** | `sync_request`, `edge_caching` | Cache-hiding-origin blindspot (`TCP_HIT` vs `Edge Health Probe`); synthetic outside-in availability |
| **SPA** | `sync_request`, `client_telemetry_boundary`, `programmatic_api` | Browser/RUM error boundary vs static-asset host availability vs backend API errors |
| **MVC (Server-Rendered)** | `sync_request`, `server_rendered_ui`, `stateful_persistence` | Authoritative DB vs cache/session role (`derived cache` vs `session state` vs `system of record`) |
| **API (REST / GraphQL / gRPC)** | `sync_request`, `programmatic_api` (+ `protocol_envelope_errors` when GraphQL/gRPC) | Consumer-scoped routes; HTTP 200 GraphQL `errors[]` or gRPC status codes invisible to HTTP 5xx |
| **MCP Hosting (Remote)** | `sync_request`, `mcp_tool_protocol`, `protocol_envelope_errors` | Streamable HTTP/SSE session & resumability (`MCP Spec 2025-03-26`); JSON-RPC protocol errors & tool `isError: true` inside HTTP 200 |
| **MCP Hosting (Local `stdio`)** | `local_non_network_runtime`, `mcp_tool_protocol` | Root disconfirming scope gate: local subprocess has no cloud endpoint; prunes all cloud alert/edge questions in 1 turn |
| **Middleware (Gateway/Proxy)** | `sync_request`, `intermediary_proxy` | Blame attribution boundary (proxy faults vs downstream backend `Standard`/`Limited`/`Suppressed` impact) |
| **Shared Capability / Platform** | `sync_request`, `shared_platform_capability`, `multi_tenant_boundary` | Nested health model (`Model of Models`) contract, multi-caller blast radius, separate platform owner |
| **Workflow / Queue** | `async_queue_work`, `zero_activity_possible` | Separate HTTP intake from durable worker completion, oldest-message age, dead-letter meaning, scale-to-zero idle handling |
| **Data Ingestion** | `data_ingestion_pipeline` | Freshness, coverage, correctness at named consumer destination; aligns `timeGrain` with 3–10m log ingestion lag |
| **Scheduled / Finite Batch** | `finite_batch_job`, `zero_activity_is_healthy` | Last-run-before-deadline & output proof; explicitly prevents continuous availability probes from false-paging during normal idle |
| **Managed AI (Model / RAG)** | `sync_request`, `managed_ai_inference` | Unfiltered vs filtered 429 metric trap (`SG35`), content-filter semantics (safety success vs UX fault), grounding staleness, long tail latency |
| **Hybrid (Any Subset)** | **Union of constituent traits** (e.g., `spa ∪ managed_ai ∪ batch`) | Automatically composes non-overlapping questions across flows + activates `policy.flowVariance` ("Baseline + Exception") when `flow_count >= 2` |

**Outcome vs. Scenario separation invariant:** An `Outcome` is bound to behavioral traits or user intent and never requires Azure resource types (an explicit resource-anchored goal like *"Know when Azure SQL is unavailable"* is tagged `scopeKind: "resource_only"`). A `Scenario` requires a trait match plus $\ge 1$ distinctive resource trigger type, attaches at `confidence: "inferred"`, and **always** introduces its disconfirming question before threshold or alert tuning.

---

## 4. Core Dimension 2: Minimal Adaptive Questioning, Dependency Semantics, Stopping Rules & Anti-Overfitting

### 4.1 Theoretical Foundations & Why Naive Approaches Fail

1. **Exact Non-Myopic VOI Is Intractable and Uncalibrated:**
   - Howard (1966, DOI `10.1109/tssc.1966.300074`) defines Expected Value of Information as the improvement in expected decision utility after observing an uncertain variable minus elicitation cost.
   - However, **Krause & Guestrin (2009)** (*Optimal Value of Information in Graphical Models*, JAIR 35:551–591) prove that selecting optimal observations to maximize decision-theoretic VOI is **$NP^{PP}$-complete even on discrete polytrees**, and merely evaluating VOI is **$\#P$-complete even on Naive Bayes models**. Moreover, health-model planning involves simultaneous *concept/architecture* uncertainty and *business utility* uncertainty (Boutilier, Regan & Viappiani, 2010, AAAI 2010) with **no calibrated historical prior distribution** over a brand-new workload's SLOs or incident owners.
   - **Implication:** Reject exact probabilistic graphical model VOI solvers; use **minimax decision regret** (Boutilier et al., 2006, *Artificial Intelligence*; Braziunas & Boutilier, 2007, UAI 2007) paired with **coarse decision-loss weighting** (Dawes, 1979) and **bounded structural lookahead**.

2. **Adaptive Submodularity, Cost Efficiency, and Where Myopic Greedy Fails:**
   - **Golovin & Krause (2011)** (*Adaptive Submodularity*, JAIR 42:427–486) prove that when an objective is adaptive monotone and adaptive submodular, adaptive greedy selection achieves near-optimal expected cost ($\ln(1/p_{\min})$ for active-learning cover, $(1 - 1/e)$ for budgeted maximization). **Heckerman, Breese & Rommelse (1995)** (*Decision-Theoretic Troubleshooting*, CACM 38(3):49–57) establish the classic efficiency ratio $p_i / C_i$ (value-per-cost) and compare myopic observation cost $\text{ECO}(I, o_i) < \text{ECR}(I)$ before executing costly actions.
   - **Counterevidence 1 — VOI is NOT always submodular (Complementary Tests):** **Chen et al. (2015)** (*Submodular Surrogates for Value of Information*, AAAI 2015, DOI `10.1609/aaai.v29i1.9694`) show raw myopic VOI fails when two observations are complementary (each has low standalone impact, but together they settle a decision region — e.g., `regional.roles` + `regional.stateContinuity`, or `criticalOutcome` + `idleSemantics` + `missingEvidencePolicy`). **Design fix:** Compute **2-hop transitive unlock + conditional prune gain** $G_2(q)$ directly from the active dependency & predicate graph rather than 1-hop or hand-typed scores.
   - **Counterevidence 2 — Naive Top-$k$ Batching Fails (BatchBALD):** **Kirsch, van Amersfoort & Gal (2019)** (*BatchBALD*, NeurIPS 2019, `arXiv:1906.08158`) prove that picking the top-$k$ items independently double-counts shared mutual information across correlated queries and can underperform random selection — directly explaining why `model.ts:212` (`ready.slice(0, 3)`) fills a round with redundant questions from one cluster. **Design fix:** Sequential greedy batch construction with **submodular intra-round diversity discounting** across `(correlationCluster, domain)`.
   - **Counterevidence 3 — Early High-Discrimination Overshoot (CAT):** **van der Linden & Glas (2010)** (*Elements of Adaptive Testing*, Springer, citing **Chang & Ying, 2008**) show that aggressively selecting high-discrimination narrow items before coarse scope is established destabilizes estimation; constrained CAT (**Swanson & Stocking, 1993**, Weighted Deviation Method) balances domains rather than greedily saturating one axis. **Design fix:** Hard Tier-0 scope/disconfirming/conflict gates run before narrow threshold/tuning questions.
   - **Counterevidence 4 — Survey Satisficing & Default Anchoring:** **Krosnick (1991)** and **Galesic & Bosnjak (2009)** (*Public Opinion Quarterly*, `jstor.org/stable/25548084`) show longer questionnaires cause drop-off (75% $\rightarrow$ 63% start rate), shorter open-ended responses, and status-quo acquiescence; **Johnson & Goldstein (2003)** (*Science* 302:1338–1339) prove pre-selected defaults strongly bias responses even at one-click switching cost. **Design fix:** Never pre-select a business commitment (`isCommitment: true`) inside an interactive form widget; display benchmarks as **unselected reference hints** (`proposalMode: "hint_unselected"`), reserving pre-applied defaults strictly for visibly tagged reversible technical assumptions (`proposalMode: "assumption"`).

### 4.2 Hard Prerequisites vs. Conditional Applicability vs. Soft Priors

Our Iteration-4 $\rightarrow$ Iteration-5 experiment proved that conflating **ordering preference** with **hard blocking** cut Round-1 Decision Gain Share nearly in half (`29.9%` vs `57.2%`) by serializing independent Round-1 questions behind `Q_CRITICAL_OUTCOME`. The system therefore enforces three distinct dependency primitives:

1. **Hard Structural Prerequisite (`requires`):** Strictly reserved for dependencies where asking child $q$ before parent $p$ is **semantically ill-formed, unanswerable, or prunable by $p$'s value** (e.g., `alert.states` requires `alert.placement`; `alert.recipient` requires `alert.states`; `request.authoritativeStore` requires `request.cacheRole`; `async.maxAge` requires `async.completionPoint`; `regional.stateContinuity` requires `regional.roles`; `alert.existingRule` requires `E_ALERT_INVENTORY`).
2. **Conditional Applicability Predicate (`when`):** Value-dependent boolean AST evaluated over current effective decisions, traits, resources, and evidence (e.g., `alert.placement != "none"` immediately prunes `alert.states`, `alert.recipient`, `alert.severity`, and `alert.existingRule`; `request.cacheRole in ["derived_cache", "session_state"]` prunes `request.authoritativeStore` if Redis is unused or already the sole system of record).
3. **Soft Ordering Prior (`soft_depends`):** Expresses preferred conversational flow when two decisions are independently answerable (e.g., `alert.placement` and `request.cacheRole` soft-depend on `workload.criticalOutcome`). An unmet soft dependency applies a mild multiplicative discount ($\lambda_{\text{soft}} = 0.85$) so the parent ranks first, while still allowing independent high-value questions to co-populate Round 1 (`K <= 3`).

### 4.3 Unknown, Declined, and Denied Semantics

Grounded in **Beatty & Herrmann's (2002)** cognitive taxonomy of item nonresponse (distinguishing *unfamiliar/unavailable knowledge*, *inaccessible/effortful retrieval*, and *intentional refusal*), `unknown` and `declined` never share semantics with `answered`, and Reader `denied` never shares semantics with `absent`:

| State | Re-Ask in Same `(scope, goalHash)`? | Closes Underlying Modelspec Gap? | Downstream Prerequisite Behavior |
|---|---|---|---|
| `answered` | No | Yes (when value passes widget-fit validation & no active conflict) | Satisfies `requires`; evaluates downstream `when` against answer value |
| `unknown` | **No** (pragmatically suppressed for current scope/goal) | **No** (gap stays open) | Executes explicit `fallbackOnUnknown`: `assume_safe_branch` (unlocks descendants under a visibly tagged `basis: "assumption"` branch, e.g., `alert.placement -> root_and_critical_flows`), `ask_proxy` (surfaces lower-burden proxy), or `defer_branch` (retains descendants in `blocked` for irreversible choices such as `alert.recipient`) |
| `declined` | **No** (pragmatically suppressed) | **No** (gap stays open as explicitly declined) | Same explicit `fallbackOnUnknown` policy; never coerced into user consent |
| Evidence `denied` (HTTP 403) | N/A | **No** (records access gap) | Never treated as `absent`; activates explicit low-burden remediation/bypass question (`Q_ACCESS_*_FALLBACK`) instead of silent deadlock |

### 4.4 Concrete Frontier Ranking Algorithm & Stopping Rule (Justified Formula + Pseudocode)

Every term in the scoring formula below has a direct mathematical and empirical justification (zero arbitrary magic hyperparameters):

$$S_{\text{base}}(q \mid s) = \frac{L(q) \cdot U(q \mid s) \cdot \left(1 + \alpha \cdot G_2(q \mid s)\right) \cdot \lambda_{\text{soft}}^{\,m_{\text{soft}}(q \mid s)}}{B(q)}$$

$$S_{\text{batch}}(q \mid s, \mathcal{B}) = S_{\text{base}}(q \mid s) \cdot \gamma_c^{\,n_c(q, \mathcal{B})} \cdot \gamma_d^{\,n_d(q, \mathcal{B})}$$

where:
- $L(q) \in \{1, 2, 4, 8\}$ is the coarse geometric decision loss (Dawes, 1979) — validated by a static linter rejecting catalog ceiling inflation ($>65\%$ at $L=8$).
- $U(q \mid s) \in \{0.5, 0.75, 1.0\}$ is dynamic epistemic uncertainty (`1.0` for active conflicts, denied-access fallbacks, or unhinted decisions; `0.75` when weak evidence/benchmarks exist; `0.5` when strong corroborating code/telemetry exists without explicit commitment).
- $G_2(q \mid s) = \min\!\big(|\text{Dep}_1(q, s)| + 0.5\,|\text{Dep}_2(q, s) \setminus \text{Dep}_1(q, s)|,\; 5\big)$ is **computed dynamically from the active graph** over unresolved applicable questions referencing `q.decisionKey` in `requires` or `when` ($\alpha = 0.4$; Chen et al., 2015).
- $\lambda_{\text{soft}} = 0.85$ and $m_{\text{soft}}(q \mid s)$ is the count of unmet `soft_depends` (preserving parent-first ranking without serializing Round 1).
- $B(q) \in \{1.0, 1.2, 1.5, 2.0, 3.0\}$ is observable widget cognitive burden (Tourangeau, Rips & Rasinski, 2000: `boolean`/`single_select` $\le 4$ options $= 1.0$; structured `single_select` with nuance $= 1.2$; `number`/`multi_select`/`select_resource` $= 1.5$; open `text` $= 3.0$).
- $\gamma_c = 0.45$ and $\gamma_d = 0.75$ discount already-selected `correlationCluster` count $n_c$ and `domain` count $n_d$ inside the current batch $\mathcal{B}$ (Kirsch et al., 2019 BatchBALD).

```text
FUNCTION compute_frontier(catalog, state, K_max=3, tau_stop=1.60):
  1. PRE-RESOLVE (zero user burden):
     - Load active AssertionRecords matching (state.scopeFingerprint, state.goalHash)
       and not past source freshnessTTL.
     - Detect contradictions between observed Evidence and active Assertions -> state.conflicts.
     - Apply safe technical assumptions (channel == "assumption" and proposalMode == "assumption").
  2. FILTER & PRUNE:
     - Deduplicate catalog by canonical decisionKey (merge gap_refs, reject widget-domain mismatch).
     - Suppress any decisionKey in {answered, unknown, declined} for current (scope, goalHash).
     - Keep q iff eval_pred(q.when, state) == True. (False -> pruned_inapplicable).
  3. PARTITION READY vs. BLOCKED:
     - For each applicable q:
         blockers = [r for r in q.requires if not satisfied(r, state.evidence, state.effective_decisions)]
         (where effective_decisions includes userInput + authorized fallback assumptions on unknown/declined)
       If blockers empty -> ready; else -> blocked[q.id] = blockers.
     - Greenfield Eval-3 guard: if no resources and not local_non_network_runtime:
         if purpose or callers unset -> restrict ready to Tier-0 greenfield gates;
         else if criticalOutcome set -> RETURN stop(reason="greenfield_sufficient").
  4. GREEDY SUBMODULAR BATCH SELECTION (K <= K_max):
     - Compute dynamic 2-hop graph gain G_2(q) over applicable questions.
     - batch = []
     - WHILE ready not empty AND |batch| < K_max:
         q* = argmax_{q in ready} (q.isGate, S_batch(q | state, batch), -q.id)
         IF (not q*.isGate) AND S_batch(q* | state, batch) < tau_stop:
            BREAK  // Marginal VOI-efficiency below burden cutoff; retire rest as visible assumptions!
         batch.append(q*); ready.remove(q*)
  5. STOP & PROJECT:
     - If batch empty -> status = "mvhm_sufficient" (continue with visible assumptions + open-gap ledger).
     - Project only {id, gap_refs, question, rationale, widget} into request_for_answers.json;
       strip all graph-only metadata; omit `proposed` on interactive commitments (keep hint in rationale).
     - Return {activeRound: batch, ready, blocked, blockedBy, suppressed, pruned, assumptions, stopReason}.
```

### 4.5 Avoiding Overfitting & Goodhart's Law

Grounded in **Manheim & Garrabrant (2018)** (*Categorizing Variants of Goodhart's Law*, `arXiv:1803.04585`), **Dawes (1979)**, and **Golovin & Krause (2011, Theorem 5.9)** (which proves that without a calibrated prior, flatter uniform priors maximize $\delta = \min p(\phi)$ and yield tighter worst-case expected-query bounds):
1. **No learned continuous weights or prototype-rating feedback loops:** Local UI ratings (`ahm-model-demo:src/web/ui/src/questionGraph/ratings.ts:1-38`) are strictly review feedback — **never** fed into production `L(q)`, `U(q)`, or `B(q)` (prevents regressional and causal Goodhart drift).
2. **Coarse discrete scales only:** Restricting $L(q) \in \{1,2,4,8\}$, $U(q) \in \{0.5, 0.75, 1.0\}$, and widget-derived $B(q)$ prevents overfitting hand-tuned scores to specific benchmark workloads.
3. **Computed, never hand-authored `downstreamGain`:** Computing $G_2(q)$ directly from graph topology eliminates author inflation drift (observed in 21/31 nodes of `graph.json`).
4. **Frozen independent holdout corpus:** Optimizing parameters against the 24-packet development corpus is explicitly prohibited from claiming generalization until verified on a blind holdout corpus and prospective shadow runs (§8.3).

---

## 5. Core Dimension 3: Data Format, Query API, Extensibility & Migration Strategy

### 5.1 Data Format Tradeoff Analysis

| Representation | Queryability | Closed-World Validation | Adding a 13th Workload | Repo Fit (`ahm` + `hms`) | Verdict |
|---|---|---|---|---|---|
| **Modular JSON Packs + JSON Schema 2020-12 + Safe Predicate AST + In-Memory/SQLite Index** | Sub-ms typed API + optional SQLite projection for analytics | Exact schema + cross-field + static AST/DAG validator | Add 1 JSON pack file + ≥2 eval packets (**0 engine edits**) | Native to Python (`jsonschema`), TypeScript (`ajv`/Vite), and `task-result.schema.json` (already 2020-12) | **Recommended** |
| **RDF / OWL / SPARQL + SHACL** | High expressive graph query | SHACL strong; OWL OWA conflicts with gap detection | Steep authoring overhead (URIs, Turtle, triple stores) | Zero existing RDF tooling in `ahm` or `hms` | Reject (over-engineered for 50–300 nodes) |
| **LinkML YAML** | Generates JSON Schema, Pydantic, TS, SQL DDL | Strong structural codegen; still needs custom AST/DAG checks | Clean YAML authoring, adds Python build-step toolchain | Good optional authoring frontend if catalog exceeds ~200 decisions | Optional future codegen layer, not runtime engine |
| **OPA Rego / Full CEL Runtime** | High rule expressivity | CEL statically typed & linear-time (`google/cel-spec`), but requires Go/C++/WASM bindings in both TS + Python | Easy rules, heavy dual-runtime dependency | Parity burden across `src/web/ui` (TS), `src/web/app` (Py), `src/agent` (Py) | Borrow CEL's *non-Turing-complete typed AST design*, implement in ~60 LOC pure JSON AST in both TS and Py |

### 5.2 Modular Pack Format & Minimal Query API

Each workload pack is a standalone JSON file validated against `question-pack.schema.json` (JSON Schema Draft 2020-12):
- `pack_id`, `pack_version`, `schema_version: "3.0.0"`
- `traits[]`: `{ id, label, description, sli_dimensions[] }`
- `presets[]`: `{ id, label, traits[], default_outcomes[] }`
- `scenarios[]`: `{ id, title, traits_any[], trigger_resource_types[], resource_requirements[], disconfirming_decision_key }`
- `decisions[]`: `{ decision_key, domain, subject_scope, loss_tier, answer_domain, is_commitment, fallback_on_unknown, safe_default }`
- `questions[]`: `{ id, decision_key, gap_template, question, rationale, widget, requires[], when, soft_depends[], correlation_cluster, proposal_mode, channel }`

**Minimal Query API (identical pure-function contract in TypeScript and Python):**
1. `loadCatalog(packs[]) -> CatalogIndex` (runs static schema, cycle, AST-reference, widget-domain, and ceiling-inflation checks; fails closed on error).
2. `expandPresets(catalog, presetIds[], extraTraits[]) -> TraitSet` (multi-select composition for hybrids).
3. `queryApplicableScenarios(catalog, traits, resourceTypes, evidence) -> ScenarioMatch[]` (soft-unlock with matched/missing requirements).
4. `computeFrontier(catalog, sessionState, options) -> FrontierPlan` (returns `activeRound`, `ready`, `blocked`, `blockedBy`, `suppressed`, `pruned`, `assumptions`, `conflicts`, `stopReason`, and per-question score breakdown for UI explainability).
5. `explainDecision(catalog, sessionState, decisionKey) -> DecisionTrace` (returns provenance chain, active assertion/assumption, dependency ancestors/descendants, and why asked/blocked/suppressed/pruned).
6. `projectRequestForAnswers(frontierPlan) -> RequestForAnswersV1` (projects strictly `{schema_version: "1.0.0", questions: [{id, gap_refs, question, rationale, widget}]}` for full compatibility with `request_for_answers.schema.json`).

### 5.3 Migration Strategy (Zero-Breakage Incremental Path)

1. **Upgrade `question_graph.schema.json` (1.0.0) and `ahm-model-demo` (`2.0.0`) $\rightarrow$ Pack Schema `3.0.0`:** Provide a deterministic migrator (verified in Mutation `M01` below) that maps legacy `priorityFactors.decisionImpact` ($1..5 \rightarrow \{1,2,4,8\}$), converts `dependsOn` node IDs to canonical `decisionKey` / evidence IDs, translates `suppressedByAbsentEvidence` into `when: {"not": {"evidence_in": [id, ["absent"]]}}`, drops the dead-end mandatory `architectureId` gate unless referenced by a `when` predicate, and flags legacy ceiling inflation.
2. **Keep `request_for_answers.schema.json` (`1.0.0`) stable as the wire/form contract**, while adding a shared pure cross-field validator (`response_fit.py` / `responseFit.ts`, tested via `unittest subTest` and Vitest `it.each`) closing the four real schema holes identified in `07-repo-integration.md` (widget/value mismatch, `min > max`, `proposed` outside `options`, `answered` missing `value`).
3. **Production Builder Integration (`ahm-model-demo`):** Follow `07-repo-integration.md` strictly: add optional `questions` to `builderAnalysis` in both byte-identical copies of `task-result.schema.json` (`src/agent/src/contracts/` and `src/web/app/contracts/`), store append-only user responses in a dedicated per-task **`responses.jsonl`** (never `applies.jsonl`, which `builder_apply.py:46-61` reads as creation status), guard `builder_answer` under the write lock at `builder.py:100`, and carry valid assertions forward across `builder_revise` tasks keyed by `(decisionKey, scopeFingerprint, goalHash)`.

---

## 6. Core Dimension 4: Provenance & Response Lifecycle Semantics

Grounded in **W3C PROV-DM** (Moreau & Missier, 2013, `https://www.w3.org/TR/prov-dm/`) and **bitemporal database semantics** (Jensen & Snodgrass, 1996, DOI `10.1016/0306-4379(96)00017-8`):

### 6.1 Append-Only Assertion & Evidence Ledger

Every fact, measurement, user answer, and assumption is recorded as an immutable `AssertionRecord` (never mutated in place):

```json
{
  "record_id": "asr_01J...",
  "decision_key": "request.cacheRole",
  "scope_fingerprint": "sha256:rg-prod-01+resources_sorted",
  "goal_hash": "sha256:goal_v2_booking_correctness",
  "channel": "user | reader | measurement | code | assumption",
  "epistemic_state": "answered | unknown | declined | observed | absent | denied | unsupported | assumed | conflict",
  "value": "session_state",
  "agent": { "kind": "user | service | planner", "id": "user@contoso.com" },
  "observed_at": "2026-11-30T19:10:00Z",
  "recorded_at": "2026-11-30T19:12:04Z",
  "freshness_ttl_minutes": 1440,
  "derived_from": ["ev_appinsights_deps_20261130"],
  "supersedes": "asr_01H...",
  "invalidated_by": null,
  "authorization_flags": { "intent_accepted": false, "deployment_approved": false, "live_verified": false }
}
```

### 6.2 Lifecycle Invariants

1. **Bitemporal separation:** `observed_at` (valid time when Azure emitted the metric/log or when the user originally answered, nullable if unknown as in `modelspec.md:113`) is strictly distinct from `recorded_at` (transaction time appended to `responses.jsonl`).
2. **Source-specific staleness TTLs** (anchored to verified Azure latencies in `02-reader-evidence.md`): Resource Health `15 min`, Platform Metrics `1440 min` (24h probe window), ARG Inventory `60 min`, Diagnostic Settings & Alert Rules `1440 min`. Expired evidence transitions to `unknown` (`stale`) rather than `absent`.
3. **Scoped & goal-bound invalidation (`PROV:wasInvalidatedBy`):**
   - Changing the workload goal updates `goal_hash`, automatically invalidating goal-dependent answers (e.g., Eval 6 latency answers when pivoting to duplicate-booking correctness) while preserving immutable `source` facts (e.g., SQL `Bookings` table identity) whose `scope_fingerprint` is unchanged.
   - Adding/removing Azure resources updates `scope_fingerprint`, invalidating scope-bound resource selections without deleting historical records.
4. **Contradiction handling (`conflict` state):** When newly observed Reader/code/telemetry evidence directly contradicts a prior user assertion or assumption (e.g., user claims Redis is an optional cache while App Insights dependency traces show exclusive session auth calls to Redis — Packet `P19`), neither silently overwrites the other. The engine emits a `conflict` record and elevates a Tier-0 disambiguating question (`Q_RESOLVE_*_CONFLICT`).
5. **Authorization separation:** Answering a planning question supplies *information* only; `intent_accepted`, `deployment_approved`, and `live_verified` remain `false` until explicit approval and live post-deployment readback occur (`healthmodel-skills:skills/healthmodel-plan/SKILL.md:133`). Promised future telemetry is logged as `planned_work`, never closing a signal gap (`evals.json`, Eval 6 `C12`).

---

## 7. Core Dimension 5: Completeness Verification, Adversarial Corpus & Autoresearch Log

### 7.1 Three-Tier Completeness Verification Method

1. **Static Structural Completeness (CI-Enforced on Every Pack PR):**
   - Schema validity (JSON Schema 2020-12) + zero duplicate IDs + unique widget/answer-domain per `decisionKey`.
   - Acyclic `requires` DAG; zero dangling `decisionKey` or `evidence_id` references in `requires`, `when`, or `soft_depends`.
   - Cross-field widget soundness (`min <= max`, `proposed in options`, valid ARM scope prefix).
   - Ceiling-inflation lint ($\le 65\%$ of user questions at $L = 8$) and zero dead-end inputs (every UI-collected input MUST appear in $\ge 1$ `when`, `requires`, or `scenario` predicate).
2. **Domain Coverage Matrix Completeness:**
   - Every supported workload preset (12 core + hybrid + any added pack) must map to $\ge 1$ applicable outcome, $\ge 1$ disconfirming/trait question, quiet-period/`Unknown` policy coverage, alert/owner policy coverage, and the 9 required state-transition validation scenarios (`01-health-ontology.md`).
3. **Executable Adversarial Trajectory & Mutation Testing:**
   - Run the 24-packet adversarial oracle simulator (§7.2) + 12-test mutation/migration suite (§7.4) on every catalog or engine change.

### 7.2 24-Packet Adversarial Workload Corpus

The corpus was defined **before** running optimization to cover all 12 requested workload archetypes, 3 multi-flow hybrids, sparse/weak-named resources, greenfield/resource-free, contradictory evidence, denied/partial RBAC, goal pivots, `unknown`/`declined` cascades, empty action groups, and correlated-batch/busy-user burden:

| Packet | Archetype / Stress Condition | Key Adversarial Trap Tested | v0 Qs | v5 Qs | v5 R1 Share | v5 Recall / FAR |
|---|---|---|---:|---:|---:|---|
| `P01` | Interactive Static/Marketing Website | CDN cache hides origin traffic; `Edge Health Probe` | 13 | 6 | 50% | 1.00 / 0.00 |
| `P02` | Interactive SPA + Backend API | Client/RUM failure boundary vs static host | 13 | 6 | 50% | 1.00 / 0.00 |
| `P03` | Interactive MVC Checkout + SQL + Redis | Redis role disconfirmation before authoritative store | 14 | 7 | 50% | 1.00 / 0.00 |
| `P04` | Programmatic REST API | Clean sync API baseline without UI/protocol bloat | 12 | 5 | 57% | 1.00 / 0.00 |
| `P05` | GraphQL / gRPC API | HTTP 200 carrying GraphQL `errors[]` / gRPC faults | 12 | 6 | 56% | 1.00 / 0.00 |
| `P06` | Remote MCP Server (Streamable HTTP) | JSON-RPC protocol errors & tool `isError: true` in HTTP 200 | 12 | 6 | 56% | 1.00 / 0.00 |
| `P07` | Local MCP Server (`stdio` subprocess) | No cloud endpoint; must exit in 1 disconfirming question | 14 | **1** | **100%** | 1.00 / 0.00 |
| `P08` | Middleware / Integration Gateway | Proxy vs downstream blame & Limited/Standard impact | 13 | 6 | 50% | 1.00 / 0.00 |
| `P09` | Shared Platform Capability | Nested model boundary & multi-tenant blast radius | 13 | 6 | 50% | 1.00 / 0.00 |
| `P10` | Async Queue / Workflow | Intake vs durable completion, age, scale-to-zero idle | 14 | 8 | 50% | 1.00 / 0.00 |
| `P11` | Streaming Data Ingestion Pipeline | Consumer freshness/coverage; 3–10m log lag | 13 | 6 | 56% | 1.00 / 0.00 |
| `P12` | Scheduled / Finite Batch Job | Idle-between-runs is healthy; deadline/output proof | 13 | 7 | 45% | 1.00 / 0.00 |
| `P13` | Managed AI — RAG Chat | Unfiltered vs filtered 429 trap; content-filter policy | 13 | 6 | 56% | 1.00 / 0.00 |
| `P14` | Hybrid A (`azure-search-openai-demo`) | SPA + API + RAG (99.9%) + nightly batch; known SLO reuse | 17 | 9 | 43% | 1.00 / 0.00 |
| `P15` | Hybrid B (E-Commerce + Queue + Multi-Region) | MVC + Async + Regional failover + state continuity | 24 | 13 | 30% | 1.00 / 0.00 |
| `P16` | Hybrid C (`ahm-model-demo` / `.arm_blob`) | 3 flows (Web+MCP+AI); reproduces 17-question explosion | 23 | 9 | 46% | 1.00 / 0.00 |
| `P17` | Sparse / Weak-Named + Zero 24h Traffic | Opaque names + `E_SIGNAL_VERIFICATION=unknown` | 14 | 8 | 50% | 1.00 / 0.00 |
| `P18` | Resource-Free / Greenfield (Eval 3) | Zero resources/code; exact 3 scoping questions in 1 round | 14 | **3** | **100%** | 1.00 / 0.00 |
| `P19` | Contradictory Evidence (User vs Telemetry) | Telemetry contradicts user cache claim; conflict gate | 14 | 6 | 56% | 1.00 / 0.00 |
| `P20` | Denied / Partial Reader Evidence (403) | 403 workspace + 403 alerts; `denied != absent` + fallback | 11 | 7 | 50% | 1.00 / 0.00 |
| `P21` | Changing Scope & Goal Pivot (Eval 6) | `goal_hash` invalidation + `unknown`/`declined` suppression | 10 | 5 | 80% | 1.00 / 0.00 |
| `P22` | Unknown/Declined Prerequisite Cascade | `alert.placement=unknown` must not deadlock recipient | 8 | 5 | 50% | 1.00 / 0.00 |
| `P23` | Existing Alert Inventory + `placement=none` | Answering `none` must prune all 4 downstream alert questions | 12 | **3** | **100%** | 1.00 / 0.00 |
| `P24` | Adversarial Burden / Correlated / Busy User | Correlated latency cluster + busy-user MVHM cutoff | 18 | 9 | 43% | 1.00 / 0.00 |

### 7.3 Autoresearch Log (Iterations, Rejected Hypotheses, Score Deltas & Stopping Reason)

All metrics below are directly computed from the executable in-memory Python benchmark across all 24 packets:

| Iteration | System Variant | Decision Recall | Perfect Recall | False App. Rate (FAR) | Clean FAR Cases | Mean IG/Q | Mean Qs (Max) | Mean Rounds | Mean Burden | Ambiguity Hazards | Mean R1 Gain Share | Query Latency |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| **Baseline (`v0`)** | `ahm-model-demo` v2.0.0 + flat `.arm_blob` | 0.782 | 12/24 | 0.169 | 0/24 | 1.56 | 13.92 (24) | — | 18.07 | 227 | — | 0.127 ms |
| **Iter 1 (`v1`)** | Compositional Traits + `requires`/`when` + 1-hop $G_1$ + coarse VOI/$B$ + `goal_hash` | 0.950 | 21/24 | 0.005 | 23/24 | 5.29 | 7.54 (14) | — | 9.37 | 153 | — | 0.172 ms |
| **Iter 2 (`v2`)** | + BatchBALD diversity + `fallbackOnUnknown` + denied remediation + conflict gate + anti-anchoring + 2-hop $G_2$ | 1.000 | 24/24 | 0.005 | 23/24 | 5.37 | 7.62 (14) | — | 9.42 | **0** | — | 0.196 ms |
| **Iter 3 (`v3`)** | + Greenfield fast-exit (Eval 3) + mode-aware cutoff ($\tau=1.15/1.60$) | 1.000 | 24/24 | **0.000** | **24/24** | 5.45 | 7.38 (14) | — | 9.12 | **0** | — | 0.248 ms |
| **Iter 4 (`v4`)** | + Local-runtime root precedence (`P07`: $3\rightarrow 1$ Q) + remove `managed_ai` trait overlap + MVHM $\tau=1.60$ | 1.000 | 24/24 | **0.000** | **24/24** | **5.88** | **6.38 (13)** | 4.00 | **8.12** | **0** | 29.9% | 0.119 ms |
| **Iter 5 (`v5`)** | + **Hard `requires` vs. Soft `soft_depends` split** + single-round Eval-3 greenfield (`P18`: $2\rightarrow 1$ rnd) | **1.000** | **24/24** | **0.000** | **24/24** | **5.88** | **6.38 (13)** | **3.04** | **8.12** | **0** | **57.2%** | **0.108 ms** |

**Explicitly Rejected Hypotheses (Logged Across Iterations):**
1. **H-REJECT-1 (Exact Bayesian / Graphical-Model Non-Myopic VOI):** Rejected on primary complexity-theoretic evidence ($NP^{PP}$-complete on polytrees, $\#P$-complete on Naive Bayes — Krause & Guestrin, 2009) plus absence of calibrated utility priors.
2. **H-REJECT-2 (Strict Lexicographic Priority with Hand-Typed 1–5 Factors — `v0`):** Rejected because `graph.json` exhibits severe ceiling compression (71% at `impact=5`), 21/31 hand-authored `downstreamGain` values disagree with actual graph out-degree, and non-compensatory sorting allows low-uncertainty/high-burden items to beat 1-click disconfirming items.
3. **H-REJECT-3 (Single-Select `workloadClass` + Mandatory `architectureId` Gate — `v0`):** Rejected because `architectureId` had `VOI=0` (100% false applicability on every packet) and single-select `workloadClass` caused `0.50–0.62` decision recall on hybrids (`P14`–`P16`).
4. **H-REJECT-4 (Unconditional `dependsOn` + Hard Deadlock on `unknown`/`declined` — `v0`/`v1`):** Rejected because `v1` suffered recall drop on `P22` (`0.50`) when `alert.placement = unknown` deadlocked `alert.recipient`, and silently stalled `P20` on `403 denied` without emitting a remediation path.
5. **H-REJECT-5 (Prefilling Business Commitments in Interactive Forms — `v0`/`v1`):** Rejected on combined primary evidence (Krosnick, 1991; Johnson & Goldstein, 2003) and raw repo evidence (`modelspec.md` `S_006`), causing 153 anchoring hazards in `v1` $\rightarrow$ 0 in `v2`–`v5`.
6. **H-REJECT-6 (Tagging `managed_ai` with `protocol_envelope_errors` — `v1`–`v3`):** Rejected after Round-3 per-packet trace audit revealed semantic overlap with `Q_AI_FAILURE_POLICY`, inflating `P13`/`P14` by +1 redundant question.
7. **H-REJECT-7 (Over-Coupling `requires=["workload.criticalOutcome"]` on Independent Axes — `v1`–`v4`):** Rejected after Round-4 measured `R1-GainShare = 29.9%` due to Round-1 serialization; splitting true hard prerequisites (`requires`) from soft ordering priors (`soft_depends`) nearly doubled Round-1 Gain Share to **57.2%** and reduced `MeanRounds` by a full turn (`4.00 -> 3.04`) with zero recall or FAR regression.

**Stopping reason for the autoresearch loop:** At Iteration 5 (`v5`), all 24 adversarial packets achieved **1.000 loss-weighted recall**, **0.000 false applicability**, **0 ambiguity/anchoring hazards**, **100% single-round compliance** on `P07` (1 Q), `P18` (Eval 3, 3 Qs), and `P23` (3 Qs), and **100% kill rate** on the 12-test mutation/migration suite. Further parameter tweaking on this 24-packet corpus would risk **regressional overfitting** (Manheim & Garrabrant, 2018); further tuning MUST wait for the blind holdout and prospective shadow evaluation (§7.5).

### 7.4 12-Test Mutation, Migration & Extensibility Verification Results

| Test ID | Target Tested | Result | Observed Evidence |
|---|---|---|---|
| `M00` | Clean `v5` catalog self-check | **PASS** | `errors=[]`, `warnings=[]` |
| `M01` | Real `ahm-model-demo:graph.json` migration (31 qs, 97 nodes) | **PASS** | All 31/31 questions migrated cleanly (`errors=[]`); static linter caught legacy ceiling inflation (`>65%` at max loss) |
| `M02` | Real `.arm_blob/request_for_answers.json` (17 flat qs) | **PASS** | Compressed to **9** total questions (**3** in Round 1) on Hybrid C (`P16`), **-47%** reduction, 0% FAR |
| `M03` | Add brand-new 13th workload class (`realtime_iot_telemetry` + `edge_offline_buffering`) with **0 engine edits** | **PASS** | Evaluated on `P25` (IoT + Managed AI hybrid): `errors=[]`, Recall `1.00`, FAR `0.00`, 10 Qs, `0.213 ms` |
| `M04` | Injected dependency cycle (`alert.placement -> alert.states -> alert.placement`) | **KILLED** | Caught `DEPENDENCY_CYCLE` statically |
| `M05` | Injected dangling `when` key (`nonexistent.key`) | **KILLED** | Caught `DANGLING_WHEN_DK` statically |
| `M06` | Duplicate `decisionKey` with mismatched widget (`single_select` vs `number`) | **KILLED** | Caught `MISMATCHED_WIDGET_DOMAIN` statically |
| `M07` | Invalid bounds (`min=60 > max=10`) & `proposed` outside `options` | **KILLED** | Caught `INVALID_BOUNDS` & `PROPOSED_OUTSIDE_OPTIONS` |
| `M08` | `response: {state: "answered"}` with `value: null` | **KILLED** | Caught `ANSWERED_WITHOUT_VALUE` (closes `07-repo-integration.md` hole) |
| `M09` | HTTP 403 `denied` evidence coerced to `absent` | **KILLED** | Caught `DENIED_COERCED_TO_ABSENT` |
| `M10` | All-max loss ceiling inflation (`>65%` at $L=8$) | **KILLED** | Linter emitted `CEILING_INFLATION` warning |
| `M11` | Evidence timestamp past source `ttl_minutes` | **KILLED** | Validator emitted `STALE_EVIDENCE` |
| `M12` | Scale stress: 200-question catalog, 10-flow hybrid | **PASS** | `2.835 ms` (`< 5 ms` budget), bounded Round 1 ($\le 3$ Qs), 13 total Qs |

### 7.5 Frozen Holdout & Prospective Shadow Test Protocol (Independent Evaluators)

Simulation against a self-authored corpus proves internal coherence, **not** external validity. Before production rollout, execute a two-phase independent evaluation:

1. **Phase A — Frozen Blind Holdout Corpus ($\ge 30$ Real Workloads, Zero Overlap with `P01`–`P25`):**
   - Authored independently by SRE/cloud architects who did **not** build the pack catalog, stratified across real anonymized Azure repos/templates (at least 2 unseen packets per archetype + 6 complex hybrids + 4 partial-RBAC/broken-telemetry incidents).
   - Evaluators define ground-truth decision checklists and unacceptable failure modes *before* running `v0` vs. `v5` blind.
   - Statistical tests: **paired Wilcoxon signed-rank test** on question count and burden; **McNemar's test** on per-case zero-defect MVHM completion and false-applicability incidents.
2. **Phase B — Prospective Shadow-Mode Trial in `ahm-model-demo` / `healthmodel-plan` ($\ge 50$ Real Planning Sessions, 4–6 Weeks):**
   - Run `v5` in dark/shadow mode alongside the incumbent planner on real sessions (`abstractopedia.org/mechanisms/shadow_mode_trial/`): log what `v5` *would* have asked, pruned, assumed, and stopped on, without altering user-facing actions.
   - Independent reviewers score anonymized paired transcripts on (a) whether `v5` missed any material decision the user actually raised later, (b) whether `v5` eliminated redundant/inapplicable prompts, and (c) rubber-stamp / `unknown` / drop-off rates.
3. **Pre-Registered Evidence Thresholds for Adoption (ALL Must Pass):**
   - **Non-inferiority on Decision Recall:** Loss-weighted recall $\ge 0.95$ overall and $\ge 0.98$ on $L = 8$ catastrophic decisions (zero silent `Unknown` or empty-receiver regressions).
   - **Superiority on Efficiency & Precision:** $\ge 30\%$ reduction in median questions asked on multi-flow/hybrid workloads ($p < 0.05$, one-sided paired Wilcoxon) AND False Applicability Rate $\le 0.03$.
   - **Satisficing Reduction:** Bulk-rubber-stamp rate (e.g., accepting all defaults verbatim without inspection) reduced by $\ge 25\%$ relative to incumbent, with zero unauthorized commitment promotions.
   - **Continuous Post-Launch Drift Guard:** Retain 10% shadow audit sampling after launch; auto-flag if user override rate on any safe assumption exceeds 25% over a rolling 30-session window (indicating an assumption should be promoted to a user question).

---

## 8. Core Dimension 6: Implementation Boundary, Non-Goals, Counterexamples & Concrete Recommendation

### 8.1 Implementation Boundary & Known Non-Goals

| Owned by Question System (`v5` Pack + Pure Engine) | Owned by Existing Repo Surfaces (`ahm-model-demo` / `healthmodel-skills`) | Explicit Known Non-Goals |
|---|---|---|
| Pack schema `3.0.0`, safe predicate AST, static validator, `computeFrontier`, `explainDecision`, `projectRequestForAnswers` | Azure Reader/ARG/Metric probing (`healthmodels.py`, `builder_signals.py`), Task submission (`task_runner.py`), `responses.jsonl` storage (`sessions_store.py`), Bicep/ARM deployment (`builder_apply.py`), UI rendering (`PlanDiagram`, `Builder.tsx`) | Auto-mutating Azure resources; auto-accepting business commitments; online ML weight tuning from UI ratings; RDF/OWL inference; discovering uninstrumented runtime traffic without telemetry; replacing live 24h signal verification |

### 8.2 Key Counterexamples & Evidence Limits

1. **Counterexample A — Over-Automating Prefills on Commitments:** Even with a 1-click override, pre-selecting `proposed: 99.9` or `proposed: ["unhealthy"]` in interactive widgets induces status-quo bias (Johnson & Goldstein, 2003; verified live in `modelspec.md` `S_006`).
2. **Counterexample B — Treating `WorstOf` + `ignoreUnknown: false` as Missing-Data Escalation:** `Microsoft.CloudHealth` evaluates `Unknown` as lowest severity under `WorstOf`, so `ignoreUnknown: false` has **zero observable effect** (`03-signal-selection.md`, `06-alert-rollup.md`); missing-evidence escalation requires `MinHealthy`/`MaxNotHealthy` or a zero-safe/heartbeat signal.
3. **Counterexample C — Static `architectureId` Gate:** Forcing users to choose `SPA` vs `MVC` or `REST` vs `gRPC` when no downstream decision changes imposes pure burden (`VOI = 0`). Ask architecture flavor **only** when it flips a real signal/topology predicate (e.g., `stdio` vs `Streamable HTTP` for MCP, or `GraphQL/gRPC` vs `REST` for HTTP-200 envelope errors).
4. **Counterexample D — Naive Top-$k$ Batching:** Without intra-round diversity discounting, `ready.slice(0, 3)` packs all 3 slots with correlated questions from one flow/cluster (Kirsch et al., 2019).
5. **Unresolved Boundaries (Honest Evidence Limits):**
   - *Real human cognitive burden variance:* Widget-derived $B(q)$ approximates response effort, but domain-specific lookup cost ("finding who owns the legacy on-call rotation") varies heavily across organizations and cannot be predicted purely from widget type.
   - *Threshold calibration of $\tau_{\text{stop}} = 1.60$ and diversity factors $(\gamma_c, \gamma_d) = (0.45, 0.75)$:* Verified on the 24-packet simulation corpus, not yet validated against live human completion curves in Phase B shadow testing.
   - *`Microsoft.CloudHealth` runtime edge cases:* Exact `Unknown` denominator behavior in Health Objectives and exact alert-flapping / `Unhealthy -> Degraded` notification transitions remain undocumented in reviewed Learn specs (`06-alert-rollup.md`) and require live API validation.

### 8.3 Strongest Remaining Counterexample

> **Strongest Remaining Counterexample — Non-Decomposable Coupled Semantic Interactions & Latent Organizational Utility Drift under Noisy User Answers:**  
> Suppose an enterprise hybrid workload has **two resources whose failure semantics interact nonlinearly** (e.g., a Front Door cache *plus* a regional Redis session store *plus* an active-passive SQL failover group where *either* losing Redis degrades checkout **only** when Front Door caching is off, **or** losing Redis causes total auth outage during regional failover because session keys are not geo-replicated). Furthermore, suppose the user answering Round 1 gives a **partially wrong or noisy answer** (*"I think Redis is just a cache"*, when in fact a legacy microservice depends on it for distributed locks — with no Application Insights telemetry to trigger a Reader contradiction!).  
> **Why `v5` cannot fully defeat this case:**
> 1. `v5`'s 2-hop graph lookahead ($G_2$) and additive coarse loss $L(d)$ do not evaluate full $2^n$ joint failure-mode truth tables across arbitrary multi-resource interactions — doing so re-enters $NP^{PP}$-hard graphical-model VOI (Krause & Guestrin, 2009).
> 2. When telemetry is absent (`E_WORKSPACE_QUERY` has no dependency traces for the legacy lock caller) AND the user supplies a confident-but-incorrect answer, **no** purely closed-world elicitation algorithm can detect the silent false premise — minimax regret with hard constraints is famously brittle to noisy/incorrect user responses (Boutilier et al., 2006).  
> **Mitigation boundary:** `v5` minimizes blast radius by (a) always generating explicit failure-walkthrough scenarios in `plan.md` (*"If Redis fails, Checkout turns Degraded, NOT Unhealthy — verify this matches reality"*), (b) tagging unverified dependency claims as `live_verified: false` until `healthmodel-build` probes real traffic, and (c) supporting low-friction post-incident revision via append-only superseding assertions rather than claiming single-pass perfection.

---

## 9. Concrete Implementable Recommendation & Mechanical Verification Plan

### 9.1 Implementable Recommendation (Ordered Execution Plan)

1. **Adopt Pack Schema `3.0.0` (JSON Schema Draft 2020-12)** containing the fixed 11-concept linguistic meta-layer and the 14-operator non-Turing-complete predicate AST. Keep `request_for_answers.schema.json` (`1.0.0`) as the unchanged external form contract, adding a shared pure cross-field validator (`response_fit.py` / `responseFit.ts`).
2. **Replace single-select `workloadClass` + dead-end `architectureId`** in `ahm-model-demo:src/web/ui/src/questionGraph/` with multi-select workload preset chips expanding to orthogonal **Traits** (supporting all 12 archetypes + arbitrary hybrids), asking architecture-flavor refinements **only** when a downstream predicate depends on them.
3. **Ship the `v5` pure-function Adaptive Frontier Engine** in both TypeScript (`src/web/ui/src/questionGraph/model.ts`) and Python (`src/web/app/question_frontier.py` + `healthmodel-skills` reference validator), implementing: (a) `requires` vs. `when` vs. `soft_depends`, (b) dynamic 2-hop graph gain $G_2(q)$, (c) coarse geometric loss $L \in \{1,2,4,8\}$, (d) BatchBALD intra-round diversity discounting, (e) scope-first `policy.flowVariance`, (f) `fallbackOnUnknown` + `denied` remediation + `conflict` gates, (g) unselected hints on commitments, and (h) MVHM + $\tau_{\text{stop}}$ stopping.
4. **Persist append-only bitemporal assertions** in per-task `responses.jsonl` (never `applies.jsonl`), keyed by `(decisionKey, scopeFingerprint, goalHash)` with explicit `observed_at`, `recorded_at`, `freshness_ttl_minutes`, and `authorization_flags`.
5. **Migrate the existing 31 questions in `graph.json`** into modular packs (`core.pack.json`, `web-api.pack.json`, `mcp.pack.json`, `async-data-batch.pack.json`, `managed-ai.pack.json`, `resilience.pack.json`) and remove hand-rolled schema checks in `data.ts` in favor of schema + AST/DAG validation.

### 9.2 Mechanical Verification Plan (CI Gates Before Merge & Rollout)

| Gate | Exact Command / Automated Check | Pass Criterion |
|---|---|---|
| **G1: Schema & Cross-Field Validity** | Validate all `*.pack.json` against `question-pack.schema.json` (2020-12) and all projected outputs against `request_for_answers.schema.json` (`1.0.0`) + cross-field `response_fit` unit tests (`unittest subTest` & Vitest `it.each`) | 0 errors; kills `M06`, `M07`, `M08` |
| **G2: Static Graph & Predicate Invariants** | Run pack static analyzer: acyclic `requires` DAG, 0 dangling `when`/`requires`/`soft_depends` refs, 0 dead-end UI inputs (`VOI=0`), ceiling-inflation lint ($\le 65\%$ at $L=8$), `denied != absent` epistemic check | 0 errors, 0 unwaived lint warnings; kills `M04`, `M05`, `M09`, `M10`, `M11` |
| **G3: Contract & Dual-Runtime Parity** | Extend `ahm-model-demo:tests/test_model_diff.py:102-107` byte-parity checks + run identical golden fixtures through both TypeScript and Python `computeFrontier` implementations | 100% bit-identical `activeRound`, `blocked`, `suppressed`, `pruned`, `stopReason` across TS & Python |
| **G4: 24-Packet Adversarial + Extensibility Regression** | Run `P01`–`P24` + `P25` (13th-class pack drop-in) + `M12` (200-question 10-flow scale test) in CI | Recall $= 1.00$, FAR $= 0.00$, Ambiguity $= 0$, R1 Gain Share $\ge 50\%$, latency $< 5\text{ ms}$ |
| **G5: Existing Repo Suites** | Run `.venv-health-ui/bin/python -m unittest discover -s tests`, `npm --prefix src/web/ui run typecheck`, `npm --prefix src/web/ui test`, `uv run --project src/agent python -m unittest discover -s src/agent/tests` | 100% pass, zero regressions |
| **G6: Independent Holdout & Shadow Gate** | Execute §7.5 Phase A ($\ge 30$ blind packets) and Phase B ($\ge 50$ shadow sessions) by independent evaluators | All §7.5 pre-registered thresholds met before switching default production planner |

---

## 10. Primary Sources & Repository Citations

### Peer-Reviewed Literature & Technical Specifications
1. **Atkinson, C. & Kühne, T. (2003).** *Model-Driven Development: A Metamodeling Foundation.* IEEE Software, 20(5), 36–41. `https://ieeexplore.ieee.org/document/1231149`
2. **Beatty, P. & Herrmann, D. (2002).** *To Answer or Not to Answer: Decision Processes Related to Survey Item Nonresponse.* In Groves et al. (Eds.), *Survey Nonresponse*, Wiley, pp. 71–85.
3. **Boutilier, C., Patrascu, R., Poupart, P. & Schuurmans, D. (2006).** *Constraint-Based Optimization and Utility Elicitation Using the Minimax Decision Criterion.* Artificial Intelligence, 170(8–9), 686–713. `https://www.sciencedirect.com/science/article/pii/S0004370206000245`
4. **Boutilier, C., Regan, K. & Viappiani, P. (2010).** *Simultaneous Elicitation of Preference Features and Utility.* Proceedings of AAAI 2010. `https://ojs.aaai.org/index.php/AAAI/article/view/7754`
5. **Braziunas, D. & Boutilier, C. (2007).** *Minimax Regret Based Elicitation of Generalized Additive Utilities.* Proceedings of UAI 2007. `https://www.cs.utoronto.ca/~cebly/Papers/BraziunasBoutilier_uai07.pdf`
6. **Chen, Y., Javdani, S., Karbasi, A., Bagnell, J. A., Srinivasa, S. S. & Krause, A. (2015).** *Submodular Surrogates for Value of Information.* Proceedings of AAAI 2015, pp. 3511–3518. DOI: `10.1609/aaai.v29i1.9694`
7. **Dawes, R. M. (1979).** *The Robust Beauty of Improper Linear Models in Decision Making.* American Psychologist, 34(7), 571–582. `https://web.stanford.edu/~knutson/nfc/dawes79.pdf`
8. **Galesic, M. & Bosnjak, M. (2009).** *Effects of Questionnaire Length on Participation and Indicators of Response Quality in a Web Survey.* Public Opinion Quarterly, 73(2), 349–360. `https://www.jstor.org/stable/pdf/25548084`
9. **Golovin, D. & Krause, A. (2011).** *Adaptive Submodularity: Theory and Applications in Active Learning and Stochastic Optimization.* JAIR, 42, 427–486. `https://ocs.aaai.org/Papers/JAIR/Vol42/JAIR4212.pdf`
10. **Google Common Expression Language (CEL) Specification.** `https://github.com/google/cel-spec/blob/master/doc/intro.md`
11. **Google SRE Workbook, Ch. 2: Implementing SLOs** (Thurgood, S., Ferguson, D., Hidalgo, A. & Beyer, B., Table 2-1 SLI Menu). `https://sre.google/workbook/implementing-slos/`
12. **Heckerman, D., Breese, J. S. & Rommelse, K. (1995).** *Decision-Theoretic Troubleshooting.* Communications of the ACM, 38(3), 49–57. `https://www.microsoft.com/en-us/research/wp-content/uploads/1999/01/Decision-Theoretic-Troubleshooting.pdf`
13. **Howard, R. A. (1966).** *Information Value Theory.* IEEE Transactions on Systems Science and Cybernetics, 2(1), 22–26. DOI: `10.1109/tssc.1966.300074`
14. **Jensen, C. S. & Snodgrass, R. T. (1996).** *Semantics of Time-Varying Information.* Information Systems, 21(4), 311–352. `https://www.sciencedirect.com/science/article/pii/0306437996000178`
15. **Johnson, E. J. & Goldstein, D. (2003).** *Do Defaults Save Lives?* Science, 302(5649), 1338–1339. DOI: `10.1126/science.1091721`
16. **JSON Schema Draft 2020-12 Specification.** `https://json-schema.org/draft/2020-12/release-notes`
17. **Kang, K. C., Cohen, S. G., Hess, J. A., Novak, W. E. & Peterson, A. S. (1990).** *Feature-Oriented Domain Analysis (FODA) Feasibility Study.* CMU/SEI-90-TR-21. `https://www.sei.cmu.edu/library/feature-oriented-domain-analysis-foda-feasibility-study/`
18. **Kirsch, A., van Amersfoort, J. & Gal, Y. (2019).** *BatchBALD: Efficient and Diverse Batch Acquisition for Deep Bayesian Active Learning.* NeurIPS 2019. `https://ar5iv.labs.arxiv.org/html/1906.08158`
19. **Knublauch, H. & Kontokostas, D. (2017).** *Shapes Constraint Language (SHACL).* W3C Recommendation. `https://www.w3.org/TR/shacl/`
20. **Krause, A. & Guestrin, C. (2009).** *Optimal Value of Information in Graphical Models.* JAIR, 35, 551–591. `https://www.jair.org/index.php/jair/article/download/10616/25391/19739`
21. **Krosnick, J. A. (1991).** *Response Strategies for Coping with the Cognitive Demands of Attitude Measures in Surveys.* Applied Cognitive Psychology, 5(3), 213–236.
22. **LinkML Modeling Language Overview.** `https://linkml.io/linkml/intro/overview.html`
23. **Manheim, D. & Garrabrant, S. (2018).** *Categorizing Variants of Goodhart's Law.* `https://arxiv.org/abs/1803.04585v4`
24. **Microsoft Azure Well-Architected Framework: Health Modeling for Workloads** (`ms.date: 2026-11-09`). `https://learn.microsoft.com/en-us/azure/well-architected/design-guides/health-modeling`
25. **Model Context Protocol (MCP) Specification (`2025-03-26`) — Transports & Tools.** `https://modelcontextprotocol.io/specification/2025-03-26/basic/transports`, `https://modelcontextprotocol.io/specification/2025-03-26/server/tools`
26. **Moreau, L. & Missier, P. (Eds.) (2013).** *PROV-DM: The PROV Data Model.* W3C Recommendation. `https://www.w3.org/TR/prov-dm/`
27. **van der Linden, W. J. & Glas, C. A. W. (Eds.) (2010).** *Elements of Adaptive Testing.* Springer (incl. Chang & Ying, 2008; Swanson & Stocking, 1993). DOI: `10.1007/978-0-387-85461-8`

### Raw Repository Citations
- `ahm-model-demo:src/web/ui/src/questionGraph/types.ts:1-145`
- `ahm-model-demo:src/web/ui/src/questionGraph/model.ts:15-224`
- `ahm-model-demo:src/web/ui/src/questionGraph/data.ts:1-260`
- `ahm-model-demo:src/web/ui/src/questionGraph/QuestionGraphApp.tsx:160-320`
- `ahm-model-demo:src/web/ui/src/questionGraph/graph.json:704-2840`
- `ahm-model-demo:src/web/ui/src/questionGraph/model.test.ts:140-315`
- `ahm-model-demo:src/web/ui/src/questionGraph/ratings.ts:1-38`
- `ahm-model-demo:src/web/app/builder_signals.py:13-119`
- `ahm-model-demo:src/web/app/builder_design.py:11-220`
- `ahm-model-demo:src/web/app/healthmodels.py:150-171`
- `ahm-model-demo:src/web/app/contracts/task-result.schema.json:1-200`
- `ahm-model-demo:src/web/app/contracts/builder_rules.py:11-126`
- `ahm-model-demo:docs/healthmodel/modelspec.md:616-695`
- `ahm-model-demo:infra/modules/health-model-entities.bicep:1-160`
- `ahm-model-demo:docs/research/question-graph/00-summary.md` through `08-graph-experience.md` (prior baseline lenses only; no 09–18 reports read)
- `healthmodel-skills:.arm_blob/request_for_answers.json:1-190`
- `healthmodel-skills:docs/healthmodel/modelspec.md:1-145`
- `healthmodel-skills:docs/healthmodel/request_for_answers.json:1-25`
- `healthmodel-skills:evals/evals.json:1-140`
- `healthmodel-skills:results/2026-11-13T124712.055/gpt-6.1-sol.json:1-160`
- `healthmodel-skills:results/2026-11-13T130258.062/gpt-6.1-sol.json:95-125`
- `healthmodel-skills:skills/healthmodel-plan/SKILL.md:70-177`
- `healthmodel-skills:skills/healthmodel-plan/references/question-graph.md:1-125`
- `healthmodel-skills:skills/healthmodel-plan/templates/request_for_answers.schema.json:1-261`
- `healthmodel-skills:skills/healthmodel-plan/templates/question_graph.schema.json:1-220`