# 01-banking journey

- Workload: `sepa-clearing-core`
- Source: local PO session

## First suggestion (Turn 1)

### Initial hypotheses

- API platform with synchronous requests and event-driven background processingproposed
- Serve client API requests through API Management and compute tiersproposed
- Process queued or streamed work in the backgroundproposed
- Treat ca-0412-tmp02 as possible non-production or support computeproposed
- Treat st0412xka02 as possible secondary storageproposed

### Candidate questions

- Which request path is the main user-facing path for this workload?open
- How does sbns-k91q-p affect the workload?open
- How does evh-m88a-p affect the workload?open
- How does ca-0412-zk01 affect the workload?open
- How does ca-0412-tmp02 affect the workload?open

### Rich choice groups

- Group: Main user-facing path
  - Option [0]: apim-eu04-01 to aks-weu-0412p (radio-chip, not checked)
  - Option [1]: apim-eu04-01 to ca-0412-zk01 (radio-chip, not checked)
  - Option [2]: apim-eu04-01 to aks-weu-0412p and ca-0412-zk01 (radio-chip, checked)
  - Option [3]: No user-facing request path here (radio-chip, not checked)
- Group: Role of sbns-k91q-p
  - Option [4]: Primary background processing path (Standard) (radio-chip, checked)
  - Option [5]: Secondary or optional background path (Limited) (radio-chip, not checked)
  - Option [6]: Not part of this workload (Exclude) (radio-chip, not checked)
- Group: Role of evh-m88a-p
  - Option [7]: Primary ingest or stream path (Standard) (radio-chip, not checked)
  - Option [8]: Secondary or optional stream path (Limited) (radio-chip, checked)
  - Option [9]: Not part of this workload (Exclude) (radio-chip, not checked)
- Group: Role of ca-0412-zk01
  - Option [10]: Primary critical path (Standard) (radio-chip, checked)
  - Option [11]: Secondary or background (Limited) (radio-chip, not checked)
  - Option [12]: Non-production or exclude (Exclude) (radio-chip, not checked)
- Group: Role of ca-0412-tmp02
  - Option [13]: Primary critical path (Standard) (radio-chip, not checked)
  - Option [14]: Secondary or background (Limited) (radio-chip, not checked)
  - Option [15]: Non-production or exclude (Exclude) (radio-chip, checked)

### Initial graph

- Visible entities: 13

### Initial agent reply

I reviewed the inventory and proposed the first intent choices. The likely shape is an API workload with one interactive path and one or two background paths. I need you to confirm the main request path and the roles of Service Bus, Event Hubs, and the two Container Apps. These choices decide which resources I include in the verified model.

## Turn-by-turn Q&A log

### Turn 1

#### Questions

- Which request path is the main user-facing path for this workload?open
- How does sbns-k91q-p affect the workload?open
- How does evh-m88a-p affect the workload?open
- How does ca-0412-zk01 affect the workload?open
- How does ca-0412-tmp02 affect the workload?open

#### Choices

- Group: Main user-facing path
  - Option [0]: apim-eu04-01 to aks-weu-0412p (radio-chip, not checked)
  - Option [1]: apim-eu04-01 to ca-0412-zk01 (radio-chip, not checked)
  - Option [2]: apim-eu04-01 to aks-weu-0412p and ca-0412-zk01 (radio-chip, checked)
  - Option [3]: No user-facing request path here (radio-chip, not checked)
- Group: Role of sbns-k91q-p
  - Option [4]: Primary background processing path (Standard) (radio-chip, checked)
  - Option [5]: Secondary or optional background path (Limited) (radio-chip, not checked)
  - Option [6]: Not part of this workload (Exclude) (radio-chip, not checked)
- Group: Role of evh-m88a-p
  - Option [7]: Primary ingest or stream path (Standard) (radio-chip, not checked)
  - Option [8]: Secondary or optional stream path (Limited) (radio-chip, checked)
  - Option [9]: Not part of this workload (Exclude) (radio-chip, not checked)
