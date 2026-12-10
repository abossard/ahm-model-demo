# 09-telecom journey

- Workload: `telco-5g-mediation`
- Source: local PO session

## First suggestion (Turn 1)

### Initial hypotheses

- API and event processing workloadproposed
- Process inbound API requestsproposed
- Process inbound events and messagesproposed
- Exclude func-f835-09 from production scopeproposed
- API Management routes requests to func-f835-01proposed
- API Management routes requests to func-f835-02proposed
- Event and queue processing is a separate background flowproposed

### Candidate questions

- Which production request path does apim-f835-01 serve?open
- How should func-f835-01 count in the production workload?open
- How should func-f835-02 count in the production workload?open
- How should func-f835-09 count in the production workload?open
- Which background flow resources are part of the workload?open

### Rich choice groups

- Group: Which production request path does apim-f835-01 serve?
  - Option [0]: apim-f835-01 to func-f835-01 (radio-chip, not checked)
  - Option [1]: apim-f835-01 to func-f835-02 (radio-chip, not checked)
  - Option [2]: apim-f835-01 to both Functions (radio-chip, checked)
  - Option [3]: apim-f835-01 is not part of the workload (radio-chip, not checked)
- Group: How should func-f835-01 count in the production workload? Observed HTTP 5xx count is 3.
  - Option [4]: Primary critical path (Standard) (radio-chip, checked)
  - Option [5]: Secondary or background (Limited) (radio-chip, not checked)
  - Option [6]: Non-production or exclude (Exclude) (radio-chip, not checked)
- Group: How should func-f835-02 count in the production workload? Observed HTTP 5xx count is 7 and state is Degraded.
  - Option [7]: Primary critical path (Standard) (radio-chip, checked)
  - Option [8]: Secondary or background (Limited) (radio-chip, not checked)
  - Option [9]: Non-production or exclude (Exclude) (radio-chip, not checked)
- Group: How should func-f835-09 count in the production workload? It has no live metrics and tag env=nprd.
  - Option [10]: Primary critical path (Standard) (radio-chip, not checked)
  - Option [11]: Secondary or background (Limited) (radio-chip, not checked)
  - Option [12]: Non-production or exclude (Exclude) (radio-chip, checked)
- Group: Which background flow resources are part of the workload?
  - Option [13]: Event Hubs + Service Bus + SQL + Storage + Redis + Key Vault (radio-chip, checked)
  - Option [14]: Event Hubs + SQL + Storage + Redis + Key Vault (radio-chip, not checked)
  - Option [15]: Service Bus + SQL + Storage + Redis + Key Vault (radio-chip, not checked)
  - Option [16]: No background flow in this workload (radio-chip, not checked)

### Initial graph

- Visible entities: 13

### Initial agent reply

I found a likely API and event processing workload. I need five scope decisions before I build verified flows and signals.

## Turn-by-turn Q&A log

### Turn 1

#### Questions

- Which production request path does apim-f835-01 serve?open
- How should func-f835-01 count in the production workload?open
- How should func-f835-02 count in the production workload?open
- How should func-f835-09 count in the production workload?open
- Which background flow resources are part of the workload?open

#### Choices

- Group: Which production request path does apim-f835-01 serve?
  - Option [0]: apim-f835-01 to func-f835-01 (radio-chip, not checked)
  - Option [1]: apim-f835-01 to func-f835-02 (radio-chip, not checked)
  - Option [2]: apim-f835-01 to both Functions (radio-chip, checked)
  - Option [3]: apim-f835-01 is not part of the workload (radio-chip, not checked)
- Group: How should func-f835-01 count in the production workload? Observed HTTP 5xx count is 3.
  - Option [4]: Primary critical path (Standard) (radio-chip, checked)
  - Option [5]: Secondary or background (Limited) (radio-chip, not checked)
  - Option [6]: Non-production or exclude (Exclude) (radio-chip, not checked)
