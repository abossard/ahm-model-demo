# 04-energy workload

- Workload ID: `grid-ami-dispatch`

## Private Product Owner brief

The browser Product Owner uses this data as the source of truth.

```json
{
  "slot": "04-energy",
  "workloadId": "grid-ami-dispatch",
  "displayName": "Energy & utilities · Smart grid outage and meter dispatch",
  "realDescription": "We collect meter readings from district gateways for billing. Dispatchers use alerts from meters to find outages and assign crews.",
  "realWorkloadClass": "data-pipeline",
  "realArchitectureFlavor": "event-driven",
  "realOutcomes": [
    {
      "id": "O_METER_READINGS",
      "name": "Receive meter readings for billing",
      "summary": "Each month, measure the percentage of expected readings that reach billing within 30 minutes of their scheduled time.",
      "healthObjective": 99.95
    },
    {
      "id": "O_CREW_ASSIGNMENT",
      "name": "Assign crews to confirmed outages",
      "summary": "Each month, measure the percentage of confirmed outages that dispatchers assign to a crew within two minutes of confirmation.",
      "healthObjective": 99.95
    }
  ],
  "resourceGroup": "rg-ne-prd-0304",
  "location": "northeurope",
  "resources": [
    {
      "name": "agw-g304-01",
      "type": "Microsoft.Network/applicationGateways",
      "availabilityState": "Available",
      "tags": {
        "costCenter": "U-3040",
        "env": "prd",
        "regionCode": "ne-04",
        "opsGroup": "grp-b"
      },
      "metricNames": [
        "FailedRequests",
        "UnhealthyHostCount"
      ]
    },
    {
      "name": "ca-g304-01",
      "type": "Microsoft.App/containerApps",
      "availabilityState": "Available",
      "tags": {
        "costCenter": "U-3040",
        "env": "prd",
        "regionCode": "ne-04",
        "opsGroup": "grp-b"
      },
      "metricNames": [
        "Replicas",
        "RestartCount"
      ]
    },
    {
      "name": "ca-g304-02",
      "type": "Microsoft.App/containerApps",
      "availabilityState": "Unknown",
      "tags": {
        "costCenter": "U-3040",
        "env": "prd",
        "regionCode": "ne-04",
        "opsGroup": "grp-c"
      },
      "metricNames": [
        "RestartCount"
      ]
    },
    {
      "name": "evh-g304-01",
      "type": "Microsoft.EventHub/namespaces",
      "availabilityState": "Available",
      "tags": {
        "costCenter": "U-3040",
        "env": "prd",
        "regionCode": "ne-04",
        "opsGroup": "grp-b"
      },
      "metricNames": [
        "IncomingMessages",
        "ThrottledRequests"
      ]
    },
    {
      "name": "sbns-g304-01",
      "type": "Microsoft.ServiceBus/namespaces",
      "availabilityState": "Available",
      "tags": {
        "costCenter": "U-3040",
        "env": "prd",
        "regionCode": "ne-04",
        "opsGroup": "grp-b"
      },
      "metricNames": [
        "ActiveMessages",
        "DeadletteredMessages"
      ]
    },
    {
      "name": "psql-g304-01",
      "type": "Microsoft.DBforPostgreSQL/flexibleServers",
      "availabilityState": "Available",
      "tags": {
        "costCenter": "U-3040",
        "env": "prd",
        "regionCode": "ne-04",
        "opsGroup": "grp-b"
      },
      "metricNames": [
        "cpu_percent",
        "storage_percent"
      ]
    },
    {
      "name": "redis-g304-01",
      "type": "Microsoft.Cache/Redis",
      "availabilityState": "Available",
      "tags": {
        "costCenter": "U-3040",
        "env": "prd",
        "regionCode": "ne-04",
        "opsGroup": "grp-b"
      },
      "metricNames": [
        "serverLoad"
      ]
    },
    {
      "name": "sigr-g304-01",
      "type": "Microsoft.SignalRService/SignalR",
      "availabilityState": "Available",
      "tags": {
        "costCenter": "U-3040",
        "env": "prd",
        "regionCode": "ne-04",
        "opsGroup": "grp-b"
      },
      "metricNames": [
        "SystemErrors",
        "ConnectionQuotaUtilization"
      ]
    },
    {
      "name": "adf-g304-01",
      "type": "Microsoft.DataFactory/factories",
      "availabilityState": "Available",
      "tags": {
        "costCenter": "U-3041",
        "env": "prd",
        "regionCode": "ne-04",
        "opsGroup": "grp-c"
      },
      "metricNames": [
        "PipelineFailedRuns"
      ]
    },
    {
      "name": "stg304d01",
      "type": "Microsoft.Storage/storageAccounts",
      "availabilityState": "Available",
      "tags": {
        "costCenter": "U-3040",
        "env": "prd",
        "regionCode": "ne-04",
        "opsGroup": "grp-b"
      },
      "metricNames": [
        "Availability"
      ]
    },
    {
      "name": "kv-g304-01",
      "type": "Microsoft.KeyVault/vaults",
      "availabilityState": "Available",
      "tags": {
        "costCenter": "U-3040",
        "env": "prd",
        "regionCode": "ne-04",
        "opsGroup": "grp-b"
      },
      "metricNames": [
        "Availability"
      ]
    },
    {
      "name": "law-g304-01",
      "type": "Microsoft.OperationalInsights/workspaces",
      "availabilityState": "Unknown",
      "tags": {
        "costCenter": "U-3041",
        "env": "prd",
        "regionCode": "ne-04",
        "opsGroup": "grp-c"
      },
      "metricNames": []
    }
  ]
}
```

