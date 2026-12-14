import sys
import math
import unittest
from pathlib import Path
from unittest.mock import AsyncMock

from jsonschema import Draft202012Validator

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "tests"))
sys.path.insert(0, str(ROOT / "src" / "web" / "app"))

import builder  # noqa: E402
import planning_graph  # noqa: E402
from test_task_runner import Env, OWNER, SUB, TARGET  # noqa: E402


RESOURCE = {
    "id": f"/subscriptions/{SUB}/resourceGroups/orders/providers/Microsoft.Web/sites/api",
    "name": "api",
    "type": "Microsoft.Web/sites",
    "location": "westus",
}
AGENT_QUESTION = {
    "id": "Q_ORDER_COMPLETION",
    "gap_refs": ["G_ORDER_COMPLETION"],
    "question": "What proves that this workload completed an order?",
    "rationale": "The completion point selects the health signal.",
    "widget": {
        "type": "single_select",
        "options": [
            {"value": "stored", "label": "Durable state stored"},
            {"value": "downstream", "label": "Downstream processing finished"},
        ],
    },
}


def analysis_task(**extra):
    result = {
        "kind": "builderAnalysis",
        "summary": "Review the API.",
        "rows": [{
            "resourceId": RESOURCE["id"],
            "displayName": RESOURCE["name"],
            "purpose": "Accept orders.",
            "impact": "Standard",
        }],
        "plan": {
            "objective": "Customers can place orders.",
            "flows": [],
            "gaps": ["No completion signal."],
        },
        "metrics": [],
        "questions": [AGENT_QUESTION],
        "gapItems": [{
            "id": "G_ORDER_COMPLETION",
            "kind": "user input",
            "summary": "Confirm order completion.",
            "questionId": "Q_ORDER_COMPLETION",
        }],
        **extra,
    }
    return {
        "type": "design",
        "status": "done",
        "target": TARGET,
        "builder": {
            "phase": "analyze",
            "resources": [RESOURCE],
            "modelName": "orders",
            "destinationGroupId": f"/subscriptions/{SUB}/resourceGroups/orders",
        },
        "result": result,
    }


async def seeded_service():
    env = Env()
    sid = await env.session()
    await env.store.create_task(OWNER, sid, analysis_task())
    return builder.Builder(env.caller, env.store, env.runner, env.health), env, sid


