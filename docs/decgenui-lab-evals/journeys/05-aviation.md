# 05-aviation journey

- Workload: `airside-turnaround-ops`
- Source: local PO session

## First suggestion (Turn 1)

### Initial hypotheses

- Interactive API platform with real-time updates and background event processingproposed
- Serve API requests through Front Door, API Management, and AKSproposed
- Deliver real-time client updates through SignalRproposed
- Process background messages and events through Event Grid, Service Bus, and Logic Appsproposed

### Candidate questions

- Which synchronous user path matters most for afd-u519-01, apim-u519-01, and aks-u519-01?open
- How does sigr-u519-02 affect the workload result?open
- How does evgt-u519-01 affect the workload result?open
- How does sbns-u519-01 affect the workload result?open
- How does logic-u519-03 affect the workload result?open

### Rich choice groups

- Group: Which synchronous user path matters most for afd-u519-01, apim-u519-01, and aks-u519-01?
  - Option [0]: Public API requests through Front Door to API Management to AKS (radio-chip, checked)
  - Option [1]: Internal API requests through API Management to AKS only (radio-chip, not checked)
  - Option [2]: Real-time client sessions through Front Door to AKS and SignalR (radio-chip, not checked)
  - Option [3]: This path is not in scope (radio-chip, not checked)
- Group: How does sigr-u519-02 affect the workload result?
  - Option [4]: Primary critical path (Standard) (radio-chip, not checked)
  - Option [5]: Secondary or background (Limited) (radio-chip, checked)
  - Option [6]: Non-production or exclude (Exclude) (radio-chip, not checked)
- Group: How does evgt-u519-01 affect the workload result?
  - Option [7]: Primary critical path (Standard) (radio-chip, not checked)
  - Option [8]: Secondary or background (Limited) (radio-chip, checked)
  - Option [9]: Non-production or exclude (Exclude) (radio-chip, not checked)
- Group: How does sbns-u519-01 affect the workload result?
  - Option [10]: Primary critical path (Standard) (radio-chip, not checked)
  - Option [11]: Secondary or background (Limited) (radio-chip, checked)
  - Option [12]: Non-production or exclude (Exclude) (radio-chip, not checked)
- Group: How does logic-u519-03 affect the workload result?
  - Option [13]: Primary critical path (Standard) (radio-chip, not checked)
  - Option [14]: Secondary or background (Limited) (radio-chip, checked)
  - Option [15]: Non-production or exclude (Exclude) (radio-chip, not checked)

### Initial graph

- Visible entities: 13

### Initial agent reply

I found a likely API workload with one synchronous path and one background path. I need your choices for SignalR, Event Grid, Service Bus, and Logic Apps before deep analysis.

## Turn-by-turn Q&A log

### Turn 1

#### Questions

- Which synchronous user path matters most for afd-u519-01, apim-u519-01, and aks-u519-01?open
- How does sigr-u519-02 affect the workload result?open
- How does evgt-u519-01 affect the workload result?open
- How does sbns-u519-01 affect the workload result?open
- How does logic-u519-03 affect the workload result?open

#### Choices

- Group: Which synchronous user path matters most for afd-u519-01, apim-u519-01, and aks-u519-01?
  - Option [0]: Public API requests through Front Door to API Management to AKS (radio-chip, checked)
  - Option [1]: Internal API requests through API Management to AKS only (radio-chip, not checked)
  - Option [2]: Real-time client sessions through Front Door to AKS and SignalR (radio-chip, not checked)
  - Option [3]: This path is not in scope (radio-chip, not checked)
- Group: How does sigr-u519-02 affect the workload result?
  - Option [4]: Primary critical path (Standard) (radio-chip, not checked)
  - Option [5]: Secondary or background (Limited) (radio-chip, checked)
  - Option [6]: Non-production or exclude (Exclude) (radio-chip, not checked)
- Group: How does evgt-u519-01 affect the workload result?
  - Option [7]: Primary critical path (Standard) (radio-chip, not checked)
  - Option [8]: Secondary or background (Limited) (radio-chip, checked)
  - Option [9]: Non-production or exclude (Exclude) (radio-chip, not checked)
