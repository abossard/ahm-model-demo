#!/usr/bin/env python3
from __future__ import annotations

import argparse
import hashlib
import json
import math
import re
import subprocess
import sys
from collections import Counter, defaultdict
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Iterable, Mapping, Sequence


SOURCE_NAMES = ("requests", "dependencies", "traces", "exceptions")
APP_INSIGHTS_TABLES = dict(zip(SOURCE_NAMES, SOURCE_NAMES))
WORKSPACE_TABLES = {
    "requests": "AppRequests",
    "dependencies": "AppDependencies",
    "traces": "AppTraces",
    "exceptions": "AppExceptions",
}
GUID_PATTERN = re.compile(
    r"(?i)\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b"
)
HOME_PATH_PATTERN = re.compile(
    r"(?i)(?:[A-Z]:\\Users\\[^\\/\s]+|/(?:Users|home)/[^/\s]+)"
)
TILDE_PATH_PATTERN = re.compile(r"~/(?:\.[^/\s]+|[^/\s]+)(?:/[^\s|]*)?")
FOUNDRY_SUBDOMAIN_PATTERN = re.compile(
    r"(?i)(?<=://)[a-z0-9-]+(?=(?:\.[a-z0-9-]+)*\.(?:ai-foundry|openai|cognitiveservices)\.azure\.com\b)"
)
FOUNDRY_SERVICES_PATTERN = re.compile(
    r"(?i)(?<=://)[a-z0-9-]+(?=\.services\.ai\.azure\.com\b)"
)
IDENTIFIER_FIELDS = {
    "operation_id",
    "operationid",
    "parent_id",
    "session",
    "session_id",
    "sessionid",
    "telemetry_id",
}


class ExportError(RuntimeError):
    pass


@dataclass(frozen=True)
class QueryTarget:
    backend: str
    identifier: str
    subscription_id: str


@dataclass(frozen=True)
class RedactionContext:
    exact: tuple[tuple[str, str], ...] = ()


def run_json_command(
    command: Sequence[str],
    *,
    cwd: Path | None = None,
    error_label: str = "command",
) -> Any:
    completed = subprocess.run(
        list(command),
        cwd=str(cwd) if cwd else None,
        text=True,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        check=False,
    )
    if completed.returncode != 0:
        detail = completed.stderr.strip() or completed.stdout.strip() or "no error text"
        raise ExportError(f"{error_label} failed with exit code {completed.returncode}: {detail}")
    try:
        return json.loads(completed.stdout)
    except json.JSONDecodeError as exc:
        raise ExportError(f"{error_label} returned invalid JSON: {exc}") from exc


def read_azd_values(azd_dir: Path) -> dict[str, Any]:
    values = run_json_command(
        ["azd", "env", "get-values", "--output", "json"],
        cwd=azd_dir,
        error_label="azd environment lookup",
    )
    if not isinstance(values, dict):
        raise ExportError("azd environment lookup did not return an object")
    return values


def read_active_subscription() -> str:
    value = run_json_command(
        ["az", "account", "show", "--output", "json"],
        error_label="Azure account lookup",
    )
    subscription_id = case_insensitive_get(value, "id")
    if not isinstance(subscription_id, str) or not subscription_id:
        raise ExportError("Azure account lookup did not return a subscription ID")
    return subscription_id


def case_insensitive_get(value: Any, key: str) -> Any:
    if not isinstance(value, Mapping):
        return None
    wanted = key.casefold()
    for candidate, result in value.items():
        if str(candidate).casefold() == wanted:
            return result
    return None


def object_list(value: Any) -> list[dict[str, Any]]:
    if isinstance(value, dict):
        return [dict(value)]
    if isinstance(value, list):
        return [dict(item) for item in value if isinstance(item, Mapping)]
    raise ExportError("Azure CLI resource lookup returned an unsupported JSON shape")


def get_environment_value(env: Mapping[str, Any], *names: str) -> str | None:
    for name in names:
        value = env.get(name)
        if isinstance(value, str) and value:
            return value
    return None


def build_redaction_context(
    env: Mapping[str, Any],
    *,
    resource_group: str | None = None,
    subscription_id: str | None = None,
) -> RedactionContext:
    values = [
        (subscription_id, "[subscription-id]"),
        (get_environment_value(env, "AZURE_SUBSCRIPTION_ID"), "[subscription-id]"),
        (get_environment_value(env, "ENTRA_TENANT_ID", "AZURE_TENANT_ID", "TENANT_ID"), "[tenant-id]"),
        (resource_group, "[resource-group]"),
        (get_environment_value(env, "AZURE_RESOURCE_GROUP"), "[resource-group]"),
        (get_environment_value(env, "FOUNDRY_ACCOUNT_NAME", "AI_FOUNDRY_ACCOUNT_NAME"), "[foundry-account]"),
    ]
    endpoint = get_environment_value(env, "FOUNDRY_PROJECT_ENDPOINT", "FOUNDRY_ENDPOINT")
    if endpoint:
        match = re.search(r"(?i)https?://([a-z0-9-]+)\.", endpoint)
        if match:
            values.append((match.group(1), "[foundry-account]"))

    exact: list[tuple[str, str]] = []
    seen: set[tuple[str, str]] = set()
    for secret, replacement in values:
        if not isinstance(secret, str) or len(secret) < 3:
            continue
        item = (secret, replacement)
        if item not in seen:
            exact.append(item)
            seen.add(item)
    exact.sort(key=lambda item: len(item[0]), reverse=True)
    return RedactionContext(tuple(exact))


