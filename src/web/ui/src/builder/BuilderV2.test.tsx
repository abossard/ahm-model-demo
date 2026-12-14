import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { questionGraph } from "../questionGraph/data";
import type { QuestionNode } from "../questionGraph/types";
import { BuilderV2 } from "./BuilderV2";
import type { BuilderState, BuilderV2Tools, Preview } from "./types";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const preview: Preview = {
  id: "v2-model", title: "Resource health", summary: "Review resources.", tradeoff: "Limited context.",
  entities: [], relationships: [], monitoringScopes: [], diff: { findings: [], verification: [] },
  plan: "# Plan", modelspec: "# Modelspec",
};
const base: BuilderState = {
  sessionId: "session", version: "v2",
  target: { name: "workload", subscriptionId: "subscription", resourceGroup: "group" },
  proposal: { seq: 1, status: "done", builder: { phase: "propose" },
    result: { kind: "builderProposals", proposals: [] } },
  planning: { sessionId: "session", graph: questionGraph, scope: { workloadClass: "", workloadClasses: [],
    architectureFlavor: "unknown", outcomeIds: [], focusIds: [], selectedTypes: [] }, scopeHash: "scope",
    answers: {}, ledgerCount: 0, resources: [], requestForAnswers: { schema_version: "1.0.0", questions: [] } },
  v2: { stage: "review", reviewFrom: "resource-model", baseline: true, needsUpdate: false, preview },
};
const created: BuilderState = {
  ...base, creation: { status: "created", proposalId: "v2-model", written: [], monitoringScopes: ["/scope"] },
};

function tools(): BuilderV2Tools {
  return {
    open: vi.fn().mockResolvedValue(created), groups: vi.fn(), resources: vi.fn(), analyze: vi.fn(),
    revise: vi.fn(), propose: vi.fn(), preview: vi.fn(), create: vi.fn(), grantMonitoring: vi.fn(),
    showModel: vi.fn(), download: vi.fn(), planning: vi.fn(), planningScope: vi.fn(), planningAnswer: vi.fn(),
    planningClear: vi.fn(), planningImport: vi.fn(), openQuestionGraph: vi.fn(), switchVersion: vi.fn(),
    startV2: vi.fn(), updateV2: vi.fn(), navigateV2: vi.fn(), previewV2: vi.fn().mockResolvedValue(preview),
    createV2: vi.fn().mockResolvedValue(created),
  };
}

