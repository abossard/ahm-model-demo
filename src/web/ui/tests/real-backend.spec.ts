import { expect, test } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";
import { mkdir } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { openView } from "./views";

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../../..");
const V3_SHOT_DIR = join(REPO_ROOT, ".playwright-mcp", "builder-v3-e2e");
const VERTICAL_BIAS = /\b(shop|shopper|checkout|storefront|purchase|ecommerce|order)\b/i;

// Runs against the real web app in its offline mode (see playwright.real.config.ts): real Sessions, a real
// event stream, the scripted agent and the two fixture models. Nothing here is stubbed.
// The tests share one process in order, because Apply writes the fixture model the next test reads.

const LIVE_MODEL = "hm-local";
// The question an Explain asks names the entity in the state it has (Degraded, Healthy, Unhealthy, or "the state ... unknown"), and
// no state while the answer is not there yet; the entity is "Orders API (reviewed)" once an Apply renamed it.
const ASKED = "(Orders API( \\(reviewed\\))? (Healthy|Degraded|Unhealthy|in this state)|the state of Orders API( \\(reviewed\\))? unknown)";
const EXPLAIN_TITLE = new RegExp(`^Why is ${ASKED}\\?$`);
const EXPLAIN_SESSION_TITLE = new RegExp(`^Why is ${ASKED}\\? \\(\\d{1,2} \\w{3} \\d{2}:\\d{2}\\)$`);
test.describe.configure({ mode: "serial" });

// The offline backend answers `GET /api/config` with `authMode: "local"`: nobody signs in. A backend that does not
// know the route yet answers with the app shell, and then the run answers for it and says so in the report.
test.beforeEach(async ({ page, request }) => {
  const answer = await request.get("/api/config");
  const config = answer.ok() ? ((await answer.json().catch(() => null)) as { authMode?: string } | null) : null;
  if (config?.authMode) {
    expect(config.authMode).toBe("local");
    return;
  }
  test.info().annotations.push({ type: "note", description: "the backend has no GET /api/config yet: this run answers it as local" });
  await page.route("**/api/config", (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ authMode: "local", clientId: null, apiScope: null }) }),
  );
});

const workspace = (page: Page): Locator => page.getByTestId("session-workspace");

function node(page: Page, graph: string, name: string): Locator {
  return page.getByTestId(graph).locator(`.entity-node[data-entity="${name}"]`);
}

async function boot(page: Page): Promise<void> {
  await openView(page, "zoom");
  await expect(page.getByTestId("model-name")).not.toHaveText("Health Pulse");
  await expect(node(page, "topology", "orders-api")).toBeVisible();
}

async function newSession(page: Page, title: string): Promise<void> {
  if (!(await workspace(page).isVisible())) await page.getByTestId("workspace-toggle").click();
  await page.getByTestId("session-title").fill(title);
  await page.getByTestId("new-session").click();
  await expect(page.getByTestId("session-title-heading")).toHaveText(title);
}

/** The ids the address carries once a Task is open. */
function openTaskIds(page: Page): { session: string; task: string } {
  const params = new URL(page.url()).searchParams;
  return { session: params.get("session") ?? "", task: params.get("task") ?? "" };
}

test("the security policy the app serves lets the UI style itself", async ({ page }) => {
  await page.addInitScript(() => {
    const seen: string[] = [];
    (window as unknown as { __violations: string[] }).__violations = seen;
    document.addEventListener("securitypolicyviolation", (event) => seen.push(`${event.violatedDirective} blocked ${event.blockedURI}`));
  });
  await boot(page);
  const violations = await page.evaluate(() => (window as unknown as { __violations: string[] }).__violations);
  // Fluent adds its rules through empty style elements; style-src must carry their hash (see AC23 in graph-ux.spec.ts).
  expect(violations, "style-src of SECURITY_POLICY in src/web/app/config.py needs the hash of the empty style element").toEqual([]);
});

test("a Review streams to done, compares, applies one change and then finds the model changed", async ({ page }) => {
  await boot(page);
  await expect(page.getByTestId("model-picker-selected")).toContainText(LIVE_MODEL);

  // Create a Session and run a Review: the timeline fills over the real event stream.
  await newSession(page, "Real backend review");
  await expect(page.getByTestId("task-target")).toHaveValue(`${LIVE_MODEL} (rg-local)`);
  await page.getByTestId("task-submit").click();
  await expect(page.getByTestId("task-title")).toHaveText("Check hm-local");
  await expect(page.getByTestId("timeline-event-1")).toBeVisible();
  await expect(page.getByTestId("task-status")).toHaveAttribute("data-status", "done");
  await expect(page.getByTestId("diff-result")).toBeVisible();
  await expect(page).toHaveURL(/session=[^&]+&task=1/);
  await expect(page.getByTestId("change-select-c1")).toBeVisible();
  await expect(page.getByTestId("change-select-c3")).toBeVisible();

  // Every step of the scripted run reached the timeline, in order, once.
  await page.getByTestId("task-tab-timeline").click();
  const events = page.locator("[data-testid^=timeline-event-]");
  const { session: reviewSession, task: reviewTask } = openTaskIds(page);
  const review = await (await page.request.get(`/api/sessions/${reviewSession}/tasks/${reviewTask}`)).json();
  const count = 15 + 2 * Object.keys(review.result.showMe).length;
  await expect(events.last()).toHaveAttribute("aria-setsize", String(count));
  const stream = await (await page.request.get(`/api/sessions/${reviewSession}/tasks/${reviewTask}/events`)).text();
  const sequences = stream.split("\n").filter(line => line.startsWith("data: {")).map(line => JSON.parse(line.slice(6)).seq);
  expect(sequences).toEqual(Array.from({ length: count }, (_, i) => i + 1));
  await page.getByTestId("task-tab-result").click();

  // Compare: the Proposed model has the queue the Base model lacks.
  await page.getByTestId("compare-toggle").click();
  await expect(page.getByTestId("graph-base")).toBeVisible();
  await expect(node(page, "graph-base", "orders-api")).toBeVisible();
  await expect(node(page, "graph-base", "order-queue")).toHaveCount(0);
  await expect(node(page, "graph-proposed", "order-queue")).toHaveAttribute("data-badge", "added");
  await expect(node(page, "graph-proposed", "orders-api")).toHaveAttribute("data-badge", "changed");

  // Apply one change: the live model shows it once the pane returns to the model on screen.
  await page.getByTestId("change-select-c1").click();
  await expect(page.getByTestId("apply-button")).toHaveText("Apply 1 change");
  await page.getByTestId("apply-button").click();
  await expect(page.getByTestId("apply-dialog-target")).toHaveText(`${LIVE_MODEL} (rg-local)`);
  await page.getByTestId("apply-confirm").click();
  await expect(page.getByTestId("apply-result")).toHaveAttribute("data-outcome", "applied");
  await expect(page.getByTestId("change-applied-c1")).toBeVisible();
  await page.getByTestId("compare-exit").click();
  await expect(node(page, "topology", "orders-api")).toContainText("Orders API (reviewed)");

  // The live model moved on, so the next Apply of this Review is refused.
  await page.getByTestId("change-select-c2").click();
  await page.getByTestId("apply-button").click();
  await page.getByTestId("apply-confirm").click();
  await expect(page.getByTestId("apply-result")).toHaveAttribute("data-outcome", "base_changed");

  // The same refusal over HTTP for the selection that was applied.
  const { session, task } = openTaskIds(page);
  const again = await page.request.post(`/api/sessions/${session}/tasks/${task}/apply`, { data: { changeIds: ["c1"] } });
  expect(again.status()).toBe(409);
  expect((await again.json()).error.code).toBe("base_changed");

  // The way out is a new Review of the changed model, started by the one click.
  await page.getByTestId("apply-new-review").click();
  await expect(page.getByTestId("task-title")).toHaveText("Check hm-local");
  await expect(page.getByTestId("task-status")).toHaveAttribute("data-status", "done");
});

/** Hit-test the visible part so a target hidden under the phone sheet cannot pass. */
async function expectExposed(target: Locator) {
  await expect(target).toBeInViewport();
  await expect.poll(() => target.evaluate(element => {
    const rect = element.getBoundingClientRect();
    const left = Math.max(0, rect.left), right = Math.min(innerWidth, rect.right);
    const top = Math.max(0, rect.top), bottom = Math.min(innerHeight, rect.bottom);
    return [0.3, 0.6].some(fraction =>
      element.contains(document.elementFromPoint((left + right) / 2, top + fraction * (bottom - top))));
  })).toBe(true);
}

