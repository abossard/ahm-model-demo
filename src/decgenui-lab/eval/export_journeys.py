#!/usr/bin/env python3
"""Export sanitized health model builder journeys from eval records."""

from __future__ import annotations

import argparse
import json
import re
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Iterable, Sequence


REDACTED_PATH = "[redacted path]"
REDACTED_ID = "[redacted id]"
DEFAULT_OUTPUT_DIR = Path("docs/decgenui-lab-evals")
SENSITIVE_PATTERNS = (
    re.compile(
        r"(?<!\w)/(?:Users|home|workspace|workspaces|repo|repos|project|projects|mnt|root|srv|opt)/"
        r"(?:(?:[^\n\r\"`<>|,;)\]}]*?\.[A-Za-z0-9]{1,8}"
        r"(?=$|[\s\"'`<>|,;)\]}]))|(?:[^\n\r\"`<>|,;)\]}]+(?=$))"
        r"|(?:[^\s\"`<>|,;)\]}]+))",
        re.M,
    ),
    re.compile(
        r"(?<!\w)~/(?:[^\n\r\"`<>|,;)\]}]*?\.[A-Za-z0-9]{1,8}"
        r"(?=$|[\s\"'`<>|,;)\]}])|[^\n\r\"`<>|,;)\]}]+(?=$)"
        r"|[^\s\"`<>|,;)\]}]+)",
        re.M,
    ),
    re.compile(
        r"(?<!\w)/(?:tmp|private/tmp|var/folders|private/var)/"
        r"(?:(?:[^\n\r\"`<>|,;)\]}]*?\.[A-Za-z0-9]{1,8}"
        r"(?=$|[\s\"'`<>|,;)\]}]))|(?:[^\n\r\"`<>|,;)\]}]+(?=$))"
        r"|(?:[^\s\"`<>|,;)\]}]+))",
        re.M,
    ),
    re.compile(
        r"\b[A-Za-z]:[\\/](?:(?:[^\n\r\"`<>|,;)\]}]*?\.[A-Za-z0-9]{1,8}"
        r"(?=$|[\s\"'`<>|,;)\]}]))|(?:[^\n\r\"`<>|,;)\]}]+(?=$))"
        r"|(?:[^\s\"`<>|,;)\]}]+))",
        re.M,
    ),
    re.compile(r"\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b", re.I),
    re.compile(r"\b[\w.+-]+@[\w-]+(?:\.[\w-]+)+\b"),
    re.compile(r"\b[\w-]+\.onmicrosoft\.com\b", re.I),
)
TENANT_KEY_PATTERN = re.compile(
    r"(?i)\btenant(?:[\s_-]*(?:id|name))?\b[\"']?\s*[:=]\s*"
)


class ExportError(ValueError):
    """Report malformed or incomplete eval input."""


@dataclass(frozen=True)
class ChoiceOption:
    label: str
    index: int | str | None = None
    kind: str | None = None
    checked: bool | None = None
    disabled: bool | None = None


@dataclass(frozen=True)
class ChoiceGroup:
    name: str
    options: tuple[ChoiceOption, ...]


@dataclass(frozen=True)
class Answer:
    method: str
    operation: str
    value: str

    def render(self) -> str:
        return f"[{self.method}] {self.value}"


@dataclass(frozen=True)
class JourneyTurn:
    number: int
    questions: tuple[str, ...]
    choices: tuple[ChoiceGroup, ...]
    answers: tuple[Answer, ...]
    reply: str
    revision: str | None = None


@dataclass
class Journey:
    slot: str
    workload_id: str
    initial_hypotheses: tuple[str, ...]
    initial_questions: tuple[str, ...]
    initial_choices: tuple[ChoiceGroup, ...]
    initial_entity_count: str
    turns: tuple[JourneyTurn, ...]
    plan_markdown: str
    modelspec_markdown: str
    source: str
    initial_reply: str = ""
    metadata: dict[str, Any] = field(default_factory=dict)
    plan_declared_chars: int | None = None
    modelspec_declared_chars: int | None = None


def sanitize_text(value: Any) -> str:
    """Remove local paths, tenant markers and resource identifiers."""
    if value is None:
        return ""
    text = value if isinstance(value, str) else _display_value(value)
    text = re.sub(
        r"(?i)(/subscriptions/)[0-9a-f-]{36}",
        lambda match: (
            match.group(0)
            if _is_placeholder_guid(match.group(0).rsplit("/", 1)[-1])
            else f"{match.group(1)}[redacted subscription id]"
        ),
        text,
    )
    text = re.sub(
        r"(?i)(/tenants/)[0-9a-f-]{36}",
        lambda match: (
            match.group(0)
            if _is_placeholder_guid(match.group(0).rsplit("/", 1)[-1])
            else f"{match.group(1)}[redacted tenant id]"
        ),
        text,
    )
    for pattern in SENSITIVE_PATTERNS[:4]:
        text = pattern.sub(REDACTED_PATH, text)
    text = SENSITIVE_PATTERNS[4].sub(
        lambda match: match.group(0) if _is_placeholder_guid(match.group(0)) else REDACTED_ID,
        text,
    )
    text = SENSITIVE_PATTERNS[5].sub("[redacted email]", text)
    text = SENSITIVE_PATTERNS[6].sub("[redacted tenant]", text)
    text = re.sub(
        r'(?im)(?P<prefix>["\']?tenant(?:[\s_-]*(?:id|name))?["\']?\s*[:=]\s*)'
        r'(?:(?P<double>"(?:\\.|[^"\\])*")|(?P<single>\'(?:\\.|[^\'\\])*\'))',
        _replace_quoted_tenant,
        text,
    )
    text = re.sub(
        r"(?im)(\btenant(?:[\s_-]*(?:id|name))?\b\s*[:=]\s*)"
        r"(?![\"'])[^\n,}\]]+",
        r"\1[redacted tenant]",
        text,
    )
    return text


