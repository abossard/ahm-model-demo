#!/usr/bin/env bash
set -euo pipefail

: "${SERVICE_WEB_FQDN:?SERVICE_WEB_FQDN deployment output is required}"

web_url="https://${SERVICE_WEB_FQDN}"

printf '\nOpen the deployed application:\n'
printf '  Web application: %s/\n' "$web_url"
printf '  Health model API: %s/api/health-model\n' "$web_url"

if [[ -n "${DECGENUI_LAB_URL:-}" ]]; then
  printf '  A2UI Model Builder: %s#a2ui-builder (append ?key=<DECGENUI_ACCESS_KEY> on first visit)\n' "${DECGENUI_LAB_URL%/}/"
fi

if [[ -n "${GRAFANA_DASHBOARD_ID:-}" ]]; then
  printf '  Grafana health dashboard: https://portal.azure.com/#resource%s\n' "$GRAFANA_DASHBOARD_ID"
fi
