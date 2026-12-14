# Infrastructure

`main.bicep` provisions the whole demo at subscription scope, in one region: the resource group, a small virtual
network, a web Container App and an Azure MCP server Container App, two Entra app registrations, a Foundry account
with a project and a model, a private blob store for Sessions, an Event Hubs diagnostics stream, and two Azure
Health Models.

- Set `AZURE_LOCATION` to `swedencentral` before the first provision. Foundry hosted agents are not available
  in North Europe, and every resource uses `location`. A region cannot change in place.
- Bicep does not create the hosted agent. The deploy hook does (see Hosted agent deploy); its Entra identity exists
  only after that.

## Resources

| Resource | Module | Notes |
|----------|--------|-------|
| Container App `ca-<env>-web` in environment `cae-<env>` | `container-app.bicep`, `foundation.bicep` | Workload profiles environment with only the Consumption profile, joined to the VNet, one replica. Serves the FastAPI app and the SPA. |
| Container App `ca-<env>-mcp` | `container-app.bicep` | The Azure MCP server (`src/mcp`), external ingress, one replica, runs as `id-<env>-mcp`. See Azure MCP server. |
| Container Apps `ca-<env>-playground` and `ca-<env>-playground-mcp`, Cosmos DB account `cosmos-<env>-<token>` with its private endpoint | `playground.bicep` | The MCP App Playground. Both apps are public with no sign-in. See MCP App Playground. |
| App registrations `ahm-<env>-web` and `ahm-<env>-mcp` with their service principals and federated credentials | `entra.bicep` | See Sign-in and on-behalf-of. |
| Virtual network `vnet-<env>` | `foundation.bicep` | Two subnets, one for the environment and one for private endpoints. See Network. |
| Identities `id-<env>-app` and `id-<env>-mcp` | `foundation.bicep` | `id-<env>-app` is the web app's workload identity. `id-<env>-mcp` is the MCP server's: it holds AcrPull on the registry and nothing else. |
| Container registry (Basic) | `foundation.bicep` | Holds the web, MCP and hosted agent images. |
| Log Analytics, Application Insights, availability tests | `foundation.bicep`, `availability-tests.bicep` | One test GETs the home page and one GETs `/health` of the MCP server, each every 5 minutes. |
| Storage account with the `sessions` container, its private endpoint and private DNS zone | `storage.bicep` | Session store. |
| Foundry account, project `proj-<env>`, model, egress policy | `foundry.bicep` | See Foundry. |
| `hm-<env>`, `hm-<env>-design` | `health-model*.bicep`, `design-health-model.bicep` | See Health models. |
| Event Hubs namespace `ehns-<env>-<token>` and hub `diagnostics` | `event-hub.bicep` | Standard, one throughput unit with auto-inflate to four, four partitions and one-day retention. |
| Resource, platform and activity-log diagnostics | `event-hub-diagnostics.bicep`, `subscription-monitoring.bicep` | Routes every supported project-owned log and metric category to the `diagnostics` hub. The subscription setting stays behind `azd down`, so the `predown` hook deletes it (see Deploying). |

## Diagnostic stream

- `event-hub.bicep` creates a Standard namespace in the workload region. Local SAS authentication is required by Azure
  Monitor diagnostic settings. The `azure-monitor-diagnostics` rule has Manage, Send and Listen because the diagnostic
  destination requires all three rights. The template does not output connection strings or keys.
- `event-hub-diagnostics.bicep` creates one `to-event-hub` diagnostic setting on both Container Apps, the Container Apps
  environment, ACR, the Foundry account and project, the storage account and blob service, VNet, private endpoint,
  subnet network security groups attached in the same resource group, Log Analytics, Application Insights, and both health models.
- Each supported resource sends `allLogs` and `AllMetrics`; metrics-only and logs-only resources send what the service
  exposes. Web tests and action groups do not support diagnostic settings.
- `subscription-monitoring.bicep` sends Administrative, ServiceHealth, ResourceHealth and Alert activity categories to
  both Log Analytics and Event Hubs.
- The project has no Kubernetes cluster. Advanced Container Networking Services and cluster network observability are
  not deployed. Container Apps environment logs and VNet/NSG private networking diagnostics provide the available
  container and network evidence for this workload.
- The Event Grid system topic currently visible in the live resource group is provider-created for the storage account,
  is not an infrastructure-owned resource, and is not modeled by the Bicep graph. Its DeliveryFailures and metrics can
  be exported later when that topic is brought under IaC ownership.

## Network

- `vnet-<env>` is `10.42.0.0/25` with two subnets and nothing else: no network security group, route table or gateway.
  - `snet-container-apps` (`10.42.0.0/26`) is delegated to `Microsoft.App/environments` and holds only the Container
    Apps environment. A workload profiles environment needs at least a /27, and its subnet size cannot change after
    creation, so the /26 leaves room for the extra addresses a revision change uses.
  - `snet-private-endpoints` (`10.42.0.64/29`) holds the session store's private endpoint.
