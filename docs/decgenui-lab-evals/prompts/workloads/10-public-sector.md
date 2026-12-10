# 10-public-sector workload

- Workload ID: `civic-tax-portal`

## Private Product Owner brief

The browser Product Owner uses this data as the source of truth.

```json
{
  "slot": "10-public-sector",
  "workloadId": "civic-tax-portal",
  "displayName": "Public sector · National tax filing portal",
  "realDescription": "We help citizens confirm their identity and file national tax returns, even when traffic peaks near the deadline. Auditors review filings in a separate application.",
  "realWorkloadClass": "interactive",
  "realArchitectureFlavor": "n-tier",
  "realOutcomes": [
    {
      "id": "O_VERIFY_IDENTITY",
      "name": "Confirm identity",
      "summary": "Citizens who submit valid documents get a verification result within two minutes.",
      "healthObjective": 99.95
    },
    {
      "id": "O_FILE_RETURN",
      "name": "File a tax return",
      "summary": "Citizens get a receipt within 30 seconds after they submit a complete return.",
      "healthObjective": 99.95
    }
  ],
  "resourceGroup": "rg-ca-prd-0118",
  "location": "canadacentral",
  "resources": [
    {
      "name": "ep-v118-01",
      "type": "Microsoft.Cdn/profiles/afdEndpoints",
      "availabilityState": "Unknown",
      "tags": {
        "costCenter": "PRG-118",
        "env": "prd",
        "branch": "ca-18",
        "classification": "protected-b"
      },
      "metricNames": []
    },
    {
      "name": "agw-v118-01",
      "type": "Microsoft.Network/applicationGateways",
      "availabilityState": "Available",
      "tags": {
        "costCenter": "PRG-118",
        "env": "prd",
        "branch": "ca-18",
        "classification": "protected-b"
      },
      "metricNames": [
        "HealthyHostCount",
        "ApplicationGatewayTotalTime"
      ]
    },
    {
      "name": "app-v118-01",
      "type": "Microsoft.Web/sites",
      "availabilityState": "Degraded",
      "tags": {
        "costCenter": "PRG-118",
        "env": "prd",
        "branch": "ca-18",
        "classification": "protected-b"
      },
      "metricNames": [
        "Requests",
        "Http5xx"
      ]
    },
    {
      "name": "app-v118-02",
      "type": "Microsoft.Web/sites",
      "availabilityState": "Available",
      "tags": {
        "costCenter": "PRG-118",
        "env": "prd",
        "branch": "ca-18",
        "classification": "protected-b"
      },
      "metricNames": [
        "Requests",
        "Http5xx"
      ]
    },
    {
      "name": "db-v118-01",
      "type": "Microsoft.Sql/servers/databases",
      "availabilityState": "Available",
      "tags": {
        "costCenter": "PRG-118",
        "env": "prd",
        "branch": "ca-18",
        "classification": "protected-b"
      },
      "metricNames": [
        "cpu_percent",
        "deadlock"
      ]
    },
    {
      "name": "sbns-v118-01",
      "type": "Microsoft.ServiceBus/namespaces",
      "availabilityState": "Available",
      "tags": {
        "costCenter": "PRG-118",
        "env": "prd",
        "branch": "ca-18",
        "classification": "protected-b"
      },
      "metricNames": [
        "ActiveMessages",
        "ThrottledRequests"
      ]
    },
    {
      "name": "logic-v118-01",
      "type": "Microsoft.Logic/workflows",
      "availabilityState": "Available",
      "tags": {
        "costCenter": "PRG-118",
        "env": "prd",
        "branch": "ca-18",
        "classification": "protected-b"
      },
      "metricNames": [
        "RunsFailed",
        "RunLatency"
      ]
    },
    {
      "name": "cog-v118-01",
      "type": "Microsoft.CognitiveServices/accounts",
      "availabilityState": "Degraded",
      "tags": {
        "costCenter": "PRG-118",
        "env": "prd",
        "branch": "ca-18",
        "classification": "protected-b"
      },
      "metricNames": [
        "BlockedCalls",
        "ServerErrors"
      ]
    },
    {
      "name": "stv118f01",
      "type": "Microsoft.Storage/storageAccounts",
      "availabilityState": "Available",
      "tags": {
        "costCenter": "PRG-118",
        "env": "prd",
        "branch": "ca-18",
        "classification": "protected-b"
      },
      "metricNames": [
        "Availability",
        "SuccessE2ELatency"
      ]
    },
    {
      "name": "kv-v118-01",
      "type": "Microsoft.KeyVault/vaults",
      "availabilityState": "Available",
      "tags": {
        "costCenter": "PRG-118",
        "env": "prd",
        "branch": "ca-18",
        "classification": "protected-b"
      },
      "metricNames": [
        "Availability"
      ]
    },
    {
      "name": "appi-v118-01",
      "type": "Microsoft.Insights/components",
      "availabilityState": "Available",
      "tags": {
        "costCenter": "PRG-118",
        "env": "prd",
        "branch": "ca-18",
        "classification": "protected-b"
      },
      "metricNames": [
        "availabilityResults/availabilityPercentage",
        "availabilityResults/duration"
      ]
    },
    {
      "name": "wt-v118-01",
      "type": "Microsoft.Insights/webtests",
      "availabilityState": "Unknown",
      "tags": {
        "costCenter": "PRG-118",
        "env": "prd",
        "branch": "ca-18",
        "classification": "protected-b"
      },
      "metricNames": []
    }
  ]
}
```

