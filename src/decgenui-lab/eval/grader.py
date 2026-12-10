#!/usr/bin/env python3
"""Grade a final builder snapshot against a synthetic golden spec."""

from __future__ import annotations

import argparse
import hashlib
import json
import re
import sys
from pathlib import Path
from typing import Any, Mapping


_IMPACTS = {"Limited", "Standard", "Suppressed"}


class _GradeError(ValueError):
    """Report malformed grading input."""


def grade_run(golden: Any, snapshot: Any) -> dict[str, Any]:
    """Compute Layer 1 metrics and invariant violations."""
    fixture = _validate_golden(golden)
    run = _validate_snapshot(snapshot)
    expected = set(fixture["include"])
    excluded = set(fixture["exclude"])
    actual, selected_aliases = _actual_items(run, fixture)

    recall = _ratio(len(expected & actual), len(expected))
    precision = _ratio(len(expected & actual), len(actual))
    exclusion = _ratio(len(excluded - actual), len(excluded))
    impact_match = _impact_match(fixture, run)
    target_match = _target_match(fixture, run)
    target_coverage = _target_coverage(fixture, run)
    unmeasured = [
        {"group": record["group"], "metric": record["metric"]}
        for record in target_coverage
        if not record["covered"]
    ]
    group_match, membership = _group_membership(fixture, run, set(actual))
    dictated_facts = _dictated_facts(fixture, run)
    violations = _invariant_violations(
        fixture,
        run,
        expected,
        actual,
        selected_aliases,
    )

    return {
        "fixture_id": fixture["fixture_id"],
        "slot": fixture["slot"],
        "workload_id": fixture["workload_id"],
        "item_recall": recall,
        "item_precision": precision,
        "exclusion_accuracy": exclusion,
        "impact_match": impact_match,
        "group_match": group_match,
        "group_membership": membership,
        "target_match": target_match,
        "target_coverage": target_coverage,
        "unmeasured_targets": unmeasured,
        "dictated_facts": dictated_facts,
        "invariant_violations": violations,
    }


def write_manifest(
    output: str | Path,
    *,
    prompt: str | Path,
    skill: str | Path,
    driver: str | Path,
    fixture: str | Path,
) -> dict[str, Any]:
    """Write SHA-256 hashes for the four pinned evaluation inputs."""
    paths = {
        "prompt": Path(prompt),
        "skill": Path(skill),
        "driver": Path(driver),
        "fixture": Path(fixture),
    }
    files: dict[str, Any] = {}
    for name, path in paths.items():
        try:
            with path.open("rb") as stream:
                digest = hashlib.file_digest(stream, "sha256").hexdigest()
        except OSError as error:
            raise _GradeError(f"Cannot hash {name} input '{path.name}': {error}") from error
        files[name] = {"name": path.name, "sha256": digest}

    manifest = {"algorithm": "sha256", "files": files}
    _write_json(Path(output), manifest)
    return manifest


