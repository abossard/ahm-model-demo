# decgenui-lab

A standalone workbench for declarative generative UI. The credential-free mock
replays a reviewed Azure health-model plan. Neither the lab nor the mock makes
Azure writes. Vite builds the React client, which calls ASP.NET Core directly;
there is no Node.js API, proxy, or middleware.

- **Foundations:** five catalog primitives, an ID-based nested tree, and its
  individual patches. Click the sample button to trace a real HTTP action.
- **Compositions:** multi-select resources, select or edit an answer, and
  review the proposed topology, changes, and signal evidence before a local
  confirmation. The generated canvas can also initiate the review actions.
- **Experiments:** replay the same fixture and inject a malformed or
  catalog-invalid record after a valid preview. Compare with the clean replay
  and step through the independent A2UI 1.0 surface.

```text
src/decgenui-lab/
  DecGenUiLab.sln
  backend/                 ASP.NET Core API, stream validation, and fixture
  backend.Tests/           HTTP contract tests
  frontend/
    src/                   React workspace, Zustand, typed catalog and renderer
      debug/               Trace inspector and A2UI player
      health/              Health-model builder, topology, and diff
    scripts/               Catalog exporter and drift check
    e2e/                   Browser tests and screenshot capture
  shared/                  Generated catalog used by .NET
  tools/                   Fixture export and upstream A2UI conformance check
```

## Run it locally

Use the .NET 8 SDK and Node.js 22.12+ (or 20.19+ on the Node 20 line). The
projects are checked in: initialize them from the repository root with
`dotnet restore src/decgenui-lab/DecGenUiLab.sln` and
`npm --prefix src/decgenui-lab/frontend ci`, not with a new-project generator.

```sh
# Terminal 1
dotnet run --project src/decgenui-lab/backend --no-launch-profile -- --urls http://127.0.0.1:5081

# Terminal 2
npm --prefix src/decgenui-lab/frontend run dev
```

Open `http://localhost:5173`. Set `VITE_API_BASE_URL` before starting Vite
or building if the API is elsewhere, and set `Cors:Origins` in the backend to
allow the frontend's matching origin. The offline mock accepts the prepared
answer and the exact fixture resource set; you can edit the input and see why
other combinations are rejected. Confirmation is a receipt for the reviewed
fixture revision, not a persisted deploy operation.

## Validate

Run the browser suite with both dev servers stopped; Playwright starts its own.
It writes screenshots to `frontend/test-results` by default. Set
`LAB_SCREENSHOT_DIR` to an absolute directory to collect them elsewhere.

```sh
dotnet test src/decgenui-lab/DecGenUiLab.sln
npm --prefix src/decgenui-lab/frontend run build
npm --prefix src/decgenui-lab/frontend test
cd src/decgenui-lab/frontend
npx playwright install chromium
npm run e2e
```

## Wire contracts

```sh
base=http://127.0.0.1:5081
curl --no-buffer "$base/api/generate-ui" --json '{"prompt":"Preview the reviewed health model"}'

curl -fsS "$base/api/fixtures/reviewed-plan" |
  jq -c '{actionId:"preview-revision",payload:{resourceIds:[.resources[].id],answer}}' |
  curl -fsS "$base/api/ui-action" --json @-

curl --no-buffer "$base/api/fixtures/reviewed-plan/a2ui"
```

