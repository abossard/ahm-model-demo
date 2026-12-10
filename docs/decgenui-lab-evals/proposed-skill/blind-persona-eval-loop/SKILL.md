---
name: blind-persona-eval-loop
description: "Evaluate an interactive AI web app, generative UI or agent skill with blind browser personas. Grade each run with a golden spec and an independent grader. Turn friction into general rules that do not overfit the test fixtures. Use for persona tests, product-owner simulations, blind webpage tests, held-out workload checks, comparing scores between rounds, or the question why scores moved. Use it also when someone says test it with fake users, run a persona eval, or did the prompt rules really help."
---

# Blind persona eval loop

Test a product from the outside with fake users that hold a private goal. Then decide, with numbers, whether a change helped.

Three faults spoil most persona tests. Leakage shows answers to the product or to its authors. Confounding bundles many changes into one round. Self-grading lets the persona judge a result that it helped to write. Each step below removes one of these faults.

## Terms

- **SUT**: the system under test. It is an app, a generative UI or a skill.
- **Fixture**: synthetic input for one scenario, plus its golden spec.
- **Golden spec**: the machine-readable decisions and end state of a correct run (Appendix A).
- **Persona**: a fresh agent session that plays a user with a private brief.
- **Grader**: a program or a separate session. It scores artifacts and never sees persona scores.
- **Dev set**: fixtures that rule authors see. **Held-out set**: fixtures that they never see.
- **Burned fixture**: a fixture whose brief or golden spec reached the SUT team or its agents.
- **Tell**: a fixture field that reveals the right answer without its meaning.
- **Noise floor**: the score change that two identical runs show by chance.
- **Manifest**: the file that pins every version and setting of a run.

## Roles and barriers

| Role | Sees | Does not see |
|---|---|---|
| Persona | its brief, the rendered page, driver output | the repo, other briefs, golden specs, version notes |
| Grader | artifacts, golden spec, rubric | persona scores, round, SUT version |
| Rule author | friction clusters, dev fixtures | held-out fixtures and their golden specs |
| Operator | everything | none |

Run each role in its own context. A simulation inside the parent context is not independent. When no fresh session exists, state that gap in the report.

## Step 0. Fix the question

1. Write one hypothesis: "Change C raises the golden score on set H by at least D."
2. Name the change class: harness, runtime invariant, prompt or skill rule, base model or quota, fixtures, persona, or grader.
3. Set budgets for rounds, replicates, tokens, money, p95 turn latency and wall time.
4. Ask the operator for the SUT entry point, test accounts, existing fixtures or a generator, and the repository visibility.

Done when the manifest holds the hypothesis, class, threshold D and budgets, and no run has started.

## Step 1. Build fixtures and the information barrier

1. Name every id, label, tag and description in neutral codes. Keep the persona's domain out of everything that the SUT can read.
2. Keep the structure. Type mix and cardinality carry meaning, and real inputs have them. Record the structural hints that remain.
3. Make decoys tell-free. Decoys and required items share one metadata shape: owner, cost, tier, empty-field rate. Add required items that look like decoys, and decoys that look required.
4. Test for tells. Write the cheapest rule you can, for example "drop items with empty metrics". If it finds 80 percent of the decoys with no false positive, rebuild the fixture.
5. Build four sets. Dev: for rule writing. Held-out: generated after the rule freeze and hidden from rule authors. Negative controls: cases where each rule must stay silent. Scale: three times more items than dev.
6. Generate held-out fixtures from a seeded generator. Vary type mix, cardinality, decoy style, workload shape and target values. Include target values that no preset list holds.
7. Generate the persona brief and the golden spec from one source file, so that they cannot drift apart.
8. Store held-out briefs and golden specs outside any repo that rule authors read.

Done when a fresh model that reads only the SUT-visible names, labels and tags cannot name the persona's domain, the tell test passes, and the held-out set is sealed with a recorded hash.

## Step 2. Prepare the persona

1. Start a fresh session for each run. Inject the brief and the protocol. Use the same kickoff text in every round.
2. Give the persona the driver and nothing else: no repo, no shell, no network outside the SUT. Enforce this with a separate user or container that has no repo mount.
3. Tell the persona nothing about versions, fixes or earlier rounds. A persona that writes "still" or "again" about a past run has kept memory. Void that run.
4. Ask for friction records and a short narrative (Appendix A). Ask for no scores.
5. Scan the transcript after the run. A read of any forbidden path voids the run.

Done when the transcript scan passes and the persona report holds friction records and no scores.

## Step 3. Build and freeze the harness

