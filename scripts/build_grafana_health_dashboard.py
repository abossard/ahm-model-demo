#!/usr/bin/env python3
import argparse
import json
import re
from dataclasses import dataclass, replace
from pathlib import Path
from typing import Iterable


ROOT = Path(__file__).resolve().parents[1]
DASHBOARD_PATH = ROOT / "infra" / "dashboards" / "core-health-model.grafana.json"
AUDIT_ROW_COUNT = 39
DATASOURCE_TYPE = "grafana-azure-monitor-datasource"
DATASOURCE_UID = "${am_ds}"
APP_ROOT = "@model-name@"
NODE_TARGET = "Nodes"
EDGE_TARGET = "Edges"

TOKEN_PATTERN = re.compile(r"__([A-Z][A-Z0-9_]*)__")
TOKENS = {
    "SUBSCRIPTION_ID": "__SUBSCRIPTION_ID__",
    "RESOURCE_GROUP": "__RESOURCE_GROUP__",
    "WORKSPACE_RESOURCE_ID": "__WORKSPACE_RESOURCE_ID__",
    "APP_ROLE_NAME": "__APP_ROLE_NAME__",
    "WEB_APP_NAME": "__WEB_APP_NAME__",
    "MCP_APP_NAME": "__MCP_APP_NAME__",
    "STORAGE_ACCOUNT_NAME": "__STORAGE_ACCOUNT_NAME__",
    "FOUNDRY_ACCOUNT_NAME": "__FOUNDRY_ACCOUNT_NAME__",
    "FOUNDRY_PROJECT_NAME": "__FOUNDRY_PROJECT_NAME__",
    "HEALTH_MODEL_NAME": "__HEALTH_MODEL_NAME__",
    "HOME_AVAILABILITY_TEST_NAME": "__HOME_AVAILABILITY_TEST_NAME__",
    "MCP_AVAILABILITY_TEST_NAME": "__MCP_AVAILABILITY_TEST_NAME__",
}
RESOURCE_PREFIX = (
    f"/subscriptions/{TOKENS['SUBSCRIPTION_ID']}/resourceGroups/{TOKENS['RESOURCE_GROUP']}/providers/"
)
RESOURCE_IDS = {
    "WEB_CONTAINER_APP_RESOURCE_ID": f"{RESOURCE_PREFIX}Microsoft.App/containerApps/{TOKENS['WEB_APP_NAME']}",
    "MCP_CONTAINER_APP_RESOURCE_ID": f"{RESOURCE_PREFIX}Microsoft.App/containerApps/{TOKENS['MCP_APP_NAME']}",
    "FOUNDRY_ACCOUNT_RESOURCE_ID": (
        f"{RESOURCE_PREFIX}Microsoft.CognitiveServices/accounts/{TOKENS['FOUNDRY_ACCOUNT_NAME']}"
    ),
    "FOUNDRY_PROJECT_RESOURCE_ID": (
        f"{RESOURCE_PREFIX}Microsoft.CognitiveServices/accounts/{TOKENS['FOUNDRY_ACCOUNT_NAME']}/projects/"
        f"{TOKENS['FOUNDRY_PROJECT_NAME']}"
    ),
    "SESSIONS_STORAGE_RESOURCE_ID": (
        f"{RESOURCE_PREFIX}Microsoft.Storage/storageAccounts/{TOKENS['STORAGE_ACCOUNT_NAME']}"
    ),
    "HEALTH_MODEL_RESOURCE_ID": (
        f"{RESOURCE_PREFIX}Microsoft.CloudHealth/healthmodels/{TOKENS['HEALTH_MODEL_NAME']}"
    ),
}

STATE_RANK = {"Unknown": 0, "Healthy": 1, "Degraded": 2, "Unhealthy": 3}
STATE_COLORS = {
    "Unknown": "#8E8E8E",
    "Healthy": "#73BF69",
    "Degraded": "#FF9830",
    "Unhealthy": "#F2495C",
}
IMPACT_COLORS = {"Standard": "#5794F2", "Limited": "#FF9830", "Suppressed": "#8E8E8E"}

NODE_COLUMNS = (
    "id",
    "title",
    "subtitle",
    "mainstat",
    "secondarystat",
    "arc__healthy",
    "arc__degraded",
    "arc__unhealthy",
    "arc__unknown",
    "color",
    "nodeRadius",
    "highlighted",
    "detail__state",
    "detail__impact",
    "detail__resourceId",
    "detail__source",
)
EDGE_COLUMNS = (
    "id",
    "source",
    "target",
    "mainstat",
    "secondarystat",
    "color",
    "thickness",
    "highlighted",
    "strokeDasharray",
    "detail__impact",
    "detail__resourceId",
)


@dataclass(frozen=True)
class Rule:
    operator: str
    threshold: float


@dataclass(frozen=True)
class Signal:
    name: str
    display_name: str
    signal_kind: str
    time_grain: str
    data_unit: str
    query: str | None = None
    metric_name: str | None = None
    metric_namespace: str | None = None
    aggregation_type: str | None = None
    degraded: Rule | None = None
    unhealthy: Rule | None = None
    no_data: str = "unknown"


@dataclass(frozen=True)
class SignalBinding:
    entity: str
    signal: Signal
    resource_variable: str | None = None
    route: str = "model"


@dataclass(frozen=True)
class Entity:
    name: str
    display_name: str
    layer: str
    impact: str
    x: int
    y: int
    resource_variable: str | None = None
    detail_resource_variable: str | None = None
    signals: tuple[SignalBinding, ...] = ()


@dataclass(frozen=True)
class Relationship:
    name: str
    parent: str
    child: str
    display_name: str


@dataclass(frozen=True)
class AuditRow:
    entity: str
    signal: str
    source: str
    resource: str
    grain: str
    bindings: int
    degraded: str
    unhealthy: str
    route: str


@dataclass(frozen=True)
class HealthModel:
    entities: tuple[Entity, ...]
    relationships: tuple[Relationship, ...]

    @property
    def by_name(self) -> dict[str, Entity]:
        return {entity.name: entity for entity in self.entities}

    @property
    def bindings(self) -> tuple[SignalBinding, ...]:
        return tuple(binding for entity in self.entities for binding in entity.signals)


def _rule(operator: str, threshold: float) -> Rule:
    return Rule(operator, threshold)


def _metric(
    name: str,
    display_name: str,
    metric_name: str,
    metric_namespace: str,
    aggregation_type: str,
    time_grain: str,
    data_unit: str,
    degraded: Rule | None,
    unhealthy: Rule | None,
) -> Signal:
    return Signal(
        name=name,
        display_name=display_name,
        signal_kind="AzureResourceMetric",
        time_grain=time_grain,
        data_unit=data_unit,
        metric_name=metric_name,
        metric_namespace=metric_namespace,
        aggregation_type=aggregation_type,
        degraded=degraded,
        unhealthy=unhealthy,
    )


def _query(
    name: str,
    display_name: str,
    query: str,
    time_grain: str,
    data_unit: str,
    degraded: Rule | None,
    unhealthy: Rule | None,
) -> Signal:
    no_data = "unknown" if "percentile(" in query or "not(isnan(" in query else "healthy"
    return Signal(
        name=name,
        display_name=display_name,
        signal_kind="LogAnalyticsQuery",
        time_grain=time_grain,
        data_unit=data_unit,
        query=query,
        degraded=degraded,
        unhealthy=unhealthy,
        no_data=no_data,
    )


WEB_CPU = _metric(
    "cpu-percentage",
    "CPU percentage",
    "CpuPercentage",
    "Microsoft.App/containerApps",
    "Average",
    "5m",
    "Percent",
    _rule("GreaterThan", 80),
    _rule("GreaterThan", 95),
)
WEB_MEMORY = _metric(
    "memory-percentage",
    "Memory percentage",
    "MemoryPercentage",
    "Microsoft.App/containerApps",
    "Average",
    "5m",
    "Percent",
    _rule("GreaterThan", 80),
    _rule("GreaterThan", 95),
)
WEB_RESPONSE = _metric(
    "response-time",
    "HTTP response time",
    "ResponseTime",
    "Microsoft.App/containerApps",
    "Average",
    "5m",
    "MilliSeconds",
    _rule("GreaterThan", 3000),
    _rule("GreaterThan", 5000),
)
WEB_RESTART = _metric(
    "restart-count",
    "Container restarts",
    "RestartCount",
    "Microsoft.App/containerApps",
    "Total",
    "5m",
    "Count",
    _rule("GreaterThan", 0),
    _rule("GreaterThan", 1),
)
WEB_AVAILABILITY = _query(
    "availability-test",
    "Synthetic availability",
    'AppAvailabilityResults | where TimeGenerated > ago(15m) | where Name == "$availability_name" '
    "| summarize Value = round(100.0 * countif(Success) / count(), 2) | where not(isnan(Value))",
    "15m",
    "Percent",
    _rule("LessThan", 100),
    _rule("LessThan", 67),
)
MCP_CPU = replace(WEB_CPU)
MCP_MEMORY = replace(WEB_MEMORY)
MCP_RESPONSE = replace(
    WEB_RESPONSE,
    degraded=_rule("GreaterThan", 7000),
    unhealthy=_rule("GreaterThan", 10000),
)
MCP_RESTART = replace(WEB_RESTART)
MCP_AVAILABILITY = replace(
    WEB_AVAILABILITY,
    query=WEB_AVAILABILITY.query.replace("$availability_name", "$mcp_availability_name"),
)
STORAGE_AVAILABILITY = _metric(
    "availability",
    "Blob availability",
    "Availability",
    "Microsoft.Storage/storageAccounts/blobServices",
    "Average",
    "1m",
    "Percent",
    _rule("LessThan", 99.9),
    _rule("LessThan", 99),
)
STORAGE_LATENCY = _metric(
    "end-to-end-latency",
    "Blob end-to-end latency",
    "SuccessE2ELatency",
    "Microsoft.Storage/storageAccounts/blobServices",
    "Average",
    "1m",
    "MilliSeconds",
    _rule("GreaterThan", 2000),
    _rule("GreaterThan", 5000),
)
FOUNDRY_CLIENT_ERRORS = _metric(
    "client-errors",
    "Client and throttling errors",
    "ClientErrors",
    "Microsoft.CognitiveServices/accounts",
    "Total",
    "5m",
    "Count",
    _rule("GreaterThan", 2),
    _rule("GreaterThan", 10),
)
FOUNDRY_SERVER_ERRORS = _metric(
    "server-errors",
    "Server errors",
    "ServerErrors",
    "Microsoft.CognitiveServices/accounts",
    "Total",
    "5m",
    "Count",
    None,
    _rule("GreaterThan", 0),
)