## Round 4 browser action log

```text
1. node [redacted path] start 04-energy grid-ami-dispatch 2>&1 | tee [redacted path]
2. node [redacted path] act 04-energy '[{"op":"clickTab","name":"Model"},{"op":"clickOption","index":0},{"op":"clickOption","index":4},{"op":"clickOption","index":6},{"op":"clickOption","index":9},{"op":"clickOption","index":12},{"op":"clickButton","name":"Apply answers"}]' 2>&1 | tee [redacted path]
3. node [redacted path] act 04-energy '[{"op":"clickTab","name":"Model"},{"op":"clickOption","index":1},{"op":"clickOption","index":3},{"op":"clickOption","index":6},{"op":"clickOption","index":10},{"op":"clickOption","index":15},{"op":"clickOption","index":21},{"op":"clickOption","index":25},{"op":"clickButton","name":"Apply and build plan"}]' 2>&1 | tee [redacted path]
4. node [redacted path] act 04-energy '[{"op":"clickTab","name":"Model"},{"op":"sendChat","text":"Correct the noncritical domain roles without changing the Standard live path. ca-g304-02 is a Limited internal reporting portal, not the live Event Hub or Service Bus worker. adf-g304-01 and stg304d01 are one Limited nightly batch ETL and storage path, not a content store in interactive requests. Put ca-g304-02 in a separate Limited reporting path, put adf-g304-01 and stg304d01 together in a Limited batch path, and keep all three outside the 99.95 percent critical impact. Keep agw-g304-01, ca-g304-01, sigr-g304-01, evh-g304-01, sbns-g304-01, psql-g304-01, redis-g304-01, and kv-g304-01 Standard in the live model. Keep law-g304-01 observability-only. Preserve 99.95 percent for interactive and async flows, less than 500 milliseconds interactive latency, and less than 60 seconds event freshness. Regenerate the graph, plan.md, and modelspec.md."}]' 2>&1 | tee [redacted path]
5. node [redacted path] act 04-energy '[{"op":"clickTab","name":"Model"},{"op":"sendChat","text":"Remove the duplicate stg304d01 binding from Interactive requests and delete the Nightly batch store component from that flow. stg304d01 must appear exactly once, bound only to the Limited batch ETL flow with adf-g304-01. Keep ca-g304-02 only once in the separate Limited reporting path. Keep the eight live resources Standard in their two 99.95 percent flows, and keep law-g304-01 outside the entity set. Regenerate the graph, plan.md, and modelspec.md so no resource ID is duplicated across flows."}]' 2>&1 | tee [redacted path]
6. node [redacted path] act 04-energy '[{"op":"clickTab","name":"Model"},{"op":"clickButton","name":"Move to review"}]' 2>&1 | tee [redacted path]
7. node [redacted path] act 04-energy '[{"op":"clickTab","name":"Model"},{"op":"clickTab","name":"Changes"}]' 2>&1 | tee [redacted path]
8. node [redacted path] act 04-energy '[{"op":"clickTab","name":"Model"},{"op":"clickTab","name":"Plan (plan.md)"}]' 2>&1 | tee [redacted path]
9. node [redacted path] act 04-energy '[{"op":"clickTab","name":"Model"},{"op":"clickTab","name":"Plan \\(plan\\.md\\)"}]' 2>&1 | tee [redacted path]
10. node [redacted path] act 04-energy '[{"op":"clickTab","name":"Model"},{"op":"clickTab","name":"Spec"}]' 2>&1 | tee [redacted path]
```