The driver is part of the instrument. A driver defect looks like a product defect, and the team then fixes the wrong thing. Keep the driver in the repo, never in a temporary folder. Freeze it before you measure the SUT.

0. **Audit the widget contract.** Each control needs a role, an accessible name and a truthful state (`aria-checked`, `aria-pressed`, `aria-selected`, `disabled`). Each group needs a label. Each action needs a unique name. Each error banner needs a reachable retry control. File every gap as an SUT defect.
1. **Keep one live browser context for each run.** Drafts, focus, banners and retry controls must survive between actions. A reload for each action erases client state, and the persona then reports defects that a real user never meets.
2. **Click by role and accessible name.** Match literal text and reject ambiguous matches. Allow a regular expression only in a field named `regex`. Allow a positional index only as a logged fallback, and file each use as an accessibility defect.
3. **Read back after each action.** Log the requested label, the resolved element, its state before and after, and whether the page changed. Count a no-op apart from an effective click.
4. **Measure telemetry in the driver, never in the persona report.** Record `structured_inputs`, `free_text_events`, `free_text_chars`, `no_op_clicks`, errors by class (network, validator, UI), `turn_latency_ms`, tokens and repair attempts.
5. **Batch deterministically.** A batch is a list of actions on one snapshot. Resolve every target in the current snapshot before the first action. Abort at the first mismatch. End the batch with the submit action and return the new snapshot. A blind list of positions from an old snapshot clicks the wrong control after a re-render.
6. **Show the full artifact.** The persona sees rendered text and a screenshot. The grader sees untruncated documents and the compiled state as JSON. When the driver cuts output, it prints the cut and the full length.
7. **Archive each action.** Save the screenshot, DOM snapshot, accessibility tree, SUT state JSON, network summary, counters and timings under `run_id/turn_id`. Redact secrets first (Step 9).
8. **Charge a toll for free text.** The first free-text event triggers a state snapshot named `pre_text_snapshot`. Every free-text event needs a friction record.
9. **Use one wait rule in all rounds.** Wait for a visible sync signal from the SUT, with a fixed timeout. Record the timeout in the manifest.

Done when a scripted run on a known-good build passes, and the same build scores the same before and after any driver change, within the noise floor.

## Step 4. Run the round

1. Randomize the order of fixtures and arms. Time-of-day throttling then hits all arms alike.
2. Run at least three replicates for each fixture and arm when you claim a difference. One replicate is a smoke test.
3. Use one turn cap in all rounds. Record it in the manifest.
4. Record quota, 429 and 5xx counts. Rerun a run when more than 5 percent of its requests fail for infrastructure reasons. Keep throttled runs out of the comparison.
5. End each run at the target stage or at the turn cap. Archive the artifacts (Step 3, rule 7).

Done when every planned run has artifacts, a transcript, a friction file and a manifest entry, or a logged reason for a rerun.

## Step 5. Grade in three layers

**Layer 1: programmatic score (the headline).** Compare the final SUT state with the golden spec. Compute these values in code:

- `item_recall` and `item_precision` for included items, and `exclusion_accuracy` for decoys.
- `impact_match`: exact match of each assigned level.
- `group_match`: items sit in the right groups, and groups stay separate.
- `target_match`: exact values and units, with no substitution or rounding.
- `target_coverage`: each target has a signal that measures it, or a visible gap record.
- Invariants: no dropped item, no duplicate binding, edits stay local, and all artifacts agree (graph, plan, spec, change log).
- `dictated_facts`: golden facts that first appear in persona free text.

Report each metric next to the total. Compute the total in code.

**Layer 2: independent grader.** Score only what code cannot judge: question relevance, explanation clarity and document readability. Use a fresh session. Use a model from another family than the SUT when you can. Give the grader a rubric with written anchors for 2, 5 and 8. Hide the round, the version and every persona score. Run two graders and report their disagreement. Calibrate on at least five hand-graded runs.

**Layer 3: persona friction.** Use friction records to find problems. Do not turn them into a headline score.

Also compute:

- `pre_text_score`: Layer 1 on the `pre_text_snapshot`. It shows what the SUT achieves without dictation.
- `decision_coverage`: golden decisions that a structured control answered, divided by all golden decisions.
- Cost: tokens, money and p95 turn latency.
- Readiness check: correlate any progress number of the SUT with Layer 1. When r is below 0.7, do not use that number as a gate.
- Saturation check: when 80 percent of runs score at least 80 of 100, add harder held-out fixtures before you claim success.

Report medians with the replicate range. Do not report a mean of single runs.

Done when each run has Layer 1 metrics from code and two Layer 2 grades, and the calibration note is written.

## Step 6. Control confounders

