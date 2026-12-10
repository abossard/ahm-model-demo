# 05-aviation workload

- Workload ID: `airside-turnaround-ops`

## Private Product Owner brief

The browser Product Owner uses this data as the source of truth.

```json
{
  "slot": "05-aviation",
  "workloadId": "airside-turnaround-ops",
  "displayName": "Aviation · Real-time gate and turnaround operations",
  "realDescription": "I coordinate stand readiness, movement updates, and partner handoffs from live operational data. I need control teams to act before delays affect the next movement.",
  "realWorkloadClass": "interactive",
  "realArchitectureFlavor": "microservices",
  "realOutcomes": [
    {
      "id": "O_CURRENT_CONTROL",
      "name": "Keep stand decisions current",
      "summary": "Control teams can view current status and publish stand changes in seconds.",
      "healthObjective": 99.99
    },
    {
      "id": "O_UPDATE_CONTINUITY",
      "name": "Continue critical updates",
      "summary": "Critical operational events reach state stores and user clients without loss.",
      "healthObjective": 99.99
    }
  ],
  "resourceGroup": "rg-uk-prd-0519",
  "location": "uksouth",
  "resources": [
    {
      "name": "afd-u519-01",
      "type": "Microsoft.Cdn/profiles/afdEndpoints",
      "availabilityState": "Degraded",
      "tags": {
        "costCenter": "AV-5190",
        "env": "prd",
        "cluster": "uk-s1",
        "tier": "gold"
      },
      "metricNames": [
        "OriginHealthPercentage",
        "TotalLatency"
      ]
    },
    {
      "name": "apim-u519-01",
      "type": "Microsoft.ApiManagement/service",
      "availabilityState": "Available",
      "tags": {
        "costCenter": "AV-5190",
        "env": "prd",
        "cluster": "uk-s1",
        "tier": "gold"
      },
      "metricNames": [
        "Capacity",
        "Duration"
      ]
    },
    {
      "name": "aks-u519-01",
      "type": "Microsoft.ContainerService/managedClusters",
      "availabilityState": "Available",
      "tags": {
        "costCenter": "AV-5190",
        "env": "prd",
        "cluster": "uk-s1",
        "tier": "gold"
      },
      "metricNames": [
        "apiserver_cpu_usage_percentage",
        "cluster_autoscaler_unschedulable_pods_count"
      ]
    },
    {
      "name": "sigr-u519-02",
      "type": "Microsoft.SignalRService/SignalR",
      "availabilityState": "Available",
      "tags": {
        "costCenter": "AV-5190",
        "env": "prd",
        "cluster": "uk-s1",
        "tier": "gold"
      },
      "metricNames": [
        "ConnectionQuotaUtilization",
        "SystemErrors"
      ]
    },
    {
      "name": "evgt-u519-01",
      "type": "Microsoft.EventGrid/topics",
      "availabilityState": "Available",
      "tags": {
        "costCenter": "AV-5190",
        "env": "prd",
        "cluster": "uk-s1",
        "tier": "gold"
      },
      "metricNames": [
        "PublishFailCount",
        "DeadLetteredCount"
      ]
    },
    {
      "name": "sbns-u519-01",
      "type": "Microsoft.ServiceBus/namespaces",
      "availabilityState": "Degraded",
      "tags": {
        "costCenter": "AV-5190",
        "env": "prd",
        "cluster": "uk-s1",
        "tier": "gold"
      },
      "metricNames": [
        "DeadletteredMessages",
        "ServerSendLatency"
      ]
    },
    {
      "name": "cosmos-u519-01",
      "type": "Microsoft.DocumentDB/databaseAccounts",
      "availabilityState": "Available",
      "tags": {
        "costCenter": "AV-5190",
        "env": "prd",
        "cluster": "uk-s1",
        "tier": "gold"
      },
      "metricNames": [
        "Availability",
        "NormalizedRUConsumption"
      ]
    },
    {
      "name": "redis-u519-01",
      "type": "Microsoft.Cache/Redis",
      "availabilityState": "Available",
      "tags": {
        "costCenter": "AV-5190",
        "env": "prd",
        "cluster": "uk-s1",
        "tier": "gold"
      },
      "metricNames": [
        "allserverLoad",
        "allconnectedclients"
      ]
    },
    {
      "name": "logic-u519-03",
      "type": "Microsoft.Logic/workflows",
      "availabilityState": "Unknown",
      "tags": {
        "costCenter": "AV-5190",
        "env": "prd",
        "cluster": "uk-s1",
        "tier": "bronze"
      },
      "metricNames": []
    },
    {
      "name": "stu519b01",
      "type": "Microsoft.Storage/storageAccounts",
      "availabilityState": "Available",
      "tags": {
        "costCenter": "AV-5190",
        "env": "prd",
        "cluster": "uk-s1",
        "tier": "bronze"
      },
      "metricNames": [
        "Availability"
      ]
    },
    {
      "name": "kv-u519-01",
      "type": "Microsoft.KeyVault/vaults",
      "availabilityState": "Available",
      "tags": {
        "costCenter": "AV-5190",
        "env": "prd",
        "cluster": "uk-s1",
        "tier": "gold"
      },
      "metricNames": [
        "Availability",
        "ServiceApiLatency"
      ]
    },
    {
      "name": "appi-u519-01",
      "type": "Microsoft.Insights/components",
      "availabilityState": "Available",
      "tags": {
        "costCenter": "AV-5190",
        "env": "prd",
        "cluster": "uk-s1",
        "tier": "silver"
      },
      "metricNames": [
        "requests/failed",
        "requests/duration"
      ]
    }
  ]
}
```

## Round 4 browser action log

```text
1. node [redacted path] start 05-aviation airside-turnaround-ops
2. node [redacted path] act 05-aviation '[{"op":"clickOption","index":0},{"op":"clickOption","index":4},{"op":"clickOption","index":7},{"op":"clickOption","index":11},{"op":"clickOption","index":13},{"op":"clickButton","name":"Apply answers"}]'
3. node [redacted path] act 05-aviation '[{"op":"clickOption","index":1},{"op":"clickOption","index":3},{"op":"clickOption","index":11},{"op":"clickOption","index":14},{"op":"clickOption","index":19},{"op":"clickButton","name":"Apply and build plan"}]'
4. node [redacted path] act 05-aviation '[{"op":"clickTab","name":"Changes"}]'
5. node [redacted path] act 05-aviation '[{"op":"sendChat","text":"kv-u519-01 is a Standard dependency of the main API request flow. Add it to the graph with verified availability and latency signals, and preserve the 99.99 percent and under-2-second objectives. Keep Logic Apps and Storage Limited. Keep Application Insights as an observability source only. Regenerate plan.md and modelspec.md, but do not move to Review yet."}]'
6. node [redacted path] act 05-aviation '[{"op":"clickButton","name":"Move to review"}]'
7. node [redacted path] act 05-aviation '[{"op":"clickTab","name":"Spec"}]'
```
