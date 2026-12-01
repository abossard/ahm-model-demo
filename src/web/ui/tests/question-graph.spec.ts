import { readFile } from "node:fs/promises";
import { expect, test, type Locator, type Page } from "@playwright/test";

async function chooseWorkload(page: Page, workload = "interactive", architecture = "spa") {
  const scope = page.locator(".question-graph-setup");
  if (await scope.getAttribute("open") === null) await scope.locator("> summary").click();
  await page.getByLabel("Workload class").selectOption(workload);
  if (await scope.getAttribute("open") === null) await scope.locator("> summary").click();
  await page.getByLabel("Architecture flavor, export context only").selectOption(architecture);
  const outcomes = page.locator(".question-graph-outcomes");
  await expect(outcomes).toBeVisible();
  if (await outcomes.getAttribute("open") === null) await outcomes.locator("> summary").click();
  if (await scope.getAttribute("open") === null) await scope.locator("> summary").click();
}

async function chooseRegionalTypes(page: Page) {
  for (const name of ["Front Door", "App Service", "Azure SQL database"]) {
    await page.getByRole("checkbox", { name, exact: true }).check();
  }
}

async function openOutcomes(page: Page) {
  const details = page.locator(".question-graph-outcomes");
  if (await details.getAttribute("open") === null) {
    await details.locator("> summary").click();
    await expect(details).toHaveAttribute("open", "");
  }
}

async function openScope(page: Page) {
  const details = page.locator(".question-graph-setup");
  if (await details.getAttribute("open") === null) {
    await details.locator("> summary").click();
    await expect(details).toHaveAttribute("open", "");
  }
}

async function inspectIndexedNode(page: Page, title: string | RegExp) {
  const index = page.locator(".question-graph-index");
  if (await index.getAttribute("open") === null) await index.locator("> summary").click();
  await index.getByRole("button", { name: title }).click();
  return page.getByRole("complementary", { name: "Selected graph node" });
}

async function recordValidAnswer(container: Locator) {
  const answer = container.locator(".question-graph-answer").last();
  const proposal = answer.getByRole("button", { name: "Use proposal" });
  if (await proposal.count()) {
    await proposal.click();
  } else {
    const radios = answer.locator('input[type="radio"]');
    const numbers = answer.locator('input[type="number"]');
    const selects = answer.locator("select");
    const checkboxes = answer.locator('input[type="checkbox"]');
    const texts = answer.locator('textarea, input[type="text"], input:not([type])');
    if (await radios.count()) await radios.first().click();
    else if (await numbers.count()) await numbers.first().fill(
      (await numbers.first().getAttribute("min")) || "1",
    );
    else if (await selects.count()) await selects.first().selectOption({ index: 1 });
    else if (await checkboxes.count()) await checkboxes.first().check();
    else await texts.first().fill("Dry-run answer");
  }
  await answer.getByRole("button", { name: "Record answer" }).click();
}

async function renderedRouteHealth(page: Page) {
  return page.locator(".question-map-viewport").evaluate(viewport => {
    const cards = [...viewport.querySelectorAll<HTMLElement>(".react-flow__node[data-id]")]
      .flatMap(node => {
        const card = node.querySelector<HTMLElement>(".question-map-card");
        return card ? [{
          id: node.dataset.id!,
          title: card.querySelector("strong")?.textContent ?? "",
          rect: card.getBoundingClientRect(),
        }] : [];
      });
    const distance = (point: DOMPoint, rect: DOMRect) => Math.hypot(
      Math.max(rect.left - point.x, 0, point.x - rect.right),
      Math.max(rect.top - point.y, 0, point.y - rect.bottom),
    );
    const owner = (point: DOMPoint) => cards
      .map(card => ({ ...card, distance: distance(point, card.rect) }))
      .sort((left, right) => left.distance - right.distance)[0];
    const paths = [...viewport.querySelectorAll<SVGPathElement>(
      ".react-flow__edge path.react-flow__edge-path",
    )].map(path => {
      const matrix = path.getScreenCTM()!;
      const points = [...(path.getAttribute("d") ?? "").matchAll(/[ML]\s*([-+\d.]+)[ ,]+([-+\d.]+)/g)]
        .map(match => new DOMPoint(Number(match[1]), Number(match[2])).matrixTransform(matrix));
      const edge = path.closest(".react-flow__edge");
      const ariaLabel = edge?.getAttribute("aria-label") ?? "";
      const pair = cards.flatMap(source => cards
        .filter(target => ariaLabel === `Edge from ${source.title} to ${target.title}`)
        .map(target => ({ source, target })))[0];
      return {
        id: edge?.getAttribute("data-id") ?? "",
        d: path.getAttribute("d") ?? "",
        points,
        source: pair?.source,
        target: pair?.target,
      };
    });
    const throughSegment = (a: DOMPoint, b: DOMPoint, rect: DOMRect) => {
      if (Math.abs(a.y - b.y) <= 1) {
        return a.y > rect.top + 0.5 && a.y < rect.bottom - 0.5 &&
          Math.max(a.x, b.x) > rect.left + 0.5 &&
          Math.min(a.x, b.x) < rect.right - 0.5;
      }
      if (Math.abs(a.x - b.x) <= 1) {
        return a.x > rect.left + 0.5 && a.x < rect.right - 0.5 &&
          Math.max(a.y, b.y) > rect.top + 0.5 &&
          Math.min(a.y, b.y) < rect.bottom - 0.5;
      }
      return false;
    };
    const through = paths.flatMap(path =>
      path.points.slice(1).flatMap((point, at) => cards
        .filter(card => throughSegment(path.points[at]!, point, card.rect))
        .map(card => `${path.id}:${card.id}`)));
    const diagonal = paths.flatMap(path =>
      path.points.slice(1).flatMap((point, at) => {
        const previous = path.points[at]!;
        return Math.abs(previous.x - point.x) > 1 && Math.abs(previous.y - point.y) > 1
          ? [path.id]
          : [];
      }));
    const endpoints = paths.flatMap(path => [path.points[0]!, path.points.at(-1)!]);
    const detached = endpoints.filter(point => (owner(point)?.distance ?? Infinity) > 2).length;
    const wrongPorts = paths.flatMap(path => {
      const start = owner(path.points[0]!);
      const end = owner(path.points.at(-1)!);
      return (!path.source || !path.target || start?.id !== path.source.id || end?.id !== path.target.id)
        ? [path.id]
        : [];
    });
    const boundary = (point: DOMPoint, rect: DOMRect) => {
      const distances = [
        ["left", Math.abs(point.x - rect.left)],
        ["right", Math.abs(point.x - rect.right)],
        ["top", Math.abs(point.y - rect.top)],
        ["bottom", Math.abs(point.y - rect.bottom)],
      ] as const;
      return [...distances].sort((left, right) => left[1] - right[1])[0]![0];
    };
    const stabbedPorts = paths.flatMap(path => {
      if (!path.source || !path.target || path.points.length < 2) return [path.id];
      const start = path.points[0]!;
      const afterStart = path.points[1]!;
      const end = path.points.at(-1)!;
      const beforeEnd = path.points.at(-2)!;
      const sourceSide = boundary(start, path.source.rect);
      const targetSide = boundary(end, path.target.rect);
      const sourceStabs = sourceSide === "left" ? afterStart.x > start.x + 0.5
        : sourceSide === "right" ? afterStart.x < start.x - 0.5
          : sourceSide === "top" ? afterStart.y > start.y + 0.5
            : afterStart.y < start.y - 0.5;
      const targetStabs = targetSide === "left" ? beforeEnd.x > end.x + 0.5
        : targetSide === "right" ? beforeEnd.x < end.x - 0.5
          : targetSide === "top" ? beforeEnd.y > end.y + 0.5
            : beforeEnd.y < end.y - 0.5;
      return sourceStabs || targetStabs ? [path.id] : [];
    });
    const backwardHooks = paths.flatMap(path => {
      if (!path.source || !path.target) return [path.id];
      const direction = (path.target.rect.left + path.target.rect.width / 2) -
        (path.source.rect.left + path.source.rect.width / 2);
      if (Math.abs(direction) < 32) return [];
      return path.points.slice(1).some((point, at) => {
        const previous = path.points[at]!;
        const dx = point.x - previous.x;
        return Math.abs(dx) > 1 && dx * direction < 0;
      }) ? [path.id] : [];
    });
    const criticalAnchors = endpoints.flatMap(point => {
      const nearest = owner(point);
      return nearest?.id === "Q_CRITICAL_ROUTE"
        ? [{ x: point.x, y: point.y, distance: nearest.distance }]
        : [];
    });
    return {
      detached,
      wrongPorts,
      stabbedPorts,
      backwardHooks,
      through,
      diagonal,
      crossings: Number(viewport.closest(".question-graph-map")?.getAttribute("data-routed-crossings") ?? 0),
      routingShift: Number(viewport.closest(".question-graph-map")?.getAttribute("data-routed-shift") ?? 0),
      paths: paths.map(path => path.d),
      criticalAnchors,
    };
  });
}

test.beforeEach(async ({ page }) => {
  await page.goto("/question-graph");
  await expect(page.getByRole("heading", { name: "Health model question map", level: 1 }))
    .toBeVisible({ timeout: 30_000 });
});

test("asks for workload first and allows architecture to remain unknown", async ({ page }) => {
  await expect(page.getByLabel("Workload class")).toBeVisible();
  await expect(page.getByLabel("Architecture flavor, export context only")).toHaveCount(0);
  await expect(page.getByRole("group", { name: "Azure types involved" })).toHaveCount(0);
  await expect(page.getByLabel("Outcome", { exact: true })).toHaveCount(0);

  await page.getByLabel("Workload class").selectOption("api");
  const scope = page.locator(".question-graph-setup");
  if (await scope.getAttribute("open") === null) await scope.locator("> summary").click();
  await expect(page.getByLabel("Architecture flavor, export context only")).toBeVisible();
  await expect(page.getByLabel("Architecture flavor, export context only")).toHaveValue("unknown");
  await expect(page.getByRole("group", { name: "Azure types involved" })).toBeVisible();
  const outcomes = page.locator(".question-graph-outcomes");
  if (await outcomes.getAttribute("open") === null) await outcomes.locator("> summary").click();
  await expect(page.getByLabel("Outcome", { exact: true })).toBeVisible();
  await expect(page.getByRole("checkbox", { name: "Front Door" })).not.toBeChecked();
});

test("does not export an outcome or questions before workload classification", async ({ page }) => {
  await expect(page.getByRole("button", { name: /Export review/ })).toBeDisabled();
  await expect(page.getByText("0 saved ratings", { exact: true })).toBeVisible();
});

test("initial scope collapse moves focus to the persistent scope control", async ({ page }) => {
  const scope = page.locator(".question-graph-setup");
  await page.getByLabel("Workload class").selectOption("interactive");
  await expect(scope).not.toHaveAttribute("open", "");
  const focused = await page.evaluate(() => {
    const active = document.activeElement as HTMLElement | null;
    return {
      id: active?.id ?? "",
      scopeSummary: active?.matches(".question-graph-setup > summary") ?? false,
      body: active === document.body,
    };
  });
  expect(focused.body).toBe(false);
  expect(focused.scopeSummary || focused.id === "question-graph-main").toBe(true);
});

test("keeps selected types and resets optional architecture for a new workload", async ({ page }) => {
  await chooseWorkload(page);
  await page.getByRole("checkbox", { name: "Azure SQL database" }).check();
  await page.getByLabel("Workload class").selectOption("api");
  const scope = page.locator(".question-graph-setup");
  if (await scope.getAttribute("open") === null) await scope.locator("> summary").click();
  await expect(page.getByLabel("Architecture flavor, export context only")).toHaveValue("unknown");
  await expect(page.getByRole("group", { name: "Azure types involved" })).toBeVisible();
  await page.getByLabel("Architecture flavor, export context only").selectOption("rest");
  await expect(page.getByRole("checkbox", { name: "Azure SQL database" })).toBeChecked();
});

