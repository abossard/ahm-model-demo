# 03-manufacturing journey

- Workload: `plant-iiot-telemetry`
- Source: local PO session

## First suggestion (Turn 1)

### Initial hypotheses

- Telemetry ingestion and analytics pipelineproposed
- Ingest device telemetry reliablyproposed
- Process telemetry and store curated resultsproposed
- Virtual machine role is not clearproposed
- Container App role is not clearproposed

### Candidate questions

- Which result matters most for this workload?open
- How does ca-p88-02 affect this workload? Observed requests are 3184 in 5 minutes and restart count is 6.open
- How does vm-p88-09 affect this workload? Observed CPU is 17 percent and availability is 1.open
- How does stp88c02 affect this workload? This storage account has no live metric reading in the current inventory.open
- Which flow split fits this workload best?open

### Rich choice groups

- Group: Which result matters most for this workload?
  - Option [0]: Ingest device telemetry (radio-chip, checked)
  - Option [1]: Process telemetry and store results (radio-chip, not checked)
  - Option [2]: Serve analytics or status requests (radio-chip, not checked)
  - Option [3]: All three matter (radio-chip, not checked)
- Group: How does ca-p88-02 affect this workload?
  - Option [4]: Primary API or dashboard path (Standard) (radio-chip, not checked)
  - Option [5]: Background processing path (Limited) (radio-chip, checked)
  - Option [6]: Non-production or exclude (Exclude) (radio-chip, not checked)
- Group: How does vm-p88-09 affect this workload?
  - Option [7]: Primary operational path (Standard) (radio-chip, not checked)
  - Option [8]: Secondary support path (Limited) (radio-chip, checked)
  - Option [9]: Non-production or exclude (Exclude) (radio-chip, not checked)
- Group: How does stp88c02 affect this workload?
  - Option [10]: Required data path (Standard) (radio-chip, not checked)
  - Option [11]: Archive or batch support (Limited) (radio-chip, checked)
  - Option [12]: Non-production or exclude (Exclude) (radio-chip, not checked)
- Group: Which flow split fits this workload best?
  - Option [13]: Separate ingestion and downstream processing flows (radio-chip, checked)
  - Option [14]: One combined end-to-end pipeline flow (radio-chip, not checked)
  - Option [15]: Add an analytics or query flow too (radio-chip, not checked)

### Initial graph

- Visible entities: 12

### Initial agent reply

I found a likely telemetry pipeline. IoT Hub, Event Hubs, Azure Data Explorer, the Function App, and the Container App support that view. I need five scope choices before I can verify flows and signals. The choices focus on the degraded Container App, the VM, the storage account, and the flow split.

## Turn-by-turn Q&A log

### Turn 1

#### Questions

- Which result matters most for this workload?open
- How does ca-p88-02 affect this workload? Observed requests are 3184 in 5 minutes and restart count is 6.open
- How does vm-p88-09 affect this workload? Observed CPU is 17 percent and availability is 1.open
- How does stp88c02 affect this workload? This storage account has no live metric reading in the current inventory.open
- Which flow split fits this workload best?open

#### Choices

- Group: Which result matters most for this workload?
  - Option [0]: Ingest device telemetry (radio-chip, checked)
  - Option [1]: Process telemetry and store results (radio-chip, not checked)
  - Option [2]: Serve analytics or status requests (radio-chip, not checked)
  - Option [3]: All three matter (radio-chip, not checked)
- Group: How does ca-p88-02 affect this workload?
  - Option [4]: Primary API or dashboard path (Standard) (radio-chip, not checked)
  - Option [5]: Background processing path (Limited) (radio-chip, checked)
  - Option [6]: Non-production or exclude (Exclude) (radio-chip, not checked)
- Group: How does vm-p88-09 affect this workload?
  - Option [7]: Primary operational path (Standard) (radio-chip, not checked)
  - Option [8]: Secondary support path (Limited) (radio-chip, checked)
  - Option [9]: Non-production or exclude (Exclude) (radio-chip, not checked)
