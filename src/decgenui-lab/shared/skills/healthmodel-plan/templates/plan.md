# Health Model for <workload or project name>

<!-- Write for someone who doesn't know health models or Azure, in about two screens; the tables and the diagram carry most of it.
Say what things mean instead of naming them, for example:
- telemetry → the data the app reports
- exceptions → errors
- throttling, HTTP 429 → the service turns requests away because it's overloaded
- latency, p95 → how long it takes for most users
- synthetic check, fixture question → a test question the system asks itself every few minutes
- action group → who gets notified
- worst-of rollup → takes the worst health of what it depends on
- subscription, resource group, environment name → which Azure environment
Keep domain-specific terms only if the workload's users know them; otherwise describe the capability in plain words.
Technical names belong only in the Azure resource boxes. Caveats, disclaimers, evidence limits and gap details belong in the modelspec. -->

## What does health mean for my workload?
<!-- Ask the user or write short bullet points that describe expected workload health.
For example:
- The service is responsive and available to callers.
- Primary requests and background tasks complete reliably inside target limits.
- Supporting data stores and APIs function as expected.
-->

## User flows
<!-- - every user flow the model covers, so the user can check nothing is missing
- each flow lists the system components it depends on and the signals that cover them; a flow without signals underneath would show Unknown
- describe signals in plain words, e.g. "failed write requests", "database too busy", "search turns requests away"
- mark values that are assumptions (defaults you chose) with "(assumed)"; numbers the user gave are not assumptions
- list optional features that are off in this deployment under "Not modelled", so the user can ask to add them -->

| User flow | What callers do | Depends on | Signals | Health target | Alert |
|-----------|-----------------|------------|---------|---------------|-------|
| Read records | Query and retrieve stored data | Primary API, Record store, optional Response cache | Failed read requests, web errors, database CPU, cache server load | 99.9% (assumed) | None |
| Submit work | Send a state-changing request and confirm persistence | Primary API, Write processing | Failed write requests, web errors, database CPU | 99.95% | When degraded or unhealthy |

**Not modelled:** optional secondary worker (turned off in this deployment).

## Diagram

<!-- Show a conceptionally complete diagram with easy to read and understand entities
- write for someone who doesn't know health models: plain names in the labels, no IDs (they stay in the modelspec), no jargon
- a tree in three layers: user flows on top, the system components each flow needs below it, Azure resources with their platform signals at the bottom; every entity has one parent, so a component used by two flows appears under each; component names describe function, the concrete Azure resource sits directly under its component, and no virtual entity has a single virtual child
- use colors if possible
- use swimlanes if available
- add important concepts like limited impact or custom rollup types

You can provide multiple diagrams showcasing how the model will be helpful to the user
 -->