for (const [workload, architecture, expectedLabel, checkout] of [
  ["interactive", "spa", "Single-page application (SPA)", true],
  ["interactive", "server-rendered", "Server-rendered / MVC", true],
  ["api", "rest", "REST / HTTP", false],
  ["mcp", "remote", "Remote server", false],
  ["middleware", "gateway", "Gateway or proxy", false],
  ["capability", "service", "Shared service", false],
  ["workflow", "queue", "Queue and workers", false],
  ["data", "streaming", "Streaming", false],
  ["batch", "scheduled", "Scheduled job", false],
  ["ai", "grounded", "Grounded / retrieval augmented", false],
  ["other", "unknown", "Not sure yet", true],
] as const) {
  test(`classifies ${workload} independently of ${architecture}`, async ({ page }) => {
    await page.getByLabel("Workload class").selectOption(workload);
    const scope = page.locator(".question-graph-setup");
    if (await scope.getAttribute("open") === null) await scope.locator("> summary").click();
    await expect(page.getByLabel("Architecture flavor, export context only").getByRole("option", { name: expectedLabel, exact: true })).toHaveCount(1);
    await page.getByLabel("Architecture flavor, export context only").selectOption(architecture);
    const outcomes = page.locator(".question-graph-outcomes");
    if (await outcomes.getAttribute("open") === null) await outcomes.locator("> summary").click();
    const outcome = page.getByLabel("Outcome", { exact: true });
    await expect(outcome.getByRole("option", { name: "Alert when the workload is unavailable" })).toHaveCount(1);
    await expect(outcome.getByRole("option", { name: "Complete checkout" })).toHaveCount(checkout ? 1 : 0);
    await expect(outcome.getByRole("option", { name: "Know when Azure SQL is unavailable" })).toHaveCount(0);
  });
}

test("hides a resource-specific outcome everywhere until its Azure type is selected", async ({ page }) => {
  await chooseWorkload(page, "api", "rest");
  const outcome = page.getByLabel("Outcome", { exact: true });
  const sqlGoal = "Know when Azure SQL is unavailable";
  await page.getByRole("checkbox", { name: "Trace selected path only" }).uncheck();
  await page.locator(".question-graph-index summary").click();
  await expect(page.getByText(sqlGoal, { exact: true })).toHaveCount(0);

  await openScope(page);
  const sql = page.getByRole("checkbox", { name: "Azure SQL database" });
  await sql.check();
  await expect(outcome.getByRole("option", { name: sqlGoal })).toHaveCount(1);
  await outcome.selectOption({ label: sqlGoal });
  await expect(page.getByRole("complementary", { name: "Selected graph node" }).getByRole("heading", { name: sqlGoal })).toBeVisible();

  await sql.uncheck();
  await expect(outcome).toHaveValue("O_WEBSITE_AVAILABLE");
  await expect(page.getByText(sqlGoal, { exact: true })).toHaveCount(0);
  await expect(page.getByRole("complementary", { name: "Selected graph node" }).getByRole("heading", {
    name: "Alert when the workload is unavailable",
  })).toBeVisible();
});

test("traces a candidate without converting it into an outcome, and saves and exports its review", async ({ page }) => {
  await chooseWorkload(page);
  await chooseRegionalTypes(page);
  const outcome = page.getByLabel("Outcome", { exact: true });
  const regional = page.locator(".question-graph-scenario-list").getByRole("button", { name: /Regional failover/ });
  const sql = page.getByRole("checkbox", { name: "Azure SQL database" });

  await expect(regional).toHaveAttribute("data-state", "ready");
  await expect(regional).toContainText("candidate");
  await sql.uncheck();
  await expect(regional).toHaveAttribute("data-state", "candidate");
  await sql.check();
  await regional.click();
  await expect(outcome).toHaveValue("O_WEBSITE_AVAILABLE");
  await expect(outcome.getByRole("option", { name: "Regional failover" })).toHaveCount(0);
  await expect(page.getByText("Scenario candidate", { exact: true }).first()).toBeVisible();
  await page.getByRole("checkbox", { name: "Front Door" }).uncheck();
  await expect(regional).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Alert when the workload is unavailable", level: 2 }).first()).toBeVisible();
  await page.getByRole("checkbox", { name: "Front Door" }).check();
  await openOutcomes(page);
  await regional.click();
  await page.getByRole("button", { name: "Trace desired outcome" }).click();
  await expect(page.getByRole("heading", { name: "Alert when the workload is unavailable", level: 2 }).first()).toBeVisible();
  await openOutcomes(page);
  await regional.click();
  await page.getByRole("button", { name: /What state remains available if the primary region fails/ }).click();
  await expect(page.getByRole("heading", { name: "Confirm state continuity" })).toBeVisible();

  await page.getByRole("radio", { name: /5, Keep/ }).check();
  await page.getByLabel("Note").fill("Verify write behavior in the secondary region.");
  await page.getByRole("button", { name: "Save locally" }).click();
  await expect(page.locator(".question-graph-rating [role='status']")).toHaveText("Saved");

  const downloadEvent = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export review" }).click();
  const download = await downloadEvent;
  const exported = JSON.parse(await readFile((await download.path())!, "utf8")) as {
    schemaVersion: string;
    workloadClass: string;
    architectureFlavor: string;
    selectedOutcomeId: string;
    focusId: string;
    focusKind: string;
    selectedResourceTypes: string[];
    tailoredQuestions: { id: string }[];
    ratings: Record<string, { score: number; note: string }>;
  };
  expect(exported).toMatchObject({
    schemaVersion: "2.0.0",
    workloadClass: "interactive",
    architectureFlavor: "spa",
    selectedOutcomeId: "O_WEBSITE_AVAILABLE",
    focusId: "S_REGIONAL_FAILOVER",
    focusKind: "scenario",
  });
  expect(exported.selectedResourceTypes).toContain("Microsoft.Cdn/profiles/afdEndpoints");
  expect(exported.tailoredQuestions.map(item => item.id)).toContain("Q_STATE_REPLICATION");
  expect(exported.ratings.Q_STATE_REPLICATION).toMatchObject({
    score: 5,
    note: "Verify write behavior in the secondary region.",
  });

  await page.reload();
  await chooseWorkload(page);
  await chooseRegionalTypes(page);
  await page.locator(".question-graph-scenario-list").getByRole("button", { name: /Regional failover/ }).click();
  await page.getByRole("button", { name: /What state remains available if the primary region fails/ }).click();
  await expect(page.getByRole("radio", { name: /5, Keep/ })).toBeChecked();
  await expect(page.getByLabel("Note")).toHaveValue("Verify write behavior in the secondary region.");
});

for (const [workload, architecture, trigger, title] of [
  ["workflow", "queue", "Service Bus", "APIs and queues"],
  ["data", "streaming", "Event Hubs", "Data ingestion and freshness"],
  ["batch", "scheduled", "Batch account", "Batch and finite work"],
  ["ai", "grounded", "Azure AI services", "Managed AI response"],
] as const) {
  test(`suggests ${title} only after relevant ${workload} evidence`, async ({ page }) => {
    await chooseWorkload(page, workload, architecture);
    const scenarios = page.locator(".question-graph-scenario-list");
    await expect(scenarios.getByRole("button", { name: new RegExp(title) })).toHaveCount(0);
    await page.getByRole("checkbox", { name: trigger, exact: true }).check();
    const candidate = scenarios.getByRole("button", { name: new RegExp(title) });
    await expect(candidate).toHaveAttribute("data-state", "candidate");
    await expect(candidate).toContainText("candidate");
  });
}

test("keeps the map and controls usable at phone width", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.reload();
  await chooseWorkload(page, "data", "streaming");
  await expect(page.getByRole("checkbox", { name: "Trace selected path only" })).toBeChecked();
  await expect(page.locator(".question-map-card").first()).toBeVisible();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
  const node = page.locator(".question-map-card-button").first();
  await node.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("dialog", { name: "Selected graph node details" })).toBeVisible();
});

test("does not present unread inventory as observed evidence", async ({ page }) => {
  await chooseWorkload(page);
  await expect(page.getByText("Evidence: observed", { exact: true })).toHaveCount(0);
  await page.getByRole("checkbox", { name: "App Service", exact: true }).check();
  await page.locator(".question-graph-scenario-list").getByRole("button", { name: /Synchronous request path/ }).click();
  await page.getByRole("checkbox", { name: "Trace selected path only" }).uncheck();
  const index = page.locator(".question-graph-index");
  await index.locator("summary").click();
  await index.getByRole("button", { name: /Resource inventory and configuration/ }).click();
  const inspector = page.getByRole("complementary", { name: "Selected graph node" });
  await expect(inspector.getByText("Unknown", { exact: true })).toBeVisible();
  await expect(inspector).toContainText("No live Reader data has been read");
});

test("explores the graph without Azure or external requests", async ({ page }) => {
  const unexpected: string[] = [];
  page.on("request", request => {
    const url = new URL(request.url());
    if (url.origin !== new URL(page.url()).origin || url.pathname.startsWith("/api/")) unexpected.push(url.toString());
  });
  await page.reload();
  await chooseWorkload(page, "workflow", "queue");
  await page.getByRole("checkbox", { name: "Service Bus" }).check();
  await page.locator(".question-graph-scenario-list").getByRole("button", { name: /APIs and queues/ }).click();
  await expect(page.getByRole("heading", { name: "APIs and queues", level: 2 }).first()).toBeVisible();
  expect(unexpected).toEqual([]);
});

for (const [workload, architecture, absent] of [
  ["batch", "scheduled", "Return a grounded answer"],
  ["ai", "grounded", "Run scheduled work"],
] as const) {
  test(`the ${workload} full map excludes unrelated ${absent} paths`, async ({ page }) => {
    await chooseWorkload(page, workload, architecture);
    for (const resource of await page.locator(".question-graph-resources input").all()) await resource.check();
    await page.getByRole("checkbox", { name: "Trace selected path only" }).uncheck();
    const index = page.locator(".question-graph-index");
    await index.locator("summary").click();
    await expect(index.getByRole("button", { name: new RegExp(absent) })).toHaveCount(0);
  });
}

test("trace includes blocked decisions with prerequisite-to-question links", async ({ page }) => {
  await chooseWorkload(page);
  const graph = page.locator(".question-graph-map");
  await expect(graph.locator('.react-flow__node[data-id="Q_ALERT_PLACEMENT"]')).toContainText("Waiting on prerequisites");
  await expect(graph.locator('.react-flow__edge[aria-label="Edge from Define the critical result to Name the flow dependencies"]')).toHaveCount(1);
  const index = page.locator(".question-graph-index");
  await index.locator("summary").click();
  await index.getByRole("button", { name: /Choose the alerting entity/ }).click();
  await expect(page.getByRole("complementary", { name: "Selected graph node" })).toContainText("Waiting on prerequisites");
  await expect(graph.locator('.react-flow__node[data-id="Q_ALERT_PLACEMENT"] .question-map-card-button')).toHaveAttribute("tabindex", "0");
  await expect(graph.locator('.question-map-card-button[tabindex="0"]')).toHaveCount(1);
  const inspector = page.getByRole("complementary", { name: "Selected graph node" });
  await expect(inspector.getByText("Blocked by:", { exact: true })).toHaveCount(1);
  await expect(inspector.locator(".question-graph-answer .question-graph-blocker-list")).toHaveCount(0);
  await expect(page.locator(".question-graph-map-heading p")).toHaveText(
    "2 ask-next questions · 8 waiting questions · 15 nodes shown · 2 nodes folded on active path",
  );
  await expect(page.locator(".question-graph-index summary")).toHaveText(
    "Node index · 15 nodes shown · 2 nodes folded on active path",
  );
});

test("changing resource scope after rearrangement cannot overlap the full map", async ({ page }) => {
  await chooseWorkload(page);
  await page.getByRole("checkbox", { name: "Trace selected path only" }).uncheck();
  const root = page.locator('.react-flow__node[data-id="O_WEBSITE_AVAILABLE"]');
  await root.getByRole("button").focus();
  const rootBefore = await root.getAttribute("style");
  await page.keyboard.press("ArrowDown");
  await expect.poll(() => root.getAttribute("style")).toBe(rootBefore);
  await root.getByRole("button").focus();
  await page.keyboard.press("Alt+ArrowDown");
  await openScope(page);
  await page.getByRole("checkbox", { name: "Front Door" }).check();
  const index = page.locator(".question-graph-index");
  await index.locator("summary").click();
  await index.getByRole("button", { name: /Alert policy/ }).click();
  const overlaps = await page.locator(".question-map-node").evaluateAll(nodes => {
    const boxes = nodes.map(item => item.getBoundingClientRect());
    return boxes.flatMap((first, index) => boxes.slice(index + 1).filter(second =>
      first.left < second.right && second.left < first.right &&
      first.top < second.bottom && second.top < first.bottom));
  });
  expect(overlaps).toHaveLength(0);
});