- Group: How does stp88c02 affect this workload?
  - Option [10]: Required data path (Standard) (radio-chip, not checked)
  - Option [11]: Archive or batch support (Limited) (radio-chip, checked)
  - Option [12]: Non-production or exclude (Exclude) (radio-chip, not checked)
- Group: Which flow split fits this workload best?
  - Option [13]: Separate ingestion and downstream processing flows (radio-chip, checked)
  - Option [14]: One combined end-to-end pipeline flow (radio-chip, not checked)
  - Option [15]: Add an analytics or query flow too (radio-chip, not checked)

#### Product Owner answer

- [click] Tab: Model
- [click] Which result matters most for this workload?: All three matter
- [click] How does ca-p88-02 affect this workload?: Primary API or dashboard path (Standard)
- [click] How does vm-p88-09 affect this workload?: Non-production or exclude (Exclude)
- [click] How does stp88c02 affect this workload?: Archive or batch support (Limited)
- [click] Which flow split fits this workload best?: Separate ingestion and downstream processing flows
- [click] Button: Apply answers

#### Agent reply

The record has no reply.

### Turn 2
- Revision: `rev 2`

#### Questions

- Which result matters most for this workload?open
- How does ca-p88-02 affect this workload? Observed requests are 3184 in 5 minutes and restart count is 6.open
- How does vm-p88-09 affect this workload? Observed CPU is 17 percent and availability is 1.open
- How does stp88c02 affect this workload? This storage account has no live metric reading in the current inventory.open
- Which flow split fits this workload best?open

#### Choices

- Group: Which result matters most for this workload?
  - Option [0]: Ingest device telemetry (radio-chip, checked)
  - Option [1]: Process telemetry and store results (radio-chip, not checked)
  - Option [2]: Serve analytics or status requests (radio-chip, not checked)
  - Option [3]: All three matter (radio-chip, not checked)
- Group: How does ca-p88-02 affect this workload?
  - Option [4]: Primary API or dashboard path (Standard) (radio-chip, not checked)
  - Option [5]: Background processing path (Limited) (radio-chip, checked)
  - Option [6]: Non-production or exclude (Exclude) (radio-chip, not checked)
- Group: How does vm-p88-09 affect this workload?
  - Option [7]: Primary operational path (Standard) (radio-chip, not checked)
  - Option [8]: Secondary support path (Limited) (radio-chip, checked)
  - Option [9]: Non-production or exclude (Exclude) (radio-chip, not checked)
- Group: How does stp88c02 affect this workload?
  - Option [10]: Required data path (Standard) (radio-chip, not checked)
  - Option [11]: Archive or batch support (Limited) (radio-chip, checked)
  - Option [12]: Non-production or exclude (Exclude) (radio-chip, not checked)
- Group: Which flow split fits this workload best?
  - Option [13]: Separate ingestion and downstream processing flows (radio-chip, checked)
  - Option [14]: One combined end-to-end pipeline flow (radio-chip, not checked)
  - Option [15]: Add an analytics or query flow too (radio-chip, not checked)

#### Product Owner answer

- [click] Tab: Model
- [click] Which result matters most for this workload?: All three matter
- [click] How does ca-p88-02 affect this workload?: Primary API or dashboard path (Standard)
- [click] How does vm-p88-09 affect this workload?: Non-production or exclude (Exclude)
- [click] How does stp88c02 affect this workload?: Archive or batch support (Limited)
- [click] Which flow split fits this workload best?: Separate ingestion and downstream processing flows
- [click] Button: Apply answers

#### Agent reply

I applied your intent answers and built the first verified topology. The model now has three flows: ingestion, processing, and request serving. I excluded the VM from scope. I kept the storage account as Limited. Next, confirm the impact and the flow targets so I can build the review plan.

### Turn 3
- Revision: `rev 3`

#### Questions