VIEW_FAILURES = _query(
    "view-route-failures",
    "Failed model-view requests",
    'AppRequests | where TimeGenerated > ago(5m) | where AppRoleName == "$app_role" '
    '| where Name in ("GET /api/health-models", "GET /api/health-model", '
    '"GET /api/health-model/stream", "GET /api/timeline", "GET /api/entities/{entity_name:path}") '
    "| summarize Value = countif(toint(ResultCode) >= 500)",
    "5m",
    "Count",
    _rule("GreaterThan", 0),
    _rule("GreaterThan", 2),
)
MODEL_READ_FAILURES = _query(
    "model-read-failures",
    "Failed model reads",
    'AppDependencies | where TimeGenerated > ago(15m) | where AppRoleName == "$app_role" '
    '| where Name in ("healthmodel.catalog", "healthmodel.read", "healthmodel.timeline", '
    '"healthmodel.history") | summarize Value = countif(Success == false)',
    "15m",
    "Count",
    _rule("GreaterThan", 0),
    _rule("GreaterThan", 2),
)
MODEL_READ_LATENCY = _query(
    "model-read-latency",
    "Model read duration (p95)",
    'AppDependencies | where TimeGenerated > ago(15m) | where AppRoleName == "$app_role" '
    '| where Name in ("healthmodel.catalog", "healthmodel.read", "healthmodel.timeline", '
    '"healthmodel.history") | summarize Value = percentile(DurationMs, 95) '
    "| where not(isnan(Value))",
    "15m",
    "MilliSeconds",
    _rule("GreaterThan", 5000),
    _rule("GreaterThan", 40000),
)
REPORT_FAILURES = _query(
    "report-route-failures",
    "Failed report requests",
    'AppRequests | where TimeGenerated > ago(5m) | where AppRoleName == "$app_role" '
    '| where Name == "POST /api/entities/{entity_name:path}/health-reports" '
    "| summarize Value = countif(toint(ResultCode) >= 500)",
    "5m",
    "Count",
    _rule("GreaterThan", 0),
    _rule("GreaterThan", 2),
)
REPORT_INGEST_FAILURES = _query(
    "report-ingest-failures",
    "Failed report ingestion calls",
    'AppDependencies | where TimeGenerated > ago(15m) | where AppRoleName == "$app_role" '
    '| where Name == "healthmodel.report" | summarize Value = countif(Success == false)',
    "15m",
    "Count",
    _rule("GreaterThan", 0),
    _rule("GreaterThan", 2),
)
TASK_FAILURES = _query(
    "task-route-failures",
    "Failed Task requests",
    'AppRequests | where TimeGenerated > ago(5m) | where AppRoleName == "$app_role" '
    '| where Name in ("GET /api/sessions", "POST /api/sessions", "GET /api/sessions/{sid}", '
    '"POST /api/sessions/{sid}/tasks", "GET /api/sessions/{sid}/tasks/{tid}", '
    '"GET /api/sessions/{sid}/tasks/{tid}/events", "GET /api/sessions/{sid}/tasks/{tid}/diff") '
    "| summarize Value = countif(toint(ResultCode) >= 500)",
    "5m",
    "Count",
    _rule("GreaterThan", 0),
    _rule("GreaterThan", 2),
)
SESSION_STORE_FAILURES = _query(
    "session-store-failures",
    "Failed session-store calls",
    'AppDependencies | where TimeGenerated > ago(15m) | where AppRoleName == "$app_role" '
    '| where Name startswith "sessions.store." | summarize Value = countif(Success == false)',
    "15m",
    "Count",
    _rule("GreaterThan", 0),
    _rule("GreaterThan", 2),
)
SESSION_STORE_LATENCY = _query(
    "session-store-latency",
    "Session-store duration (p95)",
    'AppDependencies | where TimeGenerated > ago(15m) | where AppRoleName == "$app_role" '
    '| where Name startswith "sessions.store." | summarize Value = percentile(DurationMs, 95) '
    "| where not(isnan(Value))",
    "15m",
    "MilliSeconds",
    _rule("GreaterThan", 2000),
    _rule("GreaterThan", 10000),
)
APPLY_FAILURES = _query(
    "apply-request-failures",
    "Failed Apply requests",
    'AppRequests | where TimeGenerated > ago(5m) | where AppRoleName == "$app_role" '
    '| where Name == "POST /api/sessions/{sid}/tasks/{tid}/apply" '
    "| summarize Value = countif(toint(ResultCode) >= 500)",
    "5m",
    "Count",
    _rule("GreaterThan", 0),
    _rule("GreaterThan", 2),
)
APPLY_STATE_FAILURES = replace(SESSION_STORE_FAILURES, name="apply-state-failures", display_name="Failed Apply state calls")
APPLY_STATE_LATENCY = replace(
    SESSION_STORE_LATENCY,
    name="apply-state-latency",
    display_name="Apply state duration (p95)",
)
AGENT_FAILURES = _query(
    "agent-task-failures",
    "Failed agent Tasks",
    'AppDependencies | where TimeGenerated > ago(15m) | where AppRoleName == "$app_role" '
    '| where Name startswith "foundry.agent." | summarize Value = countif(Success == false)',
    "15m",
    "Count",
    _rule("GreaterThan", 0),
    _rule("GreaterThan", 2),
)
AGENT_LATENCY = _query(
    "agent-task-latency",
    "Agent Task duration (p95, whole Task)",
    'AppDependencies | where TimeGenerated > ago(15m) | where AppRoleName == "$app_role" '
    '| where Name startswith "foundry.agent." | summarize Value = percentile(DurationMs, 95) '
    "| where not(isnan(Value))",
    "15m",
    "MilliSeconds",
    _rule("GreaterThan", 450000),
    _rule("GreaterThan", 570000),
)
SERVICE_HEALTH = _query(
    "service-health",
    "Critical Service Health events",
    'AzureActivity | where TimeGenerated > ago(15m) | where CategoryValue == "ServiceHealth" '
    '| summarize Value = countif(Level in ("Error", "Critical"))',
    "15m",
    "Count",
    None,
    _rule("GreaterThan", 0),
)
FAILED_ARM_OPERATIONS = _query(
    "failed-arm-operations",
    "Failed ARM operations in this resource group",
    'AzureActivity | where TimeGenerated > ago(15m) | where CategoryValue == "Administrative" '
    '| where ResourceGroup =~ "$rg" | summarize Value = countif(ActivityStatusValue in ("Failed", "Failure"))',
    "15m",
    "Count",
    None,
    _rule("GreaterThan", 0),
)
PLATFORM_ALERTS = _query(
    "platform-alerts",
    "Platform alert activity",
    'AzureActivity | where TimeGenerated > ago(15m) | where CategoryValue == "Alert" '
    "| summarize Value = count()",
    "15m",
    "Count",
    None,
    _rule("GreaterThan", 20),
)


def _bindings(entity: str, signals: Iterable[Signal], resource_variable: str | None = None) -> tuple[SignalBinding, ...]:
    return tuple(SignalBinding(entity, signal, resource_variable) for signal in signals)


ENTITIES = (
    Entity(APP_ROOT, "CORE", "root", "Standard", 1120, 40, detail_resource_variable="hm_id"),
    Entity("flow-view-health-model", "View a health model", "flow", "Standard", 120, 190, detail_resource_variable="hm_id"),
    Entity("flow-send-health-reports", "Send a health report", "flow", "Standard", 520, 190, detail_resource_variable="hm_id"),
    Entity("flow-run-agent-tasks", "Run a Task", "flow", "Standard", 1180, 190, detail_resource_variable="hm_id"),
    Entity("flow-apply-health-model-changes", "Apply approved changes", "flow", "Standard", 2120, 190, detail_resource_variable="hm_id"),
    Entity(
        "system-app-hosting",
        "Web and API for viewing",
        "system",
        "Standard",
        20,
        340,
        detail_resource_variable="hm_id",
        signals=_bindings("system-app-hosting", (VIEW_FAILURES,)),
    ),
    Entity(
        "system-model-read",
        "Model catalog and history",
        "system",
        "Standard",
        220,
        340,
        detail_resource_variable="hm_id",
        signals=_bindings("system-model-read", (MODEL_READ_FAILURES, MODEL_READ_LATENCY)),
    ),
    Entity(
        "system-app-hosting-reports",
        "Web and API for reports",
        "system",
        "Standard",
        420,
        340,
        detail_resource_variable="hm_id",
        signals=_bindings("system-app-hosting-reports", (REPORT_FAILURES,)),
    ),
    Entity(
        "system-report-ingest",
        "Health report ingestion",
        "system",
        "Standard",
        620,
        340,
        detail_resource_variable="hm_id",
        signals=_bindings("system-report-ingest", (REPORT_INGEST_FAILURES,)),
    ),
    Entity(
        "system-app-hosting-tasks",
        "Web and API for Tasks",
        "system",
        "Standard",
        820,
        340,
        detail_resource_variable="hm_id",
        signals=_bindings("system-app-hosting-tasks", (TASK_FAILURES,)),
    ),
    Entity(
        "system-session-store",
        "Session and Task storage",
        "system",
        "Standard",
        1020,
        340,
        detail_resource_variable="hm_id",
        signals=_bindings("system-session-store", (SESSION_STORE_FAILURES, SESSION_STORE_LATENCY)),
    ),
    Entity(
        "system-agent-runtime",
        "Assistant execution",
        "system",
        "Standard",
        1220,
        340,
        detail_resource_variable="hm_id",
    ),
    Entity(
        "system-ai-inference",
        "Model inference",
        "system",
        "Standard",
        1420,
        340,
        detail_resource_variable="hm_id",
    ),
    Entity(
        "system-app-hosting-apply",
        "Web and API for Apply",
        "system",
        "Standard",
        2020,
        340,
        detail_resource_variable="hm_id",
    ),
    Entity(
        "system-model-write",
        "Model change writer",
        "system",
        "Standard",
        2220,
        340,
        detail_resource_variable="hm_id",
        signals=_bindings("system-model-write", (APPLY_FAILURES,)),
    ),
    Entity(
        "system-apply-state",
        "Apply result storage",
        "system",
        "Standard",
        2420,
        340,
        detail_resource_variable="hm_id",
        signals=_bindings("system-apply-state", (APPLY_STATE_FAILURES, APPLY_STATE_LATENCY)),
    ),
    Entity(
        "container-app",
        "Container App / View",
        "resource",
        "Standard",
        20,
        520,
        resource_variable="web_resource",
        detail_resource_variable="web_resource",
        signals=_bindings(
            "container-app",
            (WEB_CPU, WEB_MEMORY, WEB_RESPONSE, WEB_RESTART, WEB_AVAILABILITY),
            "web_resource",
        ),
    ),
    Entity(
        "container-app-reports",
        "Container App / Report",
        "resource",
        "Standard",
        420,
        520,
        resource_variable="web_resource",
        detail_resource_variable="web_resource",
        signals=_bindings(
            "container-app-reports",
            (WEB_CPU, WEB_MEMORY, WEB_RESPONSE, WEB_RESTART, WEB_AVAILABILITY),
            "web_resource",
        ),
    ),
    Entity(
        "container-app-tasks",
        "Container App / Tasks",
        "resource",
        "Standard",
        820,
        520,
        resource_variable="web_resource",
        detail_resource_variable="web_resource",
        signals=_bindings(
            "container-app-tasks",
            (WEB_CPU, WEB_MEMORY, WEB_RESPONSE, WEB_RESTART, WEB_AVAILABILITY),
            "web_resource",
        ),
    ),
    Entity(
        "container-app-apply",
        "Container App / Apply",
        "resource",
        "Standard",
        2020,
        520,
        resource_variable="web_resource",
        detail_resource_variable="web_resource",
        signals=_bindings(
            "container-app-apply",
            (WEB_CPU, WEB_MEMORY, WEB_RESPONSE, WEB_RESTART, WEB_AVAILABILITY),
            "web_resource",
        ),
    ),
    Entity(
        "session-storage",
        "Blob Storage / Sessions and Tasks",
        "resource",
        "Standard",
        1020,
        520,
        resource_variable="storage_resource",
        detail_resource_variable="storage_resource",
        signals=_bindings(
            "session-storage",
            (STORAGE_AVAILABILITY, STORAGE_LATENCY),
            "storage_resource",
        ),
    ),
    Entity(
        "hosted-agent",
        "Foundry project / hosted agent",
        "resource",
        "Standard",
        1220,
        520,
        resource_variable="foundry_project_resource",
        detail_resource_variable="foundry_project_resource",
        signals=_bindings("hosted-agent", (AGENT_FAILURES, AGENT_LATENCY), "foundry_project_resource"),
    ),
    Entity(
        "mcp-server",
        "MCP Container App",
        "resource",
        "Standard",
        1420,
        520,
        resource_variable="mcp_resource",
        detail_resource_variable="mcp_resource",
        signals=_bindings(
            "mcp-server",
            (MCP_CPU, MCP_MEMORY, MCP_RESPONSE, MCP_RESTART, MCP_AVAILABILITY),
            "mcp_resource",
        ),
    ),
    Entity(
        "foundry-account",
        "Foundry account",
        "resource",
        "Standard",
        1620,
        520,
        resource_variable="foundry_account_resource",
        detail_resource_variable="foundry_account_resource",
        signals=_bindings(
            "foundry-account",
            (FOUNDRY_CLIENT_ERRORS, FOUNDRY_SERVER_ERRORS),
            "foundry_account_resource",
        ),
    ),
    Entity(
        "session-storage-apply",
        "Blob Storage / Apply",
        "resource",
        "Standard",
        2420,
        520,
        resource_variable="storage_resource",
        detail_resource_variable="storage_resource",
        signals=_bindings(
            "session-storage-apply",
            (STORAGE_AVAILABILITY, STORAGE_LATENCY),
            "storage_resource",
        ),
    ),
    Entity(
        "platform-context",
        "Azure platform context",
        "context",
        "Limited",
        2620,
        190,
        detail_resource_variable="hm_id",
        signals=_bindings("platform-context", (SERVICE_HEALTH, FAILED_ARM_OPERATIONS, PLATFORM_ALERTS)),
    ),
    Entity(
        "discovered-app-topology",
        "Discovered Application Topology",
        "context",
        "Suppressed",
        2820,
        190,
        detail_resource_variable="ai_resource",
    ),
)

