import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { questionGraph } from "../../questionGraph/data";
import { BuilderShell } from "../BuilderShell";
import type {
  BuilderState,
  BuilderV2Tools,
  PressingGap,
  Preview,
  SuggestedOutcome,
  SuggestedWorkload,
  V3Composition,
} from "../types";
import { BuilderV3 } from "./BuilderV3";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const RES_API = "/subscriptions/sub/resourceGroups/rg-web-stack/providers/Microsoft.App/containerApps/ca-api";
const RES_SQL = "/subscriptions/sub/resourceGroups/rg-web-stack/providers/Microsoft.Sql/servers/databases/sql-primary";
const RES_REDIS = "/subscriptions/sub/resourceGroups/rg-web-stack/providers/Microsoft.Cache/redis/redis-cache";

const dynamicWorkloads: SuggestedWorkload[] = [
  {
    id: "dyn-telemetry-mesh",
    label: "Live telemetry mesh",
    rationale: "Derived dynamically from compute and cache telemetry resources.",
    backed: true,
    matchedResourceIds: [RES_API, RES_REDIS],
    expectedResourceTypes: ["Microsoft.App/containerApps", "Microsoft.Cache/redis"],
    provenance: "inferred",
  },
  {
    id: "dyn-edge-batch",
    label: "Scheduled batch replay",
    rationale: "Optional dynamic class with no selected batch resource.",
    backed: false,
    matchedResourceIds: [],
    expectedResourceTypes: ["Microsoft.Batch/batchAccounts"],
    provenance: "uncertain",
  },
];

const dynamicOutcomes: SuggestedOutcome[] = [
  {
    id: "O_DYN_MESH_INGEST",
    label: "Process live telemetry streams",
    summary: "Streaming compute accepts and persists incoming sensor records.",
    backed: true,
    requiredResourceTypes: ["Microsoft.App/containerApps"],
    missingResourceTypes: [],
    relatedWorkloadIds: ["dyn-telemetry-mesh"],
    provenance: "inferred",
  },
  {
    id: "O_DYN_REPLAY_WINDOW",
    label: "Replay archived batches on schedule",
    summary: "Batch workers drain backlog within the configured window.",
    backed: false,
    requiredResourceTypes: ["Microsoft.Batch/batchAccounts"],
    missingResourceTypes: ["Microsoft.Batch/batchAccounts"],
    relatedWorkloadIds: ["dyn-edge-batch"],
    provenance: "needs_input",
  },
];

const gaps: PressingGap[] = [
  {
    questionId: "Q_WORKLOAD_COMPLETION",
    decisionKey: "agent.q_workload_completion",
    title: "Completion boundary",
    question: "What confirms that the selected workload completed its result?",
    rationale: "The completion point determines which end-to-end signal is useful.",
    scope: "workload",
    targetNodeId: "hm-web-resource-1",
    targetResourceIds: [RES_API],
    provenance: "needs_input",
    dependsOn: [],
    widget: {
      type: "single_select",
      options: [
        { value: "accepted", label: "Request accepted" },
        { value: "stored", label: "Durable state stored" },
        { value: "downstream", label: "Downstream finished" },
      ],
      proposed: "accepted",
    },
    score: 26,
    deferred: false,
    reopened: false,
  },
  {
    questionId: "Q_DATA_SATURATION",
    decisionKey: "node.data.saturation",
    title: "sql-primary saturation",
    question: "At what utilization percentage should sql-primary turn unhealthy?",
    rationale: "Sets the unhealthy threshold for database CPU.",
    scope: "node",
    targetNodeId: "hm-web-resource-2",
    targetResourceIds: [RES_SQL],
    provenance: "uncertain",
    dependsOn: [],
    widget: { type: "number", unit: "%", min: 50, max: 100, proposed: 90 },
    score: 22,
    deferred: false,
    reopened: false,
  },
  {
    questionId: "Q_CACHE_IMPACT",
    decisionKey: "node.cache.impact",
    title: "redis-cache impact",
    question: "If redis-cache fails, should the workload degrade instead of turning unhealthy?",
    rationale: "Fallback caches use Limited impact.",
    scope: "node",
    targetNodeId: "hm-web-resource-3",
    targetResourceIds: [RES_REDIS],
    provenance: "inferred",
    dependsOn: [],
    widget: { type: "boolean", proposed: true },
    score: 18,
    deferred: false,
    reopened: false,
  },
];

