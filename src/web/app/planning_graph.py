"""Project one Session's planning graph from the shared catalog, evidence and ledger."""

from __future__ import annotations

import copy
import json
import math
import re
from pathlib import Path


CATALOG_PATH = Path(__file__).with_name("contracts") / "question-graph.json"
QUESTION_ID = re.compile(r"^Q_[A-Z0-9_]+$")
RESOURCE_ID = re.compile(r"^/subscriptions/[^/\s]+(?:/[^/\s]+)+$", re.IGNORECASE)
DEFAULT_SELECTION = {
    "workloadId": "other",
    "workloadIds": ["other"],
    "architectureId": "unknown",
    "architectureFlavors": {},
    "outcomeId": "O_WEBSITE_AVAILABLE",
    "outcomeIds": ["O_WEBSITE_AVAILABLE"],
    "focusId": "O_WEBSITE_AVAILABLE",
    "focusIds": ["O_WEBSITE_AVAILABLE"],
    "selectedResourceTypes": [],
}


class PlanningInput(ValueError):
    """A correction the person can make in the planning explorer."""


def catalog():
    return json.loads(CATALOG_PATH.read_text(encoding="utf-8"))


def resource_type(resource_id):
    parts = resource_id.strip("/").split("/")
    lowered = [item.lower() for item in parts]
    try:
        provider = lowered.index("providers") + 1
    except ValueError:
        return ""
    tail = parts[provider + 1:]
    if len(tail) % 2:
        return ""
    return "/".join([parts[provider], *tail[::2]])


def resource_scope(resource_id):
    parts = resource_id.strip("/").split("/")
    if len(parts) >= 4 and parts[0].lower() == "subscriptions" and parts[2].lower() == "resourcegroups":
        return "/" + "/".join(parts[:4])
    return ""


def normalize_value(widget, raw, resources=()):
    if not isinstance(widget, dict):
        raise PlanningInput("The planning question has an invalid widget.")
    kind = widget.get("type")
    if kind == "boolean":
        if isinstance(raw, bool):
            return raw
    elif kind == "number":
        if isinstance(raw, (int, float)) and not isinstance(raw, bool):
            value = float(raw)
            if not math.isfinite(value):
                return None
            if value == int(value):
                value = int(value)
            if widget.get("min") is not None and value < widget["min"]:
                return None
            if widget.get("max") is not None and value > widget["max"]:
                return None
            return value
    elif kind == "text":
        if isinstance(raw, str) and raw.strip():
            return raw.strip()
    elif kind in ("single_select", "multi_select"):
        options = widget.get("options") or []
        allowed = {item.get("value") for item in options if isinstance(item, dict)}
        if kind == "single_select":
            if not isinstance(raw, str):
                return None
            value = raw.strip()
            if value and (widget.get("allow_other") or value in allowed):
                return value
        else:
            if not isinstance(raw, list) or not raw:
                return None
            values = [item.strip() if isinstance(item, str) else "" for item in raw]
            if any(not item for item in values) or len(set(values)) != len(values):
                return None
            if all(widget.get("allow_other") or item in allowed for item in values):
                return values
    elif kind == "select_resource":
        if not isinstance(raw, str):
            return None
        value = raw.strip()
        if not RESOURCE_ID.fullmatch(value):
            return None
        expected = widget.get("resource_types") or []
        actual_type = resource_type(value)
        if expected and actual_type.casefold() not in {item.casefold() for item in expected}:
            return None
        scope = widget.get("scope")
        if scope:
            root = scope.rstrip("/").casefold()
            candidate = value.casefold()
            if candidate != root and not candidate.startswith(root + "/"):
                return None
        return value
    return None


def response_for(widget, response, resources=()):
    if not isinstance(response, dict):
        raise PlanningInput("answer must be an object.")
    if set(response) - {"state", "value", "by", "at"}:
        raise PlanningInput("answer may contain only state, value, by, and at.")
    if response.get("by") is not None and not isinstance(response["by"], str):
        raise PlanningInput("answer.by must be text.")
    if response.get("at") is not None and not isinstance(response["at"], str):
        raise PlanningInput("answer.at must be text.")
    state = response.get("state")
    if state not in ("answered", "unknown", "declined"):
        raise PlanningInput("answer.state must be answered, unknown, or declined.")
    if state != "answered":
        if "value" in response:
            raise PlanningInput("Only an answered response can include value.")
        return {"state": state}
    if "value" not in response:
        raise PlanningInput("An answered response needs value.")
    value = normalize_value(widget, response["value"], resources)
    if value is None:
        raise PlanningInput("The answer does not fit this question.")
    return {"state": "answered", "value": value}


def validate_request_document(document):
    if not isinstance(document, dict) or document.get("schema_version") != "1.0.0":
        raise PlanningInput("request_for_answers.json needs schema_version 1.0.0.")
    if set(document) - {"schema_version", "questions"}:
        raise PlanningInput("request_for_answers.json contains graph-only or unknown top-level fields.")
    questions = document.get("questions")
    if not isinstance(questions, list) or len(questions) > 100:
        raise PlanningInput("questions must be an array with at most 100 items.")
    found = set()
    checked = []
    for question in questions:
        if not isinstance(question, dict):
            raise PlanningInput("Each imported question must be an object.")
        if set(question) - {"id", "gap_refs", "question", "rationale", "widget", "response"}:
            raise PlanningInput("Imported questions cannot contain graph-only or unknown fields.")
        question_id = question.get("id")
        if not isinstance(question_id, str) or not QUESTION_ID.fullmatch(question_id):
            raise PlanningInput("Imported question IDs must match Q_[A-Z0-9_]+.")
        if question_id in found:
            raise PlanningInput(f"Duplicate imported question {question_id}.")
        found.add(question_id)
        if not isinstance(question.get("gap_refs"), list) or not question["gap_refs"]:
            raise PlanningInput(f"{question_id} needs at least one gap ref.")
        if not isinstance(question.get("question"), str) or not question["question"].strip():
            raise PlanningInput(f"{question_id} needs question text.")
        if not isinstance(question.get("rationale"), str) or not question["rationale"].strip():
            raise PlanningInput(f"{question_id} needs rationale text.")
        widget = question.get("widget")
        if not isinstance(widget, dict) or widget.get("type") not in (
            "boolean", "number", "text", "single_select", "multi_select", "select_resource",
        ):
            raise PlanningInput(f"{question_id} has an unsupported widget.")
        allowed_keys = {
            "boolean": {"type", "proposed"},
            "number": {"type", "unit", "min", "max", "proposed"},
            "text": {"type", "proposed"},
            "single_select": {"type", "options", "allow_other", "proposed"},
            "multi_select": {"type", "options", "allow_other", "proposed"},
            "select_resource": {"type", "resource_types", "scope", "proposed"},
        }[widget["type"]]
        if set(widget) - allowed_keys:
            raise PlanningInput(f"{question_id} has fields that do not belong to its widget.")
        if widget["type"] == "number":
            if widget.get("min") is not None and (
                isinstance(widget["min"], bool) or not isinstance(widget["min"], (int, float))
                or not math.isfinite(widget["min"])
            ):
                raise PlanningInput(f"{question_id} min must be a number.")
            if widget.get("max") is not None and (
                isinstance(widget["max"], bool) or not isinstance(widget["max"], (int, float))
                or not math.isfinite(widget["max"])
            ):
                raise PlanningInput(f"{question_id} max must be a number.")
            if widget.get("min") is not None and widget.get("max") is not None and widget["min"] > widget["max"]:
                raise PlanningInput(f"{question_id} has inverted numeric bounds.")
        if widget["type"] in ("single_select", "multi_select"):
            options = widget.get("options")
            if not isinstance(options, list) or not options:
                raise PlanningInput(f"{question_id} needs at least one option.")
            values = []
            for option in options:
                if not isinstance(option, dict) or set(option) != {"value", "label"}:
                    raise PlanningInput(f"{question_id} has an invalid option.")
                if not isinstance(option["value"], str) or not option["value"]:
                    raise PlanningInput(f"{question_id} has an empty option value.")
                if not isinstance(option["label"], str) or not option["label"]:
                    raise PlanningInput(f"{question_id} has an empty option label.")
                values.append(option["value"])
            if len(values) != len(set(values)):
                raise PlanningInput(f"{question_id} has duplicate option values.")
            if "allow_other" in widget and not isinstance(widget["allow_other"], bool):
                raise PlanningInput(f"{question_id} allow_other must be boolean.")
        if widget["type"] == "select_resource":
            resource_types = widget.get("resource_types")
            if resource_types is not None and (
                not isinstance(resource_types, list) or not resource_types
                or not all(isinstance(item, str) and item for item in resource_types)
            ):
                raise PlanningInput(f"{question_id} resource_types must be a non-empty list.")
            scope = widget.get("scope")
            if scope is not None and (
                not isinstance(scope, str) or not scope.casefold().startswith("/subscriptions/")
            ):
                raise PlanningInput(f"{question_id} scope must be an Azure subscription or resource group id.")
        if "proposed" in widget and normalize_value(widget, widget["proposed"]) is None:
            raise PlanningInput(f"{question_id} proposed value does not fit its widget.")
        if "response" in question:
            question = {**question, "response": response_for(widget, question["response"])}
        checked.append(question)
    return checked


