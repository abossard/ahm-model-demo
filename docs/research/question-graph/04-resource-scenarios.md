# Resource combinations as health-model hypotheses

Research date: 30 November 2026. Public Microsoft Learn pages only. No subscription, Resource Graph, Application Insights, or deployed health model was queried. A resource type, private endpoint, origin, backend, connection string, or co-location is not evidence that user or system traffic uses that path.

This note is for a question graph that must infer useful health-model scenarios when resource names are weak. Each scenario below is a hypothesis. The graph should emit it as a candidate, then ask the questions that would confirm or drop it. It should not create a user flow because two resource types share a resource group.

## How to read this note

| Label | Meaning |
| --- | --- |
| Fact | Stated by a first-party page that was read, or by a direct excerpt of that page retrieved on this date. The source and page date are cited. |
| Inference | A health-model reading of those facts. Not stated by Microsoft as a health-model rule. |
| Recommendation | What the question graph should do with the inference. |
| Unknown | Not established by the pages read here. Do not fill the gap from the resource combination. |

Page dates are the `ms.date` or Learn `last_updated_date` values seen on 30 November 2026. An older architecture page can still describe a valid combination, but it does not establish current product limits.

## What a combination can and cannot prove

**Fact.** A private endpoint is a network interface with a private IP that connects a virtual network to a Private Link resource. Enabling it brings the service into the virtual network. It does not record that any application called the service. [Private endpoint overview](https://learn.microsoft.com/en-us/azure/private-link/private-endpoint-overview), page date 11 August 2026.

**Fact.** Application map nodes and connectors come from recorded telemetry. Connectors show HTTP calls from source components to target components. Azure SQL and Event Hubs can appear as observed external dependencies, which the page distinguishes from components the team owns. [Application map](https://learn.microsoft.com/en-us/azure/azure-monitor/app/app-map), page date 6 March 2026.

**Fact.** Azure Monitor health-model discovery has three kinds: Application Insights topology, Resource Graph query, and service group. Resource Graph discovery selects resources by type, group, subscription, location, tags, and other properties. Application Insights topology discovery creates entities and relationships from the dependencies in that topology. Recommended signals can be added for a discovered resource type. Discovery does not invent business rollup nodes. [Discovery rules](https://learn.microsoft.com/en-us/azure/azure-monitor/health-models/discoveries), page date 15 July 2026, updated 9 November 2026. The health-models FAQ, retrieved as a Learn excerpt on this date, says discoveries are deterministic rather than AI-driven, run every five minutes, and that a health model does not connect to resources directly: it queries metrics and logs those resources report through Azure resource metrics, Log Analytics, or Azure Monitor managed service for Prometheus. Business-level nodes are hand-authored. [Health models FAQ](https://learn.microsoft.com/en-us/azure/azure-monitor/health-models/health-models-faq), excerpt last updated 11 November 2026.

**Fact.** Health modeling uses business context to turn monitoring data into health states. A health entity is a logical unit, a combination of entities, or the whole system. It is not defined as "one Azure resource." [Health modeling for workloads](https://learn.microsoft.com/en-us/azure/well-architected/design-guides/health-modeling), page date 9 November 2026.

**Inference.** Evidence forms a ladder. Only the top rung is traffic.

| Rung | Examples | What it supports |
| --- | --- | --- |
| Observed calls in a stated window | Application Insights dependencies; Front Door access logs with a user result rather than `Edge Health Probe`; incoming and outgoing queue messages; Batch task completion | A path was used by something that emitted telemetry. It still might be a probe, a job, or a flow the user does not care about. |
| Enabled intended route | Front Door route whose origin is enabled and not the lower-priority standby; Traffic Manager endpoint enabled and Online; API operation whose backend is not mocked | The platform is configured to send some class of traffic there. It does not prove current users use it. |
| Possible network path | Private endpoint, VNet integration, firewall allow, managed identity role | A call could succeed. It does not prove a call exists. |
| Coincidence | Same resource group, similar name, ARM `dependsOn`, a connection string in app settings | A candidate question. Not a flow. |

**Recommendation.** When names are weak, match resource types to a scenario in this note, attach the hypothesis at low confidence, and ask the disconfirming question before drawing a health entity. Do not promote a Resource Graph relationship, a private endpoint, or a configured origin to a user flow.

**Unknown.** This pass did not inventory the supported-metrics catalog. Platform metrics exist per resource type and should be looked up before a signal is chosen: [supported metrics index](https://learn.microsoft.com/en-us/azure/azure-monitor/reference/supported-metrics/metrics-index). Metric names are not inferred here.

## 1. Edge, application compute, database, and cache

### Combination that triggers the hypothesis

Azure Front Door or Traffic Manager, plus App Service or Container Apps, plus a database (Azure SQL Database or Cosmos DB in the pages read here), optionally plus Azure Managed Redis or another cache. Application Gateway is the regional ingress in the baseline single-region web architecture, not a substitute fact for Front Door.

### Likely outcome

**Inference.** The useful health outcome is one synchronous user or caller flow: a request enters at the edge, is served by an application replica, and reads or writes a system of record. A cache, when it is actually a cache, is a latency and freshness dependency, not the source of truth. The health model should separate "the edge can route," "the application answers," and "the authoritative store is usable." It should not collapse those into one resource-health rollup just because the resources sit together.

### Facts the combination rests on

**Fact.** App Service deploys a web app into a single region. Zone redundancy raises availability inside that region. A regional outage can still make the app unavailable, which is why a multiple-region architecture deploys independent instances. [Multiple-region App Service architectures](https://learn.microsoft.com/en-us/azure/architecture/web-apps/guides/multi-region-app-service/multi-region-app-service), page date 9 July 2026.

**Fact.** In the documented active-active and active-passive web architectures, public traffic is intended to enter through Azure Front Door, and direct public traffic to App Service is blocked. During normal active-passive operation, traffic does not flow to the secondary region. [Same guide](https://learn.microsoft.com/en-us/azure/architecture/web-apps/guides/multi-region-app-service/multi-region-app-service).

**Fact.** Azure Front Door is a global HTTP(S) application delivery network: global load balancing, SSL offload, path-based routing, fast failover, and caching. Traffic Manager is a global DNS load balancer. It load-balances only at the domain level and cannot fail over as quickly as Front Door because of DNS caching and clients that ignore TTL. Application Gateway is a regional proxy that moves traffic from public space to web servers in a private network in one region. API Management can optionally load-balance HTTP APIs, but it is not a general-purpose load balancer. [Load-balancing options](https://learn.microsoft.com/en-us/azure/architecture/guide/technology-choices/load-balancing-overview), page date 12 November 2025.

**Fact.** Traffic Manager is not a proxy or a gateway. Clients connect to the selected endpoint directly. Traffic Manager does not see the traffic between the client and the service. An endpoint is any Internet-facing service inside or outside Azure. [How Traffic Manager works](https://learn.microsoft.com/en-us/azure/traffic-manager/traffic-manager-how-it-works), page date 1 June 2026.

**Fact.** Front Door sends its own health probes to configured origins. A 200 OK is healthy; any other status, or no valid HTTP response, is a probe failure. Probes use the `User-Agent` value `Edge Health Probe`. Each edge location probes, so probe volume can be high, and Front Door reduces probe frequency at edges that receive no real user traffic. [Front Door health probes](https://learn.microsoft.com/en-us/azure/frontdoor/health-probes), page date 5 November 2026.

**Fact.** Front Door caching reduces traffic sent to the origin. If no cached response is available, the request is forwarded to the origin. A Learn excerpt of the caching article also distinguishes `TCP_HIT` (served from cache) from `TCP_MISS` (fetched from the origin). [Front Door caching](https://learn.microsoft.com/en-us/azure/frontdoor/front-door-caching), excerpt last updated 15 July 2026. The full caching article was not re-read in this pass; the origin-forwarding sentence and cache-hit distinction are from that excerpt.

**Fact.** The baseline zone-redundant web architecture, as described in the Architecture Center excerpt retrieved this date, uses Application Gateway with WAF, App Service through Private Link, and virtual-network integration to Azure SQL Database, Key Vault, and Storage. It says other services, including Cosmos DB and Azure Managed Redis, can be configured with private endpoints. That is a single-region pattern. [Baseline zone-redundant web app](https://learn.microsoft.com/en-us/azure/architecture/web-apps/app-service/architectures/baseline-zone-redundant), excerpt retrieved 30 November 2026. The full article was not re-read here.

**Fact.** In the write-through caching architecture, SQL Database remains the authoritative store and Azure Managed Redis stores derived values. On a cache miss, App Service reads SQL and then writes the cache. A Redis update can fail after the SQL commit; a repair function later updates Redis from a durable outbox. The page says to use this pattern only for read-heavy paths that need fresh values after application-controlled writes. [Write-through caching](https://learn.microsoft.com/en-us/azure/architecture/databases/architecture/write-through-caching-azure-sql-managed-redis), page date 30 June 2026.

**Fact.** Container Apps ingress can be external or internal. External exposure still depends on the environment's inbound IP and public-network setting. Internal ingress is reachable from inside the environment, and the ingress setting alone does not decide Internet access. [Container Apps ingress](https://learn.microsoft.com/en-us/azure/container-apps/ingress-overview), page date 9 October 2026.

**Fact.** Container Apps scale rules include HTTP, TCP, and custom scalers. The default minimum replica count per revision is 0. The page says there is no usage charge when the app scales to zero, and that a minimum of 1 or higher is how to keep an instance always running. [Scale Container Apps](https://learn.microsoft.com/en-us/azure/container-apps/scale-app), page date 19 May 2026.

**Fact.** Deployment slots are live apps with their own host names. By default, client requests to the production URL go to the production slot. Traffic % defaults to 0 for a new slot. A configured percentage of production traffic can be sent to a nonproduction slot. [Deployment slots](https://learn.microsoft.com/en-us/azure/app-service/deploy-staging-slots), page date 28 November 2025; the traffic-percentage sentences are from the Learn excerpt of that page retrieved this date.

### Required questions

Ask these before naming a flow. A "no" or "unknown" keeps the scenario a hypothesis.

1. Which hostname do users or callers actually use, and does DNS point at Front Door, Traffic Manager, Application Gateway, the app's own hostname, or something else?
2. Is the app an enabled origin or endpoint of that edge resource, or only deployed beside it? Is the route or endpoint enabled?
3. Is there more than one origin or endpoint? What are the priorities, weights, and routing method? Which ones receive traffic during normal operation?
4. Is caching enabled on the Front Door route? If yes, which paths are cacheable, and is origin silence acceptable?
5. Is the compute resource the production slot or revision, a staging slot, or a revision with no traffic weight?
6. For Container Apps, is ingress external, internal, or absent? Can Front Door reach it, or is it only a worker?
7. Which database is authoritative for this flow? Is the private endpoint or connection string for this app, or for another app in the group?
8. Is Redis a derived cache, session state, a queue-like buffer, or a system of record? What should happen on a cache miss or cache outage: read the database, refuse the request, or lose sessions only?
9. Is Key Vault or Storage on the request path, or only on the startup and deployment path?
10. Are zero replicas or zero requests a healthy idle state?

### Capabilities

**Fact.** Front Door can tell origin health from its own probes, separately from whether a user request was served from cache. [Health probes](https://learn.microsoft.com/en-us/azure/frontdoor/health-probes), [caching excerpt](https://learn.microsoft.com/en-us/azure/frontdoor/front-door-caching).

**Fact.** Traffic Manager can tell whether its probe marked an endpoint Online, Degraded, Disabled, Stopped, or not monitored. That status is not the application's view of user calls, because Traffic Manager does not see those calls. [Endpoint monitoring](https://learn.microsoft.com/en-us/azure/traffic-manager/traffic-manager-monitoring), page date 29 December 2025.

**Inference.** Without new instrumentation, a health model can attach platform signals to the edge resource, the app, the database, and the cache, and can use Application Insights request and dependency telemetry if the app already emits it. That is enough to detect "the process is up" and, when telemetry exists, "this operation is failing." It is not enough to know which URL is the user flow.

**Recommendation.** Put user-visible failure and latency on a logical flow or component, filtered to the operation the user named. Put platform signals on the resource entities. Do not copy a child's signal onto the parent. Treat a quiet origin as Unknown, not Healthy, until caching and probe traffic are accounted for.

### Failure paths

These are candidate walks, not observations from a live system.

1. **Edge removes one origin, the app is still up.** Front Door or Traffic Manager probes fail, so new traffic is sent to another origin or endpoint. The secondary app may be scaled down. The multi-region guide says active-passive RTO depends in part on scale-out, and a lower tier may lack the features needed to recover. [Multi-region guide](https://learn.microsoft.com/en-us/azure/architecture/web-apps/guides/multi-region-app-service/multi-region-app-service).
2. **Every origin looks unhealthy, and traffic is still sent.** If every Front Door origin in the group fails probes, Front Door routes round-robin across all of them. [Health probes](https://learn.microsoft.com/en-us/azure/frontdoor/health-probes). If every Traffic Manager endpoint is degraded, all of them are returned in the DNS response. [Endpoint monitoring](https://learn.microsoft.com/en-us/azure/traffic-manager/traffic-manager-monitoring).
3. **Users are served, the origin looks idle.** Cache hits are not forwarded to the origin. Probe requests still arrive and use `Edge Health Probe`. Origin errors and origin request counts are the wrong sole signal for user health when caching is on. [Caching excerpt](https://learn.microsoft.com/en-us/azure/frontdoor/front-door-caching), [health probes](https://learn.microsoft.com/en-us/azure/frontdoor/health-probes).
4. **The app answers, the system of record does not.** The write-through article shows reads falling back to SQL on a cache miss, and writes committing to SQL before Redis. A cache outage and a SQL outage are different user outcomes. [Write-through caching](https://learn.microsoft.com/en-us/azure/architecture/databases/architecture/write-through-caching-azure-sql-managed-redis).
5. **The database is up, sessions or freshness are not.** If Redis holds session or derived data, users can be signed out or see stale values while SQL is healthy. The pages read here do not say that every Redis resource is a cache. This path is an inference that must be confirmed by question 8.
6. **The staging slot or an idle revision is unhealthy, production is not.** Slots are live apps, and a new slot has no production traffic by default. A Container App at zero replicas can be the configured idle state. [Slots](https://learn.microsoft.com/en-us/azure/app-service/deploy-staging-slots), [scale](https://learn.microsoft.com/en-us/azure/container-apps/scale-app).
7. **DNS still sends clients to a failed Traffic Manager endpoint.** The load-balancing guide says DNS caching and ignored TTLs delay Traffic Manager failover compared with Front Door. [Load-balancing options](https://learn.microsoft.com/en-us/azure/architecture/guide/technology-choices/load-balancing-overview).

### Disconfirming evidence

Drop or narrow the hypothesis if any of these hold:

- The Front Door origin or Traffic Manager endpoint is disabled, and the app has its own public hostname that users use. A disabled Traffic Manager endpoint is not monitored and is not included in DNS responses; the underlying service can still be healthy. [Endpoint monitoring](https://learn.microsoft.com/en-us/azure/traffic-manager/traffic-manager-monitoring).
- The edge resource's endpoint target is a different host, an external endpoint, or a nested profile. Traffic Manager endpoints are not implied by a nearby App Service. [How Traffic Manager works](https://learn.microsoft.com/en-us/azure/traffic-manager/traffic-manager-how-it-works).
- Application Insights dependencies for the production role show no calls to that database or cache in a representative window, and the team confirms the SDK would have recorded them. Absence is weaker than presence: the app map page treats SQL as an observed dependency only when telemetry exists. [Application map](https://learn.microsoft.com/en-us/azure/azure-monitor/app/app-map).
- The database private endpoint is approved for a different app, or the connection string is unused.
- Redis is unused, or it is the system of record for a flow that does not read SQL.
- The only traffic on the origin is `Edge Health Probe`, or the route is not associated with the origin group.
- The Container App has no ingress and scales on a queue. That is scenario 3 or 5, not a web flow.
- The "app" is a deployment slot with traffic percentage 0, and users do not use the slot hostname.

## 2. Multi-region failover

### Combination that triggers the hypothesis

Two or more regional copies of an app, Functions app, or Container App, plus Front Door or Traffic Manager, plus a data service with a second region (SQL failover group, Cosmos DB read or write region, geo-redundant storage). A single App Service with zone redundancy is not this scenario.

### Likely outcome

**Inference.** The health outcome users care about is whether the flow still completes after a region is lost, not whether every regional replica is healthy. Active-active means both regions should serve. Active-passive means the passive region should be ready and idle, so its lack of user traffic is healthy. Passive-cold means the second region may not have a running app at all. Data failover is a second, often slower and lossy, decision. The edge can move before the database does, or the reverse.

### Facts the combination rests on

**Fact.** The Architecture Center compares three App Service approaches. Active-active can serve multi-region user traffic, with RTO and RPO described as real-time or seconds. Active-passive does not serve multi-region user traffic in normal operation; RTO and RPO are described as minutes. Passive-cold can take hours and requires creation of new App Service resources during downtime. The page says these are common designs, not the only ones, and that dependent services such as SQL Database, Storage, Key Vault, and message queues need their own disaster-recovery design. [Multi-region guide](https://learn.microsoft.com/en-us/azure/architecture/web-apps/guides/multi-region-app-service/multi-region-app-service), page date 9 July 2026.

**Fact.** Equal Front Door origin priority of 1 is the documented way to spread traffic by latency across active regions. Priority 1 for the primary and priority 2 for the secondary is the documented active-passive setting: traffic goes to the primary while it is available. Health probes detect a faulty origin and, on recovery, restore normal routing. In active-passive, failback sends traffic back to the primary automatically at the Front Door layer. [Same guide](https://learn.microsoft.com/en-us/azure/architecture/web-apps/guides/multi-region-app-service/multi-region-app-service).

**Fact.** Default Front Door probes run every 30 seconds, and RTO for geo-failover depends on how quickly probes detect the failed region. The guide also points at Traffic Manager as another load-balancing option, with the comparison in the load-balancing article. [Multi-region guide](https://learn.microsoft.com/en-us/azure/architecture/web-apps/guides/multi-region-app-service/multi-region-app-service), [load-balancing options](https://learn.microsoft.com/en-us/azure/architecture/guide/technology-choices/load-balancing-overview).

**Fact.** SQL failover groups replicate some or all databases on a logical server to a server in another region. The read-write and read-only listener endpoints stay the same across geo-failover, and DNS is updated to the new region. The secondary cannot be in the same region as the primary. Read-only workloads can use the read-only listener. The page says regional database redundancy is only part of recovering an application: web front ends, storage, and DNS have to be recoverable too. [Failover groups](https://learn.microsoft.com/en-us/azure/azure-sql/database/failover-group-sql-db?view=azuresql), page date 29 January 2026.

**Fact.** Failover groups have two policies. Customer managed (`manual` in CLI and REST) is recommended: the customer fails over a group when they decide. Microsoft managed (`automatic`) is initiated by Microsoft for all affected failover groups in a region during a widespread outage, not for one group. The page says to use Microsoft managed only when the application tolerates an RTO of at least one hour, and that it might run only in extreme circumstances. The policy table marks potential data loss as yes for both. [Same article](https://learn.microsoft.com/en-us/azure/azure-sql/database/failover-group-sql-db?view=azuresql).

**Fact.** A Learn excerpt of that same article distinguishes a failover that fully synchronizes while the primary is accessible, described there as guaranteeing no data loss, from a forced failover used when the primary is not accessible. Those sentences were not in the portion re-read in full. Treat "failover group exists" as neither "automatic" nor "lossless." [Same article](https://learn.microsoft.com/en-us/azure/azure-sql/database/failover-group-sql-db?view=azuresql), excerpt retrieved 30 November 2026.

**Fact.** For Cosmos DB single-region-write accounts with at least one read region, per-partition automatic failover can fail over an affected partition instead of the whole account. Multi-region-write accounts replicate from the region where the write occurred. The consistency article says replication lag can occur in both topologies, and that multi-region-write accounts cannot use strong consistency. [Per-partition automatic failover](https://learn.microsoft.com/en-us/azure/cosmos-db/how-to-configure-per-partition-automatic-failover), excerpt last updated 2 June 2026. [Consistency levels](https://learn.microsoft.com/en-us/azure/cosmos-db/consistency-levels), excerpt last updated 27 April 2026. The full Cosmos high-availability guide was not re-read; do not import RPO or RTO numbers from it.

**Fact.** Storage geo-replication used for App Service backup or a mounted share is asynchronous. The multi-region guide says to monitor Last Sync Time and to include replication lag and storage-account failover in the recovery design. [Multi-region guide](https://learn.microsoft.com/en-us/azure/architecture/web-apps/guides/multi-region-app-service/multi-region-app-service).

### Required questions

1. Is the second region active-active, active-passive, or cold? Who decided that, and is the edge priority or routing method consistent with the answer?
2. During normal operation, should the secondary app show user traffic? If not, zero user requests there is healthy.
3. Does the application connect to the failover-group listener, or to a regional server name that will not follow a failover?
4. Who is allowed to fail over the data store, and is that automatic for this workload or only for a regional Azure SQL event?
5. What data loss is acceptable if failover is forced? Is the read-only listener used for reads that must not see stale secondary data?
6. For Cosmos DB, is there one write region or several, and is per-partition automatic failover enabled?
7. Are workers, queues, and caches regional? A failed-over web app can still point at a queue or cache in the failed region.
8. Is failback automatic at the edge only? Who fails the database back, and in what order?
9. Is the secondary plan large enough to take the full load, or does RTO include scale-up and scale-out?

### Capabilities

**Fact.** Front Door origin health and Traffic Manager endpoint monitor status can show which region the edge currently considers eligible. They do not show whether the database role has moved. [Health probes](https://learn.microsoft.com/en-us/azure/frontdoor/health-probes), [endpoint monitoring](https://learn.microsoft.com/en-us/azure/traffic-manager/traffic-manager-monitoring).

**Fact.** SQL failover groups expose a stable listener and a separate read-only listener. Those DNS names are the data-plane fact to ask about. The existence of two SQL servers is not. [Failover groups](https://learn.microsoft.com/en-us/azure/azure-sql/database/failover-group-sql-db?view=azuresql).

**Inference.** A useful model has one flow entity that stays healthy when exactly one healthy region can serve, and separate resource entities per region so an operator can see which side failed. Active-passive capacity is a readiness signal, not a user-traffic signal.

**Recommendation.** Do not alert because the passive region has no requests. Do alert if the edge has nowhere healthy to send traffic, or if the active region's data dependency is unreachable. Ask before assuming the secondary is warm.

### Failure paths

1. **Region loss, edge moves, database does not.** Front Door sends users to the secondary app. If that app uses the regional primary SQL name, writes fail even though a failover group exists. This is the gap the failover-group article names: application recovery is not database redundancy. [Failover groups](https://learn.microsoft.com/en-us/azure/azure-sql/database/failover-group-sql-db?view=azuresql), [multi-region guide](https://learn.microsoft.com/en-us/azure/architecture/web-apps/guides/multi-region-app-service/multi-region-app-service).
2. **Database fails over, edge does not.** Possible when SQL is Microsoft-managed or customer-forced, while Front Door still prefers a priority-1 origin that is probe-healthy but cannot reach the new primary. The pages do not say these control planes are coupled. **Inference.**
3. **Forced failover loses committed data.** The policy table says data loss is possible. A health model that only checks "the listener answers" can be Healthy after a lossy failover. [Failover groups](https://learn.microsoft.com/en-us/azure/azure-sql/database/failover-group-sql-db?view=azuresql).
4. **Passive region is selected and cannot carry the load.** The guide's less-preferred designs use a smaller SKU or a different tier. Autoscaling may be unavailable below Standard. RTO includes scale time. [Multi-region guide](https://learn.microsoft.com/en-us/azure/architecture/web-apps/guides/multi-region-app-service/multi-region-app-service).
5. **All origins unhealthy.** Front Door still distributes traffic. Users see failures while the edge resource itself is up. [Health probes](https://learn.microsoft.com/en-us/azure/frontdoor/health-probes).
6. **Storage or file-system state lags.** Asynchronous GRS or GZRS means the secondary app can start against an older share. [Multi-region guide](https://learn.microsoft.com/en-us/azure/architecture/web-apps/guides/multi-region-app-service/multi-region-app-service).
7. **Cosmos readers in another region are stale, or a single write region is impaired.** Replication lag is documented. Partition failover is not the same as an account-wide write-region move, and it applies to the single-write topology described in the excerpt. [Consistency levels](https://learn.microsoft.com/en-us/azure/cosmos-db/consistency-levels), [PPAF](https://learn.microsoft.com/en-us/azure/cosmos-db/how-to-configure-per-partition-automatic-failover).
8. **Passive-cold is mistaken for a failed active-passive pair.** No second App Service is expected until someone deploys it. [Multi-region guide](https://learn.microsoft.com/en-us/azure/architecture/web-apps/guides/multi-region-app-service/multi-region-app-service).

### Disconfirming evidence

- Both apps are in the same region. That can be zone redundancy or slots, not geo-failover. [Multi-region guide](https://learn.microsoft.com/en-us/azure/architecture/web-apps/guides/multi-region-app-service/multi-region-app-service).
- The second Front Door origin is disabled, priority is unused because the route points at a one-origin group, or the secondary hostname is only a deployment target.
- Two SQL servers exist, but no failover group or active geo-replication relationship ties the databases used by this app.
- The app's connection string uses the regional server, and the team says failover is not in the design.
- Cosmos DB has one region. Extra regions on a different account do not count.
- Traffic Manager profile is disabled, or its endpoints are external and unrelated. A disabled profile returns NXDOMAIN and does not monitor endpoints. [Endpoint monitoring](https://learn.microsoft.com/en-us/azure/traffic-manager/traffic-manager-monitoring).
- The secondary "region" is a paired-region storage replica only. RA-GRS read access is not a running application stamp. [Multi-region guide](https://learn.microsoft.com/en-us/azure/architecture/web-apps/guides/multi-region-app-service/multi-region-app-service).

## 3. APIs and queues

### Combination that triggers the hypothesis

API Management, App Service, Functions, or Container Apps, together with Service Bus, Queue Storage, or Event Grid. Event Hubs beside an API is a weaker match for this scenario than for ingestion; the messaging comparison puts Event Hubs in streaming, not enterprise work queues.

### Likely outcome

**Inference.** The useful split is an intake flow and a completion flow. Intake can be healthy when it accepts the request and enqueues work. Completion is healthy only when a consumer processes that work and, if the caller was promised a result, the result is visible. A queue between them is a buffer, so a deep queue can be either protection or a growing outage. The resource combination does not say which API operation enqueues, or whether a queue is a side path, a notification bus, or unused.

### Facts the combination rests on

**Fact.** The queue-based load leveling pattern places a queue between a task and a service so the service can drain work at its own pace. The documented Azure example is App Service instances posting to Service Bus, with Functions reading the queue and writing to a data store. Container Apps is a documented variation, as is Queue Storage as the event source. The caller is not given a synchronous result by the queue itself. If a reply is required, the page says to add a response mechanism. [Queue-based load leveling](https://learn.microsoft.com/en-us/azure/architecture/patterns/queue-based-load-leveling), page date 9 June 2026.

**Fact.** That pattern depends on a durable broker. At-least-once delivery means consumers must be idempotent. If the producer is faster than the consumer, the queue grows and latency grows. The page says to monitor queue depth and to route poison messages to a dead-letter queue rather than retry them forever. Autoscaling consumers without a bound can move the overload onto the database. [Same article](https://learn.microsoft.com/en-us/azure/architecture/patterns/queue-based-load-leveling).

**Fact.** A Learn excerpt of the competing-consumers article says Service Bus can dead-letter after `MaxDeliveryCount`, Functions receives messages in PeekLock, and a reply queue is optional and must be correlated by the application. [Competing consumers](https://learn.microsoft.com/en-us/azure/architecture/patterns/competing-consumers), excerpt last updated 3 April 2026. The full article was not re-read.

**Fact.** Event Grid, Event Hubs, and Service Bus are different contracts. Event Grid routes discrete events and has no expectation that a particular subscriber completes a business transaction. Event Hubs is a retained stream for telemetry and analytics, with capture and replay, and the comparison table says it does not dead-letter. Service Bus carries messages under a publisher-consumer contract, with sessions, transactions, duplicate detection, and dead-lettering. [Compare messaging services](https://learn.microsoft.com/en-us/azure/service-bus-messaging/compare-messaging-services), page date 12 June 2026.

**Fact.** API Management is a platform for publishing and governing HTTP APIs. The load-balancing guide says it can optionally balance a backend pool by round-robin, weight, or priority, and that this is not its primary purpose. [API Management concepts](https://learn.microsoft.com/en-us/azure/api-management/api-management-key-concepts), page date 13 October 2025. [Load-balancing options](https://learn.microsoft.com/en-us/azure/architecture/guide/technology-choices/load-balancing-overview).

**Fact.** A continuously running Container Apps workload is an app. A job starts, runs for a finite duration, and stops. Apps include HTTP APIs and background processors. Jobs include batch and scheduled work. Both can share an environment. [Container Apps jobs](https://learn.microsoft.com/en-us/azure/container-apps/jobs), page date 16 September 2026. A Learn excerpt of that article's scenario table classifies a continuously running Service Bus processor as an app with a custom scale rule, and an event-driven job as a finite execution. That row was not in the portion re-read in full.

**Fact.** Container Apps custom scale rules can scale on Service Bus, Event Hubs, and other KEDA sources. Minimum replicas default to 0. [Scale Container Apps](https://learn.microsoft.com/en-us/azure/container-apps/scale-app).

### Required questions

1. Which operation must finish before the caller is done: the HTTP response, the enqueue, or the downstream write?
2. Which API or app is the producer, and which resource is the consumer? A queue in the same group may belong to another system.
3. Is the broker Service Bus, Queue Storage, Event Grid, or Event Hubs? The health signal is not the same. Event Hubs has no dead-letter queue in the comparison table.
4. Is there a reply queue, status resource, or callback, or is success "the message was accepted"?
5. What queue age or depth is too old for this flow? A deep queue can be the pattern working.
6. Are consumers allowed to scale without a limit, and what database do they write to?
7. Is the consumer a continuously running app, a Functions trigger, or a finite job? Zero replicas may be healthy.
8. Does API Management mock, cache, or rate-limit this operation so the backend is not called?
9. Is the dead-letter queue monitored, and is a dead-lettered message a failed business operation or an expected reject?

### Capabilities

**Fact.** The load-leveling article tells operators to monitor queue depth and dead-letter depth. Those are flow signals. Namespace CPU is not a substitute. [Queue-based load leveling](https://learn.microsoft.com/en-us/azure/architecture/patterns/queue-based-load-leveling).

**Inference.** API Management request metrics, if the operation is identified, can show intake failure and latency. They cannot show that a consumer finished the work. Application Insights dependencies can show an enqueue call when the producer is instrumented. They do not show the consumer unless the consumer is also instrumented.

**Recommendation.** Model intake and processing as separate components under the same user flow when the user waits for the result. If the user only needs acceptance, keep processing as a limited-impact dependency and still show dead-letter and age so the failure is visible. Do not treat an Event Grid topic as a work queue without a question.

### Failure paths

1. **API returns success, the broker later loses or stalls the message.** The pattern's durability warning is the reason a 202 or 200 from the API is not completion. [Queue-based load leveling](https://learn.microsoft.com/en-us/azure/architecture/patterns/queue-based-load-leveling).
2. **Consumer is down, intake stays healthy.** The article says the application can keep posting while the service is unavailable. Queue age is the user-visible failure if a deadline exists. [Same article](https://learn.microsoft.com/en-us/azure/architecture/patterns/queue-based-load-leveling).
3. **Consumers scale out and take the database down.** The article says unbounded scale-out reintroduces contention. The health model should be able to show the data store failing because the worker tier is "healthy" and busy. [Same article](https://learn.microsoft.com/en-us/azure/architecture/patterns/queue-based-load-leveling).
4. **Poison messages.** Service Bus can move them to the dead-letter queue after the delivery threshold. A quiet active queue plus a growing dead-letter queue is a failed flow, not a healthy idle worker. [Competing consumers excerpt](https://learn.microsoft.com/en-us/azure/architecture/patterns/competing-consumers), [messaging comparison](https://learn.microsoft.com/en-us/azure/service-bus-messaging/compare-messaging-services).
5. **Duplicate processing.** At-least-once delivery can create duplicate records or repeated charges if the consumer is not idempotent. Platform "message completed" can hide that. [Queue-based load leveling](https://learn.microsoft.com/en-us/azure/architecture/patterns/queue-based-load-leveling).
6. **Event Grid or Event Hubs is used as if it were a transactional queue.** Subscribers can fail independently. Event Hubs does not dead-letter. A consumer group that is behind is lag, not a Service Bus dead-letter. [Messaging comparison](https://learn.microsoft.com/en-us/azure/service-bus-messaging/compare-messaging-services).
7. **Idle scale-to-zero is called an outage.** A queue-driven Container App with minimum replicas 0 is stopped until messages arrive. [Scale Container Apps](https://learn.microsoft.com/en-us/azure/container-apps/scale-app).

### Disconfirming evidence

- No producer dependency or send metric from the suspected API to that queue in a window where the API had traffic.
- The queue has no consumers, no subscription, and the team says it is leftover.
- API Management policy returns a mock or cached response and does not call the backend. The concepts page establishes the policy surface; it does not list every policy. Confirm in the API policy. [API Management concepts](https://learn.microsoft.com/en-us/azure/api-management/api-management-key-concepts).
- The messaging resource is Event Hubs and the work is retained for analytics. Prefer scenario 4.
- The consumer is a scheduled job that drains a folder, not a competing consumer of this queue. Prefer scenario 5.
- Names match (`orders-api`, `orders-queue`) but the queue namespace is in another subscription and has no role assignment or private endpoint used by this app. A name match is not a send.

## 4. Data ingestion

### Combination that triggers the hypothesis

Event Hubs or IoT Hub, Stream Analytics, Functions, or Databricks, plus a sink such as Blob, Data Lake, Cosmos DB, or SQL. Data Factory or Fabric pipelines plus storage and a database. Event Hubs Capture into storage is a cold path even when no processor is deployed.

### Likely outcome

**Inference.** The user-visible outcome is usually "new data is available and usable," not "the ingest resource is up." Capture, stream processing, and batch copy are different flows that can share one Event Hubs namespace. A healthy capture archive does not mean the hot query table is current. A healthy pipeline run does not mean a downstream report has picked up the rows.

### Facts the combination rests on

**Fact.** The Stream Analytics reference architecture ingests two streams through Event Hubs, processes them in a Stream Analytics job, and writes results to Cosmos DB. It says only the job results are saved to Cosmos DB in that design, and that Event Hubs Capture to Blob can keep the raw stream for later batch queries. [Stream processing with Stream Analytics](https://learn.microsoft.com/en-us/azure/architecture/reference-architectures/data/stream-processing-stream-analytics), page `ms.date` 28 July 2022, live page updated 13 June 2025. This is an older architecture page. Use it for the combination, not for current service limits.

**Fact.** Event Hubs Capture writes the stream to Blob Storage or Data Lake Storage on a time or size interval, without a separate processor. The page says the same stream can feed real-time and batch pipelines. [Event Hubs Capture](https://learn.microsoft.com/en-us/azure/event-hubs/event-hubs-capture-overview), page date 25 August 2026.

**Fact.** Event Hubs is the streaming and ingestion service in the messaging comparison. It retains a time-ordered series and supports capture and replay. It is not the transactional-message service. [Messaging comparison](https://learn.microsoft.com/en-us/azure/service-bus-messaging/compare-messaging-services).

**Fact.** Data Factory is a managed service for hybrid ETL, ELT, and data integration. The introduction says raw data is not, by itself, insight, and that Factory orchestrates the processes that refine it. The same page tells new workloads to start with Data Factory in Microsoft Fabric and says existing Factory workloads can move. [Data Factory introduction](https://learn.microsoft.com/en-us/azure/data-factory/introduction), page date 17 June 2026.

**Fact.** A Learn excerpt of the Databricks ETL architecture describes Event Hubs, IoT Hub, or Kafka as streaming inputs, Data Factory as scheduled or triggered copy and transform, and a Delta Lake as the shared store, with bronze raw data refined into later layers. [Ingest, ETL, and stream with Databricks](https://learn.microsoft.com/en-us/azure/architecture/solution-ideas/articles/ingest-etl-stream-with-adb), excerpt retrieved 30 November 2026. The full article was not re-read.

### Required questions

1. What does "ingested" mean for the consumer: captured to the lake, visible in the hot store, or visible in a curated table or report?
2. Is there one stream path, one batch path, or both on the same Event Hubs namespace?
3. Which consumer group or Stream Analytics job is the path that matters? Another team can read the same hub.
4. What lag is too old? Capture interval and stream watermark are different clocks.
5. Is the factory Azure Data Factory or Fabric Data Factory? A resource type from an older deployment does not answer that for new work.
6. Is IoT Hub a device-identity and command channel as well as a telemetry feed? This note did not re-read the IoT Hub product page, so do not infer device-management health from an Event Hubs-shaped metric.
7. Are there producers outside this subscription? An empty hub can mean the devices are silent, not that the hub is down.

### Capabilities

**Fact.** Capture is an Event Hubs feature with its own destination account. A missing Stream Analytics job does not mean capture is absent. [Event Hubs Capture](https://learn.microsoft.com/en-us/azure/event-hubs/event-hubs-capture-overview).

**Inference.** Useful signals are ingress rate versus the last accepted event time, consumer or job lag, failed pipeline runs, and sink write failures. Namespace availability alone stays green while consumers stall. Recommended resource signals can be attached by discovery, but they do not know the freshness promise. [Discoveries](https://learn.microsoft.com/en-us/azure/azure-monitor/health-models/discoveries).

**Recommendation.** Create a logical ingestion flow even when there is no request telemetry. Put platform signals on the hub, job, factory, and sink. Record the missing end-to-end freshness query as a gap rather than inventing a healthy state from resource uptime.

### Failure paths

1. **Hub accepts events, the job stops.** Cosmos DB or the warehouse stops advancing. Capture may still be writing raw files. The 2022 reference architecture and the 2026 Capture article agree that these are separable paths. [Stream processing](https://learn.microsoft.com/en-us/azure/architecture/reference-architectures/data/stream-processing-stream-analytics), [Capture](https://learn.microsoft.com/en-us/azure/event-hubs/event-hubs-capture-overview).
2. **Job is running, the sink throttles or rejects.** Stream Analytics can be "running" while output errors accumulate. This note did not re-read the output-error metrics. Treat sink errors as a required check, not as a metric name invented here.
3. **Capture falls behind or the destination is full.** Raw replay and late batch reprocessing fail even if a live consumer is healthy. **Inference** from Capture being an independent writer. [Capture](https://learn.microsoft.com/en-us/azure/event-hubs/event-hubs-capture-overview).
4. **A scheduled Factory pipeline fails or is late.** The next report window is empty or stale. Factory being reachable is not a successful activity run. [Data Factory introduction](https://learn.microsoft.com/en-us/azure/data-factory/introduction).
5. **Producers stop.** The pipeline resources look idle and healthy. Zero events is an upstream outage only if the freshness promise says events should arrive. **Unknown** without that promise.
6. **Schema or poison data.** Streaming services in the comparison do not offer Service Bus dead-lettering. Bad events can stall a query or land only in the raw archive. [Messaging comparison](https://learn.microsoft.com/en-us/azure/service-bus-messaging/compare-messaging-services).

### Disconfirming evidence

- The Event Hubs namespace has no consumer group owned by this workload and Capture is off. It may be unused or owned elsewhere.
- Stream Analytics inputs do not reference this hub. A job in the same group can read a different source.
- Data Factory linked services exist, but no trigger is started and the last run is absent. Configuration is not a schedule.
- The sink is a diagnostic Log Analytics workspace, not a business store. Do not call platform logging a data product.
- The combination is Service Bus plus a worker that writes rows. That is scenario 3 unless the team describes it as ingestion.
- Names such as `ingest` or `etl` on an App Service with no pipeline or hub. Weak names cut both ways: they neither prove nor refute the scenario.

## 5. Batch and finite work

### Combination that triggers the hypothesis

Azure Batch plus a linked storage account. Container Apps jobs, with or without a queue or schedule. A Functions app whose only trigger is a timer or a batch input. Data Factory on a schedule, already covered as ingestion when its purpose is data movement.

### Likely outcome

**Inference.** The health outcome is whether the last required run finished correctly and the next run can start. No running tasks between schedules is healthy. A pool that is scaled to zero nodes can be healthy. Spot eviction is a capacity event, and it matters only if the job cannot finish before its deadline. Storage beside Batch may be the autostorage account, job input, job output, or unrelated.

### Facts the combination rests on

**Fact.** Azure Batch creates and manages a pool of compute nodes, and the user creates a job and tasks that run on that pool. Pools can use Spot VMs and can autoscale. A Learn excerpt of the technical overview states that there is no separate cluster or job scheduler to install. [Batch technical overview](https://learn.microsoft.com/en-us/azure/batch/batch-technical-overview), excerpt last updated 17 September 2026. The full page was not re-read.

**Fact.** Application packages require a storage account linked to the Batch account. Batch stores the packages in that account and deploys them to nodes. The packages article says a dedicated storage account for the Batch account is the ideal. Resource files can also come from a container in the linked account, from any storage container URL, or from any HTTP URL. [Application packages](https://learn.microsoft.com/en-us/azure/batch/batch-application-packages), excerpt last updated 2 June 2026. [Resource files](https://learn.microsoft.com/en-us/azure/batch/resource-files), excerpt last updated 19 May 2026.

**Fact.** Container Apps jobs run for a finite duration and stop. Triggers are manual, schedule, or event. Apps are the continuously running resource. [Jobs](https://learn.microsoft.com/en-us/azure/container-apps/jobs), page date 16 September 2026.

**Fact.** Data Factory orchestrates scheduled and triggered data movement, as described in the introduction and in the Databricks ETL excerpt. A schedule is not implied by the resource existing. [Data Factory introduction](https://learn.microsoft.com/en-us/azure/data-factory/introduction).

### Required questions

1. What is the deadline or expected recurrence? Health is undefined without it.
2. Is success "a task exited 0," "all tasks in the job succeeded," or "the output file is present and readable"?
3. Is the storage account autostorage, input, output, or shared with an unrelated app?
4. Are Spot nodes allowed to disappear, and is the job retryable?
5. For a Container Apps job, which trigger is it, and is a missed schedule an incident?
6. Is a running execution expected right now? If not, zero executions is healthy.
7. Who starts the work: a person, a timer, an event, or another system? The starter can be the thing that is down.

### Capabilities

**Fact.** Batch's own model is pool, job, and task state. The linked storage account is required for application packages, not proof that every nearby storage account is that link. [Application packages excerpt](https://learn.microsoft.com/en-us/azure/batch/batch-application-packages).

**Inference.** A health model can watch node-start failures, task failures, and job schedule misses with platform metrics and logs once those metrics are confirmed in the catalog. It cannot know the business deadline from the resource type.

**Recommendation.** Model the scheduled outcome as a flow with no request telemetry. Use the latest completed run and the time since it was required. Do not page on an empty pool at night unless the schedule says a pool should be up.

### Failure paths

1. **The schedule does not fire.** No tasks start. The Batch account and storage account remain available. **Inference.** The starter is outside the account.
2. **Nodes cannot start, or Spot nodes are preempted.** Tasks stay queued. The technical overview excerpt identifies Spot and autoscaling as pool controls, so preemption is a platform capacity path, not proof the task binary is wrong. [Batch technical overview](https://learn.microsoft.com/en-us/azure/batch/batch-technical-overview).
3. **Tasks run and fail, or succeed without writing the expected output.** Exit codes and output checks answer different questions. Resource files may be fetched from a URL outside the linked account, so a healthy linked account does not prove inputs were readable. [Resource files excerpt](https://learn.microsoft.com/en-us/azure/batch/resource-files).
4. **A job execution times out or exhausts retries.** The jobs article defines a finite execution. A failed execution is the signal; the environment being up is not. [Jobs](https://learn.microsoft.com/en-us/azure/container-apps/jobs).
5. **Output is written, the consumer does not see it.** Batch health and the downstream report are different entities. Do not roll a warehouse failure into the Batch account without a question.

### Disconfirming evidence

- The Batch account has no pools, jobs, or recent tasks, and no schedule is documented. It may be a leftover account.
- The linked storage account is used only for packages, while another account holds outputs. Modeling the wrong account misses the failure.
- The Container Apps resource is an app that runs continuously, not a job. A Service Bus processor that never stops is scenario 3. [Jobs](https://learn.microsoft.com/en-us/azure/container-apps/jobs).
- A Functions app has HTTP triggers and serves an API. A timer function in the same app may be a small side job, not the workload.
- Data Factory has pipelines, but they are manual and unused. The resource type does not prove a batch window.

## 6. Managed AI

### Combination that triggers the hypothesis

App Service or Container Apps, plus Microsoft Foundry or an Azure OpenAI model deployment, plus Azure AI Search, often plus Storage and Cosmos DB. An indexer over Blob, SQL, or Cosmos DB without a chat app is a narrower ingestion-to-index scenario. A model deployment alone is not a chat flow.

### Likely outcome

**Inference.** The useful outcome is whether a caller gets a grounded, acceptable answer, not whether the model resource is provisioned. The documented baseline splits the chat UI, the agent, the model, the retrieval tool, and the state stores. Those can fail independently: the UI can be up while the model is throttled, the model can answer while retrieval is stale, and a content filter can block a prompt while the endpoint is healthy. A private endpoint shows the intended network path. It does not prove this app is the caller.

### Facts the combination rests on

**Fact.** The baseline Foundry chat architecture is a chat UI on App Service, following the baseline zone-redundant web app, calling a prompt agent in Foundry Agent Service over a private endpoint. The agent has a language model and tools. In that architecture the tools include Azure AI Search for grounding data and a web search tool. The standard setup uses the workload's own virtual network and its own resources for chat and agent state. The diagram description includes Storage, Key Vault, Azure AI Search, and Cosmos DB behind private endpoints, and an Azure OpenAI model reached from the Foundry project. Public access to the Foundry portal and agents is blocked in this design. [Baseline Foundry chat](https://learn.microsoft.com/en-us/azure/architecture/ai-ml/architecture/baseline-microsoft-foundry-chat), page date 17 June 2026.

**Fact.** The article says it also supports hosted agents, and that the client calls the agent through the Responses API regardless of which supported model the agent uses. A model resource is therefore not the same object as the agent definition. [Same article](https://learn.microsoft.com/en-us/azure/architecture/ai-ml/architecture/baseline-microsoft-foundry-chat).

**Fact.** An AI Search indexer is a crawler that pulls text from cloud data sources, including Azure SQL, Cosmos DB, and Blob Storage, and fills an index. The page, dated 9 November 2026, also says Foundry IQ provides direct indexing and query APIs plus higher-level knowledge sources. Pull indexing and query are different mechanisms. [Indexer overview](https://learn.microsoft.com/en-us/azure/search/search-indexer-overview).

**Fact.** Azure OpenAI inference errors distinguish a content-filtered request from throttling and from a service fault. HTTP 400 with code `content_filter` means filtering blocked a prompt or response. HTTP 429 means a rate limit, capacity throttling, or a temporary limit adjustment. HTTP 500 or 503 means a transient service or backend fault. HTTP 403 can be a private-endpoint or firewall denial, or a suspended resource. [Troubleshoot Azure OpenAI HTTP errors](https://learn.microsoft.com/en-us/azure/foundry/openai/how-to/troubleshoot-errors), page date 20 September 2026.

**Fact.** Quotas and rate limits exist and are documented separately from service health. This note does not copy the quota tables; they change by model and tier. The troubleshoot page points at them for 429s. [Quotas and limits](https://learn.microsoft.com/en-us/azure/foundry/openai/quotas-limits), excerpt last updated 7 May 2026.

### Required questions

1. What is the user outcome: a chat answer, an indexed document, a batch embedding job, or a direct model call from another system?
2. Is this application the caller, or is the model consumed from outside the resource group?
3. Is retrieval on the answer path? Which index or knowledge source, and what staleness is unacceptable?
4. Is the indexer the way data enters the index, or does the application push documents itself?
5. Are content-filter blocks a product failure, an expected refusal, or both depending on category?
6. What 429 rate is too high for the flow? A single 429 with `retry-after-ms` may be normal.
7. Is web search or another tool on the path, so an answer can fail while AI Search and the model are healthy?
8. Where is conversation state stored, and does losing Cosmos DB or Storage lose the chat or only the history?
9. Is a separate evaluation or groundedness signal required, or is HTTP success enough? The pages read here do not provide a platform metric that means "the answer was correct."

### Capabilities

**Fact.** The inference endpoint already classifies content filtering, throttling, authorization, and service faults as different HTTP outcomes. A health signal that counts all non-200s as "model down" mixes those causes. [Troubleshoot errors](https://learn.microsoft.com/en-us/azure/foundry/openai/how-to/troubleshoot-errors).

**Fact.** Indexer execution is a pull pipeline with its own success and the query path is separate. [Indexer overview](https://learn.microsoft.com/en-us/azure/search/search-indexer-overview).

**Inference.** Application Insights dependencies from the chat app can show calls to the agent or search endpoint when instrumented. Foundry metrics can show throttling and server errors. Neither shows answer quality. Discovery can add the resources and recommended signals; it will not name the chat flow. [Discoveries](https://learn.microsoft.com/en-us/azure/azure-monitor/health-models/discoveries), [application map](https://learn.microsoft.com/en-us/azure/azure-monitor/app/app-map).

**Recommendation.** Split the flow into UI, orchestration, retrieval, and model. Treat content-filter and quota as their own signals with thresholds the user chooses. Keep a platform availability signal so a quiet night does not become Unknown. Do not use indexer success as the chat signal.

### Failure paths

1. **UI is healthy, the agent call fails.** Private DNS, firewall, or missing role returns 403 while App Service probes succeed. The troubleshoot page lists private-endpoint DNS and network rules as 403 causes. [Troubleshoot errors](https://learn.microsoft.com/en-us/azure/foundry/openai/how-to/troubleshoot-errors).
2. **Model is throttled.** Callers see 429 and delay. The resource is not down. Quota exhaustion can still make the flow unacceptable if the user says so. [Troubleshoot errors](https://learn.microsoft.com/en-us/azure/foundry/openai/how-to/troubleshoot-errors).
3. **Content filter blocks the prompt or the completion.** HTTP 400 `content_filter` on a live endpoint. For streaming, the troubleshoot page does not say the status remains 200; a separate hosted-agent guardrails excerpt says a blocked streamed response can end an already-200 stream with a `content_filter` event. Do not assume one HTTP status for every API shape. [Troubleshoot errors](https://learn.microsoft.com/en-us/azure/foundry/openai/how-to/troubleshoot-errors). [Hosted agent guardrails](https://learn.microsoft.com/en-us/azure/foundry/agents/concepts/hosted-agent-guardrails), excerpt last updated 22 October 2026, not re-read in full.
4. **Model answers, grounding data is stale or absent.** The indexer has not run, or the agent is not configured with the search tool. The baseline architecture makes the search tool part of the agent definition, not an automatic result of deploying both resources. [Baseline Foundry chat](https://learn.microsoft.com/en-us/azure/architecture/ai-ml/architecture/baseline-microsoft-foundry-chat), [indexer overview](https://learn.microsoft.com/en-us/azure/search/search-indexer-overview).
5. **Search is healthy, the source system is not.** The index still answers from old documents. Freshness is a different failure from query availability. **Inference** from the pull model.
6. **State store fails.** The baseline diagram includes Cosmos DB and Storage for workload-owned state. Whether that drops active chats or only history is not stated as a universal rule. Ask. [Baseline Foundry chat](https://learn.microsoft.com/en-us/azure/architecture/ai-ml/architecture/baseline-microsoft-foundry-chat).
7. **The resource is suspended.** A 403 for policy suspension fails every call. That is not a content-filter block on one prompt. [Troubleshoot errors](https://learn.microsoft.com/en-us/azure/foundry/openai/how-to/troubleshoot-errors).

### Disconfirming evidence

- No application calls the Foundry or search private endpoint. The resources may be a shared platform or an experiment.
- The agent definition has no search tool, or the tool points at a different index. Co-deployed AI Search is not grounding.
- The indexer data source is a sample storage account and the schedule is disabled.
- HTTP 400s are content-filter refusals the product owner accepts. They disconfirm "the model is down." They do not disconfirm "this prompt failed" if that is the chosen outcome.
- The only AI resource is a batch embedding job. That is scenario 5 plus a model quota, not a chat flow.
- The chat UI is hosted outside this subscription. The model can still be critical, but the UI failure path is not in this resource group.

## Conflicts and limits

1. **Unhealthy does not always mean removed.** Front Door serves all origins round-robin when every probe fails. Traffic Manager returns all endpoints when all are degraded. An edge resource can be "working as designed" while users hit bad backends. [Health probes](https://learn.microsoft.com/en-us/azure/frontdoor/health-probes), [endpoint monitoring](https://learn.microsoft.com/en-us/azure/traffic-manager/traffic-manager-monitoring).
2. **Automatic failover is not one switch.** Front Door failback to a priority-1 origin is automatic once probes succeed. SQL Microsoft-managed failover is a different policy, scoped to a regional outage, with data-loss potential and a stated one-hour RTO tolerance. Cosmos per-partition failover is another mechanism, and only for the single-write case in the excerpt. Nothing read here couples those control planes. [Multi-region guide](https://learn.microsoft.com/en-us/azure/architecture/web-apps/guides/multi-region-app-service/multi-region-app-service), [failover groups](https://learn.microsoft.com/en-us/azure/azure-sql/database/failover-group-sql-db?view=azuresql), [PPAF](https://learn.microsoft.com/en-us/azure/cosmos-db/how-to-configure-per-partition-automatic-failover).
3. **The Stream Analytics reference architecture is older.** Its `ms.date` is 28 July 2022. The combination Event Hubs, job, Cosmos DB, optional Capture is still on the live page, and Capture's independence is restated by a 25 August 2026 product page. Do not take job configuration details from the 2022 page without checking current Stream Analytics docs.
4. **Data Factory's own introduction points new work at Fabric.** Seeing a lake and a pipeline resource does not identify which product runs the schedule. [Data Factory introduction](https://learn.microsoft.com/en-us/azure/data-factory/introduction).
5. **Application map HTTP connectors are not the whole dependency story.** The page describes connectors as HTTP calls and separately describes observed external dependencies such as SQL. A missing edge is not proof of no calls if the SDK did not record them. A present edge is proof only inside the telemetry window. [Application map](https://learn.microsoft.com/en-us/azure/azure-monitor/app/app-map).
6. **Probe traffic looks like origin traffic.** Front Door probes identify themselves, but a metric that counts all origin requests without that filter overstates user traffic. [Health probes](https://learn.microsoft.com/en-us/azure/frontdoor/health-probes).
7. **Product names moved.** The chat baseline says Foundry and Azure OpenAI models. An older Cognitive Services account can be the same deployment surface. The resource type does not, by itself, prove an agent, a tool, or a chat UI. [Baseline Foundry chat](https://learn.microsoft.com/en-us/azure/architecture/ai-ml/architecture/baseline-microsoft-foundry-chat).

## Recommendations for the question graph

1. Emit a scenario id, a one-sentence hypothesis, and confidence `type-combination` until a higher rung on the evidence ladder is present. Never emit a confirmed flow from a resource link.
2. Ask the disconfirming question for that scenario before asking for thresholds. A threshold on the wrong resource is worse than an open question.
3. Keep these pairs as separate health questions: edge route versus origin; probe versus user request; active versus passive region; edge failover versus data failover; API acceptance versus queue completion; capture versus hot-store freshness; task exit versus business output; model HTTP success versus grounded answer; content filter versus throttling versus service fault.
4. Treat idle as a possible healthy state for scale-to-zero apps, passive regions, slots with no traffic percentage, and batch jobs between deadlines. Ask before marking zero as Unhealthy.
5. Hand-author the business entity. Discovery can attach resources and recommended signals. It cannot name the flow. [Health models FAQ](https://learn.microsoft.com/en-us/azure/azure-monitor/health-models/health-models-faq), [health modeling](https://learn.microsoft.com/en-us/azure/well-architected/design-guides/health-modeling).
6. When two flows could share Front Door, API Management, Service Bus, or a model deployment, ask whether the platform is shared before rolling its health into every flow at the same severity.
7. Look up current metrics in the [supported metrics index](https://learn.microsoft.com/en-us/azure/azure-monitor/reference/supported-metrics/metrics-index) when a signal is chosen. This note does not supply metric names.

## Unknowns that would change the result

- No live workload was read. A connection string, route, or dependency table in the project under study would move a hypothesis up or down the ladder. This note cannot see that project.
- PostgreSQL, MySQL, and other databases were not given their own failover pages here. The question "which store is authoritative?" still applies. The SQL failover-group mechanics do not.
- Redis geo-replication and Service Bus geo-disaster recovery were not re-read. Do not infer that a cache or namespace has a secondary region from the app having one.
- A current Container Apps private-origin article for Front Door was not re-read. Do not assume an internal Container App is a Front Door origin.
- IoT Hub device management, Logic Apps, Synapse, Document Intelligence, Speech, and AI Search knowledge bases were not researched as separate scenarios. They can resemble ingestion or managed AI and should be asked about, not folded in by name.
- The supported-metrics catalog was not inventoried. A recommended signal from discovery may exist and still be the wrong user outcome.
- Excerpt-only sources are marked in the scenario sections. If a later decision depends on failover data-loss wording, competing-consumer lock behavior, Front Door cache headers, Batch pool states, or Cosmos RPO, re-read that page in full before encoding it as a rule.

## Sources

Pages read in full or in substantial part on 30 November 2026:

- https://learn.microsoft.com/en-us/azure/architecture/web-apps/guides/multi-region-app-service/multi-region-app-service
- https://learn.microsoft.com/en-us/azure/frontdoor/health-probes
- https://learn.microsoft.com/en-us/azure/traffic-manager/traffic-manager-how-it-works
- https://learn.microsoft.com/en-us/azure/traffic-manager/traffic-manager-monitoring
- https://learn.microsoft.com/en-us/azure/architecture/guide/technology-choices/load-balancing-overview
- https://learn.microsoft.com/en-us/azure/architecture/patterns/queue-based-load-leveling
- https://learn.microsoft.com/en-us/azure/service-bus-messaging/compare-messaging-services
- https://learn.microsoft.com/en-us/azure/azure-sql/database/failover-group-sql-db?view=azuresql
- https://learn.microsoft.com/en-us/azure/architecture/databases/architecture/write-through-caching-azure-sql-managed-redis
- https://learn.microsoft.com/en-us/azure/container-apps/scale-app
- https://learn.microsoft.com/en-us/azure/container-apps/ingress-overview
- https://learn.microsoft.com/en-us/azure/container-apps/jobs
- https://learn.microsoft.com/en-us/azure/app-service/deploy-staging-slots
- https://learn.microsoft.com/en-us/azure/private-link/private-endpoint-overview
- https://learn.microsoft.com/en-us/azure/azure-monitor/app/app-map
- https://learn.microsoft.com/en-us/azure/azure-monitor/health-models/discoveries
- https://learn.microsoft.com/en-us/azure/well-architected/design-guides/health-modeling
- https://learn.microsoft.com/en-us/azure/data-factory/introduction
- https://learn.microsoft.com/en-us/azure/event-hubs/event-hubs-capture-overview
- https://learn.microsoft.com/en-us/azure/architecture/reference-architectures/data/stream-processing-stream-analytics
- https://learn.microsoft.com/en-us/azure/architecture/ai-ml/architecture/baseline-microsoft-foundry-chat
- https://learn.microsoft.com/en-us/azure/search/search-indexer-overview
- https://learn.microsoft.com/en-us/azure/foundry/openai/how-to/troubleshoot-errors
- https://learn.microsoft.com/en-us/azure/api-management/api-management-key-concepts

Used as dated Learn excerpts, not full re-reads:

- https://learn.microsoft.com/en-us/azure/frontdoor/front-door-caching
- https://learn.microsoft.com/en-us/azure/architecture/web-apps/app-service/architectures/baseline-zone-redundant
- https://learn.microsoft.com/en-us/azure/architecture/patterns/competing-consumers
- https://learn.microsoft.com/en-us/azure/azure-monitor/health-models/health-models-faq
- https://learn.microsoft.com/en-us/azure/cosmos-db/how-to-configure-per-partition-automatic-failover
- https://learn.microsoft.com/en-us/azure/cosmos-db/consistency-levels
- https://learn.microsoft.com/en-us/azure/batch/batch-technical-overview
- https://learn.microsoft.com/en-us/azure/batch/batch-application-packages
- https://learn.microsoft.com/en-us/azure/batch/resource-files
- https://learn.microsoft.com/en-us/azure/architecture/solution-ideas/articles/ingest-etl-stream-with-adb
- https://learn.microsoft.com/en-us/azure/foundry/openai/quotas-limits
- https://learn.microsoft.com/en-us/azure/foundry/agents/concepts/hosted-agent-guardrails