def stable_token(value: str, prefix: str) -> str:
    digest = hashlib.sha256(value.encode("utf-8")).hexdigest()[:8]
    return f"{prefix}-{digest}"


def redact_text(value: str, context: RedactionContext) -> str:
    result = value
    for secret, replacement in context.exact:
        result = re.sub(re.escape(secret), replacement, result, flags=re.IGNORECASE)
    result = HOME_PATH_PATTERN.sub("[home-path]", result)
    result = TILDE_PATH_PATTERN.sub("[home-path]", result)
    result = FOUNDRY_SERVICES_PATTERN.sub("[foundry-account]", result)
    result = FOUNDRY_SUBDOMAIN_PATTERN.sub("[foundry-account]", result)
    return GUID_PATTERN.sub(
        lambda match: stable_token(match.group(0).lower(), "guid"),
        result,
    )


def redact_structure(value: Any, context: RedactionContext) -> Any:
    if isinstance(value, str):
        return redact_text(value, context)
    if isinstance(value, list):
        return [redact_structure(item, context) for item in value]
    if isinstance(value, tuple):
        return [redact_structure(item, context) for item in value]
    if isinstance(value, Mapping):
        return {
            redact_text(str(key), context): redact_structure(item, context)
            for key, item in value.items()
        }
    return value


def sanitize_report(value: Any, context: RedactionContext) -> Any:
    def walk(item: Any, field_name: str | None = None) -> Any:
        if isinstance(item, str):
            if field_name and field_name.casefold() in IDENTIFIER_FIELDS:
                return stable_token(item, "id")
            return redact_text(item, context)
        if isinstance(item, list):
            return [walk(child) for child in item]
        if isinstance(item, tuple):
            return [walk(child) for child in item]
        if isinstance(item, Mapping):
            return {
                redact_text(str(key), context): walk(child, str(key))
                for key, child in item.items()
            }
        return item

    return walk(value)


def parse_kql_response(payload: Any) -> list[dict[str, Any]]:
    if isinstance(payload, list):
        return [dict(row) for row in payload if isinstance(row, Mapping)]
    if not isinstance(payload, Mapping):
        raise ExportError("KQL response did not use a supported JSON shape")

    tables = payload.get("tables")
    if not isinstance(tables, list):
        raise ExportError("KQL response did not contain tables or rows")

    parsed: list[dict[str, Any]] = []
    for table in tables:
        if not isinstance(table, Mapping):
            continue
        columns = table.get("columns")
        rows = table.get("rows")
        if not isinstance(columns, list) or not isinstance(rows, list):
            continue
        names = [
            str(column.get("name"))
            for column in columns
            if isinstance(column, Mapping) and column.get("name") is not None
        ]
        for row in rows:
            if isinstance(row, list):
                parsed.append(dict(zip(names, row)))
    return parsed


def parse_schema(payload: Any) -> list[dict[str, str]]:
    result = []
    for row in parse_kql_response(payload):
        name = row.get("ColumnName") or row.get("columnName")
        data_type = row.get("ColumnType") or row.get("DataType") or row.get("dataType")
        if isinstance(name, str) and isinstance(data_type, str):
            result.append({"name": name, "type": data_type})
    return result


def kql_string(value: str) -> str:
    if any(ord(character) < 32 for character in value):
        raise ValueError("KQL string values must not contain control characters")
    return "'" + value.replace("'", "''") + "'"


