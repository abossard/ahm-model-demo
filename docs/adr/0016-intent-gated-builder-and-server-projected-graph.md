# Intent-gated builder and server-projected graph

## Context

The builder must separate tentative intent from live evidence and a health model that users can review. The prior flow let the agent change the graph before the user confirmed the workload goals, outcomes, and scope.

## Decision

The builder uses four gates in this order: `intent`, `analysis`, `plan`, and `review`.

The `intent` stage inspects discovered inventory, identifies gaps, and proposes tentative Intent hypotheses. It presents an ordered Question list with candidate choices, freeform input, and a skip action that records an assumption.

The `analysis` stage starts only after the user answers or skips every question. The `plan` stage compiles the three-layer model and its documents. The `review` stage presents the diff, assumptions, failure scenarios, and verified signals.

The server projects each graph change as an incremental A2UI patch onto the nested `HealthGraphCanvas`. The language model does not create trees for the graph or one monolithic `HealthModelPreview`.

The BFF enriches selected resources with deep Azure ARM, Resource Health, and Metrics evidence. It uses caller OBO tokens or `DefaultAzureCredential` tokens. The hosted builder agent can use internet egress for permitted Azure and documentation reads.

The source `healthmodel-plan` skill remains under `src/agent/skills`. A byte-identical copy remains under `src/decgenui-lab/shared/skills`. CI and local builds run a script that detects drift in `SKILL.md` and both template files.

## Consequences

- The builder cannot start live analysis while an intent question remains open.
- A skipped question stays visible as an assumption.
- The server keeps the graph structure consistent while it adds evidence and entities.
- The BFF resolves deep Azure evidence at request time with the available caller or workload identity.
- Skill changes require the shared copy to stay byte-identical.

## Considered options

- **Agent-authored graph tree:** This option gives the language model direct graph control, but it can break projection and component consistency.
- **Monolithic preview replacement:** This option is simple to transport, but it discards stable component identity and causes broad graph updates.
- **Unrestricted stage flow:** This option reduces gates, but it mixes assumptions with verified evidence.