- Group: How should func-f835-02 count in the production workload? Observed HTTP 5xx count is 7 and state is Degraded.
  - Option [7]: Primary critical path (Standard) (radio-chip, checked)
  - Option [8]: Secondary or background (Limited) (radio-chip, not checked)
  - Option [9]: Non-production or exclude (Exclude) (radio-chip, not checked)
- Group: How should func-f835-09 count in the production workload? It has no live metrics and tag env=nprd.
  - Option [10]: Primary critical path (Standard) (radio-chip, not checked)
  - Option [11]: Secondary or background (Limited) (radio-chip, not checked)
  - Option [12]: Non-production or exclude (Exclude) (radio-chip, checked)
- Group: Which background flow resources are part of the workload?
  - Option [13]: Event Hubs + Service Bus + SQL + Storage + Redis + Key Vault (radio-chip, checked)
  - Option [14]: Event Hubs + SQL + Storage + Redis + Key Vault (radio-chip, not checked)
  - Option [15]: Service Bus + SQL + Storage + Redis + Key Vault (radio-chip, not checked)
  - Option [16]: No background flow in this workload (radio-chip, not checked)

#### Product Owner answer

- [click] Which production request path does apim-f835-01 serve?: apim-f835-01 to func-f835-02
- [click] How should func-f835-01 count in the production workload? Observed HTTP 5xx count is 3.: Primary critical path (Standard)
- [click] How should func-f835-02 count in the production workload? Observed HTTP 5xx count is 7 and state is Degraded.: Primary critical path (Standard)
- [click] How should func-f835-09 count in the production workload? It has no live metrics and tag env=nprd.: Non-production or exclude (Exclude)
- [click] Which background flow resources are part of the workload?: Event Hubs + Service Bus + SQL + Storage + Redis + Key Vault
- [click] Button: Apply answers

#### Agent reply

The record has no reply.

### Turn 2
- Revision: `rev 2`

#### Questions

- Which production request path does apim-f835-01 serve?open
- How should func-f835-01 count in the production workload?open
- How should func-f835-02 count in the production workload?open
- How should func-f835-09 count in the production workload?open
- Which background flow resources are part of the workload?open

#### Choices

- Group: Which production request path does apim-f835-01 serve?
  - Option [0]: apim-f835-01 to func-f835-01 (radio-chip, not checked)
  - Option [1]: apim-f835-01 to func-f835-02 (radio-chip, not checked)
  - Option [2]: apim-f835-01 to both Functions (radio-chip, checked)
  - Option [3]: apim-f835-01 is not part of the workload (radio-chip, not checked)
- Group: How should func-f835-01 count in the production workload? Observed HTTP 5xx count is 3.
  - Option [4]: Primary critical path (Standard) (radio-chip, checked)
  - Option [5]: Secondary or background (Limited) (radio-chip, not checked)
  - Option [6]: Non-production or exclude (Exclude) (radio-chip, not checked)
- Group: How should func-f835-02 count in the production workload? Observed HTTP 5xx count is 7 and state is Degraded.
  - Option [7]: Primary critical path (Standard) (radio-chip, checked)
  - Option [8]: Secondary or background (Limited) (radio-chip, not checked)
  - Option [9]: Non-production or exclude (Exclude) (radio-chip, not checked)
- Group: How should func-f835-09 count in the production workload? It has no live metrics and tag env=nprd.
  - Option [10]: Primary critical path (Standard) (radio-chip, not checked)
  - Option [11]: Secondary or background (Limited) (radio-chip, not checked)
  - Option [12]: Non-production or exclude (Exclude) (radio-chip, checked)
- Group: Which background flow resources are part of the workload?
  - Option [13]: Event Hubs + Service Bus + SQL + Storage + Redis + Key Vault (radio-chip, checked)
  - Option [14]: Event Hubs + SQL + Storage + Redis + Key Vault (radio-chip, not checked)
  - Option [15]: Service Bus + SQL + Storage + Redis + Key Vault (radio-chip, not checked)
  - Option [16]: No background flow in this workload (radio-chip, not checked)