def _projected_branch(
    backend: str,
    source: str,
    *,
    hours: int,
) -> str:
    table = (
        APP_INSIGHTS_TABLES[source]
        if backend == "app_insights"
        else WORKSPACE_TABLES[source]
    )
    timestamp = "timestamp" if backend == "app_insights" else "TimeGenerated"
    session = "session_Id" if backend == "app_insights" else "SessionId"
    operation = "operation_Id" if backend == "app_insights" else "OperationId"
    operation_name = "operation_Name" if backend == "app_insights" else "OperationName"
    role = "cloud_RoleName" if backend == "app_insights" else "AppRoleName"
    properties = "customDimensions" if backend == "app_insights" else "Properties"
    measurements = "customMeasurements" if backend == "app_insights" else "Measurements"

    common = (
        f"{table}\n"
        f"| where {timestamp} > ago({hours}h)\n"
        f"| extend MatchText = strcat("
        f'tostring({role}), " ", tostring({operation_name}), " ", '
    )
    if source == "requests":
        match_fields = (
            "tostring(name), \" \", tostring(url), \" \", tostring(customDimensions)"
            if backend == "app_insights"
            else "tostring(Name), \" \", tostring(Url), \" \", tostring(Properties)"
        )
        name = "name" if backend == "app_insights" else "Name"
        url = "url" if backend == "app_insights" else "Url"
        duration = "duration" if backend == "app_insights" else "DurationMs"
        code = "resultCode" if backend == "app_insights" else "ResultCode"
        success = "success" if backend == "app_insights" else "Success"
        telemetry_id = "id" if backend == "app_insights" else "Id"
        project = (
            f'Timestamp={timestamp}, Source="{source}", TelemetryId=tostring({telemetry_id}), '
            f"Session=tostring({session}), OperationId=tostring({operation}), "
            f"OperationName=tostring({operation_name}), Name=tostring({name}), "
            f"Url=tostring({url}), Target=\"\", Data=\"\", Message=\"\", "
            f"DurationMs=toreal({duration}), ResultCode=tostring({code}), "
            f"Success=tostring({success}), Severity=\"\", AppRole=tostring({role}), "
            f"DependencyType=\"\", Properties={properties}, Measurements={measurements}, "
            f"MatchText=MatchText"
        )
    elif source == "dependencies":
        match_fields = (
            "tostring(name), \" \", tostring(target), \" \", tostring(data), \" \", tostring(customDimensions)"
            if backend == "app_insights"
            else "tostring(Name), \" \", tostring(Target), \" \", tostring(Data), \" \", tostring(Properties)"
        )
        name = "name" if backend == "app_insights" else "Name"
        target = "target" if backend == "app_insights" else "Target"
        data = "data" if backend == "app_insights" else "Data"
        dependency_type = "type" if backend == "app_insights" else "DependencyType"
        duration = "duration" if backend == "app_insights" else "DurationMs"
        code = "resultCode" if backend == "app_insights" else "ResultCode"
        success = "success" if backend == "app_insights" else "Success"
        telemetry_id = "id" if backend == "app_insights" else "Id"
        project = (
            f'Timestamp={timestamp}, Source="{source}", TelemetryId=tostring({telemetry_id}), '
            f"Session=tostring({session}), OperationId=tostring({operation}), "
            f"OperationName=tostring({operation_name}), Name=tostring({name}), "
            f"Url=\"\", Target=tostring({target}), Data=tostring({data}), Message=\"\", "
            f"DurationMs=toreal({duration}), ResultCode=tostring({code}), "
            f"Success=tostring({success}), Severity=\"\", AppRole=tostring({role}), "
            f"DependencyType=tostring({dependency_type}), Properties={properties}, "
            f"Measurements={measurements}, MatchText=MatchText"
        )
    elif source == "traces":
        match_fields = (
            "tostring(message), \" \", tostring(customDimensions)"
            if backend == "app_insights"
            else "tostring(Message), \" \", tostring(Properties)"
        )
        message = "message" if backend == "app_insights" else "Message"
        severity = "severityLevel" if backend == "app_insights" else "SeverityLevel"
        project = (
            f'Timestamp={timestamp}, Source="{source}", TelemetryId="", '
            f"Session=tostring({session}), OperationId=tostring({operation}), "
            f"OperationName=tostring({operation_name}), Name=\"\", Url=\"\", Target=\"\", "
            f'Data="", Message=tostring({message}), DurationMs=real(null), '
            f"ResultCode=\"\", Success=\"\", Severity=tostring({severity}), "
            f'AppRole=tostring({role}), DependencyType="", Properties={properties}, '
            f"Measurements={measurements}, MatchText=MatchText"
        )
    else:
        if backend == "app_insights":
            match_fields = (
                "tostring(message), \" \", tostring(outerMessage), \" \", "
                "tostring(innermostMessage), \" \", tostring(type), \" \", "
                "tostring(customDimensions)"
            )
            message_fields = 'strcat(tostring(message), " ", tostring(outerMessage), " ", tostring(innermostMessage))'
            severity = "severityLevel"
        else:
            match_fields = (
                "tostring(Message), \" \", tostring(OuterMessage), \" \", "
                "tostring(InnermostMessage), \" \", tostring(ExceptionType), \" \", "
                "tostring(Properties)"
            )
            message_fields = (
                'strcat(tostring(Message), " ", tostring(OuterMessage), " ", '
                "tostring(InnermostMessage))"
            )
            severity = "SeverityLevel"
        project = (
            f'Timestamp={timestamp}, Source="{source}", TelemetryId="", '
            f"Session=tostring({session}), OperationId=tostring({operation}), "
            f"OperationName=tostring({operation_name}), Name=\"\", Url=\"\", Target=\"\", "
            f'Data="", Message={message_fields}, DurationMs=real(null), '
            f"ResultCode=\"\", Success=\"\", Severity=tostring({severity}), "
            f'AppRole=tostring({role}), DependencyType="", Properties={properties}, '
            f"Measurements={measurements}, MatchText=MatchText"
        )

    return f"{common}{match_fields})\n| project {project}\n"


def build_telemetry_union(backend: str, hours: int) -> str:
    if backend not in {"app_insights", "workspace"}:
        raise ValueError(f"Unsupported query backend: {backend}")
    if hours <= 0:
        raise ValueError("hours must be greater than zero")
    branches = ",\n".join(
        f"(\n{_projected_branch(backend, source, hours=hours).rstrip()}\n)"
        for source in SOURCE_NAMES
    )
    return (
        'let Wanted = dynamic(["decgenui-lab", "a2ui-builder-agent"]);\n'
        f"union isfuzzy=true\n{branches}\n"
    )


def _scope_filter(session_id: str | None) -> str:
    clauses = ["| where MatchText has_any (Wanted)"]
    if session_id:
        literal = kql_string(session_id)
        clauses.append(
            f"| where Session == {literal} or tostring(Properties) contains {literal}"
        )
    return "\n".join(clauses)


def build_inventory_query(backend: str, hours: int) -> str:
    return (
        build_telemetry_union(backend, hours)
        + "| summarize Total=count(), Matching=countif(MatchText has_any (Wanted)), "
        + "Sessions=dcountif(Session, MatchText has_any (Wanted) and isnotempty(Session)) by Source\n"
        + "| order by Source asc"
    )


def build_metrics_query(backend: str, hours: int, session_id: str | None) -> str:
    return (
        build_telemetry_union(backend, hours)
        + _scope_filter(session_id)
        + "\n| summarize Records=count(), Sessions=dcount(Session), "
        + "Operations=dcount(OperationId), "
        + "P50Ms=round(percentile(DurationMs, 50), 2), "
        + "P95Ms=round(percentile(DurationMs, 95), 2) by Source\n"
        + "| order by Source asc"
    )


