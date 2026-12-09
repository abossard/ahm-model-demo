import { useMemo, useState } from "react";
import type { JSX } from "react";
import { HealthGraphCanvas } from "./HealthGraphCanvas";
import type { GraphAction, Point } from "./graphModel";
import { resolveGraphSurface, type GraphComponent, type GraphSurface } from "./resolveGraphSurface";
import { CHILD_SLOTS } from "./vocabulary";

/*
 * A standalone page that mounts the HealthGraphCanvas and the HealthModelPreview on three surfaces, and patches them with
 * the A2UI messages that an agent would send. Open it with ?harness=health-graph. The tests replay the same patches.
 * The scenes list the cards and the signal rows as the children of their component. Add &spelling=aliases to spell
 * those lists with the aliases nodes and signals instead: the page must draw the same graph.
 */

// ---- A2UI messages and the surface they build ----

export interface A2uiMessage {
  readonly version: "1.0";
  readonly createSurface?: { readonly surfaceId: string; readonly catalogId: string; readonly components?: readonly GraphComponent[]; readonly dataModel?: unknown };
  readonly updateComponents?: { readonly surfaceId: string; readonly components: readonly GraphComponent[] };
  readonly updateDataModel?: { readonly surfaceId: string; readonly path?: string; readonly value: unknown };
}

const CATALOG_ID = "https://decgenui-lab.local/a2ui/catalogs/health-builder/catalog.json";
const SURFACE_ID = "health-graph-harness";

const create = (components: readonly GraphComponent[], dataModel: unknown): A2uiMessage =>
  ({ version: "1.0", createSurface: { surfaceId: SURFACE_ID, catalogId: CATALOG_ID, components, dataModel } });
const update = (...components: GraphComponent[]): A2uiMessage => ({ version: "1.0", updateComponents: { surfaceId: SURFACE_ID, components } });
const patch = (path: string, value: unknown): A2uiMessage => ({ version: "1.0", updateDataModel: { surfaceId: SURFACE_ID, path, value } });

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

/** A copy of `node` with `value` at the pointer tokens. A null value removes a key or an element. "-" appends to a list. */
function setAt(node: unknown, tokens: readonly string[], value: unknown): unknown {
  const [head, ...rest] = tokens;
  if (head === undefined) return value;
  if (Array.isArray(node)) {
    const copy = [...node];
    const index = head === "-" ? copy.length : Number(head);
    if (rest.length === 0 && value === null) copy.splice(index, 1);
    else copy[index] = setAt(copy[index], rest, value);
    return copy;
  }
  const object = isObject(node) ? node : {};
  if (rest.length === 0 && value === null) return Object.fromEntries(Object.entries(object).filter(([key]) => key !== head));
  return { ...object, [head]: setAt(object[head], rest, value) };
}

/** The surface after one message. A component of updateComponents replaces the component with its id, or is added. */
export function applyMessage(surface: GraphSurface, message: A2uiMessage): GraphSurface {
  const { createSurface, updateComponents, updateDataModel } = message;
  if (createSurface) return { components: createSurface.components ?? [], dataModel: createSurface.dataModel ?? {} };
  if (updateComponents) {
    const incoming = new Map(updateComponents.components.map((component) => [component.id, component] as const));
    const known = new Set(surface.components.map((component) => component.id));
    return { ...surface, components: [...surface.components.map((component) => incoming.get(component.id) ?? component), ...updateComponents.components.filter((component) => !known.has(component.id))] };
  }
  if (updateDataModel) {
    const path = updateDataModel.path ?? "/";
    const tokens = path === "/" ? [] : path.slice(1).split("/").map((token) => token.replaceAll("~1", "/").replaceAll("~0", "~"));
    return { ...surface, dataModel: setAt(surface.dataModel, tokens, updateDataModel.value) };
  }
  return surface;
}

export function replay(messages: readonly A2uiMessage[], from: GraphSurface = { components: [], dataModel: {} }): GraphSurface {
  return messages.reduce(applyMessage, from);
}

// ---- The scenes ----

export interface Step {
  readonly id: string;
  readonly label: string;
  /** The messages of the step. A step may read the surface that it patches. */
  readonly messages: (surface: GraphSurface) => readonly A2uiMessage[];
}

