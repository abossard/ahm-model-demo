import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { expect, test } from "@playwright/test";
import type { Page, TestInfo } from "@playwright/test";
import { fixtureSchema } from "../src/domain";

const oracle = fixtureSchema.parse(JSON.parse(
  readFileSync(new URL("../../backend/Fixtures/reviewed-plan.json", import.meta.url), "utf8"),
));

async function screenshot(page: Page, info: TestInfo, name: string, fullPage = false) {
  const directory = process.env.LAB_SCREENSHOT_DIR;
  const filename = `${name}.png`;
  await page.screenshot({
    path: directory ? resolve(directory, filename) : info.outputPath(filename),
    fullPage,
    animations: "disabled",
  });
}

test("primary session loop handles arbitrary domains, form submissions, actions, and browser reload without fixture fetch", async ({ page }, info) => {
  const errors: string[] = [];
  const fixtureRequests: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  page.on("request", request => {
    if (request.url().includes("/api/fixtures/")) fixtureRequests.push(request.url());
  });

  await page.goto("/");
  await page.getByRole("button", { name: "2. Session" }).click();
  await expect(page.getByTestId("session-id")).not.toHaveText("initializing");
  await expect(page.getByTestId("session-revision")).toHaveText("rev 0");
  expect(fixtureRequests).toEqual([]);

  const canvas = page.getByTestId("generated-canvas");
  await page.getByLabel("Prompt (any domain)").fill("Plan a Lisbon trip budget");
  await page.getByRole("button", { name: "Send prompt" }).click();

  await expect(page.getByTestId("session-revision")).toHaveText("rev 1");
  await expect(canvas.getByRole("heading", { name: "Lisbon trip budget", level: 4 })).toBeVisible();
  await expect(canvas.getByRole("cell", { name: "Hotel", exact: true })).toBeVisible();

  // Conversation panel shows outgoing Client and incoming Server chat bubbles with token telemetry.
  const inspector = page.getByTestId("debug-inspector");
  await expect(inspector.locator('[data-sender="client"]').first()).toBeVisible();
  await expect(inspector.locator('[data-sender="server"]').last()).toContainText("535 tok");
  await expect(page.getByTestId("session-tokens")).toContainText("535 tok total");

  // Catalog tab renders all 6 shared components and verifies live GET /api/catalog.
  await inspector.getByRole("tab", { name: /Catalog/ }).click();
  await expect(inspector.getByText("Component catalog")).toBeVisible();
  for (const componentName of ["LayoutGrid", "Card", "Metric", "DataTable", "ActionButton", "InputForm"]) {
    await expect(inspector.locator("code", { hasText: componentName }).first()).toBeVisible();
  }
  await inspector.getByRole("button", { name: "GET /api/catalog" }).click();
  await expect(inspector.getByText(/matches server/)).toBeVisible();
  await inspector.getByRole("tab", { name: /Conversation/ }).click();

  await canvas.getByLabel("Name").fill("Pastel de nata");
  await canvas.getByLabel("Amount").fill("12");
  await canvas.getByRole("button", { name: "Add entry" }).click();

  await expect(page.getByTestId("session-revision")).toHaveText("rev 2");
  await expect(canvas.getByRole("cell", { name: "Pastel de nata", exact: true })).toBeVisible();
  await expect(canvas.getByText("252")).toBeVisible();

  // Check multiple checkboxes locally without issuing turns, then batch-submit with one button.
  await canvas.getByRole("checkbox", { name: "Hotel" }).check();
  await canvas.getByRole("checkbox", { name: "Pastel de nata" }).check();
  await expect(page.getByTestId("session-revision")).toHaveText("rev 2");
  await canvas.getByRole("button", { name: "Save checks" }).click();
  await expect(page.getByTestId("session-revision")).toHaveText("rev 3");
  await expect(canvas.getByRole("checkbox", { name: "Hotel" })).toBeChecked();
  await expect(canvas.getByRole("checkbox", { name: "Pastel de nata" })).toBeChecked();

  // Browser reload recovers committed state and UI without repeating inputs.
  await page.reload();
  await page.getByRole("button", { name: "2. Session" }).click();
  await expect(page.getByTestId("session-revision")).toHaveText("rev 3");
  await expect(canvas.getByRole("cell", { name: "Pastel de nata", exact: true })).toBeVisible();
  expect(fixtureRequests).toEqual([]);
  await screenshot(page, info, "01-session-workspace", true);
  expect(errors).toEqual([]);
});