#### Product Owner answer

- [click] Which production request path does apim-f835-01 serve?: apim-f835-01 to func-f835-02
- [click] How should func-f835-01 count in the production workload? Observed HTTP 5xx count is 3.: Primary critical path (Standard)
- [click] How should func-f835-02 count in the production workload? Observed HTTP 5xx count is 7 and state is Degraded.: Primary critical path (Standard)
- [click] How should func-f835-09 count in the production workload? It has no live metrics and tag env=nprd.: Non-production or exclude (Exclude)
- [click] Which background flow resources are part of the workload?: Event Hubs + Service Bus + SQL + Storage + Redis + Key Vault
- [click] Button: Apply answers

#### Agent reply

I applied your scope answers and built verified analysis flows. func-f835-09 stays out of scope. Next, set flow objectives so I can build the plan.

### Turn 3
- Revision: `rev 3`

#### Questions

- Which production request path does apim-f835-01 serve?answered
- How should func-f835-01 count in the production workload?answered
- How should func-f835-02 count in the production workload?answered
- How should func-f835-09 count in the production workload?answered
- Which background flow resources are part of the workload?answered

#### Choices

- Group: Process API requests availability target
  - Option [0]: 99.99% (radio-chip, not checked)
  - Option [1]: 99.95% (radio-chip, not checked)
  - Option [2]: 99.9% (radio-chip, checked)
  - Option [3]: 99.5% (radio-chip, not checked)
  - Option [4]: 99.0% (radio-chip, not checked)
- Group: Process API requests latency target
  - Option [5]: < 250 ms (radio-chip, not checked)
  - Option [6]: < 500 ms (radio-chip, checked)
  - Option [7]: < 800 ms (radio-chip, not checked)
  - Option [8]: < 2 s (radio-chip, not checked)
  - Option [9]: < 3 s (radio-chip, not checked)
  - Option [10]: < 5 s (radio-chip, not checked)
- Group: Process events and queued work availability target
  - Option [11]: 99.99% (radio-chip, not checked)
  - Option [12]: 99.95% (radio-chip, not checked)
  - Option [13]: 99.9% (radio-chip, checked)
  - Option [14]: 99.5% (radio-chip, not checked)
  - Option [15]: 99.0% (radio-chip, not checked)
- Group: Process events and queued work freshness target
  - Option [16]: < 60 s (radio-chip, not checked)
  - Option [17]: < 5 min (radio-chip, checked)
  - Option [18]: < 10 min (radio-chip, not checked)
  - Option [19]: < 15 min (radio-chip, not checked)
  - Option [20]: < 1 h (radio-chip, not checked)

#### Product Owner answer

- [click] Process API requests availability target: 99.99%
- [click] Process API requests latency target: < 250 ms
- [click] Process events and queued work availability target: 99.99%
- [click] Process events and queued work freshness target: < 60 s
- [click] Button: Apply and build plan

#### Agent reply

I saved your exact flow targets and moved the model to the plan stage. The plan now uses 99.99% for both flows, API latency < 250 ms, and background freshness < 60 s. Review the graph and the changes, then move to review when ready.

### Turn 4
- Revision: `rev 4`

#### Questions

- Which production request path does apim-f835-01 serve?answered
- How should func-f835-01 count in the production workload?answered
- How should func-f835-02 count in the production workload?answered
- How should func-f835-09 count in the production workload?answered
- Which background flow resources are part of the workload?answered

#### Choices

- Group: Process API requests availability target
  - Option [0]: 99.99% (radio-chip, checked)
  - Option [1]: 99.95% (radio-chip, not checked)
  - Option [2]: 99.9% (radio-chip, not checked)
  - Option [3]: 99.5% (radio-chip, not checked)
  - Option [4]: 99.0% (radio-chip, not checked)