test("supports zoom, local rearrangement and an inspectable full map", async ({ page }) => {
  await chooseWorkload(page);
  expect(await page.locator(".question-map-node").count()).toBeGreaterThan(5);
  await expect(page.locator('.question-map-card-button[tabindex="0"]')).toHaveCount(1);
  const node = page.locator('.react-flow__node[data-id="Q_CRITICAL_ROUTE"]');
  const before = await node.getAttribute("style");
  await node.locator(".question-map-card-button").focus();
  await page.keyboard.press("Enter");
  await page.keyboard.press("ArrowDown");
  await expect.poll(() => node.getAttribute("style")).toBe(before);
  await node.getByRole("button").focus();
  await page.keyboard.press("Alt+ArrowDown");
  await expect.poll(() => node.getAttribute("style")).not.toBe(before);
  const afterKeyboard = await node.getAttribute("style");
  await page.getByRole("checkbox", { name: "Trace selected path only" }).uncheck();
  await page.getByRole("checkbox", { name: "Trace selected path only" }).check();
  await expect.poll(() => node.getAttribute("style")).toBe(afterKeyboard);
  const afterButton = await node.getAttribute("style");
  const gripTarget = node.locator(".question-map-drag");
  await gripTarget.hover();
  const grip = await gripTarget.boundingBox();
  expect(grip).not.toBeNull();
  await page.mouse.down();
  await page.mouse.move(grip!.x + grip!.width / 2 + 40, grip!.y + grip!.height / 2, { steps: 6 });
  await page.mouse.up();
  await expect(page.locator(".question-graph-sr-only[role='status']")).toContainText("Moved Define the critical result");
  await expect.poll(() => node.getAttribute("style")).not.toBe(afterButton);
  const overlaps = await page.locator('.react-flow__node[data-id^="Q_"]').evaluateAll(nodes => {
    const boxes = nodes.map(item => item.getBoundingClientRect());
    return boxes.flatMap((first, index) => boxes.slice(index + 1).filter(second =>
      first.left < second.right && second.left < first.right &&
      first.top < second.bottom && second.top < first.bottom));
  });
  expect(overlaps).toHaveLength(0);
  await page.getByRole("button", { name: "Reset layout" }).click();
  await expect.poll(() => node.getAttribute("style")).toBe(before);

  const viewport = page.locator(".question-map-viewport .react-flow__viewport");
  const pane = page.locator(".question-map-viewport .react-flow__pane");
  await pane.scrollIntoViewIfNeeded();
  const panBefore = await viewport.getAttribute("style");
  const area = await pane.boundingBox();
  expect(area).not.toBeNull();
  await page.mouse.move(area!.x + 16, area!.y + 16);
  await page.mouse.down();
  await page.mouse.move(area!.x + 76, area!.y + 46, { steps: 6 });
  await page.mouse.up();
  await expect.poll(() => viewport.getAttribute("style")).not.toBe(panBefore);
  const zoomBefore = await viewport.getAttribute("style");
  await page.getByRole("button", { name: "Zoom In" }).click();
  await expect.poll(() => viewport.getAttribute("style")).not.toBe(zoomBefore);
  const wheelBefore = await viewport.getAttribute("style");
  await page.mouse.move(area!.x + area!.width / 2, area!.y + area!.height / 2);
  await page.mouse.wheel(0, -180);
  await expect.poll(() => viewport.getAttribute("style")).toBe(wheelBefore);
  await page.getByRole("checkbox", { name: "Trace selected path only" }).uncheck();
  await expect(page.getByLabel("Map overview")).toBeVisible();
  const index = page.locator(".question-graph-index");
  await index.locator("summary").click();
  await index.getByRole("button", { name: /Define the continuity result/ }).click();
  const inspector = page.getByRole("complementary", { name: "Selected graph node" });
  await expect(inspector.getByText("Not in this path", { exact: true })).toBeVisible();
  await expect(inspector).toContainText("outside the active trace path");
  await expect(inspector.getByRole("button", { name: "Record answer" })).toHaveCount(0);
});

test("does not report or export a rating when local storage fails", async ({ page }) => {
  await chooseWorkload(page);
  await page.evaluate(() => {
    Object.defineProperty(Storage.prototype, "setItem", {
      configurable: true,
      value() {
        throw new DOMException("Quota exceeded", "QuotaExceededError");
      },
    });
  });
  await page.getByRole("radio", { name: /5, Keep/ }).check();
  await page.getByRole("button", { name: "Save locally" }).click();
  await expect(page.getByRole("alert")).toContainText("Ratings could not be saved");
  await expect(page.locator(".question-graph-rating [role='status']")).not.toHaveText("Saved");

  const downloadEvent = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export review" }).click();
  const download = await downloadEvent;
  const exported = JSON.parse(await readFile((await download.path())!, "utf8")) as { ratings: Record<string, unknown> };
  expect(exported.ratings).toEqual({});
});

test("reports a blocked localStorage getter instead of throwing", async ({ page }) => {
  await chooseWorkload(page);
  await page.evaluate(() => {
    Object.defineProperty(window, "localStorage", {
      configurable: true,
      get() {
        throw new DOMException("Storage is blocked", "SecurityError");
      },
    });
  });
  await page.getByRole("radio", { name: /5, Keep/ }).check();
  await page.getByRole("button", { name: "Save locally" }).click();
  await expect(page.getByRole("alert")).toContainText("Ratings could not be saved: Storage is blocked");
  await expect(page.locator(".question-graph-rating [role='status']")).not.toHaveText("Saved");
});

for (const activation of ["Enter", " "] as const) {
  test(`moves graph focus spatially and inspects only with ${activation === " " ? "Space" : activation}`, async ({ page }) => {
    await chooseWorkload(page);
    const root = page.locator('.react-flow__node[data-id="O_WEBSITE_AVAILABLE"] .question-map-card-button');
    await root.click();
    await root.focus();
    await page.keyboard.press("ArrowRight");
    const focused = await page.evaluate(() => (document.activeElement as HTMLElement | null)?.dataset.nodeId ?? "");
    expect(focused).not.toBe("");
    expect(focused).not.toBe("O_WEBSITE_AVAILABLE");
    await expect(page.locator(".question-graph-sr-only[role='status']")).toContainText("Press Enter or Space to inspect");
    await page.keyboard.press(activation);
    await expect(page.locator(`.react-flow__node[data-id="${focused}"] .question-map-card-button`))
      .toHaveAttribute("aria-pressed", "true");
    await expect(page.locator('.question-map-card-button[tabindex="0"]')).toHaveCount(1);
  });
}

test("explains waiting questions and makes blocker prerequisites immediately navigable", async ({ page }) => {
  await chooseWorkload(page);
  const queueItem = page.locator('[data-question-id="Q_ALERT_PLACEMENT"]');
  await expect(queueItem).toContainText("Waiting on prerequisites");
  await expect(queueItem).toContainText("Blocked by:");
  const prerequisite = queueItem.getByRole("button", { name: "Name the flow dependencies" });
  await prerequisite.click();
  await expect(page.getByRole("complementary", { name: "Selected graph node" })
    .getByRole("heading", { name: "Name the flow dependencies" })).toBeVisible();

  const legend = page.locator(".question-map-legend");
  await legend.locator("summary").click();
  await expect(legend).toContainText("One or more prerequisite questions or evidence items must be resolved");
  const graphCard = page.locator('.react-flow__node[data-id="Q_ALERT_PLACEMENT"]');
  await expect(graphCard).toContainText("Blocked by:");
  await expect(graphCard.getByRole("button", { name: /Inspect prerequisite: Name the flow dependencies/ })).toHaveCount(1);
});

for (const scheme of ["light", "dark"] as const) {
  test(`keeps control and attribution contrast in ${scheme} mode`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: scheme });
    await page.reload();
    await chooseWorkload(page);
    const ratios = await page.evaluate(() => {
      const rgb = (value: string) => {
        const match = value.match(/[\d.]+/g)?.map(Number) ?? [];
        return [match[0] ?? 0, match[1] ?? 0, match[2] ?? 0] as const;
      };
      const luminance = (color: string) => {
        const channels = rgb(color).map(value => {
          const channel = value / 255;
          return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
        });
        return channels[0]! * 0.2126 + channels[1]! * 0.7152 + channels[2]! * 0.0722;
      };
      const contrast = (foreground: string, background: string) => {
        const values = [luminance(foreground), luminance(background)].sort((left, right) => right - left);
        return (values[0]! + 0.05) / (values[1]! + 0.05);
      };
      const select = getComputedStyle(document.querySelector("select")!);
      const attributionLink = getComputedStyle(document.querySelector(".react-flow__attribution a")!);
      const attribution = getComputedStyle(document.querySelector(".react-flow__attribution")!);
      return {
        control: contrast(select.borderTopColor, select.backgroundColor),
        attribution: contrast(attributionLink.color, attribution.backgroundColor),
      };
    });
    expect(ratios.control).toBeGreaterThanOrEqual(3);
    expect(ratios.attribution).toBeGreaterThanOrEqual(4.5);
  });
}

