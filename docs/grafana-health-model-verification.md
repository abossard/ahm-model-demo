# Grafana health-model verification

This record confirms the Azure Monitor Dashboards with Grafana view of the CORE health model. The dashboard reads raw
telemetry from the resource group, reproduces the authored AHM graph, and keeps discovery and inventory as separate
supplemental views.

## Confirmation checklist

- [x] 74/74 tests pass with
  `.venv-health-ui/bin/python -m unittest tests/test_infra.py tests/test_grafana_health_dashboard.py`.
- [x] `az bicep build` reports zero Bicep warning or error diagnostics for `infra/main.bicep` and both new modules.
- [x] `scripts/build_grafana_health_dashboard.py --check` confirms a fresh, deterministic dashboard.
- [x] The generated dashboard is 104,160 UTF-8 bytes, below the 110,000-byte regression limit.
- [x] The deployed `serializedData` is 108,856 UTF-8 bytes, below ARM's 131,072-byte expression limit.
- [x] `Microsoft.Dashboard/dashboards` and `dashboardDefinitions/default` read back with `Succeeded` provisioning state.
- [x] All 3 target resources have an enabled `health-dashboard-metrics` setting that sends `AllMetrics` to Log
  Analytics.
- [x] Graph 1 matches the live state of all 27/27 authored entities, with 0 mismatches.
- [x] Live ARM and Graph 1 contain 26/26 authored relationships with 0 dangling edges.
- [x] All 9 deterministic KQL transition proofs pass against Log Analytics.
- [x] All 7 live deployed and 5 fault-injection screenshots pass independent Grafana 13.3.2 visual review.
- [x] No changes were staged or committed.

Run live verification in read-only mode:

```bash
.venv-health-ui/bin/python scripts/verify_grafana_health_model.py --live \
  --subscription "<subscription-id>" \
  --resource-group "rg-<environment>" \
  --workspace "law-<environment>" \
  --health-model "hm-<environment>"
```

## Verified frame and deployment inventory

| View | Verified output |
|---|---|
| Full CORE model | 27 Nodes / 26 Edges |
| Flow and signal explorer | 75 Nodes / 74 Edges for the flow selected for Tasks by default |
| Physical blast radius | 21 Nodes / 24 Edges |
| App Insights topology | Every caller and endpoint has a suppressed root edge |
| Inventory of resources in the group | 40 Nodes / 38 Edges after the dashboard resource exists |
| Audit table | 39 rows with live `observed_value` and `health_state` |
| KQL transition proofs | 9/9 pass |
| Visual evidence | 12/12 screenshots pass |

The generator owns the topology, signal definitions, thresholds, grains, panel targets, and placeholders. Bicep
replaces only deployment tokens when it creates the dashboard definition.

## Iteration log

| Iteration | Change confirmed |
|---|---|
| 1 | Corrected KQL `datatable` row brackets and quoted the reserved `['title']` field. Removed forbidden Azure Resource Graph `let`, trailing `;`, and `dynamic(...)` forms. |
| 2 | Fixed `gridPos` overlap and the `$flow` label/value order. Removed `icon`, used neutral gray for `arc__unknown`, consolidated Log Analytics scans, and made the audit table live. |
| 3 | Added individual signal leaves to the flow explorer and verified the physical resource fan-out, App Insights caller/callee view, and complete resource-group inventory. |
| 4 | Compacted JSON and `$model_evaluation` below the ARM limit. Platform metrics now use `Unknown` when no sample exists, while failure-count queries keep their quiet-period `0`. Node stats use short strings. |
| 5 | Widened the shared Azure Activity scan from 5m to 15m. Added dynamic red/orange propagation edges, limited red highlighting to rank 3, and connected every Graph 4 node through a dotted gray root edge. |
| 6 | Captured the deployed ARM dashboard and fault views at a crisp 1920 x 1200 logical frame. Live and fault screenshots independently passed 12/12 visual checks. |

## Verified semantic equality

The dashboard reproduces these AHM rules from the authored Bicep model:

1. The 27 authored entities and 26 authored relationships keep a 1:1 topology match.
2. `WorstOf` uses `Unhealthy = 3`, `Degraded = 2`, `Healthy = 1`, and `Unknown = 0`.
3. The evaluator checks `Unhealthy` before `Degraded`.
4. An `Unknown` child at rank 0 does not replace a `Healthy` parent or sibling at rank 1.
5. `Limited` changes `Unhealthy -> Degraded` and `Degraded -> Healthy`.
6. `Suppressed` contributes 0. It is excluded when a parent already has a Healthy or stronger direct signal.
7. When no errors occur, a failure query that uses `countif(...)` returns `0`. Its state stays Healthy.
8. Missing latency, availability, and `AzureResourceMetric` samples return Unknown.
9. Each query keeps the same 1m, 5m, or 15m grain as its source signal in the health model.
10. Each query anchors at `$__timeTo()`. The Grafana time picker therefore acts as the AHM Selected moment for
    time-travel.
