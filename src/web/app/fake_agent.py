import asyncio
import copy
import json
from datetime import datetime, timedelta, timezone

from contracts.show_me import action_problem
from fixture_models import fixture_model, metric_definition, scope_of
from foundry_agent import StreamEvent
from model_diff import strip_system
import planning_graph


def message(n, text):
    item = {"id": f"msg_{n}", "type": "message", "content": [{"type": "output_text", "text": text}]}
    return [
        ("response.output_item.added", {"item": {**item, "content": []}}),
        ("response.output_text.delta", {"item_id": item["id"], "delta": text}),
        ("response.output_item.done", {"item": item}),
    ]


def call(n, name, arguments, output):
    call_id = f"call_{n}"
    function = {"id": f"fc_{n}", "type": "function_call", "call_id": call_id, "name": name}
    result = {"id": f"fco_{n}", "type": "function_call_output", "call_id": call_id, "output": output}
    return [
        ("response.output_item.added", {"item": {**function, "arguments": ""}}),
        ("response.output_item.done", {"item": {**function, "arguments": json.dumps(arguments)}}),
        ("response.output_item.added", {"item": result}),
        ("response.output_item.done", {"item": result}),
    ]


def watching(properties, signal, definition, scope):
    group = {
        "authenticationSetting": "system-assigned",
        "azureResourceId": scope,
        "signals": [{"name": signal, "signalDefinitionName": definition, "signalKind": "AzureResourceMetric"}],
    }
    return {**properties, "signalGroups": {**properties["signalGroups"], "azureResource": group}}


HISTORY_WINDOW = timedelta(hours=24)


def instant(text):
    return datetime.fromisoformat(text).astimezone(timezone.utc)


def iso(value):
    return value.strftime("%Y-%m-%dT%H:%M:%SZ")


def moment_window(task):
    """What an Explain about a moment reads, as the hosted agent does: the day of history that ends at the moment."""
    end = instant(task["asOf"])
    return {"from": iso(end - HISTORY_WINDOW), "to": iso(end)}


def explain_at(task, state_at):
    """The answer for a Task with `asOf`: the state the entity had then, which `state_at` knows for the fixture models."""
    entity = task["target"].get("entity") or task["target"]["name"]
    state = (state_at(entity, instant(task["asOf"])) if state_at else None) or "Degraded"
    quiet = state == "Healthy"
    why = "every signal it depends on was inside its thresholds" if quiet else "a signal it depends on was outside its thresholds"
    return {
        "kind": "explain",
        "entity": entity,
        "state": state,
        "summary": f"{entity} was {state.lower()} at that moment because {why}.",
        "window": moment_window(task),
        "causes": []
        if quiet
        else [{"entity": entity, "signal": None, "state": state, "threshold": None, "value": None, "rollup": "WorstOf", "note": "Took the worst state of its dependencies at that moment."}],
    }


def explain_result(task, state_at=None):
    if task.get("asOf"):
        return explain_at(task, state_at)
    entity = task["target"].get("entity") or task["target"]["name"]
    return {
        "kind": "explain",
        "entity": entity,
        "state": "Degraded",
        "summary": f"{entity} is degraded because orders-api reports order errors above its threshold.",
        "causes": [
            {"entity": entity, "signal": None, "state": "Degraded", "threshold": None, "value": None, "rollup": "WorstOf", "note": "Takes the worst state of its dependencies."},
            {"entity": "orders-api", "signal": "order-errors", "state": "Degraded", "threshold": "> 1 Degraded", "value": 3, "rollup": "impact Standard", "note": "Three failed orders in the last hour."},
        ],
    }


def target_scope(task):
    return scope_of(task["target"]["subscriptionId"], task["target"]["resourceGroup"])


def review_result(task, relationships):
    if not any("orders-api" in (link["parent"], link["child"]) for link in relationships):
        return design_result(task)
    model = fixture_model(task["target"]["subscriptionId"], task["target"]["resourceGroup"], "model")
    api = strip_system(copy.deepcopy(next(e for e in model["entities"] if e["name"] == "orders-api")["properties"]))
    api["displayName"] = "Orders API (reviewed)"
    queue = watching(
        {"displayName": "Order queue", "impact": "Limited", "canvasPosition": {"x": 700, "y": 400},
         "signalGroups": {"dependencies": {"aggregationType": "WorstOf", "ignoreUnknown": True}}},
        "queue-depth", "sd-queue-depth", target_scope(task),
    )
    return {
        "kind": "diff",
        "summary": "Name the API clearly, and watch the order queue that sits behind it.",
        "changes": [
            {"id": "c1", "op": "change", "kind": "entity", "name": "orders-api", "after": api, "reason": "A clearer display name for operators."},
            {"id": "c2", "op": "add", "kind": "signalDefinition", "name": "sd-queue-depth", "after": metric_definition("Queue depth", "ApproximateMessageCount", 100, 500), "reason": "Queue depth shows backlog before orders fail."},
            {"id": "c3", "op": "add", "kind": "entity", "name": "order-queue", "after": queue, "reason": "Orders wait in a queue that has no health today."},
            {"id": "c4", "op": "add", "kind": "relationship", "name": "orders-api-order-queue", "after": {"parentEntityName": "orders-api", "childEntityName": "order-queue"}, "reason": "The API depends on the queue."},
        ],
        "verification": [{"entity": "order-queue", "signal": "queue-depth", "status": "verified", "query": "Microsoft.Storage queueServices ApproximateMessageCount (Average)", "value": 4, "error": None}],
        "findings": [{"severity": "medium", "entity": "orders-api", "text": "Order errors are degraded and nothing shows the backlog.", "changeIds": ["c2", "c3", "c4"]}],
    }