export interface Scene {
  readonly id: "static" | "templated" | "preview" | "ambiguous";
  readonly title: string;
  readonly summary: string;
  readonly rootId: string;
  readonly start: readonly A2uiMessage[];
  readonly steps: readonly Step[];
  /** Scenes with a layout switch and a signals switch bind them to /ui. */
  readonly bindsUi: boolean;
  /** The messages that answer a drop of a card at a place, as the agent would. A scene without a move action has none. */
  readonly place?: (surface: GraphSurface, entityId: string, position: Point) => readonly A2uiMessage[];
}

const series = (...values: number[]): number[] => values;

const entity = (id: string, label: string, more: Record<string, unknown> = {}): GraphComponent => ({ id, component: "HealthEntityNode", label, ...more });
const row = (id: string, label: string, more: Record<string, unknown> = {}): GraphComponent => ({ id, component: "HealthSignalRow", label, ...more });
const link = (id: string, source: string, target: string, more: Record<string, unknown> = {}): GraphComponent => ({ id, component: "HealthRelationshipEdge", source, target, ...more });
const select = (scene: string) => ({ event: { name: "select_entity", context: { scene } } });
const move = (scene: string) => ({ event: { name: "move_entity", context: { scene } } });
const bound = { layoutMode: { "@path": "/ui/layout" }, showSignals: { "@path": "/ui/showSignals" }, selectedEntityId: { "@path": "/ui/selected" } };
const UI = { layout: "vertical", showSignals: true };

// Static: every part is a component, and a patch of a list or a component changes the graph.
const staticNodes = ["shop", "checkout", "search", "web", "api", "db", "queue", "index", "cache"];
const staticEdges = ["shop-checkout", "shop-search", "checkout-web", "checkout-api", "checkout-queue", "api-db", "search-index", "search-cache"];
// The graph after the move patch: the queue edge comes before the edges of its siblings.
const movedEdges = ["shop-checkout", "shop-search", "checkout-queue", "checkout-web", "checkout-api", "checkout-payments", "api-db", "search-index", "search-cache"];
const canvas = (nodes: readonly string[], edges: readonly string[]): GraphComponent =>
  ({ id: "root", component: "HealthGraphCanvas", children: nodes, edges, ...bound, selectAction: select("static"), moveAction: move("static") });
const webP95 = row("web-p95", "P95 latency", { state: "Healthy", value: "120 ms", series: series(118, 121, 119, 124, 120, 117, 122, 120), signalKind: "AzureResourceMetric", verification: "verified" });
const webAvailability = row("web-availability", "Availability", { state: "Healthy", value: 99.95, unit: "%", series: series(99.9, 99.96, 99.95, 99.97, 99.95), signalKind: "AzureResourceHealth", verification: "verified" });
const apiErrors = row("api-errors", "Error rate", { state: "Degraded", value: 2.4137, series: series(0.4, 0.6, 0.9, 1.4, 1.8, 2.1, 2.4), signalKind: "LogAnalyticsQuery", verification: "not_run" });
const dbCpu = row("db-cpu", "CPU", { state: "Unhealthy", value: "93 %", series: series(52, 61, 70, 78, 86, 91, 93), signalKind: "PrometheusMetricsQuery", verification: "verified" });
const dbConnections = row("db-connections", "Connections", { state: "Degraded", value: 412, series: series(200, 260, 300, 350, 390, 412), verification: "failed" });
const staticStart: readonly GraphComponent[] = [
  canvas(staticNodes, staticEdges),
  entity("shop", "Contoso Shop", { icon: "root", state: "Degraded" }),
  entity("checkout", "Checkout flow", { state: "Degraded" }),
  entity("search", "Search flow", { state: "Healthy" }),
  entity("web", "Web front end", { state: "Healthy", children: ["web-p95", "web-availability"] }),
  entity("api", "Orders API", { state: "Degraded", impact: "Limited", children: ["api-errors"] }),
  entity("db", "Orders database", { state: "Unhealthy", children: ["db-cpu", "db-connections"] }),
  entity("queue", "Payments queue", { state: "Unknown" }),
  entity("index", "Search index", { state: "Healthy" }),
  entity("cache", "Session cache", { state: "Healthy", impact: "Suppressed" }),
  webP95, webAvailability, apiErrors, dbCpu, dbConnections,
  link("shop-checkout", "shop", "checkout", { label: "orders", rollup: "WorstOf" }),
  link("shop-search", "shop", "search"),
  link("checkout-web", "checkout", "web", { rollup: { policy: "MinHealthy", threshold: 1, weight: 2 } }),
  link("checkout-api", "checkout", "api"),
  link("checkout-queue", "checkout", "queue", { label: "async" }),
  link("api-db", "api", "db"),
  link("search-index", "search", "index", { rollup: { policy: "BestOf", impact: "Limited" } }),
  link("search-cache", "search", "cache"),
];