RELATIONSHIPS = (
    Relationship("r-root-view-health-model", APP_ROOT, "flow-view-health-model", "serves"),
    Relationship("r-root-send-health-reports", APP_ROOT, "flow-send-health-reports", "serves"),
    Relationship("r-root-run-agent-tasks", APP_ROOT, "flow-run-agent-tasks", "serves"),
    Relationship("r-root-apply-health-model-changes", APP_ROOT, "flow-apply-health-model-changes", "serves"),
    Relationship("r-root-platform", APP_ROOT, "platform-context", "observes platform context"),
    Relationship("r-root-discovery", APP_ROOT, "discovered-app-topology", "supplements with discovery"),
    Relationship("r-view-health-model-app-hosting", "flow-view-health-model", "system-app-hosting", "runs on"),
    Relationship("r-view-health-model-model-read", "flow-view-health-model", "system-model-read", "reads through"),
    Relationship("r-app-hosting-container-app", "system-app-hosting", "container-app", "hosted by"),
    Relationship("r-send-health-reports-app-hosting-reports", "flow-send-health-reports", "system-app-hosting-reports", "runs on"),
    Relationship("r-send-health-reports-ingest", "flow-send-health-reports", "system-report-ingest", "reports through"),
    Relationship("r-report-app-hosting-container-app", "system-app-hosting-reports", "container-app-reports", "hosted by"),
    Relationship("r-run-agent-tasks-app-hosting-tasks", "flow-run-agent-tasks", "system-app-hosting-tasks", "runs on"),
    Relationship("r-run-agent-tasks-agent-runtime", "flow-run-agent-tasks", "system-agent-runtime", "runs through"),
    Relationship("r-run-agent-tasks-ai-inference", "flow-run-agent-tasks", "system-ai-inference", "infers through"),
    Relationship("r-run-agent-tasks-session-store", "flow-run-agent-tasks", "system-session-store", "keeps sessions in"),
    Relationship("r-task-app-hosting-container-app", "system-app-hosting-tasks", "container-app-tasks", "hosted by"),
    Relationship("r-agent-runtime-hosted-agent", "system-agent-runtime", "hosted-agent", "hosted by"),
    Relationship("r-agent-runtime-mcp-server", "system-agent-runtime", "mcp-server", "reads Azure through"),
    Relationship("r-ai-inference-foundry-account", "system-ai-inference", "foundry-account", "backed by"),
    Relationship("r-session-store-session-storage", "system-session-store", "session-storage", "backed by"),
    Relationship("r-apply-app-hosting", "flow-apply-health-model-changes", "system-app-hosting-apply", "runs on"),
    Relationship("r-apply-model-write", "flow-apply-health-model-changes", "system-model-write", "writes through"),
    Relationship("r-apply-state", "flow-apply-health-model-changes", "system-apply-state", "records the result in"),
    Relationship("r-apply-app-hosting-container-app", "system-app-hosting-apply", "container-app-apply", "hosted by"),
    Relationship("r-apply-state-storage", "system-apply-state", "session-storage-apply", "backed by"),
)

MODEL = HealthModel(ENTITIES, RELATIONSHIPS)


def _kql_string(value: str) -> str:
    return json.dumps(value, ensure_ascii=True)


def _kql_value(value: object) -> str:
    if isinstance(value, bool):
        return "true" if value else "false"
    if isinstance(value, (int, float)):
        return json.dumps(value)
    return _kql_string(str(value))


def _datatable(name: str, columns: tuple[tuple[str, str], ...], rows: Iterable[Iterable[object]]) -> str:
    def column_name(value: str) -> str:
        return f"['{value}']" if value == "title" else value

    header = ", ".join(f"{column_name(column)}:{kind}" for column, kind in columns)
    values = []
    for row in rows:
        values.append(", ".join(_kql_value(value) for value in row))
    body = ",\n".join(values)
    return f"let {name} = datatable({header}) [\n{body}\n];"


def _runtime_entity_id(name: str) -> str:
    return "$hm_name" if name == APP_ROOT else name


def _runtime_resource_id(entity: Entity) -> str:
    if not entity.detail_resource_variable:
        return RESOURCE_IDS["HEALTH_MODEL_RESOURCE_ID"]
    return f"${entity.detail_resource_variable}"


def _query_with_time_anchor(query: str, grain: str) -> str:
    table_sources = {
        "AppRequests": "qr",
        "AppDependencies": "qd",
        "AppAvailabilityResults": "qa",
        "AzureMetrics": "qm",
        "AzureActivity": "qh",
    }
    anchored = re.sub(
        rf"TimeGenerated > ago\({re.escape(grain.removesuffix('m'))}m\)",
        f"TimeGenerated > $__timeTo() - {grain} and TimeGenerated <= $__timeTo()",
        query,
    )
    if anchored == query:
        raise ValueError(f"query does not declare its {grain} grain: {query}")
    for table, source in table_sources.items():
        if anchored.startswith(table):
            anchored = source + anchored[len(table) :]
            break
    return anchored


def _metric_resource_id(binding: SignalBinding) -> str:
    resource = f"${binding.resource_variable}"
    if binding.signal.metric_namespace == "Microsoft.Storage/storageAccounts/blobServices":
        return f"{resource}/blobServices/default"
    return resource


def _signal_threshold(binding: SignalBinding) -> str:
    signal = binding.signal
    thresholds = []
    if signal.degraded:
        thresholds.append(f"D: {_format_rule(signal.degraded)}")
    if signal.unhealthy:
        thresholds.append(f"U: {_format_rule(signal.unhealthy)}")
    return " | ".join(thresholds) or "Healthy"


def _dynamic_edge_style() -> tuple[str, ...]:
    return (
        'color = case(effective_rank == 3, "#F2495C", effective_rank == 2, "#FF9830", '
        'impact == "Suppressed", "#8E8E8E", impact == "Limited", "#FF9830", "#5794F2"),',
        "thickness = case(effective_rank == 3, 3.0, effective_rank == 2, 2.5,",
        'impact == "Suppressed", 1.0, 1.5), highlighted = effective_rank == 3,',
        'strokeDasharray = case(impact == "Suppressed", "2 4", impact == "Limited", "6 4", "")',
    )


def _signal_observation_query(binding: SignalBinding) -> str:
    signal = binding.signal
    if signal.signal_kind == "AzureResourceMetric":
        value_column = "Total" if signal.aggregation_type == "Total" else "Average"
        aggregate = "sum" if signal.aggregation_type == "Total" else "avg"
        return (
            "qm\n"
            f"| where TimeGenerated > $__timeTo() - {signal.time_grain} "
            "and TimeGenerated <= $__timeTo()\n"
            f"| where ResourceId =~ {_kql_string(_metric_resource_id(binding))}\n"
            f"| where MetricName == {_kql_string(signal.metric_name or '')}\n"
            f"| summarize Value = {aggregate}(toreal({value_column}))\n"
            "| where isfinite(Value)"
        )
    if signal.signal_kind == "LogAnalyticsQuery":
        return _query_with_time_anchor(signal.query or "", signal.time_grain)
    raise ValueError(f"unsupported signal kind: {signal.signal_kind}")


def _rule_kind(rule: Rule | None) -> int:
    if rule is None:
        return 0
    return {"GreaterThan": 1, "LessThan": -1}[rule.operator]


