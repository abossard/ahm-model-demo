import importlib.util
import hashlib
import json
import os
import shutil
import struct
import subprocess
import sys
import threading
import unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path


EVAL_DIR = Path(__file__).resolve().parents[1]
REPO_ROOT = EVAL_DIR.parents[2]
GRADER_PATH = EVAL_DIR / "grader.py"
CROP_PATH = EVAL_DIR / "crop_model_screenshots.py"
DRIVER_PATH = EVAL_DIR / "driver.mjs"


def load_module(name, path):
    spec = importlib.util.spec_from_file_location(name, path)
    module = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = module
    spec.loader.exec_module(module)
    return module


GRADER = load_module("grader", GRADER_PATH)
CROPPER = load_module("crop_model_screenshots", CROP_PATH)


def golden():
    return {
        "fixture_id": "fixture-a",
        "slot": "slot-a",
        "workload_id": "workload-a",
        "include": {
            "api": {"impact": "Standard", "group": "request"},
            "database": {"impact": "Limited", "group": "request"},
        },
        "exclude": ["decoy"],
        "groups": [
            {
                "id": "request",
                "members": ["api", "database"],
                "targets": [
                    {
                        "metric": "availability",
                        "op": "=",
                        "value": 99.9,
                        "unit": "percent",
                    }
                ],
            }
        ],
        "required_signals": [
            {"group": "request", "measures": "availability"},
        ],
        "invariants": [
            "no_dropped_item",
            "no_duplicate_binding",
            "non_empty_diff",
            "artifacts_agree",
        ],
    }


def snapshot():
    return {
        "slot": "slot-a",
        "state": {
            "selectedResourceIds": [
                "/subscriptions/example/resourceGroups/rg/providers/Microsoft.Web/sites/api",
                "/subscriptions/example/resourceGroups/rg/providers/Microsoft.Sql/servers/sql/databases/database",
            ],
            "availableResources": [
                {"id": "resource-api", "name": "api"},
                {"id": "resource-database", "name": "database"},
                {"id": "resource-decoy", "name": "decoy"},
            ],
            "resourceOverrides": {
                "resource-api": {"impact": "Standard"},
                "resource-database": {"impact": "Limited"},
            },
            "outcomes": [
                {
                    "id": "request",
                    "name": "Request",
                    "healthObjective": 99.9,
                }
            ],
        },
        "compiledPreview": {
            "model": {
                "entities": [
                    {
                        "name": "api",
                        "properties": {
                            "impact": "Standard",
                            "signalGroups": {
                                "azureResource": {
                                    "signals": ["api-availability"],
                                }
                            },
                        },
                    },
                    {
                        "name": "database",
                        "properties": {"impact": "Limited"},
                    },
                ],
                "relationships": [],
                "signalDefinitions": [],
            },
            "signals": [
                {
                    "id": "request-availability",
                    "name": "Request availability",
                    "group": "request",
                    "measures": "availability",
                }
            ],
            "diff": {
                "changes": [
                    {"id": "change-1", "name": "api", "reason": "Add the API."}
                ]
            },
            "planDocuments": {
                "planMarkdown": "# Plan\n\nUse the api and database.",
                "modelSpecMarkdown": "# Model specification\n\nThe api depends on database.",
            },
        },
    }