- Group: Role of ca-0412-zk01
  - Option [10]: Primary critical path (Standard) (radio-chip, checked)
  - Option [11]: Secondary or background (Limited) (radio-chip, not checked)
  - Option [12]: Non-production or exclude (Exclude) (radio-chip, not checked)
- Group: Role of ca-0412-tmp02
  - Option [13]: Primary critical path (Standard) (radio-chip, not checked)
  - Option [14]: Secondary or background (Limited) (radio-chip, not checked)
  - Option [15]: Non-production or exclude (Exclude) (radio-chip, checked)

#### Product Owner answer

- [click] Main user-facing path: apim-eu04-01 to aks-weu-0412p
- [click] Role of sbns-k91q-p: Primary background processing path (Standard)
- [click] Role of evh-m88a-p: Secondary or optional stream path (Limited)
- [click] Role of ca-0412-zk01: Secondary or background (Limited)
- [click] Role of ca-0412-tmp02: Non-production or exclude (Exclude)
- [click] Button: Apply answers

#### Agent reply

The record has no reply.

### Turn 2

#### Questions

- Which request path is the main user-facing path for this workload?open
- How does sbns-k91q-p affect the workload?open
- How does evh-m88a-p affect the workload?open
- How does ca-0412-zk01 affect the workload?open
- How does ca-0412-tmp02 affect the workload?open

#### Choices

- Group: Main user-facing path
  - Option [0]: apim-eu04-01 to aks-weu-0412p (radio-chip, not checked)
  - Option [1]: apim-eu04-01 to ca-0412-zk01 (radio-chip, not checked)
  - Option [2]: apim-eu04-01 to aks-weu-0412p and ca-0412-zk01 (radio-chip, checked)
  - Option [3]: No user-facing request path here (radio-chip, not checked)
- Group: Role of sbns-k91q-p
  - Option [4]: Primary background processing path (Standard) (radio-chip, checked)
  - Option [5]: Secondary or optional background path (Limited) (radio-chip, not checked)
  - Option [6]: Not part of this workload (Exclude) (radio-chip, not checked)
- Group: Role of evh-m88a-p
  - Option [7]: Primary ingest or stream path (Standard) (radio-chip, not checked)
  - Option [8]: Secondary or optional stream path (Limited) (radio-chip, checked)
  - Option [9]: Not part of this workload (Exclude) (radio-chip, not checked)
- Group: Role of ca-0412-zk01
  - Option [10]: Primary critical path (Standard) (radio-chip, checked)
  - Option [11]: Secondary or background (Limited) (radio-chip, not checked)
  - Option [12]: Non-production or exclude (Exclude) (radio-chip, not checked)
- Group: Role of ca-0412-tmp02
  - Option [13]: Primary critical path (Standard) (radio-chip, not checked)
  - Option [14]: Secondary or background (Limited) (radio-chip, not checked)
  - Option [15]: Non-production or exclude (Exclude) (radio-chip, checked)

#### Product Owner answer

- [click] Tab: Model

#### Agent reply

The record has no reply.

### Turn 3
- Revision: `rev 2`

#### Questions

- Which request path is the main user-facing path for this workload?open
- How does sbns-k91q-p affect the workload?open
- How does evh-m88a-p affect the workload?open
- How does ca-0412-zk01 affect the workload?open
- How does ca-0412-tmp02 affect the workload?open

#### Choices

- Group: Main user-facing path
  - Option [0]: apim-eu04-01 to aks-weu-0412p (radio-chip, not checked)
  - Option [1]: apim-eu04-01 to ca-0412-zk01 (radio-chip, not checked)
  - Option [2]: apim-eu04-01 to aks-weu-0412p and ca-0412-zk01 (radio-chip, checked)
  - Option [3]: No user-facing request path here (radio-chip, not checked)
