"""Validate a schema-checked builder result against the specific resources of its Task.

Both the agent's correction loop and the web app's write boundary use this module.
Their Docker build contexts are independent. The contract parity test checks both copies.
"""

from collections import Counter
from math import isfinite


def referenced_resources(resources):
    """Short references belong to one Task's ordered inventory."""
    return [{**row, "ref": f"R{index}"} for index, row in enumerate(resources, 1)]


def expand_resource_refs(result, resources):
    """Resolve references only in schema fields that bind Azure resources, before validation."""
    refs = {row["ref"]: row["id"] for row in referenced_resources(resources)}

    def expand(value, key=None):
        if isinstance(value, dict):
            return {k: expand(v, k) for k, v in value.items()}
        if isinstance(value, list):
            return [expand(item, key) for item in value]
        if isinstance(value, str) and key in (
            "resourceId", "resourceIds", "matchedResourceIds", "targetResourceIds", "targetNodeId", "proposed",
        ):
            return refs.get(value.upper(), value)
        return value

    return expand(result)


def resource_coverage(ids, expected):
    supplied = Counter(value.casefold() for value in ids)
    required = {value.casefold() for value in expected}
    return [
        f"{message}: {', '.join(sorted(names))}"
        for message, names in (
            ("Missing resources", required - supplied.keys()),
            ("Resources outside the selection", supplied.keys() - required),
            ("Resources included more than once", {key for key, count in supplied.items() if count > 1}),
        )
        if names
    ]


def analysis_coverage(resources, sections):
    """Group correction paths by resource, so overlapping omissions repeat neither names nor ARM IDs."""
    labels = {row["id"].casefold(): row.get("name") or row["id"] for row in resources}
    names = Counter(label.casefold() for label in labels.values())
    paths = {}
    for path, submitted, required in sections:
        counts = Counter(submitted)
        for issue, affected in (
            ("Missing from", required - counts.keys()),
            ("Outside the selection in", counts.keys() - labels.keys()),
            ("Repeated in", {arm for arm, n in counts.items() if n > 1}),
        ):
            for arm in sorted(affected):
                paths.setdefault((issue, arm), []).append(path)
    grouped = {}
    for (issue, arm), fields in paths.items():
        label = labels.get(arm)
        display = label if label and names[label.casefold()] == 1 else arm
        grouped.setdefault((issue, tuple(fields)), []).append(display)
    return [f"{issue} {' and '.join(fields)} ({len(items)}): {', '.join(sorted(items))}"
            for (issue, fields), items in grouped.items()]


def _widget_domain(widget):
    domain = {key: value for key, value in widget.items() if key != "proposed"}
    if domain.get("type") in ("single_select", "multi_select") and domain.get("allow_other") is False:
        domain.pop("allow_other")
    return domain


def _proposed_fits_widget(widget, proposed):
    kind = widget.get("type")
    if kind == "boolean":
        return isinstance(proposed, bool)
    if kind == "number":
        if isinstance(proposed, bool) or not isinstance(proposed, (int, float)) or not isfinite(proposed):
            return False
        low, high = widget.get("min"), widget.get("max")
        return (low is None or proposed >= low) and (high is None or proposed <= high)
    if kind == "text":
        return isinstance(proposed, str) and bool(proposed.strip())
    if kind in ("single_select", "multi_select"):
        allowed = {option["value"] for option in widget.get("options", [])}
        allow_other = bool(widget.get("allow_other"))
        if kind == "single_select":
            return isinstance(proposed, str) and bool(proposed.strip()) and (allow_other or proposed.strip() in allowed)
        return (isinstance(proposed, list) and bool(proposed)
                and all(isinstance(item, str) and item.strip() for item in proposed)
                and len(set(item.strip() for item in proposed)) == len(proposed)
                and all(allow_other or item.strip() in allowed for item in proposed))
    if kind == "select_resource":
        if not isinstance(proposed, str) or not proposed.lower().startswith("/subscriptions/"):
            return False
        scope = widget.get("scope", "").casefold()
        if scope and not proposed.casefold().startswith(scope.rstrip("/") + "/"):
            return False
        return True
    return False


