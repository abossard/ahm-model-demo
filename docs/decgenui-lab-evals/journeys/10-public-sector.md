# 10-public-sector journey

- Workload: `civic-tax-portal`
- Source: local PO session

## First suggestion (Turn 1)

### Initial hypotheses

- Web application with AI-assisted processingproposed
- Serve interactive web requests through the gateway and app tierproposed
- Process background work through Service Bus and Logic Appproposed
- Include Cognitive Services in the workload scopeproposed
- Treat app-v118-02 as secondary until confirmedproposed

### Candidate questions

- How does app-v118-01 fit this workload?open
- How does app-v118-02 fit this workload?open
- Which gateway to compute path serves user requests?open
- How does sbns-v118-01 affect this workload?open
- How does cog-v118-01 affect this workload?open

### Rich choice groups

- Group: How does app-v118-01 fit this workload?
  - Option [0]: Primary critical path (Standard) (radio-chip, checked)
  - Option [1]: Secondary or background (Limited) (radio-chip, not checked)
  - Option [2]: Non-production or exclude (Exclude) (radio-chip, not checked)
- Group: How does app-v118-02 fit this workload?
  - Option [3]: Primary critical path (Standard) (radio-chip, not checked)
  - Option [4]: Secondary or background (Limited) (radio-chip, checked)
  - Option [5]: Non-production or exclude (Exclude) (radio-chip, not checked)
- Group: Which gateway to compute path serves user requests?
  - Option [6]: ep-v118-01 to agw-v118-01 to app-v118-01 (radio-chip, checked)
  - Option [7]: ep-v118-01 to agw-v118-01 to app-v118-02 (radio-chip, not checked)
  - Option [8]: ep-v118-01 to agw-v118-01 to app-v118-01 and app-v118-02 (radio-chip, not checked)
  - Option [9]: agw-v118-01 to app-v118-01 (radio-chip, not checked)
  - Option [10]: agw-v118-01 to app-v118-02 (radio-chip, not checked)
  - Option [11]: agw-v118-01 to app-v118-01 and app-v118-02 (radio-chip, not checked)
- Group: How does sbns-v118-01 affect this workload?
  - Option [12]: Primary critical path (Standard) (radio-chip, checked)
  - Option [13]: Secondary or background (Limited) (radio-chip, not checked)
  - Option [14]: Non-production or exclude (Exclude) (radio-chip, not checked)
- Group: How does cog-v118-01 affect this workload?
  - Option [15]: Primary critical path (Standard) (radio-chip, not checked)
  - Option [16]: Secondary or background (Limited) (radio-chip, checked)
  - Option [17]: Non-production or exclude (Exclude) (radio-chip, not checked)

### Initial graph

- Visible entities: 13

### Initial agent reply

I found a likely web path and a likely background path from the live inventory. I need five scope decisions before I build verified flows and signals.

## Turn-by-turn Q&A log

### Turn 1

#### Questions

- How does app-v118-01 fit this workload?open
- How does app-v118-02 fit this workload?open
- Which gateway to compute path serves user requests?open
- How does sbns-v118-01 affect this workload?open
- How does cog-v118-01 affect this workload?open

#### Choices

- Group: How does app-v118-01 fit this workload?
  - Option [0]: Primary critical path (Standard) (radio-chip, checked)
  - Option [1]: Secondary or background (Limited) (radio-chip, not checked)
  - Option [2]: Non-production or exclude (Exclude) (radio-chip, not checked)
- Group: How does app-v118-02 fit this workload?
  - Option [3]: Primary critical path (Standard) (radio-chip, not checked)
  - Option [4]: Secondary or background (Limited) (radio-chip, checked)
  - Option [5]: Non-production or exclude (Exclude) (radio-chip, not checked)
- Group: Which gateway to compute path serves user requests?
  - Option [6]: ep-v118-01 to agw-v118-01 to app-v118-01 (radio-chip, checked)
  - Option [7]: ep-v118-01 to agw-v118-01 to app-v118-02 (radio-chip, not checked)
  - Option [8]: ep-v118-01 to agw-v118-01 to app-v118-01 and app-v118-02 (radio-chip, not checked)
  - Option [9]: agw-v118-01 to app-v118-01 (radio-chip, not checked)
  - Option [10]: agw-v118-01 to app-v118-02 (radio-chip, not checked)
  - Option [11]: agw-v118-01 to app-v118-01 and app-v118-02 (radio-chip, not checked)
