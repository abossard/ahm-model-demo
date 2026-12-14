# 07 — Repo integration for the question graph

Labels: `ahm:` = `/Users/abossard/Desktop/projects/ahm-model-demo` (branch `main`, clean at start). `hms:` = `/Users/abossard/Desktop/projects/healthmodel-skills` (branch `abossard/health-model-information-gaps`, 7 modified or deleted files and 3 untracked directories in the working tree).

## 1. Scope, method, snapshot

- Method: `git` (status, show, ls-files, hash-object, rev-parse, tag), `grep` and `view` on source. In-memory JSON Schema checks with `ahm:src/agent/.venv` (jsonschema 4.26.0), read-only. No test suites run, no files written, no network or Azure calls.
- Line numbers reflect the state I read. The `ahm:` tree changed during the run (§2.8).

## 2. Observed facts

### 2.1 Request-for-answers contract (`hms`)

- The working tree rewrote the contract, uncommitted. `hms:skills/healthmodel-plan/templates/request_for_answers.schema.json` is draft-07 (line 2). It requires `schema_version` and `questions` (line 8). A question requires `id` (`^Q_[A-Z0-9_]+$`), `gap_refs` (at least one string), `question`, `rationale`, and `widget` (lines 18–46). Widget types are `boolean | number | text | single_select | multi_select | select_resource` (lines 48–63, typed definitions 64–190). `response.state` is `answered | unknown | declined`. `response.value` has no type constraint (lines 173–190). Examples are at lines 191–261.
- Schema-level checks: the schema is valid draft-07. Its example and both untracked instances validate with 0 errors: `hms:docs/healthmodel/request_for_answers.json` (2 questions) and `hms:.arm_blob/request_for_answers.json` (17 questions). These probes are accepted, although they should be rejected: a boolean widget with a text value; `single_select.proposed` outside `options`; `number` with `min > max`; `answered` with no `value`.
- The committed HEAD contract differs. Its `$schema` is 2020-12 and its title is "Health model information-gap requests". It requires `schema_version, models, questions`. Each question requires 18 fields, including `model_refs, item_refs, source_refs, status, action, answer_format, quality_gain*, proposed_answer, responses, resolution_sources, superseded_by` (`git show HEAD:skills/healthmodel-plan/templates/request_for_answers.schema.json`).
- Validator and tests exist only at HEAD. `hms:skills/healthmodel-plan/scripts/validate_request.py` (643 lines) has `check_modelspec` at line 256, requires seven gap columns at line 325, checks `gap_refs` against registered gaps at lines 368–404, and has a CLI with `--modelspec` at 625–635. `hms:evals/test_request_for_answers.py` has `RequestValidatorTests` at line 147 with 13 tests (152–768). The working tree deletes both. `git grep` finds no remaining tracked reference. HEAD's `EVAL.md:18` and `SKILL.md:129` pointed to them.
- Working-tree planner instructions (`hms:skills/healthmodel-plan/SKILL.md`): write `request_for_answers.json` beside the modelspec (lines 64–70). Validate with `uvx check-jsonschema` (line 121). `gap_refs` names modelspec gaps (line 125). Apply a response only when type, bounds, options and resource scope fit (lines 128–131). The schema alone does not check these.
- The modelspec template (working tree): S-IDs at line 127, "User input and decisions" at 135, and a "Gaps and open decisions" table with **six** columns (165–167). The HEAD template has seven (HEAD line 192). The HEAD validator expects seven, so it does not fit the vendored or working-tree template.

### 2.2 Planner skill in `ahm` (vendored copy)

