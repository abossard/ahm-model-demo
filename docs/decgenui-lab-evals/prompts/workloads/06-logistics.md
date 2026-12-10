# 06-logistics workload

- Workload ID: `fleet-coldchain-track`

## Private Product Owner brief

The browser Product Owner uses this data as the source of truth.

```json
{
  "slot": "06-logistics",
  "workloadId": "fleet-coldchain-track",
  "displayName": "Logistics · Cold-chain telemetry and customs clearance",
  "realDescription": "We show customers the GPS position and temperature of refrigerated containers at sea and in port. We submit customs declarations automatically and show the decision.",
  "realWorkloadClass": "workflow",
  "realArchitectureFlavor": "event-driven",
  "realOutcomes": [
    {
      "id": "O_TRACK_REFRIGERATED_CONTAINERS",
      "name": "Track refrigerated containers",
      "summary": "Customers can see the GPS position and temperature within five minutes after a device sends a report.",
      "healthObjective": 99.9
    },
    {
      "id": "O_PROCESS_CUSTOMS_DECLARATIONS",
      "name": "Process customs declarations",
      "summary": "We submit complete declarations before port cutoffs. We show acceptance or rejection within five minutes after customs sends the response.",
      "healthObjective": 99.9
    }
  ],
  "resourceGroup": "rg-de-prd-0620",
  "location": "germanywestcentral",
  "resources": [
    {
      "name": "iothub-d620-01",
      "type": "Microsoft.Devices/IotHubs",
      "availabilityState": "Available",
      "tags": {
        "costCenter": "DE-6200",
        "env": "prd",
        "bu": "ops-06",
        "lifecycle": "active"
      },
      "metricNames": [
        "d2c.endpoints.egress.eventHubs",
        "d2c.telemetry.egress.dropped"
      ]
    },
    {
      "name": "evh-d620-01",
      "type": "Microsoft.EventHub/namespaces",
      "availabilityState": "Available",
      "tags": {
        "costCenter": "DE-6200",
        "env": "prd",
        "bu": "ops-06",
        "lifecycle": "active"
      },
      "metricNames": [
        "IncomingMessages",
        "ThrottledRequests"
      ]
    },
    {
      "name": "ca-d620-01",
      "type": "Microsoft.App/containerApps",
      "availabilityState": "Available",
      "tags": {
        "costCenter": "DE-6200",
        "env": "prd",
        "bu": "ops-06",
        "lifecycle": "active"
      },
      "metricNames": [
        "RestartCount"
      ]
    },
    {
      "name": "ca-d620-02",
      "type": "Microsoft.App/containerApps",
      "availabilityState": "Available",
      "tags": {
        "costCenter": "DE-6200",
        "env": "prd",
        "bu": "ops-06",
        "lifecycle": "active"
      },
      "metricNames": [
        "RestartCount"
      ]
    },
    {
      "name": "ca-d620-03",
      "type": "Microsoft.App/containerApps",
      "availabilityState": "Available",
      "tags": {
        "costCenter": "DE-6200",
        "env": "prd",
        "bu": "ops-06",
        "lifecycle": "active"
      },
      "metricNames": [
        "RestartCount"
      ]
    },
    {
      "name": "sbns-d620-01",
      "type": "Microsoft.ServiceBus/namespaces",
      "availabilityState": "Available",
      "tags": {
        "costCenter": "DE-6200",
        "env": "prd",
        "bu": "ops-06",
        "lifecycle": "active"
      },
      "metricNames": [
        "ActiveMessages",
        "DeadletteredMessages"
      ]
    },
    {
      "name": "psql-d620-01",
      "type": "Microsoft.DBforPostgreSQL/flexibleServers",
      "availabilityState": "Available",
      "tags": {
        "costCenter": "DE-6200",
        "env": "prd",
        "bu": "ops-06",
        "lifecycle": "active"
      },
      "metricNames": [
        "is_db_alive",
        "cpu_percent"
      ]
    },
    {
      "name": "adf-d620-01",
      "type": "Microsoft.DataFactory/factories",
      "availabilityState": "Available",
      "tags": {
        "costCenter": "DE-6200",
        "env": "prd",
        "bu": "ops-06",
        "lifecycle": "active"
      },
      "metricNames": [
        "PipelineFailedRuns"
      ]
    },
    {
      "name": "std620a01",
      "type": "Microsoft.Storage/storageAccounts",
      "availabilityState": "Available",
      "tags": {
        "costCenter": "DE-6200",
        "env": "prd",
        "bu": "ops-06",
        "lifecycle": "active"
      },
      "metricNames": [
        "Availability",
        "SuccessE2ELatency"
      ]
    },
    {
      "name": "kv-d620-01",
      "type": "Microsoft.KeyVault/vaults",
      "availabilityState": "Available",
      "tags": {
        "costCenter": "DE-6200",
        "env": "prd",
        "bu": "ops-06",
        "lifecycle": "active"
      },
      "metricNames": [
        "Availability"
      ]
    },
    {
      "name": "appi-d620-01",
      "type": "Microsoft.Insights/components",
      "availabilityState": "Available",
      "tags": {
        "costCenter": "DE-6200",
        "env": "prd",
        "bu": "ops-06",
        "lifecycle": "active"
      },
      "metricNames": [
        "requests/failed",
        "requests/duration"
      ]
    },
    {
      "name": "vnet-d620-01",
      "type": "Microsoft.Network/virtualNetworks",
      "availabilityState": "Unknown",
      "tags": {
        "costCenter": "DE-6200",
        "env": "prd",
        "bu": "ops-06",
        "lifecycle": "active"
      },
      "metricNames": []
    }
  ]
}
```

## Round 4 browser action log

```text
1. node [redacted path] start 06-logistics fleet-coldchain-track
2. node [redacted path] act 06-logistics '[{"op":"clickTab","name":"Model"},{"op":"clickOption","index":0},{"op":"clickOption","index":4},{"op":"clickOption","index":7},{"op":"clickOption","index":12},{"op":"clickOption","index":14},{"op":"clickButton","name":"Apply answers"}]'
3. node [redacted path] act 06-logistics '[{"op":"clickTab","name":"Model"},{"op":"clickOption","index":2},{"op":"clickOption","index":5},{"op":"clickOption","index":9},{"op":"clickButton","name":"Apply scope and objectives"}]'
4. node [redacted path] act 06-logistics '[{"op":"sendChat","text":"Complete the plan without generic questions. Keep the 99.9% telemetry, shipment-tracking, and excursion-alert flow through iothub-d620-01, evh-d620-01, ca-d620-01, and psql-d620-01. Add a separate Standard customs-processing flow for ca-d620-02 with sbns-d620-01, psql-d620-01, std620a01, and kv-d620-01. Add adf-d620-01 as a separate Limited nightly reporting flow. Keep appi-d620-01 outside user-flow entities as observability source only. Exclude ca-d620-03 and vnet-d620-01. Use 99.9% for tracking and excursion alerting, verify available signals, rebuild graph and both documents, and then offer review."}]'
5. node [redacted path] act 06-logistics '[{"op":"clickTab","name":"Changes"},{"op":"clickTab","name":"Preview"},{"op":"clickTab","name":"Plan"},{"op":"clickTab","name":"modelspec"},{"op":"clickTab","name":"Changes"}]'
```
