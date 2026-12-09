import { defineConfig, devices } from "@playwright/test";

// Vite only: no backend and no fake agent. The harness is built and served as the app is, so the strict
// Content-Security-Policy that the spec sets applies to real files, and Vite's dev styles do not hide a violation.
process.env.HEALTH_GRAPH_STRICT_CSP = "1";

// The lists of the graphs are spelled children, or with the aliases nodes and signals. The spec runs once for each, as its own project.
export default defineConfig<{ spelling: "children" | "aliases" }>({
  testDir: "./e2e",
  testMatch: "health-graph-catalog.spec.ts",
  outputDir: "test-results/health-graph",
  workers: 1,
  reporter: "list",
  use: {
    baseURL: "http://localhost:5183",
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    reducedMotion: "reduce",
  },
  projects: [
    { name: "chromium", use: { ...devices["Desktop Chrome"], viewport: { width: 1450, height: 1050 } } },
    { name: "chromium-aliases", use: { ...devices["Desktop Chrome"], viewport: { width: 1450, height: 1050 }, spelling: "aliases" } },
  ],
  webServer: {
    command: "npm run harness:health-graph",
    url: "http://localhost:5183/?harness=health-graph",
    reuseExistingServer: false,
    timeout: 120_000,
  },
});
