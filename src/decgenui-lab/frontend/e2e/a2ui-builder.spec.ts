import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { expect, test } from "@playwright/test";
import type { Page, Route, TestInfo } from "@playwright/test";
import type { ChatEntry } from "../src/a2ui/contracts";
import { createSurfaceMessage, questionComponents, SESSION, validSnapshot } from "../src/a2ui/testFixtures";

/**
 * The fourth tab against a mocked builder BFF. No backend or agent runs: the routes answer with the frozen wire shapes.
 */

type Seen = { create: unknown[]; turns: { expectedRevision: number; message: Record<string, any> }[] };

const shared = (name: string): object => JSON.parse(readFileSync(new URL(`../../shared/a2ui/${name}`, import.meta.url), "utf8"));
const frame = (event: string, data: unknown) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
const json = (route: Route, body: unknown, status = 200, type = "application/json") =>
  route.fulfill({ status, contentType: type, body: JSON.stringify(body) });

async function screenshot(page: Page, info: TestInfo, name: string, fullPage = false) {
  const directory = process.env.LAB_SCREENSHOT_DIR;
  await page.screenshot({ path: directory ? resolve(directory, `${name}.png`) : info.outputPath(`${name}.png`), fullPage, animations: "disabled" });
}

async function mockBuilder(page: Page) {
  const seen: Seen = { create: [], turns: [] };
  const state = { revision: 0, conflict: false, chat: [] as ChatEntry[] };
  const snapshot = () => validSnapshot({ revision: state.revision, chat: state.chat.length > 0 ? state.chat : undefined });

  await page.route("**/api/a2ui-builder/catalog", route => json(route, shared("health-builder-catalog.json")));
  await page.route("**/api/a2ui-builder/workloads", route => json(route, {
    ...shared("starter-workloads.json"),
    defaultAzureScope: { subscriptionId: "11111111-1111-1111-1111-111111111111", resourceGroup: "rg-demo-primary" },
  }));
  await page.route("**/api/a2ui-builder/sessions", async route => {
    seen.create.push(route.request().postDataJSON());
    state.revision = 0;
    state.chat = [];
    const first = snapshot();
    await json(route, { sessionId: SESSION, revision: 0, etag: first.etag, surfaceId: "health-builder", catalogId: first.surface.catalogId, snapshot: first }, 201);
  });
  await page.route(`**/api/a2ui-builder/sessions/${SESSION}`, route => json(route, snapshot()));
  await page.route(`**/api/a2ui-builder/sessions/${SESSION}/turns/stream`, async route => {
    const request = route.request().postDataJSON() as { turnId: string; expectedRevision: number; message: Record<string, any> };
    seen.turns.push({ expectedRevision: request.expectedRevision, message: request.message });
    if (state.conflict) {
      state.conflict = false;
      state.revision = 9;
      await json(route, { type: "t", title: "Stale session revision", status: 409, detail: "Stale.", currentRevision: 9, currentEtag: "etag-9" }, 409, "application/problem+json");
      return;
    }
    state.revision = request.expectedRevision + 1;
    const reply = request.message.action?.name === "chat_message" ? `You said: ${request.message.action.userMessage}` : `Handled ${request.message.action?.name ?? "error"}.`;
    state.chat.push(
      { id: `u-${state.revision}`, role: "user", text: request.message.action?.userMessage ?? "Report", turnId: request.turnId, revision: state.revision, timestampUtc: "2026-12-09T00:00:00.000Z" },
      { id: `a-${state.revision}`, role: "assistant", text: reply, turnId: request.turnId, revision: state.revision, timestampUtc: "2026-12-09T00:00:01.000Z" },
    );
    const committed = snapshot();
    const body = frame("progress", { stage: "model", message: "Reading the resources", round: 1 })
      + frame("a2ui_message", { index: 0, total: 1, message: createSurfaceMessage(questionComponents.slice(0, 1)) })
      + frame("assistant_reply", { text: reply })
      + frame("committed", {
        status: "ok", sessionId: SESSION, turnId: request.turnId, baseRevision: request.expectedRevision, revision: state.revision, etag: committed.etag,
        summary: "Done.", assistantReply: reply, messages: [createSurfaceMessage(questionComponents.slice(0, 1))], repairAttempts: 0, snapshot: committed,
        usage: { inputTokens: 100, outputTokens: 20, totalTokens: 120, latencyMs: 1500 },
      });
    await route.fulfill({ status: 200, contentType: "text/event-stream", body });
  });
  return { seen, state };
}

