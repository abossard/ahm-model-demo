"""Compile a confirmed resource selection and a proposed topology into one inspectable model."""

import html
import json
import re

import model_diff
from contracts.builder_rules import builder_problems
from contracts.show_me import plain_result

DEPENDENCIES = {"aggregationType": "WorstOf", "ignoreUnknown": False}
DECISION_SOURCES = {"inventory": "Azure inventory", "measurement": "Signal check",
                    "assumption": "Planning assumption", "userInput": "Your adjustment"}


def metric_binding(metric):
    return {
        "name": "workload-metric", "displayName": metric["metricName"], "signalKind": "AzureResourceMetric",
        "metricName": metric["metricName"], "metricNamespace": metric["metricNamespace"],
        "aggregationType": metric["aggregation"], "timeGrain": "PT5M", "refreshInterval": "PT5M",
        "evaluationRules": {"unhealthyRule": {"operator": metric["operator"], "threshold": metric["threshold"]}},
    }


def md(value):
    """Make a single text cell safe in a Markdown table, heading or list."""
    return re.sub(r"([\\|\x60*_\[\]#!~])", r"\\\1", html.escape(" ".join(str(value).split()), quote=False))


def confirmed_plan(plan, selected):
    selected = {arm.casefold(): arm for arm in selected}
    flows = []
    for flow in plan["flows"]:
        components = []
        for component in flow["components"]:
            ids = [selected[arm.casefold()] for arm in component["resourceIds"] if arm.casefold() in selected]
            if ids:
                components.append({**component, "resourceIds": ids})
        if components:
            flows.append({**flow, "components": components})
    scoped = {**plan, "flows": flows}
    if "decisions" in plan:
        scoped["decisions"] = [d for d in plan["decisions"] if all(arm.casefold() in selected for arm in d["resourceIds"])]
    return scoped


def metrics_for(task):
    return task["builder"].get("metrics", task["result"].get("metrics", []))


def v2_proposal(analysis):
    result = plain_result(analysis["result"])
    source = analysis["builder"]
    baseline = source.get("baseline", False)
    rows = result["rows"]
    groups = [{"name": "Selected resources", "purpose": "Monitor the selected Azure resources.",
               "resourceIds": [row["resourceId"] for row in rows]}]
    proposal = {
        "id": "v2-model",
        "title": "Resource health model" if baseline else "Outcome-oriented health model",
        "summary": result["summary"],
        "tradeoff": ("Resource availability alone does not describe workload outcomes." if baseline
                     else "The model reflects the saved workload context and its remaining gaps."),
        "structure": "direct" if baseline else "planned",
        "groups": groups,
    }
    builder = {**source, "phase": "propose", "rows": rows, "metrics": result.get("metrics", []),
               "analysisSeq": analysis["seq"], "delta": result.get("delta", [])}
    if not baseline:
        builder["plan"] = result["plan"]
    else:
        builder.pop("plan", None)
    return {**analysis, "builder": builder, "result": {"kind": "builderProposals", "proposals": [proposal]}}


def plan_sections(plan, labels):
    lines = ["## Workload objective", "", md(plan["objective"]), "", "## Flows and components", ""]
    for flow in plan["flows"]:
        lines += [f"### {md(flow['name'])}", "", md(flow["objective"]), "",
                  f"**Failure scenario.** {md(flow['failureScenario'])}", "",
                  "| Component | Azure resources | Candidate signal to investigate |", "| --- | --- | --- |"]
        for component in flow["components"]:
            names = ", ".join(labels[r.casefold()] for r in component["resourceIds"])
            lines.append(f"| {md(component['name'])} | {names} | {md(component['signal'])} |")
        lines.append("")
    if plan.get("decisions"):
        lines += ["## Why these choices were made", ""]
        for decision in plan["decisions"]:
            sources = ", ".join(labels[arm.casefold()] for arm in decision["resourceIds"])
            lines += [f"**{md(decision['choice'])}**", "", md(decision["reason"]), "",
                      f"{DECISION_SOURCES[decision['basis']]} · {sources}", ""]
    if plan["gaps"]:
        lines += ["### Evidence gaps", "", *(f"- {md(gap)}" for gap in plan["gaps"]), ""]
    return lines


