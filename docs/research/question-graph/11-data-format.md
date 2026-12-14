# 11 — Data format, lifecycle and evaluation for a generic health-model planning question system

**Evidence cutoff:** 2026-11-30 21:16 (local). **Lens:** data format, lifecycle, evaluation. **Scope:** the full question (metamodel, minimal questioning, queryability, extensibility, provenance, completeness, evaluation, boundary, non-goals).
**Independence:** No claim rests on agreement among agents or other reports. Before the "raw material only" instruction I had read prior reports 00, 01, 05, 06 and 07. I treated them as non-evidence and re-derived or dropped every claim. They may have shaped my first design (M1). I did not read 02, 03, 04, 08 or 09–18.
**Method and tools:**
- Real `model.ts` and `data.ts` were run in memory (Node v26.13.1, `stripTypeScriptTypes`).
- Python `jsonschema` 4.26.0 (the agent venv) ran the schema probes.
- Primary specifications were fetched over the web.
- No file was written, no code changed, and no Azure call was made.

**Labels:** **[R]** raw observation (file, command). **[P]** primary source, verified text. **[S]** simulated on my development corpus (labels authored by me). **[I]** inference. **[U]** unresolved or not executed.

## 0. Bottom line

1. **Format.** Source of truth is JSON in three layers. (a) A closed kernel of about 8 vocabularies whose semantics the engine executes. (b) Open JSON *packs* of decision definitions (classes, flavors, outcomes, scenario candidates, decision types). (c) A per-case append-only JSONL *ledger* of instance events with provenance. Questions, `request_for_answers.json`, plan rows and any SQLite or JSON-LD view are derived projections.
2. **Meta-layer:** needed, but thin and closed. It holds the closed vocabularies plus about 12 invariants, with no ontology and no reasoner. Evidence: three drifting provenance vocabularies, two hand-synced schema copies, and three semantically equivalent decisions under different keys.
3. **Minimal questioning.** Resolve in this order: prior, code, inventory/Reader, measurement, visible assumption, user. An unavailable channel advances the ladder and never blocks. Instance decisions per (decision, subject). Factor across subjects only when the uniformity prior exceeds 1/N. Rank by value-per-burden including downstream unlock. Ask at most 3 per round. Stop by closure over the needed set, never by myopic value cutoff.
4. **Final design M3** reached 0 silent-miss cost on the 26-packet development corpus. Four packets still show known avoidable questions (section 5.3). The fixes are specified (M4) but unverified.
5. **Adoption needs more than this report can give:** a frozen, independently labeled holdout of at least 60 packets with 0 material defects (one-sided 95% bound 4.9%), the mutation suite, a query-cost benchmark, and a shadow run (section 8).

## 1. Evidence ledger (what the raw material was, and that it moved)

| Artifact | Observed state |
|---|---|
| `ahm:src/web/ui/src/questionGraph/graph.json` | First read: 97 nodes, 142 edges, 31 questions. Later: 100/145/34 (added `Q_DEPENDENCY_TOPOLOGY`, `Q_SQL_RESOURCE`, `Q_SQL_VISIBILITY`). Hashes seen: sha256 `ecdfb9dc4fa132a7`, then `97cc8470cfa7effb`. **`schema_version` stayed "2.0.0" through every content edit.** Untracked in git. Simulation and the final checks used `97cc8470cfa7effb`. [R] |
| `hms:skills/healthmodel-plan/templates/question_graph.schema.json` | First read: `$id …:1.0.0`, `const "1.0.0"`, 5 relations, no `workloadClasses`. At 21:16: `$id …:2.0.0`, `const "2.0.0"`, 6 relations incl. `suggests`. The hand-synced copy lagged the demo by a major version until edited mid-session. [R] |
| `ahm …/model.ts` | Changed under me: a `graph.nodes.some` pattern I had seen no longer matches. I make no complexity claim about it. [R] |

Implication [I]: content has no content version, and every schema copy is maintained by hand.

## 2. Observed facts (raw material)

**Target contract**
- **O1.** `hms:…/templates/request_for_answers.schema.json` is draft-07 and closed (`additionalProperties:false` at :7 and :20). It pins `schema_version` const "1.0.0" (:10) and the id pattern `^Q_[A-Z0-9_]+$` (:26). The optional `response` (:45) has no type on `value`. Probes with `jsonschema` Draft7 returned **0 errors for all 5 invalid-by-intent instances**: answered without value; boolean widget with text value; `single_select.proposed` not in options; number with min>max; two questions with the same id. [R]
- **O2.** The same product family uses two JSON Schema dialects: draft-07 (hms request and graph schemas) and 2020-12 (`ahm:…/contracts/task-result.schema.json`, `$schema`). `AGENTS.md:44` keeps two copies of that schema byte-identical by convention. [R]

**Demo graph and parser**
- **O3.** `data.ts` is a hand-written closed validator. `KINDS` is enumerated (:16), `hasOnlyKeys` guards every object (:46), `node()` is at :173, `hasQuestionDependencyCycle` at :295, and `graph()` at :313 with the literal `schema_version !== "2.0.0"` (:316). Any new key, kind or relation needs code edits. [R]
- **O4.** 34 questions have 34 static `decisionKey`s. Node ids are mnemonic. Edge ids are slugs, not endpoint-derived. `question.id` duplicates the node id. `gap_refs` point outside the graph (for example `G_CRITICAL_ROUTE`). Of the evidence refs, 6 carry a label and 0 carry a URL. [R]
- **O5.** The parser's cross-reference checks (id uniqueness, endpoints, cycles) are code, not schema.
  - **Evidence-prerequisite hazard, first snapshot.** `Q_CRITICAL_ROUTE` depended on `E_RESOURCE_INVENTORY`. With evidence `denied`, `unsupported` or `unknown`, the real `questionPlan` left it blocked and kept its dependents blocked; with `absent` it became ready. [R]
  - **Current snapshot.** That dependency is gone. Evidence prerequisites remain on `Q_REGIONS` (inventory) and `Q_EXISTING_RULE` (alert inventory). The class of defect persists for those two. [R]
