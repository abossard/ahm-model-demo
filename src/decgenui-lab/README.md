# decgenui-lab

A standalone workbench for declarative generative UI backed by a dedicated Microsoft Foundry hosted agent and durable per-session state.

- **Session:** enter a prompt for any user domain, submit generated forms or action buttons, inspect canonical stored state, and recover committed revisions across browser reloads or session restarts.
- **Foundations:** inspect the six catalog primitives (`LayoutGrid`, `Card`, `Metric`, `DataTable`, `ActionButton`, `InputForm`), an ID-based nested tree, and sample patches.
- **Experiments:** optional isolated replay and A2UI v1.0 player. Primary startup and the Session tab do not load or require the replay fixture.

```text
src/decgenui-lab/
  DecGenUiLab.sln
  core/                    Shared UiCatalog, PatchTree, StateTransaction, and TurnEngine
    A2ui/                  Pure A2UI model-builder modules: state reducer, CloudHealth compiler, protocol validator, surface reducer
  agent/                   .NET 11 Foundry hosted agent (Responses 2.0.0 + FoundryStateStore)
  backend/                 ASP.NET Core BFF API, signed owner cookie, static UI host
  backend.Tests/           HTTP contract, concurrency, rollback, and isolation tests
  frontend/                React workspace, pure patch engine, Vitest, Playwright E2E
  shared/                  Generated component-catalog.json shared across UI, BFF, and agent
    a2ui/                  Vendored A2UI v1.0 and CloudHealth schemas, copied to a2ui/ beside each build output
  infra/                   Standalone Bicep template for ca-<env>-decgenui and egress policy
  deploy/                  Idempotent ACR build and Foundry hosted agent deploy script
  scripts/                 Local run helper with DefaultAzureCredential
  azure.yaml               Standalone azd manifest (`azd -C src/decgenui-lab up`)
```

## Run locally with DefaultAzureCredential

Use the .NET 11 SDK (`global.json` pins `11.0.100`), Node.js 22+, and an authenticated Azure CLI (`az login`).

```sh
# Against the deployed Foundry hosted agent (decgenui-agent)
src/decgenui-lab/scripts/run-local.sh foundry

# Against a local DecGenUiLab.Agent process on port 8088 calling Foundry gpt-54-mini
src/decgenui-lab/scripts/run-local.sh local-container
```

Open `http://localhost:5173`. Vite proxies `/api` and `/healthz` to `http://127.0.0.1:5081` on the same origin so the `HttpOnly` signed owner cookie stays active across requests.

## Deploy to Azure with azd up

`src/decgenui-lab/azure.yaml` deploys into the existing resource group (`rg-<env>`) without changing root `azure.yaml`, `health-model-agent`, or `ca-<env>-web`.

```sh
# Seed the lab azd environment from the root repo's active azd environment, then deploy:
src/decgenui-lab/scripts/prepare-azd-env.sh
azd -C src/decgenui-lab up
```

`infra/main.bicep` provisions:
- `decgenui-agent-egress`: deny-by-default Foundry `raiPolicies` rule allowing only the Foundry account hosts.
- `id-<env>-decgenui`: user-assigned Managed Identity with `AcrPull` and `Foundry Agent Consumer`.
- `ca-<env>-decgenui`: single-origin Container App serving the Vite bundle and the ASP.NET Core BFF on port `8080`.

The `postdeploy` hook runs `deploy/deploy-agent.sh`, which builds `decgenui-agent` with `az acr build --platform linux/amd64`, attaches `decgenui-agent-egress`, verifies the policy attachment, and waits for `active` status.

## Validate

```sh
cd src/decgenui-lab
dotnet test DecGenUiLab.sln
npm --prefix frontend run build
npm --prefix frontend test
npm --prefix frontend run e2e
```

## Wire contracts

| Endpoint | Contract |
| --- | --- |
| `GET /healthz` | Returns `{"status":"ok","agentMode":"..."}`. |
| `GET /api/catalog` | Returns `shared/component-catalog.json`. |
| `POST /api/sessions` | Issues a signed `HttpOnly` owner cookie (`decgenui_owner`), creates a Foundry conversation in Foundry mode, and returns `sessionId`, `conversationId`, and `revision: 0`. |
| `GET /api/sessions/{sessionId}` | Runs a detached `store: false` `get_session` call without attaching `conversationId` and returns committed `revision`, `etag`, `state`, `uiSpec`, and `history` (or `404` for absent or foreign sessions). |
| `POST /api/sessions/{sessionId}/turns` | Accepts `{ turnId, kind: "prompt" \| "action", prompt?, actionId?, payload?, expectedRevision, conversationId? }`. Returns `409 Conflict` on stale revisions, `502 Bad Gateway` on failed validation with zero state writes, or `200 OK` `application/x-ndjson` RFC 6902 patches (`add`, `replace`, `remove`) with `X-Session-Revision` and `X-Session-Etag` headers. |
| `GET /api/fixtures/reviewed-plan*` | Optional isolated fixture routes used only by the Experiments tab. |