const preview: Preview = {
  id: "v2-model",
  structure: "planned",
  title: "Workload model",
  summary: "Monitor the selected Azure workload.",
  tradeoff: "Open gaps remain visible.",
  entities: [
    {
      name: "hm-web",
      displayName: "hm-web",
      x: 40,
      y: 40,
      impact: "Standard",
      kind: "root",
      provenance: "inferred",
      proposalState: "proposed",
    },
    {
      name: "hm-web-flow-1",
      displayName: "Serve incoming requests",
      x: 260,
      y: 40,
      impact: "Standard",
      kind: "flow",
      provenance: "inferred",
      proposalState: "proposed",
    },
    {
      name: "hm-web-resource-1",
      displayName: "ca-api",
      x: 520,
      y: 20,
      resourceId: RES_API,
      impact: "Standard",
      purpose: "Serves synchronous API requests.",
      kind: "resource",
      provenance: "azure_verified",
      proposalState: "confirmed",
      signals: [
        {
          name: "CpuPercentage",
          kind: "AzureResourceMetric",
          status: "verified",
          value: 24,
          threshold: 80,
          operator: "GreaterThan",
          provenance: "azure_verified",
        },
      ],
    },
    {
      name: "hm-web-resource-2",
      displayName: "sql-primary",
      x: 520,
      y: 90,
      resourceId: RES_SQL,
      impact: "Standard",
      purpose: "Persists primary workload state.",
      kind: "resource",
      provenance: "azure_verified",
      proposalState: "confirmed",
      signals: [],
    },
    {
      name: "hm-web-resource-3",
      displayName: "redis-cache",
      x: 520,
      y: 160,
      resourceId: RES_REDIS,
      impact: "Limited",
      purpose: "Caches read responses.",
      kind: "resource",
      provenance: "inferred",
      proposalState: "proposed",
      signals: [],
    },
  ],
  relationships: [
    { parent: "hm-web", child: "hm-web-flow-1", provenance: "inferred", proposalState: "proposed" },
    { parent: "hm-web-flow-1", child: "hm-web-resource-1", provenance: "azure_verified", proposalState: "confirmed" },
    { parent: "hm-web-flow-1", child: "hm-web-resource-2", provenance: "azure_verified", proposalState: "confirmed" },
    { parent: "hm-web-flow-1", child: "hm-web-resource-3", provenance: "inferred", proposalState: "proposed" },
  ],
  monitoringScopes: [RES_API],
  diff: {
    findings: [],
    verification: [{ entity: "hm-web-resource-1", signal: "CpuPercentage", status: "verified", query: "CpuPercentage", value: 24, error: null }],
  },
  plan: "# Plan",
  modelspec: "# Modelspec",
  requestForAnswers: { schema_version: "1.0.0", questions: [] },
};