- Which result matters most for this workload?answered
- How does ca-p88-02 affect this workload? Observed requests are 3184 in 5 minutes and restart count is 6.answered
- How does vm-p88-09 affect this workload? Observed CPU is 17 percent and availability is 1.answered
- How does stp88c02 affect this workload? This storage account has no live metric reading in the current inventory.answered
- Which flow split fits this workload best?answered

#### Choices

- Group: How important is ca-p88-02 in this model?
  - Option [0]: Standard (critical) (radio-chip, checked)
  - Option [1]: Limited (degraded only) (radio-chip, not checked)
  - Option [2]: Exclude (radio-chip, not checked)
- Group: How important is stp88c02 in this model?
  - Option [3]: Standard (critical) (radio-chip, not checked)
  - Option [4]: Limited (degraded only) (radio-chip, checked)
  - Option [5]: Exclude (radio-chip, not checked)
- Group: Availability target for Ingest device telemetry
  - Option [6]: 99.99% (radio-chip, not checked)
  - Option [7]: 99.95% (radio-chip, not checked)
  - Option [8]: 99.9% (radio-chip, checked)
  - Option [9]: 99.5% (radio-chip, not checked)
  - Option [10]: 99.0% (radio-chip, not checked)
- Group: Freshness target for Ingest device telemetry
  - Option [11]: < 60 s (radio-chip, checked)
  - Option [12]: < 5 min (radio-chip, not checked)
  - Option [13]: < 10 min (radio-chip, not checked)
  - Option [14]: < 15 min (radio-chip, not checked)
  - Option [15]: < 1 h (radio-chip, not checked)
- Group: Availability target for Serve analytics or status requests
  - Option [16]: 99.99% (radio-chip, not checked)
  - Option [17]: 99.95% (radio-chip, not checked)
  - Option [18]: 99.9% (radio-chip, checked)
  - Option [19]: 99.5% (radio-chip, not checked)
  - Option [20]: 99.0% (radio-chip, not checked)
- Group: Latency target for Serve analytics or status requests
  - Option [21]: < 250 ms (radio-chip, not checked)
  - Option [22]: < 500 ms (radio-chip, not checked)
  - Option [23]: < 800 ms (radio-chip, not checked)
  - Option [24]: < 2 s (radio-chip, checked)
  - Option [25]: < 3 s (radio-chip, not checked)
  - Option [26]: < 5 s (radio-chip, not checked)

#### Product Owner answer

- [click] Tab: Model
- [click] How important is ca-p88-02 in this model?: Standard (critical)
- [click] How important is stp88c02 in this model?: Limited (degraded only)
- [click] Availability target for Ingest device telemetry: 99.9%
- [click] Freshness target for Ingest device telemetry: < 60 s
- [click] Availability target for Serve analytics or status requests: 99.9%
- [click] Latency target for Serve analytics or status requests: < 2 s
- [click] Button: Apply and build plan

#### Agent reply

I saved your scope and objective choices. The plan stage is now active. The model keeps ca-p88-02 as Standard and stp88c02 as Limited. The ingest flow stays at 99.9% and less than 60 s. The request flow stays at 99.9% and less than 2 s. Review the graph and the plan files next. Then move to review when you are ready.

### Turn 4
- Revision: `rev 4`

#### Questions

- Which result matters most for this workload?answered
- How does ca-p88-02 affect this workload? Observed requests are 3184 in 5 minutes and restart count is 6.answered
- How does vm-p88-09 affect this workload? Observed CPU is 17 percent and availability is 1.answered
- How does stp88c02 affect this workload? This storage account has no live metric reading in the current inventory.answered
- Which flow split fits this workload best?answered

#### Choices

- Group: How important is ca-p88-02 in this model?
  - Option [0]: Standard (critical) (radio-chip, checked)
  - Option [1]: Limited (degraded only) (radio-chip, not checked)
  - Option [2]: Exclude (radio-chip, not checked)
- Group: How important is stp88c02 in this model?
  - Option [3]: Standard (critical) (radio-chip, not checked)
  - Option [4]: Limited (degraded only) (radio-chip, checked)
  - Option [5]: Exclude (radio-chip, not checked)