def design_result(task):
    root = task["target"]["name"]
    leaf = {"impact": "Standard", "signalGroups": {"dependencies": {"aggregationType": "WorstOf", "ignoreUnknown": True}}}
    return {
        "kind": "diff",
        "summary": "Model the catalog flow: an API on top of its database.",
        "changes": [
            {"id": "c1", "op": "add", "kind": "signalDefinition", "name": "sd-db-latency", "after": metric_definition("Database latency", "Latency", 50, 200), "reason": "Slow queries are the first sign of trouble."},
            {"id": "c2", "op": "add", "kind": "entity", "name": "catalog-api", "after": {**leaf, "displayName": "Catalog API"}, "reason": "Users browse the catalog."},
            {"id": "c3", "op": "add", "kind": "entity", "name": "catalog-db", "after": watching({**leaf, "displayName": "Catalog database"}, "latency", "sd-db-latency", target_scope(task)), "reason": "The catalog API reads from it."},
            {"id": "c4", "op": "add", "kind": "relationship", "name": f"{root}-catalog-api", "after": {"parentEntityName": root, "childEntityName": "catalog-api"}, "reason": "The catalog flow is part of the workload."},
            {"id": "c5", "op": "add", "kind": "relationship", "name": "catalog-api-catalog-db", "after": {"parentEntityName": "catalog-api", "childEntityName": "catalog-db"}, "reason": "The API depends on its database."},
        ],
        "verification": [{"entity": "catalog-db", "signal": "latency", "status": "failing", "query": "Microsoft.Sql latency (Average)", "value": None, "error": "No data returned for the last day."}],
        "findings": [{"severity": "low", "entity": None, "text": "No repository was read; the flow is assumed.", "changeIds": []}],
    }


def inspect_arguments(task):
    """What the read of the model asks for. A Task about a moment reads the entity as it was then and the history that ends
    there: the arguments the hosted agent sends (`InspectWindow`, src/agent/src/history.py)."""
    model = task["target"]["name"]
    if not task.get("asOf"):
        return {"health-model": model, "include": "Signals"}
    window = moment_window(task)
    return {
        "health-model": model,
        "entity": task["target"].get("entity") or model,
        "include": "Signals,History",
        "timestamp": window["to"],
        "start-at": window["from"],
        "end-at": window["to"],
    }

def _resource_role(resource):
    rtype = str(resource.get("type") or "").casefold()
    if rtype.startswith(("microsoft.cdn/", "microsoft.network/frontdoors")):
        return "Routes edge traffic to the application.", "Edge and ingress"
    if rtype.startswith(("microsoft.web/sites/functions", "microsoft.batch/")):
        return "Runs background jobs and event handlers.", "Background workers"
    if rtype.startswith(("microsoft.web/sites", "microsoft.app/containerapps")):
        return "Serves synchronous requests for the workload.", "Application compute"
    if rtype.startswith(("microsoft.eventhub/", "microsoft.servicebus/")):
        return "Buffers and dispatches asynchronous messages.", "Messaging and queues"
    if rtype.startswith(("microsoft.cognitiveservices/", "microsoft.machinelearningservices/")):
        return "Executes model inference for workload requests.", "Model inference"
    if rtype.startswith("microsoft.search/"):
        return "Retrieves indexed records for queries.", "Search retrieval"
    if rtype.startswith("microsoft.cache/"):
        return "Caches frequently read data for low latency.", "Response caching"
    if rtype.startswith(("microsoft.sql/", "microsoft.documentdb/", "microsoft.dbfor")):
        return "Persists primary workload state.", "State storage"
    if rtype.startswith("microsoft.keyvault/"):
        return "Provides secrets and keys at runtime.", "Secrets and configuration"
    if rtype.startswith("microsoft.storage/"):
        return "Stores durable objects and artifacts.", "Durable storage"
    leaf = str(resource.get("type") or "resource").split("/")[-1]
    return f"Provides {leaf} capacity for the selected workload.", "Selected resources"


