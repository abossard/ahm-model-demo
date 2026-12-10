# Part 1: Rating and critique

I changed no files. I recomputed every statistic from the 40 JSON reports. The README arithmetic is correct (4.35, 7.09, 6.15, 8.64). I also read the prototype browser driver (`po-web-driver.mjs`), `A2uiBuilderPrompt.cs`, `starter-workloads.json`, `PROTOCOL.md`, `SKILL.md` and the git history, because several answers depend on them.

| Dimension | Score | Verdict |
|---|---|---|
| Builder prompt and skill rules | 5/10 | Sound structural instincts. The rules fit the 10 fixtures, contradict each other, and one rule teaches silent resource drops. |
| Evaluation protocol and kickoffs | 4/10 | A useful smoke test, not a measurement. Personas were reused, scoring was done by the persona, changes were bundled, and the driver loses state. |
| R1 to R4 credibility | 5/10 | The direction is real (7/10). The size and the cause are not (3/10). |

## 1. Builder system prompt and skill rules: 5/10

**What holds.** A scan finds no industry word in the prompt or the heuristics. The rules key on ARM types and cardinality. The best fixes live in code, not prose: the server rejects literal `value`, and disabled-control complaints fell from 5 (R1) and 4 (R2) to 0 (R3, R4).

**1.1 [Blocking] The prompt teaches the model to pass a gate by dropping resources.**
- Evidence: `A2uiBuilderPrompt.cs` lines 118 and 217 order the model to deselect "excluded/unbound" resources "so MODEL_INCOMPLETE does not reject it". Another rule says "Map EVERY selected resource". The gate wins.
- R3 02-healthcare: "the plan silently removed every async and data resource" (10 entities, 5 signals, Readiness 100/100, score 3.4).
- R3 06-logistics: `std620a01` and `adf-d620-01` "were removed as unbound selections". R3 10-public-sector: `app-v118-02` "was removed".
- R4: three chats re-add dropped resources (healthcare `asp-p07-01` and `egst-h701-02`; aviation `kv-u519-01`; public-sector `ep-v118-01`). R4 legal still lacks `cog-c742-02` and `stc742r01` in the async flow.
- Impact: the model passes validation by shrinking, and Readiness stays high.
- Fix: delete the deselect clause. Enforce in the server that every inventory resource is mapped, user-excluded or classed as noise. Block review on any gap.

**1.2 [Blocking] The constants fit the dev fixtures.**
- Evidence: SKILL.md line 168 and the prompt hold closed ladders (availability 99.99 to 99.0 percent; latency 250 ms to 5 s; freshness 60 s to 1 h).
- Every availability target that the personas state is on the ladder. Ten of the 12 stated latency or freshness targets are on it.
- The two off-ladder targets (banking 10 s, media 300 ms) are the only two chats that exist because no chip fits. Media asked for numeric controls in R2, R3 and R4.
- The "never substitute" example uses 2 s, 250 ms, 99.95% and 99.9%, which are brief targets. "Never omit an observed compute tier such as AKS" is the banking R1 complaint written as a rule.
- Impact: a held-out workload with 99.999%, 150 ms or 30 s forces typing.
- Fix: use a number-and-unit control with chips as shortcuts, and take defaults from the metric unit. Remove the literal ladders from the prompt and the shared skill.

**1.3 [Non-Blocking] The context contradicts itself.**
- Line 96: one optional note field "instead of repeating ... TextFields under every ChoicePicker". Line 159: "a per-question freeform TextField". Every question also gets `allowFreeform: true`.
- "1 to 5 controls", "3 to 6 ChoicePickers", "at most 30 components" and "ONE ChoicePicker per resource instance" cannot all hold when more than six instances share a type. R4 03-manufacturing sent eight option clicks in one turn (step 4 of its log).
- Impact labels differ: "Primary critical path (Standard) / Secondary or background (Limited)" against "Standard (critical) / Limited (degraded only)".
- The appended skill says "write only these two files", "reply with exactly this" (a text questionnaire) and "ask in one round". It also asks for `suggestedWorkloads` JSON. The read-only C# builder emits none of these.
- Fix: keep one source of truth. The skill carries method, the prompt carries UI rules, and validators carry limits.