def contains_sensitive_text(text: str) -> bool:
    for match in TENANT_KEY_PATTERN.finditer(text):
        tail = text[match.end():]
        if not re.match(r"([\"']?)\[redacted tenant\]\1", tail):
            return True
    for index, pattern in enumerate(SENSITIVE_PATTERNS):
        for match in pattern.finditer(text):
            if index == 4 and _is_placeholder_guid(match.group(0)):
                continue
            return True
    return False


def split_final_documents(text: str) -> tuple[str, str]:
    """Split one combined Markdown record into plan and modelspec text."""
    clean = sanitize_text(text).strip()
    if not clean:
        return "", ""

    marker = re.compile(
        r"(?im)^#{1,6}\s*(?:`)?"
        r"(?P<name>plan\.md|modelspec\.md|health model plan|health model specification)"
        r"(?:`)?(?:\s*:[^\n]*)?\s*$"
    )
    matches = list(marker.finditer(clean))
    if not matches:
        label = re.compile(r"(?im)^(?:[-*]\s*)?(?:Plan|Spec|Model spec)\s*preview\s*:\s*$")
        matches = list(label.finditer(clean))
    if len(matches) < 2:
        return clean, ""

    sections: dict[str, str] = {}
    for index, match in enumerate(matches):
        end = matches[index + 1].start() if index + 1 < len(matches) else len(clean)
        name = match.groupdict().get("name")
        normalized_name = (name or "").lower()
        if name:
            key = "modelspec" if "spec" in normalized_name else "plan"
        else:
            prefix = match.group(0).lower()
            key = "plan" if "plan" in prefix and "spec" not in prefix else "modelspec"
        body = clean[match.end():end].strip()
        heading = match.group(0).strip() if "health model" in normalized_name else ""
        sections[key] = f"{heading}\n\n{body}".strip() if heading else body
    return sections.get("plan", ""), sections.get("modelspec", "")


def normalize_choice_groups(raw: Any) -> tuple[ChoiceGroup, ...]:
    """Normalize flat page choices or grouped choices into exact display groups."""
    if raw is None:
        return ()
    records = _as_record_list(raw)
    if not records and isinstance(raw, dict):
        records = [
            {"group": str(group), "options": options}
            for group, options in raw.items()
        ]

    flat_groups: dict[str, list[ChoiceOption]] = {}
    order: list[str] = []
    explicit_groups: list[ChoiceGroup] = []
    for record in records:
        grouped_options = record.get("options") or record.get("choices") or record.get("values")
        group = _first_text(
            record,
            ("group", "question", "questionId", "name", "label", "title", "text"),
        )
        if grouped_options is not None and isinstance(grouped_options, (list, tuple)):
            if not group:
                group = "Ungrouped choices"
            options = tuple(_choice_option(item) for item in grouped_options)
            explicit_groups.append(ChoiceGroup(group, tuple(option for option in options if option.label)))
            continue

        label = _first_text(record, ("label", "text", "value", "option", "name"))
        if not label:
            label = _display_value(record)
        group = group or "Ungrouped choices"
        if group not in flat_groups:
            flat_groups[group] = []
            order.append(group)
        flat_groups[group].append(_choice_option(record, label))

    for group in order:
        explicit_groups.append(ChoiceGroup(group, tuple(flat_groups[group])))
    return tuple(group for group in explicit_groups if group.options)


def normalize_questions(raw: Any) -> tuple[str, ...]:
    if raw is None:
        return ()
    if isinstance(raw, str):
        return (sanitize_text(raw).strip(),) if raw.strip() else ()
    questions: list[str] = []
    for item in raw if isinstance(raw, list) else [raw]:
        if isinstance(item, str):
            text = item.strip()
        elif isinstance(item, dict):
            text = _first_text(item, ("question", "text", "label", "prompt", "title", "id"))
            status = _first_text(item, ("status", "state"))
            if status and text and not text.endswith(f" ({status})"):
                text = f"{text} (status: {status})"
        else:
            text = _display_value(item)
        if text:
            questions.append(sanitize_text(text).strip())
    return tuple(dict.fromkeys(question for question in questions if question))


def normalize_answers(raw: Any, choices: Sequence[ChoiceGroup] = ()) -> tuple[Answer, ...]:
    if raw is None:
        return ()
    if isinstance(raw, dict) and any(key in raw for key in ("action", "actions", "operations", "answers")):
        raw = _first_value(raw, ("actions", "operations", "answers", "action"))
    records = raw if isinstance(raw, list) else [raw]
    answers: list[Answer] = []
    for record in records:
        if isinstance(record, str):
            answers.append(Answer("chat", "sendChat", sanitize_text(record)))
            continue
        if not isinstance(record, dict):
            answers.append(Answer("chat", "answer", sanitize_text(record)))
            continue
        operation = _first_text(record, ("op", "operation", "action", "type", "kind", "method")) or "answer"
        operation_lower = operation.lower()
        method_hint = _first_text(record, ("method", "via", "answerMethod", "inputMethod"))
        if operation_lower in {
            "clickoption",
            "click_option",
            "clickbutton",
            "click_button",
            "clicktab",
            "setslider",
            "set_slider",
        }:
            method = "click"
        elif "filltext" in operation_lower or operation_lower in {"textfill", "text_fill", "text"}:
            method = "textFill"
        elif "sendchat" in operation_lower or operation_lower == "chat":
            method = "chat"
        else:
            method = _canonical_answer_method(method_hint or operation)

        if "clickoption" in operation_lower or operation_lower == "option":
            value = _render_click_option(record, choices)
        elif "button" in operation_lower:
            value = f"Button: {_first_text(record, ('name', 'label', 'value', 'text'))}"
        elif "tab" in operation_lower:
            value = f"Tab: {_first_text(record, ('name', 'label', 'value', 'text'))}"
        elif "slider" in operation_lower:
            value = "{}: {}".format(
                _first_text(record, ("label", "name")) or "Slider",
                _display_value(_first_value(record, ("value", "number"))),
            )
        elif "fill" in operation_lower or method == "textFill":
            value = "{}: {}".format(
                _first_text(record, ("label", "field", "name", "question")) or "Text",
                _display_value(_first_value(record, ("value", "text", "answer"))),
            )
        else:
            value = _display_value(
                _first_value(record, ("text", "value", "answer", "message", "selection"))
            )
        answers.append(Answer(method, operation, sanitize_text(value).strip()))
    return tuple(answer for answer in answers if answer.value)


