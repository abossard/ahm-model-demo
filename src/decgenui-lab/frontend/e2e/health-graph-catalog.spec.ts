import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { expect, test as base } from "@playwright/test";
import type { Locator, Page, TestInfo } from "@playwright/test";
import type axe from "axe-core";

/*
 * The health graph harness, in a real browser. Layout, edges and tints cannot be proven in jsdom, so this spec measures them.
 * With HEALTH_GRAPH_STRICT_CSP the page has a strict Content-Security-Policy, and the harness is a production build:
 * a violation, and any other console or page error, fails the test that caused it.
 * Screenshots go to LAB_SCREENSHOT_DIR, or to the output folder of the test.
 * playwright.health-graph.config.ts owns this spec, and playwright.config.ts ignores it (C19).
 */

const STRICT_CSP = process.env.HEALTH_GRAPH_STRICT_CSP === "1";
const CSP = "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'none'";
const AXE = readFileSync(createRequire(import.meta.url).resolve("axe-core/axe.min.js"), "utf8");

type Spelling = "children" | "aliases";

// The graph config runs this spec once for each spelling of the lists: children, and the aliases nodes and signals.
const test = base.extend<{ problems: string[]; spelling: Spelling }>({
  spelling: ["children", { option: true }],
  problems: [async ({ page, spelling }, use) => {
    const problems: string[] = [];
    page.on("console", (message) => { if (message.type() === "error") problems.push(`console: ${message.text()}`); });
    page.on("pageerror", (error) => problems.push(`page: ${error.message}`));
    await page.addInitScript(() => document.addEventListener("securitypolicyviolation", (event) => console.error(`CSP violation: ${event.violatedDirective} ${event.blockedURI}`)));
    if (STRICT_CSP) {
      await page.route("**/*", async (route) => {
        if (route.request().resourceType() !== "document") return route.continue();
        const response = await route.fetch();
        return route.fulfill({ response, headers: { ...response.headers(), "content-security-policy": CSP } });
      });
    }
    await page.goto(`/?harness=health-graph${spelling === "aliases" ? "&spelling=aliases" : ""}`);
    await expect(page.getByTestId("harness")).toBeVisible();
    await expect(page.getByTestId("harness")).toHaveAttribute("data-spelling", spelling);
    await use(problems);
    expect(problems, "The page logs no console, page or CSP error.").toEqual([]);
  }, { auto: true }],
});

type SceneId = "static" | "templated" | "preview";
const SCENE_IDS: readonly SceneId[] = ["static", "templated", "preview"];
const THEMES = ["light", "dark"] as const;
const COUNTS: Record<SceneId, { cards: number; edges: number }> = { static: { cards: 9, edges: 8 }, templated: { cards: 9, edges: 8 }, preview: { cards: 6, edges: 5 } };

const scene = (page: Page, id: SceneId | "ambiguous"): Locator => page.getByTestId(`scene-${id}`);
const card = (host: Locator, key: string): Locator => host.locator(`.hg-node[data-entity="${key}"]`);
const edge = (host: Locator, source: string, target: string): Locator => host.locator(`.react-flow__edge[data-source="${source}"][data-target="${target}"]`);

async function shot(target: Page | Locator, info: TestInfo, name: string): Promise<void> {
  // The pictures of the aliases are those of children. The spelling project proves it with the same checks, so it saves none.
  if (info.project.name !== "chromium") return;
  const directory = process.env.LAB_SCREENSHOT_DIR;
  const path = directory ? resolve(directory, `${name}.png`) : info.outputPath(`${name}.png`);
  await target.screenshot({ path, animations: "disabled" });
  await info.attach(name, { path, contentType: "image/png" });
}

interface Box { key: string; x: number; y: number; width: number; height: number }

const boxes = (host: Locator): Promise<Box[]> =>
  host.locator(".hg-node").evaluateAll((elements) => elements.map((element) => {
    const box = element.getBoundingClientRect();
    return { key: element.getAttribute("data-entity") ?? "", x: box.x, y: box.y, width: box.width, height: box.height };
  }));

/** The boxes once they stop moving: React Flow measures the cards after the first paint, and the layout runs again. */
async function settle(host: Locator): Promise<Box[]> {
  let last = JSON.stringify(await boxes(host));
  for (let steady = 0, tries = 0; steady < 4 && tries < 100; tries += 1) {
    await host.page().waitForTimeout(60);
    const now = JSON.stringify(await boxes(host));
    steady = now === last ? steady + 1 : 0;
    last = now;
  }
  return JSON.parse(last) as Box[];
}

interface Line { id: string; source: string; target: string; length: number; stroke: string; width: number; start: { x: number; y: number }; end: { x: number; y: number } }

