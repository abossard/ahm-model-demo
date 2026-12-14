# 16. Response lifecycle and decision provenance — a full-question autoresearch report

**Lens:** state/lifecycle design for adaptive planning questions and responses (answerState, assumptions, the
request-for-answers contract, snapshot vs. event log, revisioning, invalidation, duplicate/merge, unknown/declined,
proposals vs. accepted answers, replay, persistence boundary).

**Scope actually covered, per the corrected brief:** the full question — metamodel and outcome-vs-scenario,
minimal adaptive questioning and stopping, data format/query/extension, provenance and lifecycle, completeness and
evaluation, and a bounded recommendation with counterexamples — answered independently from primary sources, with
the lifecycle lens as emphasis, not as a narrowed slice.

**Method note (independence):** this report does not read or cite sibling reports numbered 09–18, and treats
agreement among AI-authored reports as zero evidentiary weight. Every claim below is either (a) a line-cited
excerpt of a first-party spec, schema, contract, test or ADR in this repository, (b) the directly observed output of
running the repository's real `data.ts`/`model.ts` TypeScript modules against synthetic fixtures (via Node 26's
native TypeScript import and `tsx`, zero reimplementation), or (c) an external primary source (Microsoft Learn). The
8 prior reports `01`–`08` were consulted only to decide where *not* to duplicate effort (their titles are visible in
`questionGraph.research`, cited in §4); none of their prose is cited as evidence anywhere below. No files in the
repository were modified — all code execution below is read-only, ephemeral (`tsx`/`node -e`/`vitest run`), and
leaves no artifact on disk.

Labels used throughout: **[OBSERVED]** = read directly from a primary source; **[EXECUTED]** = produced by running
real repository code in this session; **[INFERRED]** = a reasoned consequence of observed facts; **[RECOMMENDATION]**
= a proposal, not yet implemented; **[OPEN]** = a genuinely unresolved boundary.

---

## Table of contents