def _validate_golden(value: Any) -> dict[str, Any]:
    if not isinstance(value, dict):
        raise _GradeError("The golden fixture must be an object.")
    required = (
        "fixture_id",
        "slot",
        "workload_id",
        "include",
        "exclude",
        "groups",
        "required_signals",
        "invariants",
    )
    missing = [name for name in required if name not in value]
    if missing:
        raise _GradeError(f"The golden fixture misses: {', '.join(missing)}.")
    if not all(isinstance(value[name], str) and value[name] for name in required[:3]):
        raise _GradeError("The fixture_id, slot and workload_id must be non-empty strings.")
    if not isinstance(value["include"], dict) or not value["include"]:
        raise _GradeError("The golden include field must be a non-empty object.")
    if not isinstance(value["exclude"], list) or not all(
        isinstance(item, str) and item for item in value["exclude"]
    ):
        raise _GradeError("The golden exclude field must be a list of item names.")
    if not isinstance(value["groups"], list) or not value["groups"]:
        raise _GradeError("The golden groups field must be a non-empty list.")
    if not isinstance(value["required_signals"], list):
        raise _GradeError("The golden required_signals field must be a list.")
    if not isinstance(value["invariants"], list):
        raise _GradeError("The golden invariants field must be a list.")

    normalized_include: dict[str, dict[str, Any]] = {}
    for item, rules in value["include"].items():
        if not isinstance(item, str) or not item or not isinstance(rules, dict):
            raise _GradeError("Each included item must map to an object.")
        if (
            not isinstance(rules.get("impact"), str)
            or not isinstance(rules.get("group"), str)
        ):
            raise _GradeError(f"Included item '{item}' needs impact and group strings.")
        if rules["impact"] not in _IMPACTS:
            raise _GradeError(
                f"Included item '{item}' uses unsupported impact '{rules['impact']}'."
            )
        normalized_include[_normalize(item)] = {
            **rules,
            "group": _normalize(rules["group"]),
        }

    include = set(normalized_include)
    excluded = {_normalize(item) for item in value["exclude"]}
    if include & excluded:
        raise _GradeError("An item cannot be included and excluded.")

    groups = []
    for group in value["groups"]:
        if not isinstance(group, dict):
            raise _GradeError("Each golden group must be an object.")
        if not isinstance(group.get("id"), str) or not isinstance(
            group.get("members"), list
        ):
            raise _GradeError("Each golden group needs an id and a members list.")
        targets = group.get("targets", [])
        if not isinstance(targets, list):
            raise _GradeError("Each golden group target list must be a list.")
        for target in targets:
            _validate_target(target)
        groups.append(
            {
                **group,
                "id": _normalize(group["id"]),
                "members": [_normalize(member) for member in group["members"]],
            }
        )

    group_by_id = {group["id"]: group for group in groups}
    if len(group_by_id) != len(groups):
        raise _GradeError("The golden group ids must be unique.")
    grouped_members = [
        member
        for group in groups
        for member in group["members"]
    ]
    if len(grouped_members) != len(set(grouped_members)):
        raise _GradeError("A golden resource can belong to only one group.")
    if set(grouped_members) != set(normalized_include):
        raise _GradeError("The golden groups must partition the included resources.")
    for item, rules in normalized_include.items():
        if rules["group"] not in group_by_id:
            raise _GradeError(f"Included item '{item}' names an unknown group.")
        if item not in group_by_id[rules["group"]]["members"]:
            raise _GradeError(f"Included item '{item}' is not in its declared group.")

    for signal in value["required_signals"]:
        if (
            not isinstance(signal, dict)
            or not isinstance(signal.get("group"), str)
            or not isinstance(signal.get("measures"), str)
        ):
            raise _GradeError("Each required signal needs group and measures strings.")
    for invariant in value["invariants"]:
        if invariant not in {
            "no_dropped_item",
            "no_dropped_resource",
            "no_duplicate_binding",
            "non_empty_diff",
            "artifacts_agree",
            "plan_spec_graph_agree",
        }:
            raise _GradeError(f"Unsupported invariant '{invariant}'.")

    return {
        **value,
        "include": normalized_include,
        "exclude": list(excluded),
        "groups": groups,
    }


def _validate_snapshot(value: Any) -> dict[str, Any]:
    if not isinstance(value, dict):
        raise _GradeError("The snapshot must be an object.")
    try:
        model = _find_model(value)
    except KeyError as error:
        raise _GradeError(str(error)) from error
    if not isinstance(model.get("entities"), list):
        raise _GradeError("The snapshot model entities field must be a list.")
    for entity in model["entities"]:
        if not isinstance(entity, dict):
            raise _GradeError("Each snapshot model entity must be an object.")
        properties = entity.get("properties")
        if properties is not None and not isinstance(properties, dict):
            raise _GradeError("Each snapshot model entity properties field must be an object.")
        if isinstance(properties, dict):
            _validate_snapshot_impact(
                properties.get("impact"),
                f"entity '{entity.get('name', '')}'",
            )

    state = _state(value)
    selected = state.get("selectedResourceIds", [])
    if not isinstance(selected, list) or not all(
        isinstance(item, str) and item for item in selected
    ):
        raise _GradeError("The snapshot selectedResourceIds field must be a string list.")
    available = state.get("availableResources", [])
    if not isinstance(available, list) or not all(
        isinstance(resource, dict) for resource in available
    ):
        raise _GradeError("The snapshot availableResources field must be an object list.")
    outcomes = state.get("outcomes", [])
    if not isinstance(outcomes, list):
        raise _GradeError("The snapshot outcomes field must be a list.")
    for outcome in outcomes:
        if not isinstance(outcome, dict):
            raise _GradeError("Each snapshot outcome must be an object.")
        objective = outcome.get("healthObjective")
        if objective is not None and (
            isinstance(objective, bool) or not isinstance(objective, (int, float))
        ):
            raise _GradeError("Each snapshot health objective must be numeric.")
    overrides = state.get("resourceOverrides")
    if overrides is not None and not isinstance(overrides, dict):
        raise _GradeError("The snapshot resourceOverrides field must be an object.")
    if isinstance(overrides, dict):
        for resource_id, override in overrides.items():
            if not isinstance(override, dict):
                raise _GradeError("Each snapshot resource override must be an object.")
            _validate_snapshot_impact(
                override.get("impact"),
                f"resource override '{resource_id}'",
            )

    flows = state.get("flows", [])
    if not isinstance(flows, list):
        raise _GradeError("The snapshot flows field must be a list.")
    for flow in flows:
        if not isinstance(flow, dict):
            raise _GradeError("Each snapshot flow must be an object.")
        components = flow.get("components", [])
        if not isinstance(components, list):
            raise _GradeError("Each snapshot flow components field must be a list.")
        for component in components:
            if not isinstance(component, dict):
                raise _GradeError("Each snapshot flow component must be an object.")
            _validate_snapshot_impact(
                component.get("impact"),
                f"component '{component.get('id', '')}'",
            )
            for binding in component.get("resourceBindings", []):
                if not isinstance(binding, dict):
                    raise _GradeError("Each snapshot resource binding must be an object.")
                _validate_snapshot_impact(
                    binding.get("impact"),
                    f"resource binding '{binding.get('id', '')}'",
                )
    return value