def build_status_query(backend: str, hours: int, session_id: str | None) -> str:
    return (
        build_telemetry_union(backend, hours)
        + _scope_filter(session_id)
        + '\n| where Source == "requests"\n'
        + "| summarize Requests=count() by ResultCode, Success\n"
        + "| order by Requests desc, ResultCode asc"
    )


def build_events_query(
    backend: str,
    hours: int,
    session_id: str | None,
    limit: int,
) -> str:
    if limit <= 0:
        raise ValueError("limit must be greater than zero")
    return (
        build_telemetry_union(backend, hours)
        + _scope_filter(session_id)
        + "\n| project-away MatchText\n"
        + f"| order by Timestamp asc\n| take {limit}"
    )


def discover_target(
    *,
    app_id: str | None,
    workspace_id: str | None,
    resource_group: str | None,
    subscription_id: str | None,
    env: Mapping[str, Any],
) -> QueryTarget:
    if app_id and workspace_id:
        raise ExportError("Use either --app-id or --workspace-id, not both")

    subscription = (
        subscription_id
        or get_environment_value(env, "AZURE_SUBSCRIPTION_ID")
        or read_active_subscription()
    )
    if app_id:
        return QueryTarget("app_insights", app_id, subscription)
    if workspace_id:
        return QueryTarget("workspace", workspace_id, subscription)

    group = resource_group or get_environment_value(env, "AZURE_RESOURCE_GROUP")
    if not group:
        raise ExportError("Set --resource-group or provide AZURE_RESOURCE_GROUP through azd")

    components = object_list(
        run_json_command(
            [
                "az",
                "monitor",
                "app-insights",
                "component",
                "show",
                "--resource-group",
                group,
                "--subscription",
                subscription,
                "--output",
                "json",
            ],
            error_label="Application Insights component discovery",
        )
    )
    if len(components) > 1:
        raise ExportError(
            "Application Insights discovery found multiple components; supply --app-id or --workspace-id"
        )

    if components:
        component = components[0]
        resource_id = case_insensitive_get(component, "id")
        if not isinstance(resource_id, str) or not resource_id:
            raise ExportError("Application Insights component discovery did not return a resource ID")
        resource = run_json_command(
            [
                "az",
                "resource",
                "show",
                "--ids",
                resource_id,
                "--api-version",
                "2020-02-02",
                "--subscription",
                subscription,
                "--output",
                "json",
            ],
            error_label="Application Insights resource lookup",
        )
        properties = case_insensitive_get(resource, "properties")
        workspace_resource_id = case_insensitive_get(properties, "workspaceResourceId")
        if isinstance(workspace_resource_id, str) and workspace_resource_id:
            workspace = run_json_command(
                [
                    "az",
                    "monitor",
                    "log-analytics",
                    "workspace",
                    "show",
                    "--ids",
                    workspace_resource_id,
                    "--subscription",
                    subscription,
                    "--output",
                    "json",
                ],
                error_label="Log Analytics workspace lookup",
            )
            customer_id = case_insensitive_get(workspace, "customerId")
            if not isinstance(customer_id, str) or not customer_id:
                raise ExportError("Log Analytics workspace lookup did not return a customer ID")
            return QueryTarget("workspace", customer_id, subscription)

        discovered_app_id = case_insensitive_get(component, "appId")
        if not isinstance(discovered_app_id, str) or not discovered_app_id:
            raise ExportError("Application Insights component discovery did not return an app ID")
        return QueryTarget("app_insights", discovered_app_id, subscription)

    workspaces = object_list(
        run_json_command(
            [
                "az",
                "monitor",
                "log-analytics",
                "workspace",
                "list",
                "--resource-group",
                group,
                "--subscription",
                subscription,
                "--output",
                "json",
            ],
            error_label="Log Analytics workspace discovery",
        )
    )
    if len(workspaces) != 1:
        raise ExportError(
            "Resource discovery found no unique Application Insights component or Log Analytics workspace"
        )
    customer_id = case_insensitive_get(workspaces[0], "customerId")
    if not isinstance(customer_id, str) or not customer_id:
        raise ExportError("Log Analytics workspace discovery did not return a customer ID")
    return QueryTarget("workspace", customer_id, subscription)


def run_kql(target: QueryTarget, query: str, hours: int) -> Any:
    if target.backend == "workspace":
        return run_json_command(
            [
                "az",
                "monitor",
                "log-analytics",
                "query",
                "--workspace",
                target.identifier,
                "--subscription",
                target.subscription_id,
                "--timespan",
                f"PT{hours}H",
                "--analytics-query",
                query,
                "--output",
                "json",
            ],
            error_label="Log Analytics KQL query",
        )
    return run_json_command(
        [
            "az",
            "monitor",
            "app-insights",
            "query",
            "--apps",
            target.identifier,
            "--subscription",
            target.subscription_id,
            "--offset",
            f"{hours}h",
            "--analytics-query",
            query,
            "--output",
            "json",
        ],
        error_label="Application Insights KQL query",
    )


def _mapping_value(record: Mapping[str, Any], *names: str) -> Any:
    for name in names:
        if name in record:
            return record[name]
    lowered = {str(key).casefold(): value for key, value in record.items()}
    for name in names:
        if name.casefold() in lowered:
            return lowered[name.casefold()]
    return None


def _json_object(value: Any) -> dict[str, Any]:
    if isinstance(value, Mapping):
        return dict(value)
    if isinstance(value, str) and value:
        try:
            parsed = json.loads(value)
        except json.JSONDecodeError:
            return {}
        return dict(parsed) if isinstance(parsed, Mapping) else {}
    return {}


