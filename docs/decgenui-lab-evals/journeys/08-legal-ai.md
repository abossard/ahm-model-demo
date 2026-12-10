# 08-legal-ai journey

- Workload: `legal-rag-copilot`
- Source: local PO session

## First suggestion (Turn 1)

### Initial hypotheses

- AI search and retrieval applicationproposed
- Serve user search and answer requestsproposed
- Process background messages and content updatesproposed
- Treat observability workspace as signal source onlyproposed

### Candidate questions

- Which compute service does agw-c742-01 send user requests to on the main path?open
- What is the workload role of ca-c742-01?open
- What is the workload role of ca-c742-02?open
- What is the workload role of ca-c742-03?open
- How does sbns-c742-01 affect the workload?open

### Rich choice groups

- Group: Main user path for agw-c742-01
  - Option [0]: agw-c742-01 -> ca-c742-01 (radio-chip, checked)
  - Option [1]: agw-c742-01 -> ca-c742-02 (radio-chip, not checked)
  - Option [2]: agw-c742-01 -> ca-c742-03 (radio-chip, not checked)
  - Option [3]: agw-c742-01 sends requests to more than one Container App (radio-chip, not checked)
  - Option [4]: agw-c742-01 is not on the main user path (radio-chip, not checked)
- Group: Role of ca-c742-01
  - Option [5]: Primary critical path (Standard) (radio-chip, checked)
  - Option [6]: Secondary or background (Limited) (radio-chip, not checked)
  - Option [7]: Non-production or exclude (Exclude) (radio-chip, not checked)
- Group: Role of ca-c742-02
  - Option [8]: Primary critical path (Standard) (radio-chip, not checked)
  - Option [9]: Secondary or background (Limited) (radio-chip, checked)
  - Option [10]: Non-production or exclude (Exclude) (radio-chip, not checked)
- Group: Role of ca-c742-03
  - Option [11]: Primary critical path (Standard) (radio-chip, not checked)
  - Option [12]: Secondary or background (Limited) (radio-chip, not checked)
  - Option [13]: Non-production or exclude (Exclude) (radio-chip, checked)
- Group: Role of sbns-c742-01
  - Option [14]: Required background processing (separate async flow) (radio-chip, checked)
  - Option [15]: Optional background processing (Limited) (radio-chip, not checked)
  - Option [16]: Not part of this workload (Exclude) (radio-chip, not checked)

### Initial graph

- Visible entities: 13

### Initial agent reply

I found a likely interactive AI path and a separate background path. Please confirm the gateway path, each Container App role, and the Service Bus role.

## Turn-by-turn Q&A log

### Turn 1

#### Questions

- Which compute service does agw-c742-01 send user requests to on the main path?open
- What is the workload role of ca-c742-01?open
- What is the workload role of ca-c742-02?open
- What is the workload role of ca-c742-03?open
- How does sbns-c742-01 affect the workload?open

#### Choices

- Group: Main user path for agw-c742-01
  - Option [0]: agw-c742-01 -> ca-c742-01 (radio-chip, checked)
  - Option [1]: agw-c742-01 -> ca-c742-02 (radio-chip, not checked)
  - Option [2]: agw-c742-01 -> ca-c742-03 (radio-chip, not checked)
  - Option [3]: agw-c742-01 sends requests to more than one Container App (radio-chip, not checked)
  - Option [4]: agw-c742-01 is not on the main user path (radio-chip, not checked)
- Group: Role of ca-c742-01
  - Option [5]: Primary critical path (Standard) (radio-chip, checked)
  - Option [6]: Secondary or background (Limited) (radio-chip, not checked)
  - Option [7]: Non-production or exclude (Exclude) (radio-chip, not checked)
- Group: Role of ca-c742-02
  - Option [8]: Primary critical path (Standard) (radio-chip, not checked)
  - Option [9]: Secondary or background (Limited) (radio-chip, checked)
  - Option [10]: Non-production or exclude (Exclude) (radio-chip, not checked)
- Group: Role of ca-c742-03
  - Option [11]: Primary critical path (Standard) (radio-chip, not checked)
  - Option [12]: Secondary or background (Limited) (radio-chip, not checked)
  - Option [13]: Non-production or exclude (Exclude) (radio-chip, checked)
- Group: Role of sbns-c742-01
  - Option [14]: Required background processing (separate async flow) (radio-chip, checked)
  - Option [15]: Optional background processing (Limited) (radio-chip, not checked)
  - Option [16]: Not part of this workload (Exclude) (radio-chip, not checked)

#### Product Owner answer

- [click] Tab: Model
- [click] Main user path for agw-c742-01: agw-c742-01 -> ca-c742-01
- [click] Role of ca-c742-01: Primary critical path (Standard)
- [click] Role of ca-c742-02: Secondary or background (Limited)
- [click] Role of ca-c742-03: Non-production or exclude (Exclude)
- [click] Role of sbns-c742-01: Required background processing (separate async flow)
- [click] Button: Apply answers

