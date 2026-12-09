import { defineConfig, devices } from "@playwright/test";

const agentPort = process.env.E2E_AGENT_PORT ?? "18088";
const apiPort = process.env.E2E_API_PORT ?? "5081";
const uiPort = process.env.E2E_UI_PORT ?? "5173";

export default defineConfig({
  testDir: "./e2e",
  // The health graph spec has a config of its own: it needs Vite only, and it runs as a production build.
  testIgnore: "health-graph-catalog.spec.ts",
  reporter: "list",
  use: {
    baseURL: `http://localhost:${uiPort}`,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  projects: [{
    name: "chromium",
    use: { ...devices["Desktop Chrome"], viewport: { width: 1450, height: 1050 } },
  }],
  webServer: [
    {
      command: "node e2e/fake-agent-server.mjs",
      url: `http://127.0.0.1:${agentPort}/readiness`,
      env: { FAKE_AGENT_PORT: agentPort },
      timeout: 30_000,
    },
    {
      command: `dotnet run --project ../backend --no-launch-profile -- --urls http://127.0.0.1:${apiPort}`,
      url: `http://127.0.0.1:${apiPort}/healthz`,
      env: {
        Agent__Mode: "LocalContainer",
        Agent__LocalEndpoint: `http://127.0.0.1:${agentPort}`,
        Generator__Provider: "Mock",
        Generator__MockDelayMilliseconds: "50",
      },
      timeout: 120_000,
    },
    {
      command: process.env.E2E_UI_PORT ? "npm run dev -- --bypass-lock" : "npm run dev",
      url: `http://localhost:${uiPort}`,
      env: {
        VITE_PORT: uiPort,
        VITE_API_TARGET: `http://127.0.0.1:${apiPort}`,
      },
      timeout: 30_000,
    },
  ],
});