def _node_id(base, used):
    candidate = base
    suffix = 2
    while candidate in used:
        candidate = f"{base}_{suffix}"
        suffix += 1
    return candidate


def _question_node(question, *, source="user", imported=False, resources=()):
    response = question.get("response")
    answer_state = response["state"] if response else "unanswered"
    default_factors = {
        "decisionImpact": 4,
        "downstreamGain": 2,
        "uncertainty": 4,
        "answerBurden": 1 if question["widget"]["type"] in ("boolean", "single_select", "multi_select") else 2,
    }
    factors = {**default_factors, **(question.get("priorityFactors") or {})}
    target_node_id = question.get("targetNodeId")
    target_resource_ids = list(question.get("targetResourceIds") or [])
    scope = question.get("scope") or ("node" if (target_node_id or target_resource_ids) else "workload")
    node = {
        "id": question["id"],
        "kind": "question",
        "title": question.get("title") or question.get("question", question["id"]),
        "summary": question.get("rationale", "Resolve this planning decision."),
        "description": question.get("rationale", "Resolve this planning decision."),
        "sourceClass": source,
        "origin": "agent",
        "resolution": "open",
        "confidence": "proposed",
        "priority": 95 if not imported else 90,
        "tags": ["agent"] if not imported else ["imported", "user input"],
        "question": {
            key: copy.deepcopy(question[key])
            for key in ("id", "gap_refs", "question", "rationale", "widget")
        },
        "decisionKey": question.get("decisionKey") or f"{'imported' if imported else 'agent'}.{question['id'].lower()}",
        "dependsOn": copy.deepcopy(question.get("dependsOn", [])),
        "scope": scope,
        "targetNodeId": target_node_id,
        "targetResourceIds": target_resource_ids,
        "provenance": question.get("provenance") or ("user_provided" if imported else "needs_input"),
        "resolutionChannel": "user",
        "answerState": answer_state,
        "proposalMode": "prefill" if question["widget"].get("proposed") is not None else "none",
        "priorityFactors": factors,
    }
    if answer_state == "answered":
        normalized = normalize_value(question["widget"], response["value"], resources)
        if normalized is None:
            raise PlanningInput(f"Imported response for {question['id']} does not fit its widget.")
        node["answerValue"] = normalized
    if not imported and "proposed" in question["widget"]:
        node["proposalSource"] = "agent"
    return node


