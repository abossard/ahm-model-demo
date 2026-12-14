#!/usr/bin/env python3
import argparse
import datetime as dt
import json
import re
import subprocess
import sys
from dataclasses import dataclass
from pathlib import Path
from typing import Any

sys.dont_write_bytecode = True

try:
    from .build_grafana_health_dashboard import (
        AUDIT_ROW_COUNT,
        APP_ROOT,
        DASHBOARD_PATH,
        DATASOURCE_TYPE,
        DATASOURCE_UID,
        EDGE_COLUMNS,
        EDGE_TARGET,
        MODEL,
        NODE_COLUMNS,
        NODE_TARGET,
        STATE_RANK,
        TOKENS,
        TOKEN_PATTERN,
        HealthModel,
        Rule,
        Signal,
        audit_rows,
    )
except ImportError:
    from build_grafana_health_dashboard import (
        AUDIT_ROW_COUNT,
        APP_ROOT,
        DASHBOARD_PATH,
        DATASOURCE_TYPE,
        DATASOURCE_UID,
        EDGE_COLUMNS,
        EDGE_TARGET,
        MODEL,
        NODE_COLUMNS,
        NODE_TARGET,
        STATE_RANK,
        TOKENS,
        TOKEN_PATTERN,
        HealthModel,
        Rule,
        Signal,
        audit_rows,
    )


ROOT = Path(__file__).resolve().parents[1]
HEALTH_MODEL_API = "2026-05-01-preview"


@dataclass(frozen=True)
class CommandResult:
    command: tuple[str, ...]
    rows: object


def state_name(rank: int) -> str:
    return next(name for name, value in STATE_RANK.items() if value == rank)


def evaluate_rule(signal: Signal, value: float | int | None) -> str:
    if value is None:
        return "Healthy" if signal.no_data == "healthy" else "Unknown"
    if signal.unhealthy and _matches(signal.unhealthy, value):
        return "Unhealthy"
    if signal.degraded and _matches(signal.degraded, value):
        return "Degraded"
    return "Healthy"


def _matches(rule: Rule, value: float | int) -> bool:
    if rule.operator == "GreaterThan":
        return value > rule.threshold
    if rule.operator == "LessThan":
        return value < rule.threshold
    raise ValueError(f"unsupported rule: {rule.operator}")


def worst_of(states: list[str]) -> str:
    return state_name(max((STATE_RANK[state] for state in states), default=STATE_RANK["Unknown"]))


def transform_impact(state: str, impact: str) -> str:
    if impact == "Standard":
        return state
    if impact == "Limited":
        return {"Unknown": "Unknown", "Healthy": "Healthy", "Degraded": "Healthy", "Unhealthy": "Degraded"}[state]
    if impact == "Suppressed":
        return "Unknown"
    raise ValueError(f"unsupported impact: {impact}")


def evaluate_rollup(
    model: HealthModel,
    direct_values: dict[tuple[str, str], float | int | None],
    *,
    resource_health: str = "Healthy",
) -> dict[str, str]:
    children: dict[str, list[str]] = {}
    for relationship in model.relationships:
        children.setdefault(relationship.parent, []).append(relationship.child)
    entities = model.by_name
    cache: dict[str, str] = {}

    def visit(name: str, path: set[str]) -> str:
        if name in cache:
            return cache[name]
        if name in path:
            raise ValueError(f"cycle at {name}")
        path = {*path, name}
        entity = entities[name]
        states = [
            evaluate_rule(binding.signal, direct_values.get((entity.name, binding.signal.name)))
            for binding in entity.signals
        ]
        if name == "foundry-account":
            states.append(resource_health)
        for child in children.get(name, ()):
            states.append(transform_impact(visit(child, path), entities[child].impact))
        cache[name] = worst_of(states)
        return cache[name]

    return {entity.name: visit(entity.name, set()) for entity in model.entities}


def node_arc_fields(state: str) -> dict[str, float]:
    return {
        "arc__healthy": float(state == "Healthy"),
        "arc__degraded": float(state == "Degraded"),
        "arc__unhealthy": float(state == "Unhealthy"),
        "arc__unknown": float(state == "Unknown"),
    }