const staticSteps: readonly Step[] = [
  {
    id: "add", label: "Add a node",
    messages: () => [update(
      canvas([...staticNodes, "payments"], [...staticEdges, "checkout-payments"]),
      entity("payments", "Payments API", { state: "Degraded", children: ["payments-declines"] }),
      row("payments-declines", "Declines", { state: "Degraded", value: "4.2 %", series: series(1.1, 1.4, 2.2, 3.1, 4.2) }),
      link("checkout-payments", "checkout", "payments", { label: "charges" }),
    )],
  },
  {
    id: "move", label: "Move a node",
    // The order of the edges is the order of the children, so the queue moves before the web front end.
    messages: () => [update(canvas([...staticNodes, "payments"], movedEdges))],
  },
  {
    id: "reparent", label: "Reparent a node",
    messages: () => [update(link("search-cache", "checkout", "cache", { label: "sessions" }))],
  },
  {
    id: "remove", label: "Remove a node",
    messages: () => [update(canvas(staticNodes.filter((id) => id !== "queue").concat("payments"), ["shop-checkout", "shop-search", "checkout-web", "checkout-api", "checkout-payments", "api-db", "search-index", "search-cache"]))],
  },
  {
    id: "state", label: "Update a state",
    messages: () => [update(
      entity("db", "Orders database", { state: "Healthy", children: ["db-cpu", "db-connections"] }),
      { ...dbCpu, state: "Healthy", value: "41 %", series: series(93, 80, 66, 55, 47, 41) },
      { ...dbConnections, state: "Healthy", value: 180, series: series(412, 380, 300, 240, 180) },
    )],
  },
  {
    id: "signal", label: "Add a signal",
    messages: () => [update(
      entity("web", "Web front end", { state: "Healthy", children: ["web-p95", "web-availability", "web-errors"] }),
      row("web-errors", "HTTP 5xx", { state: "Healthy", value: 0, series: series(0, 0, 1, 0, 0, 0) }),
    )],
  },
  {
    id: "label", label: "Change a label and a rollup",
    messages: () => [update(
      entity("shop", "Contoso Shop EU", { icon: "root", state: "Degraded" }),
      link("shop-checkout", "shop", "checkout", { label: "customer orders", rollup: "BestOf" }),
    )],
  },
  {
    id: "removeSignal", label: "Remove a signal",
    // One row leaves the list of its card. The card and its other rows stay.
    messages: () => [update(entity("web", "Web front end", { state: "Healthy", children: ["web-p95", "web-errors"] }))],
  },
  {
    id: "deleted", label: "Mark a node Deleted",
    messages: () => [update(
      entity("payments", "Payments API", { state: "Deleted", children: ["payments-declines"] }),
      row("payments-declines", "Declines", { state: "Deleted", value: "4.2 %", series: series(1.1, 1.4, 2.2, 3.1, 4.2) }),
    )],
  },
  {
    id: "collapse", label: "Collapse a node",
    messages: () => [update(entity("checkout", "Checkout flow", { state: "Degraded", collapsed: true }))],
  },
  {
    id: "removeEdge", label: "Remove an edge",
    // One edge leaves the list of the canvas. Both of its cards and the other edges stay.
    messages: () => [update(canvas(staticNodes.filter((id) => id !== "queue").concat("payments"), ["shop-checkout", "shop-search", "checkout-web", "checkout-api", "checkout-payments", "api-db", "search-cache"]))],
  },
];

// Templated: the lists are data, so a patch of the data model changes the graph and no component changes.
const templatedStart: readonly GraphComponent[] = [
  { id: "root", component: "HealthGraphCanvas", children: { componentId: "node", path: "/draft/nodes" }, edges: { componentId: "edge", path: "/draft/edges" }, ...bound, selectAction: select("templated"), moveAction: move("templated") },
  {
    id: "node", component: "HealthEntityNode", entityId: { "@path": "id" }, label: { "@path": "name" }, state: { "@path": "state" }, impact: { "@path": "impact" },
    icon: { "@path": "icon" }, collapsed: { "@path": "collapsed" }, position: { "@path": "position" }, children: { componentId: "signal", path: "signals" },
  },
  {
    id: "signal", component: "HealthSignalRow", label: { "@path": "name" }, state: { "@path": "state" }, value: { "@path": "value" }, series: { "@path": "series" },
    signalKind: { "@path": "kind" }, unit: { "@path": "unit" }, verification: { "@path": "verification" },
  },
  { id: "edge", component: "HealthRelationshipEdge", source: { "@path": "from" }, target: { "@path": "to" }, label: { "@path": "label" }, rollup: { "@path": "rollup" } },
];