def _node_questions_for_resources(resources, interactive):
    """Build domain-neutral, node-anchored questions derived from the actual selected Azure resource types."""
    questions, gaps = [], []
    seen_ids = set()

    def add(question, gap_summary):
        if question["id"] in seen_ids:
            return
        seen_ids.add(question["id"])
        questions.append(question)
        gaps.append({
            "id": question["gap_refs"][0],
            "kind": "user input",
            "summary": gap_summary,
            "questionId": question["id"],
        })

    for resource in resources:
        rtype = str(resource.get("type") or "").casefold()
        rid = resource["id"]
        name = resource["name"]
        if rtype.startswith("microsoft.cache/"):
            add({
                "id": "Q_CACHE_IMPACT",
                "decisionKey": "node.cache.impact",
                "title": f"{name} impact",
                "gap_refs": ["G_CACHE_IMPACT"],
                "question": f"If {name} fails, should the workload degrade or stay unhealthy?",
                "rationale": "Fallback-capable caches use Limited impact so cache loss degrades rather than fails the workload.",
                "targetNodeId": rid,
                "targetResourceIds": [rid],
                "scope": "node",
                "provenance": "needs_input",
                "priorityFactors": {"decisionImpact": 4, "downstreamGain": 3, "uncertainty": 4, "answerBurden": 1},
                "widget": {
                    "type": "single_select",
                    "options": [
                        {"value": "limited", "label": "Limited impact (degrades only)"},
                        {"value": "standard", "label": "Standard impact (turns unhealthy)"},
                        {"value": "suppressed", "label": "Suppressed (visible only)"},
                    ],
                    "proposed": "limited",
                },
            }, f"Confirm dependency impact for {name}.")
        elif rtype.startswith(("microsoft.sql/", "microsoft.documentdb/", "microsoft.dbfor")):
            add({
                "id": "Q_DATA_SATURATION",
                "decisionKey": "node.data.saturation",
                "title": f"{name} saturation threshold",
                "gap_refs": ["G_DATA_SATURATION"],
                "question": f"At what utilization percentage should {name} turn unhealthy?",
                "rationale": "Sets the unhealthy threshold for the primary data store platform metric.",
                "targetNodeId": rid,
                "targetResourceIds": [rid],
                "scope": "node",
                "provenance": "needs_input",
                "priorityFactors": {"decisionImpact": 5, "downstreamGain": 2, "uncertainty": 3, "answerBurden": 1},
                "widget": {"type": "number", "unit": "%", "min": 50, "max": 100, "proposed": 90},
            }, f"Confirm saturation threshold for {name}.")
        elif rtype.startswith(("microsoft.eventhub/", "microsoft.servicebus/")):
            add({
                "id": "Q_QUEUE_BACKLOG",
                "decisionKey": "node.queue.backlog",
                "title": f"{name} backlog limit",
                "gap_refs": ["G_QUEUE_BACKLOG"],
                "question": f"How many queued or dead-lettered messages on {name} indicate an unhealthy backlog?",
                "rationale": "Defines the backlog threshold before asynchronous delivery falls behind.",
                "targetNodeId": rid,
                "targetResourceIds": [rid],
                "scope": "node",
                "provenance": "needs_input",
                "priorityFactors": {"decisionImpact": 5, "downstreamGain": 3, "uncertainty": 4, "answerBurden": 1},
                "widget": {"type": "number", "unit": "messages", "min": 1, "max": 100000, "proposed": 100},
            }, f"Confirm backlog limit for {name}.")
        elif rtype.startswith(("microsoft.cognitiveservices/", "microsoft.search/")):
            add({
                "id": "Q_AI_LATENCY_LIMIT",
                "decisionKey": "node.ai.latency",
                "title": f"{name} response limit",
                "gap_refs": ["G_AI_LATENCY_LIMIT"],
                "question": f"How many milliseconds may {name} take before turning unhealthy?",
                "rationale": "Sets the latency threshold for model inference or retrieval operations.",
                "targetNodeId": rid,
                "targetResourceIds": [rid],
                "scope": "node",
                "provenance": "needs_input",
                "priorityFactors": {"decisionImpact": 4, "downstreamGain": 2, "uncertainty": 4, "answerBurden": 1},
                "widget": {"type": "number", "unit": "ms", "min": 100, "max": 60000, "proposed": 3000},
            }, f"Confirm response latency limit for {name}.")
        elif rtype.startswith(("microsoft.web/sites", "microsoft.app/containerapps", "microsoft.cdn/")) and interactive:
            add({
                "id": "Q_INGRESS_LATENCY",
                "decisionKey": "node.ingress.latency",
                "title": f"{name} latency limit",
                "gap_refs": ["G_INGRESS_LATENCY"],
                "question": f"How many milliseconds may requests on {name} take before turning unhealthy?",
                "rationale": "Guides the latency rule on the synchronous entry component.",
                "targetNodeId": rid,
                "targetResourceIds": [rid],
                "scope": "node",
                "provenance": "needs_input",
                "priorityFactors": {"decisionImpact": 4, "downstreamGain": 2, "uncertainty": 3, "answerBurden": 1},
                "widget": {"type": "number", "unit": "ms", "min": 50, "max": 30000, "proposed": 1500},
            }, f"Confirm request latency limit for {name}.")
    return questions[:4], gaps[:4]