def _number(value: Any) -> float | None:
    if value in (None, ""):
        return None
    try:
        result = float(value)
    except (TypeError, ValueError):
        return None
    return result if math.isfinite(result) else None


def _integer(value: Any) -> int | None:
    number = _number(value)
    return int(number) if number is not None else None


def normalize_event(record: Mapping[str, Any]) -> dict[str, Any]:
    return {
        "timestamp": str(_mapping_value(record, "Timestamp", "timestamp") or ""),
        "source": str(_mapping_value(record, "Source", "SourceTable") or "").lower(),
        "telemetry_id": str(
            _mapping_value(record, "TelemetryId", "telemetry_id", "id") or ""
        ),
        "session_id": str(
            _mapping_value(record, "Session", "SessionId", "session_Id", "session_id")
            or ""
        ),
        "operation_id": str(
            _mapping_value(record, "OperationId", "operation_Id", "operation_id") or ""
        ),
        "operation_name": str(
            _mapping_value(
                record, "OperationName", "operation_Name", "operation_name"
            )
            or ""
        ),
        "name": str(_mapping_value(record, "Name", "name") or ""),
        "url": str(_mapping_value(record, "Url", "url") or ""),
        "target": str(_mapping_value(record, "Target", "target") or ""),
        "data": str(_mapping_value(record, "Data", "data") or ""),
        "message": str(
            _mapping_value(
                record,
                "Message",
                "message",
                "OuterMessage",
                "outerMessage",
                "InnermostMessage",
                "innermostMessage",
            )
            or ""
        ),
        "duration_ms": _number(
            _mapping_value(record, "DurationMs", "duration", "duration_ms")
        ),
        "result_code": str(
            _mapping_value(record, "ResultCode", "resultCode", "result_code") or ""
        ),
        "success": str(_mapping_value(record, "Success", "success") or ""),
        "severity": str(_mapping_value(record, "Severity", "severityLevel") or ""),
        "app_role": str(
            _mapping_value(
                record, "AppRole", "app_role", "cloud_RoleName", "AppRoleName"
            )
            or ""
        ),
        "dependency_type": str(
            _mapping_value(record, "DependencyType", "dependency_type", "type") or ""
        ),
        "properties": _json_object(
            _mapping_value(record, "Properties", "properties", "customDimensions")
        ),
        "measurements": _json_object(
            _mapping_value(
                record, "Measurements", "measurements", "customMeasurements"
            )
        ),
    }


def percentile(values: Iterable[float], percent: float) -> float | None:
    ordered = sorted(float(value) for value in values if math.isfinite(float(value)))
    if not ordered:
        return None
    if len(ordered) == 1:
        return ordered[0]
    position = (len(ordered) - 1) * percent / 100
    lower = math.floor(position)
    upper = math.ceil(position)
    if lower == upper:
        return ordered[lower]
    weight = position - lower
    return ordered[lower] + (ordered[upper] - ordered[lower]) * weight


def _duration_summary(records: Iterable[Mapping[str, Any]]) -> tuple[float | None, float | None]:
    durations = [
        float(record["duration_ms"])
        for record in records
        if record.get("duration_ms") is not None
    ]
    return percentile(durations, 50), percentile(durations, 95)


def group_sessions(records: Sequence[Mapping[str, Any]]) -> list[dict[str, Any]]:
    normalized = [normalize_event(record) for record in records]
    grouped: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for index, record in enumerate(normalized):
        session = record["session_id"] or ""
        if not session and record["operation_id"]:
            session = f"operation:{record['operation_id']}"
        grouped[session or "unassigned"].append(record | {"_index": index})

    sessions = []
    for session_id, session_records in grouped.items():
        turns: dict[str, list[dict[str, Any]]] = defaultdict(list)
        for record in session_records:
            turn_id = record["operation_id"] or f"record:{record['_index']}"
            turns[turn_id].append(record)

        turn_rows = []
        for turn_id, turn_records in turns.items():
            ordered = sorted(
                turn_records,
                key=lambda record: (record["timestamp"], record["_index"]),
            )
            source_counts = Counter(record["source"] for record in ordered)
            p50, p95 = _duration_summary(ordered)
            turn_rows.append(
                {
                    "operation_id": turn_id,
                    "started_at": ordered[0]["timestamp"],
                    "ended_at": ordered[-1]["timestamp"],
                    "records": len(ordered),
                    "requests": source_counts["requests"],
                    "dependencies": source_counts["dependencies"],
                    "traces": source_counts["traces"],
                    "exceptions": source_counts["exceptions"],
                    "p50_ms": p50,
                    "p95_ms": p95,
                    "result_codes": sorted(
                        {
                            record["result_code"]
                            for record in ordered
                            if record["result_code"]
                        }
                    ),
                    "messages": [
                        record["message"]
                        for record in ordered
                        if record["source"] in {"traces", "exceptions"}
                        and record["message"].strip()
                    ],
                }
            )
        turn_rows.sort(key=lambda row: (row["started_at"], row["operation_id"]))
        sessions.append(
            {
                "session_id": session_id,
                "started_at": min(record["timestamp"] for record in session_records),
                "ended_at": max(record["timestamp"] for record in session_records),
                "turns": turn_rows,
            }
        )
    sessions.sort(key=lambda row: (row["started_at"], row["session_id"]))
    return sessions