def parse_harness_payload(
    turns_payload: Any,
    state_payload: Any,
    *,
    default_slot: str = "eval-run",
    source: str = "eval harness",
) -> tuple[Journey, ...]:
    """Parse an official turns/state payload without doing file I/O."""
    grouped: dict[str, list[dict[str, Any]]] = {}
    for turn, inherited_slot in _flatten_turn_records(turns_payload):
        slot = (
            _slot_from_value(turn)
            or inherited_slot
            or _slot_from_value(state_payload)
            or default_slot
        )
        grouped.setdefault(slot, []).append(turn)

    states = _state_by_slot(state_payload)
    journeys: list[Journey] = []
    for slot, turns in grouped.items():
        state = states.get(slot, state_payload if isinstance(state_payload, dict) else {})
        journeys.append(_journey_from_harness_turns(slot, turns, state, source))
    return tuple(journeys)


def parse_session_events(
    events: Iterable[Any],
    *,
    slot: str,
    workload_id: str | None = None,
) -> Journey:
    """Parse local Copilot events and select the latest browser start run."""
    pending: dict[str, tuple[str, int]] = {}
    runs: list[dict[str, Any]] = []
    current: dict[str, Any] | None = None

    for event in events:
        if not isinstance(event, dict):
            continue
        data = event.get("data") if isinstance(event.get("data"), dict) else event
        event_type = str(event.get("type") or event.get("event") or data.get("type") or "").lower()
        call_id = str(data.get("toolCallId") or data.get("tool_call_id") or "")

        if event_type.endswith("tool.execution_start"):
            command = _tool_command(data)
            parsed = parse_driver_command(command)
            if parsed and parsed[0] == "start":
                current = {
                    "calls": [],
                    "slot": parsed[1] or slot,
                    "workload_id": parsed[2] if len(parsed) > 2 else workload_id,
                }
                runs.append(current)
            if current and parsed:
                call_index = len(current["calls"])
                current["calls"].append(
                    {
                        "command": command,
                        "kind": parsed[0],
                        "slot": parsed[1],
                        "workload_id": parsed[2] if len(parsed) > 2 else None,
                        "actions": parsed[3] if len(parsed) > 3 else [],
                        "result": None,
                    }
                )
                if call_id:
                    pending[call_id] = (id(current), call_index)
            continue

        if event_type.endswith("tool.execution_complete") and call_id in pending:
            run_id, call_index = pending.pop(call_id)
            target = next((run for run in runs if id(run) == run_id), None)
            if target is not None:
                target["calls"][call_index]["result"] = _completion_content(data)

    if not runs:
        raise ExportError(f"No browser start run exists for {slot}.")
    chosen = runs[-1]
    start_call = next((call for call in chosen["calls"] if call["kind"] == "start"), None)
    if not start_call:
        raise ExportError(f"The latest browser run has no start record for {slot}.")

    initial_result = parse_json_record(start_call.get("result"))
    initial_page = _extract_page(initial_result)
    if not initial_page:
        raise ExportError(f"The start result for {slot} has no page record.")

    initial_choices = normalize_choice_groups(
        _first_value(initial_page, ("choices", "choiceGroups", "richChoices"))
    )
    turns: list[JourneyTurn] = []
    previous_page = initial_page
    final_page = initial_page
    for call in (item for item in chosen["calls"] if item["kind"] == "act"):
        page = _extract_page(parse_json_record(call.get("result")))
        if not page:
            page = {}
        before_choices = normalize_choice_groups(
            _first_value(previous_page, ("choices", "choiceGroups", "richChoices"))
        )
        turns.append(
            JourneyTurn(
                number=len(turns) + 1,
                questions=normalize_questions(
                    _first_value(previous_page, ("questionList", "questions", "candidateQuestions"))
                ),
                choices=before_choices,
                answers=normalize_answers(call.get("actions"), before_choices),
                reply=_extract_agent_reply(page),
                revision=_first_text(page, ("revision", "rev")),
            )
        )
        if page:
            previous_page = page
            final_page = page

    (
        plan_markdown,
        modelspec_markdown,
        plan_declared_chars,
        modelspec_declared_chars,
    ) = _extract_final_documents(chosen["calls"])
    initial_count = _extract_entity_count(initial_page)
    if initial_count is None:
        first_visible = next(
            (
                count
                for call in chosen["calls"]
                if (count := _extract_entity_count(_extract_page(parse_json_record(call.get("result")))))
                is not None
            ),
            None,
        )
        count_text = (
            f"{first_visible} (the first visible snapshot shows this count; "
            "the initial graph did not appear)"
            if first_visible is not None
            else "The record has no graph count."
        )
    else:
        count_text = str(initial_count)

    if not plan_markdown or not modelspec_markdown:
        missing = "plan.md" if not plan_markdown else "modelspec.md"
        raise ExportError(f"The final browser record for {slot} has no {missing} preview or document.")

    return Journey(
        slot=chosen["slot"] or slot,
        workload_id=chosen.get("workload_id") or workload_id or "The record has no workload ID.",
        initial_hypotheses=_extract_hypotheses(initial_page),
        initial_questions=normalize_questions(
            _first_value(initial_page, ("questionList", "questions", "candidateQuestions"))
        ),
        initial_choices=initial_choices,
        initial_entity_count=count_text,
        turns=tuple(turns),
        plan_markdown=plan_markdown,
        modelspec_markdown=modelspec_markdown,
        source="local PO session",
        initial_reply=_extract_agent_reply(initial_page),
        metadata={"final_revision": _first_text(final_page, ("revision", "rev"))},
        plan_declared_chars=plan_declared_chars,
        modelspec_declared_chars=modelspec_declared_chars,
    )