class GraderTests(unittest.TestCase):
    def test_C8_metrics_match_a_complete_snapshot(self):
        report = GRADER.grade_run(golden(), snapshot())

        for metric in (
            "item_recall",
            "item_precision",
            "exclusion_accuracy",
            "impact_match",
            "target_match",
        ):
            with self.subTest(metric=metric):
                self.assertEqual(report[metric], 1.0)
        self.assertEqual(report["unmeasured_targets"], [])
        self.assertEqual(report["invariant_violations"], [])

    def test_C8_bad_selections_change_each_metric(self):
        cases = (
            ("item_recall", self._drop_database, 0.5),
            ("item_precision", self._select_only_decoy_and_api, 0.5),
            ("exclusion_accuracy", self._keep_decoy, 0.0),
            ("impact_match", self._change_api_impact, 0.5),
            ("target_match", self._change_target, 0.0),
        )
        for metric, mutate, expected in cases:
            with self.subTest(metric=metric):
                run = snapshot()
                mutate(run)
                self.assertEqual(GRADER.grade_run(golden(), run)[metric], expected)

    def test_C9_reports_each_invariant_failure(self):
        cases = (
            ("dropped_resource:database", self._drop_database),
            ("duplicate_binding:database", self._duplicate_database),
            ("empty_diff", self._empty_diff),
            ("artifacts_disagree:plan", self._remove_database_from_documents),
            ("artifacts_disagree:modelspec", self._remove_database_from_documents),
            ("artifacts_disagree:plan", self._disagree_on_api_plan_impact),
            ("artifacts_disagree:modelspec", self._disagree_on_api_spec_impact),
            ("artifacts_disagree:plan", self._disagree_between_document_impacts),
            (
                "artifacts_disagree:modelspec",
                self._disagree_between_document_impacts,
            ),
        )
        for expected, mutate in cases:
            with self.subTest(expected=expected):
                run = snapshot()
                mutate(run)
                self.assertIn(expected, GRADER.grade_run(golden(), run)["invariant_violations"])

    def test_C9_accepts_agreeing_item_fields_in_one_document_line(self):
        cases = (
            (
                "sentences",
                "The api has Standard impact. The database has Limited impact.",
            ),
            (
                "bullets",
                "| api | Standard |\n| database | Limited |",
            ),
        )
        for label, document in cases:
            with self.subTest(label=label):
                run = snapshot()
                run["compiledPreview"]["planDocuments"] = {
                    "planMarkdown": f"# Plan\n\n{document}",
                    "modelSpecMarkdown": f"# Model specification\n\n{document}",
                }

                self.assertEqual(
                    GRADER.grade_run(golden(), run)["invariant_violations"],
                    [],
                )

    def test_C8_unmeasured_targets_name_the_group_and_metric(self):
        run = snapshot()
        run["compiledPreview"]["signals"] = []
        for entity in run["compiledPreview"]["model"]["entities"]:
            entity["properties"].pop("signalGroups", None)
        report = GRADER.grade_run(golden(), run)
        self.assertEqual(
            report["unmeasured_targets"],
            [{"group": "request", "metric": "availability"}],
        )

    def test_C8_accepts_production_shaped_availability_signals(self):
        run = snapshot()
        run["compiledPreview"]["signals"] = []
        for entity in run["compiledPreview"]["model"]["entities"]:
            entity["properties"].pop("signalGroups", None)
        run["compiledPreview"]["model"]["entities"][0]["properties"]["signalGroups"] = {
            "azureResource": {
                "resourceHealth": {"enabled": "Enabled"},
            }
        }

        report = GRADER.grade_run(golden(), run)

        for metric in (
            "item_recall",
            "item_precision",
            "exclusion_accuracy",
            "impact_match",
            "target_match",
        ):
            with self.subTest(metric=metric):
                self.assertEqual(report[metric], 1.0)
        self.assertEqual(report["unmeasured_targets"], [])

    def test_C11_manifest_hashes_only_pinned_inputs(self):
        scratch = EVAL_DIR / "tests" / ".scratch"
        shutil.rmtree(scratch, ignore_errors=True)
        scratch.mkdir(parents=True)
        self.addCleanup(shutil.rmtree, scratch, True)
        files = {
            key: scratch / f"{key}.txt"
            for key in ("prompt", "skill", "driver", "fixture")
        }
        for index, path in enumerate(files.values(), 1):
            path.write_text(f"content-{index}", encoding="utf-8")

        output = scratch / "manifest.json"
        GRADER.write_manifest(output, **files)
        manifest = json.loads(output.read_text(encoding="utf-8"))

        self.assertEqual(manifest["algorithm"], "sha256")
        self.assertEqual(set(manifest["files"]), set(files))
        self.assertNotIn("/", json.dumps(manifest).replace("sha256", ""))
        for path in files.values():
            with self.subTest(path=path.name):
                self.assertEqual(
                    manifest["files"][path.stem]["sha256"],
                    hashlib.sha256(path.read_bytes()).hexdigest(),
                )

    def test_C12_rejects_malformed_grading_inputs(self):
        invalid_impact_fixture = golden()
        invalid_impact_fixture["include"]["api"]["impact"] = "Bogus"
        invalid_impact_snapshot = snapshot()
        invalid_impact_snapshot["compiledPreview"]["model"]["entities"][0][
            "properties"
        ]["impact"] = "Bogus"
        invalid_target_snapshot = snapshot()
        invalid_target_snapshot["state"]["outcomes"][0]["healthObjective"] = True
        cases = (
            ("golden is not an object", [], snapshot()),
            ("include is not an object", {**golden(), "include": []}, snapshot()),
            ("exclude is not a list", {**golden(), "exclude": "decoy"}, snapshot()),
            ("golden impact is outside the enum", invalid_impact_fixture, snapshot()),
            ("snapshot is not an object", golden(), []),
            ("model is absent", golden(), {"compiledPreview": {}}),
            ("snapshot impact is outside the enum", golden(), invalid_impact_snapshot),
            ("snapshot target is not numeric", golden(), invalid_target_snapshot),
        )
        for label, fixture, run in cases:
            with self.subTest(label=label):
                with self.assertRaises(ValueError):
                    GRADER.grade_run(fixture, run)

    def test_C17_reports_each_selected_resource_group(self):
        api = snapshot()["state"]["selectedResourceIds"][0]
        database = snapshot()["state"]["selectedResourceIds"][1]
        cases = (
            ("request", 1.0, True),
            ("wrong-group", 0.0, False),
        )
        for actual_group, expected_match, expected_belongs in cases:
            with self.subTest(actual_group=actual_group):
                run = snapshot()
                run["state"]["flows"] = [
                    {
                        "id": actual_group,
                        "name": actual_group,
                        "components": [
                            {
                                "resourceBindings": [
                                    {"resourceId": api},
                                    {"resourceId": database},
                                ]
                            }
                        ],
                    }
                ]

                report = GRADER.grade_run(golden(), run)

                self.assertEqual(report["group_match"], expected_match)
                self.assertEqual(
                    report["group_membership"],
                    [
                        {
                            "item": "api",
                            "expected_group": "request",
                            "actual_groups": [actual_group],
                            "belongs": expected_belongs,
                        },
                        {
                            "item": "database",
                            "expected_group": "request",
                            "actual_groups": [actual_group],
                            "belongs": expected_belongs,
                        },
                    ],
                )

    def test_C18_reports_coverage_or_a_gap_for_each_target(self):
        cases = (
            ("production signals", True, True, None),
            ("missing signal", False, True, "no_measuring_signal"),
            ("missing requirement", False, False, "missing_signal_requirement"),
        )
        for label, has_signal, has_requirement, expected_gap in cases:
            with self.subTest(label=label):
                fixture = golden()
                fixture["groups"][0]["targets"].append(
                    {
                        "metric": "latency",
                        "op": "=",
                        "value": 250,
                        "unit": "milliseconds",
                    }
                )
                if has_requirement:
                    fixture["required_signals"].append(
                        {"group": "request", "measures": "latency"}
                    )
                run = snapshot()
                run["compiledPreview"]["signals"] = []
                for entity in run["compiledPreview"]["model"]["entities"]:
                    entity["properties"].pop("signalGroups", None)
                resource_signals = {
                    "resourceHealth": {"enabled": "Enabled"},
                }
                if has_signal:
                    resource_signals["signals"] = [
                        {"id": "request-latency", "measures": "latency"}
                    ]
                run["compiledPreview"]["model"]["entities"][0]["properties"][
                    "signalGroups"
                ] = {
                    "azureResource": resource_signals,
                }

                report = GRADER.grade_run(fixture, run)
                records = {
                    record["metric"]: record
                    for record in report["target_coverage"]
                }

                self.assertEqual(
                    set(records),
                    {"availability", "latency"},
                )
                self.assertTrue(records["availability"]["covered"])
                self.assertEqual(
                    records["latency"]["covered"],
                    expected_gap is None,
                )
                if expected_gap is None:
                    self.assertNotIn("gap", records["latency"])
                else:
                    self.assertEqual(
                        records["latency"]["gap"],
                        {
                            "group": "request",
                            "metric": "latency",
                            "reason": expected_gap,
                        },
                    )

    def test_C19_reports_golden_facts_first_dictated_in_free_text(self):
        run = snapshot()
        run["preTextSnapshot"] = {
            "state": {
                "selectedResourceIds": [],
                "resourceOverrides": {},
                "outcomes": [],
                "flows": [],
            }
        }
        run["state"]["chatHistory"] = [
            {
                "id": "turn-1-user",
                "role": "user",
                "text": (
                    "Use database in request. Set database impact to Limited. "
                    "The request availability target is 99.9 percent."
                ),
                "turnId": "turn-1",
                "revision": 2,
                "timestampUtc": "2026-12-10T00:00:00Z",
            }
        ]

        report = GRADER.grade_run(golden(), run)

        self.assertEqual(
            {
                (fact["kind"], fact["item"], fact.get("value"))
                for fact in report["dictated_facts"]
            },
            {
                ("resource_group", "database", "request"),
                ("impact", "database", "Limited"),
                ("target", "request", "99.9 percent"),
            },
        )
        self.assertTrue(
            all(fact["turn_id"] == "turn-1" for fact in report["dictated_facts"])
        )

    def test_C19_reads_top_level_persona_chat_history(self):
        cases = (
            ("first mention", False, [
                {
                    "kind": "impact",
                    "item": "database",
                    "value": "Limited",
                    "turn_id": "turn-1",
                }
            ]),
            ("known before free text", True, []),
        )
        for label, known_before, expected in cases:
            with self.subTest(label=label):
                run = snapshot()
                run["preTextSnapshot"] = {
                    "state": {
                        "selectedResourceIds": [],
                        "availableResources": [
                            {"id": "resource-database", "name": "database"}
                        ],
                        "resourceOverrides": (
                            {
                                "resource-database": {
                                    "impact": "Limited",
                                }
                            }
                            if known_before
                            else {}
                        ),
                        "outcomes": [],
                        "flows": [],
                    }
                }
                run["chatHistory"] = [
                    {
                        "id": "turn-1-user",
                        "role": "user",
                        "text": "Set database impact to Limited.",
                        "turnId": "turn-1",
                        "revision": 1,
                        "timestampUtc": "2026-12-10T00:00:00Z",
                    }
                ]

                report = GRADER.grade_run(golden(), run)

                self.assertEqual(report["dictated_facts"], expected)

    @staticmethod
    def _drop_database(run):
        run["state"]["selectedResourceIds"] = [
            value for value in run["state"]["selectedResourceIds"]
            if not value.endswith("database")
        ]

    @staticmethod
    def _select_only_decoy_and_api(run):
        run["state"]["selectedResourceIds"] = [
            "/subscriptions/example/resourceGroups/rg/providers/Microsoft.Web/sites/api",
            "/subscriptions/example/resourceGroups/rg/providers/Microsoft.Cache/Redis/decoy",
        ]

    @staticmethod
    def _keep_decoy(run):
        run["state"]["selectedResourceIds"].append(
            "/subscriptions/example/resourceGroups/rg/providers/Microsoft.Cache/Redis/decoy"
        )

    @staticmethod
    def _change_api_impact(run):
        run["state"]["resourceOverrides"]["resource-api"]["impact"] = "Limited"
        run["compiledPreview"]["model"]["entities"][0]["properties"]["impact"] = "Limited"

    @staticmethod
    def _change_target(run):
        run["state"]["outcomes"][0]["healthObjective"] = 99.5

    @staticmethod
    def _duplicate_database(run):
        database = (
            "/subscriptions/example/resourceGroups/rg/providers/"
            "Microsoft.Sql/servers/sql/databases/database"
        )
        run["state"]["flows"] = [
            {
                "components": [
                    {"resourceBindings": [{"resourceId": database}]},
                    {"resourceBindings": [{"resourceId": database}]},
                ]
            }
        ]

    @staticmethod
    def _empty_diff(run):
        run["compiledPreview"]["diff"]["changes"] = []

    @staticmethod
    def _remove_database_from_documents(run):
        run["compiledPreview"]["planDocuments"]["planMarkdown"] = "# Plan\n\nUse the api."
        run["compiledPreview"]["planDocuments"]["modelSpecMarkdown"] = "# Spec\n\nThe api is Standard."

    @staticmethod
    def _disagree_on_api_plan_impact(run):
        run["compiledPreview"]["model"]["entities"][0]["properties"]["impact"] = "Limited"
        run["compiledPreview"]["planDocuments"]["planMarkdown"] = (
            "# Plan\n\nThe api has Standard impact. The database has Limited impact."
        )
        run["compiledPreview"]["planDocuments"]["modelSpecMarkdown"] = (
            "# Spec\n\nThe api has Limited impact. The database has Limited impact."
        )

    @staticmethod
    def _disagree_on_api_spec_impact(run):
        run["compiledPreview"]["model"]["entities"][0]["properties"]["impact"] = "Limited"
        run["compiledPreview"]["planDocuments"]["planMarkdown"] = (
            "# Plan\n\nThe api has Limited impact. The database has Limited impact."
        )
        run["compiledPreview"]["planDocuments"]["modelSpecMarkdown"] = (
            "# Spec\n\nThe api has Standard impact. The database has Limited impact."
        )

    @staticmethod
    def _disagree_between_document_impacts(run):
        run["compiledPreview"]["model"]["entities"][0]["properties"].pop("impact")
        run["compiledPreview"]["planDocuments"]["planMarkdown"] = (
            "# Plan\n\nThe api has Standard impact.\nThe database has Limited impact."
        )
        run["compiledPreview"]["planDocuments"]["modelSpecMarkdown"] = (
            "# Spec\n\nThe api has Limited impact.\nThe database has Limited impact."
        )