test("mobile details drawer owns focus, closes with Escape, and restores the opener", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.reload();
  await chooseWorkload(page);
  const opener = page.locator('[data-question-id="Q_CRITICAL_ROUTE"] .question-graph-queue-main');
  await opener.click();
  const dialog = page.getByRole("dialog", { name: "Selected graph node details" });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("heading", { name: "Define the critical result" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(dialog).not.toBeVisible();
  await expect(opener).toBeFocused();
});

test("renders typed question controls and applies proposals only on request", async ({ page }) => {
  await chooseWorkload(page);

  let inspector = await inspectIndexedNode(page, /Define the critical result/);
  const text = inspector.getByLabel("Answer");
  await expect(text).toHaveJSProperty("tagName", "TEXTAREA");
  await text.fill("Complete checkout");
  await inspector.getByRole("button", { name: "Record answer" }).click();

  inspector = await inspectIndexedNode(page, /Define healthy idle behavior/);
  await expect(inspector.getByRole("radio", { name: "Yes" })).toBeVisible();
  await inspector.getByRole("radio", { name: "Yes" }).check();
  await inspector.getByRole("button", { name: "Record answer" }).click();

  inspector = await inspectIndexedNode(page, /Name the flow dependencies/);
  await inspector.getByLabel("Answer").fill("App Service and Azure SQL");
  await inspector.getByRole("button", { name: "Record answer" }).click();

  inspector = await inspectIndexedNode(page, /Set dependency impact/);
  await expect(inspector).toContainText("Suggested starting value");
  await expect(inspector.getByLabel("Answer")).toHaveValue("");
  await inspector.getByRole("button", { name: "Use proposal" }).click();
  await expect(inspector.getByLabel("Answer")).toHaveValue("limited");
  await inspector.getByRole("button", { name: "Record answer" }).click();

  inspector = await inspectIndexedNode(page, /Choose the alerting entity/);
  await inspector.getByRole("button", { name: "Use proposal" }).click();
  await inspector.getByRole("button", { name: "Record answer" }).click();

  inspector = await inspectIndexedNode(page, /Choose alerting states/);
  await expect(inspector.getByRole("checkbox", { name: "Degraded" })).toBeVisible();
  await expect(inspector.getByRole("checkbox", { name: "Unhealthy" })).not.toBeChecked();

  inspector = await inspectIndexedNode(page, /Set the availability objective/);
  await expect(inspector.getByLabel(/Answer \(%\)/)).toHaveAttribute("min", "0");
  await expect(inspector.getByLabel(/Answer \(%\)/)).toHaveAttribute("max", "100");
  await inspector.getByRole("button", { name: "Use proposal" }).click();
  await expect(inspector.getByLabel(/Answer \(%\)/)).toHaveValue("99");
});

test("select-resource uses local typed sample resources without Azure reads", async ({ page }) => {
  const unexpected: string[] = [];
  page.on("request", request => {
    if (new URL(request.url()).pathname.startsWith("/api/")) unexpected.push(request.url());
  });
  await chooseWorkload(page, "api", "rest");
  await page.getByRole("checkbox", { name: "Azure SQL database" }).check();
  await page.getByLabel("Outcome", { exact: true }).selectOption({ label: "Know when Azure SQL is unavailable" });
  const inspector = await inspectIndexedNode(page, /Choose the Azure SQL database/);
  await expect(inspector.getByLabel("Azure resource")).toHaveValue("");
  await expect(inspector.getByLabel("Azure resource").getByRole("option", { name: /Azure SQL database/ }))
    .toHaveCount(1);
  await inspector.getByLabel("Azure resource").selectOption({ index: 1 });
  await inspector.getByRole("button", { name: "Record answer" }).click();
  expect(unexpected).toEqual([]);
});

test("dry-run answers unlock dependants without reranking unrelated questions and can be reset and exported", async ({ page }) => {
  await chooseWorkload(page);
  const queue = page.locator(".question-graph-path ol > li");
  const before = await queue.evaluateAll(items => items.map(item => ({
    id: item.getAttribute("data-question-id")!,
    blocked: item.hasAttribute("data-blocked"),
  })));
  await page.getByRole("button", { name: "Start dry-run walkthrough" }).click();
  const inspector = page.getByRole("complementary", { name: "Selected graph node" });
  await inspector.getByLabel("Answer").fill("Complete checkout");
  await inspector.getByRole("button", { name: "Record answer" }).click();

  const after = await queue.evaluateAll(items => items.map(item => ({
    id: item.getAttribute("data-question-id")!,
    blocked: item.hasAttribute("data-blocked"),
  })));
  const stillBlocked = before.filter(item => item.blocked && after.some(next => next.id === item.id && next.blocked))
    .map(item => item.id);
  expect(after.filter(item => item.blocked).map(item => item.id)
    .filter(id => stillBlocked.includes(id))).toEqual(stillBlocked);
  await expect(page.locator('[data-question-id="Q_DEPENDENCY_TOPOLOGY"]')).toContainText("Ask next");
  await expect(inspector.getByRole("heading", { name: "Name the flow dependencies" })).toBeVisible();

  const downloadEvent = page.waitForEvent("download");
  await page.getByRole("button", { name: /Export review/ }).click();
  const exported = JSON.parse(await readFile((await (await downloadEvent).path())!, "utf8")) as {
    dryRun: { answers: Record<string, unknown> };
  };
  expect(exported.dryRun.answers.Q_CRITICAL_ROUTE).toEqual({ state: "answered", value: "Complete checkout" });
  await page.getByRole("button", { name: /Reset 1 answer/ }).click();
  await expect(page.locator('[data-question-id="Q_DEPENDENCY_TOPOLOGY"]')).toContainText("Waiting on prerequisites");

  await page.getByRole("button", { name: "Start dry-run walkthrough" }).click();
  await inspector.getByLabel("Answer").fill("Complete checkout again");
  await inspector.getByRole("button", { name: "Record answer" }).click();
  await inspectIndexedNode(page, /Define the critical result/);
  await inspector.getByRole("button", { name: "Clear dry-run answer" }).click();
  await expect(page.locator('[data-question-id="Q_DEPENDENCY_TOPOLOGY"]')).toContainText("Waiting on prerequisites");
});

for (const compact of [false, true] as const) {
  test(`${compact ? "mobile" : "desktop"} reset focuses the re-enabled walkthrough after draining answers`, async ({ page }) => {
    if (compact) {
      await page.setViewportSize({ width: 390, height: 844 });
      await page.reload();
    }
    await chooseWorkload(page);
    await page.getByRole("button", { name: "Start dry-run walkthrough" }).click();
    const inspector = compact
      ? page.getByRole("dialog", { name: "Selected graph node details" })
      : page.getByRole("complementary", { name: "Selected graph node" });
    const walkthrough = page.locator(".question-graph-primary-action");
    for (let at = 0; at < 24 && !(await walkthrough.isDisabled()); at++) {
      if (compact) await inspector.getByRole("button", { name: "Decline to answer" }).click();
      else await recordValidAnswer(inspector);
    }
    await expect(walkthrough).toBeDisabled();
    await expect(inspector.getByRole("button", { name: "Clear dry-run answer" })).toBeFocused();
    if (compact) {
      await page.keyboard.press("Escape");
      await expect(page.getByRole("dialog", { name: "Selected graph node details" })).not.toBeVisible();
    }
    await page.getByRole("button", { name: /Reset \d+ answers?/ }).click();
    await expect(walkthrough).toBeEnabled();
    await expect(walkthrough).toBeFocused();
    expect(await page.evaluate(() => document.activeElement === document.body)).toBe(false);
  });

  test(`${compact ? "mobile" : "desktop"} clear answer focuses the persistent inspector heading`, async ({ page }) => {
    if (compact) {
      await page.setViewportSize({ width: 390, height: 844 });
      await page.reload();
    }
    await chooseWorkload(page);
    await page.getByRole("button", { name: "Start dry-run walkthrough" }).click();
    let inspector = compact
      ? page.getByRole("dialog", { name: "Selected graph node details" })
      : page.getByRole("complementary", { name: "Selected graph node" });
    await recordValidAnswer(inspector);
    if (compact) {
      await page.keyboard.press("Escape");
      await expect(page.getByRole("dialog", { name: "Selected graph node details" })).not.toBeVisible();
    }
    const index = page.locator(".question-graph-index");
    if (await index.getAttribute("open") === null) await index.locator("> summary").click();
    await index.getByRole("button", { name: /Define the critical result/ }).click();
    inspector = compact
      ? page.getByRole("dialog", { name: "Selected graph node details" })
      : page.getByRole("complementary", { name: "Selected graph node" });
    await inspector.getByRole("button", { name: "Clear dry-run answer" }).click();
    await expect(inspector.getByRole("heading", { name: "Define the critical result" })).toBeFocused();
    expect(await page.evaluate(() => document.activeElement === document.body)).toBe(false);
  });
}

for (const [state, action] of [
  ["unknown", "I don’t know"],
  ["declined", "Decline to answer"],
] as const) {
  test(`a ${state} dry-run answer stays explicit and does not unlock a dependant`, async ({ page }) => {
    await chooseWorkload(page);
    await page.locator('[data-question-id="Q_CRITICAL_ROUTE"] .question-graph-queue-main').click();
    const inspector = page.getByRole("complementary", { name: "Selected graph node" });
    await inspector.getByRole("button", { name: action }).click();
    await expect(page.locator('[data-question-id="Q_DEPENDENCY_TOPOLOGY"]')).toContainText("Waiting on prerequisites");
    await expect(page.locator(".question-graph-assumptions")).toContainText(state === "unknown" ? "Unknown" : "Declined");
  });
}

for (const compact of [false, true] as const) {
  for (const action of ["I don’t know", "Decline to answer", "Record answer"] as const) {
    test(`${compact ? "mobile" : "desktop"} direct ${action} hands focus to Clear without leaving the inspector`, async ({ page }) => {
      if (compact) {
        await page.setViewportSize({ width: 390, height: 844 });
        await page.reload();
      }
      await chooseWorkload(page);
      await page.locator('[data-question-id="Q_CRITICAL_ROUTE"] .question-graph-queue-main').click();
      const inspector = compact
        ? page.getByRole("dialog", { name: "Selected graph node details" })
        : page.getByRole("complementary", { name: "Selected graph node" });
      if (action === "Record answer") {
        await inspector.getByLabel("Answer").fill("Complete checkout directly");
      }
      await inspector.getByRole("button", { name: action, exact: true }).click();
      const clear = inspector.getByRole("button", { name: "Clear dry-run answer", exact: true });
      await expect(clear).toBeFocused();
      await page.keyboard.press("Tab");
      await expect(inspector.locator(":focus")).toHaveCount(1);
      expect(await page.evaluate(() => document.activeElement === document.body)).toBe(false);
    });
  }

  for (const activation of ["click", "Enter"] as const) {
    test(`${compact ? "mobile" : "desktop"} rating save with ${activation} retains focus in the form`, async ({ page }) => {
      if (compact) {
        await page.setViewportSize({ width: 390, height: 844 });
        await page.reload();
      }
      await chooseWorkload(page);
      await page.locator('[data-question-id="Q_CRITICAL_ROUTE"] .question-graph-queue-main').click();
      const inspector = compact
        ? page.getByRole("dialog", { name: "Selected graph node details" })
        : page.getByRole("complementary", { name: "Selected graph node" });
      const form = inspector.locator(".question-graph-rating");
      await form.getByRole("radio", { name: /4, out of 5/ }).check();
      const save = form.getByRole("button", { name: "Save locally" });
      await expect(save).toBeEnabled();
      if (activation === "click") await save.click();
      else {
        await save.focus();
        await page.keyboard.press("Enter");
      }
      await expect(save).toBeDisabled();
      const status = form.locator("[data-rating-status]");
      await expect(status).toBeFocused();
      await expect(form.locator(":focus")).toHaveCount(1);
      expect(await page.evaluate(() => document.activeElement === document.body)).toBe(false);
    });
  }
}

test("rating drafts stay with their node and exports include saved ratings only", async ({ page }) => {
  await chooseWorkload(page);
  let inspector = await inspectIndexedNode(page, /Define the critical result/);
  await expect(inspector.getByRole("radio", { checked: true })).toHaveCount(0);
  await expect(inspector.getByRole("button", { name: "Save locally" })).toBeDisabled();
  await expect(inspector.getByLabel("Note")).toBeDisabled();
  await inspector.getByRole("radio", { name: /4, out of 5/ }).check();
  await expect(inspector.getByLabel("Note")).toBeEnabled();
  await inspector.getByLabel("Note").fill("Draft kept while inspecting another node.");
  inspector = await inspectIndexedNode(page, /Set the availability objective/);
  inspector = await inspectIndexedNode(page, /Define the critical result/);
  await expect(inspector.getByRole("radio", { name: /4, out of 5/ })).toBeChecked();
  await expect(inspector.getByLabel("Note")).toHaveValue("Draft kept while inspecting another node.");

  let downloadEvent = page.waitForEvent("download");
  await page.getByRole("button", { name: /Export review/ }).click();
  let exported = JSON.parse(await readFile((await (await downloadEvent).path())!, "utf8")) as { ratings: Record<string, unknown> };
  expect(exported.ratings.Q_CRITICAL_ROUTE).toBeUndefined();

  await inspector.getByRole("button", { name: "Save locally" }).click();
  await expect(page.getByRole("button", { name: "Save locally" })).toBeDisabled();
  await expect(page.getByText("1 saved rating", { exact: true })).toBeVisible();
  downloadEvent = page.waitForEvent("download");
  await page.getByRole("button", { name: /Export review/ }).click();
  exported = JSON.parse(await readFile((await (await downloadEvent).path())!, "utf8")) as { ratings: Record<string, unknown> };
  expect(exported.ratings.Q_CRITICAL_ROUTE).toBeDefined();

  await inspector.getByLabel("Note").fill("Unsaved revision");
  let warned = false;
  page.once("dialog", async dialog => {
    warned = dialog.type() === "beforeunload";
    await dialog.accept();
  });
  await page.reload();
  expect(warned).toBe(true);
});

test("landmarks, compact disclosures, discoverable routes and phone touch targets stay usable", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.reload();
  await page.getByLabel("Workload class").selectOption("interactive");
  await page.locator(".question-graph-map-heading").click();
  await expect(page.locator(".question-graph-setup")).not.toHaveAttribute("open");
  await expect(page.locator(".question-graph-outcomes")).not.toHaveAttribute("open");
  const graphTop = await page.locator(".question-graph-map").evaluate(element => element.getBoundingClientRect().top);
  expect(graphTop).toBeLessThan(844);
  expect(await page.locator("main header, main footer").count()).toBe(0);

  const select = page.getByLabel("Architecture flavor, export context only");
  await expect(select).not.toBeVisible();
  const skip = page.getByRole("link", { name: "Skip to question map" });
  await skip.focus();
  await expect(skip).toBeVisible();
  expect((await skip.boundingBox())?.height).toBeGreaterThanOrEqual(44);

  const queue = page.locator('[data-question-id="Q_HEALTH_OBJECTIVE"] .question-graph-queue-main');
  const touch = await queue.boundingBox();
  expect(touch?.height).toBeGreaterThanOrEqual(44);
  await queue.click();
  const dialog = page.getByRole("dialog", { name: "Selected graph node details" });
  await expect(dialog.getByText(/^Path:/)).toBeVisible();
  await page.keyboard.press("Escape");

  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
  await expect(page.getByText("0 saved ratings", { exact: true })).toBeVisible();
  await expect(page.locator(".question-graph-footer a").first()).toContainText("(opens in a new tab)");
});

