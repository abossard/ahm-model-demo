from __future__ import annotations

import importlib.util
import sys
import unittest
from datetime import datetime, timezone
from pathlib import Path


MODULE_PATH = Path(__file__).resolve().parents[1] / "export_appinsights.py"
SPEC = importlib.util.spec_from_file_location("export_appinsights", MODULE_PATH)
if SPEC is None or SPEC.loader is None:
    raise RuntimeError("Could not load export_appinsights.py")
export_appinsights = importlib.util.module_from_spec(SPEC)
sys.modules[SPEC.name] = export_appinsights
SPEC.loader.exec_module(export_appinsights)


class ExportAppInsightsTests(unittest.TestCase):
    def test_parse_kql_response_shapes(self):
        cases = [
            (
                "app-insights",
                {
                    "tables": [
                        {
                            "columns": [
                                {"name": "Timestamp", "type": "datetime"},
                                {"name": "Source", "type": "string"},
                                {"name": "ResultCode", "type": "string"},
                            ],
                            "rows": [["2026-12-10T00:00:00Z", "requests", "200"]],
                        }
                    ]
                },
                {
                    "Timestamp": "2026-12-10T00:00:00Z",
                    "Source": "requests",
                    "ResultCode": "200",
                },
            ),
            (
                "workspace",
                [
                    {
                        "Timestamp": "2026-12-10T00:01:00Z",
                        "Source": "dependencies",
                        "DurationMs": 42,
                    }
                ],
                {
                    "Timestamp": "2026-12-10T00:01:00Z",
                    "Source": "dependencies",
                    "DurationMs": 42,
                },
            ),
            ("empty", [], None),
        ]
        for name, payload, expected in cases:
            with self.subTest(name=name):
                rows = export_appinsights.parse_kql_response(payload)
                if expected is None:
                    self.assertEqual([], rows)
                else:
                    self.assertEqual(expected, rows[0])

    def test_build_events_query(self):
        cases = [
            (
                "app-insights",
                export_appinsights.build_events_query(
                    "app_insights", 48, "session'one", 25
                ),
                "requests",
                "customDimensions",
            ),
            (
                "workspace",
                export_appinsights.build_events_query(
                    "workspace", 6, "session-42", 100
                ),
                "AppRequests",
                "Properties",
            ),
        ]
        for name, query, request_table, property_table in cases:
            with self.subTest(name=name):
                self.assertIn(request_table, query)
                self.assertIn(property_table, query)
                self.assertIn("MatchText has_any (Wanted)", query)
                self.assertIn("project-away MatchText", query)
                self.assertIn("order by Timestamp asc", query)
                self.assertIn("| take ", query)
                if name == "app-insights":
                    self.assertIn("Session == 'session''one'", query)
                    self.assertIn("take 25", query)
                else:
                    self.assertIn("Session == 'session-42'", query)
                    self.assertIn("take 100", query)

    def test_group_sessions(self):
        records = [
            {
                "Timestamp": "2026-12-10T00:00:01Z",
                "Source": "requests",
                "Session": "session-a",
                "OperationId": "operation-1",
                "DurationMs": 100,
                "ResultCode": "200",
            },
            {
                "Timestamp": "2026-12-10T00:00:02Z",
                "Source": "dependencies",
                "Session": "session-a",
                "OperationId": "operation-1",
                "DurationMs": 300,
            },
            {
                "Timestamp": "2026-12-10T00:00:03Z",
                "Source": "traces",
                "Session": "session-a",
                "OperationId": "operation-1",
                "Message": "turn finished",
                "Properties": '{"session_id":"session-a"}',
            },
            {
                "Timestamp": "2026-12-10T00:01:00Z",
                "Source": "requests",
                "Session": "session-a",
                "OperationId": "operation-2",
                "DurationMs": 500,
                "ResultCode": "201",
            },
            {
                "Timestamp": "2026-12-10T00:02:00Z",
                "Source": "traces",
                "Session": "",
                "OperationId": "operation-3",
                "Message": "fallback",
            },
        ]
        cases = [
            ("first-session", 0, "session-a", 2, 200.0, 290.0),
            ("fallback-session", 1, "operation:operation-3", 1, None, None),
        ]
        for name, session_index, session_id, turn_count, p50, p95 in cases:
            with self.subTest(name=name):
                grouped = export_appinsights.group_sessions(records)
                session = grouped[session_index]
                self.assertEqual(session_id, session["session_id"])
                self.assertEqual(turn_count, len(session["turns"]))
                if name == "first-session":
                    self.assertEqual(p50, session["turns"][0]["p50_ms"])
                    self.assertEqual(p95, session["turns"][0]["p95_ms"])
                    self.assertEqual(
                        ["turn finished"], session["turns"][0]["messages"]
                    )

    def test_markdown_formatting(self):
        report = export_appinsights.build_report(
            backend="workspace",
            hours=48,
            session_filter=False,
            limit=25,
            schemas={source: [] for source in export_appinsights.SOURCE_NAMES},
            inventory=[],
            metrics=[],
            statuses=[],
            events=[],
            generated_at=datetime(2026, 12, 10, 7, 0, tzinfo=timezone.utc),
        )
        cases = [
            ("title", "# DecGenUI Application Insights report"),
            ("scope", "## Query scope"),
            ("status", "No matching HTTP request status was available."),
            ("timeline", "No matching session or operation timeline was available."),
            ("boundary", "## Evidence boundary"),
            ("archive", "The session and eval turn archive owns full conversation text"),
        ]
        markdown = export_appinsights.format_markdown(report)
        for name, expected in cases:
            with self.subTest(name=name):
                self.assertIn(expected, markdown)
        self.assertEqual(
            r"a\|b<br>c",
            export_appinsights.markdown_cell("a|b\nc"),
        )

    def test_redaction(self):
        subscription = "aaaaaaaa-0000-0000-0000-aaaaaaaaaaaa"
        tenant = "bbbbbbbb-0000-0000-0000-bbbbbbbbbbbb"
        context = export_appinsights.RedactionContext(
            (
                (subscription, "[subscription-id]"),
                (tenant, "[tenant-id]"),
                ("private-resource-group", "[resource-group]"),
                ("privatefoundry", "[foundry-account]"),
            )
        )
        cases = [
            (
                "environment values",
                f"{subscription} {tenant} private-resource-group",
                ("[subscription-id]", "[tenant-id]", "[resource-group]"),
                (subscription, tenant, "private-resource-group"),
            ),
            (
                "personal home",
                "/Users/example/private/file.json",
                ("[home-path]",),
                ("/Users/example",),
            ),
            (
                "tilde home",
                "~/.copilot/session-state/private/events.jsonl",
                ("[home-path]",),
                ("~/.copilot",),
            ),
            (
                "foundry services host",
                "https://privatefoundry.services.ai.azure.com/api/projects/demo",
                ("[foundry-account].services.ai.azure.com",),
                ("privatefoundry",),
            ),
            (
                "unknown guid",
                "cccccccc-0000-0000-0000-cccccccccccc",
                ("guid-",),
                ("cccccccc-0000-0000-0000-cccccccccccc",),
            ),
        ]
        for name, raw, required, forbidden in cases:
            with self.subTest(name=name):
                output = export_appinsights.redact_text(raw, context)
                for value in required:
                    self.assertIn(value, output)
                for value in forbidden:
                    self.assertNotIn(value, output)

    def test_report_sanitization_hashes_identifiers(self):
        context = export_appinsights.RedactionContext()
        report = {
            "sessions": [{"session_id": "browser-session", "operation_id": "turn-1"}],
            "messages": [
                {
                    "session_id": "browser-session",
                    "message": "https://account.services.ai.azure.com/api",
                }
            ],
        }
        sanitized = export_appinsights.sanitize_report(report, context)
        self.assertNotIn("browser-session", str(sanitized))
        self.assertNotIn("turn-1", str(sanitized))
        self.assertNotIn("account.services.ai.azure.com", str(sanitized))
        self.assertIn("id-", str(sanitized))
        self.assertIn("[foundry-account]", str(sanitized))


if __name__ == "__main__":
    unittest.main()
