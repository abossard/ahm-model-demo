# Development

## Start here

Run `azd up` from the repository root for first-time setup.
It provisions Azure, deploys the web app and creates the hosted agent. See the [README](../README.md#get-started-from-scratch).

## Prerequisites

- macOS, Linux or WSL.
- Azure CLI (`az`), Azure Developer CLI (`azd`), Git, Bash, `make`, `jq` and `curl`.
- You do not need Docker: `azd` builds the web image remotely and the `postdeploy` hook builds the agent image in the container registry.
- For local development: [Node.js](https://nodejs.org/en/download) (the web image builds the UI on Node 26, see [Dockerfile](../src/web/Dockerfile))
  and [uv](https://docs.astral.sh/uv/getting-started/installation/), which installs Python 3.14.
- Sign in with `az login` and `azd auth login` using the same account and tenant. The `postdeploy` hook calls `az` as that account.
- You need permission to create resources, custom roles and role assignments in the subscription. Owner covers it.
  [Hosted agent deploy](../infra/README.md#hosted-agent-deploy) lists what the hook needs on top.
- Quota for the model deployment. The check is in [Foundry](../infra/README.md#foundry).
- The app lists every health model the signed-in user can read, in every subscription of their directory. A user of another directory needs [an administrator's consent](../infra/README.md#another-directory).

## Commands

| Command | Purpose |
|---------|---------|
| `make deps` | Create `.venv-health-ui` (Python 3.14) with the web app requirements. Install the UI packages when `src/web/ui/node_modules` is missing. |
| `make ui` | Run `make deps`, then build the UI into `src/web/ui/dist`. |
| `make onboarding-tour` | Regenerate the [Orders onboarding guide](onboarding/tour/README.md) with browser screenshots, GIFs and excerpts from the local fixture. Requires `ffmpeg` on your path. |
| `make dev` | Run `make ui`, then serve the web app at http://127.0.0.1:8080 against the selected azd environment. `WEB_PORT` changes the port. |
| `make dev-local` | Run `make ui`, then serve the web app at http://127.0.0.1:8080 in offline mode without Azure sign-in. `WEB_PORT` changes the port. |
| `make env` | Print the variables `make dev` exports. They include the Application Insights connection string. |
| `azd hooks run postup` | Print the web app links again. |
| `azd hooks run postdeploy` | Build the agent image if its tag is new, create an agent version when the definition changed and grant any missing read roles. |

Keep `.azure/` and printed connection settings out of commits.

## Run the web app locally

After `azd up`, run `make dev`. To use another existing environment, run `azd env select <environment>` first.

- `scripts/local-env.sh` exports seven variables from the selected environment and sets `SESSIONS_CONTAINER_URL=memory:`.
  It stops with `LOCAL_ENV_FAIL` when you have not selected an environment (`azd env select <name>`)
  or an output is missing (`azd provision` writes the outputs back).
- Sessions stay in process memory and a restart clears them. The session store takes only private endpoint traffic,
  so a local run cannot reach it ([Session store](../infra/README.md#session-store)).
- `make dev` signs nobody in (`AUTH_MODE=local`). To sign in to a local server on port 8080 with Entra, add
  `http://localhost:8080/` to the deployed web app registration: `azd env set ENTRA_ALLOW_LOCAL_REDIRECT true`, then
  `azd provision`. It is off by default because that registration accepts any directory. Set it back to `false` and
  provision again when you are done.
- The app runs as your `az login` identity. For the agent and the health models your account needs the access Bicep gives the web identity ([infra/README.md](../infra/README.md)):
  - Foundry Agent Consumer on the Foundry project
  - the health model roles
- Tasks run on the deployed agent and Apply writes live health models. [Without Azure](#without-azure) avoids that.

### Without Azure

For the illustrated builder tour, run `make onboarding-tour` from the repository root. It drives Chromium through the local fixture and writes the guide and media to `docs/onboarding/tour/`. To edit the instructions, change the [guide template](../src/web/ui/onboarding/guide.md). The [builder capture](../src/web/ui/onboarding/builder.ts) and [tour capture](../src/web/ui/onboarding/tour.ts) choose the screens and read the quoted text from their controls.

The **Onboarding tour** GitHub Actions workflow runs on relevant pushes to `main` or through **Run workflow**. Its run summary lists the guide and media under **Artifacts** for download and review. [Workflow runs](https://github.com/abossard/ahm-model-demo/actions/workflows/onboarding-tour.yml)

For a standalone example of inline **Show me** buttons, use the local playground. It includes a detail dialog, view navigation and a two-step walkthrough. [Show me design and playground](../src/web/ui/src/showMe/README.md)

`FOUNDRY_PROJECT_ENDPOINT=fake:` replaces the hosted agent with a scripted agent that returns a canned result per Task type.
It also replaces health model reads and writes with two fixture models named by `HEALTH_MODEL_NAME` and `HEALTH_MODEL_DESIGN_NAME`.
The app accepts health reports and drops them.

Run `make dev-local` to build the UI and start the web app without Azure sign-in.
It sets `AUTH_MODE=local`, `SESSIONS_CONTAINER_URL=memory:`, and `FOUNDRY_PROJECT_ENDPOINT=fake:`.
Open these local addresses after the server starts:

- V1 builder: `http://127.0.0.1:8080/builder?version=v1`
- V2 builder: `http://127.0.0.1:8080/builder?version=v2`
- V3 builder: `http://127.0.0.1:8080/builder?version=v3`
- V3 Round 4 compositions: `http://127.0.0.1:8080/builder?version=v3&composition=r4-1` through `r4-6`

Set `WEB_PORT` to use another port.
Set `FIXTURE_LIVE_SECONDS=60` and `HUB_POLL_SECONDS=2` before `make dev-local` to make the fixture model change over time.
Without those two variables, the fixture model stays static, as the tests expect.

The connection string sends telemetry to a closed local port, so nothing leaves the machine. The Azure Monitor exporter logs warnings.
`scripts/local-env.sh` (`--offline`) and `src/web/ui/playwright.real.config.ts` use the same values: change both together.

## Run the agent locally

[src/agent/README.md](../src/agent/README.md) has the steps: set five variables, start the agent on port 8088 against the deployed MCP server and send a Task with `curl`.

- You need `uv` and `az login`. `azmcp` is built in the registry from `src/mcp`, not on your machine.
- The web app reaches the agent only through the Foundry project endpoint, so a local agent takes `curl` requests. To use an agent change in Tasks, ship it with `azd hooks run postdeploy`.
- The image tag hashes the agent sources. An unchanged tag skips the build.
  See [Hosted agent deploy](../infra/README.md#hosted-agent-deploy).

## Checks

```bash
.venv-health-ui/bin/python -m unittest discover -s tests
npm --prefix src/web/ui run typecheck
npm --prefix src/web/ui test
npm --prefix src/web/ui run e2e -- --project=chromium
npm --prefix src/web/ui run e2e -- --config playwright.real.config.ts
uv run --project src/agent python -m unittest discover -s src/agent/tests
az bicep build --file infra/main.bicep --stdout > /dev/null
```

- The Python suite needs `.venv-health-ui` (`make deps`). It covers the web app and the infrastructure; `tests/test_infra.py` compiles `infra/main.bicep`.
- The e2e suite builds the UI, serves it with `vite preview` and stubs the API, so it needs no Azure. The stubs answer `GET /api/config` as `local`: nobody signs in.
  `tests/entra.spec.ts` runs the real MSAL library through the redirect flow against a stand-in for the Entra endpoints, under the policy the web app sends: Microsoft sign-in, silent delegated access checks for each directory, refresh and logout, guest access, and opening a saved link from another directory.
  Playwright needs its browser once: `npm --prefix src/web/ui exec playwright -- install chromium`.
- The real-backend run (`tests/real-backend.spec.ts`, 21 tests) builds the UI and starts uvicorn in the offline mode above on a free port.
  It drives the real web app with the scripted agent and the fixture models, so the run stubs nothing and reaches nothing in Azure. It needs `.venv-health-ui` (`make deps`).
- The agent suite skips the test that starts the real `azmcp` unless `AZMCP_PATH` points to one. Run `make build-local-mcp` (or `scripts/build-local-mcp.sh`) to build `.local/azmcp/azmcp` from a local `mcp` checkout (`MCP_SOURCE_DIR`), then pass `AZMCP_PATH="$PWD/.local/azmcp/azmcp"`.

For graph or workspace changes, run targeted browser checks before the full suite:

```bash
npm --prefix src/web/ui run e2e -- tests/adaptive-graph.spec.ts tests/graph-ux.spec.ts tests/spa.spec.ts tests/workspace.spec.ts --project=chromium
```

`tests/visual-c1.spec.ts` checks text containment and overlap across the layouts. It saves light and dark screenshots
and measured reports in `.playwright-mcp/visual-c1/`.
`tests/workspace-visual.spec.ts` saves light and dark screenshots of the Session workspace and phone screenshots in `.playwright-mcp/workspace/`.
They are evidence for review: no assertion compares pixels.

## Live Playwright checks

Use the live config in `src/web/ui/playwright.live.config.ts` for read-only checks of a deployed app:

```bash
LIVE_BASE_URL=https://<deployed-web-app-url> \
npm --prefix src/web/ui run e2e -- --config playwright.live.config.ts
```

- It runs only `@live-readonly` tests: the shell and its policy, the catalog, every model, layouts, search, the selected entity above the timeline, the Sessions workspace,
  finished Tasks, addresses, light and dark and a phone width. They change nothing and cost no model tokens. Each fails on a console error,
  a security policy violation, a failed request or an unhandled rejection. None clicks Apply.
- `@live-mutation` tests run only with `LIVE_INCLUDE_MUTATION=1`. They send a health report with a 1 minute expiry on `LIVE_REPORT_ENTITY`
  (default `session-storage`), create a Session and run an Explain Task, which costs model tokens.
- The config needs `LIVE_BASE_URL` and has no default.
- A deployment in Entra mode needs a signed-in browser, which cannot be had unattended. `LIVE_STORAGE_STATE` names a Playwright storage state saved after
  a sign-in; without it every live test skips and says why. A deployment without sign-in needs neither.
- The default config ignores `tests/live-experience.spec.ts` and `tests/real-backend.spec.ts`.

## Playground

The [MCP App Playground](playground/architecture.md) is a Node 24 workspace in `src/playground`. It needs no Azure to run.

| Command | Purpose |
|---------|---------|
| `npm ci --prefix src/playground` | Install from the lockfile. |
| `npm run dev --prefix src/playground` | MCP server on 8091, host server on 8090, vite on 5273. Memory store, fake dealer. |
| `npm run typecheck --prefix src/playground`, `npm test --prefix src/playground` | Checks of every package. |
| `make playground-up` | Docker Compose: both images and the Cosmos DB emulator, as they run in Azure. Needs Docker. |

- Host server logs are JSON lines. Every wire message is one line with `msg: "wire"`, its `trace` and its `sid`.
- `curl -N 'http://localhost:8090/debug/stream?sid=<tab id>'` follows the events the drawer shows.

## Local limits

- `make dev` has no auto-reload. Restart it after a change; it rebuilds the UI on start.
- `make deps` stops with `VENV_MISMATCH` when `.venv-health-ui` runs another Python than 3.14. Remove the directory and run `make deps` again.
- The local web app never calls a local agent. Tasks in the UI run on the deployed agent or on the scripted one.