def _validate_snapshot_impact(value: Any, location: str) -> None:
    if value is not None and (not isinstance(value, str) or value not in _IMPACTS):
        raise _GradeError(f"The {location} impact is outside the contract enum.")


def _find_model(snapshot: Mapping[str, Any]) -> dict[str, Any]:
    paths = (
        (),
        ("model",),
        ("compiledPreview", "model"),
        ("state", "compiledPreview", "model"),
        ("snapshot", "compiledPreview", "model"),
        ("surface", "dataModel", "model"),
    )
    for path in paths:
        node: Any = snapshot
        for key in path:
            node = node.get(key) if isinstance(node, dict) else None
        if isinstance(node, dict) and isinstance(node.get("entities"), list):
            return node
    raise KeyError("The snapshot holds no model with entities.")


def _validate_target(target: Any) -> None:
    if not isinstance(target, dict):
        raise _GradeError("Each group target must be an object.")
    for name in ("metric", "op", "unit"):
        if not isinstance(target.get(name), str):
            raise _GradeError("Each target needs metric, op and unit strings.")
    if isinstance(target.get("value"), bool) or not isinstance(
        target.get("value"), (int, float)
    ):
        raise _GradeError("Each target needs a numeric value.")
    if target["op"] not in {"=", "=="}:
        raise _GradeError("Only exact target operators are supported.")


def _actual_items(
    snapshot: Mapping[str, Any],
    golden: Mapping[str, Any],
) -> tuple[set[str], list[str]]:
    state = _state(snapshot)
    available = _resource_name_map(state)
    bindings = _binding_aliases(state, available)
    if isinstance(state.get("flows"), list) and state["flows"]:
        return set(bindings), bindings

    selected_raw = state.get("selectedResourceIds")
    selected_aliases: list[str] = []
    if isinstance(selected_raw, list):
        selected_aliases = [
            available.get(_item_id_alias(item), _item_id_alias(item))
            for item in selected_raw
            if isinstance(item, str)
        ]
    if selected_aliases:
        return set(selected_aliases), selected_aliases

    expected = set(golden["include"]) | set(golden["exclude"])
    model_names = {
        _item_id_alias(entity.get("name"))
        for entity in _find_model(snapshot).get("entities", [])
        if isinstance(entity, dict)
    }
    return expected & model_names, model_names and list(model_names) or []


def _binding_aliases(
    state: Mapping[str, Any],
    available: Mapping[str, str],
) -> list[str]:
    aliases: list[str] = []
    flows = state.get("flows")
    if not isinstance(flows, list):
        return aliases
    for flow in flows:
        if not isinstance(flow, dict) or not isinstance(flow.get("components"), list):
            continue
        for component in flow["components"]:
            if not isinstance(component, dict) or not isinstance(
                component.get("resourceBindings"), list
            ):
                continue
            for binding in component["resourceBindings"]:
                if not isinstance(binding, dict):
                    continue
                resource_id = _item_id_alias(
                    binding.get("resourceId") or binding.get("id")
                )
                if resource_id:
                    aliases.append(available.get(resource_id, resource_id))
    return aliases


def _resource_name_map(state: Mapping[str, Any]) -> dict[str, str]:
    names = {
        _item_id_alias(resource.get("id")): _item_id_alias(resource.get("name"))
        for resource in state.get("availableResources", [])
        if isinstance(resource, dict)
    }
    return {key: value for key, value in names.items() if key and value}


