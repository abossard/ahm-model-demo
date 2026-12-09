#!/usr/bin/env bash
# Builds the decgenui-lab .NET hosted agent image in ACR, creates or updates the Foundry hosted agent version,
# enforces the egress RAI policy, and waits until the version is active. Does not touch health-model-agent or web.
# One image serves both routes. DECGENUI_AGENT_NAME (default decgenui-agent) is always deployed.
# When A2UI_AGENT_NAME is set, a second hosted agent with that name runs the same image for the A2UI builder.
set -euo pipefail

LAB_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
AGENT_NAME="${DECGENUI_AGENT_NAME:-decgenui-agent}"
LEGACY_AGENT_NAME="$AGENT_NAME"
A2UI_AGENT_NAME="${A2UI_AGENT_NAME:-}"
EGRESS_POLICY_ID="${DECGENUI_AGENT_EGRESS_POLICY_ID:-}"
MODEL_NAME="${FOUNDRY_MODEL_DEPLOYMENT_NAME:-gpt-54-mini}"
ACTIVATION_TIMEOUT_SECONDS="${ACTIVATION_TIMEOUT_SECONDS:-600}"
POLL_INTERVAL_SECONDS="${POLL_INTERVAL_SECONDS:-5}"
FORBIDDEN_RETRY_SECONDS="${FORBIDDEN_RETRY_SECONDS:-180}"
API_VERSION="v1"

for name in AZURE_SUBSCRIPTION_ID AZURE_CONTAINER_REGISTRY_NAME AZURE_CONTAINER_REGISTRY_ENDPOINT FOUNDRY_PROJECT_ENDPOINT FOUNDRY_ACCOUNT_NAME DECGENUI_AGENT_EGRESS_POLICY_ID; do
  [ -n "${!name:-}" ] || { echo "$name is not set" >&2; exit 1; }
done

BODY_FILE="$(mktemp)"
CURL_CONFIG="$(mktemp)"
trap 'rm -f "$BODY_FILE" "$CURL_CONFIG"' EXIT

sha256() { if command -v sha256sum >/dev/null; then sha256sum; else shasum -a 256; fi; }

request() {
  local status delay=5 waited=0
  while :; do
    if [ -n "${3:-}" ]; then
      status="$(printf '%s' "$3" | curl -sS -K "$CURL_CONFIG" -o "$BODY_FILE" -w '%{http_code}' -X "$1" "$2" --data-binary @- || true)"
    else
      status="$(curl -sS -K "$CURL_CONFIG" -o "$BODY_FILE" -w '%{http_code}' -X "$1" "$2" </dev/null || true)"
    fi
    if [ "$status" != 403 ]; then
      echo "$status"
      return
    fi
    if [ "$waited" -ge "$FORBIDDEN_RETRY_SECONDS" ]; then
      echo "Foundry returned 403 after ${waited}s; deployer needs Foundry Project Manager." >&2
      echo "$status"
      return
    fi
    echo "Foundry returned 403, retrying in ${delay}s (${waited}s/${FORBIDDEN_RETRY_SECONDS}s)" >&2
    sleep "$delay"
    waited=$((waited + delay))
    delay=$((delay * 2 > 30 ? 30 : delay * 2))
  done
}

fail_with_body() {
  echo "$1" >&2
  cat "$BODY_FILE" >&2
  exit 1
}

image_tag() {
  (
    cd "$LAB_DIR"
    cat global.json shared/component-catalog.json agent/Dockerfile
    find core agent shared/a2ui -type f \
      -not -path '*/bin/*' -not -path '*/obj/*' \
      | LC_ALL=C sort | xargs cat
  ) | sha256 | cut -c1-12
}

build_image() {
  if az acr repository show --subscription "$AZURE_SUBSCRIPTION_ID" --name "$AZURE_CONTAINER_REGISTRY_NAME" --image "$IMAGE_REPO:$1" >/dev/null 2>&1; then
    echo "Image $IMAGE_REPO:$1 is already in $AZURE_CONTAINER_REGISTRY_NAME"
    return
  fi
  (cd "$LAB_DIR" && az acr build --subscription "$AZURE_SUBSCRIPTION_ID" --registry "$AZURE_CONTAINER_REGISTRY_NAME" \
    --image "$IMAGE_REPO:$1" --platform linux/amd64 --file agent/Dockerfile .)
}

definition_for() {
  jq -n --arg image "$1" --arg model "$MODEL_NAME" --arg policy "$EGRESS_POLICY_ID" '{
    kind: "hosted",
    container_configuration: {image: $image},
    cpu: "1",
    memory: "2Gi",
    protocol_versions: [{protocol: "responses", version: "2.0.0"}],
    environment_variables: {
      AZURE_AI_MODEL_DEPLOYMENT_NAME: $model,
      AZURE_TOKEN_CREDENTIALS: "ManagedIdentityCredential",
      DECGENUI_STATE_STORE_NAME: "decgenui/sessions"
    },
    rai_config: {rai_policy_name: $policy}
  }'
}