- Group: How does sbns-u519-01 affect the workload result?
  - Option [10]: Primary critical path (Standard) (radio-chip, not checked)
  - Option [11]: Secondary or background (Limited) (radio-chip, checked)
  - Option [12]: Non-production or exclude (Exclude) (radio-chip, not checked)
- Group: How does logic-u519-03 affect the workload result?
  - Option [13]: Primary critical path (Standard) (radio-chip, not checked)
  - Option [14]: Secondary or background (Limited) (radio-chip, checked)
  - Option [15]: Non-production or exclude (Exclude) (radio-chip, not checked)

#### Product Owner answer

- [click] Which synchronous user path matters most for afd-u519-01, apim-u519-01, and aks-u519-01?: Public API requests through Front Door to API Management to AKS
- [click] How does sigr-u519-02 affect the workload result?: Primary critical path (Standard)
- [click] How does evgt-u519-01 affect the workload result?: Primary critical path (Standard)
- [click] How does sbns-u519-01 affect the workload result?: Primary critical path (Standard)
- [click] How does logic-u519-03 affect the workload result?: Secondary or background (Limited)
- [click] Button: Apply answers

#### Agent reply

The record has no reply.

### Turn 2
- Revision: `rev 2`

#### Questions

- Which synchronous user path matters most for afd-u519-01, apim-u519-01, and aks-u519-01?open
- How does sigr-u519-02 affect the workload result?open
- How does evgt-u519-01 affect the workload result?open
- How does sbns-u519-01 affect the workload result?open
- How does logic-u519-03 affect the workload result?open

#### Choices

- Group: Which synchronous user path matters most for afd-u519-01, apim-u519-01, and aks-u519-01?
  - Option [0]: Public API requests through Front Door to API Management to AKS (radio-chip, checked)
  - Option [1]: Internal API requests through API Management to AKS only (radio-chip, not checked)
  - Option [2]: Real-time client sessions through Front Door to AKS and SignalR (radio-chip, not checked)
  - Option [3]: This path is not in scope (radio-chip, not checked)
- Group: How does sigr-u519-02 affect the workload result?
  - Option [4]: Primary critical path (Standard) (radio-chip, not checked)
  - Option [5]: Secondary or background (Limited) (radio-chip, checked)
  - Option [6]: Non-production or exclude (Exclude) (radio-chip, not checked)
- Group: How does evgt-u519-01 affect the workload result?
  - Option [7]: Primary critical path (Standard) (radio-chip, not checked)
  - Option [8]: Secondary or background (Limited) (radio-chip, checked)
  - Option [9]: Non-production or exclude (Exclude) (radio-chip, not checked)
- Group: How does sbns-u519-01 affect the workload result?
  - Option [10]: Primary critical path (Standard) (radio-chip, not checked)
  - Option [11]: Secondary or background (Limited) (radio-chip, checked)
  - Option [12]: Non-production or exclude (Exclude) (radio-chip, not checked)
- Group: How does logic-u519-03 affect the workload result?
  - Option [13]: Primary critical path (Standard) (radio-chip, not checked)
  - Option [14]: Secondary or background (Limited) (radio-chip, checked)
  - Option [15]: Non-production or exclude (Exclude) (radio-chip, not checked)

#### Product Owner answer

- [click] Which synchronous user path matters most for afd-u519-01, apim-u519-01, and aks-u519-01?: Public API requests through Front Door to API Management to AKS
- [click] How does sigr-u519-02 affect the workload result?: Primary critical path (Standard)
- [click] How does evgt-u519-01 affect the workload result?: Primary critical path (Standard)
- [click] How does sbns-u519-01 affect the workload result?: Primary critical path (Standard)
- [click] How does logic-u519-03 affect the workload result?: Secondary or background (Limited)
- [click] Button: Apply answers

#### Agent reply

I applied your intent answers and built two verified flows. The model now tracks the public API path and the background event path with live Azure signals. Logic App stays Limited because you marked it as secondary and Azure has no verified availability reading for it. Next, set the exact availability and time objectives so I can build the plan.