- Group: How does sbns-v118-01 affect this workload?
  - Option [12]: Primary critical path (Standard) (radio-chip, checked)
  - Option [13]: Secondary or background (Limited) (radio-chip, not checked)
  - Option [14]: Non-production or exclude (Exclude) (radio-chip, not checked)
- Group: How does cog-v118-01 affect this workload?
  - Option [15]: Primary critical path (Standard) (radio-chip, not checked)
  - Option [16]: Secondary or background (Limited) (radio-chip, checked)
  - Option [17]: Non-production or exclude (Exclude) (radio-chip, not checked)

#### Product Owner answer

- [click] How does app-v118-01 fit this workload?: Primary critical path (Standard)
- [click] How does app-v118-02 fit this workload?: Secondary or background (Limited)
- [click] Which gateway to compute path serves user requests?: ep-v118-01 to agw-v118-01 to app-v118-01
- [click] How does sbns-v118-01 affect this workload?: Primary critical path (Standard)
- [click] How does cog-v118-01 affect this workload?: Secondary or background (Limited)
- [click] Button: Apply answers

#### Agent reply

The record has no reply.

### Turn 2
- Revision: `rev 2`

#### Questions

- How does app-v118-01 fit this workload?open
- How does app-v118-02 fit this workload?open
- Which gateway to compute path serves user requests?open
- How does sbns-v118-01 affect this workload?open
- How does cog-v118-01 affect this workload?open

#### Choices

- Group: How does app-v118-01 fit this workload?
  - Option [0]: Primary critical path (Standard) (radio-chip, checked)
  - Option [1]: Secondary or background (Limited) (radio-chip, not checked)
  - Option [2]: Non-production or exclude (Exclude) (radio-chip, not checked)
- Group: How does app-v118-02 fit this workload?
  - Option [3]: Primary critical path (Standard) (radio-chip, not checked)
  - Option [4]: Secondary or background (Limited) (radio-chip, checked)
  - Option [5]: Non-production or exclude (Exclude) (radio-chip, not checked)
- Group: Which gateway to compute path serves user requests?
  - Option [6]: ep-v118-01 to agw-v118-01 to app-v118-01 (radio-chip, checked)
  - Option [7]: ep-v118-01 to agw-v118-01 to app-v118-02 (radio-chip, not checked)
  - Option [8]: ep-v118-01 to agw-v118-01 to app-v118-01 and app-v118-02 (radio-chip, not checked)
  - Option [9]: agw-v118-01 to app-v118-01 (radio-chip, not checked)
  - Option [10]: agw-v118-01 to app-v118-02 (radio-chip, not checked)
  - Option [11]: agw-v118-01 to app-v118-01 and app-v118-02 (radio-chip, not checked)
- Group: How does sbns-v118-01 affect this workload?
  - Option [12]: Primary critical path (Standard) (radio-chip, checked)
  - Option [13]: Secondary or background (Limited) (radio-chip, not checked)
  - Option [14]: Non-production or exclude (Exclude) (radio-chip, not checked)
- Group: How does cog-v118-01 affect this workload?
  - Option [15]: Primary critical path (Standard) (radio-chip, not checked)
  - Option [16]: Secondary or background (Limited) (radio-chip, checked)
  - Option [17]: Non-production or exclude (Exclude) (radio-chip, not checked)

#### Product Owner answer

- [click] How does app-v118-01 fit this workload?: Primary critical path (Standard)
- [click] How does app-v118-02 fit this workload?: Secondary or background (Limited)
- [click] Which gateway to compute path serves user requests?: ep-v118-01 to agw-v118-01 to app-v118-01
- [click] How does sbns-v118-01 affect this workload?: Primary critical path (Standard)
- [click] How does cog-v118-01 affect this workload?: Secondary or background (Limited)
- [click] Button: Apply answers

#### Agent reply

I applied your scope answers and built two verified flows. Please confirm impact and objective choices so I can prepare the build plan.

### Turn 3
- Revision: `rev 3`

#### Questions

- How does app-v118-01 fit this workload?answered
- How does app-v118-02 fit this workload?answered
- Which gateway to compute path serves user requests?answered
- How does sbns-v118-01 affect this workload?answered
- How does cog-v118-01 affect this workload?answered

#### Choices

- Group: Impact for app-v118-02
  - Option [0]: Standard (critical) (radio-chip, not checked)
  - Option [1]: Limited (degraded only) (radio-chip, checked)
  - Option [2]: Exclude (radio-chip, not checked)
- Group: Impact for cog-v118-01
  - Option [3]: Standard (critical) (radio-chip, not checked)
  - Option [4]: Limited (degraded only) (radio-chip, checked)
  - Option [5]: Exclude (radio-chip, not checked)
