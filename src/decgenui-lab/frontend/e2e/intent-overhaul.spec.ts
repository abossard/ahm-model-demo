import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { expect, test } from "@playwright/test";
import type { Page, Route, TestInfo } from "@playwright/test";
import type { A2uiComponent, AgentMessageEnvelope, BuilderSessionSnapshot, ChatEntry, HealthDiff, Milestone, SurfaceDataModel, TurnRequest } from "../src/a2ui/contracts";
import { chatEntry, model, SESSION, SURFACE_ID, validSnapshot } from "../src/a2ui/testFixtures";

async function screenshot(page: Page, info: TestInfo, name: string, fullPage = false) {
  const directory = process.env.LAB_SCREENSHOT_DIR;
  await page.screenshot({ path: directory ? resolve(directory, `${name}.png`) : info.outputPath(`${name}.png`), fullPage, animations: "disabled" });
}

const shared = (name: string): object => JSON.parse(readFileSync(new URL(`../../shared/a2ui/${name}`, import.meta.url), "utf8"));
const frame = (event: string, data: unknown) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
const update = (components: A2uiComponent[]): AgentMessageEnvelope => ({
  version: "1.0", updateComponents: { surfaceId: SURFACE_ID, components },
});

const stages = [
  ["intent", "Intent & questions"],
  ["analysis", "Deep analysis"],
  ["plan", "Build plan"],
  ["review", "Review"],
] as const;
type Stage = typeof stages[number][0];

const goal = "Customers must be able to submit orders.";
const assumption = "Traffic is highest during business hours.";
const scenario = "HTTP 5xx responses prevent customers from submitting orders.";
const workloadCandidates = [{ label: "Interactive website", value: "web" }, { label: "API", value: "api" }];
const questions = [
  {
    id: "workload-class", topic: "Workload class", prompt: "What kind of workload is this?",
    options: workloadCandidates.map(({ value }) => value), allowFreeform: true, status: "open",
  },
  { id: "goal", topic: "Customer goal", prompt: "What must customers be able to do?", options: [], allowFreeform: true, status: "open" },
  {
    id: "traffic", topic: "Traffic", prompt: "When is traffic highest?",
    options: [assumption], allowFreeform: true, defaultOption: assumption, status: "open",
  },
] satisfies NonNullable<SurfaceDataModel["questionList"]>;
const resolvedQuestions = [
  { ...questions[0], status: "answered", selectedOptions: ["web"] },
  { ...questions[1], status: "answered", freeformText: goal },
  { ...questions[2], status: "skipped" },
] satisfies NonNullable<SurfaceDataModel["questionList"]>;
const intentHypotheses = [
  { id: "orders", kind: "goal", title: "Accept online orders", status: "proposed" },
] satisfies NonNullable<SurfaceDataModel["intentHypotheses"]>;
const planDiagram = [
  "```mermaid",
  "flowchart TB",
  '    M["demo-model<br/>Health model"]:::model',
  '    F0["Place an order<br/>Customers submit orders."]:::flow',
  "    M --> F0",
  '    C0_0["Web front end<br/>System component"]:::component',
  "    F0 --> C0_0",
  '    R0["web-app (Microsoft.Web/sites)<br/>Azure resource"]:::resource',
  "    C0_0 --> R0",
  "    classDef model fill:#0f172a,stroke:#38bdf8,color:#f8fafc,stroke-width:2px",
  "    classDef flow fill:#052e16,stroke:#4ade80,color:#dcfce7,stroke-width:2px",
  "    classDef component fill:#172554,stroke:#60a5fa,color:#dbeafe",
  "    classDef resource fill:#1f2937,stroke:#94a3b8,color:#f8fafc",
  "```",
].join("\n");
const planMarkdown = `# Build plan\n\n## User flows\n\n| Flow | Health objective |\n|---|---|\n| Place an order | 99.9% |\n\n## System diagram\n\n${planDiagram}\n\n## Failure scenarios\n\n${scenario}\n\n## Assumptions\n\n${assumption}`;
const modelSpecMarkdown = `# Health model specification\n\n## High-level health model diagram\n\n${planDiagram}\n\n## Failure scenarios\n\n${scenario}\n\n## Recorded assumptions\n\n${assumption}`;