class DriverContractTests(unittest.TestCase):
    def test_C1_driver_has_clean_syntax_and_relative_playwright(self):
        checked = subprocess.run(
            ["node", "--check", str(DRIVER_PATH)],
            capture_output=True,
            text=True,
            cwd=REPO_ROOT,
        )
        self.assertEqual(checked.returncode, 0, checked.stderr)
        source = DRIVER_PATH.read_text(encoding="utf-8")
        self.assertIn('new URL("../frontend/package.json", import.meta.url)', source)
        slash = chr(47)
        forbidden_paths = (
            f"{slash}Users{slash}",
            f"{slash}home{slash}",
            f"{slash}tmp{slash}",
            f"{slash}var{slash}tmp{slash}",
        )
        for forbidden in forbidden_paths:
            with self.subTest(forbidden=forbidden):
                self.assertNotIn(forbidden, source)

    def test_C2_to_C7_driver_keeps_live_page_and_archives_actions(self):
        source = DRIVER_PATH.read_text(encoding="utf-8")
        cases = (
            ("C2", "createServer"),
            ("C2", "newContext"),
            ("C3", "page.goto(BASE_URL"),
            ("C4", "getByRole"),
            ("C4", "noOpClicks"),
            ("C5", "turnLatenciesMs"),
            ("C5", "turn-NNN"),
            ("C6", "pre_text_snapshot.json"),
            ("C6", "plan.md"),
            ("C6", "modelspec.md"),
            ("C7", 'aria-label="Health model graph"'),
            ("C7", "graph.screenshot"),
        )
        for criterion, fragment in cases:
            with self.subTest(criterion=criterion, fragment=fragment):
                self.assertIn(fragment, source)

    def test_C2_to_C7_C20_driver_preserves_one_mock_browser_page(self):
        scratch = EVAL_DIR / "tests" / ".driver-scratch"
        shutil.rmtree(scratch, ignore_errors=True)
        scratch.mkdir(parents=True)
        self.addCleanup(shutil.rmtree, scratch, True)
        server = ThreadingHTTPServer(("127.0.0.1", 0), MockBuilderHandler)
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)
        environment = {
            **os.environ,
            "DECGENUI_EVAL_HOME": str(scratch),
            "DECGENUI_EVAL_URL": (
                f"http://127.0.0.1:{server.server_port}/#a2ui-builder"
            ),
        }
        slot = "mock-slot"
        stopped = False

        def run_driver(*arguments):
            return subprocess.run(
                ["node", str(DRIVER_PATH), *arguments],
                capture_output=True,
                text=True,
                cwd=REPO_ROOT,
                env=environment,
                timeout=90,
            )

        def stop_slot():
            if not stopped:
                run_driver("stop", slot)

        self.addCleanup(stop_slot)
        started = run_driver("start", slot, "mock-workload")
        self.assertEqual(started.returncode, 0, started.stderr)
        metadata = json.loads(
            (scratch / "slots" / slot / "worker.json").read_text(encoding="utf-8")
        )
        self.assertNotIn("runDir", metadata)
        self.assertNotIn(str(Path.home()), json.dumps(metadata))

        actions = [
            {
                "op": "clickOption",
                "group": "Resource role",
                "label": "Primary",
                "checked": True,
            },
            {"op": "fillText", "label": "Reason", "value": "Keep this draft."},
            {"op": "fillText", "label": "Reason", "value": "Refine this draft."},
        ]
        acted = run_driver("act", slot, json.dumps(actions))
        self.assertEqual(acted.returncode, 0, acted.stderr)
        action_report = json.loads(acted.stdout)
        self.assertEqual(
            action_report["actionResults"][0],
            {
                "op": "clickOption",
                "group": "Resource role",
                "label": "Primary",
                "before": False,
                "after": True,
                "effective": True,
            },
        )

        inspected = run_driver("inspect", slot)
        self.assertEqual(inspected.returncode, 0, inspected.stderr)
        page = json.loads(inspected.stdout)["page"]
        self.assertEqual(page["url"], environment["DECGENUI_EVAL_URL"])
        self.assertEqual(page["focus"], {
            "tag": "INPUT",
            "id": "reason",
            "label": None,
            "value": "Refine this draft.",
        })
        self.assertTrue(page["choices"][0]["checked"])

        run_dir = next((scratch / "runs" / slot).glob("*"))
        first_turn = json.loads(
            (run_dir / "turns" / "turn-001.json").read_text(encoding="utf-8")
        )
        self.assertEqual(first_turn["actions"], actions)
        self.assertEqual(first_turn["result"]["actionResults"], action_report["actionResults"])
        self.assertEqual(first_turn["turn"], 1)
        self.assertIsInstance(first_turn["latencyMs"], int)
        self.assertEqual(
            first_turn["telemetry"]["turnLatenciesMs"],
            [first_turn["latencyMs"]],
        )
        self.assertEqual(first_turn["telemetry"]["errors"], [])
        self.assertEqual(first_turn["telemetry"]["structuredInputs"], 1)
        self.assertEqual(first_turn["telemetry"]["freeTextEvents"], 2)
        self.assertEqual(
            first_turn["telemetry"]["freeTextChars"],
            len("Keep this draft.") + len("Refine this draft."),
        )
        self.assertEqual(first_turn["telemetry"]["effectiveClicks"], 1)
        self.assertEqual(first_turn["telemetry"]["noOpClicks"], 0)

        pre_text = json.loads(
            (run_dir / "pre_text_snapshot.json").read_text(encoding="utf-8")
        )
        self.assertTrue(pre_text["choices"][0]["checked"])
        self.assertEqual(pre_text["planMarkdown"], "Complete plan.")
        self.assertEqual(
            pre_text["modelSpecMarkdown"],
            "Complete model specification.",
        )

        no_op = run_driver(
            "act",
            slot,
            json.dumps([{
                "op": "clickOption",
                "group": "Resource role",
                "label": "Primary",
                "checked": True,
            }]),
        )
        self.assertEqual(no_op.returncode, 0, no_op.stderr)
        no_op_report = json.loads(no_op.stdout)
        self.assertEqual(
            no_op_report["actionResults"][0],
            {
                "op": "clickOption",
                "group": "Resource role",
                "label": "Primary",
                "before": True,
                "after": True,
                "effective": False,
            },
        )
        self.assertEqual(no_op_report["telemetry"]["noOpClicks"], 1)
        second_turn = json.loads(
            (run_dir / "turns" / "turn-002.json").read_text(encoding="utf-8")
        )
        self.assertEqual(second_turn["turn"], 2)
        self.assertEqual(
            second_turn["telemetry"]["turnLatenciesMs"],
            [first_turn["latencyMs"], second_turn["latencyMs"]],
        )
        self.assertEqual(
            second_turn["result"]["actionResults"],
            no_op_report["actionResults"],
        )
        self.assertEqual(second_turn["telemetry"]["noOpClicks"], 1)

        screenshot = scratch / "model.png"
        captured = run_driver("screenshot", slot, str(screenshot))
        self.assertEqual(captured.returncode, 0, captured.stderr)
        self.assertEqual(self._png_size(screenshot), (640, 360))

        output = scratch / "exported"
        exported = run_driver("export", slot, str(output))
        self.assertEqual(exported.returncode, 0, exported.stderr)
        export_report = json.loads(exported.stdout)
        self.assertIn("pre_text_snapshot.json", export_report["files"])
        self.assertEqual((output / "plan.md").read_text(encoding="utf-8"), "Complete plan.")
        self.assertEqual(
            (output / "modelspec.md").read_text(encoding="utf-8"),
            "Complete model specification.",
        )
        self.assertEqual(
            json.loads((output / "pre_text_snapshot.json").read_text(encoding="utf-8")),
            pre_text,
        )
        self.assertTrue((output / "turns" / "turn-001.json").is_file())
        self.assertTrue((output / "turns" / "turn-002.json").is_file())

        friction_paths = sorted((output / "friction").glob("*.json"))
        self.assertEqual(len(friction_paths), 2)
        friction = [
            json.loads(path.read_text(encoding="utf-8"))
            for path in friction_paths
        ]
        self.assertEqual([record["turn"] for record in friction], [1, 1])
        self.assertEqual([record["widget"] for record in friction], ["Reason", "Reason"])
        self.assertEqual(
            [record["typed_chars"] for record in friction],
            [len("Keep this draft."), len("Refine this draft.")],
        )
        self.assertEqual(
            [record["wanted"] for record in friction],
            ["Keep this draft.", "Refine this draft."],
        )

        failed_actions = [
            {
                "op": "clickOption",
                "group": "Missing role",
                "label": "Missing option",
            }
        ]
        failed = run_driver("act", slot, json.dumps(failed_actions))
        self.assertNotEqual(failed.returncode, 0)
        failed_turn = json.loads(
            (run_dir / "turns" / "turn-003.json").read_text(encoding="utf-8")
        )
        self.assertEqual(failed_turn["actions"], failed_actions)
        self.assertNotIn("result", failed_turn)
        self.assertIn("resolved to 0 visible elements", failed_turn["error"])
        self.assertEqual(
            [error["kind"] for error in failed_turn["telemetry"]["errors"]],
            ["action"],
        )
        self.assertEqual(
            failed_turn["telemetry"]["turnLatenciesMs"][-1],
            failed_turn["latencyMs"],
        )

        stopped_result = run_driver("stop", slot)
        self.assertEqual(stopped_result.returncode, 0, stopped_result.stderr)
        stopped = True

    @staticmethod
    def _png_size(path):
        with Path(path).open("rb") as stream:
            header = stream.read(24)
        return struct.unpack(">II", header[16:24])