def derive_inventory_suggestions(resources):
    """Derive domain-neutral workload classes and outcomes directly from selected Azure resource types."""
    if not resources:
        return [], []
    by_type = {}
    for resource in resources:
        if not isinstance(resource, dict) or not resource.get("id"):
            continue
        rtype = str(resource.get("type") or "").casefold()
        by_type.setdefault(rtype, []).append(resource["id"])
    all_ids = [resource["id"] for resource in resources if isinstance(resource, dict) and resource.get("id")]
    types = set(by_type)

    def match_prefixes(*prefixes):
        ids, matched_types = [], []
        for rtype, rids in by_type.items():
            if any(rtype.startswith(prefix) for prefix in prefixes):
                ids.extend(rids)
                matched_types.append(rtype)
        return list(dict.fromkeys(ids)), sorted(set(matched_types))

    workloads, outcomes = [], []

    web_ids, web_types = match_prefixes(
        "microsoft.cdn/", "microsoft.network/frontdoors", "microsoft.web/sites", "microsoft.app/containerapps",
    )
    if web_ids:
        workloads.append({
            "id": "interactive-web",
            "label": "Interactive web and API",
            "rationale": "Selected compute or edge resources serve synchronous requests.",
            "backed": True,
            "matchedResourceIds": web_ids,
            "expectedResourceTypes": web_types or ["Microsoft.Web/sites"],
            "provenance": "inferred",
        })
        outcomes.append({
            "id": "O_REQUEST_AVAILABILITY",
            "label": "Serve incoming requests reliably",
            "summary": "Callers receive timely, successful responses from the application endpoints.",
            "backed": True,
            "requiredResourceTypes": web_types,
            "missingResourceTypes": [],
            "relatedWorkloadIds": ["interactive-web"],
            "provenance": "inferred",
        })

    async_ids, async_types = match_prefixes(
        "microsoft.eventhub/", "microsoft.servicebus/", "microsoft.web/sites/functions", "microsoft.batch/",
        "microsoft.datafactory/", "microsoft.streamanalytics/",
    )
    if async_ids:
        workloads.append({
            "id": "event-processing",
            "label": "Asynchronous event and queue processing",
            "rationale": "Selected messaging or worker resources ingest and process background work.",
            "backed": True,
            "matchedResourceIds": async_ids,
            "expectedResourceTypes": async_types,
            "provenance": "inferred",
        })
        outcomes.append({
            "id": "O_ASYNC_DELIVERY",
            "label": "Process queued and streamed work",
            "summary": "Ingested messages and background tasks complete without sustained backlog.",
            "backed": True,
            "requiredResourceTypes": async_types,
            "missingResourceTypes": [],
            "relatedWorkloadIds": ["event-processing"],
            "provenance": "inferred",
        })

    ai_ids, ai_types = match_prefixes(
        "microsoft.cognitiveservices/", "microsoft.search/", "microsoft.machinelearningservices/",
    )
    if ai_ids:
        workloads.append({
            "id": "ai-inference",
            "label": "AI inference and retrieval",
            "rationale": "Selected AI model or search resources generate and ground responses.",
            "backed": True,
            "matchedResourceIds": ai_ids,
            "expectedResourceTypes": ai_types,
            "provenance": "inferred",
        })
        outcomes.append({
            "id": "O_AI_RESPONSE_QUALITY",
            "label": "Deliver grounded AI responses",
            "summary": "Model inference and retrieval complete inside latency and quota limits.",
            "backed": True,
            "requiredResourceTypes": ai_types,
            "missingResourceTypes": [],
            "relatedWorkloadIds": ["ai-inference"],
            "provenance": "inferred",
        })

    data_ids, data_types = match_prefixes(
        "microsoft.sql/", "microsoft.documentdb/", "microsoft.dbforpostgresql/", "microsoft.dbformysql/",
        "microsoft.storage/", "microsoft.cache/", "microsoft.keyvault/",
    )
    if data_ids:
        workloads.append({
            "id": "stateful-data",
            "label": "Stateful data and configuration",
            "rationale": "Selected storage, database, cache, or secret resources hold workload state.",
            "backed": True,
            "matchedResourceIds": data_ids,
            "expectedResourceTypes": data_types,
            "provenance": "inferred",
        })
        outcomes.append({
            "id": "O_STATE_DURABILITY",
            "label": "Read and persist workload state",
            "summary": "Backing stores remain reachable and responsive for dependent components.",
            "backed": True,
            "requiredResourceTypes": data_types,
            "missingResourceTypes": [],
            "relatedWorkloadIds": [w["id"] for w in workloads],
            "provenance": "inferred",
        })

    if not workloads:
        workloads.append({
            "id": "custom-azure-workload",
            "label": "Selected Azure workload",
            "rationale": "Derived from the selected Azure resource inventory.",
            "backed": True,
            "matchedResourceIds": all_ids,
            "expectedResourceTypes": sorted(types) or ["Microsoft.Resources/resources"],
            "provenance": "inferred",
        })
        outcomes.append({
            "id": "O_CORE_CAPABILITY",
            "label": "Keep core capabilities available",
            "summary": "Selected Azure resources operate within expected availability and capacity limits.",
            "backed": True,
            "requiredResourceTypes": sorted(types),
            "missingResourceTypes": [],
            "relatedWorkloadIds": ["custom-azure-workload"],
            "provenance": "inferred",
        })

    return workloads, outcomes


def infer_selection(builder):
    resources = builder.get("resources") or []
    types = sorted({
        item.get("type", "").casefold()
        for item in resources
        if isinstance(item, dict) and item.get("type")
    })
    if builder.get("version") in ("v2", "v3"):
        return {
            **DEFAULT_SELECTION,
            "workloadId": "",
            "workloadIds": [],
            "outcomeId": None,
            "outcomeIds": [],
            "focusId": None,
            "focusIds": [],
            "selectedResourceTypes": types,
        }
    if any(value.startswith("microsoft.cognitiveservices/") or value.startswith("microsoft.search/") for value in types):
        workload = "ai"
    elif any(value.startswith("microsoft.batch/") or value.endswith("/jobs") for value in types):
        workload = "batch"
    elif any(value.startswith("microsoft.eventhub/") or value.startswith("microsoft.datafactory/") for value in types):
        workload = "data"
    elif any(value.startswith("microsoft.servicebus/") for value in types):
        workload = "workflow"
    elif types:
        workload = "interactive"
    else:
        workload = "other"
    return {
        **DEFAULT_SELECTION,
        "workloadId": workload,
        "workloadIds": [workload],
        "selectedResourceTypes": types,
    }


def _selection_workloads(selection):
    raw_ids = selection.get("workloadIds")
    if isinstance(raw_ids, list):
        return sorted({
            item.strip().lower() for item in raw_ids
            if isinstance(item, str) and item.strip()
        })
    single = str(selection.get("workloadId") or "").strip().lower()
    return [single] if single else []


def scope_hash(selection, resources=()):
    selected = sorted({
        item["id"].strip().lower()
        for item in resources
        if isinstance(item, dict) and isinstance(item.get("id"), str)
    })
    workloads = _selection_workloads(selection)
    flavors = selection.get("architectureFlavors")
    architecture = ""
    if isinstance(flavors, dict) and flavors:
        entries = sorted(
            (str(w).strip().lower(), str(a).strip().lower())
            for w, a in flavors.items()
            if isinstance(w, str) and isinstance(a, str)
            and w.strip()
            and (not workloads or w.strip().lower() in workloads)
            and a.strip().lower() not in ("", "unknown", "other")
        )
        if len(entries) == 1 and len(workloads) == 1 and entries[0][0] == workloads[0]:
            architecture = entries[0][1]
        elif entries:
            architecture = ",".join(f"{w}:{a}" for w, a in entries)
    else:
        raw_arch = str(selection.get("architectureId") or "").strip().lower()
        if raw_arch not in ("", "unknown", "other"):
            architecture = raw_arch
    types = sorted({
        item.strip().lower() for item in selection.get("selectedResourceTypes") or []
        if isinstance(item, str) and item.strip()
    })
    canonical = (
        f"v1|w={','.join(workloads)}|a={architecture}|t={','.join(types)}|r={','.join(selected)}"
    ).encode("utf-8")
    value = 0xcbf29ce484222325
    for byte in canonical:
        value ^= byte
        value = (value * 0x100000001b3) & 0xffffffffffffffff
    return f"{value:016x}"