**1.4 [Non-Blocking] Token waste and absolutes.**
- The prompt has 23,047 characters. Lines 61 and 62 append the full 24,661-character SKILL.md. That is about 12k static tokens each turn, before state, signal shapes and the example (three `@@` placeholders).
- The 8 new heuristics are only 3.4 KB, and the prompt repeats them in a longer form. The prompt has 16 uppercase NEVER, ALWAYS and MUST.
- Some lines only patch validator errors (reply and summary lengths, "three repairs"). R3 10-public-sector failed on summary length.
- Fix: let the server derive `summary` from `assistantReply`. Cut the prompt to what a validator cannot check.

**1.5 [Non-Blocking] The rules were written from the fixtures that test them.**
- Structure fits even though vocabulary does not. Of 10 inventories: 8 have a duplicated ARM type, 8 a gateway tier, 10 compute and messaging, and 9 an observability resource. All have 11 to 13 resources.
- "When a Web App and its App Service plan coexist, offer the plan as an explicit Standard dependency" (R4 02-healthcare) restates one fixture in ARM words.
- Impact: no rule has a negative control, and none meets scale.
- Fix: see Step 7 in Part 2.

**1.6 [Non-Blocking] Round 3 (7.09 to 6.15): real dip, unproven cause.**
- Statistics: 7 of 10 slots fell. Mean change is -0.94 (95% interval -1.82 to -0.06). A sign test gives p = 0.34. The per-slot spread of the change is 1.23, and no replicate defines noise.
- Builder signs: 6 of 8 page errors are builder output that the validator rejected (duplicate `surfaceId`, duplicate `updateComponents` key, missing component, summary length). Entities fell from 21.3 to 16.9 and signals from 15.0 to 9.4. R3 05-aviation never reached review (12 turns). Three reports show silent removal (item 1.1).
- Harness signs: R3 02-healthcare "clickOption index 0 reported zero visible choices" forced a typed note and the 3.4 score. R3 06-logistics reports "Apply reset every rich selection". "Retry last action" was unreachable because the driver reloads the page on each `act`.
- The v9 and v10 prompts are not archived (one squashed commit, `2b9d283`), so no diff exists.
- Verdict: possible causes are a mini model under a long prompt, unrecorded v10 edits, and harness faults. Do not keep or drop any rule because of this dip.

**1.7 [Suggestion] Move checkable rules into code.** R4 shows four deterministic defects: a duplicate binding (energy `stg304d01`), a sibling downgrade (telecom: one Limited storage account downgraded four siblings), an SLO with no signal, and an empty change ledger.

## 2. Evaluation protocol and kickoff prompts: 4/10

**What holds.** The test uses a real browser. The driver counts clicks, fills and chats, and its counts match the logged commands (12 chats in both). Each persona holds a private brief, friction records are structured, and the 10 fixtures differ.

**2.1 [Blocking] The same 10 persona sessions ran four rounds.**
- Evidence: the R2, R3 and R4 kickoffs (`PROMPTS.md` lines 334, 340, 346) say "audit against your private brief" and never resend it. Each persona kept its brief and its memory of builder failures.
- Round 4 shows learned tactics. Ten of 12 chats order "regenerate the graph, plan.md and modelspec.md" (the R3 failure). All 12 add "keep ... unchanged" guards. 25 `act` calls open with `clickTab Model`, and 26 batch clicks with Apply. A new user does none of this.
- The kickoffs announce changes ("v9 fixes", "v10 fixes", "upgraded ... flagship gpt-5.4 ... DOMAIN_BATCH_FAILED guard"). That primes the persona.
- The rubric drifts. 02-healthcare counts a missing `appi-h701` as a defect in R2 and R3, and counts it as correct ("remains a signal source only") in R4.
- Fix: use a fresh persona for each run with the brief injected, an identical kickoff and no change notes. Run a separate same-persona arm only to measure learnability.

**2.2 [Blocking] The persona dictates, grades and writes the requirements.**
- Evidence: R4 06-logistics scored highest (9.1) after one 608-character chat that dictated the second flow, the Limited reporting flow and the exclusions. R4 08-legal-ai used no chat and scored lowest (7.8). Each is one run, but the pattern fits.
- Six of 40 `overallScore` values differ from the mean of their sub-scores.
- `richUiSelectionCoverage` correlates r = 0.95 with `clickOnlyRate`, so 20% of the score repeats the persona's own ratio.
- The example JSON in `PROTOCOL.md` (7, 8, 9, 8, 9 gives 8.2) anchors the scale, and no score has written anchors. R4 scores sit between 7.8 and 9.1 (SD 0.36), so the scale is saturated.
- Fix: score in code against a golden spec, add a separate grader session, and let the persona report friction only.