- `ahm:src/agent/skills/healthmodel-plan/SKILL.md` contains no request-for-answers text. A grep of `ahm` finds no match for `request_for_answers` or `gap_refs`.
- Its blob (`6ad05d…`) matches no commit of `hms:skills/healthmodel-plan/SKILL.md`. Tags `skills-v20261028-11c878ab` (11c878a) and `skills-v20261102-d6ed76ed` (d6ed76e) both carry `c05d9cb…`. The vendored `healthmodel-analyze` and `healthmodel-build` SKILL.md files also match neither tag. The vendored `templates/modelspec.md` (`7e4a4d…`) and `plan.md` (`b291dd…`) do match both tags.
- `ahm:src/agent/README.md:4` says the skills are "vendored unchanged from healthmodel-skills 0.2.0". That is false for the three SKILL.md files. `hms:.claude-plugin/plugin.json:4` is version 0.2.0.
- Builder Tasks are offered only `healthmodel-plan` and `healthmodel-build` (`ahm:src/agent/src/skillset.py:31-32`; `ahm:src/agent/src/builder.py:7`).
- Grounding globs every `*/templates/*` file (`ahm:src/agent/src/grounding.py:79-85`). `ahm:src/agent/tests/test_skills.py:79` asserts the exact list `["main.bicep","modelspec.md","plan.md"]`. A request schema placed in a skill's templates folder would change both.

### 2.3 Builder analysis (owner chain)

- AGENTS.md:24 names the owners: `builder_mcp.py` (transport), `builder.py` (Session actions), `builder_design.py` (preview and documents), `builder_apply.py` (creation).
- Result contract: `ahm:src/agent/src/contracts/task-result.schema.json` and `ahm:src/web/app/contracts/task-result.schema.json` are byte-identical (sha256 `4b154a56…`). `$defs.builderAnalysis` requires `kind, summary, rows, plan, metrics` and sets `additionalProperties: false`. `builderPlan` requires `objective, flows, gaps`. `gaps` is an array of at most 12 `builderText` strings (maxLength 800). `decisions[].basis` is `inventory | measurement | assumption | userInput`.
- Parity: `ahm:tests/test_model_diff.py:102-107` byte-compares three files: `task-result.schema.json`, `builder_rules.py`, `show_me.py`.
- Agent submission: `ahm:src/agent/src/contracts/__init__.py:25` (`submission_schema`, inlines `$defs` into the submit tool; builder patch at 64–77), `:81` (`validate_task_result`), `:93` (`builder_correction`). `ahm:src/agent/src/tools.py:438` (`result_kind`), `:672–695` (`result_problems`: builder problems plus measurement problems), `:756` (`submit`), `:795` (`submission_tool`).
- Sandbox tools include `run_shell` (`tools.py:834`). The web app reads only the accepted `submit_result`, so sandbox files are not an output channel. `plan.md` (Risks) says sandbox files are lost when a conversation expires.
- Rules (byte-identical copies, sha `58e35e…`): `ahm:src/web/app/contracts/builder_rules.py:11` (`referenced_resources`, the `R1…` refs), `:16–29` (`expand_resource_refs`, which expands only the `resourceId` and `resourceIds` keys), `:69` (`builder_problems`; analyze coverage 79–86, decisions 88–99, `userInput` only on revisions).
- Write boundary: `ahm:src/web/app/task_runner.py:493` (`_conclude`) checks the expected kind (510), expands refs (511), runs `model_diff.validate_result` (516), the show-me check, and `builder_design.validate` (521). The accepted result is saved with rows re-keyed to inventory IDs.
- Evidence before the agent runs: `ahm:src/web/app/task_runner.py:358–369` checks resources in batches of four (`check_builder_signal` at 362) and saves `observedMetrics` and `signalChecks` to the Task (368–369).
- Envelope: `ahm:src/web/app/task_runner.py:102` (`agent_message`) sends the whole `builder` dict with referenced resources.
- Actions: `ahm:src/web/app/builder.py:95` (`perform`; the write lock covers only analyze, revise, propose, and create, line 100), `:113` (`state`), `:161` (`analyze`; `MAX_BUILDER_RESOURCES` 32), `:202` (`propose`), `:214` (`revise`; the prompt must be non-empty and ≤2000 characters, 215–217; carries `previousPlan` and `previousMetrics`), `:28` (`reviewed_workload`), `:49` (`builder_activity`).
- Plan display: `ahm:src/web/ui/src/builder/types.ts:32-47` (`Analysis.plan.gaps: string[]` at line 42), `WorkloadPlan.tsx:59-60`, `PlanRevision.tsx:28`.
- Local no-Azure path: `ahm:src/web/app/fake_agent.py:156–211` (`builder_result`) emits `plan.gaps` strings and decisions with `basis`.

