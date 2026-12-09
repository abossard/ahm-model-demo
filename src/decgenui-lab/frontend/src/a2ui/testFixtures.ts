import { builderSessionSnapshotSchema, HEALTH_CATALOG_ID } from "./contracts";
import type {
  A2uiComponent,
  BuilderSessionSnapshot,
  ChatEntry,
  CommittedSurface,
  HealthDiff,
  JsonObject,
  Milestone,
  PreviewModel,
  Readiness,
} from "./contracts";
import { applyAgentMessages } from "./surfaceEngine";
import type { Surface } from "./surfaceEngine";

/** Shared test data: a small valid session of the builder. It lives beside the tests and is not part of the app bundle. */

export const SURFACE_ID = "health-builder";
const TIME = "2026-12-09T00:00:00.000Z";
const SESSION_ID = "ses_0123456789abcdef0123456789abcdef";

export const resource = {
  id: "/subscriptions/00000000-0000-0000-0000-000000000000/resourceGroups/rg-demo/providers/Microsoft.Web/sites/web-app",
  name: "web-app",
  type: "Microsoft.Web/sites",
  resourceGroup: "rg-demo",
  location: "westeurope",
  availabilityState: "Available" as const,
  metrics: [],
};

export const model: PreviewModel = {
  entities: [
    { name: "demo-model", properties: { displayName: "Demo model" } },
    { name: "demo-model-flow-1", properties: { displayName: "Place an order", impact: "Standard" } },
    {
      name: "demo-model-component-1-1",
      properties: {
        displayName: "Web front end",
        impact: "Standard",
        signalGroups: { azureResource: { signals: [{ name: "http-five-xx", displayName: "HTTP 5xx responses" }, { name: "response-time", displayName: "Response time" }] } },
      },
    },
    {
      name: "demo-model-resource-1",
      properties: {
        displayName: "web-app",
        impact: "Limited",
        healthState: "Degraded",
        signalGroups: { azureResource: { resourceHealth: { enabled: "Enabled" } } },
      },
    },
  ],
  relationships: [
    { name: "r1", properties: { parentEntityName: "demo-model", childEntityName: "demo-model-flow-1" } },
    { name: "r2", properties: { parentEntityName: "demo-model-flow-1", childEntityName: "demo-model-component-1-1" } },
    { name: "r3", properties: { parentEntityName: "demo-model-component-1-1", childEntityName: "demo-model-resource-1" } },
  ],
  signalDefinitions: [],
};

export const rootOnlyModel: PreviewModel = { entities: [model.entities[0]], relationships: [], signalDefinitions: [] };

export const diff: HealthDiff = {
  kind: "diff",
  summary: "3 additions and 1 change",
  changes: [
    { id: "c1", op: "add", kind: "entity", name: "demo-model-flow-1", after: { displayName: "Place an order" }, reason: "A user flow." },
    { id: "c2", op: "add", kind: "entity", name: "demo-model-component-1-1", after: { displayName: "Web front end" }, reason: "The web tier." },
    { id: "c3", op: "change", kind: "entity", name: "demo-model-resource-1", before: { impact: "Standard" }, after: { impact: "Limited" }, reason: "Not critical." },
    {
      id: "c4", op: "add", kind: "relationship", name: "r3",
      after: { parentEntityName: "demo-model-component-1-1", childEntityName: "demo-model-resource-1" }, reason: "The web app serves the tier.",
    },
  ],
  verification: [],
  findings: [{ severity: "medium", entity: "demo-model-component-1-1", text: "No degraded rule yet.", changeIds: ["c2"] }],
};

export const milestones: Milestone[] = [
  { id: "resources", label: "Resources", status: "done" },
  { id: "model", label: "Model", status: "active", detail: "Add signals" },
  { id: "review", label: "Review & apply", status: "pending" },
];

export const readiness: Readiness = {
  score: 42, maxScore: 100, maturity: "Draft", answeredCount: 3, openGapCount: 2, blockerCount: 0, warningCount: 1, applyEligible: false,
};

export function serverRoots(overrides: Record<string, unknown> = {}): JsonObject {
  return {
    model, diff, signals: [], gaps: [], readiness, milestones, resources: [resource, { ...resource, id: `${resource.id}-2`, name: "<b>api</b>" }], stage: "model",
    ...overrides,
  } as unknown as JsonObject;
}

