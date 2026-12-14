---
name: healthmodel-build
description: "Build and deploy an Azure Monitor health model from a plan. Verify that every signal returns real data. Choose the deployment method that fits the project (Bicep, Terraform AzAPI, Azure CLI, or REST). Generate and validate the files. Ask for user approval before any Azure write. Deploy after approval and confirm live signal evaluation. Use whenever the user wants to create, implement, deploy, or update a health model or verify a health signal."
---

# Build a health model

Turn an agreed plan into a working Azure Monitor health model. Verify every signal against real data before deployment, match the project's infrastructure tool, and write nothing to Azure until the user approves the exact change. Read [GLOSSARY.md](../GLOSSARY.md) for the approved terms in this skill.

## What this skill owns

- This skill owns live signal verification, generation of infrastructure code, approval, Azure deployment, and evaluation readback.
- `healthmodel-plan` owns model design, user flows, components, and objectives. Do not redesign the plan here.
- `healthmodel-analyze` owns read-only state diagnosis.

## Where to look things up

Do not guess fields, schema versions, or commands. Look them up for the pinned API version of the project. [templates/main.bicep](templates/main.bicep) shows the building blocks for each resource.

| What | Where |
|------|-------|
| Concepts, signals, rollup, permissions | [concepts](https://learn.microsoft.com/azure/azure-monitor/health-models/concepts), [signals](https://learn.microsoft.com/azure/azure-monitor/health-models/signals), [rollup](https://learn.microsoft.com/azure/azure-monitor/health-models/rollup), [permissions](https://learn.microsoft.com/azure/azure-monitor/health-models/create#permissions-required) |
| Resource schemas (Bicep, ARM, Terraform AzAPI) | [healthmodels](https://learn.microsoft.com/azure/templates/microsoft.cloudhealth/2026-11-01/healthmodels), [entities](https://learn.microsoft.com/azure/templates/microsoft.cloudhealth/2026-11-01/healthmodels/entities), [relationships](https://learn.microsoft.com/azure/templates/microsoft.cloudhealth/2026-11-01/healthmodels/relationships), [signal definitions](https://learn.microsoft.com/azure/templates/microsoft.cloudhealth/2026-11-01/healthmodels/signaldefinitions), [authentication settings](https://learn.microsoft.com/azure/templates/microsoft.cloudhealth/2026-11-01/healthmodels/authenticationsettings) |
| REST API and CLI | [REST API](https://learn.microsoft.com/rest/api/health-models/operation-groups), [az monitor health-models](https://learn.microsoft.com/cli/azure/monitor/health-models), [az rest](https://learn.microsoft.com/cli/azure/reference-index#az-rest) |
| Metrics and query APIs | [supported metrics](https://learn.microsoft.com/azure/azure-monitor/reference/supported-metrics/metrics-index), [Log Analytics query API](https://learn.microsoft.com/azure/azure-monitor/logs/api/overview), [PromQL API](https://learn.microsoft.com/azure/azure-monitor/metrics/prometheus-api-promql) |

Use only tools that already exist in the environment and install nothing. When Azure is unreachable, still generate and validate local files and hand over the exact commands.

## Workflow

Show the user a short checklist and keep it current.

1. Read the plan
2. Verify signals
3. Choose how to deploy
4. Generate and validate
5. Get approval
6. Deploy
7. Confirm evaluation
8. Update the modelspec

A request can start in the middle, such as testing one signal or deploying reviewed infrastructure code. Run only the steps that the request needs.

### 1. Read the plan

- Collect the target scope, entities, relationships, rollup, signals, and alerts from `modelspec.md`, `plan.md`, or the conversation.
- Follow the plan's structure. If the design looks wrong, say why and point back to `healthmodel-plan`.
- When updating an existing model, read every entity, relationship, signal definition, and role assignment first, following `nextLink` to the last page, and keep that readback as the baseline.
- Look up resource IDs, workspace IDs, and metric names from deployment outputs and Azure directly. When a lookup fails, record the blocker and finish all remaining local work.

### 2. Verify signals

A signal that returns no data leaves its entity `Unknown`. Check every signal read-only against its real data source before deployment.

- **Metric**: confirm the metric exists on the target resource with the chosen aggregation and time grain, and read recent values.
- **KQL**: run the exact query on the target workspace. Confirm it returns one row with a numeric value, including zero during quiet periods. Only the first row counts.
- **PromQL**: run the instant query on the Azure Monitor workspace and confirm it returns one series. Apply `rate()` to counters.
- Check units directly because `dataUnit` is only a display label. Compare observed values and thresholds in the same unit.
- Report whether traffic occurred during the check. Do not generate traffic or push health reports to make a signal pass.
- If an assumed threshold already fires on normal traffic, adjust it to the observed baseline and record the change. Keep user-committed thresholds unchanged and report the breach as a finding.
- Remember that your user identity does not prove the model's managed identity has read roles.
- Show verification results in a table with columns: Signal, Source, Observed, Expected state, and Result.
- If a signal has no backing data today, swap in the closest signal backed by live telemetry, keep the original as a gap, and record the swap as an `assumption`.
- If a resource is not deployed or access is denied, mark the signal unverified with the reason and let the user decide in approval.

### 3. Choose how to deploy

Match the infrastructure tool that the project already uses.

| The project has | Use | Why |
|-----------------|-----|-----|
| Bicep | A separate Bicep file beside existing infrastructure | Matches review flow without redeploying application code |
| Terraform | `azapi_resource` with `Microsoft.CloudHealth` types | `azurerm` lacks resource types for health models |
| ARM JSON | ARM template resources | Matches existing ARM workflow |
| No infrastructure code | A repeatable script of `az rest` or CLI commands | Easy to inspect and re-run |

State the chosen method in one line. When the plan gives no target region or resource group, use the workload's resource group and the nearest supported `Microsoft.CloudHealth` region, and record that choice as an `assumption`.

### 4. Generate and validate

Start from [templates/main.bicep](templates/main.bicep) and check every property against the schema reference. Watch these resource rules:

- **Root entity**: Azure creates the root entity with the model name. Do not declare a second root; point top-level relationships to it by name.
- **Icons**: use `UserFlow` for user flows and `SystemComponent` for system components.
- **Resource bindings**: bind `azureResourceId` to the parent resource listed in the resource group, not a child sub-path such as `.../default`. Give each resource entity a unique technical display name.
- **Signal groups**: use one data source per type of signal group on each entity. Add a child entity for a second workspace.
- **Signal definitions**: editing one definition affects every entity that references it. Create separate definitions when entities need different thresholds.
- **Permissions**: Azure grants the model identity no roles automatically. Add explicit role assignments and list them in the approval block.
- **Alerts**: wire `actionGroupIds` only to an action group named by the user or plan. Omit `actionGroupIds` when no routing is named rather than passing an empty array or guessing an existing group.
- **Bicep decimals**: wrap decimal literals in `json(...)` because Bicep has no native float literal. Avoid `Dynamic` thresholds unless documented for the pinned API version.
- **Updates**: keep existing entity names to preserve health history. Keep relationships whose parent and child already match. Because relationships are immutable, delete old relationships and create new ones under a new name when reparenting.
- **Full-resource writes**: every PUT, Bicep, or Terraform deployment replaces the whole resource, so retain all unchanged properties. Delete removed items explicitly only after template validation succeeds, deleting old relationships before replacements, entities after their relationships, and definitions last.
- **Discovered entities**: do not manually modify or delete entities with `discoveredBy`.
- Validate locally before asking (`bicep build`, `terraform validate`, or script review), and run read-only `what-if` or `terraform plan` when available.

### 5. Get approval

Stop here before any Azure write. Present the complete approval block in the reply so the user can decide without opening files, and end the reply with the confirmation question.

```markdown
**Deploy health model `<name>`**

- Target: <subscription> / <resource group> / <region>
- Method: <file>, `<exact command>`
- Creates: <counts and names>. Changes: <names or none>. Deletes entities: <names or none>
- Relationships: delete `<name>` (`<parent>` -> `<child>`), create `<parent>` -> `<child>`, or none
- Role assignments: <role> on <scope>, one per line
- Alerts: <entity> notifies <action group>, or no routing yet
- Assumptions: <target, threshold adjustments, swapped signals, defaults>
- Unverified: <signals and reasons, or none>
- Starts Unknown: <counts and note that worst-of rollup ignores Unknown children>

Deploy this to `<resource group>` now? (yes/no)
```

In a non-interactive run, stop at this question and make no writes.

### 6. Deploy

- Pass subscription and resource group explicitly on every command using existing credentials.
- Finish the approved change. If a step fails, read the model back, fix the files, and retry until step 7 succeeds.
- Stop and ask before deleting anything outside the approval block or targeting another scope.
- Never run `az login`, install extensions, run `terraform init`, or perform unapproved writes.

### 7. Confirm evaluation

Provisioning `Succeeded` confirms only saved configuration, not live evaluation.

- Read back the model, entities, and relationships and verify that every planned parent-to-child pair exists once, no stale pairs remain, and every non-root entity has one parent.
- Verify that untouched entities, definitions, role assignments, and alerts match the baseline from step 1.
- Wait for initial evaluation (and role propagation if roles were added), then read each signal's `status`: `healthState`, `value`, `reportedAt`, and `error`.
- Treat authorization errors as missing or propagating roles on the model identity.
- Return a concise status table (entity, signal, state, value, error) and a small top-down Mermaid diagram colored by state. Show pending signals as `Unknown`, never as `Healthy`, and note when a green parent rests on partial coverage.

### 8. Update the modelspec

When a `modelspec.md` exists, update only the affected rows:

- **Signals**: write the evidence from verification or the failure reason, and update status.
- **Entities and relationships**: mark deployed items done and record topology verification separately from signal health.
- **Decisions and sources**: write the deployment method, approval metadata, and source entries for verification.

## Rules that keep the user safe

- Read-only queries, metric checks, and what-if plans require no approval within the agreed scope.
- Every Azure write requires an explicit yes to step 5: deployments, role assignments, deletions, health reports, and discovery rules.
- Never invent health meaning or silently drop, rename, or swap signals.