def _signal_evaluation(model: HealthModel) -> tuple[list[str], list[list[object]]]:
    branch_names: dict[str, str] = {}
    branches: list[str] = []
    binding_rows: list[list[object]] = []
    for binding in model.bindings:
        query = _signal_observation_query(binding)
        if query not in branch_names:
            branch = f"observed_{len(branches):02d}"
            branch_names[query] = branch
            branches.append(
                "\n".join(
                    (
                        f"let {branch} = {query}",
                        f"| project signal_key = {_kql_string(branch)}, Value = toreal(Value);",
                    )
                )
            )
        signal = binding.signal
        resource_id = (
            _metric_resource_id(binding)
            if binding.resource_variable
            else TOKENS["WORKSPACE_RESOURCE_ID"]
        )
        binding_rows.append(
            [
                _runtime_entity_id(binding.entity),
                signal.name,
                signal.display_name,
                signal.signal_kind,
                signal.time_grain,
                signal.data_unit,
                resource_id,
                _signal_threshold(binding),
                branch_names[query],
                _rule_kind(signal.unhealthy),
                signal.unhealthy.threshold if signal.unhealthy else 0.0,
                _rule_kind(signal.degraded),
                signal.degraded.threshold if signal.degraded else 0.0,
                1 if signal.no_data == "healthy" else 0,
            ]
        )
    return branches, binding_rows


def _resource_health_branch() -> str:
    return "\n".join(
        (
            "let fh = qh",
            "| where TimeGenerated > $__timeTo() - 5m and TimeGenerated <= $__timeTo()",
            '| where CategoryValue == "ResourceHealth"',
            '| where ResourceId =~ "$foundry_account_resource"',
            "| summarize arg_max(TimeGenerated, Properties);",
            "let fo = fh",
            "| extend availabilityState = tostring(todynamic(Properties).currentHealthStatus)",
            '| extend entity_id = "foundry-account", signal_id = "resource-health", '
            'signal_title = "Resource Health", signal_source = "ResourceHealth", grain = "5m", '
            'data_unit = "State", resource_id = "$foundry_account_resource", '
            'threshold_rule = "D: Degraded | U: Unavailable", numeric_value = 0.0, '
            'observed_value = availabilityState, '
            'rank = toint(case(availabilityState =~ "Unavailable", 3, availabilityState =~ "Degraded", 2, '
            'availabilityState =~ "Unknown", 0, 1))',
            "| project entity_id, signal_id, signal_title, signal_source, grain, data_unit, resource_id,",
            "threshold_rule, numeric_value, observed_value, rank;",
            "let fd = print entity_id = \"foundry-account\", signal_id = \"resource-health\"",
            "| where toscalar(fh | count) == 0",
            '| extend signal_title = "Resource Health", signal_source = "ResourceHealth", grain = "5m",',
            'data_unit = "State", resource_id = "$foundry_account_resource", '
            'threshold_rule = "D: Degraded | U: Unavailable", numeric_value = 0.0,',
            'observed_value = "No health event", rank = toint(1);',
            "let rh = union fo, fd;",
        )
    )


def _entity_rows(model: HealthModel) -> list[list[object]]:
    return [
        [
            _runtime_entity_id(entity.name),
            entity.display_name,
            entity.layer,
            entity.impact,
            _runtime_resource_id(entity),
            len(entity.signals),
        ]
        for entity in model.entities
    ]


def _relationship_rows(model: HealthModel) -> list[list[object]]:
    by_name = model.by_name
    return [
        [
            relationship.name,
            _runtime_entity_id(relationship.parent),
            _runtime_entity_id(relationship.child),
            relationship.display_name,
            by_name[relationship.child].impact,
        ]
        for relationship in model.relationships
    ]


def _rollup_prefix(model: HealthModel) -> str:
    observation_branches, binding_rows = _signal_evaluation(model)
    observation_names = ", ".join(f"observed_{index:02d}" for index in range(len(observation_branches)))
    binding_table = _datatable(
        "sb",
        (
            ("entity_id", "string"),
            ("signal_id", "string"),
            ("signal_title", "string"),
            ("signal_source", "string"),
            ("grain", "string"),
            ("data_unit", "string"),
            ("resource_id", "string"),
            ("threshold_rule", "string"),
            ("signal_key", "string"),
            ("unhealthy_operator", "int"),
            ("unhealthy_threshold", "real"),
            ("degraded_operator", "int"),
            ("degraded_threshold", "real"),
            ("no_data_rank", "int"),
        ),
        binding_rows,
    )
    entity_table = _datatable(
        "ed",
        (
            ("id", "string"),
            ("title", "string"),
            ("layer", "string"),
            ("impact", "string"),
            ("resource_id", "string"),
            ("signal_count", "int"),
        ),
        _entity_rows(model),
    )
    relationship_table = _datatable(
        "rd",
        (
            ("id", "string"),
            ("parent_id", "string"),
            ("child_id", "string"),
            ("label", "string"),
            ("impact", "string"),
        ),
        _relationship_rows(model),
    )
    return "\n".join(
        (
            "let qr = materialize(AppRequests",
            "| where TimeGenerated > $__timeTo() - 15m and TimeGenerated <= $__timeTo());",
            "let qd = materialize(AppDependencies",
            "| where TimeGenerated > $__timeTo() - 15m and TimeGenerated <= $__timeTo());",
            "let qa = materialize(AppAvailabilityResults",
            "| where TimeGenerated > $__timeTo() - 15m and TimeGenerated <= $__timeTo());",
            "let qm = materialize(AzureMetrics",
            "| where TimeGenerated > $__timeTo() - 15m and TimeGenerated <= $__timeTo());",
            "let qh = materialize(AzureActivity",
            "| where TimeGenerated > $__timeTo() - 15m and TimeGenerated <= $__timeTo());",
            "\n".join(observation_branches),
            binding_table,
            f"let rs = union {observation_names};",
            "let es = sb",
            "| join kind=leftouter rs on signal_key",
            "| extend numeric_value = toreal(Value)",
            "| extend rank = toint(case(",
            "isnull(numeric_value), no_data_rank,",
            "((unhealthy_operator == 1 and numeric_value > unhealthy_threshold) or "
            "(unhealthy_operator == -1 and numeric_value < unhealthy_threshold)), 3,",
            "((degraded_operator == 1 and numeric_value > degraded_threshold) or "
            "(degraded_operator == -1 and numeric_value < degraded_threshold)), 2, 1))",
            "| extend observed_value = iff(isnull(numeric_value),",
            'iff(no_data_rank == 1, "0", "No sample"),',
            "strcat(tostring(round(numeric_value, 2)), ' ', data_unit))",
            "| project entity_id, signal_id, signal_title, signal_source, grain, data_unit, resource_id,",
            "threshold_rule, numeric_value, observed_value, rank;",
            _resource_health_branch(),
            entity_table,
            relationship_table,
            "let direct_signals = union es, rh;",
            "let orank = direct_signals | summarize own_rank = max(rank) by entity_id;",
            "let base = ed",
            "| join kind=leftouter orank on $left.id == $right.entity_id",
            "| extend own_rank = toint(coalesce(own_rank, 0))",
            "| project id, ['title'], layer, impact, resource_id, signal_count, own_rank;",
            "let rs0 = base | where layer == \"resource\"",
            "| project id, ['title'], layer, impact, resource_id, signal_count, rank = own_rank;",
            "let rc = rs0",
            '| extend propagated = case(impact == "Limited", case(rank == 3, 2, rank == 2, 1, rank), '
            'impact == "Suppressed", 0, rank)',
            "| project child_id = id, propagated;",
            "let scr = rd",
            "| join kind=inner rc on $left.child_id == $right.child_id",
            "| summarize child_rank = max(propagated) by parent_id;",
            'let ss = base | where layer == "system"',
            "| join kind=leftouter scr on $left.id == $right.parent_id",
            "| extend rank = max_of(own_rank, toint(coalesce(child_rank, 0)))",
            "| project id, ['title'], layer, impact, resource_id, signal_count, rank;",
            "let cs = base | where layer == \"context\"",
            "| project id, ['title'], layer, impact, resource_id, signal_count, rank = own_rank;",
            "let scs = union ss, cs;",
            "let scc = scs",
            '| extend propagated = case(impact == "Limited", case(rank == 3, 2, rank == 2, 1, rank), '
            'impact == "Suppressed", 0, rank)',
            "| project child_id = id, propagated;",
            "let fcr = rd",
            "| join kind=inner scc on $left.child_id == $right.child_id",
            "| summarize child_rank = max(propagated) by parent_id;",
            'let fs = base | where layer == "flow"',
            "| join kind=leftouter fcr on $left.id == $right.parent_id",
            "| extend rank = max_of(own_rank, toint(coalesce(child_rank, 0)))",
            "| project id, ['title'], layer, impact, resource_id, signal_count, rank;",
            "let fcs = union fs, cs;",
            "let fcc = fcs",
            '| extend propagated = case(impact == "Limited", case(rank == 3, 2, rank == 2, 1, rank), '
            'impact == "Suppressed", 0, rank)',
            "| project child_id = id, propagated;",
            "let rcr = rd",
            "| join kind=inner fcc on $left.child_id == $right.child_id",
            "| summarize child_rank = max(propagated) by parent_id;",
            'let root = base | where layer == "root"',
            "| join kind=leftouter rcr on $left.id == $right.parent_id",
            "| extend rank = max_of(own_rank, toint(coalesce(child_rank, 0)))",
            "| project id, ['title'], layer, impact, resource_id, signal_count, rank;",
            "let model_states = union rs0, ss, fs, cs, root;",
            "let model_nodes = model_states",
            '| extend id = tolower(id)',
            '| extend state = case(rank == 3, "Unhealthy", rank == 2, "Degraded", '
            'rank == 1, "Healthy", "Unknown")',
            "| project id, ['title'], subtitle = strcat(layer, ' / ', impact), mainstat = state,",
            'secondarystat = case(signal_count == 0, "rollup", signal_count == 1, "1 sig",',
            'strcat(tostring(signal_count), " sigs")),',
            'arc__healthy = todouble(rank == 1), arc__degraded = todouble(rank == 2),',
            "arc__unhealthy = todouble(rank == 3), arc__unknown = todouble(rank == 0),",
            'color = case(rank == 3, "#F2495C", rank == 2, "#FF9830", rank == 1, "#73BF69", "#8E8E8E"),',
            'nodeRadius = case(layer == "root", 56, layer == "flow", 46, layer == "resource", 38, 32),',
            "highlighted = rank == 3, detail__state = state, detail__impact = impact,",
            "detail__resourceId = resource_id, detail__source = \"Raw Azure telemetry\";",
        )
    )