def parse_driver_command(command: str) -> tuple[str, str, str | None, list[Any]] | None:
    """Parse a PO browser command without executing it."""
    match = re.search(
        r"(?:^|\s)\S*po-web-driver\.mjs\s+(start|act)\s+([^\s]+)(?:\s+(.*))?$",
        command,
        flags=re.S,
    )
    if not match:
        return None
    operation, slot, remainder = match.groups()
    remainder = (remainder or "").strip()
    if operation == "start":
        workload_match = re.match(r"([^\s]+)", remainder)
        workload_id = workload_match.group(1) if workload_match else None
        return "start", slot, workload_id, []
    operations: list[Any] = []
    decoder = json.JSONDecoder()
    action_matches = list(
        re.finditer(r"\S*po-web-driver\.mjs\s+act\s+([^\s]+)\s+", command)
    )
    for action_match in action_matches:
        action_slot = action_match.group(1)
        action_text = command[action_match.end():]
        starts = [index for index in (action_text.find("["), action_text.find("{")) if index >= 0]
        if not starts:
            raise ExportError(f"The act command for {action_slot} has no action JSON.")
        try:
            parsed, end = decoder.raw_decode(action_text[min(starts):])
            suffix = action_text[min(starts) + end:].strip()
            if suffix[:1] in {"'", '"'}:
                suffix = suffix[1:].lstrip()
            if suffix and not re.match(r"^(?:\||&&|;|2>|1>)", suffix):
                raise ExportError(f"Invalid action JSON for {action_slot}: trailing data.")
            operations.extend(parsed if isinstance(parsed, list) else [parsed])
        except json.JSONDecodeError as error:
            raise ExportError(
                f"Invalid action JSON for {action_slot}: {error.msg}."
            ) from error
    return "act", slot, None, operations


def parse_events_jsonl(text: str) -> tuple[dict[str, Any], ...]:
    events: list[dict[str, Any]] = []
    for line_number, line in enumerate(text.splitlines(), 1):
        if not line.strip():
            continue
        try:
            value = json.loads(line)
        except json.JSONDecodeError as error:
            raise ExportError(f"Invalid JSON on events line {line_number}: {error.msg}.") from error
        if isinstance(value, dict):
            events.append(value)
    return tuple(events)


def render_journey(journey: Journey) -> str:
    lines = [
        f"# {journey.slot} journey",
        "",
        f"- Workload: `{sanitize_text(journey.workload_id)}`",
        f"- Source: {sanitize_text(journey.source)}",
        "",
        "## First suggestion (Turn 1)",
        "",
        "### Initial hypotheses",
        "",
    ]
    lines.extend(_render_bullets(journey.initial_hypotheses, "The record has no hypothesis."))
    lines.extend(["", "### Candidate questions", ""])
    lines.extend(_render_bullets(journey.initial_questions, "The record has no question."))
    lines.extend(["", "### Rich choice groups", ""])
    lines.extend(_render_choices(journey.initial_choices))
    lines.extend(
        [
            "",
            "### Initial graph",
            "",
            f"- Visible entities: {sanitize_text(journey.initial_entity_count)}",
            "",
            "### Initial agent reply",
            "",
            sanitize_text(journey.initial_reply)
            if journey.initial_reply
            else "The record has no initial reply.",
            "",
            "## Turn-by-turn Q&A log",
            "",
        ]
    )
    for turn in journey.turns:
        lines.append(f"### Turn {turn.number}")
        if turn.revision:
            lines.append(f"- Revision: `{sanitize_text(turn.revision)}`")
        lines.extend(["", "#### Questions", ""])
        lines.extend(_render_bullets(turn.questions, "The record has no question."))
        lines.extend(["", "#### Choices", ""])
        lines.extend(_render_choices(turn.choices))
        lines.extend(["", "#### Product Owner answer", ""])
        lines.extend(_render_bullets(tuple(answer.render() for answer in turn.answers), "The record has no answer."))
        lines.extend(["", "#### Agent reply", ""])
        lines.extend([sanitize_text(turn.reply) if turn.reply else "The record has no reply.", ""])

    lines.extend(
        [
            "## Final artifacts",
            "",
            f"- [Screenshot](../screenshots/{journey.slot}.png)",
            (
                f"- [{'Plan preview' if _document_is_truncated(journey.plan_markdown, journey.plan_declared_chars) else 'Plan'}]"
                f"(../models/{journey.slot}/plan.md)"
            ),
            (
                f"- [{'Model specification preview' if _document_is_truncated(journey.modelspec_markdown, journey.modelspec_declared_chars) else 'Model specification'}]"
                f"(../models/{journey.slot}/modelspec.md)"
            ),
            "",
        ]
    )
    rendered = "\n".join(lines)
    return _validated_output(rendered)


def write_journey_outputs(journey: Journey, output_dir: Path) -> tuple[Path, Path, Path]:
    """Write one journey and its two separate model documents."""
    plan = _format_document(
        journey.plan_markdown,
        journey.plan_declared_chars,
        "plan",
    )
    modelspec = _format_document(
        journey.modelspec_markdown,
        journey.modelspec_declared_chars,
        "model specification",
    )
    if not plan or not modelspec:
        raise ExportError(f"{journey.slot} does not have both final documents.")

    journey_path = output_dir / "journeys" / f"{journey.slot}.md"
    plan_path = output_dir / "models" / journey.slot / "plan.md"
    modelspec_path = output_dir / "models" / journey.slot / "modelspec.md"
    for path in (journey_path, plan_path, modelspec_path):
        path.parent.mkdir(parents=True, exist_ok=True)

    journey_path.write_text(render_journey(journey), encoding="utf-8")
    plan_path.write_text(_validated_output(f"{plan}\n"), encoding="utf-8")
    modelspec_path.write_text(_validated_output(f"{modelspec}\n"), encoding="utf-8")
    return journey_path, plan_path, modelspec_path


