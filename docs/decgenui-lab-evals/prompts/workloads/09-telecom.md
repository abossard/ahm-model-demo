# 09-telecom workload

- Workload ID: `telco-5g-mediation`

## Private Product Owner brief

The browser Product Owner uses this data as the source of truth.

```json
{
  "slot": "09-telecom",
  "workloadId": "telco-5g-mediation",
  "displayName": "Telecom · 5G subscriber mediation and rating",
  "realDescription": "The platform collects 5G call events, rates usage, and preserves service health at peak load.",
  "realWorkloadClass": "data-pipeline",
  "realArchitectureFlavor": "event-driven",
  "realOutcomes": [
    {
      "id": "O_EVENT_FLOW",
      "name": "Sustain event flow",
      "summary": "Call and session events enter the rated stream inside the agreed delay target.",
      "healthObjective": 99.99
    },
    {
      "id": "O_RATED_DELIVERY",
      "name": "Deliver rated records",
      "summary": "Rated records reach the downstream accounting feed without loss or duplication.",
      "healthObjective": 99.99
    }
  ],
  "resourceGroup": "rg-fr-prd-0835",
  "location": "francecentral",
  "resources": [
    {
      "name": "apim-f835-01",
      "type": "Microsoft.ApiManagement/service",
      "availabilityState": "Available",
      "tags": {
        "costCenter": "FR-8352",
        "env": "prd",
        "domain": "bss-09",
        "opsTeam": "net-core-2"
      },
      "metricNames": [
        "Capacity",
        "Duration"
      ]
    },
    {
      "name": "evh-f835-01",
      "type": "Microsoft.EventHub/namespaces",
      "availabilityState": "Available",
      "tags": {
        "costCenter": "FR-8352",
        "env": "prd",
        "domain": "bss-09",
        "opsTeam": "net-core-2"
      },
      "metricNames": [
        "IncomingMessages",
        "ThrottledRequests"
      ]
    },
    {
      "name": "func-f835-01",
      "type": "Microsoft.Web/sites",
      "availabilityState": "Available",
      "tags": {
        "costCenter": "FR-8352",
        "env": "prd",
        "domain": "bss-09",
        "opsTeam": "net-core-2"
      },
      "metricNames": [
        "FunctionExecutionCount",
        "Http5xx"
      ]
    },
    {
      "name": "func-f835-02",
      "type": "Microsoft.Web/sites",
      "availabilityState": "Degraded",
      "tags": {
        "costCenter": "FR-8352",
        "env": "prd",
        "domain": "bss-09",
        "opsTeam": "net-core-2"
      },
      "metricNames": [
        "FunctionExecutionCount",
        "Http5xx"
      ]
    },
    {
      "name": "func-f835-09",
      "type": "Microsoft.Web/sites",
      "availabilityState": "Unknown",
      "tags": {
        "costCenter": "FR-8352",
        "env": "nprd",
        "domain": "bss-09",
        "opsTeam": "net-core-2",
        "lifecycle": "hold"
      },
      "metricNames": []
    },
    {
      "name": "db-f835-01",
      "type": "Microsoft.Sql/servers/databases",
      "availabilityState": "Available",
      "tags": {
        "costCenter": "FR-8352",
        "env": "prd",
        "domain": "bss-09",
        "opsTeam": "net-core-2"
      },
      "metricNames": [
        "cpu_percent",
        "connection_failed"
      ]
    },
    {
      "name": "sbns-f835-01",
      "type": "Microsoft.ServiceBus/namespaces",
      "availabilityState": "Available",
      "tags": {
        "costCenter": "FR-8352",
        "env": "prd",
        "domain": "bss-09",
        "opsTeam": "net-core-2"
      },
      "metricNames": [
        "ActiveMessages",
        "DeadletteredMessages"
      ]
    },
    {
      "name": "redis-f835-01",
      "type": "Microsoft.Cache/Redis",
      "availabilityState": "Available",
      "tags": {
        "costCenter": "FR-8352",
        "env": "prd",
        "domain": "bss-09",
        "opsTeam": "net-core-2"
      },
      "metricNames": [
        "allusedmemorypercentage",
        "alloperationsPerSecond"
      ]
    },
    {
      "name": "stf835r01",
      "type": "Microsoft.Storage/storageAccounts",
      "availabilityState": "Available",
      "tags": {
        "costCenter": "FR-8352",
        "env": "prd",
        "domain": "bss-09",
        "opsTeam": "net-core-2"
      },
      "metricNames": [
        "Availability",
        "SuccessE2ELatency"
      ]
    },
    {
      "name": "kv-f835-01",
      "type": "Microsoft.KeyVault/vaults",
      "availabilityState": "Available",
      "tags": {
        "costCenter": "FR-8352",
        "env": "prd",
        "domain": "bss-09",
        "opsTeam": "net-core-2"
      },
      "metricNames": [
        "Availability",
        "ServiceApiLatency"
      ]
    },
    {
      "name": "vnet-f835-01",
      "type": "Microsoft.Network/virtualNetworks",
      "availabilityState": "Unknown",
      "tags": {
        "costCenter": "FR-8352",
        "env": "prd",
        "domain": "bss-09",
        "opsTeam": "net-core-2"
      },
      "metricNames": []
    },
    {
      "name": "nsg-f835-01",
      "type": "Microsoft.Network/networkSecurityGroups",
      "availabilityState": "Unknown",
      "tags": {
        "costCenter": "FR-8352",
        "env": "prd",
        "domain": "bss-09",
        "opsTeam": "net-core-2"
      },
      "metricNames": []
    }
  ]
}
```