### Turn 3
- Revision: `rev 3`

#### Questions

- Which synchronous user path matters most for afd-u519-01, apim-u519-01, and aks-u519-01?answered
- How does sigr-u519-02 affect the workload result?answered
- How does evgt-u519-01 affect the workload result?answered
- How does sbns-u519-01 affect the workload result?answered
- How does logic-u519-03 affect the workload result?answered

#### Choices

- Group: Set impact for logic-u519-03 in Process background messages and events
  - Option [0]: Standard (critical) (radio-chip, not checked)
  - Option [1]: Limited (degraded only) (radio-chip, checked)
  - Option [2]: Exclude (radio-chip, not checked)
- Group: Availability objective for Serve public API requests
  - Option [3]: 99.99% (radio-chip, not checked)
  - Option [4]: 99.95% (radio-chip, checked)
  - Option [5]: 99.9% (radio-chip, not checked)
  - Option [6]: 99.5% (radio-chip, not checked)
  - Option [7]: 99.0% (radio-chip, not checked)
- Group: Latency objective for Serve public API requests
  - Option [8]: < 250 ms (radio-chip, not checked)
  - Option [9]: < 500 ms (radio-chip, checked)
  - Option [10]: < 800 ms (radio-chip, not checked)
  - Option [11]: < 2 s (radio-chip, not checked)
  - Option [12]: < 3 s (radio-chip, not checked)
  - Option [13]: < 5 s (radio-chip, not checked)
- Group: Availability objective for Process background messages and events
  - Option [14]: 99.99% (radio-chip, not checked)
  - Option [15]: 99.95% (radio-chip, not checked)
  - Option [16]: 99.9% (radio-chip, checked)
  - Option [17]: 99.5% (radio-chip, not checked)
  - Option [18]: 99.0% (radio-chip, not checked)
- Group: Freshness objective for Process background messages and events
  - Option [19]: < 60 s (radio-chip, not checked)
  - Option [20]: < 5 min (radio-chip, checked)
  - Option [21]: < 10 min (radio-chip, not checked)
  - Option [22]: < 15 min (radio-chip, not checked)
  - Option [23]: < 1 h (radio-chip, not checked)

#### Product Owner answer

- [click] Set impact for logic-u519-03 in Process background messages and events: Limited (degraded only)
- [click] Availability objective for Serve public API requests: 99.99%
- [click] Latency objective for Serve public API requests: < 2 s
- [click] Availability objective for Process background messages and events: 99.99%
- [click] Freshness objective for Process background messages and events: < 60 s
- [click] Button: Apply and build plan

#### Agent reply

I saved your exact objectives. Serve public API requests now targets 99.99% availability and < 2 s. Process background messages and events now targets 99.99% availability and < 60 s. I kept logic-u519-03 as Limited, as you selected. The plan is ready for review.

### Turn 4

#### Questions

- Which synchronous user path matters most for afd-u519-01, apim-u519-01, and aks-u519-01?answered
- How does sigr-u519-02 affect the workload result?answered
- How does evgt-u519-01 affect the workload result?answered
- How does sbns-u519-01 affect the workload result?answered
- How does logic-u519-03 affect the workload result?answered

#### Choices

- Group: Set impact for logic-u519-03 in Process background messages and events
  - Option [0]: Standard (critical) (radio-chip, not checked)
  - Option [1]: Limited (degraded only) (radio-chip, checked)
  - Option [2]: Exclude (radio-chip, not checked)
- Group: Availability objective for Serve public API requests
  - Option [3]: 99.99% (radio-chip, checked)
  - Option [4]: 99.95% (radio-chip, not checked)
  - Option [5]: 99.9% (radio-chip, not checked)
  - Option [6]: 99.5% (radio-chip, not checked)
  - Option [7]: 99.0% (radio-chip, not checked)
- Group: Latency objective for Serve public API requests
  - Option [8]: < 250 ms (radio-chip, not checked)
  - Option [9]: < 500 ms (radio-chip, not checked)
  - Option [10]: < 800 ms (radio-chip, not checked)
  - Option [11]: < 2 s (radio-chip, checked)
  - Option [12]: < 3 s (radio-chip, not checked)
  - Option [13]: < 5 s (radio-chip, not checked)