const lines = (host: Locator): Promise<Line[]> =>
  host.locator(".react-flow__edge").evaluateAll((elements) => elements.map((element) => {
    const path = element.querySelector<SVGPathElement>(".react-flow__edge-path") as SVGPathElement;
    const length = path.getTotalLength();
    const matrix = path.getScreenCTM() as DOMMatrix;
    const at = (distance: number): { x: number; y: number } => {
      const point = path.getPointAtLength(distance);
      const screen = new DOMPoint(point.x, point.y).matrixTransform(matrix);
      return { x: screen.x, y: screen.y };
    };
    const style = getComputedStyle(path);
    return {
      id: element.getAttribute("data-id") ?? "",
      source: element.getAttribute("data-source") ?? "",
      target: element.getAttribute("data-target") ?? "",
      length,
      stroke: style.stroke,
      width: Number.parseFloat(style.strokeWidth),
      start: at(0),
      end: at(length),
    };
  }));

/** How far a point is from the border of a box: 0 on it, positive outside it or inside it. */
function awayFrom(point: { x: number; y: number }, box: Box): number {
  const dx = Math.max(box.x - point.x, 0, point.x - (box.x + box.width));
  const dy = Math.max(box.y - point.y, 0, point.y - (box.y + box.height));
  return dx > 0 || dy > 0 ? Math.hypot(dx, dy) : Math.min(point.x - box.x, box.x + box.width - point.x, point.y - box.y, box.y + box.height - point.y);
}

const overlap = (a: Box, b: Box): boolean => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

/** No two cards overlap and every card is in the canvas. Every edge has length, a visible stroke, and its ends on the border of its two cards. */
async function expectLaidOut(host: Locator): Promise<void> {
  const placed = await settle(host);
  for (const [index, a] of placed.entries())
    for (const b of placed.slice(index + 1)) expect(overlap(a, b), `${a.key} and ${b.key} overlap`).toBe(false);
  const canvas = (await host.locator(".react-flow").boundingBox()) as { x: number; y: number; width: number; height: number };
  for (const box of placed) {
    expect(box.x, `${box.key} left`).toBeGreaterThanOrEqual(canvas.x - 1);
    expect(box.y, `${box.key} top`).toBeGreaterThanOrEqual(canvas.y - 1);
    expect(box.x + box.width, `${box.key} right`).toBeLessThanOrEqual(canvas.x + canvas.width + 1);
    expect(box.y + box.height, `${box.key} bottom`).toBeLessThanOrEqual(canvas.y + canvas.height + 1);
  }
  for (const line of await lines(host)) {
    const from = placed.find((box) => box.key === line.source);
    const to = placed.find((box) => box.key === line.target);
    expect(from && to, `edge ${line.id} has two cards`).toBeTruthy();
    expect(line.length, `edge ${line.id} length`).toBeGreaterThan(20);
    expect(line.stroke, `edge ${line.id} stroke`).not.toMatch(/none|transparent/);
    expect(line.width, `edge ${line.id} width`).toBeGreaterThan(1);
    expect(awayFrom(line.start, from as Box), `edge ${line.id} start`).toBeLessThanOrEqual(3);
    expect(awayFrom(line.end, to as Box), `edge ${line.id} end`).toBeLessThanOrEqual(3);
  }
}

const useTheme = (page: Page, theme: (typeof THEMES)[number]): Promise<void> => page.getByTestId(`theme-${theme}`).click();

// ---- C11: the graphs in a real browser ----