matching_status() {
  jq -r --argjson want "$1" '
    .versions.latest as $v
    | select(
        $v.definition.container_configuration.image == $want.container_configuration.image
        and $v.definition.cpu == $want.cpu
        and $v.definition.memory == $want.memory
        and ($v.definition.rai_config.rai_policy_name // "" | ascii_downcase) == ($want.rai_config.rai_policy_name | ascii_downcase)
        and ($want.environment_variables | to_entries | all(. as $e | $v.definition.environment_variables[$e.key] == $e.value))
      )
    | $v.status
  ' "$BODY_FILE"
}

require_egress_policy() {
  local url="$PROJECT_URL/agents/$AGENT_NAME/versions/$1?api-version=$API_VERSION" status
  status="$(request GET "$url")"
  [ "$status" = 200 ] || fail_with_body "Reading version $1 returned $status"
  if jq -e --arg policy "$EGRESS_POLICY_ID" \
    '(.definition.rai_config.rai_policy_name // "" | ascii_downcase) == ($policy | ascii_downcase)' "$BODY_FILE" >/dev/null; then
    return
  fi
  echo "Version $1 does not reference egress policy $EGRESS_POLICY_ID; deleting it." >&2
  request DELETE "$url" >/dev/null || true
  exit 1
}

wait_until_active() {
  local url="$PROJECT_URL/agents/$AGENT_NAME/versions/$1?api-version=$API_VERSION" status state waited=0
  while :; do
    status="$(request GET "$url")"
    [ "$status" = 200 ] || fail_with_body "Reading version $1 returned $status"
    state="$(jq -r '.status' "$BODY_FILE")"
    echo "Version $1: $state"
    case "$state" in
      active) return ;;
      failed) fail_with_body "Version $1 failed" ;;
    esac
    if [ "$waited" -ge "$ACTIVATION_TIMEOUT_SECONDS" ]; then
      fail_with_body "Version $1 is still $state after ${ACTIVATION_TIMEOUT_SECONDS}s."
    fi
    sleep "$POLL_INTERVAL_SECONDS"
    waited=$((waited + POLL_INTERVAL_SECONDS))
  done
}

create_version() {
  local status version
  status="$(request POST "$1" "$2")"
  [ "$status" = 200 ] || [ "$status" = 201 ] || fail_with_body "Creating version returned $status"
  version="$(jq -r '.versions.latest.version // .version' "$BODY_FILE")"
  require_egress_policy "$version"
  wait_until_active "$version"
}

PROJECT_URL="${FOUNDRY_PROJECT_ENDPOINT%/}"
IMAGE_REPO="$(printf '%s' "$LEGACY_AGENT_NAME" | tr '[:upper:]' '[:lower:]')"

POLICY_JSON="$(az resource show --ids "$EGRESS_POLICY_ID" --api-version 2026-05-15-preview -o json)" \
  || { echo "Egress policy $EGRESS_POLICY_ID does not exist; aborting to avoid open egress." >&2; exit 1; }

EXPECTED_HOSTS="$(jq -cn --arg acct "$FOUNDRY_ACCOUNT_NAME" \
  '["\($acct).cognitiveservices.azure.com", "\($acct).openai.azure.com", "\($acct).services.ai.azure.com"]')"

printf '%s' "$POLICY_JSON" | jq -e --argjson want "$EXPECTED_HOSTS" '
  .properties.egressPolicy.mode == "Enforced"
  and .properties.egressPolicy.defaultAction == "Deny"
  and ([.properties.egressPolicy.rules[] | select(.action.actionType == "Allow") | .match.host] | sort) == $want
' >/dev/null || {
  echo "Egress policy $EGRESS_POLICY_ID does not enforce deny-by-default with exact Foundry account hosts." >&2
  exit 1
}

TAG="$(image_tag)"
build_image "$TAG"

IMAGE="$AZURE_CONTAINER_REGISTRY_ENDPOINT/$IMAGE_REPO:$TAG"
DEFINITION="$(definition_for "$IMAGE")"
printf 'header = "Authorization: Bearer %s"\nheader = "Content-Type: application/json"\n' \
  "$(az account get-access-token --resource https://ai.azure.com --query accessToken -o tsv)" > "$CURL_CONFIG"

deploy_agent() {
  AGENT_NAME="$1"
  AGENT_URL="$PROJECT_URL/agents/$AGENT_NAME?api-version=$API_VERSION"
  local status
  status="$(request GET "$AGENT_URL")"
  case "$status" in
    200)
      case "$(matching_status "$DEFINITION")" in
        active) echo "Latest version already runs $IMAGE with verified egress policy" ;;
        creating) wait_until_active "$(jq -r '.versions.latest.version' "$BODY_FILE")" ;;
        *) create_version "$PROJECT_URL/agents/$AGENT_NAME/versions?api-version=$API_VERSION" \
          "$(jq -n --argjson definition "$DEFINITION" '{definition: $definition}')" ;;
      esac
      ;;
    404)
      create_version "$PROJECT_URL/agents?api-version=$API_VERSION" \
        "$(jq -n --arg name "$AGENT_NAME" --argjson definition "$DEFINITION" '{name: $name, definition: $definition}')"
      ;;
    *) fail_with_body "Reading agent $AGENT_NAME returned $status" ;;
  esac

  echo "Hosted agent $AGENT_NAME is active on $IMAGE"
  echo "Responses endpoint: $PROJECT_URL/agents/$AGENT_NAME/endpoint/protocols/openai/responses?api-version=$API_VERSION"
}

AGENT_NAMES=("$LEGACY_AGENT_NAME")
if [ -n "$A2UI_AGENT_NAME" ] && [ "$A2UI_AGENT_NAME" != "$LEGACY_AGENT_NAME" ]; then
  AGENT_NAMES+=("$A2UI_AGENT_NAME")
fi
for agent in "${AGENT_NAMES[@]}"; do
  deploy_agent "$agent"
done
