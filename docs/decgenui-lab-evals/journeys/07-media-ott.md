# 07-media-ott journey

- Workload: `ott-live-broadcast`
- Source: local PO session

## First suggestion (Turn 1)

### Initial hypotheses

- Interactive web application with search and event-driven updatesproposed
- Serve user requests through Front Door to AKSproposed
- Process event-driven updates through Event Grid and Functionproposed
- Keep Application Insights outside the workload graphproposed
- Treat stm910a02 as secondary or excluded storageproposed

### Candidate questions

- Which synchronous user flow fits afd-m910-01 and aks-m910-01 best?open
- How does srch-m910-01 affect the user experience?open
- How does evgt-m910-01 affect the workload?open
- What is the role of storage account stm910o01?open
- What is the role of storage account stm910a02?open

### Rich choice groups

- Group: Which synchronous user flow fits afd-m910-01 and aks-m910-01 best?
  - Option [0]: User requests go from afd-m910-01 to aks-m910-01 (radio-chip, checked)
  - Option [1]: afd-m910-01 serves static content and AKS is not the main path (radio-chip, not checked)
  - Option [2]: This workload does not have a primary synchronous user flow (radio-chip, not checked)
- Group: How does srch-m910-01 affect the user experience?
  - Option [3]: Primary user feature on the critical path (Standard) (radio-chip, not checked)
  - Option [4]: Secondary user feature or fallback (Limited) (radio-chip, checked)
  - Option [5]: Not part of this workload (Exclude) (radio-chip, not checked)
- Group: How does evgt-m910-01 affect the workload?
  - Option [6]: Required background processing flow (Standard) (radio-chip, checked)
  - Option [7]: Optional or delayed background processing (Limited) (radio-chip, not checked)
  - Option [8]: Not part of this workload (Exclude) (radio-chip, not checked)
- Group: What is the role of storage account stm910o01?
  - Option [9]: Primary workload data or content store (Standard) (radio-chip, checked)
  - Option [10]: Secondary or support data store (Limited) (radio-chip, not checked)
  - Option [11]: Non-production or exclude (radio-chip, not checked)
- Group: What is the role of storage account stm910a02?
  - Option [12]: Primary workload data or content store (Standard) (radio-chip, not checked)
  - Option [13]: Secondary or support data store (Limited) (radio-chip, checked)
  - Option [14]: Non-production or exclude (radio-chip, not checked)

### Initial graph

- Visible entities: 12

### Initial agent reply

I found a likely web workload with a separate background path. I need five scope decisions before deep analysis. These choices decide which resources enter the model and how they roll up.

## Turn-by-turn Q&A log

### Turn 1

#### Questions

- Which synchronous user flow fits afd-m910-01 and aks-m910-01 best?open
- How does srch-m910-01 affect the user experience?open
- How does evgt-m910-01 affect the workload?open
- What is the role of storage account stm910o01?open
- What is the role of storage account stm910a02?open

#### Choices

- Group: Which synchronous user flow fits afd-m910-01 and aks-m910-01 best?
  - Option [0]: User requests go from afd-m910-01 to aks-m910-01 (radio-chip, checked)
  - Option [1]: afd-m910-01 serves static content and AKS is not the main path (radio-chip, not checked)
  - Option [2]: This workload does not have a primary synchronous user flow (radio-chip, not checked)
- Group: How does srch-m910-01 affect the user experience?
  - Option [3]: Primary user feature on the critical path (Standard) (radio-chip, not checked)
  - Option [4]: Secondary user feature or fallback (Limited) (radio-chip, checked)
  - Option [5]: Not part of this workload (Exclude) (radio-chip, not checked)
- Group: How does evgt-m910-01 affect the workload?
  - Option [6]: Required background processing flow (Standard) (radio-chip, checked)
  - Option [7]: Optional or delayed background processing (Limited) (radio-chip, not checked)
  - Option [8]: Not part of this workload (Exclude) (radio-chip, not checked)
- Group: What is the role of storage account stm910o01?
  - Option [9]: Primary workload data or content store (Standard) (radio-chip, checked)
  - Option [10]: Secondary or support data store (Limited) (radio-chip, not checked)
  - Option [11]: Non-production or exclude (radio-chip, not checked)