def _summary_from_metrics(rows: Sequence[Mapping[str, Any]]) -> list[dict[str, Any]]:
    by_source = {str(row.get("Source", "")).lower(): row for row in rows}
    summaries = []
    for source in SOURCE_NAMES:
        row = by_source.get(source, {})
        p50 = _number(_mapping_value(row, "P50Ms"))
        p95 = _number(_mapping_value(row, "P95Ms"))
        summaries.append(
            {
                "source": source,
                "records": _integer(_mapping_value(row, "Records")) or 0,
                "sessions": _integer(_mapping_value(row, "Sessions")) or 0,
                "operations": _integer(_mapping_value(row, "Operations")) or 0,
                "p50_ms": p50,
                "p95_ms": p95,
            }
        )
    return summaries


def _inventory_rows(rows: Sequence[Mapping[str, Any]]) -> list[dict[str, Any]]:
    by_source = {str(row.get("Source", "")).lower(): row for row in rows}
    inventory = []
    for source in SOURCE_NAMES:
        row = by_source.get(source, {})
        inventory.append(
            {
                "source": source,
                "total": _integer(_mapping_value(row, "Total")) or 0,
                "matching": _integer(_mapping_value(row, "Matching")) or 0,
                "sessions": _integer(_mapping_value(row, "Sessions")) or 0,
            }
        )
    return inventory


def _status_rows(rows: Sequence[Mapping[str, Any]]) -> list[dict[str, Any]]:
    return [
        {
            "result_code": str(_mapping_value(row, "ResultCode") or ""),
            "success": str(_mapping_value(row, "Success") or ""),
            "requests": _integer(_mapping_value(row, "Requests")) or 0,
        }
        for row in rows
    ]


def _property_counts(events: Sequence[dict[str, Any]]) -> list[dict[str, Any]]:
    counts: Counter[str] = Counter()
    for event in events:
        counts.update(str(key) for key in event["properties"])
    return [
        {"name": name, "records": count}
        for name, count in sorted(counts.items(), key=lambda item: (-item[1], item[0]))
    ]


def _dependency_rows(events: Sequence[dict[str, Any]]) -> list[dict[str, Any]]:
    grouped: dict[tuple[str, str, str], list[dict[str, Any]]] = defaultdict(list)
    for event in events:
        if event["source"] != "dependencies":
            continue
        grouped[(event["name"], event["target"], event["dependency_type"])].append(event)
    rows = []
    for (name, target, dependency_type), records in grouped.items():
        p50, p95 = _duration_summary(records)
        rows.append(
            {
                "name": name,
                "target": target,
                "dependency_type": dependency_type,
                "calls": len(records),
                "p50_ms": p50,
                "p95_ms": p95,
                "failed": sum(
                    1
                    for record in records
                    if str(record["success"]).casefold() in {"false", "0", "failed"}
                ),
            }
        )
    return sorted(rows, key=lambda row: (-row["calls"], row["name"], row["target"]))


def _message_rows(
    events: Sequence[dict[str, Any]],
    limit: int = 25,
) -> list[dict[str, Any]]:
    messages = [
        {
            "timestamp": event["timestamp"],
            "session_id": event["session_id"] or "unassigned",
            "operation_id": event["operation_id"],
            "source": event["source"],
            "severity": event["severity"],
            "message": event["message"].strip(),
        }
        for event in events
        if event["source"] in {"traces", "exceptions"} and event["message"].strip()
    ]
    return messages[:limit]


def build_report(
    *,
    backend: str,
    hours: int,
    session_filter: bool,
    limit: int,
    schemas: Mapping[str, Sequence[Mapping[str, str]]],
    inventory: Sequence[Mapping[str, Any]],
    metrics: Sequence[Mapping[str, Any]],
    statuses: Sequence[Mapping[str, Any]],
    events: Sequence[Mapping[str, Any]],
    generated_at: datetime | None = None,
) -> dict[str, Any]:
    normalized = [normalize_event(event) for event in events]
    now = generated_at or datetime.now(timezone.utc)
    matching_records = sum(
        _integer(_mapping_value(row, "Matching")) or 0 for row in inventory
    )
    return {
        "title": "DecGenUI Application Insights report",
        "generated_at": now.astimezone(timezone.utc).isoformat().replace("+00:00", "Z"),
        "window_hours": hours,
        "backend": backend,
        "session_filter": "applied" if session_filter else "not applied",
        "record_limit": limit,
        "matching_records": matching_records,
        "table_inventory": _inventory_rows(inventory),
        "source_summary": _summary_from_metrics(metrics),
        "http_statuses": _status_rows(statuses),
        "sessions": group_sessions(normalized),
        "dependencies": _dependency_rows(normalized),
        "messages": _message_rows(normalized),
        "property_keys": _property_counts(normalized),
        "schemas": {
            source: [dict(column) for column in schemas.get(source, [])]
            for source in SOURCE_NAMES
        },
        "table_names": (
            APP_INSIGHTS_TABLES if backend == "app_insights" else WORKSPACE_TABLES
        ),
        "redaction": "enabled",
    }


def markdown_cell(value: Any, max_length: int = 240) -> str:
    text = str(value if value is not None else "").replace("\r\n", "\n")
    text = text.replace("\r", "\n").strip().replace("|", r"\|").replace("\n", "<br>")
    if len(text) > max_length:
        text = text[: max_length - 3].rstrip() + "..."
    return text


def _milliseconds(value: Any) -> str:
    number = _number(value)
    return f"{number:.2f}" if number is not None else "n/a"