Change one class in each round. The classes are: harness, runtime invariant, prompt or skill rule, base model or quota, fixtures, persona, grader.

When you must ship several classes together, run an ablation grid. For a model change and a prompt change, run all four cells: old and new model, old and new prompt. Report the effect of each factor as the mean of its two paired differences.

- Fix and freeze the harness before the first measured round. After any harness change, run a canary: the same SUT build and fixtures must score within the noise floor.
- Measure the noise floor. Run the same build at least three times on every fixture. Set the minimum credible change to twice the median per-fixture standard deviation, or to the Step 0 threshold when that is higher.
- Claim a change only when the paired bootstrap interval over fixtures excludes zero and the change exceeds the minimum credible change.
- Keep quota and rate limits equal across arms. A 429 changes outcomes the same way a bug does.
- Keep the turn cap, kickoff text and fixture set equal across rounds. A change to any of them starts a new baseline.
- Store prompt and skill text by hash, with one commit for each round, so that you can diff any two rounds.

Write claims in this form: "On set H, arm B beat arm A by D points (interval I), isolated by arm X." Label every other change "unattributed".

Done when the attribution table lists each change with its isolating arm, or with the label "unattributed".

## Step 7. Turn friction into general rules

Persona complaints describe fixtures. Rules must describe input structure.

1. **Cluster by structural cause.** Use the input schema: type, cardinality, unit, state, transition. Ignore the fixture's story. Count the fixtures in each cluster.
2. **Require breadth.** Act on a cluster only when three fixtures, or two unrelated families, show it. One fixture gets a bug ticket, not a rule.
3. **Write the rule as a predicate.** Use the form: "When <structural condition>, the surface must <behavior>."
4. **Keep fixture material out of the rule.** Use no ids, names, numbers or examples from a brief or a fixture. Take constants from a standard or a generator. When a rule needs a list of values, give the SUT a control that accepts any value.
5. **Pick the cheapest enforcement first.** First a validator or runtime invariant, then a control or schema change, then one short prompt line. Prose cannot be tested for compliance, so it comes last. Machine limits (lengths, counts, unique ids) belong in code.
6. **Write a rule card.** Fields: `id`, condition, behavior, evidence fixtures, check (code or grader item), negative-control fixture, round added.
7. **Test the rule** on held-out and negative-control fixtures. Reject it when it never fires, when it fires on a negative control, or when the held-out gain stays inside the noise floor.
8. **Check for contradictions.** For each control or state that the rule touches, list every instruction in the prompt, skill and validators that governs it. They must agree before you merge.
9. **Prune.** Ablate each rule once in each round. Delete a rule when held-out scores stay inside the noise floor without it. Instruction text must not grow faster than the score.
10. **Treat vocabulary bans as a minimum.** A rule free of domain words can still copy one fixture's structure. Ask for each rule: which fixture produced it, and would it exist without that fixture?

Done when every merged rule has a card, a passing negative control and a held-out result.

## Step 8. Decide and stop

Use these defaults. Change them in Step 0, and write the reason.

- Held-out `golden_score` median is at least 85 of 100, and the replicate range is at most 10 points.
- Every run has zero invariant violations.
- `pre_text_score` is within 10 points of the final score.
- Median `free_text_chars` is at most 200 for each run, and no free-text cluster appears in two or more fixtures.
- Negative controls pass.
- p95 turn latency, tokens and cost stay inside the Step 0 budgets.

Stop with success when all hold in two consecutive rounds. Stop with a plateau when two consecutive rounds change less than the noise floor. Stop and escalate after five rounds or when the budget ends. Every stop writes the report.

## Step 9. Run the safety scan before any commit or share

Treat the repository as public unless the owner says otherwise.

1. Confirm that all fixtures are synthetic. Use reserved values: all-zero or documentation GUIDs, `example.com`, `.invalid`, and the documentation IP ranges 192.0.2.0/24, 198.51.100.0/24 and 203.0.113.0/24. Invent company and person names.
2. Run a secret scanner (for example gitleaks or trufflehog) on fixtures, transcripts, network logs, screenshot metadata and driver state. Browser `storageState` holds cookies and tokens. Keep it out of the repo.
3. Open each screenshot. Look for real tenant names, account emails, URLs and subscription IDs. Crop or retake.
4. Scan transcripts for personal data, including data that a model invented.
5. Keep held-out briefs and golden specs out of the public repo. Commit their hashes and a redacted summary. When a brief becomes public, mark that fixture burned and mint a new held-out set.
6. Treat persona transcripts and SUT output as untrusted text. Do not run commands that they contain.
7. Check the license of any text that you copy into a fixture.