def _group_membership(
    fixture: Mapping[str, Any],
    snapshot: Mapping[str, Any],
    actual: set[str],
) -> tuple[float, list[dict[str, Any]]]:
    state = _state(snapshot)
    available = _resource_name_map(state)
    actual_groups = _binding_group_map(state, available)
    selected_raw = state.get("selectedResourceIds")
    selected = (
        {
            available.get(_item_id_alias(item), _item_id_alias(item))
            for item in selected_raw
            if isinstance(item, str)
        }
        if isinstance(selected_raw, list)
        else set()
    )
    membership = []
    for item in sorted(selected or actual):
        expected_group = fixture["include"].get(item, {}).get("group")
        groups = sorted(actual_groups.get(item, set()))
        membership.append(
            {
                "item": item,
                "expected_group": expected_group,
                "actual_groups": groups,
                "belongs": bool(expected_group and expected_group in groups),
            }
        )
    matched = sum(1 for record in membership if record["belongs"])
    return _ratio(matched, len(membership)), membership


def _binding_group_map(
    state: Mapping[str, Any],
    available: Mapping[str, str],
) -> dict[str, set[str]]:
    groups: dict[str, set[str]] = {}
    for flow in state.get("flows", []):
        if not isinstance(flow, dict):
            continue
        group = _normalize(flow.get("id") or flow.get("name"))
        if not group:
            continue
        for component in flow.get("components", []):
            if not isinstance(component, dict):
                continue
            for binding in component.get("resourceBindings", []):
                if not isinstance(binding, dict):
                    continue
                resource_id = _item_id_alias(
                    binding.get("resourceId") or binding.get("id")
                )
                if not resource_id:
                    continue
                alias = available.get(resource_id, resource_id)
                groups.setdefault(alias, set()).add(group)
    return groups


def _impact_match(fixture: Mapping[str, Any], snapshot: Mapping[str, Any]) -> float:
    actual = _actual_impacts(snapshot)
    matched = sum(
        1
        for item, expected in fixture["include"].items()
        if _normalize(str(actual.get(item, ""))) == _normalize(expected["impact"])
    )
    return _ratio(matched, len(fixture["include"]))


def _actual_impacts(snapshot: Mapping[str, Any]) -> dict[str, str]:
    impacts: dict[str, str] = {}
    state = _state(snapshot)
    names = _resource_name_map(state)
    overrides = state.get("resourceOverrides")
    if isinstance(overrides, dict):
        for resource_id, override in overrides.items():
            if not isinstance(override, dict) or not isinstance(
                override.get("impact"), str
            ):
                continue
            impacts[names.get(_item_id_alias(resource_id), _item_id_alias(resource_id))] = (
                override["impact"]
            )

    for entity in _find_model(snapshot).get("entities", []):
        if not isinstance(entity, dict):
            continue
        properties = entity.get("properties")
        if not isinstance(properties, dict) or not isinstance(
            properties.get("impact"), str
        ):
            continue
        impacts.setdefault(_item_id_alias(entity.get("name")), properties["impact"])
    return impacts


def _target_match(fixture: Mapping[str, Any], snapshot: Mapping[str, Any]) -> float:
    expected = [
        (group["id"], target)
        for group in fixture["groups"]
        for target in group.get("targets", [])
    ]
    if not expected:
        return 1.0
    actual = _actual_targets(snapshot, {group for group, _ in expected})
    matched = 0
    for group, target in expected:
        values = actual.get((_normalize(group), _normalize(target["metric"])), [])
        if any(
            candidate["value"] == target["value"]
            and _normalize(candidate["unit"]) == _normalize(target["unit"])
            for candidate in values
        ):
            matched += 1
    return _ratio(matched, len(expected))


def _actual_targets(
    snapshot: Mapping[str, Any],
    groups: set[str],
) -> dict[tuple[str, str], list[dict[str, Any]]]:
    actual: dict[tuple[str, str], list[dict[str, Any]]] = {}
    state = _state(snapshot)
    for outcome in state.get("outcomes", []):
        if not isinstance(outcome, dict) or not isinstance(
            outcome.get("healthObjective"), (int, float)
        ):
            continue
        group = _normalize(outcome.get("id") or outcome.get("group"))
        if group not in groups:
            continue
        for metric in ("availability", "healthobjective", "health objective"):
            actual.setdefault((group, metric), []).append(
                {"value": outcome["healthObjective"], "unit": "percent"}
            )

    compiled = _compiled(snapshot)
    for target in compiled.get("targets", []):
        if not isinstance(target, dict):
            continue
        key = (
            _normalize(target.get("group")),
            _normalize(target.get("metric")),
        )
        if _valid_target_value(target):
            actual.setdefault(key, []).append(
                {"value": target["value"], "unit": str(target.get("unit", ""))}
            )
    return actual