- Group: What is the role of storage account stm910a02?
  - Option [12]: Primary workload data or content store (Standard) (radio-chip, not checked)
  - Option [13]: Secondary or support data store (Limited) (radio-chip, checked)
  - Option [14]: Non-production or exclude (radio-chip, not checked)

#### Product Owner answer

- [click] Which synchronous user flow fits afd-m910-01 and aks-m910-01 best?: User requests go from afd-m910-01 to aks-m910-01
- [click] How does srch-m910-01 affect the user experience?: Secondary user feature or fallback (Limited)
- [click] How does evgt-m910-01 affect the workload?: Optional or delayed background processing (Limited)
- [click] What is the role of storage account stm910o01?: Primary workload data or content store (Standard)
- [click] What is the role of storage account stm910a02?: Non-production or exclude
- [click] Button: Apply answers

#### Agent reply

The record has no reply.

### Turn 2
- Revision: `rev 2`

#### Questions

- Which synchronous user flow fits afd-m910-01 and aks-m910-01 best?open
- How does srch-m910-01 affect the user experience?open
- How does evgt-m910-01 affect the workload?open
- What is the role of storage account stm910o01?open
- What is the role of storage account stm910a02?open

#### Choices

- Group: Which synchronous user flow fits afd-m910-01 and aks-m910-01 best?
  - Option [0]: User requests go from afd-m910-01 to aks-m910-01 (radio-chip, checked)
  - Option [1]: afd-m910-01 serves static content and AKS is not the main path (radio-chip, not checked)
  - Option [2]: This workload does not have a primary synchronous user flow (radio-chip, not checked)
- Group: How does srch-m910-01 affect the user experience?
  - Option [3]: Primary user feature on the critical path (Standard) (radio-chip, not checked)
  - Option [4]: Secondary user feature or fallback (Limited) (radio-chip, checked)
  - Option [5]: Not part of this workload (Exclude) (radio-chip, not checked)
- Group: How does evgt-m910-01 affect the workload?
  - Option [6]: Required background processing flow (Standard) (radio-chip, checked)
  - Option [7]: Optional or delayed background processing (Limited) (radio-chip, not checked)
  - Option [8]: Not part of this workload (Exclude) (radio-chip, not checked)
- Group: What is the role of storage account stm910o01?
  - Option [9]: Primary workload data or content store (Standard) (radio-chip, checked)
  - Option [10]: Secondary or support data store (Limited) (radio-chip, not checked)
  - Option [11]: Non-production or exclude (radio-chip, not checked)
- Group: What is the role of storage account stm910a02?
  - Option [12]: Primary workload data or content store (Standard) (radio-chip, not checked)
  - Option [13]: Secondary or support data store (Limited) (radio-chip, checked)
  - Option [14]: Non-production or exclude (radio-chip, not checked)

#### Product Owner answer

- [click] Which synchronous user flow fits afd-m910-01 and aks-m910-01 best?: User requests go from afd-m910-01 to aks-m910-01
- [click] How does srch-m910-01 affect the user experience?: Secondary user feature or fallback (Limited)
- [click] How does evgt-m910-01 affect the workload?: Optional or delayed background processing (Limited)
- [click] What is the role of storage account stm910o01?: Primary workload data or content store (Standard)
- [click] What is the role of storage account stm910a02?: Non-production or exclude
- [click] Button: Apply answers

#### Agent reply

I saved your intent answers and built the first verified model. The workload now has one synchronous flow and one delayed background flow. Search stays Limited. stm910a02 stays out of scope. Next, set the impact and objective values so I can prepare review.

### Turn 3
- Revision: `rev 3`

#### Questions

- Which synchronous user flow fits afd-m910-01 and aks-m910-01 best?answered
- How does srch-m910-01 affect the user experience?answered
- How does evgt-m910-01 affect the workload?answered
- What is the role of storage account stm910o01?answered
- What is the role of storage account stm910a02?answered

#### Choices

- Group: Impact for srch-m910-01 in Serve user requests
  - Option [0]: Standard (critical) (radio-chip, not checked)
  - Option [1]: Limited (degraded only) (radio-chip, checked)
  - Option [2]: Exclude (radio-chip, not checked)
