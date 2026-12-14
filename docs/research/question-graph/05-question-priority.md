# Question Graph 05: Question Priority and Stopping Rules

**Evidence scope:** Current `healthmodel-plan` instructions, request schema,
eval cases, and the initial question-graph prototype. Ranking and frontier
outputs are recommendations, not existing product contracts.

## Primary finding

Resolve discoverable facts first, then ask only unresolved user-owned
decisions. Keep the full applicable backlog, but expose no more than the three
highest-value questions on the current dependency frontier.

Repository evidence:

- `healthmodel-skills:skills/healthmodel-plan/SKILL.md`
- `healthmodel-skills:skills/healthmodel-plan/templates/request_for_answers.schema.json`
- `healthmodel-skills:evals/evals.json`
- `ahm-model-demo:src/web/ui/src/questionGraph/model.ts`

## Resolution pipeline

Process each candidate in this order:

1. Compatible prior answer or explicit confirmation.
2. Complete inventory, configuration, code, or Reader evidence.
3. Measurement evidence for signal usability.
4. Visible, reversible assumption or proposal.
5. User question for the unresolved remainder.

A question is suppressed when it is outside the active scenario, its gap has
been closed, an earlier decision makes it inapplicable, the user has already
answered Unknown or declined for the current scope, a safe technical default
is sufficient, or an equivalent question already exists.

Suppression is not resolution. Unknown and declined keep the underlying gap
open but prevent repetitive prompting in the current scope.

## Resolution channels

| Channel | Appropriate facts | Ask the user? |
|---|---|---|
| Reader / inventory / research | IDs, types, configuration, supported metrics, existing rules, access status | No, after a complete and sufficiently fresh scoped read |
| Measurement | Whether a metric or query currently returns usable numeric evidence | No; retain the observation and limitations |
| Assumption | Reversible windows, refresh intervals, conventional limits, initial impact proposal | Usually no |
| User input | Commitment, SLO, failure meaning, ownership, alert policy, recipient, consent, deployment approval | Yes, if material |

When lookup and value choice are both missing, split the gap. A read can answer a
fact; it cannot choose a commitment or grant access.

## Dependency readiness

Each question should declare hard prerequisites through `dependsOn`. It enters
the ready frontier only when each prerequisite has compatible user input,
direct evidence, or an explicitly authorized assumption branch.

Default dependency order:

1. Workload, scope, and available source material.
2. Outcome, users, and meaningful flows.
3. Components, resources, and dependency roles.
4. Observable success, degradation, and failure.
5. Signal source, data availability, and quiet-period behavior.
6. User-owned thresholds and objectives.
7. Impact, rollup, and reachable states.
8. Alert placement and trigger states.
9. Severity, owner, recipient, and routing.
10. Optional instrumentation owner, date, and proof.

Only independent questions from the same frontier enter one round. Do not ask
whether alerts should exist and which states trigger them in the same round
unless every answer keeps the descendant meaningful.

## Semantic deduplication

Do not deduplicate by text or `gap_refs` alone. Use a semantic key containing:

```text
subject IDs + subject role + decision attribute +
decision scope + applicability + answer domain
```

Questions are equivalent only if the same answer has the same meaning, fits
the same answer domain, applies at the same scope, and closes the same class of
downstream decisions. Merge equivalent questions by keeping a stable ID,
unioning gap references, selecting the most precise widget, and retaining all
rationale.

Never merge resource selection, model ownership, flow ownership, resource
binding, entity rollup, degraded versus unhealthy policy, failure mode versus
threshold, alert placement versus trigger states, or instrumentation ownership
versus delivery proof when the answers can differ.

## Explainable rank

Rank ready questions lexicographically:

1. Hard prerequisite satisfied.
2. Mandatory scope, access, consent, or safety gate.
3. Decision impact: scope and topology, then health meaning, then operations.
4. Expected alternative change.
5. Unique downstream decisions retired or unlocked.
6. Evidence uncertainty.
7. Answer burden.
8. Stable ID as the final tie-break.

A numeric heuristic may express expected decision improvement, but the UI
should explain its inputs rather than expose an opaque score:

`change probability x material impact x unique downstream gain / (1 + burden)`

This is a prioritization aid, not a claim about production truth.

## Proposal sufficiency

A proposal can remain non-blocking only when it is reversible, has evidence or
a conventional basis, does not invent a business commitment, does not grant
access or deployment authority, and leaves the rationale and gap visible.

A proposed widget value is not an accepted response. Keep a question for SLOs,
health objectives, unacceptable failure or latency, alert placement and state
policy, ownership, recipients, materially different resource/rule choices,
access, deployment consent, and missing telemetry required for meaningful
health.

## Stopping conditions

Stop adding questions when no ready, nonduplicate, user-owned question can
materially change a feasible plan, or every remaining uncertainty is a safe
assumption, a known gap, an intentionally skipped issue, or a declined
question.

Stop the active round at three questions. Continue planning with visible
assumptions and retain the full deduplicated backlog. Reopen a decision with a
new ID when its subject or semantics change.

## Inventory suppression rules

Never re-ask a subscription, destination, selected resource, resource type,
workspace binding, exact existing alert condition, exact action-group
resource, verified measurement, or confirmed role/impact already established
through the UI or a complete scoped read.

If several candidates remain after lookup, ask one scoped `select_resource`
question. If a complete read returns no candidates, record absence and do not
ask the user to identify a nonexistent object. If a read is denied or
incomplete, preserve an access/lookup gap and avoid concluding absence.

## Prototype contract

Expose separate:

- `backlog`
- `ready`
- `activeRound`
- `blocked`
- `suppressed`

Keep dynamic graph metadata outside the planner's serialized question object
unless the request schema changes. Minimum useful metadata is `decisionKey`,
`dependsOn`, `resolutionChannel`, `answerState`, evidence completeness and
freshness, proposal mode, and explainable priority components.