test("stale revision conflict shows 409 banner and recovers on reload", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "2. Session" }).click();
  await expect(page.getByTestId("session-id")).not.toHaveText("initializing");
  const sessionId = (await page.getByTestId("session-id").textContent())!;

  await page.getByLabel("Prompt (any domain)").fill("Create incident triage board");
  await page.getByRole("button", { name: "Send prompt" }).click();
  await expect(page.getByTestId("session-revision")).toHaveText("rev 1");

  // Advance session revision out-of-band using the same browser cookie jar to simulate a second tab.
  const outOfBand = await page.request.post(`/api/sessions/${sessionId}/turns`, {
    data: {
      turnId: "trn_tab2_advance",
      kind: "action",
      actionId: "add-entry",
      payload: { name: "Tab 2 incident", amount: 5, status: "open" },
      expectedRevision: 1,
    },
  });
  expect(outOfBand.status()).toBe(200);

  // Submitting from the stale tab must receive HTTP 409 and show the conflict banner.
  await page.getByTestId("generated-canvas").getByRole("button", { name: "Mark first done" }).click();
  await expect(page.getByTestId("conflict-banner")).toContainText("Current stored revision is 2");
  await page.getByRole("button", { name: "Load revision 2" }).click();
  await expect(page.getByTestId("session-revision")).toHaveText("rev 2");
  await expect(page.getByTestId("generated-canvas").getByRole("cell", { name: "Tab 2 incident", exact: true })).toBeVisible();
});

test("isolated Experiments tab replays fault injection and A2UI cleanly", async ({ page }, info) => {
  await page.goto("/");
  await page.getByRole("button", { name: "3. Experiments" }).click();
  await page.getByRole("button", { name: "Play with fault" }).click();
  await page.getByRole("button", { name: "Pause", exact: true }).click();
  await page.getByRole("button", { name: "Next patch" }).click();
  await page.getByRole("button", { name: "Resume", exact: true }).click();
  const output = page.getByRole("region", { name: "Replay output" });
  await expect(page.getByTestId("replay-rejection")).toContainText("kept the last valid preview");
  await expect(output.getByRole("row")).toHaveCount(2);
  await screenshot(page, info, "02-fault-inspector");

  await page.getByRole("button", { name: "Play without a fault" }).click();
  await expect(page.getByText("The player applied all revision patches.")).toBeVisible();
  await expect(page.getByTestId("replay-topology").getByRole("img", { name: /Health model diagram/ })).toBeVisible();
  await expect(output.getByRole("row")).toHaveCount(1 + oracle.after.entities.length + oracle.after.relationships.length);

  await page.getByRole("button", { name: "Load A2UI replay" }).click();
  const next = page.getByRole("button", { name: "Next message" });
  await next.click();
  await next.click();
  await next.click();
  const a2ui = page.getByRole("region", { name: "A2UI rendered preview" });
  await expect(a2ui).toContainText(`${oracle.title}: 1 entity, 0 relationships`);
  await expect(page.getByTestId("a2ui-topology").getByRole("img", { name: /Health model diagram/ })).toBeVisible();
  await next.click();
  await expect(a2ui).toContainText(`${oracle.title}: 8 entities, 7 relationships`);

  // Gradual nested HealthGraphCanvas A2UI patch experiment runs static and templated incremental updates.
  const graphExp = page.getByTestId("graph-patch-experiment");
  await expect(graphExp).toBeVisible();
  const expGraph = graphExp.getByRole("group", { name: "Health model graph" });
  await expect(expGraph.locator("[data-entity]")).toHaveCount(9);
  await graphExp.getByRole("button", { name: "Step patch" }).click();
  await expect(expGraph.locator("[data-entity]")).toHaveCount(10);
  await expect(graphExp.getByTestId("graph-patch-status")).toContainText("Add a node");
  await expect(page.getByTestId("debug-inspector")).toContainText("Static graph · Add a node");
  await graphExp.scrollIntoViewIfNeeded();
  await screenshot(page, info, "04-experiments-graph-patches");

  await graphExp.getByLabel("Graph patch mode").selectOption("templated");
  await expect(expGraph.locator("[data-entity]")).toHaveCount(9);
  await graphExp.getByRole("button", { name: "Step patch" }).click();
  await expect(expGraph.locator("[data-entity]")).toHaveCount(10);
  await expect(page.getByTestId("debug-inspector")).toContainText("Templated graph · Add a node");
  await graphExp.getByRole("button", { name: "Reset graph" }).click();
  await expect(expGraph.locator("[data-entity]")).toHaveCount(9);
});