**2.3 [Blocking] "Click-only" has no fixed definition, and dictation hides inside it.**
- Evidence: R3 01-banking and R3 07-media report `clickOnlyRate` 1.0 with three typed inputs each. Four R4 runs report 1.0 after a chat message. Mean `totalDecisionsAsked` grows 4.6, 6.7, 7.2, 12.4 as the builder adds pre-filled chips.
- Driver counters: free text was 35.4%, 18.3%, 17.8% and 6.5% of counted interactions in R1 to R4 (46, 23, 26, 12 events).
- Direct answer on chat: yes, it inflates the score. Nine of 10 R4 runs used chat (12 messages, 270 to 851 characters, median 503). Each named several resource IDs. The same persona then graded the result against that truth. Dictated fixes fall outside the "95%" denominator.
- Fix: report `free_text_chars`, `decision_coverage` and `pre_text_score` (grade the model before the first free-text event).

**2.4 [Blocking] Each round changed at least three things.**

| Round | Model and quota | Builder | Runtime change (from kickoff) | Driver change (from kickoff) | Persona input |
|---|---|---|---|---|---|
| R1 | mini, 500 TPM | not named | none noted | radio chips not detected | turn cap 3 to 6 (`PROTOCOL.md`) |
| R2 | mini, 1900 TPM | v9 | Retry button on error banner | chip detection, group-and-label click | "v9 fixes" note, cap 12 |
| R3 | mini, quota not stated | v10 | not recorded | `index` on choices, 240 s wait | "v10 fixes" note |
| R4 | gpt-5.4, 1000 TPM | v11 | `DOMAIN_BATCH_FAILED` guard, hydration wait | click-and-apply in one call | "upgraded" note, learned tactics |

- Impact: no delta has a cause. There is no model-by-version grid, no manifest, and no archived v9 or v10 text.
- Fix: see Step 6 in Part 2.

**2.5 [Blocking] The driver loses state, and the loss becomes product complaints.**
- Evidence (prototype `po-web-driver.mjs`): each `act` opens a new browser context and calls `page.goto(prev.url)`. Only `storageState` survives, so drafts and error banners die between calls.
- That explains R3 "Apply reset every rich selection" and R3 "driver could not click Retry last action".
- Direct answer on the batch hint: it does not inflate builder quality. It removes a harness defect that depressed R2 and R3. It does inflate the share of the R3 to R4 gain that you would credit to the builder.
- In R4, three reports still ask the product to "preserve batched indexed choices through Apply". A user in a live tab never meets that.
- The driver counts every `clickOption` as a click with no read-back. It clicks by position, which hides label and role defects. It treats `clickTab` and `clickButton` names as unescaped regular expressions (`Plan (plan.md)` fails).
- It cuts what the persona reads: 25 entities, 1,500 characters of each document, 1,200 of the diff. The persona scores `planDocsAndGraphQuality` from those previews. Healthcare R1 to R3 marks the "sub-3-second target" missing from the "visible preview".
- Fix: Step 3 in Part 2. Move the driver into the repo.

**2.6 [Blocking] No held-out set, no replicates, fixtures with tells, burned fixtures.**
- Rules came from R1 complaints and were tested on the same 10 fixtures. There is one run in each cell.
- Decoys carry cheap tells. In banking, all three non-workload resources have empty `metrics`, and two also have a different cost center. Legal `ca-c742-03`, healthcare `func-p07-sbx9`, logistics `vnet-d620-01` and three telecom resources have empty `metrics` and `Unknown` availability.
- Four in-scope resources look the same (`ws-h701-01`, `ep-v118-01`, `logic-u519-03`, `stp88c02`). The R4 public-sector builder missed `ep-v118-01` until the persona added it. That fits a "no metrics, drop it" shortcut.
- So "10/10 noise-clean" is a self-reported boolean on fixtures with a cheap tell.
- The repo is public (`gh repo view`). `PROMPTS.md` holds the banking brief and chats that carry ground truth for the other nine. Any agent with repo access has burned these fixtures. "No repo access" is an instruction only; the driver imports Playwright from the repo's `node_modules`.
- Fix: Steps 1, 2 and 9 in Part 2.

