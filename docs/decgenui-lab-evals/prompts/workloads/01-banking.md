# 01-banking workload

- Workload ID: `sepa-clearing-core`

## Private Product Owner brief

The browser Product Owner uses this data as the source of truth.

```json
{
  "slot": "01-banking",
  "workloadId": "sepa-clearing-core",
  "displayName": "Retail banking · SEPA instant clearing",
  "realDescription": "The workload must clear eligible instant instructions within strict latency limits. It must keep evidence and continuity during component failures.",
  "realWorkloadClass": "api",
  "realArchitectureFlavor": "microservices",
  "realOutcomes": [
    {
      "id": "O_ACCEPTANCE_01",
      "name": "Accept eligible instructions quickly",
      "summary": "Customers receive a final acceptance result within the agreed time limit.",
      "healthObjective": 99.95
    },
    {
      "id": "O_CONTINUITY_01",
      "name": "Continue critical processing",
      "summary": "Eligible instructions continue through validation, transfer, and evidence capture during a component fault.",
      "healthObjective": 99.95
    }
  ],
  "resourceGroup": "rg-eu-prd-0412",
  "location": "westeurope",
  "resources": [
    {
      "name": "apim-eu04-01",
      "type": "Microsoft.ApiManagement/service",
      "availabilityState": "Available",
      "tags": {
        "costCenter": "CC-4812",
        "env": "prd",
        "appCode": "APP-0412",
        "tier": "t1"
      },
      "metricNames": [
        "Capacity",
        "Duration"
      ]
    },
    {
      "name": "aks-weu-0412p",
      "type": "Microsoft.ContainerService/managedClusters",
      "availabilityState": "Available",
      "tags": {
        "costCenter": "CC-4812",
        "env": "prd",
        "appCode": "APP-0412",
        "owner": "finops-eu"
      },
      "metricNames": [
        "node_cpu_usage_percentage",
        "apiserver_cpu_usage_percentage"
      ]
    },
    {
      "name": "sbns-k91q-p",
      "type": "Microsoft.ServiceBus/namespaces",
      "availabilityState": "Available",
      "tags": {
        "costCenter": "CC-4812",
        "env": "prd",
        "appCode": "APP-0412",
        "tier": "t1"
      },
      "metricNames": [
        "ActiveMessages",
        "ServerSendLatency"
      ]
    },
    {
      "name": "db-0412-01",
      "type": "Microsoft.Sql/servers/databases",
      "availabilityState": "Degraded",
      "tags": {
        "costCenter": "CC-4812",
        "env": "prd",
        "appCode": "APP-0412",
        "tier": "t1"
      },
      "metricNames": [
        "cpu_percent",
        "connection_failed"
      ]
    },
    {
      "name": "redis-c04p",
      "type": "Microsoft.Cache/Redis",
      "availabilityState": "Available",
      "tags": {
        "costCenter": "CC-4812",
        "env": "prd",
        "appCode": "APP-0412",
        "tier": "t1"
      },
      "metricNames": [
        "allserverLoad",
        "allusedmemorypercentage"
      ]
    },
    {
      "name": "evh-m88a-p",
      "type": "Microsoft.EventHub/namespaces",
      "availabilityState": "Available",
      "tags": {
        "costCenter": "CC-4812",
        "env": "prd",
        "appCode": "APP-0412",
        "tier": "t1"
      },
      "metricNames": [
        "ServerErrors",
        "ThrottledRequests"
      ]
    },
    {
      "name": "st0412xkp01",
      "type": "Microsoft.Storage/storageAccounts",
      "availabilityState": "Available",
      "tags": {
        "costCenter": "CC-4812",
        "env": "prd",
        "appCode": "APP-0412",
        "tier": "t1"
      },
      "metricNames": [
        "Availability",
        "SuccessE2ELatency"
      ]
    },
    {
      "name": "kv-0412-sec",
      "type": "Microsoft.KeyVault/vaults",
      "availabilityState": "Available",
      "tags": {
        "costCenter": "CC-4812",
        "env": "prd",
        "appCode": "APP-0412",
        "owner": "finops-eu"
      },
      "metricNames": [
        "Availability",
        "ServiceApiLatency"
      ]
    },
    {
      "name": "ca-0412-zk01",
      "type": "Microsoft.App/containerApps",
      "availabilityState": "Available",
      "tags": {
        "costCenter": "CC-4812",
        "env": "prd",
        "appCode": "APP-0412",
        "tier": "t1"
      },
      "metricNames": [
        "ResponseTime",
        "RestartCount"
      ]
    },
    {
      "name": "ca-0412-tmp02",
      "type": "Microsoft.App/containerApps",
      "availabilityState": "Unknown",
      "tags": {
        "costCenter": "CC-7719",
        "env": "prd",
        "appCode": "APP-0412",
        "owner": "platform-eu"
      },
      "metricNames": []
    },
    {
      "name": "st0412xka02",
      "type": "Microsoft.Storage/storageAccounts",
      "availabilityState": "Available",
      "tags": {
        "costCenter": "CC-7719",
        "env": "prd",
        "appCode": "APP-0412",
        "tier": "t3"
      },
      "metricNames": []
    },
    {
      "name": "law-weu-0412",
      "type": "Microsoft.OperationalInsights/workspaces",
      "availabilityState": "Available",
      "tags": {
        "costCenter": "CC-4812",
        "env": "prd",
        "appCode": "APP-0412",
        "owner": "platform-eu"
      },
      "metricNames": []
    }
  ]
}
```

## Round 4 browser action log

```text
1. node [redacted path] start 01-banking sepa-clearing-core
2. node [redacted path] act 01-banking '[{"op":"clickOption","index":0},{"op":"clickOption","index":10},{"op":"clickButton","name":"Apply answers"}]'
3. node [redacted path] act 01-banking '[{"op":"clickOption","index":0},{"op":"clickOption","index":3},{"op":"clickOption","index":6},{"op":"clickOption","index":10},{"op":"clickButton","name":"Apply and build plan"}]'
4. node [redacted path] act 01-banking '[{"op":"clickOption","index":1},{"op":"clickOption","index":4},{"op":"clickOption","index":10},{"op":"clickOption","index":15},{"op":"clickOption","index":19},{"op":"clickOption","index":27},{"op":"clickOption","index":31},{"op":"clickButton","name":"Apply scope & objectives"}]'
5. node [redacted path] act 01-banking '[{"op":"clickOption","index":1},{"op":"clickOption","index":4},{"op":"clickOption","index":10},{"op":"clickOption","index":15},{"op":"clickOption","index":19},{"op":"clickOption","index":27},{"op":"clickOption","index":31},{"op":"clickButton","name":"Apply scope"}]'
6. sleep 10 && node [redacted path] act 01-banking '[{"op":"sendChat","text":"Apply these final objective and impact corrections. Mark st0412xkp01 Limited impact, not Standard. Keep ca-0412-zk01 and evh-m88a-p Limited. Keep all other included resources Standard. For queued work, the settlement completion target is less than 10 seconds, not 60 seconds. Preserve 99.95% availability and p99 request latency below 800 ms. Update the graph, plan.md, and modelspec.md."}]'
7. node [redacted path] act 01-banking '[{"op":"clickButton","name":"Move to review"}]'
8. node [redacted path] act 01-banking '[{"op":"clickTab","name":"Changes"}]'
9. node [redacted path] act 01-banking '[{"op":"clickTab","name":"Spec"}]'
```