- Group: Availability for Serve web requests
  - Option [6]: 99.99% (radio-chip, not checked)
  - Option [7]: 99.95% (radio-chip, not checked)
  - Option [8]: 99.9% (radio-chip, checked)
  - Option [9]: 99.5% (radio-chip, not checked)
  - Option [10]: 99.0% (radio-chip, not checked)
- Group: Latency for Serve web requests
  - Option [11]: < 250 ms (radio-chip, not checked)
  - Option [12]: < 500 ms (radio-chip, checked)
  - Option [13]: < 800 ms (radio-chip, not checked)
  - Option [14]: < 2 s (radio-chip, not checked)
  - Option [15]: < 3 s (radio-chip, not checked)
  - Option [16]: < 5 s (radio-chip, not checked)
- Group: Availability for Process background work
  - Option [17]: 99.99% (radio-chip, not checked)
  - Option [18]: 99.95% (radio-chip, not checked)
  - Option [19]: 99.9% (radio-chip, not checked)
  - Option [20]: 99.5% (radio-chip, checked)
  - Option [21]: 99.0% (radio-chip, not checked)
- Group: Freshness for Process background work
  - Option [22]: < 60 s (radio-chip, not checked)
  - Option [23]: < 5 min (radio-chip, checked)
  - Option [24]: < 10 min (radio-chip, not checked)
  - Option [25]: < 15 min (radio-chip, not checked)
  - Option [26]: < 1 h (radio-chip, not checked)

#### Product Owner answer

- [click] Impact for app-v118-02: Limited (degraded only)
- [click] Impact for cog-v118-01: Limited (degraded only)
- [click] Availability for Serve web requests: 99.95%
- [click] Latency for Serve web requests: < 500 ms
- [click] Availability for Process background work: 99.5%
- [click] Freshness for Process background work: < 5 min
- [click] Button: Apply scope and objectives

#### Agent reply

I saved your impact and objective choices. The model is now in plan stage. Review the plan, or move to review.

### Turn 4
- Revision: `rev 4`

#### Questions

- How does app-v118-01 fit this workload?answered
- How does app-v118-02 fit this workload?answered
- Which gateway to compute path serves user requests?answered
- How does sbns-v118-01 affect this workload?answered
- How does cog-v118-01 affect this workload?answered

#### Choices

- Group: Impact for app-v118-02
  - Option [0]: Standard (critical) (radio-chip, not checked)
  - Option [1]: Limited (degraded only) (radio-chip, checked)
  - Option [2]: Exclude (radio-chip, not checked)
- Group: Impact for cog-v118-01
  - Option [3]: Standard (critical) (radio-chip, not checked)
  - Option [4]: Limited (degraded only) (radio-chip, checked)
  - Option [5]: Exclude (radio-chip, not checked)
- Group: Availability for Serve web requests
  - Option [6]: 99.99% (radio-chip, not checked)
  - Option [7]: 99.95% (radio-chip, checked)
  - Option [8]: 99.9% (radio-chip, not checked)
  - Option [9]: 99.5% (radio-chip, not checked)
  - Option [10]: 99.0% (radio-chip, not checked)
- Group: Latency for Serve web requests
  - Option [11]: < 250 ms (radio-chip, not checked)
  - Option [12]: < 500 ms (radio-chip, checked)
  - Option [13]: < 800 ms (radio-chip, not checked)
  - Option [14]: < 2 s (radio-chip, not checked)
  - Option [15]: < 3 s (radio-chip, not checked)
  - Option [16]: < 5 s (radio-chip, not checked)
- Group: Availability for Process background work
  - Option [17]: 99.99% (radio-chip, not checked)
  - Option [18]: 99.95% (radio-chip, not checked)
  - Option [19]: 99.9% (radio-chip, not checked)
  - Option [20]: 99.5% (radio-chip, checked)
  - Option [21]: 99.0% (radio-chip, not checked)
- Group: Freshness for Process background work
  - Option [22]: < 60 s (radio-chip, not checked)
  - Option [23]: < 5 min (radio-chip, checked)
  - Option [24]: < 10 min (radio-chip, not checked)
  - Option [25]: < 15 min (radio-chip, not checked)
  - Option [26]: < 1 h (radio-chip, not checked)

#### Product Owner answer

- [click] Button: Move to review

#### Agent reply

I moved the model to review stage. The graph, diff, and preview are ready. One warning remains for stale scope answers from an older scope. Use Refine scope or objectives if you want to adjust impact or flow targets.