def prove_evaluation_algebra() -> dict[str, object]:
    greater = Signal(
        name="probe",
        display_name="Probe",
        signal_kind="LogAnalyticsQuery",
        time_grain="5m",
        data_unit="Count",
        degraded=Rule("GreaterThan", 0),
        unhealthy=Rule("GreaterThan", 2),
    )
    latency = Signal(
        name="latency",
        display_name="Latency",
        signal_kind="LogAnalyticsQuery",
        time_grain="15m",
        data_unit="MilliSeconds",
        degraded=Rule("GreaterThan", 5),
        unhealthy=Rule("GreaterThan", 10),
        no_data="unknown",
    )
    counter = Signal(
        name="count",
        display_name="Count",
        signal_kind="LogAnalyticsQuery",
        time_grain="5m",
        data_unit="Count",
        degraded=Rule("GreaterThan", 0),
        unhealthy=Rule("GreaterThan", 2),
        no_data="healthy",
    )
    direct: dict[tuple[str, str], float | None] = {}
    baseline = evaluate_rollup(MODEL, direct)
    direct[("container-app", "cpu-percentage")] = 96
    unhealthy_web = evaluate_rollup(MODEL, direct)
    direct.clear()
    direct[("platform-context", "service-health")] = 1
    limited = evaluate_rollup(MODEL, direct)
    direct.clear()
    direct[("discovered-app-topology", "synthetic")] = 100
    suppressed = evaluate_rollup(MODEL, direct)
    return {
        "ranks": STATE_RANK,
        "unhealthy_first": evaluate_rule(greater, 3),
        "degraded": evaluate_rule(greater, 1),
        "healthy": evaluate_rule(greater, 0),
        "unknown": evaluate_rule(latency, None),
        "count_no_data": evaluate_rule(counter, None),
        "limited": {
            "context": limited["platform-context"],
            "root": limited[APP_ROOT],
        },
        "suppressed": {
            "root": suppressed[APP_ROOT],
            "context": suppressed["discovered-app-topology"],
        },
        "worst_of": worst_of(["Healthy", "Unknown", "Degraded"]),
        "bottom_up": {
            "baseline": baseline[APP_ROOT],
            "unhealthy_web": unhealthy_web[APP_ROOT],
        },
        "arc_sums": {state: sum(node_arc_fields(state).values()) for state in STATE_RANK},
    }


def _projection_columns(query: str) -> set[str]:
    final = query.rsplit("| project", 1)[-1].split("| order by", 1)[0].split("| extend", 1)[0]
    columns = []
    for part in final.split(","):
        column = part.strip()
        if not column:
            continue
        column = column.split("=", 1)[0].strip().rstrip(";")
        column = column.replace("['", "").replace("']", "")
        if re.fullmatch(r"[A-Za-z_][A-Za-z0-9_]*", column):
            columns.append(column)
    return set(columns)


def _expand_shared_query(dashboard: dict[str, Any], query: str) -> str:
    fragments = {
        variable["name"]: variable.get("query")
        for variable in dashboard.get("templating", {}).get("list", [])
        if variable.get("type") == "constant"
        and variable.get("name") == "model_evaluation"
    }
    for _ in range(len(fragments) + 1):
        expanded = query
        for name, fragment in fragments.items():
            expanded = expanded.replace(f"${name}", str(fragment))
        if expanded == query:
            return expanded
        query = expanded
    return query


