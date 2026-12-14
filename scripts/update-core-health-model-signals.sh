#!/usr/bin/env bash
set -euo pipefail

MODE="${1:-preflight}"
SUBSCRIPTION_ID="${AZURE_SUBSCRIPTION_ID:-6fc552c5-06b6-43d7-ac70-2f1eda1be033}"
RESOURCE_GROUP="${AZURE_RESOURCE_GROUP:-rg-anboahmdemo}"
HEALTH_MODEL="${AZURE_HEALTH_MODEL_NAME:-hm-anboahmdemo}"
OLD_NAMESPACE="Microsoft.Storage/storageAccounts/blobServices"
NEW_NAMESPACE="Microsoft.Storage/storageAccounts"
ENTITIES=(
  session-storage
  session-storage-apply
)

if [[ "$MODE" != "preflight" && "$MODE" != "--apply" ]]; then
  printf 'Usage: %s [preflight|--apply]\n' "$0" >&2
  exit 2
fi

for required_command in az jq mktemp; do
  if ! command -v "$required_command" >/dev/null 2>&1; then
    printf 'Missing required command: %s\n' "$required_command" >&2
    exit 1
  fi
done

ACCOUNT_ID="$(az account show --query id -o tsv)"
if [[ "$ACCOUNT_ID" != "$SUBSCRIPTION_ID" ]]; then
  printf 'Select subscription %s before running this script.\n' "$SUBSCRIPTION_ID" >&2
  exit 1
fi

TMP_DIR="$(mktemp -d)"
trap 'rm -f "$TMP_DIR"/*.json; rmdir "$TMP_DIR"' EXIT

for ENTITY in "${ENTITIES[@]}"; do
  BEFORE="$TMP_DIR/$ENTITY-before.json"
  SIGNAL_GROUPS="$TMP_DIR/$ENTITY-signal-groups.json"

  az monitor health-models entity show \
    --subscription "$SUBSCRIPTION_ID" \
    --resource-group "$RESOURCE_GROUP" \
    --health-model-name "$HEALTH_MODEL" \
    --entity-name "$ENTITY" \
    -o json > "$BEFORE"

  jq -e --arg oldNamespace "$OLD_NAMESPACE" '
    [.properties.signalGroups.azureResource.signals[]
      | select(.name == "availability" or .name == "end-to-end-latency")] as $signals
    | ($signals | length) == 2
      and all($signals[]; .metricNamespace == $oldNamespace)
  ' "$BEFORE" >/dev/null

  jq --arg newNamespace "$NEW_NAMESPACE" '
    .properties.signalGroups
    | .azureResource.signals |= map(
        if .name == "availability" or .name == "end-to-end-latency"
        then .metricNamespace = $newNamespace
        else .
        end
      )
  ' "$BEFORE" > "$SIGNAL_GROUPS"

  printf '%s\n' "Planned update: $ENTITY"
  jq --slurpfile desired "$SIGNAL_GROUPS" '{
    azureResourceId: .properties.signalGroups.azureResource.azureResourceId,
    before: [.properties.signalGroups.azureResource.signals[]
      | select(.name == "availability" or .name == "end-to-end-latency")
      | {name, metricNamespace, aggregationType, timeGrain, refreshInterval, evaluationRules}],
    after: [$desired[0].azureResource.signals[]
      | select(.name == "availability" or .name == "end-to-end-latency")
      | {name, metricNamespace, aggregationType, timeGrain, refreshInterval, evaluationRules}]
  }' "$BEFORE"

  if [[ "$MODE" == "--apply" ]]; then
    az monitor health-models entity update \
      --subscription "$SUBSCRIPTION_ID" \
      --resource-group "$RESOURCE_GROUP" \
      --health-model-name "$HEALTH_MODEL" \
      --entity-name "$ENTITY" \
      --signal-groups "@$SIGNAL_GROUPS" \
      -o json > "$TMP_DIR/$ENTITY-after.json"

    jq '{
      entity: .name,
      healthState: .properties.healthState,
      signals: [
        .properties.signalGroups.azureResource.signals[]
        | select(.name == "availability" or .name == "end-to-end-latency")
        | {name, metricNamespace, status}
      ]
    }' "$TMP_DIR/$ENTITY-after.json"
  fi
done

if [[ "$MODE" == "preflight" ]]; then
  printf '%s\n' 'Preflight complete. No Azure writes were performed.'
else
  printf '%s\n' 'Approved signal namespace updates completed.'
fi