const webId = "demo-model-component-1-1";
const flowId = "demo-model-flow-1";
const web = { id: "web", component: "HealthEntityNode", entityId: webId, label: "Web front end" } as const;
const signal = {
  id: "http-errors", component: "HealthSignalRow", label: "HTTP 5xx responses",
  signalKind: "AzureResourceMetric", verification: "not_run",
} as const;
const markedWeb: A2uiComponent = { ...web, badge: "added", signals: [signal.id] };
const measuredWeb: A2uiComponent = { ...web, badge: "changed", state: "Degraded", signals: [signal.id] };
const reading = { ...signal, state: "Degraded", verification: "verified", value: 17, unit: "count" } as const;
const intentDiff: HealthDiff = {
  kind: "diff", summary: "Initial model", changes: [], verification: [], findings: [],
};
const analysisDiff: HealthDiff = {
  ...intentDiff, summary: "One entity changed",
  changes: [{ id: "web-change", op: "change", kind: "entity", name: webId, reason: scenario }],
  verification: [{ entity: webId, signal: signal.label, query: "Http5xx", status: "verified", value: 17 }],
};

const stageButton = (label: string, stage: Stage): A2uiComponent[] => [
  { id: "advance", component: "Button", child: "advance-label", action: { event: { name: "select_stage", context: { id: stage } } } },
  { id: "advance-label", component: "Text", text: label },
];
const workplace = ["strip", "graph", "ledger"];
const intentForm: A2uiComponent[] = [
  { id: "question-form", component: "Column", children: ["workload-choice", "workload-note", "goal-note", "skip"] },
  { id: "workload-choice", component: "ChoicePicker", label: "Workload class", variant: "mutuallyExclusive", options: workloadCandidates, value: { "@path": "/draft/workloadClass" } },
  { id: "workload-note", component: "TextField", label: "Other workload class", value: { "@path": "/draft/workloadNote" } },
  { id: "goal-note", component: "TextField", label: "Customer goal", value: { "@path": "/draft/goal" } },
  {
    id: "skip", component: "Button", child: "skip-label", action: {
      event: {
        name: "answer_question",
        context: { workloadClass: { "@path": "/draft/workloadClass" }, goal: { "@path": "/draft/goal" }, questionId: "traffic", status: "skipped" },
      },
    },
  },
  { id: "skip-label", component: "Text", text: "Use assumption" },
];
const intentComponents: A2uiComponent[] = [
  { id: "root", component: "Column", children: ["strip", "question-form", "graph", "ledger", "advance"] },
  { id: "strip", component: "HealthMilestoneStrip", milestones: { "@path": "/milestones" } },
  ...intentForm,
  { id: "graph", component: "HealthGraphCanvas", nodes: ["model-node", "flow", web.id], edges: ["model-flow", "flow-web"] },
  { id: "model-node", component: "HealthEntityNode", entityId: "demo-model", label: "Demo model" },
  { id: "flow", component: "HealthEntityNode", entityId: flowId, label: "Place an order" },
  { ...web, state: "Unknown" },
  { id: "model-flow", component: "HealthRelationshipEdge", source: "demo-model", target: flowId },
  { id: "flow-web", component: "HealthRelationshipEdge", source: flowId, target: webId },
  { id: "ledger", component: "HealthDiffLedger", diff: { "@path": "/diff" }, model: { "@path": "/model" } },
  ...stageButton("Start deep analysis", "analysis"),
];

async function mockCatalog(page: Page) {
  await page.route("**/api/a2ui-builder/catalog", route => json(route, shared("health-builder-catalog.json")));
  await page.route("**/api/a2ui-builder/workloads", route => json(route, shared("starter-workloads.json")));
}