def v2_builder_result(builder):
    resources = builder["resources"]
    interactive = builder.get("version") in ("v2", "v3")
    context = builder.get("planningScope", {})
    outcomes = context.get("outcomes") or []
    classes = context.get("workloadClasses") or []
    steering_notes = builder.get("steering") or []
    refinement = (builder.get("refinement") or "").strip()
    answers = {
        value["questionId"]: value["value"]
        for value in builder.get("planningAnswers", {}).values()
        if value.get("state") == "answered" and "value" in value and not value.get("stale")
    }
    ids = [resource["id"] for resource in resources]
    observed_by_id = {obs["resourceId"].casefold(): obs for obs in builder.get("observedMetrics", [])}
    suggested_workloads, suggested_outcomes = planning_graph.derive_inventory_suggestions(resources)
    unbacked = {item["title"] for item in context.get("unbackedOutcomes", [])}
    backed_outcomes = [item for item in outcomes if item not in unbacked]
    default_flows = [item["label"] for item in suggested_outcomes if item["backed"]] or ["Workload capability"]
    flow_names = (backed_outcomes or default_flows)[:max(1, len(resources))]
    flow = flow_names[0]
    component = "Selected resources"

    global_impact = {"standard": "Standard", "limited": "Limited", "suppressed": "Suppressed"}.get(
        answers.get("Q_IMPACT"), "Standard"
    )
    cache_impact = {"standard": "Standard", "limited": "Limited", "suppressed": "Suppressed"}.get(
        answers.get("Q_CACHE_IMPACT")
    )
    dependencies = answers.get("Q_DEPENDENCY_TOPOLOGY", [])

    rows = []
    for resource in resources:
        purpose, _ = _resource_role(resource)
        rtype = str(resource.get("type") or "").casefold()
        row_impact = "Standard"
        row_prov = "azure_verified" if (resource.get("availabilityState") or resource["id"].casefold() in observed_by_id) else "inferred"
        if rtype == "microsoft.cache/redis":
            if cache_impact:
                row_impact = cache_impact
                row_prov = "user_provided"
            elif "cache-session" in dependencies:
                row_impact = global_impact
                row_prov = "user_provided"
        rows.append({
            "resourceId": resource["id"],
            "displayName": resource["name"],
            "purpose": purpose,
            "impact": row_impact,
            "provenance": row_prov,
        })

    completion_text = {
        "accepted": "Accept the requested work.",
        "stored": "Persist the requested result.",
        "downstream": "Finish downstream processing.",
    }.get(answers.get("Q_WORKLOAD_COMPLETION"), "Keep the selected workload available.")
    objective = completion_text if "Q_WORKLOAD_COMPLETION" in answers else "Support the selected workload outcomes."

    previous_metrics = {item["resourceId"].casefold(): item for item in builder.get("previousMetrics", [])}
    metrics, changed_latency, unscaled_latency = [], [], []
    for observation in builder.get("observedMetrics", []):
        metric = previous_metrics.get(observation["resourceId"].casefold())
        if metric is None:
            metric = {
                **{key: observation[key] for key in ("resourceId", "metricName", "metricNamespace", "aggregation", "sample")},
                "operator": "GreaterThan",
                "threshold": 80,
                "provenance": "azure_verified",
            }
        unit = str(observation.get("unit") or "").casefold()
        scale = {"s": 1, "second": 1, "seconds": 1, "ms": 1000, "millisecond": 1000, "milliseconds": 1000}.get(unit)
        if ("latency" in metric["metricName"].casefold() and scale is not None
                and isinstance(answers.get("Q_LATENCY"), (int, float))):
            metric = {**metric, "threshold": answers["Q_LATENCY"] * scale, "provenance": "user_provided"}
            changed_latency.append(metric["resourceId"])
        elif "latency" in metric["metricName"].casefold() and "Q_LATENCY" in answers and scale is None:
            unscaled_latency.append(metric["metricName"])
        elif ("cpu" in metric["metricName"].casefold() or "ru" in metric["metricName"].casefold()) and isinstance(answers.get("Q_DATA_SATURATION"), (int, float)):
            metric = {**metric, "threshold": answers["Q_DATA_SATURATION"], "provenance": "user_provided"}
        elif "latency" in metric["metricName"].casefold() and isinstance(answers.get("Q_AI_LATENCY_LIMIT"), (int, float)):
            metric = {**metric, "threshold": answers["Q_AI_LATENCY_LIMIT"], "provenance": "user_provided"}
            changed_latency.append(metric["resourceId"])
        metrics.append(metric)

    completion = {
        "id": "Q_WORKLOAD_COMPLETION",
        "decisionKey": "agent.q_workload_completion",
        "title": "Completion boundary",
        "gap_refs": ["G_WORKLOAD_COMPLETION"],
        "question": "What confirms that the selected workload completed its result?",
        "rationale": "The completion point determines which end-to-end signal is useful.",
        "scope": "workload",
        "targetResourceIds": ids[:1],
        "provenance": "needs_input",
        "priorityFactors": {"decisionImpact": 5, "downstreamGain": 4, "uncertainty": 4, "answerBurden": 1},
        "widget": {
            "type": "single_select",
            "options": [
                {"value": "accepted", "label": "The request was accepted"},
                {"value": "stored", "label": "Durable state was stored"},
                {"value": "downstream", "label": "Downstream processing finished"},
            ],
            "allow_other": True,
            "proposed": "downstream" if any("queue" in c.lower() or "event" in c.lower() or "workflow" in c.lower() for c in classes) else "accepted",
        },
    }
    questions = [completion]
    gaps = [{
        "id": "G_WORKLOAD_COMPLETION",
        "kind": "user input",
        "summary": "Confirm the completion point for the selected outcome.",
        "questionId": "Q_WORKLOAD_COMPLETION",
    }]
    if any(c.lower() == "api" or "api" in c.lower() for c in classes):
        critical = next((item for item in builder.get("priorQuestions", []) if item["id"] == "Q_CRITICAL_ROUTE"), None)
        if critical:
            critical = copy.deepcopy(critical)
            critical["widget"]["proposed"] = "api-operation"
            questions.insert(0, critical)
            gaps.append({"id": critical["gap_refs"][0], "kind": "user input",
                         "summary": "Confirm the critical operation.", "questionId": critical["id"]})
    if interactive and "Q_WORKLOAD_COMPLETION" in answers:
        questions.append({
            "id": "Q_RESULT_LATENCY",
            "decisionKey": "agent.q_result_latency",
            "title": "Result latency budget",
            "gap_refs": ["G_RESULT_LATENCY"],
            "question": "How many seconds may the selected result take?",
            "rationale": "The limit guides a candidate latency signal.",
            "scope": "workload",
            "dependsOn": ["Q_WORKLOAD_COMPLETION"],
            "provenance": "needs_input",
            "priorityFactors": {"decisionImpact": 4, "downstreamGain": 2, "uncertainty": 4, "answerBurden": 1},
            "widget": {"type": "number", "unit": "s", "min": 0.1, "max": 3600},
        })
        gaps.append({
            "id": "G_RESULT_LATENCY",
            "kind": "user input",
            "summary": "Confirm the time allowed for the selected result.",
            "questionId": "Q_RESULT_LATENCY",
        })
    node_questions, node_gaps = _node_questions_for_resources(resources, interactive)
    existing_qids = {item["id"] for item in questions}
    for nq, ng in zip(node_questions, node_gaps):
        if nq["id"] not in existing_qids and len(questions) < 12:
            questions.append(nq)
            gaps.append(ng)
            existing_qids.add(nq["id"])

    flow_plans = []
    if len(flow_names) == 1 and len(resources) > 1:
        grouped = {}
        for resource in resources:
            _, comp_name = _resource_role(resource)
            grouped.setdefault(comp_name, []).append(resource["id"])
        components = [
            {
                "id": f"comp-{idx}",
                "name": comp_name,
                "resourceIds": rids,
                "signal": "Review resource availability and observed platform signals.",
                "provenance": "azure_verified" if any(rid.casefold() in observed_by_id for rid in rids) else "inferred",
            }
            for idx, (comp_name, rids) in enumerate(grouped.items(), 1)
        ]
        flow_plans.append({
            "id": "flow-1",
            "name": flow_names[0],
            "objective": completion_text,
            "failureScenario": "A required dependency can prevent the selected result.",
            "provenance": "user_provided" if (outcomes or "Q_WORKLOAD_COMPLETION" in answers) else "inferred",
            "components": components,
        })
        component = components[0]["name"]
    else:
        outcome_types = {
            item["label"].casefold(): {t.casefold() for t in item.get("requiredResourceTypes", [])}
            for item in suggested_outcomes
        }
        buckets = [[] for _ in flow_names]
        unmatched = []
        for resource in resources:
            rtype = str(resource.get("type") or "").casefold()
            placed = False
            for idx, name in enumerate(flow_names):
                if rtype in outcome_types.get(name.casefold(), ()):
                    buckets[idx].append(resource)
                    placed = True
                    break
            if not placed:
                unmatched.append(resource)
        for resource in unmatched:
            target_idx = min(range(len(buckets)), key=lambda idx: len(buckets[idx]))
            buckets[target_idx].append(resource)
        # Ensure every flow has at least one resource by moving one from the largest bucket if needed.
        for idx in range(len(buckets)):
            if not buckets[idx]:
                donor = max(range(len(buckets)), key=lambda item: len(buckets[item]))
                if len(buckets[donor]) > 1:
                    buckets[idx].append(buckets[donor].pop())
        for index, name in enumerate(flow_names):
            assigned = buckets[index]
            if not assigned:
                continue
            grouped = {}
            for resource in assigned:
                _, comp_name = _resource_role(resource)
                grouped.setdefault(comp_name, []).append(resource["id"])
            components = [
                {
                    "id": f"comp-{index + 1}-{comp_idx}",
                    "name": comp_name,
                    "resourceIds": rids,
                    "signal": "Review resource availability and observed platform signals.",
                    "provenance": "azure_verified" if any(rid.casefold() in observed_by_id for rid in rids) else "inferred",
                }
                for comp_idx, (comp_name, rids) in enumerate(grouped.items(), 1)
            ]
            if index == 0 and components:
                component = components[0]["name"]
            flow_plans.append({
                "id": f"flow-{index + 1}",
                "name": name,
                "objective": completion_text if index == 0 else f"Support {name.lower()}.",
                "failureScenario": "A required dependency can prevent the selected result.",
                "provenance": "user_provided" if outcomes else "inferred",
                "components": components,
            })

    target = answers.get("Q_ALERT_PLACEMENT", "root")
    alert = {
        "target": target if target in ("root", "flow", "component") else "root",
        "states": ["Unhealthy"],
        "reason": "Review where the actionable alert should be placed.",
        "basis": "userInput" if "Q_ALERT_PLACEMENT" in answers else "assumption",
        "provenance": "user_provided" if "Q_ALERT_PLACEMENT" in answers else "inferred",
    }
    if alert["target"] in ("flow", "component"):
        alert["flow"] = flow
    if alert["target"] == "component":
        alert["component"] = component
    chosen_states = answers.get("Q_ALERT_STATES")
    if isinstance(chosen_states, list):
        alert["states"] = [state for state in ("Degraded", "Unhealthy") if state.lower() in chosen_states] or ["Unhealthy"]

    plan_gaps = ["An end-to-end signal for the selected result has not been verified."]
    plan_gaps.extend(f"{name} needs a supported time unit before the recorded latency threshold can be applied."
                     for name in unscaled_latency)
    plan_gaps.extend(f"{item} has no matching selected resource." for item in context.get("unbackedWorkloads", []))
    plan_gaps.extend(
        f"{item['title']} needs {' or '.join(requirement['anyOf'])}."
        for item in context.get("unbackedOutcomes", []) for requirement in item["requirements"]
    )
    plan_gaps.extend(f"{item} has no assigned resource in this proposal." for item in backed_outcomes[len(resources):])

    has_user_input = bool(builder.get("revision")) or (interactive and "planningScope" in builder)
    decisions = [{
        "choice": "Use the selected workload context",
        "reason": "The selected outcomes and resources define this proposed model.",
        "basis": "userInput" if has_user_input else "inventory",
        "resourceIds": ids,
    }]
    if metrics:
        decisions.append({
            "choice": "Use verified platform metrics",
            "reason": "Azure Monitor returned observed readings for these resources.",
            "basis": "measurement",
            "resourceIds": [m["resourceId"] for m in metrics],
        })
    if refinement and has_user_input:
        decisions.append({
            "choice": "Apply the requested refinement",
            "reason": refinement[:800],
            "basis": "userInput",
            "resourceIds": ids,
        })
    elif steering_notes and has_user_input:
        latest = steering_notes[-1]
        note = latest.get("instruction") or f"Prioritize {latest.get('intent', 'custom')} coverage."
        decisions.append({
            "choice": "Apply live steering directive",
            "reason": note[:800],
            "basis": "userInput",
            "resourceIds": ids,
        })

    plan = {
        "objective": objective,
        "flows": flow_plans,
        "decisions": decisions[:12],
        "gaps": plan_gaps[:12],
        **({"plannedAlerts": [alert]} if interactive else {}),
    }

    delta = [{"kind": "composition", "summary": "Updated the model from the selected workload context.",
              "basis": "userInput" if has_user_input else "inventory", "resourceIds": ids}]
    if "Q_WORKLOAD_COMPLETION" in answers:
        delta.append({"kind": "composition", "summary": completion_text,
                      "basis": "userInput", "questionIds": ["Q_WORKLOAD_COMPLETION"]})
    if changed_latency:
        delta.append({"kind": "threshold", "summary": "Updated the proposed latency threshold.",
                      "basis": "userInput", "questionIds": ["Q_LATENCY"] if "Q_LATENCY" in answers else ["Q_AI_LATENCY_LIMIT"],
                      "resourceIds": changed_latency})
    if "Q_ALERT_PLACEMENT" in answers:
        delta.append({"kind": "alert", "summary": "Updated the proposed alert placement.",
                      "basis": "userInput", "questionIds": ["Q_ALERT_PLACEMENT"]})
    if refinement or steering_notes:
        note = refinement or steering_notes[-1].get("instruction") or "Applied live steering update."
        delta.append({"kind": "composition", "summary": note[:800], "basis": "userInput", "resourceIds": ids})

    execution_steps = [
        {"id": "discover-inventory", "label": "Inspect selected resources", "status": "done",
         "detail": f"Reviewed {len(resources)} Azure resource(s) and their provider types."},
        {"id": "inspect-signals", "label": "Evaluate observed signals", "status": "done",
         "detail": f"Included {len(metrics)} verified metric observation(s)."},
        {"id": "derive-topology", "label": "Derive workloads and outcomes", "status": "done",
         "detail": f"Proposed {len(suggested_workloads)} workload class(es) and {len(suggested_outcomes)} outcome(s)."},
        {"id": "rank-gaps", "label": "Anchor open decisions", "status": "done",
         "detail": f"Prepared {len(questions)} structured decision prompt(s)."},
    ]

    result = {
        "kind": "builderAnalysis",
        "summary": "Review the model for the selected workload.",
        "rows": rows,
        "plan": plan,
        "metrics": metrics,
        "suggestedWorkloads": suggested_workloads,
        "suggestedOutcomes": suggested_outcomes,
        "executionSteps": execution_steps,
        "questions": questions,
        "gapItems": gaps,
        "omittedMetrics": builder.get("previousOmittedMetrics", []),
    }
    if interactive:
        result["delta"] = delta
    return result