- `cae-<env>` joins the first subnet with `internal: false`. The web app stays reachable from the internet through the
  environment's public IP, and outbound internet access is the platform default.
- Keep the VNet clear of the address ranges Container Apps reserves, listed in
  [custom virtual networks](https://learn.microsoft.com/azure/container-apps/custom-virtual-networks).
- An environment created without a VNet cannot be joined to one. Delete the web app and `cae-<env>`, then provision.

## Session store

- Storage account `stahm<token>`: Entra only (`allowSharedKeyAccess: false`), no public blob access, TLS 1.2, and
  `publicNetworkAccess: Disabled`. A governance policy forces public network access off on storage accounts, so the web
  app reaches the store through a private endpoint.
- `pe-<env>-blob` is a `blob` private endpoint in `snet-private-endpoints`. The private DNS zone
  `privatelink.blob.<storage suffix>` is linked to the VNet, and a zone group on the endpoint fills it, so inside the
  VNet `<account>.blob.core.windows.net` resolves to the endpoint's private address.
- One private container, `sessions`. The workload identity has Storage Blob Data Contributor on that container only.
- The blob service keeps deleted blobs and deleted containers for 7 days (soft delete). The governance policies seen on
  the account only `modify` account-level settings (public network access, local authentication, anonymous blob
  access), so none conflicts with it.
- Output and web env var `SESSIONS_CONTAINER_URL`: `https://<account>.blob.core.windows.net/sessions`. It is the
  public host name, which resolves privately only inside the VNet.
- Nothing outside the VNet reaches the store, so `make dev` exports `SESSIONS_CONTAINER_URL=memory:` and keeps
  Sessions in process memory.
- Blob diagnostics go to Log Analytics and Event Hubs. The agent never touches the store, so its egress policy has no
  blob host.

## Foundry

- `foundry.bicep` creates the AIServices account, the project, the `gpt-5.4-mini` deployment (GlobalStandard) and
  the `agent-egress` RAI policy. The deployment capacity is in thousands of tokens per minute:
  `AZURE_MODEL_CAPACITY`, default 500. A Task sends 200k to 780k tokens (mostly cached), so 100 answered 429 when
  runs started under 90 s apart or two people used the app at once. If quota is short, lower it with
  `azd env set AZURE_MODEL_CAPACITY <n>` before `azd provision`; fewer concurrent Tasks fit then.
- The policy lists the Microsoft.DefaultV2 content filters explicitly, because the service rejects a custom policy
  without them and an empty list would carry none.
- The model deployment upgrades itself when `modelVersion` retires (`versionUpgradeOption: OnceCurrentVersionExpired`).
  Set `modelVersion` in `foundry.bicep` to the new default afterwards: a provision sends it again.
- Check quota before provisioning: `az cognitiveservices usage list -l swedencentral`, row
  `OpenAI.GlobalStandard.gpt-5.4-mini` (`currentValue` plus the new capacity must stay under `limit`).
- The policy denies all session egress except exact hosts: this account's own `<account>.services.ai.azure.com`,
  `<account>.openai.azure.com` and `<account>.cognitiveservices.azure.com`, the web app, the MCP server and
  `codeload.github.com`, where the agent downloads a repository as a tarball (the agent ships no git, so `github.com`
  is not listed). The web and MCP hosts are the apps' names on the environment's default domain, so they are
  known before the apps exist. ARM, Entra login and `api.loganalytics.io` are not listed: the agent holds no Azure
  token, and the MCP server exchanges the user's token itself. There are no wildcards: they would also match other
  tenants, and Application Insights ingestion with a foreign key needs no authentication, so it would be an
  exfiltration route. The project has no Application Insights connection, and Foundry's required platform
  connectivity is allowed separately. Each agent version must reference `FOUNDRY_AGENT_EGRESS_POLICY_ID`; a missing
  reference fails open.
- Roles in Bicep: the project identity gets Foundry User on the account and AcrPull on the registry. The web
  identity gets Foundry Agent Consumer on the project. The deployer (`principalId`) gets Foundry Project Manager.
- For an existing project telemetry grant, set `FOUNDRY_APP_INSIGHTS_ROLE_ASSIGNMENT_NAME` with `azd env set` to its assignment name.
  Provisioning reuses that grant. Leave this value unset for a new grant.
- The hosted agent runs under its own Entra agent identity and has no Azure role. Its tools run in the MCP server as
  the signed-in user.

## Image-based hosted agent

The agent ships as a container image from the registry. `azmcp` is not in it: the MCP server is the `mcp` service.

- The project identity pulls the image. The registry is Basic and pinned to `LegacyRegistryPermissions` mode,
  where AcrPull is the pull role. Container Registry Repository Reader is the pull role for registries in ABAC mode
  (`AbacRepositoryPermissions`), which this template does not use.
- The registry keeps `azureADAuthenticationAsArmPolicy` enabled. Do not disable it.
- The image is `linux/amd64`, built in the registry by the deploy hook.
- If a version fails with `image_pull_failed`, check the two settings above and the image tag. The azd agent path
  also grants AcrPull to the agent's own identity at deploy time; do the same if the project identity is not enough.

## Hosted agent deploy

The `postdeploy` hook in `azure.yaml` runs `src/agent/deploy/deploy-agent.sh` once, after `azd deploy` or `azd up` has
deployed every service. azd exports the environment values to it. Run it alone with `azd hooks run postdeploy`.

- It builds the image in the registry (`az acr build`) and creates the agent or a new version through the Foundry REST
  API with `FOUNDRY_AGENT_EGRESS_POLICY_ID` as the egress policy. If a new version does not reference the policy, the
  run deletes it and fails, because its sessions would have open egress. Then it waits until the version is active.
  A version still provisioning from an earlier run is reused, not duplicated.
- Then it hands the agent identity to the web app, which uses it to recognise the agent's token requests. Two commands,
  the second one so that no second provision is needed:

  ```bash
  azd env set FOUNDRY_AGENT_PRINCIPAL_ID "$PRINCIPAL_ID"
  az containerapp update --subscription "$AZURE_SUBSCRIPTION_ID" --resource-group "$AZURE_RESOURCE_GROUP" --name "$SERVICE_WEB_NAME" --set-env-vars "FOUNDRY_AGENT_PRINCIPAL_ID=$PRINCIPAL_ID" --output none
  ```

  `FOUNDRY_AGENT_PRINCIPAL_ID` is a `main.bicep` parameter (empty by default) that the web app's environment carries,
  so the next `azd provision` keeps the value. The second command starts a new web revision.
- The deployer needs Foundry Project Manager on the project (Bicep grants it to `principalId`), and Contributor or
  Container Registry Tasks Contributor on the registry for the build. Right after provisioning Foundry may answer 403
  while that role propagates; the script retries for a while. The machine needs `az`, `jq`, `curl` and `git`.
- A deleted and recreated agent gets a new identity: run the hook again so the web app learns it.
- The agent name is `FOUNDRY_AGENT_NAME`, the name the web app calls. Optional overrides, set with `azd env set` or in
  the shell: `AGENT_NAME` (replaces the name, so the web app would not call that agent), `ACTIVATION_TIMEOUT_SECONDS`
  (600), `POLL_INTERVAL_SECONDS` (5) and `FORBIDDEN_RETRY_SECONDS` (180).

## Health models

| Model | What it describes |
|-------|-------------------|
| `hm-<env>` | The app: 15 authored entities and 16 relationships over live metrics, log queries and the availability tests, plus an Application Insights discovery rule. The web app selects it by default. |
| `hm-<env>-design` | Empty until a Design task's approved changes are applied. It has its own identity with Reader and Monitoring Reader. |

`hm-<env>` topology, top to bottom:

- Root `Health Pulse` alerts at Sev2 when Unhealthy.
- User flows: View Health Model, Send Health Reports, Run agent tasks.
- System components: App Hosting (shared by all three flows), then Agent Runtime, AI Inference and Session Store
  (under Run agent tasks). Agent Runtime holds the hosted agent and the Azure MCP server.
- Resources hold every signal:

| Entity | Bound to | Signals |
|--------|----------|---------|
| `container-app` | The web Container App | CPU, memory, response time (5 minute grain: it reports only for minutes with requests). Failed requests (HTTP 5xx only, not 4xx), exceptions, home page availability. Resource Health is off: Container Apps do not support it (HTTP 422). |
| `hosted-agent` | The Foundry project | `agent-task-failures` (degraded above 0, unhealthy above 2 in 15 minutes) and `agent-task-latency` (p95 over 15 minutes of how long a whole Task run takes, degraded above 450 s, unhealthy above 570 s), both over the web app's `foundry.agent.*` spans in `AppDependencies`. The latency thresholds sit above the agent's budgets (240 s explain, 360 s review, 420 s design) and just under the 600 s at which the web app fails a Task, so a normal Design turn does not turn the root Unhealthy. |
| `mcp-server` | The MCP Container App | CPU, memory, response time (all 5 minute grain; the response time threshold of 10 s is an assumption: no traffic has run through it yet) and the availability of `/health`. No request-based signal: the server's exporter has no credential for the Entra-only Application Insights, so its requests never reach `AppRequests`. Resource Health is off. |
| `foundry-account` | The Foundry account | Client errors, server errors, throttled requests (`ModelRequests` with `StatusCode eq '429'`, which has no series and reads Unknown until the first 429). |
| `session-storage` | The blob service of the session store | Availability, end-to-end latency. Storage emits both only for minutes with blob transactions, so they read Unknown while Sessions are idle. |

- `platform-context` (Limited impact) reads activity log events. The activity log spans the subscription, so the
  failed-operations signal counts this resource group only, and the workspace records a failure as `Failure`.
- `discovered-app-topology` (Suppressed) has no children. The discovery rule builds its own tree (rule entity, the
  application's role, the storage account) with no parent, so discovered entities never roll up into the root. The rule
  adds no recommended signals: its storage account defaults (latency above 15 ms is Unhealthy) turned a healthy account Unhealthy.
- Logical entities roll up `WorstOf` and ignore Unknown children. Every entity has a 99% health objective.
- The agent signals read telemetry the web app emits: CLIENT spans named `foundry.agent.*` (`foundry.agent.respond`
  per Task run). With no task in the window the latency query returns no row, so it reads Unknown.
- A query signal evaluates over its `timeGrain`, which is intersected with the query's own `ago()`. Keep them equal:
  a 15 minute query on a 5 minute grain answered 33% while its 15 minute run said 40%. A test enforces it.
- After a monitored resource is deleted and recreated under the same id, its metric signals stay frozen on the old
  "not found" error until the signal definition changes or the entity is recreated. A provision that changes nothing
  does not re-arm them: change the grain or another property of each frozen signal, then provision.
- Turning `addRecommendedSignals` off on a discovery rule does not remove the signals already added to discovered
  entities. They stay until a PUT of the entity without them.
- The model identity has Reader and Monitoring Reader on the resource group. The web identity has no health model
  role: reads, reports and Apply run as the signed-in user.
- Bicep uses API version `2026-05-01-preview`. The GA `2026-11-01` is registered for all CloudHealth types, but
  Bicep 0.46 has no types for it and warns on every resource. Switch all of them once `az bicep` is 0.49 or later.

### IoT factory load-test model

The separate `hm-<env>-iot-factory` model is opt-in. It contains 8,000 entities across 20 levels, 8,799
relationships, and 10 reusable Azure-backed signal definitions. Each entity binds a signal from the same
environment's web app, MCP app, or Foundry account.

```bash
azd env set AZURE_IOT_FACTORY_LOAD_TEST true
azd env set AZURE_IOT_FACTORY_BATCH_SIZE 400 # Optional, 22 through 400; default is 400.
azd provision
```

For read-only verification, set the subscription, resource group, and environment name to the values for the
provisioned azd environment. The loop follows every `nextLink` and reports the total resources in each collection.
Also check that every entity and its Azure-backed signals report `Healthy`, with none `Unknown`.

```bash
SUBSCRIPTION_ID="<subscription-id>"
RESOURCE_GROUP="<resource-group>"
ENV="<environment-name>"
BASE="https://management.azure.com/subscriptions/$SUBSCRIPTION_ID/resourceGroups/$RESOURCE_GROUP/providers/Microsoft.CloudHealth/healthmodels"
MODEL="$BASE/hm-$ENV-iot-factory"
az rest --subscription "$SUBSCRIPTION_ID" --method get --url "$MODEL?api-version=2026-05-01-preview" \
  | jq '.properties | {provisioningState, healthState}'
for collection in entities relationships signaldefinitions; do
  url="$MODEL/$collection?api-version=2026-05-01-preview"
  count=0
  while [ -n "$url" ]; do
    page=$(az rest --subscription "$SUBSCRIPTION_ID" --method get --url "$url")
    count=$((count + $(jq '.value | length' <<< "$page")))
    if [ "$collection" = entities ]; then
      jq -r '.value[] | select(.properties.healthState != "Healthy") | [.name, .properties.healthState] | @tsv' <<< "$page"
    fi
    url=$(jq -r '.nextLink // empty' <<< "$page")
  done
  printf '%s=%s\n' "$collection" "$count"
done
```

Expected counts are `entities=8000`, `relationships=8799`, and `signaldefinitions=10`. The health-state query
prints entities that are not Healthy; inspect each entity's Azure-backed signal statuses as well.

Setting `AZURE_IOT_FACTORY_LOAD_TEST` to `false` and provisioning again prevents creating the load-test model,
but does not delete an existing model. Retiring it requires a separate approval that names the exact model resource
ID. After that approval, delete only that resource:

```bash
az rest --subscription "$SUBSCRIPTION_ID" --method delete --url "$MODEL?api-version=2026-05-01-preview"
```

## Sign-in and on-behalf-of

Users sign in with Entra ID, and the web app and the agent reach Azure as that user, in that user's directory (ADR 0006,
ADR 0008, plan.md). There is no catalog scope and no health model role for the app: the model selector lists what the
user can read in every subscription of the directory they signed in to.

- `entra.bicep` uses the Microsoft Graph Bicep extension (`infra/bicepconfig.json`, Bicep 0.36.1 or later) and creates
  two multitenant app registrations with service principals, named `ahm-<env>-web` and `ahm-<env>-mcp`. Both have
  `signInAudience: AzureADandPersonalMicrosoftAccount`: work or school accounts of any directory and personal Microsoft
  accounts. That audience needs token version 2 and an application id URI that is globally unique and has no `urn:`
  scheme, wildcard or query (`api://<application id>` is all of that), and caps scope names at 40 characters.
  - `web` is the SPA and its API. Redirect URI `https://<web host>/`, plus `http://localhost:8080/` only when
    `ENTRA_ALLOW_LOCAL_REDIRECT` is `true`. Scope `access_as_user`, token version 2. It needs ARM
    `user_impersonation`, the `mcp` scope and its own scope.
  - `mcp` is the Azure MCP server. Scope `Mcp.Tools.ReadWrite`, token version 2, pre-authorizing `web` and listing it
    in `knownClientApplications`. It needs ARM `user_impersonation` and Log Analytics `Data.Read`. The known client
    makes consent to `web`, asked as `<web client id>/.default`, provision this server's service principal and its
    permissions in the consenting directory too: a client cannot be consented into a directory where a resource it
    needs is missing. Both registrations are in this tenant, as the attribute requires.
  - Each has a federated credential (subject: the object id of its identity, audience `api://AzureADTokenExchange`),
    so no client secret exists. `web` trusts `id-<env>-app` and `mcp` trusts `id-<env>-mcp`, the identity the MCP
    Container App runs as and names in `AzureAd__ClientCredentials__0__ManagedIdentityClientId` (its client id). Each
    app signs the on-behalf-of exchange with its own identity, in the directory of each user: Microsoft Learn says an
    app that trusts a managed identity reaches another tenant when it is multitenant and provisioned there, and that
    the identity and the app registration belong to the same tenant.
- Each app is declared twice in `entra.bicep` with the same `uniqueName`, because identifier URIs and the two apps'
  references to each other need an application id that exists only after creation. A uniqueName that survives an
  out-of-band delete conflicts on the next provision (restore the app or purge it from the deleted items), and a new
  app takes a short while to replicate.
- On-behalf-of has no consent screen. After `azd provision` the `postprovision` hook
  (`scripts/hooks/postprovision.sh`) grants tenant-wide admin consent for both apps and waits for replication. It
  leaves an app alone when every delegated permission the app requests already has a tenant-wide grant, so a later
  provision by someone without the role still works. A deployer needs Global Administrator, Privileged Role
  Administrator, Cloud Application Administrator or Application Administrator. Without one the hook changes nothing,
  prints the manual commands and ends with exit code 0, so `azd up` goes on to deploy. An administrator runs them in
  this order: `az ad app permission admin-consent --id <ENTRA_MCP_CLIENT_ID>`, then `az ad app permission
  admin-consent --id <ENTRA_CLIENT_ID>`. Until then every token request answers a claims challenge. A service
  principal that stays invisible or a consent that keeps failing for another reason still fails the hook.
- What users need in Azure RBAC, because every call runs as them: Reader on the resource group or subscription to browse
  and select a model, and Microsoft.CloudHealth read (included in Reader) for history. Health reports need
  `Microsoft.CloudHealth/healthmodels/entities/ingestHealthReport/action`, and Apply needs write and delete on the
  model's entities, relationships and signal definitions (for example Contributor on the group). The agent reads with
  the same rights as the user, through Monitoring Reader or Reader and Log Analytics Reader for queries.
- Outputs and web app environment: `ENTRA_TENANT_ID` (the directory the app belongs to), `ENTRA_CLIENT_ID` (web),
  `ENTRA_API_SCOPE` (`api://<web id>/access_as_user`), `MCP_SCOPE` (`api://<mcp id>/Mcp.Tools.ReadWrite`), `MCP_URL`
  (the MCP app's URL; the server answers at `/`), `FOUNDRY_AGENT_PRINCIPAL_ID` and `ENTRA_ALLOWED_TENANTS`.
  `ENTRA_MCP_CLIENT_ID` is an output only, for the hook.
- `ENTRA_ALLOWED_TENANTS` (the `entraAllowedTenants` parameter, default empty, `azd env set ENTRA_ALLOWED_TENANTS
  <id>,<id>`, then `azd provision`) lists the directory ids whose users may sign in. Empty lets every directory in. The
  app's own directory is always allowed, a personal account is let in by the id of the directory it signs in to, and
  an id of the personal-account tenant stops the app at start. A user of another directory gets 403
  `tenant_not_allowed`.
- `ENTRA_ALLOW_AZURE_CLI` (default `false`, `azd env set ENTRA_ALLOW_AZURE_CLI true`, then `azd provision`) pre-authorizes
  the Azure CLI for the `access_as_user` scope of the web app only, so an unattended check can run
  `az account get-access-token --scope <ENTRA_API_SCOPE>` as the signed-in developer and call the API with that token,
  still bounded by the developer's own Azure RBAC. It is off by default because it lets any user in the tenant script
  the API the same way; the MCP app is never pre-authorized for it, so the MCP scope stays reachable only through the
  web app's exchange.
- `ENTRA_ALLOW_LOCAL_REDIRECT` (default `false`, `azd env set ENTRA_ALLOW_LOCAL_REDIRECT true`, then `azd provision`)
  adds `http://localhost:8080/` as a redirect URI of the web app registration, so a developer can sign in to a local
  server. It is off by default because the registration accepts any directory and is reachable from the internet. An
  existing environment loses the redirect URI at its next provision unless the value is `true`.
- `AUTH_MODE=local` is what `make dev` exports: no managed identity, so no on-behalf-of. The web app acts as the
  developer's `az login` identity and nobody signs in. The app refuses this mode inside a Container App.
- Removing the old grants from an existing environment: incremental deployment does not delete the web identity's
  custom role assignments, the three custom role definitions, or the agent identity's Azure role assignments. List and
  delete them with `az role assignment list --all --assignee <principal id>` and `az role definition list
  --custom-role-only true`, then `az role assignment delete` and `az role definition delete`.

### Another directory

What a user of another directory needs the first time, because every call runs as that user:

- Consent, once per directory. The app has no verified publisher, and Microsoft Learn says that, when risk-based
  step-up consent is enabled, users cannot consent to most multitenant apps registered after 8 November 2020 that are
  not publisher verified when the app asks for more than basic sign-in and reading the user profile, in a tenant other
  than the one that holds the registration. ARM `user_impersonation` is more than that. A directory may also limit user
  consent to verified publishers and low-impact permissions, or switch it off. So an administrator of the directory
  consents for the organization (Privileged Role Administrator, Cloud Application Administrator or Application
  Administrator; Global Administrator includes them). Two ways, with the same result:
  - sign in to the app as the administrator, tick "Consent on behalf of your organization" on the consent screen and
    accept, or
  - open `https://login.microsoftonline.com/<tenant id or domain>/adminconsent?client_id=<ENTRA_CLIENT_ID>`, the
    tenant-wide admin consent URL of Microsoft Entra.
  Until then a user's sign-in answers AADSTS65001, AADSTS90094 or AADSTS90095, and the sign-in page says an administrator
  has to approve the app. A verified publisher is the way to let users consent themselves; it needs a Partner Center
  account and an app registered with a work account, and nothing here sets it.
- Azure RBAC in that directory, as in "What users need in Azure RBAC" above: Reader on the resource group or
  subscription of a health model to list and read it, more for reports and Apply. Nothing in this deployment grants it.
- A personal Microsoft account has no Azure in the personal-account tenant (`tid` `9188040d-6c67-4c5b-b112-36a304b66dad`).
  It reaches Azure through a directory where it is a member or a guest, for example the default directory that Azure
  creates when someone signs up with it. After Microsoft sign-in, the chooser can read Azure Resource Manager's membership list through a known
  guest directory if the home directory requires consent. Azure supplies the deployment tenant and ARM returns
  the account's directory memberships. If a cached guest token cannot be obtained, the chooser can use the
  existing Microsoft session in a top-level request that cannot display a consent prompt. A tenant-scoped token and a delegated Resource Graph read
  verify a workspace. Other returned memberships can be checked on selection. A guest can also enter a domain,
  directory ID or subscription ID. The web API accepts organizational
  workspace tokens and returns 403 `personal_account` for tokens issued by the personal-account tenant.
- Design Tasks stay with the app's own directory: their target is the deployment's design model.

Check this live after the first provision of this version; the tests cannot reach another directory. With a work
account of a second directory and a personal account that owns an Azure subscription:

1. `az ad app show --id <ENTRA_CLIENT_ID> --query signInAudience` and the same for `<ENTRA_MCP_CLIENT_ID>` answer
   `AzureADandPersonalMicrosoftAccount`, and `az ad app show --id <ENTRA_MCP_CLIENT_ID> --query api.knownClientApplications`
   lists the web client id. An existing environment keeps its registrations, so this also proves the in-place change
   of the audience was accepted.
2. Sign in to the app as a user of this directory: the catalog and a Task work as before.
3. Sign in as a user of the second directory before anyone consented: the sign-in answers a consent prompt or
   "approval required" (AADSTS65001, 90094 or 90095), not an error of the app.
4. As an administrator of the second directory, sign in and consent for the organization. Then `az ad sp show --id
   <ENTRA_MCP_CLIENT_ID>` in that directory finds the MCP server (the known client provisioned it), and the
   permission grants of the web app list ARM, the MCP scope and its own scope, and those of the MCP app list ARM and
   Log Analytics. If the MCP server or its grants are missing, consent to the MCP client id with the admin consent URL
   too and note it here.
5. As a user of the second directory with Reader on a subscription that holds a health model: the catalog lists it,
   the model, its live stream and its timeline open, and an Explain Task reads Azure through the MCP server. The MCP
   server's log shows no on-behalf-of failure and the token request does not answer AADSTS70025, AADSTS700211 or
   AADSTS7000112, which would mean the federated credential is not accepted across tenants.
6. Sign in with the personal account, choose its Azure directory and open the workspace. Repeat with a subscription ID
   through the manual entry field. Check that both routes open the same catalog and that refreshing keeps the selected
   directory. Sign out, choose the second directory, then open a saved link from the first. The app should identify
   the directory required by the link and offer sign-out.
7. Set `ENTRA_ALLOWED_TENANTS` to this directory's id and provision: the second directory's users get 403
   `tenant_not_allowed`, this directory's users are unaffected.

## Azure MCP server

- `src/mcp/Dockerfile` builds `azmcp` from `AZMCP_REPO` and `AZMCP_REF` (build arg defaults) on the .NET SDK image
  `AZMCP_SDK`, an exact tag such as `10.0.403`, because the floating `sdk:10.0` tag broke the build. `AZMCP_REF` is a
  commit of the branch `andre/cloudhealth-build-lean`, not the branch, so a push to the branch changes no deployed
  image. To move to a newer head, resolve it with `git ls-remote https://github.com/abossard/mcp.git
  refs/heads/andre/cloudhealth-build-lean`, set it as the default and keep `AZMCP_SDK` in step with the `sdk.version`
  in the `global.json` of that commit. The runtime is the chiseled `runtime-deps` image, with
  invariant globalization (no ICU) and a non-root user. To build another source, change the defaults in the
  Dockerfile: azd passes no build args, and an unset one would blank the default.
- The container runs `azmcp server start --transport http --outgoing-auth-strategy UseOnBehalfOf --mode all
  --namespace monitor --namespace group --read-only`. Every request needs a user token for the `mcp` app with the
  `Mcp.Tools.ReadWrite` scope; the server exchanges it for ARM and Log Analytics tokens as that user.
- Environment (`AzureAd__*`) comes from `entra.bicep` and the identity `id-<env>-mcp` as a managed identity signed
  assertion: `AzureAd__ClientCredentials__0__ManagedIdentityClientId` is that identity's client id and the `mcp`
  registration's federated credential trusts its object id. The identity holds AcrPull and nothing else (not the
  session store, not Foundry), because the server is reachable from the internet and runs a branch build.
  `AzureAd__TenantId` is `organizations`: Microsoft.Identity.Web then validates the issuer of each token
  against the `tid` it carries and runs the on-behalf-of exchange at that directory (read in its 4.6.0 source: a web
  API exchange takes the tenant of the caller's token, and a meta tenant is refused only for app-only tokens). TLS
  ends at the ingress, so HTTPS redirection is off and `X-Forwarded-Proto` is trusted. `/health` is anonymous and
  answers the availability probe. Port 8080, path `/`.
- Telemetry is off (`AZURE_MCP_COLLECT_TELEMETRY=false`): the server's exporter has no credential, Application Insights
  here accepts only Entra tokens, and product telemetry stays inside the deployment.
- External ingress, because the hosted agent calls it from Foundry's network. Every request still needs a token.
- Accepted limit: the server takes a token of any directory issued to any client app, so `ENTRA_ALLOWED_TENANTS` and
  the per-user limits, which live in the web app, do not cover this endpoint.
  - Configuration cannot close it (read at `AZMCP_REF`). The server binds the `AzureAd` section into
    Microsoft.Identity.Web 4.6.0 and builds its JWT bearer options in code. The issuer validator of
    Microsoft.IdentityModel.Validators (the same logic in 8.15.0 and 8.22.0) accepts the issuer of any `tid` under
    `organizations`, and takes `ValidIssuers` (settable as `Authentication:Schemes:Bearer:ValidIssuers`) as extra
    issuers to accept, never as a limit. Nothing checks `azp` or `tid`. A directory id as `AzureAd__TenantId` would
    admit that one directory only.
  - What it allows: someone who consents to the `mcp` app in a directory of their own and registers their own client
    calls the endpoint with their own token. They read only their own Azure (the server exchanges their token in their
    directory, and its own identity can only pull its image), but they use the one replica and skip the allow-list and
    the limits.
  - What would close it, as code in azmcp (not patched here): in `ServerStartCommand.CreateHttpHost`, an assertion on
    the `McpAccess` policy that requires `azp` (`appid` in a v1 token) to be in a configured list of client ids (the
    web app's) and, when a list is set, `tid` to be in a configured list of directory ids. Both lists would be bound
    from `AzureAd` settings that `main.bicep` fills from `ENTRA_CLIENT_ID` and `ENTRA_ALLOWED_TENANTS`.
- The first provision runs a placeholder image on the app until `azd deploy mcp` publishes the real one, so the MCP
  availability signal and the `mcp-server` entity read Unhealthy until then.
- An environment from before `id-<env>-mcp` existed: `azd provision` creates the identity and its AcrPull, changes the
  subject of the `mcp` registration's federated credential (the same `workload-identity`, in place) and moves the MCP
  app to the new identity with a new revision. From the credential change until that revision serves, the old
  revision's assertions match no credential and Tasks that read Azure fail. If the new revision cannot pull its image
  while the AcrPull assignment propagates, run `azd provision` again. The web identity keeps its grants and its
  credential, and nothing is deleted.

## MCP App Playground

[ADR 0012](../docs/adr/0012-playground-as-two-public-apps-with-a-model-as-dealer.md) has the reasons, [architecture](../docs/playground/architecture.md) the design.

- `modules/playground.bicep` takes only names and ids of existing resources, so it deploys alone. `main.bicep` wires it
  with the images `playgroundImage` and `playgroundMcpImage` and outputs `PLAYGROUND_URL`, `PLAYGROUND_MCP_URL`,
  `SERVICE_PLAYGROUND_NAME` and `SERVICE_PLAYGROUND_MCP_NAME`.
- The Cosmos DB account is serverless with local auth and public network access off. Only `id-<env>-playground-mcp`
  reads it, through the Data Contributor data role. `id-<env>-playground` (the public host) can pull its image and nothing else.
- The private endpoint takes the last two free addresses of `snet-private-endpoints` (a /29). Another private endpoint
  needs a wider subnet in `foundation.bicep`.
- `azd up` provisions and deploys it with the rest. `azd deploy playground playground-mcp` redeploys only the two apps.
- Logs are JSON lines on stdout in `ContainerAppConsoleLogs_CL`. Follow one click with its trace id: `ContainerAppConsoleLogs_CL | where Log_s has "<trace>"`.

## Deploying

For a first deployment, follow [Get started from scratch](../README.md#get-started-from-scratch).

- `azd up` provisions and deploys. `azd provision` changes infrastructure and then grants admin consent, unless the
  grants exist or the deployer lacks the role (Sign-in and on-behalf-of). `azd deploy` publishes the web and MCP images,
  then runs the agent deploy hook.
- The `predown` hook (`scripts/hooks/predown.sh`) deletes the activity log diagnostic setting `diag-<env>-activity`
  before `azd down`. A subscription-scope setting is not in the resource group, so `azd down` would leave it pointing at
  the deleted workspace and holding one of the subscription's five slots. The hook ends with 0 when the setting is
  already gone, and fails when it cannot be read or deleted. Run it alone with `azd hooks run predown`; `azd provision`
  creates the setting again.
- azd sets `AZURE_PRINCIPAL_ID`, the deployer who becomes Foundry Project Manager.
- The subscription-scope module is deployed as `subscription-monitoring-<region>`. A deployment record's name is bound to
  its region, so a bare name collides with an environment in another region (`InvalidDeploymentLocation`).
- Optional azd environment values: `AZURE_MODEL_CAPACITY`. Set by the deploy hooks: `SERVICE_WEB_IMAGE_NAME`,
  `SERVICE_MCP_IMAGE_NAME` (azd, after `azd deploy`) and `FOUNDRY_AGENT_PRINCIPAL_ID` (the agent deploy script).
- Do not provision this template over an environment created by an older version: its region, its Container Apps
  environment (the VNet cannot be added, changed or removed in place) and its health model entities cannot be updated
  in place, and incremental deployment does not delete entities or relationships removed from Bicep. Use a new azd
  environment.
- Inspect any existing environment before provisioning. Saved Designer layouts and portal edits to Bicep-defined
  entities are overwritten.

## Designer layout round-trip

The `canvasPosition` values in `health-model-entities.bicep` are the saved layout. After Arrange or manual
positioning, save in Designer, export `hm-<env>` as Bicep, and copy the final coordinates into the module.
Otherwise the next provision restores the old positions. Coordinates prove placement, not readability.

```bash
az group export --subscription <sub> --name rg-<env> \
  --resource-ids <model-id> --export-format bicep --include-parameter-default-value
```

## Verifying

```bash
BASE="https://management.azure.com/subscriptions/<sub>/resourceGroups/rg-<env>/providers/Microsoft.CloudHealth/healthmodels"

az rest --subscription <sub> --method get --url "$BASE?api-version=2026-05-01-preview" # two models
az rest --subscription <sub> --method get --url "$BASE/hm-<env>/entities?api-version=2026-05-01-preview" # 15 plus discovered
az rest --subscription <sub> --method get --url "$BASE/hm-<env>/relationships?api-version=2026-05-01-preview" # 16 plus discovered
```

- An entity's `properties.healthState` is `Unknown` until its first evaluation, a few minutes after deployment.
- Follow `nextLink`: relationship pages hold 50.
- Missing data is not a successful check. Take two samples at least five minutes apart and require each signal's
  `reportedAt` to advance.