for (const width of [1280, 390]) {
  test(`the assistant tour branches through the real model at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    const reduced = width === 390;
    await page.emulateMedia({ reducedMotion: reduced ? "reduce" : "no-preference" });
    await boot(page);
    await page.getByTestId("task-menu").click();
    await page.getByTestId("menu-tour").click();
    const tour = page.getByTestId("assistant-tour");
    const title = tour.getByTestId("tour-stop-title");
    const choices = tour.getByRole("group", { name: "Where next?" }).getByRole("button");
    await expect(title).toHaveText("Meet your model");
    await expect(choices).toHaveCount(3);

    const frame = tour.frameLocator('iframe[title="Interactive health model diagram"]');
    const diagram = frame.getByTestId("health-model-diagram");
    const nodeButton = diagram.getByRole("button", { name: /^Web frontend/ });
    await nodeButton.click();
    await expect(nodeButton).toHaveAttribute("aria-pressed", "true");
    await expect(diagram.getByTestId("diagram-readings")).toContainText("HTTP 5xx");
    await expect(diagram.locator(".hm-diagram__trace").first()).toHaveCSS("animation-name", reduced ? "none" : "hm-diagram-rollup");

    await tour.getByRole("button", { name: "Trace a dependency" }).click();
    await expect(title).toHaveText("Follow that thread");
    await expect(page.locator(".react-flow__edge-path[data-show-me-highlight]")).toBeInViewport();
    await expect(choices).toHaveCount(3);
    await tour.getByRole("button", { name: "Read a signal" }).click();
    await expect(title).toHaveText("A little signal sleuthing");
    const lane = page.getByTestId("tl-label-signal").and(page.locator("[data-show-me-highlight]"));
    await expectExposed(lane);
    await expectExposed(title);
    await expect(choices).toHaveCount(3);
    await tour.getByRole("button", { name: "Back", exact: true }).click();
    await expect(title).toHaveText("Follow that thread");
    await tour.getByRole("button", { name: "End tour" }).click();
    await expect(tour).toHaveCount(0);
    await expect(page.locator("[data-show-me-highlight]")).toHaveCount(0);
    await expect(page.getByTestId("task-menu")).toBeFocused();
    await expect(page).not.toHaveURL(/[?&]session=/);
  });
}

test("Show me advertises destinations, restores inline buttons and reveals the target beside the answer", async ({ page }) => {
  await boot(page);
  await newSession(page, "Show me this finding");
  const post = page.waitForRequest(req => req.method() === "POST" && /\/tasks$/.test(new URL(req.url()).pathname));
  await page.getByTestId("task-submit").click();
  const offered = (await post).postDataJSON().showMeHandles;
  expect(offered).toEqual([
    expect.objectContaining({ name: "graph", idDescription: expect.stringMatching(/connection.*coverage/) }),
    expect.objectContaining({ name: "timeline", idDescription: expect.stringMatching(/signal\//) }),
    expect.objectContaining({ name: "panel", idDescription: expect.stringMatching(/change.*comparison/) }),
  ]);
  await expect(page.getByTestId("task-status")).toHaveAttribute("data-status", "done");
  const { session, task } = openTaskIds(page);
  const saved = await (await page.request.get(`/api/sessions/${session}/tasks/${task}`)).json();
  expect(saved.showMeHandles).toEqual(offered);
  expect(saved.result.nextSteps.map((step: { label: string }) => step.label)).toEqual([
    "See signal coverage", "Inspect the entity", "Trace the database connection",
  ]);
  expect(Object.values(saved.result.showMe)).toContainEqual(expect.objectContaining({ handle: "panel", id: "entity/orders-api" }));
  const finding = page.getByTestId("finding-0");
  const entityButton = finding.getByRole("button", { name: /^Show me/ });
  const viewButton = workspace(page).locator('[data-show-me-id="view/coverage"]');
  await expect(entityButton).toBeVisible();
  await expect(finding).not.toContainText("[[show:");
  await expect(page.locator("[data-show-me-highlight]")).toHaveCount(0);
  await expect(page).toHaveURL(/view=zoom/);

  await viewButton.focus();
  await page.keyboard.press("Enter");
  const coverage = page.locator('[data-graph-area][data-view="coverage"]');
  await expect(coverage).toHaveAttribute("data-show-me-highlight", "blue");
  await expectExposed(coverage);
  await expectExposed(page.getByTestId("task-title"));
  await page.reload();
  await expect(entityButton).toBeVisible();
  await expect(page.locator("[data-show-me-highlight]")).toHaveCount(0);

  const result = workspace(page);
  const nextSteps = result.getByRole("group", { name: "Where next?" });
  await expect(nextSteps.getByRole("button")).toHaveCount(3);
  await nextSteps.getByRole("button", { name: "See signal coverage" }).click();
  await expect(coverage).toHaveAttribute("data-show-me-highlight", "blue");
  await result.locator('[data-show-me-id="node/orders-api"]').click();
  await expect(page.locator('[data-graph-area] [data-show-me-highlight="blue"]'))
    .toHaveAttribute("data-entity", "orders-api");
  await result.locator('[data-show-me-id="change/c3"]').click();
  const details = page.getByTestId("change-details-c3");
  await expect(details).toHaveAttribute("data-show-me-highlight", "amber");
  await expect(details).toContainText("Details");
  await expect(page.getByTestId("change-select-c3")).not.toBeChecked();
  await result.locator('[data-show-me-id="connection/orders-api-orders-db"]').click();
  const edge = page.locator('.react-flow__edge[data-id="orders-api-orders-db"] .react-flow__edge-path');
  await expect(edge).toHaveAttribute("data-show-me-highlight", "violet");
  await expect(edge).toHaveCSS("stroke", "rgb(117, 66, 171)");
  await expect(edge).toBeInViewport();
  for (const name of ["orders-api", "orders-db"]) {
    await expectExposed(page.locator(`.react-flow__node[data-id="${name}"]`));
  }
  await expect(page.locator("[data-show-me-highlight]")).toHaveCount(1);
  await expectExposed(page.getByTestId("task-title"));

  await page.setViewportSize({width: 390, height: 844});
  const edgeButton = result.locator('[data-show-me-id="connection/orders-api-orders-db"]');
  await edgeButton.click();
  await expect(edge).toBeInViewport();
  await expectExposed(edgeButton);
  await entityButton.click();
  const entity = page.locator('[data-show-me-entity="orders-api"]');
  await expect(entity).toHaveAttribute("data-show-me-highlight", "amber");
  await expectExposed(entity);
  await expectExposed(page.getByTestId("task-title"));
  await expect(page.locator("[data-show-me-annotation]")).toHaveText("Entity in this finding");
  await expect(page.locator("[data-show-me-annotation]")).toBeInViewport();
  await expect(page.locator("[data-show-me-highlight]")).toHaveCount(1);
  expect(openTaskIds(page)).toEqual({ session, task });
  await page.getByTestId("workspace-close").click();
  await expect(page.locator("[data-show-me-annotation]")).toHaveCount(0);
});

test("one click on Explain this entity makes the Session, runs the Task and marks its chain on the graph", async ({ page }) => {
  await boot(page);
  await node(page, "topology", "orders-api").click();
  await expect(page.getByTestId("entity-details")).toBeVisible();
  await page.getByTestId("explain-entity").click();

  // No other click: the Session, the Task and its result.
  await expect(workspace(page)).toBeVisible();
  await expect(page.getByTestId("task-title")).toHaveText(EXPLAIN_TITLE);
  await expect(page.getByTestId("task-status")).toHaveAttribute("data-status", "done");
  await expect(page.getByTestId("explain-result")).toBeVisible();
  await expect(page.getByTestId("result-heading")).toContainText("orders-api is degraded");
  await expect(page.getByTestId("explain-state")).toContainText("Degraded");
  await expect(node(page, "topology", "orders-api")).toHaveAttribute("data-chain", "true");
  await expect(node(page, "topology", "payments")).not.toHaveAttribute("data-chain", "true");
  await expect(page.getByTestId("session-title-heading")).toHaveText(EXPLAIN_SESSION_TITLE);
  await expect(page).toHaveURL(/session=[^&]+&task=1/);
  const { session } = openTaskIds(page);

  // The Session and the Task are real: they are in the Session list with their whole Activity timeline, and a reload opens the same Task.
  const listed = await (await page.request.get("/api/sessions")).json();
  expect(listed.sessions.find((item: { id: string; taskCount: number }) => item.id === session)?.taskCount).toBe(1);
  await page.getByTestId("task-tab-timeline").click();
  await expect(page.locator("[data-testid^=timeline-event-][data-kind=tool_call]").first()).toBeVisible();
  await expect(page.locator("[data-testid^=timeline-event-][data-kind=result]")).toHaveCount(1);
  await page.reload();
  await expect(page.getByTestId("task-title")).toHaveText(EXPLAIN_TITLE);
  await expect(page.getByTestId("explain-result")).toBeVisible();

  const laneButton = workspace(page).locator('[data-show-me-handle="timeline"][data-show-me-id="signal/orders-api/order-errors"]');
  await laneButton.click();
  const lane = page.locator('[data-testid="tl-label-signal"][data-row="orders-api"][data-signal="order-errors"][data-show-me-highlight]');
  await expect(lane).toHaveAttribute("data-show-me-highlight", "amber");
  await expectExposed(lane);
  const band = page.locator(".tl-show-me-band");
  await expect(band).toBeInViewport();
  await expect.poll(async () => Math.abs((await band.boundingBox())!.y - (await lane.boundingBox())!.y)).toBeLessThan(2);
  await expectExposed(page.getByTestId("task-title"));

  await page.setViewportSize({width: 390, height: 844});
  await laneButton.click();
  await expectExposed(lane);
  await expectExposed(laneButton);
  await expect(band).toBeInViewport();
  await expect.poll(async () => Math.abs((await band.boundingBox())!.y - (await lane.boundingBox())!.y)).toBeLessThan(2);
  await page.setViewportSize({width: 1280, height: 720});

  // The Task instruction is the secondary way in: the form opens on the entity, and sending it adds a Task to the same Session.
  await page.getByTestId("task-back").click();
  await node(page, "topology", "orders-api").click();
  await page.getByTestId("explain-add-instruction").click();
  await expect(page.getByTestId("task-type-explain")).toHaveAttribute("aria-selected", "true");
  await expect(page.getByTestId("task-entity")).toHaveValue(/Orders API/);
  await page.getByTestId("task-instruction-input").fill("Why is it degraded?");
  await page.getByTestId("task-submit").click();
  await expect(page.getByTestId("task-title")).toHaveText(EXPLAIN_TITLE);
  await expect(page.getByTestId("task-instruction")).toContainText("Why is it degraded?");
  await expect(page.getByTestId("task-status")).toHaveAttribute("data-status", "done");
});

test("a question about a past moment reaches the app and the assistant with that moment, and a model check started then is about now", async ({ page }) => {
  await boot(page);
  await node(page, "topology", "orders-db").click();
  await expect(page.getByTestId("entity-details")).toBeVisible();
  await expect(page.getByTestId("tl-label-entity").first()).toBeVisible();
  await expect(page.getByTestId("tl-busy")).toHaveCount(0);
  // Now the database is Unhealthy. Twelve hours ago, in the history of the fixture model, it was Healthy.
  await expect(page.getByTestId("explain-entity")).toHaveText("Why is Orders database Unhealthy?");
  const plot = await page.getByTestId("tl-canvas").boundingBox();
  if (!plot) throw new Error("no plot");
  await page.mouse.click(plot.x + plot.width / 2, plot.y + 110);
  await expect(page.getByTestId("moment-bar")).toBeVisible();
  await expect(page.getByTestId("moment-shown")).toHaveText(/^Showing .*, (11|12) h( \d{1,2} min)? ago$/);
  await expect(node(page, "topology", "orders-db")).toHaveAttribute("aria-label", /\(Healthy/);
  await expect(page.getByTestId("explain-entity")).toHaveText(/^Why was Orders database Healthy at (\d{1,2} \w{3} )?\d{2}:\d{2}\?$/);
  await expect.poll(() => new URL(page.url()).searchParams.get("at")).not.toBeNull();
  const at = Date.parse(new URL(page.url()).searchParams.get("at") ?? "");

  await page.getByTestId("explain-entity").click();

  await expect(page.getByTestId("task-status")).toHaveAttribute("data-status", "done");
  await expect(page.getByTestId("task-title")).toHaveText(/^Why was Orders database Healthy at \d{1,2} \w{3} \d{2}:\d{2}\?$/);
  await expect(page.getByTestId("session-title-heading")).toHaveText(/^Why was Orders database Healthy at .+\? \(\d{1,2} \w{3} \d{2}:\d{2}\)$/);
  await expect(page.getByTestId("explain-state-label")).toHaveText(/^State at \d{1,2} \w{3} \d{2}:\d{2}$/);
  await expect(page.getByTestId("explain-state")).toContainText("Healthy");
  await expect(page.getByTestId("explain-moment")).toContainText("The state now may differ.");
  await expect(page.getByTestId("explain-window")).toContainText("the last 24 hours (until");

  // The app keeps the moment with the question, and the scripted assistant read the model as it was then.
  const { session, task } = openTaskIds(page);
  const stored = await (await page.request.get(`/api/sessions/${session}/tasks/${task}`)).json();
  expect(Math.abs(Date.parse(stored.asOf) - at)).toBeLessThan(1000);
  expect(stored.result).toMatchObject({ state: "Healthy", causes: [], window: { to: stored.asOf } });
  const stream = await (await page.request.get(`/api/sessions/${session}/tasks/${task}/events`)).text();
  const read = stream
    .split("\n")
    .filter((line) => line.startsWith("data: {"))
    .map((line) => JSON.parse(line.slice(6)) as { kind?: string; payload?: { name?: string; arguments?: string } })
    .find((event) => event.kind === "tool_call" && event.payload?.name === "monitor_healthmodels_inspect");
  expect(JSON.parse(read?.payload?.arguments ?? "{}")).toMatchObject({ entity: "orders-db", timestamp: stored.asOf, "end-at": stored.asOf, "start-at": stored.result.window.from });

  // A reload shows the same moment and the same answer.
  await page.reload();
  await expect(page.getByTestId("moment-bar")).toBeVisible();
  await expect(page.getByTestId("explain-moment")).toBeVisible();
  await expect(node(page, "topology", "orders-db")).toHaveAttribute("aria-label", /\(Healthy/);

  // A reader can go back to live health and follow the saved explanation to the moment it describes.
  await page.getByTestId("moment-now").click();
  await expect(page.getByTestId("moment-bar")).toHaveCount(0);
  await workspace(page).locator('[data-show-me-handle="panel"][data-show-me-id="entity/orders-db"]').click();
  await expect(page.locator('[data-show-me-entity="orders-db"]')).toHaveAttribute("data-show-me-highlight", "violet");
  await expect.poll(() => Date.parse(new URL(page.url()).searchParams.get("at") ?? "")).toBe(Date.parse(stored.asOf));
  await expect(node(page, "topology", "orders-db")).toHaveAttribute("aria-label", /Healthy/);

  // A model check is about now: the menu says so, the Task names no moment, and the app takes none for one.
  await page.getByTestId("task-menu").click();
  await expect(page.getByTestId("menu-review")).toContainText("as it is now");
  await page.getByTestId("menu-review").click();
  await expect(page.getByTestId("task-title")).toHaveText("Check hm-local");
  await expect(page.getByTestId("task-status")).toHaveAttribute("data-status", "done");
  const check = openTaskIds(page);
  expect(await (await page.request.get(`/api/sessions/${check.session}/tasks/${check.task}`)).json()).not.toHaveProperty("asOf");
  const refused = await page.request.post(`/api/sessions/${check.session}/tasks`, { data: { type: "review", target: stored.target, asOf: stored.asOf } });
  expect([refused.status(), (await refused.json()).error.code]).toEqual([400, "invalid_as_of"]);

  await page.getByTestId("moment-now").click();
  await expect(page.getByTestId("moment-bar")).toHaveCount(0);
  await expect(node(page, "topology", "orders-db")).toHaveAttribute("aria-label", /\(Unhealthy/);
});

test("a Design targets the design model and proposes its entities as a diff", async ({ page }) => {
  await boot(page);
  await newSession(page, "Real backend design");
  await page.getByTestId("task-type-design").click();
  await expect(page.getByTestId("task-target")).toHaveValue("hm-local-design (rg-local)");
  await expect(page.getByTestId("task-workload")).toHaveValue("rg-local");
  await page.getByTestId("task-repository").fill("https://github.com/contoso/orders");
  await page.getByTestId("task-submit").click();

  await expect(page.getByTestId("task-title")).toHaveText("Design for contoso/orders");
  await expect(page.getByTestId("task-target")).toContainText("hm-local-design");
  await expect(page.getByTestId("task-status")).toHaveAttribute("data-status", "done");
  await expect(page.getByTestId("diff-result")).toBeVisible();
  await expect(page.getByTestId("change-c2")).toContainText("catalog-api");

  // The design model is not the one on screen: the comparison draws both sides from the diff itself.
  await page.getByTestId("compare-toggle").click();
  await expect(node(page, "graph-proposed", "catalog-api")).toHaveAttribute("data-badge", "added");
  await expect(node(page, "graph-base", "catalog-api")).toHaveCount(0);

  await workspace(page).locator('[data-show-me-id="comparison"]').click();
  await expect(page.locator("[data-show-me-comparison]")).toHaveAttribute("data-show-me-highlight", "violet");
  await expectExposed(page.getByTestId("task-title"));

  // The Apply dialog names the design model, never the live one.
  await page.getByTestId("select-all").click();
  await page.getByTestId("apply-button").click();
  await expect(page.getByTestId("apply-dialog-target")).toHaveText("hm-local-design (rg-local)");
  await page.getByTestId("apply-cancel").click();

  const ids = openTaskIds(page);
  await workspace(page).locator('[data-show-me-id="view/coverage"]').click();
  await expect(page.getByTestId("model-picker-selected")).toContainText("hm-local-design");
  await expect(page.locator('[data-graph-area][data-view="coverage"]')).toHaveAttribute("data-show-me-highlight", "blue");
  await expectExposed(page.getByTestId("task-title"));
  expect(openTaskIds(page)).toEqual(ids);
});

test("the timeline reads the model's history through the real app in tiles, and a tile that closed is confirmed instead of sent again", async ({ page }) => {
  const answers: { url: URL; status: number }[] = [];
  page.on("response", (response) => {
    const url = new URL(response.url());
    if (url.pathname === "/api/timeline") answers.push({ url, status: response.status() });
  });
  await boot(page);
  await page.getByTestId("timeline-toggle").click();
  await expect(page.getByTestId("tl-label-entity").first()).toBeVisible();
  await page.getByTestId("tl-expand-all").click();
  await expect(page.getByTestId("tl-label-signal").first()).toBeVisible();
  await expect.poll(() => answers.some((answer) => answer.url.searchParams.get("include") === "signals" && answer.status === 200)).toBe(true);

  // Every window begins and ends on a day (a week for the states), so the same window is always the same address.
  const DAY = 86_400_000;
  for (const { url } of answers) {
    expect(Date.parse(url.searchParams.get("from") ?? "") % DAY, url.search).toBe(0);
    expect(Date.parse(url.searchParams.get("to") ?? "") % DAY, url.search).toBe(0);
  }
  expect(answers.every((answer) => answer.status === 200)).toBe(true);
  await expect(page.getByTestId("tl-retry")).toHaveCount(0);

  // A day that is over: the app says the browser may keep it, and the second time only confirms it.
  const today = Math.floor(Date.now() / DAY) * DAY;
  const closed = `/api/timeline?model=${LIVE_MODEL}&resourceGroup=rg-local&subscription=00000000-0000-0000-0000-000000000000&from=${new Date(today - 2 * DAY).toISOString()}&to=${new Date(today - DAY).toISOString()}&include=signals&entity=orders-db`;
  const read = await page.evaluate(async (target) => {
    const first = await fetch(target);
    const one = await first.text();
    const second = await fetch(target);
    const same = (await second.text()) === one;
    const asked = await fetch(target, { headers: { "If-None-Match": first.headers.get("etag") ?? "" } });
    const sizes = (performance.getEntriesByType("resource") as PerformanceResourceTiming[]).filter((entry) => entry.name.endsWith(target)).map((entry) => entry.transferSize);
    return { caching: first.headers.get("cache-control"), tagged: first.headers.get("etag") !== null, same, asked: asked.status, sizes, points: (JSON.parse(one) as { series: { points: unknown[] }[] }).series[0]?.points.length ?? 0 };
  }, closed);

  expect(read).toMatchObject({ caching: "private, no-cache", tagged: true, same: true, asked: 304 });
  expect(read.points).toBeGreaterThan(10);
  // The browser's own second read went to the app and came back without a body: a few hundred bytes of headers.
  expect(read.sizes[1]).toBeGreaterThan(0);
  expect(read.sizes[1]).toBeLessThan((read.sizes[0] ?? 0) / 5);
});

test("a builder session reviews signal evidence, creates the workload plan and grants monitoring access", async ({
  page,
  request,
}) => {
  await page.goto("/builder");
  const builder = page.frameLocator('iframe[title="Health model builder"]');
  await expect(builder.getByRole("heading", { name: "Select Azure resources" })).toBeVisible();
  const prefix = builder.getByLabel("Model name prefix");
  const suggestions = builder.getByRole("group", {name: "Suggested model names"});
  await prefix.fill("custom-workload");
  await builder.getByRole("checkbox", {name: /^orders-api /}).check();
  await expect(suggestions.getByRole("button", {name: "hm-orders-api", exact: true})).toBeVisible();
  await builder.getByRole("checkbox", { name: /Include the entire rg-local/ }).check();
  await expect(prefix).toHaveValue("custom-workload");
  await suggestions.getByRole("button", {name: "hm-local", exact: true}).click();
  await expect(prefix).toHaveValue("hm-local");
  await builder.getByRole("button", { name: "Analyze resources" }).click();

  await expect(builder.getByRole("heading", { name: "Confirm the workload" })).toBeVisible();
  await expect(page).toHaveURL(/\/builder\?session=/);
  const sessionUrl = page.url();
  const explorer = builder.getByRole("region", { name: "Planning questions" });
  await expect(explorer).toContainText("Question explorer");
  await explorer.getByRole("button", { name: "Start question walkthrough" }).click();
  const questionInspector = explorer.getByRole("complementary", { name: "Selected graph node" });
  await questionInspector.getByLabel("Answer").fill("stored");
  await questionInspector.getByRole("button", { name: "Record answer" }).click();
  await expect(questionInspector).toContainText("orders-db saturation threshold");
  const explorerSession = new URL(sessionUrl).searchParams.get("session")!;
  await expect.poll(async () => {
    const planning = await (await request.get(`/api/sessions/${explorerSession}/planning`)).json();
    return planning.planning.answers["agent.q_workload_completion"];
  }).toMatchObject({ state: "answered", value: "stored" });
  const requestDownload = page.waitForEvent("download");
  await explorer.getByRole("button", { name: "Export request for answers" }).click();
  expect((await requestDownload).suggestedFilename()).toBe("request_for_answers.json");
  await explorer.getByRole("button", { name: "Open full-screen explorer" }).click();
  await expect(page).toHaveURL(new RegExp(`/question-graph\\?session=${explorerSession}$`));
  await expect(page.getByRole("heading", { name: "Resolve workload-specific questions", level: 2 })).toBeVisible();
  const sessionIndex = page.locator(".question-graph-index");
  await sessionIndex.locator("> summary").click();
  await sessionIndex.getByRole("button", { name: /Completion boundary/ }).click();
  await expect(page.getByRole("complementary", { name: "Selected graph node" })).toContainText("Answered");
  await page.goto(sessionUrl);
  await page.reload();
  const inspector = builder.getByRole("complementary", {name: "Show me details"});
  const resourceButton = builder.locator('[data-show-me-id="resource/R1"]').first();
  await resourceButton.focus();
  await resourceButton.press("Enter");
  await expect(inspector.locator('[data-builder-id="resource/R1"]')).toHaveAttribute("data-show-me-highlight", "blue");
  await expect(inspector).toContainText("Azure ID");
  await expectExposed(resourceButton);
  await inspector.getByRole("button", {name: "Close details"}).click();
  await expect(resourceButton).toBeFocused();
  await page.setViewportSize({width: 390, height: 844});
  const evidenceButton = builder.getByRole("button", {name: "Show me – Observed signal"}).first();
  await evidenceButton.click();
  const evidence = inspector.locator('[data-builder-target="signal"]');
  await expect(evidence).toHaveAttribute("data-show-me-highlight", "amber");
  await expect(evidence).toContainText("Observed");
  await expectExposed(evidenceButton);
  await expectExposed(evidence);
  await inspector.getByRole("button", {name: "Close details"}).click();
  await page.setViewportSize({width: 1280, height: 720});
  const plan = builder.getByRole("region", { name: "Proposed health model" });
  const structure = plan.getByRole("region", { name: /^Workload structure/ });
  const flow = structure.getByRole("button", { name: "Serve incoming requests reliably, User flow" });
  await flow.focus();
  await flow.press("Enter");
  await expect(flow).toHaveAttribute("aria-pressed", "true");
  await expect(plan.locator(".plan-node-detail")).toContainText("Depends on Application compute.");
  const paintedEdges = (diagram: Locator) => diagram.locator("path.react-flow__edge-path").evaluateAll(paths =>
    paths.filter(path => (path as SVGPathElement).getTotalLength() > 0 && getComputedStyle(path).stroke !== "none").length,
  );
  await expect.poll(() => paintedEdges(structure)).toBe(await structure.locator(".react-flow__node").count() - 1);
  const signal = plan.getByRole("list", {name: "Signals to create"}).getByRole("listitem").filter({hasText: "orders-api · CpuPercentage"});
  await expect(signal).toContainText("Average over 5 minutes");
  await expect(signal).toContainText("Unhealthy when above 80%");
  await expect(signal).toContainText("Observed 12%");
  await expect(signal).toContainText("Predicted state for this sample: Healthy");
  const activity = builder.locator("details.run-activity");
  await expect(activity.locator("summary")).toContainText("Analysis activity");
  await expect(activity.locator("summary")).toContainText("5 tool calls");
  await expect(activity.getByRole("list", {name: "Steps"})).toBeHidden();
  await activity.locator("summary").click();
  await expect(activity.getByText("Requesting workload analysis from Foundry", { exact: true })).toBeVisible();
  await activity.getByRole("button", {name: /technical details of Wrote the result/}).click();
  const returned = builder.getByRole("region", {name: "Technical details"});
  await expect(returned).toContainText("submit_result");
  await expect(returned).toContainText("Accepted by the result validator.");
  await returned.press("Escape");
  await expect(builder.getByLabel("Display name of orders-api", { exact: true })).toHaveCount(0);
  await builder.getByLabel("Workload role of orders-api", { exact: true }).fill("Handles synchronous API requests");
  await builder.getByLabel("Include orders-db", { exact: true }).uncheck();
  await expect(structure.getByRole("button", { name: "orders-db, Azure resource" })).toHaveCount(0);
  const adjustment = "Prioritize primary request latency.";
  await builder.getByRole("textbox", {name: "What should change?"}).fill(adjustment);
  await builder.getByRole("button", {name: "Revise plan", exact: true}).click();
  const revised = builder.getByRole("region", {name: "Latest plan revision"});
  await expect(revised).toContainText(adjustment);
  await page.reload();
  await expect(revised).toContainText(adjustment);
  await expect(plan.getByRole("region", {name: "Why these choices were made"})).toContainText("Prioritize primary request latency");
  await expect(builder.getByLabel("Workload role of orders-api", {exact: true})).toHaveValue("Handles synchronous API requests");
  await expect(structure.getByRole("button", {name: "orders-db, Azure resource"})).toHaveCount(0);
  await builder.getByRole("button", { name: "Confirm and suggest models" }).click();
  await expect(builder.getByRole("heading", { name: "Compare model designs" })).toBeVisible();
  await expect(builder.getByRole("radio")).toHaveCount(2);
  const alternate = await builder.getByRole("radio", {checked: false}).inputValue();
  const designButton = builder.locator(`[data-show-me-id="design/${alternate}"]`);
  const before = await builder.getByRole("radio", {checked: true}).getAttribute("value");
  await designButton.click();
  await expect(inspector.locator(`[data-builder-id="design/${alternate}"]`)).toHaveAttribute("data-show-me-highlight", "violet");
  await expect(inspector.getByRole("region", {name: /^Design preview/})).toBeVisible();
  await expectExposed(designButton);
  await inspector.getByRole("button", {name: "Close details"}).click();
  await expect(builder.getByRole("radio", {checked: true})).toHaveValue(before!);
  await builder.getByRole("radio", { name: /^Workload operation/ }).check();
  await expect(builder.getByRole("radio", { name: /^Workload operation/ })).toHaveValue("planned-workload");
  await builder.getByRole("button", { name: "Preview selected model" }).click();

  const name = await builder.locator(".target dd").first().innerText();
  expect(name).toMatch(/^hm-local-[a-f0-9]{16}$/);
  const diagram = builder.getByRole("region", { name: /^Designer layout/ });
  await expect(builder.locator(".diagram-canvas")).toHaveCount(1);
  await diagram.getByRole("button", { name: "orders-api, Azure resource" }).click();
  await expect(builder.getByRole("figure", { name: /^Designer layout/ }).locator(".plan-node-detail")).toContainText("Handles synchronous API requests");
  const positions = await diagram.locator(".react-flow__node").evaluateAll((nodes) =>
    nodes.map((node) => {
      const transform = new DOMMatrixReadOnly(getComputedStyle(node).transform);
      return { displayName: node.querySelector(".entity-node__name")!.textContent!, position: [transform.e, transform.f] };
    }),
  );
  await expect.poll(() => paintedEdges(diagram)).toBe(positions.length - 1);
  expect(positions.some((node) => node.displayName === "orders-api")).toBe(true);
  expect(positions.map((node) => node.displayName)).toEqual(expect.arrayContaining([
    "Serve incoming requests reliably",
    "Application compute",
    "Durable storage",
  ]));
  expect(positions.map((node) => node.displayName)).not.toContain("orders-db");
  for (const filename of ["plan.md", "modelspec.md", "request_for_answers.json"]) {
    const downloaded = page.waitForEvent("download");
    await builder.getByRole("button", { name: "Download " + filename }).click();
    const file = await downloaded;
    expect(file.suggestedFilename()).toBe(filename);
    const stream = await file.createReadStream();
    const chunks: Buffer[] = [];
    for await (const chunk of stream!) chunks.push(Buffer.from(chunk));
    const markdown = Buffer.concat(chunks).toString("utf8");
    if (filename === "request_for_answers.json") {
      const request = JSON.parse(markdown);
      expect(request.schema_version).toBe("1.0.0");
      expect(request.questions).toEqual(expect.arrayContaining([
        expect.objectContaining({ id: "Q_WORKLOAD_COMPLETION" }),
      ]));
    } else {
      expect(markdown).toContain("orders-api");
      expect(markdown).toContain(name);
      expect(markdown).toContain(adjustment);
      expect(markdown).toContain("Prioritize primary request latency");
      expect(markdown).toContain("Q\\_WORKLOAD\\_COMPLETION");
      expect(markdown).not.toContain("```mermaid");
      expect(markdown).not.toContain("[[show:");
      if (filename === "modelspec.md") expect(markdown).toContain("Handles synchronous API requests");
    }
  }
  const catalog = async () =>
    (await (await request.get("/api/health-models")).json()).models as { name: string }[];
  await builder.getByRole("button", { name: "Create health model", exact: true }).click();
  await builder.getByText("Resources that need monitoring access (1)", { exact: true }).click();
  await expect(builder.getByRole("group", { name: /^Create .* in Azure\?/ })).toContainText("/providers/Microsoft.App/containerApps/orders-api");
  await builder.getByRole("button", { name: "Cancel", exact: true }).click();
  expect((await catalog()).some((m) => m.name === name)).toBe(false);
  await builder.getByRole("button", { name: "Create health model", exact: true }).click();
  await builder.getByRole("button", { name: "Confirm creation in Azure" }).click();
  await expect(builder.getByRole("heading", { name: "Health model created" })).toBeVisible();
  await expect(builder.getByRole("button", { name: "Tour this model" })).toBeEnabled();
  const access = builder.getByRole("region", { name: "Signal access" });
  await expect(access).toContainText("orders-api");
  await expect(access).not.toContainText("orders-store");
  await access.getByRole("button", { name: "Grant Monitoring Reader" }).click();
  await expect(access).toContainText("Monitoring Reader confirmed");
  await page.goto(sessionUrl);
  await expect(access).toContainText("Monitoring Reader confirmed");
  await expect(builder.getByRole("heading", { name: "Health model created" })).toBeVisible();
  await builder.getByRole("button", { name: "Tour this model" }).click();
  const tour = page.getByTestId("assistant-tour");
  await expect(page.getByTestId("model-picker-selected")).toContainText(name);
  await expect(tour.getByTestId("tour-stop-title")).toHaveText("Meet your new model");
  await expect(tour).toContainText(name);
  await tour.getByRole("button", { name: "Check signal readings" }).click();
  await expect(tour.getByTestId("tour-stop-title")).toHaveText("First signal readings");
  await expect(tour.locator('[data-signal-status="waiting"]').first()).toBeVisible();
  await tour.getByRole("button", { name: "End tour" }).click();
  await expect(page).not.toHaveURL(/tour=created/);
  await expect(page.getByTestId("model-picker-selected")).toContainText(name);

  await page.goto(sessionUrl);
  await builder.getByRole("button", { name: "Open health model" }).click();
  await expect(page.getByTestId("model-picker-selected")).toContainText(name);
  await expect(tour).toHaveCount(0);
  const data = await request.get("/api/health-model" + new URL(page.url()).search);
  expect(data.ok()).toBe(true);
  const model = await data.json();
  expect(model.entities).toHaveLength(positions.length);
  for (const node of positions) {
    expect(model.entities).toContainEqual(
      expect.objectContaining({
        displayName: node.displayName,
        canvasPosition: { x: node.position[0], y: node.position[1] },
      }),
    );
  }
  const session = await (
    await request.get("/api/sessions/" + new URL(sessionUrl).searchParams.get("session"))
  ).json();
  expect(session.tasks).toHaveLength(3);
});

