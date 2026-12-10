# 07-media-ott workload

- Workload ID: `ott-live-broadcast`

## Private Product Owner brief

The browser Product Owner uses this data as the source of truth.

```json
{
  "slot": "07-media-ott",
  "workloadId": "ott-live-broadcast",
  "displayName": "Media & sports · Live OTT streaming and personalization",
  "realDescription": "This platform packages live events and serves a personalized experience at low latency. It keeps playback stable as viewer demand changes.",
  "realWorkloadClass": "streaming",
  "realArchitectureFlavor": "microservices",
  "realOutcomes": [
    {
      "id": "O_PLAYBACK_CONTINUITY",
      "name": "Keep premium playback continuous",
      "summary": "Viewers keep continuous playback during peak events.",
      "healthObjective": 99.99
    },
    {
      "id": "O_PERSONALIZED_EXPERIENCE",
      "name": "Personalize the live experience",
      "summary": "Viewers receive current recommendations during playback.",
      "healthObjective": 99.99
    }
  ],
  "resourceGroup": "rg-uw-prd-0910",
  "location": "westus2",
  "resources": [
    {
      "name": "afd-m910-01",
      "type": "Microsoft.Cdn/profiles/afdEndpoints",
      "availabilityState": "Available",
      "tags": {
        "costCenter": "M-9104",
        "env": "prd",
        "unit": "usw-9",
        "sla": "p0"
      },
      "metricNames": [
        "OriginHealthPercentage",
        "TotalLatency"
      ]
    },
    {
      "name": "aks-m910-01",
      "type": "Microsoft.ContainerService/managedClusters",
      "availabilityState": "Available",
      "tags": {
        "costCenter": "M-9104",
        "env": "prd",
        "unit": "usw-9",
        "sla": "p0"
      },
      "metricNames": [
        "node_cpu_usage_percentage",
        "node_memory_working_set_percentage"
      ]
    },
    {
      "name": "redis-m910-01",
      "type": "Microsoft.Cache/Redis",
      "availabilityState": "Available",
      "tags": {
        "costCenter": "M-9104",
        "env": "prd",
        "unit": "usw-9",
        "sla": "p0"
      },
      "metricNames": [
        "allserverLoad",
        "allusedmemorypercentage"
      ]
    },
    {
      "name": "cosmos-m910-01",
      "type": "Microsoft.DocumentDB/databaseAccounts",
      "availabilityState": "Available",
      "tags": {
        "costCenter": "M-9104",
        "env": "prd",
        "unit": "usw-9",
        "sla": "p0"
      },
      "metricNames": [
        "NormalizedRUConsumption",
        "TotalRequestUnits"
      ]
    },
    {
      "name": "srch-m910-01",
      "type": "Microsoft.Search/searchServices",
      "availabilityState": "Degraded",
      "tags": {
        "costCenter": "M-9104",
        "env": "prd",
        "unit": "usw-9",
        "sla": "p2"
      },
      "metricNames": [
        "SearchLatency",
        "ThrottledSearchQueriesPercentage"
      ]
    },
    {
      "name": "evgt-m910-01",
      "type": "Microsoft.EventGrid/topics",
      "availabilityState": "Available",
      "tags": {
        "costCenter": "M-9104",
        "env": "prd",
        "unit": "usw-9",
        "sla": "p0"
      },
      "metricNames": [
        "PublishFailCount",
        "DeliveryAttemptFailCount"
      ]
    },
    {
      "name": "stm910o01",
      "type": "Microsoft.Storage/storageAccounts",
      "availabilityState": "Available",
      "tags": {
        "costCenter": "M-9104",
        "env": "prd",
        "unit": "usw-9",
        "sla": "p0"
      },
      "metricNames": [
        "Availability",
        "SuccessE2ELatency"
      ]
    },
    {
      "name": "stm910a02",
      "type": "Microsoft.Storage/storageAccounts",
      "availabilityState": "Available",
      "tags": {
        "costCenter": "M-9104",
        "env": "prd",
        "unit": "usw-9",
        "sla": "p3"
      },
      "metricNames": [
        "Availability",
        "SuccessE2ELatency"
      ]
    },
    {
      "name": "kv-m910-01",
      "type": "Microsoft.KeyVault/vaults",
      "availabilityState": "Available",
      "tags": {
        "costCenter": "M-9104",
        "env": "prd",
        "unit": "usw-9",
        "sla": "p0"
      },
      "metricNames": [
        "Availability",
        "ServiceApiLatency"
      ]
    },
    {
      "name": "appi-m910-01",
      "type": "Microsoft.Insights/components",
      "availabilityState": "Available",
      "tags": {
        "costCenter": "M-9104",
        "env": "prd",
        "unit": "usw-9",
        "sla": "p1"
      },
      "metricNames": [
        "requests/failed",
        "requests/duration"
      ]
    },
    {
      "name": "func-m910-04",
      "type": "Microsoft.Web/sites",
      "availabilityState": "Unknown",
      "tags": {
        "costCenter": "M-9104",
        "env": "prd",
        "unit": "usw-9",
        "sla": "p2"
      },
      "metricNames": [
        "Http5xx",
        "HttpResponseTime"
      ]
    }
  ]
}
```

## Round 4 browser action log

```text
1. node [redacted path] start 07-media-ott ott-live-broadcast
2. node [redacted path] act 07-media-ott '[{"op":"clickOption","index":0},{"op":"clickOption","index":4},{"op":"clickOption","index":9},{"op":"clickOption","index":11},{"op":"clickOption","index":16},{"op":"clickButton","name":"Apply answers"}]'
3. node [redacted path] act 07-media-ott '[{"op":"clickOption","index":1},{"op":"clickOption","index":4},{"op":"clickOption","index":6},{"op":"clickOption","index":11},{"op":"clickOption","index":20},{"op":"clickOption","index":25},{"op":"clickButton","name":"Apply and build plan"}]'
4. node [redacted path] act 07-media-ott '[{"op":"sendChat","text":"Correct the plan before review. The main flow is Live playback start, not a generic API or search flow. Split the data dependencies into separate components: stm910o01, redis-m910-01, and cosmos-m910-01 are Standard; srch-m910-01 alone is Limited because live playback continues if search degrades. Keep afd-m910-01, aks-m910-01, and kv-m910-01 Standard. Keep evgt-m910-01 and func-m910-04 Limited for post-match highlighting, clipping, and analytics, not as notifications. Set availability to 99.99% and edge latency below 300 ms, then regenerate plan.md and modelspec.md."}]'
5. node [redacted path] act 07-media-ott '[{"op":"clickOption","index":1},{"op":"clickOption","index":3},{"op":"clickOption","index":9},{"op":"clickOption","index":18},{"op":"clickOption","index":23},{"op":"clickButton","name":"Apply scope and objectives"}]'
6. node [redacted path] act 07-media-ott '[{"op":"clickButton","name":"Move to review"}]'
7. node [redacted path] act 07-media-ott '[{"op":"clickTab","name":"Changes"}]'
8. node [redacted path] act 07-media-ott '[{"op":"clickTab","name":"Spec \\(modelspec\\.md\\)"}]'
```