const sig = (name: string, state: string, value: string | number, values: number[], more: Record<string, unknown> = {}) => ({ name, state, value, series: values, ...more });
const templatedData = {
  ui: UI,
  draft: {
    nodes: [
      { id: "shop", name: "Contoso Shop", state: "Degraded", icon: "root", signals: [] },
      { id: "checkout", name: "Checkout flow", state: "Degraded", signals: [] },
      { id: "search", name: "Search flow", state: "Healthy", signals: [] },
      {
        id: "web", name: "Web front end", state: "Healthy",
        signals: [
          sig("P95 latency", "Healthy", "120 ms", [118, 121, 119, 124, 120, 117, 122, 120], { kind: "AzureResourceMetric", verification: "verified" }),
          sig("Availability", "Healthy", 99.95, [99.9, 99.96, 99.95, 99.97, 99.95], { unit: "%", kind: "AzureResourceHealth", verification: "verified" }),
        ],
      },
      { id: "api", name: "Orders API", state: "Degraded", impact: "Limited", signals: [sig("Error rate", "Degraded", 2.4137, [0.4, 0.6, 0.9, 1.4, 1.8, 2.1, 2.4], { kind: "LogAnalyticsQuery", verification: "not_run" })] },
      {
        id: "db", name: "Orders database", state: "Unhealthy",
        signals: [
          sig("CPU", "Unhealthy", "93 %", [52, 61, 70, 78, 86, 91, 93], { kind: "PrometheusMetricsQuery", verification: "verified" }),
          sig("Connections", "Degraded", 412, [200, 260, 300, 350, 390, 412], { verification: "failed" }),
        ],
      },
      { id: "queue", name: "Payments queue", state: "Unknown", signals: [] },
      { id: "index", name: "Search index", state: "Healthy", signals: [] },
      { id: "cache", name: "Session cache", state: "Healthy", impact: "Suppressed", signals: [] },
    ],
    edges: [
      { id: "shop-checkout", from: "shop", to: "checkout", label: "orders", rollup: "WorstOf" },
      { id: "shop-search", from: "shop", to: "search" },
      { id: "checkout-web", from: "checkout", to: "web", rollup: { policy: "MinHealthy", threshold: 1, weight: 2 } },
      { id: "checkout-api", from: "checkout", to: "api" },
      { id: "checkout-queue", from: "checkout", to: "queue", label: "async" },
      { id: "api-db", from: "api", to: "db" },
      { id: "search-index", from: "search", to: "index", rollup: { policy: "BestOf", impact: "Limited" } },
      { id: "search-cache", from: "search", to: "cache" },
    ],
  },
};

/** The position of the list item with this id, so a step finds it however the earlier steps moved it. */
function indexIn(surface: GraphSurface, list: "nodes" | "edges", id: string): number {
  const items = isObject(surface.dataModel) && isObject(surface.dataModel.draft) ? surface.dataModel.draft[list] : undefined;
  return Array.isArray(items) ? items.findIndex((item) => isObject(item) && item.id === id) : -1;
}