async function observeV2(page: Page) {
  const errors: string[] = [];
  await page.addInitScript(() => {
    const target = window as unknown as { __v2Csp: string[] };
    target.__v2Csp = [];
    document.addEventListener("securitypolicyviolation", event => target.__v2Csp.push(
      `${event.violatedDirective} ${event.blockedURI} ${event.sourceFile}:${event.lineNumber} ${event.sample}`,
    ));
  });
  page.on("pageerror", error => errors.push(error.message));
  page.on("console", message => { if (message.type() === "error") errors.push(message.text()); });
  return async () => {
    const host = await page.evaluate(() => ({
      violations: (window as unknown as { __v2Csp: string[] }).__v2Csp,
      overflow: document.documentElement.scrollWidth > document.documentElement.clientWidth,
    }));
    expect(host).toEqual({ violations: [], overflow: false });
    const child = page.frames().find(item => item.url().includes("/builder/view/"));
    if (child) expect(await child.evaluate(() => ({
      violations: (window as unknown as { __v2Csp: string[] }).__v2Csp,
      overflow: document.documentElement.scrollWidth > document.documentElement.clientWidth,
    }))).toEqual({ violations: [], overflow: false });
    expect(errors).toEqual([]);
  };
}

test("V2 keeps both version tabs locked while a builder operation is in flight", async ({ page }) => {
  const assertClean = await observeV2(page);
  let release!: () => void;
  let received!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  const requestStarted = new Promise<void>(resolve => { received = resolve; });
  await page.route("**/api/builder/mcp", async route => {
    const body = route.request().postDataJSON() as { method?: string; params?: { name?: string } } | null;
    if (body?.method === "tools/call" && body.params?.name === "builder_v2_start") {
      received();
      await held;
    }
    await route.continue();
  });
  try {
    await page.goto("/builder");
    const frame = page.frameLocator('iframe[title="Health model builder"]');
    await frame.getByRole("tab", { name: "V2" }).click();
    const builder = frame.getByRole("tabpanel", { name: "V2" });
    await builder.getByRole("checkbox", { name: /^orders-api / }).check();
    await builder.getByLabel("Model name prefix").fill("v2-busy");
    await builder.getByRole("button", { name: "Preview resource model" }).click();
    await requestStarted;
    for (const name of ["V1", "V2", "V3"]) await expect(frame.getByRole("tab", { name })).toBeDisabled();
  } finally {
    release();
  }
  await expect(page.frameLocator('iframe[title="Health model builder"]')
    .getByRole("heading", { name: "Resource health model" })).toBeVisible();
  await assertClean();
});