- Group: Impact for evgt-m910-01 in Process background updates
  - Option [3]: Standard (critical) (radio-chip, not checked)
  - Option [4]: Limited (degraded only) (radio-chip, checked)
  - Option [5]: Exclude (radio-chip, not checked)
- Group: Impact for func-m910-04 in Process background updates
  - Option [6]: Standard (critical) (radio-chip, not checked)
  - Option [7]: Limited (degraded only) (radio-chip, checked)
  - Option [8]: Exclude (radio-chip, not checked)
- Group: Availability target for Serve user requests
  - Option [9]: 99.99% (radio-chip, not checked)
  - Option [10]: 99.95% (radio-chip, checked)
  - Option [11]: 99.9% (radio-chip, not checked)
  - Option [12]: 99.5% (radio-chip, not checked)
  - Option [13]: 99.0% (radio-chip, not checked)
- Group: Latency target for Serve user requests
  - Option [14]: < 250 ms (radio-chip, not checked)
  - Option [15]: < 500 ms (radio-chip, checked)
  - Option [16]: < 800 ms (radio-chip, not checked)
  - Option [17]: < 2 s (radio-chip, not checked)
  - Option [18]: < 3 s (radio-chip, not checked)
  - Option [19]: < 5 s (radio-chip, not checked)
- Group: Availability target for Process background updates
  - Option [20]: 99.99% (radio-chip, not checked)
  - Option [21]: 99.95% (radio-chip, not checked)
  - Option [22]: 99.9% (radio-chip, not checked)
  - Option [23]: 99.5% (radio-chip, checked)
  - Option [24]: 99.0% (radio-chip, not checked)
- Group: Freshness target for Process background updates
  - Option [25]: < 60 s (radio-chip, not checked)
  - Option [26]: < 5 min (radio-chip, checked)
  - Option [27]: < 10 min (radio-chip, not checked)
  - Option [28]: < 15 min (radio-chip, not checked)
  - Option [29]: < 1 h (radio-chip, not checked)

#### Product Owner answer

- [click] Impact for srch-m910-01 in Serve user requests: Limited (degraded only)
- [click] Impact for evgt-m910-01 in Process background updates: Limited (degraded only)
- [click] Impact for func-m910-04 in Process background updates: Limited (degraded only)
- [click] Availability target for Serve user requests: 99.99%
- [click] Latency target for Serve user requests: < 250 ms
- [click] Availability target for Process background updates: 99.5%
- [click] Freshness target for Process background updates: < 5 min
- [click] Button: Apply scope and objectives

#### Agent reply

I saved your scope and objective choices. The plan now uses 99.99% and < 250 ms for user requests. The background path stays 99.5% and < 5 min. Search, Event Grid, and Function stay Limited. Next, review the graph and change list, or move to review.

### Turn 4

#### Questions

- Which synchronous user flow fits afd-m910-01 and aks-m910-01 best?answered
- How does srch-m910-01 affect the user experience?answered
- How does evgt-m910-01 affect the workload?answered
- What is the role of storage account stm910o01?answered
- What is the role of storage account stm910a02?answered

#### Choices

- Group: Impact for srch-m910-01 in Serve user requests
  - Option [0]: Standard (critical) (radio-chip, not checked)
  - Option [1]: Limited (degraded only) (radio-chip, checked)
  - Option [2]: Exclude (radio-chip, not checked)
- Group: Impact for evgt-m910-01 in Process background updates
  - Option [3]: Standard (critical) (radio-chip, not checked)
  - Option [4]: Limited (degraded only) (radio-chip, checked)
  - Option [5]: Exclude (radio-chip, not checked)
- Group: Impact for func-m910-04 in Process background updates
  - Option [6]: Standard (critical) (radio-chip, not checked)
  - Option [7]: Limited (degraded only) (radio-chip, checked)
  - Option [8]: Exclude (radio-chip, not checked)
- Group: Availability target for Serve user requests
  - Option [9]: 99.99% (radio-chip, checked)
  - Option [10]: 99.95% (radio-chip, not checked)
  - Option [11]: 99.9% (radio-chip, not checked)
  - Option [12]: 99.5% (radio-chip, not checked)
  - Option [13]: 99.0% (radio-chip, not checked)