class PlanningProjectionTests(unittest.IsolatedAsyncioTestCase):
    def test_value_normalization_matches_request_widget_contract(self):
        number = {"type": "number", "min": 0, "max": 10}
        self.assertIsNone(planning_graph.normalize_value(number, math.nan))
        self.assertIsNone(planning_graph.normalize_value(number, math.inf))
        resource = {
            "type": "select_resource",
            "resource_types": ["Microsoft.Sql/servers/databases"],
            "scope": "/subscriptions/demo/resourceGroups/rg",
        }
        manual = (
            "/Subscriptions/demo/resourceGroups/rg/Providers/Microsoft.Sql/"
            "servers/other/databases/manual"
        )
        self.assertEqual(
            planning_graph.normalize_value(resource, manual, [{
                "id": "/subscriptions/demo/resourceGroups/rg/providers/Microsoft.Sql/servers/selected/databases/selected",
                "type": "Microsoft.Sql/servers/databases",
            }]),
            manual,
        )
        with self.assertRaises(planning_graph.PlanningInput):
            planning_graph.validate_request_document({
                "schema_version": "1.0.0",
                "questions": [{
                    "id": "Q_BAD_BOUNDS",
                    "gap_refs": ["G_BAD"],
                    "question": "How many?",
                    "rationale": "Bound it.",
                    "widget": {"type": "number", "min": True, "max": 10},
                }],
            })

    async def test_session_graph_contains_catalog_and_agent_questions_with_typed_answers(self):
        service, _, sid = await seeded_service()

        opened = (await service.planning(sid))["planning"]
        ids = {node["id"] for node in opened["graph"]["nodes"]}

        self.assertIn("Q_LATENCY", ids)
        self.assertIn("Q_ORDER_COMPLETION", ids)
        self.assertEqual(opened["selection"]["workloadId"], "interactive")
        self.assertEqual(opened["gaps"][-2]["id"], "G_ORDER_COMPLETION")

        answered = (await service.planning_answer(
            sid, "Q_ORDER_COMPLETION", {"state": "answered", "value": "stored"}
        ))["planning"]
        event = (await service.store.read_planning_events(OWNER, sid))[-1]

        self.assertEqual(event["kind"], "answer")
        self.assertEqual(answered["answers"]["agent.q_order_completion"]["state"], "answered")
        question = next(node for node in answered["graph"]["nodes"] if node["id"] == "Q_ORDER_COMPLETION")
        self.assertEqual(question["answerState"], "answered")
        self.assertEqual(question["answerValue"], "stored")

        self.assertEqual(answered["requestForAnswers"]["schema_version"], "1.0.0")
        response = next(item["response"] for item in answered["requestForAnswers"]["questions"]
                        if item["id"] == "Q_ORDER_COMPLETION")
        self.assertEqual(response, {"state": "answered", "value": "stored"})

    async def test_session_evidence_grounds_inventory_metric_health_and_signal_nodes(self):
        env = Env()
        sid = await env.session()
        resource = {**RESOURCE, "availabilityState": "Available"}
        task = analysis_task()
        task["builder"]["resources"] = [resource]
        task["builder"]["observedMetrics"] = [{
            "resourceId": resource["id"],
            "metricName": "Requests",
            "sample": 4,
        }]
        task["builder"]["signalChecks"] = [{
            "resourceId": resource["id"],
            "status": "verified",
            "detail": "288 readings",
        }]
        await env.store.create_task(OWNER, sid, task)
        service = builder.Builder(env.caller, env.store, env.runner, env.health)

        graph = (await service.planning(sid))["planning"]["graph"]
        evidence = {node["id"]: node for node in graph["nodes"] if node["kind"] == "evidence"}

        for node_id in (
            "E_RESOURCE_INVENTORY", "E_RESOURCE_HEALTH",
            "E_METRIC_INVENTORY", "E_SIGNAL_VERIFICATION", "E_WORKSPACE_QUERY",
        ):
            self.assertEqual(evidence[node_id]["evidenceState"], "observed", node_id)

    async def test_real_resource_types_outside_the_catalog_do_not_break_planning_scope(self):
        env = Env()
        sid = await env.session()
        unsupported = {
            "id": f"/subscriptions/{SUB}/resourceGroups/orders/providers/Microsoft.KeyVault/vaults/keys",
            "name": "keys",
            "type": "Microsoft.KeyVault/vaults",
        }
        task = analysis_task()
        task["builder"]["resources"] = [unsupported]
        task["result"]["rows"][0]["resourceId"] = unsupported["id"]
        await env.store.create_task(OWNER, sid, task)
        service = builder.Builder(env.caller, env.store, env.runner, env.health)

        opened = (await service.planning(sid))["planning"]
        self.assertEqual(opened["selection"]["selectedResourceTypes"], [])
        scoped = (await service.planning_scope(sid, {
            **opened["selection"],
            "selectedResourceTypes": [],
        }))["planning"]
        self.assertEqual(scoped["selection"]["selectedResourceTypes"], [])

    async def test_lowercase_resource_graph_types_are_canonicalized_to_the_catalog(self):
        env = Env()
        sid = await env.session()
        resources = [
            {
                "id": f"/subscriptions/{SUB}/resourceGroups/orders/providers/microsoft.servicebus/namespaces/bus",
                "name": "bus",
                "type": "microsoft.servicebus/namespaces",
            },
            {
                "id": f"/subscriptions/{SUB}/resourceGroups/orders/providers/microsoft.web/sites/worker",
                "name": "worker",
                "type": "microsoft.web/sites",
            },
        ]
        task = analysis_task()
        task["builder"]["resources"] = resources
        task["result"]["rows"] = [
            {**task["result"]["rows"][0], "resourceId": resource["id"], "displayName": resource["name"]}
            for resource in resources
        ]
        await env.store.create_task(OWNER, sid, task)
        service = builder.Builder(env.caller, env.store, env.runner, env.health)

        opened = (await service.planning(sid))["planning"]
        self.assertEqual(opened["selection"]["workloadId"], "workflow")
        self.assertEqual(opened["selection"]["selectedResourceTypes"], [
            "Microsoft.ServiceBus/namespaces",
            "Microsoft.Web/sites",
        ])
        changed = (await service.planning_scope(sid, {
            **opened["selection"],
            "selectedResourceTypes": ["Microsoft.Web/sites"],
        }))["planning"]
        self.assertEqual(changed["selection"]["selectedResourceTypes"], ["Microsoft.Web/sites"])

    async def test_scope_changes_mark_prior_answers_stale_and_clear_is_append_only(self):
        service, env, sid = await seeded_service()
        await service.planning_answer(sid, "Q_LATENCY", {"state": "answered", "value": 3})
        original = (await service.planning(sid))["planning"]

        changed = {**original["selection"], "architectureId": "spa"}
        moved = (await service.planning_scope(sid, changed))["planning"]

        self.assertNotEqual(moved["scopeHash"], original["scopeHash"])
        self.assertTrue(moved["answers"]["request.latencyLimit"]["stale"])
        question = next(node for node in moved["graph"]["nodes"] if node["id"] == "Q_LATENCY")
        self.assertEqual(question["answerState"], "unanswered")

        await service.planning_clear_answer(sid, "Q_LATENCY")
        events = await env.store.read_planning_events(OWNER, sid)
        self.assertEqual([event["kind"] for event in events], ["answer", "scope", "clear"])

    async def test_recorded_answers_allow_revision_without_an_extra_prompt(self):
        service, _, sid = await seeded_service()
        analysis = (await service.state(sid))["analysis"]
        await service.planning_answer(
            sid, "Q_ORDER_COMPLETION", {"state": "answered", "value": "stored"}
        )
        service.start = AsyncMock()

        await service.revise(sid, analysis["seq"], analysis["result"]["rows"], "")

        revision = service.start.await_args.args[2]["revision"]
        self.assertEqual(revision["prompt"], "Apply the recorded planning answers to the workload plan.")
        self.assertEqual(
            service.start.await_args.args[2]["planningAnswers"]["agent.q_order_completion"]["value"],
            "stored",
        )

    async def test_request_import_merges_questions_and_responses_into_the_session_graph(self):
        service, env, sid = await seeded_service()
        document = {
            "schema_version": "1.0.0",
            "questions": [{
                "id": "Q_OWNER_TEAM",
                "gap_refs": ["G_OWNER_TEAM"],
                "question": "Which team owns the workload alert?",
                "rationale": "The team receives the operational response.",
                "widget": {
                    "type": "single_select",
                    "options": [{"value": "orders", "label": "Orders"}],
                },
                "response": {"state": "answered", "value": "orders"},
            }],
        }

        imported = (await service.planning_import(sid, document))["planning"]

        self.assertIn("Q_OWNER_TEAM", {node["id"] for node in imported["graph"]["nodes"]})
        self.assertEqual(imported["answers"]["imported.q_owner_team"]["state"], "answered")
        self.assertEqual((await env.store.load_planning_imports(OWNER, sid))[0]["id"], "Q_OWNER_TEAM")
        self.assertEqual((await env.store.read_planning_events(OWNER, sid))[-1]["kind"], "answer")

    async def test_import_round_trip_does_not_create_an_empty_workload_root_or_partial_writes(self):
        service, env, sid = await seeded_service()
        round_trip = {
            "schema_version": "1.0.0",
            "questions": [AGENT_QUESTION],
        }
        imported = (await service.planning_import(sid, round_trip))["planning"]
        roots = [
            node["id"] for node in imported["graph"]["nodes"]
            if node["id"].startswith("O_WORKLOAD_QUESTIONS")
        ]
        self.assertEqual(len(roots), 1)
        self.assertEqual(await env.store.load_planning_imports(OWNER, sid), [])

        invalid = {
            "schema_version": "1.0.0",
            "questions": [
                {
                    "id": "Q_VALID_FIRST",
                    "gap_refs": ["G_VALID"],
                    "question": "Pick one.",
                    "rationale": "Needed.",
                    "widget": {"type": "boolean"},
                },
                {
                    "id": "Q_INVALID_SECOND",
                    "gap_refs": ["G_INVALID"],
                    "question": "Pick a resource.",
                    "rationale": "Needed.",
                    "widget": {
                        "type": "select_resource",
                        "resource_types": ["Microsoft.Sql/servers/databases"],
                    },
                    "response": {
                        "state": "answered",
                        "value": "/subscriptions/s/resourceGroups/rg/providers/Microsoft.Storage/storageAccounts/data",
                    },
                },
            ],
        }
        with self.assertRaises(planning_graph.PlanningInput):
            await service.planning_import(sid, invalid)
        self.assertEqual(await env.store.load_planning_imports(OWNER, sid), [])
        self.assertEqual(await env.store.read_planning_events(OWNER, sid), [])

    async def test_multi_select_workloads_and_outcomes_persist_with_scope_hash_parity(self):
        service, _, sid = await seeded_service()
        cases = [
            (
                "multi-workload and multi-outcome",
                {
                    "workloadIds": ["interactive", "ai"],
                    "architectureFlavors": {"interactive": "spa", "ai": "grounded"},
                    "outcomeIds": ["O_WEBSITE_AVAILABLE", "O_GROUNDED_AI"],
                    "focusIds": ["O_WEBSITE_AVAILABLE", "O_GROUNDED_AI"],
                    "selectedResourceTypes": ["Microsoft.Web/sites"],
                },
                ["interactive", "ai"],
                ["O_WEBSITE_AVAILABLE", "O_GROUNDED_AI"],
            ),
            (
                "empty workloads starting from outcomes and resources",
                {
                    "workloadIds": [],
                    "architectureFlavors": {},
                    "outcomeIds": ["O_WEBSITE_AVAILABLE", "O_FINISH_BATCH"],
                    "focusIds": ["O_WEBSITE_AVAILABLE", "O_FINISH_BATCH"],
                    "selectedResourceTypes": ["Microsoft.Web/sites"],
                },
                [],
                ["O_WEBSITE_AVAILABLE", "O_FINISH_BATCH"],
            ),
        ]
        for name, selection, expected_workloads, expected_outcomes in cases:
            with self.subTest(name):
                updated = (await service.planning_scope(sid, selection))["planning"]
                self.assertEqual(updated["selection"]["workloadIds"], expected_workloads)
                self.assertEqual(updated["selection"]["outcomeIds"], expected_outcomes)
                self.assertEqual(updated["scope"]["workloadClasses"], expected_workloads)
                self.assertEqual(updated["scope"]["outcomeIds"], expected_outcomes)

        self.assertEqual(
            planning_graph.scope_hash({
                "workloadIds": ["interactive"],
                "architectureFlavors": {"interactive": "spa"},
                "selectedResourceTypes": ["Microsoft.Web/sites", "Microsoft.Cdn/profiles/afdEndpoints"],
            }, [{"id": "/subscriptions/S/resourceGroups/G/providers/Microsoft.Web/sites/web"}]),
            "8246bed6dc6f11ff",
        )
        self.assertEqual(
            planning_graph.scope_hash({
                "workloadIds": ["ai", "interactive"],
                "architectureFlavors": {"interactive": "spa", "ai": "grounded"},
                "selectedResourceTypes": ["Microsoft.Web/sites"],
            }),
            planning_graph.scope_hash({
                "workloadIds": ["interactive", "ai"],
                "architectureFlavors": {"ai": "grounded", "interactive": "spa"},
                "selectedResourceTypes": ["Microsoft.Web/sites"],
            }),
        )

    def test_catalog_and_contract_copies_are_identical_and_valid(self):
        ui = (ROOT / "src" / "web" / "ui" / "src" / "questionGraph" / "graph.json").read_bytes()
        backend = (ROOT / "src" / "web" / "app" / "contracts" / "question-graph.json").read_bytes()
        self.assertEqual(ui, backend)
        for name in ("task-result.schema.json", "builder_rules.py"):
            with self.subTest(contract=name):
                agent_copy = (ROOT / "src" / "agent" / "src" / "contracts" / name).read_bytes()
                web_copy = (ROOT / "src" / "web" / "app" / "contracts" / name).read_bytes()
                self.assertEqual(agent_copy, web_copy)
        Draft202012Validator.check_schema(
            __import__("json").loads(
                (ROOT / "src" / "agent" / "src" / "contracts" / "task-result.schema.json")
                .read_text(encoding="utf-8")
            )
        )
        self.assertEqual(planning_graph.scope_hash(
            {
                "workloadId": "interactive",
                "architectureId": "spa",
                "selectedResourceTypes": [
                    "Microsoft.Web/sites", "Microsoft.Cdn/profiles/afdEndpoints",
                ],
            },
            [{
                "id": "/subscriptions/S/resourceGroups/G/providers/Microsoft.Web/sites/web",
            }],
        ), "8246bed6dc6f11ff")

    def test_neutral_stacks_produce_zero_unprompted_vertical_bias_across_builder_versions(self):
        import json
        import re
        import builder_design
        import fake_agent
        import fixture_models

        bias = re.compile(
            r"\b(?:shop|shopper|checkout|order|orders|orders-db|orders-api|storefront|purchase|purchases|catalog|ecommerce|document chat)\b",
            re.IGNORECASE,
        )
        health = fixture_models.FixtureHealthModels((SUB, "rg-local", "live"), (SUB, "rg-local", "design"))
        neutral_groups = [g for g in health.builder_groups() if g["name"] != "rg-local"]
        self.assertEqual([g["name"] for g in neutral_groups], ["rg-web-stack", "rg-event-pipeline", "rg-ai-stack"])
        for group in neutral_groups:
            resources = health.builder_resources(group["id"])
            observed = []
            for resource in resources:
                check = health.check_builder_signal(resource)
                if obs := check.get("observation"):
                    observed.append(obs)
            for version in (None, "v2", "v3"):
                with self.subTest(group=group["name"], version=version):
                    task_builder = {
                        "phase": "analyze",
                        "planVersion": 2,
                        "resources": resources,
                        "observedMetrics": observed,
                        "modelName": f"hm-{group['name']}",
                        "destinationGroupId": group["id"],
                        **({"version": version} if version else {}),
                    }
                    analysis = fake_agent.builder_result(task_builder)
                    self.assertTrue(analysis.get("suggestedWorkloads"))
                    self.assertTrue(analysis.get("suggestedOutcomes"))
                    self.assertTrue(analysis.get("executionSteps"))
                    self.assertEqual(
                        builder_design.validate(
                            {"seq": 1, "target": {"subscriptionId": SUB, "resourceGroup": group["name"], "name": f"hm-{group['name']}"},
                             "builder": task_builder},
                            analysis,
                        ),
                        [],
                    )
                    projected = planning_graph.project({
                        "analysis": {"seq": 1, "status": "done", "builder": task_builder, "result": analysis},
                        "tasks": [{"seq": 1, "status": "done", "builder": task_builder, "result": analysis}],
                    })
                    proposal_task = builder_design.v2_proposal({
                        "seq": 1,
                        "target": {"subscriptionId": SUB, "resourceGroup": group["name"], "name": f"hm-{group['name']}"},
                        "builder": task_builder,
                        "result": analysis,
                    })
                    preview = builder_design.preview(proposal_task, "v2-model")
                    payload_text = json.dumps({
                        "analysis": analysis,
                        "suggestedWorkloads": projected["suggestedWorkloads"],
                        "suggestedOutcomes": projected["suggestedOutcomes"],
                        "pressingGaps": [gap for gap in projected["pressingGaps"] if gap["questionId"] in {q["id"] for q in analysis["questions"]}],
                        "preview": {
                            "entities": preview["entities"],
                            "plan": preview["plan"],
                            "modelspec": preview["modelspec"],
                        },
                    })
                    self.assertIsNone(bias.search(payload_text), f"Vertical bias leaked in {group['name']} ({version}): {bias.findall(payload_text)}")

    def test_pressing_gaps_exclude_irrelevant_catalog_domains_and_prioritize_node_gaps(self):
        import fake_agent
        import fixture_models

        health = fixture_models.FixtureHealthModels((SUB, "rg-local", "live"), (SUB, "rg-local", "design"))
        cases = (
            ("rg-web-stack", {"Q_DATA_SATURATION", "Q_CACHE_IMPACT"}, {"Q_AI_OUTCOME", "Q_BATCH_DEADLINE"}),
            ("rg-event-pipeline", {"Q_QUEUE_BACKLOG", "Q_DATA_SATURATION"}, {"Q_AI_OUTCOME", "Q_BATCH_DEADLINE"}),
            ("rg-ai-stack", {"Q_AI_LATENCY_LIMIT", "Q_DATA_SATURATION"}, {"Q_BATCH_DEADLINE"}),
        )
        for group_name, expected_top, forbidden in cases:
            with self.subTest(group=group_name):
                group = next(g for g in health.builder_groups() if g["name"] == group_name)
                resources = health.builder_resources(group["id"])
                task_builder = {
                    "phase": "analyze",
                    "version": "v3",
                    "planVersion": 2,
                    "resources": resources,
                    "modelName": f"hm-{group_name}",
                    "destinationGroupId": group["id"],
                }
                analysis = fake_agent.builder_result(task_builder)
                projected = planning_graph.project({
                    "analysis": {"seq": 1, "status": "done", "builder": task_builder, "result": analysis},
                    "tasks": [{"seq": 1, "status": "done", "builder": task_builder, "result": analysis}],
                })
                gap_ids = [gap["questionId"] for gap in projected["pressingGaps"]]
                top_three = set(gap_ids[:3])
                self.assertTrue(top_three & expected_top, f"Expected one of {expected_top} in top 3, got {gap_ids[:3]}")
                self.assertFalse(set(gap_ids) & forbidden, f"Unexpected cross-domain gaps in {group_name}: {set(gap_ids) & forbidden}")


if __name__ == "__main__":
    unittest.main()