### 2.4 Resource inventory and metrics

- Inventory (Resource Graph): `ahm:src/web/app/healthmodels.py:144` (`builder_groups`), `:150–171` (`builder_resources`: validates the group ID, joins `healthresources` for `availabilityState`, retries without the join on 400 or 403), `:173` (`builder_location`), `:186` (`check_builder_signal`).
- Action: `ahm:src/web/app/builder.py:108` (`inventory`), `:21` (`group_of`, ARM ID check).
- Client types: `ahm:src/web/ui/src/builder/types.ts:11-16` (`AzureResource`), `:57-61` (`BuilderEvidence`).
- Metric probe: `ahm:src/web/app/builder_signals.py:14-19` (`PREFERENCE`, `AGGREGATIONS`), `:40` (observation `unit` taken from Azure metric metadata), `:62–119` (`observe`; statuses `verified | no_data | unsupported | unavailable`).
- Agent samples: `ahm:src/agent/src/builder.py:10` (`selected_resource`), `:50` (`note_samples`), `:67–75` (`measurement_problems`: a sample must come from a successful PT5M query). `ahm:src/agent/src/tools.py:204–205` records them.
- Unit vocabulary mismatch: the schema's `number.unit` examples are `s, ms, %, requests/min` (`hms:…schema.json`, 74–90). Azure units in the app are `Percent`, `MilliSeconds`, `Count` (`ahm:src/web/app/fixture_models.py:217`; `ahm:src/web/ui/src/model/timelineHover.test.ts:88-90`).
- Name collision: `ahm:src/web/app/inventory.py` is the health-model catalog and graph reader (`list_models` 80, `read_inventory` 150, `inventory_from` 154). It is not the builder's Resource Graph inventory.
- Limits: `ahm:src/web/app/config.py:41` (`INSTRUCTION_MAX_CHARS` 2000), `:55` (`MAX_BUILDER_RESOURCES` 32).

### 2.5 Graph rendering

- Builder graph: `ahm:src/web/ui/src/builder/PlanDiagram.tsx:14` (`Vertex`; `kind` union at 17 is closed), `:24` (`Diagram`, not exported), `:43` (`workloadDiagram`, client-side from the analysis), `:71` (`designerDiagram`, uses server positions from `Preview.entities`), `:90` (`categories`), `:100` (`PlanDiagram`: `arrange` at 107, `edgePorts` at 113, React Flow canvas).
- Shared primitives: `ahm:src/web/ui/src/model/arrange.ts:1140` (`arrange(nodes, edges, direction, options)`), `ahm:src/web/ui/src/model/edgeRouting.ts:143` (`edgePorts`), `ahm:src/web/ui/src/model/tidy.ts:11` (`TILE`), `ahm:src/web/ui/src/model/layout.ts:150–160` (`LayoutId`) and `:204` (`DEFAULT_LAYOUT_ID`).
- Workspace views are health-model only. `ahm:src/web/ui/src/views/types.ts:13-29` (`ViewProps`: `Entity` and `Relationship` with health state), `ahm:src/web/ui/src/views/registry.ts:50–59` (`PARTS`, `VIEW_DEFINITIONS`), `ahm:src/web/ui/src/model/views.ts:6` (`VIEW_IDS`) and `:23–29` (`VIEWS`), `ahm:src/web/ui/src/components/GraphView.tsx:31–91`. `ahm:src/web/ui/src/views/README.md` says to add a view in `VIEWS` and `PARTS`.
- A second graph constructor on the server: `ahm:src/web/app/builder_design.py:155` (`preview`) builds entities and relationships with fixed `center()` positions.
- MCP diagram: `ahm:src/web/app/builder_mcp.py:25–26` (`DIAGRAM_URI`, `DIAGRAM_TOOL = show_health_model_diagram`); `ahm:src/web/ui/src/diagram/data.ts:3` (`DiagramEntity`), `:8` (`DiagramData`), `:17` (`diagramEntity`), `:24` (`diagramData`, up to 6 neighbors).
- Show me: `ahm:src/web/ui/src/builder/builderDestinations.ts:7–14` (handle `builder`; ids `resource/Rn`, `signal/Rn`, `design/<id>`). `ahm:src/web/app/contracts/show_me.py:49–60` (`prose_fields`, which does not include `plan.gaps` or question text), `:112` (`result_problem`).

