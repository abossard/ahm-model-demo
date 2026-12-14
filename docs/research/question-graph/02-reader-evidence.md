# Reader-level evidence for health model inputs

Researched 30 November 2026. Scope: what a caller with only the built-in **Reader** role can discover about an
Azure workload when resource names are weak but resource types are known. No live Azure queries were run; every
claim is from first-party Microsoft Learn (page text and REST references read on that date) or from read-only
inspection of this repository.

Labels: **F** = observed fact (cited), **I** = inference (not stated by a source), **R** = recommendation,
**U** = unknown / not established.

## Recommendation

Treat Reader as enough to build an **evidence inventory**: what exists, how it is configured, what routes
telemetry, what the platform reports, what changed, and which platform metrics are defined and currently
returning data. Reader is not enough to establish **intent**: what the resource is for, what "bad" means, or
whether a missing signal is a defect. Store every reading as a record with source, API version, query time,
the source's own timestamp, and an outcome that separates *observed*, *absent*, *denied*, *unsupported* and
*unknown*. Ask the user only for the items in [Needs user intent](#needs-user-intent).

## Evidence classes

### 1. Resource inventory and configuration

- **F** Reader's only action is `*/read`, with no `NotActions` and no `DataActions` ([Reader role][reader-role]).
- **F** Resource Graph needs read access; results are limited to what the caller can read. A REST call whose
  subscription list is entirely inaccessible returns 403, but a partly accessible list gives "no indication"
  that results are partial ([Resource Graph overview][arg-overview]).
- **F** Resource Graph is not strongly consistent: it updates from ARM notifications plus a regular full scan,
  with "short latency". It reads the latest **non-preview** API version per resource provider, so an expected
  property can be absent ([overview][arg-overview]). It also scrubs PII, so a result can differ from a direct
  GET ([supported tables][arg-tables]).
- **F** Resource Graph exposes `resources`, `resourcecontainers`, `healthresources`, `servicehealthresources`,
  `resourcechanges`, `advisorresources` and `insightsresources` (data collection rule associations,
  `platformlogsconfigurations`) ([supported tables][arg-tables]). `microsoft.insights/diagnosticsettings` is
  not listed; only `guestdiagnosticsettings` (a different object) appears.
- **F** `resourcechanges` keeps 14 days; records are usually available in under five minutes; fields include
  `changedBy`, `changedByType`, `clientType`, `changeType`, `timestamp` and `changes` (can be truncated).
  `operation` is the RBAC permission used, not necessarily the operation performed. Create and delete rows
  carry no property diff, and properties added by a newer API version do not show as changes
  ([resource changes][arg-changes]).
- **I** Type, location, SKU/kind, tags, parent group and cross-resource ids inside `properties` are knowable
  with Reader; the per-type shape of `properties` varies, so dependency edges are only discoverable where a
  type stores a resource id.
- **R** Record `queryTime` and the Resource Graph scope (subscription ids actually queried). Re-read a
  resource with a direct ARM GET when a property is missing, because Resource Graph may omit it.
- **U** Resource Graph throttling and per-subscription ARM read limits at scale were not researched.

### 2. Diagnostic settings

- **F** Platform metrics and the activity log are collected automatically; **resource logs are not collected
  until a diagnostic setting routes them**. Limit: five settings per resource, one destination of each type
  per setting. Deleting or renaming a resource without deleting its settings can let a recreated resource
  inherit them ([diagnostic settings][diag-doc]).
- **F** `GET {resourceUri}/providers/Microsoft.Insights/diagnosticSettings?api-version=2021-05-01-preview`
  returns `workspaceId`, `storageAccountId`, `eventHubAuthorizationRuleId`, `logs[]`, `metrics[]`,
  `logAnalyticsDestinationType` and `systemData` (`createdBy/At`, `lastModifiedBy/At`) ([REST list][diag-rest]).
- **F** Viewing diagnostic settings is within Monitoring Reader ([roles][monitor-roles]); Learn describes
  `*/read` as including "configuration of Azure diagnostics on resources" ([Log Analytics access][la-access]).
  Creating a setting needs Monitoring Contributor plus ListKeys on the target, and neither Monitoring role
  reads data in the destination storage account or event hub ([roles][monitor-roles]).
- **I** There is no Resource Graph table for these settings, so inventory-wide coverage needs one ARM call per
  resource (or per resource type that supports logs).
- **I** A setting proves routing was configured, not that data arrives or that the destination still exists or
  is readable by this caller. Verify by querying the destination, if readable.
- **R** Record per resource: setting names, categories (`categoryGroup` vs explicit), destination type and id,
  `lastModifiedAt/By`. Do not read "no setting" as a gap until the user says logs are wanted.
- **U** Reader access to a workspace in another subscription, and the time between a setting change and its
  appearance in the list API, are not documented in the pages read.

### 3. Resource Health

- **F** States are Available, Unavailable, Degraded, Unknown. Unknown means no information for more than
  10 minutes (common for deallocated VMs). Some events are user-initiated (for example stopping a VM). The
  portal shows "Health not supported" when the provider has no information **or** the caller lacks read/write
  access ([overview][rh-overview]).
- **F** Coverage is per resource type (about 104 types listed, including Web sites, server farms, storage
  accounts, Key Vault, SQL, AKS, Redis, VMs, Cognitive Services, Cosmos DB). `Microsoft.App/containerApps` and
  `Microsoft.Insights/components` are not listed ([supported types][rh-types]). This repository saw HTTP 422
  for Container Apps ([infra/README.md:166][demo-infra]).
- **F** `GET {resourceUri}/providers/Microsoft.ResourceHealth/availabilityStatuses/current` (api-version
  2026-07-01) returns `availabilityState`, `reasonType`, `category`, `occuredTime` (last change),
  `reportedTime` (last check), `summary`, `recentlyResolved` and more. `availabilityState` null means the object
  describes an impacting event ([REST][rh-rest]).
- **F** The portal shows 30 days of history; the events API reaches back up to a year at subscription scope,
  not for one resource. Transitions to Unknown are not written to the activity log; transitions to or from
  Unhealthy and Unhealthy longer than 15 minutes are ([overview][rh-overview]).
- **F** Resource Graph `healthresources` carries `microsoft.resourcehealth/availabilitystatuses`
  ([supported tables][arg-tables]); this repository joins it in one query
  ([healthmodels.py:150-171][demo-hm]).
- **I** Available means the platform reports no problem, not that the workload works. Unknown, absent and
  unsupported are three different situations that a missing `availabilityState` row conflates.
- **R** Use the supported-types list as a pre-check, then record whether the reading was `observed`, `unknown`,
  `unsupported` (type not covered / 422) or `denied`. Never promote Unknown to unhealthy.
- **U** Whether the Resource Graph table and the direct REST API can differ in latency was not documented.

### 4. Activity Log

- **F** Control-plane operations only; reads are usually not captured; data-plane operations need resource
  logs. Entries appear within 3 to 20 minutes and are kept 90 days. Rejections by ARM before an operation
  starts are not logged ([activity log][activity]; [latency][ingest-time]).
- **F** The list API (`.../providers/Microsoft.Insights/eventtypes/management/values`, api-version
  2015-04-01) requires an `eventTimestamp` start and allows only five `$filter` shapes: subscription,
  resource group, resource, resource provider, correlation id ([REST][activity-rest]). It returns the caller
  (`caller`, `claims`), `correlationId`, `operationName`, `eventTimestamp` and `level`.
- **F** Monitoring Reader can query the Activity log ([roles][monitor-roles]). Tenant and management-group
  scopes capture only ARM events, not events raised directly by resource providers ([activity log][activity]).
- **I** Reader's `*/read` should cover `Microsoft.Insights/eventtypes/values/read`; the role page shows only
  `*/read`, so this is unconfirmed.
- **R** Use it for provenance ("who changed this and when"), not as a health state. A caller identity shows who
  acted, not who owns the resource.
- **U** Retention beyond 90 days is not visible to Reader unless a diagnostic setting exports it.

### 5. Metric namespaces and availability

- **F** Platform metrics are collected automatically with no configuration, stored 93 days
  ([data platform metrics][metrics-platform]) and visible in the database in under a minute; export through a
  diagnostic setting adds about three minutes ([ingestion time][ingest-time]).
- **F** `GET {resourceUri}/providers/Microsoft.Insights/metricDefinitions?api-version=2023-10-01` returns per
  metric: `namespace`, `metricClass`, `isDimensionRequired`, `primaryAggregationType`,
  `supportedAggregationTypes`, `unit`, `dimensions`, and `metricAvailabilities` (time grain with retention,
  for example PT1M to P1D at P93D) ([definitions][metric-defs]).
- **F** `.../metricNamespaces?api-version=2017-12-01-preview` lists namespaces classified Platform, Custom or
  Qos, with an optional `startTime` ([namespaces][metric-ns]). The metrics call takes `timespan`, `interval`,
  `metricnamespace`, `aggregation`; `timeseries[].data` holds the points and `metadatavalues` appears when a
  `$filter` splits by dimension ([metrics][metrics-list]).
- **F** The supported-metrics index covers platform metrics only and warns other metrics may exist through the
  portal or legacy APIs. Guest OS metrics need an agent and are not in it; host OS metrics are
  ([metrics index][metrics-index]).
- **F** Monitoring Reader covers querying metrics ([roles][monitor-roles]); access to metrics requires read
  access to the resource type and scope.
- **I** A definition tells you a metric is *offered*, not that it has recent data. A metric can be defined yet
  empty for an idle or scale-to-zero resource. The repository's probe shows this: Container App response time
  "reports only for minutes with requests" ([infra/README.md:166][demo-infra]).
- **I** `isDimensionRequired = true` metrics cannot be used as a plain signal; the dimension and value must be
  chosen, which is a design decision.
- **R** Probe in two steps: list definitions, then sample the chosen metric at a stated grain over a stated
  window; store `observedAt` from the newest point, `no_data` when the series is empty. This matches
  [builder_signals.py:62-117][demo-sig].
- **U** No generic rule for how long a low-traffic metric stays empty; it is per service.

### 6. RBAC and data-plane boundary

- **F** Reader has no `DataActions`. Monitoring Reader adds `workspaces/search/action`; Log Analytics Reader adds
  `workspaces/analytics/query/action`, `workspaces/search/action` and a `jobs/export/action` data action, and
  denies `workspaces/sharedKeys/read` ([role definitions][reader-role]).
- **F** Running a workspace query needs `workspaces/query/read`; protected tables need the data action
  `workspaces/tables/data/read`; table-level RBAC and resource-context access can narrow what is returned
  ([Log Analytics access][la-access]).
- **F** Learn's table for the Log Analytics Reader role describes its `*/read` entry as allowing "full
  unrestricted permissions to read the workspace settings and query data" ([access][la-access]).
- **F** Health model docs: a user needs at least Reader on the target Azure resource to save a data source for an
  entity; the model's managed identity needs Reader on represented resources and Monitoring Reader on queried
  workspaces ([signals][hm-signals]; [create][hm-create]). This repository grants both to the model identity
  ([infra/README.md:187][demo-infra]; [healthmodels.py:223-254][demo-hm]).
- **I** Reader can very likely run basic queries in a workspace because Reader has the same `*/read` string, but
  no page states this for Reader alone, and table-level RBAC or protected tables can still deny.
- **I** `listKeys`-style actions, secrets, blobs, queue/topic messages, database rows and app setting values are
  data-plane or non-`/read` actions and stay out of reach. This is inferred from the absence of `DataActions`
  and from wildcard semantics.
- **R** Record `denied` distinctly (HTTP 403) from `absent` (404 or empty). A Reader-only inventory must
  say "could not see" rather than "does not exist"; Resource Graph gives no partial-result flag.
- **U** Deny assignments, custom Reader-like roles, PIM-eligible roles and conditional access in the target
  tenant are invisible to this research.

### 7. Provenance

| Evidence | What identifies origin | Source |
|---|---|---|
| Resource row | resource id, type, subscription, group, tags, query time | [overview][arg-overview] |
| Change | `changedBy`, `changedByType`, `clientType`, `timestamp` | [resource changes][arg-changes] |
| Diagnostic setting | `systemData.createdBy/lastModifiedBy` with times | [REST list][diag-rest] |
| Resource Health | `occuredTime`, `reportedTime`, `category` (platform vs customer-initiated) | [REST][rh-rest] |
| Activity event | `caller`, `claims`, `correlationId`, `eventTimestamp` | [REST][activity-rest] |
| Metric point | per-point `timeStamp`, namespace, aggregation | [metrics][metrics-list] |

**R** Keep the provider's own timestamp separate from the time the tool read it. The repository does this for
metrics with `observedAt` ([builder_signals.py:41][demo-sig]).

### 8. Staleness

| Evidence | Documented latency / window | Source |
|---|---|---|
| Resource Graph resources | short latency, periodic full scan | [overview][arg-overview] |
| Resource changes | under 5 minutes; 14 days | [resource changes][arg-changes] |
| Activity log | 3 to 20 minutes; 90 days | [activity log][activity] |
| Platform metrics | under 1 minute in store; 93 days | [ingestion][ingest-time]; [metrics][metrics-platform] |
| Resource logs via setting | usually 3 to 10 minutes | [ingestion][ingest-time] |
| Resource Health | portal history 30 days; Unknown after more than 10 minutes silent | [overview][rh-overview] |
| Diagnostic setting list | not documented | **U** |
| Health model signal `status` | last evaluation, not now | [instructions.py:63][demo-instr] |

**I** Anything older than its window cannot be "not seen": it may simply have aged out.

## Needs user intent

Reader evidence can suggest these, never settle them.

| Apparent fact | Why it is not a fact |
|---|---|
| "These resources form the workload" | Group, tag and name are labels; inclusion is a decision. Resource Graph returns what is readable, not what belongs. |
| "This type is the critical path" | Type says what a resource is, not its role, SLO or tier. |
| "Healthy / degraded threshold" | Metric definitions give units and aggregations, no limits. |
| "No data means broken" | Stopped, deallocated, scale-to-zero or idle resources legitimately report Unknown or nothing; Resource Health can mark user-initiated states. |
| "No diagnostic setting means a gap" | It may be a deliberate cost choice; resource logs are off by default. |
| "Dependency between A and B" | Only ids stored in `properties` are visible; runtime call paths are not. |
| "Primary vs replica / dev vs prod" | Weak names and equal types leave several candidates. |
| "Dimension X matters" | `isDimensionRequired` metrics need a chosen dimension and value. |
| "Owner / who to alert" | Activity-log `caller` is the actor, not the owner. |
| "Add external or synthetic health" | Not discoverable by Reader; Learn describes it as separate input ([signals][hm-signals]). |

## Existing lookup surfaces in this repository

All run as the signed-in user (on-behalf-of); read-only inspection on 30 November 2026.

| Surface | Reads | Reference |
|---|---|---|
| Resource Graph inventory | resource groups, resources joined with `healthresources`; falls back without the join on 400/403 | [healthmodels.py:144-171][demo-hm] |
| Metric probe | `metricDefinitions` (2018-01-01), then `/metrics` (2023-10-01), PT5M over 24 hours, dimension-free only; statuses `verified`, `no_data`, `unsupported`, `unavailable` | [builder_signals.py:62-117][demo-sig] |
| Resource Health binding | enabled only if inventory shows `availabilityState` | [builder_design.py:176-185][demo-design] |
| Agent tools | `group_resource_list`, metrics, workspace query, `monitor_activitylog_list` via a read-only Azure MCP (`monitor`, `group` namespaces) | [instructions.py:36][demo-instr]; [Dockerfile:34-36][demo-docker] |

**F** In `src/web/app`, `src/agent/src` and `src/agent/skills` I found no direct call to diagnostic settings,
Resource Health REST, `resourcechanges` or `metricNamespaces`; activity log is reached only through the MCP
tool. **I** Gaps for a Reader-evidence graph: diagnostic-setting coverage, Resource Health reasons, change
history, namespaces, and a `denied` vs `absent` distinction (the Resource Graph fallback treats 400 and 403
alike).

## Source conflict

Two copies of the health model create page disagree on identity roles. The en-gb copy
(last updated 26 May 2026) says a system-assigned identity gets its permissions automatically; the en-us copy
(17 September 2026) says "Azure doesn't assign these roles automatically" ([create][hm-create]). **R** Do not
assume the model identity can read a resource; check its role assignments or treat the first signal read as the
test. This repository assigns the roles explicitly.

## Unknowns that could change the recommendation

- Whether Reader alone can query a Log Analytics workspace (inference only; probe per workspace).
- Resource Graph and ARM throttling when probing every resource for diagnostic settings.
- Whether `metricDefinitions` for some types lists metrics absent from the supported-metrics index.
- Tenant-specific restrictions (deny assignments, custom roles, conditional access).
- Whether the user's chosen scope exposes all resources the workload uses (Resource Graph hides the gap).

[reader-role]: https://learn.microsoft.com/azure/role-based-access-control/built-in-roles/general
[monitor-roles]: https://learn.microsoft.com/azure/azure-monitor/fundamentals/roles-permissions-security
[la-access]: https://learn.microsoft.com/azure/azure-monitor/logs/manage-access
[arg-overview]: https://learn.microsoft.com/azure/governance/resource-graph/overview
[arg-tables]: https://learn.microsoft.com/azure/governance/resource-graph/reference/supported-tables-resources
[arg-changes]: https://learn.microsoft.com/azure/governance/resource-graph/how-to/get-resource-changes
[diag-doc]: https://learn.microsoft.com/azure/azure-monitor/platform/diagnostic-settings
[diag-rest]: https://learn.microsoft.com/rest/api/monitor/diagnostic-settings/list
[rh-overview]: https://learn.microsoft.com/azure/service-health/resource-health-overview
[rh-types]: https://learn.microsoft.com/azure/service-health/resource-health-checks-resource-types
[rh-rest]: https://learn.microsoft.com/rest/api/resourcehealth/availability-statuses/get-by-resource
[activity]: https://learn.microsoft.com/azure/azure-monitor/platform/activity-log
[activity-rest]: https://learn.microsoft.com/rest/api/monitor/activity-logs/list
[metric-defs]: https://learn.microsoft.com/rest/api/monitor/metric-definitions/list
[metric-ns]: https://learn.microsoft.com/rest/api/monitor/metric-namespaces/list
[metrics-list]: https://learn.microsoft.com/rest/api/monitor/metrics/list
[metrics-platform]: https://learn.microsoft.com/azure/azure-monitor/metrics/data-platform-metrics
[metrics-index]: https://learn.microsoft.com/azure/azure-monitor/reference/supported-metrics/metrics-index
[ingest-time]: https://learn.microsoft.com/azure/azure-monitor/logs/data-ingestion-time
[hm-create]: https://learn.microsoft.com/azure/azure-monitor/health-models/create
[hm-signals]: https://learn.microsoft.com/azure/azure-monitor/health-models/signals
[demo-hm]: ../../../src/web/app/healthmodels.py
[demo-sig]: ../../../src/web/app/builder_signals.py
[demo-design]: ../../../src/web/app/builder_design.py
[demo-instr]: ../../../src/agent/src/instructions.py
[demo-docker]: ../../../src/mcp/Dockerfile
[demo-infra]: ../../../infra/README.md