def _valid_target_value(target: Mapping[str, Any]) -> bool:
    return not isinstance(target.get("value"), bool) and isinstance(
        target.get("value"), (int, float)
    )


def _target_coverage(
    fixture: Mapping[str, Any],
    snapshot: Mapping[str, Any],
) -> list[dict[str, Any]]:
    coverage: list[dict[str, Any]] = []
    for group in fixture["groups"]:
        for target in group.get("targets", []):
            requirement = next(
                (
                    signal
                    for signal in fixture["required_signals"]
                    if _normalize(signal["group"]) == group["id"]
                    and _normalize(signal["measures"])
                    == _normalize(target["metric"])
                ),
                None,
            )
            sources = (
                _target_signal_sources(
                    snapshot,
                    group["id"],
                    set(group["members"]),
                    target["metric"],
                )
                if requirement is not None
                else []
            )
            record: dict[str, Any] = {
                "group": group["id"],
                "metric": target["metric"],
                "covered": bool(sources),
            }
            if sources:
                record["sources"] = sources
            else:
                record["gap"] = {
                    "group": group["id"],
                    "metric": target["metric"],
                    "reason": (
                        "missing_signal_requirement"
                        if requirement is None
                        else "no_measuring_signal"
                    ),
                }
            coverage.append(record)
    return coverage


def _target_signal_sources(
    snapshot: Mapping[str, Any],
    group: str,
    members: set[str],
    metric: str,
) -> list[dict[str, str]]:
    sources: list[dict[str, str]] = []
    compiled_signals = _compiled(snapshot).get("signals", [])
    if isinstance(compiled_signals, list):
        for signal in compiled_signals:
            if _explicit_signal_matches(signal, group, metric):
                sources.append(
                    {
                        "kind": "compiled_signal",
                        "signal": str(
                            signal.get("id") or signal.get("name") or ""
                        ),
                    }
                )

    for entity in _find_model(snapshot).get("entities", []):
        if not isinstance(entity, dict):
            continue
        properties = entity.get("properties")
        if not isinstance(properties, dict):
            continue
        aliases = _entity_aliases(entity)
        if not aliases & members:
            continue
        signal_groups = properties.get("signalGroups")
        if isinstance(signal_groups, dict) and _model_signals_measure(
            signal_groups,
            metric,
        ):
            sources.append(
                {
                    "kind": "model_signal",
                    "entity": _item_id_alias(entity.get("name")),
                }
            )

    for flow in _state(snapshot).get("flows", []):
        if not isinstance(flow, dict) or _normalize(flow.get("id")) != _normalize(group):
            continue
        for component in flow.get("components", []):
            if not isinstance(component, dict):
                continue
            for signal in component.get("signals", []):
                if _state_signal_measures(signal, metric):
                    sources.append(
                        {
                            "kind": "state_signal",
                            "flow": _normalize(group),
                            "signal": str(
                                signal.get("id")
                                if isinstance(signal, dict)
                                else signal
                            ),
                        }
                    )

    unique = {
        json.dumps(source, sort_keys=True): source
        for source in sources
    }
    return sorted(unique.values(), key=lambda value: tuple(sorted(value.items())))


def _explicit_signal_matches(signal: Any, group: str, metric: str) -> bool:
    if not isinstance(signal, dict):
        return False
    signal_group = _normalize(
        signal.get("group") or signal.get("outcome") or signal.get("outcomeId")
    )
    serialized = json.dumps(signal, sort_keys=True)
    return (
        signal_group == _normalize(group)
        and _metric_appears(serialized, metric)
    ) or (
        _metric_appears(serialized, metric)
        and _normalize(group) in _normalize(serialized)
    )


def _model_signals_measure(signal_groups: Mapping[str, Any], metric: str) -> bool:
    for group in signal_groups.values():
        if not isinstance(group, dict):
            continue
        resource_health = group.get("resourceHealth")
        if (
            _normalize(metric) == "availability"
            and isinstance(resource_health, dict)
            and _normalize(resource_health.get("enabled")) in {"enabled", "true"}
        ):
            return True
        for field in ("signals", "queries"):
            values = group.get(field, [])
            if isinstance(values, list) and any(
                _metric_appears(json.dumps(value, sort_keys=True), metric)
                for value in values
            ):
                return True
    return False