const templatedSteps: readonly Step[] = [
  {
    id: "add", label: "Add a node",
    messages: () => [
      patch("/draft/nodes/-", { id: "payments", name: "Payments API", state: "Degraded", signals: [sig("Declines", "Degraded", "4.2 %", [1.1, 1.4, 2.2, 3.1, 4.2])] }),
      patch("/draft/edges/-", { id: "checkout-payments", from: "checkout", to: "payments", label: "charges" }),
    ],
  },
  {
    id: "move", label: "Move a node",
    messages: (surface) => {
      const edges = (isObject(surface.dataModel) && isObject(surface.dataModel.draft) ? surface.dataModel.draft.edges : []) as { id: string }[];
      return [patch("/draft/edges", movedEdges.map((id) => edges.find((item) => item.id === id)))];
    },
  },
  {
    id: "reparent", label: "Reparent a node",
    messages: (surface) => [patch(`/draft/edges/${indexIn(surface, "edges", "search-cache")}/from`, "checkout"), patch(`/draft/edges/${indexIn(surface, "edges", "search-cache")}/label`, "sessions")],
  },
  {
    id: "remove", label: "Remove a node",
    messages: (surface) => [patch(`/draft/edges/${indexIn(surface, "edges", "checkout-queue")}`, null), patch(`/draft/nodes/${indexIn(surface, "nodes", "queue")}`, null)],
  },
  {
    id: "state", label: "Update a state",
    messages: (surface) => [
      patch(`/draft/nodes/${indexIn(surface, "nodes", "db")}/state`, "Healthy"),
      patch(`/draft/nodes/${indexIn(surface, "nodes", "db")}/signals`, [
        sig("CPU", "Healthy", "41 %", [93, 80, 66, 55, 47, 41], { kind: "PrometheusMetricsQuery", verification: "verified" }),
        sig("Connections", "Healthy", 180, [412, 380, 300, 240, 180], { verification: "failed" }),
      ]),
    ],
  },
  {
    id: "signal", label: "Add a signal",
    messages: (surface) => [patch(`/draft/nodes/${indexIn(surface, "nodes", "web")}/signals/-`, sig("HTTP 5xx", "Healthy", 0, [0, 0, 1, 0, 0, 0]))],
  },
  {
    id: "label", label: "Change a label and a rollup",
    messages: (surface) => [
      patch(`/draft/nodes/${indexIn(surface, "nodes", "shop")}/name`, "Contoso Shop EU"),
      patch(`/draft/edges/${indexIn(surface, "edges", "shop-checkout")}/label`, "customer orders"),
      patch(`/draft/edges/${indexIn(surface, "edges", "shop-checkout")}/rollup`, "BestOf"),
    ],
  },
  {
    id: "removeSignal", label: "Remove a signal",
    messages: (surface) => [patch(`/draft/nodes/${indexIn(surface, "nodes", "web")}/signals/1`, null)],
  },
  {
    id: "deleted", label: "Mark a node Deleted",
    messages: (surface) => [
      patch(`/draft/nodes/${indexIn(surface, "nodes", "payments")}/state`, "Deleted"),
      patch(`/draft/nodes/${indexIn(surface, "nodes", "payments")}/signals`, [sig("Declines", "Deleted", "4.2 %", [1.1, 1.4, 2.2, 3.1, 4.2])]),
    ],
  },
  {
    id: "collapse", label: "Collapse a node",
    messages: (surface) => [patch(`/draft/nodes/${indexIn(surface, "nodes", "checkout")}/collapsed`, true)],
  },
  {
    id: "removeEdge", label: "Remove an edge",
    messages: (surface) => [patch(`/draft/edges/${indexIn(surface, "edges", "search-index")}`, null)],
  },
];

// Preview: the server writes /model and /diff, and the component only reads them.
const previewSignalGroups = (resource: string, ...signals: [name: string, display: string][]) => ({
  dependencies: { aggregationType: "WorstOf", ignoreUnknown: false },
  azureResource: {
    authenticationSetting: "auth-system",
    azureResourceId: `/subscriptions/00000000-0000-0000-0000-000000000000/resourceGroups/rg-demo/providers/Microsoft.App/containerApps/${resource}`,
    resourceHealth: { enabled: "Enabled" },
    signals: signals.map(([name, displayName]) => ({ name, displayName, signalKind: "AzureResourceMetric", signalDefinitionName: `sd-${name}` })),
  },
});
const dependencies = (aggregationType = "WorstOf") => ({ dependencies: { aggregationType, ignoreUnknown: false } });
const previewEntity = (name: string, displayName: string, properties: Record<string, unknown> = {}) => ({ name, properties: { displayName, ...properties } });
const previewLink = (parent: string, child: string) => ({ name: `link-${child}`, properties: { parentEntityName: parent, childEntityName: child } });

