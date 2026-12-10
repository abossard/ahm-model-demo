# 02-healthcare journey

- Workload: `clinical-dicom-hub`
- Source: local PO session

## First suggestion (Turn 1)

### Initial hypotheses

- API and event processing workloadproposed
- Serve API requests for healthcare operationsproposed
- Process background events and deliveriesproposed
- Use production resources and exclude test resources and observability resources as workload entitiesproposed

### Candidate questions

- Which compute path serves user requests from apim-h701-01?open
- What is the role of func-p07-x2 in this workload?open
- What is the role of sbns-h701-01 in this workload?open
- What is the role of egst-h701-02 in this workload?open
- Which storage account is on the main workload path?open

### Rich choice groups

- Group: Which compute path serves user requests from apim-h701-01?
  - Option [0]: apim-h701-01 to app-p07-a1 only (radio-chip, checked)
  - Option [1]: apim-h701-01 to func-p07-x2 only (radio-chip, not checked)
  - Option [2]: apim-h701-01 to app-p07-a1 and func-p07-x2 (radio-chip, not checked)
  - Option [3]: None of these (radio-chip, not checked)
- Group: What is the role of func-p07-x2?
  - Option [4]: Primary critical path (Standard) (radio-chip, not checked)
  - Option [5]: Secondary or background (Limited) (radio-chip, checked)
  - Option [6]: Non-production or exclude (Exclude) (radio-chip, not checked)
- Group: What is the role of sbns-h701-01?
  - Option [7]: Primary critical path (Standard) (radio-chip, not checked)
  - Option [8]: Secondary or background (Limited) (radio-chip, checked)
  - Option [9]: Non-production or exclude (Exclude) (radio-chip, not checked)
- Group: What is the role of egst-h701-02?
  - Option [10]: Primary critical path (Standard) (radio-chip, not checked)
  - Option [11]: Secondary or background (Limited) (radio-chip, checked)
  - Option [12]: Non-production or exclude (Exclude) (radio-chip, not checked)
- Group: Which storage account is on the main workload path?
  - Option [13]: sth701b04 is primary (radio-chip, checked)
  - Option [14]: sth701b09 is primary (radio-chip, not checked)
  - Option [15]: Both are primary (radio-chip, not checked)
  - Option [16]: Neither is in scope (radio-chip, not checked)

### Initial graph

- Visible entities: 14

### Initial agent reply

I found a likely API path and a separate event path. Please confirm the resource roles so I can build the first verified flows and signals.

## Turn-by-turn Q&A log

### Turn 1

#### Questions

- Which compute path serves user requests from apim-h701-01?open
- What is the role of func-p07-x2 in this workload?open
- What is the role of sbns-h701-01 in this workload?open
- What is the role of egst-h701-02 in this workload?open
- Which storage account is on the main workload path?open

#### Choices

- Group: Which compute path serves user requests from apim-h701-01?
  - Option [0]: apim-h701-01 to app-p07-a1 only (radio-chip, checked)
  - Option [1]: apim-h701-01 to func-p07-x2 only (radio-chip, not checked)
  - Option [2]: apim-h701-01 to app-p07-a1 and func-p07-x2 (radio-chip, not checked)
  - Option [3]: None of these (radio-chip, not checked)
- Group: What is the role of func-p07-x2?
  - Option [4]: Primary critical path (Standard) (radio-chip, not checked)
  - Option [5]: Secondary or background (Limited) (radio-chip, checked)
  - Option [6]: Non-production or exclude (Exclude) (radio-chip, not checked)
- Group: What is the role of sbns-h701-01?
  - Option [7]: Primary critical path (Standard) (radio-chip, not checked)
  - Option [8]: Secondary or background (Limited) (radio-chip, checked)
  - Option [9]: Non-production or exclude (Exclude) (radio-chip, not checked)
- Group: What is the role of egst-h701-02?
  - Option [10]: Primary critical path (Standard) (radio-chip, not checked)
  - Option [11]: Secondary or background (Limited) (radio-chip, checked)
  - Option [12]: Non-production or exclude (Exclude) (radio-chip, not checked)
- Group: Which storage account is on the main workload path?
  - Option [13]: sth701b04 is primary (radio-chip, checked)
  - Option [14]: sth701b09 is primary (radio-chip, not checked)
  - Option [15]: Both are primary (radio-chip, not checked)
  - Option [16]: Neither is in scope (radio-chip, not checked)

#### Product Owner answer

- [click] Which compute path serves user requests from apim-h701-01?: apim-h701-01 to app-p07-a1 only
- [click] What is the role of func-p07-x2?: Secondary or background (Limited)
- [click] What is the role of sbns-h701-01?: Secondary or background (Limited)
- [click] What is the role of egst-h701-02?: Secondary or background (Limited)
- [click] Which storage account is on the main workload path?: sth701b04 is primary
- [click] Button: Apply answers

#### Agent reply

The record has no reply.

### Turn 2

#### Questions

- Which compute path serves user requests from apim-h701-01?open
- What is the role of func-p07-x2 in this workload?open
- What is the role of sbns-h701-01 in this workload?open
- What is the role of egst-h701-02 in this workload?open
- Which storage account is on the main workload path?open