- Group: Process API requests latency target
  - Option [5]: < 250 ms (radio-chip, checked)
  - Option [6]: < 500 ms (radio-chip, not checked)
  - Option [7]: < 800 ms (radio-chip, not checked)
  - Option [8]: < 2 s (radio-chip, not checked)
  - Option [9]: < 3 s (radio-chip, not checked)
  - Option [10]: < 5 s (radio-chip, not checked)
- Group: Process events and queued work availability target
  - Option [11]: 99.99% (radio-chip, checked)
  - Option [12]: 99.95% (radio-chip, not checked)
  - Option [13]: 99.9% (radio-chip, not checked)
  - Option [14]: 99.5% (radio-chip, not checked)
  - Option [15]: 99.0% (radio-chip, not checked)
- Group: Process events and queued work freshness target
  - Option [16]: < 60 s (radio-chip, checked)
  - Option [17]: < 5 min (radio-chip, not checked)
  - Option [18]: < 10 min (radio-chip, not checked)
  - Option [19]: < 15 min (radio-chip, not checked)
  - Option [20]: < 1 h (radio-chip, not checked)

#### Product Owner answer

- [click] Button: Move to review

#### Agent reply

I moved the model to review. The graph, diff, and plan documents are ready. I kept one refine action so you can change scope or targets. Five scope notes still need review because their earlier answers used an older scope.

### Turn 5
- Revision: `rev 5`

#### Questions

- Which production request path does apim-f835-01 serve?answered
- How should func-f835-01 count in the production workload?answered
- How should func-f835-02 count in the production workload?answered
- How should func-f835-09 count in the production workload?answered
- Which background flow resources are part of the workload?answered

#### Choices

- The record has no rich choice.

#### Product Owner answer

- [click] Button: Refine scope or objectives

#### Agent reply

I opened the scope editor. Review the gateway path, the Function impact, and the API targets. I kept your saved values as defaults.

### Turn 6
- Revision: `rev 6`

#### Questions

- Which production request path does apim-f835-01 serve?answered
- How should func-f835-01 count in the production workload?answered
- How should func-f835-02 count in the production workload?answered
- How should func-f835-09 count in the production workload?answered
- Which background flow resources are part of the workload?answered

#### Choices

- Group: Production path for apim-f835-01
  - Option [0]: apim-f835-01 -> func-f835-01 (radio-chip, not checked)
  - Option [1]: apim-f835-01 -> func-f835-02 (radio-chip, not checked)
  - Option [2]: apim-f835-01 -> both Functions (radio-chip, checked)
  - Option [3]: apim-f835-01 is not part of the workload (radio-chip, not checked)
- Group: Impact for func-f835-01
  - Option [4]: Standard (critical) (radio-chip, checked)
  - Option [5]: Limited (degraded only) (radio-chip, not checked)
  - Option [6]: Exclude (radio-chip, not checked)
- Group: Impact for func-f835-02
  - Option [7]: Standard (critical) (radio-chip, checked)
  - Option [8]: Limited (degraded only) (radio-chip, not checked)
  - Option [9]: Exclude (radio-chip, not checked)
- Group: Impact for func-f835-09
  - Option [10]: Standard (critical) (radio-chip, not checked)
  - Option [11]: Limited (degraded only) (radio-chip, not checked)
  - Option [12]: Exclude (radio-chip, checked)
- Group: Availability target for Process API requests
  - Option [13]: 99.99% (radio-chip, checked)
  - Option [14]: 99.95% (radio-chip, not checked)
  - Option [15]: 99.9% (radio-chip, not checked)
  - Option [16]: 99.5% (radio-chip, not checked)
  - Option [17]: 99.0% (radio-chip, not checked)