def load_session_map(path: Path) -> dict[str, Path]:
    """Load a slot-to-events path map."""
    try:
        payload = json.loads(path.read_text(encoding="utf-8"))
    except json.JSONDecodeError as error:
        raise ExportError(f"Invalid session map JSON: {error.msg}.") from error

    entries: dict[str, Any] = {}
    if isinstance(payload, list):
        for item in payload:
            if isinstance(item, dict):
                slot = _first_text(item, ("slot", "name", "id"))
                log_path = _first_value(item, ("path", "events", "eventsFile", "log", "sessionLog"))
                if slot and log_path:
                    entries[slot] = log_path
    elif isinstance(payload, dict):
        container = payload.get("sessions") or payload.get("slots") or payload
        if isinstance(container, list):
            return load_session_entries(container, path.parent)
        if isinstance(container, dict):
            entries = dict(container)
    else:
        raise ExportError("The session map must be an object or an array.")

    result: dict[str, Path] = {}
    for slot, value in entries.items():
        if isinstance(value, dict):
            value = _first_value(value, ("path", "events", "eventsFile", "log", "sessionLog"))
        if not isinstance(value, str):
            raise ExportError(f"The session map value for {slot} must be a path string.")
        candidate = Path(value).expanduser()
        result[str(slot)] = candidate if candidate.is_absolute() else path.parent / candidate
    return result


def load_session_entries(entries: Sequence[Any], base_dir: Path) -> dict[str, Path]:
    result: dict[str, Path] = {}
    for item in entries:
        if not isinstance(item, dict):
            continue
        slot = _first_text(item, ("slot", "name", "id"))
        value = _first_value(item, ("path", "events", "eventsFile", "log", "sessionLog"))
        if slot and isinstance(value, str):
            candidate = Path(value).expanduser()
            result[slot] = candidate if candidate.is_absolute() else base_dir / candidate
    return result


def export_session_map(session_map: Path, output_dir: Path) -> tuple[Journey, ...]:
    journeys: list[Journey] = []
    for slot, event_path in load_session_map(session_map).items():
        if not event_path.exists():
            raise ExportError(f"The events file for {slot} does not exist.")
        journeys.append(
            parse_session_events(
                parse_events_jsonl(event_path.read_text(encoding="utf-8")),
                slot=slot,
            )
        )
    for journey in journeys:
        write_journey_outputs(journey, output_dir)
    return tuple(journeys)


def export_harness_run(run_dir: Path, output_dir: Path) -> tuple[Journey, ...]:
    candidate_dirs = [run_dir]
    if not (run_dir / "turns.json").exists():
        candidate_dirs.extend(
            sorted(path.parent for path in run_dir.rglob("turns.json") if path.parent != run_dir)
        )
    journeys: list[Journey] = []
    seen: set[Path] = set()
    for candidate in candidate_dirs:
        if candidate in seen:
            continue
        seen.add(candidate)
        turns_path = candidate / "turns.json"
        state_path = candidate / "state.json"
        if not turns_path.exists() or not state_path.exists():
            continue
        turns = _read_json_file(turns_path)
        state = _read_json_file(state_path)
        parsed = parse_harness_payload(
            turns,
            state,
            default_slot=_slug(candidate.name if candidate != run_dir else "eval-run"),
        )
        journeys.extend(parsed)
    if not journeys:
        raise ExportError("No run directory contains both turns.json and state.json.")
    for journey in journeys:
        write_journey_outputs(journey, output_dir)
    return tuple(journeys)


def build_argument_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description="Export sanitized health model builder journeys from eval records."
    )
    parser.add_argument("run_dir", nargs="?", type=Path, help="Eval run directory.")
    parser.add_argument("--run-dir", dest="run_dir_option", type=Path, help="Eval run directory.")
    parser.add_argument("--session-map", type=Path, help="JSON map from slot to events.jsonl.")
    parser.add_argument(
        "--output-dir",
        type=Path,
        default=DEFAULT_OUTPUT_DIR,
        help="Root for journey and model output.",
    )
    return parser


def main(argv: Sequence[str] | None = None) -> int:
    parser = build_argument_parser()
    args = parser.parse_args(argv)
    run_dir = args.run_dir or args.run_dir_option
    if bool(run_dir) == bool(args.session_map):
        parser.error("Pass exactly one eval run directory or --session-map.")
    if args.run_dir and args.run_dir_option:
        parser.error("Pass the run directory only once.")
    try:
        if args.session_map:
            journeys = export_session_map(args.session_map, args.output_dir)
        else:
            journeys = export_harness_run(run_dir, args.output_dir)
    except (ExportError, OSError) as error:
        parser.exit(1, f"error: {error}\n")
    print(f"Exported {len(journeys)} journey set(s) to {args.output_dir}.")
    return 0