- Group: Availability target for Ingest device telemetry
  - Option [6]: 99.99% (radio-chip, not checked)
  - Option [7]: 99.95% (radio-chip, not checked)
  - Option [8]: 99.9% (radio-chip, checked)
  - Option [9]: 99.5% (radio-chip, not checked)
  - Option [10]: 99.0% (radio-chip, not checked)
- Group: Freshness target for Ingest device telemetry
  - Option [11]: < 60 s (radio-chip, checked)
  - Option [12]: < 5 min (radio-chip, not checked)
  - Option [13]: < 10 min (radio-chip, not checked)
  - Option [14]: < 15 min (radio-chip, not checked)
  - Option [15]: < 1 h (radio-chip, not checked)
- Group: Availability target for Serve analytics or status requests
  - Option [16]: 99.99% (radio-chip, not checked)
  - Option [17]: 99.95% (radio-chip, not checked)
  - Option [18]: 99.9% (radio-chip, checked)
  - Option [19]: 99.5% (radio-chip, not checked)
  - Option [20]: 99.0% (radio-chip, not checked)
- Group: Latency target for Serve analytics or status requests
  - Option [21]: < 250 ms (radio-chip, not checked)
  - Option [22]: < 500 ms (radio-chip, not checked)
  - Option [23]: < 800 ms (radio-chip, not checked)
  - Option [24]: < 2 s (radio-chip, checked)
  - Option [25]: < 3 s (radio-chip, not checked)
  - Option [26]: < 5 s (radio-chip, not checked)

#### Product Owner answer

- [click] Button: Move to review

#### Agent reply

I moved the model to review. The plan has no open gap now. Readiness is 100 of 100. The graph shows three flows and their verified signals. I also kept the refine action ready if you want to change scope or objectives.

### Turn 5
- Revision: `rev 5`

#### Questions

- Which result matters most for this workload?answered
- How does ca-p88-02 affect this workload? Observed requests are 3184 in 5 minutes and restart count is 6.answered
- How does vm-p88-09 affect this workload? Observed CPU is 17 percent and availability is 1.answered
- How does stp88c02 affect this workload? This storage account has no live metric reading in the current inventory.answered
- Which flow split fits this workload best?answered

#### Choices

- The record has no rich choice.

#### Product Owner answer

- [chat] Refine the reviewed model to the final role and objective contract. Use these exact semantic components: iothub-p88-01 is OPC UA edge gateway ingress; evh-p88-01 is the raw sensor event stream; func-p88-w4 is the real-time threshold and alert worker; adxp88k01 is the time-series anomaly engine; ca-p88-02 is the operator HMI and machine-status dashboard; cosmos-p88-t1 stores asset metadata and maintenance-ticket state; kv-p88-01 is a Standard device-certificate and secret dependency. Keep stp88c02 Limited, vm-p88-09 and nic-p88-09 excluded, and appi-p88-01 observability-only rather than a health entity. Keep ingestion at 99.9% and set anomaly alerts and processing freshness below 60 seconds. Preserve three logical flows, split broad components into these roles, and stay in review.

#### Agent reply

I applied your final role contract and kept three flows in review. iothub-p88-01 is now OPC UA edge gateway ingress. evh-p88-01 is the raw sensor event stream. func-p88-w4 is the real-time threshold and alert worker. adxp88k01 is the time-series anomaly engine. ca-p88-02 is the operator HMI and machine-status dashboard. cosmos-p88-t1 now holds asset metadata and maintenance-ticket state. kv-p88-01 is now a Standard secret dependency. stp88c02 stays Limited. vm-p88-09 and nic-p88-09 stay excluded. appi-p88-01 stays observability only. Ingestion stays at 99.9%. Alert and freshness work stays below 60 s. Readiness dropped because the scope changed after review. Check the diff and graph now.

## Final artifacts

- [Screenshot](../screenshots/03-manufacturing.png)
- [Plan preview](../models/03-manufacturing/plan.md)
- [Model specification preview](../models/03-manufacturing/modelspec.md)