function makeState(composition: V3Composition = "r4-1", overrides: Partial<BuilderState> = {}): BuilderState {
  return {
    sessionId: "v3-sess",
    version: "v3",
    target: { name: "hm-web", subscriptionId: "sub", resourceGroup: "rg-web-stack", location: "northeurope" },
    proposal: {
      seq: 2,
      status: "done",
      builder: { phase: "propose" },
      result: { kind: "builderProposals", proposals: [] },
    },
    planning: {
      sessionId: "v3-sess",
      graph: questionGraph,
      scope: {
        workloadClass: "dyn-telemetry-mesh",
        workloadClasses: ["dyn-telemetry-mesh"],
        architectureFlavor: "unknown",
        outcomeIds: ["O_DYN_MESH_INGEST"],
        focusIds: ["O_DYN_MESH_INGEST"],
        selectedTypes: ["Microsoft.App/containerApps", "Microsoft.Sql/servers/databases", "Microsoft.Cache/redis"],
      },
      scopeHash: "hash-1",
      answers: {
        "node.cache.impact": { state: "answered", value: true, questionId: "Q_CACHE_IMPACT" },
      },
      ledgerCount: 3,
      resources: [
        { id: RES_API, name: "ca-api", type: "Microsoft.App/containerApps", availabilityState: "Available" },
        { id: RES_SQL, name: "sql-primary", type: "Microsoft.Sql/servers/databases", availabilityState: "Available" },
        { id: RES_REDIS, name: "redis-cache", type: "Microsoft.Cache/redis", availabilityState: "Available" },
      ],
      requestForAnswers: { schema_version: "1.0.0", questions: [] },
    },
    v3: {
      stage: "active",
      reviewFrom: "active",
      baseline: true,
      needsUpdate: false,
      lens: "balanced",
      composition,
      preview,
      suggestedWorkloads: dynamicWorkloads,
      suggestedOutcomes: dynamicOutcomes,
      pressingGaps: gaps,
      shuffleCursor: 0,
      steering: [],
      activityEvents: [
        {
          id: "evt-3-0",
          seq: 3,
          kind: "decision",
          timestamp: "2026-12-03T00:00:00Z",
          label: "redis-cache impact: Yes",
          detail: "Yes",
          decisionId: "dec-3-0",
          decisionKey: "node.cache.impact",
          questionId: "Q_CACHE_IMPACT",
          value: true,
          state: "answered",
          editable: true,
          replaced: false,
        },
      ],
      reopenedQuestionId: null,
      questionTargets: {
        Q_WORKLOAD_COMPLETION: {
          questionId: "Q_WORKLOAD_COMPLETION",
          targetNodeId: "hm-web-resource-1",
          targetResourceIds: [RES_API],
          scope: "workload",
          ancestorNodeIds: ["hm-web-flow-1", "hm-web"],
          edgeIds: ["hm-web-flow-1->hm-web-resource-1", "hm-web->hm-web-flow-1"],
        },
        Q_DATA_SATURATION: {
          questionId: "Q_DATA_SATURATION",
          targetNodeId: "hm-web-resource-2",
          targetResourceIds: [RES_SQL],
          scope: "node",
          ancestorNodeIds: ["hm-web-flow-1", "hm-web"],
          edgeIds: ["hm-web-flow-1->hm-web-resource-2", "hm-web->hm-web-flow-1"],
        },
        Q_CACHE_IMPACT: {
          questionId: "Q_CACHE_IMPACT",
          targetNodeId: "hm-web-resource-3",
          targetResourceIds: [RES_REDIS],
          scope: "node",
          ancestorNodeIds: ["hm-web-flow-1", "hm-web"],
          edgeIds: ["hm-web-flow-1->hm-web-resource-3", "hm-web->hm-web-flow-1"],
        },
      },
      readiness: {
        score: 4,
        maxScore: 10,
        maturity: "resource_only",
        answeredCount: 1,
        openGapCount: 3,
        blockerCount: 0,
        warningCount: 0,
        applyEligible: true,
      },
      executionSteps: [
        { id: "discover", label: "Read selected Azure resources", status: "done", detail: "Loaded 3 resources." },
        { id: "derive", label: "Derive workloads and outcomes", status: "running", detail: "Inspecting signal coverage." },
      ],
    },
    ...overrides,
  };
}

function makeTools(initialState: BuilderState): BuilderV2Tools {
  const created: BuilderState = {
    ...initialState,
    creation: {
      status: "created",
      proposalId: "v2-model",
      written: ["hm-web"],
      monitoringScopes: [RES_API],
      target: initialState.target!,
    },
  };
  return {
    open: vi.fn().mockResolvedValue(initialState),
    groups: vi.fn().mockResolvedValue({ groups: [] }),
    resources: vi.fn().mockResolvedValue({ resources: [] }),
    analyze: vi.fn(),
    revise: vi.fn(),
    propose: vi.fn(),
    preview: vi.fn(),
    create: vi.fn(),
    grantMonitoring: vi.fn().mockResolvedValue(created),
    showModel: vi.fn().mockResolvedValue(undefined),
    download: vi.fn().mockResolvedValue(undefined),
    planning: vi.fn(),
    planningScope: vi.fn(),
    planningAnswer: vi.fn(),
    planningClear: vi.fn(),
    planningImport: vi.fn(),
    openQuestionGraph: vi.fn(),
    switchVersion: vi.fn().mockImplementation(async (version, sessionId) => ({ version, sessionId })),
    startV2: vi.fn().mockResolvedValue(initialState),
    startV3: vi.fn().mockResolvedValue(initialState),
    updateV2: vi.fn().mockResolvedValue(initialState),
    navigateV2: vi.fn().mockImplementation(async (_sid, stage, _from, options) => ({
      ...initialState,
      v3: {
        ...initialState.v3!,
        stage,
        ...(options?.composition ? { composition: options.composition } : {}),
        ...(options?.lens ? { lens: options.lens } : {}),
      },
    })),
    steer: vi.fn().mockImplementation(async req => ({
      ...initialState,
      planning: {
        ...initialState.planning!,
        ledgerCount: (initialState.planning?.ledgerCount ?? 0) + 1,
      },
      v3: {
        ...initialState.v3!,
        baseline: false,
        shuffleCursor: req.shuffle ? initialState.v3!.shuffleCursor + 1 : initialState.v3!.shuffleCursor,
        reopenedQuestionId: req.reopenQuestionId ?? null,
        readiness: {
          ...initialState.v3!.readiness!,
          score: req.runAgent ? 7 : initialState.v3!.readiness!.score,
          answeredCount: req.runAgent ? 2 : initialState.v3!.readiness!.answeredCount,
        },
      },
    })),
    previewV2: vi.fn().mockResolvedValue(preview),
    createV2: vi.fn().mockResolvedValue(created),
  };
}