## Round 4 browser action log

```text
1. node [redacted path] start 09-telecom telco-5g-mediation
2. node [redacted path] act 09-telecom '[{"op":"clickOption","index":2},{"op":"clickOption","index":4},{"op":"clickOption","index":7},{"op":"clickOption","index":10},{"op":"clickOption","index":15},{"op":"clickButton","name":"Apply answers"}]'
3. node [redacted path] act 09-telecom '[{"op":"clickOption","index":2},{"op":"clickOption","index":3},{"op":"clickOption","index":8},{"op":"clickOption","index":14},{"op":"clickOption","index":19},{"op":"clickButton","name":"Apply scope and objectives"}]'
4. node [redacted path] act 09-telecom '[{"op":"clickButton","name":"Move to review"}]'
5. node [redacted path] act 09-telecom '[{"op":"clickButton","name":"Refine scope or objectives"}]'
6. node [redacted path] act 09-telecom '[{"op":"sendChat","text":"Set stf835r01 to Limited impact in the event-processing flow. Keep all other resource impacts, both 99.99% flow objectives, the 250 ms request latency target, the 60 s freshness target, and the current topology unchanged. Regenerate the graph, plan.md, and modelspec.md."}]'
7. node [redacted path] act 09-telecom '[{"op":"sendChat","text":"Correct the event-flow impact rollup. Keep only stf835r01 as Limited. Set func-f835-01, sbns-f835-01, and db-f835-01 to Standard, and keep the Event processor component Standard. A Limited storage child must not downgrade its parent component or sibling resources. Keep evh-f835-01, all request-flow resources, both 99.99% objectives, and the topology unchanged. Regenerate the graph and documents."}]'
8. node [redacted path] act 09-telecom '[{"op":"clickOption","index":0},{"op":"clickOption","index":3},{"op":"clickOption","index":6},{"op":"clickOption","index":10},{"op":"clickOption","index":12},{"op":"clickOption","index":17},{"op":"clickOption","index":23},{"op":"clickOption","index":28},{"op":"clickButton","name":"Apply scope and objectives"}]'
9. node [redacted path] act 09-telecom '[{"op":"clickTab","name":"Changes"}]'
10. node [redacted path] act 09-telecom '[{"op":"clickTab","name":"Spec"}]'
11. node [redacted path] act 09-telecom '[{"op":"clickTab","name":"Plan"}]'
12. node [redacted path] act 09-telecom '[{"op":"clickTab","name":"Model"}]'
```