- Group: Role of sbns-k91q-p
  - Option [4]: Primary background processing path (Standard) (radio-chip, checked)
  - Option [5]: Secondary or optional background path (Limited) (radio-chip, not checked)
  - Option [6]: Not part of this workload (Exclude) (radio-chip, not checked)
- Group: Role of evh-m88a-p
  - Option [7]: Primary ingest or stream path (Standard) (radio-chip, not checked)
  - Option [8]: Secondary or optional stream path (Limited) (radio-chip, checked)
  - Option [9]: Not part of this workload (Exclude) (radio-chip, not checked)
- Group: Role of ca-0412-zk01
  - Option [10]: Primary critical path (Standard) (radio-chip, checked)
  - Option [11]: Secondary or background (Limited) (radio-chip, not checked)
  - Option [12]: Non-production or exclude (Exclude) (radio-chip, not checked)
- Group: Role of ca-0412-tmp02
  - Option [13]: Primary critical path (Standard) (radio-chip, not checked)
  - Option [14]: Secondary or background (Limited) (radio-chip, not checked)
  - Option [15]: Non-production or exclude (Exclude) (radio-chip, checked)

#### Product Owner answer

- [click] Main user-facing path: apim-eu04-01 to aks-weu-0412p
- [click] Role of sbns-k91q-p: Primary background processing path (Standard)
- [click] Role of evh-m88a-p: Secondary or optional stream path (Limited)
- [click] Role of ca-0412-zk01: Secondary or background (Limited)
- [click] Role of ca-0412-tmp02: Non-production or exclude (Exclude)
- [click] Button: Apply answers

#### Agent reply

I applied your intent answers and built the verified topology. The model now has one main request flow, one background queue flow, and one secondary stream flow. I excluded ca-0412-tmp02 from scope. I kept ca-0412-zk01 as Limited in the background and stream paths, as you selected. Next, set the flow objectives and confirm the SQL impact. Then I can build the plan and move to review.

### Turn 4

#### Questions

- Which request path is the main user-facing path for this workload?answered
- How does sbns-k91q-p affect the workload?answered
- How does evh-m88a-p affect the workload?answered
- How does ca-0412-zk01 affect the workload?answered
- How does ca-0412-tmp02 affect the workload?answered

#### Choices

- Group: Impact of db-0412-01 in this model
  - Option [0]: Standard (critical) (radio-chip, checked)
  - Option [1]: Limited (degraded only) (radio-chip, not checked)
  - Option [2]: Exclude (radio-chip, not checked)
- Group: Serve API requests availability objective
  - Option [3]: 99.99% (radio-chip, not checked)
  - Option [4]: 99.95% (radio-chip, not checked)
  - Option [5]: 99.9% (radio-chip, checked)
  - Option [6]: 99.5% (radio-chip, not checked)
  - Option [7]: 99.0% (radio-chip, not checked)
- Group: Serve API requests latency objective
  - Option [8]: < 250 ms (radio-chip, not checked)
  - Option [9]: < 500 ms (radio-chip, checked)
  - Option [10]: < 800 ms (radio-chip, not checked)
  - Option [11]: < 2 s (radio-chip, not checked)
  - Option [12]: < 3 s (radio-chip, not checked)
  - Option [13]: < 5 s (radio-chip, not checked)
- Group: Process background work availability objective
  - Option [14]: 99.99% (radio-chip, not checked)
  - Option [15]: 99.95% (radio-chip, not checked)
  - Option [16]: 99.9% (radio-chip, not checked)
  - Option [17]: 99.5% (radio-chip, checked)
  - Option [18]: 99.0% (radio-chip, not checked)
- Group: Process background work freshness objective
  - Option [19]: < 60 s (radio-chip, not checked)
  - Option [20]: < 5 min (radio-chip, checked)
  - Option [21]: < 10 min (radio-chip, not checked)
  - Option [22]: < 15 min (radio-chip, not checked)
  - Option [23]: < 1 h (radio-chip, not checked)
