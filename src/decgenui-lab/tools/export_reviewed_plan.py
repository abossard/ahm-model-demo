#!/usr/bin/env python3
"""Export the reviewed-plan oracle through the existing Python preview domain code."""

import json
import sys
from pathlib import Path


ROOT = Path(__file__).resolve().parents[3]
APP = ROOT / "src" / "web" / "app"
TESTS = ROOT / "tests"
OUTPUT = ROOT / "src" / "decgenui-lab" / "backend" / "Fixtures" / "reviewed-plan.json"
sys.path[:0] = [str(APP), str(TESTS)]

import builder_design  # noqa: E402
import fake_agent  # noqa: E402
import model_diff  # noqa: E402
from test_builder_plan import PlannedModelTests, TARGET  # noqa: E402
from test_task_runner import SUB  # noqa: E402


REDACTIONS = {
    SUB: "00000000-0000-0000-0000-000000000000",
    "rg-fixture": "rg-reviewed-plan",
    "hm-fixture": "orders-health",
}


def redact(value):
    if isinstance(value, str):
        for before, after in REDACTIONS.items():
            value = value.replace(before, after)
        return value
    if isinstance(value, list):
        return [redact(item) for item in value]
    if isinstance(value, dict):
        return {name: redact(child) for name, child in value.items()}
    return value


def fixture():
    case = PlannedModelTests()
    case.setUp()
    selected = case.ids[:3]
    builder = {
        "phase": "propose",
        "resources": case.resources[:3],
        "rows": case.rows[:3],
        "metrics": [case.metric],
        "plan": builder_design.confirmed_plan(case.plan, selected),
        "analysisSeq": 7,
        "revision": {
            "analysisSeq": 6,
            "prompt": "Focus on search reliability.",
        },
    }
    result = fake_agent.builder_result(builder)
    proposal = next(item for item in result["proposals"] if item["structure"] == "planned")
    preview = builder_design.preview(
        {"target": TARGET, "builder": builder, "result": result}, proposal["id"]
    )
    before = {
        "entities": [{"name": TARGET["name"], "properties": {}}],
        "signalDefinitions": [],
        "relationships": [],
    }
    return redact(
        {
            "title": proposal["title"],
            "resources": [
                {"id": resource["id"], "label": resource["name"]}
                for resource in builder["resources"]
            ],
            "answer": proposal["summary"],
            "before": before,
            "after": model_diff.proposed_model(before, preview["diff"]["changes"]),
            "diff": preview["diff"],
        }
    )


def main():
    OUTPUT.parent.mkdir(parents=True, exist_ok=True)
    OUTPUT.write_text(
        json.dumps(fixture(), indent=2, ensure_ascii=False) + "\n",
        encoding="utf-8",
    )


if __name__ == "__main__":
    main()
