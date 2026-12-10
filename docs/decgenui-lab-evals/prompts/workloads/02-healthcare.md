# 02-healthcare workload

- Workload ID: `clinical-dicom-hub`

## Private Product Owner brief

The browser Product Owner uses this data as the source of truth.

```json
{
  "slot": "02-healthcare",
  "workloadId": "clinical-dicom-hub",
  "displayName": "Healthcare · Clinical imaging and FHIR hub",
  "realDescription": "Radiologists need timely access to new DICOM studies. Partner systems need FHIR R4 records from HL7 v2 messages to keep orders and results current.",
  "realWorkloadClass": "interactive",
  "realArchitectureFlavor": "event-driven",
  "realOutcomes": [
    {
      "id": "O_STUDY_ACCESS",
      "name": "Access to new studies",
      "summary": "Radiologists can open new studies within five minutes after the scanner sends them.",
      "healthObjective": 99.9
    },
    {
      "id": "O_RECORD_DELIVERY",
      "name": "Delivery of orders and results",
      "summary": "Partner systems accept valid FHIR R4 records within two minutes after the hub receives the corresponding HL7 v2 messages.",
      "healthObjective": 99.9
    }
  ],
  "resourceGroup": "rg-us-prd-0701",
  "location": "eastus",
  "resources": [
    {
      "name": "apim-h701-01",
      "type": "Microsoft.ApiManagement/service",
      "availabilityState": "Available",
      "tags": {
        "costCenter": "CC-7011",
        "env": "prd",
        "site": "eus-07",
        "compliance": "tier-a"
      },
      "metricNames": [
        "Duration",
        "Capacity"
      ]
    },
    {
      "name": "app-p07-a1",
      "type": "Microsoft.Web/sites",
      "availabilityState": "Available",
      "tags": {
        "costCenter": "CC-7011",
        "env": "prd",
        "site": "eus-07",
        "compliance": "tier-a"
      },
      "metricNames": [
        "Http5xx",
        "HttpResponseTime"
      ]
    },
    {
      "name": "asp-p07-01",
      "type": "Microsoft.Web/serverfarms",
      "availabilityState": "Available",
      "tags": {
        "costCenter": "CC-7011",
        "env": "prd",
        "site": "eus-07",
        "compliance": "tier-a"
      },
      "metricNames": [
        "HttpQueueLength"
      ]
    },
    {
      "name": "func-p07-x2",
      "type": "Microsoft.Web/sites",
      "availabilityState": "Available",
      "tags": {
        "costCenter": "CC-7011",
        "env": "prd",
        "site": "eus-07",
        "compliance": "tier-a"
      },
      "metricNames": [
        "FunctionExecutionCount"
      ]
    },
    {
      "name": "sbns-h701-01",
      "type": "Microsoft.ServiceBus/namespaces",
      "availabilityState": "Available",
      "tags": {
        "costCenter": "CC-7011",
        "env": "prd",
        "site": "eus-07",
        "compliance": "tier-a"
      },
      "metricNames": [
        "ActiveMessages",
        "DeadletteredMessages"
      ]
    },
    {
      "name": "egst-h701-02",
      "type": "Microsoft.EventGrid/systemTopics",
      "availabilityState": "Unknown",
      "tags": {
        "costCenter": "CC-7011",
        "env": "prd",
        "site": "eus-07",
        "compliance": "tier-a"
      },
      "metricNames": [
        "DeliveryAttemptFailCount"
      ]
    },
    {
      "name": "ws-h701-01",
      "type": "Microsoft.HealthcareApis/workspaces",
      "availabilityState": "Unknown",
      "tags": {
        "costCenter": "CC-7011",
        "env": "prd",
        "site": "eus-07",
        "compliance": "tier-a"
      },
      "metricNames": []
    },
    {
      "name": "sth701b04",
      "type": "Microsoft.Storage/storageAccounts",
      "availabilityState": "Available",
      "tags": {
        "costCenter": "CC-7011",
        "env": "prd",
        "site": "eus-07",
        "compliance": "tier-a"
      },
      "metricNames": [
        "Availability",
        "SuccessE2ELatency"
      ]
    },
    {
      "name": "kv-h701-p",
      "type": "Microsoft.KeyVault/vaults",
      "availabilityState": "Available",
      "tags": {
        "costCenter": "CC-7011",
        "env": "prd",
        "site": "eus-07",
        "compliance": "tier-a"
      },
      "metricNames": [
        "Availability"
      ]
    },
    {
      "name": "psql-h701-01",
      "type": "Microsoft.DBforPostgreSQL/flexibleServers",
      "availabilityState": "Available",
      "tags": {
        "costCenter": "CC-7011",
        "env": "prd",
        "site": "eus-07",
        "compliance": "tier-a"
      },
      "metricNames": [
        "cpu_percent"
      ]
    },
    {
      "name": "func-p07-sbx9",
      "type": "Microsoft.Web/sites",
      "availabilityState": "Unknown",
      "tags": {
        "costCenter": "CC-7011",
        "env": "tst",
        "site": "eus-07",
        "compliance": "tier-c"
      },
      "metricNames": []
    },
    {
      "name": "sth701b09",
      "type": "Microsoft.Storage/storageAccounts",
      "availabilityState": "Available",
      "tags": {
        "costCenter": "CC-7011",
        "env": "prd",
        "site": "eus-07",
        "compliance": "tier-a"
      },
      "metricNames": [
        "Availability"
      ]
    },
    {
      "name": "appi-h701",
      "type": "Microsoft.Insights/components",
      "availabilityState": "Unknown",
      "tags": {
        "costCenter": "CC-7012",
        "env": "prd",
        "site": "eus-07",
        "compliance": "tier-a"
      },
      "metricNames": [
        "requests/failed"
      ]
    }
  ]
}
```

## Round 4 browser action log

```text
1. node [redacted path] start 02-healthcare clinical-dicom-hub
2. node [redacted path] act 02-healthcare '[{"op":"clickOption","index":0},{"op":"clickOption","index":3},{"op":"clickOption","index":7},{"op":"clickOption","index":9},{"op":"clickOption","index":14},{"op":"clickButton","name":"Apply answers"}]'
3. node [redacted path] act 02-healthcare '[{"op":"clickOption","index":1},{"op":"clickOption","index":5},{"op":"clickOption","index":12},{"op":"clickOption","index":16},{"op":"clickOption","index":20},{"op":"clickButton","name":"Apply scope and objectives"}]'
4. node [redacted path] act 02-healthcare '[{"op":"clickButton","name":"Move to review"}]'
5. node [redacted path] act 02-healthcare '[{"op":"clickTab","name":"Changes"}]'
6. node [redacted path] act 02-healthcare '[{"op":"clickButton","name":"Refine scope or objectives"}]'
7. node [redacted path] act 02-healthcare '[{"op":"sendChat","text":"Repair the Review model without changing the accepted SLOs: add asp-p07-01 as a Standard dependency of app-p07-a1 in the synchronous flow; add egst-h701-02 as a Limited component in the async flow with func-p07-x2 and sbns-h701-01; keep appi-h701 as an observability source only; keep 99.9% availability, request latency below 3 seconds, the exclusions for func-p07-sbx9 and sth701b09, and all other current scope. Regenerate the graph, plan.md, modelspec.md, and change ledger, and keep Review current."}]'
8. node [redacted path] act 02-healthcare '[{"op":"clickTab","name":"Changes"}]'
```