class FixtureAndScreenshotTests(unittest.TestCase):
    def test_C10_every_golden_partitions_its_starter_resources(self):
        starter = json.loads(
            (REPO_ROOT / "src/decgenui-lab/shared/a2ui/starter-workloads.json").read_text(
                encoding="utf-8"
            )
        )
        workloads = {item["id"]: item for item in starter["workloads"]}
        fixture_paths = sorted((EVAL_DIR / "golden").glob("*.json"))
        self.assertEqual(len(fixture_paths), 10)

        for path in fixture_paths:
            with self.subTest(fixture=path.name):
                fixture = json.loads(path.read_text(encoding="utf-8"))
                workload = workloads[fixture["workload_id"]]
                names = {resource.rsplit("/", 1)[-1] for resource in workload["resourceIds"]}
                included = set(fixture["include"])
                excluded = set(fixture["exclude"])
                grouped = {
                    member
                    for group in fixture["groups"]
                    for member in group["members"]
                }
                self.assertEqual(fixture["fixture_id"], path.stem)
                self.assertEqual(fixture["slot"], path.stem)
                self.assertEqual(included | excluded, names)
                self.assertFalse(included & excluded)
                self.assertEqual(grouped, included)
                for item, rules in fixture["include"].items():
                    with self.subTest(item=item):
                        group = next(
                            group
                            for group in fixture["groups"]
                            if group["id"] == rules["group"]
                        )
                        self.assertIn(item, group["members"])
                serialized = json.dumps(fixture)
                slash = chr(47)
                for forbidden in (
                    f"{slash}Users{slash}",
                    f"{slash}tmp{slash}",
                    "@",
                    "Contoso",
                ):
                    self.assertNotIn(forbidden, serialized)

    def test_C13_screenshots_are_model_only(self):
        screenshots = sorted(
            (REPO_ROOT / "docs/decgenui-lab-evals/screenshots").glob("*.png")
        )
        self.assertEqual(len(screenshots), 10)
        scratch = EVAL_DIR / "tests" / ".scratch"
        shutil.rmtree(scratch, ignore_errors=True)
        scratch.mkdir(parents=True)
        self.addCleanup(shutil.rmtree, scratch, True)
        chat = bytes((17, 20, 22)) * 400
        background = bytes((12, 14, 15))
        for path in screenshots:
            with self.subTest(path=path.name):
                width, height = self._png_size(path)
                self.assertEqual(width, 1122)
                self.assertGreaterEqual(height, 1000)
                self.assertLess(height, 1800)
                self.assertEqual(CROPPER.locate_model_crop(path), height)
                source = scratch / path.name
                image = CROPPER.read_png(path)
                CROPPER._write_png(
                    source,
                    1600,
                    tuple(
                        row + background * 18 + chat + background * 60
                        for row in image.rows
                    ),
                )
                self.assertEqual(
                    CROPPER.crop_model_screenshot(source),
                    {"width": width, "height": height},
                )
                self.assertEqual(CROPPER.read_png(source).rows, image.rows)

    def test_C14_two_model_crops_keep_the_full_graph_frame(self):
        screenshots = sorted(
            (REPO_ROOT / "docs/decgenui-lab-evals/screenshots").glob("*.png")
        )
        for path in (screenshots[0], screenshots[-1]):
            with self.subTest(path=path.name):
                _, height = self._png_size(path)
                pixels = CROPPER.read_png(path)
                self.assertEqual(len(pixels.rows), height)
                self.assertTrue(CROPPER.has_graph_content(pixels))

    def test_C15_readme_documents_every_eval_boundary(self):
        readme = (EVAL_DIR / "README.md").read_text(encoding="utf-8")
        self.assertIn("the Python standard library", readme)
        for required in (
            ".NET",
            "start",
            "act",
            "inspect",
            "screenshot",
            "export",
            "stop",
            "grader.py",
            "export_journeys.py",
            "export_appinsights.py",
            "friction",
        ):
            with self.subTest(required=required):
                self.assertIn(required, readme)

    def test_C16_owned_eval_text_has_no_personal_or_temporary_paths(self):
        email_pattern = (
            r"(?<![A-Za-z0-9._%+-])"
            r"[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}"
        )
        secret_pattern = (
            r"(?<![A-Za-z0-9])"
            r"(AKIA[A-Z0-9]{16}|ghp_[A-Za-z0-9]{20,}|"
            r"github_pat_[A-Za-z0-9_]{20,}|sk-[A-Za-z0-9]{20,})"
        )
        owned_text = [
            EVAL_DIR / "driver.mjs",
            EVAL_DIR / "grader.py",
            EVAL_DIR / "crop_model_screenshots.py",
            EVAL_DIR / "README.md",
            EVAL_DIR / "tests" / "test_grader.py",
            *sorted((EVAL_DIR / "golden").glob("*.json")),
        ]
        for path in owned_text:
            text = path.read_text(encoding="utf-8")
            slash = chr(47)
            forbidden_paths = (
                f"{slash}Users{slash}",
                f"{slash}home{slash}",
                f"{slash}tmp{slash}",
                f"{slash}var{slash}tmp{slash}",
            )
            for forbidden in forbidden_paths:
                with self.subTest(path=path.name, forbidden=forbidden):
                    self.assertNotIn(forbidden, text)
            with self.subTest(path=path.name, leak="email"):
                self.assertNotRegex(text, email_pattern)
            with self.subTest(path=path.name, leak="secret"):
                self.assertNotRegex(text, secret_pattern)
        screenshots = sorted(
            (REPO_ROOT / "docs/decgenui-lab-evals/screenshots").glob("*.png")
        )
        for path in screenshots:
            with self.subTest(path=path.name):
                self.assertEqual(
                    self._png_chunk_types(path),
                    {b"IHDR", b"IDAT", b"IEND"},
                )

    @staticmethod
    def _png_chunk_types(path):
        data = path.read_bytes()
        chunk_types = set()
        offset = 8
        while offset + 12 <= len(data):
            length = struct.unpack(">I", data[offset : offset + 4])[0]
            chunk_types.add(data[offset + 4 : offset + 8])
            offset += length + 12
        return chunk_types

    @staticmethod
    def _png_size(path):
        with path.open("rb") as stream:
            header = stream.read(24)
        if header[:8] != b"\x89PNG\r\n\x1a\n":
            raise AssertionError(f"{path} is not a PNG.")
        return struct.unpack(">II", header[16:24])