- **O6.** `model.ts:253` merges only questions with equal `decisionKey`. The graph holds three equivalent pairs under different keys (my reading): `work.completion`[text] vs `async.completionPoint`[single_select]; `continuity.result` vs `workload.criticalResult`; `batch.idleSemantics` vs `workload.idleSemantics`. [R]
- **O7.** Outcome reachability (34-question snapshot):
  - `O_WEBSITE_AVAILABLE` (titled "Alert when the workload is unavailable") reaches 12 questions, including all alert and objective questions.
  - `O_FINISH_JOBS` reaches 1; `O_REGIONAL_CONTINUITY` reaches 2.
  - 14 of 34 questions are reachable from exactly one root. [R]

**Real sessions (hybrid demo workload)**
- **O8.** `hms:.arm_blob/arm_blob.json` has 834 records. 701 (84%) are Log Analytics `workspaces/tables`, and 818 carry `dependsOn`. The ARM `dependsOn` list is deployment-order noise, not flow evidence. [R]
- **O9.** The v1 request had 17 questions for 2 flows. 14 are per-flow instances of 7 templates (objective, degraded, unhealthy, alert, states, severity, action group). Two flows asked separate action-group questions that share gap `G_ALERT_DESTINATIONS` (`.arm_blob/modelspec.md:121,130`). The v2 plan (`docs/healthmodel/modelspec.md`) had 11 question IDs plus 1 flow-selection form for 3 flows. It factored alert scope and severity across flows and merged the two thresholds into one question per flow. IDs differed between v1 and v2 within about 30 minutes (`Q_HOME_*` vs `Q_WEB_*`, `F_HOME` vs `E_WEB`). [R]
- **O10.** `S_006` (:167) records a bulk acceptance of 10 decisions under one timestamp ("take all proposals as the user supplied answers"). `S_007` (:174) records HTTP 403 on both inventory and model list. Six gaps are then marked "blocked by G_AZURE_ACCESS" (:248). The rows carry separate "Input/decision date/time" and "Recorded at" columns and the text "Original time unavailable". [R]
- **O11.** Three provenance vocabularies exist with no mapping:
  - graph `sourceClass` {inventory, reader, user, assumption, research} plus `resolutionChannel` and `confidence`;
  - modelspec "Evidence class" {user-stated fact, source fact, observed result, proposal/inference, user confirmation} (`templates/modelspec.md:129`);
  - builder `decisions[].basis` {inventory, measurement, assumption, userInput} (`task-result.schema.json`). [R]