def validate_node_graph_contracts(dashboard: dict[str, Any]) -> list[str]:
    errors = []
    graphs = [panel for panel in dashboard["panels"] if panel.get("type") == "nodeGraph"]
    if len(graphs) != 5:
        errors.append(f"expected 5 nodeGraph panels, found {len(graphs)}")
    if dashboard.get("templating", {}).get("list", [{}])[0].get("name") != "am_ds":
        errors.append("am_ds is not the first datasource variable")
    for panel in graphs:
        targets = {target.get("refId"): target for target in panel.get("targets", [])}
        if set(targets) != {NODE_TARGET, EDGE_TARGET}:
            errors.append(f"{panel['title']}: target refs must be {NODE_TARGET} and {EDGE_TARGET}")
            continue
        for target in targets.values():
            if target.get("datasource") != {"type": DATASOURCE_TYPE, "uid": DATASOURCE_UID}:
                errors.append(f"{panel['title']}: unexpected datasource")
        node_target = targets[NODE_TARGET]
        edge_target = targets[EDGE_TARGET]
        node_query = node_target.get("azureLogAnalytics", node_target.get("azureResourceGraph", {})).get("query")
        edge_query = edge_target.get("azureLogAnalytics", edge_target.get("azureResourceGraph", {})).get("query")
        if not node_query or not edge_query:
            errors.append(f"{panel['title']}: missing KQL")
            continue
        node_query = _expand_shared_query(dashboard, node_query)
        edge_query = _expand_shared_query(dashboard, edge_query)
        missing_nodes = set(NODE_COLUMNS) - _projection_columns(node_query)
        missing_edges = set(EDGE_COLUMNS) - _projection_columns(edge_query)
        if missing_nodes:
            errors.append(f"{panel['title']}: missing node fields {sorted(missing_nodes)}")
        if missing_edges:
            errors.append(f"{panel['title']}: missing edge fields {sorted(missing_edges)}")
        arcs = panel.get("options", {}).get("nodes", {}).get("arcs", [])
        if [(arc.get("field"), arc.get("color")) for arc in arcs] != [
            ("arc__healthy", "#73BF69"),
            ("arc__degraded", "#FF9830"),
            ("arc__unhealthy", "#F2495C"),
            ("arc__unknown", "#8E8E8E"),
        ]:
            errors.append(f"{panel['title']}: arc fields or fixed colors differ")
        if "tolower" not in node_query:
            errors.append(f"{panel['title']}: node IDs are not normalized to lower case")
        for phrase in ("nodeRadius", "highlighted", "detail__state", "detail__impact", "detail__resourceId"):
            if phrase not in node_query:
                errors.append(f"{panel['title']}: node contract missing {phrase}")
        for phrase in ("thickness", "highlighted", "strokeDasharray", "detail__impact"):
            if phrase not in edge_query:
                errors.append(f"{panel['title']}: edge contract missing {phrase}")
        if panel.get("id") == 14 and (
            "| union (" not in node_query
            or "id = tolower(classification)" not in node_query
            or "target = tolower(classification)" not in edge_query
        ):
            errors.append(f"{panel['title']}: classification edges do not target emitted group nodes")
        if not panel.get("fieldConfig", {}).get("defaults", {}).get("links"):
            errors.append(f"{panel['title']}: data link missing")
    return errors


def _transition_proof_query() -> str:
    return "\n".join(
        (
            "let rules = datatable(proof:string, raw:real, has_sample:bool, no_data_healthy:bool, "
            "expected_rank:int)",
            "[",
            '"healthy", 0.0, true, false, 1,',
            '"degraded", 1.0, true, false, 2,',
            '"unhealthy", 3.0, true, false, 3,',
            '"unknown", real(null), false, false, 0,',
            '"count_no_data", real(null), false, true, 1',
            "]",
            "| extend actual_rank = toint(iff(not(has_sample), iff(no_data_healthy, 1, 0),",
            "case(raw > 2, 3, raw > 0, 2, 1)))",
            "| project proof, actual_rank, expected_rank;",
            "let impacts = datatable(proof:string, child_rank:int, impact:string, expected_rank:int)",
            "[",
            '"limited_unhealthy", 3, "Limited", 2,',
            '"limited_degraded", 2, "Limited", 1,',
            '"suppressed", 3, "Suppressed", 0',
            "]",
            '| extend actual_rank = toint(case(impact == "Limited", '
            'case(child_rank == 3, 2, child_rank == 2, 1, child_rank), '
            'impact == "Suppressed", 0, child_rank))',
            "| project proof, actual_rank, expected_rank;",
            "let rollups = datatable(proof:string, own_rank:int, child_rank:int, expected_rank:int)",
            "[",
            '"healthy_parent_unknown_child", 1, 0, 1',
            "]",
            "| extend actual_rank = toint(max_of(own_rank, child_rank))",
            "| project proof, actual_rank, expected_rank;",
            "union rules, impacts, rollups",
            "| extend passed = actual_rank == expected_rank, expected_state = case(expected_rank == 3, 'Unhealthy',",
            "expected_rank == 2, 'Degraded', expected_rank == 1, 'Healthy', 'Unknown')",
            "| project proof, actual_rank, expected_rank, expected_state, passed",
            "| order by proof asc",
        )
    )


