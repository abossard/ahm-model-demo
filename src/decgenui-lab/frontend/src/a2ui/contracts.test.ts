import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  agentMessageSchema,
  builderSessionSnapshotSchema,
  catalogDocumentSchema,
  COMPONENT_NAMES,
  componentSchema,
  FUNCTION_NAMES,
  HEALTH_CATALOG_ID,
  ICON_NAMES,
  problemDetailsSchema,
  progressDataSchema,
  starterWorkloadCatalogSchema,
  transcriptRecordSchema,
  turnResponseSchema,
} from "./contracts";
import { applyAgentMessages } from "./surfaceEngine";
import { makeSnapshot, serverRoots, validSnapshot } from "./testFixtures";

const shared = (name: string): unknown => JSON.parse(readFileSync(new URL(`../../../shared/a2ui/${name}`, import.meta.url), "utf8"));

const SURFACE = "health-builder";
// The revision-0 surface of core/A2ui/A2uiBuilderInitialSurface.cs.
const initialMessages = [
  { version: "1.0", createSurface: { surfaceId: SURFACE, catalogId: HEALTH_CATALOG_ID, dataModel: { draft: {}, ui: {} } } },
  {
    version: "1.0",
    updateComponents: {
      surfaceId: SURFACE,
      components: [
        { id: "root", component: "Column", children: ["strip", "readiness", "hero", "resources-card"] },
        { id: "strip", component: "HealthMilestoneStrip", milestones: { "@path": "/milestones" }, selectAction: { event: { name: "select_stage", context: {} } } },
        { id: "readiness", component: "HealthReadinessBar", readiness: { "@path": "/readiness" } },
        { id: "hero", component: "Card", child: "hero-body" },
        { id: "hero-body", component: "Column", children: ["hero-title", "hero-text", "hero-go"] },
        { id: "hero-title", component: "Text", text: "Build a health model for this workload", variant: "body" },
        { id: "hero-text", component: "Text", text: "I read the Azure resources in scope.", variant: "caption" },
        { id: "hero-go", component: "Button", child: "hero-go-label", variant: "primary", action: { event: { name: "analyze_workload", userMessage: "Analyze this workload and propose a health model.", context: {} } } },
        { id: "hero-go-label", component: "Text", text: "Analyze workload" },
        { id: "resources-card", component: "Card", child: "resources-body" },
        { id: "resources-body", component: "Column", children: ["resources-title", "resources-list"] },
        { id: "resources-title", component: "Text", text: "Azure resources in scope", variant: "body" },
        { id: "resources-list", component: "List", direction: "vertical", children: { componentId: "resource-row", path: "/resources" } },
        { id: "resource-row", component: "Row", children: ["resource-name", "resource-type"] },
        { id: "resource-name", component: "Text", text: { "@path": "name" } },
        { id: "resource-type", component: "Text", text: { "@path": "type" }, variant: "caption" },
      ],
    },
  },
];

