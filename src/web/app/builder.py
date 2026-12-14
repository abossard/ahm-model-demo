"""Turn deliberate builder actions into owner-scoped Tasks. Only creation writes to Azure."""

import asyncio
import hashlib
import json
import uuid
import weakref

from azure.core.exceptions import AzureError

import activity
import builder_apply
import builder_design
import model_diff
import planning_graph
from config import INSTRUCTION_MAX_CHARS, MAX_BUILDER_RESOURCES
from contracts.show_me import catalog_problem, plain_result
from sessions_store import utc_now


class BuilderInput(ValueError):
    """A correction the person can make in the builder."""


def group_of(resource_id):
    parts = resource_id.split("/")
    if len(parts) < 9 or parts[0] or parts[1].lower() != "subscriptions" or parts[3].lower() != "resourcegroups" or parts[5].lower() != "providers":
        raise BuilderInput("Choose resources from the Azure resource list.")
    return "/".join(parts[:5]).lower()


INTERACTIVE_VERSIONS = ("v2", "v3")
ALL_VERSIONS = ("v1", "v2", "v3")


def _session_version(tasks):
    for task in reversed(tasks):
        version = task.get("builder", {}).get("version")
        if version in INTERACTIVE_VERSIONS:
            return version
    return "v1"


def reviewed_workload(state, analysis_seq, rows):
    analysis = state.get("analysis", {})
    version = analysis.get("builder", {}).get("version")
    if version in INTERACTIVE_VERSIONS:
        raise BuilderInput(f"Use the {version.upper()} builder to update this Session.")
    if analysis.get("seq") != analysis_seq or analysis.get("status") != "done" or state.get("creation"):
        raise BuilderInput("Reopen the completed workload analysis before changing the plan.")
    original = {r["resourceId"] for r in analysis["result"]["rows"]}
    selected = {r["resourceId"] for r in rows}
    if not selected or len(selected) != len(rows) or not selected <= original:
        raise BuilderInput("Include at least one analyzed resource and use each resource at most once.")
    resources = [r for r in analysis["builder"]["resources"] if r["id"] in selected]
    names = {r["id"]: r["name"] for r in resources}
    if any(not row["purpose"].strip() or not row["purpose"].isprintable() for row in rows):
        raise BuilderInput("Describe the workload role of each included resource.")
    reviewed = {"rows": [{**r, "displayName": names[r["resourceId"]], "purpose": r["purpose"].strip()} for r in rows],
                "resources": resources}
    if "plan" in analysis["result"]:
        reviewed["plan"] = builder_design.confirmed_plan(plain_result(analysis["result"])["plan"], selected)
        selected_ids = {arm.casefold() for arm in selected}
        reviewed["metrics"] = [m for m in analysis["result"]["metrics"] if m["resourceId"].casefold() in selected_ids]
    return analysis, reviewed


SENSITIVE_ARG_KEYS = frozenset({
    "authorization", "token", "accesstoken", "refreshtoken", "idtoken",
    "bearer", "secret", "password", "apikey", "cookie", "nonce",
})


def _clean_tool_args(value):
    if isinstance(value, dict):
        return {
            key: _clean_tool_args(item)
            for key, item in value.items()
            if key.lower().replace("-", "").replace("_", "") not in SENSITIVE_ARG_KEYS
        }
    if isinstance(value, list):
        return [_clean_tool_args(item) for item in value]
    return activity.scrub(value)


def builder_activity(events):
    """Replay the common ActivityEvent format, keeping redacted tool parameters for every tool call."""
    steps, usage_by_response = [], {}
    for event in events:
        if event["kind"] == "text":
            continue
        source = event.get("payload") or {}
        payload = {key: source[key] for key in (
            "callId", "name", "ok", "size", "detail", "problems", "usage", "code", "reason", "resultKind",
            "attempt", "of", "waitSeconds", "message",
        ) if key in source}
        step = {key: event[key] for key in ("seq", "ts", "kind", "summary")}
        if event["kind"] == "tool_call":
            raw_args = source.get("arguments")
            args = activity.parse_arguments(raw_args)
            if source.get("name") in ("monitor_metrics_query", "monitor_metrics_definitions"):
                if resource := source.get("resource") or activity.lookup(args)("resource"):
                    step["resource"] = payload["resource"] = resource
            if args:
                cleaned = _clean_tool_args(args)
                if cleaned:
                    payload["arguments"] = activity.clip(json.dumps(cleaned, ensure_ascii=False), activity.ARGUMENT_LIMIT)
            elif isinstance(raw_args, str) and raw_args.strip():
                payload["arguments"] = activity.clip(activity.redact(raw_args), activity.ARGUMENT_LIMIT)
        if "usage" in payload:
            # Terminal snapshots are cumulative for one Foundry response. A retry may open a second response.
            usage_by_response[source.get("responseId") or event["seq"]] = payload["usage"]
        steps.append({**step, "payload": payload})
    result = {"activity": steps}
    if usage_by_response:
        records = list(usage_by_response.values())
        result["usage"] = {key: sum(r[key] for r in records) for key in set.intersection(*(set(r) for r in records))}
    return result


def planning_writable(state):
    if state.get("version") in INTERACTIVE_VERSIONS and (state.get("creation") or state.get("updating")):
        raise BuilderInput("Planning cannot change while the model is being updated or created.")