test("the builder tab runs a session: start, analyze, answer, select, chat, reload and conflict", async ({ page }, info) => {
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  const { seen, state } = await mockBuilder(page);

  await page.goto("/");
  await page.getByRole("button", { name: "4. A2UI Model Builder" }).click();
  const builder = page.getByTestId("a2ui-builder");
  await expect(page.getByRole("button", { name: "4. A2UI Model Builder" })).toHaveAttribute("aria-current", "page");
  await expect(builder.getByRole("complementary", { name: "Builder agent" })).toBeVisible();
  await expect(builder.getByRole("heading", { name: "Build an Azure health model with the agent" })).toBeVisible();
  expect(new URL(page.url()).hash).toBe("#a2ui-builder");

  await screenshot(page, info, "10-builder-start");

  // The workload choice includes the live resource group from the server default.
  const source = builder.getByLabel("Workload");
  await expect(source.locator("option")).toContainText(["Azure resource group · rg-demo-primary"]);

  // Scenario JSON viewer shows the selected scenario payload before starting a session.
  await builder.getByTestId("a2ui-scenario-toggle").click();
  const viewer = builder.getByTestId("a2ui-scenario-viewer");
  await expect(viewer).toBeVisible();
  await expect(viewer).toContainText("contoso-commerce");
  await expect(viewer).toContainText("Microsoft.Web/sites");
  await builder.getByTestId("a2ui-scenario-toggle").click();
  await expect(viewer).toBeHidden();

  // Start runs the analysis turn at once.
  await builder.getByRole("button", { name: "Start" }).click();
  await expect(builder.getByTestId("a2ui-revision")).toHaveText("rev 1");
  expect(seen.create[0]).toMatchObject({ workloadId: expect.any(String) });
  expect(seen.turns[0]).toMatchObject({ expectedRevision: 0, message: { action: { name: "analyze_workload", sourceComponentId: "hero-go" } } });
  await expect(builder.getByRole("log", { name: "Model conversation" })).toContainText("Handled analyze_workload.");
  await expect(builder.getByTestId("a2ui-sync")).toHaveText("synced");
  await expect(builder.getByTestId("a2ui-last-usage")).toContainText("120 tok");

  // The strip is pinned above the workplace and the rail. The readiness bar and the graph are in the workplace.
  const strip = builder.getByRole("navigation", { name: "Health model progress" });
  await expect(strip).toBeVisible();
  await expect(strip.getByRole("button", { name: /Model/ })).toHaveAttribute("aria-current", "step");
  await expect(builder.getByRole("progressbar", { name: "Readiness score" })).toHaveAttribute("aria-valuenow", "42");
  const graph = builder.getByRole("group", { name: "Health model graph" });
  await expect(graph.locator("[data-entity]")).toHaveCount(4);

  // A failing check disables the button. A filled field enables it, and the press sends the resolved context.
  const save = builder.getByRole("button", { name: "Save answer" });
  await expect(save).toBeDisabled();
  await expect(builder.getByText("Add a short note.").first()).toBeVisible();
  await builder.getByLabel("Notes").fill("Orders must never fail");
  await builder.getByLabel("Latency").check();
  await expect(save).toBeEnabled();
  await save.click();
  await expect(builder.getByTestId("a2ui-revision")).toHaveText("rev 2");
  expect(seen.turns[1].message.action).toMatchObject({
    name: "answer_question",
    userMessage: "Save my answer.",
    context: { note: "Orders must never fail", outcome: ["latency"] },
  });

  // Click a model entity: the clicked name travels as context.id.
  await builder.getByRole("tab", { name: "Model" }).click();
  await graph.getByRole("button", { name: /^Web front end/ }).click();
  await expect(builder.getByTestId("a2ui-revision")).toHaveText("rev 3");
  expect(seen.turns[2].message.action).toMatchObject({ name: "inspect_entity", context: { id: "demo-model-component-1-1" } });

  // The ledger shows the selected change when the tab changes.
  await builder.getByRole("tab", { name: "Changes" }).click();
  await expect(builder.getByRole("heading", { name: "Web front end" })).toBeVisible();
  await screenshot(page, info, "11-builder-ledger", true);

  // A click on a milestone sends select_stage with the milestone id.
  await strip.getByRole("button", { name: /Resources/ }).click();
  await expect(builder.getByTestId("a2ui-revision")).toHaveText("rev 4");
  expect(seen.turns[3].message.action).toMatchObject({ name: "select_stage", context: { id: "resources" } });

  // Chat: Shift+Enter adds a line, Enter sends.
  const composer = builder.getByLabel("Message the builder agent");
  await composer.fill("First line");
  await composer.press("Shift+Enter");
  await composer.type("Second line");
  expect(seen.turns).toHaveLength(4);
  await composer.press("Enter");
  await expect(builder.getByTestId("a2ui-revision")).toHaveText("rev 5");
  expect(seen.turns[4].message.action).toMatchObject({ name: "chat_message", sourceComponentId: "chat-rail", userMessage: "First line\nSecond line", context: { stage: "model" } });
  await expect(composer).toHaveValue("");
  await expect(builder.getByRole("log", { name: "Model conversation" })).toContainText("You said: First line");

  // A reload keeps the session in the address and restores the surface and the chat.
  expect(new URL(page.url()).hash).toBe(`#a2ui-builder=${SESSION}`);
  await page.reload();
  await expect(page.getByRole("button", { name: "4. A2UI Model Builder" })).toHaveAttribute("aria-current", "page");
  await expect(builder.getByTestId("a2ui-revision")).toHaveText("rev 5");
  await expect(builder.getByRole("log", { name: "Model conversation" })).toContainText("Handled");
  await expect(builder.getByRole("navigation", { name: "Health model progress" })).toBeVisible();

  // A stale revision shows the banner and the reload button recovers.
  state.conflict = true;
  await builder.getByRole("button", { name: "Add an availability signal to the web app" }).click();
  const banner = builder.getByTestId("a2ui-conflict-banner");
  await expect(banner).toContainText("Session updated elsewhere (rev 9)");
  await banner.getByRole("button", { name: "Reload latest" }).click();
  await expect(banner).toBeHidden();
  await expect(builder.getByTestId("a2ui-revision")).toHaveText("rev 9");

  // Inspect A2UI opens the protocol trace with the builder requests.
  await builder.getByRole("button", { name: "Inspect A2UI" }).click();
  const trace = page.getByTestId("a2ui-trace");
  await expect(trace).toBeVisible();
  await expect(trace.getByText(/turns\/stream/).first()).toBeVisible();
  await trace.getByRole("tab", { name: /Catalog/ }).click();
  await expect(trace.getByText(/22 components/)).toBeVisible();
  await expect(trace.locator("code", { hasText: "HealthMilestoneStrip" }).first()).toBeVisible();
  await expect(trace.locator("code", { hasText: "LayoutGrid" })).toHaveCount(0);
  await trace.getByRole("tab", { name: /Conversation/ }).click();
  await screenshot(page, info, "12-builder-trace", true);

  // Returning to Chat after Inspect A2UI keeps Chat active while typing.
  const chatTab = trace.getByRole("tab", { name: /^Chat\b/ });
  await chatTab.click();
  await expect(chatTab).toHaveAttribute("aria-selected", "true");
  await composer.fill("");
  await composer.type("Keep chat open while typing");
  await expect(chatTab).toHaveAttribute("aria-selected", "true");
  await expect(composer).toHaveValue("Keep chat open while typing");
  await screenshot(page, info, "13-builder-chat-after-inspect", true);

  // The other tabs still open, and leaving the builder clears its address.
  await page.getByRole("button", { name: "1. Foundations" }).click();
  expect(new URL(page.url()).hash).not.toContain("a2ui-builder");
  expect(errors).toEqual([]);
});

