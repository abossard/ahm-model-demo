# decgenui-lab

A standalone workbench for declarative generative UI backed by a dedicated Microsoft Foundry hosted agent and durable per-session state.

- **Session:** enter a prompt for any user domain, submit generated forms or action buttons, inspect canonical stored state, and recover committed revisions across browser reloads or session restarts.
- **Foundations:** inspect the six catalog primitives (`LayoutGrid`, `Card`, `Metric`, `DataTable`, `ActionButton`, `InputForm`), an ID-based nested tree, and sample patches.
- **Experiments:** optional isolated replay and A2UI v1.0 player. Primary startup and the Session tab do not load or require the replay fixture.
- **A2UI Model Builder:** an agent builds an Azure health model from real resources on one A2UI v1.0 surface. A milestone strip, a workplace and a chat rail stay in view. Open `/#a2ui-builder` for the tab.

```text
src/decgenui-lab/
  DecGenUiLab.sln
  core/                    Shared UiCatalog, PatchTree, StateTransaction, and TurnEngine
    A2ui/                  Pure A2UI model-builder modules: state reducer, CloudHealth compiler, protocol validator, surface reducer
  agent/                   .NET 11 Foundry hosted agent (Responses 2.0.0 + FoundryStateStore)
    A2ui/                  A2UIBuilderAgent model loop: prompt, tool executor, Foundry builder session store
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

The script exports `AZURE_SUBSCRIPTION_ID` and `AZURE_RESOURCE_GROUP` from the azd environment. The A2UI builder reads that one resource group, read-only, with your Azure CLI identity. Set `A2UI_AGENT_NAME` to run the builder on its own hosted agent in `foundry` mode.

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

The `postdeploy` hook runs `deploy/deploy-agent.sh`, which builds `decgenui-agent` with `az acr build --platform linux/amd64`, attaches `decgenui-agent-egress`, verifies the policy attachment, and waits for `active` status. When `A2UI_AGENT_NAME` is set, the script deploys a second hosted agent with that name from the same image.

## Access key

Set `DECGENUI_ACCESS_KEY` to put the UI and the API behind one shared secret. When it is empty, the app is open.

- `GET /healthz` stays open for probes.
- A link with `?key=<secret>` sets the `decgenui_access` cookie (`HttpOnly`, 30 days) and redirects to the same URL without `key`.
- A script sends the `X-Access-Key: <secret>` header.
- Any other request gets `401`.

## Validate

```sh
cd src/decgenui-lab
dotnet test DecGenUiLab.sln
python3 tools/verify_a2ui.py --verify-vendored   # offline: vendored schemas and the health builder catalog
npm --prefix frontend run build
npm --prefix frontend test
npm --prefix frontend run e2e
uv run --with jsonschema --with referencing python3 tools/verify_a2ui.py --catalog
npm --prefix frontend run e2e:health-graph
```

The health graph catalog (`HealthGraphCanvas`, `HealthEntityNode`, `HealthSignalRow`, `HealthRelationshipEdge`) has a harness that needs no backend.

A canvas holds its cards in `children`, and a card holds its signal rows in `children`. `edges` holds the edges of the canvas. Each list is an array of component ids or a template over a data list.

- `nodes` on a canvas and `signals` on a card are aliases of `children`. They keep an earlier surface valid. Set `children` or its alias, never both.
- A canvas needs one list of cards, in `children` or in `nodes`. `edges` is optional and has no alias.
- The catalog, `verify_a2ui.py`, the server reducer and the browser engine reject a list that is set twice and a canvas without a list. The reducer and the engine return `GRAPH_INVALID`.
- The canvas draws neither list of a conflict and reports `LIST_CONFLICT`. It draws no card for a canvas without a list and reports `MISSING_LIST`.
- Every field that changes reads a literal, an `@path` binding or a function call. A card with a `position` stays there. A canvas with a `moveAction` reports where the user drops a card.
- The A2UI builder workspace draws a `HealthGraphCanvas` of a surface with the same canvas. It loads the canvas when a surface first holds one.
  A card selection or a drop goes to the agent as an action with the `entityId`, and for a drop the `position`, in its context.

- `harness:health-graph` serves the harness at `http://localhost:5183/?harness=health-graph`. Each scene applies A2UI patches one step at a time.
  The steps add, move, reparent and remove a card. More steps change a state, a signal and a label. Other steps remove one signal row or one edge, show a Deleted card, and collapse a card.
  The scene "Lists that are set twice" sets a list and its alias, then mends and breaks the lists with patches.
  Add `&spelling=aliases` to the address to write every list with its alias.