11. Foundry Resource Health is evaluated with ClientErrors and ServerErrors.
12. Red and orange edge styles follow the effective child rank after the impact transform.

## Verified platform boundaries

The dashboard does not claim parity where the platform exposes different data or behavior.

### Azure metric export lag and sparsity

The three diagnostic settings are deployed and enabled. At the documented pre-routing observation, Blob storage had
59 samples in the workspace while Container Apps and the idle Foundry account had 0 samples. Azure Monitor did not
return source metric values for `CpuPercentage` or `Requests` at that point, even though the apps were running and both
health endpoints returned HTTP 200. The verifier reports this as `pre-routing` instead of turning missing platform data
into a false Healthy value.

Later observations can move to `partial-routing` or `post-routing` as samples arrive. The direct ARM Metrics API can
show source metric availability independently from Log Analytics export.

### Temporary Health Reports

Temporary Health Reports have a time-to-live in the health model. The reports are not written to Log Analytics, so a
Grafana KQL view cannot reconstruct them from the raw telemetry tables.

### SLO and alerting behavior

Azure Monitor Dashboards with Grafana does not provide native Grafana alerting. Grafana cannot calculate the health
model's rolling 30-day objective at 99% availability, and it cannot send its Severity 2 alerts.

### Datasource query support

The deployed `grafana-azure-monitor-datasource` plugin version 13.1.1 disables
`AzureQueryType.AzureHealthModels`. The dashboard reads Azure Monitor raw telemetry and Azure Resource Graph instead
of querying the health model as a native datasource. Read-only ARM checks provide the semantic comparison.

## Live deployed screenshots

All live images use the deployed `serializedData` in a 1920 x 1200 logical viewport.

![Live overview](images/grafana-health-model/live-overview.png)

*The overview confirms the top cards, layout, CORE state, and five complementary views.*

![Full authored model](images/grafana-health-model/live-panel1-full-model.png)

*Panel 1 shows the exact 27-entity, 26-edge authored graph with state rings and effective-rank edges.*

![Flow and signal explorer](images/grafana-health-model/live-panel2-flow-signals.png)

*Panel 2 shows the selected Task flow with individual signal leaves, live values, and threshold rules.*

![Physical resource blast radius](images/grafana-health-model/live-panel3-physical-resources.png)

*Panel 3 deduplicates cloned entities into five physical Azure resources and fans them through systems, flows, and CORE.*

![App Insights topology](images/grafana-health-model/live-panel4-app-insights.png)

*Panel 4 shows live caller and endpoint nodes with a dotted gray suppressed edge from the discovery root.*

![Resource group inventory](images/grafana-health-model/live-panel5-rg-inventory.png)

*Panel 5 groups every resource in the resource group as Modeled or Supporting through Azure Resource Graph.*

![Signal audit](images/grafana-health-model/live-panel90-audit-table.png)

*Panel 90 lists all 39 audit rows with live observed value, threshold, grain, and computed state.*

## Fault-injection screenshots

These views prove the state and edge transforms that normal healthy traffic may not exercise.

![Unhealthy MCP full model](images/grafana-health-model/fault-unhealthy-mcp-full-model.png)

*An Unhealthy MCP Container App propagates red through its system, Task flow, and CORE, with red connecting edges.*

![Unhealthy MCP flow signals](images/grafana-health-model/fault-unhealthy-mcp-flow-signals.png)

*The signal leaf for MCP shows `33.33 Percent`, and its Unhealthy state propagates through the exact signal path.*

![Unhealthy MCP physical resources](images/grafana-health-model/fault-unhealthy-mcp-physical-resources.png)

*The physical MCP resource fans the Unhealthy state into the affected system, flow, and CORE.*

![Limited platform impact](images/grafana-health-model/fault-limited-platform-full-model.png)

*An Unhealthy platform context becomes Degraded at CORE. The Limited edge remains orange and dashed.*

![Degraded viewing flow](images/grafana-health-model/fault-degraded-view-full-model.png)

*A Degraded viewing flow remains orange without a red halo, while an Unknown resource does not override the healthy path.*
