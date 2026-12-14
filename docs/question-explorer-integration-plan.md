# Question explorer integration plan

## Goal

Use one versioned **Planning graph** for the standalone explorer and the Create Health Model builder. The
graph combines the shared Decision catalog, the Session's Azure evidence and agent-emitted questions, and an
append-only Answer ledger. `request_for_answers.json` remains a projection and never carries graph-only
metadata.

## Phase 1: shared planning core

1. Keep the Decision catalog byte-identical in `src/web/ui/src/questionGraph/graph.json` and
   `src/web/app/contracts/question-graph.json`.
2. Store per-Session planning events in `planning/answers.jsonl`, imported question definitions in
   `planning/imports.json`, and a rebuildable projection in `planning/snapshot.json`.
3. Expose one authenticated Planning graph through `/api/sessions/<sid>/planning` and matching
   `builder_planning_*` MCP tools.
4. Validate widget values, Azure resource IDs, scope, response state, schema version and question identity at
   the server boundary.
5. Add agent-emitted `questions` and `gapItems` to `builderAnalysis` while keeping both TaskResult copies and
   builder rules byte-identical.

## Phase 2: Builder and full-screen Explorer

1. Reuse `QuestionGraphExplorer` in the Builder Workload step and on `/question-graph?session=<sid>`.
2. Keep standalone `/question-graph` unauthenticated for local pre-deployment use.
3. Let Builder and the full-screen Session view call the same REST/MCP operations for scope, answer, clear and
   request import.
4. Record answers immediately, mark scope-incompatible answers stale, and escalate denied/unsupported/unknown
   evidence instead of deadlocking dependent questions.
5. Hide ratings behind Review/Curation in production Session use; retain rich structured widgets and fixed
   question order.

## Answer lifecycle

- An answer records typed information. It does not approve intent, deployment or live verification.
- `unknown` and `declined` remain explicit open gaps and suppress repeated prompts only for the same scope.
- A scope or goal change invalidates reuse by scope hash without deleting the append-only event.
- Designs and Create never wait for unanswered questions.
- If answers exist, `Revise plan` may run with no extra prompt. The agent receives the current Answer ledger in
  the Builder Task.

## Verification

- Python: Session store, Planning graph, Builder/MCP, REST, TaskResult parity and preview-document tests.
- TypeScript: widget contract, graph projection, import/export, Builder embed and API bridge tests.
- Browser: standalone rich widgets and request round-trip, Builder answer persistence, full-screen Session
  reopen, mobile and focus behavior, and read-only graph connectivity/layout regressions.
- Offline end-to-end: run the real backend browser suite in local fixture mode, including Builder creation.
- Deployment: run `azd up` only after the local end-to-end suite passes and inspect the deployed route read-only.

## Non-goals

- No separate graph database, RDF store or production ontology service.
- No new unauthenticated Session route.
- No automatic Azure write from a question answer.
- No graph-only metadata in `request_for_answers.json`.
