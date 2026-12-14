#!/usr/bin/env bash
set -euo pipefail

SUBSCRIPTION_ID="${AZURE_SUBSCRIPTION_ID:-6fc552c5-06b6-43d7-ac70-2f1eda1be033}"
RESOURCE_GROUP="${AZURE_RESOURCE_GROUP:-rg-anboahmdemo}"
HEALTH_MODEL="${AZURE_HEALTH_MODEL_NAME:-hm-anboahmdemo}"
WORKSPACE_NAME="law-anboahmdemo"
ACTION_GROUP="ag-anboahmdemo-root"
for required_command in az jq sort diff tr; do
  if ! command -v "$required_command" >/dev/null 2>&1; then
    printf 'Missing required command: %s\n' "$required_command" >&2
    exit 1
  fi
done

ACCOUNT_ID="$(az account show --query id -o tsv)"
if [[ "$ACCOUNT_ID" != "$SUBSCRIPTION_ID" ]]; then
  printf 'Select subscription %s before running this verifier.\n' "$SUBSCRIPTION_ID" >&2
  exit 1
fi

MODEL_ID="/subscriptions/$SUBSCRIPTION_ID/resourceGroups/$RESOURCE_GROUP/providers/Microsoft.CloudHealth/healthmodels/$HEALTH_MODEL"
ACTION_GROUP_ID="/subscriptions/$SUBSCRIPTION_ID/resourceGroups/$RESOURCE_GROUP/providers/Microsoft.Insights/actionGroups/$ACTION_GROUP"
TMP_DIR="$(mktemp -d)"
trap 'rm -f "$TMP_DIR/expected-entities" "$TMP_DIR/actual-entities" "$TMP_DIR/expected-relationships" "$TMP_DIR/actual-relationships" "$TMP_DIR/entities.json" "$TMP_DIR/signals.json"; rmdir "$TMP_DIR"' EXIT

az monitor health-models show \
  --subscription "$SUBSCRIPTION_ID" \
  --resource-group "$RESOURCE_GROUP" \
  --health-model-name "$HEALTH_MODEL" \
  --query "{name:name,location:location,identity:identity,tags:tags,provisioningState:properties.provisioningState}" \
  -o table

az monitor health-models entity list \
  --subscription "$SUBSCRIPTION_ID" \
  --resource-group "$RESOURCE_GROUP" \
  --health-model-name "$HEALTH_MODEL" \
  -o json > "$TMP_DIR/entities.json"

cat > "$TMP_DIR/expected-entities" <<'EOF'
container-app
container-app-apply
container-app-reports
container-app-tasks
discovered-app-topology
flow-apply-health-model-changes
flow-run-agent-tasks
flow-send-health-reports
flow-view-health-model
foundry-account
hm-anboahmdemo
hosted-agent
mcp-server
platform-context
session-storage
session-storage-apply
system-agent-runtime
system-ai-inference
system-app-hosting
system-app-hosting-apply
system-app-hosting-reports
system-app-hosting-tasks
system-apply-state
system-model-read
system-model-write
system-report-ingest
system-session-store
EOF

jq -r '.[] | select((.properties.discoveredBy // "") == "") | .name' \
  "$TMP_DIR/entities.json" | LC_ALL=C sort > "$TMP_DIR/actual-entities"
diff -u "$TMP_DIR/expected-entities" "$TMP_DIR/actual-entities"

az monitor health-models relationship list \
  --subscription "$SUBSCRIPTION_ID" \
  --resource-group "$RESOURCE_GROUP" \
  --health-model-name "$HEALTH_MODEL" \
  -o json | jq -r '.[].name | select(startswith("r-"))' | LC_ALL=C sort \
  > "$TMP_DIR/actual-relationships"