test("V2 keeps unsaved edits when another view changes the answer ledger", async ({ page, request }) => {
  const assertClean = await observeV2(page);
  await page.goto("/builder");
  const frame = page.frameLocator('iframe[title="Health model builder"]');
  await frame.getByRole("tab", { name: "V2" }).click();
  const builder = frame.getByRole("tabpanel", { name: "V2" });
  await builder.getByRole("checkbox", { name: /^orders-api / }).check();
  await builder.getByLabel("Model name prefix").fill("v2-concurrent");
  await builder.getByRole("button", { name: "Preview resource model" }).click();
  await builder.getByRole("button", { name: "Add Information" }).click();
  await builder.getByRole("checkbox", { name: "API", exact: true }).check();
  await builder.getByRole("checkbox", { name: /Alert when the workload is unavailable/ }).check();
  await builder.getByRole("button", { name: "Update", exact: true }).click();
  await expect(builder.getByRole("heading", { name: "Outcome-oriented health model" })).toBeVisible({ timeout: 30000 });
  await builder.getByRole("button", { name: "Customize More", exact: true }).click();
  const dynamic = builder.locator(".v2-question").filter({
    hasText: "What confirms that the selected workload completed its result?",
  });
  await dynamic.locator("input[list]").fill("stored");
  const note = builder.getByRole("textbox", { name: "Refinement note (optional)" });
  await note.fill("Keep the result visible.");
  const sessionId = new URL(page.url()).searchParams.get("session")!;
  const changed = await request.put(`/api/sessions/${sessionId}/planning/questions/Q_CRITICAL_ROUTE`,
    { data: { state: "unknown" } });
  expect(changed.ok()).toBe(true);
  await builder.getByRole("button", { name: "Update", exact: true }).click();
  await expect(builder.getByRole("alert")).toContainText("changed in another view");
  await expect(dynamic.locator("input[list]")).toHaveValue("stored");
  await expect(note).toHaveValue("Keep the result visible.");
  await builder.getByRole("button", { name: "Update", exact: true }).click();
  await expect(builder.getByRole("button", { name: "Build", exact: true })).toBeEnabled({ timeout: 30000 });
  const planning = await (await request.get(`/api/sessions/${sessionId}/planning`)).json();
  expect(planning.planning.answers["agent.q_workload_completion"].value).toBe("stored");
  expect(planning.planning.answers["workload.criticalResult"].state).toBe("unknown");
  await assertClean();
});