def _live_frame_errors(
    panel: dict[str, Any],
    rows: dict[str, list[dict[str, Any]]],
) -> list[str]:
    nodes = rows.get(NODE_TARGET, [])
    edges = rows.get(EDGE_TARGET, [])
    errors = []
    for row in nodes:
        missing = set(NODE_COLUMNS) - set(row)
        if missing:
            errors.append(f"{panel['title']} Nodes row missing {sorted(missing)}")
        arc_sum = sum(float(row.get(field, 0) or 0) for field in NODE_COLUMNS if field.startswith("arc__"))
        if abs(arc_sum - 1.0) > 1e-9:
            errors.append(f"{panel['title']} node {row.get('id')} arc sum is {arc_sum}")
        if str(row.get("id", "")) != str(row.get("id", "")).lower():
            errors.append(f"{panel['title']} node id is not lower case: {row.get('id')}")
    node_ids = {str(row.get("id")) for row in nodes}
    for row in edges:
        missing = set(EDGE_COLUMNS) - set(row)
        if missing:
            errors.append(f"{panel['title']} Edges row missing {sorted(missing)}")
        for endpoint in ("source", "target"):
            if str(row.get(endpoint)) not in node_ids:
                errors.append(
                    f"{panel['title']} edge {row.get('id')} has dangling {endpoint} {row.get(endpoint)}"
                )
    return errors


def validate_dashboard(dashboard: dict[str, Any]) -> dict[str, object]:
    errors = validate_node_graph_contracts(dashboard)
    panels = dashboard.get("panels", [])
    audit = next((panel for panel in panels if panel.get("id") == 90), None)
    rows = audit_rows(MODEL)
    generated_audit_count = audit.get("custom", {}).get("auditRowCount", 0) if audit else 0
    if generated_audit_count != AUDIT_ROW_COUNT:
        errors.append(f"expected {AUDIT_ROW_COUNT} audit rows, found {generated_audit_count}")
    if sum(row.bindings for row in rows) != 47:
        errors.append("audit rows do not reconcile 47 bindings")
    foundry = {row.signal for row in rows if row.entity == "foundry-account"}
    if not {"client-errors", "server-errors", "resource-health"} <= foundry:
        errors.append("Foundry Resource Health and both error metrics are incomplete")
    references = json.dumps(dashboard)
    missing_tokens = set(TOKENS) - set(TOKEN_PATTERN.findall(references))
    if missing_tokens:
        errors.append(f"unused token placeholders: {sorted(missing_tokens)}")
    grains = re.findall(r"TimeGenerated > \$__timeTo\(\) - (1m|5m|15m)", references)
    if set(grains) != {"1m", "5m", "15m"}:
        errors.append(f"generated KQL grains differ: {sorted(set(grains))}")
    return {
        "errors": errors,
        "proofs": prove_evaluation_algebra(),
        "audit_rows": len(rows),
        "signal_bindings": sum(row.bindings for row in rows),
        "node_panels": len([panel for panel in panels if panel.get("type") == "nodeGraph"]),
    }


def _run(command: list[str]) -> str:
    result = subprocess.run(command, cwd=ROOT, capture_output=True, text=True)
    if result.returncode:
        raise RuntimeError(f"{' '.join(command[:4])} failed: {result.stderr.strip()}")
    return result.stdout


def _run_json(command: list[str]) -> object:
    return json.loads(_run(command))


def _az_json(*arguments: str) -> object:
    return _run_json(["az", *arguments, "-o", "json"])


def _paged_entities(base_url: str) -> list[dict[str, Any]]:
    found = []
    next_url: str | None = f"{base_url}?api-version={HEALTH_MODEL_API}"
    while next_url:
        page = _az_json("rest", "--method", "get", "--url", next_url)
        found.extend(page.get("value", ()))
        next_url = page.get("nextLink")
    return found


def _resource_id(resource_group: str, name: str, resource_type: str, *, subscription: str) -> str:
    resources = _az_json(
        "resource",
        "list",
        "--subscription",
        subscription,
        "--resource-group",
        resource_group,
        "--resource-type",
        resource_type,
        "--query",
        f"[?name=='{name}']",
    )
    if len(resources) != 1:
        raise RuntimeError(f"expected one {resource_type} named {name}, found {len(resources)}")
    return resources[0]["id"]


