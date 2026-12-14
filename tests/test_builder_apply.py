import asyncio
import json
import unittest
from unittest import mock
from types import SimpleNamespace

from azure.core.exceptions import HttpResponseError, ServiceRequestError

from test_healthmodels import GROUP, OID, OTHER_OID, SUB, Harness
from test_sessions_store import StoreCase
from auth import Caller
from builder import Builder, BuilderInput
import builder_apply
import builder_design
from fake_agent import FakeAgent, builder_result
from fixture_models import FixtureHealthModels
from task_runner import AgentsBusy, TaskRunner


async def wait_for_builder(runner, owner, sid):
    async with asyncio.timeout(10):
        while runner.is_running(owner, sid):
            await asyncio.sleep(0.01)


class BuilderDiscoveryTests(unittest.TestCase):
    def test_monitoring_grant_uses_caller_credential_and_exact_resource(self):
        scope = f"/subscriptions/{SUB}/resourceGroups/{GROUP}/providers/Microsoft.Web/sites/test"
        for existing, expected_methods in [(False, ["GET", "PUT"]), (True, ["GET"])]:
            with self.subTest(existing=existing):
                role = f"/subscriptions/{SUB}/providers/Microsoft.Authorization/roleDefinitions/43d0d8ad-25c7-4714-9337-8ba259a9fe05"
                assignment = {"id": scope + "/providers/Microsoft.Authorization/roleAssignments/assigned",
                              "properties": {"scope": scope, "principalId": OTHER_OID, "roleDefinitionId": role}}
                def respond(request):
                    self.assertEqual(request.headers["Authorization"], "Bearer token")
                    self.assertIn(scope + "/providers/Microsoft.Authorization/roleAssignments", request.url)
                    if request.method == "PUT":
                        self.assertEqual(json.loads(request.body)["properties"], {
                            "principalId": OTHER_OID, "principalType": "ServicePrincipal", "roleDefinitionId": role,
                        })
                    return 200, {"Content-Type": "application/json"}, (
                        {"value": [assignment] if existing else []} if request.method == "GET" else assignment)
                harness = Harness(respond)
                try:
                    self.assertEqual(harness.models.grant_monitoring_reader(SUB, OTHER_OID, scope), assignment["id"])
                    self.assertEqual([r.method for r in harness.adapter.calls], expected_methods)
                    self.assertEqual(harness.credentials_asked, [OID])
                finally:
                    harness.stop()

    def test_provider_region_and_parent_create_use_the_requested_subscription(self):
        tags = {builder_apply.OWNER_TAG: "intent"}
        parent = {"name": "fresh", "location": "swedencentral", "tags": tags, "properties": {"provisioningState": "Succeeded"}}
        regions = {"resourceTypes": [{"resourceType": "healthModels", "locations": ["Sweden Central", "East US"]}]}
        harness = Harness(lambda request: (200, {"Content-Type": "application/json"},
                                           regions if "api-version=2021-04-01" in request.url else parent))
        self.addCleanup(harness.stop)
        for preferred, wanted in [("Sweden Central", "swedencentral"), ("global", "eastus")]:
            with self.subTest(preferred=preferred):
                self.assertEqual(harness.models.builder_location(SUB, preferred), wanted)
        model = harness.models.create_builder_parent(SUB, GROUP, "fresh", "swedencentral", tags)
        self.assertEqual(model["tags"], tags)
        put = next(r for r in harness.adapter.calls if r.method == "PUT")
        self.assertIn(f"/subscriptions/{SUB}/resourceGroups/{GROUP}/", put.url)
        self.assertEqual(put.headers["If-None-Match"], "*")
        self.assertEqual(json.loads(put.body)["identity"], {"type": "SystemAssigned"})

    def test_group_resource_and_name_validation(self):
        harness = Harness(lambda _: self.fail("Unexpected ARM call"))
        self.addCleanup(harness.stop)
        for bad in [None, f"/subscriptions/{SUB}/resourceGroups/x' | count", f"/subscriptions/bad/resourceGroups/rg", ""]:
            with self.subTest(group=bad), self.assertRaises(ValueError):
                harness.models.builder_resources(bad)
        for bad in ["", "#bad", "bad-", "-bad", "a" * 28, "1start", None]:
            with self.subTest(prefix=bad), self.assertRaises(ValueError):
                builder_apply.model_name(bad)
        for prefix in ["a", "My-shop", "z" * 27]:
            with self.subTest(prefix=prefix):
                name = builder_apply.model_name(prefix)
                self.assertLessEqual(len(name), 44)
                self.assertRegex(name, rf"^{prefix}-[a-f0-9]{{16}}$")
                self.assertNotEqual(name, builder_apply.model_name(prefix))


