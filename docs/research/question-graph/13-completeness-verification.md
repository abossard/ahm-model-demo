# Planning obligation ledger: a verifiable question system

**Date:** 2026-11-30. **Scope:** the local health-model planning question system in `ahm-model-demo` and the planner contract in `healthmodel-skills`. This report does not authorize Azure writes and does not change code.

**Status labels used below:** *Observed* means measured in a file, test, or fetched primary page. *Inferred* means a conclusion from those observations. *Recommended* means a design choice. *Unresolved* means a boundary the sources do not settle.

## Recommendation

Build the smallest planning system as three documents and six pure queries, not as a bigger question graph.

1. A versioned **catalog** is the only meta-layer. It stores workload classes, architecture flavors, outcome templates, scenario patterns, and obligations. Users do not edit it.
2. An append-only **ledger** stores one planning session: selectors, evidence observations, answers, authorized assumptions, exclusions, and invalidations.
3. The existing `request_for_answers` document, schema `1.0.0`, stays the GUI projection. Graph-only metadata stays out of it.

Questions are a projection of open obligations. They are not the store of truth. Completeness is not "every node was visited." It is: for this catalog version, these selectors, and these evidence states, every applicable obligation is closed by an answer, a complete observation, an authorized assumption, or an explicit exclusion. A finite corpus can falsify that claim. It cannot prove it for a workload nobody has described.

The algorithm asks the fewest questions that still close every cost-4 or cost-5 decision. It does not minimize expected information value alone. On an author-executed corpus of 30 packets, the specified rules recall every applicable oracle decision, ask no inapplicable question, and use about 5.6 questions on average. A resource-free page with a selected outcome asks 1. A hybrid with checkout, jobs, and freshness asks 13. That spread is accepted: three questions cannot honestly close fourteen material decisions.

## 1. Ground truth

### 1.1 What a plan has to be able to say