def _journey_from_harness_turns(
    slot: str,
    turns: Sequence[dict[str, Any]],
    state: dict[str, Any],
    source: str,
) -> Journey:
    if not turns:
        raise ExportError(f"No turn records exist for {slot}.")
    ordered = sorted(enumerate(turns), key=lambda pair: _turn_number(pair[1], pair[0]))
    normalized_turns: list[JourneyTurn] = []
    for offset, (_, turn) in enumerate(ordered, 1):
        page = _turn_page(turn)
        choices = normalize_choice_groups(
            _first_value(turn, ("choices", "choiceGroups", "richChoices"))
            or _first_value(page, ("choices", "choiceGroups", "richChoices"))
        )
        questions = normalize_questions(
            _first_value(turn, ("questions", "questionList", "candidateQuestions"))
            or _first_value(page, ("questionList", "questions", "candidateQuestions"))
        )
        answers = normalize_answers(
            _first_value(turn, ("actions", "answers", "answer", "userActions", "selections"))
            or _first_value(turn, ("userMessage", "input")),
            choices,
        )
        reply = _first_text(
            turn,
            ("agentReply", "assistantReply", "reply", "response", "assistantMessage"),
        ) or _extract_agent_reply(page)
        normalized_turns.append(
            JourneyTurn(
                number=_turn_number(turn, offset - 1),
                questions=questions,
                choices=choices,
                answers=answers,
                reply=sanitize_text(reply),
                revision=_first_text(turn, ("revision", "rev")) or _first_text(page, ("revision", "rev")),
            )
        )

    first_turn = ordered[0][1]
    first_page = _turn_page(first_turn)
    first_choices = normalize_choice_groups(
        _first_value(first_turn, ("choices", "choiceGroups", "richChoices"))
        or _first_value(first_page, ("choices", "choiceGroups", "richChoices"))
    )
    first_questions = normalize_questions(
        _first_value(first_turn, ("questions", "questionList", "candidateQuestions"))
        or _first_value(first_page, ("questionList", "questions", "candidateQuestions"))
    )
    first_hypotheses = _extract_hypotheses(first_turn) or _extract_hypotheses(first_page)
    first_count = _extract_entity_count(first_page)
    if first_count is None:
        first_count = _extract_entity_count(first_turn)
    plan, modelspec = _extract_document_pair(state, ordered[-1][1])
    if not plan or not modelspec:
        missing = "plan.md" if not plan else "modelspec.md"
        raise ExportError(f"The final harness record for {slot} has no {missing}.")

    return Journey(
        slot=slot,
        workload_id=(
            _first_text(state, ("workloadId", "workload_id"))
            or _first_text(first_turn, ("workloadId", "workload_id"))
            or "The record has no workload ID."
        ),
        initial_hypotheses=first_hypotheses,
        initial_questions=first_questions,
        initial_choices=first_choices,
        initial_entity_count=(
            str(first_count)
            if first_count is not None
            else "The record has no graph count."
        ),
        turns=tuple(normalized_turns),
        plan_markdown=plan,
        modelspec_markdown=modelspec,
        source=source,
        initial_reply=normalized_turns[0].reply,
        plan_declared_chars=_deep_integer(
            ordered[-1][1], state, ("planMarkdownChars", "planCharCount")
        ),
        modelspec_declared_chars=_deep_integer(
            ordered[-1][1],
            state,
            ("modelSpecMarkdownChars", "modelspecMarkdownChars", "modelSpecCharCount"),
        ),
    )


def _extract_final_documents(
    calls: Sequence[dict[str, Any]],
) -> tuple[str, str, int | None, int | None]:
    plan = ""
    modelspec = ""
    plan_chars: int | None = None
    modelspec_chars: int | None = None
    for call in reversed(calls):
        value = parse_json_record(call.get("result"))
        page = _extract_page(value)
        current_plan, current_spec = _extract_document_pair(page, value)
        if not plan and current_plan:
            plan = current_plan
            plan_chars = _deep_integer(
                page, value, ("planMarkdownChars", "planCharCount")
            )
        if not modelspec and current_spec:
            modelspec = current_spec
            modelspec_chars = _deep_integer(
                page,
                value,
                (
                    "modelSpecMarkdownChars",
                    "modelspecMarkdownChars",
                    "modelSpecCharCount",
                ),
            )
        if plan and modelspec:
            break
    return plan, modelspec, plan_chars, modelspec_chars


def _extract_document_pair(*containers: Any) -> tuple[str, str]:
    plan = ""
    modelspec = ""
    for container in containers:
        if not container:
            continue
        plan = plan or _deep_text(
            container,
            ("planMarkdownFull", "fullPlanMarkdown", "planMarkdown", "planMd"),
        )
        modelspec = modelspec or _deep_text(
            container,
            ("modelSpecMarkdownFull", "modelspecMarkdownFull", "modelSpecMarkdown",
             "modelspecMarkdown", "modelSpecMd", "modelspecMd"),
        )
        combined = _deep_text(
            container,
            ("finalText", "fullText", "markdown", "documents", "assistantReply", "agentReply"),
        )
        if combined and (not plan or not modelspec):
            split_plan, split_spec = split_final_documents(combined)
            plan = plan or split_plan
            modelspec = modelspec or split_spec

    for container in containers:
        if not plan:
            plan = _deep_text(container, ("planMarkdownPreview", "planPreview"))
        if not modelspec:
            modelspec = _deep_text(
                container,
                ("modelSpecMarkdownPreview", "modelspecMarkdownPreview",
                 "modelSpecPreview", "modelspecPreview"),
            )
    return sanitize_text(plan).strip(), sanitize_text(modelspec).strip()


def _extract_hypotheses(value: Any) -> tuple[str, ...]:
    values: list[str] = []
    for found in _deep_values(
        value,
        lambda key: "hypoth" in _normalize_key(key)
        or key in {"candidateIntent", "candidateIntents"},
    ):
        values.extend(normalize_questions(found))
    if not values:
        for found in _deep_values(
            value, lambda key: "workplacetext" in _normalize_key(key)
        ):
            items = found if isinstance(found, list) else [found]
            for item in items:
                text = sanitize_text(item)
                if re.search(r"(?i)\bhypothes(?:is|es)\b|\bcandidate\b", text):
                    values.append(text.strip())
    return tuple(dict.fromkeys(values))


def _extract_agent_reply(page: Any) -> str:
    if not isinstance(page, dict):
        return ""
    direct = _first_text(page, ("assistantReply", "agentReply", "reply", "response"))
    recent = _first_value(page, ("recentChat", "chat", "messages"))
    for message in reversed(recent if isinstance(recent, list) else []):
        if isinstance(message, str):
            if re.match(r"(?i)^\s*(?:agent|assistant)", message):
                agent_text = re.sub(
                    r"(?is)^\s*(?:AGENT|ASSISTANT).*?A2UI ops\s+\d+",
                    "",
                    message,
                    count=1,
                ).strip()
                return sanitize_text(agent_text or message)
            continue
        if not isinstance(message, dict):
            continue
        actor = _first_text(message, ("role", "speaker", "kind", "type", "author")).upper()
        if "AGENT" in actor or "ASSISTANT" in actor:
            text = _first_text(message, ("text", "content", "message", "body"))
            if text:
                return sanitize_text(text)
    return sanitize_text(direct)