### 2.6 Persistence and export

- Sessions store: `ahm:src/web/app/sessions_store.py:54` (`traced` wraps each public coroutine in a span and maps `AzureError` to `StoreUnavailable`), `:74` (`home(owner)` = `users/<owner>`), `:117` (`MemorySessionsStore`: `append_apply` 207, `read_applies` 217), `:222` (`BlobSessionsStore`: `claim_creation` 251 with `overwrite=False`, `append_apply` 423, `read_applies` 426).
- Blob names: `users/<owner>/<sid>/session.json` (322, 390), `tasks/<seq>/task.json` (351–367, 399), `base.json` (411), `events.jsonl` (417), `applies.jsonl` (424), `creation.json` (252–256).
- Doc drift: `ahm:docs/redesign/plan.md:398–410` shows `<sid>/…`. It omits the `users/<owner>/` prefix and `creation.json`.
- Creation receipt: `ahm:src/web/app/builder_apply.py:46–61` (`creation_status`) returns the last `applies.jsonl` entry when no "created" entry exists (line 61). Any non-creation record appended to `applies.jsonl` would be read as a creation status.
- Task lifecycle: `ahm:src/web/app/task_runner.py:168` (`start`, `create_task`), `:271` (`_emit`, `append_event`), `:319` (`_save_final`), `:493` (`_conclude` saves the accepted result).
- Export: `ahm:src/web/app/builder_design.py:71` (`documents`) builds plan.md and modelspec.md. Lines 66–67 put `plan.gaps` into "Evidence gaps" in plan.md only. Line 136 writes a fixed-text "Gaps and open decisions" section into modelspec.md. `:155` (`preview`) returns `{…, plan, modelspec}` strings.
- Client download: `ahm:src/web/ui/src/builder/bridge.ts:42–47` (MIME hard-coded to `text/markdown` at line 44), `types.ts:142` (name union `"plan.md" | "modelspec.md"`), `Builder.tsx:288`.
- Limits: `ahm:src/web/app/config.py:53–54` (`MAX_SESSIONS` 200, `MAX_TASKS_PER_SESSION` 50).

### 2.7 Tests and checks

- Commands (`ahm:AGENTS.md:54–60`): `.venv-health-ui/bin/python -m unittest discover -s tests`; `npm --prefix src/web/ui run typecheck`; `npm --prefix src/web/ui test`; e2e; `uv run --project src/agent python -m unittest discover -s src/agent/tests`. Style (`AGENTS.md:53`): unittest with `subTest`, vitest `it.each`.
- Harness: `ahm:tests/test_task_runner.py:69` (`ScriptedAgent`), `:93–117` (`Env`: `MemorySessionsStore`, `FixtureHealthModels`, `ScriptedAgent`, `TaskRunner`), `:128` (`SuccessTests`).
- Builder tests: `ahm:tests/test_builder_plan.py:18` (planned-model and revision tests), `:98–108` (iterates every `builder_mcp.TOOLS` entry and checks that only start tools carry `showMeHandles`). `ahm:tests/test_builder_signals.py:8,43,86`. `ahm:tests/test_builder_apply.py:20,79,162`.
- Store tests: `ahm:tests/test_sessions_store.py:37` (`FakeContainer`), `:166` (`StoreCase`), `:176` (`StoreContractTests`), `:471` (`BlobStoreTests`).
- Agent tests: `ahm:src/agent/tests/test_builder.py:21–117`. `ahm:src/agent/tests/test_instructions.py:290–300` checks result shapes for explain, review, and design only. It does not check `builderAnalysis` or `builderProposals`.
- UI tests: `ahm:src/web/ui/src/builder/PlanDiagram.test.ts:1–39` (`it.each` on pure functions), `Builder.test.tsx:1–45` (mock tools harness; cases from 65), `bridge.test.ts:1–12`.
- CI: the only tracked workflow in `ahm` is `.github/workflows/onboarding-tour.yml`. In `hms` it is `healthmodel-skills-release.yml`. This comes from `ls-files`, not from reading workflow contents.
- Tool parity: no test ties `bridge.ts` call names to `builder_mcp.TOOLS` keys. A grep found only `bridge.ts`, `bridge.test.ts`, and `tests/test_auth_api.py`.