describe("frozen contracts", () => {
  it("accepts the starter workloads of the shared data", () => {
    const parsed = starterWorkloadCatalogSchema.safeParse(shared("starter-workloads.json"));
    expect(parsed.success, JSON.stringify(parsed.error?.issues.slice(0, 3))).toBe(true);
  });

  it("accepts the health catalog of the shared data", () => {
    const parsed = catalogDocumentSchema.safeParse(shared("health-builder-catalog.json"));
    expect(parsed.success, JSON.stringify(parsed.error?.issues.slice(0, 3))).toBe(true);
  });

  it("names the same components, functions and icons as the shared catalog", () => {
    const catalog = shared("health-builder-catalog.json") as {
      components: Record<string, { properties?: { name?: { oneOf?: { enum?: string[] }[] } } }>;
      functions: Record<string, unknown>;
    };
    expect(Object.keys(catalog.components).sort()).toEqual([...COMPONENT_NAMES].sort());
    expect(Object.keys(catalog.functions).sort()).toEqual([...FUNCTION_NAMES].sort());
    expect([...ICON_NAMES].sort()).toEqual([...catalog.components.Icon.properties!.name!.oneOf![0].enum!].sort());
  });

  it("accepts the revision-0 surface and builds it", () => {
    for (const message of initialMessages) expect(agentMessageSchema.safeParse(message).success).toBe(true);
    const result = applyAgentMessages(null, initialMessages, serverRoots());
    expect(result.ok).toBe(true);
    expect(result.ok && result.surface?.components.size).toBe(16);
  });

  it("accepts a session snapshot, the turn response around it and its transcript records", () => {
    const snapshot = validSnapshot();
    expect(builderSessionSnapshotSchema.safeParse(snapshot).success).toBe(true);
    const turn = {
      status: "ok", sessionId: snapshot.sessionId, turnId: "trn_0001", baseRevision: 0, revision: 1, etag: "etag-1", summary: "Analyzed.",
      assistantReply: "I read 2 resources.", messages: initialMessages, repairAttempts: 0, snapshot,
      usage: { inputTokens: 10, outputTokens: 5, totalTokens: 15, latencyMs: 900 },
    };
    expect(turnResponseSchema.safeParse(turn).success).toBe(true);
    const records = [
      { direction: "agent_to_renderer", turnId: "trn_0001", revision: 1, message: initialMessages[0] },
      { direction: "renderer_to_agent", turnId: "trn_0001", revision: 0, message: { version: "1.0", action: { name: "analyze_workload", surfaceId: SURFACE, sourceComponentId: "hero-go", timestamp: "2026-12-09T00:00:00Z", context: {} } } },
    ];
    for (const record of records) expect(transcriptRecordSchema.safeParse(record).success).toBe(true);
  });

  it.each<[string, (value: ReturnType<typeof makeSnapshot>) => unknown]>([
    ["a session id that is too short", snapshot => ({ ...snapshot, sessionId: "short" })],
    ["a negative revision", snapshot => ({ ...snapshot, revision: -1 })],
    ["an unknown field", snapshot => ({ ...snapshot, extra: true })],
    ["a missing surface", snapshot => ({ ...snapshot, surface: undefined })],
    ["a surface with a foreign catalog", snapshot => ({ ...snapshot, surface: { ...snapshot.surface, catalogId: "https://other/catalog.json" } })],
    ["a data model with an unknown root", snapshot => ({ ...snapshot, surface: { ...snapshot.surface, dataModel: { ...snapshot.surface.dataModel, extra: {} } } })],
    ["a chat entry with a bad role", snapshot => ({ ...snapshot, chatHistory: [{ ...snapshot.state.chatHistory[0] ?? {}, role: "system" }] })],
    ["a stage that does not exist", snapshot => ({ ...snapshot, state: { ...snapshot.state, stage: "deploy" } })],
  ])("rejects a snapshot with %s", (_name, change) => {
    expect(builderSessionSnapshotSchema.safeParse(change(makeSnapshot())).success).toBe(false);
  });

  it.each<[string, unknown]>([
    ["a component the catalog does not know", { id: "x", component: "Carousel" }],
    ["a Text with a heading variant", { id: "x", component: "Text", text: "a", variant: "heading" }],
    ["a Button without an action", { id: "x", component: "Button", child: "y" }],
    ["a TextField with a bad variant", { id: "x", component: "TextField", label: "l", value: "v", variant: "email" }],
    ["a ChoicePicker with a bad display style", { id: "x", component: "ChoicePicker", options: [], value: [], displayStyle: "dropdown" }],
    ["a Slider without a maximum", { id: "x", component: "Slider", value: 1 }],
    ["a Tabs component with no tab", { id: "x", component: "Tabs", tabs: [] }],
    ["an Icon with an unknown name", { id: "x", component: "Icon", name: "rocket" }],
    ["a HealthModelPreview with a literal model", { id: "x", component: "HealthModelPreview", model: "/model" }],
    ["a function call with an unknown function", { id: "x", component: "Text", text: { "@call": "eval", args: {} } }],
    ["an extra property on a Card", { id: "x", component: "Card", child: "y", color: "red" }],
    ["a HealthGraphCanvas with an unknown layout mode", { id: "x", component: "HealthGraphCanvas", children: [], layoutMode: "radial" }],
    ["a HealthEntityNode without a label", { id: "x", component: "HealthEntityNode" }],
    ["a HealthEntityNode with an unknown state", { id: "x", component: "HealthEntityNode", label: "l", state: "Fine" }],
    ["a HealthEntityNode with a position that has no y", { id: "x", component: "HealthEntityNode", label: "l", position: { x: 1 } }],
    ["a HealthEntityNode with a weight", { id: "x", component: "HealthEntityNode", label: "l", weight: 1 }],
    ["a HealthSignalRow with an unknown kind", { id: "x", component: "HealthSignalRow", label: "l", signalKind: "Other" }],
    ["a HealthRelationshipEdge without a target", { id: "x", component: "HealthRelationshipEdge", source: "a" }],
    ["a HealthRelationshipEdge with a rollup that has an unknown field", { id: "x", component: "HealthRelationshipEdge", source: "a", target: "b", rollup: { policy: "BestOf", mode: 1 } }],
  ])("rejects %s", (_name, component) => {
    expect(componentSchema.safeParse(component).success).toBe(false);
  });

  // Every field that changes reads a literal, a path or a function call. A list is set by children or by its alias. The surface graph checks that exactly one is set.
  const path = (name: string) => ({ "@path": name });
  it.each<[string, unknown]>([
    ["a HealthGraphCanvas with children and every field from the data", {
      id: "x", component: "HealthGraphCanvas", children: ["a"], edges: { componentId: "e", path: "/draft/links" }, layoutMode: path("/ui/layout"),
      showSignals: path("/ui/signals"), selectedEntityId: path("/ui/selected"), selectAction: { event: { name: "select_entity" } }, moveAction: { event: { name: "move_entity" } }, weight: 1,
    }],
    ["a HealthGraphCanvas with its alias nodes", { id: "x", component: "HealthGraphCanvas", nodes: { componentId: "a", path: "/draft/nodes" } }],
    ["a HealthEntityNode with every field from the data", {
      id: "x", component: "HealthEntityNode", entityId: path("id"), label: path("label"), state: path("state"), impact: path("impact"), icon: path("icon"), badge: path("badge"),
      collapsed: path("collapsed"), position: { x: path("x"), y: 3 }, showSignals: path("signals"), children: { componentId: "r", path: "signals" },
    }],
    ["a HealthEntityNode with a position from a path and its alias signals", { id: "x", component: "HealthEntityNode", label: "l", position: path("position"), signals: ["r"] }],
    ["a HealthSignalRow with every field from the data", {
      id: "x", component: "HealthSignalRow", label: path("label"), state: path("state"), value: path("value"), unit: path("unit"), signalKind: path("kind"),
      verification: path("verification"), series: path("series"),
    }],
    ["a HealthSignalRow with literals", {
      id: "x", component: "HealthSignalRow", label: "Errors", state: "Degraded", value: 2.4, unit: "%", signalKind: "AzureResourceMetric", verification: "not_run", series: [1, 2],
    }],
    ["a HealthRelationshipEdge with a rollup object", {
      id: "x", component: "HealthRelationshipEdge", source: path("source"), target: "b", label: "calls", badge: "added",
      rollup: { policy: "MinHealthy", impact: "Limited", weight: 2, threshold: path("threshold") },
    }],
    ["a HealthRelationshipEdge with a rollup policy", { id: "x", component: "HealthRelationshipEdge", source: "a", target: "b", rollup: "WorstOf" }],
  ])("C3 accepts %s", (_name, component) => {
    const parsed = componentSchema.safeParse(component);
    expect(parsed.success, JSON.stringify(parsed.error?.issues.slice(0, 3))).toBe(true);
  });

  it.each<[string, unknown, boolean]>([
    ["a conflict problem", { type: "t", title: "Stale session revision", status: 409, detail: "d", currentRevision: 4, currentEtag: "e" }, true],
    ["a problem with a success status", { type: "t", title: "x", status: 200, detail: "d" }, false],
    ["progress with tokens", { stage: "model", message: "Thinking", round: 2, tokensIn: 5, tokensTotal: 9, elapsedMs: 40 }, true],
    ["progress with a zero round", { stage: "model", message: "Thinking", round: 0 }, false],
  ])("reads %s", (_name, value, ok) => {
    expect((value as { stage?: string }).stage ? progressDataSchema.safeParse(value).success : problemDetailsSchema.safeParse(value).success).toBe(ok);
  });
});