- Group: Process stream ingest availability objective
  - Option [24]: 99.99% (radio-chip, not checked)
  - Option [25]: 99.95% (radio-chip, not checked)
  - Option [26]: 99.9% (radio-chip, not checked)
  - Option [27]: 99.5% (radio-chip, not checked)
  - Option [28]: 99.0% (radio-chip, checked)
- Group: Process stream ingest freshness objective
  - Option [29]: < 60 s (radio-chip, not checked)
  - Option [30]: < 5 min (radio-chip, not checked)
  - Option [31]: < 10 min (radio-chip, checked)
  - Option [32]: < 15 min (radio-chip, not checked)
  - Option [33]: < 1 h (radio-chip, not checked)

#### Product Owner answer

- [click] Impact of db-0412-01 in this model: Standard (critical)
- [click] Serve API requests availability objective: 99.95%
- [click] Serve API requests latency objective: < 800 ms
- [click] Process background work availability objective: 99.95%
- [click] Process background work freshness objective: < 60 s
- [click] Process stream ingest availability objective: 99.5%
- [click] Process stream ingest freshness objective: < 10 min
- [click] Button: Apply scope and objectives

#### Agent reply

The record has no reply.

### Turn 5

#### Questions

- Which request path is the main user-facing path for this workload?answered
- How does sbns-k91q-p affect the workload?answered
- How does evh-m88a-p affect the workload?answered
- How does ca-0412-zk01 affect the workload?answered
- How does ca-0412-tmp02 affect the workload?answered

#### Choices

- Group: Impact of db-0412-01 in this model
  - Option [0]: Standard (critical) (radio-chip, checked)
  - Option [1]: Limited (degraded only) (radio-chip, not checked)
  - Option [2]: Exclude (radio-chip, not checked)
- Group: Serve API requests availability objective
  - Option [3]: 99.99% (radio-chip, not checked)
  - Option [4]: 99.95% (radio-chip, not checked)
  - Option [5]: 99.9% (radio-chip, checked)
  - Option [6]: 99.5% (radio-chip, not checked)
  - Option [7]: 99.0% (radio-chip, not checked)
- Group: Serve API requests latency objective
  - Option [8]: < 250 ms (radio-chip, not checked)
  - Option [9]: < 500 ms (radio-chip, checked)
  - Option [10]: < 800 ms (radio-chip, not checked)
  - Option [11]: < 2 s (radio-chip, not checked)
  - Option [12]: < 3 s (radio-chip, not checked)
  - Option [13]: < 5 s (radio-chip, not checked)
- Group: Process background work availability objective
  - Option [14]: 99.99% (radio-chip, not checked)
  - Option [15]: 99.95% (radio-chip, not checked)
  - Option [16]: 99.9% (radio-chip, not checked)
  - Option [17]: 99.5% (radio-chip, checked)
  - Option [18]: 99.0% (radio-chip, not checked)
- Group: Process background work freshness objective
  - Option [19]: < 60 s (radio-chip, not checked)
  - Option [20]: < 5 min (radio-chip, checked)
  - Option [21]: < 10 min (radio-chip, not checked)
  - Option [22]: < 15 min (radio-chip, not checked)
  - Option [23]: < 1 h (radio-chip, not checked)
- Group: Process stream ingest availability objective
  - Option [24]: 99.99% (radio-chip, not checked)
  - Option [25]: 99.95% (radio-chip, not checked)
  - Option [26]: 99.9% (radio-chip, not checked)
  - Option [27]: 99.5% (radio-chip, not checked)
  - Option [28]: 99.0% (radio-chip, checked)