### 2.8 Concurrent work in the `ahm` tree (observed, not evaluated)

- Untracked `ahm:docs/research/question-graph/` (`02-reader-evidence.md`, `04-resource-scenarios.md`, `08-graph-experience.md`, written 16:35–16:38). I did not evaluate their content.
- Untracked `ahm:src/web/ui/src/questionGraph/` (16:34–16:39): `data.ts`; `graph.json` (static, 42 nodes, 48 edges, 8 resources); `model.ts` and test; `ratings.ts` (ratings persisted in `localStorage` under `RATINGS_KEY`, line 3); `types.ts` (`NodeKind` 1–10, `QuestionWidget` 35–46, `PlannerQuestion` 47–52, `GraphNode` 81, `QuestionGraph` 101); `QuestionGraphApp.tsx` (default export at 229; imports `arrange` from `../model/arrange` and uses `@xyflow/react` directly).
- Nothing outside that folder imports it, so it is not mounted.
- `PlannerQuestion` and `QuestionWidget` mirror the working-tree schema by hand. There is no JSON-Schema-to-TypeScript codegen (`ahm:src/web/ui/package.json` has none). `builder/types.ts` is hand-maintained too.

## 3. Inferences (not directly verified)

1. The Task result owns the builder plan (`task.json`, with views rebuilt from it). Questions should be a projection of the accepted result plus an append-only response log, not a second plan store.
2. Files cannot be the request channel in `ahm`. Sandbox files are not an output, and the web app reads only the accepted `submit_result`. The request has to be a TaskResult field, or be derived in the web app.
3. `gap_refs` cannot resolve against `plan.gaps` strings, so stable IDs need a new field or a new structure. Changing `plan.gaps` to objects is breaking for: both task-result schema copies, both `builder_rules` copies, `builder_design.plan_sections` (66–67), `fake_agent` (156–211), `types.ts:42`, `WorkloadPlan.tsx:59–60`, `PlanRevision.tsx:28`, and the fixtures in `test_builder_plan.py` and `Builder.test.tsx`.
4. `applies.jsonl` is unsafe for response records (`builder_apply.py:61`).
5. Any new write action must join the lock set at `builder.py:100`, or two tabs can answer concurrently.
6. Responses must carry forward through revisions, because each revision is a new Task (`builder.py:214–233`), the same way `previousPlan` does.
7. `expand_resource_refs` (`builder_rules.py:16–29`) does not expand `select_resource.proposed` or `scope`. The agent must emit full ARM IDs there, or the expansion keys must be extended.
8. Show-me markers cannot appear in question text unless `show_me.prose_fields` (49–60) is extended.
9. A workspace view is the wrong owner for a question graph, because `ViewProps` is health-model specific. The builder path (`PlanDiagram`) is the nearest owner.
10. The request schema has no entity or resource references, apart from widget values. Question-to-entity edges need an owner (U10).
11. "Answer, then revise" reuses existing paths: store the response, then start `builder_revise` with the answers in the envelope. `revise` rejects an empty prompt (`builder.py:215–217`), so answers-only revision needs a small change.

## 4. Recommended smallest end-to-end slice

One owner per concept:

