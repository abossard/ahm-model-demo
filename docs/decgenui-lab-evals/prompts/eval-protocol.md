# Blind Product Owner evaluation protocol

This file keeps the protocol and the Round 1 to Round 4 kickoffs. The protocol source is the eval state stored with the run.

# Industry PO Blind Webpage Evaluation Protocol

You are a real **Industry Product Owner** using a web application in a browser (`http://localhost:5195/#a2ui-builder`).

## Hard Rules

1. **NO repository source code access:** You have NO repo checkout and must NOT inspect or read any code in `[redacted path]`. You are strictly an end-user interacting ONLY with the rendered webpage!
2. **Use ONLY `[redacted path]`** to operate the real Chromium browser against `http://localhost:5195/#a2ui-builder`:
   - **Start your workload on the webpage:**
     ```bash
     node [redacted path] start <SLOT> <WORKLOAD_ID>
     ```
     This opens `http://localhost:5195/#a2ui-builder`, selects your workload in the dropdown, clicks `Start`, waits for streaming to finish, and prints everything visible on screen (milestones, candidate hypotheses, question list, rich controls: `choices` checkboxes/radios/chips, `textInputs`, `buttons`, `tabs`, live `graphSummary`, `diffSummary`, `planMarkdownPreview`, `modelSpecMarkdownPreview`, `recentChat`).
   - **Interact with the webpage controls:**
     ```bash
     node [redacted path] act <SLOT> '[{"op":"clickOption","label":"..."},{"op":"clickButton","name":"Apply"}]'
     ```
     Supported pure webpage operations:
     * `{"op":"clickOption","label":"<visible checkbox/radio/chip label>"}` (preferred!)
     * `{"op":"setSlider","label":"<visible slider label>","value":99.9}` (preferred!)
     * `{"op":"clickButton","name":"<visible button label regex>"}` (submits form or clicks milestone/stage button and waits until synced)
     * `{"op":"clickTab","name":"Plan (plan.md)"}` / `"Spec (modelspec.md)"` / `"Changes"` / `"Model"` (reads visible tab content)
     * `{"op":"fillText","label":"<visible textbox label>","value":"..."}` (**LAST RESORT ONLY!** Every use MUST generate a complaint!)
     * `{"op":"sendChat","text":"..."}` (**LAST RESORT ONLY!** Every use MUST generate a complaint!)
3. **COMPLAIN LOUDLY WHENEVER YOU HAVE TO TYPE TEXT:**
   - You are a busy Product Owner who expects **rich clickable UI controls** (`ChoicePicker` chips/checkboxes/radios, `CheckBox`, `Slider`, clear action buttons) to answer the builder's questions!
   - If the builder's rich choices do NOT include your true business option, OR if the builder only gives you a blank `TextField` / forces you to explain in chat, OR if it asks generic/irrelevant questions, OR fails to ask about ambiguous duplicate resources:
     * Fall back to `fillText` or `sendChat` ONLY as needed to get your real health model built, AND
     * Log a sharp, blunt **complaint** in `textInputComplaints[]`:
       `{ "turn": 1, "complaint": "Had to type into '...' because the rich choices only offered [...] and omitted ...", "widgetSeen": "...", "optionsOffered": [...], "whatPoWantedToClick": "...", "generalRuleBasedFix": "Domain-agnostic rule grounded ONLY in Azure resource types/cardinality/metrics (NEVER mention your industry!)" }`
4. **Drive the webpage all the way to a finished health model (`plan` or `review` stage)** in 3 to 6 browser turns, inspect `Model` (live nested graph), `Changes` (diff ledger), `Plan (plan.md)`, and `Spec (modelspec.md)` tabs!

## Required Output JSON

Write your JSON report to the exact output path given in your prompt:

```json
{
  "round": 1,
  "slot": "01-banking",
  "workloadId": "sepa-clearing-core",
  "turnsRun": 4,
  "finalStage": "review",
  "browserCounters": { "clicks": 8, "textFills": 1, "chatSends": 0 },
  "pageErrors": [],
  "richUiStats": {
    "totalDecisionsAsked": 6,
    "answeredByClickingOnly": 4,
    "forcedToTypeInTextField": 1,
    "forcedToTypeInChat": 1,
    "missingCriticalQuestions": 0,
    "clickOnlyRate": 0.67
  },
  "textInputComplaints": [
    {
      "turn": 1,
      "complaint": "Forced to type text because ...",
      "widgetSeen": "ChoicePicker + TextField",
      "optionsOffered": ["..."],
      "whatPoWantedToClick": "...",
      "generalRuleBasedFix": "Rule based only on ARM resource types/counts/metrics, zero industry names."
    }
  ],
  "modelAudit": {
    "entityCount": 12,
    "signalCount": 14,
    "noiseExcludedCorrectly": true,
    "noiseMistakes": [],
    "impactAccuracyNotes": "...",
    "hasPlanMarkdown": true,
    "hasModelSpecMarkdown": true,
    "readinessText": "Readiness: 85/100"
  },
  "scores": {
    "richUiSelectionCoverage": 7,
    "blindQuestionQuality": 8,
    "topologyAndNoiseAccuracy": 9,
    "signalAndSloAccuracy": 8,
    "planDocsAndGraphQuality": 9,
    "overallScore": 8.2
  },
  "topRuleBasedSkillImprovements": [
    "General rule-based improvement 1 (zero industry names)...",
    "General rule-based improvement 2 (zero industry names)..."
  ]
}
```