## Round 4 browser action log

```text
1. node [redacted path] start 10-public-sector civic-tax-portal
2. node [redacted path] act 10-public-sector '[{"op":"clickOption","index":0},{"op":"clickOption","index":4},{"op":"clickOption","index":6},{"op":"clickOption","index":9},{"op":"clickOption","index":13},{"op":"clickButton","name":"Apply answers"}]'
3. node [redacted path] act 10-public-sector '[{"op":"clickOption","index":1},{"op":"clickOption","index":4},{"op":"clickOption","index":6},{"op":"clickOption","index":10},{"op":"clickOption","index":15},{"op":"clickOption","index":23},{"op":"clickOption","index":26},{"op":"clickButton","name":"Apply scope and objectives"}]'
4. node [redacted path] act 10-public-sector '[{"op":"clickButton","name":"Move to review"}]'
5. node [redacted path] act 10-public-sector '[{"op":"clickButton","name":"Refine scope or objectives"}]'
6. node [redacted path] act 10-public-sector '[{"op":"sendChat","text":"Keep the workload in review and correct these two missing scope details. Add ep-v118-01 as the Standard Front Door edge resource alongside agw-v118-01. Set stv118f01 as Standard because filing support documents are on the critical filing path. Keep logic-v118-01, app-v118-02, and cog-v118-01 Limited; keep the 99.95% interactive availability objective. Update the graph, plan.md, modelspec.md, and Changes diff atomically."}]'
7. node [redacted path] act 10-public-sector '[{"op":"clickOption","index":0},{"op":"clickOption","index":4},{"op":"clickOption","index":7},{"op":"clickOption","index":10},{"op":"clickOption","index":15},{"op":"clickButton","name":"Apply scope and objectives"}]'
8. node [redacted path] act 10-public-sector '[{"op":"clickButton","name":"Move to review"}]'
9. printf '%s\n' 'MODEL' && node [redacted path] act 10-public-sector '[{"op":"clickTab","name":"Model"}]' | jq '{revision:.page.revision,stage:[.page.milestones[]|select(.current==true)][0].label,readiness:[.page.workplaceTexts[]|select(startswith("Readiness:"))][0],graph:{entityCount:.page.graphSummary.entityCount,signalCount:.page.graphSummary.signalCount,entities:[.page.graphSummary.entities[]|.text]},errors:.page.errorBanner}' && printf '%s\n' 'CHANGES' && node [redacted path] act 10-public-sector '[{"op":"clickTab","name":"Changes"}]' | jq '{revision:.page.revision,diffSummary:.page.diffSummary,errors:.page.errorBanner}' && printf '%s\n' 'PLAN' && node [redacted path] act 10-public-sector '[{"op":"clickTab","name":"Plan"}]' | jq '{revision:.page.revision,chars:.page.planMarkdownChars,preview:.page.planMarkdownPreview,errors:.page.errorBanner}' && printf '%s\n' 'SPEC' && node [redacted path] act 10-public-sector '[{"op":"clickTab","name":"Spec"}]' | jq '{revision:.page.revision,chars:.page.modelSpecMarkdownChars,preview:.page.modelSpecMarkdownPreview,errors:.page.errorBanner}'
```