*Observed.* Azure Monitor health models separate customer commitments from components and signals. Health modeling starts with outcomes such as "customers can place orders," not with the resource inventory. Signals are evidence, not outcomes. Missing telemetry is a monitoring gap, not health ([Health modeling](https://learn.microsoft.com/en-us/azure/azure-monitor/health-models/health-modeling), updated 2026-11-09).

*Observed.* The product state set is Healthy, Degraded, Unhealthy, and Unknown. Unknown means insufficient data. Degraded does not count as downtime for a health objective. Unhealthy does. There is no objective definition of the thresholds; the workload supplies them ([Concepts](https://learn.microsoft.com/en-us/azure/azure-monitor/health-models/concepts), `ms.date` 2026-07-20, updated 2026-11-09).

*Observed.* Impact is a child setting and applies toward its parents: Standard propagates the child state, Limited does not propagate Degraded and propagates Unhealthy as Degraded, Suppressed does not change the parent. Parent dependency rollup is Worst of, Healthy limit, or Not-healthy limit ([same concepts page](https://learn.microsoft.com/en-us/azure/azure-monitor/health-models/concepts)). The stable entity template `Microsoft.CloudHealth/healthmodels/entities` `2026-11-01` also has signal aggregation `WorstOf`, `BestOf`, `MinHealthy`, and `MaxNotHealthy`, and says `ignoreUnknown` has no observable effect under WorstOf or BestOf ([entity template](https://learn.microsoft.com/en-us/azure/templates/microsoft.cloudhealth/2026-11-01/healthmodels/entities), fetched 2026-11-30).

*Observed.* Alerts are configured on an entity for Degraded, Unhealthy, or both, with a severity and up to five action groups. They are not configured per signal. Existing resource alerts keep firing ([Alerts](https://learn.microsoft.com/en-us/azure/azure-monitor/health-models/alerts), updated 2026-11-09).

*Observed.* A health objective is an optional percentage of time an entity should be healthy ([Concepts](https://learn.microsoft.com/en-us/azure/azure-monitor/health-models/concepts)). The entity template types `healthObjective` as `int` and `impact` as `string`; the concepts article, not the template page fetched here, enumerates the impact names.

*Observed.* The planner skill already classifies gaps as `research/lookup`, `user input`, or `assumption`, and says a configured link does not prove traffic or a user flow (`healthmodel-skills:skills/healthmodel-plan/SKILL.md`). Its question-graph reference says a type combination is a hypothesis, and Reader results must stay `observed`, `absent`, `denied`, `unsupported`, or `unknown` (`healthmodel-skills:skills/healthmodel-plan/references/question-graph.md`).

*Inferred.* The decision variables that can change a deployable model, and the cost of missing them, are:

| Variable | Answer domain that changes the model | Miss cost | May an assumption close it? |
|---|---|---:|---|
| Selected commitments | outcome templates the user accepts | 5 | No. Selecting one in the UI is the answer |
| Critical result, when the template is generic | operation or result that means success | 5 | No |
| Scenario confirmation | which triggered patterns are real | 4 | No |
| Completion point, per async family | acceptance, enqueue, downstream result, or destination | 5 | No |
| Impact, per child subject | Standard, Limited, Suppressed | 5 | No |
| Impact sameness | same impact for every parent, or split entities | 5 | No |
| Rollup, only if quorum or numeric tolerance is declared | WorstOf, or a threshold strategy | 4 | Yes, WorstOf, and only then |
| Unknown policy, when the only evidence is empty, denied, or partial | visible Unknown, degrade, or a separate monitor | 4 | No |
| Alert placement | nowhere, root, selected outcomes, components | 5 | No |
| Child alert if any impact is Limited or Suppressed | whether that child pages on its own | 5 | No |
| Alert states | Degraded, Unhealthy, or both | 4 | No |
| Recipient or action group | who is notified | 4 | No. A listed group is evidence, not ownership |
| Existing-rule disposition | retain, migrate, correlate, suppress | 3 | No, and only after a complete observed overlap |
| Authoritative store, if more than one write target | one resource id | 4 | No |
| Cache role, if Redis is selected | derived, session, buffer, record, unused | 4 | No |
| Content filter and throttle, per model subject | caller-visible meaning and limit | 3–4 | No |
| Retrieval, only if grounded | source and freshness | 4 | No |
| Health objective | 0–100 | 3 | Only by exclusion when nobody asked for an SLO |
| Evaluation window | API duration enum | 1 | Yes, if the value is in the template enum and visible |
| Architecture flavor | stored classifier | 1, or 3 for MCP local versus remote evidence channel | Not a question unless a pack predicate names it |

Miss cost is an ordinal used for stopping, not a measured dollar loss. *Recommended.*

### 1.2 Indicative facts versus optative commitments

*Observed.* Zave and Jackson argue that requirements engineering is finished only when an implementable specification `S` and indicative domain knowledge `K` are together sufficient for the optative requirements `R`. They write that `S` and `K` together must be sufficient to guarantee that the requirements are satisfied (Pamela Zave and Michael Jackson, "Four Dark Corners of Requirements Engineering," *ACM Transactions on Software Engineering and Methodology* 6(1), January 1997, pp. 1–30; PDF retrieved 2026-11-30 from `https://www.cis.upenn.edu/group/verinet/references/ZJ97.pdf`, p. 19). Optative statements describe the environment as it should become. Indicative statements describe it apart from the machine.

*Inferred.* Inventory, Reader results, and measurements are indicative. Outcomes, impact, alert policy, recipients, and SLOs are optative. A planning system that stores both in one `resolution: resolved` field will treat a resource id as a commitment. The current graph does not do that for questions, but it does mark seven evidence nodes `confidence: observed` while their `evidenceState` is `unknown` (section 8). Those two fields must not be collapsed.

### 1.3 Observable stopping condition

Stop only when `closure()` reports no open obligation whose miss cost is 4 or 5, and every blocked obligation has an exclusion or an access-gap. An empty active round is not stopping. `unknown` and `declined` suppress a repeat prompt; they do not close the gap. That last rule is already *observed* in `questionPlan` (`ahm-model-demo:src/web/ui/src/questionGraph/model.ts`, `isSatisfied` returns false for `unknown` and `declined`) and in the skill reference.

## 2. Metamodel

Keep the nouns distinct. Do not encode one as a flag on another.

| Noun | What it is | What it is not |
|---|---|---|
| Workload class | A classifier: interactive, API, MCP hosting, middleware, capability, workflow, data, batch, AI, other | An outcome, a root entity, or a health state |
| Architecture flavor | A second classifier: SPA, MVC, REST, remote, local, queue, streaming, and so on | A scenario, and not a reason to ask a new question unless a pack says so |
| Outcome | An optative customer or operator result | A resource pattern |
| Scenario | A retractable implementation hypothesis | A required child of an outcome |
| Flow, component, resource | Subjects a confirmed scenario or a direct binding can introduce | Proof that traffic uses them |
| Evidence | An indicative observation with one of five states | A signal threshold |
| Signal | A proposed or measured interpretation of evidence | An outcome |
| Decision / obligation | An attribute of a subject, with an answer domain | A sentence |
| Question | A projection of one open, user-owned obligation instance | A stored fact |
| Assumption | A reversible indicative default | An accepted SLO, owner, or impact |
| Policy | Impact, rollup, unknown handling, or alert rules after the subjects exist | A workload class |

*Observed.* The playground schema `2.0.0` already has these node kinds, plus `decision`, and the relations `requires`, `measures`, `answers`, `enables`, `details`, and `suggests` (`ahm-model-demo:src/web/ui/src/questionGraph/types.ts`). `outcomeMatches` and `scenarioMatches` consult workload class and resource types. They do not consult architecture flavor (`model.ts`). The UI collects flavor anyway (`question-graph.spec.ts`).

*Inferred.* Flavor is useful storage and a pack predicate hook. It is not a planning root. SPA versus MVC does not change the health-model entities unless a pack names a predicate such as "server-rendered HTML has a different critical request than the SPA route."

*Observed.* The deployed demo model is a hybrid, not a single website. Its entity module names user-visible flows "View a health model," "Send a health report," "Run a Task," and "Apply approved changes," with Container Apps, storage, and Foundry resources (`ahm-model-demo:infra/modules/health-model-entities.bicep`). That file targets `Microsoft.CloudHealth/healthmodels/entities@2026-05-01-preview`, not the `2026-11-01` template. `platform-context` is `impact: 'Limited'`. `discovered-app-topology` is `impact: 'Suppressed'`. Root alerting uses `rootActionGroupId` and severity `Sev2`. This is historical demo configuration, not proof of the stable API.

### 2.1 Meta-layer: yes, and only this

*Recommended.* A meta-layer is needed because a session cannot both record what this workload decided and define what a new workload type must ask. The catalog is that layer.

Its boundary:

- Catalog authors add a pack file. They do not fork `request_for_answers.schema.json`.
- The planner reads the catalog. It does not ask the user to approve an ontology.
- The only user-facing catalog question is the coverage acknowledgement when the selected class has no reviewed pack: record `catalog.coverage = partial` and ask what result a caller must receive. Do not claim domain completeness.
- There is no question graph about the catalog. That regresses. Competency questions belong to the evaluation corpus, not to the session.

*Observed.* Grüninger and Fox use competency questions as the test that an ontology's axioms are necessary and sufficient to represent and solve the tasks: without the axioms the question cannot be expressed, and with them the question and its solutions can (Michael Grüninger and Mark S. Fox, "Methodology for the Design and Evaluation of Ontologies," IJCAI-95 workshop; indexed text of `http://stl0.mie.utoronto.ca/publications/gruninger-ijcai95.pdf`, retrieved via search on 2026-11-30; direct fetch of that URL failed). *Inferred.* The catalog's obligations are those axioms. The corpus in section 9 is the competency set. A new workload pack is incomplete, relative to that method, until its obligations can express the corpus cases for that class.

### 2.2 Outcome versus scenario

*Observed.* The current runtime already refuses to treat a scenario as an outcome path: no outcome's path relation walk includes a scenario (`data.test.ts`, "a possible scenario is not a required outcome path"). Six `suggests` edges point from outcomes at scenarios. `pathNodeIds` ignores `suggests` and `enables` (`model.ts`, `PATH_RELATIONS`).

*Inferred.* That separation is sound and should be kept. It is also why outcome plans are incomplete: `O_REGIONAL_CONTINUITY` suggests failover but its path contains only two questions, and `O_AZURE_SQL_AVAILABILITY` has zero. Completeness cannot be a path walk that drops the edges carrying the missing decisions.

*Recommended.* Selecting an outcome does not confirm a scenario. A trigger type makes a scenario a candidate. One multi-select disconfirmer lists the candidates and asks which are real. Thresholds for a family stay blocked until that family is confirmed. A candidate that the user rejects is `retracted`, not deleted.

## 3. Minimal questioning

### 3.1 What is not a question

*Recommended.* These are selectors, collected before the frontier, because the UI already has them or a read can settle them:

- workload class, architecture flavor, selected resource types, and scope;
- outcome templates the user picks from the applicable list;
- the critical-result sentence of a specific template the user just accepted, such as "finish background work" or "keep data fresh";
- a Reader fact in state `observed` or complete `absent`;
- the evaluation window, as a visible assumption, if it is one of `PT1M`, `PT5M`, `PT10M`, `PT15M`, `PT30M`, `PT1H`, `PT2H` (the `refreshInterval` enum on the `2026-11-01` template).

A generic template such as "alert when the workload is unavailable" does not close the critical result. The user still has to name the operation.

*Rejected.* Asking the architecture flavor again. The mutation added one question on every packet and did not raise recall (section 10).

### 3.2 Priority classes

Ask only open, applicable, user-owned instances. Rank by class, then by stable id. One round contains at most three instances, and only from the lowest non-empty class. This keeps the skill's frontier cap (`references/question-graph.md`) without pretending the cap is completeness.

| Class | Ask | Do not ask yet |
|---:|---|---|
| 1 | Scope revision, catalog partial | Thresholds |
| 2 | Generic critical result, system-of-record if middleware or capability has no resources, scenario disconfirmation, completion point per confirmed async family | Alert severity |
| 3 | Cache role, authoritative store, impact, impact sameness, quorum rollup, idle, unknown policy, regional continuity | A second completion point for a retracted family |
| 4 | Alert placement, including "nowhere"; content filter; retrieval if grounded | Recipient |
| 5 | Alert states; child alert if any confirmed impact is Limited or Suppressed | |
| 6 | Recipient; existing-rule disposition only if inventory is `observed` and an overlap exists; throttle | |
| 7 | Health objective, only if an SLO was requested | |

*Rejected.* Howard's information-value framing, used alone. Ronald A. Howard, "Information Value Theory," *IEEE Transactions on Systems Science and Cybernetics* 2(1), 1966, pp. 22–26, DOI `10.1109/tssc.1966.300074`, defines information by its value to a decision. *Inferred from that framing, not from a full re-read of the paper:* a low-uncertainty recipient looks cheap to skip. The mutation that skipped `alert_recipient` left 16 high-cost misses and dropped mean recall from 1.000 to 0.953 (section 10). A page that goes nowhere is not a low-value miss. Lexicographic class beats expected value for this cost table.

*Observed.* van Lamsweerde's guided tour treats obstacle analysis as complete only relative to what is known about the domain, and uses obstacles to generate alternative requirements (Axel van Lamsweerde, "Goal-oriented requirements engineering: a guided tour," *Fifth IEEE International Symposium on Requirements Engineering*, 2001; indexed text of `https://homepages.uc.edu/~niunn/courses/RE-refs/GuidedTour01.pdf`). *Recommended.* Scenario disconfirmation is that obstacle step. It is one multi-select over the candidate set, not a threshold question. Completion, impact, and continuity are the resolutions, and they are asked only for confirmed families.

### 3.3 Worked trajectories

These counts are the specified algorithm, not the current UI. Selectors have already recorded class, flavor, and types. `request_for_answers` receives only the question projection.

| Packet | Questions until stop | Why the rest is not asked |
|---|---:|---|
| Interactive SPA, no resources, alerts declined | 1 (`Q_RESULT`) | No dependency, no scenario trigger, objective excluded |
| MVC checkout, App Service + SQL, alerts yes, alert inventory unknown | 6 | Specific template closes the result. Unknown inventory becomes an access-gap, not a rule question. Severity assumed `Sev2` |
| API + SQL, alerts declined | 4 | Placement answer "nowhere" closes the alert chain |
| Workflow + Service Bus + Functions, alerts yes, inventory absent | 6 | Completion point before age. Age is not asked until completion is downstream. Absent inventory closes the rule obligation by exclusion |
| Ingestion, Event Hubs + storage, alerts declined | 3 | Disconfirm, completion, impact |
| Batch, idle between runs, alerts yes, failure-count only | 8 | Idle and unknown policy are both required; a zero failure count is not health |
| Grounded AI, overlapping observed rules | 10 | Retrieval asked; rule disposition asked because inventory is observed |
| Direct model call, alerts declined | 5 | Retrieval not applicable. Filter and throttle still are |
| Hybrid checkout + jobs + freshness, Front Door, Web, SQL, Service Bus, Event Hubs, SLO, Limited child | 13 | Two async families, so two completion instances; child alert because impact can be Limited; objective because an SLO was requested |
| Other + storage only | 2 | Coverage partial plus one result question. Storage is not a trigger, so no six scenarios |
| Scope change after a checkout template was accepted | 1 in the collapsed sim; reopen any subject-bound answer whose resource is outside the new scope | See the counterexample in section 13 |

*Inferred.* Ordinary single-outcome packets land between 1 and 8 questions. The hybrid is the expensive honest case. Cutting it to 3 would drop either impact sameness, child alert, or recipient.

### 3.4 Stopping rule

```
stop(ledger, catalog) :=
  every instance in applicable(ledger, catalog)
    is answered, observed, completely absent, authorized-assumption, or excluded
  and no cost >= 4 instance is only unknown or declined
  and no instance is blocked without an exclusion or access-gap
```

Continue planning with visible assumptions when the active round is empty but the closure report is not. The skill already says to keep the full backlog and show at most three (`references/question-graph.md`). The playground implements the cap as `ready.slice(0, 3)` (`model.ts`) and does not compute this predicate. *Observed.*

## 4. Data format, query API, extension, migration

### 4.1 Format

*Recommended.* Two JSON documents, each `additionalProperties: false`, draft-07, matching the request schema's dialect (`healthmodel-skills:skills/healthmodel-plan/templates/request_for_answers.schema.json`).

Catalog, `schema_version: "1.0.0"`:

- `classifiers[]`: id, kind (`workload` or `flavor`), label, pack id.
- `outcomeTemplates[]`: id, title, success text, `closesCriticalResult` boolean, applicability over classifier ids, optional resource-type requirements.
- `scenarioPatterns[]`: id, trigger types, requirement groups, family id, disconfirm option label.
- `obligations[]`: id, attribute, subject role, answer domain, `appliesWhen` predicate name, miss cost, close-by set, priority class, `modelWide` boolean.
- Packs may add ids. A pack must not replace a core obligation id.

Ledger, `schema_version: "1.0.0"`, append-only events:

- `SelectorSet`, `ObservationRecorded`, `AnswerRecorded`, `AssumptionAuthorized`, `ExclusionRecorded`, `HypothesisRetracted`, `ScopeRevised`, `Invalidated`.

An obligation instance id is `{subjectId, attribute, scopeRevision}`. Model-wide attributes use subject id `model`. Per-resource attributes, including content filter, use the resource or entity subject. Equivalent instances share that key, not question text and not `gap_refs`. The skill reference already requires this semantic key.

The request projection copies only `id`, `gap_refs`, `question`, `rationale`, and `widget`, plus `response` when the GUI writes one. That is the required shape in `request_for_answers.schema.json`. `proposed` remains a prefill. It becomes an answer only when the response state is `answered`.

### 4.2 Query API

*Recommended.* Do not add SPARQL, Cypher, or a second database. The current stack validates JSON and walks arrays. Six functions are the API:

| Query | Returns | Cost |
|---|---|---|
| `applicable(ledger, catalog)` | obligation instances whose predicate is true | linear in obligations × subjects |
| `closure(ledger, catalog)` | closed, open, assumed, excluded, blocked | same, plus one event scan |
| `nextRound(ledger, catalog, limit=3)` | up to three projections from the lowest open class | bounded |
| `projectRequest(ledger, catalog)` | schema `1.0.0` document, full backlog | linear in open instances |
| `explain(instanceId)` | predicate, evidence ids, why it was not assumed | constant after index |
| `coverage(classifierId)` | `reviewed` or `partial` | constant |

*Inferred.* A general graph query looks more extensible and is the wrong default. The current path walk is already a query, and it drops `suggests` and `enables`, so it cannot answer "which obligations are open?" Transitive path questions that the UI still needs, such as "what is on this outcome trace?", stay a derived edge index. They are not the completeness query.

JSON Schema can describe a document and point at another schema (JSON Schema core, draft-bhutton-json-schema-01, 16 June 2022, `https://json-schema.org/draft/2020-12/json-schema-core`). *Recommended.* Use `$ref` inside the catalog. Do not use `unevaluatedProperties` or a 2020-12 dialect for the request file. The shipped schema is draft-07 with `additionalProperties: false`. A new field on a request question fails that schema. Extension is a new pack file, not a new property.

### 4.3 Adding a workload

*Recommended.* To add a class, or a flavor such as gRPC:

1. Add a classifier to a pack. Do not edit a TypeScript union. The playground already stores classes as data (`graph.json` has 10 classes and 43 flavors).
2. Add outcome templates and scenario patterns if the class has distinct optative results or triggers.
3. Add obligations only where `appliesWhen` is not already true of a core obligation. MCP local hosting needs an evidence-channel note, not a new alert policy.
4. Add corpus packets for that class, including a resource-free packet and a denied-evidence packet.
5. Leave old ledgers valid. New obligations appear as open on the next `closure()` call. Old answers are not reinterpreted under the new attribute.

A hybrid is not a new class. It is several selected outcome instances plus several scenario hypotheses. Shared resources fire `impact_scope`. They do not create a `hybrid` node kind.

### 4.4 Migration from the current graph

*Observed.* The playground graph is schema `2.0.0` with `workloadClasses`. The skill graph schema is `1.0.0` and has no workload classes (`templates/question_graph.schema.json`). The request schema is `1.0.0` in both places.

*Recommended.*

- Keep emitting request schema `1.0.0`. Do not bump it to carry `decisionKey`.
- Map each current `decisionKey` to an obligation id. Do not map `suggests` into `requires`.
- Treat `O_AZURE_SQL_AVAILABILITY` as a resource-specific outcome template with a requirement group, not as a path that is complete because it has a signal edge.
- Keep `Q_SIGNAL_WINDOW` as an assumption event, which the runtime already suppresses (`proposalMode: assumption` and `resolutionChannel: assumption`).
- Do not migrate local ratings into the ledger. The playground export stores them; the skill says not to copy ratings into the model.

## 5. Provenance and lifecycle

*Observed.* PROV-DM is a W3C Recommendation of 30 April 2013. Provenance records entities, activities, and agents so a later reader can judge quality. The model is domain-agnostic and has extension points (`https://www.w3.org/TR/prov-dm/`).

*Recommended.* Do not store a full PROV-O graph. Store the six relations the ledger needs, with PROV names so the mapping stays obvious:

| Ledger event | PROV idea | Rule |
|---|---|---|
| `ObservationRecorded` | entity generated by a read activity | Include scope, time, identity, query, and state. No `observedAt` may be omitted for `observed` |
| `AnswerRecorded` | entity attributed to an agent | `by` and `at` when known. The planner never invents `response` |
| `AssumptionAuthorized` | entity derived from a catalog default | Must name the catalog id and stay reversible |
| `ExclusionRecorded` | entity describing a non-occurrence | Reason is `not-applicable`, `access-gap`, `catalog-partial`, or `user-declined-gap-remains` |
| `ScopeRevised` | invalidation | Previous subject-bound answers and observations gain `Invalidated`. They stay in the log |
| `HypothesisRetracted` | invalidation of a scenario | Threshold instances for that family leave `applicable` |

*Observed.* Azure Resource Graph does not tell you that a result is partial. If the caller can read any subscription in the requested list, results come back for those subscriptions "without any indication that the result might be partial." No readable subscription yields 403. Data is also not strongly consistent ([Resource Graph overview](https://learn.microsoft.com/en-us/azure/governance/resource-graph/overview), `ms.date` 2024-06-18, updated 2026-08-19).

*Recommended.* Never record `absent` from Resource Graph silence. Record `absent` only when the planner's intended scope was explicitly asserted complete and the read of that exact scope returned no match. Otherwise record `unknown` with reason `unscoped-or-possibly-partial`. `denied` is 403 or an explicit authorization failure. `unsupported` is a resource type or operation the product does not offer. `unknown` covers stale, empty, and incomplete reads. The skill reference already forbids turning denied, unsupported, incomplete, or Unknown into absence.

Lifecycle of one decision:

1. Not applicable.
2. Applicable and open.
3. Blocked on a prerequisite, or ready.
4. Closed by answer, observation, assumption, or exclusion.
5. Invalidated when the subject, scope revision, or semantics change. Reopen with the same attribute and a new `scopeRevision`. Do not reuse the question id if the subject changed; the request schema says the id is stable only while the question means the same thing.

`unknown` and `declined` stay at step 3 for dependents. They suppress the prompt. They are not step 4. Prefill is not step 4. Nineteen current questions are `proposalMode: prefill` and still `answerState: unanswered`. That is the right split; the new ledger must keep it.

## 6. Completeness, soundness, and the current graph

### 6.1 Definitions

*Recommended.* Relative to catalog `C`, ledger `L`, and supported domain `D`:

- **Complete** iff every obligation in `C` whose predicate is true in `L` and whose attribute is in `D` is closed by a permitted close-by.
- **Sound** iff every asked question is an applicable user-owned instance, every assumption is in the assumption close-by set, and no indicative gap is closed by an optative answer or the reverse.
- **Checked** iff a named corpus packet produces the expected closure and the expected question multiset.

A system can be sound and incomplete, which is the current outcome/scenario split. It can be complete and unsound, which is what happens if every packet is asked the website alert chain.

*Observed.* Claessen and Hughes describe QuickCheck as stating properties as functions and testing them on random input, with custom generators (Koen Claessen and John Hughes, "QuickCheck: A Lightweight Tool for Random Testing of Haskell Programs," PDF retrieved 2026-11-30 from `https://www.cs.tufts.edu/~nr/cs257/archive/john-hughes/quick.pdf`). *Recommended.* The invariants in section 11 are those properties. Random packets are useful after the strata in section 9 exist. Random testing does not replace a denied-evidence packet or a scope-change packet, because those are rare under a uniform generator.

Bounded enumeration of the 30 packets is not a proof of the open extension. It is a falsification suite. That is the strongest completeness claim this design can make.

### 6.2 Measured baseline

*Observed* by parsing `ahm-model-demo:src/web/ui/src/questionGraph/graph.json` on 2026-11-30 and checking the runtime rules in `model.ts` and `data.ts`.

| Measure | Value |
|---|---|
| Schema | `2.0.0` |
| Nodes / edges / research lenses | 97 / 142 / 8 |
| Node kinds | question 31, signal 14, component 11, outcome 8, resource 8, evidence 8, flow 7, scenario 6, decision 4 |
| Workload classes / architecture flavors / resource types | 10 / 43 / 14 |
| Path-relation cycles, self-loops, isolated nodes | 0 / 0 / 0 |
| Edges with no label | 132 / 142 |
| `children` used, `observedAt` used | 0 / 0 |
| Decision keys | 31, all unique, each equal to the question id |
| Shared `gap_refs` | `G_ALERT_POLICY` on 2 questions |
| Question channels | user 30, assumption 1; inventory, reader, and measurement unused |
| Answer states in the fixture | unanswered 31 |
| Evidence states in the fixture | unknown 7, observed 1; denied, absent, and unsupported unused |
| Evidence `confidence` | observed 8, including the 7 unknown states |
| Questions reachable from any outcome by path relations | 21 / 31 |
| Questions on no outcome path | 10, all scenario-only |
| Outcomes whose path reaches an alert decision | 1 / 8 (`O_WEBSITE_AVAILABLE`) |
| Outcomes with zero questions | 1 / 8 (`O_AZURE_SQL_AVAILABILITY`) |
| Nodes unreachable from every outcome and scenario by path relations | `F_CHECKOUT` only; a `suggests` edge reaches it |
| Resource type in no scenario requirement | `Microsoft.Insights/components` |
| Active round for `O_WEBSITE_AVAILABLE` under the fixture | `Q_CRITICAL_ROUTE`, `Q_ALERT_PLACEMENT`, `Q_HEALTH_OBJECTIVE` |
| Satisfied decision keys in the fixture | `platform.metricWindow` only |

Path sizes under `requires | measures | answers | details`:

| Root | Path nodes | Questions |
|---|---:|---:|
| `O_WEBSITE_AVAILABLE` | 16 | 10 |
| `O_REGIONAL_CONTINUITY` | 3 | 2 |
| `O_COMPLETE_CHECKOUT` | 4 | 2 |
| `O_FINISH_JOBS` | 2 | 1 |
| `O_FRESH_DATA` | 3 | 2 |
| `O_FINISH_BATCH` | 4 | 3 |
| `O_GROUNDED_AI` | 5 | 4 |
| `O_AZURE_SQL_AVAILABILITY` | 3 | 0 |
| `S_WEBSITE_AVAILABILITY` | 37 | 10 |
| `S_REGIONAL_FAILOVER` | 32 | 8 |
| `S_ASYNC_WORK` | 19 | 3 |
| `S_DATA_INGESTION` | 12 | 2 |
| `S_BATCH_WORK` | 11 | 3 |
| `S_MANAGED_AI` | 18 | 4 |

*Inferred.* The graph is a sound schema and a sound "do not force a scenario" rule. It is not a complete planning oracle for the eight outcomes. Alert policy, unknown policy, and impact are concentrated on one website path and one failover scenario. `dependsOn` is not always an edge: 14 prerequisite pairs have no edge, so a path-closure test that only checks question dependencies can pass while the trace still omits the prerequisite. `data.test.ts` checks question prerequisites on scenario paths, not evidence prerequisites, and not outcome coverage.

Signals `SG_HTTP_FAILURES`, `SG_ORIGIN_HEALTH`, `SG_DATA_HEALTH`, `SG_RESOURCE_HEALTH`, `SG_ZERO_SAFE_FAILURES`, and `SG_QUIET_LIVENESS` have no downstream question through path relations. Quiet-period and zero-safe signals are present as nodes and absent as decisions except `Q_IDLE_BEHAVIOR` and `Q_MISSING_EVIDENCE` on the website path.

### 6.3 What the current tests actually pin

*Observed.*

- `data.test.ts` pins unique ids, eight research lenses, six scenario ids, a few workload/outcome combinations, schema rejection, question-dependency cycles, and the website active round.
- `model.test.ts` pins scenario state, deduplication by `decisionKey`, unknown/declined not satisfying dependents, and evidence readiness for `observed` and `absent` only.
- `question-graph.spec.ts` pins UI order, flavor lists, and that a scenario click does not change the selected outcome.
- `ratings.test.ts` pins local score storage. It is not a planning proof.

*Inferred.* A green run of these tests does not detect a new outcome with no alert obligation, a flavor that should have changed applicability, or a denied read recorded as absent. Those are the regression gaps.

## 7. Unknown, denial, and disconfirmation

*Recommended.*

- Unknown health remains a product state. It is not Healthy and not an alert state. The concepts page does not list an Unknown alert. A desired page on missing evidence is a separate monitor, which is what `Q_MISSING_EVIDENCE` already sketches, but only on one path.
- `denied` and `partial` close `existing_rule` as an access-gap exclusion. They do not satisfy a dependent that needed the rule list, and they do not become `absent`.
- A scenario is disconfirmed by the multi-select, or by a later answer such as "no state continuity." Retraction removes that family's threshold instances from `applicable`. It does not delete the event.
- Contradictory answers are ordered, not merged. If completion is "accepted," queue age is not applicable. The age answer must not be collected "just in case." The corpus packet `contradictory-queue` stops at disconfirm, completion, and impact.

## 8. Evaluation corpus

### 8.1 Strata

*Recommended.* Every pack, including core, is checked against these strata. The 30 packets below were executed by the author on 2026-11-30. They are not an independent holdout.

| Stratum | Packets |
|---|---|
| Ordinary single outcome | `spa-empty`, `mvc-checkout`, `api-rest-sql`, `api-graphql-empty`, `workflow-queue`, `ingestion`, `batch`, `ai-direct` |
| Flavor that must not add questions | SPA versus the MVC packet; gRPC holdout versus REST |
| MCP | `mcp-remote`, `mcp-local` |
| Middleware and capability | `middleware-gateway`, `capability-shared`, `nested-model` |
| Hybrid | `hybrid`, `demo-ahm` |
| Sparse and resource-free | `sparse-storage`, `static-alerts`, `spa-empty` |
| Denied, partial, absent, unsupported | `denied-alerts`, `partial-arg`, `workflow-queue` (absent), `nested-model` (unsupported) |
| Changing scope | `changing-scope`, `holdout-scope-shrink` |
| Disconfirmation | `regional-retract`, `contradictory-queue`, `ingestion-unrelated`, `ai-direct` |
| Holdout, author-written, not sealed | `holdout-grpc-redis`, `holdout-functions-batch`, `holdout-filter-refusal`, `holdout-scope-shrink`, `holdout-quorum` |

`demo-ahm` is grounded in the deployed entity names, not in a generic website: four flows, Container Apps, storage, Foundry, Limited platform context, Suppressed discovered topology, root `Sev2`.

### 8.2 Scores

The specified rules, with per-family completion instantiation, were scored against an oracle of applicable variables. The first simulation collapsed completion to one key and reported mean 5.53 questions. The spec rejects that collapse. Only `hybrid` has two async families, so the spec-adjusted mean is **5.56** questions, **0** text questions after generic results use a select-plus-other widget, mean information gain about **1.1** closed oracle keys per question, recall **1.000**, false applicability **0**, material defects **0 / 30**, holdout material defects **0 / 5**.

Those numbers are *inferred* from an author-written oracle and an author-written algorithm. They are not telemetry and not an independent evaluation. The oracle was tightened after the first pass so that impact applies when a resource is selected, not only when a scenario trigger matches. That tightening removed three false-applicability flags that were oracle bugs, not product measurements.

Per-packet question counts under the spec:

| Id | Q | Id | Q | Id | Q |
|---|---:|---|---:|---|---:|
| spa-empty | 1 | workflow-queue | 6 | changing-scope | 1, plus reopened subject answers |
| mvc-checkout | 6 | ingestion | 3 | static-alerts | 5 |
| api-rest-sql | 4 | ingestion-unrelated | 3 | contradictory-queue | 3 |
| api-graphql-empty | 1 | batch | 8 | regional-retract | 7 |
| mcp-remote | 7 | ai-grounded | 10 | quiet-spa | 8 |
| mcp-local | 2 | ai-direct | 5 | nested-model | 5 |
| middleware-gateway | 9 | hybrid | 13 | demo-ahm | 11 |
| capability-shared | 9 | sparse-storage | 2 | holdout-grpc-redis | 3 |
| denied-alerts | 7 | partial-arg | 7 | holdout-functions-batch | 4 |
| holdout-filter-refusal | 6 | holdout-scope-shrink | 3 | holdout-quorum | 8 |

Query cost is one linear scan of obligations and events per round. At the current catalog size that is negligible next to a Reader call. The expensive query is Azure, not the ledger.

### 8.3 Adoption threshold

*Recommended.* Do not adopt this over the current graph because this report says so. Adopt only if independent evaluators, who did not write the rules, do all of the following:

1. Freeze the catalog and the six queries.
2. Author at least 10 new packets, not drawn from section 8.1, covering one new flavor and one denied read.
3. Run the frozen holdout in section 12 plus those 10.
4. Require recall 1.0 on every cost-4 and cost-5 obligation, false applicability 0, and no stop while a cost-4 obligation is open.
5. Shadow the projection beside the current planner for a real planning session. Adopt only if the shadow misses no cost-4 decision that the human planner recorded, and does not ask a question whose answer cannot change `S`.

Until that happens, the ledger is a design, not a replacement.

## 9. Implementation boundary and non-goals

*Recommended boundary.* Implement the catalog, ledger, and six queries beside the playground graph. Keep emitting `request_for_answers.json`. Do not add a fourth user deliverable. The skill already says the graph is internal (`references/question-graph.md`). Do not write Azure, do not persist answers in the production builder, and do not treat demo `Sev2` or the 99 objectives in the bicep file as accepted business commitments.

Non-goals:

- Proving completeness for every future Azure resource type.
- A user-editable ontology or a question about questions.
- Replacing Resource Graph, metric queries, or the health-model control plane.
- Encoding per-edge impact. The product impact is child-wide. Different impact per parent is modeled as separate entities, which the skill also requires by building a tree with one parent and duplicating a shared resource under each flow (`SKILL.md`).
- Asking `ignoreUnknown` when rollup is WorstOf. The template says the flag has no observable effect there.
- Hiding assumptions to make the question count look smaller.

## 10. Autoresearch log

Pass 1 drafted a path-walking catalog that still asked a critical-result question for every selected template and ranked by a value-of-information product.

| Hypothesis | Result | Score delta | Disposition |
|---|---|---|---|
| H1. Completeness is path reachability in `graph.json` | SQL outcome has 0 questions; 7/8 outcomes never reach alert policy; `F_CHECKOUT` is off every path walk | Recall of alert obligations 1/8 outcomes | Rejected |
| H2. Skip low-uncertainty recipient | 16 high-cost misses; mean recall 0.953 versus 1.000 | −0.047 recall, −16 safety closures | Rejected |
| H3. Ask architecture flavor as a question | +1 question on all 30 packets; recall unchanged | gain fell; burden rose by 1 | Rejected |
| H4. One question at a time | Same misses as the three-cap; more rounds | No recall gain | Rejected as a completeness strategy; the cap of 3 stays as a display rule |
| H5. Always ask severity | Extra burden for a cost-2 field the API requires but the skill allows as a default | Burden up, no cost-4 closure | Rejected as a default question; kept as visible `Sev2` assumption |
| H6. One completion decision per session | Unsound when queue and ingestion are both confirmed | Hybrid under-asked by 1 | Rejected |
| H7. Selectors close specific templates; obligations instantiate per subject and per confirmed family; assumptions cannot close optative fields | 0 material defects on the 30-packet oracle after the impact predicate was corrected | Mean questions 5.56; recall 1; false applicability 0 | Accepted as the spec, not as an independent proof |

Pass 2 corrected the oracle: impact applies when a selected resource can be a child, not only when a scenario trigger matches. Three "false impact" flags were oracle bugs. Pass 3 rejected H6 after inspecting the hybrid packet's trigger set (Front Door, Web, Service Bus, and Event Hubs). Stopping reason: no further supported packet in this corpus exposes a cost-4 miss or a false question under the instantiated spec. The scope-revision counterexample in section 13 is outside what the trajectory simulator executed, so the loop did not pretend to close it.

## 11. Mechanical verification plan

Properties to implement as executable checks. Names are proposals, not existing tests.

| Id | Property | Falsifier |
|---|---|---|
| P1 | Instance id is `{subjectId, attribute, scopeRevision}` and is unique | Two open questions with the same triple |
| P2 | `projectRequest` validates against `request_for_answers.schema.json` and has no graph-only keys | A `decisionKey` in the request file |
| P3 | No question whose `appliesWhen` is false | Redis role asked with no Redis |
| P4 | `nextRound` length ≤ 3 and one priority class | A round mixing placement and recipient |
| P5 | Stop iff section 3.4 holds | Empty round while child alert is open |
| P6 | `unknown` or `declined` does not make a dependent ready | Age asked after completion was declined |
| P7 | `denied`, `unsupported`, `unknown`, and partial are never stored as `absent` | Rule question after a 403 |
| P8 | `absent` requires an explicit complete-scope assertion | Absence inferred from Resource Graph |
| P9 | Threshold instances for a family are absent until that family is confirmed | Queue age before completion point |
| P10 | An assumption event cannot close impact, recipient, alert states, or an SLO | `Sev2` stored as an answer |
| P11 | Window assumption is in the template `refreshInterval` enum | `PT5M` accepted without being in the enum, or `PT7M` accepted |
| P12 | A pack file that redefines a core obligation id fails to load | Override of `impact` |
| P13 | `ScopeRevised` invalidates subject-bound answers; `projectRequest` omits invalidated values | Checkout store id reused after subscription change |
| P14 | `coverage(other) = partial` and the closure report says so | Storage-only packet marked complete |
| P15 | Flavor does not change `applicable` unless a pack predicate names that flavor | SPA packet asks an MVC-only question |
| P16 | Shared subject across two outcomes makes `impact_scope` applicable | One impact stored for checkout and freshness without a split decision |
| P17 | Limited or Suppressed child plus alerts makes `child_alert` applicable | Root-only Unhealthy alert with `platform-context` Limited, and no exclusion |
| P18 | Per confirmed async family, one completion instance | One completion answer covering both Service Bus and Event Hubs |
| P19 | QuickCheck-style generator over the 10 classes × resource subsets never violates P3, P5, P7, or P14 | Any shrinkable counterexample |
| P20 | Migration fixture: current `graph.json` decision keys map onto catalog ids, and `suggests` does not become `requires` | SQL outcome reported complete |

Regression against the current graph should keep the tests that are already sound: unique ids, no question cycles, scenario not forced onto an outcome, unknown does not satisfy dependents, and the request widget shapes. Add P5 and P17 so a green website-round test cannot hide a silent SQL outcome.

## 12. Frozen holdout for independent evaluators

Do not tune on these after this report. They were used by the author, so a later evaluator should treat them as known and add their own.

1. `holdout-grpc-redis`: API, flavor gRPC, only Redis, alerts declined. Expect result, cache role, and impact. Expect no scenario family and no retrieval.
2. `holdout-functions-batch`: batch, on-demand, Functions + storage, quiet, alerts declined. Expect disconfirm, completion, idle, impact. Expect no always-on availability question.
3. `holdout-filter-refusal`: AI orchestration, model resource only, alerts declined at placement. Expect filter and throttle. Expect no retrieval and no recipient.
4. `holdout-scope-shrink`: API, SQL selected, then scope revision. Expect invalidation of any SQL-bound answer. Expect no absence claim.
5. `holdout-quorum`: capability, web, quorum declared, alerts yes, Limited child. Expect rollup and child alert. Expect no `ignoreUnknown` question while the strategy is still WorstOf.

## 13. Strongest remaining counterexample

The spec says a scope revision invalidates subject-bound answers. Azure does not emit that revision.

*Observed.* Resource Graph returns the subscriptions the caller can read and does not mark the result partial. The playground UI keeps selected resource types when the workload class changes and only asks for a new flavor (`question-graph.spec.ts`, "keeps selected types while asking for the new workload's architecture").

*Inferred.* If the intended scope shrinks but the type checkbox stays checked, and no `ScopeRevised` event is written, a SQL-bound answer or an `observed` inventory from the old subscription remains closed. The six queries will then report completeness. That is a false stop. The trajectory simulator did not execute this interleaving; it only added a `Q_INVALID` when the packet already carried `scope_change: true`. An implementation that forgets the event, or a client that refreshes resources without telling the ledger, fails P13 while every corpus packet still passes.

This is the strongest remaining counterexample because the fix is not another question. It is an obligation on the caller: every scope or subscription-context change is a ledger event, and Resource Graph silence is not evidence that the event happened. Until that event exists, do not let `closure()` treat inventory-backed answers as closed across a context refresh.

A secondary counterexample: visible `Sev2` is the demo's current severity and a legal assumption, but a safety-critical workload that needed `Sev0` will look complete. The mitigation is P10 plus export of assumptions. It is weaker than the scope leak because the assumption is still visible if the projection includes it.

## 14. Unresolved boundaries

- The fetched entity template types `impact` as `string`. The concepts article enumerates Standard, Limited, and Suppressed. This report uses the article. A deployment on `2026-05-01-preview`, which is what the demo bicep uses, was not compared property-by-property with `2026-11-01`.
- Unknown's effect on the health-objective denominator is not stated on the concepts page fetched here. Do not ask a question that pretends it is.
- Alert behavior for Unhealthy to Degraded, flapping, and recovery notifications was not established by the alerts page fetched here.
- Howard 1966 was cited from its bibliographic record. The operational reading used to reject pure value-of-information ranking is an inference, confirmed by the mutation, not a quotation of his theorem.
- Grüninger and Fox and van Lamsweerde were quoted from indexed copies of the papers after direct fetch failed. The Zave and Jackson quotations were extracted from the PDF.
- The 5.56 question mean is an author simulation, not a user study. Burden weights (select 1, multi-select 2, resource 2, number 2, text 3) are a local scale.

## Citations

- Microsoft Learn, "Health modeling with Azure Monitor health models," updated 2026-11-09, `https://learn.microsoft.com/en-us/azure/azure-monitor/health-models/health-modeling`
- Microsoft Learn, "Azure Monitor health model concepts," `ms.date` 2026-07-20, updated 2026-11-09, `https://learn.microsoft.com/en-us/azure/azure-monitor/health-models/concepts`
- Microsoft Learn, "Alerts in Azure Monitor health models," updated 2026-11-09, `https://learn.microsoft.com/en-us/azure/azure-monitor/health-models/alerts`
- Microsoft Learn, `Microsoft.CloudHealth/healthmodels/entities` 2026-11-01, fetched 2026-11-30, `https://learn.microsoft.com/en-us/azure/templates/microsoft.cloudhealth/2026-11-01/healthmodels/entities`
- Microsoft Learn, "Overview of Azure Resource Graph," `ms.date` 2024-06-18, updated 2026-08-19, `https://learn.microsoft.com/en-us/azure/governance/resource-graph/overview`
- Pamela Zave and Michael Jackson, "Four Dark Corners of Requirements Engineering," *ACM TOSEM* 6(1), 1997, pp. 1–30, `https://www.cis.upenn.edu/group/verinet/references/ZJ97.pdf`
- Michael Grüninger and Mark S. Fox, "Methodology for the Design and Evaluation of Ontologies," IJCAI-95 workshop, indexed copy `http://stl0.mie.utoronto.ca/publications/gruninger-ijcai95.pdf`
- Axel van Lamsweerde, "Goal-oriented requirements engineering: a guided tour," RE 2001, indexed copy `https://homepages.uc.edu/~niunn/courses/RE-refs/GuidedTour01.pdf`
- Ronald A. Howard, "Information Value Theory," *IEEE Trans. Systems Science and Cybernetics* 2(1), 1966, pp. 22–26, DOI `10.1109/tssc.1966.300074`
- Koen Claessen and John Hughes, "QuickCheck: A Lightweight Tool for Random Testing of Haskell Programs," `https://www.cs.tufts.edu/~nr/cs257/archive/john-hughes/quick.pdf`
- W3C, "PROV-DM: The PROV Data Model," Recommendation, 30 April 2013, `https://www.w3.org/TR/prov-dm/`
- A. Wright, H. Andrews, B. Hutton, G. Dennis, "JSON Schema: A Media Type for Describing JSON Documents," 16 June 2022, `https://json-schema.org/draft/2020-12/json-schema-core`
- Local contracts: `ahm-model-demo:src/web/ui/src/questionGraph/{graph.json,types.ts,model.ts,data.ts}` and their tests; `healthmodel-skills:skills/healthmodel-plan/SKILL.md`, `references/question-graph.md`, `templates/request_for_answers.schema.json`, `templates/question_graph.schema.json`; `ahm-model-demo:infra/modules/health-model-entities.bicep`