def validate_selection(graph, selection, resources=()):
    if not isinstance(selection, dict):
        raise PlanningInput("Planning scope must be an object.")
    known_workloads = {
        item.get("id"): item
        for item in graph.get("workloadClasses", [])
        if item.get("id")
    }
    if "workloadIds" in selection and selection["workloadIds"] is not None:
        raw_workloads = selection["workloadIds"]
        if not isinstance(raw_workloads, list) or not all(isinstance(item, str) for item in raw_workloads):
            raise PlanningInput("workloadIds must be a list of workload class IDs.")
        if any(item not in known_workloads for item in raw_workloads):
            raise PlanningInput("Choose known workload classes.")
        workload_ids = list(dict.fromkeys(raw_workloads))
        workload_id = workload_ids[0] if workload_ids else ""
    else:
        workload_id = selection.get("workloadId")
        if workload_id == "":
            workload_ids = []
        elif workload_id in known_workloads:
            workload_ids = [workload_id]
        else:
            raise PlanningInput("Choose a known workload class.")

    architecture_flavors = {}
    if "architectureFlavors" in selection and selection["architectureFlavors"] is not None:
        raw_flavors = selection["architectureFlavors"]
        if not isinstance(raw_flavors, dict):
            raise PlanningInput("architectureFlavors must be an object.")
        for key, value in raw_flavors.items():
            if key not in known_workloads:
                raise PlanningInput("Choose known workload classes for architecture flavors.")
            if not isinstance(value, str):
                raise PlanningInput("Architecture flavor must be text.")
            flavor = value or "unknown"
            allowed = {item.get("id") for item in known_workloads[key].get("architectures", [])}
            if flavor not in allowed:
                raise PlanningInput("Choose a known architecture flavor for this workload.")
            if flavor != "unknown" and (not workload_ids or key in workload_ids):
                architecture_flavors[key] = flavor

    if "architectureId" in selection and selection["architectureId"] is not None and workload_id:
        legacy_arch = selection["architectureId"] or "unknown"
        allowed = {item.get("id") for item in known_workloads[workload_id].get("architectures", [])}
        if legacy_arch not in allowed:
            raise PlanningInput("Choose a known architecture flavor for this workload.")
        if "architectureFlavors" not in selection or workload_id not in (selection.get("architectureFlavors") or {}):
            if legacy_arch == "unknown":
                architecture_flavors.pop(workload_id, None)
            else:
                architecture_flavors[workload_id] = legacy_arch
    architecture_id = architecture_flavors.get(workload_id, "unknown") if workload_id else "unknown"

    types = selection.get("selectedResourceTypes")
    if types is None:
        types = []
    if not isinstance(types, list) or not all(isinstance(item, str) for item in types):
        raise PlanningInput("selectedResourceTypes must be a list of resource types.")
    known_types = {
        item.get("type", "").casefold(): item.get("type")
        for item in graph.get("resources", [])
        if item.get("type")
    }
    live_types = {
        item.get("type", "").casefold()
        for item in resources
        if isinstance(item, dict) and item.get("type")
    }
    if any(item.casefold() not in known_types for item in types):
        raise PlanningInput("Choose only resource types in the decision catalog.")
    if live_types and any(item.casefold() not in live_types for item in types):
        raise PlanningInput("Choose only Azure resource types in this Session.")

    valid_roots = {
        node.get("id")
        for node in graph.get("nodes", [])
        if node.get("kind") in ("outcome", "scenario")
    }
    if "outcomeIds" in selection and selection["outcomeIds"] is not None:
        raw_outcomes = selection["outcomeIds"]
        if not isinstance(raw_outcomes, list) or not all(isinstance(item, str) for item in raw_outcomes):
            raise PlanningInput("outcomeIds must be a list of outcome or scenario IDs.")
        if any(item not in valid_roots for item in raw_outcomes):
            raise PlanningInput("Choose outcomes or scenarios in the planning graph.")
        outcome_ids = list(dict.fromkeys(raw_outcomes))
        outcome_id = outcome_ids[0] if outcome_ids else None
    else:
        outcome_id = selection.get("outcomeId")
        if outcome_id is not None and outcome_id not in valid_roots:
            raise PlanningInput("Choose an outcome or scenario in the planning graph.")
        outcome_ids = [outcome_id] if outcome_id else []

    if "focusIds" in selection and selection["focusIds"] is not None:
        raw_focus = selection["focusIds"]
        if not isinstance(raw_focus, list) or not all(isinstance(item, str) for item in raw_focus):
            raise PlanningInput("focusIds must be a list of outcome or scenario IDs.")
        if any(item not in valid_roots for item in raw_focus):
            raise PlanningInput("Choose focus outcomes or scenarios in the planning graph.")
        focus_ids = list(dict.fromkeys(raw_focus))
        focus_id = focus_ids[0] if focus_ids else outcome_id
    elif "focusId" in selection:
        focus_id = selection.get("focusId")
        if focus_id is not None and focus_id not in valid_roots:
            raise PlanningInput("Choose a focus outcome or scenario in the planning graph.")
        focus_ids = [focus_id] if focus_id else list(outcome_ids)
    else:
        focus_ids = list(outcome_ids)
        focus_id = outcome_id

    return {
        "workloadId": workload_id,
        "workloadIds": workload_ids,
        "architectureId": architecture_id,
        "architectureFlavors": architecture_flavors,
        "outcomeId": outcome_id,
        "outcomeIds": outcome_ids,
        "focusId": focus_id,
        "focusIds": focus_ids,
        "selectedResourceTypes": list(dict.fromkeys(known_types[item.casefold()] for item in types)),
    }


def event_response(event):
    if isinstance(event.get("response"), dict):
        return event["response"]
    state = event.get("state")
    if state == "answered":
        return {"state": "answered", "value": event.get("value")}
    if state in ("unknown", "declined"):
        return {"state": state}
    return None


def model_ledger_seq(events):
    """Highest sequence number of an event that changes the model scope, answers, or steering instructions."""
    latest = 0
    for index, event in enumerate(events, 1):
        seq = event.get("seq", index)
        kind = event.get("kind")
        if kind in ("scope", "answer", "clear", "batch", "import"):
            latest = seq
        elif kind == "steer":
            has_model_change = bool(
                event.get("selection")
                or event.get("answers")
                or (event.get("instruction") or "").strip()
            )
            if has_model_change:
                latest = seq
    return latest


def replay_events(events, current_scope):
    answers = {}
    selection = None
    scope_revision = 0
    expanded = []
    for event in events:
        if event.get("kind") in ("batch", "import", "steer"):
            if event.get("selection") is not None:
                expanded.append({"kind": "scope", "selection": event["selection"]})
            expanded.extend(event.get("answers", []))
        else:
            expanded.append(event)
    for event in expanded:
        kind = event.get("kind")
        if kind == "scope":
            next_selection = event.get("selection")
            if isinstance(next_selection, dict):
                selection = next_selection
                scope_revision += 1
        elif kind == "answer":
            answers[event["decisionKey"]] = event
        elif kind == "clear":
            answers.pop(event["decisionKey"], None)
    for key, event in list(answers.items()):
        if event.get("scopeHash") != current_scope:
            answers[key] = {**event, "stale": True}
    return answers, selection, scope_revision


def _format_answer_value(response):
    if not response:
        return ""
    state = response.get("state")
    if state != "answered":
        return str(state or "")
    value = response.get("value")
    if isinstance(value, bool):
        return "Yes" if value else "No"
    if isinstance(value, list):
        return ", ".join(str(item) for item in value)
    return str(value)