test("V2 requires saved workload context to be reapplied after the resources change", async ({ page }) => {
  const assertClean = await observeV2(page);
  await page.goto("/builder");
  const frame = page.frameLocator('iframe[title="Health model builder"]');
  await frame.getByRole("tab", { name: "V2" }).click();
  const builder = frame.getByRole("tabpanel", { name: "V2" });
  await builder.getByRole("checkbox", { name: /^orders-api / }).check();
  await builder.getByLabel("Model name prefix").fill("v2-rescope");
  await builder.getByRole("button", { name: "Preview resource model" }).click();
  await builder.getByRole("button", { name: "Add Information" }).click();
  await builder.getByRole("checkbox", { name: "API", exact: true }).check();
  await builder.getByRole("checkbox", { name: /Alert when the workload is unavailable/ }).check();
  await builder.getByRole("button", { name: "Update", exact: true }).click();
  await expect(builder.getByRole("heading", { name: "Outcome-oriented health model" })).toBeVisible({ timeout: 30000 });
  await builder.getByRole("button", { name: "1 Resources" }).click();
  await builder.getByRole("checkbox", { name: /^orders-api / }).uncheck();
  await builder.getByRole("checkbox", { name: /^orders-store / }).check();
  await builder.getByRole("button", { name: "Preview resource model" }).click();
  await expect(builder.getByRole("heading", { name: "Resource health model" })).toBeVisible();
  await expect(builder.getByRole("button", { name: "4 Customize More" })).toBeDisabled();
  await expect(builder.getByRole("button", { name: "Build", exact: true })).toBeEnabled();
  await builder.getByRole("button", { name: "Add Information" }).click();
  await expect(builder.getByRole("button", { name: "Build", exact: true })).toBeDisabled();
  await expect(builder.getByRole("button", { name: "Customize More", exact: true })).toBeDisabled();
  await expect(builder.getByRole("button", { name: "Update", exact: true })).toBeEnabled();
  await builder.getByRole("button", { name: "Update", exact: true }).click();
  await expect(builder.getByRole("heading", { name: "Outcome-oriented health model" })).toBeVisible({ timeout: 30000 });
  await expect(builder.getByRole("button", { name: "Customize More", exact: true })).toBeEnabled();
  await assertClean();
});