def builder_result(builder):
    if builder["phase"] == "analyze":
        if builder.get("version") in ("v2", "v3"):
            return v2_builder_result(builder)
        result = v2_builder_result(builder)
        if revision := builder.get("revision"):
            rows = builder["rows"]
            plan = {
                **builder["previousPlan"],
                "objective": "Support the updated workload plan.",
                "decisions": [
                    *builder["previousPlan"].get("decisions", [])[:11],
                    {
                        "choice": "Apply the requested plan adjustment",
                        "reason": revision["prompt"][:800],
                        "basis": "userInput",
                        "resourceIds": [r["resourceId"] for r in rows],
                    },
                ],
            }
            result["rows"] = rows
            result["plan"] = plan
            result["metrics"] = builder["previousMetrics"]
            result["summary"] = "The revised plan applies the requested workload adjustment."
        return result
    ids = [r["resourceId"] for r in builder["rows"]]
    groups = [{"name": "Workload operation", "purpose": "Monitor the confirmed components of the workload.", "resourceIds": ids}]
    if builder.get("plan"):
        return {"kind": "builderProposals", "proposals": [
            {"id": "planned-workload", "title": "Workload operation", "summary": builder["plan"]["objective"],
             "tradeoff": "Connects operating symptoms with caller impact.", "structure": "planned", "groups": groups},
            {"id": "resource-health", "title": "Resource availability", "summary": "See each resource directly.",
             "tradeoff": "Fewer levels to inspect, with less operational context.", "structure": "direct", "groups": groups},
        ]}
    return {
        "kind": "builderProposals", "metrics": [],
        "proposals": [
            {"id": "resource-health", "title": "Resource availability", "summary": "See the state of each selected resource directly.",
             "tradeoff": "This view is fast to scan. It leaves the purpose of each dependency to the operator.",
             "structure": "direct", "groups": groups},
            {"id": "workload-flow", "title": "Workload operation", "summary": "Track the workload and then inspect the resources behind it.",
             "tradeoff": "The extra level explains the workload impact and takes one more step to reach a resource.",
             "structure": "grouped", "groups": groups},
        ],
    }