class Builder:
    _session_writes = weakref.WeakValueDictionary()

    def __init__(self, caller, store, runner, health):
        self.owner = caller.owner
        self.caller = caller
        self.store = store
        self.runner = runner
        self.user = health.as_user(caller)

    async def perform(self, action_name, arguments):
        if "showMeHandles" in arguments and (problem := catalog_problem(arguments["showMeHandles"])):
            raise BuilderInput(problem)
        action = getattr(self, action_name)
        sid = arguments.get("sessionId")
        if not sid or action_name not in {
            "analyze", "revise", "propose", "create", "planning_scope",
            "planning_answer", "planning_clear_answer", "planning_import",
            "v2_start", "v3_start", "v2_update", "v2_navigate", "steer",
        }:
            return await action(**arguments)
        # The web app runs one replica. A second tab must observe the first tab's new Task or
        # creation claim before it can act on the same proposal. Reads can still show progress.
        lock = self._session_writes.setdefault((self.owner, sid), asyncio.Lock())
        async with lock:
            return await action(**arguments)

    async def inventory(self, groupId=None):
        if groupId:
            return {"resources": await asyncio.to_thread(self.user.builder_resources, groupId)}
        return {"groups": await asyncio.to_thread(self.user.builder_groups)}

    async def state(self, sessionId=None, version=None):
        if not sessionId:
            return {"sessionId": None, **({"version": version} if version else {})}
        if not await self.store.get_session(self.owner, sessionId):
            raise BuilderInput("This builder session is unavailable.")
        state = {"sessionId": sessionId}
        tasks = await self.store.list_tasks(self.owner, sessionId)
        actual_version = _session_version(tasks)
        interactive = actual_version in INTERACTIVE_VERSIONS
        if version and version != actual_version:
            raise BuilderInput("This Session belongs to another builder version.")
        for task in tasks:
            phase = task.get("builder", {}).get("phase")
            if phase not in ("analyze", "propose"):
                continue
            task = await self.runner.settled(self.owner, sessionId, task)
            if interactive and task.get("builder", {}).get("version") in INTERACTIVE_VERSIONS and phase == "analyze":
                state["target"] = task["target"]
                if task.get("status") in ("queued", "running"):
                    state["updating"] = task
                    state.pop("failedRevision", None)
                elif task.get("status") == "failed":
                    state["failedRevision"] = task
                    state.pop("updating", None)
                elif task.get("status") == "done":
                    state["analysis"] = task
                    state.pop("updating", None)
                    state.pop("failedRevision", None)
                continue
            state.pop("failedRevision", None)
            if phase == "analyze":
                state.pop("proposal", None)
                if task["builder"].get("revision") and task.get("status") == "failed" and "analysis" in state:
                    state["failedRevision"] = task
                    continue
            state["analysis" if phase == "analyze" else "proposal"] = task
            state["target"] = task["target"]
        if "analysis" in state:
            analysis = state["analysis"]
            if analysis.get("result", {}).get("kind") == "builderAnalysis":
                names = {r["id"]: r["name"] for r in analysis["builder"]["resources"]}
                result = analysis["result"]
                analysis = {**analysis, "result": {**result, "rows": [
                    {**row, "displayName": names[row["resourceId"]]} for row in result["rows"]
                ]}}
            state["analysis"] = analysis
        for phase in ("analysis", "proposal", "failedRevision", "updating"):
            if task := state.get(phase):
                events = await self.store.read_events(self.owner, sessionId, task["seq"])
                state[phase] = {**task, **builder_activity(events)}
        if "proposal" in state:
            creation = await builder_apply.creation_status(self.store, self.owner, sessionId, state["proposal"]["seq"])
            if creation:
                state["creation"] = creation
                if creation["status"] == "created" and "monitoringScopes" not in creation:
                    # Older receipts stored the digest of the approved Azure writes.
                    intent = await self.store.get_creation(self.owner, sessionId, state["proposal"]["seq"])
                    try:
                        changes = builder_design.preview(state["proposal"], creation["proposalId"])["diff"]["changes"]
                        matching = builder_apply.change_digest(changes) == intent["digest"]
                        scopes = builder_design.monitoring_scopes(changes) if matching else []
                    except (KeyError, TypeError, ValueError):
                        scopes = []
                    state["creation"] = {**creation, "monitoringScopes": scopes}
        events = await self.store.read_planning_events(self.owner, sessionId)
        imports = await self.store.load_planning_imports(self.owner, sessionId)
        planning = planning_graph.project({**state, "tasks": tasks}, events, imports)
        analysis = state.get("analysis")
        state["planning"] = {
            **planning,
            "sessionId": sessionId,
            "analysisSeq": analysis.get("seq") if analysis else None,
            "ledgerCount": len(events),
            "scope": {
                "workloadClass": planning["selection"]["workloadId"],
                "workloadClasses": planning["selection"].get("workloadIds", []),
                "architectureFlavor": planning["selection"]["architectureId"],
                "architectureFlavors": planning["selection"].get("architectureFlavors", {}),
                "outcomeId": planning["selection"].get("outcomeId"),
                "outcomeIds": planning["selection"].get("outcomeIds", []),
                "focusId": planning["selection"].get("focusId") or planning["selection"].get("outcomeId"),
                "focusIds": planning["selection"].get("focusIds") or planning["selection"].get("outcomeIds", []),
                "selectedTypes": planning["selection"]["selectedResourceTypes"],
            },
        }
        if interactive and (analysis := state.get("analysis")):
            proposal = builder_design.v2_proposal(analysis)
            creation = await builder_apply.creation_status(self.store, self.owner, sessionId, proposal["seq"])
            if creation:
                state["creation"] = {
                    **creation, "inProgress": creation["status"] == "creating"
                    and builder_apply.creation_running(self.owner, sessionId, proposal["seq"]),
                }
            saved = await self.store.load_builder_v2(self.owner, sessionId) or {}
            model_seq = planning_graph.model_ledger_seq(events)
            needs_update = (
                analysis["builder"].get("planningLedgerCount", 0) < model_seq
                or "failedRevision" in state
            )
            if not needs_update and "updating" not in state:
                proposal["builder"].update(
                    planningAnswers=planning["answers"],
                    planningScopeHash=planning["scopeHash"],
                    planningGaps=planning["gaps"],
                    planningRequestForAnswers=planning["requestForAnswers"],
                )
            state["proposal"] = proposal
            pending = next((event for event in reversed(events)
                            if event.get("kind") in ("batch", "steer") and event.get("payload")), None)
            preview_data = builder_design.preview(proposal, "v2-model")
            v3_meta = builder_design.v3_projection(state, preview_data, planning)
            default_stage = "active" if actual_version == "v3" else "resource-model"
            pending_update = (
                {**pending["payload"], "requestId": pending["requestId"], "expectedLedgerCount": pending["seq"] - 1}
                if needs_update and pending and pending["seq"] > analysis["builder"].get("planningLedgerCount", 0)
                else None
            )
            state["version"] = actual_version
            v2_block = {
                "stage": saved.get("stage", default_stage),
                "reviewFrom": saved.get("reviewFrom", default_stage),
                "baseline": bool(analysis["builder"].get("baseline")),
                "needsUpdate": needs_update,
                "preview": preview_data,
                **v3_meta,
                **({"pendingUpdate": pending_update} if pending_update else {}),
            }
            state["v2"] = v2_block
            state["v3"] = {
                **v2_block,
                "lens": saved.get("lens", "balanced"),
                "composition": saved.get("composition", "r4-1"),
                "suggestedWorkloads": planning["suggestedWorkloads"],
                "suggestedOutcomes": planning["suggestedOutcomes"],
                "pressingGaps": planning["pressingGaps"],
                "shuffleCursor": planning["shuffleCursor"],
                "steering": planning["steering"],
                "activityEvents": planning["activityEvents"],
                "reopenedQuestionId": planning["reopenedQuestionId"],
            }
        return state

    async def _resolve_scope(self, groupIds, resourceIds, destinationGroupId, modelName):
        model_name = builder_apply.model_name(modelName)
        groups = {g["id"].lower(): g for g in (await self.inventory())["groups"]}
        destination = groups.get(destinationGroupId.lower())
        if not destination:
            raise BuilderInput("Choose a destination resource group you can access.")
        selected_groups = {g.lower() for g in groupIds}
        wanted = {r.lower() for r in resourceIds}
        sources = selected_groups | {group_of(r) for r in wanted}
        if not sources or not sources <= groups.keys():
            raise BuilderInput("Select an available resource or resource group.")
        if any(groups[g]["subscriptionId"].lower() != destination["subscriptionId"].lower() for g in sources):
            raise BuilderInput("Choose resources and a destination in the same subscription.")
        resources = []
        for group in sorted(sources):
            available = (await self.inventory(groups[group]["id"]))["resources"]
            resources.extend(r for r in available if group in selected_groups or r["id"].lower() in wanted)
            if len(resources) > MAX_BUILDER_RESOURCES:
                raise BuilderInput(f"Select up to {MAX_BUILDER_RESOURCES} resources. Choose individual resources in larger groups.")
        if not resources or wanted - {r["id"].lower() for r in resources}:
            raise BuilderInput("A selected resource is unavailable. Refresh the resource selection.")
        location = await asyncio.to_thread(self.user.builder_location, destination["subscriptionId"], destination["location"])
        target = {"name": model_name, "subscriptionId": destination["subscriptionId"], "resourceGroup": destination["name"], "location": location}
        return target, resources

    async def analyze(self, groupIds, resourceIds, destinationGroupId, modelName, sessionId=None, showMeHandles=None):
        target, resources = await self._resolve_scope(groupIds, resourceIds, destinationGroupId, modelName)
        if sessionId:
            previous = await self.state(sessionId)
            if "analysis" not in previous or previous.get("creation") or previous.get("version") in INTERACTIVE_VERSIONS:
                raise BuilderInput("Start a new builder session for this workload.")
        else:
            sessionId = (await self.store.create_session(self.owner, f"Build {modelName}"))["id"]
        builder = {"phase": "analyze", "planVersion": 2, "resources": resources, "groupIds": groupIds,
                   "resourceIds": resourceIds, "destinationGroupId": destinationGroupId, "modelName": modelName}
        await self.start(sessionId, target, builder, showMeHandles)
        return await self.state(sessionId)

    async def switch_version(self, version, sessionId=None):
        if version not in ALL_VERSIONS:
            raise BuilderInput("Choose a builder version.")
        if sessionId:
            await self.state(sessionId, version)
            if self.runner.is_running(self.owner, sessionId):
                raise BuilderInput("Wait for the current builder operation to finish.")
        return {"sessionId": sessionId, "version": version}

    async def v3_start(self, groupIds, resourceIds, destinationGroupId, modelName, sessionId=None, autoAnalyze=False):
        return await self.v2_start(
            groupIds, resourceIds, destinationGroupId, modelName,
            sessionId=sessionId, version="v3", autoAnalyze=autoAnalyze,
        )

    async def v2_start(self, groupIds, resourceIds, destinationGroupId, modelName, sessionId=None, version="v2", autoAnalyze=False):
        if version not in INTERACTIVE_VERSIONS:
            raise BuilderInput("Choose V2 or V3 for interactive builder sessions.")
        previous = await self.state(sessionId, version) if sessionId else None
        if previous and (previous.get("creation") or previous.get("updating")):
            raise BuilderInput("Finish the current operation before changing the resources.")
        target, resources = await self._resolve_scope(groupIds, resourceIds, destinationGroupId, modelName)
        if previous:
            source = previous["analysis"]["builder"]
            if (source.get("modelName") == modelName
                    and source.get("destinationGroupId", "").casefold() == destinationGroupId.casefold()):
                target = previous["target"]
        else:
            sessionId = (await self.store.create_session(self.owner, f"Build {modelName}"))["id"]
        events = await self.store.read_planning_events(self.owner, sessionId)
        ids = [resource["id"] for resource in resources]
        suggested_workloads, suggested_outcomes = planning_graph.derive_inventory_suggestions(resources)
        rows = [{
            "resourceId": resource["id"],
            "displayName": resource["name"],
            "purpose": "Selected Azure resource; its workload role is not specified.",
            "impact": "Standard",
            "provenance": "azure_verified" if resource.get("availabilityState") else "needs_input",
        } for resource in resources]
        result = {
            "kind": "builderAnalysis",
            "summary": "Monitor the selected Azure resources.",
            "rows": rows,
            "metrics": [],
            "suggestedWorkloads": suggested_workloads,
            "suggestedOutcomes": suggested_outcomes,
            "executionSteps": [
                {"id": "discover-inventory", "label": "Read selected Azure resources", "status": "done",
                 "detail": f"Loaded {len(resources)} selected resource(s)."},
                {"id": "derive-topology", "label": "Compile resource baseline", "status": "done",
                 "detail": f"Prepared resource-only baseline with {len(suggested_workloads)} suggested workload(s)."},
                {"id": "rank-gaps", "label": "Identify initial decisions", "status": "done",
                 "detail": "Ready for workload outcomes, node decisions, or direct review."},
            ],
            "plan": {
                "objective": "Show the availability of the selected Azure resources.",
                "flows": [{
                    "id": "flow-baseline",
                    "name": "Resource availability",
                    "objective": "Show reported resource availability.",
                    "failureScenario": "A resource outage can affect the workload.",
                    "provenance": "inferred",
                    "components": [{"id": "comp-baseline", "name": "Selected resources", "resourceIds": ids,
                                    "signal": "Azure Resource Health where a reading is available.",
                                    "provenance": "azure_verified"}],
                }],
                "decisions": [{"choice": "Include the selected resources",
                               "reason": "Azure inventory identifies the selected resources.",
                               "basis": "inventory", "resourceIds": ids}],
                "gaps": ["Workload outcomes and custom signals have not been defined."],
            },
        }
        source = {"phase": "analyze", "version": version, "baseline": True, "planVersion": 2,
                  "resources": resources, "groupIds": groupIds, "resourceIds": resourceIds,
                  "destinationGroupId": destinationGroupId, "modelName": modelName,
                  "planningLedgerCount": len(events)}
        now = utc_now()
        fields = {"type": "design", "status": "done", "target": target,
                  "workload": {"resourceGroup": target["resourceGroup"]}, "instruction": "",
                  "builder": source, "result": result, "createdAt": now, "finishedAt": now}
        problems = model_diff.validate_result(result) or builder_design.validate({"seq": 1, **fields}, result)
        if problems:
            raise BuilderInput(f"The resource model could not be compiled: {problems[0]}")
        task = await self.store.create_task(self.owner, sessionId, fields)
        await self.store.save_task(self.owner, sessionId, task)
        default_stage = "active" if version == "v3" else "resource-model"
        saved = await self.store.load_builder_v2(self.owner, sessionId) or {}
        await self.store.save_builder_v2(self.owner, sessionId, {
            **saved, "stage": default_stage, "reviewFrom": default_stage,
        })
        state = await self.state(sessionId, version)
        if autoAnalyze:
            return await self._launch_interactive_analysis(
                sessionId, version, f"init-{uuid.uuid4().hex[:12]}", "",
            )
        return state

    async def v2_navigate(self, sessionId, stage, reviewFrom=None, lens=None, composition=None):
        state = await self.state(sessionId)
        version = state.get("version")
        if version not in INTERACTIVE_VERSIONS:
            raise BuilderInput("This Session belongs to another builder version.")
        allowed = {"resources", "resource-model", "workload", "customize", "active", "review"}
        if stage not in allowed or (reviewFrom is not None and reviewFrom not in allowed - {"resources", "review"}):
            raise BuilderInput("Choose an available builder stage.")
        if lens is not None and lens not in ("graph75", "balanced", "inputs70"):
            raise BuilderInput("Choose an available split lens.")
        if composition is not None and composition not in ("r4-1", "r4-2", "r4-3", "r4-4", "r4-5", "r4-6"):
            raise BuilderInput("Choose an available builder composition.")
        if state.get("updating") or (stage == "review" and state["v2"]["needsUpdate"]):
            raise BuilderInput("Finish or retry the pending update before continuing.")
        if stage == "customize" and state["v2"]["baseline"] and (
            state["planning"]["scope"]["workloadClasses"] or state["planning"]["scope"]["outcomeIds"]
        ):
            raise BuilderInput("Update the saved workload context for these resources before customizing.")
        if state.get("creation") and stage != "review":
            raise BuilderInput("The model creation has already started.")
        saved = await self.store.load_builder_v2(self.owner, sessionId) or {}
        await self.store.save_builder_v2(self.owner, sessionId, {
            **saved, "stage": stage,
            **({"reviewFrom": reviewFrom} if reviewFrom is not None else {}),
            **({"lens": lens} if lens is not None else {}),
            **({"composition": composition} if composition is not None else {}),
        })
        return await self.state(sessionId, version)

    def _validate_edits(self, candidate, answers, edit_decision_id=None, allow_deferred=False):
        nodes = {
            item["question"]["id"]: item for item in candidate["graph"]["nodes"]
            if item.get("kind") == "question"
        }
        indexed = {item["id"]: item for item in candidate["graph"]["nodes"]}
        pending = []
        seen = set()
        for entry in answers:
            if not isinstance(entry, dict) or set(entry) != {"questionId", "response"}:
                raise BuilderInput("Each planning edit needs a question and response.")
            question_id = entry["questionId"]
            node = nodes.get(question_id)
            if node is None or question_id in seen:
                raise BuilderInput("Choose each available planning question at most once.")
            seen.add(question_id)
            response = entry["response"]
            if "stale-scope" in node.get("tags", []) and response != {"state": "cleared"}:
                raise BuilderInput("This question belongs to a previous resource scope. Clear it or wait for it to be asked again.")
            if response == {"state": "cleared"}:
                pending.append({"kind": "clear", "decisionKey": node["decisionKey"],
                                "questionId": question_id, "scopeHash": candidate["scopeHash"],
                                "provenance": "user", "ts": utc_now()})
                continue
            if allow_deferred and response == {"state": "deferred"}:
                pending.append({"kind": "defer", "decisionKey": node["decisionKey"],
                                "questionId": question_id, "scopeHash": candidate["scopeHash"],
                                "provenance": "user", "ts": utc_now()})
                continue
            blockers = []
            for dependency_id in node.get("dependsOn", []):
                dependency = indexed.get(dependency_id)
                if dependency and dependency.get("kind") == "question":
                    answer = candidate["answers"].get(dependency["decisionKey"])
                    if answer and not answer.get("stale"):
                        satisfied = answer.get("state") == "answered"
                    else:
                        satisfied = dependency.get("resolution") == "resolved" or (
                            dependency.get("proposalMode") == "assumption"
                            and dependency.get("resolutionChannel") == "assumption"
                        )
                elif dependency and dependency.get("kind") == "evidence":
                    satisfied = (
                        dependency.get("evidenceState") in ("observed", "absent")
                        and dependency.get("resolution") in ("resolved", "available")
                    )
                else:
                    satisfied = bool(dependency and dependency.get("resolution") in ("resolved", "available"))
                if not satisfied:
                    blockers.append(dependency)
            escalated = blockers and all(
                dependency and dependency.get("kind") == "evidence"
                and dependency.get("evidenceState") in ("unknown", "denied", "unsupported")
                and (dependency.get("evidenceState") != "unknown"
                     or dependency["id"] not in node.get("suppressedByAbsentEvidence", []))
                for dependency in blockers
            )
            if blockers and not escalated:
                raise BuilderInput("Answer the prerequisite questions before this planning decision.")
            response = planning_graph.response_for(node["question"]["widget"], response, candidate["resources"])
            if (node["question"]["widget"]["type"] == "select_resource" and response["state"] == "answered"
                    and response["value"].casefold() not in {resource["id"].casefold() for resource in candidate["resources"]}):
                raise BuilderInput("Choose a resource from this Session's selected inventory.")
            item = {"kind": "answer", "decisionKey": node["decisionKey"], "questionId": question_id,
                    "scopeHash": candidate["scopeHash"], "provenance": "user", "ts": utc_now(), **response}
            if edit_decision_id:
                item["replacesDecisionId"] = edit_decision_id
            pending.append(item)
        return pending

    async def _launch_interactive_analysis(self, sessionId, version, requestId, refinement):
        current = await self.state(sessionId, version)
        planning = current["planning"]
        await self.store.save_planning_snapshot(self.owner, sessionId, planning)
        analysis = current["analysis"]
        source = analysis["builder"]
        graph = planning["graph"]
        node_index = {item["id"]: item for item in graph["nodes"]}
        workload_index = {item["id"]: item for item in graph["workloadClasses"]}
        active = planning["selection"]
        selected_types = {item.casefold() for item in active["selectedResourceTypes"]}
        catalog_resources = [item for item in graph["resources"] if item["type"].casefold() in selected_types]
        unbacked_workloads = [
            workload_index[item]["label"] for item in active["workloadIds"]
            if item in workload_index
            and not workload_index[item].get("backed", False)
            and not any(item in resource.get("workloadClasses", []) for resource in catalog_resources)
        ]
        unbacked_outcomes = []
        for item in active["outcomeIds"]:
            node = node_index.get(item, {})
            if node.get("dynamic") and node.get("backed"):
                continue
            missing = [
                requirement for requirement in node.get("resourceRequirements", [])
                if not any(value.casefold() in selected_types for value in requirement.get("anyOf", []))
            ]
            if missing:
                unbacked_outcomes.append({"title": node["title"], "requirements": missing})
        context = {
            "selection": active,
            "workloadClasses": [workload_index[item]["label"] for item in active["workloadIds"] if item in workload_index],
            "outcomes": [node_index[item]["title"] for item in active["outcomeIds"] if item in node_index],
            "scenarios": [node_index[item]["title"] for item in active["focusIds"]
                          if item in node_index and node_index[item].get("kind") == "scenario"],
            "unbackedWorkloads": unbacked_workloads,
            "unbackedOutcomes": unbacked_outcomes,
        }
        tasks = await self.store.list_tasks(self.owner, sessionId)
        catalog_question_ids = [
            node["question"]["id"] for node in graph["nodes"] if node.get("kind") == "question" and node.get("origin") != "agent"
        ]
        prior = {
            node["question"]["id"]: {**node["question"], "dependsOn": node.get("dependsOn", [])}
            for node in graph["nodes"] if node.get("kind") == "question"
        }
        catalog_set = set(catalog_question_ids)
        for task in tasks:
            if task.get("builder", {}).get("version") in INTERACTIVE_VERSIONS and task.get("status") == "done":
                for question in (task.get("result") or {}).get("questions") or []:
                    if question["id"] not in catalog_set:
                        prior[question["id"]] = question
        builder = {
            "phase": "analyze", "version": version, "planVersion": 2, "resources": source["resources"],
            "groupIds": source.get("groupIds", []), "resourceIds": source.get("resourceIds", []),
            "destinationGroupId": source["destinationGroupId"], "modelName": source["modelName"],
            "planningScope": context, "planningLedgerCount": planning["ledgerCount"], "updateId": requestId,
            "planningAnswers": {key: value for key, value in planning["answers"].items() if not value.get("stale")},
            "planningScopeHash": planning["scopeHash"], "planningGaps": planning["gaps"],
            "planningRequestForAnswers": planning["requestForAnswers"],
            "planningNodeIds": list(node_index), "catalogQuestionIds": catalog_question_ids,
            "priorQuestions": list(prior.values()),
            "steering": planning["steering"],
            "refinement": refinement,
        }
        if not source.get("baseline"):
            result = plain_result(analysis["result"])
            builder.update(
                revision={"analysisSeq": analysis["seq"], "prompt": refinement or "Apply the recorded planning context."},
                previousPlan=result["plan"], previousMetrics=result.get("metrics", []),
                previousOmittedMetrics=result.get("omittedMetrics", []),
                observedMetrics=source.get("observedMetrics", []), signalChecks=source.get("signalChecks", []),
            )
        await self.start(sessionId, analysis["target"], builder, None)
        return await self.state(sessionId, version)

    async def v2_update(self, sessionId, selection, answers, requestId, expectedLedgerCount, refinement="",
                        editDecisionId=None, steering=None):
        state = await self.state(sessionId)
        version = state.get("version")
        if version not in INTERACTIVE_VERSIONS:
            raise BuilderInput("This Session belongs to another builder version.")
        if state.get("creation"):
            raise BuilderInput("The model creation has already started.")
        if not isinstance(refinement, str):
            raise BuilderInput("The refinement must be text.")
        refinement = refinement.strip()
        if len(refinement) > INSTRUCTION_MAX_CHARS or not all(c.isprintable() or c in "\n\r\t" for c in refinement):
            raise BuilderInput(f"Describe the requested change in up to {INSTRUCTION_MAX_CHARS} characters.")
        if not isinstance(answers, list) or len(answers) > 100:
            raise BuilderInput("Submit up to 100 planning answers.")
        events = await self.store.read_planning_events(self.owner, sessionId)
        imports = await self.store.load_planning_imports(self.owner, sessionId)
        normalized = planning_graph.validate_selection(state["planning"]["graph"], selection, state["planning"]["resources"])
        if {item.casefold() for item in normalized["selectedResourceTypes"]} != {
            item.casefold() for item in state["planning"]["scope"]["selectedTypes"]
        }:
            raise BuilderInput("The selected resource types must match this Session's Azure inventory.")
        payload = {"selection": normalized, "answers": answers, "refinement": refinement}
        if editDecisionId:
            payload["editDecisionId"] = editDecisionId
        if steering:
            payload["steering"] = steering
        digest = hashlib.sha256(json.dumps(payload, sort_keys=True, ensure_ascii=False).encode()).hexdigest()
        existing = next((event for event in events if event.get("kind") in ("batch", "steer") and event.get("requestId") == requestId), None)
        if existing and existing.get("digest") != digest:
            raise BuilderInput("This update identifier was already used for different changes.")
        if state.get("updating"):
            if existing and state["updating"]["builder"].get("updateId") == requestId:
                return state
            raise BuilderInput("Wait for the current update to finish.")
        if existing and state["analysis"]["builder"].get("updateId") == requestId and not state["v2"]["needsUpdate"]:
            return state
        if not existing:
            if expectedLedgerCount != len(events):
                raise BuilderInput("The planning answers changed in another view. Reopen the Session before updating.")
            tasks = await self.store.list_tasks(self.owner, sessionId)
            candidate = planning_graph.project(
                {**state, "tasks": tasks}, [*events, {"kind": "scope", "selection": normalized}], imports,
            )
            pending = self._validate_edits(candidate, answers, edit_decision_id=editDecisionId)
            event = {
                "kind": "batch", "selection": normalized, "answers": pending, "refinement": refinement,
                "requestId": requestId, "digest": digest, "payload": payload, "ts": utc_now(),
            }
            if steering and isinstance(steering, dict):
                event["instruction"] = str(steering.get("text") or refinement).strip()
                event["intent"] = steering.get("intent") or "custom"
                event["targetNodeIds"] = list(steering.get("targetNodeIds") or [])
                event["targetResourceIds"] = list(steering.get("targetResourceIds") or [])
            await self.store.append_planning_event(self.owner, sessionId, event)
        return await self._launch_interactive_analysis(sessionId, version, requestId, refinement)

    async def steer(self, sessionId, instruction="", intent=None, targetNodeIds=None, targetResourceIds=None,
                    selection=None, edits=None, editDecisionId=None, reopenQuestionId=None, shuffle=False,
                    runAgent=None, requestId=None, expectedLedgerCount=None):
        """Unified live steering, batch edits, decision reopen, and pressing-gap shuffle for V2 and V3 sessions."""
        state = await self.state(sessionId)
        version = state.get("version")
        if version not in INTERACTIVE_VERSIONS:
            raise BuilderInput("Start an interactive V2 or V3 builder Session before steering.")
        if state.get("creation"):
            raise BuilderInput("The model creation has already started.")
        if not isinstance(instruction, str):
            raise BuilderInput("The steering instruction must be text.")
        instruction = instruction.strip()
        if len(instruction) > INSTRUCTION_MAX_CHARS or not all(c.isprintable() or c in "\n\r\t" for c in instruction):
            raise BuilderInput(f"Describe the requested change in up to {INSTRUCTION_MAX_CHARS} characters.")
        edits = list(edits or [])
        if len(edits) > 100:
            raise BuilderInput("Submit up to 100 planning edits.")
        events = await self.store.read_planning_events(self.owner, sessionId)
        imports = await self.store.load_planning_imports(self.owner, sessionId)
        request_id = requestId or f"steer-{uuid.uuid4().hex[:12]}"

        resolved_reopen = reopenQuestionId
        if editDecisionId:
            matched = next(
                (item for item in state["planning"]["activityEvents"] if item.get("decisionId") == editDecisionId),
                None,
            )
            if matched is None:
                raise BuilderInput("This decision is no longer in the Session history.")
            if not edits and not resolved_reopen:
                resolved_reopen = matched.get("questionId")

        normalized_selection = None
        if selection is not None:
            merged_selection = {**state["planning"]["selection"], **selection}
            if ("outcomeIds" in selection or "outcomeId" in selection) and "focusIds" not in selection and "focusId" not in selection:
                merged_selection.pop("focusIds", None)
                merged_selection.pop("focusId", None)
            if "workloadIds" in selection and "workloadId" not in selection:
                merged_selection.pop("workloadId", None)
            if "outcomeIds" in selection and "outcomeId" not in selection:
                merged_selection.pop("outcomeId", None)
            normalized_selection = planning_graph.validate_selection(
                state["planning"]["graph"], merged_selection, state["planning"]["resources"],
            )
            if {item.casefold() for item in normalized_selection["selectedResourceTypes"]} != {
                item.casefold() for item in state["planning"]["scope"]["selectedTypes"]
            }:
                raise BuilderInput("The selected resource types must match this Session's Azure inventory.")

        payload = {
            "instruction": instruction,
            "intent": intent,
            "targetNodeIds": list(targetNodeIds or []),
            "targetResourceIds": list(targetResourceIds or []),
            "selection": normalized_selection,
            "edits": edits,
            "editDecisionId": editDecisionId,
            "reopenQuestionId": resolved_reopen,
            "shuffle": bool(shuffle),
        }
        digest = hashlib.sha256(json.dumps(payload, sort_keys=True, ensure_ascii=False).encode()).hexdigest()
        existing = next(
            (event for event in events if event.get("kind") in ("steer", "batch") and event.get("requestId") == request_id),
            None,
        )
        if existing and existing.get("digest") != digest:
            raise BuilderInput("This steering identifier was already used for different changes.")
        if state.get("updating"):
            if existing and state["updating"]["builder"].get("updateId") == request_id:
                return state
            raise BuilderInput("Wait for the current update to finish.")

        pending = []
        if not existing:
            if expectedLedgerCount is not None and expectedLedgerCount != len(events):
                raise BuilderInput("The planning answers changed in another view. Reopen the Session before updating.")
            tasks = await self.store.list_tasks(self.owner, sessionId)
            candidate_events = [*events, *([{"kind": "scope", "selection": normalized_selection}] if normalized_selection else [])]
            candidate = planning_graph.project({**state, "tasks": tasks}, candidate_events, imports)
            if edits:
                pending = self._validate_edits(
                    candidate, edits, edit_decision_id=editDecisionId, allow_deferred=True,
                )
            if resolved_reopen:
                known_qids = {
                    node["question"]["id"] for node in candidate["graph"]["nodes"] if node.get("kind") == "question"
                }
                if resolved_reopen not in known_qids:
                    raise BuilderInput("This planning question is no longer in the Session.")
            await self.store.append_planning_event(
                self.owner, sessionId,
                {
                    "kind": "steer",
                    "requestId": request_id,
                    "digest": digest,
                    "payload": payload,
                    "instruction": instruction,
                    **({"intent": intent} if intent else {}),
                    **({"targetNodeIds": list(targetNodeIds)} if targetNodeIds else {}),
                    **({"targetResourceIds": list(targetResourceIds)} if targetResourceIds else {}),
                    **({"selection": normalized_selection} if normalized_selection is not None else {}),
                    **({"answers": pending} if pending else {}),
                    **({"editDecisionId": editDecisionId} if editDecisionId else {}),
                    **({"reopenQuestionId": resolved_reopen} if resolved_reopen else {}),
                    **({"shuffle": True} if shuffle else {}),
                    "ts": utc_now(),
                },
            )
        else:
            pending = existing.get("answers", [])

        has_model_edits = any(entry.get("kind") in ("answer", "clear") for entry in pending)
        should_run = runAgent if runAgent is not None else bool(instruction or normalized_selection is not None or has_model_edits)
        if should_run:
            return await self._launch_interactive_analysis(sessionId, version, request_id, instruction)
        current = await self.state(sessionId, version)
        await self.store.save_planning_snapshot(self.owner, sessionId, current["planning"])
        return current

    async def start(self, sid, target, builder, handles):
        fields = {"type": "design", "target": target, "workload": {"resourceGroup": target["resourceGroup"]},
                  "instruction": "", "builder": builder, "createdAt": utc_now()}
        if handles is not None:
            fields["showMeHandles"] = handles
        await self.runner.start(self.caller, sid, fields)

    async def propose(self, sessionId, analysisSeq, rows, showMeHandles=None):
        analysis, reviewed = reviewed_workload(await self.state(sessionId), analysisSeq, rows)
        builder = {**reviewed, "phase": "propose", "analysisSeq": analysisSeq}
        # Keep the evidence for the resources the reader confirmed, in this proposal's own snapshot.
        ids = {r["id"].casefold() for r in reviewed["resources"]}
        for key in ("observedMetrics", "signalChecks"):
            builder[key] = [m for m in analysis["builder"].get(key, []) if m["resourceId"].casefold() in ids]
        if revision := analysis["builder"].get("revision"):
            builder["revision"] = revision
        planning = (await self.state(sessionId)).get("planning", {
            "answers": {}, "scopeHash": "", "gaps": [],
        })
        builder["planningAnswers"] = planning["answers"]
        builder["planningScopeHash"] = planning["scopeHash"]
        builder["planningGaps"] = planning["gaps"]
        if "requestForAnswers" in planning:
            builder["planningRequestForAnswers"] = planning["requestForAnswers"]
        await self.start(sessionId, analysis["target"], builder, showMeHandles)
        return await self.state(sessionId)

    async def revise(self, sessionId, analysisSeq, rows, prompt="", showMeHandles=None):
        prompt = prompt.strip()
        planning = (await self.state(sessionId)).get("planning", {
            "answers": {}, "scopeHash": "", "gaps": [],
        })
        if not prompt and planning["answers"]:
            prompt = "Apply the recorded planning answers to the workload plan."
        if not prompt or len(prompt) > INSTRUCTION_MAX_CHARS or not all(c.isprintable() or c in "\n\r\t" for c in prompt):
            raise BuilderInput(f"Describe the requested plan change in up to {INSTRUCTION_MAX_CHARS} characters.")
        analysis, reviewed = reviewed_workload(await self.state(sessionId), analysisSeq, rows)
        if "plan" not in reviewed:
            raise BuilderInput("Generate a workload plan before requesting a revision.")
        source = analysis["builder"]
        ids = [r["id"] for r in reviewed["resources"]]
        selected = {arm.casefold() for arm in ids}
        builder = {"phase": "analyze", "planVersion": 2, "resources": reviewed["resources"], "rows": reviewed["rows"],
                   "modelName": source["modelName"], "destinationGroupId": source["destinationGroupId"],
                   "groupIds": [], "resourceIds": ids, "previousPlan": reviewed["plan"], "previousMetrics": reviewed["metrics"],
                   "revision": {"analysisSeq": analysisSeq, "prompt": prompt}}
        for key in ("observedMetrics", "signalChecks"):
            builder[key] = [m for m in source.get(key, []) if m["resourceId"].casefold() in selected]
        builder["planningAnswers"] = planning["answers"]
        builder["planningScopeHash"] = planning["scopeHash"]
        builder["planningGaps"] = planning["gaps"]
        if "requestForAnswers" in planning:
            builder["planningRequestForAnswers"] = planning["requestForAnswers"]
        builder["previousOmittedMetrics"] = [m for m in analysis["result"].get("omittedMetrics", [])
                                            if m["resourceId"].casefold() in selected]
        await self.start(sessionId, analysis["target"], builder, showMeHandles)
        return await self.state(sessionId)

    async def planning(self, sessionId):
        state = await self.state(sessionId)
        return {"planning": state["planning"]}

    async def planning_scope(self, sessionId, selection):
        state = await self.state(sessionId)
        planning_writable(state)
        planning = state["planning"]
        normalized = planning_graph.validate_selection(planning["graph"], selection, planning["resources"])
        if normalized != planning["selection"]:
            await self.store.append_planning_event(
                self.owner, sessionId,
                {"kind": "scope", "selection": normalized, "ts": utc_now()},
            )
        return await self._save_planning_snapshot(sessionId)

    async def planning_answer(self, sessionId, questionId, response):
        state = await self.state(sessionId)
        planning_writable(state)
        planning = state["planning"]
        node = next(
            (
                item for item in planning["graph"]["nodes"]
                if item.get("kind") == "question" and
                (item.get("id") == questionId or item.get("question", {}).get("id") == questionId)
            ),
            None,
        )
        if node is None:
            raise BuilderInput("This planning question is no longer in the Session.")
        if state.get("version") in INTERACTIVE_VERSIONS and "stale-scope" in node.get("tags", []):
            raise BuilderInput("This question belongs to a previous resource scope. Clear it or wait for it to be asked again.")
        normalized = planning_graph.response_for(node["question"]["widget"], response, planning["resources"])
        event = {
            "kind": "answer",
            "ts": utc_now(),
            "decisionKey": node["decisionKey"],
            "questionId": node["question"]["id"],
            "state": normalized["state"],
            "provenance": "user",
            "scopeHash": planning["scopeHash"],
        }
        if normalized["state"] == "answered":
            event["value"] = normalized["value"]
        await self.store.append_planning_event(self.owner, sessionId, event)
        return await self._save_planning_snapshot(sessionId)

    async def planning_clear_answer(self, sessionId, questionId):
        state = await self.state(sessionId)
        planning_writable(state)
        node = next(
            (
                item for item in state["planning"]["graph"]["nodes"]
                if item.get("kind") == "question" and
                (item.get("id") == questionId or item.get("question", {}).get("id") == questionId)
            ),
            None,
        )
        if node is None:
            raise BuilderInput("This planning question is no longer in the Session.")
        await self.store.append_planning_event(
            self.owner, sessionId,
            {
                "kind": "clear",
                "ts": utc_now(),
                "decisionKey": node["decisionKey"],
                "questionId": node["question"]["id"],
                "provenance": "user",
                "scopeHash": state["planning"]["scopeHash"],
            },
        )
        return await self._save_planning_snapshot(sessionId)

    async def planning_import(self, sessionId, document):
        state = await self.state(sessionId)
        planning_writable(state)
        questions = planning_graph.validate_request_document(document)
        graph_questions = {
            node["question"]["id"]: node["question"]
            for node in state["planning"]["graph"]["nodes"]
            if node.get("kind") == "question"
        }
        for question in questions:
            current = graph_questions.get(question["id"])
            if current is not None:
                incoming = {key: value for key, value in question.items() if key != "response"}
                if incoming != current:
                    raise BuilderInput(
                        f"{question['id']} already exists with different semantics. Use a new question ID."
                    )
        existing = {item["id"]: item for item in await self.store.load_planning_imports(self.owner, sessionId)}
        for question in questions:
            if question["id"] not in graph_questions:
                existing[question["id"]] = {key: value for key, value in question.items() if key != "response"}
        imported_questions = list(existing.values())
        events = await self.store.read_planning_events(self.owner, sessionId)
        tasks = await self.store.list_tasks(self.owner, sessionId) if state.get("version") in INTERACTIVE_VERSIONS else []
        projected = planning_graph.project({**state, "tasks": tasks}, events, imported_questions)
        nodes = {
            item["question"]["id"]: item
            for item in projected["graph"]["nodes"]
            if item.get("kind") == "question"
        }
        pending_events = []
        for question in questions:
            if "response" not in question:
                continue
            node = nodes.get(question["id"])
            if node is None:
                raise BuilderInput(f"Imported question {question['id']} could not be added.")
            if state.get("version") in INTERACTIVE_VERSIONS and "stale-scope" in node.get("tags", []):
                raise BuilderInput(f"{question['id']} belongs to a previous resource scope.")
            normalized = planning_graph.response_for(
                node["question"]["widget"], question["response"], projected["resources"]
            )
            pending_event = {
                "kind": "answer",
                "ts": utc_now(),
                "decisionKey": node["decisionKey"],
                "questionId": question["id"],
                "state": normalized["state"],
                "provenance": "user",
                "scopeHash": projected["scopeHash"],
            }
            if normalized["state"] == "answered":
                pending_event["value"] = normalized["value"]
            pending_events.append(pending_event)
        if state.get("version") in INTERACTIVE_VERSIONS:
            await self.store.append_planning_event(
                self.owner, sessionId,
                {"kind": "import", "questions": imported_questions, "answers": pending_events, "ts": utc_now()},
            )
        else:
            await self.store.save_planning_imports(self.owner, sessionId, imported_questions)
            for event in pending_events:
                await self.store.append_planning_event(self.owner, sessionId, event)
        return await self._save_planning_snapshot(sessionId)

    async def _save_planning_snapshot(self, sessionId):
        state = await self.state(sessionId)
        await self.store.save_planning_snapshot(self.owner, sessionId, state["planning"])
        return {"planning": state["planning"]}

    async def proposal(self, sessionId, proposalSeq, proposalId, ledgerCount=None):
        state = await self.state(sessionId)
        task = state.get("proposal", {})
        if task.get("seq") != proposalSeq or task.get("status") != "done":
            raise BuilderInput("This proposal has changed. Reopen the builder to continue.")
        if proposalId not in {p["id"] for p in task["result"]["proposals"]}:
            raise BuilderInput("Select a design from this proposal.")
        if state.get("version") in INTERACTIVE_VERSIONS:
            if (state.get("updating") or state["v2"]["needsUpdate"]
                    or ledgerCount != state["planning"]["ledgerCount"]):
                raise BuilderInput("The plan or its answers changed. Update and reopen Review before applying.")
            return task, builder_design.preview(task, proposalId)
        planning = state.get("planning", {})
        current = {
            **task,
            "builder": {
                **task["builder"],
                "planningAnswers": planning.get("answers", {}),
                "planningScopeHash": planning.get("scopeHash", ""),
                "planningGaps": planning.get("gaps", []),
                "planningRequestForAnswers": planning.get("requestForAnswers"),
            },
        }
        return current, builder_design.preview(current, proposalId)

    async def preview(self, **args):
        _, preview = await self.proposal(**args)
        return preview

    async def create(self, sessionId, proposalSeq, proposalId, confirmed, ledgerCount=None):
        if confirmed is not True:
            raise BuilderInput("Confirm the model and destination before creating it.")
        state = await self.state(sessionId)
        if state.get("version") in INTERACTIVE_VERSIONS and state["v2"]["stage"] != "review":
            raise BuilderInput("Review this model before applying it.")
        task, preview = await self.proposal(sessionId, proposalSeq, proposalId, ledgerCount)
        await builder_apply.create_model(self.store, self.user, self.owner, sessionId, task, proposalId, preview["diff"]["changes"])
        return await self.state(sessionId)

    async def open_model(self, sessionId, proposalSeq, tour=None):
        state = await self.state(sessionId)
        creation = state.get("creation", {})
        if state.get("proposal", {}).get("seq") != proposalSeq or creation.get("status") != "created":
            raise BuilderInput("Finish creating the model before opening it.")
        result = {"target": creation.get("target") or state["target"]}
        if tour == "created":
            result["tour"] = tour
        return result

    async def open_question_graph(self, sessionId):
        if not await self.store.get_session(self.owner, sessionId):
            raise BuilderInput("This builder session is unavailable.")
        return {"sessionId": sessionId}

    async def grant_monitoring(self, sessionId, proposalSeq, confirmed):
        state = await self.state(sessionId)
        creation = state.get("creation", {})
        if (confirmed is not True or creation.get("status") != "created"
                or state["proposal"]["seq"] != proposalSeq or not creation["monitoringScopes"]):
            raise BuilderInput("Review the monitored resources of the created model before granting access.")
        target = creation["target"]
        intent = await self.store.get_creation(self.owner, sessionId, proposalSeq)
        parent = await asyncio.to_thread(self.user.builder_parent, target["subscriptionId"], target["resourceGroup"], target["name"])
        principal = ((parent or {}).get("identity") or {}).get("principalId")
        if (not principal or principal != creation.get("principalId")
                or (parent.get("tags") or {}).get(builder_apply.OWNER_TAG) != intent["marker"]):
            raise BuilderInput("The model or its identity has changed in Azure. Review its access in Azure.")
        for scope in creation["monitoringScopes"]:
            if creation.get("monitoringAccess", {}).get(scope, {}).get("status") == "confirmed":
                continue
            event = {"kind": "monitoringAccess", "scope": scope, "principalId": principal, "at": utc_now()}
            try:
                assignment = await asyncio.to_thread(self.user.grant_monitoring_reader, target["subscriptionId"], principal, scope)
                event.update(status="confirmed", assignmentId=assignment)
            except AzureError as error:
                message = ("Your account needs permission to assign Monitoring Reader on this resource."
                           if getattr(error, "status_code", None) == 403 else
                           "Azure could not confirm the assignment. Retry to check and finish granting access.")
                event.update(status="failed", message=message)
            await self.store.append_apply(self.owner, sessionId, proposalSeq, event)
        return await self.state(sessionId)