def _state_signal_measures(signal: Any, metric: str) -> bool:
    if not isinstance(signal, dict):
        return _metric_appears(signal, metric)
    if (
        _normalize(metric) == "availability"
        and _normalize(signal.get("kind"))
        in {"azureresourcehealth", "resourcehealth"}
    ):
        return True
    return _metric_appears(json.dumps(signal, sort_keys=True), metric)


def _metric_appears(value: Any, metric: str) -> bool:
    candidate = "".join(character for character in _normalize(value) if character.isalnum())
    expected = "".join(character for character in _normalize(metric) if character.isalnum())
    return bool(expected) and expected in candidate


def _dictated_facts(
    fixture: Mapping[str, Any],
    snapshot: Mapping[str, Any],
) -> list[dict[str, Any]]:
    pre_text = _pre_text_snapshot(snapshot)
    facts: list[dict[str, Any]] = []
    reported: set[tuple[str, str, str]] = set()
    for event in _free_text_events(snapshot):
        text = str(event.get("text") or "")
        candidates = []
        for item, rules in fixture["include"].items():
            group = rules["group"]
            if _mentions_item(text, item) and _mentions_item(text, group):
                candidates.append(
                    {
                        "kind": "resource_group",
                        "item": item,
                        "value": group,
                    }
                )
            if _mentions_item(text, item) and _mentions_item(text, rules["impact"]):
                candidates.append(
                    {
                        "kind": "impact",
                        "item": item,
                        "value": rules["impact"],
                    }
                )
        for item in fixture["exclude"]:
            if _mentions_exclusion(text, item):
                candidates.append(
                    {
                        "kind": "exclusion",
                        "item": item,
                        "value": "excluded",
                    }
                )
        for group in fixture["groups"]:
            for target in group.get("targets", []):
                if _mentions_target(text, group["id"], target):
                    candidates.append(
                        {
                            "kind": "target",
                            "item": group["id"],
                            "metric": target["metric"],
                            "value": f"{target['value']} {target['unit']}",
                        }
                    )

        for fact in candidates:
            key = (
                fact["kind"],
                fact["item"],
                str(fact.get("metric") or fact["value"]),
            )
            if key in reported or _fact_known_before_free_text(pre_text, fact):
                continue
            reported.add(key)
            facts.append(
                {
                    **fact,
                    "turn_id": str(event.get("turnId") or event.get("turn_id") or ""),
                }
            )
    return facts


def _pre_text_snapshot(snapshot: Mapping[str, Any]) -> dict[str, Any]:
    for key in ("preTextSnapshot", "pre_text_snapshot"):
        value = snapshot.get(key)
        if isinstance(value, dict):
            return value
    return {}


def _free_text_events(snapshot: Mapping[str, Any]) -> list[dict[str, Any]]:
    events = []
    chat = snapshot.get("chatHistory")
    if not isinstance(chat, list):
        chat = _state(snapshot).get("chatHistory", [])
    if isinstance(chat, list):
        for entry in chat:
            if (
                isinstance(entry, dict)
                and _normalize(entry.get("role")) == "user"
                and isinstance(entry.get("text"), str)
            ):
                events.append(entry)
    supplied = snapshot.get("freeTextEvents")
    if isinstance(supplied, list):
        events.extend(event for event in supplied if isinstance(event, dict))
    return events


def _mentions_exclusion(text: str, item: str) -> bool:
    if not _mentions_item(text, item):
        return False
    normalized = _normalize(text)
    return any(
        phrase in normalized
        for phrase in ("exclude", "do not include", "don't include", "not include")
    )


def _mentions_target(
    text: str,
    group: str,
    target: Mapping[str, Any],
) -> bool:
    if not _mentions_item(text, group) or not _mentions_item(text, target["metric"]):
        return False
    value = re.escape(str(target["value"]))
    unit = str(target["unit"])
    normalized = _normalize(text)
    return bool(
        re.search(rf"(?<![0-9.]){value}(?![0-9.])", normalized)
        and (
            unit in normalized
            or unit == "percent"
            and "%" in normalized
        )
    )