**2.7 [Non-Blocking] No objective rubric, no cost or latency budget, uncalibrated readiness.**
- A program that diffs the compiled model against a golden spec would catch every defect listed in 1.7.
- Reports hold no latency, token, repair or cost data. The driver waits up to 240 s a turn; R2 01-banking timed out at 150 s.
- Readiness correlates r = 0.41 with the score. R3 02-healthcare shows 100/100 at 3.4.

**2.8 [Non-Blocking] The record cannot be reproduced.**
- `PROMPTS.md` section 5 is titled "private PO briefs" but holds only the banking brief (line 325). The other nine are missing.
- The builder prompt shows three unexpanded placeholders. The 40 raw reports live in local session state outside the repo, the prototype driver lived in a temporary folder, and screenshots come from a separate post-R4 replay.
- No persona model or grader model is recorded.

## 3. R1 to R4 credibility and remaining gaps: 5/10

| Claim | Status | Reason |
|---|---|---|
| Disabled controls gone (5, 4, 0, 0 complaints) | Genuine | The server rejects literal `value`. Deterministic, not yet ablated. |
| 429 and 5xx retry code | Genuine code, confounded count | R1 had 15 of its 21 page errors as 429 at 500 TPM. Quota and model changed later. |
| Server-projected graph, plan and spec | Likely genuine | "Narrative says changed, artifacts did not" appears in R2 and R3 and not in R4. The guard and the model are not isolated. |
| 10 of 10 reach review with a non-empty graph | Genuine | Driver-visible. R1 banking reached review with 1 entity and 0 signals, so "review" alone proves nothing. |
| Free text 46 to 12 events | Direction genuine | Part of the drop is the batch hint and persona learning. |
| Mean 4.35 to 8.64 (+4.29) | Confounded | R1 to R2 +2.74 (CI +1.37 to +4.11). R3 to R4 +2.49 (CI +1.19 to +3.79). R2 to R4 +1.55 (CI +0.85 to +2.25). Each bundles model, prompt, runtime, driver and persona. |
| "95% click-only", "10/10 noise-clean", "0 errors" | Confounded | See 2.3, 2.6 and 2.4. |

**Gaps in the R4 raw reports that the README omits:**
- 17 missing critical questions in total (34, 33, 41, 17 by round). Only telecom reports zero.
- By my reading, 11 of 12 R4 complaints name a missing per-resource control (scope, role, flow, impact). Two name a target outside the ladder. Two expose runtime bugs. Some count twice.
- An SLO with no measuring signal appears in 5 of 10 R4 reports (banking, manufacturing, aviation, legal, media). Signals fell from 15.0 per run (R2) to 11.5 (R4).
- An empty or null change ledger appears in 4 of 10 R4 reports. Media and legal flag it in R2, R3 and R4.
- Readiness shows 100/100 at R4 legal while two in-scope resources are missing from the async flow.

**Top 3 builder fixes**
1. **Project the editor from state.** The prompt caps each turn at 3 to 6 pickers and 30 components and asks only about "ambiguous or secondary" resources. A 9 to 12 resource scope cannot fit. Add a catalog component bound to `/model` (like `HealthGraphCanvas`) with one row for each in-scope resource and columns for scope, impact and flow. Add number-and-unit controls for targets. The model supplies defaults only.
2. **Enforce runtime invariants.** Cover resource conservation, unique bindings, local impact edits and a ledger that lists every committed change. Delete the deselect clause (item 1.1).
3. **Bind each objective to a signal.** Each target needs a signal that measures it, or a visible `unmeasured` gap. Readiness must subtract unmeasured targets.

Also collapse the prompt and the skill into one source of truth (items 1.3 and 1.4).

**Top 3 harness fixes**
1. **Fix and archive the instrument.** Commit the driver and keep one live browser context. Click by role and name with read-back. Export full artifacts and compiled state for each turn. Write a manifest with hashes.
2. **Grade independently.** Use a golden spec per fixture, a programmatic grader, and a separate grader session that sees artifacts only. Snapshot the model before the first free-text event.
3. **Test generalization and cause.** Freeze the rules, then run a generated held-out set with tell-free decoys, negative controls, scale cases and off-ladder targets. Use at least 3 replicates, and a model-by-version grid for any release that changes more than one class.