test("a builder link keeps its session in the address while it loads, and the page load creates no lab session", async ({ page }) => {
  const labSessionPosts: string[] = [];
  page.on("request", request => {
    if (request.method() === "POST" && new URL(request.url()).pathname === "/api/sessions") labSessionPosts.push(request.url());
  });
  await mockBuilder(page);
  let release: () => void = () => undefined;
  const held = new Promise<void>(resolve => { release = resolve; });
  await page.route(`**/api/a2ui-builder/sessions/${SESSION}`, async route => {
    await held;
    await route.fallback();
  });

  const loading = page.waitForRequest(request => request.url().endsWith(`/api/a2ui-builder/sessions/${SESSION}`));
  await page.goto(`/#a2ui-builder=${SESSION}`);
  await loading;
  expect(new URL(page.url()).hash).toBe(`#a2ui-builder=${SESSION}`);

  release();
  await expect(page.getByTestId("a2ui-revision")).toHaveText("rev 0");
  expect(new URL(page.url()).hash).toBe(`#a2ui-builder=${SESSION}`);
  expect(labSessionPosts).toEqual([]);
});

test("selecting Azure resource group loads a dropdown of readable resource groups and starts a customScope session", async ({ page }, info) => {
  const { seen } = await mockBuilder(page);
  const sub = "11111111-1111-1111-1111-111111111111";
  await page.route("**/api/a2ui-builder/azure/resource-groups", route => json(route, {
    allowAnyScope: true,
    defaultScope: { subscriptionId: sub, resourceGroup: "rg-demo-primary" },
    resourceGroups: [
      { subscriptionId: sub, resourceGroup: "rg-demo-mixed", location: "swedencentral", subscriptionName: "Demo Sub" },
      { subscriptionId: sub, resourceGroup: "rg-demo-primary", location: "swedencentral", subscriptionName: "Demo Sub" },
      { subscriptionId: sub, resourceGroup: "rg-custom-app", location: "westeurope", subscriptionName: "Demo Sub" },
    ],
  }));
  await page.route("**/api/a2ui-builder/azure/resources*", route => json(route, {
    subscriptionId: sub,
    resourceGroup: "rg-custom-app",
    resources: [{
      id: `/subscriptions/${sub}/resourceGroups/rg-custom-app/providers/Microsoft.Web/sites/web-custom-01`,
      name: "web-custom-01",
      type: "Microsoft.Web/sites",
      resourceGroup: "rg-custom-app",
      location: "westeurope",
      availabilityState: "Available",
      metrics: [],
    }],
  }));

  await page.goto("/");
  await page.getByRole("button", { name: "4. A2UI Model Builder" }).click();
  const builder = page.getByTestId("a2ui-builder");
  await builder.getByTestId("a2ui-scenario-toggle").click();
  const starterViewer = builder.getByTestId("a2ui-scenario-viewer");
  await expect(starterViewer).toContainText("rg-contoso-commerce-prod");
  await expect(starterViewer).not.toContainText("Contoso commerce platform");
  await expect(starterViewer).not.toContainText("synchronous storefront");
  await builder.getByTestId("a2ui-scenario-toggle").click();
  await builder.getByLabel("Workload").selectOption("azure");

  const rgPicker = builder.getByLabel("Azure resource group");
  await expect(rgPicker).toBeVisible();
  await expect(rgPicker.locator("option")).toContainText(["rg-demo-mixed (swedencentral)", "rg-demo-primary (swedencentral)", "rg-custom-app (westeurope)"]);
  await expect(rgPicker).toHaveValue(`${sub}::rg-demo-primary`);
  await screenshot(page, info, "15-builder-rg-dropdown");

  await rgPicker.selectOption(`${sub}::rg-custom-app`);
  await builder.getByTestId("a2ui-scenario-toggle").click();
  await expect(builder.getByTestId("a2ui-scenario-viewer")).toContainText("web-custom-01");
  await builder.getByTestId("a2ui-scenario-toggle").click();

  await builder.getByRole("button", { name: "Manual" }).click();
  await expect(builder.getByLabel("Resource group")).toHaveValue("rg-custom-app");
  await builder.getByRole("button", { name: "List" }).click();
  await expect(rgPicker).toHaveValue(`${sub}::rg-custom-app`);

  await builder.getByRole("button", { name: "Start" }).click();
  await expect(builder.getByTestId("a2ui-revision")).toHaveText("rev 1");
  expect(seen.create[0]).toEqual({
    customScope: { subscriptionId: sub, resourceGroup: "rg-custom-app", location: "westeurope" },
  });
});