class MockBuilderHandler(BaseHTTPRequestHandler):
    HTML = b"""<!doctype html>
<html>
  <body>
    <section data-testid="a2ui-builder">
      <label for="workload">Workload</label>
      <select id="workload"><option value="mock-workload">Mock workload</option></select>
      <button id="start" type="button">Start</button>
      <span data-testid="a2ui-revision">rev 1</span>
      <span data-testid="a2ui-sync">synced</span>
      <section aria-label="Workplace">
        <div role="group" aria-label="Resource role">
          <button id="primary" role="checkbox" aria-checked="false">Primary</button>
        </div>
        <label for="reason">Reason</label>
        <input id="reason" />
        <button id="apply" type="button">Apply answers</button>
        <div role="group" aria-label="Health model graph"
             style="display:block;width:640px;height:360px;background:#141414"></div>
        <div data-testid="a2ui-plan-md"><pre>Complete plan.</pre></div>
        <div data-testid="a2ui-modelspec-md"><pre>Complete model specification.</pre></div>
      </section>
    </section>
    <script>
      const primary = document.querySelector("#primary");
      primary.addEventListener("click", () => {
        const current = primary.getAttribute("aria-checked") === "true";
        primary.setAttribute("aria-checked", String(!current));
      });
    </script>
  </body>
</html>"""

    def do_GET(self):
        self.send_response(200)
        self.send_header("Content-Type", "text/html; charset=utf-8")
        self.send_header("Content-Length", str(len(self.HTML)))
        self.end_headers()
        self.wfile.write(self.HTML)

    def log_message(self, format, *args):
        return


if __name__ == "__main__":
    unittest.main()
