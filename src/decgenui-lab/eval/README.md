# Decgenui evaluation harness

## Boundary

Use this directory for the browser instrument, the Layer 1 grader, fixtures and tests.
Keep these tools outside the `.NET` production BFF because they drive one evaluation client.
The browser tool records behavior, but it does not serve production requests or deploy a health model.

The harness writes runtime state under `DECGENUI_EVAL_HOME`.
By default, the state stays in the local state directory for the user.
The worker keeps one browser context and page in memory.
It does not write cookies or storage state.
Each run stores turn records, full documents and telemetry outside this repository.

## Run the driver

Start the frontend and backend before you use the driver.
The frontend uses `http://localhost:5195/#a2ui-builder` by default.
Set `DECGENUI_EVAL_URL` when the frontend uses another address.

Run these commands in order:

1. `node src/decgenui-lab/eval/driver.mjs start 01-banking sepa-clearing-core`
2. `node src/decgenui-lab/eval/driver.mjs act 01-banking '[{"op":"clickOption","group":"Resource role","label":"Primary","checked":true}]'`
3. `node src/decgenui-lab/eval/driver.mjs inspect 01-banking`
4. `node src/decgenui-lab/eval/driver.mjs screenshot 01-banking docs/decgenui-lab-evals/screenshots/01-banking.png`
5. `node src/decgenui-lab/eval/driver.mjs export 01-banking evaluation-output/01-banking`
6. `node src/decgenui-lab/eval/driver.mjs stop 01-banking`

`start` selects one workload and starts one local control worker.
The worker listens on an address under `127.0.0.1`.
Every later command uses the same page, so drafts, focus, errors and retry controls stay present.

`act` accepts one action object or a list of action objects.
The `clickOption` action needs an exact `group` and `label`.
It rejects ambiguous controls and records no-op clicks separately from effective clicks.
The driver supports `fillText`, `sendChat`, `setSlider`, `clickButton` and `clickTab`.
Each text event saves `pre_text_snapshot.json` before the first input.
Each completed text event writes one friction record under `friction/`.
The action may provide `friction` fields for the widget, options, wanted value and cause.

`inspect` returns the visible state and the full server snapshot.
`screenshot` captures only the element with the name `Health model graph`.
`export` writes separate `plan.md` and `modelspec.md` files.
It also writes the snapshot, page record, telemetry, pre-text state, turns and friction records.
Each `act` writes `turns/turn-NNN.json` with latency, actions, counters, errors and results.
Run `stop` after every evaluation, including a failed evaluation.

## Grade a run

Run the grader after `export`:

```shell
.venv-health-ui/bin/python src/decgenui-lab/eval/grader.py grade \
  --golden src/decgenui-lab/eval/golden/01-banking.json \
  --snapshot evaluation-output/01-banking/snapshot.json \
  --output evaluation-output/01-banking/grade.json
```

The grader compares selected resources, exclusions, impacts, groups, targets and signal coverage.
It reports item recall, item precision, exclusion accuracy, impact match and target match.
It reports group membership and a coverage or gap record for each target.
It reports golden facts that first appear in free text.
It also reports unmeasured targets and invariant violations.
The grader rejects malformed fixtures and snapshots.

Write a manifest that pins the prompt, skill, driver and golden fixture:

```shell
.venv-health-ui/bin/python src/decgenui-lab/eval/grader.py manifest \
  --prompt docs/decgenui-lab-evals/prompts/eval-protocol.md \
  --skill docs/decgenui-lab-evals/proposed-skill/blind-persona-eval-loop/SKILL.md \
  --driver src/decgenui-lab/eval/driver.mjs \
  --fixture src/decgenui-lab/eval/golden/01-banking.json \
  --output evaluation-output/01-banking/manifest.json
```

The manifest stores names and SHA-256 values only.
It does not store browser state, credentials or absolute paths.

## Crop reference screenshots

Run this command after Playwright writes full-page captures:

```shell
.venv-health-ui/bin/python src/decgenui-lab/eval/crop_model_screenshots.py
```

The crop tool uses the Python standard library.
It finds the full-page separator and chat gutter.
It keeps the toolbar, progress strip, readiness panel and model graph.
It removes the chat rail.
It rejects unknown framing.
It can run again after a crop because it preserves a valid model-only frame.

## Export evaluation records

`export_journeys.py` reads driver turn and state records.
It writes one journey, one `plan.md` file and one `modelspec.md` file for each slot.
Run it after the driver exports the final state.
Review the generated journey text for synthetic data before you share it.

`export_appinsights.py` reads Application Insights for the same run.
It writes request, dependency, latency and failure evidence for the telemetry report.
Run it after `export_journeys.py` so both reports use the same slot and run identity.
Neither export program changes the browser run or the Layer 1 grade.

## Run the tests

Use the project Python environment:

```shell
.venv-health-ui/bin/python -m unittest discover -s src/decgenui-lab/eval/tests
```

The tests cover grader metrics, invalid input, invariant failures, fixture partitioning and hashes.
They also check the driver syntax, crop framing, and personal path exclusions.