def replay_v3_ledger(events, graph):
    """Build newest-first editable decision history, active steering directives, deferrals, and shuffle state."""
    questions_by_id = {
        node["question"]["id"]: node for node in graph["nodes"] if node.get("kind") == "question"
    }
    activity = []
    steering = []
    deferred = set()
    reopened = None
    shuffle_cursor = 0
    latest_decision_by_key = {}
    previous_value_by_key = {}

    for index, event in enumerate(events, 1):
        seq = event.get("seq", index)
        kind = event.get("kind")
        ts = event.get("recordedAt") or event.get("ts") or ""
        batch_id = event.get("requestId")

        def record_answer_entry(entry, entry_idx=0):
            nonlocal reopened
            dk = entry["decisionKey"]
            qid = entry["questionId"]
            qnode = questions_by_id.get(qid)
            qtitle = (qnode or {}).get("title") or (qnode or {}).get("question", {}).get("question") or qid
            if entry.get("kind") == "clear":
                if dk in latest_decision_by_key:
                    latest_decision_by_key[dk]["replaced"] = True
                deferred.discard(qid)
                if reopened == qid:
                    reopened = None
                activity.append({
                    "id": f"evt-{seq}-{entry_idx}",
                    "seq": seq,
                    "kind": "clear",
                    "timestamp": entry.get("ts") or ts,
                    "label": f"Cleared {qtitle}",
                    "detail": "Decision cleared back to open gap.",
                    "decisionId": f"dec-{seq}-{entry_idx}",
                    "decisionKey": dk,
                    "questionId": qid,
                    "previousValue": previous_value_by_key.get(dk),
                    "editable": True,
                    "replaced": False,
                    **({"batchId": batch_id} if batch_id else {}),
                })
                previous_value_by_key.pop(dk, None)
                return
            if entry.get("kind") == "defer":
                deferred.add(qid)
                if reopened == qid:
                    reopened = None
                activity.append({
                    "id": f"evt-{seq}-{entry_idx}",
                    "seq": seq,
                    "kind": "defer",
                    "timestamp": entry.get("ts") or ts,
                    "label": f"Deferred {qtitle}",
                    "detail": "Kept as open gap for later review.",
                    "decisionId": f"dec-{seq}-{entry_idx}",
                    "decisionKey": dk,
                    "questionId": qid,
                    "state": "deferred",
                    "editable": True,
                    "replaced": False,
                    **({"batchId": batch_id} if batch_id else {}),
                })
                return
            resp = event_response(entry)
            display = _format_answer_value(resp)
            prev = previous_value_by_key.get(dk)
            if dk in latest_decision_by_key:
                latest_decision_by_key[dk]["replaced"] = True
            deferred.discard(qid)
            if reopened == qid:
                reopened = None
            record = {
                "id": f"evt-{seq}-{entry_idx}",
                "seq": seq,
                "kind": "decision",
                "timestamp": entry.get("ts") or ts,
                "label": f"{qtitle}: {display}" if display else qtitle,
                "detail": display or "Recorded planning decision.",
                "decisionId": f"dec-{seq}-{entry_idx}",
                "decisionKey": dk,
                "questionId": qid,
                "state": resp["state"] if resp else "answered",
                **({"value": resp["value"]} if resp and "value" in resp else {}),
                **({"previousValue": prev} if prev is not None else {}),
                "editable": True,
                "replaced": False,
                **({"batchId": batch_id} if batch_id else {}),
            }
            latest_decision_by_key[dk] = record
            previous_value_by_key[dk] = resp.get("value") if resp and "value" in resp else (resp or {}).get("state")
            activity.append(record)

        if kind in ("answer", "clear", "defer"):
            record_answer_entry(event, 0)
        elif kind == "scope":
            activity.append({
                "id": f"evt-{seq}",
                "seq": seq,
                "kind": "scope",
                "timestamp": ts,
                "label": "Updated workload scope",
                "detail": "Changed active workloads, outcomes, or architecture scope.",
                "editable": False,
                "replaced": False,
            })
        elif kind == "shuffle":
            shuffle_cursor += 1
            activity.append({
                "id": f"evt-{seq}",
                "seq": seq,
                "kind": "shuffle",
                "timestamp": ts,
                "label": "Rotated pressing gaps",
                "detail": f"Advanced gap queue to slot {shuffle_cursor}.",
                "editable": False,
                "replaced": False,
            })
        elif kind == "reopen":
            qid = event.get("questionId")
            reopened = qid
            deferred.discard(qid)
            qnode = questions_by_id.get(qid)
            qtitle = (qnode or {}).get("title") or qid or "decision"
            activity.append({
                "id": f"evt-{seq}",
                "seq": seq,
                "kind": "reopen",
                "timestamp": ts,
                "label": f"Reopened {qtitle}",
                "detail": "Opened previous decision for editing.",
                "questionId": qid,
                "decisionKey": event.get("decisionKey"),
                "decisionId": event.get("decisionId"),
                "editable": True,
                "replaced": False,
            })
        elif kind in ("batch", "import", "steer"):
            for entry_idx, entry in enumerate(event.get("answers", [])):
                record_answer_entry(entry, entry_idx)
            instruction = (event.get("instruction") or event.get("refinement") or "").strip()
            if kind == "steer" and event.get("shuffle"):
                shuffle_cursor += 1
            if kind == "steer" and event.get("reopenQuestionId"):
                reopened = event["reopenQuestionId"]
                deferred.discard(reopened)
            if instruction or (kind == "steer" and event.get("intent")):
                directive = {
                    "id": f"steer-{seq}",
                    "seq": seq,
                    "instruction": instruction,
                    "intent": event.get("intent") or "custom",
                    "targetNodeIds": list(event.get("targetNodeIds") or []),
                    "targetResourceIds": list(event.get("targetResourceIds") or []),
                    "timestamp": ts,
                }
                steering.append(directive)
                activity.append({
                    "id": f"evt-{seq}-steer",
                    "seq": seq,
                    "kind": "steer",
                    "timestamp": ts,
                    "label": instruction or f"Focus on {directive['intent']}",
                    "detail": f"Steering intent: {directive['intent']}.",
                    "editable": False,
                    "replaced": False,
                    **({"batchId": batch_id} if batch_id else {}),
                })
            elif kind == "batch" and not event.get("answers"):
                activity.append({
                    "id": f"evt-{seq}-batch",
                    "seq": seq,
                    "kind": "batch",
                    "timestamp": ts,
                    "label": "Updated model context",
                    "detail": "Applied scope selection to the health model.",
                    "editable": False,
                    "replaced": False,
                    **({"batchId": batch_id} if batch_id else {}),
                })
            elif kind == "steer" and event.get("shuffle") and not event.get("answers"):
                activity.append({
                    "id": f"evt-{seq}-shuffle",
                    "seq": seq,
                    "kind": "shuffle",
                    "timestamp": ts,
                    "label": "Rotated pressing gaps",
                    "detail": f"Advanced gap queue to slot {shuffle_cursor}.",
                    "editable": False,
                    "replaced": False,
                })
            elif kind == "steer" and event.get("reopenQuestionId") and not event.get("answers"):
                qid = event["reopenQuestionId"]
                qnode = questions_by_id.get(qid)
                qtitle = (qnode or {}).get("title") or qid
                activity.append({
                    "id": f"evt-{seq}-reopen",
                    "seq": seq,
                    "kind": "reopen",
                    "timestamp": ts,
                    "label": f"Reopened {qtitle}",
                    "detail": "Opened previous decision for editing.",
                    "questionId": qid,
                    "decisionId": event.get("editDecisionId"),
                    "editable": True,
                    "replaced": False,
                })

    activity.reverse()
    return {
        "activityEvents": activity,
        "steering": steering,
        "deferredQuestionIds": sorted(deferred),
        "reopenedQuestionId": reopened,
        "shuffleCursor": shuffle_cursor,
    }


