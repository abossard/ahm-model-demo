#!/usr/bin/env bash
# Seeds the standalone src/decgenui-lab azd environment from the root repository's active azd environment
# so `azd -C src/decgenui-lab up` targets the exact existing resource group, ACR, CAE, and Foundry project.
set -euo pipefail

LAB_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
REPO_ROOT="$(cd "$LAB_DIR/../.." && pwd)"

read_root() {
  (cd "$REPO_ROOT" && azd env get-value "$1")
}

ENV_NAME="${1:-$(read_root AZURE_ENV_NAME)}"
LOCATION="$(read_root AZURE_LOCATION)"
SUBSCRIPTION_ID="$(read_root AZURE_SUBSCRIPTION_ID)"
RESOURCE_GROUP="$(read_root AZURE_RESOURCE_GROUP)"
ACR_NAME="$(read_root AZURE_CONTAINER_REGISTRY_NAME)"
CAE_ID="$(read_root AZURE_CONTAINER_APPS_ENVIRONMENT_ID)"
CAE_NAME="${CAE_ID##*/}"
FOUNDRY_ACCOUNT="$(read_root FOUNDRY_ACCOUNT_NAME)"
FOUNDRY_PROJECT="$(read_root FOUNDRY_PROJECT_NAME)"
MODEL_NAME="$(read_root FOUNDRY_MODEL_DEPLOYMENT_NAME)"

cd "$LAB_DIR"
azd env select "$ENV_NAME" >/dev/null 2>&1 || azd env new "$ENV_NAME" --no-prompt
azd env set AZURE_LOCATION "$LOCATION"
azd env set AZURE_SUBSCRIPTION_ID "$SUBSCRIPTION_ID"
azd env set AZURE_RESOURCE_GROUP "$RESOURCE_GROUP"
azd env set AZURE_CONTAINER_REGISTRY_NAME "$ACR_NAME"
azd env set AZURE_CONTAINER_APPS_ENVIRONMENT_NAME "$CAE_NAME"
azd env set FOUNDRY_ACCOUNT_NAME "$FOUNDRY_ACCOUNT"
azd env set FOUNDRY_PROJECT_NAME "$FOUNDRY_PROJECT"
azd env set FOUNDRY_MODEL_DEPLOYMENT_NAME "$MODEL_NAME"
azd env set DECGENUI_AGENT_NAME "decgenui-agent"
if [ -z "$(azd env get-value DECGENUI_OWNER_KEY 2>/dev/null || true)" ]; then
  azd env set DECGENUI_OWNER_KEY "$(openssl rand -hex 32)"
fi

echo "Prepared src/decgenui-lab azd environment '$ENV_NAME' -> RG=$RESOURCE_GROUP, ACR=$ACR_NAME, CAE=$CAE_NAME, Foundry=$FOUNDRY_ACCOUNT/$FOUNDRY_PROJECT"
echo "Run: azd -C src/decgenui-lab up"