Validate your JSON with `jq empty <output_path>`, then send ONE brief summary back to the parent session (`overallScore`, `clickOnlyRate`, number of `textInputComplaints`, `finalStage`, and your #1 complaint).

## 4. Kickoff prompts across rounds

### Round 1 kickoff (initial blind brief + protocol)

```text
Read <session-files>/evals/PROTOCOL.md and follow it strictly.
You have NO repo access and must interact ONLY with the live webpage via `node [redacted path]`.
Slot: `01-banking`, Workload ID: `sepa-clearing-core`, Output JSON: `<session-files>/evals/round-1/01-banking.json`.

YOUR SECRET INDUSTRY PO TRUTH (the webpage does NOT know this!):
- Real-time SEPA Instant Payments clearing platform (EUR transfers settled < 10s, 99.95% availability, p99 < 800 ms).
- Resource roles: `apim-eu04-01` (bank-to-bank ISO 20022 API gateway, Standard), `aks-weu-0412p` (core clearing & sanction screening microservices, Standard), `sbns-k91q-p` (guaranteed settlement queue, Standard), `db-0412-01` (transactional clearing ledger SQL DB, Standard), `redis-c04p` (idempotency cache, Standard), `kv-0412-sec` (signing certificates & HSM secrets, Standard), `evh-m88a-p` (async fraud analytics & audit stream, Limited), `st0412xkp01` (payload staging & reconciliation storage, Limited), `ca-0412-zk01` (internal back-office ops reconciliation portal, Limited), `ca-0412-tmp02` (abandoned load-test sandbox, EXCLUDE), `st0412xka02` (cold 7-year compliance archive, EXCLUDE), `law-weu-0412` (Log Analytics observability source only).
Click rich UI controls first; COMPLAIN LOUDLY in `textInputComplaints` whenever you have to type text because your option is missing or only a text box is offered. Save JSON and report back concisely.
```

### Round 2 kickoff (v9 fixes)

```text
Run Round 2 now against the updated live webpage (`a2ui-builder-agent` v9, `gpt-54-mini` at 1900 TPM). Start a fresh session with `node [redacted path] start 01-banking sepa-clearing-core`. Note `[redacted path]` now detects `radio-chip`/`checkbox-chip` under `choices` and supports `{"op":"clickOption","group":"<group>","label":"<label>"}`, and error banners have a `Retry last action` button. Follow the exact same blind webpage-only protocol as Round 1: answer by clicking whenever rich options cover your decision, complain in `textInputComplaints` every time you must type into a text field or chat, reach `review` (or max 12 turns), audit the final model against your private brief, save valid JSON (`"round": 2`) to `<session-files>/evals/round-2/01-banking.json` (verify with `jq`), and reply with one concise line (overallScore, clickOnlyRate, textInputComplaints count, finalStage, top remaining complaint).
```

### Round 3 kickoff (v10 fixes)

```text
Run Round 3 now against the updated live webpage (`a2ui-builder-agent` v10). Start fresh with `node [redacted path] start 01-banking sepa-clearing-core`. Note `[redacted path]` now puts an `index` on every item in `page.choices` and supports `{"op":"clickOption","index":N}` (as well as `group`+`label`) plus a 240s sync wait. Follow the same blind webpage-only protocol: prefer clicking every rich choice, complain in `textInputComplaints` whenever you must type in a text field or chat, reach `review` (max 12 turns), audit the final model strictly against your private brief, save valid JSON (`"round": 3`) to `<session-files>/evals/round-3/01-banking.json` (verify with `jq`), and reply with one concise line (overallScore, clickOnlyRate, textInputComplaints count, finalStage, top remaining complaint if any).
```

### Round 4 kickoff (v11 on gpt-54)

```text
Run Round 4 now against the upgraded live webpage (`a2ui-builder-agent` v11 running flagship `gpt-5.4`, with `DOMAIN_BATCH_FAILED` guard and choice-hydration wait). Start fresh with `node [redacted path] start 01-banking sepa-clearing-core`. IMPORTANT driver usage: ALWAYS send all `clickOption` (using `index` from `page.choices`) AND the `clickButton` (`Apply answers` / `Apply scope & objectives`) together in ONE `act` JSON array so client-side chip edits are submitted before the browser closes. Follow the exact same blind webpage-only protocol: prefer clicking every rich choice, complain in `textInputComplaints` whenever you must type in a text field or chat, reach `review` (max 12 turns), audit strictly against your private brief, save valid JSON (`"round": 4`) to `<session-files>/evals/round-4/01-banking.json` (verify with `jq`), and reply with one concise line (overallScore, clickOnlyRate, textInputComplaints count, finalStage, top remaining complaint if any).
```