def _fact_known_before_free_text(
    pre_text: Mapping[str, Any],
    fact: Mapping[str, Any],
) -> bool:
    if not pre_text:
        return False
    state = _state(pre_text)
    if fact["kind"] == "resource_group":
        groups = _binding_group_map(state, _resource_name_map(state))
        return fact["value"] in groups.get(fact["item"], set())
    if fact["kind"] == "impact":
        return _pre_text_impacts(pre_text).get(fact["item"]) == fact["value"]
    if fact["kind"] == "target":
        values = _actual_targets(pre_text, {_normalize(fact["item"])})
        value, unit = fact["value"].rsplit(" ", 1)
        return any(
            str(candidate.get("value")) == value
            and _normalize(candidate.get("unit")) == _normalize(unit)
            for candidate in values.get(
                (_normalize(fact["item"]), _normalize(fact["metric"])),
                [],
            )
        )
    if fact["kind"] == "exclusion":
        selected, _ = _actual_items_safe(pre_text)
        return fact["item"] not in selected
    return False


def _pre_text_impacts(snapshot: Mapping[str, Any]) -> dict[str, str]:
    state = _state(snapshot)
    names = _resource_name_map(state)
    impacts = {}
    overrides = state.get("resourceOverrides", {})
    if isinstance(overrides, dict):
        for resource_id, override in overrides.items():
            if not isinstance(override, dict) or not isinstance(
                override.get("impact"), str
            ):
                continue
            alias = _item_id_alias(resource_id)
            impacts[names.get(alias, alias)] = override["impact"]
    try:
        for item, impact in _actual_impacts(snapshot).items():
            impacts.setdefault(item, impact)
    except KeyError:
        pass
    return impacts


def _actual_items_safe(
    snapshot: Mapping[str, Any],
) -> tuple[set[str], list[str]]:
    try:
        return _actual_items(snapshot, {"include": {}, "exclude": []})
    except KeyError:
        return set(), []


def _invariant_violations(
    fixture: Mapping[str, Any],
    snapshot: Mapping[str, Any],
    expected: set[str],
    actual: set[str],
    selected_aliases: list[str],
) -> list[str]:
    violations: list[str] = []
    invariants = set(fixture["invariants"])

    if invariants & {"no_dropped_item", "no_dropped_resource"}:
        violations.extend(f"dropped_resource:{item}" for item in sorted(expected - actual))

    if "no_duplicate_binding" in invariants:
        duplicate_aliases = {
            alias for alias in selected_aliases if selected_aliases.count(alias) > 1
        }
        bound_aliases = _binding_aliases(
            _state(snapshot),
            _resource_name_map(_state(snapshot)),
        )
        duplicate_aliases.update(
            alias for alias in set(bound_aliases) if bound_aliases.count(alias) > 1
        )
        model_aliases = [
            _item_id_alias(entity.get("name"))
            for entity in _find_model(snapshot).get("entities", [])
            if isinstance(entity, dict)
        ]
        duplicate_aliases.update(
            alias for alias in set(model_aliases) if model_aliases.count(alias) > 1
        )
        violations.extend(
            f"duplicate_binding:{item}" for item in sorted(duplicate_aliases)
        )

    if "non_empty_diff" in invariants:
        diff = _compiled(snapshot).get("diff")
        changes = diff.get("changes") if isinstance(diff, dict) else None
        if not isinstance(changes, list) or not changes:
            violations.append("empty_diff")

    if invariants & {"artifacts_agree", "plan_spec_graph_agree"}:
        documents = _plan_documents(snapshot)
        graph_names, graph_impacts = _graph_fields(snapshot)
        for item in expected:
            graph_impact = graph_impacts.get(item)
            document_impacts: dict[str, set[str]] = {}
            for label, document in documents.items():
                impacts = _document_impacts(document, item)
                if impacts:
                    document_impacts[label] = impacts
                if (
                    item not in graph_names
                    or not _mentions_item(document, item)
                    or graph_impact
                    and impacts
                    and impacts != {graph_impact}
                ):
                    violations.append(f"artifacts_disagree:{label}")
            if graph_impact is None and len(document_impacts) > 1:
                for label, impacts in document_impacts.items():
                    if any(
                        impacts != other_impacts
                        for other_label, other_impacts in document_impacts.items()
                        if other_label != label
                    ):
                        violations.append(f"artifacts_disagree:{label}")
    return sorted(set(violations))


def _graph_fields(snapshot: Mapping[str, Any]) -> tuple[set[str], dict[str, str]]:
    names: set[str] = set()
    impacts: dict[str, str] = {}
    for entity in _find_model(snapshot).get("entities", []):
        if not isinstance(entity, dict):
            continue
        properties = entity.get("properties")
        aliases = _entity_aliases(entity)
        names.update(aliases)
        impact = properties.get("impact") if isinstance(properties, dict) else None
        if isinstance(impact, str):
            impacts.update({alias: _normalize(impact) for alias in aliases})
    return names, impacts