def _reachable_catalog_questions(graph, selection, resources):
    """Return catalog question IDs reachable from active or inventory-applicable outcomes."""
    nodes = {node["id"]: node for node in graph.get("nodes", [])}
    live_types = {
        str(item.get("type") or "").casefold()
        for item in (resources or ())
        if isinstance(item, dict) and item.get("type")
    }
    selected_types = {
        str(item).casefold()
        for item in (selection or {}).get("selectedResourceTypes") or ()
        if item
    } | live_types

    roots = [
        item for item in (
            *((selection or {}).get("outcomeIds") or ()),
            *((selection or {}).get("focusIds") or ()),
        )
        if item in nodes and not nodes[item].get("dynamic")
    ]
    if not roots:
        if "O_WEBSITE_AVAILABLE" in nodes:
            roots.append("O_WEBSITE_AVAILABLE")
        # Include static catalog outcomes whose resource requirements match the live inventory.
        for node in graph.get("nodes", []):
            if node.get("kind") != "outcome" or node.get("dynamic"):
                continue
            reqs = node.get("resourceRequirements") or []
            if reqs and all(
                any(req_type.casefold() in selected_types for req_type in (group.get("anyOf") or ()))
                for group in reqs
            ):
                roots.append(node["id"])
        # Include AI or Batch static outcomes only when matching Azure resource types are selected.
        if any(t.startswith(("microsoft.cognitiveservices/", "microsoft.search/", "microsoft.machinelearningservices/")) for t in selected_types):
            if "O_GROUNDED_AI" in nodes:
                roots.append("O_GROUNDED_AI")
        if any(t.startswith("microsoft.batch/") or t.endswith("/jobs") for t in selected_types):
            if "O_FINISH_BATCH" in nodes:
                roots.append("O_FINISH_BATCH")

    outgoing = {}
    for edge in graph.get("edges", []):
        if edge.get("relation") in ("requires", "measures", "answers", "details"):
            outgoing.setdefault(edge["source"], []).append(edge["target"])

    def allowed(node_id):
        node = nodes.get(node_id)
        if not node:
            return False
        rtypes = node.get("resourceTypes") or []
        if rtypes and selected_types and not any(t.casefold() in selected_types for t in rtypes):
            return False
        return True

    seen, stack = set(), list(dict.fromkeys(roots))
    while stack:
        current = stack.pop()
        if current in seen or not allowed(current):
            continue
        seen.add(current)
        for nxt in outgoing.get(current, ()):
            if nxt not in seen:
                stack.append(nxt)
    return {
        node["question"]["id"]
        for node_id in seen
        if (node := nodes.get(node_id)) and node.get("kind") == "question"
    }


def rank_pressing_gaps(graph, answers, deferred_ids, reopened_id, steering, shuffle_cursor, selection=None, resources=()):
    """Rank open planning questions by relevance, impact, uncertainty, steering, and shuffle rotation."""
    deferred = set(deferred_ids)
    nodes_by_id = {node["id"]: node for node in graph.get("nodes", [])}
    live_types = {
        str(item.get("type") or "").casefold()
        for item in (resources or ())
        if isinstance(item, dict) and item.get("type")
    }
    reachable_catalog = _reachable_catalog_questions(graph, selection, resources) if (selection or resources) else None
    steered_nodes = {
        item.casefold()
        for directive in steering
        for item in (*directive.get("targetNodeIds", []), *directive.get("targetResourceIds", []))
    }
    steered_text = " ".join(
        f"{directive.get('intent', '')} {directive.get('instruction', '')}"
        for directive in steering
    ).casefold()
    candidates = []
    for node in graph["nodes"]:
        if node.get("kind") != "question" or "stale-scope" in node.get("tags", []):
            continue
        qid = node["question"]["id"]
        answer = answers.get(node["decisionKey"])
        answered = bool(answer and not answer.get("stale") and answer.get("state") == "answered")
        is_reopened = qid == reopened_id
        if answered and not is_reopened:
            continue
        is_agent_or_imported = node.get("origin") == "agent" or "imported" in (node.get("tags") or ())
        if not is_agent_or_imported and not is_reopened:
            if reachable_catalog is not None and qid not in reachable_catalog:
                continue
            rtypes = node.get("resourceTypes") or []
            if rtypes and live_types and not any(t.casefold() in live_types for t in rtypes):
                continue
        # Exclude questions whose prerequisite question is still unanswered (unless reopened).
        if not is_reopened and any(
            (dep := nodes_by_id.get(dep_id))
            and dep.get("kind") == "question"
            and not (
                (dep_ans := answers.get(dep["decisionKey"]))
                and not dep_ans.get("stale")
                and dep_ans.get("state") == "answered"
            )
            for dep_id in (node.get("dependsOn") or ())
        ):
            continue
        factors = node.get("priorityFactors") or {}
        score = (
            factors.get("decisionImpact", 3) * 3
            + factors.get("downstreamGain", 2) * 2
            + factors.get("uncertainty", 3) * 2
            - factors.get("answerBurden", 2)
        )
        if is_agent_or_imported:
            score += 12
        targets = {
            *(item.casefold() for item in (node.get("targetResourceIds") or [])),
            *([node["targetNodeId"].casefold()] if node.get("targetNodeId") else []),
        }
        if is_agent_or_imported and targets:
            score += 4
        if targets & steered_nodes:
            score += 8
        if steered_text and any(
            token in steered_text
            for token in (node.get("title", "").casefold(), *(str(t).casefold() for t in node.get("tags", [])))
            if len(token) >= 4
        ):
            score += 4
        if is_reopened:
            score += 20
        candidates.append({
            "questionId": qid,
            "decisionKey": node["decisionKey"],
            "title": node.get("title") or node["question"]["question"],
            "question": node["question"]["question"],
            "rationale": node["question"]["rationale"],
            "scope": node.get("scope", "workload"),
            "targetNodeId": node.get("targetNodeId"),
            "targetResourceIds": list(node.get("targetResourceIds") or []),
            "provenance": node.get("provenance", "needs_input"),
            "priorityFactors": factors,
            "dependsOn": list(node.get("dependsOn") or []),
            "widget": copy.deepcopy(node["question"]["widget"]),
            "score": score,
            "deferred": qid in deferred,
            "reopened": is_reopened,
        })
    active = sorted(
        (item for item in candidates if not item["deferred"]),
        key=lambda item: (-item["score"], item["questionId"]),
    )
    later = sorted(
        (item for item in candidates if item["deferred"]),
        key=lambda item: (-item["score"], item["questionId"]),
    )
    if active and shuffle_cursor > 0:
        # Keep a reopened question first while rotating remaining active gaps.
        pinned = [item for item in active if item["reopened"]]
        rotatable = [item for item in active if not item["reopened"]]
        if rotatable:
            shift = shuffle_cursor % len(rotatable)
            rotatable = rotatable[shift:] + rotatable[:shift]
        active = [*pinned, *rotatable]
    return [*active, *later]


def request_for_answers(graph, answers, *, include_stale_scope=True):
    index = {
        node["id"]: node for node in graph["nodes"]
        if node.get("kind") == "question" and (include_stale_scope or "stale-scope" not in node.get("tags", []))
    }
    questions = []
    for node in sorted(index.values(), key=lambda item: (
        -item.get("priority", 0), item.get("question", {}).get("id", item["id"]),
    )):
        question = copy.deepcopy(node["question"])
        answer = answers.get(node["decisionKey"])
        if answer and not answer.get("stale"):
            question["response"] = copy.deepcopy(event_response(answer))
        questions.append(question)
    return {"schema_version": "1.0.0", "questions": questions}