def planning_sections(builder):
    answers = builder.get("planningAnswers") or {}
    gaps = builder.get("planningGaps") or []
    if not answers and not gaps:
        return []
    lines = ["## Planning answers and open gaps", ""]
    if answers:
        lines += [
            "| Question | State | Value | Scope |",
            "| --- | --- | --- | --- |",
        ]
        for key in sorted(answers):
            answer = answers[key]
            value = answer.get("value", "")
            if isinstance(value, (list, dict)):
                value = json.dumps(value, sort_keys=True, ensure_ascii=False)
            state = "stale" if answer.get("stale") else answer.get("state", "open")
            lines.append(
                f"| {md(answer.get('questionId') or key)} | {md(state)} | "
                f"{md(value)} | {md(answer.get('scopeHash', ''))} |"
            )
        lines.append("")
    if gaps:
        lines += ["### Open planning gaps", ""]
        for gap in gaps:
            if isinstance(gap, dict):
                text = gap.get("summary") or gap.get("id") or json.dumps(gap, sort_keys=True)
            else:
                text = gap
            lines.append(f"- {md(text)}")
        lines.append("")
    lines.append(
        "Answers inform the planning view. Unknown or declined items remain visible as gaps and do not block model creation."
    )
    lines.append("")
    return lines


def documents(task, proposal, entities, relationships, verification, planned_alerts=()):
    builder = task["builder"]
    model = task["target"]["name"]
    labels = {e["name"]: md(e["displayName"]) for e in entities}
    parent_of = {r["child"]: r["parent"] for r in relationships}
    children = [e for e in entities if e.get("resourceId")]
    plan = [
        f"# Health model for {md(model)}", "", "## What does health mean for this workload?", "",
        md(proposal["summary"]), "", f"**Design choice.** {md(proposal['title'])}. {md(proposal['tradeoff'])}", "",
    ]
    row_names = {e["resourceId"].casefold(): labels[e["name"]] for e in children}
    planning = []
    if "plan" in builder:
        topology = {"planned": "Workload → user flow → component → Azure resource",
                    "grouped": "Workload → group → Azure resource", "direct": "Workload → Azure resource"}
        planning = [f"**Selected model structure.** {topology[proposal['structure']]}.", ""]
        if revision := builder.get("revision"):
            planning += ["## Requested adjustment", "", md(revision["prompt"]), ""]
        planning.extend(plan_sections(builder["plan"], row_names))
        planning.extend(planning_sections(builder))
        plan.extend(planning)
    elif builder.get("version") in ("v2", "v3"):
        planning = planning_sections(builder)
        plan.extend(planning)
    if proposal["structure"] != "planned":
        plan += ["## Workload coverage", "", "| Area | What it supports | Resources |", "| --- | --- | --- |"]
        for group in proposal["groups"]:
            names = ", ".join(row_names[r.casefold()] for r in group["resourceIds"])
            plan.append(f"| {md(group['name'])} | {md(group['purpose'])} | {names} |")
    plan += ["", "## Model structure", "", "| Entity | Depends on |", "| --- | --- |"]
    plan.extend(f"| {labels[parent]} | {labels[child]} |" for child, parent in parent_of.items())
    plan += [
        "", "## Reading health", "",
        "The model takes the worst contributing state of its dependencies. Unknown readings are included. "
        "A Limited dependency can degrade its parent. A Suppressed dependency is visible but does not contribute to its parent.",
        "", "Platform availability comes from Azure Resource Health where the service supplies it. "
        "A verified metric compares the observed five-minute measure with the proposed threshold. "
        "The model identity needs permission to read each data source.", "",
    ]
    if verification:
        plan += ["| Resource | Signal | Signal test | Observation |", "| --- | --- | --- | --- |"]
        for test in verification:
            reading = test["value"] if test["value"] is not None else test["error"]
            plan.append(f"| {labels[test['entity']]} | {md(test['signal'])} | {md(test['status'])} | {md(reading)} |")
    if planned_alerts:
        plan += ["", "## Planned alerts", "", "These suggestions are not deployed by Apply.", ""]
        plan.extend(
            f"- {md(alert['entityDisplayName'])}: {md(', '.join(alert['states']))}. "
            f"{md(alert['reason'])} ({md(DECISION_SOURCES[alert['basis']])})."
            for alert in planned_alerts
        )
    spec = [
        f"# Model specification for {md(model)}", "", "## Model intent", "",
        md(proposal["title"]), "", md(proposal["summary"]), "", "## Source material and decisions", "",
        f"- Resource Graph supplied the IDs and types of the {len(children)} resources retained in the review.",
        (f"- Analysis Task {md(builder.get('analysisSeq', 'unknown'))}. The saved draft was created {md(task.get('createdAt', 'at an unrecorded time'))}."
         if builder.get("version") in ("v2", "v3") else
         f"- Analysis Task {md(builder.get('analysisSeq', 'unknown'))}. The proposal Task was started {md(task.get('createdAt', 'at an unrecorded time'))}."),
        ("- Display names come from Azure inventory. Purposes and impact reflect the current proposal and recorded answers."
         if builder.get("version") in ("v2", "v3") else
         "- Display names, purposes and impact below come from the confirmed review table. Groups and dependency links represent the proposed monitoring design."),
        f"- The selected design is {md(proposal['title'])}. {md(proposal['tradeoff'])}", "",
        *planning, "## Entity plan and Designer layout", "",
        "| Azure entity name | Display name | Parent | Impact | Position (x, y) | Purpose | Source resource |",
        "| --- | --- | --- | --- | --- | --- | --- |",
    ]
    for entity in entities:
        name = entity["name"]
        spec.append(f"| {md(name)} | {labels[name]} | {md(parent_of.get(name, 'Root'))} | {md(entity['impact'])} | "
                    f"{entity['x']}, {entity['y']} | {md(entity['purpose'])} | {md(entity.get('resourceId', 'Model structure'))} |")
    spec += ["", "## Signals and verification", "", "| Entity | Signal | Query or source | Result | Observation or gap |",
             "| --- | --- | --- | --- | --- |"]
    for test in verification:
        detail = test["value"] if test["value"] is not None else test["error"]
        spec.append(f"| {md(test['entity'])} | {md(test['signal'])} | {md(test['query'])} | {md(test['status'])} | {md(detail)} |")
    spec += ["", "## Thresholds and rollup", "", "All dependency groups use WorstOf and include Unknown. "
             "Azure Resource Health supplies platform availability without a custom threshold."]
    for metric in metrics_for(task):
        spec.append(f"- {md(metric['metricName'])} on {row_names[metric['resourceId'].casefold()]} uses a five-minute "
                    f"{md(metric['aggregation'])}. The reviewed unhealthy rule is {md(metric['operator'])} {metric['threshold']}.")
    alert_gap = (
        "- Planned alerts are suggestions only. Apply does not create alert rules or recipients."
        if planned_alerts else
        "- Alert recipients and service-level objectives remain governed by the recorded planning answers. "
        "No answer is treated as deployment approval."
        if builder.get("planningAnswers")
        else "- No alert recipients or service level objectives were specified. No alert rules or targets are proposed."
    )
    spec += ["", "## Gaps and open decisions", "", "- Platform availability coverage varies by Azure service. "
             "The model identity needs Monitoring Reader access to the resources supplying signals. Review missing readings after provisioning.",
             alert_gap, "", "## Intent acceptance", "",
             ("The selected inventory and recorded answers are retained with this draft. "
              "Provisioning approval and its outcome are recorded separately on the Session Task."
              if builder.get("version") in ("v2", "v3") else
              "The resource review was confirmed before these alternatives were generated. "
              "Provisioning approval and its outcome are recorded separately on the Session Task."), ""]
    if planned_alerts:
        spec += ["## Planned alerts", "", "These suggestions are not deployed by Apply.", ""]
        spec.extend(
            f"- {md(alert['entityDisplayName'])}: {md(', '.join(alert['states']))}. "
            f"{md(alert['reason'])} ({md(DECISION_SOURCES[alert['basis']])})."
            for alert in planned_alerts
        )
        spec.append("")
    return "\n".join(plan) + "\n", "\n".join(spec)