test("graph ports face forward, stay connected, and the viewport never auto-zooms below readable size", async ({ page }) => {
  await chooseWorkload(page);
  const result = await page.locator(".question-map-viewport").evaluate(viewport => {
    const nodeRects = new Map([...viewport.querySelectorAll<HTMLElement>(".react-flow__node[data-id]")].flatMap(node => {
      const card = node.querySelector<HTMLElement>(".question-map-card");
      return card ? [[node.dataset.id!, card.getBoundingClientRect()] as const] : [];
    }));
    const matrixZoom = (() => {
      const transformed = viewport.querySelector<HTMLElement>(".react-flow__viewport")!;
      const matrix = new DOMMatrix(getComputedStyle(transformed).transform);
      return matrix.a;
    })();
    const handles = [...viewport.querySelectorAll<HTMLElement>(".react-flow__node .react-flow__handle")].map(handle => ({
      source: handle.classList.contains("source"),
      position: handle.classList.contains("right") || handle.className.includes("handle-right")
        ? "right"
        : handle.classList.contains("left") || handle.className.includes("handle-left") ? "left"
          : handle.classList.contains("top") || handle.className.includes("handle-top") ? "top"
            : handle.classList.contains("bottom") || handle.className.includes("handle-bottom") ? "bottom" : "other",
    }));
    const edges = [...viewport.querySelectorAll<SVGPathElement>(".react-flow__edge path.react-flow__edge-path")].map(path => {
      const transform = path.getScreenCTM()!;
      const start = new DOMPoint(path.getPointAtLength(0).x, path.getPointAtLength(0).y).matrixTransform(transform);
      const end = new DOMPoint(path.getPointAtLength(path.getTotalLength()).x, path.getPointAtLength(path.getTotalLength()).y).matrixTransform(transform);
      const nearestSide = (point: DOMPoint, rect: DOMRect) => {
        const gaps = [
          ["left", Math.abs(point.x - rect.left)],
          ["right", Math.abs(point.x - rect.right)],
          ["top", Math.abs(point.y - rect.top)],
          ["bottom", Math.abs(point.y - rect.bottom)],
        ] as const;
        return gaps.sort((left, right) => left[1] - right[1])[0]![0];
      };
      const nearestCard = (point: DOMPoint) => [...nodeRects.values()].reduce((best, rect) =>
        Math.hypot(Math.max(rect.left - point.x, 0, point.x - rect.right),
          Math.max(rect.top - point.y, 0, point.y - rect.bottom)) <
        Math.hypot(Math.max(best.left - point.x, 0, point.x - best.right),
          Math.max(best.top - point.y, 0, point.y - best.bottom)) ? rect : best);
      return {
        connected: [...nodeRects.values()].some(rect => Math.hypot(
          Math.max(rect.left - start.x, 0, start.x - rect.right),
          Math.max(rect.top - start.y, 0, start.y - rect.bottom),
        ) <= 2) && [...nodeRects.values()].some(rect => Math.hypot(
          Math.max(rect.left - end.x, 0, end.x - rect.right),
          Math.max(rect.top - end.y, 0, end.y - rect.bottom),
        ) <= 2),
        forward: end.x > start.x - 1,
        sourceSide: nearestSide(start, nearestCard(start)),
        targetSide: nearestSide(end, nearestCard(end)),
      };
    });
    return { matrixZoom, handles, edges };
  });
  expect(result.matrixZoom).toBeGreaterThanOrEqual(0.75);
  expect(result.handles.length).toBeGreaterThan(0);
  expect(result.handles.every(handle => ["left", "right", "top", "bottom"].includes(handle.position))).toBe(true);
  expect(result.edges.length).toBeGreaterThan(0);
  expect(result.edges.every(edge => edge.connected && edge.forward)).toBe(true);
  expect(result.edges.every(edge => edge.sourceSide === "right" && edge.targetSide === "left")).toBe(true);
  await expect(page.locator(".question-map-lane").first()).toContainText(/Step 1 · 1 item/);
});

test("edge labels stay legible on opaque contrast-safe backgrounds", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "dark" });
  await page.reload();
  await chooseWorkload(page);
  const labelMetrics = await page.locator(".question-map-viewport").evaluate(viewport => {
    const rgb = (value: string) => value.match(/[\d.]+/g)?.slice(0, 3).map(Number) ?? [0, 0, 0];
    const luminance = (value: string) => {
      const channels = rgb(value).map(channel => {
        const normalized = channel / 255;
        return normalized <= 0.04045 ? normalized / 12.92 : ((normalized + 0.055) / 1.055) ** 2.4;
      });
      return channels[0]! * 0.2126 + channels[1]! * 0.7152 + channels[2]! * 0.0722;
    };
    const texts = [...viewport.querySelectorAll<SVGTextElement>(".react-flow__edge-text")];
    const backgrounds = texts.flatMap(text => text.parentElement?.querySelector<SVGRectElement>(".react-flow__edge-textbg")
      ? [text.parentElement.querySelector<SVGRectElement>(".react-flow__edge-textbg")!] : []);
    const ratios = backgrounds.map(background => {
      const text = background.parentElement!.querySelector<SVGTextElement>(".react-flow__edge-text")!;
      const foreground = luminance(getComputedStyle(text).fill);
      const fill = luminance(getComputedStyle(background).fill);
      const values = [foreground, fill].sort((left, right) => right - left);
      return (values[0]! + 0.05) / (values[1]! + 0.05);
    });
    return { labels: texts.length, backgrounds: backgrounds.length, ratios };
  });
  expect(labelMetrics.labels).toBeGreaterThan(0);
  expect(labelMetrics.backgrounds).toBe(labelMetrics.labels);
  expect(labelMetrics.ratios.every(ratio => ratio >= 4.5)).toBe(true);
});