class BuilderCreationTests(StoreCase):
    async def example(self, store):
        session = await store.create_session(OID, "Orders design")
        target = {"subscriptionId": SUB, "resourceGroup": GROUP, "name": builder_apply.model_name("orders"), "location": "northeurope"}
        task = await store.create_task(OID, session["id"], {"type": "design", "status": "done", "target": target})
        health = FixtureHealthModels((SUB, GROUP, "live"), (SUB, GROUP, "demo-design"))
        changes = [
            {"id": "link", "op": "add", "kind": "relationship", "name": "orders-link",
             "after": {"parentEntityName": target["name"], "childEntityName": "orders-api"}},
            {"id": "root", "op": "change", "kind": "entity", "name": target["name"],
             "after": {"canvasPosition": {"x": 305, "y": 40}}},
            {"id": "api", "op": "add", "kind": "entity", "name": "orders-api",
             "after": {"displayName": "Orders API", "canvasPosition": {"x": 305, "y": 210}}},
        ]
        args = (store, health, OID, session["id"], task, "service-view", changes)
        return args, health, target

    async def test_create_round_trip_and_repeated_confirmation(self):
        stores, _ = self.make_stores()
        for label, store in stores.items():
            with self.subTest(store=label):
                args, health, target = await self.example(store)
                one, two = await asyncio.gather(builder_apply.create_model(*args), builder_apply.create_model(*args))
                self.assertEqual(one, two)
                self.assertEqual(one["status"], "created")
                self.assertEqual(one["written"], ["root", "api", "link"])
                self.assertEqual(one["steps"], ["model", "authentication"])
                self.assertEqual(one["target"], target)
                raw = health.read_model(SUB, GROUP, target["name"])
                self.assertEqual(raw["relationships"][0]["properties"]["parentEntityName"], target["name"])
                self.assertEqual({e["name"]: e["properties"]["canvasPosition"]["y"] for e in raw["entities"]},
                                 {target["name"]: 40, "orders-api": 210})
                self.assertIn(target["name"], [m["name"] for m in health.query_models()])
                self.assertIsNone(await builder_apply.creation_status(store, "other", args[3], 1))
                with self.assertRaises(builder_apply.BuilderConflict):
                    await builder_apply.create_model(*args[:5], "another-choice", args[-1])

    async def test_retry_reconciles_writes_when_response_was_lost(self):
        stores, _ = self.make_stores()
        for label, store in stores.items():
            with self.subTest(store=label):
                args, health, _ = await self.example(store)
                put = health.write_resource
                writes = []

                def write(*params):
                    put(*params)
                    writes.append(params[4])
                    if params[4] == "orders-api":
                        raise ServiceRequestError("response lost")

                with mock.patch.object(health, "write_resource", side_effect=write):
                    partial = await builder_apply.create_model(*args)
                    complete = await builder_apply.create_model(*args)
                self.assertEqual(partial["status"], "partial")
                self.assertEqual(complete["status"], "created")
                self.assertEqual(writes.count("orders-api"), 1)
                self.assertEqual(await builder_apply.creation_status(store, OID, args[3], 1), complete)

    async def test_conflicting_model_or_modified_child_is_preserved(self):
        stores, _ = self.make_stores()
        for state in ("occupied name", "changed child"):
            with self.subTest(state=state):
                args, health, target = await self.example(stores["memory"])
                if state == "occupied name":
                    health.create_builder_parent(SUB, GROUP, target["name"], target["location"], {"another": "model"})
                else:
                    put = health.write_resource

                    def stop(*params):
                        if params[3] == "relationship":
                            raise ServiceRequestError("offline")
                        return put(*params)

                    with mock.patch.object(health, "write_resource", side_effect=stop):
                        self.assertEqual((await builder_apply.create_model(*args))["status"], "partial")
                    put(SUB, GROUP, target["name"], "entity", "orders-api", {"displayName": "User edit"})
                before = health.read_model(SUB, GROUP, target["name"])
                with self.assertRaises(builder_apply.BuilderConflict):
                    await builder_apply.create_model(*args)
                self.assertEqual(before, health.read_model(SUB, GROUP, target["name"]))