const previewModel = {
  entities: [
    previewEntity("shop", "Contoso Shop", { signalGroups: dependencies() }),
    previewEntity("shop-flow-1", "Checkout flow", { impact: "Standard", signalGroups: dependencies("BestOf") }),
    previewEntity("shop-component-1-1", "Orders API", { impact: "Standard", signalGroups: dependencies() }),
    previewEntity("shop-component-1-2", "Payments queue", { impact: "Limited", signalGroups: dependencies() }),
    previewEntity("shop-resource-1", "ca-orders-api", { impact: "Standard", signalGroups: previewSignalGroups("ca-orders-api", ["cpu", "CPU percentage"], ["requests", "Requests"]) }),
    previewEntity("shop-resource-2", "ca-payments-worker", { impact: "Limited", signalGroups: previewSignalGroups("ca-payments-worker", ["queue-depth", "Queue depth"]) }),
  ],
  relationships: [
    previewLink("shop", "shop-flow-1"),
    previewLink("shop-flow-1", "shop-component-1-1"),
    previewLink("shop-flow-1", "shop-component-1-2"),
    previewLink("shop-component-1-1", "shop-resource-1"),
    previewLink("shop-component-1-2", "shop-resource-2"),
  ],
  signalDefinitions: [],
};
const previewDiff = {
  kind: "diff",
  summary: "2 added, 1 changed, 1 removed across 4 model parts.",
  changes: [
    { id: "entity-shop-resource-2", op: "add", kind: "entity", name: "shop-resource-2", reason: "The payments worker is new." },
    { id: "relationship-link-shop-resource-2", op: "add", kind: "relationship", name: "link-shop-resource-2", reason: "The worker depends on the queue." },
    { id: "entity-shop-resource-1", op: "change", kind: "entity", name: "shop-resource-1", reason: "A CPU signal was added." },
    { id: "entity-shop-resource-0", op: "remove", kind: "entity", name: "shop-resource-0", reason: "The old API is gone.", before: { displayName: "ca-legacy-api", impact: "Standard" } },
    { id: "relationship-link-shop-resource-0", op: "remove", kind: "relationship", name: "link-shop-resource-0", reason: "The old API is gone.", before: { parentEntityName: "shop-component-1-1", childEntityName: "shop-resource-0" } },
  ],
  verification: [{ entity: "shop-resource-1", signal: "CPU percentage", query: "Microsoft.App/containerApps / CpuPercentage", status: "verified", value: 41.5 }],
  findings: [],
};
const previewComponent = { id: "root", component: "HealthModelPreview", model: { "@path": "/model" }, diff: { "@path": "/diff" }, selectedEntityId: { "@path": "/ui/selected" }, selectAction: select("preview") };

const previewSteps: readonly Step[] = [
  { id: "diff", label: "Show the diff", messages: () => [patch("/diff", previewDiff)] },
  {
    id: "compile", label: "Compile again",
    messages: (surface) => {
      const model = (isObject(surface.dataModel) ? surface.dataModel.model : previewModel) as typeof previewModel;
      return [
        patch("/model", { ...model, entities: [...model.entities, previewEntity("shop-resource-3", "ca-audit-log", { impact: "Suppressed", signalGroups: previewSignalGroups("ca-audit-log", ["errors", "Errors"]) })], relationships: [...model.relationships, previewLink("shop-component-1-2", "shop-resource-3")] }),
        patch("/diff", { ...previewDiff, summary: "3 added, 1 changed, 1 removed across 6 model parts.", changes: [...previewDiff.changes, { id: "entity-shop-resource-3", op: "add", kind: "entity", name: "shop-resource-3", reason: "The audit log is new." }, { id: "relationship-link-shop-resource-3", op: "add", kind: "relationship", name: "link-shop-resource-3", reason: "The audit log feeds the queue." }] }),
      ];
    },
  },
];

// Ambiguous: a list that a component sets twice, by children and by its alias, draws nothing. The steps mend and break the lists with patches.
const ambiguousCanvas = (lists: Record<string, unknown>): GraphComponent =>
  ({ id: "root", component: "HealthGraphCanvas", ...lists, edges: ["web-api"], layoutMode: "horizontal", selectAction: select("ambiguous") });
const ambiguousStart: readonly GraphComponent[] = [
  ambiguousCanvas({ children: ["web", "api"], nodes: ["web", "api"] }),
  entity("web", "Web front end", { state: "Healthy" }),
  entity("api", "Orders API", { state: "Degraded" }),
  link("web-api", "web", "api", { label: "calls" }),
];
const ambiguousRow = row("api-errors", "Error rate", { state: "Degraded", value: "2.4 %", series: series(0.4, 0.9, 1.4, 2.1, 2.4) });
const ambiguousSteps: readonly Step[] = [
  { id: "mendCanvas", label: "Keep children of the canvas only", messages: () => [update(ambiguousCanvas({ children: ["web", "api"] }))] },
  {
    id: "breakCard", label: "Give a card children and signals",
    messages: () => [update(entity("api", "Orders API", { state: "Degraded", children: ["api-errors"], signals: ["api-errors"] }), ambiguousRow)],
  },
  { id: "mendCard", label: "Keep children of the card only", messages: () => [update(entity("api", "Orders API", { state: "Degraded", children: ["api-errors"] }))] },
  { id: "dropList", label: "Remove the list of the canvas", messages: () => [update(ambiguousCanvas({}))] },
];