for (const fixture of ["default trace", "website scenario", "regional failover", "full map"] as const) {
  test(`arranged ${fixture} has no through-card or crossing regression`, async ({ page }) => {
    await chooseWorkload(page);
    if (fixture === "website scenario") {
      await page.getByRole("checkbox", { name: "App Service" }).check();
      await page.locator(".question-graph-scenario-list")
        .getByRole("button", { name: /Synchronous request path/ }).click();
    } else if (fixture === "regional failover") {
      await chooseRegionalTypes(page);
      await page.locator(".question-graph-scenario-list")
        .getByRole("button", { name: /Regional failover/ }).click();
    } else if (fixture === "full map") {
      for (const resource of await page.locator(".question-graph-resources input").all()) await resource.check();
      await page.getByRole("checkbox", { name: "Trace selected path only" }).uncheck();
    }
    const graph = page.locator(".question-graph-map");
    const score = await graph.evaluate(element => ({
      throughCards: Number(element.getAttribute("data-arrangement-through-cards")),
      crossings: Number(element.getAttribute("data-arrangement-crossings")),
      referenceThroughCards: Number(element.getAttribute("data-reference-through-cards")),
      referenceCrossings: Number(element.getAttribute("data-reference-crossings")),
      routedThroughCards: Number(element.getAttribute("data-routed-through-cards")),
      routedCrossings: Number(element.getAttribute("data-routed-crossings")),
    }));
    expect(score.throughCards).toBeLessThanOrEqual(score.referenceThroughCards);
    expect(score.crossings).toBeLessThanOrEqual(score.referenceCrossings);
    expect(score.routedThroughCards).toBe(0);
    const painted = await page.locator(".question-map-viewport").evaluate(viewport => {
      const cards = [...viewport.querySelectorAll<HTMLElement>(".react-flow__node[data-id]")]
        .flatMap(node => {
          const card = node.querySelector<HTMLElement>(".question-map-card");
          if (!card) return [];
          return [{ id: node.dataset.id!, rect: card.getBoundingClientRect() }];
        });
      const distance = (point: DOMPoint, rect: DOMRect) => Math.hypot(
        Math.max(rect.left - point.x, 0, point.x - rect.right),
        Math.max(rect.top - point.y, 0, point.y - rect.bottom),
      );
      const owner = (point: DOMPoint) => cards.reduce((best, card) =>
        distance(point, card.rect) < distance(point, best.rect) ? card : best).id;
      const paths = [...viewport.querySelectorAll<SVGPathElement>(".react-flow__edge path.react-flow__edge-path")]
        .map(path => {
          const matrix = path.getScreenCTM()!;
          const points = [...(path.getAttribute("d") ?? "").matchAll(/[ML]\s*([-+\d.]+)[ ,]+([-+\d.]+)/g)]
            .map(match => new DOMPoint(Number(match[1]), Number(match[2])).matrixTransform(matrix));
          return {
            id: path.parentElement?.getAttribute("data-id") ?? "",
            points,
            start: owner(points[0]!),
            end: owner(points[points.length - 1]!),
          };
        });
      const diagonalSegments = paths.flatMap(path => {
        const issues: string[] = [];
        for (let at = 1; at < path.points.length; at++) {
          const left = path.points[at - 1]!;
          const right = path.points[at]!;
          if (Math.abs(left.x - right.x) > 1 && Math.abs(left.y - right.y) > 1) {
            issues.push(path.id);
          }
        }
        return issues;
      });
      const throughSegment = (a: DOMPoint, b: DOMPoint, rect: DOMRect) => {
        if (Math.abs(a.y - b.y) <= 1) {
          return a.y > rect.top + 0.5 && a.y < rect.bottom - 0.5 &&
            Math.max(a.x, b.x) > rect.left + 0.5 &&
            Math.min(a.x, b.x) < rect.right - 0.5;
        }
        if (Math.abs(a.x - b.x) <= 1) {
          return a.x > rect.left + 0.5 && a.x < rect.right - 0.5 &&
            Math.max(a.y, b.y) > rect.top + 0.5 &&
            Math.min(a.y, b.y) < rect.bottom - 0.5;
        }
        return false;
      };
      const throughPairs = [...new Set(paths.flatMap(path =>
        path.points.slice(1).flatMap((point, at) => cards
          .filter(card => throughSegment(path.points[at]!, point, card.rect))
          .map(card => `${path.id}:${card.id}`))))];
      const cross = (a: DOMPoint, b: DOMPoint, c: DOMPoint, d: DOMPoint) => {
        const ab = (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
        const ac = (b.x - a.x) * (d.y - a.y) - (b.y - a.y) * (d.x - a.x);
        const cd = (d.x - c.x) * (a.y - c.y) - (d.y - c.y) * (a.x - c.x);
        const dc = (d.x - c.x) * (b.y - c.y) - (d.y - c.y) * (b.x - c.x);
        return ab * ac < 0 && cd * dc < 0;
      };
      let crossings = 0;
      const crossingPairs: string[] = [];
      for (let first = 0; first < paths.length; first++) {
        for (let second = first + 1; second < paths.length; second++) {
          const left = paths[first]!;
          const right = paths[second]!;
          if ([left.start, left.end].some(id => id === right.start || id === right.end)) continue;
          const intersects = left.points.slice(0, -1).some((point, at) =>
            right.points.slice(0, -1).some((other, next) =>
              cross(point, left.points[at + 1]!, other, right.points[next + 1]!)));
          if (intersects) {
            crossings++;
            crossingPairs.push(`${left.id}:${right.id}`);
          }
        }
      }
      return {
        throughCards: throughPairs.length,
        crossings,
        crossingPairs,
        throughPairs,
        diagonalSegments,
        connections: paths.map(path => [path.start, path.end] as const),
      };
    });
    if (painted.throughCards !== 0) {
      throw new Error(JSON.stringify({ fixture, score, painted }));
    }
    expect(painted.throughCards).toBe(0);
    expect(painted.diagonalSegments).toEqual([]);
    const rootId = fixture === "default trace"
      ? "O_WEBSITE_AVAILABLE"
      : fixture === "regional failover" ? "S_REGIONAL_FAILOVER" : "S_WEBSITE_AVAILABILITY";
    if (fixture !== "full map") {
      const reachable = new Set([rootId]);
      let changed = true;
      while (changed) {
        changed = false;
        for (const [source, target] of painted.connections) {
          if (reachable.has(source) && !reachable.has(target)) {
            reachable.add(target);
            changed = true;
          }
        }
      }
      const unreachable = await page.locator(".question-map-node[data-id]").evaluateAll((nodes, reached) =>
        nodes.map(node => node.getAttribute("data-id")!).filter(id => !(reached as string[]).includes(id)),
      [...reachable]);
      expect(unreachable).toEqual([]);
    }
    if (painted.crossings > score.routedCrossings) {
      throw new Error(JSON.stringify({ fixture, score, painted }));
    }
    expect(painted.crossings).toBeLessThanOrEqual(score.routedCrossings);
    const labelIntersections = await page.locator(".question-map-viewport").evaluate(viewport => {
      const cards = [...viewport.querySelectorAll<HTMLElement>(".question-map-card")]
        .map(card => card.getBoundingClientRect());
      const labels = [...viewport.querySelectorAll<SVGGraphicsElement>(".react-flow__edge-textbg")]
        .map(label => ({
          rect: label.getBoundingClientRect(),
          edge: label.closest(".react-flow__edge")?.getAttribute("data-id") ?? "",
          text: label.parentElement?.textContent ?? "",
        }));
      const overlap = (left: DOMRect, right: DOMRect) =>
        left.left < right.right && right.left < left.right &&
        left.top < right.bottom && right.top < left.bottom;
      const distanceToSegment = (point: DOMPoint, start: DOMPoint, end: DOMPoint) => {
        const dx = end.x - start.x;
        const dy = end.y - start.y;
        const length = dx * dx + dy * dy;
        const ratio = length === 0 ? 0 : Math.max(0, Math.min(1,
          ((point.x - start.x) * dx + (point.y - start.y) * dy) / length));
        return Math.hypot(
          point.x - (start.x + ratio * dx),
          point.y - (start.y + ratio * dy),
        );
      };
      const detached = labels.flatMap(label => {
        const edge = label.edge ? viewport.querySelector<SVGPathElement>(
          `.react-flow__edge[data-id="${label.edge}"] path.react-flow__edge-path`,
        ) : null;
        if (!edge) return [{ edge: label.edge, text: label.text, distance: Infinity }];
        const matrix = edge.getScreenCTM()!;
        const points = [...(edge.getAttribute("d") ?? "").matchAll(/[ML]\s*([-+\d.]+)[ ,]+([-+\d.]+)/g)]
          .map(match => new DOMPoint(Number(match[1]), Number(match[2])).matrixTransform(matrix));
        const centre = new DOMPoint(
          label.rect.left + label.rect.width / 2,
          label.rect.top + label.rect.height / 2,
        );
        const distance = Math.min(...points.slice(1).map((point, index) =>
          distanceToSegment(centre, points[index]!, point)));
        return distance > 72 ? [{ edge: label.edge, text: label.text, distance }] : [];
      });
      return {
        card: labels.filter(label => cards.some(card => overlap(label.rect, card))).length,
        labels: labels.filter((label, index) =>
          labels.slice(index + 1).some(other => overlap(label.rect, other.rect))).length,
        detached: detached.length,
        detachedDetails: detached,
        details: labels.flatMap(label => {
          const hits = cards.flatMap((card, index) => overlap(label.rect, card)
            ? [{
              index,
              label: { left: label.rect.left, top: label.rect.top, right: label.rect.right, bottom: label.rect.bottom },
              card: { left: card.left, top: card.top, right: card.right, bottom: card.bottom },
            }]
            : []);
          return hits.length ? [{ edge: label.edge, text: label.text, hits }] : [];
        }),
      };
    });
    if (labelIntersections.card || labelIntersections.labels || labelIntersections.detached) {
      throw new Error(JSON.stringify(labelIntersections));
    }
    expect(labelIntersections.detached).toBe(0);
  });
}

test("rendered edge endpoints follow keyboard and pointer position owners without detaching", async ({ page }) => {
  await chooseWorkload(page);
  const node = page.locator('.react-flow__node[data-id="Q_CRITICAL_ROUTE"]');
  const card = node.locator(".question-map-card-button");
  const x = () => node.evaluate(element => new DOMMatrix(getComputedStyle(element).transform).m41);
  const healthy = async () => {
    const route = await renderedRouteHealth(page);
    expect(route.detached).toBe(0);
    expect(route.wrongPorts).toEqual([]);
    expect(route.stabbedPorts).toEqual([]);
    expect(route.backwardHooks).toEqual([]);
    expect(route.routingShift).toBe(0);
    expect(route.through).toEqual([]);
    expect(route.diagonal).toEqual([]);
    expect(route.criticalAnchors.length).toBeGreaterThan(0);
    expect(route.criticalAnchors.every(anchor => anchor.distance <= 2)).toBe(true);
    return route;
  };
  const initial = await x();
  const initialRoute = await healthy();

  await card.focus();
  await page.keyboard.press("Alt+ArrowRight");
  await expect.poll(x).toBe(initial + 16);
  const afterNudge = await healthy();
  expect(afterNudge.paths).not.toEqual(initialRoute.paths);
  expect(afterNudge.crossings).toBeLessThanOrEqual(initialRoute.crossings);
  await page.getByRole("button", { name: "Reset layout" }).click();
  await card.focus();
  await page.keyboard.press("Alt+ArrowLeft");
  await expect.poll(x).toBe(initial - 16);
  await healthy();

  await page.getByRole("button", { name: "Reset layout" }).click();
  const grip = node.locator(".question-map-drag");
  await grip.hover();
  const box = await grip.boundingBox();
  expect(box).not.toBeNull();
  const beforeDrag = await renderedRouteHealth(page);
  await page.mouse.down();
  await page.mouse.move(box!.x + box!.width / 2 + 12, box!.y + box!.height / 2, { steps: 4 });
  await expect.poll(x).not.toBe(initial);
  await expect.poll(async () => (await renderedRouteHealth(page)).paths).not.toEqual(beforeDrag.paths);
  await healthy();
  await page.mouse.move(box!.x + box!.width / 2 - 12, box!.y + box!.height / 2, { steps: 4 });
  await healthy();
  await page.mouse.up();
  await healthy();
});

for (const mode of ["interactive trace", "full map"] as const) {
  test(`nudge envelopes keep the ${mode} geometry stable across 3 and 12 alternating moves`, async ({ page }) => {
    await chooseWorkload(page, "other", "unknown");
    for (const resource of await page.locator(".question-graph-resources input").all()) {
      await resource.check();
    }
    if (mode === "full map") {
      await page.getByRole("checkbox", { name: "Trace selected path only" }).uncheck();
    }
    const graph = page.locator(".question-graph-map");
    const source = page.locator('.react-flow__node[data-id="Q_CRITICAL_ROUTE"] .question-map-card-button');
    const target = page.locator('.react-flow__node[data-id="Q_DEPENDENCY_TOPOLOGY"] .question-map-card-button');
    await expect(source).toBeVisible();
    await expect(target).toBeVisible();
    const xOf = (card: Locator) => card.evaluate(element =>
      new DOMMatrix(getComputedStyle(element.closest(".react-flow__node")!).transform).m41);
    const sourceBase = await xOf(source);
    const targetBase = await xOf(target);

    const assertHealthy = async (baseline: number) => {
      const health = await renderedRouteHealth(page);
      expect(health.detached).toBe(0);
      expect(health.wrongPorts).toEqual([]);
      expect(health.stabbedPorts).toEqual([]);
      expect(health.backwardHooks).toEqual([]);
      expect(health.routingShift).toBe(0);
      expect(health.through).toEqual([]);
      expect(health.diagonal).toEqual([]);
      expect(health.crossings).toBeLessThanOrEqual(baseline);
      expect(await graph.getAttribute("data-routed-through-cards")).toBe("0");
      return health;
    };

    const baseline = await assertHealthy(Number.POSITIVE_INFINITY);
    await source.focus();
    for (let move = 0; move < 3; move++) await page.keyboard.press("Alt+ArrowRight");
    await target.focus();
    for (let move = 0; move < 3; move++) await page.keyboard.press("Alt+ArrowLeft");
    await expect.poll(() => xOf(source)).toBe(sourceBase + 16);
    await expect.poll(() => xOf(target)).toBe(targetBase - 16);
    await assertHealthy(baseline.crossings);

    for (let move = 0; move < 12; move++) {
      const sourceMove = move % 2 === 0;
      const pair = Math.floor(move / 2);
      await (sourceMove ? source : target).focus();
      await page.keyboard.press(sourceMove
        ? pair % 2 === 0 ? "Alt+ArrowLeft" : "Alt+ArrowRight"
        : pair % 2 === 0 ? "Alt+ArrowRight" : "Alt+ArrowLeft");
      await expect.poll(() => graph.getAttribute("data-routed-shift")).toBe("0");
    }
    await expect.poll(() => xOf(source)).toBe(sourceBase + 16);
    await expect.poll(() => xOf(target)).toBe(targetBase - 16);
    await assertHealthy(baseline.crossings);
  });
}

test("Alt+Arrow stays inside the lane and window blur restores the moved card", async ({ page }) => {
  await chooseWorkload(page);
  const node = page.locator('.react-flow__node[data-id="Q_CRITICAL_ROUTE"]');
  const card = node.locator(".question-map-card-button");
  await card.click();
  await card.focus();
  const x = () => node.evaluate(element =>
    new DOMMatrix(getComputedStyle(element).transform).m41);
  const origin = await x();
  for (let press = 0; press < 5; press++) await page.keyboard.press("Alt+ArrowRight");
  await expect.poll(x).toBe(origin + 16);
  await expect(page.locator(".question-graph-sr-only[role='status']")).toContainText("edge of its lane");

  const beforeDrag = await x();
  const lanesBefore = await page.locator(".react-flow__node-lane").evaluateAll(items =>
    items.map(item => item.getAttribute("style")));
  const grip = node.locator(".question-map-drag");
  await grip.hover();
  const box = await grip.boundingBox();
  expect(box).not.toBeNull();
  await page.mouse.down();
  await page.mouse.move(box!.x + 80, box!.y + 80, { steps: 5 });
  await page.evaluate(() => window.dispatchEvent(new Event("blur")));
  await page.mouse.up();
  await expect.poll(x).toBe(beforeDrag);
  expect(await page.locator(".react-flow__node-lane").evaluateAll(items =>
    items.map(item => item.getAttribute("style")))).toEqual(lanesBefore);
  await expect(page.locator(".question-graph-sr-only[role='status']")).toContainText("Move cancelled");
});

test("pointer cancellation restores an in-progress card drag", async ({ page }) => {
  await chooseWorkload(page);
  const node = page.locator('.react-flow__node[data-id="Q_CRITICAL_ROUTE"]');
  const card = node.locator(".question-map-card-button");
  await card.click();
  await card.focus();
  const before = await node.getAttribute("style");
  const grip = node.locator(".question-map-drag");
  await grip.hover();
  const box = await grip.boundingBox();
  expect(box).not.toBeNull();
  await page.mouse.down();
  await page.mouse.move(box!.x + box!.width / 2, box!.y + box!.height / 2 + 100, { steps: 5 });
  await grip.dispatchEvent("pointercancel", { pointerId: 1, bubbles: true });
  await page.mouse.up();
  await expect.poll(() => node.getAttribute("style")).toBe(before);
  await expect(page.locator(".question-graph-sr-only[role='status']")).toContainText("Move cancelled");
});

test("Reset layout clears a completed drag and recenters from authored defaults", async ({ page }) => {
  await chooseWorkload(page);
  const node = page.locator('.react-flow__node[data-id="Q_CRITICAL_ROUTE"]');
  const card = node.locator(".question-map-card-button");
  await card.click();
  await card.focus();
  const initial = await node.getAttribute("style");
  const grip = node.locator(".question-map-drag");
  await grip.hover();
  const box = await grip.boundingBox();
  expect(box).not.toBeNull();
  await page.mouse.down();
  await page.mouse.move(box!.x + box!.width / 2, box!.y + box!.height / 2 + 120, { steps: 6 });
  await page.mouse.up();
  await expect.poll(() => node.getAttribute("style")).not.toBe(initial);
  await page.getByRole("button", { name: "Reset layout" }).click();
  await expect.poll(() => node.getAttribute("style")).toBe(initial);
  const viewport = page.locator(".react-flow__viewport");
  await expect.poll(() => viewport.getAttribute("style")).not.toBeNull();
  const rootVisible = await page.locator(".react-flow__node[data-id='O_WEBSITE_AVAILABLE']").evaluate(node => {
    const root = node.querySelector<HTMLElement>(".question-map-card")!.getBoundingClientRect();
    const viewport = node.closest(".question-map-viewport")!.getBoundingClientRect();
    return root.right > viewport.left && root.left < viewport.right &&
      root.bottom > viewport.top && root.top < viewport.bottom;
  });
  expect(rootVisible).toBe(true);
});

test("lane labels and blocker controls are never clipped by graph cards", async ({ page }) => {
  await chooseWorkload(page);
  const geometry = await page.locator(".question-map-viewport").evaluate(viewport => {
    const lanes = [...viewport.querySelectorAll<HTMLElement>(".react-flow__node-lane .question-map-lane")];
    const cards = [...viewport.querySelectorAll<HTMLElement>(".question-map-card")];
    const overlaps = lanes.flatMap(lane => {
      const label = lane.querySelector("span")!.getBoundingClientRect();
      return cards.filter(card => {
        const box = card.getBoundingClientRect();
        return label.left < box.right && box.left < label.right && label.top < box.bottom && box.top < label.bottom;
      });
    });
    const clippedBlockers = [...viewport.querySelectorAll<HTMLElement>(".question-map-card[data-state='blocked']")].flatMap(card =>
      card.scrollHeight > card.clientHeight ? [{
        id: card.closest<HTMLElement>(".react-flow__node")?.dataset.id,
        client: card.clientHeight,
        scroll: card.scrollHeight,
      }] : []);
    return { overlaps: overlaps.length, clippedBlockers };
  });
  expect(geometry).toEqual({ overlaps: 0, clippedBlockers: [] });
  const zoomOut = page.getByRole("button", { name: "Zoom Out" });
  if (await zoomOut.isEnabled()) await zoomOut.click();
  const blockerHeight = await page.locator('.react-flow__node[data-id="Q_ALERT_PLACEMENT"] .question-map-card-blockers button')
    .first()
    .evaluate(element => element.getBoundingClientRect().height);
  expect(blockerHeight).toBeGreaterThanOrEqual(44);
});

test("removing a selected resource prunes its dry-run answer and export", async ({ page }) => {
  await chooseWorkload(page, "api", "rest");
  await page.getByRole("checkbox", { name: "Azure SQL database" }).check();
  await page.getByLabel("Outcome", { exact: true }).selectOption({ label: "Know when Azure SQL is unavailable" });
  await inspectIndexedNode(page, /Choose the Azure SQL database/);
  const inspector = page.getByRole("complementary", { name: "Selected graph node" });
  await inspector.getByLabel("Azure resource").selectOption({ index: 1 });
  await inspector.getByRole("button", { name: "Record answer" }).click();
  await expect(page.getByRole("button", { name: /Reset 1 answer/ })).toBeVisible();

  await page.getByRole("checkbox", { name: "Azure SQL database" }).uncheck();
  await expect(page.getByRole("button", { name: /Reset 1 answer/ })).toHaveCount(0);
  const downloadEvent = page.waitForEvent("download");
  await page.getByRole("button", { name: /Export review/ }).click();
  const exported = JSON.parse(await readFile((await (await downloadEvent).path())!, "utf8")) as {
    dryRun: { answers: Record<string, unknown> };
  };
  expect(exported.dryRun.answers.Q_SQL_RESOURCE).toBeUndefined();
});

test("rapid reset cannot reopen a stale walkthrough selection", async ({ page }) => {
  await chooseWorkload(page);
  await page.getByRole("button", { name: "Start dry-run walkthrough" }).click();
  const inspector = page.getByRole("complementary", { name: "Selected graph node" });
  await inspector.getByLabel("Answer").fill("Complete checkout");
  await inspector.getByRole("button", { name: "Record answer" }).click();
  await page.getByRole("button", { name: /Reset 1 answer/ }).click();
  await page.waitForTimeout(50);
  await expect(page.getByRole("button", { name: "Start dry-run walkthrough" })).toBeVisible();
  await expect(page.locator('[data-question-id="Q_DEPENDENCY_TOPOLOGY"]')).toContainText("Waiting on prerequisites");
});

test("mobile-to-desktop-to-mobile inspector resize does not leave a stale modal open", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.reload();
  await chooseWorkload(page);
  await page.locator('[data-question-id="Q_CRITICAL_ROUTE"] .question-graph-queue-main').click();
  await expect(page.getByRole("dialog", { name: "Selected graph node details" })).toBeVisible();
  await page.setViewportSize({ width: 1280, height: 900 });
  await expect(page.getByRole("dialog", { name: "Selected graph node details" })).toHaveCount(0);
  await expect(page.getByRole("complementary", { name: "Selected graph node" })).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByRole("dialog", { name: "Selected graph node details" })).not.toBeVisible();
  await page.locator('[data-question-id="Q_HEALTH_OBJECTIVE"] .question-graph-queue-main').click();
  await expect(page.getByRole("dialog", { name: "Selected graph node details" })).toBeVisible();
});