def _extract_entity_count(value: Any) -> int | None:
    graph = _first_value(value, ("graphSummary", "graph"))
    candidates = (graph, value)
    for candidate in candidates:
        if isinstance(candidate, dict):
            count = _first_value(
                candidate,
                ("entityCount", "visibleEntityCount", "entitiesCount", "nodeCount"),
            )
            if isinstance(count, int):
                visible = _first_value(candidate, ("visible", "isVisible"))
                if visible is False:
                    return None
                return count
            if isinstance(count, str) and count.isdigit():
                return int(count)
        elif isinstance(candidate, str):
            match = re.search(r"\b(?:entities?|nodes?)\s*[:=]\s*(\d+)", candidate, re.I)
            if match:
                return int(match.group(1))
    return None


def _extract_page(result: Any) -> dict[str, Any]:
    if isinstance(result, dict) and isinstance(result.get("page"), dict):
        return result["page"]
    if isinstance(result, dict) and any(
        key in result for key in ("choices", "questionList", "graphSummary", "recentChat")
    ):
        return result
    pages = list(
        _deep_values(result, lambda key: _normalize_key(key) == "page")
    )
    for page in reversed(pages):
        if isinstance(page, dict):
            return page
    return {}


def parse_json_record(value: Any) -> Any:
    if isinstance(value, (dict, list)):
        return value
    if value is None:
        return {}
    text = str(value).strip()
    if not text:
        return {}
    try:
        return json.loads(text)
    except json.JSONDecodeError:
        pass

    decoder = json.JSONDecoder()
    records: list[Any] = []
    for index, character in enumerate(text):
        if character not in "[{":
            continue
        try:
            parsed, _ = decoder.raw_decode(text[index:])
        except json.JSONDecodeError:
            continue
        if isinstance(parsed, (dict, list)):
            records.append(parsed)
    page_records = [
        record
        for record in records
        if isinstance(record, dict)
        and (
            isinstance(record.get("page"), dict)
            or any(
                key in record
                for key in ("choices", "questionList", "graphSummary", "recentChat")
            )
        )
    ]
    return page_records[-1] if page_records else (records[-1] if records else {})


def _completion_content(data: dict[str, Any]) -> Any:
    result = data.get("result") or data.get("output") or data.get("response")
    if isinstance(result, dict):
        return result.get("content") if "content" in result else result
    return result


def _tool_command(data: dict[str, Any]) -> str:
    arguments = data.get("arguments")
    if isinstance(arguments, str):
        try:
            arguments = json.loads(arguments)
        except json.JSONDecodeError:
            return arguments
    if isinstance(arguments, dict):
        command = arguments.get("command")
        if isinstance(command, str):
            return command
    return ""


def _flatten_turn_records(payload: Any) -> list[tuple[dict[str, Any], str | None]]:
    flattened: list[tuple[dict[str, Any], str | None]] = []
    if isinstance(payload, list):
        for item in payload:
            flattened.extend(_flatten_turn_records(item))
        return flattened
    if not isinstance(payload, dict):
        return flattened
    for key in ("turns", "records", "items"):
        if key in payload and isinstance(payload[key], (list, dict)):
            records = _flatten_turn_records(payload[key])
            inherited = _slot_from_value(payload)
            return [(record, slot or inherited) for record, slot in records]
    slots = _slot_mapping(payload)
    if slots:
        for slot, value in slots.items():
            for record, inherited in _flatten_turn_records(value):
                flattened.append((record, inherited or slot))
        return flattened
    flattened.append((payload, _slot_from_value(payload)))
    return flattened


def _state_by_slot(payload: Any) -> dict[str, dict[str, Any]]:
    if not isinstance(payload, dict):
        return {}
    slots = _slot_mapping(payload)
    if slots and all(isinstance(value, dict) for value in slots.values()):
        return {
            slot: value
            for slot, value in slots.items()
            if isinstance(value, dict)
        }
    slot = _slot_from_value(payload)
    return {slot: payload} if slot else {}


def _slot_mapping(payload: dict[str, Any]) -> dict[str, Any]:
    for key in ("workloads", "slots"):
        value = payload.get(key)
        if isinstance(value, dict):
            return value
    if payload and all(
        re.match(r"^\d{2}-", str(key)) and isinstance(value, (list, dict))
        for key, value in payload.items()
    ):
        return payload
    return {}


def _slot_from_value(value: Any) -> str | None:
    if not isinstance(value, dict):
        return None
    slot = _first_text(value, ("slot", "workloadSlot"))
    if slot:
        return _slug(slot)
    workload_id = _first_text(value, ("workloadId", "workload_id"))
    return _slug(workload_id) if workload_id else None


def _turn_page(turn: dict[str, Any]) -> dict[str, Any]:
    page = _first_value(turn, ("page", "snapshot", "state", "result", "output"))
    if isinstance(page, dict):
        extracted = _extract_page(page)
        return extracted or page
    return turn


def _turn_number(turn: dict[str, Any], fallback: int) -> int:
    value = _first_value(turn, ("turn", "turnNumber", "number", "index", "sequence"))
    try:
        return int(value)
    except (TypeError, ValueError):
        return fallback + 1


def _choice_option(record: Any, fallback_label: str | None = None) -> ChoiceOption:
    if not isinstance(record, dict):
        return ChoiceOption(sanitize_text(record))
    label = fallback_label or _first_text(
        record, ("label", "text", "value", "option", "name")
    )
    index = _first_value(record, ("index", "id", "valueIndex"))
    if not isinstance(index, (int, str)):
        index = None
    checked = _first_value(record, ("checked", "selected", "value"))
    disabled = _first_value(record, ("disabled",))
    return ChoiceOption(
        label=sanitize_text(label or _display_value(record)),
        index=index,
        kind=_first_text(record, ("kind", "type", "control")),
        checked=checked if isinstance(checked, bool) else None,
        disabled=disabled if isinstance(disabled, bool) else None,
    )