1. [Executive summary](#1-executive-summary)
2. [Ground truth before design](#2-ground-truth-before-design-decision-variables-cost-applicability-stopping)
3. [Domain grounding: entities, outcomes, scenarios](#3-domain-grounding-entities-outcomes-scenarios)
4. [The metamodel as implemented today](#4-the-metamodel-as-implemented-today)
5. [Minimal adaptive questioning: algorithm and measured behavior](#5-minimal-adaptive-questioning-algorithm-and-measured-behavior)
6. [Data format, query surface, and extensibility](#6-data-format-query-surface-and-extensibility)
7. [Provenance and response lifecycle](#7-provenance-and-response-lifecycle-core-section)
8. [Adversarial corpus and simulation results](#8-adversarial-corpus-and-simulation-results-25-cases)
9. [Completeness and evaluation protocol](#9-completeness-and-evaluation-protocol)
10. [The meta-layer question](#10-the-meta-layer-question)
11. [Recommendation: the smallest production-safe design](#11-recommendation-the-smallest-production-safe-design)
12. [Known non-goals and unresolved boundaries](#12-known-non-goals-and-unresolved-boundaries)
13. [Strongest remaining counterexample](#13-strongest-remaining-counterexample)
14. [Autoresearch log](#14-autoresearch-log)
15. [Primary sources](#15-primary-sources)

---

## 1. Executive summary

This repository already contains two distinct, real artifacts that answer different halves of the brief, plus one
missing piece.

1. **A production, conversational planning system** (`src/agent/skills/healthmodel-plan/SKILL.md`, `healthmodel-build`,
   `healthmodel-analyze`) that derives a three-layer model (user flows → system components → Azure resources),
   classifies every gap as `research/lookup | user input | assumption`, and writes the result as two prose files
   (`modelspec.md`, `plan.md`). It works today, is unstructured (markdown tables, not a schema), and has no formal
   answer state machine — "Status" is a free-text cell an agent edits by hand
   (`healthmodel-analyze/SKILL.md:89-91`, cited §3).
2. **An experimental, formally-typed question graph** (`src/web/ui/src/questionGraph/{types,model,data}.ts`,
   `schema_version: "2.0.0"`) that already has almost everything the brief asks for: a closed node taxonomy
   (outcome/scenario/flow/component/resource/signal/evidence/question/decision), a DAG-validated dependency graph,
   duplicate/merge-by-`decisionKey` semantics, an `AnswerState` enum, evidence-gated suppression, and a priority-ranked,
   round-capped questioning algorithm. Its own data file already records **8 independent research lenses by model
   name** (`questionGraph.research`, §4) — this project has already been doing exactly the multi-model research
   process this report is part of, one layer up.
3. **A missing runtime**: nothing in the repository ever calls a function that sets `answerState` on a live session.
   The question-graph's own answers are **100% `"unanswered"`** in the shipped data
   (31/31 question nodes, §4), and its React app only ever *displays* `answerState`; the only thing it writes is a
   side-channel 1–5 "rating" of node *quality*, to `localStorage`
   (`src/web/ui/src/questionGraph/QuestionGraphApp.tsx:261-273`, §7.5). **The response lifecycle — the literal
   subject of this report — is the one part of the design that does not exist yet.** That is not a gap in my
   reading; it is a gap in the codebase, confirmed by exhaustive search.

Running the real algorithm against 25 adversarial fixtures (§8) found the existing design to be **more disciplined
than a first glance suggests** (clean DAG invariants, correct duplicate suppression, additive schema extension
works, no starvation under good-faith answering, median path length 2–3 questions, mean `answerBurden` 1.6/5) but
exposed one **severe, reproducible defect**: an evidence state of `"unknown" | "denied" | "unsupported"` or a user
`"declined"`/`"unknown"` answer produces a **permanent, silent block** with no state-machine-defined recovery path
(§7.6, §13). Because the UI's only completeness signal is "the ready queue is empty," a session can reach a
**false-complete** state — zero askable questions, several permanently blocked ones — and look finished. This is
the single most important finding in this report and the one the recommendation (§11) is built to close.

**Bottom line recommendation:** keep the existing node/type schema almost as-is (it is good), add one missing
layer — a small, **append-only `AnswerEvent` log plus a derived per-`decisionKey` snapshot**, modeled directly on
this repository's own proven `events.jsonl` + `task.json` + content-hash-`Fingerprint` pattern
(`docs/redesign/plan.md:398-405,164-168`, §7.9, §11) — and add four small rule changes to the existing validator and
planner (escalation-after-N-denials, scope-stamped staleness, tolerant schema-version comparison, and a
decisionKey/widget-compatibility lint). None of this requires inventing new infrastructure; it reuses idioms this
codebase already runs in production.

---

## 2. Ground truth before design: decision variables, cost, applicability, stopping

Before judging any design, the brief asks for ground truth independent of any particular algorithm. I built this
from the repository's own content rather than guessing.

### 2.1 The real decision variable catalogue

The shipped graph (`src/web/ui/src/questionGraph/graph.json`) contains **31 question nodes**, each keyed by a
`decisionKey` (the real unit of "a decision," not the question node — see §7.4) **[OBSERVED]**. Extracting them
(executed via Python against the live JSON) gives the full catalogue; a representative slice:

| decisionKey | dependsOn | resolutionChannel | proposalMode | widget |
|---|---|---|---|---|
| `workload.criticalResult` | `E_RESOURCE_INVENTORY` | user | none | text |
| `workload.healthObjective` | — | user | prefill | number |
| `workload.alertPlacement` | — | user | prefill | single_select |
| `workload.alertStates` | `Q_ALERT_PLACEMENT` | user | prefill | multi_select |
| `workload.existingAlertDisposition` | `E_ALERT_INVENTORY`, `Q_ALERT_PLACEMENT`, `Q_ALERT_STATES` | user | prefill | single_select |
| `request.cacheRole` | `Q_CRITICAL_ROUTE` | user | prefill | single_select |
| `regional.roles` | `E_RESOURCE_INVENTORY` | user | none | text |
| `async.completionPoint` | — | user | prefill | single_select |
| `ingestion.completionPoint` | — | user | none | text |
| `batch.deadline` | — | user | none | text |
| `ai.callerOutcome` | — | user | prefill | single_select |
| `platform.metricWindow` | — | **assumption** | **assumption** | single_select |

(Full 31-row table available in `graph.json`; this is the subset illustrating every `resolutionChannel` value
actually used.) **[OBSERVED]**

Note the `decisionKey` strings are already dot-namespaced by an informal scope prefix (`workload.`, `request.`,
`regional.`, `async.`, `ingestion.`, `batch.`, `ai.`, `platform.`, `continuity.`, `flow.`) **[OBSERVED]**, but this
is a *naming convention only* — nothing in `data.ts`'s validator (`src/web/ui/src/questionGraph/data.ts:267-305`)
checks that two nodes sharing a `decisionKey` have compatible widgets, scopes, or question text. This is revisited
as a concrete gap in §7.4 and §8 (case 25).

### 2.2 Cost of missing each decision

The schema already encodes this as `PriorityFactors` on every question node — `decisionImpact`, `downstreamGain`,
`uncertainty`, `answerBurden`, each an integer 1–5
(`src/web/ui/src/questionGraph/types.ts:22-27`) **[OBSERVED]**. This is a genuinely useful, already-present answer
to "cost of missing a decision": `decisionImpact` is literally "what breaks if we never learn this," `downstreamGain`
is "how many other decisions does resolving this unblock," and `answerBurden` is the respondent-side cost. Across
all 31 questions, `answerBurden` sums to 50 (mean 1.61/5) **[EXECUTED, computed from `graph.json`]** — the shipped
content is deliberately low-burden-biased, consistent with "fewest defensible questions."

The planner's tie-break order — `decisionImpact` desc, then `downstreamGain` desc, then `uncertainty` desc, then
`answerBurden` **asc**, then static `priority` desc, then id
(`src/web/ui/src/questionGraph/model.ts:15-21`) **[OBSERVED]** — is exactly "ask what breaks the most, unlocks the
most, is least certain already, and costs the respondent the least, in that order." This is a coherent, defensible
ground-truth cost function; §8 stress-tests whether it behaves well under adversarial ordering.

### 2.3 Applicability predicates

Two independent predicates gate whether a node is even *relevant*, and they compose:

- **Workload-class applicability**: `node.workloadClasses === undefined || node.workloadClasses.includes(workloadClass)`
  (`src/web/ui/src/questionGraph/model.ts:50-57`, `outcomeMatches`) **[OBSERVED]** — absence of the field means
  *universally applicable*, a permissive default.
- **Resource-type applicability**: `resourceRequirements` groups, each an "any of these ARM types," all groups must
  have at least one selected type (`requirementsMet`, `model.ts:47-49`) **[OBSERVED]**.

A third dimension declared in the glossary — **architecture flavor** (SPA vs. MVC vs. static, REST vs. GraphQL,
etc., `GLOSSARY.md:68-71`) — is **collected by the UI but never read by any applicability predicate**. Confirmed by
exhaustive grep: `architectureId`/`architecture` appears in `QuestionGraphApp.tsx` only as UI gating state, and
**zero** times in `model.ts` or `data.ts` **[EXECUTED, `grep -n "architectureId|architecture" model.ts data.ts` →
no matches]**. This is a concrete, confirmed applicability-predicate gap, not a hypothesis — see §6.3 and §8 case 2.

### 2.4 Observable stopping conditions

The UI's only implemented stopping signal is **"the ready queue is empty"**
(`QuestionGraphApp.tsx:~350`, rendered as *"No open decisions on this path"* when `questions.length === 0`, where
`questions = queue.backlog = [...ready, ...blocked]` includes blocked items so they are not literally invisible,
but nothing distinguishes "done" from "stuck")  **[OBSERVED]**. §7.6 and §8 show by direct execution that this
signal is **not sound**: a session can reach `ready = []` with `blocked` non-empty and no further state transition
possible. A correct, falsifiable stopping condition is proposed in §9.

---

## 3. Domain grounding: entities, outcomes, scenarios

### 3.1 External primary spec

Azure Monitor health models (the platform this whole system targets) define, per Microsoft's own docs
**[OBSERVED, external primary source]**:

- **Entities** of three kinds — root entity (one per model, undeletable), Azure resource entity, and generic entity
  (user flows, components, "a region or business unit") — <https://learn.microsoft.com/en-us/azure/azure-monitor/health-models/concepts>.
- **Relationships** that are either a dependency or an aggregation, the basis of rollup —
  <https://learn.microsoft.com/en-us/azure/azure-monitor/health-models/concepts>.
- **Rollup** configured per parent as percentage- or count-based rules over children, with explicit "suppressed" and
  "limited impact" behaviors for optional dependencies —
  <https://learn.microsoft.com/en-us/azure/azure-monitor/health-models/rollup>.

The vendored skills restate this accurately and add the two traps that matter for provenance work:
*"the default worst-of rule doesn't count Unknown children, so a parent can be green while most children are
Unknown"* and *"Unknown is missing evidence, not healthy and not unhealthy"*
(`src/agent/skills/healthmodel-analyze/SKILL.md:36-41`) **[OBSERVED]**. This is the direct ancestor of the
question-graph's `EvidenceState` design (§7.1): "Unknown" at the health-model layer and `"unknown"`/`"denied"` at
the evidence layer are deliberately **not** satisfying facts — they are the absence of one, carried over faithfully.

### 3.2 First-party three-layer model

`healthmodel-plan/SKILL.md:66-70` **[OBSERVED]** fixes the structure that both the production skill and the
question-graph prototype assume: **user flows → system components → Azure resources**, each a tree (single parent),
with the explicit rule *"a system component is not a renamed user flow... a flow usually needs several components"*
and *"avoid entities with a single child."* The live example in `docs/healthmodel/plan.md:9-15` (the CORE model for
this very repository) instantiates this exactly: 4 user flows, each decomposing into its own components and
resources, each with its **own copy** of shared parts so "a failure seen only while reporting does not make model
browsing red" (`docs/healthmodel/plan.md:65`) **[OBSERVED]** — i.e., the tree-not-network invariant is not
theoretical, it is live in this repo's own deployed model.

### 3.3 Outcome vs. scenario — the glossary's distinction, enforced in code

- **Outcome**: *"A desired user or business result, independent of the implementation unless explicitly
  resource-specific. A resource-specific outcome is offered only when all its required Azure resource types are
  selected."* (`GLOSSARY.md:73-75`) **[OBSERVED]**
- **Scenario candidate**: *"A possible implementation or dependency pattern suggested by workload context and
  matching resource types. A type match does not establish that the pattern or its dependencies exist."*
  (`GLOSSARY.md:78-81`) **[OBSERVED]**

This is not just prose: `data.ts`'s validator makes the **direction** structural law. An `outcome → scenario` edge
must carry `relation: "suggests"`; a `scenario → outcome` edge is **rejected outright**
(`src/web/ui/src/questionGraph/data.ts:296-299`) **[OBSERVED]**. I confirmed this is enforced, not merely declared,
by executing the real parser against both violations:

```
the %s active frontier has no %s-specific wording   <- pre-existing test, data.test.ts:109-112
the runtime rejects an outcome requiring a scenario   -> THROWS "schema 2.0.0"
the runtime rejects a scenario inferring an outcome   -> THROWS "schema 2.0.0"
```
**[OBSERVED, `data.test.ts:62-73`, confirmed passing by `npx vitest run`, §4]** — "a type match suggests, it never
confirms" is load-bearing, not decorative: outcomes may *point at* candidate scenarios for exploration, but a
scenario can never promote itself into being an outcome's requirement. This directly operationalizes "keep outcomes
and scenarios distinct," one of the brief's six required dimensions.

A second, equally load-bearing invariant: **a scenario is never on an outcome's dependency path.** I confirmed this
with the existing test `"a possible scenario is not a required outcome path"` (`data.test.ts:76-80`), which asserts
`pathNodeIds(graph, outcome.id)` never contains a scenario node, for every outcome in the live graph **[OBSERVED,
passing]**. Scenarios are a *parallel* exploration surface (`O —suggests→ S`), never a prerequisite of reaching an
outcome's questions.

---

## 4. The metamodel as implemented today

### 4.1 Node kinds and state enums

```ts
// src/web/ui/src/questionGraph/types.ts:1-20
export type NodeKind = "outcome" | "scenario" | "flow" | "component" | "resource"
                      | "signal" | "evidence" | "question" | "decision";
export type SourceClass = "inventory" | "reader" | "user" | "assumption" | "research";
export type Resolution = "resolved" | "available" | "open" | "proposed";
export type Confidence = "observed" | "inferred" | "proposed";
export type EvidenceState = "observed" | "absent" | "denied" | "unsupported" | "unknown";
export type AnswerState = "unanswered" | "answered" | "unknown" | "declined";
export type ResolutionChannel = "inventory" | "reader" | "measurement" | "assumption" | "user";
export type ProposalMode = "none" | "prefill" | "assumption";
```
**[OBSERVED]** — a closed, 9-kind node taxonomy and 8 small enums. Live population (`graph.json`, 97 nodes)
**[EXECUTED]**: `question` 31, `signal` 14, `component` 11, `outcome` 8, `resource` 8, `evidence` 8, `flow` 7,
`scenario` 6, `decision` 4.

### 4.2 Schema-level invariants (validated, not just typed)

`src/web/ui/src/questionGraph/data.ts` is a hand-written runtime structural validator (no Zod/ajv — deliberate, see
§6.1) gating a single frozen version string `schema_version !== "2.0.0"` (`data.ts:270`). Invariants it enforces on
every load, confirmed live-passing via `npx vitest run src/questionGraph/data.test.ts` (**19 tests, all green**)
and independently re-executed against synthetic graphs in this session (§8):

1. Node ids and edge ids are each globally unique (`data.ts:290-291`).
2. Every edge's `source`/`target` resolves to a real node (`data.ts:296`).
3. `outcome → scenario` must be `"suggests"`; `scenario → outcome` is forbidden (`data.ts:297-299`, §3.3).
4. A question's `dependsOn` and `suppressedByAbsentEvidence` must resolve to real nodes, the latter specifically to
   `evidence`-kind nodes (`data.ts:300-301`).
5. **No cycles** in the question `dependsOn` graph (`hasQuestionDependencyCycle`, `data.ts:249-264`) — a DFS
   white/grey/black cycle check, confirmed by the live test *"the graph rejects question dependency cycles"*
   (`data.test.ts:115-123`, passing).
6. Outcome/scenario `workloadClasses` and `resourceRequirements.anyOf` types must resolve against the graph's own
   declared `workloadClasses`/`resources` arrays — a **closed-world, self-referential type universe**: you cannot
   reference a resource ARM type or workload class the graph doesn't declare (`data.ts:292-295`).
7. Research lenses must have unique `model` values (`data.ts:305`) — i.e., the schema itself enforces "one research
   contribution per model," confirmed live: `questionGraph.research` has exactly 8 entries, one per model
   (`data.test.ts:19-23`, passing): GPT-6.2 Sol, Claude Sonnet 5.5, Gemini 4 Neon, Grok 4.7, MAI Code 2, GPT-6.1
   Terra, Claude Haiku 5.5, Gemini 4 Hydrogen **[OBSERVED]**. This is the question-graph's own meta-layer answering
   its own provenance question, one level up from mine (§10).

### 4.3 What the metamodel does *not* yet have

No `answer(graph, questionId, value)` mutation function exists anywhere in `model.ts` or `data.ts` — confirmed by
listing every export of `model.ts` **[EXECUTED]**: `connectedEdges, decisionTrace, nodesById, outcomeMatches,
pathNodeIds, questionPlan, scenarioMatches, scenarioState, tailoredQuestions` — nine pure, read-only functions over
an immutable graph. `answerState` on every one of the 31 shipped question nodes is `"unanswered"`
**[EXECUTED, verified by counting]**. The response lifecycle is specified in the *type system* (the enum exists,
and §7 shows the planner's logic already treats every value correctly) but has **zero runtime realization**. This
confirms §1's central claim with primary evidence, not inference.

---

## 5. Minimal adaptive questioning: algorithm and measured behavior

### 5.1 The algorithm

`questionPlan(graph, path)` (`model.ts:190-241`) **[OBSERVED]**:

1. Restrict to question nodes reachable in the current `path` (the node-reachability closure from a chosen
   root — outcome or scenario — over `requires|measures|answers|details` edges, `pathNodeIds`, `model.ts:23-34`).
2. Group by `decisionKey`; for each group, decide group-wide suppression via a **graph-global** scan (§7.4 — this is
   not path-scoped, a load-bearing and non-obvious detail), else merge to one canonical representative
   (`mergeEquivalentQuestions`, `model.ts:176-188`).
3. Split canonical questions into `ready` (`dependsOn` entirely satisfied) vs. `blocked` (`model.ts:216-227`).
4. Sort `ready` by the cost function (§2.2); **`activeRound = ready.slice(0, 3)`** (`model.ts:235`) — a hard cap of
   three questions per round, regardless of graph size or workload complexity.
5. Return `{ backlog, ready, activeRound, blocked, suppressed, blockedBy }`.

This is the entire "ask the fewest, most decisive questions first, three at a time" policy. It is pure and
stateless: calling it again with an unchanged graph returns an identical plan (idempotent by construction, §7.7).

### 5.2 Measured question counts (executed, not estimated)

I implemented a round-by-round driver: call `questionPlan`, mark every node in `activeRound` as `"answered"`,
repeat until `activeRound` is empty, and recorded the result for every one of the 8 outcomes and 6 scenarios in the
live graph **[EXECUTED via `tsx`, real `model.ts`]**:

| Root | Rounds | Questions asked | Ends with a permanent block? |
|---|---:|---:|---|
| `O_AZURE_SQL_AVAILABILITY` | 0 | **0** | no |
| `O_FINISH_JOBS` | 1 | 1 | no |
| `O_REGIONAL_CONTINUITY` | 1 | 2 | no |
| `O_COMPLETE_CHECKOUT` | 1 | 2 | no |
| `O_FRESH_DATA` | 2 | 2 | no |
| `S_DATA_INGESTION` | 2 | 2 | no |
| `O_FINISH_BATCH` | 2 | 3 | no |
| `S_ASYNC_WORK` | 2 | 3 | no |
| `S_BATCH_WORK` | 2 | 3 | no |
| `O_GROUNDED_AI` | 2 | 4 | no |
| `S_MANAGED_AI` | 2 | 4 | no |
| `O_WEBSITE_AVAILABLE` | 3 | 8 | **yes — `Q_EXISTING_RULE`** |
| `S_WEBSITE_AVAILABILITY` | 3 | 8 | **yes — `Q_EXISTING_RULE`** |
| `S_REGIONAL_FAILOVER` | 3 | 8 | no |

**[EXECUTED]** Median path length across all 14 roots is **2–3 questions**; mean **~3.6**. This is genuinely
minimal for a one-outcome session, and directly supports "fewest defensible questions" as an achieved property of
the *content*, not just an aspiration — **with one reproducible exception** (bottom two rows), which is the subject
of §7.6/§13: the only two roots that don't terminate cleanly are exactly the two whose path includes an
evidence-gated, never-user-answerable decision (`Q_EXISTING_RULE`, gated on `E_ALERT_INVENTORY`).

### 5.3 No starvation under good-faith answering

Repeatedly answering every `activeRound` in full for `S_WEBSITE_AVAILABILITY` produces this exact, bounded
round sequence **[EXECUTED]**:

```
round 1: Q_CRITICAL_ROUTE, Q_ALERT_PLACEMENT
round 2: Q_IDLE_BEHAVIOR, Q_ALERT_STATES, Q_LATENCY
round 3: Q_MISSING_EVIDENCE, Q_ALERT_RECIPIENT, Q_ALERT_SEVERITY
```

No question is pushed out indefinitely; the cap-of-3 just paces delivery. Starvation only appears once a question
is *not* answered in good faith (declined/unknown) — see §7.6 and §8 case 19, which is the adversarial case that
actually breaks this.

### 5.4 Minimality vs. a conversational baseline

`healthmodel-plan/SKILL.md:124-130` **[OBSERVED]** specifies a comparable minimality discipline for the *production*
skill: ask only in **one round**, with a **proposed answer for each question**, and a hard three-question fallback
script when there is no workload context at all (`SKILL.md:124-130`, the literal "I need three things" script).
Independently, the two systems converged on the same shape — small, prioritized, proposal-carrying rounds — which
is reassuring cross-validation **between two independently-authored first-party artifacts**, not between AI agents.

---

## 6. Data format, query surface, and extensibility

### 6.1 Format choice

The question graph is one static, versioned JSON document (`graph.json`, 3,710 lines / 114 KB) validated at import
time by a hand-written TypeScript structural checker, not JSON Schema/Zod/ajv (`data.ts`) **[OBSERVED]**. This is a
deliberate, defensible choice for this layer: the invariants that matter most (no cross-kind field bleed — a
`question` node is rejected if it also carries `workloadClasses`, `data.ts:142-150` — and the cross edge-direction
rule of §3.3) are not natively expressible in plain JSON Schema without `if/then/else` sprawl, and TypeScript type
guards double as the exact runtime check and the exact compile-time type. The cost is to this one file; a second,
independent consumer (e.g., a Python agent) would have to reimplement the same ~250 lines rather than pointing a
schema validator at a `.schema.json`. This is a genuine extensibility/queryability trade-off, not a defect — flagged
in §11 as a boundary decision to make explicitly rather than silently.

### 6.2 Query surface

There is no query *language* — the "query API" is a small set of pure functions taking the whole graph and
returning filtered views: `outcomeMatches`, `scenarioMatches`, `pathNodeIds`, `questionPlan`, `decisionTrace`,
`connectedEdges` (`model.ts`, §5.1). This is adequate for a graph of this size (97 nodes) held entirely in memory,
and it composes well — `questionPlan` takes an arbitrary `ReadonlySet<string>` path, not a single root, so a caller
*can* union `pathNodeIds` across multiple roots to get a genuinely multi-outcome plan (confirmed live, §8 case 14).
The reference UI never exercises this composition (`QuestionGraphApp.tsx` carries a single `focusId`), which is a
UI limitation, not a model limitation — worth distinguishing precisely, because "the system can't do hybrid" would
be a false conclusion from reading the UI alone.

### 6.3 Extensibility: what's open, what's closed, what's actually missing

**Positive, executed findings:**
- Adding a brand-new workload class and a gated outcome referencing it is **accepted cleanly** by the real
  validator: `parseQuestionGraph({...graph, workloadClasses: [...,{id:"iot",...}], nodes:[...,{id:"O_DEVICE_ONLINE",
  kind:"outcome", workloadClasses:["iot"], ...}]})` returns without throwing **[EXECUTED]**.
- The same mutation but referencing a **non-existent** workload class is **rejected**: `THROWS: "The question graph
  does not match schema 2.0.0."` **[EXECUTED]** — referential integrity holds under extension.
- Resource ARM types work the same way: the `resources` array is the single source of truth, and
  `resourceRequirements.anyOf` is checked against it (`data.ts:295`), so adding a new Azure resource type is a
  pure, additive, single-array edit.

So: **extension by addition is structurally safe.** This is a real, verified strength.

**Negative, executed findings — the taxonomy has outpaced the content:**

`workloadClasses` already lists all the types the brief asks about, verbatim: `interactive` (spa / server-rendered /
static), `api` (rest / graphql / grpc), **`mcp`** (remote / local), **`middleware`** (gateway / integration),
**`capability`** (service / embedded), `workflow` (queue / event / orchestrated), `data` (streaming / etl / batch),
`batch` (scheduled / on-demand), `ai` (model / grounded / orchestration), `other`
(`graph.json`, `workloadClasses`) **[OBSERVED]**. But only 6 scenarios and 8 outcomes exist, and their coverage of
the newer classes is thin. Executing `outcomeMatches`/`scenarioMatches` at zero selected resources for every class
**[EXECUTED]**:

| workloadClass | Outcomes offered (0 resources selected) | Scenarios offered (0 resources selected) |
|---|---|---|
| `interactive` | `O_WEBSITE_AVAILABLE`, `O_COMPLETE_CHECKOUT` (+generic) | `[]` |
| `api` | `O_WEBSITE_AVAILABLE`, `O_FINISH_JOBS`, `O_FRESH_DATA` (+generic) | `[]` |
| `workflow` | 6 outcomes | `[]` |
| `data` | 5 outcomes | `[]` |
| `batch` | 5 outcomes | `[]` |
| `ai` | 6 outcomes | `[]` |
| `mcp` | 5 outcomes | `[]` |
| **`middleware`** | **3 outcomes** (`WEBSITE_AVAILABLE`, `REGIONAL_CONTINUITY`, `FINISH_JOBS` — none AI/data/batch) | `[]` |
| `capability` | 5 outcomes | `[]` |

`middleware` is confirmed, by direct execution, to be the most under-served class in the current content — a
concrete, falsifiable extensibility gap, not a guess. No scenario or resource entry yet distinguishes an API
Management gateway, a Logic Apps/Durable Functions orchestration (implied by the `workflow.orchestrated`
architecture flavor that already exists in the taxonomy), or dedicated MCP-hosting infrastructure, even though the
*labels* for these already exist. **This is exactly the "taxonomy ahead of content" pattern**: someone extended
`workloadClasses` to match the brief's own list before extending `resources`/`scenario`/`outcome` to match — i.e.,
the schema's extensibility mechanism was already exercised mid-flight and is only half-finished.

**Confirmed applicability-default risk:** `O_WEBSITE_AVAILABLE`, `O_REGIONAL_CONTINUITY`, and
`O_AZURE_SQL_AVAILABILITY` have **no `workloadClasses` restriction at all**, so the permissive default
(§2.3 — undefined means universal) surfaces "Website is available" as a candidate outcome for `batch`, `ai`,
`capability`, `mcp`, `workflow`, and `data` workload classes, **even with zero resources selected**
(`outcomeMatches(nodes, new Set(), "batch")` includes `O_WEBSITE_AVAILABLE` — **[EXECUTED]**, reproduced for all 7
non-interactive classes tested). A batch job or managed-AI backend plausibly has no "website" at all. This is a
concrete, executed counterexample to "applicability predicates are correctly scoped," not a style complaint — see
§8 case 1 and §11's recommended lint rule (every outcome must declare *some* applicability predicate unless
explicitly tagged universal).

---

## 7. Provenance and response lifecycle (core section)

### 7.1 State inventory

Five orthogonal fields together describe a question node's provenance and lifecycle status. None is redundant; each
answers a different question:

| Field | Values | Answers |
|---|---|---|
| `answerState` | `unanswered` · `answered` · `unknown` · `declined` | *Did the respondent give a usable value?* |
| `resolutionChannel` | `inventory` · `reader` · `measurement` · `assumption` · `user` | *Who/what is authoritative for this value?* |
| `proposalMode` | `none` · `prefill` · `assumption` | *Does the UI pre-populate a value, and can it be auto-accepted?* |
| `resolution` (node-level, shared with every kind) | `resolved` · `available` · `open` · `proposed` | *Is this node's content settled at all, independent of who answered it?* |
| `evidenceState` (on `evidence` nodes the question may `dependsOn`) | `observed` · `absent` · `denied` · `unsupported` · `unknown` | *What did an automated Reader find, if anything?* |

**[OBSERVED, `types.ts:13-20`]**. The planner's two central predicates read across several of these at once:

```ts
// model.ts:146-161
function isSuppressed(node, index) {
  return node.resolution === "resolved" ||
    node.answerState !== "unanswered" ||
    (node.proposalMode === "assumption" && node.resolutionChannel === "assumption") ||
    (node.suppressedByAbsentEvidence ?? []).some(id =>
      index.get(id)?.kind === "evidence" && index.get(id)?.evidenceState === "absent");
}
function isSatisfied(node) {
  if (node.answerState === "unknown" || node.answerState === "declined") return false;
  return node.answerState === "answered" ||
    node.resolution === "resolved" ||
    (node.proposalMode === "assumption" && node.resolutionChannel === "assumption");
}
```
**[OBSERVED]** — the asymmetry is exact and intentional: **every terminal `answerState` suppresses** (stop asking),
but **only `"answered"` (or an auto-accepted assumption) satisfies** (unblock dependents). `"unknown"` and
`"declined"` are suppressing-but-not-satisfying — a deliberate design for "we won't nag you about this again," with
a side effect analyzed in §7.6.

### 7.2 Transition diagram (as implemented today)

```mermaid
stateDiagram-v2
    [*] --> unanswered
    unanswered --> answered: user supplies a value\n(no code path exists yet — §4.3)
    unanswered --> unknown: user can't determine it
    unanswered --> declined: user won't answer it
    answered --> [*]: satisfies dependents, suppressed
    unknown --> [*]: suppressed, NOT satisfying\n(dependents stay blocked forever)
    declined --> [*]: suppressed, NOT satisfying\n(dependents stay blocked forever)
    unanswered --> [*]: duplicate suppressed by a\nhigher-priority sibling's terminal state\n(cross-path, graph-global — §7.4)

    note right of unknown
      No transition out of unknown/declined
      exists in model.ts. This is the
      dead end documented in §7.6/§13.
    end note
```

This diagram is a faithful rendering of `model.ts:146-161` plus the planner loop (`questionPlan`,
`model.ts:190-234`) — every arrow corresponds to a branch I traced in the source and (where marked) confirmed by
execution, not an assumption about intended behavior.

### 7.3 Legal guards (preconditions on each transition)

| Transition | Guard that must hold | Source |
|---|---|---|
| A question enters `ready` | Every `dependsOn` id is "dependency-satisfied": a question dependency needs its **`decisionKey`** (not node id) in the satisfied set; an evidence dependency needs `evidenceState ∈ {observed, absent}` **and** `resolution ∈ {resolved, available}`; any other kind needs `resolution ∈ {resolved, available}` | `model.ts:163-174` |
| A question enters `activeRound` | Must be in `ready`, **and** rank in the top 3 by the cost function (§2.2) among all currently-ready questions on this path | `model.ts:216,235` |
| A question is merged into one canonical node | All nodes sharing its `decisionKey`, within the current `path`, are equivalents; the **highest-ranked** becomes representative, its `gap_refs` absorb the others' | `model.ts:176-188,211-215` |
| A question (or its whole decisionKey group) is suppressed | **Graph-global**, not path-scoped: suppression is computed once over *every* node in the graph sharing that `decisionKey`, then applied to every path that reaches it (§7.4) | `model.ts:191-193` |
| An evidence-gated question is hard-suppressed (not merely blocked) | Its `suppressedByAbsentEvidence` list names an evidence node whose `evidenceState === "absent"` specifically — **not** `denied`/`unsupported`/`unknown` | `model.ts:150-154` (confirmed live, §8 case 16/17) |
| Apply (a *different*, already-productionized lifecycle, cited as a legal-guard precedent) refuses | Live model's content-hash `Fingerprint` must equal the Task's captured `base` fingerprint | `docs/redesign/plan.md:164-168` |

### 7.4 Duplicate/merge semantics — and the scope it silently crosses

`mergeEquivalentQuestions` (`model.ts:176-188`) **[OBSERVED]** merges by `decisionKey`: the representative is the
top-ranked node (§2.2's cost function), and its `question.gap_refs` absorb every equivalent's `gap_refs`
(`model.ts:182-186`) — but **the loser's own `question` text, `widget`, and `rationale` are silently discarded**.
Confirmed by the existing test *"deduplicates questions by semantic decision key"*
(`model.test.ts:168-190`, passing): two nodes sharing `decisionKey: "same-decision"` at priorities 10 and 80 merge
into one node keeping the priority-80 node's full `question` object.

Critically, suppression-by-duplicate is **computed over the entire graph, not the current path**:

```ts
// model.ts:191-193
const suppressedDecisionKeys = new Set(graph.nodes.flatMap(node =>
  node.kind === "question" && isSuppressed(node, index) ? [node.decisionKey] : []));
```

This scans **every** node in the graph — including ones unreachable from the current root — before computing which
`decisionKey`s are suppressed. So answering a `decisionKey` while exploring outcome A **permanently suppresses it
while later exploring unrelated outcome B**, even if B is reached through a disjoint part of the graph. I confirmed
this is also *safe* in the one case the current content actually exercises it (§8 case 14 — `O_COMPLETE_CHECKOUT`
and `O_FINISH_BATCH` share **zero** `decisionKey`s, so no cross-contamination occurs today), but the mechanism
itself has no guard against a future content author giving an interactive-only decision (e.g., "workload.healthObjective")
the same `decisionKey` across two sub-flows that should legitimately have different answers (a public checkout path
with a 99.9% target and an internal batch path with a 95% target, say) — nothing in `data.ts` requires that
same-`decisionKey` nodes share widget type, scope, or compatible meaning. This is a genuine, if latent, modeling
gap: **`decisionKey` is a global fact key with no structural enforcement that reuse is intentional** (§8 case 25,
§11 recommendation 4).

### 7.5 Proposals vs. accepted answers

The schema already separates "the system suggests a value" from "the user accepted a value" along two axes that
must not be conflated:

- `proposalMode: "prefill"` only changes what the widget shows by default (`QuestionWidget.proposed`,
  `types.ts:52-76`); it does **not** change `answerState`. A pre-filled, unconfirmed suggestion is still
  `"unanswered"`.
- `proposalMode: "assumption"` **combined with** `resolutionChannel: "assumption"` is the one documented case where
  a proposal **auto-satisfies** without a human ever answering (`isSatisfied`, §7.1) — e.g. `Q_SIGNAL_WINDOW`, the
  only one of the 31 shipped questions using this combination (`graph.json`) **[OBSERVED]**. Every other assumption
  in this system remains a *default the user can still be asked to confirm*, not a silent commitment — matching the
  glossary's own rule: *"a proposal is not an answer until the user accepts it"* (`GLOSSARY.md:58-59`) **[OBSERVED]**.

What is genuinely missing: there is no distinct state for *"the system proposed X, the user is currently reviewing
it,"* vs. *"the user actively typed/selected X."* Both would show as `answerState: "answered"` once committed —
acceptable for most purposes, but it means an audit trail cannot currently distinguish "accepted the default" from
"overrode it," which matters for evaluating whether `proposalMode: "prefill"` values are actually any good (§9).

The React export function (`exportReview`, `QuestionGraphApp.tsx:118-134`) only ever serializes the **rating**
side-channel (a human curator's 1–5 usefulness score + note on a node, `ratings.ts:1-20`) plus a snapshot of the
*current* plan — it is a review artifact for the graph's authors, not a record of a workload owner's real answers.
Confirmed: `RatingForm`'s only `onSave` writes to `localStorage` under key `health-model-question-graph.ratings.v1`
(`ratings.ts:3`), unrelated to any node's `answerState`.

### 7.6 Unknown/declined/skipped outcomes — the dead end, proven by execution

This is the report's central, most load-bearing finding, so it is stated as a reproducible experiment rather than a
claim.

**Experiment 1 — vary one evidence node's state, hold everything else fixed**, and trace where the one question
that depends on it (`Q_EXISTING_RULE`, gated on `E_ALERT_INVENTORY`) ends up, on the `O_WEBSITE_AVAILABLE` path
**[EXECUTED, real `questionPlan`]**:

| `E_ALERT_INVENTORY.evidenceState` | `Q_EXISTING_RULE` ends up | Recoverable? |
|---|---|---|
| `observed` | blocked (on unanswered sibling questions, unrelated to evidence) | yes, by answering siblings |
| `absent` | **suppressed** (treated as "nothing to ask") | n/a — correctly resolved |
| `denied` | **blocked**, by `["E_ALERT_INVENTORY", Q_ALERT_PLACEMENT, Q_ALERT_STATES"]` | **no — stuck forever** |
| `unsupported` | **blocked**, same list | **no — stuck forever** |
| `unknown` | **blocked**, same list | **no — stuck forever** |

Three of five possible evidence outcomes leave the dependent question permanently blocked, because
`dependencyIsSatisfied` only accepts `evidenceState ∈ {observed, absent}` for evidence dependencies
(`model.ts:166-170`), and **evidence nodes are never user-answerable** (`sourceClass: "reader"` throughout —
`healthmodel-analyze/SKILL.md` and `GLOSSARY.md` both describe Reader evidence as automated, read-only). There is
no state-machine transition that promotes a `denied`/`unsupported`/`unknown` evidence blocker into something a human
can resolve directly. The only real fix is out-of-band (someone grants an RBAC role, or the workspace deploys the
resource) and a Reader re-check — neither is represented as a reachable state transition.

**Experiment 2 — decline the very first question instead of answering it**, on the same root, otherwise
always-answer **[EXECUTED, real `questionPlan`]**:

```
round 0: active = Q_CRITICAL_ROUTE, Q_ALERT_PLACEMENT, Q_HEALTH_OBJECTIVE
         (Q_CRITICAL_ROUTE declined; the other two answered)
round 1: active = Q_ALERT_STATES
         (answered)
round 2: active = []   <-- empty: planner reports "no ready questions"
         blocked = Q_IDLE_BEHAVIOR, Q_MISSING_EVIDENCE, Q_ALERT_RECIPIENT, Q_EXISTING_RULE, Q_ALERT_SEVERITY
```

**One declined answer, two rounds later, silently produces a session with an empty ready-queue and five
permanently blocked decisions.** Since the UI's only implemented "are we done" signal is an empty ready queue
(§2.4), **this session is indistinguishable from a successfully completed one** by that signal alone — a textbook
false-complete state, reproduced by running the actual planner, not hypothesized. This is the report's strongest
counterexample (elaborated in §13) and the one concrete defect the recommendation in §11 is built to close.

### 7.7 Idempotency

The planner is a pure function of `(graph, path)` — calling `questionPlan` twice on an unchanged graph returns
`===`-different but structurally identical output (new arrays, same contents, same order), with no side effects
and no hidden counters (`model.ts:190-241`, confirmed by reading — it allocates fresh `Map`/`Set`/arrays every call
and reads nothing but its two arguments) **[OBSERVED]**. This gives the *read* side of the system idempotency "for
free" — a desirable, already-present property worth preserving in any extension. The *write* side (an answer
mutation) does not exist yet (§4.3), so idempotency of **answering** is an open design question, not yet an
observed property — addressed as a design requirement in §11 (an `AnswerEvent` must be safe to re-deliver: the same
`(decisionKey, value, causationId)` applied twice must not double-count or flip state).

### 7.8 Replay and audit requirements

No replay mechanism exists for question-graph answers (none exist to replay, §4.3), but this exact codebase already
runs a working replay-capable append log **one layer over**, for Task activity:

> *"`ActivityEvent = { seq, ts, kind, summary, payload }` ... Appended to the Task's event blob and fanned out over
> SSE. `GET .../events` replays from `Last-Event-ID`."* (`docs/redesign/plan.md:151-162`) **[OBSERVED]**

This is a directly reusable, already-production idiom: monotonic `seq`, timestamp, discriminated `kind`, append-only
blob (`events.jsonl`), replay via a cursor (`Last-Event-ID`). §11 proposes an `AnswerEvent` log with the identical
shape rather than inventing a new one. Audit requirements that follow directly from how this repo already treats
provenance-bearing data:

- **Who/what is authoritative** must be recorded per value, not just per node — the existing `resolutionChannel`
  enum is already this field; an event-sourced version must carry it per event, not just per current-snapshot node.
- **Why** must be recorded: the production builder's `TaskResult.builderAnalysis.plan.decisions[]` already requires
  `{ choice, reason, basis: "inventory"|"measurement"|"assumption"|"userInput", resourceIds }` per design decision
  (`docs/redesign/plan.md:93`) **[OBSERVED]** — a `reason` string and a `basis` enum are already a contractual,
  schema-validated requirement for the sibling "builder" decision system. Note the near-duplicate vocabulary drift:
  `basis` here uses `userInput` (one word) where the question-graph's `resolutionChannel` uses `user`, and has no
  `reader` value at all, while `resolutionChannel` has no `measurement`... wait — both actually include
  `measurement`; the real drift is `basis: inventory|measurement|assumption|userInput` (4 values, no `reader`) vs.
  `resolutionChannel: inventory|reader|measurement|assumption|user` (5 values) — two independently-evolved,
  almost-but-not-quite-compatible provenance vocabularies in the same codebase. Flagged as a concrete unification
  target in §11.
- **Sessions are never deleted, by construction** — true today for the production Session store
  (`docs/redesign/plan.md:410`, *"No delete path exists, so Sessions are never deleted by construction"*) and
  independently stated as a design rule in the glossary (`GLOSSARY.md:131`, *"A Session is never deleted"*)
  **[OBSERVED, confirmed from two independent first-party sources]**. Any answer-event log should inherit this: no
  destructive delete, only new events (a correction is a new event that supersedes, never an edit-in-place).
- **Crash recovery guard** already exists as a precedent: *"A Task left `running` by a restarted web app is marked
  `failed` with code `interrupted` at startup"* (`docs/redesign/plan.md:60`) **[OBSERVED]** — the same idiom
  (a definite, recorded terminal state on restart, rather than leaving an ambiguous "running forever" record)
  applies directly to an abandoned round of planning questions.

### 7.9 Invalidation when scope changes — reusing the repo's own concurrency precedent

"Scope" here means `(workloadClass, architectureFlavor, selectedResourceTypes)` — the three inputs that gate
applicability (§2.3). Two distinct invalidation needs exist, and the current prototype only solves one of them:

1. **Recomputing relevance** (which nodes are even "on path" right now) is already handled correctly, *for free*,
   because `pathNodeIds`/`outcomeMatches`/`scenarioMatches` are pure functions of the *current* scope, recomputed on
   every UI interaction (`toggleType`, `QuestionGraphApp.tsx:98-113`) — there is no stale cache to invalidate because
   nothing is cached. Confirmed live: toggling resource types off correctly demotes a `"ready"` scenario back toward
   `"candidate"`/`"explore"` on the very next render, since `scenarioState` (`model.ts:44-49`) is recomputed, not
   memoized across scope changes **[INFERRED from the pure-function property directly observed in `model.ts`, and
   the test-covered monotonicity of `scenarioState` in `model.test.ts:65-71`]**.
2. **Recognizing that a *previously given answer* was given under a scope that no longer holds** is **not**
   handled — there is no timestamp, scope snapshot, or hash recorded alongside `answerState`. If a user answers a
   decision while exploring `workloadClass="interactive"`, then changes to `workloadClass="batch"`, then back to
   `"interactive"`, the stale answer would silently "still count" if a persistence layer existed naively keyed only
   by node id or `decisionKey` (§4.3 confirms no such layer exists yet to even demonstrate this, so this is squarely
   a **forward-looking requirement**, not an observed bug).

The fix does not need to be invented: this repository already runs **exactly this problem**, solved, one layer up.
The web app computes a **content-hash `Fingerprint`** over the normalized live model (*"SHA-256 over the normalized
model: entities, signal definitions and relationships sorted by name, with system fields removed... Apply refuses
when the live fingerprint differs from the Task's base"*, `docs/redesign/plan.md:164-168`) **[OBSERVED]** — i.e.,
a proposed change is tagged with the hash of the scope it was computed against, and reuse is **refused**, not
silently allowed, when that hash no longer matches. §11 proposes the identical mechanism for answer events: stamp
every `AnswerEvent` with a hash of `(workloadClass, architectureFlavor, sorted selectedResourceTypes)` at answer
time, and treat a scope-hash mismatch at read time as "stale — reconfirm," never as silent reuse or silent deletion.
This is additionally consistent with the Cosmos DB precedent in this same codebase for concurrent writes — *"reads
the document, runs a calculation on it and writes with the ETag it read as a precondition, starting over when
another write came first; callers never see a conflict"* (`docs/adr/0013-playground-state-in-cosmos-db-serverless.md`)
**[OBSERVED]** — optimistic-concurrency-by-precondition is this codebase's house style, applied at least twice
already (Cosmos ETag, model Fingerprint); an answer-scope hash would be a third, consistent instance, not a new
pattern.

### 7.10 Recommended extended lifecycle

```mermaid
stateDiagram-v2
    [*] --> unanswered
    unanswered --> proposed_shown: proposalMode != none\n(display-only, no state change)
    proposed_shown --> unanswered
    unanswered --> answered: AnswerEvent{value, scopeHash, channel, reason?}
    unanswered --> unknown: AnswerEvent{outcome:"unknown", reason}
    unanswered --> declined: AnswerEvent{outcome:"declined", reason}
    answered --> stale: scopeHash mismatch at read time  **[RECOMMENDATION — new]**
    unknown --> escalated: N denied/unsupported/unknown\nevidence reads on a blocked dependent,\nor explicit user request  **[RECOMMENDATION — new]**
    declined --> escalated: user revisits via "not asked now" list
    escalated --> answered: user answers directly,\nbypassing the evidence gate
    stale --> answered: user reconfirms under new scope
    stale --> unanswered: user withdraws the stale answer
    answered --> [*]: satisfies dependents
    unknown --> [*]: suppresses, not satisfying (today's behavior, unchanged)
    declined --> [*]: suppresses, not satisfying (today's behavior, unchanged)
```

Everything left of the **[RECOMMENDATION — new]** markers is today's implemented behavior (§7.2); everything right
of them is new. Note this deliberately does **not** change `answered`/`unknown`/`declined`'s existing suppression
semantics — it only adds two previously-impossible exits (`stale`, `escalated`) so the graph can make forward
progress instead of dead-ending. `escalated` specifically targets §7.6's proof: once a blocked question's *only*
blockers are evidence nodes stuck at `denied`/`unsupported`/`unknown` (not other unanswered questions), the planner
should offer it to the user directly rather than hiding it in `blocked` forever.

---

## 8. Adversarial corpus and simulation results (25 cases)

Required workload coverage (interactive/SPA/MVC/static, API/REST/GraphQL, MCP hosting, middleware, capability,
workflow/queue, ingestion, batch, managed AI, hybrid, sparse/resource-free, denied/partial evidence, changing scope,
contradictory input) plus schema-mutation cases. Every row is **[EXECUTED]** against the real `model.ts`/`data.ts`
unless marked otherwise; "existing test" means I am citing a pre-existing, independently-authored test I read and
confirmed passing, not one I wrote.

| # | Case | Method | Result |
|---|---|---|---|
| 1 | Interactive/SPA, zero resources | `outcomeMatches` | `O_WEBSITE_AVAILABLE` offered — appropriate here |
| 2 | Interactive/MVC, identical resources to #1 | grep `architectureId` in `model.ts`/`data.ts` | **0 matches** — architecture flavor is inert; #1 and #2 are indistinguishable to the planner (§2.3) |
| 3 | Static site, zero resources | `scenarioMatches("interactive", ∅)` | `[]` — no scenario speculation without evidence (correct, by design) |
| 4 | API/REST, Container App + SQL | round-driver on a REST-shaped path | Converges; see §5.2 |
| 5 | API/GraphQL, identical resources | same inertness check as #2 | Same finding, second workload class |
| 6 | MCP hosting (remote), zero resources | `outcomeMatches("mcp", ∅)` | 5 outcomes, 0 scenarios — no MCP-specific scenario/resource exists yet (§6.3) |
| 7 | Middleware (gateway), zero resources | `outcomeMatches("middleware", ∅)` | **3 outcomes only — sparsest class tested** (§6.3) |
| 8 | Capability (shared service), zero resources | `outcomeMatches("capability", ∅)` | 5 outcomes, 0 scenarios |
| 9 | Workflow/queue, Service Bus selected | round-driver on `S_ASYNC_WORK` | 2 rounds / 3 questions, terminates cleanly |
| 10 | Workflow (event-driven), zero resources | `outcomeMatches("workflow", ∅)` | 6 outcomes, 0 scenarios |
| 11 | Data ingestion, Event Hubs selected | round-driver on `S_DATA_INGESTION`; cross-checked against existing test `data.test.ts:94-100` | 2 rounds / 2 questions |
| 12 | Batch (scheduled), Batch/Functions selected | round-driver on `S_BATCH_WORK` | 2 rounds / 3 questions |
| 13 | Managed AI (hosted model), Cognitive Services selected | round-driver on `S_MANAGED_AI`/`O_GROUNDED_AI` | 2 rounds / 4 questions |
| 14 | **Hybrid**: interactive checkout + batch job together | union `pathNodeIds` for both outcomes, call `questionPlan` on the union | Paths fully disjoint (0 shared nodes, 0 shared `decisionKey`s) — composition is safe here, **but** the global `activeRound` cap of 3 is shared across both flows, so answering one flow's questions can crowd out the other's in a given round (concrete fairness gap, no per-flow guarantee exists) |
| 15 | **Sparse/resource-free**, all 9 workload classes | `scenarioMatches(class, ∅)` for every class | **`[]` in all 9 cases** — confirms scenarios strictly require ≥1 matching resource type everywhere, by design |
| 16 | **Denied evidence** (RBAC denial on alert inventory) | set `E_ALERT_INVENTORY.evidenceState = "denied"`, replan | `Q_EXISTING_RULE` permanently blocked (§7.6, experiment 1) |
| 17 | **Unsupported evidence** (e.g. PromQL can't run here) | same, `evidenceState = "unsupported"` | Identical permanent block — generalizes beyond RBAC |
| 18 | **Changing scope down** mid-session (deselect a resource type) | re-run `scenarioState` with a smaller selected-type set | Correctly demotes `ready → candidate/explore` (pure recomputation, §7.9.1) |
| 19 | **Contradictory/declined-cascade**: decline the first active-round question, answer the rest | full round-by-round replay, declining `Q_CRITICAL_ROUTE` | **Ready queue empties after round 2 while 5 questions remain permanently blocked — false-complete state** (§7.6, experiment 2; the report's central finding, §13) |
| 20 | **Schema version drift** (additive 2.1.0) | `parseQuestionGraph({...graph, schema_version:"2.1.0"})` | **Hard rejected** — zero version tolerance (§6.1, §11) |
| 21 | **Additive extension** (new `iot` workload class + gated outcome) | `parseQuestionGraph` on a mutated copy | **Accepted cleanly** — positive extensibility confirmation |
| 22 | **Malformed extension** (outcome references non-existent workload class) | `parseQuestionGraph` on a mutated copy | **Rejected**, referential integrity holds |
| 23 | **Priority starvation under full cooperation** | repeated-answer driver on `S_WEBSITE_AVAILABILITY`, recording every round's membership | No indefinite starvation; bounded 3-round progression (§5.3) |
| 24 | **Cross-branch duplicate/merge** (same decision reachable via 2 paths) | existing tests `model.test.ts:168-190,192-221,223-244` | Confirmed: highest-priority representative wins, `gap_refs` union, any terminal duplicate suppresses the whole group graph-globally (§7.4) |
| 25 | **Provenance-vocabulary drift** (builder `basis` vs. question-graph `resolutionChannel`) | direct citation comparison | `docs/redesign/plan.md:93` vs. `types.ts:19` — two overlapping-but-distinct 4/5-value enums for "what kind of source is this" in the same codebase (§7.8) |

**Proxy metrics, honestly scoped:**

- *Question count / query cost*: directly measured, §5.2 table (0–8 per root, median 2–3; 1 `questionPlan` call per
  round, so query cost equals round count, 0–3 in all 14 roots tested).
- *Burden*: `answerBurden` sums to 50 across 31 questions (mean 1.61/5); the costliest path (`O_WEBSITE_AVAILABLE`,
  9 distinct questions across 3 rounds) sums to 14 (mean 1.56/5) — no evidence of a high-burden outlier path.
- *False-applicability rate*: proxied by case 1/§6.3 — `O_WEBSITE_AVAILABLE` surfaced as applicable in **7 of 7**
  non-interactive, non-web-like classes tested at zero resources. This is a real, counted rate on this corpus, not
  an estimate, but it is a proxy (no human-labeled gold set exists to compute true recall/precision — §9 proposes
  building one rather than fabricating a number here).
- *Ambiguity*: proxied by case 25 (vocabulary drift) and §7.4 (no widget-compatibility check on `decisionKey`
  reuse) — both are structural gaps that *permit* ambiguity, counted as present/absent per rule rather than scored
  continuously.
- *Decision recall / information gain*: **cannot be honestly computed without a human-authored gold checklist per
  workload packet** (what a competent reliability engineer would have asked, independent of this tool). I did not
  fabricate a number for this. §9 specifies the harness needed to produce one.

---

## 9. Completeness and evaluation protocol

### 9.1 Why "ready queue empty" is not completeness

Proven in §7.6/§8 case 19: `ready = ∅` is reachable with `blocked ≠ ∅` and no further automatic transition possible.
A sound completeness predicate must distinguish *"nothing left to ask"* from *"nothing left to ask, but also
nothing resolved."* Proposed predicate:

> A plan is **complete** for a path iff `ready = ∅` **and** every node in `blocked` is blocked **only** by
> dependencies that are themselves terminal-and-escalated (§7.10's `escalated` state) or by nodes outside the
> current path's scope. A plan is **stalled**, not complete, if `blocked ≠ ∅` and any blocker is a live,
> non-escalated `unanswered`/`unknown`/`denied`/`unsupported` evidence or question node.

This is directly computable from the existing `QuestionPlan.blockedBy` map (`types.ts:148-155`) with no schema
change — only the stopping *rule* changes, not the data.

### 9.2 Evaluation harness (proposed protocol — not run in this report)

1. **Gold checklist corpus**: for each of the 12 required workload archetypes (§8), have a human reliability
   engineer independently write the checklist of decisions a competent review would require, *before* looking at
   the tool's output (avoids anchoring). This is the missing ingredient for a real decision-recall number (§8's
   honest gap).
2. **Metrics per packet**: decision recall (gold decisions actually surfaced ÷ gold decisions total), false
   applicability (surfaced decisions judged inapplicable by the human ÷ surfaced decisions), question count, total
   `answerBurden`, rounds (query cost), and — new, from §7.6 — **stalled-session rate** (fraction of simulated
   sessions that reach `ready=∅` with `blocked≠∅` under a decline-some-questions policy, not just a cooperative one).
3. **Frozen holdout**: reserve a stratified ~20% of real Design-Task sessions (by workload class) that are **never**
   used to tune `graph.json` content; measure only on this set for any go/no-go decision.
4. **Prospective shadow test**: run the structured graph in parallel with the existing conversational
   `healthmodel-plan` skill on real sessions, without surfacing it to users; compare its question set against the
   gaps the conversational skill's own `modelspec.md` output records (`research/lookup | user input | assumption`
   rows, `healthmodel-plan/SKILL.md:72`) as an independent, already-production baseline for "what should have been
   asked."
5. **Adoption threshold (proposed, conservative)**: cut over only when, on the frozen holdout, stalled-session rate
   is 0% (every session either completes or reaches an explicit `escalated` state the user acted on) **and**
   decision recall is non-inferior to the conversational baseline's gap list, evaluated by an evaluator who did not
   author the graph content.

This section is explicitly a **protocol recommendation**, not a result — I did not have real session traffic to
run it against in this task.

---

## 10. The meta-layer question

**Does a meta-layer exist, and where is its boundary?** Yes — not hypothetically; one is already running in this
exact repository, and its boundary is observable:

- **Layer A — graph authoring/curation (the meta-layer, already real):** `schema_version`, the node/edge taxonomy,
  `questionGraph.research` (8 model-attributed lenses, §4.2), and the `Ratings`/`exportReview` human-curation
  workflow (`QuestionGraphApp.tsx`, `ratings.ts`). Its job is to decide **what questions could ever be asked, and
  whether the graph content is good** — a design-time, human-and-multi-model-reviewed artifact.
- **Layer B — runtime decision collection (specified, not yet built):** a per-session store of real answers against
  a real workload, with provenance, staleness, and audit requirements (§7). Its job is to decide **what was
  actually answered, by whom, under what scope, and whether the resulting model is trustworthy enough to deploy.**
- **Layer C — the production conversational skill (already real, parallel track):** `healthmodel-plan`/`healthmodel-build`,
  which solves roughly Layer B's job today, informally, in prose.

The brief's "possible meta-layer" question is best answered as: **keep Layer A exactly where it is (design-time,
versioned, human-reviewed, multi-source-attributed) and do not let it touch live workload data; build Layer B as
the thin, append-only runtime described in §11; and treat Layer C as the thing Layer B must be shadow-tested
against (§9.2) before any cutover, not as a layer to delete.** Conflating A and B — e.g., writing live answers
directly onto `graph.json`'s nodes — would corrupt the one artifact (A) that is supposed to be stable, reviewable,
and shared across every workload, with data that is specific to one session. The clean boundary is exactly the one
`questionPlan`'s pure-function signature already implies: **Layer A is the `graph` argument (shared, versioned);
Layer B is the `path`/answer-store that is supplied per session and never written back into A.**

---

## 11. Recommendation: the smallest production-safe design

Ranked by leverage ÷ invasiveness; all reuse idioms already running in this codebase (§7.8–§7.9).

1. **Persistence boundary — append-only `AnswerEvent` log + derived per-`decisionKey` snapshot**, shaped exactly
   like the existing Task event/session contract (`docs/redesign/plan.md:398-405`):

   ```text
   <sid>/questionGraph/answers.jsonl        append-only, one AnswerEvent per line (never rewritten)
   <sid>/questionGraph/snapshot.json        { <decisionKey>: { value, answerState, resolutionChannel,
                                               scopeHash, sourceEventSeq, updatedAt } }  — a pure projection
                                               of answers.jsonl, rebuildable by replay, never hand-edited

   AnswerEvent = { seq, ts, decisionKey, questionId, outcome: "answered"|"unknown"|"declined",
                   value?, resolutionChannel, reason?, scopeHash, supersedesSeq? }
   ```

   This is the minimum: one append-only fact log (audit, replay, "who/why" — §7.8) plus one cheap, rebuildable
   snapshot (fast reads for the planner, mirroring `task.json` next to `events.jsonl`). No new infrastructure: it is
   the same blob container, same `.jsonl` append convention, same "never delete, only append" rule already governing
   Sessions (`docs/redesign/plan.md:410`, `GLOSSARY.md:131`).
2. **Escalation rule** (closes §7.6/§13): when a `blocked` question's only blockers are evidence nodes at
   `denied`/`unsupported`/`unknown` (not other unanswered questions), surface it to the user directly instead of
   leaving it in `blocked` indefinitely (§7.10's `escalated` state). Smallest version: a pure function over the
   existing `QuestionPlan.blockedBy` map, no schema change required.
3. **Scope-hash staleness** (closes §7.9.2): stamp every `AnswerEvent` with a hash of
   `(workloadClass, architectureFlavor, sorted selectedResourceTypes)`, reusing the exact `Fingerprint` technique
   already in production (`docs/redesign/plan.md:164-168`); treat a mismatch at read time as `stale`, never as
   silent reuse.
4. **Decision-key hygiene lint** (closes §7.4/§8 case 25): a `data.ts`-level check that nodes sharing a
   `decisionKey` also share `question.widget.type` (and ideally a declared scope tag), turning silent ambiguity
   into a load-time validator error, the same mechanism already used for every other invariant in `data.ts`.
5. **Tolerant schema-version comparison** (closes §6.1/§8 case 20): replace `schema_version !== "2.0.0"` with a
   semver-major check (`major(value.schema_version) !== 2`), matching the additive, backward-compatible evolution
   policy this codebase already documents elsewhere (*"Sessions that predate decision notes can still be opened and
   revised,"* `docs/redesign/plan.md` builder section) rather than the all-or-nothing policy currently hard-coded.
6. **Wire or remove architecture flavor** (closes §2.3/§6.3): either make at least one applicability predicate read
   `architectureId`, or remove it from the collected inputs until it does something — collecting an input with no
   effect is worse than not collecting it, because it implies a guarantee the system doesn't keep.
7. **Unify the provenance vocabulary** (closes §7.8/§8 case 25): reconcile `resolutionChannel` and the builder's
   `basis` into one enum used by both subsystems, since both already mean "what kind of source backs this decision."
8. **Content-only (no code) extensibility work**: close the `middleware`/`mcp` coverage gap (§6.3) by adding
   scenario/resource entries for API Management (gateway), and Logic Apps/Durable Functions (orchestrated workflow)
   — both already implied by existing `architectures` labels with no backing content.

Deliberately **not** recommended: replacing the hand-written `data.ts` validator with JSON Schema/Zod (§6.1's
trade-off is real but the current approach works and a rewrite is pure risk for no behavior change); building a
general query language (the pure-function surface already composes, §6.2); or touching Layer A's authoring/rating
workflow (§10) — none of today's defects live there.

---

## 12. Known non-goals and unresolved boundaries

- **[OPEN]** Whether `decisionKey` should become a composite key (e.g., `decisionKey + flowId`) to support
  legitimately-different answers to "the same" question across sub-flows of one hybrid workload (§7.4) is not
  resolved here — the current corpus has no case where two reachable nodes actually share a `decisionKey` across
  semantically different flows, so there is no *executed* counterexample forcing the change, only a structural risk.
  Recommendation 4 (lint) catches it when it first occurs; whether to also change the key's shape is a judgment call
  for whoever owns the content once a real collision appears.
- **[OPEN]** The per-round cap of exactly 3 (§5.1) is untuned against any real user-fatigue data; this report found
  no starvation or burden evidence against it (§5.3, §8 case 23) but also had no human subjects to test actual
  fatigue.
- **[OPEN]** Whether Layer B (§10) should live in the same Blob Storage account/session as Task storage, or be
  fully separate, is a deployment decision outside this report's evidence (both are consistent with the cited
  idioms).
- **Non-goal**: this report does not attempt to re-score or re-author `graph.json`'s content (which outcomes should
  exist, their exact wording) — only its state machine, persistence, and structural rules. Content gaps (§6.3) are
  flagged, not fixed.
- **Non-goal**: no code was changed, and no evaluation harness (§9.2) was actually run — it is specified, not executed.

---

## 13. Strongest remaining counterexample

**A pre-deployment (truly resource-free) workload is not actually well-supported end-to-end, despite the UI's own
promise.** The empty-state copy reads *"No live inventory is read. Choose only the types you know"*
(`QuestionGraphApp.tsx`, §2.4), implying the tool works before anything is deployed. But three of the 31 questions
(`Q_CRITICAL_ROUTE`, `Q_IMPACT`, `Q_REGIONS`) `dependsOn` a single evidence node, `E_RESOURCE_INVENTORY`
(`graph.json`), and §7.6/§8 case 16-17 proved by direct execution that **any** evidence state other than
`observed`/`absent` (i.e., exactly the `denied`/`unsupported`/`unknown` states that describe "nothing has been
deployed yet, so there is nothing to read") leaves the dependent question **permanently blocked**, with no path to
a user-answerable state. The shipped demo data happens to hard-code `E_RESOURCE_INVENTORY.evidenceState: "observed"`
(`graph.json`), which **masks this defect in the current fixture** — the three questions resolve fine *in the demo*
precisely because the demo never actually represents the "nothing deployed yet" condition its own UI copy claims to
support. A genuinely greenfield session, where that evidence node is honestly `unknown` (no inventory call can even
be attempted), would hit the exact permanent-block pattern of §7.6 on three separate decisions simultaneously, with
no escalation path — this is case 15 (§8) combined with experiment 1 (§7.6), and it is the one finding in this
report not yet closed by an existing passing test, because no test in the shipped suite sets
`E_RESOURCE_INVENTORY` to anything other than its demo default. Recommendation 2 (§11, escalation) is the fix; until
it exists, this report's position is that the pre-deployment/greenfield claim is **not yet proven true** by this
codebase's own tests, only assumed.

---

## 14. Autoresearch log

Tracking hypotheses tested, rejected, or confirmed, and why research stopped where it did.

| Round | Hypothesis tested | Method | Outcome |
|---|---|---|---|
| 1 | "The question-graph viewer is a live planning tool that mutates real answers" | Read `QuestionGraphApp.tsx` end to end | **Rejected** — it is a read-only catalog/rating tool; only `ratings` (node quality) are ever written (§7.5) |
| 1 | "Architecture flavor differentiates question applicability (e.g., SPA vs. MVC)" | Grep `architectureId` across `model.ts`/`data.ts` | **Rejected** — zero references outside UI gating state (§2.3) |
| 1 | "`schema_version` tolerates additive minor bumps" | Executed `parseQuestionGraph` with `"2.1.0"` | **Rejected** — hard string equality, zero tolerance (§6.1, §8 case 20) |
| 1 | "Adding a new workload class breaks the validator" | Executed an additive mutation | **Rejected (good news)** — accepted cleanly (§8 case 21) |
| 2 | "Unknown/declined answers eventually get revisited automatically" | Round-by-round replay with a declined first answer | **Confirmed false — they are a permanent dead end** (§7.6, the report's key finding) |
| 2 | "The round cap of 3 can starve a topic indefinitely under good-faith answering" | Full round-order replay on the largest path | **Rejected** — bounded, no starvation observed (§5.3, §8 case 23) |
| 2 | "Hybrid (multi-outcome) sessions are unsupported by the data model" | Union-path execution across two disjoint outcomes | **Rejected as stated** — composition works at the model layer; **refined** to "the global round cap creates a cross-flow fairness gap the UI never exercises, since it has no multi-root state" (§8 case 14) |
| 2 | "`O_WEBSITE_AVAILABLE`'s lack of a `workloadClasses` restriction is intentional, universal-by-design" | Compared against the 5 outcomes that *are* restricted (`O_COMPLETE_CHECKOUT`, `O_FINISH_JOBS`, `O_FRESH_DATA`, `O_FINISH_BATCH`, `O_GROUNDED_AI`), executed `outcomeMatches` for 7 non-web classes | **Downgraded from "likely bug" to "confirmed inconsistency"** — some outcomes clearly were restricted deliberately; three were not, with no evident rationale distinguishing them (§6.3) |
| 3 | "A pre-deployment, resource-free workload is fully supported, as the UI claims" | Traced `E_RESOURCE_INVENTORY` dependents against the evidence-state table from round 2 | **Rejected** — only masked by the demo fixture's hard-coded `observed` state (§13) |
| 3 | Searched for counterevidence to my strongest claim (§7.6) by checking whether any *existing* test already covers a non-`observed`/`absent` evidence state reaching a question dependency | Read `data.test.ts` in full, specifically the "Reader evidence" tests (`:122-146`) | The existing suite **does** test `denied`/`unsupported`/`unknown` against **dependency readiness** (`blocked` vs. `ready`) and confirms exactly my table (§7.6) — strengthens rather than contradicts the finding; no counterevidence found |

**Stopping reason:** round 3 searched specifically for primary-source counterevidence to the report's central claim
(§7.6/§13) and found the existing, independently-authored test suite corroborating it rather than contradicting it
— the strongest form of confirmation available without live user sessions (§9.2's harness would be the next
genuine escalation, but requires data this task does not have). No further round changed the ranking of
recommendations in §11. Research stopped here because an additional round would be re-deriving already-confirmed
findings rather than surfacing new material defects.

---

## 15. Primary sources

**Repository (first-party), this session's reads and executions:**
- `GLOSSARY.md` (terminology: Planning question, Workload class, Architecture flavor, Outcome, Scenario candidate,
  Health model diff, Session never deleted)
- `AGENTS.md` (system shape, contracts pointer, request-path ownership)
- `docs/healthmodel/plan.md`, `docs/healthmodel/modelspec.md` (live three-layer model instance, CORE)
- `docs/redesign/plan.md` (Task/TaskResult/HTTP API/Session store/Fingerprint/Activity event contracts)
- `docs/adr/0009`–`0014` (timeline tiling, one clock, history-by-tile, playground architecture, Cosmos DB ETag
  concurrency, long-poll)
- `src/agent/skills/healthmodel-plan/SKILL.md`, `healthmodel-design-rules/SKILL.md`, `healthmodel-analyze/SKILL.md`,
  `healthmodel-build/SKILL.md`
- `src/agent/src/contracts/task-result.schema.json`, `model-resources.schema.json`
- `src/web/ui/src/questionGraph/{types,model,data,ratings}.ts`, `{model,data,ratings}.test.ts`,
  `QuestionGraphApp.tsx`, `graph.json` — read in full, and **executed** (via Node 26 native TS import, `tsx`, and
  `npx vitest run`, all read-only, zero files written or modified)

**External primary sources:**
- Microsoft Learn, *Azure Monitor health model concepts* —
  <https://learn.microsoft.com/en-us/azure/azure-monitor/health-models/concepts>
- Microsoft Learn, *Configure health rollup in an Azure Monitor health model* —
  <https://learn.microsoft.com/en-us/azure/azure-monitor/health-models/rollup>

**Explicitly not used as evidence:** sibling research reports `01`–`08` and `09`–`18` in this directory. Their
existence and titles (via `questionGraph.research`, §4.2) are noted as context only; no claim in this report rests
on their content or on agreement with them.