- `e2e:health-graph` is the only command that runs `e2e/health-graph-catalog.spec.ts`. The default `e2e` command ignores that spec.
  The spec runs twice: the `chromium` project spells the lists with `children`, and the `chromium-aliases` project spells them with the aliases.
  The spec measures the harness in Chromium and scans each card with axe-core in the light and dark themes. It also drags a card and checks the move action.
  It saves the screenshots of the `chromium` project to `LAB_SCREENSHOT_DIR`, or to `frontend/test-results/health-graph`.
- `verify_a2ui.py --catalog` checks the catalog against the frozen Draft 2020-12 schemas. It also checks the catalog against `CatalogDocument` in `health-builder-wire.schema.json`.
  A component that only one of them lists fails the check. The command needs no server.
  `--verify-vendored` also checks the eight health components and the graph surfaces that the catalog accepts and rejects.

## Wire contracts

| Endpoint | Contract |
| --- | --- |
| `GET /healthz` | Returns `{"status":"ok","agentMode":"..."}`. |
| `GET /api/catalog` | Returns `shared/component-catalog.json`. |
| `POST /api/sessions` | Issues a signed `HttpOnly` owner cookie (`decgenui_owner`), creates a Foundry conversation in Foundry mode, and returns `sessionId`, `conversationId`, and `revision: 0`. |
| `GET /api/sessions/{sessionId}` | Runs a detached `store: false` `get_session` call without attaching `conversationId` and returns committed `revision`, `etag`, `state`, `uiSpec`, and `history` (or `404` for absent or foreign sessions). |
| `POST /api/sessions/{sessionId}/turns` | Accepts `{ turnId, kind: "prompt" \| "action", prompt?, actionId?, payload?, expectedRevision, conversationId? }`. Returns `409 Conflict` on stale revisions, `502 Bad Gateway` on failed validation with zero state writes, or `200 OK` `application/x-ndjson` RFC 6902 patches (`add`, `replace`, `remove`) with `X-Session-Revision` and `X-Session-Etag` headers. |
| `GET /api/fixtures/reviewed-plan*` | Optional isolated fixture routes used only by the Experiments tab. |


## A2UI model builder

The builder routes live under `/api/a2ui-builder` and follow `shared/a2ui/health-builder-wire.schema.json`. They never touch the legacy `/api/sessions` routes. The hosted agent tells the two apart by `agentRoute`: no route runs the RFC 6902 `TurnEngine`, and `a2ui-builder` runs `A2UIBuilderAgent`.

