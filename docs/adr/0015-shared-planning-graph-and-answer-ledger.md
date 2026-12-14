# Shared planning graph and append-only answer ledger in SessionsStore

Both the health model builder (`/builder`) and the question explorer (`/question-graph`) operate on one canonical **Planning graph** backed by `SessionsStore` (ADR 0005), rather than a separate database or a client-only shadow model.

The static, versioned **Decision catalog** (`graph.json`, byte-parity checked between `src/web/app/contracts/question-graph.json` and `src/web/ui/src/questionGraph/graph.json`) stays strictly design-time and never stores live workload answers. Each Session stores its per-workload **Answer ledger** as an append-only JSONL stream (`users/<owner>/<sid>/planning/answers.jsonl`) alongside its `session.json` and `tasks/<seq>/` blobs, plus a derived snapshot (`users/<owner>/<sid>/planning/snapshot.json`) rebuilt from the ledger. A Session's live **Planning graph** is a deterministic projection of: (1) the Decision catalog, (2) live Azure inventory and signal observations on the latest builder analysis Task, (3) additive agent-emitted `gapItems` and `questions` in `builderAnalysis`, and (4) the Session's Answer ledger.

Validated questions merged from `request_for_answers.json` are kept in the same Session store as `users/<owner>/<sid>/planning/imports.json`; `/api/sessions/<sid>/planning` routes and `builder_planning_*` MCP tools are two transports for this one projection, not separate stores.

Planning questions use a unified five-value provenance vocabulary (`inventory | reader | measurement | assumption | user`), mapping legacy builder `userInput` decisions to `user` without breaking saved Tasks. Recording an answer validates widget/type/bounds/resource fit on the server, appends to the Answer ledger under the per-Session write lock, immediately refreshes the Planning graph, `modelspec.md`, `plan.md`, and `request_for_answers.json` exports, carries forward to `builder_propose`, and unlocks answers-only `builder_revise`. Unanswered, `unknown`, and `declined` questions remain visible as assumptions or gaps and never block `Designs` or `Create`. Evidence prerequisites whose live state is `denied`, `unsupported`, or `unknown` escalate the dependent question to user-answerable instead of deadlocking. Graph-only metadata (`decisionKey`, `dependsOn`, `resolutionChannel`, `answerState`, `answerValue`, `proposalMode`, `priorityFactors`, `evidenceState`, staleness, escalation, and entity/flow links) is strictly excluded from projected `request_for_answers.json` (`schema_version: "1.0.0"`).

## Considered Options

- **Dedicated database (Cosmos DB serverless or SQLite):** enables cross-session graph queries and mutable catalog edits, but supersedes ADR 0005, adds Azure infrastructure and auth surface, and is costly to reverse.
- **Task-local JSON only (`task.json`) with stateless `/question-graph`:** smallest immediate delta, but leaves the explorer disconnected from live Sessions and loses append-only answer provenance across revisions.
- **Catalog-only or agent-only questions in Builder:** catalog-only cannot surface bespoke workload flows discovered during analysis; agent-only loses shared deterministic dependencies, deduplication, and widget guardrails.

## Consequences

- Both `/builder` (via MCP tools) and `/question-graph?session=<id>` (via authenticated `/api/sessions/{sid}/planning` routes) read and write the exact same Session Planning graph and Answer ledger, while unauthenticated `/question-graph` continues to work offline for pre-deployment exploration and `request_for_answers.json` round-trips.
- Existing Sessions stored before this change remain readable: an empty ledger produces the default catalog + analysis projection, and legacy `userInput` decisions normalize seamlessly.
- Adding or changing catalog content requires keeping the backend and UI copies of `question-graph.json` byte-identical (enforced by `tests/test_model_diff.py`).