def builder_problems(result, builder):
    phase = builder["phase"]
    expected_kind = {"analyze": "builderAnalysis", "propose": "builderProposals"}.get(phase)
    if expected_kind != result["kind"]:
        return [f"The builder {phase} step requires kind {expected_kind}."]
    if phase == "analyze":
        interactive_version = builder.get("version") in ("v2", "v3")
        user_input = bool(builder.get("revision")) or (
            interactive_version and "planningScope" in builder
        )
        ids = {r["id"].casefold() for r in builder["resources"]}
        rows = (r["resourceId"].casefold() for r in result["rows"])
        bindings = (arm.casefold() for flow in result["plan"]["flows"] for part in flow["components"] for arm in part["resourceIds"])
        metrics = [m["resourceId"].casefold() for m in result.get("metrics", [])]
        omitted = [m["resourceId"].casefold() for m in result.get("omittedMetrics", [])]
        observed = {r["resourceId"].casefold() for r in builder.get("observedMetrics", [])}
        problems = analysis_coverage(builder["resources"], [
            ("rows", rows, ids), ("component resourceIds", bindings, ids),
            ("metrics or omittedMetrics", metrics + omitted, observed),
        ])
        if not interactive_version and (
            result.get("delta") or result["plan"].get("plannedAlerts")
            or any(question.get("dependsOn") for question in result.get("questions", []))
        ):
            problems.append("Model deltas, planned alerts and question dependencies are available only in V2 or V3.")
        workload_ids = [item["id"] for item in result.get("suggestedWorkloads", [])]
        if len(workload_ids) != len(set(workload_ids)):
            problems.append("Give every suggested workload a unique id.")
        for workload in result.get("suggestedWorkloads", []):
            if {arm.casefold() for arm in workload.get("matchedResourceIds", [])} - ids:
                problems.append(f"{workload['id']}: matchedResourceIds must stay inside the selected workload.")
        outcome_ids = [item["id"] for item in result.get("suggestedOutcomes", [])]
        if len(outcome_ids) != len(set(outcome_ids)):
            problems.append("Give every suggested outcome a unique id.")
        for question in result.get("questions", []):
            if {arm.casefold() for arm in question.get("targetResourceIds", [])} - ids:
                problems.append(f"{question['id']}: targetResourceIds must stay inside the selected workload.")
        evidence = observed | set(metrics) | {r["id"].casefold() for r in builder["resources"] if r.get("availabilityState")}
        decisions = result["plan"].get("decisions", [])
        if builder.get("planVersion", 1) >= 2 and not decisions:
            problems.append("Explain at least one concrete plan decision and name the resources that support it.")
        for decision in decisions:
            refs = {arm.casefold() for arm in decision["resourceIds"]}
            if refs - ids:
                problems.append("A plan decision refers to a resource outside the selected workload.")
            if decision["basis"] == "measurement" and refs - evidence:
                problems.append("Cite only resources with measured signals for a measurement-based decision.")
            if decision["basis"] == "userInput" and not user_input:
                problems.append("Use userInput only for an explicit adjustment to the workload plan.")
        flows = result["plan"]["flows"]
        for alert in result["plan"].get("plannedAlerts", []):
            target = alert["target"]
            matching_flows = [flow for flow in flows if flow["name"] == alert.get("flow")]
            if target == "root":
                valid = not any(key in alert for key in ("flow", "component", "resourceId"))
            elif target == "flow":
                valid = len(matching_flows) == 1 and not any(key in alert for key in ("component", "resourceId"))
            elif target == "component":
                valid = (
                    len(matching_flows) == 1 and "resourceId" not in alert
                    and sum(part["name"] == alert.get("component") for part in matching_flows[0]["components"]) == 1
                )
            else:
                valid = (
                    alert.get("resourceId", "").casefold() in ids
                    and not any(key in alert for key in ("flow", "component"))
                )
            if not valid:
                problems.append("A planned alert must target the root, one named flow or component, or one selected resource.")
            if alert["basis"] == "userInput" and not user_input:
                problems.append("A user-input alert needs an explicit planning choice.")
        question_ids = [item["id"] for item in result.get("questions", [])]
        gap_ids = [item["id"] for item in result.get("gapItems", [])]
        if len(question_ids) != len(set(question_ids)):
            problems.append("Give every planning question a unique id.")
        if len(gap_ids) != len(set(gap_ids)):
            problems.append("Give every planning gap a unique id.")
        known_dependencies = set(builder.get("planningNodeIds", [])) | set(question_ids)
        prior_questions = {item["id"]: item for item in builder.get("priorQuestions", [])}
        catalog_ids = set(builder.get("catalogQuestionIds", []))
        dependencies = {item["id"]: item.get("dependsOn", []) for item in result.get("questions", [])}
        for question in result.get("questions", []):
            question_id = question["id"]
            if question_id in question.get("dependsOn", []) or any(
                item not in known_dependencies for item in question.get("dependsOn", [])
            ):
                problems.append(f"{question_id}: dependencies must name other known planning nodes.")
            previous = prior_questions.get(question_id)
            if previous:
                if question_id in catalog_ids:
                    same_type = question["widget"]["type"] == previous["widget"]["type"]
                    has_proposal = "proposed" in question["widget"]
                    proposal_ok = has_proposal and _proposed_fits_widget(previous["widget"], question["widget"]["proposed"])
                    same_domain = _widget_domain(previous["widget"]) == _widget_domain(question["widget"])
                    if not same_type or (has_proposal and not proposal_ok) or (not has_proposal and not same_domain):
                        problems.append(
                            f"{question_id}: built-in catalog question ({previous['question']}). "
                            "Omit it unless proposing a valid value for its existing widget, "
                            "or use a new workload-specific ID (for example Q_WORKLOAD_...) for a different question."
                        )
                else:
                    def meaning(item):
                        return item["question"], _widget_domain(item["widget"]), sorted(item.get("dependsOn", []))
                    if meaning(previous) != meaning(question):
                        problems.append(f"{question_id}: use a new ID when the question or its answer domain changes.")
        def cyclic(node, visiting, visited):
            if node in visiting:
                return True
            if node in visited:
                return False
            visiting.add(node)
            found = any(cyclic(dep, visiting, visited) for dep in dependencies.get(node, []) if dep in dependencies)
            visiting.remove(node)
            visited.add(node)
            return found
        visited = set()
        if any(cyclic(node, set(), visited) for node in dependencies):
            problems.append("Planning questions cannot depend on one another in a cycle.")
        for change in result.get("delta", []):
            refs = {arm.casefold() for arm in change.get("resourceIds", [])}
            if refs - ids:
                problems.append("A model change refers to a resource outside the selected workload.")
            if change["basis"] == "measurement" and (not refs or refs - evidence):
                problems.append("A measurement-based model change needs measured resources.")
            if change["basis"] == "userInput" and not user_input:
                problems.append("A user-input model change needs an explicit planning choice.")
            if any(question not in known_dependencies for question in change.get("questionIds", [])):
                problems.append("A model change refers to an unknown planning question.")
        if any(item.get("questionId") and item["questionId"] not in question_ids
               for item in result.get("gapItems", [])):
            problems.append("A planning gap must reference a question emitted in this analysis.")
        catalog_gap_refs = {
            ref for item in builder.get("priorQuestions", [])
            if item["id"] in catalog_ids
            for ref in item.get("gap_refs", [])
        }
        gap_refs = {item["id"] for item in result.get("gapItems", [])}
        if gap_refs and any(
            ref not in gap_refs and ref not in catalog_gap_refs
            for question in result.get("questions", [])
            if question["id"] not in catalog_ids
            for ref in question["gap_refs"]
        ):
            problems.append("A planning question gap_refs entry must name an emitted gap item.")
        for question in result.get("questions", []):
            widget = question["widget"]
            prefix = question["id"]
            if widget["type"] == "number":
                low, high = widget.get("min"), widget.get("max")
                proposed = widget.get("proposed")
                if low is not None and high is not None and low > high:
                    problems.append(f"{prefix}: numeric bounds must be ordered.")
                if proposed is not None and (
                    (low is not None and proposed < low) or (high is not None and proposed > high)
                ):
                    problems.append(f"{prefix}: the proposed number must be inside its bounds.")
            elif widget["type"] in ("single_select", "multi_select"):
                values = [option["value"] for option in widget["options"]]
                if len(values) != len(set(values)):
                    problems.append(f"{prefix}: option values must be unique.")
                proposed = widget.get("proposed")
                if proposed is not None and not widget.get("allow_other"):
                    proposed_values = [proposed] if widget["type"] == "single_select" else proposed
                    if any(value not in values for value in proposed_values):
                        problems.append(f"{prefix}: proposed values must be listed options.")
            elif widget["type"] == "select_resource":
                scope = widget.get("scope", "").casefold()
                proposed = widget.get("proposed")
                if proposed and (not proposed.lower().startswith("/subscriptions/")
                                 or scope and not proposed.casefold().startswith(scope.rstrip("/") + "/")):
                    problems.append(f"{prefix}: select_resource proposed must be a full ID inside its scope.")
        return problems

    selected = {r["resourceId"].casefold() for r in builder["rows"]}
    problems, ids, titles, structures = [], set(), set(), set()
    has_plan = bool(builder.get("plan"))
    if has_plan and result["proposals"][0]["structure"] != "planned":
        problems.append("Make the confirmed workload plan the first design, with structure planned.")
    if has_plan and result.get("metrics") and result["metrics"] != builder["metrics"]:
        problems.append("The metric choices and thresholds are already reviewed. Omit metrics from the alternatives.")
    for proposal in result["proposals"]:
        name = proposal["id"]
        if name in ids or proposal["title"].strip().casefold() in titles:
            problems.append(f"{name}: give each alternative a unique ID and title.")
        ids.add(name)
        titles.add(proposal["title"].strip().casefold())
        groups = proposal["groups"]
        problems.extend(f"{name}: {p}" for p in resource_coverage((arm for g in groups for arm in g["resourceIds"]), selected))
        partition = sorted(tuple(sorted(arm.casefold() for arm in g["resourceIds"])) for g in groups)
        structure = proposal["structure"]
        if structure == "planned" and not has_plan:
            problems.append("A planned design needs a reviewed workload plan.")
        shape = (structure,) if structure != "grouped" else (structure, *partition)
        if shape in structures:
            problems.append(f"{name}: two alternatives produce the same topology. Offer a direct resource view or a different grouping.")
        structures.add(shape)
    measured = set()
    for metric in result.get("metrics", []):
        arm = metric["resourceId"].casefold()
        if arm not in selected or arm in measured:
            problems.append("Include at most one measured signal per confirmed resource.")
        if not all(isfinite(value) for value in (metric["sample"], metric["threshold"])):
            problems.append("Signal samples and thresholds must be finite numbers.")
        measured.add(arm)
    return problems
