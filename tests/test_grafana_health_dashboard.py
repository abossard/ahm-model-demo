import datetime as dt
import json
import re
import subprocess
import sys
import unittest
from pathlib import Path
from unittest import mock

sys.dont_write_bytecode = True

from scripts.build_grafana_health_dashboard import (
    APP_ROOT,
    AUDIT_ROW_COUNT,
    DASHBOARD_PATH,
    DATASOURCE_TYPE,
    DATASOURCE_UID,
    Entity,
    EDGE_TARGET,
    HealthModel,
    MODEL,
    NODE_TARGET,
    SignalBinding,
    STATE_RANK,
    TOKENS,
    TOKEN_PATTERN,
    audit_rows,
    build_dashboard,
)
from scripts import verify_grafana_health_model as verifier
from scripts.verify_grafana_health_model import (
    classify_metric_routing,
    evaluate_rollup,
    evaluate_rule,
    node_arc_fields,
    prove_evaluation_algebra,
    transform_impact,
    validate_dashboard,
    worst_of,
)
from tests import test_infra


ROOT = Path(__file__).parents[1]
BICEP_DIAGNOSTIC = re.compile(r"\) : (?:Warning|Error) [\w-]+:")
SENSITIVE = re.compile(
    r"ME-" r"MngEnv\w*|" r"@microsoft" r"\.com|/subscriptions/[0-9a-f-]{36}",
    re.IGNORECASE,
)
NEW_FILES = (
    ROOT / "infra" / "dashboards" / "core-health-model.grafana.json",
    ROOT / "infra" / "modules" / "grafana-health-dashboard.bicep",
    ROOT / "infra" / "modules" / "log-analytics-metrics-diagnostics.bicep",
    ROOT / "scripts" / "build_grafana_health_dashboard.py",
    ROOT / "scripts" / "verify_grafana_health_model.py",
    ROOT / "tests" / "test_grafana_health_dashboard.py",
    ROOT / "docs" / "grafana-health-model-verification.md",
)


def compiled_bicep(path: Path):
    result = subprocess.run(
        ["az", "bicep", "build", "--file", str(path), "--stdout"],
        cwd=ROOT,
        capture_output=True,
        text=True,
        check=True,
    )
    return json.loads(result.stdout), result.stderr


class GrafanaHealthDashboardGenerationTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.dashboard = build_dashboard(MODEL)
        cls.panels = cls.dashboard["panels"]

    def test_C1_builds_one_dashboard_with_complete_topology_and_signals(self):
        graphs = [panel for panel in self.panels if panel["type"] == "nodeGraph"]
        audit = next(panel for panel in self.panels if panel["id"] == 90)

        for name, actual, expected in (
            ("graphs", len(graphs), 5),
            ("entities", len(MODEL.entities), 27),
            ("relationships", len(MODEL.relationships), 26),
            ("bindings", len(MODEL.bindings), 47),
            ("audit rows", len(audit_rows(MODEL)), 39),
        ):
            with self.subTest(contract=name):
                self.assertEqual(actual, expected)
        self.assertTrue(any(panel["type"] == "text" for panel in self.panels))
        self.assertGreaterEqual(len([panel for panel in self.panels if panel["type"] == "stat"]), 3)
        self.assertEqual(
            [graph["title"].split(".", 1)[0] for graph in graphs],
            ["1", "2", "3", "4", "5"],
        )

    def test_C1_generated_dashboard_is_fresh_and_canonical(self):
        generated = DASHBOARD_PATH.read_text(encoding="utf-8")

        self.assertTrue(generated.endswith("\n"))
        self.assertLess(len(generated.encode("utf-8")), 110_000)
        self.assertEqual(json.loads(generated), self.dashboard)
        check = subprocess.run(
            [str(ROOT / ".venv-health-ui" / "bin" / "python"), "scripts/build_grafana_health_dashboard.py", "--check"],
            cwd=ROOT,
            capture_output=True,
            text=True,
        )
        self.assertEqual(check.returncode, 0, check.stderr)
        self.assertIn("fresh:", check.stdout)

    def test_C2_rules_rollup_and_typed_no_data_match_AHM(self):
        proof = prove_evaluation_algebra()
        cases = (
            ("ranks", proof["ranks"], STATE_RANK),
            ("unhealthy first", proof["unhealthy_first"], "Unhealthy"),
            ("degraded", proof["degraded"], "Degraded"),
            ("healthy", proof["healthy"], "Healthy"),
            ("unknown", proof["unknown"], "Unknown"),
            ("count no data", proof["count_no_data"], "Healthy"),
            ("worst of", proof["worst_of"], "Degraded"),
            ("baseline", proof["bottom_up"]["baseline"], "Healthy"),
            ("unhealthy web", proof["bottom_up"]["unhealthy_web"], "Unhealthy"),
            ("limited root", proof["limited"]["root"], "Degraded"),
            ("suppressed root", proof["suppressed"]["root"], "Healthy"),
        )
        for name, actual, expected in cases:
            with self.subTest(proof=name):
                self.assertEqual(actual, expected)

        for state in STATE_RANK:
            with self.subTest(arc=state):
                self.assertEqual(sum(node_arc_fields(state).values()), 1.0)
        self.assertEqual(transform_impact("Unhealthy", "Limited"), "Degraded")
        self.assertEqual(transform_impact("Degraded", "Limited"), "Healthy")
        self.assertEqual(transform_impact("Unhealthy", "Suppressed"), "Unknown")
        self.assertEqual(worst_of(["Unknown", "Healthy"]), "Healthy")

    def test_C2_missing_and_explicit_none_share_signal_no_data_semantics(self):
        signals = {
            "healthy": next(binding.signal for binding in MODEL.bindings if binding.signal.no_data == "healthy"),
            "unknown": next(binding.signal for binding in MODEL.bindings if binding.signal.no_data == "unknown"),
        }
        for no_data, signal in signals.items():
            entity = Entity(
                "probe",
                "Probe",
                "system",
                "Standard",
                0,
                0,
                signals=(SignalBinding("probe", signal),),
            )
            model = HealthModel((entity,), ())
            expected = "Healthy" if no_data == "healthy" else "Unknown"
            for input_name, direct_values in (
                ("missing", {}),
                ("explicit none", {("probe", signal.name): None}),
            ):
                with self.subTest(no_data=no_data, input=input_name):
                    self.assertEqual(evaluate_rollup(model, direct_values)["probe"], expected)
                    self.assertEqual(evaluate_rule(signal, None), expected)

        metric_signals = [
            binding.signal
            for binding in MODEL.bindings
            if binding.signal.signal_kind == "AzureResourceMetric"
        ]
        self.assertTrue(metric_signals)
        for signal in metric_signals:
            with self.subTest(metric=signal.name):
                self.assertEqual(signal.no_data, "unknown")

    def test_C2_live_model_inputs_sync_topology_bindings_and_rules(self):
        entities = test_infra.app_entities()
        relationships = test_infra.app_edges()

        self.assertEqual(
            {entity.name for entity in MODEL.entities} - {APP_ROOT},
            set(entities) - {test_infra.APP_ROOT},
        )
        for relationship in MODEL.relationships:
            with self.subTest(relationship=relationship.name):
                actual = tuple(
                    test_infra.APP_ROOT if endpoint == APP_ROOT else endpoint
                    for endpoint in (relationship.parent, relationship.child)
                )
                self.assertEqual(
                    actual,
                    relationships[relationship.name],
                )
        expected_signals = test_infra.APP_SIGNALS
        actual_signals = {
            entity.name: (
                [
                    binding.signal.name
                    for binding in entity.signals
                    if binding.signal.signal_kind == "AzureResourceMetric"
                ],
                [
                    binding.signal.name
                    for binding in entity.signals
                    if binding.signal.signal_kind == "LogAnalyticsQuery"
                ],
            )
            for entity in MODEL.entities
            if entity.signals
        }
        self.assertEqual(actual_signals, expected_signals)

        compiled_entities = entities
        for entity in MODEL.entities:
            if entity.name not in expected_signals:
                continue
            definition = compiled_entities[entity.name]
            self.assertEqual(
                (
                    definition["properties"]["canvasPosition"]["x"],
                    definition["properties"]["canvasPosition"]["y"],
                ),
                (entity.x, entity.y),
            )
            for binding in entity.signals:
                compiled_signal = test_infra.signal(definition, binding.signal.name)
                with self.subTest(signal=f"{entity.name}/{binding.signal.name}"):
                    self.assertEqual(compiled_signal["timeGrain"], f"PT{binding.signal.time_grain.upper()}")
                    self.assertEqual(
                        test_infra.rule(compiled_signal, "degradedRule"),
                        None
                        if binding.signal.degraded is None
                        else (binding.signal.degraded.operator, binding.signal.degraded.threshold),
                    )
                    self.assertEqual(
                        test_infra.rule(compiled_signal, "unhealthyRule"),
                        (binding.signal.unhealthy.operator, binding.signal.unhealthy.threshold),
                    )

    def test_C3_each_node_graph_meets_the_v13_3_2_table_contract(self):
        result = validate_dashboard(self.dashboard)

        self.assertEqual(result["errors"], [])
        for panel in (panel for panel in self.panels if panel["type"] == "nodeGraph"):
            with self.subTest(panel=panel["title"]):
                self.assertEqual(
                    {target["refId"] for target in panel["targets"]},
                    {NODE_TARGET, EDGE_TARGET},
                )
                self.assertEqual(
                    [
                        (arc["field"], arc["color"])
                        for arc in panel["options"]["nodes"]["arcs"]
                    ],
                    [
                        ("arc__healthy", "#73BF69"),
                        ("arc__degraded", "#FF9830"),
                        ("arc__unhealthy", "#F2495C"),
                        ("arc__unknown", "#8E8E8E"),
                    ],
                )
                self.assertTrue(panel["fieldConfig"]["defaults"]["links"])
        for entity in MODEL.entities:
            for graph_id in (entity.name,):
                if graph_id != APP_ROOT:
                    with self.subTest(graph_id=graph_id):
                        self.assertEqual(graph_id, graph_id.lower())

    def test_C3_resource_group_edges_target_emitted_group_nodes(self):
        panel = next(panel for panel in self.panels if panel["id"] == 14)
        targets = {target["refId"]: target for target in panel["targets"]}
        nodes = targets[NODE_TARGET]["azureResourceGraph"]["query"]
        edges = targets[EDGE_TARGET]["azureResourceGraph"]["query"]

        self.assertIn("| union (", nodes)
        self.assertIn("id = tolower(classification)", nodes)
        self.assertIn("target = tolower(classification)", edges)

    def test_C3_live_render_contract_avoids_known_node_graph_failures(self):
        graphs = {panel["id"]: panel for panel in self.panels if panel["type"] == "nodeGraph"}
        model_evaluation = next(
            variable["query"]
            for variable in self.dashboard["templating"]["list"]
            if variable["name"] == "model_evaluation"
        )
        expected_colors = {
            "arc__healthy": ("Healthy", "#73BF69"),
            "arc__degraded": ("Degraded", "#FF9830"),
            "arc__unhealthy": ("Unhealthy", "#F2495C"),
            "arc__unknown": ("Unknown", "#8E8E8E"),
        }
        for panel_id, panel in graphs.items():
            with self.subTest(panel=panel_id, contract="nodes-without-icons"):
                nodes = next(target for target in panel["targets"] if target["refId"] == NODE_TARGET)
                query = nodes.get("azureLogAnalytics", nodes.get("azureResourceGraph", {}))["query"]
                self.assertNotRegex(query, r"\bicon\s*=")
            overrides = {
                override["matcher"]["options"]: override["properties"]
                for override in panel["fieldConfig"]["overrides"]
            }
            for field, (display_name, color) in expected_colors.items():
                with self.subTest(panel=panel_id, override=field):
                    self.assertIn(field, overrides)
                    properties = {item["id"]: item["value"] for item in overrides[field]}
                    self.assertEqual(properties["displayName"], display_name)
                    self.assertEqual(properties["color"], {"mode": "fixed", "fixedColor": color})

        explorer = graphs[11]
        node_query = next(
            target for target in explorer["targets"] if target["refId"] == NODE_TARGET
        )["azureLogAnalytics"]["query"]
        edge_query = next(
            target for target in explorer["targets"] if target["refId"] == EDGE_TARGET
        )["azureLogAnalytics"]["query"]
        self.assertIn("let signal_nodes", node_query)
        self.assertIn("sig-', entity_id", node_query)
        self.assertIn("signal_edge_definitions", edge_query)
        self.assertIn('"rollup"', model_evaluation)
        self.assertIn('" sigs"', model_evaluation)
        self.assertNotIn("highlighted = rank >= 2", model_evaluation)
        self.assertIn("highlighted = rank == 3", model_evaluation)

        for table in (
            "AppRequests",
            "AppDependencies",
            "AppAvailabilityResults",
            "AzureMetrics",
            "AzureActivity",
        ):
            with self.subTest(shared_scan=table):
                self.assertEqual(model_evaluation.count(table), 1)

        arg_nodes = graphs[14]["targets"][0]["azureResourceGraph"]["query"]
        arg_edges = graphs[14]["targets"][1]["azureResourceGraph"]["query"]
        for ref_id, query in ((NODE_TARGET, arg_nodes), (EDGE_TARGET, arg_edges)):
            with self.subTest(arg_target=ref_id):
                self.assertNotIn("let ", query)
                self.assertNotIn("dynamic(", query)
                self.assertFalse(query.rstrip().endswith(";"))

        for panel_id in (10, 11, 12):
            edge_target = graphs[panel_id]["targets"][1]
            dynamic_query = edge_target["azureLogAnalytics"]["query"]
            for fragment in (
                "$model_evaluation",
                "effective_rank",
                'effective_rank == 3, "#F2495C"',
                'effective_rank == 2, "#FF9830"',
                'impact == "Suppressed", "#8E8E8E"',
                'impact == "Limited", "#FF9830"',
                "effective_rank == 3, 3.0",
                "effective_rank == 2, 2.5",
                'impact == "Suppressed", 1.0, 1.5',
            ):
                with self.subTest(panel=panel_id, dynamic_edge=fragment):
                    self.assertIn(fragment, dynamic_query)

        topology_nodes = graphs[13]["targets"][0]["azureLogAnalytics"]["query"]
        topology_edges = graphs[13]["targets"][1]["azureLogAnalytics"]["query"]
        self.assertIn("strcat(tostring(calls), ' calls')", topology_nodes)
        self.assertNotIn("calls / ', tostring(failures)", topology_nodes)
        self.assertIn("highlighted = state_rank == 3", topology_nodes)
        for fragment in (
            "let caller_edges = requests",
            "let dependency_edges = dependencies",
            "let caller_dependency_edges = dependencies",
            'source = "app-insights-discovery"',
        ):
            with self.subTest(discovery_edge=fragment):
                self.assertIn(fragment, topology_edges)
        self.assertNotIn("highlighted = failures > 0", topology_edges)

        for panel_id in (10, 11, 12, 13, 14):
            with self.subTest(panel=panel_id, dash_styles=True):
                edge_query = graphs[panel_id]["targets"][1].get(
                    "azureLogAnalytics", graphs[panel_id]["targets"][1].get("azureResourceGraph", {})
                )["query"]
                if panel_id != 13 and panel_id != 14 and panel_id != 12:
                    self.assertIn('"6 4"', edge_query)
                    self.assertIn('"2 4"', edge_query)

        flow = next(
            variable for variable in self.dashboard["templating"]["list"] if variable["name"] == "flow"
        )
        self.assertEqual(flow["current"]["value"], "flow-run-agent-tasks")
        self.assertIn("Run a Task : flow-run-agent-tasks", flow["query"])
        self.assertEqual(
            {option["value"] for option in flow["options"]},
            {
                "All",
                "flow-view-health-model",
                "flow-send-health-reports",
                "flow-run-agent-tasks",
                "flow-apply-health-model-changes",
                "platform-context",
            },
        )

    def test_C3_layout_has_no_overlaps_and_audit_follows_inventory(self):
        panels = {panel["id"]: panel for panel in self.panels}
        for panel_id, x in ((1, 0), (3, 3), (4, 6), (5, 9)):
            with self.subTest(stat=panel_id):
                self.assertEqual(
                    panels[panel_id]["gridPos"],
                    {"h": 4, "w": 3, "x": x, "y": 0},
                )
                self.assertEqual(panels[panel_id]["options"]["textMode"], "value")
        self.assertEqual(panels[10]["gridPos"], {"h": 20, "w": 24, "x": 0, "y": 4})
        self.assertEqual(panels[11]["gridPos"], {"h": 20, "w": 24, "x": 0, "y": 24})
        self.assertEqual(panels[14]["gridPos"]["y"] + panels[14]["gridPos"]["h"], panels[90]["gridPos"]["y"])
        for left_id, left in panels.items():
            for right_id, right in panels.items():
                if left_id >= right_id or left["type"] == "row" or right["type"] == "row":
                    continue
                a, b = left["gridPos"], right["gridPos"]
                overlap = (
                    a["x"] < b["x"] + b["w"]
                    and b["x"] < a["x"] + a["w"]
                    and a["y"] < b["y"] + b["h"]
                    and b["y"] < a["y"] + a["h"]
                )
                with self.subTest(left=left_id, right=right_id):
                    self.assertFalse(overlap)

    def test_C4_datasource_time_grains_and_audit_reconcile_exactly(self):
        variables = self.dashboard["templating"]["list"]
        self.assertEqual(variables[0]["name"], "am_ds")
        self.assertEqual(variables[0]["query"], DATASOURCE_TYPE)
        log_queries = []
        references = []
        for panel in self.panels:
            for target in panel.get("targets", ()):
                with self.subTest(panel=panel["title"], target=target["refId"]):
                    self.assertEqual(
                        target["datasource"],
                        {"type": DATASOURCE_TYPE, "uid": DATASOURCE_UID},
                    )
                    if target["queryType"] == "Azure Log Analytics":
                        query = target["azureLogAnalytics"]["query"]
                        log_queries.append(query)
                        self.assertIn("$__timeTo()", query)
                if target["queryType"] in {"Azure Monitor", "Azure Log Analytics", "Azure Resource Graph"}:
                    references.append(target["datasource"]["uid"])
        self.assertTrue(all(reference == DATASOURCE_UID for reference in references))
        shared_queries = [
            variable["query"]
            for variable in variables
            if variable.get("type") == "constant" and isinstance(variable.get("query"), str)
        ]
        all_queries = "\n".join(log_queries + shared_queries)
        self.assertEqual(
            set(re.findall(r"TimeGenerated > \$__timeTo\(\) - (1m|5m|15m)", all_queries)),
            {"1m", "5m", "15m"},
        )
        rows = audit_rows(MODEL)
        self.assertEqual((len(rows), sum(row.bindings for row in rows)), (AUDIT_ROW_COUNT, 47))
        self.assertEqual(
            {row.signal for row in rows if row.entity == "foundry-account"},
            {"client-errors", "resource-health", "server-errors"},
        )
        for binding in MODEL.bindings:
            with self.subTest(grain=f"{binding.entity}/{binding.signal.name}"):
                self.assertIn(binding.signal.time_grain, {"1m", "5m", "15m"})

        model_evaluation = next(
            variable["query"]
            for variable in variables
            if variable["name"] == "model_evaluation"
        )
        source_ctes = (
            ("AppRequests", "qr"),
            ("AppDependencies", "qd"),
            ("AppAvailabilityResults", "qa"),
            ("AzureMetrics", "qm"),
            ("AzureActivity", "qh"),
        )
        grains_by_table: dict[str, list[int]] = {table: [] for table, _ in source_ctes}
        for binding in MODEL.bindings:
            if binding.signal.signal_kind == "AzureResourceMetric":
                source_table = "AzureMetrics"
            else:
                source_table = next(
                    table
                    for table, _ in source_ctes
                    if (binding.signal.query or "").startswith(table)
                )
            grains_by_table[source_table].append(
                int(binding.signal.time_grain.removesuffix("m"))
            )
        grains_by_table["AzureActivity"].append(5)
        for table, cte in source_ctes:
            with self.subTest(source_table=table, cte=cte):
                required_minutes = max(grains_by_table[table])
                window = re.search(
                    rf"let {cte} = materialize\({table} .*?\$__timeTo\(\) - (\d+)m",
                    model_evaluation,
                )
                self.assertIsNotNone(window, model_evaluation)
                self.assertGreaterEqual(int(window.group(1)), required_minutes)

    def test_C5_standalone_Bicep_modules_compile_without_diagnostics(self):
        diagnostics_path = ROOT / "infra" / "modules" / "log-analytics-metrics-diagnostics.bicep"
        dashboard_path = ROOT / "infra" / "modules" / "grafana-health-dashboard.bicep"

        diagnostics, diagnostics_stderr = compiled_bicep(diagnostics_path)
        dashboard, dashboard_stderr = compiled_bicep(dashboard_path)
        for path, stderr in (
            (diagnostics_path, diagnostics_stderr),
            (dashboard_path, dashboard_stderr),
        ):
            with self.subTest(module=path.name):
                self.assertEqual(BICEP_DIAGNOSTIC.findall(stderr), [], stderr)

        scopes = {
            resource["scope"]
            for resource in diagnostics["resources"]
            if resource["type"] == "Microsoft.Insights/diagnosticSettings"
        }
        self.assertEqual(
            scopes,
            {
                "[resourceId('Microsoft.App/containerApps', parameters('webContainerAppName'))]",
                "[resourceId('Microsoft.App/containerApps', parameters('mcpContainerAppName'))]",
                "[resourceId('Microsoft.CognitiveServices/accounts', parameters('foundryAccountName'))]",
            },
        )
        self.assertNotIn("Microsoft.Storage", json.dumps(diagnostics))
        self.assertEqual(
            {resource["name"] for resource in diagnostics["resources"] if resource["type"].endswith("diagnosticSettings")},
            {"health-dashboard-metrics"},
        )
        self.assertEqual(
            [(resource["type"], resource["apiVersion"]) for resource in dashboard["resources"]],
            [
                ("Microsoft.Dashboard/dashboards", "2025-09-01-preview"),
                ("Microsoft.Dashboard/dashboards/dashboardDefinitions", "2025-09-01-preview"),
            ],
        )
        self.assertIn("GrafanaDashboardTags", json.dumps(dashboard["resources"][0]["tags"]))
        self.assertIn("health-model,node-graph,core", json.dumps(dashboard["resources"][0]["tags"]))
        module = dashboard_path.read_text(encoding="utf-8")
        replacements = set(re.findall(r"replace\([^,]+, '(__[A-Z0-9_]+__)',", module))
        self.assertEqual(replacements, set(TOKENS.values()))

    def test_C5_main_wiring_and_postup_output_are_additive(self):
        main = (ROOT / "infra" / "main.bicep").read_text(encoding="utf-8")
        postup = (ROOT / "scripts" / "hooks" / "postup.sh").read_text(encoding="utf-8")
        for contract in (
            "module logAnalyticsMetricsDiagnostics 'modules/log-analytics-metrics-diagnostics.bicep'",
            "module grafanaHealthDashboard 'modules/grafana-health-dashboard.bicep'",
            "output GRAFANA_DASHBOARD_NAME",
            "output GRAFANA_DASHBOARD_ID",
        ):
            with self.subTest(contract=contract):
                self.assertIn(contract, main)
        self.assertIn('if [[ -n "${GRAFANA_DASHBOARD_ID:-}" ]]', postup)
        self.assertIn("https://portal.azure.com/#resource", postup)

    def test_C6_audit_table_joins_live_values_and_state(self):
        audit = next(panel for panel in self.panels if panel["id"] == 90)
        target = audit["targets"][0]
        query = target["azureLogAnalytics"]["query"]
        self.assertIn("$model_evaluation", query)
        self.assertIn("audit_bindings", query)
        self.assertIn("observed_value", query)
        self.assertIn("health_state", query)
        self.assertIn("join kind=leftouter live_values on row", query)
        state_override = next(
            override
            for override in audit["fieldConfig"]["overrides"]
            if override["matcher"]["options"] == "health_state"
        )
        self.assertIn("mappings", {item["id"] for item in state_override["properties"]})

    def test_C6_verifier_has_pure_proofs_and_routes_pre_post_metrics(self):
        result = validate_dashboard(self.dashboard)
        self.assertEqual(result["errors"], [])
        self.assertEqual(result["signal_bindings"], 47)
        for samples, expected in (
            ({"web": 0, "mcp": 0, "foundry": 0}, "pre-routing"),
            ({"web": 1, "mcp": 0, "foundry": 1}, "partial-routing"),
            ({"web": 1, "mcp": 1, "foundry": 1}, "post-routing"),
        ):
            with self.subTest(expected=expected):
                self.assertEqual(classify_metric_routing(samples), expected)
        verify = subprocess.run(
            [str(ROOT / ".venv-health-ui" / "bin" / "python"), "scripts/verify_grafana_health_model.py"],
            cwd=ROOT,
            capture_output=True,
            text=True,
        )
        self.assertEqual(verify.returncode, 0, verify.stderr)
        self.assertEqual(json.loads(verify.stdout)["errors"], [])

    def test_C6_live_query_expansion_resolves_variables_from_shared_fragment(self):
        variables = self.dashboard["templating"]["list"]
        model_evaluation = next(variable["query"] for variable in variables if variable["name"] == "model_evaluation")
        values = {
            variable["name"]: f"value-{variable['name']}"
            for variable in variables
            if variable["name"] not in {"am_ds", "flow"}
        }
        values["model_evaluation"] = model_evaluation
        panel = next(panel for panel in self.panels if panel["id"] == 10)
        nodes = next(target for target in panel["targets"] if target["refId"] == NODE_TARGET)

        expanded = verifier._expand_query(
            nodes["azureLogAnalytics"]["query"],
            values,
            dt.datetime(2026, 12, 1, tzinfo=dt.UTC),
        )

        for nested in (
            "availability_name",
            "mcp_availability_name",
            "foundry_project_resource",
            "foundry_account_resource",
            "storage_resource",
        ):
            with self.subTest(variable=nested):
                self.assertNotIn(f"${nested}", expanded)
                self.assertIn(values[nested], expanded)

    def test_C6_live_topology_rejects_same_count_wrong_edges(self):
        model_name = "hm-target"
        runtime_name = lambda name: model_name if name == APP_ROOT else name
        entities = [
            {"name": runtime_name(entity.name), "properties": {"healthState": "Healthy"}}
            for entity in MODEL.entities
        ]
        relationships = [
            {
                "name": relationship.name,
                "properties": {
                    "parentEntityName": runtime_name(relationship.parent),
                    "childEntityName": runtime_name(relationship.child),
                },
            }
            for relationship in MODEL.relationships
        ]
        graph_one_nodes = [{"id": entity["name"], "detail__state": "Healthy"} for entity in entities]
        graph_one_edges = [
            {"id": f"edge-{index}", "source": "ghost", "target": "ghost"}
            for index in range(len(relationships))
        ]

        resource_ids = {
            "web_resource": "/subscriptions/sub/resourceGroups/rg/providers/Microsoft.App/containerApps/web",
            "mcp_resource": "/subscriptions/sub/resourceGroups/rg/providers/Microsoft.App/containerApps/mcp",
            "foundry_project_resource": "/subscriptions/sub/resourceGroups/rg/providers/Microsoft.CognitiveServices/accounts/foundry/projects/project",
            "foundry_account_resource": "/subscriptions/sub/resourceGroups/rg/providers/Microsoft.CognitiveServices/accounts/foundry",
            "storage_resource": "/subscriptions/sub/resourceGroups/rg/providers/Microsoft.Storage/storageAccounts/storage",
            "app_role": "web",
            "availability_name": "web-availability",
            "mcp_availability_name": "mcp-availability",
        }
        with (
            mock.patch.object(verifier, "_resource_id", return_value="/workspace/resource"),
            mock.patch.object(
                verifier,
                "_az_json",
                side_effect=[
                    {"customerId": "workspace-customer-id"},
                    [{"id": "/application-insights/resource"}],
                ],
            ),
            mock.patch.object(verifier, "_paged_entities", side_effect=[entities, relationships]),
            mock.patch.object(verifier, "_resource_ids_from_entities", return_value=resource_ids),
            mock.patch.object(
                verifier,
                "_metric_routing",
                return_value={
                    "mode": "pre-routing",
                    "samples": {"web": 0, "mcp": 0, "foundry": 0, "storage": 0},
                },
            ),
            mock.patch.object(
                verifier,
                "_query_workspace",
                side_effect=[
                    graph_one_nodes,
                    graph_one_edges,
                    [],
                    [],
                    [],
                    [],
                    [],
                    [],
                    [],
                    [
                        {
                            "proof": "probe",
                            "actual_rank": "1",
                            "expected_rank": "1",
                            "expected_state": "Healthy",
                            "passed": "True",
                        }
                    ],
                ],
            ),
            mock.patch.object(verifier, "_query_resource_graph", return_value=[]),
        ):
            result = verifier.run_live_checks(
                self.dashboard,
                subscription="sub-target",
                resource_group="rg-target",
                workspace_name="law-target",
                health_model_name=model_name,
                as_of=dt.datetime(2026, 12, 1, tzinfo=dt.UTC),
            )

        self.assertTrue(any("topology" in failure.lower() for failure in result["failures"]), result["failures"])

    def test_C6_resource_lookups_use_requested_subscription(self):
        with mock.patch.object(verifier, "_az_json", return_value=[{"id": "/workspace/resource"}]) as az_json:
            verifier._resource_id(
                "rg-target",
                "law-target",
                "Microsoft.OperationalInsights/workspaces",
                subscription="sub-target",
            )
        command = az_json.call_args.args
        index = command.index("--subscription")
        self.assertEqual(command[index + 1], "sub-target")

        with (
            mock.patch.object(verifier, "_resource_id", return_value="/workspace/resource") as resource_id,
            mock.patch.object(
                verifier,
                "_az_json",
                side_effect=[
                    {"customerId": "workspace-customer-id"},
                    [{"id": "/application-insights/resource"}],
                ],
            ) as az_json,
            mock.patch.object(verifier, "_paged_entities", side_effect=[[], []]),
            mock.patch.object(
                verifier,
                "_resource_ids_from_entities",
                return_value={
                    "web_resource": "web",
                    "mcp_resource": "mcp",
                    "foundry_project_resource": "project",
                    "foundry_account_resource": "foundry",
                    "storage_resource": "storage",
                    "app_role": "web",
                    "availability_name": "web-availability",
                    "mcp_availability_name": "mcp-availability",
                },
            ),
            mock.patch.object(
                verifier,
                "_metric_routing",
                return_value={"mode": "pre-routing", "samples": {}},
            ),
            mock.patch.object(verifier, "_query_workspace", return_value=[]),
            mock.patch.object(verifier, "_query_resource_graph", return_value=[]),
        ):
            verifier.run_live_checks(
                self.dashboard,
                subscription="sub-target",
                resource_group="rg-target",
                workspace_name="law-target",
                health_model_name="hm-target",
                as_of=dt.datetime(2026, 12, 1, tzinfo=dt.UTC),
            )

        resource_id.assert_called_once_with(
            "rg-target",
            "law-target",
            "Microsoft.OperationalInsights/workspaces",
            subscription="sub-target",
        )
        for call in az_json.call_args_list:
            command = call.args
            with self.subTest(command=command):
                index = command.index("--subscription")
                self.assertEqual(command[index + 1], "sub-target")

    def test_C6_generated_artifacts_hold_only_named_tokens_and_no_sensitive_values(self):
        generated = DASHBOARD_PATH.read_text(encoding="utf-8")
        self.assertEqual(set(TOKEN_PATTERN.findall(generated)), set(TOKENS))
        self.assertNotRegex(generated, SENSITIVE)
        for path in NEW_FILES:
            if not path.exists():
                continue
            with self.subTest(path=path.relative_to(ROOT)):
                self.assertNotRegex(path.read_text(encoding="utf-8"), SENSITIVE)
        self.assertNotIn("__MODEL_NAME__", generated)

    def test_C7_source_layout_oracle_lists_all_four_standalone_sources(self):
        inventory = (ROOT / "tests" / "test_infra.py").read_text(encoding="utf-8")
        required = (
            '"grafana-health-dashboard.bicep"',
            '"log-analytics-metrics-diagnostics.bicep"',
            '"scripts/build_grafana_health_dashboard.py"',
            '"scripts/verify_grafana_health_model.py"',
        )
        for source in required:
            with self.subTest(source=source):
                self.assertIn(source, inventory)


if __name__ == "__main__":
    unittest.main()