def _full_nodes_query(model: HealthModel, flow_filtered: bool = False) -> str:
    filters = ""
    if flow_filtered:
        children: dict[str, set[str]] = {}
        for relationship in model.relationships:
            children.setdefault(relationship.parent, set()).add(relationship.child)

        def descendants(flow: str) -> set[str]:
            seen, pending = set(), [flow]
            while pending:
                current = pending.pop()
                if current in seen:
                    continue
                seen.add(current)
                pending.extend(children.get(current, ()))
            return seen

        rows = []
        for entity in model.entities:
            rows.append(["All", _runtime_entity_id(entity.name)])
        for entity in model.entities:
            if entity.name.startswith("flow-"):
                members = descendants(entity.name) | {APP_ROOT}
                rows.extend([entity.name, _runtime_entity_id(member)] for member in members)
        member_table = _datatable(
            "flow_members",
            (("flow", "string"), ("entity_id", "string")),
            sorted(rows),
        )
        filters = "\n".join(
            (
                member_table,
                "let selected_model_nodes = flow_members",
                '| where flow =~ "$flow"',
                "| project entity_id = tolower(entity_id)",
                "| join kind=inner model_nodes on $left.entity_id == $right.id;",
                "let visible_nodes = selected_model_nodes;",
            )
        )
    else:
        filters = "let visible_nodes = model_nodes;"
    return "\n".join(
        (
            "$model_evaluation",
            filters,
            "visible_nodes",
            "| project id, ['title'], subtitle, mainstat, secondarystat, arc__healthy, arc__degraded,",
            "arc__unhealthy, arc__unknown, color, nodeRadius, highlighted, detail__state,",
            "detail__impact, detail__resourceId, detail__source",
            "| extend as_of = $__timeTo()",
            "| order by detail__impact asc, id asc;",
        )
    )


def _full_edges_query(model: HealthModel, flow_filtered: bool = False) -> str:
    rows = _relationship_rows(model)
    relationships = _datatable(
        "edge_definitions",
        (("id", "string"), ("parent_id", "string"), ("child_id", "string"), ("label", "string"), ("impact", "string")),
        rows,
    )
    filter_query = ""
    if flow_filtered:
        children: dict[str, set[str]] = {}
        for relationship in model.relationships:
            children.setdefault(relationship.parent, set()).add(relationship.child)
        flow_rows = []

        def descendants(flow: str) -> set[str]:
            seen, pending = set(), [flow]
            while pending:
                current = pending.pop()
                if current not in seen:
                    seen.add(current)
                    pending.extend(children.get(current, ()))
            return seen

        for relationship in model.relationships:
            flow_rows.append(["All", relationship.name])
        for entity in model.entities:
            if entity.name.startswith("flow-"):
                members = descendants(entity.name) | {APP_ROOT}
                flow_rows.extend(
                    [entity.name, relationship.name]
                    for relationship in model.relationships
                    if relationship.parent in members and relationship.child in members
                )
        filter_query = "\n".join(
            (
                _datatable("flow_edges", (("flow", "string"), ("edge_id", "string")), sorted(flow_rows)),
                "let selected_edges = flow_edges",
                '| where flow =~ "$flow"',
                "| project id = edge_id",
                "| join kind=inner edge_definitions on id;",
            )
        )
        source = "selected_edges"
    else:
        source = "edge_definitions"
    return "\n".join(
        (
            "$model_evaluation",
            relationships,
            filter_query,
            source,
            "| join kind=inner (model_states | project child_id = id, child_rank = rank) on child_id",
            '| extend effective_rank = case(impact == "Limited", '
            'case(child_rank == 3, 2, child_rank == 2, 1, child_rank), '
            'impact == "Suppressed", 0, child_rank)',
            "| project id = tolower(id), source = tolower(parent_id), target = tolower(child_id),",
            "mainstat = label, secondarystat = impact, effective_rank,",
            *_dynamic_edge_style(),
            ', detail__impact = impact, detail__resourceId = strcat("$hm_id/relationships/", id)',
            "| extend as_of = $__timeTo()",
            "| order by source asc, target asc;",
        )
    )


def _flow_members(model: HealthModel) -> dict[str, set[str]]:
    children: dict[str, set[str]] = {}
    for relationship in model.relationships:
        children.setdefault(relationship.parent, set()).add(relationship.child)

    def descendants(root: str) -> set[str]:
        seen, pending = set(), [root]
        while pending:
            current = pending.pop()
            if current in seen:
                continue
            seen.add(current)
            pending.extend(children.get(current, ()))
        return seen

    members = {"All": {entity.name for entity in model.entities}}
    for entity in model.entities:
        if entity.layer == "flow":
            members[entity.name] = descendants(entity.name) | {APP_ROOT}
    members["platform-context"] = {APP_ROOT, "platform-context"}
    return members


def _flow_nodes_query(model: HealthModel) -> str:
    member_rows = sorted(
        [flow, _runtime_entity_id(entity)]
        for flow, entities in _flow_members(model).items()
        for entity in entities
    )
    return "\n".join(
        (
            "$model_evaluation",
            _datatable(
                "flow_members",
                (("flow", "string"), ("entity_id", "string")),
                member_rows,
            ),
            "let selected_model_nodes = flow_members",
            '| where flow =~ "$flow"',
            "| project entity_id = tolower(entity_id)",
            "| join kind=inner model_nodes on $left.entity_id == $right.id;",
            "let signal_nodes = selected_model_nodes",
            "| project entity_id = id",
            "| join kind=inner direct_signals on entity_id",
            "| extend id = tolower(strcat('sig-', entity_id, '-', signal_id)),",
            "state = case(rank == 3, 'Unhealthy', rank == 2, 'Degraded', rank == 1, 'Healthy', 'Unknown')",
            "| project id, ['title'] = signal_title, subtitle = strcat('Signal / ', signal_source, ' / ', grain),",
            "mainstat = observed_value, secondarystat = threshold_rule,",
            "arc__healthy = todouble(rank == 1), arc__degraded = todouble(rank == 2),",
            "arc__unhealthy = todouble(rank == 3), arc__unknown = todouble(rank == 0),",
            'color = case(rank == 3, "#F2495C", rank == 2, "#FF9830", rank == 1, "#73BF69", "#8E8E8E"),',
            "nodeRadius = 30, highlighted = rank == 3, detail__state = state, detail__impact = 'Signal',",
            'detail__resourceId = resource_id, detail__source = strcat("Raw ", signal_source, " telemetry"),',
            "entity_id, signal_id;",
            "let entity_nodes = selected_model_nodes",
            "| project id, ['title'], subtitle, mainstat, secondarystat, arc__healthy, arc__degraded,",
            "arc__unhealthy, arc__unknown, color, nodeRadius, highlighted, detail__state, detail__impact,",
            'detail__resourceId, detail__source, entity_id = "", signal_id = "";',
            "union entity_nodes, signal_nodes",
            "| project id = tolower(id), ['title'], subtitle, mainstat, secondarystat, arc__healthy,",
            "arc__degraded, arc__unhealthy, arc__unknown, color, nodeRadius, highlighted, detail__state,",
            "detail__impact, detail__resourceId, detail__source",
            "| extend as_of = $__timeTo()",
            "| order by detail__impact asc, id asc;",
        )
    )


def _flow_edges_query(model: HealthModel) -> str:
    member_rows = sorted(
        [flow, _runtime_entity_id(entity)]
        for flow, entities in _flow_members(model).items()
        for entity in entities
    )
    model_edges = _relationship_rows(model)
    signal_rows = sorted(
        [
            _runtime_entity_id(binding.entity),
            f"sig-{_runtime_entity_id(binding.entity)}-{binding.signal.name}",
            binding.signal.name,
        ]
        for binding in model.bindings
    )
    signal_rows.append(
        ["foundry-account", "sig-foundry-account-resource-health", "resource-health"]
    )
    return "\n".join(
        (
            "$model_evaluation",
            _datatable(
                "edge_definitions",
                (("id", "string"), ("parent_id", "string"), ("child_id", "string"), ("label", "string"), ("impact", "string")),
                model_edges,
            ),
            _datatable(
                "flow_members",
                (("flow", "string"), ("entity_id", "string")),
                member_rows,
            ),
            _datatable(
                "signal_edge_definitions",
                (("entity_id", "string"), ("signal_node_id", "string"), ("signal_id", "string")),
                sorted(signal_rows),
            ),
            "let selected_entities = flow_members",
            '| where flow =~ "$flow"',
            "| project entity_id;",
            "let model_edges = edge_definitions",
            "| join kind=inner (selected_entities | project parent_id = entity_id) on parent_id",
            "| join kind=inner (selected_entities | project child_id = entity_id) on child_id",
            "| join kind=inner (model_states | project child_id = id, child_rank = rank) on child_id",
            '| extend effective_rank = case(impact == "Limited", '
            'case(child_rank == 3, 2, child_rank == 2, 1, child_rank), '
            'impact == "Suppressed", 0, child_rank)',
            "| project id = tolower(id), source = tolower(parent_id), target = tolower(child_id),",
            "mainstat = label, secondarystat = impact, effective_rank,",
            *_dynamic_edge_style(),
            ', detail__impact = impact, detail__resourceId = strcat("$hm_id/relationships/", id);',
            "let signal_edges = signal_edge_definitions",
            "| join kind=inner selected_entities on entity_id",
            "| join kind=inner direct_signals on entity_id, signal_id",
            '| extend effective_rank = toint(rank), impact = "Standard"',
            "| project id = tolower(strcat('signal-edge-', entity_id, '-', signal_id)),",
            "source = tolower(entity_id), target = tolower(signal_node_id), mainstat = 'signal',",
            "secondarystat = signal_id, effective_rank, impact,",
            *_dynamic_edge_style(),
            ', detail__impact = impact, detail__resourceId = strcat("$hm_id/entities/", entity_id);',
            "union model_edges, signal_edges",
            "| extend as_of = $__timeTo()",
            "| order by source asc, target asc;",
        )
    )


def _physical_graph_rows(model: HealthModel) -> tuple[list[list[object]], list[list[object]]]:
    physical = (
        (
            "physical-web",
            "Web Container App",
            "web",
            "$web_resource",
            ("container-app", "container-app-reports", "container-app-tasks", "container-app-apply"),
        ),
        ("physical-mcp", "MCP Container App", "mcp", "$mcp_resource", ("mcp-server",)),
        (
            "physical-agent",
            "Foundry project / agent",
            "agent",
            "$foundry_project_resource",
            ("hosted-agent",),
        ),
        (
            "physical-foundry",
            "Foundry account",
            "foundry",
            "$foundry_account_resource",
            ("foundry-account",),
        ),
        (
            "physical-storage",
            "Session Blob storage",
            "storage",
            "$storage_resource",
            ("session-storage", "session-storage-apply"),
        ),
    )
    nodes = [[node_id, title, group, resource] for node_id, title, group, resource, _ in physical]
    mapping = [[node_id, model_id] for node_id, _, _, _, model_ids in physical for model_id in model_ids]
    for entity in model.entities:
        if entity.layer in {"system", "flow"}:
            nodes.append(
                [entity.name, entity.display_name, "impacted", RESOURCE_IDS["HEALTH_MODEL_RESOURCE_ID"]]
            )
            mapping.append([entity.name, entity.name])
    nodes.append(["core", "CORE", "impacted", RESOURCE_IDS["HEALTH_MODEL_RESOURCE_ID"]])
    mapping.append(["core", "$hm_name"])
    return nodes, mapping