def _render_click_option(record: dict[str, Any], choices: Sequence[ChoiceGroup]) -> str:
    group = _first_text(record, ("group", "question"))
    label = _first_text(record, ("label", "value", "text"))
    index = _first_value(record, ("index", "optionIndex", "id"))
    if not label and index is not None:
        matches = [
            (choice_group.name, option.label)
            for choice_group in choices
            for option in choice_group.options
            if str(option.index) == str(index)
        ]
        if matches:
            resolved_group, label = matches[0]
            group = group or resolved_group
    if group and label:
        return f"{group}: {label}"
    if label:
        return label
    if index is not None:
        return f"Option index: {index}"
    return "Click option"


def _canonical_answer_method(value: str | None) -> str:
    normalized = _normalize_key(value or "")
    if normalized in {"click", "button", "option", "checkbox", "radio"}:
        return "click"
    if normalized in {"textfill", "filltext", "textfield"}:
        return "textFill"
    if normalized in {"chat", "sendchat"}:
        return "chat"
    return "chat"


def _render_choices(groups: Sequence[ChoiceGroup]) -> list[str]:
    if not groups:
        return ["- The record has no rich choice."]
    lines: list[str] = []
    for group in groups:
        lines.append(f"- Group: {sanitize_text(group.name)}")
        for option in group.options:
            marker = f" [{sanitize_text(option.index)}]" if option.index is not None else ""
            state = []
            if option.kind:
                state.append(sanitize_text(option.kind))
            if option.checked is True:
                state.append("checked")
            elif option.checked is False:
                state.append("not checked")
            if option.disabled is True:
                state.append("disabled")
            suffix = f" ({', '.join(state)})" if state else ""
            lines.append(f"  - Option{marker}: {sanitize_text(option.label)}{suffix}")
    return lines


def _render_bullets(values: Iterable[str], fallback: str) -> list[str]:
    values = tuple(value for value in values if sanitize_text(value).strip())
    if not values:
        return [f"- {fallback}"]
    return [f"- {sanitize_text(value).strip()}" for value in values]


def _deep_text(value: Any, keys: Sequence[str]) -> str:
    normalized = {_normalize_key(key) for key in keys}
    found = list(_deep_values(value, lambda key: _normalize_key(key) in normalized))
    for candidate in reversed(found):
        if isinstance(candidate, str) and candidate.strip():
            return candidate
    return ""


def _deep_integer(*values: Any) -> int | None:
    if not values or not isinstance(values[-1], tuple):
        return None
    keys = values[-1]
    normalized = {_normalize_key(key) for key in keys}
    for container in values[:-1]:
        found = list(_deep_values(container, lambda key: _normalize_key(key) in normalized))
        for candidate in reversed(found):
            try:
                return int(candidate)
            except (TypeError, ValueError):
                continue
    return None


def _document_is_truncated(document: str, declared_chars: int | None) -> bool:
    source = document.strip()
    return bool(source and declared_chars and declared_chars > len(source))


def _format_document(document: str, declared_chars: int | None, kind: str) -> str:
    source = document.strip()
    clean = sanitize_text(document).strip()
    if not _document_is_truncated(source, declared_chars):
        return clean
    notice = (
        f"> This file contains the available {kind} preview. "
        f"The run reported {declared_chars:,} characters. "
        f"The export keeps {len(source):,} source characters."
    )
    return f"{notice}\n\n{clean}"


def _deep_values(value: Any, key_match) -> Iterable[Any]:
    if isinstance(value, dict):
        for key, child in value.items():
            if key_match(str(key)):
                yield child
            yield from _deep_values(child, key_match)
    elif isinstance(value, list):
        for item in value:
            yield from _deep_values(item, key_match)


def _first_value(value: Any, keys: Sequence[str]) -> Any:
    if not isinstance(value, dict):
        return None
    for key in keys:
        if key in value:
            return value[key]
    normalized = {_normalize_key(key): key for key in keys}
    for key, child in value.items():
        if _normalize_key(str(key)) in normalized:
            return child
    return None


def _first_text(value: Any, keys: Sequence[str]) -> str:
    selected = _first_value(value, keys)
    if selected is None:
        return ""
    if isinstance(selected, str):
        return sanitize_text(selected).strip()
    if isinstance(selected, (int, float)):
        return str(selected)
    return ""


def _as_record_list(value: Any) -> list[dict[str, Any]]:
    if isinstance(value, list):
        return [item for item in value if isinstance(item, dict)]
    if isinstance(value, dict):
        for key in ("choices", "groups", "items", "controls", "questions"):
            child = value.get(key)
            if isinstance(child, list):
                return [item for item in child if isinstance(item, dict)]
        return []
    return []


def _display_value(value: Any) -> str:
    if isinstance(value, str):
        return value
    return json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":"))


def _normalize_key(value: str) -> str:
    return re.sub(r"[^a-z0-9]", "", value.lower())


def _is_placeholder_guid(value: str) -> bool:
    return not any(character in "123456789abcdefABCDEF" for character in value.replace("-", ""))


def _replace_quoted_tenant(match: re.Match[str]) -> str:
    quoted = match.group("double") or match.group("single")
    quote = quoted[0]
    return f'{match.group("prefix")}{quote}[redacted tenant]{quote}'


def _slug(value: str) -> str:
    slug = re.sub(r"[^a-z0-9]+", "-", value.lower()).strip("-")
    return slug or "eval-run"


def _read_json_file(path: Path) -> Any:
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except json.JSONDecodeError as error:
        raise ExportError(f"Invalid JSON in {path.name}: {error.msg}.") from error


def _validated_output(text: str) -> str:
    clean = sanitize_text(text)
    if contains_sensitive_text(clean):
        raise ExportError("The generated output still contains sensitive or local values.")
    if "—" in clean:
        clean = clean.replace("—", "; ")
    return clean


if __name__ == "__main__":
    raise SystemExit(main())