async function mockIntentBuilder(page: Page) {
  await mockCatalog(page);
  const initial = validSnapshot({ revision: 0, components: [{ id: "root", component: "Column", children: [] }] });
  const chat: ChatEntry[] = [];
  const seen: TurnRequest[] = [];
  let components: A2uiComponent[] = [];
  const turns: { stage: Stage; reply: string; patch: A2uiComponent[]; removed?: string[] }[] = [
    { stage: "intent", reply: "Check the suggested goal.", patch: intentComponents },
    { stage: "intent", reply: "I recorded the answers and the assumption.", patch: [markedWeb, signal] },
    {
      stage: "analysis", reply: "I verified HTTP 5xx responses.",
      patch: [
        { id: "root", component: "Column", children: [...workplace, "advance"] },
        measuredWeb, reading, ...stageButton("Create build plan", "plan"),
      ],
      removed: intentForm.map(component => component.id),
    },
    { stage: "plan", reply: "The plan and specification are ready.", patch: stageButton("Review model", "review") },
    {
      stage: "review", reply: "Review the proposed changes.",
      patch: [
        { id: "root", component: "Column", children: ["strip", "review-tabs"] },
        {
          id: "review-tabs", component: "Tabs", tabs: [
            { title: "Model", child: "graph" },
            { title: "Changes", child: "ledger" },
            { title: "Documents", child: "docs-card" },
          ],
        },
        { id: "docs-card", component: "Card", child: "docs-text" },
        { id: "docs-text", component: "Text", text: { "@path": "/planDocuments/planMarkdown" } },
      ],
      removed: ["advance", "advance-label"],
    },
  ];
  await page.route("**/api/a2ui-builder/sessions", route => json(route, {
    sessionId: SESSION, revision: 0, etag: initial.etag, surfaceId: SURFACE_ID, catalogId: initial.surface.catalogId, snapshot: initial,
  }, 201));
  await page.route(`**/api/a2ui-builder/sessions/${SESSION}/turns/stream`, async route => {
    const request = route.request().postDataJSON() as TurnRequest;
    const turn = turns[seen.length];
    seen.push(request);
    if (!turn) return json(route, { title: "Unexpected builder turn" }, 400);
    const revision = seen.length;
    const messages = [update(turn.patch)];
    const changedIds = new Set([...turn.patch.map(component => component.id), ...(turn.removed ?? [])]);
    components = [...components.filter(component => !changedIds.has(component.id)), ...turn.patch];
    const { stage, reply } = turn;
    chat.push(chatEntry("user", "Continue.", request.turnId, revision), chatEntry("assistant", reply, request.turnId, revision));
    const base = validSnapshot({ revision, chat });
    const active = stages.findIndex(([id]) => id === stage);
    const milestones = stages.map<Milestone>(([id, label], i) => ({ id, label, status: i === active ? "active" : i < active ? "done" : "pending" }));
    const questionList = revision === 1 ? questions : resolvedQuestions;
    const documents = revision >= 4 ? { planDocuments: { planMarkdown, modelSpecMarkdown, generatedAtUtc: base.updatedAtUtc } } : {};
    const diff = revision >= 3 ? analysisDiff : intentDiff;
    const readiness = { ...base.compiledPreview.readiness, answeredCount: revision === 1 ? 0 : 2, openGapCount: revision === 1 ? 3 : 0 };
    const compiledPreview = { ...base.compiledPreview, model, diff, milestones, readiness, ...documents };
    const roots = { stage, milestones, questionList, intentHypotheses, diff, readiness, ...documents };
    const surface = {
      ...base.surface,
      components,
      messages,
      dataModel: { ...base.surface.dataModel, ...roots, draft: { workloadClass: [], workloadNote: "", goal: "" } },
    };
    const snapshot: BuilderSessionSnapshot = {
      ...base, surface, compiledPreview,
      state: { ...base.state, stage, surface, compiledPreview, questionList, intentHypotheses, workloadConfirmed: revision >= 2 },
    };
    const body = frame("progress", { stage, message: reply, round: 1 })
      + messages.map((message, index) => frame("a2ui_message", { index, total: messages.length, message })).join("")
      + frame("assistant_reply", { text: reply })
      + frame("committed", {
        status: "ok", sessionId: SESSION, turnId: request.turnId, baseRevision: request.expectedRevision, revision,
        etag: snapshot.etag, summary: reply, assistantReply: reply, messages, repairAttempts: 0, snapshot,
      });
    await route.fulfill({ status: 200, contentType: "text/event-stream", body });
  });
  return seen;
}