def _physical_edges(model: HealthModel) -> list[list[object]]:
    _, mapping = _physical_graph_rows(model)
    physical_models: dict[str, set[str]] = {}
    for node_id, model_id in mapping:
        if node_id.startswith("physical-"):
            physical_models.setdefault(node_id, set()).add(model_id)
    parents: dict[str, set[str]] = {}
    for relationship in model.relationships:
        parents.setdefault(relationship.child, set()).add(relationship.parent)

    edges: set[tuple[str, str, str, str]] = set()
    for physical_id, model_ids in physical_models.items():
        for resource_id in model_ids:
            for system_id in parents.get(resource_id, ()):
                if model.by_name[system_id].layer == "system":
                    edges.add((f"impact-{physical_id}-{system_id}", physical_id, system_id, "hosts / supplies"))
    for relationship in model.relationships:
        if (
            model.by_name[relationship.parent].layer == "flow"
            and model.by_name[relationship.child].layer == "system"
        ):
            system_id = relationship.child
            flow_id = relationship.parent
            edges.add((f"impact-{system_id}-{flow_id}", system_id, flow_id, "affects"))
        elif (
            model.by_name[relationship.parent].layer == "root"
            and model.by_name[relationship.child].layer == "flow"
        ):
            flow_id = relationship.child
            edges.add((f"impact-{flow_id}-core", flow_id, "core", "rolls up"))
    return [list(edge) for edge in sorted(edges)]


def _physical_nodes_query(model: HealthModel) -> str:
    nodes, mapping = _physical_graph_rows(model)
    return "\n".join(
        (
            "$model_evaluation",
            _datatable(
                "physical_definitions",
                (
                    ("id", "string"),
                    ("title", "string"),
                    ("group_kind", "string"),
                    ("resource_id", "string"),
                ),
                nodes,
            ),
            _datatable("physical_sources", (("physical_id", "string"), ("model_id", "string")), mapping),
            "let physical_states = physical_sources",
            "| join kind=inner model_states on $left.model_id == $right.id",
            "| summarize rank = max(rank) by physical_id;",
            "let physical_nodes = physical_definitions",
            "| join kind=leftouter physical_states on $left.id == $right.physical_id",
            "| extend rank = toint(coalesce(rank, 0))",
            "| extend id = tolower(id), ['title'], subtitle = strcat(group_kind, ' / impact path'), "
            'state = case(rank == 3, "Unhealthy", rank == 2, "Degraded", rank == 1, "Healthy", "Unknown")',
            "| project id, ['title'], subtitle, mainstat = state, secondarystat = group_kind,",
            "arc__healthy = todouble(rank == 1), arc__degraded = todouble(rank == 2),",
            "arc__unhealthy = todouble(rank == 3), arc__unknown = todouble(rank == 0),",
            'color = case(rank == 3, "#F2495C", rank == 2, "#FF9830", rank == 1, "#73BF69", "#8E8E8E"),',
            'nodeRadius = case(group_kind == "impacted", 40, 52),',
            "highlighted = rank == 3, detail__state = state, detail__impact = \"Standard\",",
            "detail__resourceId = resource_id, detail__source = \"Five physical resources\";",
            "physical_nodes",
            "| project id, ['title'], subtitle, mainstat, secondarystat, arc__healthy, arc__degraded,",
            "arc__unhealthy, arc__unknown, color, nodeRadius, highlighted, detail__state,",
            "detail__impact, detail__resourceId, detail__source",
            "| extend as_of = $__timeTo()",
            "| order by secondarystat asc, id asc;",
        )
    )


def _physical_edges_query(model: HealthModel) -> str:
    _, mapping = _physical_graph_rows(model)
    return "\n".join(
        (
            "$model_evaluation",
            _datatable(
                "physical_edges",
                (("id", "string"), ("source", "string"), ("target", "string"), ("label", "string")),
                _physical_edges(model),
            ),
            _datatable("physical_sources", (("physical_id", "string"), ("model_id", "string")), mapping),
            "let physical_states = physical_sources",
            "| join kind=inner model_states on $left.model_id == $right.id",
            "| summarize rank = max(rank) by physical_id;",
            "physical_edges",
            "| join kind=inner (physical_states | project source = physical_id, effective_rank = rank) on source",
            "| extend impact = \"Standard\"",
            "| project id = tolower(id), source = tolower(source), target = tolower(target), mainstat = label,",
            'secondarystat = impact, effective_rank,',
            *_dynamic_edge_style(),
            ', detail__impact = impact, detail__resourceId = "$hm_id"',
            "| extend as_of = $__timeTo()",
            "| order by source asc, target asc;",
        )
    )


def _app_topology_nodes_query() -> str:
    return "\n".join(
        (
            "let requests = materialize(AppRequests",
            "| where TimeGenerated > $__timeTo() - 15m and TimeGenerated <= $__timeTo()",
            '| where AppRoleName == "$app_role");',
            "let dependencies = materialize(AppDependencies",
            "| where TimeGenerated > $__timeTo() - 15m and TimeGenerated <= $__timeTo()",
            '| where AppRoleName == "$app_role");',
            "let caller_nodes = requests",
            "| summarize calls = count(), failures = countif(toint(ResultCode) >= 500) by caller_name = Name",
            "| extend id = tolower(strcat('caller-', tostring(hash(caller_name)))), ['title'] = caller_name,",
            "state_rank = toint(case(failures > 2, 3, failures > 0, 2, calls > 0, 1, 0)), "
            'resource_id = "$ai_resource"',
            "| project id, ['title'], state_rank, calls, failures, resource_id;",
            "let dependency_nodes = dependencies",
            "| where isnotempty(Target)",
            "| summarize calls = count(), failures = countif(Success == false) by target = Target",
            "| extend id = tolower(strcat('dependency-', tostring(hash(target)))), ['title'] = target,",
            "state_rank = toint(case(failures > 2, 3, failures > 0, 2, calls > 0, 1, 0)), "
            'resource_id = "$ai_resource"',
            "| project id, ['title'], state_rank, calls, failures, resource_id;",
            "let discovery = datatable(id:string, ['title']:string, state_rank:int, calls:long, "
            "failures:long, resource_id:string)",
            '["app-insights-discovery", "Discovered Application Topology", 0, 0, 0, "$ai_resource"];',
            "union discovery, caller_nodes, dependency_nodes",
            '| extend state = case(state_rank == 3, "Unhealthy", state_rank == 2, "Degraded", '
            'state_rank == 1, "Healthy", "Unknown")',
            "| project id = tolower(id), ['title'], subtitle = \"App Insights / Suppressed\", mainstat = state,",
            "secondarystat = strcat(tostring(calls), ' calls'),",
            "arc__healthy = todouble(state_rank == 1), arc__degraded = todouble(state_rank == 2),",
            "arc__unhealthy = todouble(state_rank == 3), arc__unknown = todouble(state_rank == 0),",
            'color = case(state_rank == 3, "#F2495C", state_rank == 2, "#FF9830", '
            'state_rank == 1, "#73BF69", "#8E8E8E"), nodeRadius = 38,',
            'highlighted = state_rank == 3, detail__state = state, detail__impact = "Suppressed",',
            'detail__resourceId = resource_id, detail__source = "Live Application Insights topology"',
            "| order by id asc;",
        )
    )


def _app_topology_edges_query() -> str:
    return "\n".join(
        (
            "let requests = materialize(AppRequests",
            "| where TimeGenerated > $__timeTo() - 15m and TimeGenerated <= $__timeTo()",
            '| where AppRoleName == "$app_role"',
            "| project OperationId, caller_name = Name);",
            "let dependencies = materialize(AppDependencies",
            "| where TimeGenerated > $__timeTo() - 15m and TimeGenerated <= $__timeTo()",
            '| where AppRoleName == "$app_role");',
            "let caller_edges = requests",
            "| summarize calls = count() by caller_name",
            "| project id = tolower(strcat('discovery-caller-', tostring(hash(caller_name)))),",
            'source = "app-insights-discovery", target = tolower(strcat("caller-", tostring(hash(caller_name)))),',
            'mainstat = "discovered", secondarystat = strcat(tostring(calls), " calls"),',
            'color = "#8E8E8E", thickness = 1, highlighted = false, strokeDasharray = "2 4",',
            'detail__impact = "Suppressed", detail__resourceId = "$ai_resource";',
            "let dependency_edges = dependencies",
            "| where isnotempty(Target)",
            "| summarize calls = count() by target = Target",
            "| project id = tolower(strcat('discovery-dependency-', tostring(hash(target)))),",
            'source = "app-insights-discovery", target = tolower(strcat("dependency-", tostring(hash(target)))),',
            'mainstat = "discovered", secondarystat = strcat(tostring(calls), " calls"),',
            'color = "#8E8E8E", thickness = 1, highlighted = false, strokeDasharray = "2 4",',
            'detail__impact = "Suppressed", detail__resourceId = "$ai_resource";',
            "let caller_dependency_edges = dependencies",
            "| where isnotempty(Target)",
            "| join kind=leftouter requests on OperationId",
            "| where isnotempty(caller_name)",
            "| summarize calls = count() by target = Target, caller_name",
            "| extend id = tolower(strcat('edge-discovery-', tostring(hash(strcat(caller_name, '|', target)))))",
            "| project id, source = tolower(strcat('caller-', tostring(hash(caller_name)))), "
            'target = tolower(strcat("dependency-", tostring(hash(target)))),',
            'mainstat = "discovered", secondarystat = strcat(tostring(calls), " calls"),',
            'color = "#8E8E8E", thickness = 1, highlighted = false, strokeDasharray = "2 4",',
            'detail__impact = "Suppressed", detail__resourceId = "$ai_resource";',
            "union caller_edges, dependency_edges, caller_dependency_edges",
            "| order by target asc;",
        )
    )


def _arg_nodes_query() -> str:
    modeled = (
        "$web_resource",
        "$mcp_resource",
        "$foundry_project_resource",
        "$foundry_account_resource",
        "$storage_resource",
        "$workspace_resource",
        "$ai_resource",
        "$hm_id",
    )
    modeled_list = ", ".join(_kql_string(value) for value in modeled)
    return "\n".join(
        (
            "resources",
            '| where resourceGroup =~ "$rg"',
            f'| extend classification = iff(tolower(id) in~ ({modeled_list}), "Modeled", "Supporting")',
            '| extend graph_id = replace_regex(tolower(strcat(type, "-", name)), @"[^a-z0-9]", "-")',
            "| project id = graph_id, node_title = name, subtitle = strcat(type, ' / ', classification),",
            "classification, resource_id = id",
            "| union (",
            "    resources",
            '    | where resourceGroup =~ "$rg"',
            f'    | extend classification = iff(tolower(id) in~ ({modeled_list}), "Modeled", "Supporting")',
            "    | summarize count() by classification",
            "    | project id = tolower(classification), node_title = classification,",
            '        subtitle = "Resource group classification", classification, '
            'resource_id = strcat("/subscriptions/", "$sub", "/resourceGroups/", "$rg")',
            ")",
            "| project id = tolower(id), ['title'] = node_title, subtitle,",
            'mainstat = classification, secondarystat = "ARG", arc__healthy = 0.0, arc__degraded = 0.0,',
            "arc__unhealthy = 0.0, arc__unknown = 1.0, "
            'color = case(classification == "Modeled", "#5794F2", "#8E8E8E"),',
            'nodeRadius = 30, highlighted = false, detail__state = "Unknown", detail__impact = classification,',
            "detail__resourceId = resource_id, detail__source = \"Azure Resource Graph\"",
            "| order by id asc",
        )
    )