for (const width of [1280, 390]) {
  for (const theme of ["light", "dark"] as const) {
    test(`V2 builder saves and applies a model at ${width}px in ${theme}`, async ({ page, request }) => {
      await page.setViewportSize({ width, height: 900 });
      await page.emulateMedia({ colorScheme: theme, reducedMotion: width === 390 ? "reduce" : "no-preference" });
      const assertClean = await observeV2(page);
      const shot = async (name: string) => {
        const directory = process.env.V2_VISUAL_DIR;
        if (directory) await mkdir(directory, { recursive: true });
        await assertClean();
        await page.screenshot({
          path: directory ? join(directory, `${width}-${theme}-${name}.png`) : test.info().outputPath(`${name}.png`),
        });
      };

      await page.goto("/builder");
      const frame = page.frameLocator('iframe[title="Health model builder"]');
      const v1 = frame.getByRole("tabpanel", { name: "V1" });
      await v1.getByLabel("Model name prefix").fill("v1-draft");
      await frame.getByRole("tab", { name: "V2" }).click();
      const builder = frame.getByRole("tabpanel", { name: "V2" });
      await expect(builder.getByRole("heading", { name: "What a health model does" })).toBeVisible();
      await expect(builder.locator(".v2-explainer li").first()).toHaveCSS(
        "animation-name", width === 390 ? "none" : "v2-explain",
      );
      await builder.getByRole("checkbox", { name: /^orders-api / }).check();
      await builder.getByLabel("Model name prefix").fill("v2-demo");
      await shot("resources");
      await page.emulateMedia({ colorScheme: theme === "light" ? "dark" : "light" });
      await expect.poll(async () => page.frames().find(item => item.url().includes("/builder/view/"))
        ?.evaluate(() => document.documentElement.style.colorScheme)).toBe(theme === "light" ? "dark" : "light");
      await expect(builder.getByLabel("Model name prefix")).toHaveValue("v2-demo");
      await page.emulateMedia({ colorScheme: theme });
      await expect.poll(async () => page.frames().find(item => item.url().includes("/builder/view/"))
        ?.evaluate(() => document.documentElement.style.colorScheme)).toBe(theme);
      await frame.getByRole("tab", { name: "V1" }).click();
      await expect(v1.getByLabel("Model name prefix")).toHaveValue("v1-draft");
      await frame.getByRole("tab", { name: "V2" }).click();
      await expect(builder.getByLabel("Model name prefix")).toHaveValue("v2-demo");
      await expect(builder.getByRole("checkbox", { name: /^orders-api / })).toBeChecked();
      await builder.getByRole("button", { name: "Preview resource model" }).click();
      await expect(builder.getByRole("heading", { name: "Resource health model" })).toBeVisible();
      await shot("resource-model");
      await builder.getByRole("button", { name: "Build", exact: true }).click();
      await expect(builder.getByRole("heading", { name: "Review before Apply" })).toBeVisible();
      await expect(builder.getByText("Limited context.", { exact: false })).toBeVisible();
      await expect(builder.getByText("Resource availability / Selected resources:", { exact: false })).toHaveCount(0);
      await expect(builder.getByText("Region", { exact: true })).toBeVisible();
      await builder.getByRole("button", { name: "Back", exact: true }).click();
      await expect(builder.getByRole("heading", { name: "Resource health model" })).toBeVisible();
      await builder.getByRole("button", { name: "Change resources" }).click();
      await builder.getByLabel("Model name prefix").fill("pending-change");
      await expect(builder.getByRole("button", { name: "2 Resource Model" })).toBeDisabled();
      await expect(builder.getByRole("button", { name: "5 Review & Apply" })).toBeDisabled();
      await builder.getByRole("button", { name: "Discard resource edits" }).click();
      await expect(builder.getByLabel("Model name prefix")).toHaveValue("v2-demo");
      await builder.getByRole("button", { name: "2 Resource Model" }).click();
      await builder.getByRole("button", { name: "Add Information" }).click();

      await builder.getByRole("checkbox", { name: "API", exact: true }).check();
      await builder.getByRole("checkbox", { name: "Data pipeline", exact: true }).check();
      await builder.getByRole("checkbox", { name: /Alert when the workload is unavailable/ }).check();
      await builder.getByRole("checkbox", { name: /Know when Azure SQL is unavailable/ }).check();
      const apiChoice = builder.getByRole("checkbox", { name: "API", exact: true }).locator("xpath=../../..");
      await expect(apiChoice).toHaveCSS("border-color", theme === "light" ? "rgb(164, 83, 0)" : "rgb(241, 174, 99)");
      const unbacked = builder.getByRole("checkbox", { name: "Data pipeline", exact: true }).locator("xpath=../../..");
      await unbacked.getByRole("button", { name: "No match" }).hover();
      await expect(unbacked.getByRole("tooltip")).toBeVisible();
      await unbacked.getByRole("button", { name: "No match" }).focus();
      await expect(unbacked.getByRole("tooltip")).toBeVisible();
      await unbacked.getByRole("button", { name: "No match" }).click();
      await expect(unbacked.getByRole("button", { name: "No match" })).toHaveAttribute("aria-expanded", "true");
      const tooltipBox = await unbacked.getByRole("tooltip").boundingBox();
      expect(tooltipBox).not.toBeNull();
      expect(tooltipBox!.x).toBeGreaterThanOrEqual(0);
      expect(tooltipBox!.y).toBeGreaterThanOrEqual(0);
      expect(tooltipBox!.x + tooltipBox!.width).toBeLessThanOrEqual(width);
      expect(tooltipBox!.y + tooltipBox!.height).toBeLessThanOrEqual(900);
      await shot("tooltip");
      await expect(builder.getByText("Binding missing", { exact: true })).toBeVisible();
      await expect(builder.getByRole("button", { name: "Build", exact: true })).toBeDisabled();
      await expect(builder.getByRole("button", { name: "Customize More", exact: true })).toBeDisabled();
      await expect(builder.getByRole("button", { name: "2 Resource Model" })).toBeDisabled();
      await builder.getByRole("heading", { name: "Select workload classes" }).scrollIntoViewIfNeeded();
      await expect.poll(async () => {
        const popup = unbacked.locator('[role="tooltip"]');
        if (!(await popup.isVisible())) return true;
        const anchor = await unbacked.getByRole("button", { name: "No match" }).boundingBox();
        const pop = await popup.boundingBox();
        if (!anchor || !pop) return true;
        if (anchor.y + anchor.height <= 0 || anchor.y >= 900) return false;
        return Math.min(Math.abs(pop.y + pop.height - anchor.y), Math.abs(pop.y - anchor.y - anchor.height)) <= 8;
      }).toBe(true);
      await shot("workload-dirty");
      await frame.getByRole("tab", { name: "V1" }).click();
      await frame.getByRole("tab", { name: "V2" }).click();
      await expect(builder.getByRole("checkbox", { name: "Data pipeline", exact: true })).toBeChecked();
      await builder.getByRole("button", { name: "Update", exact: true }).click();
      await expect(builder.getByRole("heading", { name: "Outcome-oriented health model" })).toBeVisible({ timeout: 30000 });
      await expect(builder.getByText("The agent is updating the saved model…")).toHaveCount(0, { timeout: 30000 });
      const activityPanel = builder.getByRole("complementary", { name: "Last agent run" });
      await expect(activityPanel).toBeVisible();
      await expect(activityPanel).toContainText("load_skill");
      await expect(activityPanel).toContainText("healthmodel-plan");
      await expect(activityPanel).toContainText("healthmodel-build");
      await expect(activityPanel).toContainText("submit_result");
      await shot("workload-updated-activity");
      await expect(builder.locator(".v2-preview-notes").getByText(/Data pipeline has no matching selected resource/)).toBeVisible();
      await builder.getByRole("button", { name: "Build", exact: true }).click();
      await expect(builder.getByRole("heading", { name: "Review before Apply" })).toBeVisible();
      await builder.getByText("Why the model changed", { exact: true }).click();
      await expect(builder.getByText("Your input", { exact: false }).first()).toBeVisible();
      await expect(builder.locator(".v2-section").getByText("Review where the actionable alert should be placed.", { exact: false })).toBeVisible();
      await builder.getByRole("button", { name: "Back", exact: true }).click();
      await expect(builder.getByRole("heading", { name: "Select workload classes" })).toBeVisible();
      await builder.getByRole("button", { name: "Customize More", exact: true }).click();
      await expect(builder.getByText("Proposed patterns", { exact: true })).toBeVisible();
      const dynamic = builder.locator(".v2-question").filter({
        hasText: "What confirms that the selected workload completed its result?",
      });
      await expect(dynamic).toBeVisible();
      await expect(dynamic).toContainText("Proposed by agent:");
      await expect(builder.locator(".v2-question").filter({
        hasText: "Which operation or result shows the workload is usable?",
      })).toContainText("Proposed by agent: API operation");
      const sessionId = new URL(page.url()).searchParams.get("session")!;
      let planning = await (await request.get(`/api/sessions/${sessionId}/planning`)).json();
      expect(planning.planning.answers["agent.q_workload_completion"]).toBeUndefined();
      await dynamic.scrollIntoViewIfNeeded();
      await shot("customize");
      await dynamic.locator("input[list]").fill("stored");
      await builder.locator(".v2-question").filter({ hasText: "Which operation or result shows the workload is usable?" })
        .getByRole("button", { name: "Unknown", exact: true }).click();
      await builder.locator(".v2-question").filter({ hasText: "Which Azure SQL database should be monitored?" })
        .getByRole("button", { name: "Declined", exact: true }).click();
      await expect(builder.getByRole("button", { name: "Build", exact: true })).toBeDisabled();
      await builder.getByRole("textbox", { name: "Refinement note (optional)" }).fill("Keep the result observable.");
      await expect(builder.getByRole("textbox", { name: "Refinement note (optional)" }))
        .toHaveCSS("border-color", theme === "light" ? "rgb(164, 83, 0)" : "rgb(241, 174, 99)");
      await builder.getByRole("button", { name: "Update", exact: true }).click();
      await expect.poll(async () => {
        planning = await (await request.get(`/api/sessions/${sessionId}/planning`)).json();
        return planning.planning.answers["agent.q_workload_completion"]?.value;
      }).toBe("stored");
      expect(planning.planning.answers["workload.criticalResult"].state).toBe("unknown");
      expect(planning.planning.answers["sql.database"].state).toBe("declined");
      await expect(builder.getByRole("button", { name: "Build", exact: true })).toBeEnabled({ timeout: 30000 });
      const more = builder.getByText(/^More ready decisions \(/);
      if (await more.isVisible()) await more.click();
      await expect(builder.locator(".v2-question").getByText("How many seconds may the selected result take?")).toBeVisible({ timeout: 30000 });
      await assertClean();
      await page.reload();
      await expect(builder.getByRole("heading", { name: "Customize More", exact: true })).toBeVisible();
      await builder.getByRole("button", { name: "Build", exact: true }).click();
      await expect(builder.getByRole("heading", { name: "Review before Apply" })).toBeVisible();
      await expect(builder.getByText("Unknown: Which operation or result shows the workload is usable?")).toBeVisible();
      await expect(builder.getByText("Declined: Which Azure SQL database should be monitored?")).toBeVisible();
      await builder.getByText("Planned alerts", { exact: true }).scrollIntoViewIfNeeded();
      await shot("review");
      await expect(builder.getByText("Apply does not create alert rules.")).toBeVisible();
      await builder.getByRole("button", { name: "Back", exact: true }).click();
      await expect(builder.getByRole("heading", { name: "Customize More", exact: true })).toBeVisible();
      await builder.getByRole("button", { name: "Build", exact: true }).click();
      await expect(builder.getByRole("heading", { name: "Review before Apply" })).toBeVisible();
      for (const name of ["plan.md", "modelspec.md", "request_for_answers.json"]) {
        const downloading = page.waitForEvent("download");
        await builder.getByRole("button", { name: `Download ${name}` }).click();
        expect((await downloading).suggestedFilename()).toBe(name);
      }
      await builder.getByRole("button", { name: "Apply", exact: true }).click();
      await expect(builder.getByRole("heading", { name: "Health model created" })).toBeVisible({ timeout: 30000 });
      await shot("created");
      await builder.getByRole("button", { name: "Grant Monitoring Reader" }).click();
      await expect(builder.getByText("Access confirmed", { exact: false })).toBeVisible();

      await assertClean();
      await builder.getByRole("button", { name: "Open model" }).click();
      await expect(page.getByTestId("model-picker-selected")).toContainText("v2-demo");
      await assertClean();
    });
  }
}

async function observeV3(page: Page) {
  const errors: string[] = [];
  const failedHttp: string[] = [];
  await page.addInitScript(() => {
    const target = window as unknown as { __v3Csp: string[] };
    target.__v3Csp = [];
    document.addEventListener("securitypolicyviolation", event => target.__v3Csp.push(
      `${event.violatedDirective} ${event.blockedURI} ${event.sourceFile}:${event.lineNumber} ${event.sample}`,
    ));
  });
  page.on("pageerror", error => errors.push(`pageerror: ${error.message}`));
  page.on("console", message => {
    if (message.type() === "error") errors.push(`console: ${message.text()}`);
  });
  page.on("response", response => {
    if (response.status() >= 400) failedHttp.push(`${response.status()} ${response.url()}`);
  });
  return async () => {
    const host = await page.evaluate(() => ({
      violations: (window as unknown as { __v3Csp: string[] }).__v3Csp,
      overflow: document.documentElement.scrollWidth > document.documentElement.clientWidth,
    }));
    expect(host, "host CSP and horizontal overflow").toEqual({ violations: [], overflow: false });
    const child = page.frames().find(item => item.url().includes("/builder/view/"));
    if (child) {
      const iframeCheck = await child.evaluate(() => ({
        violations: (window as unknown as { __v3Csp: string[] }).__v3Csp,
        overflow: document.documentElement.scrollWidth > document.documentElement.clientWidth,
        scrollWidth: document.documentElement.scrollWidth,
        clientWidth: document.documentElement.clientWidth,
      }));
      expect(
        { violations: iframeCheck.violations, overflow: iframeCheck.overflow },
        `iframe overflow (${iframeCheck.scrollWidth} > ${iframeCheck.clientWidth}) or CSP`,
      ).toEqual({ violations: [], overflow: false });
    }
    expect(failedHttp, "failed HTTP responses").toEqual([]);
    expect(errors, "console and page errors").toEqual([]);
  };
}

async function assertV3ActiveLayout(panel: Locator, label: string) {
  const main = panel.locator(".v3-main");
  const rail = panel.locator(".v3-rail");
  const chat = panel.locator(".v3-chat");
  const log = panel.locator(".v3-log");
  const svg = panel.locator(".v3-svg");
  await expect(main, `${label}: main visible`).toBeVisible();
  await expect(rail, `${label}: rail visible`).toBeVisible();
  await expect(chat, `${label}: chat visible`).toBeVisible();
  await expect(svg, `${label}: svg visible`).toBeVisible();

  const [mainBox, railBox, chatBox, logBox, svgBox] = await Promise.all([
    main.boundingBox(),
    rail.boundingBox(),
    chat.boundingBox(),
    log.boundingBox(),
    svg.boundingBox(),
  ]);
  expect(mainBox, `${label}: main box`).not.toBeNull();
  expect(railBox, `${label}: rail box`).not.toBeNull();
  expect(chatBox, `${label}: chat box`).not.toBeNull();
  expect(logBox, `${label}: log box`).not.toBeNull();
  expect(svgBox, `${label}: svg box`).not.toBeNull();

  // Right rail sits to the right of main workspace and Chat & Steer sits on top of Activity & Decided.
  expect(railBox!.x, `${label}: rail on right`).toBeGreaterThanOrEqual(mainBox!.x + mainBox!.width - 4);
  expect(chatBox!.y, `${label}: chat above log`).toBeLessThanOrEqual(logBox!.y);
  expect(svgBox!.width, `${label}: svg width`).toBeGreaterThanOrEqual(360);
  expect(svgBox!.height, `${label}: svg height`).toBeGreaterThanOrEqual(160);
}

async function startV3Group(panel: Locator, groupName: string, modelPrefix: string) {
  await expect(panel.getByRole("heading", { name: "Start with Azure resources" })).toBeVisible();
  await expect(panel.getByText(/sign in|permission|authorize|consent/i)).toHaveCount(0);
  const browse = panel.getByLabel("Browse resource group");
  await expect(browse.locator("option", { hasText: groupName })).toHaveCount(1);
  const groupValue = await browse.locator("option", { hasText: groupName }).first().getAttribute("value");
  await browse.selectOption(groupValue!);
  await panel.getByRole("checkbox", { name: new RegExp(`Include the entire ${groupName}`) }).check();
  await panel.getByLabel("Model name prefix").fill(modelPrefix);
  await panel.getByRole("button", { name: "Start model" }).click();
}

test("V1, V2, and V3 tabs preserve independent sessions via builder_switch_version", async ({ page }) => {
  const assertClean = await observeV3(page);
  const switched: { version?: string; sessionId?: string | null }[] = [];
  page.on("request", req => {
    if (!req.url().includes("/api/builder/mcp") || req.method() !== "POST") return;
    const body = req.postDataJSON() as { method?: string; params?: { name?: string; arguments?: Record<string, unknown> } } | null;
    if (body?.method === "tools/call" && body.params?.name === "builder_switch_version") {
      switched.push(body.params.arguments as { version?: string; sessionId?: string | null });
    }
  });

  await page.setViewportSize({ width: 1280, height: 860 });
  await page.goto("/builder?version=v3");
  const frame = page.frameLocator('iframe[title="Health model builder"]');
  const v3Panel = frame.getByRole("tabpanel", { name: "V3" });
  await startV3Group(v3Panel, "rg-web-stack", "v3-tab-switch");
  await expect(v3Panel.getByRole("heading", { name: "Chat & Steer" })).toBeVisible();
  await expect(v3Panel.locator(".v3-exec-overlay")).toHaveCount(0, { timeout: 30000 });
  await expect(page).toHaveURL(/version=v3/);
  const v3SessionId = new URL(page.url()).searchParams.get("session");
  expect(v3SessionId).toBeTruthy();

  await frame.getByRole("tab", { name: "V2" }).click();
  const v2Panel = frame.getByRole("tabpanel", { name: "V2" });
  await expect(v2Panel.getByRole("heading", { name: "What a health model does" })).toBeVisible();
  await v2Panel.getByRole("checkbox", { name: /^orders-api / }).check();
  await v2Panel.getByLabel("Model name prefix").fill("v2-tab-switch");
  await v2Panel.getByRole("button", { name: "Preview resource model" }).click();
  await expect(v2Panel.getByRole("heading", { name: "Resource health model" })).toBeVisible();
  const v2SessionId = new URL(page.url()).searchParams.get("session");
  expect(v2SessionId).toBeTruthy();
  expect(v2SessionId).not.toBe(v3SessionId);

  await frame.getByRole("tab", { name: "V1" }).click();
  const v1Panel = frame.getByRole("tabpanel", { name: "V1" });
  await v1Panel.getByLabel("Model name prefix").fill("v1-tab-draft");

  await frame.getByRole("tab", { name: "V3" }).click();
  await expect(page).toHaveURL(new RegExp(`session=${v3SessionId}`));
  await expect(v3Panel.getByRole("heading", { name: "Chat & Steer" })).toBeVisible();

  await frame.getByRole("tab", { name: "V2" }).click();
  await expect(page).toHaveURL(new RegExp(`session=${v2SessionId}`));
  await expect(v2Panel.getByRole("heading", { name: "Resource health model" })).toBeVisible();

  await frame.getByRole("tab", { name: "V1" }).click();
  await expect(v1Panel.getByLabel("Model name prefix")).toHaveValue("v1-tab-draft");

  expect(switched.some(item => item.version === "v2")).toBe(true);
  expect(switched.some(item => item.version === "v3" && item.sessionId === v3SessionId)).toBe(true);
  expect(switched.some(item => item.version === "v2" && item.sessionId === v2SessionId)).toBe(true);
  await assertClean();
});

test("V3 full flow on rg-web-stack verifies trace, zero bias, dirty batch, Edit reopen, shuffle, node steer, all 6 compositions, and Apply", async ({ page }) => {
  await mkdir(V3_SHOT_DIR, { recursive: true });
  await page.setViewportSize({ width: 1280, height: 860 });
  const assertClean = await observeV3(page);

  const steerCalls: Record<string, unknown>[] = [];
  let holdFirstPoll = true;
  let releasePoll!: () => void;
  let pollHeld!: () => void;
  const pollWait = new Promise<void>(resolve => { releasePoll = resolve; });
  const pollSeen = new Promise<void>(resolve => { pollHeld = resolve; });

  await page.route("**/api/builder/mcp", async route => {
    const body = route.request().postDataJSON() as {
      method?: string;
      params?: { name?: string; arguments?: Record<string, unknown> };
    } | null;
    if (body?.method === "tools/call" && body.params?.name === "builder_steer") {
      steerCalls.push(body.params.arguments ?? {});
    }
    if (body?.method === "tools/call" && body.params?.name === "builder_open" && body.params.arguments?.sessionId && holdFirstPoll) {
      holdFirstPoll = false;
      pollHeld();
      await pollWait;
    }
    await route.continue();
  });

  await page.goto("/builder?version=v3");
  const frame = page.frameLocator('iframe[title="Health model builder"]');
  const panel = frame.getByRole("tabpanel", { name: "V3" });
  const main = panel.locator(".builder-v3");

  try {
    await startV3Group(panel, "rg-web-stack", "v3-web-stack");
    await pollSeen;
    // During initial analysis: blurred preview + executionSteps overlay while right-hand Chat & Steer is already active.
    await expect(panel.locator(".v3-exec-overlay")).toBeVisible();
    await expect(panel.locator(".v3-exec-steps li").first()).toBeVisible();
    await expect(panel.locator('.v3-exec-steps li[data-status="running"], .v3-exec-steps li[data-status="pending"]').first()).toBeVisible();
    await expect(panel.locator(".v3-graph-base")).toHaveCSS("filter", /blur\(/);
    await expect(panel.getByText("Active during analysis")).toBeVisible();
    await panel.getByLabel("Steer the health model").fill("Prioritize edge latency checks.");
    await panel.getByRole("button", { name: "Send", exact: true }).click();
    await expect(panel.getByText(/Queued while analysis runs:/)).toBeVisible();
    await page.screenshot({ path: join(V3_SHOT_DIR, "1280x860-updating-trace.png") });
  } finally {
    releasePoll();
  }

  // Analysis + queued steer complete cleanly.
  await expect(panel.locator(".v3-exec-overlay")).toHaveCount(0, { timeout: 30000 });
  await expect(panel.getByText(/Queued while analysis runs:/)).toHaveCount(0, { timeout: 30000 });
  const logRegion = panel.getByRole("region", { name: "Activity and decided log" });
  await expect(logRegion).toContainText("Prioritize edge latency checks.");
  await expect(panel.getByRole("button", { name: "Build model" })).toBeEnabled({ timeout: 30000 });

  // Zero vertical bias and zero irrelevant AI/batch questions across rendered V3 DOM text.
  const activeDomText = await panel.innerText();
  expect(activeDomText).not.toMatch(VERTICAL_BIAS);
  expect(activeDomText).not.toContain("Define the AI caller outcome");
  expect(activeDomText).not.toContain("Set the batch deadline");

  // Open Workloads & Outcomes drawer in r4-1 to verify dynamic workloads, outcomes, provenance chips, and non-squashed layout.
  await panel.getByRole("button", { name: /Workloads & Outcomes/ }).click();
  const woBar = panel.locator(".v3-wo-bar");
  await expect(woBar).toBeVisible();
  await expect(woBar).toContainText("Interactive web and API");
  await expect(woBar).toContainText("Serve incoming requests reliably");
  await expect(woBar).toContainText("Backed");
  expect(await panel.innerText()).not.toMatch(VERTICAL_BIAS);
  await assertV3ActiveLayout(panel, "r4-1 with workloads drawer open");

  // Stage orange dirty edits (toggle workload + answer a node-anchored pressing gap) -> Build model disabled while dirty.
  await woBar.getByRole("button", { name: /Interactive web and API/ }).click();
  const firstPill = panel.locator(".v3-dock-pill").first();
  await firstPill.click();
  const popover = panel.getByRole("dialog");
  await expect(popover).toBeVisible();
  const useSuggestion = popover.getByRole("button", { name: "Use suggestion" });
  if (await useSuggestion.isVisible()) {
    await useSuggestion.click();
  } else {
    await popover.locator("input, select").first().fill("stored");
  }
  await expect(main).toHaveAttribute("data-status", "dirty");
  await expect(panel.getByRole("region", { name: "Unsaved changes" })).toBeVisible();
  await expect(panel.getByRole("button", { name: "Build model" })).toBeDisabled();

  // Batch Update commits to Activity & Decided, clears dirty state, sharpens preview, and advances readiness.
  await panel.getByRole("button", { name: /^Update \(/ }).click();
  await expect(panel.locator(".v3-exec-overlay")).toHaveCount(0, { timeout: 30000 });
  await expect(main).toHaveAttribute("data-status", "clean", { timeout: 30000 });
  await expect(panel.getByRole("button", { name: "Build model" })).toBeEnabled({ timeout: 30000 });
  await expect(panel.locator(".v3-blur-pill")).toHaveAttribute("data-blur", "0");
  await expect(panel.locator(".v3-blur-pill")).toContainText("Sharp preview");
  const readinessNow = Number(await panel.getByRole("progressbar", { name: "Model readiness" }).getAttribute("aria-valuenow"));
  expect(readinessNow).toBeGreaterThan(0);

  // Close workloads drawer before testing Edit reopen.
  await panel.getByRole("button", { name: /Workloads & Outcomes/ }).click();

  // Inline Edit in the right-hand Activity & Decided log reopens that exact question cleanly in the workspace.
  const editButton = logRegion.getByRole("button", { name: /^Edit / }).first();
  await expect(editButton).toBeVisible();
  await editButton.click();
  const reopenedPopover = panel.getByRole("dialog");
  await expect(reopenedPopover).toBeVisible();
  await expect(reopenedPopover).toContainText("Editing");
  const combo = reopenedPopover.locator("input[list]");
  if (await combo.count()) {
    await combo.fill("stored");
  } else {
    const select = reopenedPopover.locator("select");
    if (await select.count()) {
      await select.selectOption({ index: 2 });
    } else {
      await reopenedPopover.getByRole("button", { name: "Unknown", exact: true }).click();
    }
  }
  await panel.getByRole("button", { name: /^Update \(/ }).click();
  await expect(panel.locator(".v3-exec-overlay")).toHaveCount(0, { timeout: 30000 });
  await expect(panel.getByRole("button", { name: "Build model" })).toBeEnabled({ timeout: 30000 });
  await expect(logRegion.locator('.v3-log-item[data-replaced="true"]').first()).toBeVisible();

  // Dice shuffle calls builder_steer({ shuffle: true }) without marking dirty.
  const shufflesBefore = steerCalls.filter(call => call.shuffle === true).length;
  await panel.getByRole("button", { name: "Shuffle pressing gaps" }).click();
  await expect.poll(() => steerCalls.filter(call => call.shuffle === true).length).toBe(shufflesBefore + 1);
  await expect(main).toHaveAttribute("data-status", "clean");
  await expect(panel.getByRole("button", { name: "Build model" })).toBeEnabled();

  // Clicking a graph node scopes Chat & Steer to that node and sends targetNodeIds.
  const sqlNode = panel.locator(".v3-svg .v3-node").filter({ hasText: "sql-primary" }).first();
  await expect(sqlNode).toBeVisible();
  await sqlNode.click();
  await expect(panel.locator(".v3-scope-banner")).toContainText("Scoped to: sql-primary");
  const steerCountBefore = steerCalls.length;
  await panel.getByLabel("Steer the health model").fill("Watch database CPU saturation closely.");
  await panel.getByRole("button", { name: "Send", exact: true }).click();
  await expect.poll(() => steerCalls.length).toBeGreaterThan(steerCountBefore);
  await expect(logRegion).toContainText("Watch database CPU saturation closely.", { timeout: 30000 });
  await expect(panel.locator(".v3-exec-overlay")).toHaveCount(0, { timeout: 30000 });
  await expect(panel.getByRole("button", { name: "Build model" })).toBeEnabled({ timeout: 30000 });
  const scopedCall = steerCalls[steerCalls.length - 1]!;
  expect(Array.isArray(scopedCall.targetNodeIds) && (scopedCall.targetNodeIds as string[]).length > 0).toBe(true);
  await panel.getByRole("button", { name: "Clear scope" }).click();

  // Switch live across ALL 6 Round 4 compositions on the SAME session at 1125x820 and 1280x860.
  const compButtons = [
    { id: "r4-1", label: "1 · Popovers" },
    { id: "r4-2", label: "2 · Filmstrip" },
    { id: "r4-3", label: "3 · Spotlight" },
    { id: "r4-4", label: "4 · Resizable Split" },
    { id: "r4-5", label: "5 · Node Controls" },
    { id: "r4-6", label: "6 · Gap Ribbon" },
  ] as const;

  for (const viewport of [
    { width: 1125, height: 820 },
    { width: 1280, height: 860 },
  ]) {
    await page.setViewportSize(viewport);
    for (const comp of compButtons) {
      await panel.getByRole("button", { name: comp.label }).click();
      await expect(main).toHaveAttribute("data-composition", comp.id);
      await assertV3ActiveLayout(panel, `${viewport.width}x${viewport.height} ${comp.id}`);

      if (comp.id === "r4-2") {
        await expect(panel.locator(".v3-filmstrip-slot")).toHaveCount(3);
        await panel.locator(".v3-filmstrip-slot").first().hover();
        await expect(panel.locator(".v3-tether-line")).toBeVisible();
      } else if (comp.id === "r4-3") {
        await expect(panel.locator(".v3-inspector-strip")).toBeVisible();
      } else if (comp.id === "r4-4") {
        await panel.getByRole("button", { name: "Graph 75%" }).click();
        await expect(panel.locator(".v3-split-compact-bar")).toBeVisible();
        await panel.getByRole("button", { name: "Balanced 50%" }).click();
        await expect(panel.locator(".v3-split-drawer")).toBeVisible();
      } else if (comp.id === "r4-5") {
        await expect(panel.locator(".v3-inline-nodes-strip")).toBeVisible();
        await expect(panel.locator(".v3-context-bar")).toBeVisible();
      } else if (comp.id === "r4-6") {
        await panel.getByRole("button", { name: "Expand all" }).click();
        await expect(panel.locator(".v3-ribbon-expanded-list")).toBeVisible();
        await panel.getByRole("button", { name: "Collapse tabs" }).click();
      }

      expect(await panel.innerText()).not.toMatch(VERTICAL_BIAS);
      await assertClean();
      await page.screenshot({
        path: join(V3_SHOT_DIR, `${viewport.width}x${viewport.height}-${comp.id}.png`),
      });
    }
  }

  // Build model -> compact Review (builder_preview) -> Apply (builder_create) -> Grant Monitoring Reader -> Open model.
  await panel.getByRole("button", { name: "Build model" }).click();
  const reviewRegion = panel.getByRole("region", { name: "Review and apply model" });
  await expect(reviewRegion.getByRole("heading", { name: "Review before Apply" })).toBeVisible();
  expect(await reviewRegion.innerText()).not.toMatch(VERTICAL_BIAS);
  await reviewRegion.getByRole("button", { name: "Apply", exact: true }).click();
  await expect(reviewRegion.getByRole("heading", { name: "Health model created" })).toBeVisible({ timeout: 30000 });
  await reviewRegion.getByRole("button", { name: "Grant Monitoring Reader" }).click();
  await expect(reviewRegion).toContainText("Access confirmed");
  await assertClean();
  await reviewRegion.getByRole("button", { name: "Open model" }).click();
  await expect(page.getByTestId("model-picker-selected")).toContainText("v3-web-stack");
  await assertClean();
});

for (const stack of [
  {
    group: "rg-event-pipeline",
    prefix: "v3-events",
    expectedWorkload: "Asynchronous event and queue processing",
    expectedOutcome: "Process queued and streamed work",
    expectedGap: /backlog limit/i,
  },
  {
    group: "rg-ai-stack",
    prefix: "v3-ai-app",
    expectedWorkload: "AI inference and retrieval",
    expectedOutcome: "Deliver grounded AI responses",
    expectedGap: /response limit/i,
  },
]) {
  test(`V3 neutral stack ${stack.group} derives dynamic workloads, node gaps, zero bias, and applies cleanly`, async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 860 });
    const assertClean = await observeV3(page);
    await page.goto("/builder?version=v3&composition=r4-2");
    const frame = page.frameLocator('iframe[title="Health model builder"]');
    const panel = frame.getByRole("tabpanel", { name: "V3" });

    await startV3Group(panel, stack.group, stack.prefix);
    await expect(panel.locator(".v3-exec-overlay")).toHaveCount(0, { timeout: 30000 });
    await assertV3ActiveLayout(panel, `${stack.group} active`);

    await panel.getByRole("button", { name: /Scope chips/ }).click();
    const woBar = panel.locator(".v3-wo-bar");
    await expect(woBar).toContainText(stack.expectedWorkload);
    await expect(woBar).toContainText(stack.expectedOutcome);
    await expect(panel.locator(".v3-filmstrip-tray")).toContainText(stack.expectedGap);

    // Zero vertical bias and zero cross-domain leakage on the rendered V3 workspace.
    const stackText = await panel.innerText();
    expect(stackText).not.toMatch(VERTICAL_BIAS);
    expect(stackText).not.toContain("Set the batch deadline");
    if (stack.group === "rg-event-pipeline") {
      expect(stackText).not.toContain("Define the AI caller outcome");
    }

    // Build -> Review -> Apply.
    await panel.getByRole("button", { name: "Build model" }).click();
    const reviewRegion = panel.getByRole("region", { name: "Review and apply model" });
    await expect(reviewRegion.getByRole("heading", { name: "Review before Apply" })).toBeVisible();
    expect(await reviewRegion.innerText()).not.toMatch(VERTICAL_BIAS);
    await reviewRegion.getByRole("button", { name: "Apply", exact: true }).click();
    await expect(reviewRegion.getByRole("heading", { name: "Health model created" })).toBeVisible({ timeout: 30000 });
    await assertClean();
  });
}