class BuilderAccessTests(StoreCase):
    async def test_v2_resource_model_can_be_reviewed_and_applied_without_an_agent(self):
        for label, store in self.make_stores()[0].items():
            with self.subTest(store=label):
                caller = Caller(OID, "Owner", "signed-in-user")
                health = FixtureHealthModels((SUB, GROUP, "live"), (SUB, GROUP, "design"))
                runner = TaskRunner(store, None, health)
                service = Builder(caller, store, runner, health)
                group = health.builder_groups()[0]["id"]
                resource = health.builder_resources(group)[0]
                with mock.patch.object(runner, "start", side_effect=AssertionError("Agent was invoked")):
                    state = await service.v2_start([], [resource["id"]], group, "workload")
                sid = state["sessionId"]
                self.assertEqual(state["version"], "v2")
                self.assertTrue(state["v2"]["baseline"])
                self.assertEqual(state["planning"]["scope"]["workloadClasses"], [])
                self.assertEqual(state["planning"]["scope"]["outcomeIds"], [])
                self.assertEqual(len(state["v2"]["preview"]["entities"]), 2)
                self.assertEqual(await store.unfinished_tasks(), [])
                self.assertIsNone((await store.list_sessions(caller.owner))[0]["openTask"])
                with self.assertRaises(BuilderInput):
                    await service.state(sid, "v1")
                with self.assertRaises(BuilderInput):
                    await service.create(sid, 1, "v2-model", True, 0)
                await service.v2_navigate(sid, "review", "resource-model")
                with self.assertRaises(BuilderInput):
                    await service.preview(sessionId=sid, proposalSeq=1, proposalId="v2-model", ledgerCount=1)
                preview = await service.preview(sessionId=sid, proposalSeq=1, proposalId="v2-model", ledgerCount=0)
                self.assertEqual(preview["structure"], "direct")
                self.assertEqual(preview["entities"][-1]["resourceId"], resource["id"])
                created = await service.create(sid, 1, "v2-model", True, 0)
                self.assertEqual(created["creation"]["status"], "created")
                self.assertEqual((await service.open_model(sid, 1))["target"], created["creation"]["target"])

    async def test_v2_updates_save_answers_and_refresh_the_agent_plan(self):
        for answer in ({"state": "answered", "value": "stored"}, {"state": "unknown"}, {"state": "declined"}):
            with self.subTest(answer=answer["state"]):
                store = self.make_stores()[0]["memory"]
                caller = Caller(OID, "Owner", "signed-in-user")
                health = FixtureHealthModels((SUB, GROUP, "live"), (SUB, GROUP, "design"))
                runner = TaskRunner(store, FakeAgent(delay=0), health)
                service = Builder(caller, store, runner, health)
                group = health.builder_groups()[0]["id"]
                resource = health.builder_resources(group)[0]
                state = await service.v2_start([], [resource["id"]], group, "workload")
                sid = state["sessionId"]
                selected_types = state["planning"]["scope"]["selectedTypes"]
                selection = {"workloadIds": ["api"], "outcomeIds": ["O_WEBSITE_AVAILABLE"],
                             "focusIds": ["O_WEBSITE_AVAILABLE"], "selectedResourceTypes": selected_types}
                state = await service.v2_update(sid, selection, [], "first", 0)
                await wait_for_builder(runner, caller.owner, sid)
                state = await service.state(sid)
                self.assertNotIn("failedRevision", state, state.get("failedRevision"))
                self.assertFalse(state["v2"]["needsUpdate"])
                self.assertFalse(state["v2"]["baseline"])
                question = next(node for node in state["planning"]["graph"]["nodes"]
                                if node.get("id") == "Q_WORKLOAD_COMPLETION")
                self.assertEqual(question["question"]["widget"]["proposed"], "accepted")
                catalog_question = next(node for node in state["planning"]["graph"]["nodes"]
                                        if node.get("id") == "Q_CRITICAL_ROUTE")
                self.assertEqual(catalog_question["question"]["widget"]["proposed"], "api-operation")
                self.assertEqual(catalog_question["proposalSource"], "agent")
                self.assertEqual(state["planning"]["answers"], {})
                self.assertEqual(state["v2"]["preview"]["plannedAlerts"][0]["status"], "proposed")
                self.assertIn("Q_WORKLOAD_COMPLETION", {
                    item["id"] for item in state["v2"]["preview"]["requestForAnswers"]["questions"]
                })
                await service.v2_update(sid, selection, [{"questionId": question["id"], "response": answer}], "second", 1)
                await wait_for_builder(runner, caller.owner, sid)
                state = await service.state(sid)
                self.assertNotIn("failedRevision", state, state.get("failedRevision"))
                recorded = state["planning"]["answers"]["agent.q_workload_completion"]
                self.assertEqual(recorded["state"], answer["state"])
                self.assertFalse(state["v2"]["needsUpdate"])
                question_ids = {node["id"] for node in state["planning"]["graph"]["nodes"]}
                self.assertEqual("Q_RESULT_LATENCY" in question_ids, answer["state"] == "answered")
                if answer["state"] != "answered":
                    self.assertTrue(any(gap.get("id") == question["id"]
                                        for gap in state["planning"]["gaps"] if isinstance(gap, dict)))
                else:
                    self.assertFalse(any(gap.get("questionId") == question["id"]
                                         for gap in state["planning"]["gaps"] if isinstance(gap, dict)))
                await service.v2_navigate(sid, "review", "customize")
                preview = await service.preview(sessionId=sid, proposalSeq=state["proposal"]["seq"],
                                                proposalId="v2-model", ledgerCount=2)
                self.assertEqual(preview["structure"], "planned")
                self.assertEqual(preview["requestForAnswers"]["schema_version"], "1.0.0")
                self.assertEqual(
                    "Q_RESULT_LATENCY" in {item["id"] for item in preview["requestForAnswers"]["questions"]},
                    answer["state"] == "answered",
                )
                if answer["state"] == "answered":
                    self.assertIn("Confirm the time allowed", preview["plan"])
                await runner.shutdown()

    async def test_v2_failed_start_retries_the_same_atomic_batch(self):
        store = self.make_stores()[0]["memory"]
        caller = Caller(OID, "Owner", "signed-in-user")
        health = FixtureHealthModels((SUB, GROUP, "live"), (SUB, GROUP, "design"))
        runner = TaskRunner(store, FakeAgent(delay=0), health)
        service = Builder(caller, store, runner, health)
        group = health.builder_groups()[0]["id"]
        resource = health.builder_resources(group)[0]
        state = await service.v2_start([], [resource["id"]], group, "workload")
        sid = state["sessionId"]
        selection = {"workloadIds": ["api"], "outcomeIds": ["O_WEBSITE_AVAILABLE"],
                     "focusIds": ["O_WEBSITE_AVAILABLE"],
                     "selectedResourceTypes": state["planning"]["scope"]["selectedTypes"]}
        with self.assertRaises(BuilderInput):
            await service.v2_update(sid, {**selection, "selectedResourceTypes": []}, [], "bad-types", 0)
        invalid = [{"questionId": "Q_CRITICAL_ROUTE", "response": {"state": "unknown"}},
                   {"questionId": "Q_NOT_PRESENT", "response": {"state": "unknown"}}]
        with self.assertRaises(BuilderInput):
            await service.v2_update(sid, selection, invalid, "invalid", 0)
        self.assertEqual(await store.read_planning_events(caller.owner, sid), [])
        edits = [{"questionId": "Q_CRITICAL_ROUTE", "response": {"state": "unknown"}}]
        with mock.patch.object(runner, "start", side_effect=AgentsBusy):
            with self.assertRaises(AgentsBusy):
                await service.v2_update(sid, selection, edits, "retry", 0, "Keep the request visible.")
        pending = await service.state(sid)
        self.assertTrue(pending["v2"]["needsUpdate"])
        self.assertEqual(pending["v2"]["pendingUpdate"]["refinement"], "Keep the request visible.")
        self.assertEqual(pending["v2"]["pendingUpdate"]["requestId"], "retry")
        self.assertEqual(pending["planning"]["answers"]["workload.criticalResult"]["state"], "unknown")
        self.assertEqual(len(await store.read_planning_events(caller.owner, sid)), 1)
        await service.v2_update(sid, selection, edits, "retry", 0, "Keep the request visible.")
        await wait_for_builder(runner, caller.owner, sid)
        restored = await service.state(sid)
        self.assertNotIn("failedRevision", restored, restored.get("failedRevision"))
        self.assertFalse(restored["v2"]["needsUpdate"])
        self.assertEqual(restored["planning"]["ledgerCount"], 1)
        self.assertIn("Keep the request visible.", str(restored["analysis"]["result"]))
        await runner.shutdown()

    async def test_v2_review_rejects_changed_answers_and_freezes_after_creation(self):
        store = self.make_stores()[0]["memory"]
        caller = Caller(OID, "Owner", "signed-in-user")
        health = FixtureHealthModels((SUB, GROUP, "live"), (SUB, GROUP, "design"))
        runner = TaskRunner(store, FakeAgent(delay=0), health)
        service = Builder(caller, store, runner, health)
        group = health.builder_groups()[0]["id"]
        state = await service.v2_start([], [health.builder_resources(group)[0]["id"]], group, "workload")
        sid = state["sessionId"]
        await service.v2_navigate(sid, "review", "resource-model")
        await service.planning_answer(sid, "Q_CRITICAL_ROUTE", {"state": "unknown"})
        with self.assertRaises(BuilderInput):
            await service.create(sid, 1, "v2-model", True, 0)
        pending = await service.state(sid)
        selection = pending["planning"]["selection"]
        await service.v2_update(sid, selection, [], "refresh", 1)
        await wait_for_builder(runner, caller.owner, sid)
        current = await service.state(sid)
        await service.v2_navigate(sid, "review", "customize")
        created = await service.create(sid, current["proposal"]["seq"], "v2-model", True, 2)
        self.assertEqual(created["creation"]["status"], "created")
        for action in (
            lambda: service.planning_answer(sid, "Q_CRITICAL_ROUTE", {"state": "declined"}),
            lambda: service.planning_scope(sid, selection),
            lambda: service.v2_start([], [health.builder_resources(group)[0]["id"]], group, "workload", sid),
        ):
            with self.subTest(action=action), self.assertRaises(BuilderInput):
                await action()
        await runner.shutdown()

    async def test_v2_context_never_verifies_a_signal_without_a_reading(self):
        store = self.make_stores()[0]["memory"]
        caller = Caller(OID, "Owner", "signed-in-user")
        health = FixtureHealthModels((SUB, GROUP, "live"), (SUB, GROUP, "design"))
        runner = TaskRunner(store, FakeAgent(delay=0), health)
        service = Builder(caller, store, runner, health)
        group = health.builder_groups()[0]["id"]
        inventory = health.builder_resources(group)
        resource = inventory[0]
        without_health = [{key: value for key, value in item.items() if key != "availabilityState"} for item in inventory]
        with mock.patch.object(health, "builder_resources", return_value=without_health):
            state = await service.v2_start([], [resource["id"]], group, "workload")
        self.assertEqual(state["v2"]["preview"]["diff"]["verification"][0]["status"], "not_run")
        selection = {"workloadIds": ["api"], "outcomeIds": ["O_WEBSITE_AVAILABLE"],
                     "focusIds": ["O_WEBSITE_AVAILABLE"],
                     "selectedResourceTypes": state["planning"]["scope"]["selectedTypes"]}
        with mock.patch.object(health, "check_builder_signal", return_value={
            "resourceId": resource["id"], "status": "no_data", "detail": "No numeric reading."
        }):
            await service.v2_update(state["sessionId"], selection, [], "context", 0)
            await wait_for_builder(runner, caller.owner, state["sessionId"])
        updated = await service.state(state["sessionId"])
        self.assertFalse(updated["v2"]["needsUpdate"])
        self.assertTrue(all(item["status"] == "not_run" for item in updated["v2"]["preview"]["diff"]["verification"]))
        evidence = next(node for node in updated["planning"]["graph"]["nodes"] if node["id"] == "E_SIGNAL_VERIFICATION")
        self.assertEqual(evidence["evidenceState"], "unknown")
        await runner.shutdown()

    async def test_v2_unknown_and_declined_gaps_name_each_decision(self):
        store = self.make_stores()[0]["memory"]
        caller = Caller(OID, "Owner", "signed-in-user")
        health = FixtureHealthModels((SUB, GROUP, "live"), (SUB, GROUP, "design"))
        service = Builder(caller, store, TaskRunner(store, None, health), health)
        group = health.builder_groups()[0]["id"]
        state = await service.v2_start([], [health.builder_resources(group)[0]["id"]], group, "workload")
        sid = state["sessionId"]
        for question, answer in (("Q_CRITICAL_ROUTE", "unknown"), ("Q_SQL_RESOURCE", "declined")):
            with self.subTest(question=question):
                await service.planning_answer(sid, question, {"state": answer})
        gaps = [item["summary"] for item in (await service.state(sid))["planning"]["gaps"] if isinstance(item, dict)]
        self.assertIn("Unknown: Which operation or result shows the workload is usable?", gaps)
        self.assertIn("Declined: Which Azure SQL database should be monitored?", gaps)

    async def test_v2_agent_applies_recorded_threshold_and_proposed_alert_placement(self):
        for unit, sample, threshold, applied in (
            ("Seconds", 1.5, 3, True), ("Milliseconds", 1500, 3000, True), ("Count", 1, 80, False),
        ):
            with self.subTest(unit=unit):
                store = self.make_stores()[0]["memory"]
                caller = Caller(OID, "Owner", "signed-in-user")
                health = FixtureHealthModels((SUB, GROUP, "live"), (SUB, GROUP, "design"))
                runner = TaskRunner(store, FakeAgent(delay=0), health)
                service = Builder(caller, store, runner, health)
                group = health.builder_groups()[0]["id"]
                resource = health.builder_resources(group)[0]
                state = await service.v2_start([], [resource["id"]], group, "workload")
                sid = state["sessionId"]
                selection = {"workloadIds": ["api"], "outcomeIds": ["O_WEBSITE_AVAILABLE"],
                             "focusIds": ["O_WEBSITE_AVAILABLE"],
                             "selectedResourceTypes": state["planning"]["scope"]["selectedTypes"]}
                await service.planning_scope(sid, selection)
                for question, value in (
                    ("Q_CRITICAL_ROUTE", "api-operation"),
                    ("Q_LATENCY", 3),
                    ("Q_DEPENDENCY_TOPOLOGY", ["compute"]),
                    ("Q_IMPACT", "limited"),
                    ("Q_ALERT_PLACEMENT", "flow"),
                    ("Q_ALERT_STATES", ["degraded", "unhealthy"]),
                ):
                    await service.planning_answer(sid, question, {"state": "answered", "value": value})
                observation = {"resourceId": resource["id"], "metricName": "RequestLatency",
                               "metricNamespace": resource["type"], "aggregation": "Average",
                               "sample": sample, "unit": unit, "observedAt": "2026-12-01T00:00:00Z"}
                with mock.patch.object(health, "check_builder_signal", return_value={
                    "resourceId": resource["id"], "status": "verified", "detail": "A numeric reading.",
                    "observation": observation,
                }):
                    await service.v2_update(sid, selection, [], "model-update", 7)
                    await wait_for_builder(runner, caller.owner, sid)
                updated = await service.state(sid)
                self.assertNotIn("failedRevision", updated, updated.get("failedRevision"))
                preview = updated["v2"]["preview"]
                signal = next(change["after"]["signalGroups"]["azureResource"]["signals"][0]
                              for change in preview["diff"]["changes"]
                              if change["kind"] == "entity"
                              and change["after"].get("signalGroups", {}).get("azureResource", {}).get("signals"))
                self.assertEqual(signal["evaluationRules"]["unhealthyRule"]["threshold"], threshold)
                self.assertEqual(preview["plannedAlerts"][0]["entityDisplayName"], "Alert when the workload is unavailable")
                self.assertEqual(preview["plannedAlerts"][0]["states"], ["Degraded", "Unhealthy"])
                self.assertEqual(preview["plannedAlerts"][0]["status"], "proposed")
                self.assertEqual(any(change["kind"] == "threshold" and change["basis"] == "userInput"
                                     for change in preview["delta"]), applied)
                if not applied:
                    self.assertIn("needs a supported time unit", preview["plan"])
                self.assertTrue(any(change["kind"] == "alert" and change["basis"] == "userInput"
                                    for change in preview["delta"]))
                await runner.shutdown()

    async def test_v2_resource_changes_keep_the_name_and_mark_old_answers_stale(self):
        store = self.make_stores()[0]["memory"]
        caller = Caller(OID, "Owner", "signed-in-user")
        health = FixtureHealthModels((SUB, GROUP, "live"), (SUB, GROUP, "design"))
        runner = TaskRunner(store, FakeAgent(delay=0), health)
        service = Builder(caller, store, runner, health)
        group = health.builder_groups()[0]["id"]
        first, second = health.builder_resources(group)[:2]
        state = await service.v2_start([], [first["id"]], group, "workload")
        sid = state["sessionId"]
        selection = {"workloadIds": ["api"], "outcomeIds": ["O_WEBSITE_AVAILABLE"],
                     "focusIds": ["O_WEBSITE_AVAILABLE"],
                     "selectedResourceTypes": state["planning"]["scope"]["selectedTypes"]}
        await service.v2_update(sid, selection, [{"questionId": "Q_CRITICAL_ROUTE",
                                                 "response": {"state": "answered", "value": "api-operation"}}], "one", 0)
        await wait_for_builder(runner, caller.owner, sid)
        before = await service.state(sid)
        replaced = await service.v2_start([], [second["id"]], group, "workload", sid)
        self.assertEqual(replaced["target"]["name"], before["target"]["name"])
        self.assertTrue(replaced["v2"]["baseline"])
        self.assertTrue(replaced["planning"]["answers"]["workload.criticalResult"]["stale"])
        self.assertNotIn("Q_WORKLOAD_COMPLETION", {node["id"] for node in replaced["planning"]["graph"]["nodes"]})
        self.assertTrue(any("previous answer" in gap.get("summary", "").lower()
                            for gap in replaced["planning"]["gaps"] if isinstance(gap, dict)))
        self.assertEqual(replaced["v2"]["preview"]["entities"][-1]["resourceId"], second["id"])
        await service.v2_navigate(sid, "review", "resource-model")
        preview = await service.preview(sessionId=sid, proposalSeq=replaced["proposal"]["seq"],
                                        proposalId="v2-model", ledgerCount=1)
        self.assertEqual(preview["structure"], "direct")
        self.assertIn("api-operation", preview["plan"])
        self.assertIn("stale", preview["plan"])
        await runner.shutdown()

    async def test_v2_accepts_escalated_evidence_and_clears_stale_dependent_answers(self):
        store = self.make_stores()[0]["memory"]
        caller = Caller(OID, "Owner", "signed-in-user")
        health = FixtureHealthModels((SUB, GROUP, "live"), (SUB, GROUP, "design"))
        runner = TaskRunner(store, FakeAgent(delay=0), health)
        service = Builder(caller, store, runner, health)
        group = health.builder_groups()[0]["id"]
        first, second = health.builder_resources(group)[:2]
        state = await service.v2_start([], [first["id"]], group, "workload")
        sid = state["sessionId"]
        task = await store.get_task(caller.owner, sid, state["analysis"]["seq"])
        task["result"]["questions"] = [{
            "id": "Q_EVIDENCE", "gap_refs": ["G_EVIDENCE"], "question": "Can the signal be checked?",
            "rationale": "It controls the signal.", "widget": {"type": "boolean"},
            "dependsOn": ["E_SIGNAL_VERIFICATION"],
        }]
        await store.save_task(caller.owner, sid, task)
        state = await service.state(sid)
        selection = state["planning"]["selection"]
        await service.v2_update(sid, selection, [{"questionId": "Q_EVIDENCE",
                                                  "response": {"state": "answered", "value": True}}], "evidence", 0)
        await wait_for_builder(runner, caller.owner, sid)
        await service.planning_answer(sid, "Q_LATENCY", {"state": "answered", "value": 3})
        replaced = await service.v2_start([], [second["id"]], group, "workload", sid)
        self.assertTrue(replaced["planning"]["answers"]["request.latencyLimit"]["stale"])
        await service.v2_update(sid, replaced["planning"]["selection"], [
            {"questionId": "Q_LATENCY", "response": {"state": "cleared"}}
        ], "clear", 2)
        await wait_for_builder(runner, caller.owner, sid)
        self.assertNotIn("request.latencyLimit", (await service.state(sid))["planning"]["answers"])
        await runner.shutdown()

    async def test_v2_keeps_a_previous_agent_answer_as_stale_without_asking_it_as_current(self):
        store = self.make_stores()[0]["memory"]
        caller = Caller(OID, "Owner", "signed-in-user")
        health = FixtureHealthModels((SUB, GROUP, "live"), (SUB, GROUP, "design"))
        runner = TaskRunner(store, FakeAgent(delay=0), health)
        service = Builder(caller, store, runner, health)
        group = health.builder_groups()[0]["id"]
        first, second = health.builder_resources(group)[:2]
        state = await service.v2_start([], [first["id"]], group, "workload")
        sid = state["sessionId"]
        selection = {"workloadIds": ["api"], "outcomeIds": ["O_WEBSITE_AVAILABLE"],
                     "focusIds": ["O_WEBSITE_AVAILABLE"],
                     "selectedResourceTypes": state["planning"]["scope"]["selectedTypes"]}
        await service.v2_update(sid, selection, [], "first", 0)
        await wait_for_builder(runner, caller.owner, sid)
        await service.planning_answer(sid, "Q_WORKLOAD_COMPLETION", {"state": "unknown"})
        replaced = await service.v2_start([], [second["id"]], group, "workload", sid)
        node = next(node for node in replaced["planning"]["graph"]["nodes"] if node["id"] == "Q_WORKLOAD_COMPLETION")
        self.assertIn("stale-scope", node["tags"])
        self.assertTrue(replaced["planning"]["answers"]["agent.q_workload_completion"]["stale"])
        self.assertFalse(any(edge["target"] == node["id"] for edge in replaced["planning"]["graph"]["edges"]))
        self.assertNotIn("O_WORKLOAD_QUESTIONS", {item["id"] for item in replaced["planning"]["graph"]["nodes"]})
        self.assertNotIn(node["id"], {item["id"] for item in replaced["v2"]["preview"]["requestForAnswers"]["questions"]})
        with self.assertRaises(BuilderInput):
            await service.v2_navigate(sid, "customize")
        with self.assertRaises(BuilderInput):
            await service.planning_answer(sid, node["id"], {"state": "answered", "value": "stored"})
        with self.assertRaises(BuilderInput):
            await service.v2_update(sid, replaced["planning"]["selection"], [
                {"questionId": node["id"], "response": {"state": "answered", "value": "stored"}}
            ], "stale-answer", 2)
        await service.v2_update(sid, replaced["planning"]["selection"], [
            {"questionId": node["id"], "response": {"state": "cleared"}}
        ], "clear-stale", 2)
        await wait_for_builder(runner, caller.owner, sid)
        self.assertNotIn("agent.q_workload_completion", (await service.state(sid))["planning"]["answers"])
        await runner.shutdown()

    async def test_v2_import_records_questions_and_responses_in_one_ledger_event(self):
        for label, store in self.make_stores()[0].items():
            with self.subTest(store=label):
                caller = Caller(OID, "Owner", "signed-in-user")
                health = FixtureHealthModels((SUB, GROUP, "live"), (SUB, GROUP, "design"))
                runner = TaskRunner(store, None, health)
                service = Builder(caller, store, runner, health)
                group = health.builder_groups()[0]["id"]
                state = await service.v2_start([], [health.builder_resources(group)[0]["id"]], group, "workload")
                sid = state["sessionId"]
                document = {"schema_version": "1.0.0", "questions": [{
                    "id": "Q_CUSTOM", "gap_refs": ["G_CUSTOM"], "question": "Is the result time-sensitive?",
                    "rationale": "It affects the signal.", "widget": {"type": "boolean"},
                    "response": {"state": "unknown"},
                }]}
                await service.planning_import(sid, document)
                events = await store.read_planning_events(caller.owner, sid)
                self.assertEqual(len(events), 1)
                self.assertEqual(events[0]["kind"], "import")
                self.assertEqual(await store.load_planning_imports(caller.owner, sid), [])
                restored = await Builder(caller, store, runner, health).state(sid)
                self.assertTrue(restored["v2"]["needsUpdate"])
                self.assertEqual(restored["planning"]["answers"]["imported.q_custom"]["state"], "unknown")
                self.assertTrue(any(node["id"] == "Q_CUSTOM" for node in restored["planning"]["graph"]["nodes"]))

    async def test_v2_creation_reports_whether_an_incomplete_write_is_active(self):
        store = self.make_stores()[0]["memory"]
        caller = Caller(OID, "Owner", "signed-in-user")
        health = FixtureHealthModels((SUB, GROUP, "live"), (SUB, GROUP, "design"))
        service = Builder(caller, store, TaskRunner(store, None, health), health)
        group = health.builder_groups()[0]["id"]
        state = await service.v2_start([], [health.builder_resources(group)[0]["id"]], group, "workload")
        sid = state["sessionId"]
        await store.claim_creation(caller.owner, sid, 1, {
            "marker": "test", "proposalId": "v2-model", "target": state["target"],
            "digest": "test", "at": "2026-12-01T00:00:00Z", "monitoringScopes": [],
        })
        for active in (True, False):
            with self.subTest(active=active), mock.patch.object(builder_apply, "creation_running", return_value=active):
                creation = (await service.state(sid))["creation"]
                self.assertEqual(creation["status"], "creating")
                self.assertEqual(creation["inProgress"], active)

    async def prepared(self, store):
        caller = Caller(OID, "Owner", "signed-in-user")
        sid = (await store.create_session(caller.owner, "Workload"))["id"]
        health = FixtureHealthModels((SUB, GROUP, "live"), (SUB, GROUP, "design"))
        runner = TaskRunner(store, None, health)
        builder = Builder(caller, store, runner, health)
        target = {"subscriptionId": SUB, "resourceGroup": GROUP, "name": "resource-model", "location": "northeurope"}
        resources = health.builder_resources(health.builder_groups()[0]["id"])
        for item in resources[:2]:
            item["availabilityState"] = "Available"
        analysis = {"phase": "analyze", "resources": resources}
        result = builder_result(analysis)
        task = {"type": "design", "status": "done", "target": target}
        await store.create_task(caller.owner, sid, {**task, "builder": analysis, "result": result})
        proposal = {**analysis, "phase": "propose", "rows": result["rows"], "analysisSeq": 1}
        alternatives = builder_result(proposal)
        await store.create_task(caller.owner, sid, {**task, "builder": proposal, "result": alternatives})
        proposal_id = alternatives["proposals"][0]["id"]
        return builder, sid, proposal_id, [r["id"] for r in resources[:2]]

    async def test_monitoring_grants_require_session_owner_current_receipt_and_same_live_identity(self):
        store = self.make_stores()[0]["memory"]
        builder, sid, design, _ = await self.prepared(store)
        users = [Caller("another", "Other", "other-token"),
                 Caller(OID, "Other directory", "other-directory-token", tenant_id=SUB, in_home_tenant=False)]
        with mock.patch.object(builder.user, "grant_monitoring_reader") as grant:
            with self.assertRaises(BuilderInput):
                await builder.grant_monitoring(sid, 2, True)
            await builder.create(sid, 2, design, True)
            for user in users:
                with self.subTest(owner=user.owner), self.assertRaises(BuilderInput):
                    await Builder(user, store, builder.runner, builder.user).grant_monitoring(sid, 2, True)
            for seq, confirm in [(1, True), (3, True), (2, False)]:
                with self.subTest(seq=seq, confirm=confirm), self.assertRaises(BuilderInput):
                    await builder.grant_monitoring(sid, seq, confirm)
            parent = builder.user.builder_parent(SUB, GROUP, "resource-model")
            for changed in [None, {**parent, "identity": {"principalId": "different"}},
                            {**parent, "tags": {builder_apply.OWNER_TAG: "replaced"}}]:
                with self.subTest(parent=changed), mock.patch.object(builder.user, "builder_parent", return_value=changed):
                    with self.assertRaises(BuilderInput):
                        await builder.grant_monitoring(sid, 2, True)
            grant.assert_not_called()

    async def test_only_failed_resource_is_retried_and_recorded_grants_restore(self):
        for label, store in self.make_stores()[0].items():
            with self.subTest(store=label):
                builder, sid, design, scopes = await self.prepared(store)
                result = await builder.create(sid, 2, design, True)
                principal = result["creation"]["principalId"]
                denied = HttpResponseError(response=SimpleNamespace(status_code=403, reason="Forbidden"))
                with mock.patch.object(builder.user, "grant_monitoring_reader",
                                       side_effect=["first-role", denied, "second-role"]) as grant:
                    partial = (await builder.grant_monitoring(sid, 2, True))["creation"]
                    self.assertEqual(partial["status"], "created")
                    reports = partial["monitoringAccess"]
                    self.assertEqual(reports[scopes[0]]["assignmentId"], "first-role")
                    self.assertEqual(reports[scopes[1]]["status"], "failed")
                    self.assertIn("permission", reports[scopes[1]]["message"])
                    restored = Builder(builder.caller, store, builder.runner, builder.user)
                    self.assertEqual((await restored.state(sid))["creation"], partial)
                    finished = (await restored.grant_monitoring(sid, 2, True))["creation"]
                    # A concurrent attempt that was denied before replication can append its outcome later.
                    await store.append_apply(builder.owner, sid, 2, reports[scopes[1]])
                    again = (await restored.grant_monitoring(sid, 2, True))["creation"]
                    self.assertEqual(finished, again)
                    self.assertEqual({scope: row["assignmentId"] for scope, row in finished["monitoringAccess"].items()},
                                     dict(zip(scopes, ["first-role", "second-role"])))
                    self.assertEqual(grant.call_args_list,
                                     [mock.call(SUB, principal, scope) for scope in [*scopes, scopes[1]]])

    async def test_restoring_workload_shows_recorded_activity_for_this_analysis_only(self):
        store = self.make_stores()[0]["memory"]
        builder, sid, _, _ = await self.prepared(store)
        for task, kind, seq, summary, payload in [
            (1, "status", 1, "Task started", {}),
            (1, "text", 2, "Private assistant text", {}),
            (1, "tool_call", 3, "Query metrics", {"callId": "a", "name": "monitor_metrics_query",
                "arguments": '{"resource":"orders-api","Authorization":"unneeded"}'}),
            (1, "tool_result", 4, "Query metrics succeeded", {"callId": "a", "name": "monitor_metrics_query",
                "size": 230, "ok": True, "detail": "CPU · average 3.5", "raw": "unneeded"}),
            (1, "status", 5, "Foundry stopped", {"responseId": "r1", "usage": {"totalTokens": 532, "outputTokens": 15}}),
            (1, "status", 6, "Repeated snapshot", {"responseId": "r1", "usage": {"totalTokens": 532, "outputTokens": 15}}),
            (1, "status", 7, "Foundry finished", {"responseId": "r2", "usage": {"totalTokens": 113}}),
            (2, "status", 1, "Another task", {}),
        ]:
            await store.append_event(builder.owner, sid, task, {
                "seq": seq, "ts": "2026-11-19T10:00:00Z", "kind": kind, "summary": summary, "payload": payload})
        state = await builder.state(sid)
        steps = state["analysis"]["activity"]
        self.assertEqual([s["seq"] for s in steps], [1, 3, 4, 5, 6, 7])
        self.assertEqual(steps[1]["resource"], "orders-api")
        self.assertEqual(steps[1]["payload"]["callId"], steps[2]["payload"]["callId"])
        self.assertEqual(steps[2]["payload"]["detail"], "CPU · average 3.5")
        self.assertNotIn("unneeded", str(steps))
        self.assertEqual(state["analysis"]["usage"], {"totalTokens": 645})
        self.assertNotIn("usage", state["proposal"])
        self.assertEqual([e["summary"] for e in state["proposal"]["activity"]], ["Another task"])

    async def test_grant_scopes_are_pinned_and_older_receipts_require_the_same_approved_diff(self):
        store = self.make_stores()[0]["memory"]
        builder, sid, design, scopes = await self.prepared(store)
        creation = (await builder.create(sid, 2, design, True))["creation"]
        with mock.patch.object(builder_design, "preview", side_effect=AssertionError("Recompiled an approved grant")):
            self.assertEqual((await builder.state(sid))["creation"]["monitoringScopes"], scopes)

        legacy = {key: value for key, value in creation.items() if key != "monitoringScopes"}
        await store.append_apply(builder.owner, sid, 2, legacy)
        self.assertEqual((await builder.state(sid))["creation"]["monitoringScopes"], scopes)
        proposal = await store.get_task(builder.owner, sid, 2)
        proposal["builder"]["rows"][0]["impact"] = "Limited"
        await store.save_task(builder.owner, sid, proposal)
        self.assertEqual((await builder.state(sid))["creation"]["monitoringScopes"], [])
        self.assertEqual((await builder.open_model(sid, 2))["target"], creation["target"])
        with self.assertRaises(BuilderInput):
            await builder.grant_monitoring(sid, 2, True)

    async def test_completed_model_tour_uses_the_creation_receipt(self):
        store = self.make_stores()[0]["memory"]
        builder, sid, design, _ = await self.prepared(store)
        with self.assertRaises(BuilderInput):
            await builder.open_model(sid, 2, "created")
        receipt = (await builder.create(sid, 2, design, True))["creation"]
        proposal = await store.get_task(builder.owner, sid, 2)
        proposal["target"] = {**proposal["target"], "name": "a-different-model"}
        await store.save_task(builder.owner, sid, proposal)
        restored = Builder(builder.caller, store, builder.runner, builder.user)
        with self.assertRaises(BuilderInput):
            await restored.open_model(sid, 1, "created")
        for tour, extra in [(None, {}), ("created", {"tour": "created"})]:
            with self.subTest(tour=tour):
                self.assertEqual(await restored.open_model(sid, 2, tour), {"target": receipt["target"], **extra})

    async def test_v3_unified_lifecycle_dynamic_workloads_steering_shuffle_reopen_and_apply(self):
        for group_name, composition, lens in (
            ("rg-web-stack", "r4-1", "graph75"),
            ("rg-event-pipeline", "r4-3", "balanced"),
            ("rg-ai-stack", "r4-6", "inputs70"),
        ):
            with self.subTest(stack=group_name, composition=composition):
                store = self.make_stores()[0]["memory"]
                caller = Caller(OID, "Owner", "signed-in-user")
                health = FixtureHealthModels((SUB, GROUP, "live"), (SUB, GROUP, "design"))
                runner = TaskRunner(store, FakeAgent(delay=0), health)
                service = Builder(caller, store, runner, health)
                group = next(g["id"] for g in health.builder_groups() if g["name"] == group_name)
                resources = health.builder_resources(group)
                state = await service.v3_start(
                    [], [r["id"] for r in resources], group, f"hm-{group_name}", autoAnalyze=True,
                )
                sid = state["sessionId"]
                await wait_for_builder(runner, caller.owner, sid)
                state = await service.state(sid, "v3")
                self.assertEqual(state["version"], "v3")
                self.assertFalse(state["v3"]["baseline"])
                self.assertTrue(state["v3"]["suggestedWorkloads"])
                self.assertTrue(state["v3"]["suggestedOutcomes"])
                self.assertGreaterEqual(len(state["v3"]["executionSteps"]), 3)
                self.assertTrue(state["v3"]["questionTargets"])
                self.assertTrue(state["v3"]["openQuestionIdsByNode"])
                self.assertGreater(state["v3"]["readiness"]["score"], 0)
                for entity in state["v3"]["preview"]["entities"]:
                    self.assertIn(entity["provenance"], ("azure_verified", "inferred", "user_provided", "uncertain", "needs_input"))

                # Steer with dynamic workload/outcome IDs, free-text instruction, and a batch edit.
                first_workload = state["v3"]["suggestedWorkloads"][0]["id"]
                first_outcome = state["v3"]["suggestedOutcomes"][0]["id"]
                target_node = state["v3"]["preview"]["entities"][-1]["name"]
                steered = await service.steer(
                    sessionId=sid,
                    instruction="Prioritize strict latency and keep alerts concise.",
                    intent="latency",
                    targetNodeIds=[target_node],
                    selection={"workloadIds": [first_workload], "outcomeIds": [first_outcome]},
                    edits=[{"questionId": "Q_WORKLOAD_COMPLETION", "response": {"state": "answered", "value": "stored"}}],
                    requestId="steer-1",
                    expectedLedgerCount=state["planning"]["ledgerCount"],
                )
                await wait_for_builder(runner, caller.owner, sid)
                state = await service.state(sid, "v3")
                self.assertFalse(state["v3"]["needsUpdate"])
                self.assertEqual(state["planning"]["selection"]["workloadIds"], [first_workload])
                self.assertEqual(state["planning"]["selection"]["outcomeIds"], [first_outcome])
                self.assertEqual(state["planning"]["answers"]["agent.q_workload_completion"]["value"], "stored")
                self.assertTrue(state["v3"]["steering"])
                decision_entry = next(
                    evt for evt in state["v3"]["activityEvents"]
                    if evt["kind"] == "decision" and evt["questionId"] == "Q_WORKLOAD_COMPLETION"
                )
                self.assertTrue(decision_entry["editable"])
                self.assertFalse(decision_entry["replaced"])

                # Shuffle pressing gaps without triggering an unnecessary agent run or blocking review.
                before_order = [gap["questionId"] for gap in state["v3"]["pressingGaps"]]
                shuffled = await service.steer(sessionId=sid, shuffle=True, requestId="steer-shuffle")
                self.assertFalse(shuffled["v3"]["needsUpdate"])
                self.assertEqual(shuffled["v3"]["shuffleCursor"], 1)
                if len(before_order) > 1:
                    self.assertNotEqual([gap["questionId"] for gap in shuffled["v3"]["pressingGaps"]], before_order)

                # Reopen prior decision by decisionId, then replace it and verify history tracking.
                reopened = await service.steer(
                    sessionId=sid, editDecisionId=decision_entry["decisionId"], requestId="steer-reopen",
                )
                self.assertFalse(reopened["v3"]["needsUpdate"])
                self.assertEqual(reopened["v3"]["reopenedQuestionId"], "Q_WORKLOAD_COMPLETION")
                await service.steer(
                    sessionId=sid,
                    editDecisionId=decision_entry["decisionId"],
                    edits=[{"questionId": "Q_WORKLOAD_COMPLETION", "response": {"state": "answered", "value": "downstream"}}],
                    requestId="steer-replace",
                )
                await wait_for_builder(runner, caller.owner, sid)
                state = await service.state(sid, "v3")
                decisions = [
                    evt for evt in state["v3"]["activityEvents"]
                    if evt["kind"] == "decision" and evt["questionId"] == "Q_WORKLOAD_COMPLETION"
                ]
                self.assertEqual(len(decisions), 2)
                self.assertEqual(decisions[0]["value"], "downstream")
                self.assertEqual(decisions[0]["previousValue"], "stored")
                self.assertFalse(decisions[0]["replaced"])
                self.assertTrue(decisions[1]["replaced"])

                # Navigate to review with lens + composition persisted, preview, and apply cleanly.
                reviewed = await service.v2_navigate(
                    sid, "review", reviewFrom="active", lens=lens, composition=composition,
                )
                self.assertEqual(reviewed["v3"]["lens"], lens)
                self.assertEqual(reviewed["v3"]["composition"], composition)
                ledger_count = reviewed["planning"]["ledgerCount"]
                preview = await service.preview(
                    sessionId=sid, proposalSeq=reviewed["proposal"]["seq"],
                    proposalId="v2-model", ledgerCount=ledger_count,
                )
                self.assertEqual(preview["structure"], "planned")
                created = await service.create(
                    sid, reviewed["proposal"]["seq"], "v2-model", True, ledger_count,
                )
                self.assertEqual(created["creation"]["status"], "created")
                self.assertEqual(created["v3"]["readiness"]["score"], 10)
                self.assertEqual(created["v3"]["readiness"]["maturity"], "applied")
                await runner.shutdown()