| Endpoint | Contract |
| --- | --- |
| `POST /api/generate-ui` | Accepts `{"prompt":"..."}`. Flushes one RFC 6902 operation per `application/x-ndjson` line, without SSE wrappers. A new stream starts from `{"root":"","elements":{}}`. |
| `GET /api/fixtures/reviewed-plan` | Returns the fixture resources, prepared answer, before/after previews, and expected model diff. |
| `GET /api/fixtures/reviewed-plan/patches` | Returns the same initial mock transcript for replay, independent of the configured chat provider. |
| `POST /api/ui-action` | Accepts `{"actionId":"...","payload":{...}}`. `preview-revision` checks the fixture's exact resource IDs and prepared answer; it returns a revision ID, replace patches, and the domain diff. `confirm-revision` accepts `{"revision":"..."}` and returns a local receipt (409 for an unknown or stale ID). `acknowledge` returns a local receipt without a diff. |
| `GET /api/fixtures/reviewed-plan/a2ui` | Exports a read-only [A2UI v1.0](https://a2ui.org/specification/v1.0-a2ui/) transcript using Basic Catalog `Column` and `Text` and a separate surface data model. It uses the canonical `root` component and updates the data model from before to after. |

The generation route accepts `add /elements/<id>`, `replace /elements/<id>`, and one `add /root`. It validates each complete record before flushing it. Invalid output gets a 502 before the first patch or an interrupted response after streaming starts; a rejected record is never sent to the renderer. Requests can cancel generation by closing the connection.

`useUIStream` targets the JSON Patch endpoint directly without passing a
previous spec. `shared/component-catalog.json` is exported from React's Zod
catalog with `npm --prefix src/decgenui-lab/frontend run catalog:export`. The
frontend build checks it for drift, and .NET reads it at startup for both
prompt construction and props validation.

The A2UI boundary is not a renamed JSON Patch stream. The player targets the
[pinned v1.0 wire schemas](https://github.com/a2ui-project/a2ui/tree/e832da6f4c03324164b0ce31fb73533c7ebb428d/specification/v1_0/json)
and [Basic Catalog](https://github.com/a2ui-project/a2ui/tree/e832da6f4c03324164b0ce31fb73533c7ebb428d/catalogs/basic/v1)
for read-only replay; it does not implement native client actions, function
calls, or protocol negotiation. With the lab running and `jsonschema` installed
in a Python environment, run `python src/decgenui-lab/tools/verify_a2ui.py`
to validate the endpoint and an independent upstream example.

The offline fixture is derived from the existing builder preview compiler and `tests/test_builder_plan.py`. With the web test environment from [`docs/development.md`](../../docs/development.md), regenerate it using `.venv-health-ui/bin/python src/decgenui-lab/tools/export_reviewed_plan.py`. Python is not needed to run the API or the .NET tests.

## Design boundaries

| Functional requirement | Catalog + patch runtime | Reviewed plan + action contract | Replay + instrumentation |
| --- | :---: | :---: | :---: |
| Render and explain a nested tree | X | | |
| Review and confirm a health-model revision | X | X | |
| Reproduce and diagnose a failed revision stream | X | X | X |

The lower-triangular dependency direction is intentional. Components don't
know about transport or validation. The reviewed-plan fixture has no renderer
dependencies. Replay consumes the same catalog and review contract without
changing either.

The lab is a developer tool for reading the messages beside the UI. Design
dials: Energy 1, Rhythm 2, Motion 1. The dark background separates diagrams
and raw data. Green shows the current selection and the main action. Amber
identifies rejected records and changes. Monospace text distinguishes IDs
and protocol records from instructions. The diagram uses a grid to show entity
positions from the demo model. Replay advances only after a user starts it.

Use short, active instructions. Use the product terms in
[`GLOSSARY.md`](../../GLOSSARY.md) for health model labels. Keep JSON Patch
operations separate from the health model diff. Do not use **Apply** for local
confirmation: **Apply** changes a live health model.

## Optional OpenAI provider

The mock returns the same fixture for every valid prompt. To generate from a real prompt, supply a model and key through development user secrets. In OpenAI mode, prompts and the catalog are sent to the configured provider; fixture actions remain local and do not write to Azure.

```sh
project=src/decgenui-lab/backend
dotnet user-secrets --project "$project" set Generator:Provider OpenAI
dotnet user-secrets --project "$project" set OpenAI:Model '<model-id>'
dotnet user-secrets --project "$project" set OpenAI:ApiKey '<api-key>'
ASPNETCORE_ENVIRONMENT=Development dotnet run --project "$project" -- --urls http://127.0.0.1:5081
```