/** The surface of the agent prompt example, in the shape the server commits it. */
export const questionComponents: A2uiComponent[] = [
  { id: "root", component: "Column", children: ["strip", "readiness", "q-card", "tabs", "resources"] },
  { id: "strip", component: "HealthMilestoneStrip", milestones: { "@path": "/milestones" }, selectAction: { event: { name: "select_stage", context: {} } } },
  { id: "readiness", component: "HealthReadinessBar", readiness: { "@path": "/readiness" } },
  { id: "q-card", component: "Card", child: "q-body" },
  { id: "q-body", component: "Column", children: ["q-title", "q-pick", "q-note", "q-go"] },
  { id: "q-title", component: "Text", text: "Which outcome matters most?" },
  {
    id: "q-pick", component: "ChoicePicker", label: "Outcome", variant: "mutuallyExclusive",
    options: [{ label: "Availability", value: "availability" }, { label: "Latency", value: "latency" }],
    value: { "@path": "/draft/outcome" },
  },
  {
    id: "q-note", component: "TextField", label: "Notes", value: { "@path": "/draft/note" },
    "@checks": [{ condition: { "@call": "required", args: { value: { "@path": "/draft/note" } } }, message: "Add a short note." }],
  },
  {
    id: "q-go", component: "Button", child: "q-go-label", variant: "primary",
    action: { event: { name: "answer_question", userMessage: "Save my answer.", context: { outcome: { "@path": "/draft/outcome" }, note: { "@path": "/draft/note" } } } },
    "@checks": [{ condition: { "@call": "required", args: { value: { "@path": "/draft/note" } } }, message: "Add a short note." }],
  },
  { id: "q-go-label", component: "Text", text: "Save answer" },
  { id: "tabs", component: "Tabs", tabs: [{ title: "Model", child: "preview" }, { title: "Changes", child: "ledger" }] },
  {
    id: "preview", component: "HealthModelPreview", model: { "@path": "/model" }, diff: { "@path": "/diff" },
    selectAction: { event: { name: "inspect_entity", context: {} } },
  },
  { id: "ledger", component: "HealthDiffLedger", diff: { "@path": "/diff" }, model: { "@path": "/model" } },
  { id: "resources", component: "List", children: { componentId: "resource-row", path: "/resources" } },
  { id: "resource-row", component: "Row", children: ["resource-name", "resource-type"] },
  { id: "resource-name", component: "Text", text: { "@path": "name" } },
  { id: "resource-type", component: "Text", text: { "@path": "type" }, variant: "caption" },
];

export function createSurfaceMessage(components: readonly A2uiComponent[], draft: JsonObject = {}, ui: JsonObject = {}) {
  return { version: "1.0", createSurface: { surfaceId: SURFACE_ID, catalogId: HEALTH_CATALOG_ID, components, dataModel: { draft, ui } } };
}

export function buildSurface(
  components: readonly A2uiComponent[] = questionComponents,
  draft: JsonObject = {},
  roots: JsonObject = serverRoots(),
): Surface {
  const result = applyAgentMessages(null, [createSurfaceMessage(components, draft)], roots);
  if (!result.ok || !result.surface) throw new Error(`The fixture surface is not valid: ${JSON.stringify(result)}`);
  return result.surface;
}

export function committedSurface(
  components: readonly A2uiComponent[] = questionComponents,
  draft: JsonObject = {},
  revision = 1,
): CommittedSurface {
  const dataModel = { ...serverRoots(), draft, ui: {} } as unknown as CommittedSurface["dataModel"];
  return {
    surfaceId: SURFACE_ID,
    catalogId: HEALTH_CATALOG_ID,
    revision,
    components: components as unknown as CommittedSurface["components"],
    dataModel,
    messages: [],
    updatedAtUtc: TIME,
  };
}

export function chatEntry(role: ChatEntry["role"], text: string, turnId = "trn_0001", revision = 1): ChatEntry {
  return { id: `${role}-${turnId}`, role, text, turnId, revision, timestampUtc: TIME };
}

/** A valid snapshot of a session. The tests check it against the frozen schema. */
export function makeSnapshot(options: { revision?: number; components?: readonly A2uiComponent[]; draft?: JsonObject; chat?: ChatEntry[] } = {}): BuilderSessionSnapshot {
  const revision = options.revision ?? 1;
  const surface = committedSurface(options.components, options.draft, revision);
  const chatHistory = options.chat ?? (revision === 0 ? [] : [chatEntry("user", "Analyze.", "trn_0001", revision), chatEntry("assistant", "I read 2 resources.", "trn_0001", revision)]);
  const compiledPreview = {
    schemaVersion: "1.0.0" as const,
    scopeHash: "0123456789abcdef",
    compiledAtUtc: TIME,
    model,
    diff,
    signals: [],
    readiness,
    milestones,
    domainErrors: [],
  };
  return {
    sessionId: SESSION_ID,
    revision,
    etag: `etag-${revision}`,
    updatedAtUtc: TIME,
    state: {
      modelName: "demo-model",
      resourceGroup: "rg-demo",
      location: "westeurope",
      workloadClass: "web",
      architectureFlavor: "app-service",
      outcomes: [],
      availableResources: [resource],
      selectedResourceIds: [],
      resourceOverrides: {},
      flows: [],
      answerLedger: [],
      openGaps: [],
      stage: "model",
      chatHistory,
      compiledPreview,
      dataModelOwnership: {
        serverOwnedPaths: ["/model", "/diff", "/signals", "/gaps", "/readiness", "/milestones", "/resources", "/stage"],
        surfaceOwnedPaths: ["/draft", "/ui"],
        agentWriteRule: "A2UIBuilderAgent may submit updateDataModel writes only below /draft or /ui. The server derives every server-owned root.",
      },
      surface,
    },
    surface,
    compiledPreview,
    chatHistory,
    transcript: [],
  };
}

export const SESSION = SESSION_ID;

/** Parse proves that the fixture holds to the frozen wire schema. */
export const validSnapshot = (options?: Parameters<typeof makeSnapshot>[0]): BuilderSessionSnapshot =>
  builderSessionSnapshotSchema.parse(makeSnapshot(options));