**Persistence and artifact**
- **O12.** `ADR 0005:3` stores sessions as JSON blobs plus an append blob per timeline, rejects PostgreSQL ("a database server for a few documents is the slowest and most expensive resource") and states "The cost is no queries". `sessions_store.py:259-269` appends with `append_block` and a `create_append_blob(IfMissing)` fallback, with no append-position or max-size condition. `_lines` (:271) reads the whole blob. [R]
- **O13.** ARM reference `Microsoft.CloudHealth/healthmodels/entities@2026-11-01` (the artifact's decision variables and domains):
  - `impact` ∈ {Limited, Standard, Suppressed}.
  - `healthObjective` is `int` 0–100.
  - `alerts.{degraded,unhealthy}.{actionGroupIds, description, severity Sev0–Sev4 required}`.
  - `aggregationType` ∈ {BestOf, MaxNotHealthy, MinHealthy, WorstOf}; `unit` ∈ {Absolute, Percentage}.
  - Signal `evaluationRules.{degradedRule,unhealthyRule}.{operator, sensitivity, threshold}`.
  - The demo's real model Bicep has 27 `impact:`, 26 `degradedRule`, 30 `unhealthyRule`, 5 `healthObjective`, 1 `alerts:` block. The decisions that need the user are few; the technical fields are many.
  - The 99.9% accepted in the v2 session versus an `int` field is an unverified encoding gap (U9). [R]
- **O14.** `hms:evals/evals.json` has 6 evals (4 planning), graded by an LLM against free-text assertions. Eval 3 (`plan-no-info`, :51/:58) expects exactly three questions in one round and no files. The recorded run passed 2/5 ("Reported missing context instead of asking the three required questions"). `EVAL.md` says work in progress. There is no frozen holdout. [R]

## 3. Primary-source findings by candidate format

| Option | Verified evidence | Verdict |
|---|---|---|
| **Plain JSON + JSON Schema 2020-12** | Core: "JSON Schema is a JSON media type for defining the structure of JSON data"; "Unknown keywords SHOULD be treated as annotations". Validation §6.4.3: `uniqueItems` holds "if all of its elements are unique"; neither normative document contains the word "integrity". `format` custom attributes: "SHALL NOT expect a peer implementation to support" (§7.2.3). RFC 8259 §4: names SHOULD be unique and receivers behave unpredictably otherwise. RFC 7493: MUST NOT duplicate names; numbers limited to IEEE 754 double. RFC 8785 (informational): canonical form for hashing. **Probes [R]:** `{"requird":["a"]}` produced 0 errors (typo ignored). On the real hms graph schema, duplicate node id, dangling edge, dangling `dependsOn`, `question.id`≠node id and self-dependency all produced 0 errors. An extension field and `schema_version` 1.1.0 each produced 1 error. | **Adopt as the structural layer only.** Pair it with relational lints and an I-JSON ingest rule (reject duplicate keys). |
| **JSON-LD 1.1** (Rec 16 Jul 2020; Framing Rec 16 Jul 2020) | §4.1.11 Protected Term Definitions; §12: retrieving external contexts "can expose the operation of a JSON-LD processor". | **Not source of truth.** Keep keys and ids JSON-LD-compatible by construction and offer an optional `@context` export. Kernel terms play the role of `@protected` terms. |
| **RDF / OWL 2 / SHACL / SPARQL / PROV-O** | RDF 1.1: a graph is a set of triples. RDFC-1.0 (Rec 21 May 2024) notes isomorphism hardness and dataset poisoning. OWL 2 follows the open-world assumption. Its syntax spec shows no unique-name assumption entailing `SameIndividual(a:Meg a:Megan)` from a functional property. SKOS says `owl:sameAs` is "typically inappropriate" across schemes because "the formal consequences … could be undesirable". SHACL (Rec 20 Jul 2017) validates data graphs against shapes, including SPARQL-based constraints. SPARQL 1.1 §9 property paths give transitive closure. PROV-O (Rec 30 Apr 2013) has `wasAttributedTo`, `wasGeneratedBy`, `used`, `wasInvalidatedBy`. | **Expressively superior for integrity, dedupe and provenance, but needs an ontology, shapes and a reasoner.** No packet needed inference, only explicit `alias` and `implies` declarations [S, weak]. Keep as export and as the interop escape hatch. |
| **Property graph (GQL, SQL/PGQ)** | gqlstandards.org: ISO/IEC 39075:2024 published 17 Apr 2024. PG-Schema (arXiv 2211.10962; ACM PACMMOD 2023): "schema support is limited both in existing systems and in the first version of the GQL Standard". ISO pages returned 403. The PostgreSQL 19.0 docs have no property-graph pages at three plausible URLs (404). | **Reject as storage.** There is no standard serialization, schema or validation for durable data. The demo's in-memory typed graph is the right shape but not a format. |
| **Graph-relational (SQLite, Postgres JSONB)** | SQLite: JSON built in since 3.38.0. JSONB is documented "so that it too can be stable and enduring, not so that applications can read or write individual bytes", so interchange should be text JSON. "unlimited number of simultaneous readers … only one writer". Foreign keys are off by default. Support planned through 2050 with a backward-compatible file format. Recursive CTEs should carry a `LIMIT`. Postgres `jsonb` drops key order and duplicate keys ("only the last value is kept"). | **SQLite is the best derived query projection** if measured need appears. It is not the source of truth for Blob-backed multi-writer sessions. Postgres is excluded by ADR 0005. |
| **Event / append-only** | Azure Event Sourcing pattern: events are never updated, compensating events undo; delivery is at-least-once so handlers must be idempotent; eventual consistency. CloudEvents 1.0.2: `source`+`id` unique; duplicates "MAY have the same `id`", consumers "MAY assume" identical source+id are duplicates; `dataschema`: "Incompatible changes … SHOULD be reflected by a different URI". Append Block supports `x-ms-blob-condition-appendpos` and `maxsize` (412 on mismatch). JSON Lines: one valid JSON value per line, UTF-8. | **Adopt for the instance layer only**, with idempotent event ids and conditional appends. The existing `_append` uses neither. |
| **Adaptive-questionnaire precedents** | FHIR R5 Questionnaire: `linkId`, `definition`, `enableWhen`/`enableBehavior`. QuestionnaireResponse `status` ∈ in-progress, completed, amended, entered-in-error, stopped, with `authored` and `author`. SDC Adaptive Forms: `POST [base]/Questionnaire/$next-question` carries answers so far and returns the next item. XForms 1.1: `relevant` ("unavailable … can be removed from submission") and `required` as declarative model-item properties. FHIR extensibility: an application SHALL recognize, reject, or render-only a present `modifierExtension`. Kubernetes: an unknown field "is pruned (removed) before being persisted". | **The shape has first-party precedent.** It separates definitions from responses and uses declarative applicability and a two-tier extension rule (ignorable `ext` vs must-understand). Unknown top-level keys are errors, not preserved. |
| **Adaptive-theory and evaluation** | Radner–Stiglitz: "a small amount of information has a negative marginal net value whenever the marginal cost … is strictly positive", so value cannot be concave. Golovin–Krause: greedy is competitive if the objective is adaptive submodular; v5 corrects a proof flaw in Theorem 13 (weaker guarantee under strong adaptive submodularity). Razniewski et al.: completeness needs partial closed-world semantics. Hanley & Lippman-Hand (JAMA 1983): 0/n events gives a 95% upper bound of about 3/n. NIST ACTS: failures are "triggered by interactions of only a few variables (1 to 6)". | **Closure-based stopping.** Myopic value cutoffs are unsafe. No optimality claim. Use binomial bounds for adoption. |

## 4. Ground truth, corpus, and the design under test

**Decision variables** (all anchored in the raw artifact fields of O13):
- 48 decision types. 31 raw graph questions anchor impact, uncertainty and burden to the project's own `priorityFactors`. The rest I rated by the same scale: scope/owner/access/class-specific decisions.
- A decision has an ownership policy: `must` (no safe default), `prefer` (visible default allowed) or `tech`. Uncertainty maps to default correctness pD = (5−unc)/5.

**Cost of missing a decision:** the raw `decisionImpact` (1–5). Failure classes: wrong-green, unrouted, noise, incomplete, unverifiable.

**Applicability:** closed predicates over class (per flow), flavor, flags (`latency`, `probe`, `regional`, …) and evidence access.

**Observable stop:** every needed instance is closed or explicitly flagged; resource-free case = exactly the scope questions (eval 3 expects three).

**Corpus:** 26 packets. R = derived from raw artifacts or public azd templates, 7 packets. S = synthetic adversarial, 19 packets.
- **Real/derived:** P01 (real demo: 403, ARM export, bulk-accept), P02/P03 (RAG chat, non-interactive), P04 (no information), P05 (goal change), P06 (SPA+API), P07 (MCP on Functions).
- **Synthetic, coverage:** MVC+Redis, SPA, 3-operation REST, middleware, capability, queue, ingestion, batch, managed AI, 5-flow hybrid, sparse, denied/partial, contradictory, changing-scope, resource-free, duplicate packs, new class (digital twin), overlap boundary, Reader-403-nothing-supplied.
- **Caveat [U]:** I authored all labels. The oracle and the engine share one catalog. The corpus is a development set, not evidence of accuracy.

**Engine configs** (simulation `M1`–`M3`; M0 is the real planner):
- **M1:** subject-instanced decisions; no evidence prerequisites; value-per-burden rank; λ=2.0 ask-gate; round size 3; one workload class per case; trust scenario candidates; last-write-wins; no alias merge; no factoring; no provenance for bulk acceptance.
- **M2:** adds factoring (uniformity prior > 1/N), flavor facet, class per flow, completeness-aware absence, alias merge, confirm-candidate question, flavor-conflict detection.
- **M3:** adds invalidation on scope change, unlock-inclusive value, accept-proposal provenance flag, data-only packs.

M0→M1 bundles a richer catalog, instancing and no evidence prerequisites. Its delta is mostly representability, not one isolated mechanism.

## 5. Autoresearch log

### 5.1 Pre-registered defect definition (harness subset implemented)
A packet is *defective* if any of: silent miss (needed decision not represented, or closed from observed/waived/stale/unflagged-accepted with a wrong value), false applicability (asked or exported but not needed), duplicate, unfactored question for a uniform key, or evidence deadlock.

### 5.2 Scores (26 packets; Q includes exported items for non-interactive packets)

| Config | Mean recall, 26 / 22 interactive* | Silent cost (packets) | FA (packets) | Dup (packets) | Unfactored | Q total | Burden Σ | Defective packets |
|---|---|---|---|---|---|---|---|---|
| **M0** real planner | 48.9% / 57.8% | 1074 (26) | 61 (25) | 13 (11) | n/a | 315 | 417 | 26/26 |
| **M1** | 86.6% / 95.9% | 159 (10) | 38 (11) | 2 (1) | 40 | 451 | 593 | 14/26 |
| **M2** | 87.0% / n.r. | 85 (4) | 7 (4) | 27 (5)† | 0 | 396 | 538 | 11/26 |
| **M3** | 89.7% / 98.8% | 0 (0) | 7 (4)‡ | 28 (6)† | 0 | 409 | 558 | 9/26 (≈4 genuine) |

- **Interactive-only means**, summed by hand from the printed per-packet rows. Interactive Q: M0 261, M1 360, M3 339, against oracle lower bound L=208 (Q/L: 1.25 / 1.73 / 1.63). M0's low Q/L comes with 57.8% recall.
- † Dup counts include failed-factoring probes (a factored question answered "differs" still covers the needs). That is a **harness defect**, not semantic duplication. Real wasted probes in M3: 10 questions (P08 1, P10 2, P17 3, P19 1, P21 1, P23 2).
- ‡ P21's FA=4 is, I infer, phase-1 checkout questions scored against the phase-2 need list (cross-phase accounting artifact; not itemized). P04/P20/P22 are genuine.
- Non-interactive packets (P02, P03, P05, P22) show low "recall" by construction: unanswered must-decisions are exported and flagged. Count them as flagged gaps, not misses.
- Wrong-but-visible assumptions: M1 2, M2 2, M3 4.
- M0 deadlock flags: P02, P03, P05 (blocked on unknown alert inventory).
- **Not recorded:** M2 per-packet rows; information-gain hit rate (computed, not captured); query cost. The 108 ms wall time for 104 runs is not a query benchmark.

### 5.3 Remaining known defects in M3 [S]
1. **P04 and P22 (resource-free).** `ownership.owner` is asked/exported after the scope answers, so Q=4 against the observed eval-3 expectation of 3.
2. **P20 (contradiction).** A decision whose applicability depends on the conflicted flavor facet is asked before the conflict is resolved (FA=1).
3. **P25 (overlap).** One freshness answer should close both batch deadline and ingest lag, but no `implies` rule exists. Q−L=6 for that packet.
4. Failed-factoring probes cost 10 questions (net benefit versus M1's 40 unfactored questions).
5. Interactive Q/L = 1.63. The surplus is insurance questions on assumption-eligible decisions; λ was not swept.

### 5.4 Specified revisions M4 (**not simulated**)
- **F1.** Gate `ownership.owner` and other case-level decisions on non-empty flows or acquired evidence.
- **F2.** Three-valued applicability: a predicate over an unknown or conflicted fact is `unknown` and defers the decision.
- **F3.** Explicit `implies` (one answer closes another decision), declared in packs, never inferred.
- **F4.** Harness fixes: per-phase FA, not counting failed-factoring probes as duplicates, reporting non-interactive packets separately, and a λ sweep.

### 5.5 Hypothesis ledger

| # | Hypothesis (my own, tested) | Result |
|---|---|---|
| H1 | Subject instancing without factoring is minimal | **Falsified [S].** M1 unfactored = 40 (P01 8, P02 4, P03 4, P10 6, P17 12, P19 3, P23 3). M2/M3 = 0, at a 10-question probe cost. |
| H2 | An `absent` flag can be trusted without completeness | **Falsified [S/I].** M1 closed the existing-rule decision as waived from a partial read (P19); M3 keeps a flagged gap. P19 also contains a class-per-flow trap, so attribution is by design reading. |
| H3 | One workload class per case suffices | **Falsified [S].** M1 silent cost: P17 59, P01 30, P02/P03 14 each. M3 silent cost 0. |
| H4 | Myopic value cutoff is a safe stop | **Supported by reasoning plus M2→M3 aggregate [I/S], not isolated.** Without the unlock term the confirm-candidate decision (direct value 0.8/1 < λ) would be assumed false and the hidden async flow in P08 missed. |
| H5 | Last-write-wins handles scope change | **Falsified [S].** M1 stale reuse in P05 and P21 (silent 5 each). M3 0 with invalidation. |
| H6 | Identical-key dedupe suffices | **Falsified [R].** Three equivalent pairs under different keys (O6); M0 dup = 13 in 11 packets. The alias effect is not cleanly isolated in M3 because of the dup artifact. |
| H7 | Facet-less applicability suffices | **Partly supported [S].** M1 FA=2 on P08, M3 0. P20 FA 10→1 mixes this with the candidate trap. |
| H8 | Bulk acceptance can be recorded as answers | **Falsified for audit [S].** M1 counts wrong accepted defaults as silent; M3 flags them (P17 wrongA=2). |
| H9 | Closed schema plus version const is adequate for durable data | **Falsified [R].** O1/O3 probes; hms copy lagged by a major version until edited mid-session. |
| H10 | JSON Schema alone validates the graph or request | **Falsified [R/P].** 5/5 relational mutants and 5/5 answer-fit probes accepted; no integrity keyword in the spec. |
| H11 | Mnemonic ids minted per run are stable | **Falsified [R].** `Q_HOME_*` vs `Q_WEB_*` within about 30 minutes (O9). |
| H12 | Types identify class or flavor | **Untested.** The glossary forbids inferring class from types. |
| H13 | RDF/JSON-LD is required for dedupe or provenance | **Not supported on this corpus [S, weak].** Explicit `alias`/`implies` sufficed. |
| H14 | SQLite or Postgres is needed now | **Untested.** No query cost was measured. ADR 0005 prior. |
| H15 | Unconditional append is safe | **Falsified by specification reading [P/R].** At-least-once delivery requires idempotency; conditional append headers exist; `_append` uses neither. The duplicate-append mutant was not executed. |

No leave-one-out ablation was run. Attributions to single toggles are design inferences consistent with per-packet rows, not isolated measurements.

### 5.6 Threats to validity
- Self-authored labels. The engine and oracle share one catalog.
- Seven packets derive from raw artifacts but their truth labels are mine. In the real v2 session the flow-behavior gaps were routed to "research/lookup", not asked, so my `must` classification is stricter than that session.
- Impact ratings are the project's own raw factors, not independent.
- λ was fixed at 2.0. Burden is the raw `answerBurden` proxy. The graph snapshot moved during the work.

## 6. Final design

### 6.1 Concepts kept distinct

| Concept | Level and storage | Identity | Never conflated with |
|---|---|---|---|
| Workload class | type in pack; per-flow assertion in ledger | `cls:<slug>` | flavor, resources (class is not inferred from types) |
| Architecture flavor | facet; per-flow fact, may be unknown or conflicted | `flv:<slug>` | class |
| Outcome | type in pack; selected instance | `out:<slug>` | scenario |
| Flow | instance and subject, user-declared or code-derived | normalized slug | outcome |
| Scenario candidate | type in pack; hypothesis candidate→confirmed/rejected | `scn:<slug>` | outcome (never implies one) |
| Azure resource | observed fact | lower-cased ARM id, original kept (Azure names are case-insensitive [P]) | model entity |
| Evidence | ledger `observed` with state, scope, completeness, time, identity, method | event id | answer |
| Signal | candidate type in pack; chosen instance | `sig:<ns>.<slug>` | evidence |
| Decision | type in pack; instance derived from (key, subject, scope) | `dk:<ns>.<name>@v` / `di_<hash>` | question |
| Question | projection only | `Q_…` derived | decision |
| Assumption | `proposed` event; visible and reversible | event id | answer |
| Policy | accepted value of a user-owned decision | event id | evidence |

### 6.2 Meta-layer boundary
- **Kernel (closed, versioned, code-owned):**
  - evidence states {observed, absent, denied, unsupported, unknown} plus completeness {complete, partial};
  - closure kinds {answered, accepted, observed, assumed, prior, waived, declined, unknown, stale};
  - ladder order and policies {must, prefer, tech};
  - three-valued predicate operators (closed set);
  - dependency kinds {requires (gates), informs (ranks only)};
  - the six widget types and their fit rules;
  - the event envelope;
  - subject grains {case, flow, component, all}.
- **Everything else is pack data** (classes, flavors, outcomes, scenarios, decision types, option lists, tags, signals). A pack cannot redefine kernel terms, as `@protected` does for contexts.
- **Migration boundary:** a kernel change means code plus a MAJOR version plus an upcaster. A pack change is data only.

### 6.3 Format

**Decision-type record (pack, example):**
```json
{ "id":"core:decision/flow-objective", "key":"flow.objective@1", "grain":"flow", "policy":"prefer",
  "factors":{"impact":5,"unc":4,"burden":2,"gain":4}, "ladder":["prior","assume","user"], "uniform":0.55,
  "when":{"all":[{"has":"flow"}]}, "requires":[], "informs":[],
  "widget":{"type":"number","unit":"%","min":0,"max":100,"proposed":99.9},
  "binds":["entities.properties.healthObjective"], "aliases":[], "ext":{} }
```

**Ledger event (JSONL, CloudEvents attribute names, example):**
```json
{ "specversion":"1.0","id":"<producer-unique>","source":"urn:ahm:case/<id>","type":"ahm.decision.asserted.v1",
  "subject":"di_7k2m9q4x1a","time":"2026-11-30T20:41:07Z","dataschema":"urn:ahm:schema:ledger-event:1.0.0",
  "data":{"state":"answered","value":99.9,"via":"accept-proposal","scope":{"flow":"web"},
          "actor":{"kind":"user","id":"<opaque>"},"basis":["<event ids>"],"validAt":null} }
```
`observed` events carry `{state, completeness, scope, method, observedAt, identity, limits[]}`. `invalidated` events carry `because[]`.

**PROV mapping:** actor → `prov:wasAttributedTo`; `via` → `prov:Activity`; `basis` → `prov:used`/`wasDerivedFrom`; `time` → `generatedAtTime`; invalidation → `wasInvalidatedBy`. Recorded time and valid time are separate, as the real modelspec already requires (O10).

**Validation layers:**
- **L1:** JSON Schema 2020-12, one dialect. Envelopes are open only through `ext`. Closed objects only for leaf value types (widgets, options). Validate with two validators and compare.
- **L2:** about 12 relational lints:
  1. unique ids per namespace;
  2. references resolve (`requires`, aliases, pack `requires`);
  3. acyclic prerequisites;
  4. one answer domain per decision key unless a declared alias with a compatible domain;
  5. widget fit (`proposed` ∈ options, min≤max, unit present);
  6. predicate operators and fact names declared;
  7. closure carries actor, time, basis, scope;
  8. `absent` implies complete and scope-covering;
  9. event ids unique per source, duplicates dropped on read;
  10. events reference existing instances;
  11. serialized `Q_` ids unique and deterministic;
  12. response fits widget, and I-JSON (no duplicate keys, numbers within double).
- **L3:** the conformance and holdout corpus (section 8).

**Extension rules:**
- New workload class, decision, outcome, scenario or signal means a new pack record. No code and no migration. In the simulator this is `packs:1` (P24); M1/M2 miss 9 cost units there.
- New attribute means `ext.<namespace>.<name>`, preserved and ignored when unknown.
- A must-understand attribute is declared `mustUnderstand` and unknown ones are rejected, by analogy with FHIR `modifierExtension`.
- Unknown top-level keys are errors (typo protection).

**Versioning and migration:**
- Three axes. Kernel semver: MAJOR needs an upcaster, MINOR is additive. Pack versions are independent with ranges. Event `dataschema` URIs change on incompatible change, with upcast-on-read and no in-place ledger rewrite.
- Replace literal version pins in readers with "accept same MAJOR, reject unknown MAJOR with a clear message".
- Add a content hash next to `schema_version`.

**Identity:**
- Definition ids are immutable `ns:slug`; deprecation via `supersededBy`.
- A semantics change reopens the decision with `@v+1`.
- Instance id is `di_` plus a hash of canonical JSON (RFC 8785) of {key, subject, scope}.
- The serialized id is `Q_` plus upper-snake key and subject, with a hash suffix on collision.

### 6.4 Query API (pure functions, no server)
- `load(packs, ledger)` returns the state.
- `frontier(state, {limit})` returns the ready questions with their factors.
- `why(state, id)` and `whyNot(state, key|id)` return the reason, including blocked, deferred, suppressed, closed-by and provenance.
- `coverage(state)` returns needed, closed-by-kind, flagged gaps and silent count.
- `stale(state)`, `lineage(state, id)` and `applicable(state, kind)` (with matched and missing prerequisites).
- `exportRequest(state, version)` returns the request document.
- `append(ledger, event)` validates and appends.
- Ad-hoc analysis loads the same data into an in-memory SQLite projection. Trigger values are in gate G8 (section 8).

### 6.5 Minimal-question algorithm and stopping rule
1. Generate instances from applicable decision types for each known subject. Predicates are three-valued and unknown defers (F2).
2. Walk the ladder. An unavailable channel advances to the next rung; evidence never gates readiness. `absent` waives a decision only if complete and scope-covering.
3. A decision is ready if its `requires` are closed (`satisfied`) and it is not retired.
4. Value V = impact × unc/5 + 0.5 × Σ open dependents' value, plus for confirm-candidate decisions 0.4 × the family value. Ask a `prefer` decision iff V/burden ≥ λ (default 2.0, **unswept**). `must` decisions are always asked. `tech` decisions are never asked.
5. Factor across N subjects when the uniformity prior u > 1/N; a "differs" answer falls back to per-subject instances at a cost of one probe.
6. Rank by V/burden, then id. Ask at most 3 per round.
7. A confirm-candidate decision turns a type-match hypothesis into a confirmed or rejected scenario.
8. Non-interactive runs export every open `must` and every assumed `prefer` decision as a question with a proposal, and never invent flows.
9. **Stop** when every needed instance is closed or explicitly flagged (declined, unknown, blocked or gap). Value-based cutoffs apply only to non-critical, non-prerequisite decisions. The resource-free case stops after the scope questions.

### 6.6 Lifecycle semantics
`latent → open → (proposed) → closed{answered | accepted | observed | assumed | prior | waived} | flagged{declined | unknown | blocked | gap}`. A change in subject or basis makes a closure `stale` and reopens it. A removed subject retires its instances and keeps their history. A scope change emits `invalidated` events and never rewrites history. Declined and unknown suppress re-asking in the current scope but leave the gap open. A proposal is never an answer, and an accepted answer is never live verification (`SKILL.md:134`).

### 6.7 Serialization into `request_for_answers.json` (v1.0.0)
A pure function over the state. One item per open, applicable, user-owned instance, ordered by rank:
- `id` ← deterministic `Q_…` (fixes the observed id drift, O9).
- `gap_refs` ← plan gap ids.
- `question` and `rationale` ← template text with subject names, factors and basis.
- `widget` ← the template widget with `proposed` only when supported.
- `response` ← echo of the latest asserted or accepted event as {state, value, by, at}.

**Rules:**
- Read the existing file before rewriting; the GUI writes `response` and a rewrite must not drop it (`SKILL.md:139`).
- Check answer-fit (type, bounds, options, scope) in lint L2 because the schema does not (O1 probes).
- Only the first three items go to the human plan (`SKILL.md:136`).

**Known limits:**
- v1.0.0 is closed and has no subject or scope field. A factored "all flows" item can only be expressed as question text. Add optional `subject_refs` and `scope` in a v1.1.0 (MINOR); any addition is otherwise a version bump.
- The widget-domain vs artifact-domain mismatch is unresolved (`healthObjective` int vs 99.9%).

### 6.8 Storage
- Packs and kernel live in git with the skill and are vendored into the app with a sha parity test (the `AGENTS.md:44` pattern).
- Each ledger is an append blob next to the task (ADR 0005).
- Appends use `x-ms-blob-condition-appendpos` from the last-read length; on 412, re-read and retry. Duplicate event ids are dropped on read.
- Whole-blob reads are acceptable at ledger sizes of hundreds to low thousands of events [I].

## 7. Counterevidence and how it was handled

| Strongest claim | Counterevidence | Effect |
|---|---|---|
| JSON plus schema suffices | The spec has no integrity keyword. Typos are ignored. 10 probes on real schemas. | A mandatory L2 lint layer and strict meta-schema. |
| Open extension | Kubernetes prunes unknown fields. FHIR splits ignorable from must-understand extensions. | Open only inside `ext`. Unknown top-level keys are errors. Add a `mustUnderstand` tier. |
| Ledger as truth | At-least-once delivery. Existing `_append` is unconditional. | Idempotent ids, conditional append, dedupe on read. |
| Deterministic instance ids | Subject rename or resource move changes the id. | `renamed` and alias events. Semantics change means `@v+1`. |
| Value/burden ranking and stop | Radner–Stiglitz non-concavity. Golovin–Krause caveat (flawed Theorem 13). | Closure-based stop. No optimality claim. |
| Closed-world absence | Resource Graph returns only what the caller can read and may be partial; a 403 is defined. | Completeness-aware `absent`. |
| No RDF needed | OWL/SHACL express integrity and dedupe natively. | Keep JSON-LD/RDF as export and escape hatch, not source of truth. |

## 8. Mutation testing, adoption threshold, holdout and shadow protocol

### 8.1 Executed [R]
10 probes on real schemas: 5 relational mutants and 5 request answer-fit probes, all accepted (0 errors). Extension field and `schema_version` 1.1.0 rejected (1 error each). Misspelled keyword ignored. All reproducible with the Python snippet in section 9.

### 8.2 Not executed [U]
- The rule-mutant kill matrix.
- Schema-migration and new-class mutants on the proposed format (P24 shows only the simulator accepting a data-only pack).
- The duplicate-append and out-of-order ledger mutants.
- The upcaster round trip on the real graph.
- Differential validation across two validators.
- Query-cost benchmarks.
- The λ sweep.

### 8.3 Binomial bounds (one-sided 95%, exact Clopper–Pearson)

| n | x=0 | x=1 | x=2 | x=3 |
|---|---|---|---|---|
| 26 | 10.9% | 17.0% | 22.3% | 27.2% |
| 60 | 4.9% | 7.7% | 10.1% | 12.4% |
| 95 | 3.1% | 4.9% | 6.5% | 8.0% |
| 120 | 2.5% | 3.9% | 5.2% | 6.3% |

Smallest n for a bound ≤5%: x≤0 → n≥59; x≤1 → n≥93; x≤2 → n≥124. For ≤10%: x≤0 → 29; x≤1 → 46; x≤2 → 61. The dev corpus (n=26, at least one known defect) gives an upper bound of 17.0% or worse. It cannot support adoption.

### 8.4 Frozen holdout
- **Size and composition:** ≥60 packets, ≥5 per named workload type (website, SPA, MVC, API, MCP hosting, middleware, capability, workflow/queue, ingestion, batch, managed AI, hybrid), ≥20 derived from anonymized real sessions or IaC, and ≥6 each of sparse, resource-free, denied/partial, contradictory, changing-scope and hybrid (≥3 flows).
- **Independence:** built and labeled by evaluators who did not build the engine or catalog; two labelers per packet, Cohen's κ ≥ 0.80 on need/not-need labels before use, with a third adjudicating.
- **Pre-registration:** commit a hash of the manifest and thresholds first. One scoring run. No tuning. A failure requires a new holdout.

### 8.5 Adoption gates (all required; thresholds are policy choices, not derived, except the bounds above)
- **G1** 0 material defects in ≥60 packets (bound 4.9%).
- **G2** 0 silent misses for impact ≥4.
- **G3** Cost-weighted recall on interactive packets: 100% closed-or-flagged for impact ≥4, ≥95% overall.
- **G4** 0 duplicate, not-needed, unfactored or channel-redundant questions in ≥95% of packets.
- **G5** Question economy: median Q/L ≤ 1.5 and P90 ≤ 2.0 against L from independent labelers, plus a λ-sweep Pareto curve with the chosen λ at the knee.
- **G6** 100% correct stops; resource-free packets ask exactly the pre-registered scope questions.
- **G7** Mutation: 100% of integrity mutants rejected, 100% of extension mutants accepted with no code change, ≥95% of non-equivalent rule mutants killed. Upcast round trip lossless. Request export validates 100% and ids are deterministic under ledger reordering.
- **G8** p95 of the 8 canonical queries ≤ 50 ms at 10× the largest holdout case in browser and Python. Otherwise adopt the SQLite projection and re-measure.
- **G9** Shadow run of ≥30 real sessions or 4 weeks, whichever is later:
  - independent evaluators judge ≥90% of the engine's would-be questions needed;
  - 0 impact ≥4 decisions needed by the accepted plan are missed;
  - the engine's question count is ≤ the incumbent's in ≥80% of sessions at recall ≥ the incumbent's, with paired one-sided Wilcoxon p<0.05;
  - 0 validation exceptions.

## 9. Implementation boundary, migration steps, non-goals

**Boundary:** a pure library `(packs, ledger) → state and projections`, plus two adapters (ledger store, request/plan exporters). Single implementation, because duplicate logic needs parity tests (ADR 0009/0011 pay that cost for `decimate`). Which language owns it, and which repo owns the kernel and packs, are open (U7, U8).

**Migration, each step gated by tests and a rollback flag:**
- **A.** One dialect (2020-12). Replace the hand validators with schema plus lint and test old vs new on all existing parser tests plus the mutation set. Add a content hash. Keep `graph.json` 2.0.0.
- **B.** Add the ledger and the export. Definitions unchanged.
- **C.** Pack envelope, instancing, class per flow and aliases through an upcaster 2.0.0 → 3.0.0 with a round-trip test.
- **D.** Optional SQLite or JSON-LD projections only if G8 triggers.

**Non-goals:**
- An ontology, reasoner or graph database.
- A user-facing query language.
- ML-based question selection.
- Live Azure verification (planning is not verification).
- UI redesign.
- Replacing the health-model API.

## 10. Sources (primary, verified)

JSON Schema 2020-12 Core and Validation (json-schema.org/draft/2020-12/…). RFC 8259 §4, RFC 7493, RFC 8785, RFC 9535 (Feb 2024, JSONPath; existence only), jsonlines.org. CloudEvents v1.0.2 spec.md (`id`, `source`, `dataschema`). W3C: JSON-LD 1.1 and Framing (Rec 16 Jul 2020), RDF 1.1 Concepts, RDFC-1.0 (Rec 21 May 2024), OWL 2 Structural Specification, SHACL (Rec 20 Jul 2017), SPARQL 1.1 §9, PROV-O (Rec 30 Apr 2013), SKOS Reference, XForms 1.1 §6.1. gqlstandards.org (GQL published 17 Apr 2024). arXiv 2211.10962 (PG-Schema, ACM PACMMOD 2023, DOI 10.1145/3589778). sqlite.org: json1, jsonb, appfileformat, lts, whentouse, foreignkeys, lang_with. postgresql.org/docs/current (19.0): datatype-json, queries-with. Azure Learn: Event Sourcing pattern; Append Block REST; block/append/page blobs; Resource Graph overview (permissions and partial results); resource-name rules (case-insensitive); Azure Monitor health models (concepts, signals, alerts); WAF health-modeling design guide; ARM template reference `Microsoft.CloudHealth/healthmodels/entities` 2026-11-01. HL7 FHIR R5: Questionnaire, QuestionnaireResponse, Provenance, Extensibility; FHIR SDC STU3 Adaptive Forms. kubernetes.io CRD docs (field pruning). Radner & Stiglitz, "A Nonconcavity in the Value of Information" (pages.stern.nyu.edu/~rradner/publishedpapers/50Nonconcavity.pdf). Golovin & Krause, arXiv 1003.3967 v5. Razniewski et al., arXiv 2305.05403. Hanley & Lippman-Hand, JAMA 1983;249:1743 (jamanetwork.com/journals/jama/fullarticle/385438). NIST ACTS project page.

**Unverified or excluded:** ISO standard pages (HTTP 403), Datomic, DMN, Lindley/Chaloner–Verdinelli (blocked), RFC 9562. I made no claim from these.

## 11. Stopping reason

**Stopped by external instruction** ("close the loop now, do not broaden scope"). The pre-registered exit criterion, **no known material counterexample in the supported cases, was not met**:
- four packets keep a known avoidable question (P04/P22, P20, P25);
- the M4 fixes are specified but unsimulated;
- the rule-mutant matrix, the duplicate-append mutant, the λ sweep and the query-cost benchmark were not run.

Before the stop, M1→M3 no longer exposed silent misses on this development corpus (0). The harness itself had three defects found during self-audit (duplicate counting of failed-factoring probes, cross-phase false-applicability accounting, non-interactive recall).

## 12. Concrete recommendation

Adopt the kernel + packs + ledger design (M3 plus the M4 fixes) as the target. Proceed through migration steps A–D, and do not adopt until gates G1–G9 pass on an independently labeled, frozen holdout. Keep SQLite and JSON-LD as derived projections with measured triggers. Defer any RDF, graph-store or relational source of truth until a holdout packet demonstrates a requirement the JSON design cannot meet.

## 13. Mechanical verification plan (specified, not executed)

1. **Schemas.** Validate kernel, packs and ledger with `uvx check-jsonschema` (as `SKILL.md` already does) and with Ajv 2020. Both validators must agree on every fixture.
2. **Lints.** The 12 relational lints must reject 100% of integrity mutants. Generate about 30 data mutants (duplicate ids, dangling references, cycles, answer-domain conflicts, `absent` with partial scope, kernel-term redefinition, I-JSON violations) and about 12 rule mutants (disable ladder fallback, instancing, factoring, completeness check, invalidation, alias, unlock term, provenance). Require ≥95% non-equivalent rule-mutant kills and add packets until no survivor remains.
3. **Upcaster.** `graph.json 2.0.0 → pack 3.0.0 → 2.0.0` must be deep-equal.
4. **Export.** Validate against `request_for_answers.schema.json` (draft-07) plus answer-fit. Shuffle ledger lines 100 times and require byte-identical ids and output.
5. **Ledger.** Property tests for duplicate, out-of-order and concurrent appends against a test container. Assert 412 handling and dedupe by `source`+`id`.
6. **Simulation replay.** Run the frozen harness on the holdout with the pre-registered config; compute recall, FA, duplicates, unfactored, Q/L, burden and the λ-sweep curve.
7. **Query benchmark.** 1e2 to 1e5 decision instances, p50/p95 for the 8 canonical queries in Node and Python, indexed in-memory versus an in-memory SQLite projection.
8. **CI parity.** sha256 equality of vendored kernel, pack and schema copies; any drift fails.
9. **Reproduce the executed probes.**
   ```
   src/agent/.venv/bin/python -B -  # validate Draft7Validator(question_graph.schema.json)
   # and Draft7Validator(request_for_answers.schema.json) against the section 8.1 mutants
   ```

## 14. Strongest remaining counterexample

**An undiscoverable flow.** Take a packet whose second flow leaves no inventory or code trace (for example a scheduled job inside the same container app) and which the user omits from `scope.flows`. All 26 packets and M3 would report full recall while the plan omits that flow. Completeness is relative to the declared and inferred flow set, so it cannot be verified from inside the system. Detecting it needs an independent labeler or a production incident. It is mitigated only by the scope question and a disconfirming "what else do users depend on?" question, whose value is unmeasured. This matches Razniewski et al.: completeness claims need explicit cardinality or closed-world scoping assumptions.

Known defects, distinct from this design-level limit: P04/P22 (owner asked, Q=4 vs the observed 3), P20 (asked before the flavor conflict is resolved), P25 (no `implies`).