test("the builder records intent, verifies signals, and shows a plan for review", async ({ page }, info) => {
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  const turns = await mockIntentBuilder(page);

  // Playwright fulfills the body at once. Hold the final frame so the test can see the live update before commit.
  await page.addInitScript(() => {
    const fetchResponse = window.fetch.bind(window);
    window.fetch = async (input, init) => {
      const response = await fetchResponse(input, init);
      if (!String(input).endsWith("/turns/stream") || typeof init?.body !== "string" || !response.ok
        || JSON.parse(init.body).expectedRevision !== 1) return response;
      const body = await response.text();
      const end = body.indexOf("\nevent: committed\n") + 1;
      if (!end) return new Response(body, response);
      return new Response(new ReadableStream<Uint8Array>({
        start(controller) {
          const encoder = new TextEncoder();
          controller.enqueue(encoder.encode(body.slice(0, end)));
          window.addEventListener("commit-intent-turn", () => {
            controller.enqueue(encoder.encode(body.slice(end)));
            controller.close();
          }, { once: true });
        },
      }), response);
    };
  });

  await page.goto("/");
  await page.getByRole("button", { name: "4. A2UI Model Builder" }).click();
  const builder = page.getByTestId("a2ui-builder");
  await builder.getByRole("button", { name: "Start" }).click();
  const revision = builder.getByTestId("a2ui-revision");
  const strip = builder.getByRole("navigation", { name: "Health model progress" });
  const milestone = (label: string) => strip.getByRole("button", { name: new RegExp(`^${label}\\b`) });
  await expect(milestone("Intent & questions")).toHaveAttribute("aria-current", "step");
  await expect(revision).toHaveText("rev 1");
  await expect(strip.getByRole("button")).toHaveCount(4);
  for (const [, label] of stages) await expect(milestone(label)).toBeVisible();

  const list = builder.getByTestId("a2ui-question-list");
  const statusOf = (prompt: string, status: string) => list.getByRole("listitem").filter({ hasText: prompt })
    .getByText(new RegExp(`^${status}$`, "i"));
  await expect(list).toBeVisible();
  for (const { prompt } of questions) await expect(statusOf(prompt, "open")).toBeVisible();
  await expect(builder.getByTestId("a2ui-intent-hypotheses").getByText("Accept online orders", { exact: true })).toBeVisible();
  const graph = builder.getByRole("group", { name: "Health model graph" });
  const webCard = graph.locator(`[data-entity="${webId}"]`);
  const sibling = graph.locator(`[data-entity="${flowId}"]`);
  await expect(graph).toBeVisible();
  await expect(graph.locator("[data-entity]")).toHaveCount(3);
  await expect(webCard).toHaveAttribute("data-state", "Unknown");
  await expect(sibling).toBeVisible();
  await expect(webCard.getByRole("listitem")).toHaveCount(0);
  await expect(builder.getByLabel("API", { exact: true })).toBeVisible();
  await expect(builder.getByRole("textbox", { name: "Other workload class" })).toBeEditable();
  await screenshot(page, info, "13-builder-intent-stage", true);
  await builder.getByLabel("Interactive website", { exact: true }).check();
  await builder.getByRole("textbox", { name: "Customer goal" }).fill(goal);
  await builder.getByRole("button", { name: "Use assumption" }).click();

  const signalRow = webCard.getByRole("listitem").filter({ hasText: "HTTP 5xx responses" });
  try {
    await expect(signalRow).toHaveAttribute("data-verification", "not_run");
    await expect(webCard.getByTestId("change-badge")).toHaveText("added");
    await expect(sibling).toBeVisible();
    await expect(graph.locator("[data-entity]")).toHaveCount(3);
    await expect(revision).toHaveText("rev 1");
    expect(turns[1]).toMatchObject({ expectedRevision: 1, message: { action: {
      name: "answer_question", context: { workloadClass: ["web"], goal, questionId: "traffic", status: "skipped" },
    } } });
  } finally {
    await page.evaluate(() => window.dispatchEvent(new Event("commit-intent-turn")));
  }
  await expect(revision).toHaveText("rev 2");
  await expect(milestone("Intent & questions")).toHaveAttribute("aria-current", "step");
  for (const { prompt, status } of resolvedQuestions) await expect(statusOf(prompt, status)).toBeVisible();

  await builder.getByRole("button", { name: "Start deep analysis" }).click();
  await expect(milestone("Deep analysis")).toHaveAttribute("aria-current", "step");
  await expect(builder.locator("summary").filter({ hasText: /^Intent & questions · 3 resolved$/ })).toBeVisible();
  await expect(list).toBeHidden();
  await expect(signalRow).toHaveAttribute("data-verification", "verified");
  await expect(signalRow).toContainText("17 count");
  await expect(webCard.getByTestId("change-badge")).toHaveText("changed");
  await expect(sibling).toBeVisible();

  await builder.getByRole("button", { name: "Create build plan" }).click();
  await expect(milestone("Build plan")).toHaveAttribute("aria-current", "step");
  await builder.getByRole("button", { name: "Review model" }).click();
  await expect(milestone("Review")).toHaveAttribute("aria-current", "step");
  await expect(builder.getByRole("tab", { name: "Model", exact: true })).toBeVisible();
  await expect(builder.getByRole("tab", { name: "Changes", exact: true })).toBeVisible();
  await expect(builder.getByRole("tab", { name: "Documents", exact: true })).toHaveCount(0);
  for (const [index, [id]] of stages.slice(1).entries()) {
    const expectedRevision = index + 2;
    expect(turns[expectedRevision]).toMatchObject({ expectedRevision, message: { action: { name: "select_stage", context: { id } } } });
  }

  for (const [name, id] of [["Plan (plan.md)", "a2ui-plan-md"], ["Spec (modelspec.md)", "a2ui-modelspec-md"]]) {
    const tab = builder.getByRole("tab", { name, exact: true });
    await tab.click();
    await expect(tab).toHaveAttribute("aria-selected", "true");
    const document = builder.getByTestId(id);
    await expect(document).toBeVisible();
    await expect(document).toContainText(scenario);
    await expect(document).toContainText(assumption);
    await expect(document.getByRole("heading", { level: 1 })).toBeVisible();
    const mermaidFigure = document.getByTestId("a2ui-mermaid-diagram");
    await expect(mermaidFigure).toHaveAttribute("data-mermaid-status", "ready", { timeout: 15_000 });
    const mermaidSvg = mermaidFigure.locator("svg");
    await expect(mermaidSvg).toBeVisible();
    const box = await mermaidSvg.boundingBox();
    expect(box?.width ?? 0).toBeGreaterThan(80);
    expect(box?.height ?? 0).toBeGreaterThan(80);
    if (id === "a2ui-plan-md") {
      await expect(document.locator("table")).toContainText("Place an order");
      await screenshot(page, info, "14-builder-plan-review", true);
    } else {
      await screenshot(page, info, "17-builder-spec-review", true);
    }
    const editable = 'textarea:not([readonly]), input:not([readonly]), [contenteditable]:not([contenteditable="false"])';
    await expect(document.and(page.locator(editable)).or(document.locator(editable))).toHaveCount(0);
    await expect(signalRow).toBeVisible();
  }
  await builder.getByRole("tab", { name: "Changes", exact: true }).click();
  await expect(builder.getByRole("region", { name: "Proposed changes" })).toContainText(scenario);

  // Raw toggle shows Markdown source, and Rendered restores the Mermaid diagram.
  const docsRegion = builder.getByRole("region", { name: "Plan documents" });
  await docsRegion.getByRole("button", { name: "Raw", exact: true }).click();
  await expect(builder.getByTestId("a2ui-modelspec-md").locator("pre")).toContainText("flowchart TB");
  await docsRegion.getByRole("button", { name: "Rendered", exact: true }).click();
  await expect(builder.getByTestId("a2ui-modelspec-md").getByTestId("a2ui-mermaid-diagram")).toHaveAttribute("data-mermaid-status", "ready", { timeout: 15_000 });
  expect(errors).toEqual([]);
});