def pointing_calls(task, result, relationships=()):
    handles = task.get("showMeHandles", [])
    actions, calls, choices = {}, [], []
    if not handles:
        return calls, actions

    def point(field, key, handle, id_, color, label, *, legacy=None, next_label=None):
        # A previously installed client can still request its original destinations.
        if legacy and not any(h["name"] == handle for h in handles):
            handle, id_ = legacy
        action = {"handle": handle, "highlight": {"color": color, "label": label}}
        if id_ is not None:
            action["id"] = id_
        if action_problem(action, handles):
            return
        number = str(len(actions) + 1)
        actions[number] = action
        marker = f"[[show:{number}]]"
        field[key] += " " + marker
        calls.extend(call(f"show_{number}", "show_me", action, marker))
        if next_label and len(choices) < 3 and all(c["label"] != next_label for c in choices):
            choices.append({"id": number, "label": next_label})

    if result["kind"] == "builderAnalysis":
        inventory = task["builder"]["resources"]
        refs = {r["id"].casefold(): r["ref"] for r in inventory}
        if inventory:
            point(result, "summary", "builder", "resource/" + inventory[0]["ref"], "blue", "Reviewed resource",
                  next_label="Inspect the resource")
        for decision in result["plan"].get("decisions", []):
            if decision["basis"] == "measurement" and decision["resourceIds"]:
                ref = refs[decision["resourceIds"][0].casefold()]
                point(decision, "reason", "builder", "signal/" + ref, "amber", "Observed signal", next_label="See the measured signal")
                break
    elif result["kind"] == "builderProposals":
        for proposal in result["proposals"]:
            point(proposal, "tradeoff", "builder", "design/" + proposal["id"], "violet", "Design preview",
                  next_label="Explore " + proposal["title"])
    elif result["kind"] == "explain":
        cause = next(iter(result["causes"]), None)
        point(cause or result, "note" if cause else "summary", "panel", "entity/" + result["entity"],
              "violet", "Explained entity", legacy=("node-detail", result["entity"]), next_label="Explore the entity")
        for row in result["causes"]:
            if row["signal"]:
                point(row, "note", "timeline", f"signal/{row['entity']}/{row['signal']}", "amber", "Order errors over time",
                      legacy=("health-timeline", None), next_label="Follow the signal")
        if task.get("asOf"):
            point(result, "summary", "timeline", "entity/" + result["entity"], "blue", "Historical state",
                  legacy=("health-timeline", None))
    else:
        point(result, "summary", "graph", "view/coverage", "blue", "Signal coverage", legacy=("model-view", "coverage"),
              next_label="See signal coverage")
        for finding in result["findings"]:
            if finding.get("entity"):
                point(finding, "text", "panel", "entity/" + finding["entity"], "amber", "Entity in this finding",
                      legacy=("node-detail", finding["entity"]), next_label="Inspect the entity")
        edge = next((r for r in relationships if r["parent"] == "orders-api" and r["child"] == "orders-db"), None)
        if task["type"] == "review" and edge:
            changes = {change["id"]: change for change in result["changes"]}
            point(changes["c1"], "reason", "graph", "node/orders-api", "blue", "Orders API on the graph")
            point(changes["c2"], "reason", "panel", "change/c3", "amber", "Proposed queue entity")
            if any(h["name"] == "graph" for h in handles):
                changes["c4"]["reason"] += " Its existing database dependency follows the same direction."
            point(changes["c4"], "reason", "graph", "connection/" + edge["name"], "violet", "Existing database dependency",
                  next_label="Trace the database connection")
        elif result["changes"]:
            point(result["changes"][0], "reason", "panel", "comparison", "violet", "Compare proposed design",
                  next_label="Compare the proposed design")
    if len(choices) >= 2:
        result["nextSteps"] = choices
    return calls, actions