test("1. Foundations starts simple and builds across four levels with chat trace on a narrow screen", async ({ page }, info) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");

  // 1. Foundations is the first and default tab, and State matches Level 1 immediately.
  const navButtons = page.getByRole("navigation", { name: "Lab sections" }).getByRole("button");
  await expect(navButtons).toHaveText(["1. Foundations", "2. Session", "3. Experiments", "4. A2UI Model Builder"]);
  await expect(page.getByRole("heading", { name: "Level 1: One element and a root" })).toBeVisible();
  await expect(page.getByLabel("Foundation element tree")).toContainText("m_latency  Metric");

  // Level 2: nesting by ID.
  await page.getByRole("button", { name: /Next: 2\. Nest by ID/ }).click();
  await expect(page.getByRole("heading", { name: "Level 2: Flat map, nested tree" })).toBeVisible();
  await expect(page.getByLabel("Foundation element tree")).toContainText("metrics_grid  LayoutGrid");

  // Level 3: live incremental replace + remove.
  await page.getByRole("button", { name: /Next: 3\. Diff & remove/ }).click();
  await expect(page.getByTestId("foundation-preview")).toContainText("Temporary spike");
  await page.getByRole("button", { name: "Apply live diff (replace + remove)" }).click();
  await expect(page.getByTestId("foundation-preview")).not.toContainText("Temporary spike");
  await expect(page.getByTestId("foundation-preview")).toContainText("142 ms");

  // Level 4: whitespace-only required Note is rejected client-side; Send action causes 0px layout shift and keeps typed text.
  await page.getByRole("button", { name: /Next: 4\. Server actions/ }).click();
  await expect(page.getByLabel("Foundation RFC 6902 patches")).toBeVisible();
  const noteInput = page.getByLabel("Note");
  await noteInput.fill("   ");
  await page.getByRole("button", { name: "Send action" }).click();
  await expect(page.getByText("Enter a value for Note.")).toBeVisible();

  await noteInput.fill("Keep this note intact");
  const sendButton = page.getByRole("button", { name: "Send action" });
  const beforeBox = await sendButton.boundingBox();
  await sendButton.click();
  await expect(page.getByText("Server accepted the sample action.")).toBeVisible();
  const afterBox = await sendButton.boundingBox();
  expect(Math.abs((afterBox?.y ?? 0) - (beforeBox?.y ?? 0))).toBeLessThanOrEqual(2);
  await expect(noteInput).toHaveValue("Keep this note intact");

  await page.getByRole("button", { name: "Acknowledge sample" }).click();
  const inspector = page.getByTestId("debug-inspector");
  await expect(inspector.locator('[data-sender="client"]').last()).toContainText("POST /api/ui-action");
  await expect(inspector.locator('[data-sender="server"]').last()).toContainText("200 OK · /api/ui-action");
  await expect(inspector.locator('[data-sender="server"]').last()).toContainText(/\d+\s*(B|KB)/);

  // Side-by-side wire pane + light UI stage must stay within 390px mobile width with zero overflow.
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  await screenshot(page, info, "03-foundations-mobile", true);
});