- Group: Latency target for Serve user requests
  - Option [14]: < 250 ms (radio-chip, checked)
  - Option [15]: < 500 ms (radio-chip, not checked)
  - Option [16]: < 800 ms (radio-chip, not checked)
  - Option [17]: < 2 s (radio-chip, not checked)
  - Option [18]: < 3 s (radio-chip, not checked)
  - Option [19]: < 5 s (radio-chip, not checked)
- Group: Availability target for Process background updates
  - Option [20]: 99.99% (radio-chip, not checked)
  - Option [21]: 99.95% (radio-chip, not checked)
  - Option [22]: 99.9% (radio-chip, not checked)
  - Option [23]: 99.5% (radio-chip, checked)
  - Option [24]: 99.0% (radio-chip, not checked)
- Group: Freshness target for Process background updates
  - Option [25]: < 60 s (radio-chip, not checked)
  - Option [26]: < 5 min (radio-chip, checked)
  - Option [27]: < 10 min (radio-chip, not checked)
  - Option [28]: < 15 min (radio-chip, not checked)
  - Option [29]: < 1 h (radio-chip, not checked)

#### Product Owner answer

- [chat] Name the synchronous flow Live playback start. Keep the exact 99.99% availability target and set edge latency below 300 ms. Keep afd-m910-01, aks-m910-01, stm910o01, redis-m910-01, cosmos-m910-01, and kv-m910-01 Standard. Keep srch-m910-01 Limited because live playback continues if search degrades. Rename the Limited event/function flow Post-match highlighting, clipping, and analytics. Exclude stm910a02 and keep appi-m910-01 out of the health graph.

#### Agent reply

The record has no reply.

### Turn 5
- Revision: `rev 5`

#### Questions

- Which synchronous user flow fits afd-m910-01 and aks-m910-01 best?answered
- How does srch-m910-01 affect the user experience?answered
- How does evgt-m910-01 affect the workload?answered
- What is the role of storage account stm910o01?answered
- What is the role of storage account stm910a02?answered

#### Choices

- Group: Impact for srch-m910-01 in Serve user requests
  - Option [0]: Standard (critical) (radio-chip, not checked)
  - Option [1]: Limited (degraded only) (radio-chip, checked)
  - Option [2]: Exclude (radio-chip, not checked)
- Group: Impact for evgt-m910-01 in Process background updates
  - Option [3]: Standard (critical) (radio-chip, not checked)
  - Option [4]: Limited (degraded only) (radio-chip, checked)
  - Option [5]: Exclude (radio-chip, not checked)
- Group: Impact for func-m910-04 in Process background updates
  - Option [6]: Standard (critical) (radio-chip, not checked)
  - Option [7]: Limited (degraded only) (radio-chip, checked)
  - Option [8]: Exclude (radio-chip, not checked)
- Group: Availability target for Serve user requests
  - Option [9]: 99.99% (radio-chip, checked)
  - Option [10]: 99.95% (radio-chip, not checked)
  - Option [11]: 99.9% (radio-chip, not checked)
  - Option [12]: 99.5% (radio-chip, not checked)
  - Option [13]: 99.0% (radio-chip, not checked)
- Group: Latency target for Serve user requests
  - Option [14]: < 250 ms (radio-chip, checked)
  - Option [15]: < 500 ms (radio-chip, not checked)
  - Option [16]: < 800 ms (radio-chip, not checked)
  - Option [17]: < 2 s (radio-chip, not checked)
  - Option [18]: < 3 s (radio-chip, not checked)
  - Option [19]: < 5 s (radio-chip, not checked)
- Group: Availability target for Process background updates
  - Option [20]: 99.99% (radio-chip, not checked)
  - Option [21]: 99.95% (radio-chip, not checked)
  - Option [22]: 99.9% (radio-chip, not checked)
  - Option [23]: 99.5% (radio-chip, checked)
  - Option [24]: 99.0% (radio-chip, not checked)