const BIAS_PATTERN = /\b(shop|shopper|checkout|storefront|purchase|ecommerce|e-commerce|cart|retail|orders)\b/i;

describe("Builder V3 unified workspace and 6 Round 4 compositions", () => {
  let host: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
  });

  it.each(["r4-1", "r4-2", "r4-3", "r4-4", "r4-5", "r4-6"] as const)(
    "runs end-to-end editing, Update, Dice shuffle, log Edit, node-scoped steer, and Review->Apply in %s with zero vertical bias",
    async composition => {
      const initial = makeState(composition);
      const client = makeTools(initial);
      await act(async () => {
        root.render(
          <BuilderV3
            initial={initial}
            tools={client}
            onBusyChange={() => {}}
            onSessionChange={() => {}}
          />,
        );
      });

      // Zero vertical bias across all rendered V3 copy.
      expect(host.textContent).not.toMatch(BIAS_PATTERN);

      // Right-hand Chat & Steer rail is always rendered.
      expect(host.querySelector(".v3-rail")).not.toBeNull();
      expect(host.querySelector(".v3-chat")?.textContent).toContain("Chat & Steer");

      // Open gap control if composition uses anchored popovers (r4-1).
      if (composition === "r4-1") {
        const dockPill = host.querySelector<HTMLButtonElement>(".v3-dock-pill")!;
        await act(async () => dockPill.click());
        expect(host.querySelector(".v3-anchored-popover")).not.toBeNull();
      }

      // Make a dirty edit on the Completion boundary select control.
      const select = host.querySelector<HTMLSelectElement>('select[aria-label="Completion boundary"]')!;
      expect(select).not.toBeNull();
      await act(async () => {
        select.value = "stored";
        select.dispatchEvent(new Event("change", { bubbles: true }));
      });

      // Orange diff bar appears and Build model is blocked while dirty.
      expect(host.querySelector(".v3-diff-bar")).not.toBeNull();
      const buildBtn = host.querySelector<HTMLButtonElement>(".v3-btn--build")!;
      expect(buildBtn.disabled).toBe(true);

      // Switching to another composition preserves the dirty orange edit live!
      const altComp = composition === "r4-1" ? "2 · Filmstrip" : "1 · Popovers";
      const switchBtn = [...host.querySelectorAll<HTMLButtonElement>(".v3-comp-btn")]
        .find(btn => btn.textContent === altComp)!;
      await act(async () => switchBtn.click());
      expect(client.navigateV2).toHaveBeenCalledWith(
        "v3-sess",
        "active",
        undefined,
        { composition: composition === "r4-1" ? "r4-2" : "r4-1" },
      );
      expect(host.querySelector(".v3-diff-bar")?.textContent).toContain("Completion boundary");

      // Commit batch Update via unified builder_steer.
      const updateBtn = host.querySelector<HTMLButtonElement>(".v3-btn--update")!;
      expect(updateBtn.disabled).toBe(false);
      await act(async () => updateBtn.click());
      expect(client.steer).toHaveBeenCalledWith(
        expect.objectContaining({
          sessionId: "v3-sess",
          runAgent: true,
          expectedLedgerCount: 3,
          edits: [{ questionId: "Q_WORKLOAD_COMPLETION", response: { state: "answered", value: "stored" } }],
        }),
      );
      expect(host.querySelector(".v3-diff-bar")).toBeNull();

      // Dice shuffler calls builder_steer({ shuffle: true, runAgent: false }).
      const diceBtn = host.querySelector<HTMLButtonElement>('button[aria-label="Shuffle pressing gaps"]')!;
      await act(async () => diceBtn.click());
      expect(client.steer).toHaveBeenCalledWith(
        expect.objectContaining({ sessionId: "v3-sess", shuffle: true, runAgent: false }),
      );

      // Edit button on decided card in right-hand log reopens the decision.
      const editLogBtn = host.querySelector<HTMLButtonElement>('button[aria-label^="Edit redis-cache impact"]')!;
      await act(async () => editLogBtn.click());
      expect(client.steer).toHaveBeenCalledWith(
        expect.objectContaining({
          sessionId: "v3-sess",
          editDecisionId: "dec-3-0",
          reopenQuestionId: "Q_CACHE_IMPACT",
          runAgent: false,
        }),
      );

      // Click a graph node to scope Chat & Steer spatially.
      const apiNode = host.querySelector<SVGGElement>('.v3-node[aria-label^="ca-api"]')!;
      await act(async () => apiNode.dispatchEvent(new MouseEvent("click", { bubbles: true })));
      expect(host.querySelector(".v3-scope-banner")?.textContent).toContain("ca-api");
      const chatInput = host.querySelector<HTMLInputElement>('input[aria-label="Steer the health model"]')!;
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(chatInput, "Watch latency closely");
        chatInput.dispatchEvent(new Event("input", { bubbles: true }));
      });
      await act(async () => {
        host.querySelector<HTMLFormElement>(".v3-chat-form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
      });
      expect(client.steer).toHaveBeenCalledWith(
        expect.objectContaining({
          sessionId: "v3-sess",
          instruction: "Watch latency closely",
          targetNodeIds: ["hm-web-resource-1"],
          targetResourceIds: [RES_API],
          runAgent: true,
        }),
      );

      // Build model opens compact Review and Apply calls createV2 with matching ledgerCount.
      const cleanBuildBtn = host.querySelector<HTMLButtonElement>(".v3-btn--build")!;
      expect(cleanBuildBtn.disabled).toBe(false);
      await act(async () => cleanBuildBtn.click());
      expect(client.previewV2).toHaveBeenCalledWith("v3-sess", 2, 4);
      expect(host.querySelector(".v3-review-panel")?.textContent).toContain("Review before Apply");
      const applyBtn = host.querySelector<HTMLButtonElement>(".v3-btn--apply")!;
      await act(async () => applyBtn.click());
      expect(client.createV2).toHaveBeenCalledWith("v3-sess", 2, 4);
      expect(host.textContent).toContain("Health model created");
    },
  );

  it("renders on-the-fly dynamic workloads and outcomes with backed/unbacked badges and provenance", async () => {
    const initial = makeState("r4-4");
    const client = makeTools(initial);
    await act(async () => {
      root.render(
        <BuilderV3
          initial={initial}
          tools={client}
          onBusyChange={() => {}}
          onSessionChange={() => {}}
        />,
      );
    });
    expect(host.textContent).toContain("Live telemetry mesh");
    expect(host.textContent).toContain("Scheduled batch replay");
    expect(host.textContent).toContain("Process live telemetry streams");
    expect(host.textContent).toContain("Replay archived batches on schedule");
    expect(host.textContent).toContain("Backed");
    expect(host.textContent).toContain("Unbacked");
    expect(host.textContent).toContain("Needs 1");

    // Snap lens persistence in r4-4
    const snap75 = [...host.querySelectorAll<HTMLButtonElement>(".v3-lens-group button")]
      .find(btn => btn.textContent === "Graph 75%")!;
    await act(async () => snap75.click());
    expect(client.navigateV2).toHaveBeenCalledWith("v3-sess", "active", undefined, { lens: "graph75" });
    expect(host.querySelector(".v3-split-compact-bar")).not.toBeNull();
  });

  it("supports r4-6 Expand all toggle and r4-3 Spotlight Overview toggle", async () => {
    const initial6 = makeState("r4-6");
    const client6 = makeTools(initial6);
    await act(async () => {
      root.render(
        <BuilderV3
          initial={initial6}
          tools={client6}
          onBusyChange={() => {}}
          onSessionChange={() => {}}
        />,
      );
    });
    expect(host.querySelectorAll(".v3-gap-card")).toHaveLength(1);
    const expandBtn = [...host.querySelectorAll<HTMLButtonElement>("button")]
      .find(btn => btn.textContent === "Expand all")!;
    await act(async () => expandBtn.click());
    expect(host.querySelectorAll(".v3-gap-card")).toHaveLength(3);

    // Switch to r4-3 and toggle Overview
    const comp3Btn = [...host.querySelectorAll<HTMLButtonElement>(".v3-comp-btn")]
      .find(btn => btn.textContent === "3 · Spotlight")!;
    await act(async () => comp3Btn.click());
    expect(host.querySelector('.v3-node[data-spotlight="dim"]')).not.toBeNull();
    const overviewBtn = [...host.querySelectorAll<HTMLButtonElement>("button")]
      .find(btn => btn.textContent === "Overview")!;
    await act(async () => overviewBtn.click());
    expect(host.querySelector('.v3-node[data-spotlight="dim"]')).toBeNull();
  });

  it("shows live executionSteps trace while analyzing and keeps right-rail Chat & Steer active", async () => {
    const updatingState = makeState("r4-1", {
      updating: { seq: 3, status: "running", builder: { phase: "analyze" } },
    });
    const client = makeTools(updatingState);
    await act(async () => {
      root.render(
        <BuilderV3
          initial={updatingState}
          tools={client}
          onBusyChange={() => {}}
          onSessionChange={() => {}}
        />,
      );
    });
    expect(host.querySelector(".v3-exec-overlay")?.textContent).toContain("Derive workloads and outcomes");
    const quickChip = [...host.querySelectorAll<HTMLButtonElement>(".v3-steer-chips button")]
      .find(btn => btn.textContent === "Prioritize uptime")!;
    expect(quickChip.disabled).toBe(false);
    await act(async () => quickChip.click());
    expect(host.querySelector(".v3-queued-note")?.textContent).toContain("Prioritize service availability");
  });

  it("switches cleanly across V1, V2, and V3 tabs in BuilderShell", async () => {
    const initial: BuilderState = { sessionId: null };
    const client = makeTools(makeState("r4-1"));
    await act(async () => {
      root.render(<BuilderShell initial={initial} tools={client} />);
    });
    const tabs = [...host.querySelectorAll<HTMLButtonElement>('[role="tab"]')];
    expect(tabs.map(tab => tab.textContent)).toEqual(["V1", "V2", "V3"]);
    await act(async () => tabs[2]!.click());
    expect(client.switchVersion).toHaveBeenCalledWith("v3", null);
    expect(host.querySelector("#builder-panel-v3")?.hasAttribute("hidden")).toBe(false);
    expect(host.querySelector("#builder-panel-v3")?.textContent).toContain("Start with Azure resources");
  });

  it("supports Decide later, per-item Discard, evidence inspection, and r4-4 keyboard split resize", async () => {
    const initial = makeState("r4-4");
    const client = makeTools(initial);
    await act(async () => {
      root.render(
        <BuilderV3
          initial={initial}
          tools={client}
          onBusyChange={() => {}}
          onSessionChange={() => {}}
        />,
      );
    });

    // Keyboard resize on the horizontal split divider
    const separator = host.querySelector<HTMLDivElement>('[role="separator"]')!;
    expect(separator.getAttribute("aria-valuenow")).toBe("50");
    await act(async () => {
      separator.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
    });
    expect(separator.getAttribute("aria-valuenow")).toBe("54");

    // Stage an edit and discard that single item from the orange diff strip
    const select = host.querySelector<HTMLSelectElement>('select[aria-label="Completion boundary"]')!;
    await act(async () => {
      select.value = "downstream";
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(host.querySelector(".v3-diff-bar")).not.toBeNull();
    const discardOne = host.querySelector<HTMLButtonElement>('button[aria-label="Discard Completion boundary"]')!;
    await act(async () => discardOne.click());
    expect(host.querySelector(".v3-diff-bar")).toBeNull();

    // Decide later calls builder_steer with deferred edit and runAgent: false
    const deferBtn = [...host.querySelectorAll<HTMLButtonElement>("button")]
      .find(btn => btn.textContent === "Decide later")!;
    await act(async () => deferBtn.click());
    expect(client.steer).toHaveBeenCalledWith(
      expect.objectContaining({
        sessionId: "v3-sess",
        edits: [{ questionId: "Q_WORKLOAD_COMPLETION", response: { state: "deferred" } }],
        runAgent: false,
      }),
    );

    // Click node and open Claim-to-Evidence provenance drawer
    const apiNode = host.querySelector<SVGGElement>('.v3-node[aria-label^="ca-api"]')!;
    await act(async () => apiNode.dispatchEvent(new MouseEvent("click", { bubbles: true })));
    const evidenceBtn = [...host.querySelectorAll<HTMLButtonElement>("button")]
      .find(btn => btn.textContent === "Inspect evidence")!;
    await act(async () => evidenceBtn.click());
    const drawer = host.querySelector(".v3-evidence-drawer")!;
    expect(drawer.textContent).toContain("Azure-verified");
    expect(drawer.textContent).toContain("CpuPercentage");
    expect(drawer.textContent).toContain(RES_API);
  });
});