| Concept | Existing owner to reuse | Smallest addition |
|---|---|---|
| Planner questions | `builderAnalysis` in task-result schema (both copies) | Optional `questions` (≤8), using the working-tree question `$defs` |
| Gap identity | `builderPlan.gaps` (strings) | Optional `gaps: [{id,text}]` beside it (additive), or structured `gaps` (breaking). See U3 |
| Output validation | `builder_rules.builder_problems` (both copies), `_conclude` | Unique `Q_` IDs; `gap_refs` resolve; select-resource ARM IDs resolve against `builder.resources` |
| Response fit | None | New pure web-app module, enforced in `builder.py`, tested with `subTest` |
| Resource picker | `Builder.inventory` (108), `group_of` (21), `AzureResource` (types.ts:11) | None |
| Metric defaults and units | `observedMetrics`, `metrics[]` (types.ts:57–61; builder_signals.py:40) | Unit mapping (U8) |
| Response persistence | Session store `append_apply` / `read_applies` pattern | `responses.jsonl` per Task, `append_response` / `read_responses` in both backends |
| Write action and MCP tool | `builder_mcp.TOOLS` (73), `Builder.perform` (95) | `builder_answer` tool and action; add to the lock set (100) |
| Carry forward on revise | `builder.revise` (214), `previousPlan` pattern | Answered questions in the revision envelope; allow answers-only revise |
| Export | `builder_design.preview` (155), `documents` (71) | `requestForAnswers` JSON text in preview; widen download union (types.ts:142); parametrize MIME (bridge.ts:44) |
| Graph | `PlanDiagram` (100), `arrange` (1140), `edgePorts` (143), `TILE` (11) | Pure builder returning `PlanDiagram`'s `Diagram` shape; add kinds to `categories` (90) |
| Show me | `builderDestination` (builderDestinations.ts:7) | Later: `question/<id>` handle |

Build order (tracer bullet):
1. Pin the contract (U1, U2). Copy the question `$defs` into `task-result.schema.json` in both copies, byte-identical. Extend the parity tuple at `test_model_diff.py:104`. Do not place it in `skills/*/templates`.
2. Extend `builderAnalysis` and `builder_problems` in both copies. `submission_schema` inlines the new `$defs` automatically. Update the BUILDER prompt (`instructions.py:102–109`) and `fake_agent.builder_result` so the local demo emits two questions.
3. Add the response-fit module and the `responses.jsonl` methods in both backends, with `StoreContractTests` coverage.
4. Add the `builder_answer` tool and action (add to the lock set), the state projection, and the `types.ts` and `bridge.ts` methods.
5. Add the request-JSON export in `preview`, widen the download union, and parametrize the MIME type.
6. Render the question list and graph through the `PlanDiagram` path. Keep the prototype out, or merge its types into `builder/types.ts`.
7. Only then: revise-with-answers and show-me handles.

Tests to add (AGENTS style):
- Agent: new cases in `src/agent/tests/test_builder.py`; extend `test_instructions.py` to cover builder result shapes.
- Web: an Env-based analysis-with-questions case in `tests/test_task_runner.py`; a case in `tests/test_builder_plan.py`; `StoreContractTests` for responses, covering both backends; a new `tests/test_questions.py` for response fit with `subTest`.
- Parity: `test_model_diff.py:104` (update only if a new contract file is added).
- UI: `it.each` tests for the pure question-graph builder; a mock-tools case in `Builder.test.tsx`; a `bridge.test.ts` case for the new call.

