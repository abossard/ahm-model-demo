import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
  testDir: "./e2e",
  reporter: "list",
  use: {
    baseURL: "http://localhost:5173",
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  projects: [{
    name: "chromium",
    use: { ...devices["Desktop Chrome"], viewport: { width: 1450, height: 1050 } },
  }],
  webServer: [
    {
      command: "dotnet run --project ../backend --no-launch-profile -- --urls http://127.0.0.1:5081",
      url: "http://127.0.0.1:5081/healthz",
      env: { Generator__Provider: "Mock", Generator__MockDelayMilliseconds: "200" },
      timeout: 120_000,
    },
    {
      command: "npm run dev",
      url: "http://localhost:5173",
      timeout: 30_000,
    },
  ],
});
