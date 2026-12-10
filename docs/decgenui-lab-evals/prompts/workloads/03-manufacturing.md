# 03-manufacturing workload

- Workload ID: `plant-iiot-telemetry`

## Private Product Owner brief

The browser Product Owner uses this data as the source of truth.

```json
{
  "slot": "03-manufacturing",
  "workloadId": "plant-iiot-telemetry",
  "displayName": "Manufacturing · Smart factory IIoT telemetry",
  "realDescription": "I own the flow of production data from the shop floor to operations teams. The workload must keep current data available and flag equipment risk before a line stops.",
  "realWorkloadClass": "iot",
  "realArchitectureFlavor": "streaming",
  "realOutcomes": [
    {
      "id": "O_STREAM_CURRENT",
      "name": "Keep line data current",
      "summary": "Operations teams can use fresh line data for production decisions.",
      "healthObjective": 99.9
    },
    {
      "id": "O_STOP_RISK_DETECTED",
      "name": "Detect stop risk early",
      "summary": "Teams can act on equipment risk before an unplanned stop affects output.",
      "healthObjective": 99.9
    }
  ],
  "resourceGroup": "rg-se-prd-0880",
  "location": "swedencentral",
  "resources": [
    {
      "name": "iothub-p88-01",
      "type": "Microsoft.Devices/IotHubs",
      "availabilityState": "Degraded",
      "tags": {
        "costCenter": "PLT-88",
        "env": "prd",
        "zone": "nordic-2",
        "managedBy": "ot-infra"
      },
      "metricNames": [
        "d2c.telemetry.ingress.success",
        "d2c.telemetry.egress.dropped"
      ]
    },
    {
      "name": "evh-p88-01",
      "type": "Microsoft.EventHub/namespaces",
      "availabilityState": "Available",
      "tags": {
        "costCenter": "PLT-88",
        "env": "prd",
        "zone": "nordic-2",
        "managedBy": "ot-infra"
      },
      "metricNames": [
        "IncomingMessages",
        "ThrottledRequests"
      ]
    },
    {
      "name": "adxp88k01",
      "type": "Microsoft.Kusto/clusters",
      "availabilityState": "Available",
      "tags": {
        "costCenter": "PLT-88",
        "env": "prd",
        "zone": "nordic-2",
        "managedBy": "ot-infra"
      },
      "metricNames": [
        "KeepAlive",
        "IngestionLatencyInSeconds"
      ]
    },
    {
      "name": "func-p88-w4",
      "type": "Microsoft.Web/sites",
      "availabilityState": "Available",
      "tags": {
        "costCenter": "PLT-88",
        "env": "prd",
        "zone": "nordic-2",
        "managedBy": "ot-infra"
      },
      "metricNames": [
        "FunctionExecutionCount",
        "Http5xx"
      ]
    },
    {
      "name": "ca-p88-02",
      "type": "Microsoft.App/containerApps",
      "availabilityState": "Degraded",
      "tags": {
        "costCenter": "PLT-88",
        "env": "prd",
        "zone": "nordic-2",
        "managedBy": "ot-infra"
      },
      "metricNames": [
        "RestartCount",
        "Requests"
      ]
    },
    {
      "name": "cosmos-p88-t1",
      "type": "Microsoft.DocumentDB/databaseAccounts",
      "availabilityState": "Available",
      "tags": {
        "costCenter": "PLT-88",
        "env": "prd",
        "zone": "nordic-2",
        "managedBy": "ot-infra"
      },
      "metricNames": [
        "Availability",
        "ThrottledRequests"
      ]
    },
    {
      "name": "stp88c02",
      "type": "Microsoft.Storage/storageAccounts",
      "availabilityState": "Available",
      "tags": {
        "costCenter": "PLT-88",
        "env": "prd",
        "zone": "nordic-2",
        "managedBy": "ot-infra"
      },
      "metricNames": []
    },
    {
      "name": "kv-p88-01",
      "type": "Microsoft.KeyVault/vaults",
      "availabilityState": "Available",
      "tags": {
        "costCenter": "PLT-88",
        "env": "prd",
        "zone": "nordic-2",
        "managedBy": "ot-infra"
      },
      "metricNames": [
        "Availability",
        "ServiceApiLatency"
      ]
    },
    {
      "name": "vm-p88-09",
      "type": "Microsoft.Compute/virtualMachines",
      "availabilityState": "Available",
      "tags": {
        "costCenter": "PLT-88",
        "env": "prd",
        "zone": "nordic-2",
        "managedBy": "ot-infra"
      },
      "metricNames": [
        "Percentage CPU",
        "VmAvailabilityMetric"
      ]
    },
    {
      "name": "nic-p88-09",
      "type": "Microsoft.Network/networkInterfaces",
      "availabilityState": "Unknown",
      "tags": {
        "costCenter": "PLT-88",
        "env": "prd",
        "zone": "nordic-2",
        "managedBy": "ot-infra"
      },
      "metricNames": []
    },
    {
      "name": "appi-p88-01",
      "type": "Microsoft.Insights/components",
      "availabilityState": "Available",
      "tags": {
        "costCenter": "PLT-88",
        "env": "prd",
        "zone": "nordic-2",
        "managedBy": "ot-infra"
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
1. node [redacted path] start 03-manufacturing plant-iiot-telemetry
2. node [redacted path] act 03-manufacturing '[{"op":"clickTab","name":"Model"},{"op":"clickOption","index":2},{"op":"clickOption","index":3},{"op":"clickOption","index":6},{"op":"clickOption","index":11},{"op":"clickOption","index":14},{"op":"clickButton","name":"Apply answers"}]'
3. node [redacted path] act 03-manufacturing '[{"op":"clickTab","name":"Model"},{"op":"clickOption","index":0},{"op":"clickOption","index":3},{"op":"clickOption","index":7},{"op":"clickOption","index":9},{"op":"clickButton","name":"Apply and build plan"}]'
4. node [redacted path] act 03-manufacturing '[{"op":"clickTab","name":"Model"},{"op":"clickOption","index":0},{"op":"clickOption","index":3},{"op":"clickOption","index":7},{"op":"clickOption","index":9},{"op":"clickOption","index":14},{"op":"clickOption","index":17},{"op":"clickOption","index":24},{"op":"clickOption","index":27},{"op":"clickButton","name":"Apply scope and objectives"}]'
5. node [redacted path] act 03-manufacturing '[{"op":"clickButton","name":"Move to review"}]'
6. node [redacted path] act 03-manufacturing '[{"op":"clickTab","name":"Model"},{"op":"clickButton","name":"Refine scope or objectives"}]'
7. node [redacted path] act 03-manufacturing '[{"op":"sendChat","text":"Refine semantic component roles without changing the accepted scope or objectives. func-p88-w4 is the real-time threshold and alert worker. ca-p88-02 is the operator HMI and machine-status dashboard. adxp88k01 is the time-series anomaly engine. cosmos-p88-t1 stores asset-twin metadata and maintenance-ticket state. iothub-p88-01 is OPC UA edge gateway ingress, and evh-p88-01 is the raw sensor event stream. kv-p88-01 remains the Standard device-secret dependency. Keep stp88c02 Limited, vm-p88-09 and nic-p88-09 excluded, and appi-p88-01 observability-only rather than a health entity. Keep 99.9% availability and less than 60 seconds freshness. Stay in review."}]'
8. node [redacted path] act 03-manufacturing '[{"op":"sendChat","text":"Split the remaining broad components without changing scope or objectives. Add a separate Time-series anomaly engine component bound only to adxp88k01. Add a separate Asset metadata and maintenance-ticket state component bound only to cosmos-p88-t1. Keep Device certificate and secret dependency bound to kv-p88-01 as a Standard component. Keep Operator HMI and machine-status dashboard bound only to ca-p88-02. Keep stp88c02 as a Limited archive dependency. Remove no required resource, keep appi-p88-01 observability-only, and remain in review."}]'
9. node [redacted path] act 03-manufacturing '[{"op":"clickTab","name":"Changes"}]'
10. node [redacted path] act 03-manufacturing '[{"op":"clickTab","name":"Spec"}]'
```