test("choosing a mobile root changes the trace without opening the inspector dialog", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.reload();
  await chooseWorkload(page);
  await page.getByRole("checkbox", { name: "Front Door" }).check();
  await openOutcomes(page);
  await page.locator(".question-graph-scenario-list").getByRole("button", { name: /Synchronous request path/ }).click();
  await expect(page.getByRole("dialog", { name: "Selected graph node details" })).not.toBeVisible();
  await expect(page.locator(".question-graph-map-heading h2")).toHaveText("Synchronous request path");
});

test("recorded out-of-path questions are read-only until that path is active again", async ({ page }) => {
  await chooseWorkload(page);
  await page.getByRole("button", { name: "Start dry-run walkthrough" }).click();
  let inspector = page.getByRole("complementary", { name: "Selected graph node" });
  await inspector.getByLabel("Answer").fill("Complete checkout");
  await inspector.getByRole("button", { name: "Record answer" }).click();

  await page.getByLabel("Outcome", { exact: true }).selectOption({
    label: "Stay available through a regional failure",
  });
  await page.getByRole("checkbox", { name: "Trace selected path only" }).uncheck();
  inspector = await inspectIndexedNode(page, /Define the critical result/);
  await expect(inspector).toContainText("outside the active trace path");
  await expect(inspector.getByRole("button", { name: "Clear dry-run answer" })).toBeVisible();
  await expect(inspector.getByRole("button", { name: "Record answer" })).toHaveCount(0);
  await expect(inspector.getByRole("button", { name: "I don’t know" })).toHaveCount(0);
});

test("changing blocked-card heights recomputes every column without overlap", async ({ page }) => {
  await chooseWorkload(page);
  await page.getByRole("button", { name: "Start dry-run walkthrough" }).click();
  const inspector = page.getByRole("complementary", { name: "Selected graph node" });
  await inspector.getByLabel("Answer").fill("Complete checkout");
  await inspector.getByRole("button", { name: "Record answer" }).click();

  const dependency = page.locator('.react-flow__node[data-id="Q_DEPENDENCY_TOPOLOGY"]');
  await dependency.getByRole("button", { name: /Name the flow dependencies/ }).click();
  await dependency.getByRole("button", { name: /Name the flow dependencies/ }).focus();
  await page.keyboard.press("Alt+ArrowDown");
  await page.getByRole("button", { name: /Reset 1 answer/ }).click();

  const overlap = await page.locator(".question-map-node .question-map-card").evaluateAll(cards => {
    const boxes = cards.map(card => card.getBoundingClientRect());
    return boxes.some((first, index) => boxes.slice(index + 1).some(second =>
      first.left < second.right && second.left < first.right &&
      first.top < second.bottom && second.top < first.bottom));
  });
  expect(overlap).toBe(false);
});

test("relative x offsets survive a dry-run reset after the authored layout reflows", async ({ page }) => {
  await chooseWorkload(page);
  await page.getByRole("checkbox", { name: "App Service" }).check();
  await page.locator(".question-graph-scenario-list")
    .getByRole("button", { name: /Synchronous request path/ }).click();
  await page.getByRole("button", { name: "Start dry-run walkthrough" }).click();
  let inspector = page.getByRole("complementary", { name: "Selected graph node" });
  await inspector.getByLabel("Answer").fill("Complete checkout");
  await inspector.getByRole("button", { name: "Record answer" }).click();
  inspector = page.getByRole("complementary", { name: "Selected graph node" });
  await inspector.getByLabel("Answer").fill("App Service and Redis");
  await inspector.getByRole("button", { name: "Record answer" }).click();

  inspector = await inspectIndexedNode(page, /Alert policy/);
  const policy = page.locator('.react-flow__node[data-id="D_ALERT_POLICY"]');
  const button = policy.locator(".question-map-card-button");
  await button.focus();
  await page.keyboard.press("Alt+ArrowRight");
  await page.getByRole("button", { name: /Reset 2 answers/ }).click();
  const geometry = await page.locator(".question-map-viewport").evaluate(viewport => {
    const policy = viewport.querySelector<HTMLElement>('.react-flow__node[data-id="D_ALERT_POLICY"] .question-map-card')!
      .getBoundingClientRect();
    const insideLane = [...viewport.querySelectorAll<HTMLElement>(".react-flow__node-lane")].some(lane => {
      const box = lane.getBoundingClientRect();
      return policy.left >= box.left - 1 && policy.right <= box.right + 1 &&
        policy.top >= box.top - 1 && policy.bottom <= box.bottom + 1;
    });
    const cards = [...viewport.querySelectorAll<HTMLElement>(".question-map-card")].map(card => card.getBoundingClientRect());
    const overlap = cards.some((first, index) => cards.slice(index + 1).some(second =>
      first.left < second.right && second.left < first.right &&
      first.top < second.bottom && second.top < first.bottom));
    return { insideLane, overlap };
  });
  expect(geometry).toEqual({ insideLane: true, overlap: false });
});

test("full-map shelves use non-overlapping rank columns at initial render", async ({ page }) => {
  await chooseWorkload(page, "other", "unknown");
  await page.getByRole("checkbox", { name: "Azure SQL database" }).check();
  await page.getByRole("checkbox", { name: "Functions" }).check();
  await page.getByRole("checkbox", { name: "Batch account" }).check();
  await page.getByRole("checkbox", { name: "Trace selected path only" }).uncheck();
  const geometry = await page.locator(".question-map-viewport").evaluate(viewport => {
    const cards = [...viewport.querySelectorAll<HTMLElement>(".question-map-card")].map(card => card.getBoundingClientRect());
    const cardOverlap = cards.some((first, index) => cards.slice(index + 1).some(second =>
      first.left < second.right && second.left < first.right &&
      first.top < second.bottom && second.top < first.bottom));
    const lanes = [...viewport.querySelectorAll<HTMLElement>(".react-flow__node-lane")].map(lane => lane.getBoundingClientRect());
    const laneOverlap = lanes.some((first, index) => lanes.slice(index + 1).some(second =>
      first.left < second.right && second.left < first.right &&
      first.top < second.bottom && second.top < first.bottom));
    return { cardOverlap, laneOverlap };
  });
  expect(geometry).toEqual({ cardOverlap: false, laneOverlap: false });
});

test("export reports all ready questions, including those beyond the active round", async ({ page }) => {
  await chooseWorkload(page);
  for (const name of ["Front Door", "App Service", "Azure Cache for Redis"]) {
    await page.getByRole("checkbox", { name, exact: true }).check();
  }
  await page.locator(".question-graph-scenario-list")
    .getByRole("button", { name: /Synchronous request path/ }).click();
  await page.getByRole("button", { name: "Start dry-run walkthrough" }).click();
  const inspector = page.getByRole("complementary", { name: "Selected graph node" });
  await inspector.getByLabel("Answer").fill("Complete checkout");
  await inspector.getByRole("button", { name: "Record answer" }).click();
  const downloadEvent = page.waitForEvent("download");
  await page.getByRole("button", { name: /Export review/ }).click();
  const exported = JSON.parse(await readFile((await (await downloadEvent).path())!, "utf8")) as {
    questionQueue: {
      active: { id: string }[];
      ready: { id: string }[];
    };
  };
  expect(exported.questionQueue.ready.length).toBeGreaterThan(exported.questionQueue.active.length);
  expect(exported.questionQueue.ready).toEqual(expect.arrayContaining(exported.questionQueue.active));
  await expect(page.locator(".question-graph-map-heading p")).toContainText("1 additional ready question");
  await page.locator(".question-map-legend summary").click();
  await expect(page.locator(".question-map-legend")).toContainText("Ready");
});

test("desktop inspector resets scroll and focuses the heading when the inspected node changes", async ({ page }) => {
  await chooseWorkload(page);
  const inspector = page.getByRole("complementary", { name: "Selected graph node" });
  await inspector.evaluate(element => { element.scrollTop = element.scrollHeight; });
  expect(await inspector.evaluate(element => element.scrollTop)).toBeGreaterThan(0);
  const index = page.locator(".question-graph-index");
  await index.locator("summary").click();
  await index.getByRole("button", { name: /Choose the alerting entity/ }).click();
  await expect(inspector).toHaveJSProperty("scrollTop", 0);
  await expect(inspector.getByRole("heading", { name: "Choose the alerting entity" })).toBeFocused();
});

test("mobile drawer resets its scroll and focuses the heading on an inspected-node switch", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.reload();
  await chooseWorkload(page);
  await page.locator('[data-question-id="Q_ALERT_PLACEMENT"] .question-graph-queue-main').click();
  const dialog = page.getByRole("dialog", { name: "Selected graph node details" });
  const inspector = dialog.getByRole("complementary", { name: "Selected graph node" });
  await inspector.evaluate(element => { element.scrollTop = element.scrollHeight; });
  expect(await inspector.evaluate(element => element.scrollTop)).toBeGreaterThan(0);
  await dialog.getByRole("button", { name: "Name the flow dependencies", exact: true }).click();
  await expect(inspector).toHaveJSProperty("scrollTop", 0);
  await expect(dialog.getByRole("heading", { name: "Name the flow dependencies" })).toBeFocused();
});