| Endpoint | Contract |
| --- | --- |
| `GET /api/a2ui-builder/catalog` | Returns the health builder catalog. |
| `GET /api/a2ui-builder/workloads` | Returns the starter workloads, plus `defaultAzureScope` when `AZURE_SUBSCRIPTION_ID` and `AZURE_RESOURCE_GROUP` are set. |
| `GET /api/a2ui-builder/azure/default-scope` | Returns the default Azure scope, or `404`. |
| `GET /api/a2ui-builder/azure/resource-groups` | Lists Azure resource groups readable by `DefaultAzureCredential` when `A2uiBuilder:AllowAnyScope` is `true`, or returns only the default scope when `false`. |
| `GET /api/a2ui-builder/azure/resources?subscriptionId=&resourceGroup=` | Lists a resource group read-only. Resources of type `Microsoft.CloudHealth/healthmodels` (and all `Microsoft.CloudHealth/*` resources) never appear. Discovery works only for the default scope, unless `A2uiBuilder:AllowAnyScope` is `true`. `subscriptionId` is a GUID with hyphens. `resourceGroup` has 1 to 90 characters and does not end with `.`. Any other value returns `400`. An Azure sign-in, network or reply failure returns `502`. |
| `POST /api/a2ui-builder/sessions` | Takes `{ workloadId }` or `{ customScope }` and returns `201` with a valid revision-0 snapshot. |
| `GET /api/a2ui-builder/sessions/{sessionId}` | Returns the snapshot, or `404` for an absent or foreign session. |
| `POST /api/a2ui-builder/sessions/{sessionId}/turns` | Takes `{ turnId, expectedRevision, message }`, where `message` is a renderer-to-agent `action` or `error`. Returns `200` with the A2UI messages and the snapshot, `409` on a stale revision, or `502` after the repairs fail. A failed turn writes nothing. Only the latest committed `turnId` replays, and a replay does not call the model. An earlier `turnId` returns `409` with the current revision and ETag. |
| `POST /api/a2ui-builder/sessions/{sessionId}/turns/stream` | The same turn as SSE: `progress`, `a2ui_message`, `assistant_reply`, then `committed`. A failure is a `failed` or `conflict` event. |
| `GET /api/a2ui-builder/sessions/{sessionId}/transcript[?direction=]` | NDJSON. Without `direction`, each line is `{ direction, turnId, revision, message }`. With `agent_to_renderer` or `renderer_to_agent`, each line is the raw A2UI message. A session keeps at most 2000 entries: the opening `createSurface` and the newest ones. |

`tools/verify_a2ui.py --builder-transcript <file|url> --builder-model <file|url>` checks both transcript directions against the pinned upstream A2UI v1.0 schemas and the health builder catalog, and the compiled model against `model-resources.schema.json`. The transcript check also rejects a second `createSurface`, a data model root other than `/draft` and `/ui`, any message after `deleteSurface`, and `callRendererFunction`. Add `--offline` to use the vendored copies.

### Builder tab

`frontend/src/a2ui/` holds the fourth tab. Pure modules do the work. Thin React modules show it.

| Module | Job |
| --- | --- |
| `contracts.ts` | Zod schemas of the wire, the canonical state, the catalog and the A2UI v1.0 messages. |
| `surfaceEngine.ts` | JSON Pointer, root ownership, message application, bindings, `@checks` and the 14 Basic Catalog functions. It does no I/O. |
| `actions.ts` | Renderer-to-agent `action` and `error` messages, and the plan of a button press or selection. |
| `api.ts` | Typed HTTP and SSE client of the routes above. |
| `store.ts` | One Zustand store. One turn runner sends actions and chat. It saves the session in local storage and in `#a2ui-builder=<sessionId>`. |
| `A2uiSurface.tsx`, `BasicCatalogRenderer.tsx`, `HealthCustomComponents.tsx` | The renderers of the surface. |
| `A2uiBuilderWorkspace.tsx`, `BuilderChatRail.tsx`, `a2uiBuilder.css` | The layout: milestone strip, workplace, persistent chat rail. |

The browser writes only below `/draft` and `/ui`. The server owns every other data model root. Each turn sends `expectedRevision`. A stale revision shows a banner with a reload button. The surface shows agent text as text and never as markup. The nested graph canvas also draws the `HealthModelPreview` in `HealthCustomComponents.tsx`, in the dark theme, from `/model` and `/diff`. A click on a card selects that entity in the Changes tab and sends the `selectAction` of the preview with `context.id`. The browser flow is in `frontend/e2e/a2ui-builder.spec.ts` and uses mocked routes.