describe("V2 creation recovery", () => {
  let host: HTMLDivElement, root: Root, client: BuilderV2Tools;
  beforeEach(() => {
    window.scrollTo = vi.fn();
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
    client = tools();
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
    vi.useRealTimers();
  });
  async function show(initial: BuilderState) {
    await act(async () => root.render(<BuilderV2 initial={initial} tools={client}
      onBusyChange={() => {}} onSessionChange={() => {}} />));
  }
  async function click(name: string) {
    const button = [...host.querySelectorAll("button")].find(item => item.textContent === name);
    expect(button, name).toBeDefined();
    await act(async () => button!.click());
  }

  it("polls an active creation without offering a concurrent retry", async () => {
    vi.useFakeTimers();
    await show({ ...base, creation: { status: "creating", inProgress: true, proposalId: "v2-model", written: [] } });
    expect(host.textContent).toContain("Creating the health model");
    expect(host.textContent).not.toContain("Retry Apply");
    await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
    expect(client.open).toHaveBeenCalledWith("session");
    expect(host.textContent).toContain("Health model created");
  });

  it.each(["partial", "creating"] as const)("offers a retry for an inactive %s creation", async status => {
    await show({ ...base, creation: { status, inProgress: false, proposalId: "v2-model", written: [],
      error: "The write needs attention." } });
    expect(host.textContent).toContain("The write needs attention.");
    await click("Retry Apply");
    expect(client.createV2).toHaveBeenCalledWith("session", 1, 0);
    expect(host.textContent).toContain("Health model created");
  });

  it("shows a failed Monitoring Reader grant beside its resource", async () => {
    client.grantMonitoring = vi.fn().mockResolvedValue({
      ...created,
      creation: { ...created.creation, monitoringAccess: {
        "/scope": { status: "failed", message: "Your account cannot assign this role." },
      } },
    });
    await show(created);
    await click("Grant Monitoring Reader");
    expect(host.textContent).toContain("Your account cannot assign this role.");
    expect(host.textContent).toContain("Grant Monitoring Reader");
  });

  it.each([
    ["boolean", { type: "boolean" }, true],
    ["single select", { type: "single_select", options: [{ value: "a", label: "A" }] }, "a"],
    ["resource", { type: "select_resource", resource_types: ["Microsoft.App/containerApps"] },
      "/subscriptions/s/resourceGroups/g/providers/Microsoft.App/containerApps/a"],
  ] as const)("lets a stale %s answer be explicitly confirmed without duplicate controls", async (_label, widget, value) => {
    const outcome = questionGraph.nodes.find(node => node.kind === "outcome" && node.id === "O_WEBSITE_AVAILABLE")!;
    const template = questionGraph.nodes.find((node): node is QuestionNode => node.kind === "question")!;
    const node: QuestionNode = { ...template, id: "Q_TEST", decisionKey: "test.answer", dependsOn: [],
      answerState: "unanswered", question: { ...template.question, id: "Q_TEST", question: "Does this still apply?",
        widget } };
    const resource = { id: "/subscriptions/s/resourceGroups/g/providers/Microsoft.App/containerApps/a",
      name: "app", type: "Microsoft.App/containerApps" };
    const graph = { ...questionGraph, nodes: [outcome, node], edges: [{
      id: "edge", source: outcome.id, target: node.id, relation: "details" as const,
    }] };
    const planning = { ...base.planning!, graph, resources: [resource],
      scope: { ...base.planning!.scope, workloadClass: "api", workloadClasses: ["api"],
        outcomeIds: [outcome.id], focusIds: [outcome.id], selectedTypes: [resource.type] },
      answers: { "test.answer": { state: "answered" as const, value,
        scopeHash: "old", stale: true, questionId: "Q_TEST" } } };
    await show({ ...base, planning, v2: { ...base.v2!, stage: "customize", baseline: false } });
    const cards = [...host.querySelectorAll(".v2-question")].filter(card => card.textContent?.includes("Does this still apply?"));
    expect(cards).toHaveLength(1);
    expect(cards[0]!.textContent).toContain("Previous answer");
    const control = cards[0]!.querySelector<HTMLInputElement | HTMLSelectElement>("input, select")!;
    if (control instanceof HTMLInputElement) expect(control.checked).toBe(false);
    else expect(control.value).toBe("");
    await click("Use previous answer");
    if (control instanceof HTMLInputElement) expect(control.checked).toBe(true);
    else expect(control.value).toBe(value);
    expect([...host.querySelectorAll("button")].find(button => button.textContent === "Build")?.disabled).toBe(true);
  });

  it("only lets an obsolete resource-scope question be cleared", async () => {
    const graph = { ...questionGraph, nodes: questionGraph.nodes.map(node =>
      node.id === "Q_IDLE_BEHAVIOR" ? { ...node, tags: [...node.tags, "stale-scope"] } : node) };
    const planning = { ...base.planning!, graph,
      scope: { ...base.planning!.scope, workloadClass: "api", workloadClasses: ["api"],
        outcomeIds: ["O_WEBSITE_AVAILABLE"], focusIds: ["O_WEBSITE_AVAILABLE"],
        selectedTypes: ["Microsoft.App/containerApps"] },
      answers: { "workload.idleSemantics": { state: "answered" as const, value: true,
        scopeHash: "old", stale: true, questionId: "Q_IDLE_BEHAVIOR" } } };
    await show({ ...base, planning, v2: { ...base.v2!, stage: "customize", baseline: false } });
    const card = [...host.querySelectorAll(".v2-question")].find(item =>
      item.textContent?.includes("Can this workload be healthy when no work is occurring?"))!;
    expect(card.textContent).toContain("not part of the current model");
    expect(card.querySelector("input, select, textarea")).toBeNull();
    expect(card.textContent).toContain("Clear answer");
    expect(card.textContent).not.toContain("Use previous answer");
  });

  it.each([
    ["running", "updating", "Live agent activity", "Working", "monitor_metrics_query", "CpuPercentage"],
    ["completed", "analysis", "Last agent run", "Completed", "load_skill", "healthmodel-plan"],
    ["failed", "failedRevision", "Failed agent run", "Failed", "submit_result", "built-in catalog question"],
  ] as const)("shows %s agent activity with tool names and parameters in the sidepanel", async (
    mode, field, expectedHeading, expectedBadge, toolName, expectedText,
  ) => {
    const task = {
      seq: 2,
      status: mode === "running" ? "running" as const : mode === "failed" ? "failed" as const : "done" as const,
      createdAt: "2026-12-01T20:00:00Z",
      ...(mode !== "running" ? { finishedAt: "2026-12-01T20:00:05Z" } : {}),
      builder: { phase: "analyze" as const, version: "v2" as const },
      ...(mode === "failed" ? { error: { message: "The agent got no result accepted." } } : {}),
      activity: [
        { seq: 1, ts: "2026-12-01T20:00:00Z", kind: "status" as const, summary: "Agent started", payload: {} },
        {
          seq: 2, ts: "2026-12-01T20:00:01Z", kind: "tool_call" as const,
          summary: toolName === "monitor_metrics_query" ? "Query metrics CpuPercentage" :
            toolName === "load_skill" ? "Load skill healthmodel-plan" : "Submit result",
          payload: {
            callId: "c1",
            name: toolName,
            arguments: JSON.stringify(
              toolName === "monitor_metrics_query"
                ? { resource: "ca-api", metricnames: "CpuPercentage", interval: "PT5M" }
                : toolName === "load_skill"
                  ? { skill_name: "healthmodel-plan" }
                  : { result: { kind: "builderAnalysis" } },
            ),
          },
        },
        ...(mode !== "running" ? [{
          seq: 3, ts: "2026-12-01T20:00:03Z", kind: "tool_result" as const,
          summary: mode === "failed" ? "Submit result: rejected" : "Load skill healthmodel-plan: ok",
          payload: mode === "failed"
            ? { callId: "c1", name: toolName, ok: false, problems: ["Q_ALERT_PLACEMENT: built-in catalog question"] }
            : { callId: "c1", name: toolName, ok: true, detail: "Sections returned · Plan", size: 512 },
        }] : []),
      ],
    };
    await show({
      ...base,
      v2: { ...base.v2!, stage: "workload", baseline: false },
      [field]: task,
    });
    const panel = host.querySelector<HTMLElement>(".v2-agent-panel")!;
    expect(panel).not.toBeNull();
    expect(panel.textContent).toContain(expectedHeading);
    expect(panel.textContent).toContain(expectedBadge);
    expect(panel.textContent).toContain(toolName);
    expect(panel.textContent).toContain(expectedText);
  });
});