#### Agent reply

The record has no reply.

### Turn 2

#### Questions

- Which compute service does agw-c742-01 send user requests to on the main path?open
- What is the workload role of ca-c742-01?open
- What is the workload role of ca-c742-02?open
- What is the workload role of ca-c742-03?open
- How does sbns-c742-01 affect the workload?open

#### Choices

- Group: Main user path for agw-c742-01
  - Option [0]: agw-c742-01 -> ca-c742-01 (radio-chip, checked)
  - Option [1]: agw-c742-01 -> ca-c742-02 (radio-chip, not checked)
  - Option [2]: agw-c742-01 -> ca-c742-03 (radio-chip, not checked)
  - Option [3]: agw-c742-01 sends requests to more than one Container App (radio-chip, not checked)
  - Option [4]: agw-c742-01 is not on the main user path (radio-chip, not checked)
- Group: Role of ca-c742-01
  - Option [5]: Primary critical path (Standard) (radio-chip, checked)
  - Option [6]: Secondary or background (Limited) (radio-chip, not checked)
  - Option [7]: Non-production or exclude (Exclude) (radio-chip, not checked)
- Group: Role of ca-c742-02
  - Option [8]: Primary critical path (Standard) (radio-chip, not checked)
  - Option [9]: Secondary or background (Limited) (radio-chip, checked)
  - Option [10]: Non-production or exclude (Exclude) (radio-chip, not checked)
- Group: Role of ca-c742-03
  - Option [11]: Primary critical path (Standard) (radio-chip, not checked)
  - Option [12]: Secondary or background (Limited) (radio-chip, not checked)
  - Option [13]: Non-production or exclude (Exclude) (radio-chip, checked)
- Group: Role of sbns-c742-01
  - Option [14]: Required background processing (separate async flow) (radio-chip, checked)
  - Option [15]: Optional background processing (Limited) (radio-chip, not checked)
  - Option [16]: Not part of this workload (Exclude) (radio-chip, not checked)

#### Product Owner answer

- [click] Main user path for agw-c742-01: agw-c742-01 -> ca-c742-01
- [click] Role of ca-c742-01: Primary critical path (Standard)
- [click] Role of ca-c742-02: Secondary or background (Limited)
- [click] Role of ca-c742-03: Non-production or exclude (Exclude)
- [click] Role of sbns-c742-01: Required background processing (separate async flow)
- [click] Button: Apply answers

#### Agent reply

The record has no reply.

### Turn 3
- Revision: `rev 2`

#### Questions

- Which compute service does agw-c742-01 send user requests to on the main path?open
- What is the workload role of ca-c742-01?open
- What is the workload role of ca-c742-02?open
- What is the workload role of ca-c742-03?open
- How does sbns-c742-01 affect the workload?open

#### Choices

- Group: Main user path for agw-c742-01
  - Option [0]: agw-c742-01 -> ca-c742-01 (radio-chip, checked)
  - Option [1]: agw-c742-01 -> ca-c742-02 (radio-chip, not checked)
  - Option [2]: agw-c742-01 -> ca-c742-03 (radio-chip, not checked)
  - Option [3]: agw-c742-01 sends requests to more than one Container App (radio-chip, not checked)
  - Option [4]: agw-c742-01 is not on the main user path (radio-chip, not checked)
- Group: Role of ca-c742-01
  - Option [5]: Primary critical path (Standard) (radio-chip, checked)
  - Option [6]: Secondary or background (Limited) (radio-chip, not checked)
  - Option [7]: Non-production or exclude (Exclude) (radio-chip, not checked)
- Group: Role of ca-c742-02
  - Option [8]: Primary critical path (Standard) (radio-chip, not checked)
  - Option [9]: Secondary or background (Limited) (radio-chip, checked)
  - Option [10]: Non-production or exclude (Exclude) (radio-chip, not checked)
- Group: Role of ca-c742-03
  - Option [11]: Primary critical path (Standard) (radio-chip, not checked)
  - Option [12]: Secondary or background (Limited) (radio-chip, not checked)
  - Option [13]: Non-production or exclude (Exclude) (radio-chip, checked)
- Group: Role of sbns-c742-01
  - Option [14]: Required background processing (separate async flow) (radio-chip, checked)
  - Option [15]: Optional background processing (Limited) (radio-chip, not checked)
  - Option [16]: Not part of this workload (Exclude) (radio-chip, not checked)

#### Product Owner answer

- [click] Button: Apply answers

#### Agent reply

I applied your intent answers and built the first verified model. I separated the main request flow from the background processing flow. Next, set the impact of the secondary resources and confirm the user flow objective.

### Turn 4

#### Questions

- Which compute service does agw-c742-01 send user requests to on the main path?answered
- What is the workload role of ca-c742-01?answered
- What is the workload role of ca-c742-02?answered
- What is the workload role of ca-c742-03?answered
- How does sbns-c742-01 affect the workload?answered

#### Choices

