# Formal metamodel for health-model questioning

## Summary

Use a small, provider-neutral metamodel: typed concepts, role-labelled relation instances, explicit applicability guards, scoped evidence, and versioned decisions. A hypergraph is useful as a conceptual model; a relational store or ordinary graph with reified relation nodes can represent it without a graph database.

Keep outcome, operational scenario, architecture-pattern candidate, workload class, flavor, component, resource, signal, evidence, decision, question, assumption, and policy distinct. Ask only unresolved, material decisions; preserve unknown and conflicting evidence. Completeness is relative to declared scope and obligations, never proof that every possible failure has been discovered.

The synthetic scheduler replay covered 28 packets; two further evidence counterexamples were tested separately. These checks are **not production or independent-user validation**.

## Observed facts

- The prototype already defines typed nodes, binary relations, question prerequisites and evidence states; workload class and architecture flavor are separate fields. [abossard/ahm-model-demo:src/web/ui/src/questionGraph/types.ts:1-20](/Users/abossard/Desktop/projects/ahm-model-demo/src/web/ui/src/questionGraph/types.ts#L1-L20), [types.ts:46-50](/Users/abossard/Desktop/projects/ahm-model-demo/src/web/ui/src/questionGraph/types.ts#L46-L50), [types.ts:119-143](/Users/abossard/Desktop/projects/ahm-model-demo/src/web/ui/src/questionGraph/types.ts#L119-L143).
- Scenario matching treats requirement groups as AND-of-OR type matches. A type match is not proof of an active dependency. [abossard/ahm-model-demo:src/web/ui/src/questionGraph/model.ts:84-120](/Users/abossard/Desktop/projects/ahm-model-demo/src/web/ui/src/questionGraph/model.ts#L84-L120).
- The UI requires workload and flavor selections before exposing the graph, while matching receives workload and selected resource types, not flavor. [abossard/ahm-model-demo:src/web/ui/src/questionGraph/QuestionGraphApp.tsx:163-185](/Users/abossard/Desktop/projects/ahm-model-demo/src/web/ui/src/questionGraph/QuestionGraphApp.tsx#L163-L185).
- The actual model configuration distinguishes CPU, latency, units, aggregation and windows; separate synthetic tests probe the website and MCP endpoint. An HTTP probe is not proof that a particular business operation or MCP tool succeeds. [abossard/ahm-model-demo:infra/modules/health-model-entities.bicep:21-40](/Users/abossard/Desktop/projects/ahm-model-demo/infra/modules/health-model-entities.bicep#L21-L40), [availability-tests.bicep:38-72](/Users/abossard/Desktop/projects/ahm-model-demo/infra/modules/availability-tests.bicep#L38-L72), [availability-tests.bicep:78-111](/Users/abossard/Desktop/projects/ahm-model-demo/infra/modules/availability-tests.bicep#L78-L111).
- The metric reader returns resource, metric identity, aggregation, unit, time and sample count; denied, unavailable and no-data results are distinct. [abossard/ahm-model-demo:src/web/app/builder_signals.py:27-41](/Users/abossard/Desktop/projects/ahm-model-demo/src/web/app/builder_signals.py#L27-L41), [builder_signals.py:62-119](/Users/abossard/Desktop/projects/ahm-model-demo/src/web/app/builder_signals.py#L62-L119).
- The inspected incident history and browser interactions are fixtures, not anonymized real-user or incident evidence. [abossard/ahm-model-demo:src/web/app/fixture_history.py:20-42](/Users/abossard/Desktop/projects/ahm-model-demo/src/web/app/fixture_history.py#L20-L42), [question-graph.spec.ts:57-78](/Users/abossard/Desktop/projects/ahm-model-demo/src/web/ui/tests/question-graph.spec.ts#L57-L78).
- The builder’s accepted plan contract has flows, decisions and string gaps, but no planning-question event contract. [abossard/ahm-model-demo:src/agent/src/contracts/task-result.schema.json:82-110](/Users/abossard/Desktop/projects/ahm-model-demo/src/agent/src/contracts/task-result.schema.json#L82-L110).

**Snapshot limitation:** graph files were untracked and changed concurrently during research. The final in-memory graph check used SHA-256 `97cc8470cfa7effb30d84e7278516e8df6a31dc76ae62b08b550974878daa106`: 100 nodes, 145 edges, 14 resource types. Earlier code observations below identify their snapshot where relevant.

## Ground truth

| Decision | Applicability and authority | Cost if missed |
|---|---|---|
| Outcome, actor and scope | Every selected goal; user intent | Wrong root or omitted users |
| Critical flow and component roles | When they change that outcome | Wrong dependency or missing failure |
| Observable success and signal suitability | Each critical obligation; measurement evidence | False healthy or unmeasurable plan |
| Threshold, fallback, impact and rollup | When the applicable behavior changes health meaning | Wrong state or masked failure |
| Alert, owner and recipient | Only when notification is in scope | Missed or misrouted response |
| Deployment consent | Only at a write boundary; explicit authority | Unauthorized change |
| Workload class and flavor | When they change a decision; may be known or unknown | Usually lower than missing the outcome |

A class or resource inventory can suggest questions; it cannot choose business intent. A scenario may mean either an **operating/failure situation**, which an outcome can explicitly require testing, or an **architecture pattern**, which remains a hypothesis unless established.

## Inferences and alternatives

| Approach | Useful for | Counterexample and limitation |
|---|---|---|
| Taxonomy | Naming and browsing workload classes | “SPA” does not tell whether a queue is on the critical path. SKOS permits richer hierarchies than a strict tree, but classification alone does not define joint decision logic. [SKOS] |
| Ontology | Shared meaning and logical inference | Missing evidence does not establish absence under OWL’s open-world semantics; OWL alone does not schedule questions or validate document completeness. [OWL, SHACL] |
| Binary dependency graph | Navigation and ordinary prerequisites | `(A AND B) OR (C AND D)` loses grouping if flattened to four unqualified edges. Reified grouping nodes preserve it. [N-ary, Hypergraph] |
| Decision tree | A bounded questionnaire | Two independent flows require duplicated branches or a shared state model. A finite tree can encode them, but duplication is costly; this is not an expressiveness impossibility. [DMN] |
| Typed hypergraph | Scoped, grouped, multi-party relations | Identical topology can have stale, denied or contradictory evidence. Types and edges alone do not supply truth, lifecycle, ranking or consent semantics. [PROV] |

A metamodel is necessary as a **contract**, not as a separate ontology service. ISO describes a metamodel as an abstract language for metadata; that does not require adopting MOF or an OWL runtime. [ISO]

## Recommendation

### Minimal metamodel

Let the metamodel define sorts, relation kinds, allowed role types/cardinalities, guard semantics and invariants:

- **Catalogue:** workload classes, architecture flavors, scenario patterns, question templates and policy definitions.
- **Planning snapshot:** selected outcomes, flows, components, resources, claims, observations, decisions and question instances.
- **History:** evidence and answer events, their sources, authority, scope, validity and revisions.

A relation instance is `(id, kind, scope, roles, guard, support)`. Roles may reference several typed participants. A scenario-pattern relation proposes an architecture; a separate obligation relates an outcome to a normal, idle or failure situation.

Use a namespaced semantic decision identity containing **subject, role, attribute, scope, answer domain and semantic version**, including qualifiers such as percentile and time window. A question is an acquisition mechanism for a decision, not the decision itself. Exact equivalents can share an answer; alternative prerequisite paths must retain their own AND/OR guards.

### Invariants

1. **No invented architecture:** resource co-occurrence creates a candidate, not a confirmed flow.
2. **No invented absence:** an empty result supports absence only for the exact predicate, scope and time when pagination, permission coverage, source exhaustiveness, freshness and consistency are established. A successful response may still be partial. [ARG, OTel trace]
3. **Four evidence states:** represent positive/negative support as true, false, unknown or conflicted. Compare only claims about the same proposition, scope and overlapping time. A configured connection and an unsampled trace are not automatically contradictory.
4. **No hidden intent:** evidence may establish facts; it cannot supply an owner’s objective, tolerance or consent.
5. **No silent merging:** preserve scoped identities, answer domains and alternative proof paths. A missing or ambiguous scope prevents reuse.
6. **No false resolution:** proposed values, unknown answers and declined answers are not accepted answers. Technical assumptions remain visible and reversible; they cannot grant consent.
7. **Cycle discipline:** reject unsupported cycles in unconditional question prerequisites; do not reject real cyclic service topology. Never derive a fact solely from circular support.
8. **Separate stop and completeness:** a budget, refusal or unavailable evidence can stop questioning with gaps. It cannot establish completeness or authorize deployment.
9. **Fail closed on unknown semantics:** preserve unknown optional extension data, but do not execute or ignore an unknown required guard or policy.

For Boolean guards, one possible explicit semantics uses support pairs `(positive, negative)`: `T=(1,0)`, `F=(0,1)`, `U=(0,0)`, `C=(1,1)`. Negation swaps the pair; AND combines positive support with AND and negative support with OR; OR does the reverse. Only an unconflicted `T` activates a branch. Preserve any underlying conflict even when another branch determines the guard.

### Adaptive questioning

1. Enumerate obligations from the selected outcome and declared scope—not just from a resource-matched path.
2. Reuse only fresh, compatible scoped answers and evidence. Make permitted, low-cost factual reads before asking the user; preserve inaccessible evidence as a gap.
3. For an unknown material applicability condition, ask its discriminator before a conditional threshold or policy question.
4. Rank ready questions by safety/consent gate, decision impact, distinct downstream decisions, uncertainty and burden; tie-break deterministically. Use expected decision value only if probabilities and costs are calibrated. Information gain alone can favor an informative but decision-irrelevant question. [Active learning]
5. Batch only questions for the same respondent whose declared writes cannot alter one another’s applicability, prerequisites or policy. If independence is unknown, ask sequentially. Count separate semantic items even when presented in one turn.
6. Recompute after each answer or evidence change. Suppress repeated unknown/declined prompts in the same scope, but keep the gap and allow explicit reopening.

A globally minimum questionnaire is not established by this heuristic. Even a narrower optimal binary identification-tree problem is NP-complete; the original paper’s indexed abstract was available, but its PDF could not be text-extracted locally. [Hyafil–Rivest]

### Data, query and lifecycle

Use versioned JSON catalogue packs and a pinned JSON Schema dialect, with a second semantic validator for IDs, typed roles, guards, references and cycles. JSON Schema 2020-12 is a published **draft**, not a final IETF standard; `format` may be annotation rather than assertion. [JSON Schema]

Expose a small interface:

- `query(snapshot, authorizedScope, operation, filters, limit, cursor)` → typed rows, evidence references, revision and explicit truncation.
- `next(snapshot, scope, budget)` → ready, blocked, suppressed and unresolved decisions with reasons.
- `recordAnswer(expectedRevision, event, idempotencyKey)` → a new revision or a conflict.

A rebuildable relational projection can use `node`, `relation`, `incidence(role, node)`, `claim`, `evidence` and `answer_event` tables. Recursive SQL can traverse the graph; **reachability is not guard satisfaction or completeness**. SQLite documents recursive graph queries. [SQLite]

Keep accepted answers and evidence events logically append-only, subject to privacy and retention requirements. Record actor, source, scope, observed/effective times, semantic and catalogue versions, supersession, and idempotency. Scope or semantic changes invalidate incompatible reuse; they do not erase history. PROV distinguishes entities, activities, agents and derivation; FHIR separately models questionnaire definitions and responses. [PROV, FHIR]

**Migration:** retain the original graph snapshot; map each existing `resourceRequirements` array to AND-of-OR guards and each edge to a role-labelled relation. Do not convert a candidate into a confirmed scenario. Import legacy absence without an adequate completeness certificate as unknown, and an `answered` state without its value as unresolved. Preserve opaque extensions and validate both schema and semantics before enabling a new pack.

In memory, the latest graph snapshot’s requirement mapping agreed for **229,376** combinations; a relational reachability projection agreed with a simple traversal for 14 roots. These checks do not validate the full planner. The legacy 1.0 schema rejected that 2.0 graph with 23 validation errors; its own template validated. [abossard/ahm-model-demo:src/web/ui/src/questionGraph/data.ts:267-303](/Users/abossard/Desktop/projects/ahm-model-demo/src/web/ui/src/questionGraph/data.ts#L267-L303), [Azure/azure-health-model-skills:skills/healthmodel-plan/templates/question_graph.schema.json:1-10](/Users/abossard/Desktop/projects/healthmodel-skills/skills/healthmodel-plan/templates/question_graph.schema.json#L1-L10).

## Counterexamples from the local graph

- In a planner snapshot with SHA-256 `5e05940574199307bde2a9397b3c451037f6cb8543ec3c90a9e71de54ec99fd3`, an in-memory example with two equivalent questions and alternative evidence paths merged their prerequisites into a conjunction. With one path available and the other unknown, the merged question was blocked. Whether this is correct depends on whether the prerequisites are joint or alternative—information the simple list does not express. The source changed concurrently; recheck before acting. [abossard/ahm-model-demo:src/web/ui/src/questionGraph/model.ts:223-298](/Users/abossard/Desktop/projects/ahm-model-demo/src/web/ui/src/questionGraph/model.ts#L223-L298).
- Azure Resource Graph may return accessible subscriptions without indicating that requested subscriptions were omitted. Pagination plus HTTP 200 therefore cannot certify absence. [ARG]
- OpenTelemetry sampling can drop spans. No observed span does not prove that no dependency exists. [OTel trace]
- An MCP server may use stdio or HTTP; an HTTP `/health` check cannot establish a local stdio tool’s success. [MCP]

## Autoresearch log

The first draft used fixed classification, global keys and unqualified dependencies. The second added scoped identities, conditional guards and unknown preservation. A third batched all ready questions; a policy-changing question showed that this could ask a now-inapplicable severity question. The fourth required read/write independence and guard re-evaluation. A further primary-source check rejected “fresh and fully paginated means complete”: permission and source-coverage certificates are also needed.

| Synthetic result, 28 packets | Initial | Scoped | Unsafe batching | Guarded batching |
|---|---:|---:|---:|---:|
| Correct decisions, including pre-known | 68/85 | 81/85 | 81/85 | 81/85 |
| Interaction prompts | 84 | 31 | 29 | 29 |
| Semantic items | 84 | 31 | 32 | 31 |
| False-applicable items | 6 | 0 | 1 | 0 |
| Proxy information bits | 29 | 42 | 42 | 42 |
| Assigned burden units | 97 | 46 | 47 | 46 |
| Flagged option ambiguity | 2 | 0 | 0 | 0 |
| Guard checks and batch comparisons | 238 | 133 | 137 | 137 |

The four unresolved decisions occur in deliberately unknown-answer packets. Bits assume artificial uniform choices; burden and ambiguity are scripted, not user measurements. Operation counts are not latency. The initial draft is not a benchmark of the application.

| Packet | Final simulated trajectory; notable query/lifecycle condition | Correct/gold; prompts/items |
|---|---|---:|
| Website | Ask outcome | 2/2; 1/1 |
| SPA/API | Ask critical flow | 2/2; 1/1 |
| MVC, no alerts | Skip severity and recipient | 3/3; 0/0 |
| API | Ask critical flow | 2/2; 1/1 |
| Remote MCP | Ask critical flow | 2/2; 1/1 |
| Local MCP | Ask outcome without requiring HTTP | 2/2; 1/1 |
| Middleware | Ask fallback | 3/3; 1/1 |
| Shared platform | Ask owner for the second scope | 4/4; 1/1 |
| Queue | Ask use, then deadline | 4/4; 2/2 |
| Ingestion | Ask freshness | 3/3; 1/1 |
| Batch | Ask deadline | 3/3; 1/1 |
| AI without retrieval | Ask discriminator; skip grounding | 3/3; 1/1 |
| Hybrid | Ask second scoped flow | 3/3; 1/1 |
| Resource-free | Ask outcome and flow; retain evidence gap | 3/3; 2/2 |
| Denied/partial | Ask user-known flow; retain evidence gap | 2/2; 1/1 |
| Changed scope | Re-ask scoped limit | 4/4; 1/1 |
| Conflict | Ask adjudication; toy assumes authoritative resolution | 2/2; 1/1 |
| Unknown outcome | Stop with blocked flow | 0/2; 1/1 |
| Alert answered no | Skip conditional questions | 3/3; 1/1 |
| p50 versus p99 | Keep limits distinct | 4/4; 1/1 |
| New workload pack | Ask flow | 2/2; 1/1 |
| Exact duplicate | Ask once | 3/3; 1/1 |
| Cyclic topology | No question; retain telemetry gap | 2/2; 0/0 |
| Alternative fallback | Preserve OR | 5/5; 1/1 |
| Alert enabled | Ask alert; bundle independent severity/recipient | 5/5; 2/3 |
| Retrieval unknown | Stop with grounding applicability unknown | 2/4; 1/1 |
| Two owners | One presentation, two scoped answers | 4/4; 1/2 |
| Policy changes guard | Ask policy first; suppress severity | 4/4; 1/1 |

Two additional separately tested packets—silent partial inventory and sampled traces—remain unknown, not absent. In a 16-combination synthetic evidence grid, the earlier pagination/freshness rule made 15 unsupported absence claims; the revised certificate rule made none. A separate hand-authored stopping fold gave 23 scope-complete and seven partial cases across 30 packets.

Thirty-three small reference-versus-mutant comparisons exercised these rules, including schema evolution and new workload registration. They were crafted checks, **not mutations of production code**. The combined 30-case design has not been run end to end.

## Completeness and adoption

Measure separately:

- decision detection recall against independently labelled obligations;
- correct resolution recall, with unknown/declined reported separately;
- false applicability and false completeness;
- semantic question items, interaction turns and observed user burden;
- provenance coverage, migration integrity and bounded query cost.

Freeze **120 independently annotated holdout packets**, stratified across all named workload families and including sparse, hybrid, denied, conflicting and changing-scope cases. Then run at least **50 opt-in shadow sessions**, with no effect on user-facing decisions or writes, reviewed by independent evaluators.

Suggested pilot gates: no observed false-complete or consent-bypass cases; at least 95% recall of independently labelled material decisions; at least 20% fewer semantic questions than the baseline without loss of recall; zero lossy migration cases; and all provenance/unknown-state checks passing. Report uncertainty intervals: zero failures in 50 sessions does not establish a low production failure rate. [NIST]

## Primary sources

All accessed 2026-11-30:

- [ISO/IEC 19502:2005, MOF abstract](https://www.iso.org/standard/32621.html), confirmed 2021.
- [SKOS, W3C Recommendation, 2009](https://www.w3.org/TR/2009/REC-skos-reference-20090818/); [OWL 2 Primer, 2012](https://www.w3.org/TR/2012/REC-owl2-primer-20121211/); [SHACL, 2017](https://www.w3.org/TR/2017/REC-shacl-20170720/).
- [N-ary relations, W3C Working Group Note, 2006](https://www.w3.org/TR/2006/NOTE-swbp-n-aryRelations-20060412/); [directed hypergraphs, arXiv v2, 2025](https://arxiv.org/abs/2410.16258v2).
- [OMG DMN 1.6, September 2026](https://www.omg.org/spec/DMN/1.6/About-DMN).
- [PROV-DM, W3C Recommendation, 2013](https://www.w3.org/TR/2013/REC-prov-dm-20130430/); [FHIR R4 Questionnaire](https://hl7.org/fhir/R4/questionnaire.html) and [QuestionnaireResponse](https://hl7.org/fhir/R4/questionnaireresponse.html), trial-use resources.
- [JSON Schema 2020-12](https://json-schema.org/draft/2020-12/json-schema-core), expired Internet-Draft; [OpenAPI 3.1.1](https://spec.openapis.org/oas/v3.1.1.html); [SQLite recursive queries](https://sqlite.org/lang_with.html).
- [OpenTelemetry metrics](https://opentelemetry.io/docs/specs/otel/metrics/data-model/) and [trace sampling](https://opentelemetry.io/docs/specs/otel/trace/sdk/#sampling); [MCP 2025-11-25 transports](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports).
- [Azure Resource Graph permissions and consistency](https://learn.microsoft.com/en-us/azure/governance/resource-graph/overview#permissions-in-azure-resource-graph).
- [Decision-targeted active learning, arXiv v2, 2021](https://arxiv.org/abs/2106.04193v2); [Hyafil–Rivest, 1976](https://people.csail.mit.edu/rivest/pubs/HR76.pdf); [NIST AI RMF 1.0](https://www.nist.gov/itl/ai-risk-management-framework).

## Stopping reason and strongest remaining counterexample

The independent loop stopped after guarded batching and certified-absence revisions; no further defect appeared in the separately exercised synthetic cases. **Adoption remains unverified:** the combined design, holdout and shadow test have not been implemented or run.

A hidden dependency outside readable scope can produce the same observations as no dependency. If the owner also does not know it, no question-selection algorithm can prove completeness. The correct result is a scoped, explicit gap—not a complete model.