def format_markdown(report: Mapping[str, Any]) -> str:
    lines = [
        f"# {report['title']}",
        "",
        "This report contains read-only Application Insights evidence for the selected window.",
        "It omits resource identifiers and replaces environment values when redaction is enabled.",
        "",
        "## Query scope",
        "",
        "| Property | Value |",
        "|---|---|",
        f"| Generated at | {markdown_cell(report['generated_at'])} |",
        f"| Window | {markdown_cell(report['window_hours'])} hours |",
        f"| Backend | {markdown_cell(report['backend'])} |",
        f"| Session filter | {markdown_cell(report['session_filter'])} |",
        f"| Timeline record cap | {markdown_cell(report['record_limit'])} |",
        f"| Matching records | {markdown_cell(report['matching_records'])} |",
        f"| Redaction | {markdown_cell(report['redaction'])} |",
        "",
        "The exporter resolves the component or workspace at run time.",
        "It does not write a subscription ID, workspace ID, app ID, resource ID, or deployment resource-group name.",
        "",
        "## Inventory",
        "",
        "| Telemetry | Table | Rows in window | Rows that match the lab | Sessions |",
        "|---|---|---:|---:|---:|",
    ]
    table_names = report.get("table_names", {})
    for row in report.get("table_inventory", []):
        lines.append(
            f"| {markdown_cell(row['source'])} | "
            f"`{markdown_cell(table_names.get(row['source'], ''))}` | "
            f"{row['total']} | {row['matching']} | {row['sessions']} |"
        )

    lines.extend(
        [
            "",
            "## Matching summary",
            "",
            "Metrics use every matching row. Timelines and message samples use the configured record cap.",
            "",
            "| Telemetry | Records | Sessions | Operations | p50 ms | p95 ms |",
            "|---|---:|---:|---:|---:|---:|",
        ]
    )
    for row in report.get("source_summary", []):
        lines.append(
            f"| {markdown_cell(row['source'])} | {row['records']} | "
            f"{row['sessions']} | {row['operations']} | "
            f"{_milliseconds(row['p50_ms'])} | {_milliseconds(row['p95_ms'])} |"
        )

    lines.extend(["", "## HTTP status", ""])
    statuses = report.get("http_statuses", [])
    if statuses:
        lines.extend(
            [
                "| Result code | Success | Requests |",
                "|---|---|---:|",
            ]
        )
        for row in statuses:
            lines.append(
                f"| {markdown_cell(row['result_code'] or 'none')} | "
                f"{markdown_cell(row['success'] or 'none')} | {row['requests']} |"
            )
    else:
        lines.append("No matching HTTP request status was available.")

    lines.extend(["", "## Conversation and turn timelines", ""])
    sessions = report.get("sessions", [])
    if sessions:
        for session in sessions:
            lines.extend(
                [
                    f"### Session `{markdown_cell(session['session_id'], 80)}`",
                    "",
                    f"Window: {markdown_cell(session['started_at'])} to "
                    f"{markdown_cell(session['ended_at'])}.",
                    "",
                    "| Operation | Start | End | Requests | Dependencies | Traces | Exceptions | p50 ms | p95 ms |",
                    "|---|---|---|---:|---:|---:|---:|---:|---:|",
                ]
            )
            for turn in session["turns"]:
                lines.append(
                    f"| `{markdown_cell(turn['operation_id'], 80)}` | "
                    f"{markdown_cell(turn['started_at'])} | "
                    f"{markdown_cell(turn['ended_at'])} | "
                    f"{turn['requests']} | {turn['dependencies']} | "
                    f"{turn['traces']} | {turn['exceptions']} | "
                    f"{_milliseconds(turn['p50_ms'])} | "
                    f"{_milliseconds(turn['p95_ms'])} |"
                )
    else:
        lines.append("No matching session or operation timeline was available.")

    lines.extend(["", "## Dependencies", ""])
    dependencies = report.get("dependencies", [])
    if dependencies:
        lines.extend(
            [
                "| Type | Name | Target | Calls | Failed | p50 ms | p95 ms |",
                "|---|---|---|---:|---:|---:|---:|",
            ]
        )
        for row in dependencies:
            lines.append(
                f"| {markdown_cell(row['dependency_type'] or 'unknown')} | "
                f"{markdown_cell(row['name'] or 'unknown')} | "
                f"{markdown_cell(row['target'] or 'none')} | "
                f"{row['calls']} | {row['failed']} | "
                f"{_milliseconds(row['p50_ms'])} | {_milliseconds(row['p95_ms'])} |"
            )
    else:
        lines.append("No matching dependency was available.")

    lines.extend(["", "## Logged messages", ""])
    messages = report.get("messages", [])
    if messages:
        lines.extend(
            [
                "This section contains a bounded sample of trace and exception messages.",
                "It does not assert that these messages contain the complete conversation.",
                "",
                "| Time | Session | Source | Severity | Message |",
                "|---|---|---|---|---|",
            ]
        )
        for row in messages:
            lines.append(
                f"| {markdown_cell(row['timestamp'])} | "
                f"`{markdown_cell(row['session_id'], 80)}` | "
                f"{markdown_cell(row['source'])} | "
                f"{markdown_cell(row['severity'])} | "
                f"{markdown_cell(row['message'], 400)} |"
            )
    else:
        lines.append("No matching trace or exception message was available.")

    lines.extend(["", "## Custom properties", ""])
    property_keys = report.get("property_keys", [])
    if property_keys:
        lines.extend(["| Property key | Records |", "|---|---:|"])
        for row in property_keys:
            lines.append(
                f"| `{markdown_cell(row['name'], 120)}` | {row['records']} |"
            )
    else:
        lines.append("No key was available in the custom properties of the returned records.")

    lines.extend(["", "## Live schema", ""])
    for source in SOURCE_NAMES:
        columns = report.get("schemas", {}).get(source, [])
        fields = ", ".join(
            f"`{markdown_cell(column['name'], 100)}` (`{markdown_cell(column['type'], 40)}`)"
            for column in columns
        )
        lines.append(f"- **{source}:** {fields or 'No schema result.'}")

    lines.extend(
        [
            "",
            "## Evidence boundary",
            "",
        ]
    )
    if report.get("matching_records", 0) == 0:
        lines.extend(
            [
                "- The selected window returned no matching lab rows in the four App telemetry tables.",
                "- This result shows only what these tables returned for this window.",
                "- It does not prove that the eval runs did not execute.",
            ]
        )
    else:
        lines.extend(
            [
                "- The report captures the matching telemetry fields that the selected tables returned.",
                "- The report does not infer prompts, choices, or tool calls that no field records.",
            ]
        )
    lines.extend(
        [
            "- The session and eval turn archive owns full conversation text, A2UI choices, widget state, click-only actions, screenshots, plans, and model documents.",
            "- App Insights owns operational telemetry when the application or Foundry emits it there.",
            "- Turn token counts, repair counts, and user-interface evidence require the application response or eval archive unless a logged property proves them.",
            "",
        ]
    )
    return "\n".join(lines)