def _entity_aliases(entity: Mapping[str, Any]) -> set[str]:
    properties = entity.get("properties")
    aliases = {
        _item_id_alias(entity.get("name")),
        _item_id_alias(entity.get("displayName")),
        _item_id_alias(
            properties.get("displayName") if isinstance(properties, dict) else ""
        ),
    }
    aliases.discard("")
    return aliases


def _document_impacts(document: str, item: str) -> set[str]:
    impacts: set[str] = set()
    clauses = re.split(r"[.!?;](?=\s|$)|\r?\n", document)
    for clause in clauses:
        if not _mentions_item(clause, item):
            continue
        for impact in ("limited", "standard", "suppressed"):
            if re.search(rf"(?<![a-z]){impact}(?![a-z])", clause, re.IGNORECASE):
                impacts.add(impact)
    return impacts


def _mentions_item(text: str, item: str) -> bool:
    cleaned = str(text).replace("\\", "").lower().replace("_", "-")
    needle = str(item).lower().replace("_", "-")
    return bool(
        re.search(
            rf"(?<![a-z0-9]){re.escape(needle)}(?![a-z0-9])",
            cleaned,
        )
    )


def _plan_documents(snapshot: Mapping[str, Any]) -> dict[str, str]:
    documents = _compiled(snapshot).get("planDocuments")
    if not isinstance(documents, dict):
        documents = {}
    return {
        "plan": str(
            documents.get("planMarkdown") or snapshot.get("planMarkdown") or ""
        ).lower(),
        "modelspec": str(
            documents.get("modelSpecMarkdown")
            or snapshot.get("modelSpecMarkdown")
            or ""
        ).lower(),
    }


def _state(snapshot: Mapping[str, Any]) -> dict[str, Any]:
    value = snapshot.get("state")
    if isinstance(value, dict):
        return value
    for key in ("serverSnapshot", "snapshot", "preTextSnapshot", "pre_text_snapshot"):
        nested = snapshot.get(key)
        if not isinstance(nested, dict):
            continue
        state = _state(nested)
        if state:
            return state
    return {}


def _compiled(snapshot: Mapping[str, Any]) -> dict[str, Any]:
    for candidate in (
        snapshot.get("compiledPreview"),
        _state(snapshot).get("compiledPreview"),
        snapshot,
    ):
        if isinstance(candidate, dict):
            return candidate
    return {}


def _ratio(numerator: int, denominator: int) -> float:
    return 1.0 if denominator == 0 else round(numerator / denominator, 6)


def _item_id_alias(value: Any) -> str:
    if not isinstance(value, str):
        return ""
    return _normalize(value.rstrip("/").rsplit("/", 1)[-1])


def _normalize(value: Any) -> str:
    return str(value or "").strip().lower().replace("_", "-")


def _write_json(path: Path, value: Any) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(
        json.dumps(value, indent=2, sort_keys=True, allow_nan=False) + "\n",
        encoding="utf-8",
    )


def _parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)

    grade = commands.add_parser("grade", help="Grade one snapshot.")
    grade.add_argument("--golden", required=True, type=Path)
    grade.add_argument("--snapshot", required=True, type=Path)
    grade.add_argument("--output", type=Path)

    manifest = commands.add_parser("manifest", help="Write input hashes.")
    manifest.add_argument("--prompt", required=True, type=Path)
    manifest.add_argument("--skill", required=True, type=Path)
    manifest.add_argument("--driver", required=True, type=Path)
    manifest.add_argument("--fixture", required=True, type=Path)
    manifest.add_argument("--output", required=True, type=Path)
    return parser


def main() -> int:
    arguments = _parser().parse_args()
    try:
        if arguments.command == "manifest":
            manifest = write_manifest(
                arguments.output,
                prompt=arguments.prompt,
                skill=arguments.skill,
                driver=arguments.driver,
                fixture=arguments.fixture,
            )
            return 0 if manifest else 1

        try:
            fixture = json.loads(arguments.golden.read_text(encoding="utf-8"))
            run = json.loads(arguments.snapshot.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError) as error:
            raise _GradeError(f"Cannot read grade input: {error}") from error
        report = grade_run(fixture, run)
        if arguments.output:
            _write_json(arguments.output, report)
        else:
            print(json.dumps(report, indent=2, sort_keys=True, allow_nan=False))
        return 0
    except _GradeError as error:
        print(f"grader: {error}", file=sys.stderr)
        return 2


if __name__ == "__main__":
    raise SystemExit(main())