const SCENE_LIST: readonly Scene[] = [
  {
    id: "static", title: "Static graph", rootId: "root", bindsUi: true, steps: staticSteps,
    summary: "Every card, signal and edge is a component. A patch changes a list or a component.",
    start: [create(staticStart, { ui: UI })],
    place: (surface, entityId, position) => surface.components.filter((component) => component.id === entityId).map((component) => update({ ...component, position })),
  },
  {
    id: "templated", title: "Templated graph", rootId: "root", bindsUi: true, steps: templatedSteps,
    summary: "Templates build the cards, rows and edges from /draft. A patch changes the data and no component.",
    start: [create(templatedStart, templatedData)],
    place: (surface, entityId, position) => [patch(`/draft/nodes/${indexIn(surface, "nodes", entityId)}/position`, position)],
  },
  {
    id: "preview", title: "HealthModelPreview", rootId: "root", bindsUi: false, steps: previewSteps,
    summary: "The preview draws the server-compiled /model, with the badges of /diff, as the same cards and edges.",
    start: [create([previewComponent], { ui: {}, model: previewModel })],
  },
  {
    id: "ambiguous", title: "Lists that are set twice", rootId: "root", bindsUi: false, steps: ambiguousSteps,
    summary: "A canvas or a card that sets children and its alias draws none of the two lists, and the page lists the problem. A patch mends it.",
    start: [create(ambiguousStart, {})],
  },
];

export type Spelling = "children" | "aliases";
export const SPELLINGS: readonly Spelling[] = ["children", "aliases"];

/** The component with each list under its alias in place of children, such as nodes for a canvas. A component that sets the alias already is left as it is. */
export function withAliases(component: GraphComponent): GraphComponent {
  const alias = CHILD_SLOTS[component.component]?.find((slot) => slot.property === "children")?.alias;
  return alias === undefined || alias in component
    ? component
    : (Object.fromEntries(Object.entries(component).map(([key, value]) => [key === "children" ? alias : key, value])) as unknown as GraphComponent);
}

const spelledMessage = (message: A2uiMessage): A2uiMessage => {
  const { createSurface, updateComponents } = message;
  if (createSurface) return { ...message, createSurface: { ...createSurface, components: createSurface.components?.map(withAliases) } };
  if (updateComponents) return { ...message, updateComponents: { ...updateComponents, components: updateComponents.components.map(withAliases) } };
  return message;
};

/** The scenes. They are written with children. With the aliases, every list of a canvas and of a card is spelled nodes and signals, and nothing else changes. */
export function scenesOf(spelling: Spelling): readonly Scene[] {
  if (spelling === "children") return SCENE_LIST;
  return SCENE_LIST.map((scene) => ({
    ...scene,
    start: scene.start.map(spelledMessage),
    steps: scene.steps.map((step) => ({ ...step, messages: (surface: GraphSurface) => step.messages(surface).map(spelledMessage) })),
    place: scene.place && ((surface: GraphSurface, entityId: string, position: Point) => scene.place?.(surface, entityId, position).map(spelledMessage) ?? []),
  }));
}

export const SCENES: readonly Scene[] = scenesOf("children");

// ---- The page ----

const summaryOf = (message: A2uiMessage): string => {
  if (message.createSurface) return `createSurface · ${message.createSurface.components?.length ?? 0} components`;
  if (message.updateComponents) return `updateComponents · ${message.updateComponents.components.map((component) => component.id).join(", ")}`;
  return `updateDataModel · ${message.updateDataModel?.path ?? "/"}`;
};