def collect_report(
    target: QueryTarget,
    *,
    hours: int,
    session_id: str | None,
    limit: int,
) -> dict[str, Any]:
    table_map = (
        APP_INSIGHTS_TABLES if target.backend == "app_insights" else WORKSPACE_TABLES
    )
    schemas = {}
    for source, table in table_map.items():
        schema = run_kql(target, f"{table} | getschema", hours)
        schemas[source] = parse_schema(schema)

    inventory = parse_kql_response(run_kql(target, build_inventory_query(target.backend, hours), hours))
    metrics = parse_kql_response(
        run_kql(
            target,
            build_metrics_query(target.backend, hours, session_id),
            hours,
        )
    )
    statuses = parse_kql_response(
        run_kql(
            target,
            build_status_query(target.backend, hours, session_id),
            hours,
        )
    )
    events = parse_kql_response(
        run_kql(
            target,
            build_events_query(target.backend, hours, session_id, limit),
            hours,
        )
    )
    return build_report(
        backend=target.backend,
        hours=hours,
        session_filter=session_id is not None,
        limit=limit,
        schemas=schemas,
        inventory=inventory,
        metrics=metrics,
        statuses=statuses,
        events=events,
    )


def default_paths() -> tuple[Path, Path]:
    eval_dir = Path(__file__).resolve().parent
    lab_dir = eval_dir.parent
    repo_dir = lab_dir.parent.parent
    output = (
        repo_dir
        / "docs"
        / "decgenui-lab-evals"
        / "telemetry"
        / "appinsights-report.md"
    )
    return lab_dir, output


def build_parser() -> argparse.ArgumentParser:
    azd_dir, output = default_paths()
    parser = argparse.ArgumentParser(
        description="Export redacted DecGenUI Application Insights evidence."
    )
    parser.add_argument("--app-id", help="Application Insights app GUID or resource ID.")
    parser.add_argument("--workspace-id", help="Log Analytics workspace customer ID.")
    parser.add_argument("--resource-group", help="Azure resource group used for discovery.")
    parser.add_argument("--subscription-id", help="Azure subscription ID.")
    parser.add_argument("--azd-dir", type=Path, default=azd_dir)
    parser.add_argument("--hours", type=int, default=48)
    parser.add_argument("--session-id")
    parser.add_argument("--limit", type=int, default=5000)
    parser.add_argument("--output", type=Path, default=output)
    parser.add_argument("--json-out", type=Path)
    redaction = parser.add_mutually_exclusive_group()
    redaction.add_argument("--redact", dest="redact", action="store_true", default=True)
    redaction.add_argument("--no-redact", dest="redact", action="store_false")
    return parser


def _write_json(path: Path, report: Mapping[str, Any]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(
        json.dumps(report, indent=2, sort_keys=True, ensure_ascii=True) + "\n",
        encoding="utf-8",
    )


def main(argv: Sequence[str] | None = None) -> int:
    args = build_parser().parse_args(argv)
    redaction_context = RedactionContext()
    try:
        if args.hours <= 0:
            raise ValueError("--hours must be greater than zero")
        if args.limit <= 0:
            raise ValueError("--limit must be greater than zero")

        env: dict[str, Any] = {}
        try:
            env = read_azd_values(args.azd_dir)
        except ExportError:
            if not (args.app_id or args.workspace_id):
                raise
        redaction_context = build_redaction_context(
            env,
            resource_group=args.resource_group,
            subscription_id=args.subscription_id,
        )
        target = discover_target(
            app_id=args.app_id,
            workspace_id=args.workspace_id,
            resource_group=args.resource_group,
            subscription_id=args.subscription_id,
            env=env,
        )
        report = collect_report(
            target,
            hours=args.hours,
            session_id=args.session_id,
            limit=args.limit,
        )
        if args.redact:
            report = sanitize_report(report, redaction_context)
        else:
            report["redaction"] = "disabled"

        args.output.parent.mkdir(parents=True, exist_ok=True)
        args.output.write_text(format_markdown(report), encoding="utf-8")
        if args.json_out:
            _write_json(args.json_out, report)

        try:
            shown_path = args.output.resolve().relative_to(Path.cwd().resolve())
        except ValueError:
            shown_path = args.output
        print(
            f"Wrote {shown_path}; matched {report['matching_records']} rows "
            f"across {report['window_hours']} hours."
        )
        return 0
    except (ExportError, ValueError) as exc:
        message = redact_text(str(exc), redaction_context)
        print(f"Export failed: {message}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