def monitoring_scopes(changes):
    """Only resource bindings with an enabled signal require access."""
    scopes = {}
    for change in changes:
        source = change["after"].get("signalGroups", {}).get("azureResource", {})
        if source.get("signals") or source.get("resourceHealth", {}).get("enabled") == "Enabled":
            scope = source["azureResourceId"]
            scopes.setdefault(scope.casefold(), scope)
    return list(scopes.values())


def preview(task, proposal_id):
    """Only the stored, schema-checked proposal and confirmed rows determine what can be written."""
    proposal = next((p for p in plain_result(task["result"])["proposals"] if p["id"] == proposal_id), None)
    if proposal is None:
        raise ValueError("Select a design from this Task.")
    root = task["target"]["name"]
    rows = {row["resourceId"].casefold(): row for row in task["builder"]["rows"]}
    inventory = {r["id"].casefold(): r for r in task["builder"]["resources"]}
    metrics = {m["resourceId"].casefold(): m for m in metrics_for(task)}
    entities, relationships, changes, verification, findings = [], [], [], [], []

    def add_entity(name, label, purpose, x, y, *, parent=None, row=None, kind="resource", provenance=None, source_id=None):
        impact = row["impact"] if row else "Standard"
        entity = {"name": name, "displayName": label, "purpose": purpose, "impact": impact, "x": x, "y": y, "kind": kind}
        if source_id:
            entity["sourceId"] = source_id
        props = {"canvasPosition": {"x": x, "y": y}, "signalGroups": {"dependencies": DEPENDENCIES}}
        if parent:
            props.update(displayName=label, impact=impact)
        entity_signals = []
        if row:
            arm = row["resourceId"]
            entity["resourceId"] = arm
            metric = metrics.get(arm.casefold())
            availability = inventory[arm.casefold()].get("availabilityState")
            props["signalGroups"]["azureResource"] = {
                "authenticationSetting": "auth-system", "azureResourceId": arm,
                "resourceHealth": {"enabled": "Enabled" if availability else "Disabled"},
            }
            if metric:
                props["signalGroups"]["azureResource"]["signals"] = [metric_binding(metric)]
            verification.append({"entity": name, "signal": "Azure Resource Health", "query": arm,
                                 "status": "verified" if availability else "not_run", "value": availability or None,
                                 "error": None if availability else "Resource Graph returned no availability reading. Platform availability is disabled."})
            entity_signals.append({
                "name": "Azure Resource Health",
                "kind": "AzureResourceHealth",
                "status": "verified" if availability else "not_run",
                "value": availability or None,
                "provenance": "azure_verified" if availability else "needs_input",
            })
            if not availability and not metric:
                findings.append({"severity": "medium", "entity": name, "text": "No measured signal was available for this resource. Its health will be Unknown until a signal reports.", "changeIds": []})
            if metric:
                verification.append({"entity": name, "signal": metric["metricName"], "status": "verified",
                                     "query": f"{metric['metricNamespace']} / {metric['metricName']} ({metric['aggregation']}, PT5M)",
                                     "value": metric["sample"], "error": None})
                entity_signals.append({
                    "name": metric["metricName"],
                    "kind": "AzureResourceMetric",
                    "status": "verified",
                    "value": metric["sample"],
                    "threshold": metric["threshold"],
                    "operator": metric["operator"],
                    "provenance": metric.get("provenance") or "azure_verified",
                })
            resolved_provenance = provenance or row.get("provenance") or (
                "azure_verified" if (availability or metric) else "needs_input"
            )
            proposal_state = "confirmed" if resolved_provenance in ("azure_verified", "user_provided") else "proposed"
        else:
            resolved_provenance = provenance or ("azure_verified" if kind == "root" and task["builder"].get("baseline") else "inferred")
            proposal_state = "confirmed" if resolved_provenance in ("azure_verified", "user_provided") else "proposed"
        entity["provenance"] = resolved_provenance
        entity["proposalState"] = proposal_state
        entity["signals"] = entity_signals
        entities.append(entity)
        changes.append({"id": f"entity-{name}", "op": "add" if parent else "change", "kind": "entity",
                        "name": name, "after": props, "reason": purpose})
        if parent:
            edge_provenance = resolved_provenance if resolved_provenance == "user_provided" else (
                "azure_verified" if row and resolved_provenance == "azure_verified" and task["builder"].get("baseline") else "inferred"
            )
            relationships.append({
                "parent": parent,
                "child": name,
                "provenance": edge_provenance,
                "proposalState": "confirmed" if edge_provenance in ("azure_verified", "user_provided") else "proposed",
            })
            changes.append({"id": f"link-{name}", "op": "add", "kind": "relationship", "name": f"link-{name}",
                            "after": {"parentEntityName": parent, "childEntityName": name}, "reason": purpose})

    def center(first, count):
        return 40 + 240 * first + 120 * (count - 1)

    root_prov = "user_provided" if task["builder"].get("planningAnswers") else (
        "azure_verified" if task["builder"].get("baseline") else "inferred"
    )
    add_entity(root, root, proposal["summary"], center(0, len(rows)), 40, kind="root", provenance=root_prov)
    leaf = 0
    def add_resources(resource_ids, parent, y):
        nonlocal leaf
        for arm in resource_ids:
            row = rows[arm.casefold()]
            # Resuming an older approved proposal keeps its original display names.
            label = inventory[arm.casefold()]["name"] if "plan" in task["builder"] else row["displayName"]
            add_entity(f"{root}-resource-{leaf + 1}", label, row["purpose"], center(leaf, 1), y,
                       parent=parent, row=row, kind="resource")
            leaf += 1

    if proposal["structure"] == "planned":
        for i, flow in enumerate(task["builder"]["plan"]["flows"], 1):
            flow_id = f"{root}-flow-{i}"
            count = sum(len(component["resourceIds"]) for component in flow["components"])
            add_entity(flow_id, flow["name"], flow["objective"], center(leaf, count), 210,
                       parent=root, kind="flow", provenance=flow.get("provenance") or "inferred",
                       source_id=flow.get("id"))
            for j, component in enumerate(flow["components"], 1):
                component_id = f"{root}-component-{i}-{j}"
                ids = component["resourceIds"]
                add_entity(component_id, component["name"], f"Supports {flow['name']}.", center(leaf, len(ids)), 380,
                           parent=flow_id, kind="component", provenance=component.get("provenance") or "inferred",
                           source_id=component.get("id"))
                add_resources(ids, component_id, 550)
    else:
        for i, group in enumerate(proposal["groups"], 1):
            ids = group["resourceIds"]
            if proposal["structure"] == "grouped":
                group_id = f"{root}-area-{i}"
                add_entity(group_id, group["name"], group["purpose"], center(leaf, len(ids)), 210,
                           parent=root, kind="group", provenance="inferred")
                add_resources(ids, group_id, 380)
            else:
                add_resources(ids, root, 210)
    diff = {"kind": "diff", "summary": proposal["summary"], "changes": changes, "verification": verification, "findings": findings}
    planned_alerts = []
    for alert in task["builder"].get("plan", {}).get("plannedAlerts", []):
        target = alert["target"]
        if target == "root":
            name = root
        elif target == "resource":
            name = next(e["name"] for e in entities if e.get("resourceId", "").casefold() == alert["resourceId"].casefold())
        else:
            flows = task["builder"]["plan"]["flows"]
            flow_index = next(i for i, flow in enumerate(flows, 1) if flow["name"] == alert["flow"])
            name = f"{root}-flow-{flow_index}"
            if target == "component":
                parts = flows[flow_index - 1]["components"]
                component_index = next(i for i, part in enumerate(parts, 1) if part["name"] == alert["component"])
                name = f"{root}-component-{flow_index}-{component_index}"
        label = next(entity["displayName"] for entity in entities if entity["name"] == name)
        planned_alerts.append({
            **alert,
            "entity": name,
            "entityDisplayName": label,
            "status": "proposed",
            "provenance": alert.get("provenance") or ("user_provided" if alert.get("basis") == "userInput" else "inferred"),
        })
    plan, spec = documents(task, proposal, entities, relationships, verification, planned_alerts)
    return {
        **proposal,
        "entities": entities,
        "relationships": relationships,
        "diff": diff,
        "monitoringScopes": monitoring_scopes(changes),
        "plan": plan,
        "modelspec": spec,
        **({"plannedAlerts": planned_alerts, "delta": task["builder"].get("delta", [])}
           if task["builder"].get("version") in ("v2", "v3") else {}),
        **({"requestForAnswers": task["builder"]["planningRequestForAnswers"]}
           if task["builder"].get("planningRequestForAnswers") else {}),
    }