def _resource_ids_from_entities(entities: list[dict[str, Any]]) -> dict[str, str]:
    authored = {entity["name"]: entity for entity in entities if entity.get("properties", {}).get("discoveredBy") is None}
    groups = {
        "web_resource": authored["container-app"]["properties"]["signalGroups"]["azureResource"]["azureResourceId"],
        "mcp_resource": authored["mcp-server"]["properties"]["signalGroups"]["azureResource"]["azureResourceId"],
        "foundry_project_resource": authored["hosted-agent"]["properties"]["signalGroups"]["azureResource"][
            "azureResourceId"
        ],
        "foundry_account_resource": authored["foundry-account"]["properties"]["signalGroups"]["azureResource"][
            "azureResourceId"
        ],
        "storage_resource": authored["session-storage"]["properties"]["signalGroups"]["azureResource"][
            "azureResourceId"
        ],
    }
    app_queries = [
        signal["queryText"]
        for entity in authored.values()
        for signal in entity.get("properties", {}).get("signalGroups", {}).get("azureLogAnalytics", {}).get("signals", ())
    ]
    role_match = next((re.search(r'AppRoleName == "([^"]+)"', query) for query in app_queries if "AppRoleName" in query), None)
    if not role_match:
        raise RuntimeError("could not resolve the application role from live health model queries")
    groups["app_role"] = role_match.group(1)
    groups["availability_name"] = next(
        re.search(r'Name == "([^"]+)"', signal["queryText"]).group(1)
        for signal in authored["container-app"]["properties"]["signalGroups"]["azureLogAnalytics"]["signals"]
    )
    groups["mcp_availability_name"] = next(
        re.search(r'Name == "([^"]+)"', signal["queryText"]).group(1)
        for signal in authored["mcp-server"]["properties"]["signalGroups"]["azureLogAnalytics"]["signals"]
    )
    return groups


def classify_metric_routing(samples: dict[str, int]) -> str:
    routed = [samples.get(route, 0) > 0 for route in ("web", "mcp", "foundry")]
    if all(routed):
        return "post-routing"
    if not any(routed):
        return "pre-routing"
    return "partial-routing"


def _metric_routing(workspace: str, values: dict[str, str], as_of: dt.datetime) -> dict[str, object]:
    end = as_of.strftime("%Y-%m-%dT%H:%M:%SZ")
    ids = {
        "web": values["web_resource"],
        "mcp": values["mcp_resource"],
        "foundry": values["foundry_account_resource"],
        "storage": values["storage_resource"],
    }
    query = (
        f"let endTime = datetime({end});\n"
        "AzureMetrics\n"
        "| where TimeGenerated > endTime - 1h and TimeGenerated <= endTime\n"
        "| extend ResourceId = tolower(ResourceId)\n"
        f"| extend Route = case("
        + ", ".join(
            f'ResourceId startswith {json.dumps(resource_id.lower())}, "{name}"' for name, resource_id in ids.items()
        )
        + ', "")\n'
        "| where isnotempty(Route)\n"
        "| summarize samples = count(), latest = max(TimeGenerated) by Route;"
    )
    rows = _run_json(
        [
            "az",
            "monitor",
            "log-analytics",
            "query",
            "--workspace",
            workspace,
            "--analytics-query",
            query,
            "--timespan",
            "PT2H",
            "-o",
            "json",
        ]
    )
    observed = {row["Route"]: int(row["samples"]) for row in rows}
    samples = {name: observed.get(name, 0) for name in ids}
    return {
        "mode": classify_metric_routing(samples),
        "samples": samples,
        "requires_diagnostic_module": {
            name: name in ("web", "mcp", "foundry") and observed.get(name, 0) == 0 for name in ids
        },
    }


def _expand_query(query: str, values: dict[str, str], as_of: dt.datetime) -> str:
    for _ in range(len(values) + 1):
        expanded = query
        for name in sorted(values, key=len, reverse=True):
            expanded = re.sub(
                rf"(?<![A-Za-z0-9_])\${re.escape(name)}\b",
                lambda _: values[name],
                expanded,
            )
        if expanded == query:
            break
        query = expanded
    query = query.replace("$__timeTo()", as_of.strftime("datetime(%Y-%m-%dT%H:%M:%SZ)"))
    return query


def _query_workspace(workspace: str, query: str) -> list[dict[str, Any]]:
    rows = _run_json(
        [
            "az",
            "monitor",
            "log-analytics",
            "query",
            "--workspace",
            workspace,
            "--analytics-query",
            query,
            "--timespan",
            "PT31D",
            "-o",
            "json",
        ]
    )
    return rows


def _query_resource_graph(subscription: str, query: str) -> list[dict[str, Any]]:
    payload = _az_json("graph", "query", "-q", query, "--subscriptions", subscription)
    return payload["data"]