- Group: Freshness target for Process background updates
  - Option [25]: < 60 s (radio-chip, not checked)
  - Option [26]: < 5 min (radio-chip, checked)
  - Option [27]: < 10 min (radio-chip, not checked)
  - Option [28]: < 15 min (radio-chip, not checked)
  - Option [29]: < 1 h (radio-chip, not checked)

#### Product Owner answer

- [click] Impact for srch-m910-01 in Serve user requests: Limited (degraded only)
- [click] Impact for evgt-m910-01 in Process background updates: Limited (degraded only)
- [click] Impact for func-m910-04 in Process background updates: Limited (degraded only)
- [click] Availability target for Serve user requests: 99.99%
- [click] Latency target for Serve user requests: < 250 ms
- [click] Availability target for Process background updates: 99.5%
- [click] Freshness target for Process background updates: < 5 min
- [click] Button: Apply scope and objectives

#### Agent reply

I saved your scope and objective choices. Live playback start keeps 99.99% availability and edge latency below 300 ms. The background flow keeps 99.5% availability and freshness below 5 min. Search, Event Grid, and Function stay Limited. You can move to review now. Three older intent answers still show as scope warnings.

### Turn 6
- Revision: `rev 6`

#### Questions

- Which synchronous user flow fits afd-m910-01 and aks-m910-01 best?answered
- How does srch-m910-01 affect the user experience?answered
- How does evgt-m910-01 affect the workload?answered
- What is the role of storage account stm910o01?answered
- What is the role of storage account stm910a02?answered

#### Choices

- Group: Impact for srch-m910-01 in Live playback start
  - Option [0]: Standard (critical) (radio-chip, not checked)
  - Option [1]: Limited (degraded only) (radio-chip, checked)
  - Option [2]: Exclude (radio-chip, not checked)
- Group: Impact for evgt-m910-01 in Post-match highlighting, clipping, and analytics
  - Option [3]: Standard (critical) (radio-chip, not checked)
  - Option [4]: Limited (degraded only) (radio-chip, checked)
  - Option [5]: Exclude (radio-chip, not checked)
- Group: Impact for func-m910-04 in Post-match highlighting, clipping, and analytics
  - Option [6]: Standard (critical) (radio-chip, not checked)
  - Option [7]: Limited (degraded only) (radio-chip, checked)
  - Option [8]: Exclude (radio-chip, not checked)
- Group: Availability target for Live playback start
  - Option [9]: 99.99% (radio-chip, checked)
  - Option [10]: 99.95% (radio-chip, not checked)
  - Option [11]: 99.9% (radio-chip, not checked)
  - Option [12]: 99.5% (radio-chip, not checked)
  - Option [13]: 99.0% (radio-chip, not checked)
- Group: Latency target for Live playback start
  - Option [14]: < 250 ms (radio-chip, not checked)
  - Option [15]: < 500 ms (radio-chip, not checked)
  - Option [16]: < 800 ms (radio-chip, not checked)
  - Option [17]: < 2 s (radio-chip, not checked)
  - Option [18]: < 3 s (radio-chip, not checked)
  - Option [19]: < 5 s (radio-chip, not checked)
- Group: Availability target for Post-match highlighting, clipping, and analytics
  - Option [20]: 99.99% (radio-chip, not checked)
  - Option [21]: 99.95% (radio-chip, not checked)
  - Option [22]: 99.9% (radio-chip, not checked)
  - Option [23]: 99.5% (radio-chip, checked)
  - Option [24]: 99.0% (radio-chip, not checked)
- Group: Freshness target for Post-match highlighting, clipping, and analytics
  - Option [25]: < 60 s (radio-chip, not checked)
  - Option [26]: < 5 min (radio-chip, checked)
  - Option [27]: < 10 min (radio-chip, not checked)
  - Option [28]: < 15 min (radio-chip, not checked)
  - Option [29]: < 1 h (radio-chip, not checked)

#### Product Owner answer

- [click] Button: Move to review

#### Agent reply

I moved the model to review. Check the graph, the change list, and the two plan documents. Three older intent answers still show as scope warnings. func-m910-04 also has Unknown platform availability.

## Final artifacts

- [Screenshot](../screenshots/07-media-ott.png)
- [Plan preview](../models/07-media-ott/plan.md)
- [Model specification preview](../models/07-media-ott/modelspec.md)