- Group: Latency target for Process API requests
  - Option [18]: < 250 ms (radio-chip, checked)
  - Option [19]: < 500 ms (radio-chip, not checked)
  - Option [20]: < 800 ms (radio-chip, not checked)
  - Option [21]: < 2 s (radio-chip, not checked)
  - Option [22]: < 3 s (radio-chip, not checked)
  - Option [23]: < 5 s (radio-chip, not checked)

#### Product Owner answer

- [click] Production path for apim-f835-01: apim-f835-01 -> func-f835-02
- [click] Impact for func-f835-01: Standard (critical)
- [click] Impact for func-f835-02: Standard (critical)
- [click] Impact for func-f835-09: Exclude
- [click] Availability target for Process API requests: 99.99%
- [click] Latency target for Process API requests: < 250 ms
- [click] Button: Apply scope and objectives

#### Agent reply

I saved your API scope and target values. The model stays in review. One background scope note still needs your confirmation.

### Turn 7
- Revision: `rev 7`

#### Questions

- Which production request path does apim-f835-01 serve?answered
- How should func-f835-01 count in the production workload?answered
- How should func-f835-02 count in the production workload?answered
- How should func-f835-09 count in the production workload?answered
- Which background flow resources are part of the workload?answered

#### Choices

- Group: Background flow scope for evh-f835-01, sbns-f835-01, db-f835-01, stf835r01, redis-f835-01, and kv-f835-01
  - Option [0]: Event Hubs + Service Bus + SQL + Storage + Redis + Key Vault (radio-chip, checked)
  - Option [1]: Event Hubs + SQL + Storage + Redis + Key Vault (radio-chip, not checked)
  - Option [2]: Service Bus + SQL + Storage + Redis + Key Vault (radio-chip, not checked)
  - Option [3]: No background flow in this workload (radio-chip, not checked)

#### Product Owner answer

- [click] Background flow scope for evh-f835-01, sbns-f835-01, db-f835-01, stf835r01, redis-f835-01, and kv-f835-01: Event Hubs + Service Bus + SQL + Storage + Redis + Key Vault
- [click] Button: Apply scope and objectives

#### Agent reply

I saved your background flow scope answer. The review now has no open gap. You can inspect the graph and diff, or refine scope and targets again.

### Turn 8
- Revision: `rev 8`

#### Questions

- Which production request path does apim-f835-01 serve?answered
- How should func-f835-01 count in the production workload?answered
- How should func-f835-02 count in the production workload?answered
- How should func-f835-09 count in the production workload?answered
- Which background flow resources are part of the workload?answered

#### Choices

- The record has no rich choice.

#### Product Owner answer

- [chat] Correct the resource relationships without changing scope. Remove func-f835-01 from the API flow, leaving it Standard only in the event-processing flow. Remove func-f835-02 from the event-processing flow, leaving it Standard only in the API request flow. Keep apim-f835-01 in the API flow and all other background resources in the event flow. Set stf835r01 to Limited while db-f835-01, redis-f835-01, kv-f835-01, Event Hubs, Service Bus, func-f835-01, and func-f835-02 stay Standard. Keep both 99.99% targets and exclude func-f835-09, vnet-f835-01, and nsg-f835-01. Regenerate graph and documents.

#### Agent reply

I corrected the flow relationships and refreshed the review. func-f835-02 is now only in the API flow. func-f835-01 is now only in the event flow. apim-f835-01 stays in the API flow. stf835r01 is now Limited in the event flow. db-f835-01, redis-f835-01, kv-f835-01, Event Hubs, Service Bus, func-f835-01, and func-f835-02 stay Standard. Both flow targets stay at 99.99%. func-f835-09, vnet-f835-01, and nsg-f835-01 stay excluded. The graph, diff, and plan documents now show these changes.

## Final artifacts

- [Screenshot](../screenshots/09-telecom.png)
- [Plan preview](../models/09-telecom/plan.md)
- [Model specification preview](../models/09-telecom/modelspec.md)