def _arg_edges_query() -> str:
    modeled = (
        "$web_resource",
        "$mcp_resource",
        "$foundry_project_resource",
        "$foundry_account_resource",
        "$storage_resource",
        "$workspace_resource",
        "$ai_resource",
        "$hm_id",
    )
    modeled_list = ", ".join(_kql_string(value) for value in modeled)
    return "\n".join(
        (
            "resources",
            '| where resourceGroup =~ "$rg"',
            f'| extend classification = iff(tolower(id) in~ ({modeled_list}), "Modeled", "Supporting")',
            '| extend graph_id = replace_regex(tolower(strcat(type, "-", name)), @"[^a-z0-9]", "-")',
            "| extend resource_id = id",
            "| project id = strcat('arg-edge-', graph_id), source = graph_id, target = tolower(classification),",
            'mainstat = "belongs to", secondarystat = classification, '
            'color = case(classification == "Modeled", "#5794F2", "#8E8E8E"), thickness = 1,',
            'highlighted = false, strokeDasharray = case(classification == "Supporting", "2 4", ""),',
            "detail__impact = classification, detail__resourceId = resource_id",
        )
    )


def _audit_group_key(binding: SignalBinding) -> tuple[str, str, str]:
    signal = binding.signal.name
    if binding.entity.startswith("container-app") and signal == "cpu-percentage":
        return ("shared-web", signal, binding.route)
    if binding.entity.startswith("container-app") and signal == "availability-test":
        return ("shared-web-availability", signal, binding.route)
    if binding.entity.startswith("session-storage") and signal in {"availability", "end-to-end-latency"}:
        return ("shared-storage", signal, binding.route)
    if binding.entity in {"system-session-store", "system-apply-state"} and signal.endswith("-latency"):
        return ("shared-storage-latency-query", "latency", binding.route)
    return binding.entity, signal, binding.route


def _format_rule(rule: Rule | None) -> str:
    if not rule:
        return "-"
    return f"{rule.operator} {rule.threshold:g}"


def _audit_entries(model: HealthModel) -> tuple[tuple[AuditRow, tuple[SignalBinding, ...]], ...]:
    groups: dict[tuple[str, str, str], list[SignalBinding]] = {}
    for binding in model.bindings:
        groups.setdefault(_audit_group_key(binding), []).append(binding)
    entries = []
    for key in sorted(groups):
        bindings = tuple(groups[key])
        signal = bindings[0].signal
        entities = sorted({binding.entity for binding in bindings})
        resource = bindings[0].resource_variable or "workspace"
        entries.append(
            (
                AuditRow(
                    entity=", ".join(entities),
                    signal=signal.name,
                    source=signal.signal_kind,
                    resource=resource,
                    grain=signal.time_grain,
                    bindings=len(bindings),
                    degraded=_format_rule(signal.degraded),
                    unhealthy=_format_rule(signal.unhealthy),
                    route=signal.signal_kind,
                ),
                bindings,
            )
        )
    entries.append(
        (
            AuditRow(
                entity="foundry-account",
                signal="resource-health",
                source="ResourceHealth",
                resource="foundry_account_resource",
                grain="5m",
                bindings=0,
                degraded="Degraded",
                unhealthy="Unavailable",
                route="ResourceHealth",
            ),
            (),
        )
    )
    entries.sort(key=lambda entry: (entry[0].entity, entry[0].signal))
    rows = tuple(row for row, _ in entries)
    if len(rows) != AUDIT_ROW_COUNT:
        raise AssertionError(f"expected {AUDIT_ROW_COUNT} audit rows, got {len(rows)}")
    if sum(row.bindings for row in rows) != len(model.bindings):
        raise AssertionError("audit rows do not reconcile all signal bindings")
    return tuple(entries)


def audit_rows(model: HealthModel) -> tuple[AuditRow, ...]:
    return tuple(row for row, _ in _audit_entries(model))


def _audit_query(model: HealthModel) -> str:
    rows = []
    binding_rows = []
    for index, (row, bindings) in enumerate(_audit_entries(model), start=1):
        rows.append(
            [
                index,
                row.entity,
                row.signal,
                row.source,
                row.resource,
                row.grain,
                row.bindings,
                row.degraded,
                row.unhealthy,
                row.route,
            ]
        )
        binding_rows.extend(
            [index, _runtime_entity_id(binding.entity), binding.signal.name]
            for binding in bindings
        )
        if row.signal == "resource-health":
            binding_rows.append([index, "foundry-account", "resource-health"])
    return "\n".join(
        (
            "$model_evaluation",
            _datatable(
                "audit",
                (
                    ("row", "int"),
                    ("entity", "string"),
                    ("signal", "string"),
                    ("source", "string"),
                    ("resource", "string"),
                    ("grain", "string"),
                    ("bindings", "int"),
                    ("degraded_rule", "string"),
                    ("unhealthy_rule", "string"),
                    ("route", "string"),
                ),
                rows,
            ),
            _datatable(
                "audit_bindings",
                (("row", "int"), ("entity_id", "string"), ("signal_id", "string")),
                binding_rows,
            ),
            "let live_values = audit_bindings",
            "| join kind=inner direct_signals on entity_id, signal_id",
            "| summarize observed_value = strcat_array(make_set(observed_value), '; '),",
            "health_rank = max(rank) by row;",
            "audit",
            "| join kind=leftouter live_values on row",
            "| extend observed_value = coalesce(observed_value, 'No sample'),",
            "health_state = case(health_rank == 3, 'Unhealthy', health_rank == 2, 'Degraded',",
            "health_rank == 1, 'Healthy', 'Unknown')",
            "| extend as_of = $__timeTo()",
            "| project row, entity, signal, source, resource, grain, bindings, degraded_rule, "
            "unhealthy_rule, route, observed_value, health_state, as_of",
            "| order by row asc;",
        )
    )


def _datasource() -> dict:
    return {"type": DATASOURCE_TYPE, "uid": DATASOURCE_UID}


def _compact_kql(query: str) -> str:
    return " ".join(query.split())


def _log_target(ref_id: str, query: str) -> dict:
    return {
        "datasource": _datasource(),
        "queryType": "Azure Log Analytics",
        "refId": ref_id,
        "subscription": TOKENS["SUBSCRIPTION_ID"],
        "azureLogAnalytics": {
            "dashboardTime": False,
            "query": _compact_kql(query),
            "resources": [TOKENS["WORKSPACE_RESOURCE_ID"]],
            "resultFormat": "table",
        },
    }


def _arg_target(ref_id: str, query: str) -> dict:
    return {
        "datasource": _datasource(),
        "queryType": "Azure Resource Graph",
        "refId": ref_id,
        "subscriptions": [TOKENS["SUBSCRIPTION_ID"]],
        "azureResourceGraph": {"query": _compact_kql(query), "resultFormat": "table"},
    }


def _field_config(with_links: bool = True) -> dict:
    links = []
    if with_links:
        links = [
            {
                "targetBlank": True,
                "title": "Open Azure resource",
                "url": "https://portal.azure.com/#resource${__data.fields.detail__resourceId}",
            }
        ]
    arc_fields = (
        ("arc__healthy", "Healthy", STATE_COLORS["Healthy"]),
        ("arc__degraded", "Degraded", STATE_COLORS["Degraded"]),
        ("arc__unhealthy", "Unhealthy", STATE_COLORS["Unhealthy"]),
        ("arc__unknown", "Unknown", STATE_COLORS["Unknown"]),
    )
    return {
        "defaults": {
            "color": {"mode": "fixed", "fixedColor": "#5794F2"},
            "links": links,
            "mappings": [],
            "thresholds": {"mode": "absolute", "steps": [{"color": "#73BF69", "value": None}]},
        },
        "overrides": [
            {
                "matcher": {"id": "byName", "options": field},
                "properties": [
                    {"id": "displayName", "value": display_name},
                    {"id": "color", "value": {"mode": "fixed", "fixedColor": color}},
                ],
            }
            for field, display_name, color in arc_fields
        ],
    }


def _node_graph_panel(
    panel_id: int,
    title: str,
    description: str,
    nodes_query: str,
    edges_query: str,
    *,
    x: int,
    y: int,
    w: int = 12,
    h: int = 16,
    resource_graph: bool = False,
) -> dict:
    target_factory = _arg_target if resource_graph else _log_target
    return {
        "datasource": _datasource(),
        "description": description,
        "fieldConfig": _field_config(),
        "gridPos": {"h": h, "w": w, "x": x, "y": y},
        "id": panel_id,
        "options": {
            "zoomMode": "cooperative",
            "layoutAlgorithm": "layered",
            "nodes": {
                "mainStatUnit": "none",
                "secondaryStatUnit": "none",
                "arcs": [
                    {"field": "arc__healthy", "color": STATE_COLORS["Healthy"]},
                    {"field": "arc__degraded", "color": STATE_COLORS["Degraded"]},
                    {"field": "arc__unhealthy", "color": STATE_COLORS["Unhealthy"]},
                    {"field": "arc__unknown", "color": STATE_COLORS["Unknown"]},
                ],
            },
            "edges": {"mainStatUnit": "none", "secondaryStatUnit": "none"},
        },
        "pluginVersion": "13.3.2",
        "targets": [target_factory(NODE_TARGET, nodes_query), target_factory(EDGE_TARGET, edges_query)],
        "title": title,
        "type": "nodeGraph",
    }


def _static_stat_panel(panel_id: int, title: str, value: int, x: int) -> dict:
    return {
        "datasource": _datasource(),
        "fieldConfig": {"defaults": {"color": {"mode": "fixed", "fixedColor": "#5794F2"}}, "overrides": []},
        "gridPos": {"h": 4, "w": 3, "x": x, "y": 0},
        "id": panel_id,
        "options": {
            "colorMode": "value",
            "graphMode": "none",
            "justifyMode": "center",
            "orientation": "auto",
            "reduceOptions": {"calcs": ["lastNotNull"], "fields": "", "values": False},
            "textMode": "value",
        },
        "pluginVersion": "13.3.2",
        "targets": [
            _log_target(
                "stat",
                f'print value = {value} | extend as_of = $__timeTo() | project value, as_of;',
            )
        ],
        "title": title,
        "type": "stat",
    }