def run_live_checks(
    dashboard: dict[str, Any],
    *,
    subscription: str,
    resource_group: str,
    workspace_name: str,
    health_model_name: str,
    as_of: dt.datetime,
) -> dict[str, object]:
    workspace_id = _resource_id(
        resource_group,
        workspace_name,
        "Microsoft.OperationalInsights/workspaces",
        subscription=subscription,
    )
    workspace = _az_json(
        "monitor",
        "log-analytics",
        "workspace",
        "show",
        "--resource-group",
        resource_group,
        "--workspace-name",
        workspace_name,
        "--subscription",
        subscription,
    )["customerId"]
    model_id = (
        f"/subscriptions/{subscription}/resourceGroups/{resource_group}/providers/"
        f"Microsoft.CloudHealth/healthmodels/{health_model_name}"
    )
    entities = _paged_entities(f"{model_id}/entities")
    relationships = _paged_entities(f"{model_id}/relationships")
    authored_relationships = [
        relationship
        for relationship in relationships
        if relationship.get("properties", {}).get("discoveredBy") is None
    ]
    values = _resource_ids_from_entities(entities)
    app_insights = _az_json(
        "resource",
        "list",
        "--resource-group",
        resource_group,
        "--resource-type",
        "Microsoft.Insights/components",
        "--subscription",
        subscription,
    )
    if len(app_insights) != 1:
        raise RuntimeError(f"expected one Application Insights resource, found {len(app_insights)}")
    values.update(
        {
            "sub": subscription,
            "rg": resource_group,
            "workspace_resource": workspace_id,
            "ai_resource": app_insights[0]["id"],
            "hm_id": model_id,
            "hm_name": health_model_name,
            "flow": "All",
        }
    )
    model_fragment = next(
        variable["query"]
        for variable in dashboard.get("templating", {}).get("list", [])
        if variable.get("name") == "model_evaluation"
    )
    values["model_evaluation"] = model_fragment
    routing = _metric_routing(workspace, values, as_of)
    graph_results = []
    graph_panels = [panel for panel in dashboard["panels"] if panel.get("type") == "nodeGraph"]
    graph_frames: dict[str, dict[str, list[dict[str, Any]]]] = {}
    graph_one_rows = []
    graph_one_edges = []
    for panel in graph_panels:
        for target in panel["targets"]:
            query = target.get("azureLogAnalytics", target.get("azureResourceGraph", {})).get("query", "")
            expanded = _expand_query(query, values, as_of)
            if "azureResourceGraph" in target:
                rows = _query_resource_graph(subscription, expanded)
            else:
                rows = _query_workspace(workspace, expanded)
            graph_results.append(
                {
                    "panel": panel["title"],
                    "refId": target["refId"],
                    "rows": len(rows),
                }
            )
            graph_frames.setdefault(panel["title"], {})[target["refId"]] = rows
            if panel.get("id") == 10 and target["refId"] == NODE_TARGET:
                graph_one_rows = rows
            if panel.get("id") == 10 and target["refId"] == EDGE_TARGET:
                graph_one_edges = rows
    audit_panel = next(panel for panel in dashboard["panels"] if panel.get("id") == 90)
    audit_target = audit_panel["targets"][0]
    audit_query = audit_target["azureLogAnalytics"]["query"]
    audit_results = _query_workspace(workspace, _expand_query(audit_query, values, as_of))
    live = {
        entity["name"]: entity.get("properties", {}).get("healthState", "Unknown")
        for entity in entities
        if entity.get("properties", {}).get("discoveredBy") is None
    }
    generated = {row["id"]: row["detail__state"] for row in graph_one_rows}
    mismatches = [
        {
            "entity": entity,
            "live": state,
            "generated": generated.get(entity),
        }
        for entity, state in live.items()
        if generated.get(entity) != state
    ]
    failures = []
    for panel in graph_panels:
        failures.extend(_live_frame_errors(panel, graph_frames.get(panel["title"], {})))
    if len(audit_results) != AUDIT_ROW_COUNT:
        failures.append(f"audit query returned {len(audit_results)} rows, expected {AUDIT_ROW_COUNT}")
    missing_audit_columns = (
        {"entity", "signal", "observed_value", "health_state", "grain", "degraded_rule", "unhealthy_rule"}
        - set(audit_results[0] if audit_results else ())
    )
    if missing_audit_columns:
        failures.append(f"audit rows missing columns: {sorted(missing_audit_columns)}")
    if len(graph_one_rows) != 27:
        failures.append(f"Graph 1 returned {len(graph_one_rows)} nodes, expected 27")
    if len(graph_one_edges) != 26:
        failures.append(f"Graph 1 returned {len(graph_one_edges)} edges, expected 26")
    if set(generated) != set(live):
        failures.append("Graph 1 IDs differ from the authored live entity set")
    if routing["mode"] == "post-routing" and mismatches:
        failures.append(f"post-routing state mismatches: {mismatches}")
    if len(authored_relationships) != 26:
        failures.append(f"live authored relationship count differs: {len(authored_relationships)}")
    expected_topology = {
        (
            str(relationship.get("name", "")).lower(),
            str(relationship.get("properties", {}).get("parentEntityName", "")).lower(),
            str(relationship.get("properties", {}).get("childEntityName", "")).lower(),
        )
        for relationship in authored_relationships
    }
    generated_topology = {
        (
            str(edge.get("id", "")).lower(),
            str(edge.get("source", "")).lower(),
            str(edge.get("target", "")).lower(),
        )
        for edge in graph_one_edges
    }
    if generated_topology != expected_topology:
        failures.append("Graph 1 topology differs from the authored live relationships")
    transition_rows = _query_workspace(workspace, _transition_proof_query())
    failed_transitions = [
        row
        for row in transition_rows
        if str(row.get("passed")).lower() != "true"
    ]
    if len(transition_rows) != 9:
        failures.append(f"transition proof returned {len(transition_rows)} rows, expected 9")
    if failed_transitions:
        failures.append(f"KQL transition proofs failed: {failed_transitions}")
    return {
        "as_of": as_of.isoformat(),
        "routing": routing,
        "graph_queries": graph_results,
        "audit_rows": len(audit_results),
        "audit_state_counts": {
            state: sum(row.get("health_state") == state for row in audit_results)
            for state in ("Healthy", "Degraded", "Unhealthy", "Unknown")
        },
        "live_authored_entities": len(live),
        "live_relationships": len(authored_relationships),
        "discovered_relationships": len(relationships) - len(authored_relationships),
        "transition_proofs": transition_rows,
        "mismatches": mismatches,
        "failures": failures,
    }