def v3_projection(state, preview_data, planning):
    """Project node-anchored question bindings, spotlight paths, readiness score, and execution milestones."""
    entities = preview_data.get("entities") or []
    relationships = preview_data.get("relationships") or []
    root_name = entities[0]["name"] if entities else (state.get("target") or {}).get("name", "")
    parent_of = {rel["child"]: rel["parent"] for rel in relationships}
    by_name = {entity["name"]: entity for entity in entities}
    by_resource = {
        entity["resourceId"].casefold(): entity["name"]
        for entity in entities if entity.get("resourceId")
    }
    by_source_id = {
        entity["sourceId"].casefold(): entity["name"]
        for entity in entities if entity.get("sourceId")
    }
    by_display = {
        entity["displayName"].casefold(): entity["name"]
        for entity in entities if entity.get("displayName")
    }

    def resolve_node(node_ref, resource_ids):
        if node_ref:
            if node_ref in by_name:
                return node_ref
            low = node_ref.casefold()
            if low in by_resource:
                return by_resource[low]
            if low in by_source_id:
                return by_source_id[low]
            if low in by_display:
                return by_display[low]
        for rid in resource_ids or ():
            mapped = by_resource.get(rid.casefold())
            if mapped:
                return mapped
        return root_name

    def lineage(node_name):
        ancestors, edge_ids = [], []
        current = node_name
        seen = set()
        while current in parent_of and current not in seen:
            seen.add(current)
            parent = parent_of[current]
            ancestors.append(parent)
            edge_ids.append(f"{parent}->{current}")
            current = parent
        return ancestors, edge_ids

    answers = planning.get("answers") or {}
    reopened_id = planning.get("reopenedQuestionId")
    question_targets = {}
    open_by_node = {}
    for node in (planning.get("graph") or {}).get("nodes", []):
        if node.get("kind") != "question" or "stale-scope" in node.get("tags", []):
            continue
        qid = node["question"]["id"]
        target_resources = list(node.get("targetResourceIds") or [])
        target_entity = resolve_node(node.get("targetNodeId"), target_resources)
        ancestors, edge_ids = lineage(target_entity)
        question_targets[qid] = {
            "questionId": qid,
            "targetNodeId": target_entity,
            "targetResourceIds": target_resources,
            "scope": node.get("scope", "workload"),
            "ancestorNodeIds": ancestors,
            "edgeIds": edge_ids,
        }
        answer = answers.get(node["decisionKey"])
        answered = bool(answer and not answer.get("stale") and answer.get("state") == "answered")
        if not answered or qid == reopened_id:
            open_by_node.setdefault(target_entity, []).append(qid)

    analysis = state.get("analysis") or {}
    result = analysis.get("result") or {}
    baseline = bool((analysis.get("builder") or {}).get("baseline"))
    creation = state.get("creation") or {}
    applied = creation.get("status") == "created"
    updating = bool(state.get("updating"))
    answered_count = sum(
        1 for entry in answers.values()
        if entry.get("state") == "answered" and not entry.get("stale")
    )
    open_gap_count = len(planning.get("pressingGaps") or [])
    verified_signals = sum(
        1 for item in (preview_data.get("diff") or {}).get("verification", [])
        if item.get("status") == "verified"
    )
    planned_alerts = preview_data.get("plannedAlerts") or []

    if applied:
        score, maturity = 10, "applied"
    elif baseline:
        score = 2 + (1 if verified_signals else 0) + (1 if len(entities) > 1 else 0)
        maturity = "resource_only"
    else:
        score = 4
        if verified_signals:
            score += 1
        if answered_count >= 1:
            score += 2
        if answered_count >= 3:
            score += 1
        if planned_alerts:
            score += 1
        score = min(9, score)
        maturity = "outcome_oriented"

    warnings = len((preview_data.get("diff") or {}).get("findings", []))
    blockers = 1 if (updating or state.get("failedRevision")) else 0
    readiness = {
        "score": score,
        "maxScore": 10,
        "maturity": maturity,
        "answeredCount": answered_count,
        "openGapCount": open_gap_count,
        "blockerCount": blockers,
        "warningCount": warnings,
        "applyEligible": blockers == 0 and not applied,
    }

    if updating:
        updating_activity = (state.get("updating") or {}).get("activity") or []
        tools_run = len(updating_activity)
        resource_count = len((analysis.get("builder") or {}).get("resources") or [])
        execution_steps = [
            {
                "id": "discover-inventory",
                "label": "Inspect selected resources",
                "status": "done",
                "detail": f"Loaded {resource_count} selected resource(s).",
            },
            {
                "id": "inspect-signals",
                "label": "Evaluate observed signals",
                "status": "done" if tools_run >= 2 else "running",
                "detail": f"Checking platform metrics across {resource_count} resource(s).",
            },
            {
                "id": "derive-topology",
                "label": "Derive workloads and outcomes",
                "status": "running" if tools_run >= 2 else "pending",
                "detail": "Updating workload structure, provenance, and dependency links.",
            },
            {
                "id": "rank-gaps",
                "label": "Anchor open decisions",
                "status": "pending",
                "detail": "Preparing node-anchored questions for the updated model.",
            },
        ]
    else:
        execution_steps = result.get("executionSteps") or [
            {
                "id": "discover-inventory",
                "label": "Read selected Azure resources",
                "status": "done",
                "detail": f"Loaded {len((analysis.get('builder') or {}).get('resources') or [])} selected resources.",
            },
            {
                "id": "inspect-signals",
                "label": "Check available platform signals",
                "status": "done",
                "detail": f"Verified {verified_signals} signal source(s) across the selection.",
            },
            {
                "id": "derive-topology",
                "label": "Build model graph and provenance",
                "status": "done",
                "detail": f"Compiled {len(entities)} entities and {len(relationships)} dependency edges.",
            },
            {
                "id": "rank-gaps",
                "label": "Rank pressing decisions",
                "status": "done",
                "detail": f"Prepared {open_gap_count} open decision(s) anchored to model nodes.",
            },
        ]

    diff_summary = {
        "entityCount": len(entities),
        "relationshipCount": len(relationships),
        "changedEntities": [entity["name"] for entity in entities if entity.get("proposalState") == "proposed"],
        "changedEdges": [f"{rel['parent']}->{rel['child']}" for rel in relationships if rel.get("proposalState") == "proposed"],
        "blockers": blockers,
        "warnings": warnings,
        "delta": preview_data.get("delta") or [],
    }

    return {
        "questionTargets": question_targets,
        "openQuestionIdsByNode": open_by_node,
        "readiness": readiness,
        "executionSteps": execution_steps,
        "diffSummary": diff_summary,
    }


def validate(task, result):
    problems = builder_problems(result, task["builder"])
    if problems:
        return problems
    if result["kind"] == "builderAnalysis" and task["builder"].get("version") in ("v2", "v3"):
        proposal = v2_proposal({**task, "result": result})
        previewed = preview(proposal, "v2-model")
        base = {"entities": [{"name": task["target"]["name"], "properties": {}}], "relationships": [], "signalDefinitions": []}
        selected = [r["resourceId"] for r in result["rows"]]
        return model_diff.validate_result(previewed["diff"], base, task["target"], allowed_ids=selected)
    if result["kind"] != "builderProposals":
        return problems
    # Validate the graph exactly as it will be written, including Azure's automatically created root.
    base = {"entities": [{"name": task["target"]["name"], "properties": {}}], "relationships": [], "signalDefinitions": []}
    selected = [r["resourceId"] for r in task["builder"]["rows"]]
    for proposal in result["proposals"]:
        previewed = preview({**task, "result": result}, proposal["id"])
        problems.extend(model_diff.validate_result(previewed["diff"], base, task["target"], allowed_ids=selected))
    return problems