def project(state, events=(), imports=()):
    graph = catalog()
    imported = {item["id"]: item for item in imports}
    for event in events:
        if event.get("kind") == "import":
            imported.update({item["id"]: item for item in event.get("questions", [])})
    imports = list(imported.values())
    tasks = state.get("tasks") or []
    analysis = state.get("analysis") or next((
        task for task in reversed(tasks)
        if task.get("builder", {}).get("phase") == "analyze" and task.get("status") == "done"
    ), None)
    builder = (analysis or {}).get("builder") or {}
    result = (analysis or {}).get("result") or {}
    resources = builder.get("resources") or []
    selection = infer_selection(builder)
    known_types = {
        item.get("type", "").casefold(): item.get("type")
        for item in graph.get("resources", [])
        if item.get("type")
    }
    live_types = {
        item.get("type", "").casefold()
        for item in resources
        if isinstance(item, dict) and item.get("type")
    }
    selectable_types = set(known_types) & live_types if live_types else set(known_types)
    selection = {
        **selection,
        "selectedResourceTypes": [
            known_types[item]
            for item in (value.casefold() for value in selection["selectedResourceTypes"])
            if item in selectable_types
        ],
    }
    _, stored_selection, _ = replay_events(events, scope_hash(selection, resources))
    if stored_selection:
        stored_types = (
            [known_types[item] for item in (
                value.casefold() for value in stored_selection["selectedResourceTypes"]
            ) if item in selectable_types]
            if "selectedResourceTypes" in stored_selection
            else selection["selectedResourceTypes"]
        )
        merged_selection = {
            **selection,
            **stored_selection,
            "selectedResourceTypes": stored_types,
        }
        if "workloadIds" not in stored_selection and "workloadId" in stored_selection:
            merged_selection["workloadIds"] = [stored_selection["workloadId"]] if stored_selection["workloadId"] else []
        elif "workloadIds" in stored_selection:
            merged_selection["workloadId"] = stored_selection["workloadIds"][0] if stored_selection["workloadIds"] else ""
        if "architectureFlavors" not in stored_selection:
            primary_w = merged_selection.get("workloadId") or ""
            arch = merged_selection.get("architectureId") or "unknown"
            merged_selection["architectureFlavors"] = {primary_w: arch} if primary_w and arch != "unknown" else {}
        if "outcomeIds" not in stored_selection and "outcomeId" in stored_selection:
            merged_selection["outcomeIds"] = [stored_selection["outcomeId"]] if stored_selection["outcomeId"] else []
        elif "outcomeIds" in stored_selection:
            merged_selection["outcomeId"] = stored_selection["outcomeIds"][0] if stored_selection["outcomeIds"] else None
        if "focusIds" not in stored_selection:
            if "focusId" in stored_selection and stored_selection["focusId"]:
                merged_selection["focusIds"] = [stored_selection["focusId"]]
            else:
                merged_selection["focusIds"] = list(merged_selection.get("outcomeIds") or [])
        else:
            merged_selection["focusId"] = (
                stored_selection["focusIds"][0]
                if stored_selection["focusIds"]
                else merged_selection.get("outcomeId")
            )
        selection = merged_selection
    if builder.get("version") in ("v2", "v3"):
        selection["selectedResourceTypes"] = [
            item["type"] for item in graph["resources"] if item["type"].casefold() in live_types
        ]
    current_scope = scope_hash(selection, resources)
    answers, _, scope_revision = replay_events(events, current_scope)

    # Merge dynamically suggested workloads and outcomes from agent results (or neutral inventory derivation).
    emitted_workloads = list(result.get("suggestedWorkloads") or [])
    emitted_outcomes = list(result.get("suggestedOutcomes") or [])
    if not emitted_workloads and not emitted_outcomes and resources:
        emitted_workloads, emitted_outcomes = derive_inventory_suggestions(resources)
    existing_workloads = {item["id"]: item for item in graph.get("workloadClasses", []) if item.get("id")}
    for workload in emitted_workloads:
        wid = workload["id"]
        if wid in existing_workloads:
            existing_workloads[wid].update({
                "rationale": workload["rationale"],
                "backed": workload["backed"],
                "matchedResourceIds": list(workload["matchedResourceIds"]),
                "provenance": workload.get("provenance", "inferred"),
            })
        else:
            entry = {
                "id": wid,
                "label": workload["label"],
                "rationale": workload["rationale"],
                "backed": workload["backed"],
                "matchedResourceIds": list(workload["matchedResourceIds"]),
                "recommendedResourceTypes": list(workload["expectedResourceTypes"]),
                "provenance": workload.get("provenance", "inferred"),
                "dynamic": True,
                "architectures": [
                    {"id": "unknown", "label": "Not sure yet"},
                    {"id": "other", "label": "Other"},
                ],
            }
            graph["workloadClasses"].append(entry)
            existing_workloads[wid] = entry

    existing_nodes = {node["id"]: node for node in graph["nodes"]}
    for outcome in emitted_outcomes:
        oid = outcome["id"]
        if oid in existing_nodes:
            existing_nodes[oid].update({
                "backed": outcome["backed"],
                "requiredResourceTypes": list(outcome["requiredResourceTypes"]),
                "missingResourceTypes": list(outcome["missingResourceTypes"]),
                "relatedWorkloadIds": list(outcome["relatedWorkloadIds"]),
                "provenance": outcome.get("provenance", "inferred"),
            })
        else:
            node = {
                "id": oid,
                "kind": "outcome",
                "title": outcome["label"],
                "summary": outcome["summary"],
                "description": outcome["summary"],
                "sourceClass": "agent",
                "origin": "agent",
                "resolution": "open",
                "confidence": "proposed",
                "priority": 96,
                "dynamic": True,
                "backed": outcome["backed"],
                "requiredResourceTypes": list(outcome["requiredResourceTypes"]),
                "missingResourceTypes": list(outcome["missingResourceTypes"]),
                "relatedWorkloadIds": list(outcome["relatedWorkloadIds"]),
                "provenance": outcome.get("provenance", "inferred"),
                "tags": ["agent", "dynamic"],
            }
            graph["nodes"].append(node)
            existing_nodes[oid] = node

    for node in graph["nodes"]:
        if node.get("kind") != "evidence":
            continue
        if node["id"] == "E_RESOURCE_INVENTORY":
            node["evidenceState"] = "observed" if resources else "unknown"
            node["resolution"] = "resolved" if resources else "open"
        elif node["id"] == "E_RESOURCE_HEALTH":
            observed = any(item.get("availabilityState") for item in resources)
            node["evidenceState"] = "observed" if observed else "unknown"
            node["resolution"] = "resolved" if observed else "open"
        elif node["id"] == "E_METRIC_INVENTORY":
            metrics = builder.get("observedMetrics") or result.get("metrics") or []
            node["evidenceState"] = "observed" if metrics else "unknown"
            node["resolution"] = "resolved" if metrics else "open"
        elif node["id"] == "E_SIGNAL_VERIFICATION":
            checks = builder.get("signalChecks") or []
            states = [str(item.get("status", "")).casefold() for item in checks]
            if any(state == "verified" for state in states):
                node["evidenceState"] = "observed"
                node["resolution"] = "resolved"
            elif any("denied" in state or "forbidden" in state for state in states):
                node["evidenceState"] = "denied"
            elif any("unsupported" in state for state in states):
                node["evidenceState"] = "unsupported"
            else:
                node["evidenceState"] = "unknown"
                node["resolution"] = "open"
        elif node["id"] == "E_WORKSPACE_QUERY":
            observed = bool(builder.get("observedMetrics"))
            node["evidenceState"] = "observed" if observed else "unknown"
            node["resolution"] = "resolved" if observed else "open"
        else:
            node["evidenceState"] = "unknown"
            node["resolution"] = "open"

    extra_questions = []
    interactive_version = builder.get("version") in ("v2", "v3")
    if interactive_version and tasks:
        agent_questions, prior_questions = {}, {}
        baseline_seq = max(
            (task["seq"] for task in tasks if task.get("status") == "done"
             and task.get("builder", {}).get("version") in ("v2", "v3") and task["builder"].get("baseline")),
            default=0,
        )
        recorded_ids = {event.get("questionId") for event in answers.values()}
        for task in tasks:
            if task.get("builder", {}).get("version") in ("v2", "v3") and task.get("status") == "done":
                for question in (task.get("result") or {}).get("questions") or []:
                    if task["seq"] >= baseline_seq:
                        agent_questions[question["id"]] = question
                    elif question["id"] in recorded_ids:
                        prior_questions[question["id"]] = question
        for question_id, question in prior_questions.items():
            if question_id not in agent_questions:
                node = _question_node(question, resources=resources)
                node["tags"].append("stale-scope")
                extra_questions.append(node)
        questions = agent_questions.values()
    else:
        questions = result.get("questions") or []
    catalog_questions = {
        node["question"]["id"]: node for node in graph["nodes"] if node.get("kind") == "question"
    }
    for question in questions:
        existing = catalog_questions.get(question["id"])
        if existing:
            if interactive_version and "proposed" in question["widget"]:
                normalized = normalize_value(existing["question"]["widget"], question["widget"]["proposed"], resources)
                if normalized is not None:
                    existing["question"]["widget"]["proposed"] = copy.deepcopy(normalized)
                    existing["proposalMode"] = "prefill"
                    existing["proposalSource"] = "agent"
            for field in ("targetNodeId", "targetResourceIds", "scope", "provenance", "title"):
                if field in question and question[field]:
                    existing[field] = copy.deepcopy(question[field])
        else:
            extra_questions.append(_question_node(question, resources=resources))
    for question in imports:
        extra_questions.append(_question_node(question, imported=True, resources=resources))

    used = {node["id"] for node in graph["nodes"]}
    new_questions = [node for node in extra_questions if node["id"] not in used]
    active_questions = [node for node in new_questions if "stale-scope" not in node["tags"]]
    for node in new_questions:
        used.add(node["id"])
        graph["nodes"].append(node)
    if active_questions:
        root_id = _node_id("O_WORKLOAD_QUESTIONS", used)
        root = {
            "id": root_id,
            "kind": "outcome",
            "title": "Resolve workload-specific questions",
            "summary": "Review questions discovered from this Session's analysis.",
            "description": "Questions supplied by this workload analysis or an imported request document.",
            "sourceClass": "research",
            "resolution": "open",
            "confidence": "proposed",
            "priority": 98,
            "tags": ["session", "questions"],
        }
        graph["nodes"].append(root)
        for node in active_questions:
            graph["edges"].append({
                "id": f"{root_id}-{node['id']}",
                "source": root_id,
                "target": node["id"],
                "relation": "details",
            })
        if not interactive_version and (
            not stored_selection or (not stored_selection.get("outcomeId") and not stored_selection.get("outcomeIds"))
        ):
            selection = {
                **selection,
                "outcomeId": root_id,
                "outcomeIds": [root_id],
                "focusId": root_id,
                "focusIds": [root_id],
            }

    for node in graph["nodes"]:
        if node.get("kind") != "question":
            continue
        answer = answers.get(node["decisionKey"])
        if not answer or answer.get("stale"):
            continue
        response = event_response(answer)
        if response is None:
            continue
        node["answerState"] = response["state"]
        if response["state"] == "answered":
            node["answerValue"] = response["value"]
            node["provenance"] = "user_provided"
        else:
            node.pop("answerValue", None)

    request = request_for_answers(graph, answers, include_stale_scope=not interactive_version)
    current_answers = {
        key: {
            **copy.deepcopy(event_response(event) or {}),
            "questionId": event["questionId"],
            "scopeHash": event["scopeHash"],
            "updatedAt": event.get("recordedAt") or event.get("ts"),
            "provenance": event.get("provenance", "user"),
            "stale": bool(event.get("stale")),
        }
        for key, event in answers.items()
    }
    answered_ids = {
        answer["questionId"] for answer in current_answers.values()
        if answer.get("state") == "answered" and not answer.get("stale")
    }
    gaps = [
        gap for gap in (result.get("gapItems") or [])
        if not gap.get("questionId") or gap["questionId"] not in answered_ids
    ] + list(((result.get("plan") or {}).get("gaps") or []))
    if interactive_version:
        questions_by_id = {
            node["question"]["id"]: node["question"]["question"]
            for node in graph["nodes"] if node.get("kind") == "question"
        }
        for answer in current_answers.values():
            question = questions_by_id.get(answer["questionId"], answer["questionId"])
            if answer.get("stale"):
                gaps.append({"id": answer["questionId"],
                             "summary": f"Previous answer needs review: {question}"})
            elif answer.get("state") in ("unknown", "declined"):
                gaps.append({"id": answer["questionId"],
                             "summary": f"{answer['state'].capitalize()}: {question}"})
    ledger_meta = replay_v3_ledger(events, graph)
    pressing_gaps = rank_pressing_gaps(
        graph,
        answers,
        ledger_meta["deferredQuestionIds"],
        ledger_meta["reopenedQuestionId"],
        ledger_meta["steering"],
        ledger_meta["shuffleCursor"],
        selection=selection,
        resources=resources,
    )
    return {
        "schema_version": "1.0.0",
        "graph": graph,
        "selection": selection,
        "scopeHash": current_scope,
        "scopeRevision": scope_revision,
        "answers": current_answers,
        "requestForAnswers": request,
        "gaps": gaps,
        "resources": copy.deepcopy(resources),
        "suggestedWorkloads": copy.deepcopy(emitted_workloads),
        "suggestedOutcomes": copy.deepcopy(emitted_outcomes),
        "pressingGaps": pressing_gaps,
        "shuffleCursor": ledger_meta["shuffleCursor"],
        "steering": ledger_meta["steering"],
        "activityEvents": ledger_meta["activityEvents"],
        "reopenedQuestionId": ledger_meta["reopenedQuestionId"],
    }