test("passive scope changes retain focus on their workload controls", async ({ page }) => {
  await chooseWorkload(page);
  const setup = page.locator(".question-graph-setup");
  if (await setup.getAttribute("open") === null) await setup.locator("> summary").click();
  const workload = page.getByLabel("Workload class");
  const desktopInspector = page.getByRole("complementary", { name: "Selected graph node" });
  await desktopInspector.evaluate(element => { element.scrollTop = element.scrollHeight; });
  await workload.focus();
  await workload.selectOption("api");
  await expect(workload).toBeFocused();
  await expect(desktopInspector).toHaveJSProperty("scrollTop", 0);

  await openOutcomes(page);
  const outcome = page.getByLabel("Outcome", { exact: true });
  await outcome.focus();
  await outcome.selectOption({ label: "Finish background work" });
  await expect(outcome).toBeFocused();

  const scope = page.locator(".question-graph-setup");
  if (await scope.getAttribute("open") === null) await scope.locator("> summary").click();
  const resource = page.getByRole("checkbox", { name: "Service Bus", exact: true });
  await resource.focus();
  await resource.check();
  await expect(resource).toBeFocused();

  const scenarios = page.locator(".question-graph-scenario-list");
  if (await page.locator(".question-graph-outcomes").getAttribute("open") === null) await openOutcomes(page);
  const candidate = scenarios.getByRole("button", { name: /APIs and queues/ });
  await candidate.focus();
  await candidate.click();
  await expect(candidate).toBeFocused();
  await expect(page.getByRole("complementary", { name: "Selected graph node" })
    .getByRole("heading", { name: "APIs and queues" })).not.toBeFocused();

});

test("unmounting trace and reset actions hands focus to a persistent control", async ({ page }) => {
  await chooseWorkload(page);
  await page.getByRole("checkbox", { name: "App Service", exact: true }).check();
  await openOutcomes(page);
  await page.locator(".question-graph-scenario-list")
    .getByRole("button", { name: /Synchronous request path/ }).click();
  await page.getByRole("button", { name: "Trace desired outcome" }).click();
  await expect(page.locator(".question-graph-outcomes > summary")).toBeFocused();

  await page.getByRole("button", { name: "Start dry-run walkthrough" }).click();
  const inspector = page.getByRole("complementary", { name: "Selected graph node" });
  await inspector.getByLabel("Answer").fill("Complete checkout");
  await inspector.getByRole("button", { name: "Record answer" }).click();
  await page.getByRole("button", { name: /Reset 1 answer/ }).click();
  await expect(page.getByRole("button", { name: "Start dry-run walkthrough" })).toBeFocused();
});

test("keyboard shelf reorder supports repeated moves, bounds, and authored undo", async ({ page }) => {
  await chooseWorkload(page);
  const yOf = (id: string) => page.locator(`.react-flow__node[data-id="${id}"]`).evaluate(element =>
    new DOMMatrix(getComputedStyle(element).transform).m42);
  const noOverlap = () => page.locator(".question-map-card").evaluateAll(cards => {
    const rects = cards.map(card => card.getBoundingClientRect());
    return !rects.some((left, index) => rects.slice(index + 1).some(right =>
      left.left < right.right && right.left < left.right &&
      left.top < right.bottom && right.top < left.bottom));
  });

  for (const id of ["Q_CRITICAL_ROUTE", "D_ALERT_POLICY"] as const) {
    await page.getByRole("button", { name: "Reset layout" }).click();
    const card = page.locator(`.react-flow__node[data-id="${id}"] .question-map-card-button`);
    await card.focus();
    const initial = await yOf(id);
    let current = initial;
    let successful = 0;
    for (let move = 0; move < 2; move++) {
      await page.keyboard.press("Alt+ArrowDown");
      const next = await yOf(id);
      if (next !== current) successful++;
      current = next;
      expect(await noOverlap()).toBe(true);
    }
    expect(successful).toBeGreaterThan(0);
    await expect(page.locator(".question-graph-sr-only[role='status']")).toHaveText(
      successful === 0 ? /has no later place/ : /place 3|no later place/,
    );
    const beforeNoOp = current;
    await page.keyboard.press("Alt+ArrowDown");
    await expect.poll(() => yOf(id)).toBe(beforeNoOp);
    expect(await noOverlap()).toBe(true);
    for (let move = 0; move < successful; move++) await page.keyboard.press("Alt+ArrowUp");
    await expect.poll(() => yOf(id)).toBe(initial);
    expect(await noOverlap()).toBe(true);
  }
});

test("pointer drag can move a shelf card down and back to authored order", async ({ page }) => {
  await chooseWorkload(page);
  const node = page.locator('.react-flow__node[data-id="Q_CRITICAL_ROUTE"]');
  const y = () => node.evaluate(element => new DOMMatrix(getComputedStyle(element).transform).m42);
  const initial = await y();

  for (const offset of [160, -200]) {
    const grip = node.locator(".question-map-drag");
    const box = await grip.boundingBox();
    expect(box).not.toBeNull();
    await page.mouse.move(box!.x + box!.width / 2, box!.y + box!.height / 2);
    await page.mouse.down();
    await page.mouse.move(box!.x + box!.width / 2, box!.y + box!.height / 2 + offset, { steps: 6 });
    await page.mouse.up();
  }
  await expect.poll(y).toBe(initial);
  const overlap = await page.locator(".question-map-card").evaluateAll(cards => {
    const rects = cards.map(card => card.getBoundingClientRect());
    return rects.some((left, index) => rects.slice(index + 1).some(right =>
      left.left < right.right && right.left < left.right &&
      left.top < right.bottom && right.top < left.bottom));
  });
  expect(overlap).toBe(false);
});

test("reordering one shelf preserves unrelated arrange Y shelves and restores them exactly", async ({ page }) => {
  await chooseWorkload(page);
  const node = page.locator('.react-flow__node[data-id="Q_CRITICAL_ROUTE"]');
  await node.getByRole("button").focus();
  const shelfIds = ["D_ALERT_POLICY", "D_ROLLUP", "D_SIGNAL_POLICY"];
  const yOf = (id: string) => page.locator(`.react-flow__node[data-id="${id}"]`).evaluate(element =>
    new DOMMatrix(getComputedStyle(element).transform).m42);
  const before = await Promise.all(shelfIds.map(yOf));
  const selectedBefore = await yOf("Q_CRITICAL_ROUTE");
  await page.keyboard.press("Alt+ArrowDown");
  await expect.poll(() => yOf("Q_CRITICAL_ROUTE")).not.toBe(selectedBefore);
  await expect.poll(async () => Promise.all(shelfIds.map(yOf))).toEqual(before);
  await page.keyboard.press("Alt+ArrowUp");
  await expect.poll(async () => Promise.all(shelfIds.map(yOf))).toEqual(before);
});

test("full-map drag reorder preserves route score and non-target shelves", async ({ page }) => {
  await chooseWorkload(page);
  await page.getByRole("checkbox", { name: "Trace selected path only" }).uncheck();
  const graph = page.locator(".question-graph-map");
  const before = await graph.evaluate(element => ({
    through: element.getAttribute("data-arrangement-through-cards"),
    crossings: Number(element.getAttribute("data-arrangement-crossings")),
  }));
  const node = page.locator('.react-flow__node[data-id="Q_CRITICAL_ROUTE"]');
  const untouched = page.locator('.react-flow__node[data-id="D_ALERT_POLICY"]');
  const untouchedY = await untouched.evaluate(element => new DOMMatrix(getComputedStyle(element).transform).m42);
  await node.getByRole("button").focus();
  await page.keyboard.press("Alt+ArrowDown");
  const after = await graph.evaluate(element => ({
    through: element.getAttribute("data-arrangement-through-cards"),
    crossings: Number(element.getAttribute("data-arrangement-crossings")),
  }));
  expect(after.through).toBe(before.through);
  expect(after.crossings).toBeLessThanOrEqual(before.crossings);
  await expect.poll(() => untouched.evaluate(element => new DOMMatrix(getComputedStyle(element).transform).m42))
    .toBe(untouchedY);
});

test("other-workload disconnected mixed-height shelves survive reorder without overlap", async ({ page }) => {
  await chooseWorkload(page, "other", "unknown");
  for (const resource of await page.locator(".question-graph-resources input").all()) await resource.check();
  await page.getByRole("checkbox", { name: "Trace selected path only" }).uncheck();
  const node = page.locator('.react-flow__node[data-id="Q_ALERT_PLACEMENT"]');
  await node.locator(".question-map-card-button").focus();
  const unrelated = page.locator('.react-flow__node[data-id="Q_AI_RETRIEVAL"]');
  const unrelatedStyle = await unrelated.getAttribute("style");
  await page.keyboard.press("Alt+ArrowDown");
  await expect.poll(() => unrelated.getAttribute("style")).toBe(unrelatedStyle);
  const geometry = await page.locator(".question-map-viewport").evaluate(viewport => {
    const cards = [...viewport.querySelectorAll<HTMLElement>(".question-map-card")]
      .map(card => card.getBoundingClientRect());
    const overlap = cards.some((first, index) => cards.slice(index + 1).some(second =>
      first.left < second.right && second.left < first.right &&
      first.top < second.bottom && second.top < first.bottom));
    const through = Number(viewport.closest(".question-graph-map")
      ?.getAttribute("data-routed-through-cards"));
    return { overlap, through };
  });
  expect(geometry).toEqual({ overlap: false, through: 0 });
});

test("partial website scenario keeps the root at the left source of its connected path", async ({ page }) => {
  await chooseWorkload(page);
  await page.getByRole("checkbox", { name: "Front Door" }).check();
  await page.getByRole("checkbox", { name: "App Service" }).check();
  await page.locator(".question-graph-scenario-list")
    .getByRole("button", { name: /Synchronous request path/ }).click();
  const geometry = await page.locator(".question-map-viewport").evaluate(viewport => {
    const root = viewport.querySelector<HTMLElement>('.react-flow__node[data-id="S_WEBSITE_AVAILABILITY"] .question-map-card')!
      .getBoundingClientRect();
    const cards = [...viewport.querySelectorAll<HTMLElement>(".react-flow__node[data-id]")].flatMap(node => {
      const card = node.querySelector<HTMLElement>(".question-map-card");
      return card && node.dataset.id !== "S_WEBSITE_AVAILABILITY"
        ? [card.getBoundingClientRect()]
        : [];
    });
    const outgoing = [...viewport.querySelectorAll<SVGPathElement>(".react-flow__edge path.react-flow__edge-path")]
      .map(path => {
        const first = path.getPointAtLength(0);
        const matrix = path.getScreenCTM()!;
        return new DOMPoint(first.x, first.y).matrixTransform(matrix);
      })
      .filter(point => point.x >= root.left - 2 && point.x <= root.right + 2 &&
        point.y >= root.top - 2 && point.y <= root.bottom + 2);
    return {
      leftOfAll: cards.every(card => root.right <= card.left),
      outgoing: outgoing.length,
    };
  });
  expect(geometry).toEqual(expect.objectContaining({ leftOfAll: true }));
  expect(geometry.outgoing).toBeGreaterThan(0);
});

for (const opening of ["queue", "walkthrough"] as const) {
  test(`mobile focus has a fallback after a ${opening} opener disappears or disables`, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.reload();
    await chooseWorkload(page, "api", "rest");
    await page.getByLabel("Outcome", { exact: true }).selectOption({ label: "Finish background work" });
    if (opening === "walkthrough") {
      await page.getByRole("button", { name: "Start dry-run walkthrough" }).click();
    } else {
      await page.locator('[data-question-id="Q_WORK_COMPLETION"] .question-graph-queue-main').click();
    }
    const dialog = page.getByRole("dialog", { name: "Selected graph node details" });
    await dialog.getByLabel("Answer").fill("Work item completed");
    await dialog.getByRole("button", { name: "Record answer" }).click();
    await page.keyboard.press("Escape");
    await expect(dialog).not.toBeVisible();
    const restored = await page.evaluate(() => {
      const active = document.activeElement as HTMLElement | null;
      return {
        id: active?.id ?? "",
        node: active?.dataset.nodeId ?? "",
        tabIndex: active?.tabIndex ?? -1,
      };
    });
    if (restored.node) expect(restored.tabIndex).toBeGreaterThanOrEqual(0);
    else expect(restored.id).toBe("question-graph-main");
  });
}