function SceneView({ scene, theme, onLog }: { readonly scene: Scene; readonly theme: "light" | "dark"; readonly onLog: (kind: "patch" | "action", line: string) => void }): JSX.Element {
  const [surface, setSurface] = useState(() => replay(scene.start));
  const [cursor, setCursor] = useState(0);
  const ui = isObject(surface.dataModel) && isObject(surface.dataModel.ui) ? surface.dataModel.ui : {};
  const step = scene.steps[cursor];
  const issues = useMemo(() => resolveGraphSurface(surface, scene.rootId).issues, [surface, scene.rootId]);

  const send = (messages: readonly A2uiMessage[]): void => {
    setSurface((current) => replay(messages, current));
    for (const message of messages) onLog("patch", `${scene.id}: ${summaryOf(message)}`);
  };
  // The page answers an action as the agent would. A selection is written to /ui/selected, and a drop is written to the position of the card.
  const onAction = (action: GraphAction): void => {
    onLog("action", `${scene.id}: ${action.name} ${JSON.stringify(action.context)}`);
    const { entityId, position } = action.context;
    send(position !== undefined && scene.place ? scene.place(surface, String(entityId), position as Point) : [patch("/ui/selected", entityId)]);
  };

  return (
    <section className="hgh__scene" data-testid={`scene-${scene.id}`} aria-labelledby={`scene-${scene.id}-title`}>
      <h2 id={`scene-${scene.id}-title`}>{scene.title}</h2>
      <p>{scene.summary}</p>
      <div className="hgh__steps" role="group" aria-label={`Controls of the ${scene.title}`}>
        <button type="button" data-testid={`next-${scene.id}`} disabled={!step} onClick={() => { if (step) { send(step.messages(surface)); setCursor(cursor + 1); } }}>
          {step ? `Next patch ${cursor + 1}/${scene.steps.length}: ${step.label}` : "All patches applied"}
        </button>
        <button type="button" data-testid={`reset-${scene.id}`} onClick={() => { setSurface(replay(scene.start)); setCursor(0); onLog("patch", `${scene.id}: reset`); }}>Reset</button>
        {scene.bindsUi ? (
          <>
            <span className="hgh__group" role="group" aria-label="Layout">
              {(["vertical", "horizontal"] as const).map((mode) => (
                <button type="button" key={mode} data-testid={`layout-${scene.id}-${mode}`} aria-pressed={ui.layout === mode} onClick={() => send([patch("/ui/layout", mode)])}>{mode}</button>
              ))}
            </span>
            <label>
              <input type="checkbox" data-testid={`signals-${scene.id}`} checked={ui.showSignals !== false} onChange={(event) => send([patch("/ui/showSignals", event.target.checked)])} />
              Signals
            </label>
          </>
        ) : null}
      </div>
      <HealthGraphCanvas surface={surface} rootId={scene.rootId} theme={theme} onAction={onAction} onToggleCollapse={(key, collapsed) => onLog("action", `${scene.id}: toggle_collapse ${key} ${collapsed}`)} />
      {issues.length > 0 ? (
        <ul data-testid={`issues-${scene.id}`}>{issues.map((issue) => <li key={`${issue.code}${issue.at}`}>{issue.code} · {issue.at} · {issue.message}</li>)}</ul>
      ) : null}
    </section>
  );
}

export function HealthGraphHarness(): JSX.Element {
  const [theme, setTheme] = useState<"light" | "dark">("light");
  const [log, setLog] = useState<{ readonly actions: readonly string[]; readonly patches: readonly string[] }>({ actions: [], patches: [] });
  const onLog = (kind: "patch" | "action", line: string): void =>
    setLog((current) => kind === "action" ? { ...current, actions: [...current.actions, line] } : { ...current, patches: [...current.patches, line] });
  const spelling: Spelling = new URLSearchParams(window.location.search).get("spelling") === "aliases" ? "aliases" : "children";
  const scenes = useMemo(() => scenesOf(spelling), [spelling]);

  return (
    <main className="hgh" data-theme={theme} data-testid="harness" data-spelling={spelling}>
      <header className="hgh__bar">
        <div>
          <h1>Health graph catalog</h1>
          <p>HealthGraphCanvas, HealthEntityNode, HealthSignalRow and HealthRelationshipEdge, patched with A2UI messages.</p>
          <p data-testid="spelling">{spelling === "children" ? "The lists are spelled children." : "The lists are spelled with the aliases nodes and signals."}</p>
        </div>
        <span className="hgh__group" role="group" aria-label="Theme">
          {(["light", "dark"] as const).map((name) => (
            <button type="button" key={name} data-testid={`theme-${name}`} aria-pressed={theme === name} onClick={() => setTheme(name)}>{name}</button>
          ))}
        </span>
      </header>
      {scenes.map((scene) => <SceneView key={scene.id} scene={scene} theme={theme} onLog={onLog} />)}
      <div className="hgh__logs">
        <section aria-label="Actions"><h2>Actions</h2><ol data-testid="action-log">{log.actions.map((line, index) => <li key={index}>{line}</li>)}</ol></section>
        <section aria-label="Patches"><h2>Patches</h2><ol data-testid="patch-log">{log.patches.map((line, index) => <li key={index}>{line}</li>)}</ol></section>
      </div>
    </main>
  );
}