cat > "$TMP_DIR/expected-relationships" <<'EOF'
r-agent-runtime-hosted-agent
r-agent-runtime-mcp-server
r-ai-inference-foundry-account
r-app-hosting-container-app
r-apply-app-hosting
r-apply-app-hosting-container-app
r-apply-model-write
r-apply-state
r-apply-state-storage
r-report-app-hosting-container-app
r-root-apply-health-model-changes
r-root-discovery
r-root-platform
r-root-run-agent-tasks
r-root-send-health-reports
r-root-view-health-model
r-run-agent-tasks-agent-runtime
r-run-agent-tasks-ai-inference
r-run-agent-tasks-app-hosting-tasks
r-run-agent-tasks-session-store
r-send-health-reports-app-hosting-reports
r-send-health-reports-ingest
r-session-store-session-storage
r-task-app-hosting-container-app
r-view-health-model-app-hosting
r-view-health-model-model-read
EOF

diff -u "$TMP_DIR/expected-relationships" "$TMP_DIR/actual-relationships"

jq '[
  .[]
  | . as $entity
  | (.properties.signalGroups // {})
  | to_entries[]
  | select(.key != "dependencies")
  | . as $group
  | ($group.value.signals // [])[]
  | {
      entity: $entity.name,
      signal: .name,
      kind: .signalKind,
      sourceId: (
        $group.value.azureResourceId
        // $group.value.logAnalyticsWorkspaceResourceId
        // $group.value.azureMonitorWorkspaceResourceId
        // null
      ),
      metricName: (.metricName // null),
      aggregationType: (.aggregationType // null),
      queryText: (.queryText // null),
      timeGrain: .timeGrain,
      refreshInterval: .refreshInterval,
      status: (.status // null)
    }
]' "$TMP_DIR/entities.json" > "$TMP_DIR/signals.json"

jq -e '[.[] | select(.kind == "AzureMonitorWorkspace")] | length == 0' \
  "$TMP_DIR/signals.json" >/dev/null

jq '{authoredEntities: [
    .[]
    | select((.properties.discoveredBy // "") == "")
  ] | length,
  discoveredEntities: [
    .[]
    | select((.properties.discoveredBy // "") != "")
  ] | length,
  healthyEntities: [.[] | select(.properties.healthState == "Healthy")] | length,
  unknownEntities: [.[] | select(.properties.healthState == "Unknown")] | length
}' "$TMP_DIR/entities.json"

PRINCIPAL_ID="$(
  az monitor health-models show \
    --subscription "$SUBSCRIPTION_ID" \
    --resource-group "$RESOURCE_GROUP" \
    --health-model-name "$HEALTH_MODEL" \
    --query identity.principalId \
    -o tsv
)"
ROLES="$(az role assignment list --subscription "$SUBSCRIPTION_ID" --assignee "$PRINCIPAL_ID" --all -o json)"
for ROLE in "Reader" "Monitoring Reader"; do
  jq -e --arg role "$ROLE" --arg scope "/subscriptions/$SUBSCRIPTION_ID/resourceGroups/$RESOURCE_GROUP" \
    'any(.[]; .roleDefinitionName == $role and ((.scope | ascii_downcase) == ($scope | ascii_downcase)))' \
    <<<"$ROLES" >/dev/null
done

ROOT_ALERT="$(
  az monitor health-models entity show \
    --subscription "$SUBSCRIPTION_ID" \
    --resource-group "$RESOURCE_GROUP" \
    --health-model-name "$HEALTH_MODEL" \
    --entity-name "$HEALTH_MODEL" \
    --query "{healthState:properties.healthState,unhealthyAlert:properties.alerts.unhealthy}" \
    -o json
)"
jq -e --arg actionGroup "$ACTION_GROUP_ID" \
  '.unhealthyAlert.severity == "Sev2" and
   (.unhealthyAlert.actionGroupIds | map(ascii_downcase)) == [($actionGroup | ascii_downcase)]' \
  <<<"$ROOT_ALERT" >/dev/null
printf '%s\n' "$ROOT_ALERT" | jq .

ACTION_RECEIVERS="$(
  az monitor action-group show \
    --subscription "$SUBSCRIPTION_ID" \
    --resource-group "$RESOURCE_GROUP" \
    --name "$ACTION_GROUP" \
    -o json \
    | jq '[.emailReceivers, .smsReceivers, .webhookReceivers,
           .azureAppPushReceivers, .automationRunbookReceivers,
           .voiceReceivers, .logicAppReceivers, .azureFunctionReceivers,
           .armRoleReceivers, .eventHubReceivers]
          | flatten | length'
)"
printf 'Action group receivers: %s\n' "$ACTION_RECEIVERS"

WORKSPACE_ID="$(
  az monitor log-analytics workspace show \
    --subscription "$SUBSCRIPTION_ID" \
    --resource-group "$RESOURCE_GROUP" \
    --name "$WORKSPACE_NAME" \
    --query customerId \
    -o tsv
)"

printf '%s\n' 'KQL signal results'
jq -c '[.[] | select(.kind == "LogAnalyticsQuery") | {
    entity,
    signal,
    queryText
  }] | unique_by(.queryText)[]' "$TMP_DIR/signals.json" |