#### Choices

- Group: Which compute path serves user requests from apim-h701-01?
  - Option [0]: apim-h701-01 to app-p07-a1 only (radio-chip, checked)
  - Option [1]: apim-h701-01 to func-p07-x2 only (radio-chip, not checked)
  - Option [2]: apim-h701-01 to app-p07-a1 and func-p07-x2 (radio-chip, not checked)
  - Option [3]: None of these (radio-chip, not checked)
- Group: What is the role of func-p07-x2?
  - Option [4]: Primary critical path (Standard) (radio-chip, not checked)
  - Option [5]: Secondary or background (Limited) (radio-chip, checked)
  - Option [6]: Non-production or exclude (Exclude) (radio-chip, not checked)
- Group: What is the role of sbns-h701-01?
  - Option [7]: Primary critical path (Standard) (radio-chip, not checked)
  - Option [8]: Secondary or background (Limited) (radio-chip, checked)
  - Option [9]: Non-production or exclude (Exclude) (radio-chip, not checked)
- Group: What is the role of egst-h701-02?
  - Option [10]: Primary critical path (Standard) (radio-chip, not checked)
  - Option [11]: Secondary or background (Limited) (radio-chip, checked)
  - Option [12]: Non-production or exclude (Exclude) (radio-chip, not checked)
- Group: Which storage account is on the main workload path?
  - Option [13]: sth701b04 is primary (radio-chip, checked)
  - Option [14]: sth701b09 is primary (radio-chip, not checked)
  - Option [15]: Both are primary (radio-chip, not checked)
  - Option [16]: Neither is in scope (radio-chip, not checked)

#### Product Owner answer

- The record has no answer.

#### Agent reply

The record has no reply.

### Turn 3
- Revision: `rev 2`

#### Questions

- Which compute path serves user requests from apim-h701-01?open
- What is the role of func-p07-x2 in this workload?open
- What is the role of sbns-h701-01 in this workload?open
- What is the role of egst-h701-02 in this workload?open
- Which storage account is on the main workload path?open

#### Choices

- Group: Which compute path serves user requests from apim-h701-01?
  - Option [0]: apim-h701-01 to app-p07-a1 only (radio-chip, checked)
  - Option [1]: apim-h701-01 to func-p07-x2 only (radio-chip, not checked)
  - Option [2]: apim-h701-01 to app-p07-a1 and func-p07-x2 (radio-chip, not checked)
  - Option [3]: None of these (radio-chip, not checked)
- Group: What is the role of func-p07-x2?
  - Option [4]: Primary critical path (Standard) (radio-chip, not checked)
  - Option [5]: Secondary or background (Limited) (radio-chip, checked)
  - Option [6]: Non-production or exclude (Exclude) (radio-chip, not checked)
- Group: What is the role of sbns-h701-01?
  - Option [7]: Primary critical path (Standard) (radio-chip, not checked)
  - Option [8]: Secondary or background (Limited) (radio-chip, checked)
  - Option [9]: Non-production or exclude (Exclude) (radio-chip, not checked)
- Group: What is the role of egst-h701-02?
  - Option [10]: Primary critical path (Standard) (radio-chip, not checked)
  - Option [11]: Secondary or background (Limited) (radio-chip, checked)
  - Option [12]: Non-production or exclude (Exclude) (radio-chip, not checked)
- Group: Which storage account is on the main workload path?
  - Option [13]: sth701b04 is primary (radio-chip, checked)
  - Option [14]: sth701b09 is primary (radio-chip, not checked)
  - Option [15]: Both are primary (radio-chip, not checked)
  - Option [16]: Neither is in scope (radio-chip, not checked)

#### Product Owner answer

- [click] Which compute path serves user requests from apim-h701-01?: apim-h701-01 to app-p07-a1 only
- [click] What is the role of func-p07-x2?: Secondary or background (Limited)
- [click] What is the role of sbns-h701-01?: Secondary or background (Limited)
- [click] What is the role of egst-h701-02?: Secondary or background (Limited)
- [click] Which storage account is on the main workload path?: sth701b04 is primary
- [click] Button: Apply answers

#### Agent reply

I applied your intent answers and built two verified flows. The first flow serves API requests through apim-h701-01 and app-p07-a1. The second flow processes background events with func-p07-x2, sbns-h701-01, and egst-h701-02. Now choose final impact and flow targets so I can build the plan.

### Turn 4
- Revision: `rev 3`

#### Questions

- Which compute path serves user requests from apim-h701-01?answered
- What is the role of func-p07-x2 in this workload?answered
- What is the role of sbns-h701-01 in this workload?answered
- What is the role of egst-h701-02 in this workload?answered
- Which storage account is on the main workload path?answered

#### Choices

- Group: func-p07-x2 impact
  - Option [0]: Standard (critical) (radio-chip, not checked)
  - Option [1]: Limited (degraded only) (radio-chip, checked)
  - Option [2]: Exclude (radio-chip, not checked)
