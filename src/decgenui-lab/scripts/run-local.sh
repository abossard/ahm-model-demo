#!/usr/bin/env bash
# Runs decgenui-lab locally with DefaultAzureCredential.
# Usage:
#   ./scripts/run-local.sh foundry          # BFF + Vite calling deployed Foundry hosted agent
#   ./scripts/run-local.sh local-container  # Local .NET agent (127.0.0.1:8088) + BFF (:5081) + Vite (:5173)
# The A2UI builder reads the live resource group named by AZURE_SUBSCRIPTION_ID and AZURE_RESOURCE_GROUP.
# Both come from the shell or the azd environment. Without them the builder offers only its starter workloads.
# A2UI_AGENT_NAME selects a dedicated hosted agent for the builder in foundry mode. Without it the legacy agent hosts the builder.
set -euo pipefail

LAB_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
REPO_ROOT="$(cd "$LAB_DIR/../.." && pwd)"
MODE="${1:-foundry}"

read_azd_var() {
  local value
  if value="$(cd "$REPO_ROOT" && azd env get-value "$1" 2>/dev/null)"; then
    printf '%s' "$value"
  fi
}

if [ -z "${FOUNDRY_PROJECT_ENDPOINT:-}" ]; then
  FOUNDRY_PROJECT_ENDPOINT="$(read_azd_var FOUNDRY_PROJECT_ENDPOINT)"
fi
if [ -z "${DECGENUI_MODEL_DEPLOYMENT_NAME:-}" ]; then
  DECGENUI_MODEL_DEPLOYMENT_NAME="$(read_azd_var DECGENUI_MODEL_DEPLOYMENT_NAME)"
fi

for name in AZURE_SUBSCRIPTION_ID AZURE_RESOURCE_GROUP A2UI_AGENT_NAME; do
  if [ -z "${!name:-}" ]; then
    value="$(read_azd_var "$name")"
    [ -z "$value" ] || export "$name=$value"
  fi
done

export FOUNDRY_PROJECT_ENDPOINT="${FOUNDRY_PROJECT_ENDPOINT:?Set FOUNDRY_PROJECT_ENDPOINT or select an azd environment}"
export AZURE_AI_MODEL_DEPLOYMENT_NAME="${DECGENUI_MODEL_DEPLOYMENT_NAME:-gpt-54}"
export FOUNDRY_DECGENUI_AGENT_NAME="${DECGENUI_AGENT_NAME:-decgenui-agent}"
export A2uiBuilder__AllowAnyScope="${A2uiBuilder__AllowAnyScope:-true}"
# Force workstation DefaultAzureCredential instead of any inherited managed identity client ID.
unset AZURE_CLIENT_ID AZURE_TOKEN_CREDENTIALS

wait_ready() {
  local url="$1" label="$2"
  for _ in $(seq 1 60); do
    if curl -fsS "$url" >/dev/null 2>&1; then
      return 0
    fi
    sleep 0.5
  done
  echo "$label did not become ready at $url" >&2
  return 1
}

PIDS=()
cleanup() {
  for pid in "${PIDS[@]}"; do
    kill "$pid" 2>/dev/null || true
  done
}
trap cleanup EXIT INT TERM

cd "$LAB_DIR"

if [ "$MODE" = "local-container" ]; then
  echo "Starting local DecGenUiLab.Agent on http://127.0.0.1:8088 (DefaultAzureCredential -> $FOUNDRY_PROJECT_ENDPOINT)"
  ASPNETCORE_URLS="http://127.0.0.1:8088" dotnet run --project agent/DecGenUiLab.Agent.csproj --no-launch-profile -- --urls http://127.0.0.1:8088 &
  PIDS+=($!)
  wait_ready "http://127.0.0.1:8088/readiness" "DecGenUiLab.Agent"
  export Agent__Mode="LocalContainer"
  export Agent__LocalEndpoint="http://127.0.0.1:8088"
  # The local container hosts both routes, so a dedicated builder agent name does not apply.
  unset A2UI_AGENT_NAME
elif [ "$MODE" = "foundry" ]; then
  export Agent__Mode="Foundry"
else
  echo "Mode must be 'foundry' or 'local-container'." >&2
  exit 1
fi

echo "Starting DecGenUiLab.Api on http://127.0.0.1:5081 (Agent__Mode=$Agent__Mode)"
dotnet run --project backend/DecGenUiLab.Api.csproj --no-launch-profile -- --urls http://127.0.0.1:5081 &
PIDS+=($!)
wait_ready "http://127.0.0.1:5081/healthz" "DecGenUiLab.Api"

echo "Starting Vite UI on http://localhost:5173"
npm --prefix frontend run dev