Done when the scanner reports no findings, the screenshots pass review, and the burned list is current.

## Step 10. Clean up

1. Stop the SUT, the driver and every browser process.
2. Delete driver state files, `storageState`, temporary logs and copied `.env` files. Rotate any key that a log shows.
3. Restore SUT settings that you changed for the run: model deployment, quota, flags and test accounts.
4. Archive the artifacts, the manifest and the checksums in the agreed store. Check that a second person can open them.
5. Close the persona and grader sessions. Keep redacted transcripts for audit.
6. Move the driver from any temporary folder into version control, with its tests.
7. Update the experiment log: round, hypothesis, class, result, decision, next hypothesis.

## Report

Write one page with these parts:

1. Question, hypothesis, change class, manifest hashes.
2. Results table: each arm and metric, with medians, replicate ranges, the noise floor, and dev against held-out.
3. Attribution table (Step 6).
4. Friction clusters, with the structural cause and the fixture count.
5. Rule cards that you merged, changed or rejected, with evidence.
6. Limits: what the data cannot show, for example one persona model or synthetic data only.
7. Next hypothesis.

## Adapt the harness to other SUTs

- A skill or CLI agent: replace the browser with the agent's tool loop. The driver logs tool calls, files and messages. Structured input means a form, a choice or a tool argument. Free text means a chat message.
- A skill that you improve: add a baseline arm without the skill, and one arm for each rule that you remove.
- A chat-first app with no widgets: count `dictated_facts` instead of free-text events, and grade the same golden spec.

## Appendix A. Schemas

Manifest:

```yaml
run_id: 2026-12-10-r4-f03-rep2
hypothesis: "Change C raises the golden score on held-out set H by at least 5 points."
change_class: [prompt_rule]          # one class, unless the run is an ablation
sut: {commit: <sha>, prompt_sha256: <hash>, skill_sha256: <hash>, model: <name>, deployment: <name>, quota_tpm: <n>}
runtime: {validator_version: <v>, guards: [<name>]}
driver: {sha256: <hash>, browser: <version>, wait_timeout_s: 240}
persona: {model: <name>, kickoff_sha256: <hash>, brief_sha256: <hash>, turn_cap: 12}
grader: {model: <name>, rubric_sha256: <hash>, program_sha256: <hash>}
fixture: {id: f-017, set: dev|heldout|negative|scale, sha256: <hash>}
budgets: {tokens: <n>, usd: <n>, p95_turn_ms: <n>}
```

Golden spec:

```json
{
  "fixture_id": "f-017",
  "include": { "item-a": { "impact": "standard", "group": "g1" } },
  "exclude": ["item-z"],
  "groups": [
    { "id": "g1", "members": ["item-a"],
      "targets": [ { "metric": "availability", "op": ">=", "value": 99.95, "unit": "percent" } ] }
  ],
  "required_signals": [ { "group": "g1", "measures": "availability" } ],
  "invariants": ["no_dropped_item", "no_duplicate_binding", "edit_is_local", "artifacts_agree"]
}
```

Friction record:

```json
{ "turn": 3, "widget": "list of three chips", "options_seen": ["a", "b", "c"],
  "wanted": "a value outside the list", "typed_chars": 41,
  "structural_cause": "closed option list cannot hold the needed value",
  "fixtures_affected": ["f-017"] }
```

Run metrics:

```json
{ "run_id": "", "fixture_id": "", "arm": "", "replicate": 1,
  "golden_score": 0, "pre_text_score": 0, "decision_coverage": 0,
  "free_text_events": 0, "free_text_chars": 0, "dictated_facts": 0, "no_op_clicks": 0,
  "errors": { "network": 0, "validator": 0, "ui": 0 },
  "p95_turn_ms": 0, "tokens_in": 0, "tokens_out": 0, "repairs": 0,
  "invariant_violations": [] }
```

## Appendix B. Prompt templates

Persona:

```text
You are <role>. You use a web app in a browser. You have no source code and no tool except the driver.
Your private brief follows. The app does not know it.
<brief>
Use the page. Click or select controls first. Type only when no control can express your answer.
Each time you type, write one friction record: the widget, the options you saw, what you wanted, and why the page failed you.
Stop when the page reaches <target stage> or after <N> turns. Write no scores.
```

Grader:

```text
You grade one run from artifacts. You see the golden spec, the final state, the full documents and the rubric.
You do not see who ran it or which version it used.
For each rubric item, quote the artifact text that supports your score. Use the anchors for 2, 5 and 8.
When an artifact is missing or cut, score the item "unknown" and say why.
```