test("hovering wire input highlights the wire item, Rendered UI Subject, and catalog item generically", async ({ page }, info) => {
  await page.goto("/");
  await page.getByRole("button", { name: /Next: 2\. Nest by ID/ }).click();
  await expect(page.getByRole("heading", { name: "Level 2: Flat map, nested tree" })).toBeVisible();

  const inspector = page.getByTestId("debug-inspector");
  const stage = page.getByTestId("foundation-preview");
  const patches = page.getByLabel("Foundation RFC 6902 patches");
  const tree = page.getByLabel("Foundation element tree");
  const catalogChips = page.locator(".lesson-components code");

  await inspector.getByRole("tab", { name: /Catalog/ }).click();

  // Hovering a leaf wire patch highlights only that element, its tree row, and its catalog item in both places.
  const latencyPatch = patches.locator('li[data-highlight-element="m_latency"]');
  await latencyPatch.hover();
  await expect(latencyPatch).toHaveAttribute("data-highlighted", "true");
  await expect(patches.locator('li[data-highlight-element="m_availability"]')).not.toHaveAttribute("data-highlighted", "true");
  await expect(tree.locator('[data-highlight-element="m_latency"]')).toHaveAttribute("data-highlighted", "true");
  await expect(stage.locator('[data-jr-key="m_latency"]')).toHaveAttribute("data-highlighted", "true");
  await expect(stage.locator('[data-jr-key="m_availability"]')).not.toHaveAttribute("data-highlighted", "true");
  await expect(catalogChips.filter({ hasText: "Metric" })).toHaveAttribute("data-highlighted", "true");
  await expect(inspector.locator('.debug-panel__catalog-row[data-highlight-type="Metric"]')).toHaveAttribute("data-highlighted", "true");
  await expect(inspector.locator('.debug-panel__catalog-row[data-highlight-type="Card"]')).not.toHaveAttribute("data-highlighted", "true");
  await screenshot(page, info, "05-hover-wire-metric");

  // Hovering the /root patch resolves root_card and highlights the root container, its declaration, and Card in the catalog.
  const rootPatch = patches.locator("li").last();
  await rootPatch.hover();
  await expect(rootPatch).toHaveAttribute("data-highlighted", "true");
  await expect(patches.locator('li[data-highlight-element="root_card"]')).toHaveCount(2);
  await expect(patches.locator('li[data-highlight-element="root_card"][data-highlighted="true"]')).toHaveCount(2);
  await expect(stage.locator('[data-jr-key="root_card"]')).toHaveAttribute("data-highlighted", "true");
  await expect(stage.locator('[data-jr-key="m_latency"]')).not.toHaveAttribute("data-highlighted", "true");
  await expect(inspector.locator('.debug-panel__catalog-row[data-highlight-type="Card"]')).toHaveAttribute("data-highlighted", "true");
  await screenshot(page, info, "06-hover-wire-root");

  // Reverse direction: hovering a catalog item highlights every rendered element and wire row of that component type.
  await inspector.locator('.debug-panel__catalog-row[data-highlight-type="Metric"]').hover();
  await expect(stage.locator('[data-jr-key="m_latency"]')).toHaveAttribute("data-highlighted", "true");
  await expect(stage.locator('[data-jr-key="m_availability"]')).toHaveAttribute("data-highlighted", "true");
  await expect(patches.locator('li[data-highlight-element="m_latency"]')).toHaveAttribute("data-highlighted", "true");
  await expect(patches.locator('li[data-highlight-element="m_availability"]')).toHaveAttribute("data-highlighted", "true");

  // Moving pointer to neutral space clears every highlight cleanly.
  await page.getByRole("heading", { name: "Generative UI lab" }).hover();
  await expect(page.locator("[data-highlighted]")).toHaveCount(0);

  // Level 3 remove patch still resolves its catalog type via the pre-diff spec and cues the hidden Catalog tab when Conversation is active.
  await page.getByRole("button", { name: /Next: 3\. Diff & remove/ }).click();
  await page.getByRole("button", { name: "Apply live diff (replace + remove)" }).click();
  await inspector.getByRole("tab", { name: /Conversation/ }).click();
  const removePatch = patches.locator('li[data-highlight-element="m_temp"]');
  await removePatch.hover();
  await expect(removePatch).toHaveAttribute("data-highlighted", "true");
  await expect(catalogChips.filter({ hasText: "Metric" })).toHaveAttribute("data-highlighted", "true");
  await expect(inspector.getByRole("tab", { name: /Catalog/ })).toHaveAttribute("data-highlight-catalog", "true");
  await expect(inspector.getByRole("tab", { name: /Conversation/ })).toHaveAttribute("aria-selected", "true");
  await screenshot(page, info, "07-hover-remove-and-tab-cue");
});