- Group: Process stream ingest freshness objective
  - Option [29]: < 60 s (radio-chip, not checked)
  - Option [30]: < 5 min (radio-chip, not checked)
  - Option [31]: < 10 min (radio-chip, checked)
  - Option [32]: < 15 min (radio-chip, not checked)
  - Option [33]: < 1 h (radio-chip, not checked)

#### Product Owner answer

- [chat] Set st0412xkp01 to Limited impact in every flow. Set Process background work freshness to less than 10 seconds. Preserve 99.95% availability for the API and queue flows, 800 ms p99 request latency, Limited impact for evh-m88a-p and ca-0412-zk01, and exclusion of ca-0412-tmp02 and st0412xka02. Update the graph, plan.md, and modelspec.md.

#### Agent reply

The record has no reply.

### Turn 6
- Revision: `rev 5`

#### Questions

- Which request path is the main user-facing path for this workload?answered
- How does sbns-k91q-p affect the workload?answered
- How does evh-m88a-p affect the workload?answered
- How does ca-0412-zk01 affect the workload?answered
- How does ca-0412-tmp02 affect the workload?answered

#### Choices

- Group: Impact of db-0412-01 in this model
  - Option [0]: Standard (critical) (radio-chip, checked)
  - Option [1]: Limited (degraded only) (radio-chip, not checked)
  - Option [2]: Exclude (radio-chip, not checked)
- Group: Serve API requests availability objective
  - Option [3]: 99.99% (radio-chip, not checked)
  - Option [4]: 99.95% (radio-chip, not checked)
  - Option [5]: 99.9% (radio-chip, checked)
  - Option [6]: 99.5% (radio-chip, not checked)
  - Option [7]: 99.0% (radio-chip, not checked)
- Group: Serve API requests latency objective
  - Option [8]: < 250 ms (radio-chip, not checked)
  - Option [9]: < 500 ms (radio-chip, checked)
  - Option [10]: < 800 ms (radio-chip, not checked)
  - Option [11]: < 2 s (radio-chip, not checked)
  - Option [12]: < 3 s (radio-chip, not checked)
  - Option [13]: < 5 s (radio-chip, not checked)
- Group: Process background work availability objective
  - Option [14]: 99.99% (radio-chip, not checked)
  - Option [15]: 99.95% (radio-chip, not checked)
  - Option [16]: 99.9% (radio-chip, not checked)
  - Option [17]: 99.5% (radio-chip, checked)
  - Option [18]: 99.0% (radio-chip, not checked)
- Group: Process background work freshness objective
  - Option [19]: < 60 s (radio-chip, not checked)
  - Option [20]: < 5 min (radio-chip, checked)
  - Option [21]: < 10 min (radio-chip, not checked)
  - Option [22]: < 15 min (radio-chip, not checked)
  - Option [23]: < 1 h (radio-chip, not checked)
- Group: Process stream ingest availability objective
  - Option [24]: 99.99% (radio-chip, not checked)
  - Option [25]: 99.95% (radio-chip, not checked)
  - Option [26]: 99.9% (radio-chip, not checked)
  - Option [27]: 99.5% (radio-chip, not checked)
  - Option [28]: 99.0% (radio-chip, checked)
- Group: Process stream ingest freshness objective
  - Option [29]: < 60 s (radio-chip, not checked)
  - Option [30]: < 5 min (radio-chip, not checked)
  - Option [31]: < 10 min (radio-chip, checked)
  - Option [32]: < 15 min (radio-chip, not checked)
  - Option [33]: < 1 h (radio-chip, not checked)

#### Product Owner answer

- [click] Button: Move to review

#### Agent reply

I moved the model to review. The review view now shows the verified graph, the diff, and both plan documents. Current live evidence shows SQL as Degraded. Five earlier intent answers still need scope review because they came from an older scope.

## Final artifacts

- [Screenshot](../screenshots/01-banking.png)
- [Plan preview](../models/01-banking/plan.md)
- [Model specification preview](../models/01-banking/modelspec.md)