- Group: Availability objective for Process background messages and events
  - Option [14]: 99.99% (radio-chip, checked)
  - Option [15]: 99.95% (radio-chip, not checked)
  - Option [16]: 99.9% (radio-chip, not checked)
  - Option [17]: 99.5% (radio-chip, not checked)
  - Option [18]: 99.0% (radio-chip, not checked)
- Group: Freshness objective for Process background messages and events
  - Option [19]: < 60 s (radio-chip, checked)
  - Option [20]: < 5 min (radio-chip, not checked)
  - Option [21]: < 10 min (radio-chip, not checked)
  - Option [22]: < 15 min (radio-chip, not checked)
  - Option [23]: < 1 h (radio-chip, not checked)

#### Product Owner answer

- [chat] Update the plan and graph to match scope: add kv-u519-01 as Standard in the main API flow with verified availability and latency signals; add stu519b01 as Limited in the background automation flow with a verified availability signal. Keep Application Insights outside the workload graph as an observability source only. Preserve the two 99.99 percent objectives, under-2-second API objective, under-60-second background objective, and Logic Apps Limited. Regenerate plan.md and modelspec.md but remain in plan.

#### Agent reply

The record has no reply.

### Turn 5
- Revision: `rev 5`

#### Questions

- Which synchronous user path matters most for afd-u519-01, apim-u519-01, and aks-u519-01?answered
- How does sigr-u519-02 affect the workload result?answered
- How does evgt-u519-01 affect the workload result?answered
- How does sbns-u519-01 affect the workload result?answered
- How does logic-u519-03 affect the workload result?answered

#### Choices

- Group: Set impact for logic-u519-03 in Process background messages and events
  - Option [0]: Standard (critical) (radio-chip, not checked)
  - Option [1]: Limited (degraded only) (radio-chip, checked)
  - Option [2]: Exclude (radio-chip, not checked)
- Group: Availability objective for Serve public API requests
  - Option [3]: 99.99% (radio-chip, checked)
  - Option [4]: 99.95% (radio-chip, not checked)
  - Option [5]: 99.9% (radio-chip, not checked)
  - Option [6]: 99.5% (radio-chip, not checked)
  - Option [7]: 99.0% (radio-chip, not checked)
- Group: Latency objective for Serve public API requests
  - Option [8]: < 250 ms (radio-chip, not checked)
  - Option [9]: < 500 ms (radio-chip, not checked)
  - Option [10]: < 800 ms (radio-chip, not checked)
  - Option [11]: < 2 s (radio-chip, checked)
  - Option [12]: < 3 s (radio-chip, not checked)
  - Option [13]: < 5 s (radio-chip, not checked)
- Group: Availability objective for Process background messages and events
  - Option [14]: 99.99% (radio-chip, checked)
  - Option [15]: 99.95% (radio-chip, not checked)
  - Option [16]: 99.9% (radio-chip, not checked)
  - Option [17]: 99.5% (radio-chip, not checked)
  - Option [18]: 99.0% (radio-chip, not checked)
- Group: Freshness objective for Process background messages and events
  - Option [19]: < 60 s (radio-chip, checked)
  - Option [20]: < 5 min (radio-chip, not checked)
  - Option [21]: < 10 min (radio-chip, not checked)
  - Option [22]: < 15 min (radio-chip, not checked)
  - Option [23]: < 1 h (radio-chip, not checked)

#### Product Owner answer

- [click] Button: Move to review

#### Agent reply

I moved the draft to review. The review now shows the model graph, the current diff, and both plan documents. The main open evidence gap is logic-u519-03. Azure has no verified availability reading for it. Use Refine scope or objectives if you want to adjust impact or objectives before final use.

## Final artifacts

- [Screenshot](../screenshots/05-aviation.png)
- [Plan preview](../models/05-aviation/plan.md)
- [Model specification preview](../models/05-aviation/modelspec.md)
