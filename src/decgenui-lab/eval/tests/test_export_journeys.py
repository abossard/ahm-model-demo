import importlib.util
import json
import re
import sys
import tempfile
import textwrap
import unittest
from pathlib import Path


MODULE_PATH = Path(__file__).resolve().parents[1] / "export_journeys.py"
REPO_ROOT = MODULE_PATH.parents[3]
SPEC = importlib.util.spec_from_file_location("export_journeys", MODULE_PATH)
EXPORTER = importlib.util.module_from_spec(SPEC)
sys.modules[SPEC.name] = EXPORTER
SPEC.loader.exec_module(EXPORTER)


class ExportJourneysTests(unittest.TestCase):
    def test_C7_C10_normalizes_every_po_answer_method(self):
        choices = (
            EXPORTER.ChoiceGroup(
                "Resource role",
                (EXPORTER.ChoiceOption("Primary", index=0),),
            ),
        )
        cases = (
            ({"op": "clickOption", "index": 0}, "click", "Resource role: Primary"),
            (
                {"op": "fillText", "label": "Reason", "value": "Because it serves users"},
                "textFill",
                "Reason: Because it serves users",
            ),
            ({"op": "sendChat", "text": "Keep the model click-first."}, "chat", "Keep the model click-first."),
            (
                {"op": "setSlider", "label": "Availability target", "value": 99.9},
                "click",
                "Availability target: 99.9",
            ),
        )
        for operation, method, expected in cases:
            with self.subTest(operation=operation):
                actual = EXPORTER.normalize_answers([operation], choices)
                self.assertEqual((actual[0].method, actual[0].value), (method, expected))

    def test_C6_C7_C8_parses_local_session_page_turns(self):
        initial_page = {
            "revision": "rev 1",
            "hypotheses": ["The API is the critical path"],
            "questionList": ["Which resource is critical?"],
            "choices": [
                {
                    "index": 0,
                    "kind": "radio-chip",
                    "group": "Which resource is critical?",
                    "label": "API",
                    "checked": True,
                    "disabled": False,
                }
            ],
            "graphSummary": {"visible": True, "entityCount": 4},
        }
        final_page = {
            "revision": "rev 2",
            "questionList": [],
            "choices": [],
            "recentChat": [
                "ACTIONrev 2trn_2Apply the selected option.",
                "AGENTrev 2trn_2A2UI ops 4The model includes the API.",
            ],
            "planMarkdownChars": 100,
            "modelSpecMarkdownChars": 120,
            "planMarkdownPreview": "# Plan\n\nKeep the API.",
            "modelSpecMarkdownPreview": "# Model specification\n\nThe API is Standard.",
        }
        start_result = {"slot": "01-banking", "page": initial_page}
        final_result = {"slot": "01-banking", "page": final_page}
        action = [
            {"op": "clickOption", "index": 0},
            {"op": "clickButton", "name": "Apply answers"},
        ]
        events = (
            {
                "type": "tool.execution_start",
                "data": {
                    "toolCallId": "start-1",
                    "arguments": {
                        "command": "node po-web-driver.mjs start 01-banking sample-workload"
                    },
                },
            },
            {
                "type": "tool.execution_complete",
                "data": {
                    "toolCallId": "start-1",
                    "result": {"content": json.dumps(start_result)},
                },
            },
            {
                "type": "tool.execution_start",
                "data": {
                    "toolCallId": "act-1",
                    "arguments": {
                        "command": "node po-web-driver.mjs act 01-banking "
                        + repr(json.dumps(action))
                    },
                },
            },
            {
                "type": "tool.execution_complete",
                "data": {
                    "toolCallId": "act-1",
                    "result": {"content": json.dumps(final_result)},
                },
            },
        )

        journey = EXPORTER.parse_session_events(events, slot="01-banking")

        self.assertEqual(journey.workload_id, "sample-workload")
        self.assertEqual(journey.initial_entity_count, "4")
        self.assertEqual(journey.initial_hypotheses, ("The API is the critical path",))
        self.assertEqual(len(journey.turns), 1)
        self.assertEqual(
            tuple(answer.method for answer in journey.turns[0].answers),
            ("click", "click"),
        )
        self.assertEqual(journey.turns[0].reply, "The model includes the API.")
        self.assertEqual(journey.plan_markdown, "# Plan\n\nKeep the API.")
        self.assertEqual(
            journey.modelspec_markdown,
            "# Model specification\n\nThe API is Standard.",
        )
        self.assertEqual(
            (journey.plan_declared_chars, journey.modelspec_declared_chars),
            (100, 120),
        )
        malformed_commands = (
            "node po-web-driver.mjs act 01-banking '[{\"op\":\"clickOption\"'",
            "node po-web-driver.mjs act 01-banking '[]garbage'",
        )
        for command in malformed_commands:
            with self.subTest(command=command):
                with self.assertRaisesRegex(EXPORTER.ExportError, "Invalid action JSON"):
                    EXPORTER.parse_session_events(
                        (
                            events[0],
                            events[1],
                            {
                                "type": "tool.execution_start",
                                "data": {
                                    "toolCallId": "bad-act",
                                    "arguments": {"command": command},
                                },
                            },
                        ),
                        slot="01-banking",
                    )

    def test_C6_C8_parses_supported_harness_shapes(self):
        turn = {
            "turn": 1,
            "page": {
                "questionList": ["Use the API?"],
                "choices": [{"group": "Use the API?", "label": "Yes", "index": 0}],
            },
            "answers": [{"op": "clickOption", "index": 0}],
            "agentReply": "The API is included.",
        }
        state = {
            "slot": "01-banking",
            "workloadId": "sample-workload",
            "planMarkdown": "# Plan\n\nAPI flow.",
            "modelSpecMarkdown": "# Model specification\n\nAPI is Standard.",
        }
        payloads = ([turn], {"turns": [turn]})

        for payload in payloads:
            with self.subTest(payload_type=type(payload).__name__):
                journeys = EXPORTER.parse_harness_payload(payload, state)
                self.assertEqual(len(journeys), 1)
                self.assertEqual(journeys[0].slot, "01-banking")
                self.assertEqual(journeys[0].turns[0].questions, ("Use the API?",))
                self.assertEqual(journeys[0].turns[0].answers[0].method, "click")
                self.assertEqual(journeys[0].turns[0].reply, "The API is included.")
                with tempfile.TemporaryDirectory() as temp_dir:
                    run_dir = Path(temp_dir) / "run"
                    output_dir = Path(temp_dir) / "output"
                    run_dir.mkdir()
                    (run_dir / "turns.json").write_text(json.dumps(payload), encoding="utf-8")
                    (run_dir / "state.json").write_text(json.dumps(state), encoding="utf-8")
                    exported = EXPORTER.export_harness_run(run_dir, output_dir)
                    self.assertEqual(exported[0].slot, "01-banking")
                    self.assertTrue((output_dir / "journeys/01-banking.md").is_file())
                    self.assertTrue((output_dir / "models/01-banking/plan.md").is_file())
                    self.assertTrue((output_dir / "models/01-banking/modelspec.md").is_file())

        combined_state = {
            "slot": "01-banking",
            "workloadId": "sample-workload",
            "planMarkdownChars": 10,
            "modelSpecMarkdownChars": 10,
            "fullText": (
                "# Health model plan: sample\n\n## Plan\nKeep the API.\n"
                "# Health model specification: sample\n\n"
                "## Spec\nThe API is Standard."
            ),
        }
        combined_turn = {
            **turn,
            "planMarkdownChars": 200,
            "modelSpecMarkdownChars": 300,
        }
        combined = EXPORTER.parse_harness_payload([combined_turn], combined_state)[0]
        self.assertTrue(combined.plan_markdown.startswith("# Health model plan:"))
        self.assertTrue(combined.modelspec_markdown.startswith("# Health model specification:"))
        self.assertEqual(
            (combined.plan_declared_chars, combined.modelspec_declared_chars),
            (200, 300),
        )

    def test_C8_C9_C10_C13_splits_documents_and_sanitizes_written_outputs(self):
        cases = (
            (
                "# plan.md\n## Plan\nKeep the API.\n# modelspec.md\n## Spec\nThe API is Standard.",
                "## Plan\nKeep the API.",
                "## Spec\nThe API is Standard.",
            ),
            (
                "# modelspec.md\n## Spec\nThe API is Standard.\n# plan.md\n## Plan\nKeep the API.",
                "## Plan\nKeep the API.",
                "## Spec\nThe API is Standard.",
            ),
            (
                "# Health model plan: sample\n## Plan\nKeep the API.\n"
                "# Health model specification: sample\n## Spec\nThe API is Standard.",
                "# Health model plan: sample\n\n## Plan\nKeep the API.",
                "# Health model specification: sample\n\n## Spec\nThe API is Standard.",
            ),
        )
        for text, expected_plan, expected_spec in cases:
            with self.subTest(order=text.splitlines()[0]):
                plan, modelspec = EXPORTER.split_final_documents(text)
                self.assertEqual(plan, expected_plan)
                self.assertEqual(modelspec, expected_spec)

        expanding_preview = "# Plan\nPath: /tmp/x"
        self.assertTrue(
            EXPORTER._document_is_truncated(
                expanding_preview,
                len(expanding_preview) + 1,
            )
        )

        journey = EXPORTER.Journey(
            slot="01-banking",
            workload_id="sample-workload",
            initial_hypotheses=(),
            initial_questions=("Use the API?",),
            initial_choices=(),
            initial_entity_count="1",
            turns=(),
            plan_markdown=(
                "# Plan\n\nSource: /Users/O'Brien/Project Folder/plan.md; "
                "/workspace/demo/eval/plan.md\n"
                "Current workspace: /workspace/Project Folder"
            ),
            modelspec_markdown=(
                "# Spec\n\n"
                "/subscriptions/12345678-1234-1234-1234-123456789abc/resourceGroups/rg\n"
                + json.dumps({"tenantName": "D'Angelo's Regional Directory"}, indent=2)
            ),
            source="eval harness",
            plan_declared_chars=1000,
            modelspec_declared_chars=1000,
        )
        with tempfile.TemporaryDirectory() as temp_dir:
            paths = EXPORTER.write_journey_outputs(journey, Path(temp_dir))
            for path in paths:
                content = path.read_text(encoding="utf-8")
                with self.subTest(path=path.name):
                    self.assertFalse(EXPORTER.contains_sensitive_text(content))
                    self.assertNotIn("D'Angelo's Regional Directory", content)
                    self.assertNotIn("O'Brien", content)
                    self.assertNotIn("/workspace", content)
                    self.assertNotIn("Project Folder", content)
            journey_text = paths[0].read_text(encoding="utf-8")
            self.assertIn("../screenshots/01-banking.png", journey_text)
            self.assertIn("available plan preview", paths[1].read_text(encoding="utf-8"))
            self.assertIn(
                "available model specification preview",
                paths[2].read_text(encoding="utf-8"),
            )
            self.assertNotIn("# Spec", paths[1].read_text(encoding="utf-8"))
            self.assertNotIn("# Plan", paths[2].read_text(encoding="utf-8"))

    def test_C1_C2_C3_C4_C5_split_prompt_documents_are_complete(self):
        base = REPO_ROOT / "docs/decgenui-lab-evals"
        prompt_dir = base / "prompts"
        index = (base / "PROMPTS.md").read_text(encoding="utf-8")
        shared_files = (
            prompt_dir / "builder-system-prompt.md",
            prompt_dir / "skill-rules.md",
            prompt_dir / "eval-protocol.md",
        )
        for path in shared_files:
            with self.subTest(shared=path.name):
                self.assertTrue(path.is_file())
                self.assertIn(path.relative_to(base).as_posix(), index)

        csharp = (
            REPO_ROOT / "src/decgenui-lab/agent/A2ui/A2uiBuilderPrompt.cs"
        ).read_text(encoding="utf-8")
        template = re.search(
            r'\bTemplate\s*=\s*"""\r?\n(?P<body>.*?)\r?\n\s*"""\s*;',
            csharp,
            flags=re.S,
        ).group("body")
        builder_doc = shared_files[0].read_text(encoding="utf-8")
        self.assertIn(EXPORTER.sanitize_text(textwrap.dedent(template).strip()), builder_doc)

        skill_doc = shared_files[1].read_text(encoding="utf-8")
        for stage in range(1, 5):
            with self.subTest(stage=stage):
                self.assertIn(f"#### Stage {stage}:", skill_doc)
        self.assertIn("Rule-based rich-UI questioning heuristics", skill_doc)

        protocol_doc = shared_files[2].read_text(encoding="utf-8")
        for round_number in range(1, 5):
            with self.subTest(round_number=round_number):
                self.assertIn(f"### Round {round_number} kickoff", protocol_doc)

        expected_slots = [
            f"{index:02d}-{name}"
            for index, name in enumerate(
                (
                    "banking",
                    "healthcare",
                    "manufacturing",
                    "energy",
                    "aviation",
                    "logistics",
                    "media-ott",
                    "legal-ai",
                    "telecom",
                    "public-sector",
                ),
                1,
            )
        ]
        workload_files = sorted((prompt_dir / "workloads").glob("*.md"))
        self.assertEqual([path.stem for path in workload_files], expected_slots)
        for path in workload_files:
            with self.subTest(workload=path.stem):
                text = path.read_text(encoding="utf-8")
                brief = json.loads(re.search(r"```json\n(.*?)\n```", text, re.S).group(1))
                self.assertEqual(brief["slot"], path.stem)
                self.assertIn("Round 4 browser action", text)

    def test_C11_C12_generated_document_set_is_safe_and_linked(self):
        base = REPO_ROOT / "docs/decgenui-lab-evals"
        journeys = sorted((base / "journeys").glob("*.md"))
        plans = sorted((base / "models").glob("*/plan.md"))
        specs = sorted((base / "models").glob("*/modelspec.md"))
        self.assertEqual((len(journeys), len(plans), len(specs)), (10, 10, 10))

        owned_docs = [base / "PROMPTS.md"]
        for directory in ("prompts", "journeys", "models"):
            owned_docs.extend(sorted((base / directory).rglob("*.md")))
        for path in owned_docs:
            with self.subTest(safety=path.relative_to(base).as_posix()):
                text = path.read_text(encoding="utf-8")
                self.assertTrue(text.strip())
                self.assertFalse(EXPORTER.contains_sensitive_text(text))
                self.assertNotIn("—", text)
                self.assertNotIn("No reply was recorded.", text)
                self.assertNotIn("the initial graph was hidden", text)

        for path in journeys:
            with self.subTest(journey=path.stem):
                text = path.read_text(encoding="utf-8")
                for relative in (
                    f"../screenshots/{path.stem}.png",
                    f"../models/{path.stem}/plan.md",
                    f"../models/{path.stem}/modelspec.md",
                ):
                    self.assertIn(relative, text)
                    self.assertTrue((path.parent / relative).resolve().is_file())

        for path in plans + specs:
            with self.subTest(model=path.as_posix()):
                text = path.read_text(encoding="utf-8")
                self.assertTrue(text.strip())


if __name__ == "__main__":
    unittest.main()