def script(envelope, state_at=None):
    task = envelope["task"]
    if task.get("builder"):
        result = builder_result(task["builder"])
        buttons, actions = pointing_calls(task, result)
        return [
            ("response.created", {"response": {"id": "resp_fake"}}),
            *call(1, "load_skill", {"skill_name": "healthmodel-plan"}, "# Health model plan\n## Workload flows"),
            *call(2, "load_skill", {"skill_name": "healthmodel-build"}, "# Health model build\n## Signal verification"),
            *buttons,
            *call(3, "submit_result", {"result": result}, json.dumps({"status": "accepted", **({"showMe": actions} if actions else {})})),
            ("response.completed", {"response": {"id": "resp_fake"}}),
        ]
    model = task["target"]["name"]
    results = {
        "explain": lambda: explain_result(task, state_at),
        "review": lambda: review_result(task, envelope.get("relationships") or []),
        "design": lambda: design_result(task),
    }
    result = results[task["type"]]()
    buttons, actions = pointing_calls(task, result, envelope.get("relationships", []))
    return [
        ("response.created", {"response": {"id": "resp_fake"}}),
        *message(1, f"I will start with the model {model}."),
        *call(1, "load_skill", {"name": "healthmodel-analyze"}, "Skill loaded."),
        *call(2, "monitor_healthmodels_inspect", inspect_arguments(task), json.dumps({"entities": 5})),
        *message(2, "I have what I need and will submit the result."),
        *buttons,
        *call(3, "submit_result", {"result": result}, json.dumps({"status": "accepted", **({"showMe": actions} if actions else {})})),
        *message(3, "Done."),
        ("response.completed", {"response": {"id": "resp_fake"}}),
    ]


class FakeAgent:
    def __init__(self, delay=0.05, state_at=None):
        """`state_at(entity, moment)` is the state an entity had at a moment: what an Explain about a past moment answers."""
        self._delay = delay
        self._state_at = state_at
        self._conversations = 0

    async def create_conversation(self):
        self._conversations += 1
        return f"conv_fake_{self._conversations}"

    async def stream_response(self, conversation_id, text):
        for name, data in script(json.loads(text.split("\n", 1)[1]), self._state_at):
            await asyncio.sleep(self._delay)
            yield StreamEvent(name, data)