while IFS= read -r row; do
  ENTITY="$(jq -r '.entity' <<<"$row")"
  SIGNAL="$(jq -r '.signal' <<<"$row")"
  QUERY_TEXT="$(jq -r '.queryText' <<<"$row")"
  RESULT="$(
    az monitor log-analytics query \
      --workspace "$WORKSPACE_ID" \
      --analytics-query "$QUERY_TEXT" \
      --timespan P1D \
      -o json
  )"
  jq -cn \
    --arg entity "$ENTITY" \
    --arg signal "$SIGNAL" \
    --argjson result "$RESULT" \
    '{entity: $entity, signal: $signal, rows: ($result | length), result: $result}'
done

START_AT="$(date -u -v-24H +%Y-%m-%dT%H:%M:%SZ)"
END_AT="$(date -u +%Y-%m-%dT%H:%M:%SZ)"

printf '%s\n' 'Metric signal results'
jq -c '[.[] | select(.kind == "AzureResourceMetric") | {
    entity,
    signal,
    sourceId,
    metricName,
    aggregationType,
    timeGrain
  }] | unique_by([.sourceId, .metricName, .aggregationType, .timeGrain])[]' \
  "$TMP_DIR/signals.json" |
while IFS= read -r row; do
  SOURCE_ID="$(jq -r '.sourceId' <<<"$row")"
  METRIC_NAME="$(jq -r '.metricName' <<<"$row")"
  AGGREGATION="$(jq -r '.aggregationType' <<<"$row")"
  TIME_GRAIN="$(jq -r '.timeGrain' <<<"$row")"
  RESULT="$(
    az monitor metrics list \
      --resource "$SOURCE_ID" \
      --metric "$METRIC_NAME" \
      --aggregation "$AGGREGATION" \
      --interval "$TIME_GRAIN" \
      --start-time "$START_AT" \
      --end-time "$END_AT" \
      -o json
  )"
  FIELD="$(tr '[:upper:]' '[:lower:]' <<<"$AGGREGATION")"
  jq \
    --arg sourceId "$SOURCE_ID" \
    --arg metric "$METRIC_NAME" \
    --arg aggregation "$AGGREGATION" \
    --arg field "$FIELD" \
    '[.value[] | . as $metricResult
      | [$metricResult.timeseries[]?.data[]?[$field] // empty] as $values
      | {
          sourceId: $sourceId,
          metric: $metric,
          aggregation: $aggregation,
          points: ($values | length),
          min: ($values | min),
          max: ($values | max),
          sum: ($values | add)
        }]' \
    <<<"$RESULT"
done

printf 'Model ID: %s\nNo Azure writes were performed.\n' "$MODEL_ID"