def _parse_as_of(value: str | None) -> dt.datetime:
    if not value:
        return dt.datetime.now(dt.UTC).replace(microsecond=0)
    parsed = dt.datetime.fromisoformat(value.replace("Z", "+00:00"))
    if parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=dt.UTC)
    return parsed.astimezone(dt.UTC).replace(microsecond=0)


def main() -> int:
    parser = argparse.ArgumentParser(description="Verify the generated Grafana CORE health-model dashboard.")
    parser.add_argument("--dashboard", type=Path, default=DASHBOARD_PATH)
    parser.add_argument("--live", action="store_true", help="run read-only Azure Resource Manager, ARG and Logs checks")
    parser.add_argument("--subscription")
    parser.add_argument("--resource-group")
    parser.add_argument("--workspace")
    parser.add_argument("--health-model")
    parser.add_argument("--as-of", help="ISO-8601 UTC end time for live checks")
    args = parser.parse_args()
    dashboard_path = args.dashboard.resolve()
    dashboard = json.loads(dashboard_path.read_text(encoding="utf-8"))
    local = validate_dashboard(dashboard)
    if local["errors"]:
        print(json.dumps(local, indent=2, sort_keys=True))
        return 1
    if not args.live:
        print(json.dumps(local, indent=2, sort_keys=True))
        return 0
    required = ("subscription", "resource_group", "workspace", "health_model")
    missing = [name for name in required if not getattr(args, name)]
    if missing:
        parser.error("--live requires: " + ", ".join(f"--{name.replace('_', '-')}" for name in missing))
    live = run_live_checks(
        dashboard,
        subscription=args.subscription,
        resource_group=args.resource_group,
        workspace_name=args.workspace,
        health_model_name=args.health_model,
        as_of=_parse_as_of(args.as_of),
    )
    result = {**local, "live": live}
    print(json.dumps(result, indent=2, sort_keys=True))
    return 1 if live["failures"] else 0


if __name__ == "__main__":
    raise SystemExit(main())