test("the person selects candidate hypotheses, answers the question list, and sends one Update", async ({ page }, info) => {
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  await mockCatalog(page);

  const initial = validSnapshot({ revision: 0, components: [{ id: "root", component: "Column", children: [] }] });
  const twoHypotheses = [
    { id: "orders", kind: "goal", title: "Accept online orders", rationale: "Primary storefront traffic.", status: "proposed" },
    { id: "batch", kind: "scope", title: "Exclude nightly export", rationale: "No active batch queue.", status: "proposed" },
  ] satisfies NonNullable<SurfaceDataModel["intentHypotheses"]>;
  const compactComponents: A2uiComponent[] = [
    { id: "root", component: "Column", children: ["strip", "graph", "ledger"] },
    { id: "strip", component: "HealthMilestoneStrip", milestones: { "@path": "/milestones" } },
    { id: "graph", component: "HealthGraphCanvas", nodes: ["model-node", "flow", web.id], edges: ["model-flow", "flow-web"] },
    { id: "model-node", component: "HealthEntityNode", entityId: "demo-model", label: "Demo model" },
    { id: "flow", component: "HealthEntityNode", entityId: flowId, label: "Place an order" },
    { ...web, state: "Unknown" },
    { id: "model-flow", component: "HealthRelationshipEdge", source: "demo-model", target: flowId },
    { id: "flow-web", component: "HealthRelationshipEdge", source: flowId, target: webId },
    { id: "ledger", component: "HealthDiffLedger", diff: { "@path": "/diff" }, model: { "@path": "/model" } },
  ];

  const seen: TurnRequest[] = [];
  await page.route("**/api/a2ui-builder/sessions", route => json(route, {
    sessionId: SESSION, revision: 0, etag: initial.etag, surfaceId: SURFACE_ID, catalogId: initial.surface.catalogId, snapshot: initial,
  }, 201));
  await page.route(`**/api/a2ui-builder/sessions/${SESSION}/turns/stream`, async route => {
    const request = route.request().postDataJSON() as TurnRequest;
    seen.push(request);
    const revision = seen.length;
    const isUpdate = revision === 2;
    const nextHypotheses = isUpdate
      ? [
        { ...twoHypotheses[0], status: "accepted" as const },
        { ...twoHypotheses[1], status: "rejected" as const },
      ]
      : twoHypotheses;
    const nextQuestions = isUpdate ? resolvedQuestions : questions;
    const reply = isUpdate ? "Recorded your hypothesis and question updates." : "Select hypotheses or answer questions above.";
    const messages = [update(compactComponents)];
    const base = validSnapshot({ revision, chat: [chatEntry("assistant", reply, request.turnId, revision)] });
    const milestones = stages.map<Milestone>(([id, label], i) => ({ id, label, status: i === 0 ? "active" : "pending" }));
    const compiledPreview = { ...base.compiledPreview, model, diff: intentDiff, milestones };
    const surface = {
      ...base.surface,
      components: compactComponents,
      messages,
      dataModel: { ...base.surface.dataModel, stage: "intent" as const, milestones, intentHypotheses: nextHypotheses, questionList: nextQuestions },
    };
    const snapshot: BuilderSessionSnapshot = {
      ...base, surface, compiledPreview,
      state: { ...base.state, stage: "intent", surface, compiledPreview, intentHypotheses: nextHypotheses, questionList: nextQuestions },
    };
    const body = frame("progress", { stage: "intent", message: reply, round: 1 })
      + frame("a2ui_message", { index: 0, total: 1, message: messages[0] })
      + frame("assistant_reply", { text: reply })
      + frame("committed", {
        status: "ok", sessionId: SESSION, turnId: request.turnId, baseRevision: request.expectedRevision, revision,
        etag: snapshot.etag, summary: reply, assistantReply: reply, messages, repairAttempts: 0, snapshot,
      });
    await route.fulfill({ status: 200, contentType: "text/event-stream", body });
  });

  await page.goto("/");
  await page.getByRole("button", { name: "4. A2UI Model Builder" }).click();
  const builder = page.getByTestId("a2ui-builder");
  await builder.getByRole("button", { name: "Start" }).click();

  const updateButton = builder.getByTestId("a2ui-intent-update");
  await expect(updateButton).toBeDisabled();

  const hypothesesSection = builder.getByTestId("a2ui-intent-hypotheses");
  await hypothesesSection.getByRole("button", { name: /^Accept online orders\b/ }).click();
  await hypothesesSection.getByRole("button", { name: "Reject hypothesis: Exclude nightly export" }).click();

  const questionSection = builder.getByTestId("a2ui-question-list");
  await questionSection.getByRole("group", { name: /What kind of workload is this/ }).getByRole("button", { name: "web", exact: true }).click();
  await questionSection.getByRole("textbox", { name: /What must customers be able to do/ }).fill(goal);
  await questionSection.getByRole("listitem").filter({ hasText: "When is traffic highest?" })
    .getByRole("button", { name: "Skip (assumption)" }).click();

  await expect(builder.getByTestId("a2ui-intent-actions")).toContainText("5 pending changes");
  await expect(updateButton).toBeEnabled();
  await screenshot(page, info, "15-intent-summary-pending", true);

  await updateButton.click();
  await expect(builder.getByTestId("a2ui-revision")).toHaveText("rev 2");
  await expect(updateButton).toBeDisabled();
  await screenshot(page, info, "16-intent-summary-committed", true);

  expect(seen[1]).toMatchObject({
    expectedRevision: 1,
    message: {
      action: {
        name: "update_intent_planning",
        sourceComponentId: "intent-summary",
        context: {
          hypotheses: [
            { hypothesisId: "orders", status: "accepted" },
            { hypothesisId: "batch", status: "rejected" },
          ],
          questions: [
            { questionId: "workload-class", status: "answered", selectedOptions: ["web"] },
            { questionId: "goal", status: "answered", freeformText: goal },
            { questionId: "traffic", status: "skipped" },
          ],
        },
      },
    },
  });
  expect(errors).toEqual([]);
});

test("the builder restores a legacy model preview", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  await mockCatalog(page);
  await page.route(`**/api/a2ui-builder/sessions/${SESSION}`, route => json(route, validSnapshot()));

  await page.goto(`/#a2ui-builder=${SESSION}`);
  const builder = page.getByTestId("a2ui-builder");
  await expect(builder.getByTestId("a2ui-revision")).toHaveText("rev 1");
  await expect(builder.getByRole("navigation", { name: "Health model progress" }).getByRole("button", { name: /^Model\b/ }))
    .toHaveAttribute("aria-current", "step");
  const preview = builder.getByRole("region", { name: "Health model preview" });
  const graph = preview.getByRole("group", { name: "Health model graph" });
  await expect(graph.locator("[data-entity]")).toHaveCount(4);
  await expect(graph.getByRole("button", { name: "Web front end", exact: true })).toBeVisible();
  expect(errors).toEqual([]);
});