```mermaid
flowchart TB
    subgraph M_WORKLOAD["Primary workload health model (illustrative)"]
        direction TB
        XX_ROOT["Primary workload<br/>Health target: 99.9%"]:::model

        XX_READ["Read records<br/>Health target: 99.9%"]:::journey
        XX_SUBMIT["Submit work<br/>Health target: 99.95%<br/>Alert when degraded or unhealthy"]:::journey

        XX_API_R["Primary API"]:::system
        XX_STORE["Record store"]:::system
        XX_CACHE["Response cache (optional)<br/>Limited impact<br/>Falls back to the database"]:::optional
        XX_API_S["Primary API"]:::system
        XX_WRITE["Write processing"]:::system

        XX_APP_R["App Service: app-primary"]:::resource
        XX_SQL_R["Azure SQL: read-db"]:::resource
        XX_REDIS["Azure Cache for Redis: redis-primary"]:::resource
        XX_APP_S["App Service: app-primary"]:::resource
        XX_SQL_S["Azure SQL: write-db"]:::resource

        SIG_READ["Failed read requests<br/>Log query, count over 5 minutes<br/>Degraded above 5<br/>Unhealthy above 20"]:::signal
        SIG_WRITE["Failed write requests<br/>Log query, count over 5 minutes<br/>Degraded above 2<br/>Unhealthy above 10"]:::signal
        SIG_HTTP["Web errors (HTTP 5xx)<br/>Total over 5 minutes<br/>Degraded above 5<br/>Unhealthy above 20"]:::signal
        SIG_CPU["Database CPU usage<br/>Average over 5 minutes<br/>Degraded above 80%<br/>Unhealthy above 95%"]:::signal
        SIG_CACHE["Cache server load<br/>Maximum over 5 minutes<br/>Degraded above 80%<br/>Unhealthy above 95%"]:::signal

        XX_ROOT --> XX_READ & XX_SUBMIT
        XX_READ --> XX_API_R & XX_STORE & XX_CACHE
        XX_SUBMIT --> XX_API_S & XX_WRITE
        XX_API_R --> XX_APP_R
        XX_STORE --> XX_SQL_R
        XX_CACHE --> XX_REDIS
        XX_API_S --> XX_APP_S
        XX_WRITE --> XX_SQL_S
        XX_API_R -.-> SIG_READ
        XX_API_S -.-> SIG_WRITE
        XX_APP_R & XX_APP_S -.-> SIG_HTTP
        XX_SQL_R & XX_SQL_S -.-> SIG_CPU
        XX_REDIS -.-> SIG_CACHE
    end

    classDef model fill:#164e63,stroke:#0891b2,color:#ffffff,stroke-width:2px
    classDef journey fill:#dcfce7,stroke:#15803d,color:#14532d
    classDef system fill:#dbeafe,stroke:#2563eb,color:#1e3a8a
    classDef resource fill:#f1f5f9,stroke:#64748b,color:#0f172a
    classDef optional fill:#fff7ed,stroke:#c2410c,color:#7c2d12,stroke-dasharray:5 3
    classDef signal fill:#fef3c7,stroke:#b45309,color:#78350f

    style M_WORKLOAD fill:transparent,stroke:#94a3b8
```

**Colors:** green = user flows; blue = system components; orange with a dashed border = optional component; gray = Azure resources; amber = health signals.

Read top to bottom: what callers do, the parts of the system that make it work, then the Azure resources behind them. Each flow has its own copy of the parts it uses, so a problem only writes see does not turn reads red. Solid arrows mean **depends on**; dotted arrows connect to **health signals**, and one signal can be reused by several entities. Each part takes the worst health of what it depends on. The optional response cache has **limited impact**: when it fails, reads are at most degraded, never unhealthy. Targets and thresholds are illustrative.

## What happens when something breaks
<!-- 2-4 realistic failure scenarios for this workload, so the user sees what the model will show and who gets alerted. Use only names shown in the diagram above, and list every entity whose state changes, including other flows sharing the failed dependency and the root. -->

| If this happens | The model shows | Alert |
|-----------------|-----------------|-------|
| The database is overloaded (CPU above 95%) | Azure SQL: read-db, Azure SQL: write-db, Record store, Write processing, Read records, Submit work and Primary workload turn **Unhealthy** | Submit work alert fires |
| The cache is overloaded (server load above 95%) | Azure Cache for Redis: redis-primary and Response cache turn **Unhealthy**; Read records and Primary workload only **Degraded** (limited impact) | None |
| More than 2 write requests fail in 5 minutes | Primary API under submit, Submit work and Primary workload turn **Degraded**; Read records stays **Healthy** | Submit work alert fires |

## Assumptions
<!-- defaults you chose where no source said anything, one short line each, so the user can correct them quickly -->

- Read records has the same 99.9% health target as the whole workload.
- Thresholds for failed requests, web errors and database CPU are common starting values, to tune after a week of real data.

## What to do next?
<!-- - this is content for the user
- you can tell him to call e.g. the build skill after reviewing the plan
- if there's a lot of gaps in the modelspec, you can tell him what is missing 
- use simple language and bullet points
- at most three asks for the user, one sentence each, in their words (e.g. "Which Azure environment runs the app?", "Who should be notified?") -->