Do not build:
- a generic knowledge-graph store or a second graph renderer;
- any question file written to disk by the agent or the app;
- a new entry in `VIEW_IDS`;
- `localStorage` as the only copy of answers (the prototype's ratings pattern);
- a second ARM-ID validator (reuse `group_of`).

## 5. Unresolved ownership questions

- **U1. Canonical request contract.** HEAD (committed, 18-field question, `models` with quality) or the working tree (uncommitted, widget and response)? Who commits it? Until then, pin a copied version and record its hash. Owner: `hms` maintainers.
- **U2. Vendoring.** Who re-vendors `ahm:src/agent/skills/*`? The current copy matches no upstream `SKILL.md` tag, and the README claim is wrong. How is drift detected? Owner: `ahm` agent owner.
- **U3. Gap identity.** Who assigns gap IDs (planner, agent, or app)? How are they kept stable across revisions, given that `plan.gaps` has no IDs and each revision is a new Task?
- **U4. Response-fit validation.** The schema does not enforce it, and the planner text says to check it. Should the app enforce it at the write boundary? Then the rules need one owner, and the unit vocabulary (Azure `Percent` versus schema `%`) needs one owner too.
- **U5. Response lifecycle.** Per Task, or session-scoped? Does a revision carry answers forward? Sessions are never deleted, so what does "drop an answered question" mean?
- **U6. Terminology.** The GLOSSARY uses "question" for a Task and the UI lists Tasks as "Questions" (`GLOSSARY.md:23–26`). What term does a request use? `AGENTS.md:5` says terms follow the glossary. Owner: product or glossary owner.
- **U7. Surface.** Does the question UI live in the builder View (a separate bundle, `vite.builder.config.ts:7`), the workspace Session panel (`SessionView.tsx`, `TaskDetail.tsx`), or both? Where does the graph live?
- **U8. Unit mapping.** Schema examples (`s, ms, %, requests/min`) versus Azure units (`Percent`, `MilliSeconds`, `Count`). Owner: whoever owns the widget unit vocabulary.
- **U9. ID namespaces.** `ahm:docs/healthmodel/modelspec.md:189–193` uses `Q_WEB_VIEW_5XX` for executable queries. The request schema uses `^Q_[A-Z0-9_]+$` for questions. Who owns prefixes?
- **U10. Entity linkage.** Question-to-entity edges have no source. The request schema has none, and the template's "Affected items" column is the only candidate. Should edges come from `builder_design.preview` entity names or from modelspec affected items?
- **U11. Which "gap" feeds questions?** Three exist: `plan.gaps` (strings, plan.md), `diff.findings` ("Coverage gaps" in `ModelPreview.tsx:69–78`), and the modelspec gap table (skill). Each is a different owner.
- **U12. Two planner sources.** Whose planner runs: the hosted builder agent in `ahm`, or the local `hms` skill that writes three files under `docs/healthmodel/`? The file-writing contract cannot apply inside `ahm`.
- **U13. Prototype ownership.** Who owns `src/web/ui/src/questionGraph/`? It duplicates the question types and a graph vocabulary, so it should merge into `builder/types.ts` or stay a separate research app.
- **U14. Untracked fixtures.** `hms:.arm_blob/` and `hms:docs/healthmodel/` are untracked. `hms:.arm_blob/arm_blob.json` is an ARM template export (I read its top-level keys only). Who reviews it before any reuse?
- **U15. Agent prompt claim.** `ahm:src/agent/src/instructions.py:102` says "The View handles questions…", but the builder View has no question UI. Is this a pending feature or stale text?

## 6. Conflicts, gaps, limits

- Doc drift: `plan.md:398–410` vs the code paths in `sessions_store.py:74, 252–256`.
- Provenance: the agent README's "unchanged" claim vs the three SKILL.md blobs that match no tag.
- Validator vs template: the HEAD validator expects seven gap columns (`validate_request.py:325`). The tagged and working-tree templates have six (`modelspec.md:165`, `:167`).
- Test gaps: no automated check of request JSON exists in `hms` now, and `SKILL.md` relies on `check-jsonschema`, which no CI runs. Neither repo has CI that runs its unit suites, based on `ls-files` only.
- Three modelspec formats exist: the skill template (six-column table), `builder_design.documents` (fixed text at line 136), and `ahm`'s own `docs/healthmodel/modelspec.md` (executable-query catalog, `S01…S11`).
- Not established: whether any builder test currently fails; behavior against live Azure; whether the sibling notes contradict these findings (I only confirmed they exist); playground and infrastructure were not reviewed; the layout engines were read only at signature level.

## 7. Verification performed (read-only)

- `git` status, log, ls-files, show, hash-object, rev-parse, and tag in both repos. Nothing staged or committed.
- In-memory Draft-7 checks with `ahm:src/agent/.venv` (jsonschema 4.26.0): the schema is valid; its example and both untracked instances have 0 errors; four probes were not rejected.
- No test suite run, no files written, no network or Azure calls.