### Turn 5
- Revision: `rev 5`

#### Questions

- How does app-v118-01 fit this workload?answered
- How does app-v118-02 fit this workload?answered
- Which gateway to compute path serves user requests?answered
- How does sbns-v118-01 affect this workload?answered
- How does cog-v118-01 affect this workload?answered

#### Choices

- The record has no rich choice.

#### Product Owner answer

- [click] Button: Refine scope or objectives

#### Agent reply

I opened the scope and objective editor. It keeps the current choices for app-v118-02, cog-v118-01, web availability, web latency, background availability, and background freshness. Use Apply scope and objectives to save changes. Use Move to review when the values are correct.

### Turn 6
- Revision: `rev 6`

#### Questions

- How does app-v118-01 fit this workload?answered
- How does app-v118-02 fit this workload?answered
- Which gateway to compute path serves user requests?answered
- How does sbns-v118-01 affect this workload?answered
- How does cog-v118-01 affect this workload?answered

#### Choices

- Group: app-v118-02 role in the model. Current cue: 294 requests and 0 HTTP 5xx.
  - Option [0]: Standard (critical) (radio-chip, not checked)
  - Option [1]: Limited (degraded only) (radio-chip, checked)
  - Option [2]: Exclude (radio-chip, not checked)
- Group: cog-v118-01 role in the model. Current cue: 31 blocked calls and Degraded state.
  - Option [3]: Standard (critical) (radio-chip, not checked)
  - Option [4]: Limited (degraded only) (radio-chip, checked)
  - Option [5]: Exclude (radio-chip, not checked)
- Group: Serve web requests availability objective
  - Option [6]: 99.99% (radio-chip, not checked)
  - Option [7]: 99.95% (radio-chip, checked)
  - Option [8]: 99.9% (radio-chip, not checked)
  - Option [9]: 99.5% (radio-chip, not checked)
  - Option [10]: 99.0% (radio-chip, not checked)
- Group: Serve web requests latency objective
  - Option [11]: < 250 ms (radio-chip, not checked)
  - Option [12]: < 500 ms (radio-chip, checked)
  - Option [13]: < 800 ms (radio-chip, not checked)
  - Option [14]: < 2 s (radio-chip, not checked)
  - Option [15]: < 3 s (radio-chip, not checked)
  - Option [16]: < 5 s (radio-chip, not checked)
- Group: Process background work availability objective
  - Option [17]: 99.99% (radio-chip, not checked)
  - Option [18]: 99.95% (radio-chip, not checked)
  - Option [19]: 99.9% (radio-chip, not checked)
  - Option [20]: 99.5% (radio-chip, checked)
  - Option [21]: 99.0% (radio-chip, not checked)
- Group: Process background work freshness objective
  - Option [22]: < 60 s (radio-chip, not checked)
  - Option [23]: < 5 min (radio-chip, checked)
  - Option [24]: < 10 min (radio-chip, not checked)
  - Option [25]: < 15 min (radio-chip, not checked)
  - Option [26]: < 1 h (radio-chip, not checked)

#### Product Owner answer

- [chat] Keep the model in review and correct these missing scope details. Add kv-v118-01 as a Standard critical resource on the web filing path. Set logic-v118-01 to Limited for asynchronous notifications. Keep ep-v118-01, agw-v118-01, app-v118-01, db-v118-01, sbns-v118-01, and stv118f01 Standard. Keep app-v118-02 and cog-v118-01 Limited. Keep the web availability target at 99.95%. Update the graph, plan, specification, and diff.

#### Agent reply

I updated the review model. I added kv-v118-01 as a Standard dependency on the web path. I set logic-v118-01 to Limited on the asynchronous path. I kept the web availability target at 99.95%. The graph, plan, specification, and diff now show these changes.

### Turn 7
- Revision: `rev 7`

#### Questions

- How does app-v118-01 fit this workload?answered
- How does app-v118-02 fit this workload?answered
- Which gateway to compute path serves user requests?answered
- How does sbns-v118-01 affect this workload?answered
- How does cog-v118-01 affect this workload?answered

#### Choices

- The record has no rich choice.

#### Product Owner answer

- [click] Button: Keep review open

#### Agent reply

The model is already in review. I kept review open and refreshed the review view. The graph, diff, preview, plan, and specification are current. Ten stale scope warnings still need review.

## Final artifacts

- [Screenshot](../screenshots/10-public-sector.png)
- [Plan preview](../models/10-public-sector/plan.md)
- [Model specification preview](../models/10-public-sector/modelspec.md)