- Group: Impact for ca-c742-02 in the background flow
  - Option [0]: Standard (critical) (radio-chip, not checked)
  - Option [1]: Limited (degraded only) (radio-chip, checked)
  - Option [2]: Exclude (radio-chip, not checked)
- Group: Impact for cog-c742-02 in the background flow
  - Option [3]: Standard (critical) (radio-chip, not checked)
  - Option [4]: Limited (degraded only) (radio-chip, checked)
  - Option [5]: Exclude (radio-chip, not checked)
- Group: Impact for stc742r01 in the background flow
  - Option [6]: Standard (critical) (radio-chip, not checked)
  - Option [7]: Limited (degraded only) (radio-chip, checked)
  - Option [8]: Exclude (radio-chip, not checked)
- Group: Availability target for Serve user search and answer requests
  - Option [9]: 99.99% (radio-chip, not checked)
  - Option [10]: 99.95% (radio-chip, not checked)
  - Option [11]: 99.9% (radio-chip, checked)
  - Option [12]: 99.5% (radio-chip, not checked)
  - Option [13]: 99.0% (radio-chip, not checked)
- Group: Latency target for Serve user search and answer requests
  - Option [14]: < 250 ms (radio-chip, not checked)
  - Option [15]: < 500 ms (radio-chip, not checked)
  - Option [16]: < 800 ms (radio-chip, not checked)
  - Option [17]: < 2 s (radio-chip, checked)
  - Option [18]: < 3 s (radio-chip, not checked)
  - Option [19]: < 5 s (radio-chip, not checked)

#### Product Owner answer

- [click] Impact for ca-c742-02 in the background flow: Standard (critical)
- [click] Impact for cog-c742-02 in the background flow: Standard (critical)
- [click] Impact for stc742r01 in the background flow: Standard (critical)
- [click] Availability target for Serve user search and answer requests: 99.5%
- [click] Latency target for Serve user search and answer requests: < 2 s
- [click] Button: Apply and build plan

#### Agent reply

The record has no reply.

### Turn 5
- Revision: `rev 4`

#### Questions

- Which compute service does agw-c742-01 send user requests to on the main path?answered
- What is the workload role of ca-c742-01?answered
- What is the workload role of ca-c742-02?answered
- What is the workload role of ca-c742-03?answered
- How does sbns-c742-01 affect the workload?answered

#### Choices

- Group: Impact for ca-c742-02 in the background flow
  - Option [0]: Standard (critical) (radio-chip, not checked)
  - Option [1]: Limited (degraded only) (radio-chip, checked)
  - Option [2]: Exclude (radio-chip, not checked)
- Group: Impact for cog-c742-02 in the background flow
  - Option [3]: Standard (critical) (radio-chip, not checked)
  - Option [4]: Limited (degraded only) (radio-chip, checked)
  - Option [5]: Exclude (radio-chip, not checked)
- Group: Impact for stc742r01 in the background flow
  - Option [6]: Standard (critical) (radio-chip, not checked)
  - Option [7]: Limited (degraded only) (radio-chip, checked)
  - Option [8]: Exclude (radio-chip, not checked)
- Group: Availability target for Serve user search and answer requests
  - Option [9]: 99.99% (radio-chip, not checked)
  - Option [10]: 99.95% (radio-chip, not checked)
  - Option [11]: 99.9% (radio-chip, checked)
  - Option [12]: 99.5% (radio-chip, not checked)
  - Option [13]: 99.0% (radio-chip, not checked)
- Group: Latency target for Serve user search and answer requests
  - Option [14]: < 250 ms (radio-chip, not checked)
  - Option [15]: < 500 ms (radio-chip, not checked)
  - Option [16]: < 800 ms (radio-chip, not checked)
  - Option [17]: < 2 s (radio-chip, checked)
  - Option [18]: < 3 s (radio-chip, not checked)
  - Option [19]: < 5 s (radio-chip, not checked)

#### Product Owner answer

- [click] Button: Move to review

#### Agent reply

I moved the model to review. The model is complete, and all open scope gaps are closed. Please review the graph, the current findings, and the two plan documents. You can refine scope or objectives if needed.

### Turn 6
- Revision: `rev 4`

#### Questions

- Which compute service does agw-c742-01 send user requests to on the main path?answered
- What is the workload role of ca-c742-01?answered
- What is the workload role of ca-c742-02?answered
- What is the workload role of ca-c742-03?answered
- How does sbns-c742-01 affect the workload?answered

#### Choices

- The record has no rich choice.

#### Product Owner answer

- [click] Button: Refine scope or objectives

#### Agent reply

I moved the model to review. The model is complete, and all open scope gaps are closed. Please review the graph, the current findings, and the two plan documents. You can refine scope or objectives if needed.

## Final artifacts

- [Screenshot](../screenshots/08-legal-ai.png)
- [Plan preview](../models/08-legal-ai/plan.md)
- [Model specification preview](../models/08-legal-ai/modelspec.md)