def _core_stat_panel(model: HealthModel) -> dict:
    query = "\n".join(
        (
            "$model_evaluation",
            "model_states",
            '| where id == "$hm_name"',
            "| project value = rank, as_of = $__timeTo();",
        )
    )
    panel = _static_stat_panel(1, "CORE rank at picker end", 0, 0)
    panel["targets"] = [_log_target("rank", query)]
    panel["fieldConfig"]["defaults"].update(
        {
            "mappings": [
                {"options": {"0": {"color": STATE_COLORS["Unknown"], "text": "Unknown"}}, "type": "value"},
                {"options": {"1": {"color": STATE_COLORS["Healthy"], "text": "Healthy"}}, "type": "value"},
                {"options": {"2": {"color": STATE_COLORS["Degraded"], "text": "Degraded"}}, "type": "value"},
                {"options": {"3": {"color": STATE_COLORS["Unhealthy"], "text": "Unhealthy"}}, "type": "value"},
            ],
            "thresholds": {
                "mode": "absolute",
                "steps": [
                    {"color": STATE_COLORS["Unknown"], "value": None},
                    {"color": STATE_COLORS["Healthy"], "value": 1},
                    {"color": STATE_COLORS["Degraded"], "value": 2},
                    {"color": STATE_COLORS["Unhealthy"], "value": 3},
                ],
            },
        }
    )
    return panel


def _audit_panel(model: HealthModel) -> dict:
    return {
        "datasource": _datasource(),
        "description": "39 live audited signal states.",
        "custom": {"auditRowCount": AUDIT_ROW_COUNT},
        "fieldConfig": {
            "defaults": {
                "custom": {"align": "auto", "cellOptions": {"type": "auto"}, "inspect": False},
                "mappings": [],
                "thresholds": {"mode": "absolute", "steps": [{"color": "#73BF69", "value": None}]},
            },
            "overrides": [
                {
                    "matcher": {"id": "byName", "options": "health_state"},
                    "properties": [
                        {
                            "id": "mappings",
                            "value": [
                                {
                                    "type": "value",
                                    "options": {
                                        state: {"color": STATE_COLORS[state], "text": state}
                                        for state in ("Healthy", "Degraded", "Unhealthy", "Unknown")
                                    },
                                }
                            ],
                        }
                    ],
                }
            ],
        },
        "gridPos": {"h": 24, "w": 24, "x": 0, "y": 78},
        "id": 90,
        "options": {
            "cellHeight": "sm",
            "footer": {"countRows": True, "fields": "", "reducer": ["sum"], "show": True},
            "showHeader": True,
            "sortBy": [{"desc": False, "displayName": "row"}],
        },
        "pluginVersion": "13.3.2",
        "targets": [_log_target("audit", _audit_query(model))],
        "title": "39-signal audit",
        "type": "table",
    }


def _templating(model: HealthModel = MODEL) -> dict:
    constant_variables = [
        ("sub", "Subscription", TOKENS["SUBSCRIPTION_ID"]),
        ("rg", "Resource group", TOKENS["RESOURCE_GROUP"]),
        ("workspace_resource", "Workspace resource", TOKENS["WORKSPACE_RESOURCE_ID"]),
        ("ai_resource", "Application Insights resource", TOKENS["WORKSPACE_RESOURCE_ID"]),
        ("web_resource", "Web Container App", RESOURCE_IDS["WEB_CONTAINER_APP_RESOURCE_ID"]),
        ("mcp_resource", "MCP Container App", RESOURCE_IDS["MCP_CONTAINER_APP_RESOURCE_ID"]),
        ("foundry_project_resource", "Foundry project", RESOURCE_IDS["FOUNDRY_PROJECT_RESOURCE_ID"]),
        ("foundry_account_resource", "Foundry account", RESOURCE_IDS["FOUNDRY_ACCOUNT_RESOURCE_ID"]),
        ("storage_resource", "Sessions storage", RESOURCE_IDS["SESSIONS_STORAGE_RESOURCE_ID"]),
        ("hm_id", "Health model resource", RESOURCE_IDS["HEALTH_MODEL_RESOURCE_ID"]),
        ("hm_name", "Health model", TOKENS["HEALTH_MODEL_NAME"]),
        ("app_role", "Application role", TOKENS["APP_ROLE_NAME"]),
        ("availability_name", "Home availability test", TOKENS["HOME_AVAILABILITY_TEST_NAME"]),
        ("mcp_availability_name", "MCP availability test", TOKENS["MCP_AVAILABILITY_TEST_NAME"]),
    ]
    variables = [
        {
            "current": {},
            "hide": 0,
            "includeAll": False,
            "label": "Datasource",
            "multi": False,
            "name": "am_ds",
            "options": [],
            "query": DATASOURCE_TYPE,
            "queryValue": "",
            "refresh": 1,
            "regex": "",
            "skipUrlSync": False,
            "type": "datasource",
        }
    ]
    for name, label, value in constant_variables:
        variables.append(
            {
                "current": {"selected": True, "text": value, "value": value},
                "hide": 2,
                "label": label,
                "name": name,
                "query": value,
                "skipUrlSync": True,
                "type": "constant",
            }
        )
    variables.append(
        {
            "hide": 2,
            "label": "Health model evaluation",
            "name": "model_evaluation",
            "query": _compact_kql(_rollup_prefix(model)),
            "skipUrlSync": True,
            "type": "constant",
        }
    )
    variables.append(
        {
            "current": {
                "selected": True,
                "text": "Run a Task",
                "value": "flow-run-agent-tasks",
            },
            "hide": 0,
            "includeAll": False,
            "label": "Flow",
            "multi": False,
            "name": "flow",
            "options": [
                {"selected": False, "text": "All", "value": "All"},
                {"selected": False, "text": "View a health model", "value": "flow-view-health-model"},
                {"selected": False, "text": "Send a health report", "value": "flow-send-health-reports"},
                {"selected": True, "text": "Run a Task", "value": "flow-run-agent-tasks"},
                {
                    "selected": False,
                    "text": "Apply approved changes",
                    "value": "flow-apply-health-model-changes",
                },
                {"selected": False, "text": "Platform context", "value": "platform-context"},
            ],
            "query": (
                "All,View a health model : flow-view-health-model,"
                "Send a health report : flow-send-health-reports,Run a Task : flow-run-agent-tasks,"
                "Apply approved changes : flow-apply-health-model-changes,"
                "Platform context : platform-context"
            ),
            "skipUrlSync": False,
            "type": "custom",
        }
    )
    return {"list": variables}


def build_dashboard(model: HealthModel = MODEL) -> dict:
    if len(model.entities) != 27 or len(model.relationships) != 26 or len(model.bindings) != 47:
        raise ValueError("the dashboard model must hold 27 authored entities, 26 relationships and 47 signal bindings")
    audit_rows(model)
    graph_panels = [
        _node_graph_panel(
            10,
            "1. Full CORE health model",
            "Exact 27/26 AHM rollup.",
            _full_nodes_query(model),
            _full_edges_query(model),
            x=0,
            y=4,
            w=24,
            h=20,
        ),
        _node_graph_panel(
            11,
            "2. Flow signal explorer",
            "Flow-to-signal root-cause drilldown.",
            _flow_nodes_query(model),
            _flow_edges_query(model),
            x=0,
            y=24,
            w=24,
            h=20,
        ),
        _node_graph_panel(
            12,
            "3. Five physical resources",
            "Five resources to impacted systems and flows.",
            _physical_nodes_query(model),
            _physical_edges_query(model),
            x=0,
            y=44,
            h=16,
        ),
        _node_graph_panel(
            13,
            "4. Live App Insights topology",
            "Live caller/callee topology; Suppressed.",
            _app_topology_nodes_query(),
            _app_topology_edges_query(),
            x=12,
            y=44,
            h=16,
        ),
        _node_graph_panel(
            14,
            "5. Resource group inventory",
            "RG resources: modeled/supporting.",
            _arg_nodes_query(),
            _arg_edges_query(),
            x=0,
            y=60,
            w=24,
            h=18,
            resource_graph=True,
        ),
    ]
    return {
        "annotations": {"list": []},
        "description": "Generated health graph.",
        "editable": True,
        "fiscalYearStartMonth": 0,
        "graphTooltip": 1,
        "id": None,
        "links": [],
        "liveNow": False,
        "panels": [
            _core_stat_panel(model),
            {
                "gridPos": {"h": 4, "w": 12, "x": 12, "y": 0},
                "id": 2,
                "options": {
                    "mode": "markdown",
                    "content": (
                        "### CORE health model\n"
                        "Raw telemetry uses 1m/5m/15m grains at the picker end. Use **Flow** for one journey and "
                        "signal leaves; colors show AHM state. Discovery and inventory are supplemental; missing "
                        "metric routes remain Unknown. The audit joins live values and state."
                    ),
                },
                "pluginVersion": "13.3.2",
                "title": "About this dashboard",
                "type": "text",
            },
            _static_stat_panel(3, "Authored entities / 27", len(model.entities), 3),
            _static_stat_panel(4, "Relationships / 26", len(model.relationships), 6),
            _static_stat_panel(5, "Signal evaluations", len(model.bindings), 9),
            *graph_panels,
            _audit_panel(model),
        ],
        "refresh": "1m",
        "schemaVersion": 39,
        "tags": ["azure-health-model", "core", "generated"],
        "templating": _templating(model),
        "time": {"from": "now-15m", "to": "now"},
        "timepicker": {"refresh_intervals": ["1m", "5m", "15m"], "time_options": ["15m", "1h", "6h", "24h"]},
        "timezone": "utc",
        "title": "CORE health model",
        "uid": "core-health-model",
        "version": 1,
        "weekStart": "",
    }


def render_dashboard(model: HealthModel = MODEL) -> str:
    return json.dumps(build_dashboard(model), sort_keys=True, ensure_ascii=True, separators=(",", ":")) + "\n"


def write_dashboard(path: Path = DASHBOARD_PATH, *, check: bool = False) -> bool:
    rendered = render_dashboard()
    if check:
        return path.is_file() and path.read_text(encoding="utf-8") == rendered
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(rendered, encoding="utf-8")
    return True


def main() -> int:
    parser = argparse.ArgumentParser(description="Generate the tokenized CORE Grafana health-model dashboard.")
    parser.add_argument("--check", action="store_true", help="fail instead of writing when the dashboard is stale")
    parser.add_argument("--output", type=Path, default=DASHBOARD_PATH, help="dashboard output path")
    args = parser.parse_args()
    if not write_dashboard(args.output, check=args.check):
        parser.error(f"generated dashboard is stale: {args.output}")
    if args.check:
        print(f"fresh: {args.output.relative_to(ROOT)}")
    else:
        print(f"wrote: {args.output.relative_to(ROOT)}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
