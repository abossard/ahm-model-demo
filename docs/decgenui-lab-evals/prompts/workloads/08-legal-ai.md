# 08-legal-ai workload

- Workload ID: `legal-rag-copilot`

## Private Product Owner brief

The browser Product Owner uses this data as the source of truth.

```json
{
  "slot": "08-legal-ai",
  "workloadId": "legal-rag-copilot",
  "displayName": "Legal tech · Multi-tenant GenAI contract review",
  "realDescription": "Legal teams get answers that cite the source clauses. Teams can upload scans and use only documents that their tenant has permission to access.",
  "realWorkloadClass": "managed-ai",
  "realArchitectureFlavor": "rag",
  "realOutcomes": [
    {
      "id": "O_CITED_ANSWER",
      "name": "Get a cited answer",
      "summary": "Start a response within five seconds and cite the source clauses in documents that the tenant can access.",
      "healthObjective": 99.5
    },
    {
      "id": "O_DOCUMENT_READY",
      "name": "Make an uploaded document ready for review",
      "summary": "Within 15 minutes of an upload, users in the correct tenant can find text from the document, including scanned pages.",
      "healthObjective": 99.5
    }
  ],
  "resourceGroup": "rg-ch-prd-0742",
  "location": "switzerlandnorth",
  "resources": [
    {
      "name": "agw-c742-01",
      "type": "Microsoft.Network/applicationGateways",
      "availabilityState": "Available",
      "tags": {
        "costCenter": "CH-7420",
        "env": "prd",
        "dataClass": "confidential",
        "project": "prj-742"
      },
      "metricNames": [
        "FailedRequests",
        "UnhealthyHostCount"
      ]
    },
    {
      "name": "ca-c742-01",
      "type": "Microsoft.App/containerApps",
      "availabilityState": "Available",
      "tags": {
        "costCenter": "CH-7420",
        "env": "prd",
        "dataClass": "confidential",
        "project": "prj-742"
      },
      "metricNames": [
        "WorkingSetBytes"
      ]
    },
    {
      "name": "ca-c742-02",
      "type": "Microsoft.App/containerApps",
      "availabilityState": "Available",
      "tags": {
        "costCenter": "CH-7420",
        "env": "prd",
        "dataClass": "confidential",
        "project": "prj-742"
      },
      "metricNames": [
        "WorkingSetBytes"
      ]
    },
    {
      "name": "ca-c742-03",
      "type": "Microsoft.App/containerApps",
      "availabilityState": "Unknown",
      "tags": {
        "costCenter": "CH-7420",
        "env": "prd",
        "dataClass": "confidential",
        "project": "prj-742"
      },
      "metricNames": []
    },
    {
      "name": "cog-c742-01",
      "type": "Microsoft.CognitiveServices/accounts",
      "availabilityState": "Available",
      "tags": {
        "costCenter": "CH-7420",
        "env": "prd",
        "dataClass": "confidential",
        "project": "prj-742"
      },
      "metricNames": [
        "AzureOpenAITimeToResponse",
        "AzureOpenAIRequests"
      ]
    },
    {
      "name": "cog-c742-02",
      "type": "Microsoft.CognitiveServices/accounts",
      "availabilityState": "Available",
      "tags": {
        "costCenter": "CH-7420",
        "env": "prd",
        "dataClass": "confidential",
        "project": "prj-742"
      },
      "metricNames": [
        "ServerErrors",
        "BlockedCalls"
      ]
    },
    {
      "name": "srch-c742-01",
      "type": "Microsoft.Search/searchServices",
      "availabilityState": "Degraded",
      "tags": {
        "costCenter": "CH-7420",
        "env": "prd",
        "dataClass": "confidential",
        "project": "prj-742"
      },
      "metricNames": [
        "SearchLatency",
        "ThrottledSearchQueriesPercentage"
      ]
    },
    {
      "name": "cosmos-c742-01",
      "type": "Microsoft.DocumentDB/databaseAccounts",
      "availabilityState": "Available",
      "tags": {
        "costCenter": "CH-7420",
        "env": "prd",
        "dataClass": "confidential",
        "project": "prj-742"
      },
      "metricNames": [
        "NormalizedRUConsumption",
        "ServerSideLatencyDirect"
      ]
    },
    {
      "name": "sbns-c742-01",
      "type": "Microsoft.ServiceBus/namespaces",
      "availabilityState": "Available",
      "tags": {
        "costCenter": "CH-7420",
        "env": "prd",
        "dataClass": "confidential",
        "project": "prj-742"
      },
      "metricNames": [
        "ActiveMessages",
        "DeadletteredMessages"
      ]
    },
    {
      "name": "stc742r01",
      "type": "Microsoft.Storage/storageAccounts",
      "availabilityState": "Available",
      "tags": {
        "costCenter": "CH-7420",
        "env": "prd",
        "dataClass": "confidential",
        "project": "prj-742"
      },
      "metricNames": [
        "Availability"
      ]
    },
    {
      "name": "kv-c742-01",
      "type": "Microsoft.KeyVault/vaults",
      "availabilityState": "Available",
      "tags": {
        "costCenter": "CH-7420",
        "env": "prd",
        "dataClass": "confidential",
        "project": "prj-742"
      },
      "metricNames": [
        "Availability"
      ]
    },
    {
      "name": "law-c742-01",
      "type": "Microsoft.OperationalInsights/workspaces",
      "availabilityState": "Available",
      "tags": {
        "costCenter": "CH-7420",
        "env": "prd",
        "dataClass": "confidential",
        "project": "prj-742"
      },
      "metricNames": [
        "Ingestion Time"
      ]
    }
  ]
}
```

## Round 4 browser action log

```text
1. node [redacted path] start 08-legal-ai legal-rag-copilot
2. node [redacted path] act 08-legal-ai '[{"op":"clickTab","name":"Model"},{"op":"clickOption","index":0},{"op":"clickOption","index":5},{"op":"clickOption","index":9},{"op":"clickOption","index":13},{"op":"clickOption","index":14},{"op":"clickButton","name":"Apply answers"}]'
3. node [redacted path] act 08-legal-ai '[{"op":"clickTab","name":"Model"},{"op":"clickOption","index":1},{"op":"clickOption","index":5},{"op":"clickOption","index":6},{"op":"clickOption","index":12},{"op":"clickOption","index":17},{"op":"clickOption","index":22},{"op":"clickOption","index":27},{"op":"clickButton","name":"Apply scope and objectives"}]'
4. node [redacted path] act 08-legal-ai '[{"op":"clickTab","name":"Model"},{"op":"clickButton","name":"Move to review"}]'
5. node [redacted path] act 08-legal-ai '[{"op":"clickTab","name":"Model"},{"op":"clickButton","name":"Refine scope or objectives"}]'
6. node [redacted path] act 08-legal-ai '[{"op":"clickTab","name":"Model"},{"op":"clickButton","name":"Move to review"}]'
7. node [redacted path] act 08-legal-ai '[{"op":"clickTab","name":"Model"},{"op":"clickTab","name":"Changes"}]'
8. node [redacted path] act 08-legal-ai '[{"op":"clickTab","name":"Model"},{"op":"clickTab","name":"Plan \\(plan\\.md\\)"}]'
9. node [redacted path] act 08-legal-ai '[{"op":"clickTab","name":"Model"},{"op":"clickTab","name":"Spec \\(modelspec\\.md\\)"}]'
```