for (const theme of THEMES)
  for (const id of SCENE_IDS)
    test(`C11 ${id} graph in the ${theme} theme has separate cards, visible edges and opaque tints`, async ({ page }, info) => {
      await useTheme(page, theme);
      const host = scene(page, id);
      expect(await settle(host)).toHaveLength(COUNTS[id].cards);
      await expect(host.locator(".react-flow__edge")).toHaveCount(COUNTS[id].edges);
      await expect(host.locator(".hg")).toHaveAttribute("data-theme", theme);
      await expectLaidOut(host);
      // A line behind a card must not show through it, so no tint has alpha.
      const fills = await host.locator(".hg-node").evaluateAll((elements) => elements.map((element) => getComputedStyle(element).backgroundColor));
      for (const fill of fills) expect(fill).toMatch(/^rgb\(/);
      await shot(host, info, `${id}-initial-${theme}`);
    });

test("C11 the harness page shows the three graphs in both themes", async ({ page }, info) => {
  for (const theme of THEMES) {
    await useTheme(page, theme);
    await settle(scene(page, "preview"));
    await shot(page, info, `harness-page-${theme}`);
  }
});

test("C11 the production page has no inline style and loads its styles from files", async ({ page }) => {
  test.skip(!STRICT_CSP, "Vite injects styles as inline elements in development.");
  const inline = await page.evaluate(() => ({
    elements: document.querySelectorAll("style").length,
    sheets: [...document.styleSheets].filter((sheet) => !sheet.href).length,
    links: document.querySelectorAll('link[rel="stylesheet"]').length,
  }));
  expect(inline).toEqual({ elements: 0, sheets: 0, links: expect.any(Number) });
  expect(inline.links).toBeGreaterThan(0);
});

// ---- C8: live patches ----

interface Patch {
  id: string;
  cards: number;
  edges: number;
  check: (host: Locator, before: Box[], after: Box[]) => Promise<void>;
}

const xOf = (boxes_: Box[], key: string): number => (boxes_.find((box) => box.key === key) as Box).x;

// Both the static and the templated scene go through these patches, and they must end up with the same graph.
const PATCHES: Patch[] = [
  {
    id: "add", cards: 10, edges: 9,
    check: async (host) => {
      await expect(card(host, "payments").locator(".hg-row")).toHaveCount(1);
      await expect(edge(host, "checkout", "payments")).toContainText("charges");
    },
  },
  {
    id: "move", cards: 10, edges: 9,
    check: async (_host, before, after) => {
      expect(xOf(before, "web")).toBeLessThan(xOf(before, "queue"));
      expect(xOf(after, "queue")).toBeLessThan(xOf(after, "web"));
    },
  },
  {
    id: "reparent", cards: 10, edges: 9,
    check: async (host) => {
      await expect(edge(host, "checkout", "cache")).toHaveCount(1);
      await expect(edge(host, "search", "cache")).toHaveCount(0);
      await expect(edge(host, "checkout", "cache")).toContainText("sessions");
    },
  },
  {
    id: "remove", cards: 9, edges: 8,
    check: async (host) => {
      await expect(card(host, "queue")).toHaveCount(0);
      await expect(host.locator('.react-flow__edge[data-target="queue"]')).toHaveCount(0);
    },
  },
  {
    id: "state", cards: 9, edges: 8,
    check: async (host) => {
      await expect(card(host, "db")).toHaveAttribute("data-state", "Healthy");
      await expect(edge(host, "api", "db").locator(".react-flow__edge-path")).toHaveAttribute("style", /healthy/);
    },
  },
  {
    id: "signal", cards: 9, edges: 8,
    check: async (host) => {
      await expect(card(host, "web").locator(".hg-row")).toHaveCount(3);
      await expect(card(host, "web").locator(".hg-row__name").last()).toHaveText("HTTP 5xx");
    },
  },
  {
    id: "label", cards: 9, edges: 8,
    check: async (host) => {
      await expect(card(host, "shop").locator(".hg-node__name")).toHaveText("Contoso Shop EU");
      await expect(edge(host, "shop", "checkout")).toContainText("customer orders · Best of");
      await expect(edge(host, "shop", "checkout")).toHaveAttribute("aria-label", /rolls up its children as best of/);
    },
  },
  {
    // C18: one row leaves its card. The other rows, every other card and every edge stay.
    id: "removeSignal", cards: 9, edges: 8,
    check: async (host) => {
      await expect(card(host, "web").locator(".hg-row__name")).toHaveText(["P95 latency", "HTTP 5xx"]);
      await expect(card(host, "api").locator(".hg-row")).toHaveCount(1);
      await expect(card(host, "db").locator(".hg-row")).toHaveCount(2);
    },
  },
  {
    // C16: the word of a Deleted card, its row and its edge is the word of its pill, and Deleted is neither shown nor spoken.
    id: "deleted", cards: 9, edges: 8,
    check: async (host) => {
      const payments = card(host, "payments");
      await expect(payments).toHaveAttribute("data-state", "Deleted");
      await expect(payments.locator(".hg-node__pill-word")).toHaveText("Standby");
      await expect(payments).toHaveAttribute("aria-label", "Payments API (Standby)");
      await expect(payments.locator(".hg-row")).toContainText("Standby:");
      await expect(edge(host, "checkout", "payments")).toHaveAttribute("aria-label", /^Payments API is Standby\. For Checkout flow it counts as Standby\./);
      const words = await host.locator('.hg-node[data-entity="payments"], .react-flow__edge[data-target="payments"]')
        .evaluateAll((elements) => elements.map((element) => `${element.textContent} ${element.getAttribute("aria-label")}`).join(" "));
      expect(words).not.toContain("Deleted");
    },
  },
  {
    id: "collapse", cards: 4, edges: 3,
    check: async (host) => {
      await expect(card(host, "checkout").getByTestId("collapse-toggle")).toHaveAttribute("aria-expanded", "false");
      await expect(card(host, "checkout").getByTestId("hidden-count")).toHaveText("5");
      await expect(card(host, "checkout").getByTestId("hidden-summary")).toHaveAttribute("aria-label", /^5 hidden: /);
      await expect(card(host, "checkout").getByTestId("hidden-summary")).toHaveAttribute("aria-label", /1 Standby/);
      await expect(card(host, "web")).toHaveCount(0);
    },
  },
  {
    // C18: one edge leaves the canvas. Both of its cards, the sibling edge and the other edges stay.
    id: "removeEdge", cards: 4, edges: 2,
    check: async (host) => {
      await expect(edge(host, "search", "index")).toHaveCount(0);
      await expect(card(host, "search")).toHaveCount(1);
      await expect(card(host, "index")).toHaveCount(1);
      await expect(edge(host, "shop", "search")).toHaveCount(1);
      await expect(edge(host, "shop", "checkout")).toHaveCount(1);
    },
  },
];

/** The graph as a reader sees it, without positions. The static and the templated scene must give the same one. */
const reading = async (host: Locator): Promise<string[]> => [
  ...(await host.locator(".hg-node").evaluateAll((elements) => elements.map((element) => `${element.getAttribute("data-entity")}|${element.getAttribute("data-state")}|${element.getAttribute("aria-label")}|${element.querySelector(".hg-node__name")?.textContent}|${[...element.querySelectorAll(".hg-row")].map((row) => row.textContent).join(";")}`))),
  ...(await host.locator(".react-flow__edge").evaluateAll((elements) => elements.map((element) => `${element.getAttribute("data-source")}>${element.getAttribute("data-target")}|${element.textContent}`))),
].sort();

test("C8 C18 the static and the templated graph follow the same eleven patches", async ({ page }, info) => {
  test.slow();
  const hosts = [scene(page, "static"), scene(page, "templated")];
  for (const host of hosts) await settle(host);
  expect(await reading(hosts[0] as Locator)).toEqual(await reading(hosts[1] as Locator));
  for (const [index, patch] of PATCHES.entries()) {
    const before = await settle(hosts[0] as Locator);
    for (const id of ["static", "templated"] as const) {
      await page.getByTestId(`next-${id}`).click();
      await expect(scene(page, id).locator(".hg-node")).toHaveCount(patch.cards);
      await expect(scene(page, id).locator(".react-flow__edge")).toHaveCount(patch.edges);
    }
    for (const host of hosts) {
      const after = await settle(host);
      await patch.check(host, before, after);
      await expectLaidOut(host);
    }
    expect(await reading(hosts[0] as Locator), `after ${patch.id}`).toEqual(await reading(hosts[1] as Locator));
    await shot(hosts[0] as Locator, info, `static-patch-${index + 1}-${patch.id}-light`);
  }
  await expect(page.getByTestId("next-static")).toBeDisabled();
  await shot(hosts[1] as Locator, info, "templated-patch-11-removeEdge-light");
  await useTheme(page, "dark");
  await settle(hosts[0] as Locator);
  await shot(hosts[0] as Locator, info, "static-patch-11-removeEdge-dark");
  const log = page.getByTestId("patch-log");
  await expect(log).toContainText("static: updateComponents · root");
  await expect(log).toContainText("templated: updateDataModel · /draft/nodes/-");
  await expect(log).toContainText("templated: updateDataModel · /draft/edges/");
});

test("C8 the layout direction and the signal rows follow the data model", async ({ page }, info) => {
  const host = scene(page, "static");
  await settle(host);
  await page.getByTestId("layout-static-horizontal").click();
  await expect(page.getByTestId("layout-static-horizontal")).toHaveAttribute("aria-pressed", "true");
  const across = await settle(host);
  // A parent is left of its children, and the order of the edges is the order from top to bottom.
  expect((across.find((box) => box.key === "shop") as Box).x + 260).toBeLessThan(xOf(across, "checkout"));
  expect(xOf(across, "checkout")).toBeLessThan(xOf(across, "web"));
  const top = (key: string): number => (across.find((box) => box.key === key) as Box).y;
  expect(top("web")).toBeLessThan(top("api"));
  expect(top("api")).toBeLessThan(top("queue"));
  await expectLaidOut(host);
  await shot(host, info, "static-horizontal-light");

  await page.getByTestId("signals-static").uncheck();
  await expect(host.locator(".hg-row")).toHaveCount(0);
  await expectLaidOut(host);
  await shot(host, info, "static-horizontal-no-signals-light");
  await page.getByTestId("signals-static").check();
  await expect(host.locator(".hg-row")).toHaveCount(5);
  await page.getByTestId("layout-static-vertical").click();
  await expectLaidOut(host);
});

// ---- C5, C6, C7: what a card and an edge show ----

test("C5 C6 C7 a card shows its icon, state glyph, impact, signal rows and a rolled-up edge", async ({ page }) => {
  const host = scene(page, "static");
  await settle(host);
  const api = card(host, "api");
  await expect(api).toHaveAttribute("role", "group");
  await expect(api).not.toHaveAttribute("tabindex", /.*/);
  await expect(api).toHaveAttribute("aria-label", "Orders API (Degraded, Limited impact)");
  await expect(api.getByRole("button", { name: "Orders API", exact: true })).toBeVisible();
  await expect(api.locator(".hg-node__icon svg")).toBeVisible();
  await expect(api.locator(".hg-node__pill")).toContainText("Degraded");
  await expect(api.locator(".hg-node__pill svg")).toHaveAttribute("aria-hidden", "true");
  await expect(api.getByTestId("impact-chip")).toHaveText(/Limited impact/);
  const row = api.locator(".hg-row");
  await expect(row).toHaveCount(1);
  await expect(row.locator(".hg-row__name")).toHaveText("Error rate");
  await expect(row.locator(".hg-row__value")).toHaveText("2.414");
  await expect(row.getByTestId("sparkline")).toBeVisible();
  await expect(row.locator(".hg-metric")).toBeVisible();

  // Every state has its own shape, and the state is named in text beside it.
  const shapes = await host.locator(".hg-node").evaluateAll((elements) => elements.map((element) => `${element.getAttribute("data-state")}:${element.querySelector(".hg-node__pill svg")?.getAttribute("data-shape")}:${element.querySelector(".hg-node__pill-word")?.textContent}`));
  expect([...new Set(shapes.map((item) => item.replace(/^[^:]+:/, "")))].sort()).toEqual(["check:Healthy", "ring:Unknown", "square:Unhealthy", "triangle:Degraded"]);
  await expect(card(host, "queue")).toHaveCSS("border-top-style", "dashed");
  await expect(card(host, "cache")).toHaveCSS("border-top-style", "dotted");
  await expect(card(host, "cache").getByTestId("impact-chip")).toHaveText(/Suppressed/);

  // The line to a child has the colour of the health it carries, and its weight and dash follow the state and the impact.
  const byTarget = new Map((await lines(host)).map((line) => [line.target, line]));
  expect(byTarget.get("db")?.stroke).not.toEqual(byTarget.get("web")?.stroke);
  expect(byTarget.get("db")?.width).toBeGreaterThan(byTarget.get("web")?.width ?? 0);
  await expect(edge(host, "checkout", "api").locator(".react-flow__edge-path")).toHaveCSS("stroke-dasharray", "6px, 4px");
  await expect(edge(host, "search", "cache").locator(".react-flow__edge-path")).toHaveCSS("stroke-dasharray", "1.5px, 4px");
  await expect(edge(host, "shop", "checkout").locator(".react-flow__edge-textwrapper")).toContainText("orders · Worst of");
  await expect(edge(host, "shop", "checkout")).toHaveAttribute("aria-label", "Checkout flow is Degraded. For Contoso Shop it counts as Degraded. Contoso Shop rolls up its children as worst of.");
  await expect(edge(host, "search", "cache")).toHaveAttribute("aria-label", "Session cache is Healthy. For Search flow it does not count.");

  // Two edges leave the same side of a card, in two lanes.
  const leaving = (await lines(host)).filter((line) => line.source === "checkout").map((line) => Math.round(line.start.x));
  expect(new Set(leaving).size).toBe(leaving.length);
});

test("C21 C22 a card answers the mouse and the keyboard, and its toggle does not select it", async ({ page }) => {
  const host = scene(page, "static");
  await settle(host);
  const log = page.getByTestId("action-log");
  await card(host, "api").click();
  await expect(log).toContainText('static: select_entity {"scene":"static","entityId":"api"}');
  await expect(card(host, "api")).toHaveClass(/is-selected/);

  // The name of a card is its control for the keyboard. The ring of the card shows where the focus is.
  const name = card(host, "web").getByRole("button", { name: "Web front end", exact: true });
  await name.focus();
  await expect(card(host, "web")).toHaveCSS("outline-style", "solid");
  await page.keyboard.press("Enter");
  await page.keyboard.press(" ");
  await expect(log.locator("li", { hasText: '"entityId":"web"' })).toHaveCount(2);
  await expect(card(host, "web")).toHaveClass(/is-selected/);
  await expect(card(host, "api")).not.toHaveClass(/is-selected/);

  const selections = await log.locator("li", { hasText: "select_entity" }).count();
  const toggle = card(host, "checkout").getByTestId("collapse-toggle");
  const size = (await toggle.boundingBox()) as { width: number; height: number };
  expect(Math.min(size.width, size.height)).toBeGreaterThanOrEqual(24);
  await toggle.focus();
  await page.keyboard.press(" ");
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await expect(toggle).toHaveAttribute("aria-label", /^Expand Checkout flow, \d+ hidden$/);
  await expect(card(host, "checkout").getByTestId("hidden-summary")).toBeVisible();
  await expect(page.getByTestId("scene-static").getByTestId("graph-status")).toHaveText(/^Checkout flow collapsed, \d+ hidden\.$/);
  await expect(log).toContainText("static: toggle_collapse checkout true");
  await expectLaidOut(host);
  await page.keyboard.press("Enter");
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  await expect(host.locator(".hg-node")).toHaveCount(9);
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  // No toggle reached the card as a selection.
  expect(await log.locator("li", { hasText: "select_entity" }).count()).toBe(selections);
});

// ---- C25: what a signal row and an edge declare ----

test("C25 a row shows its kind, unit and verification, and an edge its policy, threshold, weight and impact", async ({ page }) => {
  const host = scene(page, "static");
  await settle(host);
  const availability = card(host, "web").locator(".hg-row").nth(1);
  await expect(availability.locator(".hg-row__value")).toHaveText("99.95 %");
  await expect(availability).toHaveAttribute("data-kind", "AzureResourceHealth");
  await expect(availability.locator("svg.hg-kind")).toBeVisible();
  await expect(availability.getByTestId("verification")).toHaveText("✓, Verified");
  await expect(card(host, "api").getByTestId("verification")).toHaveText("○, Not run");
  await expect(card(host, "db").getByTestId("verification")).toHaveText(["✓, Verified", "✕, Failed"]);

  // A metric and a row that names no kind have the bars. Every other kind has a mark of its own.
  const marks = await host.locator(".hg-row").evaluateAll((rows) => rows.map((row) => `${row.getAttribute("data-kind")}:${row.querySelector(".hg-metric")?.classList.contains("hg-kind")}`));
  expect(new Set(marks)).toEqual(new Set(["AzureResourceMetric:false", "AzureResourceHealth:true", "LogAnalyticsQuery:true", "PrometheusMetricsQuery:true", "null:false"]));

  await expect(edge(host, "checkout", "web").locator(".react-flow__edge-textwrapper")).toContainText("Min healthy · threshold 1 · weight 2");
  await expect(edge(host, "checkout", "web")).toHaveAttribute("aria-label", /rolls up its children as min healthy, with a threshold of 1 and a weight of 2\.$/);
  // The impact of the edge replaces the impact of its healthy child, so its line is dashed.
  await expect(edge(host, "search", "index").locator(".react-flow__edge-textwrapper")).toContainText("Best of · Limited impact");
  await expect(edge(host, "search", "index").locator(".react-flow__edge-path")).toHaveCSS("stroke-dasharray", "6px, 4px");
});

// ---- C24: a card that the user drags ----

/** The view of a canvas: a point of the graph is at `x + zoom * point.x` in the page. */
const viewOf = (host: Locator): Promise<{ zoom: number; x: number; y: number }> =>
  host.locator(".react-flow__viewport").evaluate((viewport) => {
    const matrix = new DOMMatrix(getComputedStyle(viewport).transform);
    const pane = (viewport.closest(".react-flow") as Element).getBoundingClientRect();
    return { zoom: matrix.a, x: pane.x + matrix.e, y: pane.y + matrix.f };
  });

for (const id of ["static", "templated"] as const)
  test(`C24 a card that the user drops in the ${id} graph is reported with its place, and the surface pins it there`, async ({ page }, info) => {
    const host = scene(page, id);
    const log = page.getByTestId("action-log");
    // The pointer works on the page, so the canvas must be in the window.
    await host.locator(".react-flow").scrollIntoViewIfNeeded();
    const before = await settle(host);
    const start = await viewOf(host);
    const db = before.find((box) => box.key === "db") as Box;
    const grab = { x: db.x + 22, y: db.y + 27 };
    await page.mouse.move(grab.x, grab.y);
    await page.mouse.down();
    // React Flow starts the drag at the first move beyond 4 units, and the card keeps the distance to the pointer that it had then. So the first move is small.
    await page.mouse.move(grab.x + 6, grab.y + 3);
    await page.mouse.move(grab.x + 150, grab.y + 15, { steps: 6 });
    await page.mouse.move(grab.x + 300, grab.y + 30, { steps: 6 });
    const held = (await settle(host)).find((box) => box.key === "db") as Box;
    await page.mouse.up();
    // The card followed the pointer.
    expect(Math.abs(held.x - (db.x + 300))).toBeLessThanOrEqual(8);
    expect(Math.abs(held.y - (db.y + 30))).toBeLessThanOrEqual(8);

    const entry = log.locator("li", { hasText: `${id}: move_entity` });
    await expect(entry).toHaveCount(1);
    const text = (await entry.textContent()) as string;
    const context = JSON.parse(text.slice(text.indexOf("{"))) as { scene: string; entityId: string; position: { x: number; y: number } };
    expect([context.scene, context.entityId]).toEqual([id, "db"]);
    await expect(page.getByTestId("patch-log")).toContainText(id === "static" ? "static: updateComponents · db" : /templated: updateDataModel · \/draft\/nodes\/\d+\/position/);
    // The drop is not a selection.
    await expect(log.locator("li", { hasText: "select_entity" })).toHaveCount(0);

    // The action carries the place where the card was dropped, in the units of the graph.
    expect(Math.abs(context.position.x - (held.x - start.x) / start.zoom)).toBeLessThanOrEqual(1);
    expect(Math.abs(context.position.y - (held.y - start.y) / start.zoom)).toBeLessThanOrEqual(1);

    // The surface pinned the card there. The canvas can fit the graph again, so the place is read in the new view.
    const after = await settle(host);
    const moved = after.find((box) => box.key === "db") as Box;
    const { zoom, x, y } = await viewOf(host);
    expect(Math.abs(moved.x - (x + zoom * context.position.x))).toBeLessThanOrEqual(1.5);
    expect(Math.abs(moved.y - (y + zoom * context.position.y))).toBeLessThanOrEqual(1.5);
    // The drop is in free space, so no card overlaps, and the edge of the card is still on its border.
    await expect(host.locator('.react-flow__edge[data-target="db"]')).toHaveCount(1);
    await expectLaidOut(host);
    await shot(host, info, `${id}-moved-light`);
  });

// ---- C17: no card is hidden while a patch replaces it ----

test("C17 no card is hidden for a frame while a patch replaces the cards", async ({ page }) => {
  const host = scene(page, "static");
  await settle(host);
  // React Flow hides a card that has no measured bounds until it has measured it again, so a card that is hidden at any time shows that the bounds were not seeded.
  await page.evaluate(() => {
    const hidden: string[] = [];
    (window as unknown as { hiddenCards: string[] }).hiddenCards = hidden;
    new MutationObserver((records) => {
      for (const record of records) {
        const element = record.target as HTMLElement;
        if (element.classList.contains("react-flow__node") && (element.style.visibility === "hidden" || record.oldValue?.includes("visibility: hidden")))
          hidden.push(element.dataset.id ?? "");
      }
    }).observe(document.body, { attributes: true, attributeFilter: ["style"], attributeOldValue: true, subtree: true });
  });
  for (const patch of PATCHES) {
    await page.getByTestId("next-static").click();
    await expect(host.locator(".hg-node")).toHaveCount(patch.cards);
    await settle(host);
  }
  expect(await page.evaluate(() => (window as unknown as { hiddenCards: string[] }).hiddenCards)).toEqual([]);
});

// ---- C16: axe-core on the cards ----

/** The serious and critical violations that axe-core finds in `selector`. label-content-name-mismatch is an experimental rule, and it is on. */
async function seriousViolations(page: Page, selector: string): Promise<string[]> {
  // The script is evaluated, not injected, so the Content-Security-Policy of the page does not apply to it.
  await page.evaluate(AXE);
  return page.evaluate(async (include) => {
    const runner = (window as unknown as { axe: typeof axe }).axe;
    const results = await runner.run({ include: [[include]] }, { rules: { "label-content-name-mismatch": { enabled: true } }, resultTypes: ["violations"] });
    return results.violations
      .filter((violation) => violation.impact === "serious" || violation.impact === "critical")
      .flatMap((violation) => violation.nodes.map((item) => `${violation.id}: ${item.target.join(" ")}`));
  }, selector);
}

for (const theme of THEMES)
  test(`C16 axe-core finds no serious violation on a card, at the start and after each patch, in the ${theme} theme`, async ({ page }) => {
    test.slow();
    await useTheme(page, theme);
    for (const id of SCENE_IDS) await settle(scene(page, id));
    expect(await seriousViolations(page, ".hg-node"), `${theme}, at the start`).toEqual([]);
    for (const [index, patch] of PATCHES.entries()) {
      for (const id of SCENE_IDS) {
        const next = page.getByTestId(`next-${id}`);
        if (await next.isEnabled()) await next.click();
      }
      for (const id of SCENE_IDS) await settle(scene(page, id));
      expect(await seriousViolations(page, ".hg-node"), `${theme}, after patch ${index + 1} (${patch.id})`).toEqual([]);
    }
    expect(await seriousViolations(page, ".hg"), `${theme}, the graphs after every patch`).toEqual([]);
  });

test("C16 the scan finds a control inside a control and a name that is not the text", async ({ page }) => {
  await page.evaluate(() => document.body.insertAdjacentHTML("beforeend",
    '<div id="nested" role="button" tabindex="0">Nested <button type="button">Inner</button></div><div id="named" role="button" tabindex="0" aria-label="Other">Visible</div>'));
  expect(await seriousViolations(page, "#nested")).toEqual([expect.stringContaining("nested-interactive")]);
  expect(await seriousViolations(page, "#named")).toEqual([expect.stringContaining("label-content-name-mismatch")]);
});

// ---- C9: HealthModelPreview ----

for (const theme of THEMES)
  test(`C9 the preview draws the model and its diff as the same cards and edges in the ${theme} theme`, async ({ page }, info) => {
    await useTheme(page, theme);
    const host = scene(page, "preview");
    await settle(host);
    await expect(card(host, "shop-component-1-2").getByTestId("impact-chip")).toHaveText(/Limited impact/);
    await expect(card(host, "shop-resource-1").locator(".hg-row")).toHaveCount(2);
    await expect(host.getByTestId("change-badge")).toHaveCount(0);
    // A parent that does not roll up as WorstOf says so on its edges.
    await expect(edge(host, "shop-flow-1", "shop-component-1-1")).toContainText("Best of");
    await expect(edge(host, "shop", "shop-flow-1")).not.toContainText("Best of");
    await shot(host, info, `preview-model-${theme}`);

    await page.getByTestId("next-preview").click();
    await expect(host.locator(".hg-node")).toHaveCount(7);
    await expect(host.locator(".react-flow__edge")).toHaveCount(6);
    await expect(card(host, "shop-resource-2")).toHaveAttribute("data-badge", "added");
    await expect(card(host, "shop-resource-1")).toHaveAttribute("data-badge", "changed");
    const removed = card(host, "shop-resource-0");
    await expect(removed).toHaveAttribute("data-badge", "removed");
    await expect(removed.locator(".hg-node__name")).toHaveCSS("text-decoration-line", "line-through");
    await expect(removed).toHaveCSS("border-top-style", "dashed");
    await expect(card(host, "shop-resource-1").locator(".hg-row__value").first()).toHaveText("41.5");
    await expect(edge(host, "shop-component-1-2", "shop-resource-2").locator(".react-flow__edge-path")).toHaveAttribute("style", /added/);
    await expect(edge(host, "shop-component-1-1", "shop-resource-0").locator(".react-flow__edge-path")).toHaveCSS("stroke-dasharray", "3px, 3px");
    await expectLaidOut(host);
    await shot(host, info, `preview-diff-${theme}`);

    await page.getByTestId("next-preview").click();
    await expect(host.locator(".hg-node")).toHaveCount(8);
    await expect(card(host, "shop-resource-3")).toHaveAttribute("data-badge", "added");
    await expect(card(host, "shop-resource-3").getByTestId("impact-chip")).toHaveText(/Suppressed/);
    await expectLaidOut(host);
    await shot(host, info, `preview-compiled-${theme}`);
    await page.getByTestId("reset-preview").click();
    await expect(host.locator(".hg-node")).toHaveCount(6);
  });

test("C9 the scenes of the harness read without an issue", async ({ page }) => {
  for (const id of SCENE_IDS) await expect(page.getByTestId(`issues-${id}`)).toHaveCount(0);
});

// ---- C23, C26: children and its aliases ----

test("C26 a canvas or a card that sets a list and its alias draws neither list, the page lists the problem, and a patch mends it", async ({ page }, info) => {
  const host = scene(page, "ambiguous");
  const issues = page.getByTestId("issues-ambiguous");
  const next = page.getByTestId("next-ambiguous");
  await host.locator(".react-flow").scrollIntoViewIfNeeded();

  // The canvas sets children and nodes. It draws no card, and the page names the alias that makes the list ambiguous.
  await expect(host.locator(".hg-node")).toHaveCount(0);
  await expect(host.getByTestId("graph-empty")).toBeVisible();
  await expect(issues).toContainText("LIST_CONFLICT");
  await expect(issues).toContainText("root/nodes");
  await expect(issues).toContainText("Both 'children' and its alias 'nodes' are set. Set 'children' only.");
  await shot(host, info, "ambiguous-canvas-light");

  // The patch keeps children only, and the two cards and their edge are there.
  await next.click();
  await expect(host.locator(".hg-node")).toHaveCount(2);
  await expect(host.locator(".react-flow__edge")).toHaveCount(1);
  await expect(issues).toHaveCount(0);
  await expectLaidOut(host);

  // A card that sets children and signals keeps its place. It draws none of its rows, and the page names the card.
  await next.click();
  await expect(host.locator(".hg-node")).toHaveCount(2);
  await expect(card(host, "api").locator(".hg-row")).toHaveCount(0);
  await expect(issues).toContainText("api/signals");
  await expectLaidOut(host);
  await shot(host, info, "ambiguous-card-light");

  await next.click();
  await expect(card(host, "api").locator(".hg-row")).toHaveCount(1);
  await expect(issues).toHaveCount(0);

  // A canvas without any list draws no card, and the page says that the list is missing.
  await next.click();
  await expect(host.locator(".hg-node")).toHaveCount(0);
  await expect(host.getByTestId("graph-empty")).toBeVisible();
  await expect(issues).toContainText("MISSING_LIST");
  await expect(issues).toContainText("'children' is not set. Set 'children' to the HealthEntityNode components that it holds.");
  await expect(next).toBeDisabled();
});

/** The cards and the edges of a graph as the browser places them, from the corner of its canvas, with the text that they show. */
async function placed(host: Locator): Promise<unknown> {
  const pane = (await host.locator(".react-flow").boundingBox()) as { x: number; y: number };
  const round = (value: number): number => Math.round(value * 10) / 10;
  const cards = (await settle(host)).map((box) => [box.key, round(box.x - pane.x), round(box.y - pane.y), round(box.width), round(box.height)]);
  const edges = (await lines(host)).map((line) => [line.id, round(line.length), round(line.start.x - pane.x), round(line.start.y - pane.y), round(line.end.x - pane.x), round(line.end.y - pane.y)]);
  const text = await host.locator(".hg-node, .react-flow__edge").evaluateAll((elements) => elements.map((element) => `${element.getAttribute("aria-label")} | ${element.textContent}`));
  return { cards, edges, text };
}

test("C23 the aliases draw the same graph as children, at the start and after every patch", async ({ page, spelling }) => {
  test.skip(spelling === "aliases", "This project is the aliases. The project of children compares the two.");
  test.slow();
  const GRAPHS = ["static", "templated"] as const;
  const trace = async (): Promise<unknown[]> => {
    const steps = [await Promise.all(GRAPHS.map((id) => placed(scene(page, id))))];
    for (const patch of PATCHES) {
      for (const id of GRAPHS) {
        await page.getByTestId(`next-${id}`).click();
        await expect(scene(page, id).locator(".hg-node")).toHaveCount(patch.cards);
      }
      steps.push(await Promise.all(GRAPHS.map((id) => placed(scene(page, id)))));
    }
    return steps;
  };
  const withChildren = await trace();
  await page.goto("/?harness=health-graph&spelling=aliases");
  await expect(page.getByTestId("harness")).toHaveAttribute("data-spelling", "aliases");
  const withAliases = await trace();
  expect(withAliases).toHaveLength(PATCHES.length + 1);
  for (const [index, steps] of withAliases.entries()) expect(steps, `after patch ${index}`).toEqual(withChildren[index]);
});