- Group: sbns-h701-01 impact
  - Option [3]: Standard (critical) (radio-chip, not checked)
  - Option [4]: Limited (degraded only) (radio-chip, checked)
  - Option [5]: Exclude (radio-chip, not checked)
- Group: egst-h701-02 impact
  - Option [6]: Standard (critical) (radio-chip, not checked)
  - Option [7]: Limited (degraded only) (radio-chip, checked)
  - Option [8]: Exclude (radio-chip, not checked)
- Group: Serve API requests target
  - Option [9]: 99.99% and < 250 ms (radio-chip, not checked)
  - Option [10]: 99.95% and < 500 ms (radio-chip, checked)
  - Option [11]: 99.9% and < 800 ms (radio-chip, not checked)
  - Option [12]: 99.5% and < 2 s (radio-chip, not checked)
  - Option [13]: 99.0% and < 5 s (radio-chip, not checked)
- Group: Process background events target
  - Option [14]: 99.99% and < 60 s (radio-chip, not checked)
  - Option [15]: 99.95% and < 5 min (radio-chip, checked)
  - Option [16]: 99.9% and < 10 min (radio-chip, not checked)
  - Option [17]: 99.5% and < 15 min (radio-chip, not checked)
  - Option [18]: 99.0% and < 1 h (radio-chip, not checked)

#### Product Owner answer

- [click] func-p07-x2 impact: Limited (degraded only)
- [click] sbns-h701-01 impact: Limited (degraded only)
- [click] egst-h701-02 impact: Limited (degraded only)
- [click] Serve API requests target: 99.9% and < 800 ms
- [click] Process background events target: 99.9% and < 10 min
- [click] Button: Apply and build plan

#### Agent reply

I saved your scope choices and flow targets. The plan now uses 99.9% and < 800 ms for API requests. The plan also uses 99.9% and < 10 min for background events. func-p07-x2, sbns-h701-01, and egst-h701-02 stay Limited. Review the plan, or move to review.

### Turn 5
- Revision: `rev 4`

#### Questions

- Which compute path serves user requests from apim-h701-01?answered
- What is the role of func-p07-x2 in this workload?answered
- What is the role of sbns-h701-01 in this workload?answered
- What is the role of egst-h701-02 in this workload?answered
- Which storage account is on the main workload path?answered

#### Choices

- Group: func-p07-x2 impact
  - Option [0]: Standard (critical) (radio-chip, not checked)
  - Option [1]: Limited (degraded only) (radio-chip, checked)
  - Option [2]: Exclude (radio-chip, not checked)
- Group: sbns-h701-01 impact
  - Option [3]: Standard (critical) (radio-chip, not checked)
  - Option [4]: Limited (degraded only) (radio-chip, checked)
  - Option [5]: Exclude (radio-chip, not checked)
- Group: egst-h701-02 impact
  - Option [6]: Standard (critical) (radio-chip, not checked)
  - Option [7]: Limited (degraded only) (radio-chip, checked)
  - Option [8]: Exclude (radio-chip, not checked)
- Group: Serve API requests target
  - Option [9]: 99.99% and < 250 ms (radio-chip, not checked)
  - Option [10]: 99.95% and < 500 ms (radio-chip, not checked)
  - Option [11]: 99.9% and < 800 ms (radio-chip, checked)
  - Option [12]: 99.5% and < 2 s (radio-chip, not checked)
  - Option [13]: 99.0% and < 5 s (radio-chip, not checked)
- Group: Process background events target
  - Option [14]: 99.99% and < 60 s (radio-chip, not checked)
  - Option [15]: 99.95% and < 5 min (radio-chip, not checked)
  - Option [16]: 99.9% and < 10 min (radio-chip, checked)
  - Option [17]: 99.5% and < 15 min (radio-chip, not checked)
  - Option [18]: 99.0% and < 1 h (radio-chip, not checked)

#### Product Owner answer

- [chat] Repair the plan and move it to Review. Add ws-h701-01, kv-h701-p, and asp-p07-01 as Standard components in the synchronous flow with the existing apim-h701-01, app-p07-a1, psql-h701-01, and sth701b04. Keep func-p07-x2, sbns-h701-01, and egst-h701-02 as the Limited async flow. Keep appi-h701 outside the graph as an observability source. Exclude func-p07-sbx9 and sth701b09. Set 99.9% availability and the end-to-end study retrieval target below 3 seconds. Keep background availability at 99.9%. Regenerate the graph, plan.md, modelspec.md, and change ledger, then keep Review current.

#### Agent reply

I repaired the plan and moved it to review. I added ws-h701-01, kv-h701-p, and asp-p07-01 as Standard parts of the synchronous study retrieval flow. I kept func-p07-x2, sbns-h701-01, and egst-h701-02 in the Limited async flow. I excluded func-p07-sbx9 and sth701b09. appi-h701 stays outside the graph as an observability source. The synchronous target is 99.9% availability and below 3 s. The background target stays 99.9% availability.

## Final artifacts

- [Screenshot](../screenshots/02-healthcare.png)
- [Plan preview](../models/02-healthcare/plan.md)
- [Model specification preview](../models/02-healthcare/modelspec.md)
