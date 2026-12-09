// C10: the parametrized tests of the path bindings, the layout and the edges. A2uiProtocolValidatorTests.cs holds the catalog and the reducer.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ReactFlowProvider } from "@xyflow/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  HealthEntityNode,
  HealthGraphCanvas,
  HealthSignalRow,
  StateGlyph,
  activateOnKey,
  type EntityNodeData,
  type HealthGraphCanvasProps,
  type RelationshipEdgeData,
} from "./HealthGraphCanvas";
import { SCENES, SPELLINGS, applyMessage, replay, scenesOf, withAliases, type A2uiMessage, type Scene, type Spelling } from "./HealthGraphHarness";
import {
  DIFF_MARKS,
  GLYPHS,
  HEALTH_STATES,
  ICON_NAMES,
  ICON_SHAPES,
  IMPACTS,
  LAYOUT_MODES,
  ROLLUPS,
  SIGNAL_KINDS,
  SIGNAL_KIND_WORDS,
  VERIFICATIONS,
  VERIFICATION_TOKENS,
  attachmentPoint,
  carriedState,
  collapsedKeys,
  diffTokens,
  edgeAppearance,
  edgePillText,
  edgePorts,
  estimateNodeSize,
  formatSignalValue,
  glyphPaint,
  layoutGraph,
  movementAction,
  neutralTokens,
  pickIcon,
  rollupSentence,
  selectionAction,
  settleOverrides,
  spreadPorts,
  sparkline,
  stateTokens,
  toggleOverride,
  toggleScale,
  tokensFor,
  visibleGraph,
  type CollapseOverrides,
  type GraphEdge,
  type GraphNode,
  type LayoutMode,
  type Point,
  type Rect,
} from "./graphModel";
import { resolveGraphSurface, type GraphComponent, type GraphSurface } from "./resolveGraphSurface";
import { CHILD_SLOTS, slotNames } from "./vocabulary";

const catalog = JSON.parse(readFileSync(new URL("../../../../shared/a2ui/health-builder-catalog.json", import.meta.url), "utf8"));
const css = readFileSync(new URL("./healthGraph.css", import.meta.url), "utf8");

// React Flow is stubbed here. Its stub keeps the props that the canvas hands over, so a test sees the nodes, the edges and the
// callbacks that the canvas gives it. The browser spec proves what React Flow draws from them.
const flow = vi.hoisted(() => ({ rendered: [] as unknown[] }));
vi.mock("@xyflow/react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@xyflow/react")>()),
  ReactFlow: (props: unknown) => {
    flow.rendered.push(props);
    return null;
  },
}));

const part = (id: string, type: string, more: Record<string, unknown> = {}): GraphComponent => ({ id, component: type, ...more });
// The tests write the entity list of a canvas and the signal list of a card as children, the canonical name. A test that takes a spelling
// reads the same components with the aliases nodes and signals in place of children, which the scenes of the harness write too.
const spelled = (spelling: Spelling, components: readonly GraphComponent[]): GraphComponent[] => (spelling === "children" ? [...components] : components.map(withAliases));
const resolveIn = (spelling: Spelling) => (components: readonly GraphComponent[], dataModel: unknown = {}) =>
  resolveGraphSurface({ components: spelled(spelling, components), dataModel }, "root");
const resolve = resolveIn("children");
const canvas = (more: Record<string, unknown>, ...parts: GraphComponent[]): GraphComponent[] => [part("root", "HealthGraphCanvas", { children: [], ...more }), ...parts];
const node = (key: string, label = key, state: GraphNode["state"] = "Healthy", more: Partial<GraphNode> = {}): GraphNode =>
  ({ key, label, state, impact: "Standard", icon: null, badge: null, collapsed: false, showSignals: true, signals: [], ...more });
const edge = (source: string, target: string, more: Partial<GraphEdge> = {}): GraphEdge =>
  ({ id: `${source}>${target}`, source, target, label: "", rollup: null, badge: null, ...more });

/** Every surface that a scene passes through: the start, then the state after each patch. */
function stages(scene: Scene): { id: string; surface: GraphSurface }[] {
  let surface = replay(scene.start);
  return [{ id: "start", surface }, ...scene.steps.map((step) => {
    surface = replay(step.messages(surface), surface);
    return { id: step.id, surface };
  })];
}

// ---- C1, C2, C3: the vocabulary and the fields of the components are those of the catalog ----

describe("C3 the graph reads the vocabulary of the catalog", () => {
  const enumOf = (name: string): string[] => catalog.$defs[name].oneOf[0].enum;

  it.each([
    ["HealthState", HEALTH_STATES],
    ["HealthImpact", IMPACTS],
    ["HealthDiffMark", DIFF_MARKS],
    ["HealthRollup", ROLLUPS],
    ["HealthLayoutMode", LAYOUT_MODES],
    ["HealthIcon", ICON_NAMES],
  ])("C3 %s has the values of the catalog", (name, values) => {
    expect([...values]).toEqual(enumOf(name));
  });

  const problemsOf = (component: GraphComponent): string[] => {
    const definition = catalog.components[component.component];
    if (!definition) return [`${component.component} is not a component`];
    const found: string[] = [];
    for (const key of Object.keys(component).filter((name) => name !== "id"))
      if (!(key in definition.properties)) found.push(`${key} is not a property`);
    for (const key of definition.required as string[]) if (!(key in component)) found.push(`${key} is required`);
    // The catalog says that a list and its alias are not both set, and that a canvas sets one of them, with oneOf and not.
    const rules: { required: string[] }[] = definition.oneOf ?? [];
    if (rules.length > 0 && rules.filter((rule) => rule.required.every((key) => key in component)).length !== 1)
      found.push(`exactly one of ${rules.flatMap((rule) => rule.required).join(" and ")} is required`);
    if (definition.not && (definition.not.required as string[]).every((key) => key in component)) found.push(`${definition.not.required.join(" and ")} cannot be set together`);
    for (const [key, value] of Object.entries(component)) {
      const property = definition.properties[key];
      const target = property?.$ref?.startsWith("#/$defs/") ? catalog.$defs[property.$ref.slice(8)] : property;
      const allowed: string[] | undefined = target?.oneOf?.[0]?.enum ?? target?.enum;
      if (allowed && typeof value === "string" && !allowed.includes(value)) found.push(`${key} cannot be ${value}`);
      if (property?.$ref?.endsWith("ChildList") && !(Array.isArray(value) || (value && typeof value === "object" && "componentId" in value && "path" in value)))
        found.push(`${key} is not a child list`);
    }
    return found;
  };

  it.each([
    ["a node without a label", part("n", "HealthEntityNode"), ["label is required"]],
    ["a node with a position", part("n", "HealthEntityNode", { label: "N", x: 1 }), ["x is not a property"]],
    ["a node with an unknown state", part("n", "HealthEntityNode", { label: "N", state: "Great" }), ["state cannot be Great"]],
    ["a canvas with a string for children", part("n", "HealthGraphCanvas", { children: "a" }), ["children is not a child list"]],
    ["a canvas with a string for nodes", part("n", "HealthGraphCanvas", { nodes: "a" }), ["nodes is not a child list"]],
    ["a canvas that sets children and nodes", part("n", "HealthGraphCanvas", { children: [], nodes: [] }), ["exactly one of children and nodes is required"]],
    ["a canvas that sets neither", part("n", "HealthGraphCanvas", { edges: [] }), ["exactly one of children and nodes is required"]],
    ["a node that sets children and signals", part("n", "HealthEntityNode", { label: "N", children: [], signals: [] }), ["children and signals cannot be set together"]],
    ["a node with a string for signals", part("n", "HealthEntityNode", { label: "N", signals: "a" }), ["signals is not a child list"]],
    ["an edge without a target", part("e", "HealthRelationshipEdge", { source: "a" }), ["target is required"]],
    ["a component the catalog does not have", part("g", "Gauge"), ["Gauge is not a component"]],
  ])("C3 the check of the harness finds %s", (_name, component, expected) => {
    expect(problemsOf(component)).toEqual(expected);
  });

  // The scene that sets both lists at once breaks the rule on purpose. The ambiguous scene is read below.
  it.each(SPELLINGS.flatMap((spelling) => scenesOf(spelling).filter((scene) => scene.id !== "ambiguous").map((scene) => [`${spelling} ${scene.id}`, scene] as const)))(
    "C3 every component of the %s scene is a component of the catalog", (_id, scene) => {
      const messages: A2uiMessage[] = [...scene.start];
      for (const { surface } of stages(scene)) messages.push(...scene.steps.flatMap((step) => step.messages(surface)));
      const components = messages.flatMap((message) => message.createSurface?.components ?? message.updateComponents?.components ?? []);
      expect(components.length).toBeGreaterThan(0);
      expect(components.flatMap((item) => problemsOf(item).map((problem) => `${item.id}: ${problem}`))).toEqual([]);
    });

  it("C3 the check of the harness finds the lists that the ambiguous scene sets twice, and only those", () => {
    const ambiguous = SCENES.find((scene) => scene.id === "ambiguous") as Scene;
    const messages: A2uiMessage[] = [...ambiguous.start];
    for (const { surface } of stages(ambiguous)) messages.push(...ambiguous.steps.flatMap((step) => step.messages(surface)));
    const components = messages.flatMap((message) => message.createSurface?.components ?? message.updateComponents?.components ?? []);
    expect([...new Set(components.flatMap((item) => problemsOf(item).map((problem) => `${item.id}: ${problem}`)))].sort()).toEqual([
      "api: children and signals cannot be set together",
      "root: exactly one of children and nodes is required",
    ]);
  });
});

// ---- C3: @path bindings and templates ----

describe.each(SPELLINGS)("C3 fields take a literal or a @path binding, lists spelled %s", (spelling) => {
  const resolve = resolveIn(spelling);
  const bound = (path: string) => ({ "@path": path });

  it.each([
    ["a literal", "Orders", {}, "Orders"],
    ["an absolute path", bound("/draft/name"), { draft: { name: "Orders" } }, "Orders"],
    ["a path with escaped keys", bound("/draft/a~1b~0c"), { draft: { "a/b~c": "Orders" } }, "Orders"],
    ["a path to a number", bound("/draft/count"), { draft: { count: 3 } }, "3"],
    ["a path to a list item", bound("/draft/names/1"), { draft: { names: ["a", "b"] } }, "b"],
    ["a path that points nowhere", bound("/draft/none"), { draft: {} }, ""],
    ["a path to an object", bound("/draft"), { draft: {} }, ""],
    ["a path with a bad escape", bound("/draft/a~2b"), { draft: {} }, ""],
    ["a path through a prototype key", bound("/draft/__proto__/x"), { draft: {} }, ""],
    ["a path through an inherited key", bound("/draft/constructor"), { draft: {} }, ""],
  ])("C3 a label bound to %s", (_name, label, data, expected) => {
    expect(resolve(canvas({ children: ["n"] }, part("n", "HealthEntityNode", { label })), data).nodes[0]?.label).toBe(expected);
  });

  it("C3 a function call keeps the default and is listed as an issue", () => {
    const graph = resolve(canvas({ children: ["n"] }, part("n", "HealthEntityNode", { label: { "@call": "formatString", args: { value: "x" } } })));
    expect(graph.nodes[0]?.label).toBe("");
    expect(graph.issues.map((issue) => issue.code)).toEqual(["UNSUPPORTED_FUNCTION"]);
  });

  type Read = (graph: ReturnType<typeof resolve>) => unknown;
  const first: (read: (item: GraphNode) => unknown) => Read = (read) => (graph) => read(graph.nodes[0] as GraphNode);

  it.each<[string, Record<string, unknown>, Read, unknown, unknown]>([
    ["entityId", { entityId: bound("/d") }, first((item) => item.key), "web", "web"],
    ["state", { state: bound("/d") }, first((item) => item.state), "Degraded", "Unknown"],
    ["impact", { impact: bound("/d") }, first((item) => item.impact), "Limited", "Standard"],
    ["icon", { icon: bound("/d") }, first((item) => item.icon), "db", null],
    ["badge", { badge: bound("/d") }, first((item) => item.badge), "added", null],
    ["collapsed", { collapsed: bound("/d") }, first((item) => item.collapsed), true, false],
    ["showSignals", { showSignals: bound("/d") }, first((item) => item.showSignals), false, true],
  ])("C3 the %s of a node follows its path, and a wrong value keeps the default", (_name, props, read, value, fallback) => {
    const surface = (data: unknown) => resolve(canvas({ children: ["n"] }, part("n", "HealthEntityNode", { label: "N", ...props })), { d: data });
    expect(read(surface(value))).toEqual(value);
    expect(read(surface("not a valid value"))).toEqual(fallback === "web" ? "not a valid value" : fallback);
    expect(read(surface(undefined))).toEqual(fallback === "web" ? "n" : fallback);
  });

  it.each<[string, Record<string, unknown>, (graph: ReturnType<typeof resolve>) => unknown, unknown, unknown]>([
    ["layoutMode", { layoutMode: bound("/d") }, (graph) => graph.layoutMode, "horizontal", "vertical"],
    ["selectedEntityId", { selectedEntityId: bound("/d") }, (graph) => graph.selectedEntityId, "web", null],
    ["showSignals", { showSignals: bound("/d"), children: ["n"] }, (graph) => graph.nodes[0]?.showSignals, false, true],
  ])("C3 the %s of a canvas follows its path, and a wrong value keeps the default", (_name, props, read, value, fallback) => {
    const surface = (data: unknown) => resolve(canvas({ ...props }, part("n", "HealthEntityNode", { label: "N" })), { d: data });
    expect(read(surface(value))).toEqual(value);
    expect(read(surface(42))).toEqual(_name === "selectedEntityId" ? "42" : fallback);
  });

  it.each<[string, Record<string, unknown>, unknown, unknown]>([
    ["state", { state: bound("/d") }, "Unhealthy", "Unknown"],
    ["value", { value: bound("/d") }, 2.5, null],
    ["series", { series: bound("/d") }, [1, 2, 3], []],
  ])("C3 the %s of a signal row follows its path", (property, props, value, fallback) => {
    const surface = (data: unknown) => resolve(canvas({ children: ["n"] }, part("n", "HealthEntityNode", { label: "N", children: ["s"] }), part("s", "HealthSignalRow", { label: "S", ...props })), { d: data });
    const row = (data: unknown) => (surface(data).nodes[0] as GraphNode).signals[0] as unknown as Record<string, unknown>;
    expect(row(value)[property]).toEqual(value);
    expect(row(undefined)[property]).toEqual(fallback);
  });

  it.each<[string, Record<string, unknown>, unknown, unknown]>([
    ["label", { label: bound("/d") }, "calls", ""],
    ["rollup", { rollup: bound("/d") }, "BestOf", null],
    ["badge", { badge: bound("/d") }, "removed", null],
  ])("C3 the %s of an edge follows its path", (property, props, value, fallback) => {
    const surface = (data: unknown) => resolve(canvas({ children: ["a", "b"], edges: ["e"] }, part("a", "HealthEntityNode", { label: "A" }), part("b", "HealthEntityNode", { label: "B" }), part("e", "HealthRelationshipEdge", { source: "a", target: "b", ...props })), { d: data });
    expect((surface(value).edges[0] as unknown as Record<string, unknown>)[property]).toEqual(value);
    expect((surface(undefined).edges[0] as unknown as Record<string, unknown>)[property]).toEqual(fallback);
  });

  it("C3 a node without fields has the defaults of the catalog", () => {
    expect(resolve(canvas({ children: ["n"] }, part("n", "HealthEntityNode", { label: "N" }))).nodes[0]).toEqual(node("n", "N", "Unknown"));
  });
});

describe.each(SPELLINGS)("C3 child lists are arrays or templates, and nest, lists spelled %s", (spelling) => {
  const resolve = resolveIn(spelling);
  const data = {
    draft: {
      nodes: [
        { id: "web", name: "Web", signals: [{ name: "P95", value: 120 }, { name: "Errors", value: 0 }] },
        { id: "api", name: "API", signals: [] },
      ],
      links: [{ from: "web", to: "api" }],
    },
  };
  const templated = canvas(
    { children: { componentId: "node", path: "/draft/nodes" }, edges: { componentId: "edge", path: "/draft/links" } },
    part("node", "HealthEntityNode", { entityId: { "@path": "id" }, label: { "@path": "name" }, children: { componentId: "row", path: "signals" } }),
    part("row", "HealthSignalRow", { label: { "@path": "name" }, value: { "@path": "value" } }),
    part("edge", "HealthRelationshipEdge", { source: { "@path": "from" }, target: { "@path": "to" } }),
  );

  it("C3 a template makes one card, one row and one edge for each item, and a nested template reads below its item", () => {
    const graph = resolve(templated, data);
    expect(graph.issues).toEqual([]);
    expect(graph.nodes.map((item) => [item.key, item.label, item.signals.map((row) => `${row.label}=${row.value}`)])).toEqual([
      ["web", "Web", ["P95=120", "Errors=0"]],
      ["api", "API", []],
    ]);
    expect(graph.edges.map((item) => `${item.source}>${item.target}`)).toEqual(["web>api"]);
  });

  it("C3 a path that starts with a slash reads the whole data model inside a template", () => {
    const parts = templated.map((item) => (item.id === "node" ? { ...item, label: { "@path": "/draft/title" } } : item));
    expect(resolve(parts, { ...data, draft: { ...data.draft, title: "Shared" } }).nodes.map((item) => item.label)).toEqual(["Shared", "Shared"]);
  });

  it("C23 each slot takes a list or a template on its own, so the entity, edge and signal lists mix", () => {
    const mixed = canvas(
      { children: ["web", "api"], edges: { componentId: "edge", path: "/draft/links" } },
      part("web", "HealthEntityNode", { entityId: "web", label: "Web", children: { componentId: "row", path: "/draft/nodes/0/signals" } }),
      part("api", "HealthEntityNode", { entityId: "api", label: "API", children: ["one"] }),
      part("row", "HealthSignalRow", { label: { "@path": "name" }, value: { "@path": "value" } }),
      part("one", "HealthSignalRow", { label: "One", value: 1 }),
      part("edge", "HealthRelationshipEdge", { source: { "@path": "from" }, target: { "@path": "to" } }),
    );
    const graph = resolve(mixed, data);
    expect(graph.issues).toEqual([]);
    expect(graph.nodes.map((item) => [item.key, item.signals.map((row) => row.label)])).toEqual([["web", ["P95", "Errors"]], ["api", ["One"]]]);
    expect(graph.edges.map((item) => `${item.source}>${item.target}`)).toEqual(["web>api"]);
  });

  it.each([
    ["a template over a path that holds no list", { ...data, draft: { ...data.draft, nodes: { not: "a list" } } }, ["NOT_A_LIST", "UNKNOWN_ENTITY"], 0],
    ["a template over a path that is missing", { draft: {} }, [], 0],
    ["a nested template over a value that is no list", { draft: { nodes: [{ id: "x", name: "X", signals: "none" }], links: [] } }, ["NOT_A_LIST"], 1],
  ])("C3 %s", (_name, model, codes, count) => {
    const graph = resolve(templated, model);
    expect(graph.issues.map((issue) => issue.code)).toEqual(codes);
    expect(graph.nodes).toHaveLength(count);
  });

  it.each([
    ["a node that is not in the surface", canvas({ children: ["ghost"] }), "MISSING_COMPONENT"],
    ["a node of the wrong type", canvas({ children: ["t"] }, part("t", "Text", { text: "x" })), "WRONG_CHILD_TYPE"],
    ["a template of the wrong type", canvas({ children: { componentId: "t", path: "/draft/nodes" } }, part("t", "Text", { text: "x" })), "WRONG_CHILD_TYPE"],
    ["a template that names no component", canvas({ children: { componentId: "ghost", path: "/draft/nodes" } }), "MISSING_COMPONENT"],
    ["a template path that is no pointer", canvas({ children: { componentId: "n", path: "/draft/a~2b" } }, part("n", "HealthEntityNode", { label: "N" })), "BAD_CHILD_LIST"],
    ["a list that is a string", canvas({ children: "n" }), "BAD_CHILD_LIST"],
    ["a template without a path", canvas({ children: { componentId: "n" } }), "BAD_CHILD_LIST"],
  ])("C3 %s is skipped with an issue", (_name, components, code) => {
    const graph = resolve(components, data);
    expect(graph.nodes).toEqual([]);
    expect(graph.issues.map((issue) => issue.code)).toEqual([code]);
  });

  it.each([
    ["a signal that is not in the surface", part("n", "HealthEntityNode", { label: "N", children: ["ghost"] }), "MISSING_COMPONENT"],
    ["a signal of the wrong type", part("n", "HealthEntityNode", { label: "N", children: ["t"] }), "WRONG_CHILD_TYPE"],
    ["a signal list that is a string", part("n", "HealthEntityNode", { label: "N", children: "s" }), "BAD_CHILD_LIST"],
    ["a signal template without a path", part("n", "HealthEntityNode", { label: "N", children: { componentId: "s" } }), "BAD_CHILD_LIST"],
  ])("C3 %s leaves the card without rows and with an issue", (_name, card, code) => {
    const graph = resolve(canvas({ children: ["n"] }, card, part("t", "Text", { text: "x" })), data);
    expect(graph.nodes.map((item) => [item.key, item.signals])).toEqual([["n", []]]);
    expect(graph.issues.map((issue) => issue.code)).toEqual([code]);
  });

  it("C3 a card is named by its entityId, or by its component id, or by the data path of its template item", () => {
    const graph = resolve(canvas(
      { children: ["a", "b", { componentId: "t", path: "/items" }].slice(0, 2) },
      part("a", "HealthEntityNode", { label: "A", entityId: "front" }),
      part("b", "HealthEntityNode", { label: "B" }),
    ));
    expect(graph.nodes.map((item) => item.key)).toEqual(["front", "b"]);
    const listed = resolve(canvas({ children: { componentId: "t", path: "/items" } }, part("t", "HealthEntityNode", { label: "T" })), { items: [1, 2] });
    expect(listed.nodes.map((item) => item.key)).toEqual(["/items/0", "/items/1"]);
  });

  it("C3 a card that appears twice is drawn once, and an edge needs two different cards that exist", () => {
    const graph = resolve(canvas(
      { children: ["a", "a2", "b"], edges: ["ab", "ba", "aa", "ax", "ab2"] },
      part("a", "HealthEntityNode", { label: "A" }),
      part("a2", "HealthEntityNode", { label: "A again", entityId: "a" }),
      part("b", "HealthEntityNode", { label: "B" }),
      part("ab", "HealthRelationshipEdge", { source: "a", target: "b" }),
      part("ba", "HealthRelationshipEdge", { source: "a", target: "b" }),
      part("aa", "HealthRelationshipEdge", { source: "a", target: "a" }),
      part("ax", "HealthRelationshipEdge", { source: "a", target: "ghost" }),
      part("ab2", "HealthRelationshipEdge", { source: "a" }),
    ));
    expect(graph.nodes.map((item) => item.label)).toEqual(["A", "B"]);
    expect(graph.edges.map((item) => item.id)).toEqual(["ab", "ba"]);
    expect(graph.issues.map((issue) => issue.code).sort()).toEqual(["DUPLICATE_ENTITY", "UNKNOWN_ENTITY", "UNKNOWN_ENTITY", "UNKNOWN_ENTITY"]);
  });

  it.each([
    ["the canvas hides the rows", false, undefined, false],
    ["the canvas shows the rows", true, undefined, true],
    ["a card shows its rows although the canvas hides them", false, true, true],
    ["a card hides its rows although the canvas shows them", true, false, false],
  ])("C6 %s", (_name, canvasFlag, nodeFlag, shown) => {
    const graph = resolve(canvas({ children: ["n"], showSignals: canvasFlag }, part("n", "HealthEntityNode", { label: "N", ...(nodeFlag === undefined ? {} : { showSignals: nodeFlag }) })));
    expect(graph.nodes[0]?.showSignals).toBe(shown);
  });

  it.each([
    ["a surface without components", { components: [], dataModel: {} }],
    ["a data model that is null", { components: canvas({ children: { componentId: "n", path: "/x" } }, part("n", "HealthEntityNode", { label: "N" })), dataModel: null }],
    ["a data model that is a string", { components: canvas({ children: { componentId: "n", path: "/x" } }, part("n", "HealthEntityNode", { label: "N" })), dataModel: "x" }],
    ["lists that are numbers and nulls", { components: canvas({ children: [1, null, {}], edges: 5 }), dataModel: {} }],
    ["a card whose signals are an object", { components: canvas({ children: ["n"] }, part("n", "HealthEntityNode", { label: { a: 1 }, children: { x: 1 }, state: 7 })), dataModel: {} }],
    ["a root that is not a graph", { components: [part("root", "Text", { text: "x" })], dataModel: {} }],
  ])("C3 never throws on %s", (_name, surface) => {
    const graph = resolveGraphSurface({ ...surface, components: spelled(spelling, surface.components) }, "root");
    expect(Array.isArray(graph.nodes) && Array.isArray(graph.edges) && Array.isArray(graph.issues)).toBe(true);
  });
});

describe("C23 C26 the entity list and the signal list are children, or their aliases, and never both", () => {
  const direct = (components: GraphComponent[], dataModel: unknown = {}) => resolveGraphSurface({ components, dataModel }, "root");
  const card = (id: string, more: Record<string, unknown> = {}) => part(id, "HealthEntityNode", { label: id.toUpperCase(), ...more });
  const row = (id: string) => part(id, "HealthSignalRow", { label: id });

  it("C23 the slots of the resolver are the child lists of the catalog, with the same alias and the same rule", () => {
    for (const [name, slots] of Object.entries(CHILD_SLOTS)) {
      const properties = catalog.components[name].properties as Record<string, { $ref?: string }>;
      const lists = Object.keys(properties).filter((key) => properties[key]?.$ref?.endsWith("/$defs/ChildList"));
      expect(lists.sort(), name).toEqual(slots.flatMap(slotNames).sort());
      for (const slot of slots.filter((item) => item.alias !== undefined)) {
        const both = [slot.property, slot.alias];
        // A required list is set by one of the two. An optional list is not set by both.
        if (slot.required) expect(catalog.components[name].oneOf, name).toEqual(both.map((key) => ({ required: [key] })));
        else expect(catalog.components[name].not, name).toEqual({ required: both });
      }
    }
    const withLists = Object.entries(catalog.components).filter(([, definition]) =>
      Object.values((definition as { properties?: Record<string, { $ref?: string }> }).properties ?? {}).some((property) => property.$ref?.endsWith("/$defs/ChildList"))).map(([name]) => name);
    expect(withLists.sort()).toEqual([...Object.keys(CHILD_SLOTS), "Column", "List", "Row"].sort());
  });

  it.each([["children"], ["nodes"]])("C23 a canvas lists its cards in %s, by component ids and by a template", (list) => {
    const byIds = direct([part("root", "HealthGraphCanvas", { [list]: ["a", "b"] }), card("a"), card("b")]);
    const byTemplate = direct([part("root", "HealthGraphCanvas", { [list]: { componentId: "a", path: "/items" } }), card("a")], { items: [1, 2] });
    expect(byIds.nodes.map((item) => item.key)).toEqual(["a", "b"]);
    expect(byTemplate.nodes.map((item) => item.key)).toEqual(["/items/0", "/items/1"]);
    expect([...byIds.issues, ...byTemplate.issues]).toEqual([]);
  });

  it.each([["children"], ["signals"]])("C23 a card lists its rows in %s, by component ids and by a template", (list) => {
    const byIds = direct([part("root", "HealthGraphCanvas", { children: ["a"] }), card("a", { [list]: ["s", "t"] }), row("s"), row("t")]);
    const byTemplate = direct([part("root", "HealthGraphCanvas", { children: ["a"] }), card("a", { [list]: { componentId: "s", path: "/rows" } }), row("s")], { rows: [1, 2, 3] });
    expect(byIds.nodes[0]?.signals.map((item) => item.label)).toEqual(["s", "t"]);
    expect(byTemplate.nodes[0]?.signals.map((item) => item.id)).toEqual(["s/rows/0", "s/rows/1", "s/rows/2"]);
    expect([...byIds.issues, ...byTemplate.issues]).toEqual([]);
  });

  it.each([
    ["a canvas that sets children and nodes", [part("root", "HealthGraphCanvas", { children: ["a"], nodes: ["a"] }), card("a")], "LIST_CONFLICT", "root/nodes", 0],
    ["a canvas that sets different children and nodes", [part("root", "HealthGraphCanvas", { children: ["a"], nodes: ["b"] }), card("a"), card("b")], "LIST_CONFLICT", "root/nodes", 0],
    ["a canvas that sets a template in children and a list in nodes", [part("root", "HealthGraphCanvas", { children: { componentId: "a", path: "/items" }, nodes: ["a"] }), card("a")], "LIST_CONFLICT", "root/nodes", 0],
    ["a canvas that sets neither", [part("root", "HealthGraphCanvas", {}), card("a")], "MISSING_LIST", "root", 0],
    ["a canvas that sets only its edges", [part("root", "HealthGraphCanvas", { edges: [] }), card("a")], "MISSING_LIST", "root", 0],
  ])("C26 %s draws no card, and lists the problem", (_name, components, code, at, count) => {
    const graph = direct(components, { items: [1] });
    expect(graph.nodes).toHaveLength(count);
    expect(graph.issues.map((issue) => [issue.code, issue.at])).toEqual([[code, at]]);
    expect(graph.issues[0]?.message).toContain(code === "LIST_CONFLICT" ? "alias 'nodes'" : "'children' is not set");
  });

  it.each([
    ["a card that sets children and signals", card("a", { children: ["s"], signals: ["s"] })],
    ["a card that sets different children and signals", card("a", { children: ["s"], signals: ["t"] })],
    ["a card that sets a template in children and a list in signals", card("a", { children: { componentId: "s", path: "/rows" }, signals: ["s"] })],
  ])("C26 %s keeps its card, draws none of its rows, and lists the problem", (_name, entity) => {
    const graph = direct([part("root", "HealthGraphCanvas", { children: ["a"] }), entity, row("s"), row("t")], { rows: [1] });
    expect(graph.nodes.map((item) => [item.key, item.signals])).toEqual([["a", []]]);
    expect(graph.issues.map((issue) => [issue.code, issue.at])).toEqual([["LIST_CONFLICT", "a/signals"]]);
    expect(graph.issues[0]?.message).toContain("alias 'signals'");
  });

  it("C26 a card without a list has no rows and no issue", () => {
    const graph = direct([part("root", "HealthGraphCanvas", { children: ["a"] }), card("a")]);
    expect(graph.nodes.map((item) => [item.key, item.signals])).toEqual([["a", []]]);
    expect(graph.issues).toEqual([]);
  });

  it("C26 a patch that mends the list brings the cards back", () => {
    const broken = [part("root", "HealthGraphCanvas", { children: ["a"], nodes: ["a"] }), card("a")];
    const mended = broken.map((item) => (item.id === "root" ? part("root", "HealthGraphCanvas", { children: ["a"] }) : item));
    expect([direct(broken).nodes.length, direct(mended).nodes.length, direct(mended).issues.length]).toEqual([0, 1, 0]);
  });
});

describe.each(SPELLINGS)("C3 the select action reads its context from the data model, lists spelled %s", (spelling) => {
  const resolve = resolveIn(spelling);

  it.each([
    ["an event with a literal and a bound context", { event: { name: "select", context: { scene: "a", user: { "@path": "/ui/user" } } } }, { name: "select", context: { scene: "a", user: "ann" } }],
    ["an event without a context", { event: { name: "select" } }, { name: "select", context: {} }],
    ["no action", undefined, null],
    ["an action that calls a function", { functionCall: { "@call": "openUrl" } }, null],
  ])("C3 %s", (_name, selectAction, expected) => {
    expect(resolve(canvas({ selectAction }), { ui: { user: "ann" } }).selectAction).toEqual(expected);
  });

  it.each([
    ["with an action", { name: "select", context: { scene: "a" } }, { name: "select", sourceComponentId: "root", context: { scene: "a", entityId: "web" } }],
    ["without an action", null, null],
  ])("C5 an entity is selected %s", (_name, declared, expected) => {
    expect(selectionAction("root", declared, "web")).toEqual(expected);
  });
});

// ---- C8: patches ----

describe("C8 the data model of a patch is written below its path", () => {
  const start: GraphSurface = { components: [], dataModel: { list: [{ id: 1 }, { id: 2 }], a: { b: 1 } } };
  const write = (path: string, value: unknown): A2uiMessage => ({ version: "1.0", updateDataModel: { surfaceId: "s", path, value } });

  it.each([
    ["a key is set", write("/a/b", 2), { list: [{ id: 1 }, { id: 2 }], a: { b: 2 } }],
    ["a key below a missing key is created", write("/c/d", 1), { list: [{ id: 1 }, { id: 2 }], a: { b: 1 }, c: { d: 1 } }],
    ["a list item is replaced", write("/list/0/id", 9), { list: [{ id: 9 }, { id: 2 }], a: { b: 1 } }],
    ["a list gets an item at the end", write("/list/-", { id: 3 }), { list: [{ id: 1 }, { id: 2 }, { id: 3 }], a: { b: 1 } }],
    ["a null removes a list item", write("/list/0", null), { list: [{ id: 2 }], a: { b: 1 } }],
    ["a null removes a key", write("/a/b", null), { list: [{ id: 1 }, { id: 2 }], a: {} }],
    ["escaped keys are unescaped", write("/x~1y~0z", 1), { list: [{ id: 1 }, { id: 2 }], a: { b: 1 }, "x/y~z": 1 }],
  ])("C8 %s", (_name, message, expected) => {
    expect(applyMessage(start, message).dataModel).toEqual(expected);
    expect(start.dataModel).toEqual({ list: [{ id: 1 }, { id: 2 }], a: { b: 1 } });
  });

  it("C8 a component update replaces the component with its id and adds the new ones in order", () => {
    const before: GraphSurface = { components: [part("a", "Text", { text: "1" }), part("b", "Text", { text: "2" })], dataModel: {} };
    const next = applyMessage(before, { version: "1.0", updateComponents: { surfaceId: "s", components: [part("b", "Text", { text: "3" }), part("c", "Text", { text: "4" })] } });
    expect(next.components.map((item) => `${item.id}:${item.text}`)).toEqual(["a:1", "b:3", "c:4"]);
  });
});

/** The graph without ids: a component and a data path name the same graph differently. */
const shape = (graph: ReturnType<typeof resolveGraphSurface>) => ({
  nodes: graph.nodes.map((item) => ({ ...item, signals: item.signals.map(({ id: _id, ...row }) => row) })),
  edges: graph.edges.map(({ id: _id, ...link }) => link),
});

describe.each(SPELLINGS)("C8 live patches add, move, reparent, remove, collapse and update, lists spelled %s", (spelling) => {
  const [staticScene, templatedScene] = scenesOf(spelling) as readonly [Scene, Scene, Scene, Scene];
  const staticStages = stages(staticScene);
  const templatedStages = stages(templatedScene);
  const at = (surface: GraphSurface) => resolveGraphSurface(surface, "root");
  const edgeOf = (graph: ReturnType<typeof at>, source: string, target: string) => graph.edges.find((item) => item.source === source && item.target === target);

  const effects: Record<string, (graph: ReturnType<typeof at>, before: ReturnType<typeof at>) => void> = {
    add: (graph) => {
      expect(graph.nodes.map((item) => item.key)).toContain("payments");
      expect(edgeOf(graph, "checkout", "payments")?.label).toBe("charges");
    },
    move: (graph, before) => {
      expect(graph.nodes).toHaveLength(before.nodes.length);
      expect(graph.edges.map((item) => item.target).slice(2, 5)).toEqual(["queue", "web", "api"]);
    },
    reparent: (graph) => {
      expect(edgeOf(graph, "checkout", "cache")?.label).toBe("sessions");
      expect(edgeOf(graph, "search", "cache")).toBeUndefined();
    },
    remove: (graph) => {
      expect(graph.nodes.map((item) => item.key)).not.toContain("queue");
      expect(graph.edges.filter((item) => item.target === "queue")).toEqual([]);
    },
    state: (graph) => {
      const db = graph.nodes.find((item) => item.key === "db") as GraphNode;
      expect([db.state, ...db.signals.map((row) => row.state)]).toEqual(["Healthy", "Healthy", "Healthy"]);
    },
    signal: (graph) => expect(graph.nodes.find((item) => item.key === "web")?.signals.map((row) => row.label)).toEqual(["P95 latency", "Availability", "HTTP 5xx"]),
    label: (graph) => {
      expect(graph.nodes.find((item) => item.key === "shop")?.label).toBe("Contoso Shop EU");
      expect(edgeOf(graph, "shop", "checkout")).toMatchObject({ label: "customer orders", rollup: "BestOf" });
    },
    collapse: (graph) => expect(graph.nodes.find((item) => item.key === "checkout")?.collapsed).toBe(true),
    removeSignal: (graph) => expect(graph.nodes.find((item) => item.key === "web")?.signals.map((row) => row.label)).toEqual(["P95 latency", "HTTP 5xx"]),
    deleted: (graph) => {
      const payments = graph.nodes.find((item) => item.key === "payments") as GraphNode;
      expect([payments.state, ...payments.signals.map((row) => row.state)]).toEqual(["Deleted", "Deleted"]);
    },
    removeEdge: (graph) => {
      expect(edgeOf(graph, "search", "index")).toBeUndefined();
      expect(graph.edges).toHaveLength(7);
    },
  };

  it.each(staticScene.steps.map((step, index) => [step.id, index] as const))("C8 the %s patch changes the static graph as it says", (id, index) => {
    const before = at((staticStages[index] as { surface: GraphSurface }).surface);
    const after = at((staticStages[index + 1] as { surface: GraphSurface }).surface);
    expect(after.issues).toEqual([]);
    expect(shape(after)).not.toEqual(shape(before));
    (effects[id] as (a: typeof after, b: typeof before) => void)(after, before);
  });

  it.each(staticStages.map((stage, index) => [stage.id, index] as const))("C8 after the %s patch the templated graph is the static graph", (_id, index) => {
    const fromComponents = at((staticStages[index] as { surface: GraphSurface }).surface);
    const fromData = at((templatedStages[index] as { surface: GraphSurface }).surface);
    expect(fromData.issues).toEqual([]);
    expect(shape(fromData)).toEqual(shape(fromComponents));
  });

  it("C8 a patch of the data changes a templated graph and leaves its components alone", () => {
    const components = (templatedStages[0] as { surface: GraphSurface }).surface.components;
    for (const stage of templatedStages) expect(stage.surface.components).toBe(components);
  });

  it("C8 a removed card leaves no component behind in the graph, whatever the surface still holds", () => {
    const last = (staticStages.at(-1) as { surface: GraphSurface }).surface;
    expect(last.components.some((item) => item.id === "queue")).toBe(true);
    expect(at(last).nodes.map((item) => item.key)).not.toContain("queue");
  });
});

// ---- C18: one signal row or one edge ----

describe.each(SPELLINGS)("C18 a patch that removes one signal row or one edge removes that item only, lists spelled %s", (spelling) => {
  const partsOf = (graph: ReturnType<typeof resolveGraphSurface>) => ({
    cards: graph.nodes.map((item) => item.key),
    rows: graph.nodes.flatMap((item) => item.signals.map((row) => `${item.key}/${row.label}`)),
    edges: graph.edges.map((item) => `${item.source}>${item.target}`),
  });

  it.each<[string, string, string[], string[]]>([
    ["removeSignal", "static", ["web/Availability"], []],
    ["removeSignal", "templated", ["web/Availability"], []],
    ["removeEdge", "static", [], ["search>index"]],
    ["removeEdge", "templated", [], ["search>index"]],
  ])("C18 the %s patch of the %s graph", (id, sceneId, goneRows, goneEdges) => {
    const all = stages(scenesOf(spelling).find((item) => item.id === sceneId) as Scene);
    const at = all.findIndex((stage) => stage.id === id);
    const before = partsOf(resolveGraphSurface((all[at - 1] as { surface: GraphSurface }).surface, "root"));
    const after = partsOf(resolveGraphSurface((all[at] as { surface: GraphSurface }).surface, "root"));
    expect(after.cards).toEqual(before.cards);
    expect(after.rows).toEqual(before.rows.filter((row) => !goneRows.includes(row)));
    expect(after.edges).toEqual(before.edges.filter((link) => !goneEdges.includes(link)));
    expect(before.rows.length - after.rows.length + before.edges.length - after.edges.length).toBe(1);
  });
});

// ---- C8: layout ----

describe("C8 the layout places the cards apart, along the direction, in the order of the edges", () => {
  const sized = (nodes: readonly GraphNode[]) => new Map(nodes.map((item) => [item.key, estimateNodeSize(item, false)] as const));
  const rectOf = (layout: ReturnType<typeof layoutGraph>, nodes: readonly GraphNode[], key: string): Rect => ({ ...(layout.positions.get(key) as Rect), ...(sized(nodes).get(key) as Rect) });
  const overlap = (a: Rect, b: Rect): boolean => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
  // The ambiguous scene draws no card in two of its stages, and its issues are read below.
  const cases = SPELLINGS.flatMap((spelling) => scenesOf(spelling).filter((scene) => scene.id !== "ambiguous").flatMap((scene) =>
    stages(scene).flatMap((stage) => LAYOUT_MODES.map((mode) => [`${spelling} ${scene.id} after ${stage.id}`, stage.surface, mode] as const))));

  it.each(cases)("C8 %s, %s: no two cards overlap and every edge runs along the layout", (_name, surface, mode) => {
    const graph = resolveGraphSurface(surface, "root");
    const visible = visibleGraph(graph.nodes, graph.edges, new Set(graph.nodes.filter((item) => item.collapsed).map((item) => item.key)));
    const layout = layoutGraph(visible.nodes, visible.edges, sized(visible.nodes), mode);
    const rects = new Map(visible.nodes.map((item) => [item.key, rectOf(layout, visible.nodes, item.key)] as const));
    for (const [index, a] of [...rects.values()].entries())
      for (const b of [...rects.values()].slice(index + 1)) expect(overlap(a, b)).toBe(false);
    for (const link of visible.edges) {
      const parent = rects.get(link.source) as Rect;
      const child = rects.get(link.target) as Rect;
      expect(mode === "vertical" ? child.y : child.x).toBeGreaterThanOrEqual(mode === "vertical" ? parent.y + parent.height : parent.x + parent.width);
    }
    expect(layout.width).toBeGreaterThan(0);
  });

  const star = (order: string[]) => ({ nodes: ["r", "a", "b", "c"].map((key) => node(key)), edges: order.map((key) => edge("r", key)) });

  it.each<[string, LayoutMode, string[]]>([
    ["the children of a parent in the order of its edges, left to right", "vertical", ["a", "b", "c"]],
    ["the children of a parent in the order of its edges, left to right, whatever the order", "vertical", ["c", "a", "b"]],
    ["the children of a parent in the order of its edges, top to bottom", "horizontal", ["b", "c", "a"]],
  ])("C8 the layout puts %s", (_name, mode, order) => {
    const { nodes, edges } = star(order);
    const layout = layoutGraph(nodes, edges, sized(nodes), mode);
    const along = (key: string): number => (layout.positions.get(key) as { x: number; y: number })[mode === "vertical" ? "x" : "y"];
    expect(order.map((key) => along(key))).toEqual([...order.map((key) => along(key))].sort((a, b) => a - b));
  });

  it("C8 a layout is the same each time, keeps its input and ignores an edge to nothing or a cycle", () => {
    const nodes = ["a", "b", "c"].map((key) => node(key));
    const edges = [edge("a", "b"), edge("b", "c"), edge("c", "a"), edge("a", "ghost"), edge("a", "a")];
    const sizes = sized(nodes);
    const before = JSON.stringify([...sizes]);
    const one = layoutGraph(nodes, edges, sizes, "vertical");
    expect([...one.positions]).toEqual([...layoutGraph(nodes, edges, sizes, "vertical").positions]);
    expect(JSON.stringify([...sizes])).toBe(before);
    expect(one.positions.size).toBe(3);
  });

  it("C8 cards of one rank share their top in vertical, although their heights differ", () => {
    const nodes = [node("r"), node("a", "A", "Healthy", { signals: [{ id: "s", label: "S", state: "Healthy", value: 1, series: [] }, { id: "t", label: "T", state: "Healthy", value: 2, series: [] }] }), node("b")];
    const layout = layoutGraph(nodes, [edge("r", "a"), edge("r", "b")], sized(nodes), "vertical");
    expect((layout.positions.get("a") as { y: number }).y).toBe((layout.positions.get("b") as { y: number }).y);
  });

  it.each([
    ["a name of one line", node("a", "Web"), 54],
    ["a name of three lines", node("a", "Orders processing and fulfilment service"), 20 + 17 * 3],
    ["a limited impact adds a chip", node("a", "Web", "Healthy", { impact: "Limited" }), 54 + 26],
    ["signal rows add a row each", node("a", "Web", "Healthy", { signals: [{ id: "s", label: "S", state: "Healthy", value: 1, series: [] }, { id: "t", label: "T", state: "Healthy", value: 1, series: [] }] }), 54 + 16 + 44],
    ["hidden signal rows add nothing", node("a", "Web", "Healthy", { showSignals: false, signals: [{ id: "s", label: "S", state: "Healthy", value: 1, series: [] }] }), 54],
  ])("C5 the card of %s is estimated with the height of its parts", (_name, item, height) => {
    expect(estimateNodeSize(item, false)).toEqual({ width: 260, height: expect.closeTo(height, 0) });
    expect(estimateNodeSize(item, true).height).toBe(estimateNodeSize(item, false).height + 28);
  });
});

// ---- C7: edge ports and the style of an edge ----

describe("C7 edges leave and arrive in lanes that keep their order", () => {
  const rect = (x: number, y: number, width = 260, height = 90): Rect => ({ x, y, width, height });

  it.each<[string, [string, Rect][], Record<string, number>]>([
    ["one edge is in the middle", [["a", rect(0, 200)]], { a: 0 }],
    ["three edges are -1, 0 and 1", [["a", rect(0, 200)], ["b", rect(300, 200)], ["c", rect(600, 200)]], { a: -1, b: 0, c: 1 }],
    ["the order of the cards at the other end gives the order of the lanes", [["a", rect(600, 200)], ["b", rect(0, 200)], ["c", rect(300, 200)]], { a: 1, b: -1, c: 0 }],
    ["cards at the same place are told apart by their distance along the side, then by id", [["b", rect(0, 300)], ["a", rect(0, 300)], ["c", rect(0, 200)]], { c: -1, a: 0, b: 1 }],
  ])("C7 on a bottom side %s", (_name, ends, lanes) => {
    expect(Object.fromEntries(spreadPorts("bottom", ends.map(([id, other]) => ({ id, other }))))).toEqual(lanes);
  });

  it("C7 on a right side the lanes follow the order from top to bottom", () => {
    const lanes = spreadPorts("right", [{ id: "low", other: rect(500, 400) }, { id: "high", other: rect(500, 0) }]);
    expect([lanes.get("high"), lanes.get("low")]).toEqual([-0.5, 0.5]);
  });

  it.each<[LayoutMode, string, string]>([
    ["vertical", "bottom", "top"],
    ["horizontal", "right", "left"],
  ])("C7 in %s an edge leaves a %s side and arrives at a %s side", (mode, from, to) => {
    const rects = new Map([["p", rect(0, 0)], ["a", rect(0, 200)], ["b", rect(300, 200)], ["c", rect(600, 200)]]);
    const ports = edgePorts([{ id: "pa", source: "p", target: "a" }, { id: "pb", source: "p", target: "b" }, { id: "pc", source: "p", target: "c" }, { id: "gone", source: "p", target: "ghost" }], rects, mode);
    expect([...ports.keys()]).toEqual(["pa", "pb", "pc"]);
    expect(ports.get("pb")).toMatchObject({ sourceSide: from, targetSide: to, sourceLane: 0, targetLane: 0, sourceLaneCount: 3, targetLaneCount: 1 });
    expect([ports.get("pa")?.sourceLane, ports.get("pb")?.sourceLane, ports.get("pc")?.sourceLane]).toEqual([-1, 0, 1]);
  });

  const box = rect(100, 200, 260, 90);
  it.each<[string, Parameters<typeof attachmentPoint>[1], number, number, { x: number; y: number }]>([
    ["the middle of the top", "top", 0, 1, { x: 230, y: 200 }],
    ["the middle of the bottom", "bottom", 0, 1, { x: 230, y: 290 }],
    ["the middle of the left", "left", 0, 1, { x: 100, y: 245 }],
    ["the middle of the right", "right", 0, 1, { x: 360, y: 245 }],
    ["the left lane of two", "bottom", -0.5, 2, { x: 222, y: 290 }],
    ["the right lane of two", "bottom", 0.5, 2, { x: 238, y: 290 }],
    ["the outer lane of many, pressed inside the corner", "bottom", 8, 17, { x: 342, y: 290 }],
    ["a lane on a short side, pressed inside the corner", "left", 3, 7, { x: 100, y: 245 + 27 }],
  ])("C7 a port at %s is on the border of the card", (_name, side, lane, count, expected) => {
    expect(attachmentPoint(box, side, lane, count)).toEqual(expected);
  });

  it.each<[string, Parameters<typeof edgeAppearance>, Partial<ReturnType<typeof edgeAppearance>>]>([
    ["a healthy child", ["Healthy", "Standard", null], { stroke: stateTokens.Healthy.line, width: 1.6, dash: undefined, cap: "butt" }],
    ["a degraded child", ["Degraded", "Standard", null], { stroke: stateTokens.Degraded.line, width: 2 }],
    ["an unhealthy child, heavier", ["Unhealthy", "Standard", null], { stroke: stateTokens.Unhealthy.line, width: 2.4 }],
    ["an unknown child, dashed", ["Unknown", "Standard", null], { stroke: stateTokens.Unknown.line, dash: "4 3" }],
    ["an unhealthy child of limited impact carries Degraded, dashed", ["Unhealthy", "Limited", null], { stroke: stateTokens.Degraded.line, dash: "6 4", cap: "butt" }],
    ["a healthy child of limited impact stays healthy, dashed", ["Healthy", "Limited", null], { stroke: stateTokens.Healthy.line, dash: "6 4" }],
    ["a suppressed child carries nothing, so its line is neutral and dotted", ["Unhealthy", "Suppressed", null], { stroke: neutralTokens.edge, width: 1.4, dash: "1.5 4", cap: "round" }],
    ["an added relationship has the colour of the diff", ["Healthy", "Standard", "added"], { stroke: diffTokens.added.line, width: 2.6, dash: undefined }],
    ["a removed relationship is dashed and grey", ["Unhealthy", "Standard", "removed"], { stroke: diffTokens.removed.line, dash: "3 3" }],
    ["a changed relationship keeps the health of its child", ["Degraded", "Standard", "changed"], { stroke: stateTokens.Degraded.line }],
  ])("C7 the line to %s", (_name, args, expected) => {
    expect(edgeAppearance(...args)).toMatchObject(expected);
  });

  it.each<[string, Parameters<typeof carriedState>, string | null]>([
    ["standard passes the state on", ["Unhealthy", "Standard"], "Unhealthy"],
    ["limited caps Unhealthy", ["Unhealthy", "Limited"], "Degraded"],
    ["limited keeps the rest", ["Unknown", "Limited"], "Unknown"],
    ["suppressed carries nothing", ["Unhealthy", "Suppressed"], null],
  ])("C7 an impact: %s", (_name, args, expected) => {
    expect(carriedState(...args)).toBe(expected);
  });

  it.each<[string, GraphNode, GraphNode, GraphEdge["rollup"], string, string]>([
    ["a standard child", node("p", "Shop"), node("c", "API", "Degraded"), null, "API is Degraded. For Shop it counts as Degraded.", "API"],
    ["a limited child with a rollup", node("p", "Shop"), node("c", "DB", "Unhealthy", { impact: "Limited" }), "BestOf", "DB is Unhealthy. For Shop it counts as Degraded. Shop rolls up its children as best of.", "DB"],
    ["a suppressed child", node("p", "Shop"), node("c", "Cache", "Healthy", { impact: "Suppressed" }), "MinHealthy", "Cache is Healthy. For Shop it does not count. Shop rolls up its children as min healthy.", "Cache"],
  ])("C7 the sentence of %s tells what the parent receives", (_name, parent, child, rollup, sentence) => {
    expect(rollupSentence(parent, child, rollup)).toBe(sentence);
  });

  it.each<[string, Partial<GraphEdge>, string]>([
    ["nothing", {}, ""],
    ["a label", { label: "calls" }, "calls"],
    ["a rollup", { rollup: "WorstOf" }, "Worst of"],
    ["a label and a rollup", { label: "calls", rollup: "MaxNotHealthy" }, "calls · Max not healthy"],
  ])("C7 the pill of an edge with %s", (_name, more, text) => {
    expect(edgePillText(edge("a", "b", more))).toBe(text);
  });
});

// ---- C6: sparkline and values ----

describe("C6 the sparkline is the line of the series in a small box", () => {
  it.each([
    ["no values", [], { d: "", marker: null }],
    ["only values that are no numbers", [Number.NaN, Infinity], { d: "", marker: null }],
    ["one value, a dot at the end of the line", [5], { d: "M54 7h0", marker: { x: 54, y: 7 } }],
    ["a flat line runs through the middle", [3, 3, 3], { d: "M0 7L27 7L54 7", marker: { x: 54, y: 7 } }],
    ["a rise goes from the bottom to the top", [0, 10], { d: "M0 12.5L54 1.5", marker: { x: 54, y: 1.5 } }],
    ["a fall goes from the top to the bottom", [10, 0], { d: "M0 1.5L54 12.5", marker: { x: 54, y: 12.5 } }],
    ["values that are no numbers are left out", [0, Number.NaN, 10], { d: "M0 12.5L54 1.5", marker: { x: 54, y: 1.5 } }],
    ["a negative series", [-10, -5, 0], { d: "M0 12.5L27 7L54 1.5", marker: { x: 54, y: 1.5 } }],
  ])("C6 %s", (_name, values, expected) => {
    expect(sparkline(values)).toEqual(expected);
  });

  it("C6 the line stays inside its box", () => {
    const { d } = sparkline([3, 9, 1, 7, 4, 8, 2]);
    for (const [x, y] of [...d.matchAll(/[ML](-?[\d.]+) (-?[\d.]+)/g)].map((match) => [Number(match[1]), Number(match[2])]))
      expect([x, y]).toSatisfy(([px, py]: number[]) => px >= 0 && px <= 56 && py >= 1.5 && py <= 12.5);
  });

  it.each([
    ["null has no text", null, ""],
    ["text stays", "120 ms", "120 ms"],
    ["an integer stays", 412, "412"],
    ["a fraction of a number above one has three decimals", 2.4137, "2.414"],
    ["a fraction below one has three digits", 0.123456, "0.123"],
    ["a long fraction does not run on", 4.090909090909091, "4.091"],
  ])("C6 a value: %s", (_name, value, text) => {
    expect(formatSignalValue(value)).toBe(text);
  });
});

// ---- C5: palette, glyphs, icons ----

describe("C5 a state has a colour, a word and a shape of its own", () => {
  it("C5 every state has its own shape, its own word and a tint without alpha", () => {
    const tokens = HEALTH_STATES.map((state) => stateTokens[state]);
    expect(new Set(tokens.map((token) => token.shape)).size).toBe(HEALTH_STATES.length);
    expect(new Set(tokens.map((token) => token.word)).size).toBe(HEALTH_STATES.length);
    expect(stateTokens.Unknown.dashed).toBe(true);
    expect(tokens.filter((token) => token.dashed)).toHaveLength(1);
  });

  const declared = new Map([...css.matchAll(/^\s*--(hg-[a-z-]+):\s*light-dark\(\s*([^,]+?)\s*,\s*([^)]+?)\s*\);/gm)].map((match) => [match[1] as string, [match[2], match[3]] as const]));
  const referenced = (text: string): string[] => [...text.matchAll(/var\(--(hg-[a-z-]+)\)/g)].map((match) => match[1] as string);

  it.each([
    ["the tokens of the states", JSON.stringify(stateTokens)],
    ["the neutral tokens", JSON.stringify(neutralTokens)],
    ["the tokens of the diff", JSON.stringify(diffTokens)],
    ["the stylesheet", css],
  ])("C5 every custom property of %s has a light and a dark value", (_name, text) => {
    const names = referenced(text);
    expect(names.length).toBeGreaterThan(0);
    expect(names.filter((name) => !declared.has(name))).toEqual([]);
  });

  it.each(HEALTH_STATES)("C5 the tint of %s is an opaque colour in both themes", (state) => {
    const [light, dark] = declared.get(`hg-${state.toLowerCase()}-fill`) as readonly [string, string];
    expect([light, dark]).toEqual([expect.stringMatching(/^#[0-9a-f]{6}$/), expect.stringMatching(/^#[0-9a-f]{6}$/)]);
  });

  it.each(["added", "changed", "removed"])("C5 the tint of a %s badge is an opaque colour in both themes", (mark) => {
    const [light, dark] = declared.get(`hg-${mark}-tint`) as readonly [string, string];
    expect([light, dark]).toEqual([expect.stringMatching(/^#[0-9a-f]{6}$/), expect.stringMatching(/^#[0-9a-f]{6}$/)]);
  });

  it.each(HEALTH_STATES)("C5 the glyph of %s is hidden from assistive technology and stays in its box", (state) => {
    const markup = renderToStaticMarkup(createElement(StateGlyph, { state, size: 12 }));
    expect(markup).toContain('aria-hidden="true"');
    expect(markup).toContain('focusable="false"');
    expect(markup).toContain(`data-shape="${stateTokens[state].shape}"`);
    expect(markup).not.toContain("<title");
    const shape = GLYPHS[stateTokens[state].shape];
    expect(shape.length).toBeGreaterThan(0);
    for (const { attrs } of shape) {
      for (const key of ["r", "cy", "x", "y"] as const)
        if (typeof attrs[key] === "number") expect(Math.abs(attrs[key] as number)).toBeLessThanOrEqual(8);
      for (const number of String(attrs.d ?? "").match(/-?\d+(\.\d+)?/g) ?? []) expect(Math.abs(Number(number))).toBeLessThanOrEqual(8);
    }
  });

  it("C5 a state that no one knows is drawn as Unknown", () => {
    expect(renderToStaticMarkup(createElement(StateGlyph, { state: "Great" }))).toContain('data-shape="ring"');
  });

  it("C5 every icon of the catalog has a drawing", () => {
    for (const name of ICON_NAMES) expect(ICON_SHAPES[name].length).toBeGreaterThan(0);
  });

  it.each<[string, string]>([
    ["Contoso root", "root"],
    ["Front door", "web"],
    ["Orders API", "bolt"],
    ["Session cache", "cache"],
    ["Orders database", "db"],
    ["Payments queue", "queue"],
    ["Search index", "analytics"],
    ["Key vault", "shield"],
    ["Worker", "app"],
    ["Checkout flow", "flow"],
    ["Something else", "cube"],
  ])("C5 the card named %s has the icon %s", (label, icon) => {
    expect(pickIcon(label)).toBe(icon);
  });
});

// ---- C8: collapse ----

describe("C8 a collapsed card hides its descendants and counts them", () => {
  const nodes = ["r", "a", "b", "c", "d", "e"].map((key, index) => node(key, key, (["Healthy", "Degraded", "Unhealthy", "Unknown", "Healthy", "Healthy"] as const)[index]));
  // r > a > b > c, r > d, and e is a child of both b and d.
  const links = [edge("r", "a"), edge("a", "b"), edge("b", "c"), edge("r", "d"), edge("b", "e"), edge("d", "e")];
  const hidden = (collapsed: string[]) => {
    const view = visibleGraph(nodes, links, new Set(collapsed));
    return { shown: view.nodes.map((item) => item.key), edges: view.edges.map((item) => `${item.source}>${item.target}`), counts: [...view.hidden].map(([key, summary]) => `${key}:${summary.count}`) };
  };

  it.each([
    ["nothing", [], ["r", "a", "b", "c", "d", "e"], []],
    ["a leaf hides nothing", ["c"], ["r", "a", "b", "c", "d", "e"], ["c:0"]],
    ["a branch hides what only it reaches", ["a"], ["r", "a", "d", "e"], ["a:2"]],
    ["a shared card stays while another parent reaches it", ["b"], ["r", "a", "b", "d", "e"], ["b:1"]],
    ["a card with two ways in is hidden when both ways are collapsed", ["b", "d"], ["r", "a", "b", "d"], ["b:2", "d:1"]],
    ["the root hides all", ["r"], ["r"], ["r:5"]],
    ["a card inside a collapsed branch is hidden, not counted twice", ["a", "b"], ["r", "a", "d", "e"], ["a:2"]],
    ["a key that is no card is ignored", ["ghost"], ["r", "a", "b", "c", "d", "e"], []],
  ])("C8 collapsing %s", (_name, collapsed, shown, counts) => {
    const view = hidden(collapsed);
    expect(view.shown).toEqual(shown);
    expect(view.counts.sort()).toEqual([...counts].sort());
    for (const link of view.edges) {
      const [source, target] = link.split(">");
      expect(view.shown).toEqual(expect.arrayContaining([source, target]));
    }
  });

  it("C8 a collapsed card counts what it hides by state, and the cards with descendants have a toggle", () => {
    const view = visibleGraph(nodes, links, new Set(["a"]));
    expect([...(view.hidden.get("a") as { states: ReadonlyMap<string, number> }).states]).toEqual([["Unhealthy", 1], ["Unknown", 1]]);
    expect([...view.expandable].sort()).toEqual(["a", "b", "d", "r"]);
  });

  it("C8 a cycle and a self-edge end, and the collapsed card stays", () => {
    const cyclic = visibleGraph(nodes.slice(0, 3), [edge("r", "a"), edge("a", "b"), edge("b", "r"), edge("a", "a")], new Set(["a"]));
    expect(cyclic.nodes.map((item) => item.key)).toContain("a");
    expect(cyclic.hidden.has("a")).toBe(true);
  });

  describe("C8 a toggle of the user", () => {
    type Step = "patch opens" | "patch closes" | "user toggles";
    // One card. A patch sets its `collapsed`, the user toggles it, and the canvas drops the toggles that a patch outdated.
    const shownClosed = (steps: Step[]): boolean => {
      let surface = false;
      let overrides: CollapseOverrides = new Map();
      const card = () => node("a", "A", "Healthy", { collapsed: surface });
      const closed = () => collapsedKeys([card()], overrides).has("a");
      for (const step of steps) {
        if (step === "user toggles") overrides = toggleOverride(overrides, card(), closed());
        else surface = step === "patch closes";
        overrides = settleOverrides(overrides, [card()]);
      }
      return closed();
    };

    it.each<[string, Step[], boolean]>([
      ["the surface decides when no one toggled", ["patch closes"], true],
      ["the user closes an open card", ["user toggles"], true],
      ["the user closes a card and opens it again", ["user toggles", "user toggles"], false],
      ["the toggle stays while the patches leave the card as it is", ["user toggles", "patch opens"], true],
      ["a patch that closes the card wins, and so does the next patch that opens it", ["user toggles", "patch closes", "patch opens"], false],
      ["a patch that opens the card wins, and so does the next patch that closes it", ["patch closes", "user toggles", "patch opens", "patch closes"], true],
    ])("C8 %s", (_name, steps, closed) => {
      expect(shownClosed(steps)).toBe(closed);
    });

    it("C8 a toggle is dropped when its card is removed", () => {
      const toggled = toggleOverride(new Map(), node("a"), false);
      expect(settleOverrides(toggled, [node("b")]).size).toBe(0);
      expect(settleOverrides(toggled, [node("a")])).toBe(toggled);
    });
  });
});

// ---- C5, C8: callbacks and the size of the toggle ----

describe("C5 the keyboard does what a click does", () => {
  const press = (key: string, contained = false) => {
    const log: string[] = [];
    activateOnKey(() => log.push("run"), contained)({ key, preventDefault: () => log.push("prevent"), stopPropagation: () => log.push("stop") });
    return log;
  };

  it.each([
    ["Enter", false, ["prevent", "run"]],
    [" ", false, ["prevent", "run"]],
    ["Enter", true, ["prevent", "stop", "run"]],
    [" ", true, ["prevent", "stop", "run"]],
    ["Tab", false, []],
    ["Escape", true, []],
    ["a", false, []],
  ])("C5 the key %j, contained %s", (key, contained, expected) => {
    expect(press(key, contained)).toEqual(expected);
  });

  it.each([
    ["zoomed in", 1.5, 1],
    ["at full size", 1, 1],
    ["just above the floor", 25 / 26 + 0.001, 1],
    ["far out", 0.5, 25 / 26 / 0.5],
    ["so far out that the header limits it", 0.1, 50 / 26],
    ["without a zoom", 0, 1],
  ])("C5 the toggle %s is scaled by %d to stay a target of 25 pixels", (_name, zoom, scale) => {
    expect(toggleScale(zoom)).toBeCloseTo(scale, 5);
  });
});

// ---- C9: HealthModelPreview ----

describe("C9 a preview of /model and /diff is the same graph of cards and edges", () => {
  const model = {
    entities: [
      { name: "root", properties: { displayName: "Contoso Shop", signalGroups: { dependencies: { aggregationType: "BestOf" } } } },
      { name: "api", properties: { displayName: "Orders API", impact: "Limited", signalGroups: { dependencies: { aggregationType: "WorstOf" }, azureResource: { signals: [{ name: "sig-cpu", displayName: "CPU", signalKind: "AzureResourceMetric" }, { name: "sig-mem" }] } } } },
      { name: "db", properties: { impact: "Heavy" } },
    ],
    relationships: [
      { name: "link-api", properties: { parentEntityName: "root", childEntityName: "api" } },
      { name: "link-db", properties: { parentEntityName: "api", childEntityName: "db", displayName: "reads" } },
      { name: "link-ghost", properties: { parentEntityName: "api", childEntityName: "ghost" } },
    ],
  };
  const diff = {
    changes: [
      { op: "add", kind: "entity", name: "db" },
      { op: "change", kind: "entity", name: "api" },
      { op: "remove", kind: "entity", name: "old", before: { displayName: "Old API" } },
      { op: "add", kind: "relationship", name: "link-db" },
      { op: "remove", kind: "relationship", name: "link-old", before: { parentEntityName: "api", childEntityName: "old" } },
      { op: "remove", kind: "entity", name: "nothing" },
      { op: "rename", kind: "entity", name: "root" },
    ],
    verification: [{ entity: "api", signal: "CPU", status: "verified", value: 41.5 }, { entity: "api", signal: "sig-mem", status: "unknown", value: null }],
  };
  const preview = (more: Record<string, unknown> = {}, data: unknown = { model, diff }) =>
    resolve([part("root", "HealthModelPreview", { model: { "@path": "/model" }, diff: { "@path": "/diff" }, ...more })], data);

  it("C9 the entities of the model are cards and its relationships are edges", () => {
    const graph = preview({}, { model });
    expect(graph.kind).toBe("preview");
    expect(graph.nodes.map((item) => [item.key, item.label, item.state, item.impact, item.badge])).toEqual([
      ["root", "Contoso Shop", "Unknown", "Standard", null],
      ["api", "Orders API", "Unknown", "Limited", null],
      ["db", "db", "Unknown", "Standard", null],
    ]);
    expect(graph.edges.map((item) => [item.id, item.source, item.target, item.label])).toEqual([["link-api", "root", "api", ""], ["link-db", "api", "db", "reads"]]);
    expect(graph.issues.map((issue) => issue.code)).toEqual(["UNKNOWN_ENTITY"]);
  });

  it("C9 the signals of the signal groups are rows, with the reading that the diff verified", () => {
    expect(preview().nodes.find((item) => item.key === "api")?.signals.map((row) => [row.label, row.value, row.state])).toEqual([["CPU", 41.5, "Unknown"], ["sig-mem", null, "Unknown"]]);
    expect(preview({}, { model }).nodes.find((item) => item.key === "api")?.signals.map((row) => row.value)).toEqual([null, null]);
  });

  it("C9 the diff marks the cards and the edges, and brings back a removed entity and a removed relationship", () => {
    const graph = preview();
    expect(graph.nodes.map((item) => [item.key, item.badge])).toEqual([["root", null], ["api", "changed"], ["db", "added"], ["old", "removed"]]);
    expect(graph.nodes.find((item) => item.key === "old")?.label).toBe("Old API");
    expect(graph.edges.map((item) => [item.id, item.badge])).toEqual([["link-api", null], ["link-db", "added"], ["link-old", "removed"]]);
  });

  it("C9 a parent that does not roll up as WorstOf says so on its edges, and one that does stays quiet", () => {
    expect(preview().edges.map((item) => [item.source, item.rollup])).toEqual([["root", "BestOf"], ["api", null], ["api", null]]);
  });

  it.each([
    ["without a model", {}, "MISSING_MODEL"],
    ["with a model that is a string", { model: "x" }, "MISSING_MODEL"],
  ])("C9 a preview %s is empty and says why", (_name, data, code) => {
    const graph = preview({}, data);
    expect(graph.nodes).toEqual([]);
    expect(graph.issues.map((issue) => issue.code)).toEqual([code]);
  });

  it("C9 the preview takes its direction, selection and action like a canvas", () => {
    const graph = preview({ layoutMode: "horizontal", selectedEntityId: { "@path": "/ui/selected" }, selectAction: { event: { name: "select_entity" } } }, { model, ui: { selected: "api" } });
    expect([graph.layoutMode, graph.selectedEntityId, graph.selectAction]).toEqual(["horizontal", "api", { name: "select_entity", context: {} }]);
  });

  it("C9 the scene of the harness draws the entities of its model, and its diff adds the marks", () => {
    const [, , scene] = SCENES as readonly [Scene, Scene, Scene];
    const [start, withDiff, compiled] = stages(scene).map((stage) => resolveGraphSurface(stage.surface, "root"));
    expect([start, withDiff, compiled].map((graph) => graph.issues)).toEqual([[], [], []]);
    expect([start, withDiff, compiled].map((graph) => graph.nodes.length)).toEqual([6, 7, 8]);
    expect(withDiff?.nodes.filter((item) => item.badge).map((item) => item.badge).sort()).toEqual(["added", "changed", "removed"]);
  });
});

// ---- C14, C15: a hostile key is dropped with an issue, and nothing throws or touches Object.prototype ----

// The names of the HostileKeys of the reducer tests: blank keys, and every name that an object has through its prototype.
const HOSTILE_KEYS = [
  "", " ", "__proto__", "constructor", "prototype", "toString", "valueOf", "hasOwnProperty", "isPrototypeOf", "propertyIsEnumerable",
  "toLocaleString", "__defineGetter__", "__defineSetter__", "__lookupGetter__", "__lookupSetter__",
];
const keyCases = HOSTILE_KEYS.map((key) => [JSON.stringify(key), key] as const);
const prototypeNames = (): string[] => Object.getOwnPropertyNames(Object.prototype).sort();
const untouched = prototypeNames();
/** A canvas that draws a card for each item of /list, and an edge for each item of /links. */
const listAndLinksIn = (read: ReturnType<typeof resolveIn>) => (data: unknown) => read(
  canvas({ children: { componentId: "n", path: "/list" }, edges: { componentId: "e", path: "/links" } },
    part("n", "HealthEntityNode", { label: "N", entityId: { "@path": "id" } }),
    part("e", "HealthRelationshipEdge", { source: { "@path": "from" }, target: { "@path": "to" } })),
  data,
);

describe.each(SPELLINGS)("C14 an entity with a blank or prototype key is dropped with an issue, and the edges to it with it, lists spelled %s", (spelling) => {
  const resolve = resolveIn(spelling);
  const listAndLinks = listAndLinksIn(resolve);

  it.each(keyCases)("C14 the key %s of a static card", (_name, key) => {
    const graph = resolve(canvas({ children: ["n", "o"], edges: ["e"] },
      part("n", "HealthEntityNode", { label: "N", entityId: key }),
      part("o", "HealthEntityNode", { label: "O" }),
      part("e", "HealthRelationshipEdge", { source: key, target: "o" })));
    expect(graph.nodes.map((item) => item.key)).toEqual(["o"]);
    expect(graph.edges).toEqual([]);
    expect(graph.issues.map((issue) => issue.code)).toEqual(["INVALID_KEY", "UNKNOWN_ENTITY"]);
    expect(prototypeNames()).toEqual(untouched);
  });

  it.each(keyCases.filter(([, key]) => key.trim() !== ""))("C14 the key %s as the component id of a static card", (_name, key) => {
    const graph = resolve(canvas({ children: [key, "o"] }, part(key, "HealthEntityNode", { label: "N" }), part("o", "HealthEntityNode", { label: "O" })));
    expect(graph.nodes.map((item) => item.key)).toEqual(["o"]);
    expect(graph.issues.map((issue) => issue.code)).toEqual(["INVALID_KEY"]);
  });

  it.each(keyCases)("C14 the key %s of a templated card", (_name, key) => {
    const graph = listAndLinks({ list: [{ id: key }, { id: "ok" }, { id: "fine" }], links: [{ from: "ok", to: "fine" }, { from: key, to: "ok" }] });
    expect(graph.nodes.map((item) => item.key)).toEqual(["ok", "fine"]);
    expect(graph.edges.map((item) => `${item.source}>${item.target}`)).toEqual(["ok>fine"]);
    expect(graph.issues.map((issue) => issue.code)).toEqual(["INVALID_KEY", "UNKNOWN_ENTITY"]);
    expect(prototypeNames()).toEqual(untouched);
  });

  it.each(keyCases.filter(([, key]) => key.length > 0))("C14 the key %s as the name of an entity of a preview", (_name, key) => {
    const model = {
      entities: [{ name: key, properties: {} }, { name: "ok", properties: {} }],
      relationships: [{ name: "link", properties: { parentEntityName: "ok", childEntityName: key } }],
    };
    const graph = resolve([part("root", "HealthModelPreview", { model: { "@path": "/model" } })], { model });
    expect(graph.nodes.map((item) => item.key)).toEqual(["ok"]);
    expect(graph.issues.map((issue) => issue.code)).toEqual(["INVALID_KEY", "UNKNOWN_ENTITY"]);
  });
});

describe.each(SPELLINGS)("C14 an edge that closes a cycle is dropped with an issue, and the edges before it stay, lists spelled %s", (spelling) => {
  const resolve = resolveIn(spelling);
  const listAndLinks = listAndLinksIn(resolve);
  const cases: [string, [string, string][], string[]][] = [
    ["a cycle of two", [["a", "b"], ["b", "a"]], ["a>b"]],
    ["a cycle of three", [["a", "b"], ["b", "c"], ["c", "a"]], ["a>b", "b>c"]],
    ["a cycle behind a tail", [["r", "a"], ["a", "b"], ["b", "a"]], ["r>a", "a>b"]],
    ["a loop at the end of a long way", [["a", "b"], ["b", "c"], ["c", "d"], ["d", "b"]], ["a>b", "b>c", "c>d"]],
    ["two cycles", [["a", "b"], ["b", "a"], ["c", "d"], ["d", "c"]], ["a>b", "c>d"]],
    ["a diamond, which is no cycle", [["a", "b"], ["a", "c"], ["b", "d"], ["c", "d"]], ["a>b", "a>c", "b>d", "c>d"]],
    ["a chain", [["a", "b"], ["b", "c"], ["c", "d"]], ["a>b", "b>c", "c>d"]],
  ];

  it.each(cases)("C14 %s in components", (_name, links, kept) => {
    const keys = [...new Set(links.flat())];
    const graph = resolve(canvas({ children: keys, edges: links.map((_link, index) => `e${index}`) },
      ...keys.map((key) => part(key, "HealthEntityNode", { label: key })),
      ...links.map(([source, target], index) => part(`e${index}`, "HealthRelationshipEdge", { source, target }))));
    expect(graph.edges.map((item) => `${item.source}>${item.target}`)).toEqual(kept);
    expect(graph.issues.map((issue) => issue.code)).toEqual(Array<string>(links.length - kept.length).fill("CYCLE"));
  });

  it.each(cases)("C14 %s in the data", (_name, links, kept) => {
    const keys = [...new Set(links.flat())];
    const graph = listAndLinks({ list: keys.map((id) => ({ id })), links: links.map(([from, to]) => ({ from, to })) });
    expect(graph.edges.map((item) => `${item.source}>${item.target}`)).toEqual(kept);
    expect(graph.issues.map((issue) => issue.code)).toEqual(Array<string>(links.length - kept.length).fill("CYCLE"));
  });

  it("C14 a surface with a cycle, a self-loop, an unknown end, a repeated key and a hostile key still has its valid graph", () => {
    const graph = resolve(canvas({ children: ["a", "b", "c", "a2", "bad"], edges: ["ab", "bc", "ca", "aa", "ax", "xb"] },
      part("a", "HealthEntityNode", { label: "A" }),
      part("b", "HealthEntityNode", { label: "B" }),
      part("c", "HealthEntityNode", { label: "C" }),
      part("a2", "HealthEntityNode", { label: "A again", entityId: "a" }),
      part("bad", "HealthEntityNode", { label: "Bad", entityId: "__proto__" }),
      part("ab", "HealthRelationshipEdge", { source: "a", target: "b" }),
      part("bc", "HealthRelationshipEdge", { source: "b", target: "c" }),
      part("ca", "HealthRelationshipEdge", { source: "c", target: "a" }),
      part("aa", "HealthRelationshipEdge", { source: "a", target: "a" }),
      part("ax", "HealthRelationshipEdge", { source: "a", target: "ghost" }),
      part("xb", "HealthRelationshipEdge", { source: "__proto__", target: "b" })));
    expect(graph.nodes.map((item) => item.key)).toEqual(["a", "b", "c"]);
    expect(graph.edges.map((item) => item.id)).toEqual(["ab", "bc"]);
    expect(graph.issues.map((issue) => issue.code).sort()).toEqual(["CYCLE", "DUPLICATE_ENTITY", "INVALID_KEY", "UNKNOWN_ENTITY", "UNKNOWN_ENTITY", "UNKNOWN_ENTITY"]);
  });
});

describe("C15 the layout, the collapse and the ports never throw on a key and never touch Object.prototype", () => {
  const sizesOf = (nodes: readonly GraphNode[]) => new Map(nodes.map((item) => [item.key, estimateNodeSize(item, false)] as const));

  it.each(keyCases.flatMap(([name, key]) => LAYOUT_MODES.map((mode) => [name, key, mode] as const)))("C15 the key %s in the layout %s", (_name, key, mode) => {
    const nodes = [node("a"), node(key), node("z")];
    const links = [edge("a", key), edge(key, "z")];
    const layout = layoutGraph(nodes, links, sizesOf(nodes), mode);
    expect([...layout.positions.keys()]).toEqual(["a", key, "z"]);
    expect(layout.width).toBeGreaterThan(0);
    const rects = new Map(nodes.map((item) => [item.key, { ...(layout.positions.get(item.key) as Point), ...estimateNodeSize(item, false) }] as const));
    expect([...edgePorts(links, rects, mode).keys()]).toEqual(links.map((link) => link.id));
    expect(visibleGraph(nodes, links, new Set([key])).nodes.map((item) => item.key)).toEqual(["a", key]);
    expect(prototypeNames()).toEqual(untouched);
  });

  it.each(keyCases)("C15 the key %s alone in the layout", (_name, key) => {
    const nodes = [node(key)];
    expect([...layoutGraph(nodes, [], sizesOf(nodes), "vertical").positions.keys()]).toEqual([key]);
    expect(prototypeNames()).toEqual(untouched);
  });
});

// ---- C24: the position of a card and the move action of a canvas ----

describe("C24 a card with a position stays at it, and the others do not move", () => {
  const base = ["r", "a", "b", "c"].map((key) => node(key));
  const links = [edge("r", "a"), edge("r", "b"), edge("a", "c")];
  const sizes = new Map(base.map((item) => [item.key, estimateNodeSize(item, false)] as const));

  it.each<[string, LayoutMode, string, Point]>([
    ["beyond the layout, vertical", "vertical", "b", { x: 900, y: 40 }],
    ["below the layout, vertical", "vertical", "a", { x: 10, y: 800 }],
    ["above the layout, vertical", "vertical", "c", { x: 10, y: -80 }],
    ["left of the layout, horizontal", "horizontal", "a", { x: -120, y: 300 }],
    ["beyond the layout, horizontal", "horizontal", "c", { x: 1200, y: 10 }],
  ])("C24 a card pinned %s", (_name, mode, key, position) => {
    const free = layoutGraph(base, links, sizes, mode);
    const pinned = layoutGraph(base.map((item) => (item.key === key ? { ...item, position } : item)), links, sizes, mode);
    expect(pinned.positions.get(key)).toEqual(position);
    for (const other of base.filter((item) => item.key !== key)) expect(pinned.positions.get(other.key)).toEqual(free.positions.get(other.key));
    expect(pinned.width).toBeGreaterThanOrEqual(position.x + 260);
    expect(pinned.height).toBeGreaterThanOrEqual(position.y + (sizes.get(key) as { height: number }).height);
  });

  it("C24 a layout in which every card has a position is those positions", () => {
    const places = new Map<string, Point>([["r", { x: 0, y: 0 }], ["a", { x: 300, y: 10 }], ["b", { x: 600, y: 20 }], ["c", { x: 0, y: 500 }]]);
    const layout = layoutGraph(base.map((item) => ({ ...item, position: places.get(item.key) })), links, sizes, "vertical");
    expect([...layout.positions]).toEqual([...places]);
  });
});

describe.each(SPELLINGS)("C24 the position and the move action of a component are read from literals and paths, lists spelled %s", (spelling) => {
  const resolve = resolveIn(spelling);
  const entity = (position: unknown, data: unknown = {}) =>
    resolve(canvas({ children: ["n"] }, part("n", "HealthEntityNode", { label: "N", position })), data).nodes[0] as GraphNode;

  it.each<[string, unknown, unknown, Point | undefined]>([
    ["literals", { x: 10, y: 20 }, {}, { x: 10, y: 20 }],
    ["a negative and a fractional literal", { x: -4.5, y: 0 }, {}, { x: -4.5, y: 0 }],
    ["a literal and a path", { x: { "@path": "/d/left" }, y: 5 }, { d: { left: 7 } }, { x: 7, y: 5 }],
    ["two paths", { x: { "@path": "/d/left" }, y: { "@path": "/d/top" } }, { d: { left: 7, top: 8 } }, { x: 7, y: 8 }],
    ["a path to an object", { "@path": "/d/place" }, { d: { place: { x: 1, y: 2 } } }, { x: 1, y: 2 }],
    ["a member that has no y", { x: 1 }, {}, undefined],
    ["a member that is a string", { x: "1", y: 2 }, {}, undefined],
    ["a member that is a path to nothing", { x: { "@path": "/d/none" }, y: 2 }, { d: {} }, undefined],
    ["a path to nothing", { "@path": "/d/none" }, { d: {} }, undefined],
    ["a path to a number", { "@path": "/d/n" }, { d: { n: 5 } }, undefined],
    ["a path to an object with a string for y", { "@path": "/d/place" }, { d: { place: { x: 1, y: "2" } } }, undefined],
    ["a string", "10,20", {}, undefined],
    ["no position", undefined, {}, undefined],
  ])("C24 the position is %s", (_name, position, data, expected) => {
    expect(entity(position, data).position).toEqual(expected);
  });

  it("C24 a template item has the position that its own data gives", () => {
    const graph = resolve(
      canvas({ children: { componentId: "n", path: "/list" } }, part("n", "HealthEntityNode", { label: "N", position: { "@path": "place" } })),
      { list: [{ place: { x: 1, y: 2 } }, {}, { place: { x: 3, y: 4 } }] },
    );
    expect(graph.nodes.map((item) => item.position)).toEqual([{ x: 1, y: 2 }, undefined, { x: 3, y: 4 }]);
  });

  it.each([
    ["an event with a literal and a bound context", { event: { name: "move", context: { scene: "a", user: { "@path": "/ui/user" } } } }, { name: "move", context: { scene: "a", user: "ann" } }],
    ["an event without a context", { event: { name: "move" } }, { name: "move", context: {} }],
    ["no action", undefined, null],
    ["an action that calls a function", { functionCall: { "@call": "openUrl" } }, null],
    ["an action that is a string", "move", null],
  ])("C24 the move action of a canvas is %s", (_name, moveAction, expected) => {
    expect(resolve(canvas({ moveAction }), { ui: { user: "ann" } }).moveAction).toEqual(expected);
  });

  it("C24 a preview has no move action", () => {
    expect(resolve([part("root", "HealthModelPreview", { model: { "@path": "/model" }, moveAction: { event: { name: "move" } } })], { model: {} }).moveAction).toBeNull();
  });

  it.each([
    ["with an action", { name: "move", context: { scene: "a" } }, { name: "move", sourceComponentId: "root", context: { scene: "a", entityId: "web", position: { x: 10, y: 20 } } }],
    ["without an action", null, null],
  ])("C24 an entity moved %s", (_name, declared, expected) => {
    expect(movementAction("root", declared, "web", { x: 10, y: 20 })).toEqual(expected);
  });

  it("C24 the entity and the position of a move win over the same names of the declared context", () => {
    expect(movementAction("root", { name: "move", context: { entityId: "x", position: 1, scene: "a" } }, "web", { x: 1, y: 2 })?.context)
      .toEqual({ entityId: "web", position: { x: 1, y: 2 }, scene: "a" });
  });
});

// ---- C25: the kind, the unit and the verification of a signal, and the rollup of an edge ----

describe("C25 the vocabulary of the signal and the rollup is that of the catalog", () => {
  const enumOf = (name: string): string[] => catalog.$defs[name].oneOf[0].enum;

  it.each([
    ["HealthSignalKind", SIGNAL_KINDS],
    ["HealthVerification", VERIFICATIONS],
    ["HealthRollupPolicy", ROLLUPS],
    ["HealthRollup", ROLLUPS],
  ])("C25 %s has the values of the catalog", (name, values) => {
    expect([...values]).toEqual(enumOf(name));
  });

  it("C25 every kind has a word and every verification has a word and a mark", () => {
    expect(SIGNAL_KINDS.map((kind) => SIGNAL_KIND_WORDS[kind])).toEqual(["Metric", "Log query", "Prometheus query", "Resource health"]);
    expect(VERIFICATIONS.map((status) => VERIFICATION_TOKENS[status].word)).toEqual(["Verified", "Not run", "Denied", "Unsupported", "Unknown", "Failed"]);
    expect(new Set(VERIFICATIONS.map((status) => VERIFICATION_TOKENS[status].glyph)).size).toBe(VERIFICATIONS.length);
  });

  it("C25 the members of the rollup object are those of the catalog", () => {
    const members = Object.keys(catalog.$defs.HealthRollup.oneOf[1].properties);
    expect(members).toEqual(["policy", "impact", "weight", "threshold"]);
    expect(Object.keys(catalog.components.HealthSignalRow.properties)).toEqual(expect.arrayContaining(["signalKind", "unit", "verification"]));
  });
});

describe.each(SPELLINGS)("C25 the kind, the unit and the verification of a signal row follow their literal or path, lists spelled %s", (spelling) => {
  const resolve = resolveIn(spelling);
  const bound = (path: string) => ({ "@path": path });
  const row = (more: Record<string, unknown>, data: unknown = {}) =>
    (resolve(canvas({ children: ["n"] }, part("n", "HealthEntityNode", { label: "N", children: ["s"] }), part("s", "HealthSignalRow", { label: "S", ...more })), data).nodes[0] as GraphNode).signals[0] as unknown as Record<string, unknown>;

  it.each<[string, string, unknown, unknown]>([
    ["signalKind", "kind", "LogAnalyticsQuery", "LogAnalyticsQuery"],
    ["signalKind", "kind", "Gauge", undefined],
    ["signalKind", "kind", 5, undefined],
    ["verification", "verification", "failed", "failed"],
    ["verification", "verification", "passed", undefined],
    ["unit", "unit", "ms", "ms"],
    ["unit", "unit", "", ""],
    ["unit", "unit", 5, "5"],
    ["unit", "unit", { not: "text" }, undefined],
  ])("C25 the %s %j of a literal is %j", (property, field, value, expected) => {
    expect(row({ [property]: value })[field]).toEqual(expected);
  });

  it.each<[string, string, unknown, unknown]>([
    ["signalKind", "kind", "AzureResourceHealth", "AzureResourceHealth"],
    ["signalKind", "kind", "Gauge", undefined],
    ["verification", "verification", "denied", "denied"],
    ["verification", "verification", true, undefined],
    ["unit", "unit", "%", "%"],
  ])("C25 the %s of a path to %j is %j, and a path to nothing is absent", (property, field, value, expected) => {
    expect(row({ [property]: bound("/d") }, { d: value })[field]).toEqual(expected);
    expect(row({ [property]: bound("/d") }, { d: undefined })[field]).toBeUndefined();
  });

  it("C25 a signal row without details has none of them", () => {
    expect(row({})).toEqual({ id: "s", label: "S", state: "Unknown", value: null, series: [] });
  });
});

describe.each(SPELLINGS)("C25 the rollup of an edge is a policy, or an object with the policy, the impact, the weight and the threshold, lists spelled %s", (spelling) => {
  const resolve = resolveIn(spelling);
  const rollupOf = (rollup: unknown, data: unknown = {}) => {
    const found = resolve(canvas({ children: ["a", "b"], edges: ["e"] },
      part("a", "HealthEntityNode", { label: "A" }), part("b", "HealthEntityNode", { label: "B" }),
      part("e", "HealthRelationshipEdge", { source: "a", target: "b", ...(rollup === undefined ? {} : { rollup }) })), data).edges[0] as GraphEdge;
    return { policy: found.rollup, impact: found.impact, weight: found.weight, threshold: found.threshold };
  };
  const none = { policy: null, impact: undefined, weight: undefined, threshold: undefined };

  it.each<[string, unknown, unknown, object]>([
    ["a policy", "MinHealthy", {}, { ...none, policy: "MinHealthy" }],
    ["an object with all four", { policy: "BestOf", impact: "Limited", weight: 2, threshold: 3 }, {}, { policy: "BestOf", impact: "Limited", weight: 2, threshold: 3 }],
    ["an object with a weight only", { weight: 0.5 }, {}, { ...none, weight: 0.5 }],
    ["an object whose members are paths", { policy: { "@path": "/d/p" }, impact: { "@path": "/d/i" }, weight: { "@path": "/d/w" }, threshold: { "@path": "/d/t" } }, { d: { p: "MaxNotHealthy", i: "Suppressed", w: 4, t: 1 } }, { policy: "MaxNotHealthy", impact: "Suppressed", weight: 4, threshold: 1 }],
    ["a path to a policy", { "@path": "/d/r" }, { d: { r: "WorstOf" } }, { ...none, policy: "WorstOf" }],
    ["a path to an object", { "@path": "/d/r" }, { d: { r: { policy: "BestOf", threshold: 1 } } }, { ...none, policy: "BestOf", threshold: 1 }],
    ["an object with a member that is wrong", { policy: "Average", impact: "Heavy", weight: "x", threshold: null }, {}, none],
    ["an object with a member that is a path to nothing", { policy: { "@path": "/d/none" }, weight: 3 }, { d: {} }, { ...none, weight: 3 }],
    ["a policy that is wrong", "Average", {}, none],
    ["a path to nothing", { "@path": "/d/none" }, { d: {} }, none],
    ["a number", 42, {}, none],
    ["no rollup", undefined, {}, none],
  ])("C25 the rollup is %s", (_name, rollup, data, expected) => {
    expect(rollupOf(rollup, data)).toEqual(expected);
  });

  it("C25 a template item has the rollup that its own data gives", () => {
    const graph = resolve(
      canvas({ children: ["a", "b"], edges: { componentId: "e", path: "/links" } }, part("a", "HealthEntityNode", { label: "A" }), part("b", "HealthEntityNode", { label: "B" }),
        part("e", "HealthRelationshipEdge", { source: "a", target: "b", rollup: { policy: { "@path": "policy" }, weight: { "@path": "weight" } } })),
      { links: [{ policy: "MinHealthy", weight: 2 }] },
    );
    expect(graph.edges.map((item) => [item.rollup, item.weight])).toEqual([["MinHealthy", 2]]);
  });

  it.each([
    ["a unit after a number", 2.4137, "ms", "2.414 ms"],
    ["a unit after an integer", 412, "%", "412 %"],
    ["a unit after zero", 0, "%", "0 %"],
    ["a unit after text", "120", "ms", "120 ms"],
    ["no unit", 2.4137, undefined, "2.414"],
    ["an empty unit", 5, "", "5"],
    ["a unit without a value", null, "ms", ""],
  ])("C25 the value of a signal with %s is shown as %j", (_name, value, unit, text) => {
    expect(formatSignalValue(value, unit)).toBe(text);
  });

  it.each<[string, Partial<GraphEdge>, string]>([
    ["a policy and a threshold", { rollup: "MinHealthy", threshold: 2 }, "Min healthy · threshold 2"],
    ["a policy and a weight", { rollup: "BestOf", weight: 3 }, "Best of · weight 3"],
    ["a label, a policy, a threshold, a weight and an impact", { label: "orders", rollup: "MaxNotHealthy", threshold: 1, weight: 0.5, impact: "Limited" }, "orders · Max not healthy · threshold 1 · weight 0.5 · Limited impact"],
    ["a suppressed impact", { impact: "Suppressed" }, "Suppressed"],
    ["a standard impact, which the edge states although it is the default", { impact: "Standard" }, "Standard impact"],
    ["a weight of zero", { weight: 0 }, "weight 0"],
  ])("C25 the pill of an edge with %s", (_name, more, text) => {
    expect(edgePillText(edge("a", "b", more))).toBe(text);
  });

  it.each<[string, GraphNode, GraphEdge, string]>([
    ["a threshold and a weight", node("c", "API", "Degraded"), edge("p", "c", { rollup: "MinHealthy", threshold: 2, weight: 3 }),
      "API is Degraded. For Shop it counts as Degraded. Shop rolls up its children as min healthy, with a threshold of 2 and a weight of 3."],
    ["a weight only", node("c", "API", "Degraded"), edge("p", "c", { rollup: "WorstOf", weight: 1 }),
      "API is Degraded. For Shop it counts as Degraded. Shop rolls up its children as worst of, with a weight of 1."],
    ["an impact that replaces the impact of the child", node("c", "DB", "Unhealthy"), edge("p", "c", { impact: "Limited" }),
      "DB is Unhealthy. For Shop it counts as Degraded."],
    ["an impact that suppresses the child", node("c", "DB", "Unhealthy", { impact: "Limited" }), edge("p", "c", { impact: "Suppressed", rollup: "BestOf" }),
      "DB is Unhealthy. For Shop it does not count. Shop rolls up its children as best of."],
  ])("C25 the sentence of an edge with %s", (_name, child, link, sentence) => {
    const { rollup, impact, weight, threshold } = link;
    expect(rollupSentence(node("p", "Shop"), child, rollup, { impact, weight, threshold })).toBe(sentence);
  });
});

// ---- C16: one word for a state, as text and as speech ----

describe("C16 a state has one word that is shown and spoken", () => {
  it.each(HEALTH_STATES)("C16 the sentence of an edge to a %s child has the word of its pill", (state) => {
    const word = stateTokens[state].word;
    expect(rollupSentence(node("p", "Shop"), node("c", "Queue", state), null)).toBe(`Queue is ${word}. For Shop it counts as ${word}.`);
  });

  it("C16 Deleted is shown as Standby, and never as Deleted", () => {
    expect(stateTokens.Deleted.word).toBe("Standby");
    expect(rollupSentence(node("p", "Shop"), node("c", "Queue", "Deleted"), "BestOf")).not.toContain("Deleted");
  });
});

// ---- C27: the calculations that graphModel exports are pure ----

/** The value with every object inside it frozen. A calculation that writes to its input throws. */
const frozen = <T extends object>(value: T): T => {
  for (const member of Object.values(value)) if (typeof member === "object" && member !== null) frozen(member);
  return Object.freeze(value);
};

describe("C27 graphModel exports pure calculations", () => {
  it.each<[string, () => unknown, unknown]>([
    ["carriedState", () => carriedState("Unhealthy", "Limited"), "Degraded"],
    ["edgeAppearance", () => edgeAppearance("Degraded", "Limited", null), { stroke: stateTokens.Degraded.line, width: 2, dash: "6 4", cap: "butt" }],
    ["rollupSentence", () => rollupSentence(frozen(node("p", "Shop")), frozen(node("c", "API", "Degraded")), "WorstOf", frozen({ weight: 2 })),
      "API is Degraded. For Shop it counts as Degraded. Shop rolls up its children as worst of, with a weight of 2."],
    ["edgePillText", () => edgePillText(frozen(edge("a", "b", { label: "calls", rollup: "BestOf" }))), "calls · Best of"],
    ["glyphPaint", () => glyphPaint("mark", frozen({ ...stateTokens.Degraded })), { fill: "none", stroke: stateTokens.Degraded.on, strokeWidth: 1.7, strokeLinecap: "round", strokeLinejoin: "round" }],
    ["pickIcon", () => pickIcon("Orders database"), "db"],
    ["formatSignalValue", () => formatSignalValue(2.4137, "ms"), "2.414 ms"],
    ["tokensFor", () => tokensFor("Healthy"), stateTokens.Healthy],
    ["tokensFor of a state that the vocabulary does not have", () => tokensFor("Fine"), stateTokens.Unknown],
  ])("C27 %s gives the same result for the same input, and leaves the input as it is", (_name, call, expected) => {
    expect(call()).toEqual(expected);
    expect(call()).toEqual(expected);
  });

  it("C27 graphModel reads no DOM, no React and no network", () => {
    const source = readFileSync(new URL("./graphModel.ts", import.meta.url), "utf8");
    expect([...source.matchAll(/^import .* from "(.+)";$/gm)].map((match) => match[1])).toEqual(["@dagrejs/dagre", "./vocabulary"]);
    expect(source).not.toMatch(/\b(document|window|navigator|localStorage|fetch|XMLHttpRequest)\b/);
  });
});

// ---- The canvas: what it hands to React Flow, and what its callbacks do (C14, C15, C16, C17, C21, C22, C24, C25) ----

interface FlowNode { readonly id: string; readonly position: Point; readonly measured: { readonly width: number; readonly height: number }; readonly data: EntityNodeData }
interface FlowEdge { readonly id: string; readonly source: string; readonly target: string; readonly ariaLabel: string; readonly data: RelationshipEdgeData }
interface FlowProps {
  readonly nodes: readonly FlowNode[];
  readonly edges: readonly FlowEdge[];
  readonly nodesDraggable: boolean;
  readonly onNodeDragStart: () => void;
  readonly onNodeDragStop: (event: unknown, node: { readonly id: string; readonly position: Point }) => void;
}

/** What the canvas hands to React Flow for `surface`, when it is drawn once. */
function drawn(surface: GraphSurface, props: Partial<HealthGraphCanvasProps> = {}): FlowProps {
  flow.rendered.length = 0;
  renderToStaticMarkup(createElement(HealthGraphCanvas, { surface, rootId: "root", ...props }));
  return flow.rendered[0] as FlowProps;
}
const surfaceIn = (spelling: Spelling) => (components: GraphComponent[], dataModel: unknown = {}): GraphSurface => ({ components: spelled(spelling, components), dataModel });
const pairIn = (surfaceOf: ReturnType<typeof surfaceIn>) => (more: Record<string, unknown> = {}): GraphSurface =>
  surfaceOf(canvas({ children: ["a", "b"], edges: ["ab"], ...more }, part("a", "HealthEntityNode", { label: "A" }), part("b", "HealthEntityNode", { label: "B" }), part("ab", "HealthRelationshipEdge", { source: "a", target: "b" })));
const surfaceOf = surfaceIn("children");
const pair = pairIn(surfaceOf);
const select = { event: { name: "select_entity", context: { scene: "x" } } };

describe("C17 the canvas gives each card that it builds or replaces non-zero measured bounds", () => {
  // The ambiguous scene draws no card in two of its stages.
  it.each(SPELLINGS.flatMap((spelling) => scenesOf(spelling).filter((scene) => scene.id !== "ambiguous").flatMap((scene) =>
    stages(scene).map((stage) => [`${spelling} ${scene.id} after ${stage.id}`, stage.surface] as const))))("C17 the cards of %s", (_name, surface) => {
    const { nodes } = drawn(surface);
    expect(nodes.length).toBeGreaterThan(0);
    for (const item of nodes) {
      expect(item.measured.width, `${item.id} width`).toBeGreaterThan(0);
      expect(item.measured.height, `${item.id} height`).toBeGreaterThan(0);
    }
  });

  it("C17 a card has its estimated size as measured bounds until React Flow measures it", () => {
    expect(drawn(pair()).nodes.map((item) => item.measured)).toEqual([{ width: 260, height: 54 }, { width: 260, height: 54 }]);
  });
});

describe("C26 the canvas draws no ambiguous list, and a patch that mends it brings the cards back", () => {
  const cards = [part("a", "HealthEntityNode", { label: "A" }), part("b", "HealthEntityNode", { label: "B" })];
  const surface = (components: GraphComponent[]): GraphSurface => ({ components, dataModel: {} });

  it.each([
    ["a canvas that sets children and nodes", [part("root", "HealthGraphCanvas", { children: ["a"], nodes: ["b"] }), ...cards], []],
    ["a canvas that sets neither", [part("root", "HealthGraphCanvas", {}), ...cards], []],
    ["a canvas that sets children only", [part("root", "HealthGraphCanvas", { children: ["a"] }), ...cards], ["a"]],
    ["a canvas that sets nodes only", [part("root", "HealthGraphCanvas", { nodes: ["b"] }), ...cards], ["b"]],
  ])("C26 %s draws the cards %j", (_name, components, drawnIds) => {
    expect(drawn(surface(components)).nodes.map((item) => item.id)).toEqual(drawnIds);
  });

  it.each([
    ["a card that sets children and signals", { children: ["s"], signals: ["s"] }, 0],
    ["a card that sets children only", { children: ["s"] }, 1],
    ["a card that sets signals only", { signals: ["s"] }, 1],
  ])("C26 %s draws %i of its rows", (_name, lists, rows) => {
    const { nodes } = drawn(surface([part("root", "HealthGraphCanvas", { children: ["a"] }), part("a", "HealthEntityNode", { label: "A", ...lists }), part("s", "HealthSignalRow", { label: "S" })]));
    expect([nodes.length, nodes[0]?.data.node.signals.length]).toEqual([1, rows]);
  });
});

describe.each(SPELLINGS)("C14 C15 the canvas draws a surface with a hostile key, keeps the other cards and never touches Object.prototype, lists spelled %s", (spelling) => {
  const surfaceOf = surfaceIn(spelling);
  const entities = (id: string) => [part("n", "HealthEntityNode", { label: "N", entityId: { "@path": "id" } }), part("e", "HealthRelationshipEdge", { source: { "@path": "from" }, target: { "@path": "to" } })].map((item) => ({ ...item, id: item.id + id }));

  it.each(keyCases)("C14 C15 the key %s in the data of a canvas", (_name, key) => {
    const surface = surfaceOf(
      canvas({ children: { componentId: "n", path: "/list" }, edges: { componentId: "e", path: "/links" } }, ...entities("")),
      { list: [{ id: "a" }, { id: key }, { id: "b" }], links: [{ from: "a", to: key }, { from: key, to: "b" }, { from: "a", to: "b" }] },
    );
    const { nodes, edges } = drawn(surface);
    expect(nodes.map((item) => item.id)).toEqual(["a", "b"]);
    expect(edges.map((item) => `${item.source}>${item.target}`)).toEqual(["a>b"]);
    expect(prototypeNames()).toEqual(untouched);
  });

  it.each(keyCases)("C14 C15 the key %s of a card and an edge of components", (_name, key) => {
    const { nodes, edges } = drawn(surfaceOf(canvas({ children: ["a", "n", "b"], edges: ["an", "nb", "ab"] },
      part("a", "HealthEntityNode", { label: "A" }), part("n", "HealthEntityNode", { label: "N", entityId: key }), part("b", "HealthEntityNode", { label: "B" }),
      part("an", "HealthRelationshipEdge", { source: "a", target: key }), part("nb", "HealthRelationshipEdge", { source: key, target: "b" }), part("ab", "HealthRelationshipEdge", { source: "a", target: "b" }))));
    expect(nodes.map((item) => item.id)).toEqual(["a", "b"]);
    expect(edges.map((item) => item.id)).toEqual(["ab"]);
    expect(prototypeNames()).toEqual(untouched);
  });

  it("C14 the canvas draws the cards of a cycle and keeps the edges before the one that closes it", () => {
    const { nodes, edges } = drawn(surfaceOf(canvas({ children: ["a", "b", "c"], edges: ["ab", "bc", "ca"] },
      part("a", "HealthEntityNode", { label: "A" }), part("b", "HealthEntityNode", { label: "B" }), part("c", "HealthEntityNode", { label: "C" }),
      part("ab", "HealthRelationshipEdge", { source: "a", target: "b" }), part("bc", "HealthRelationshipEdge", { source: "b", target: "c" }), part("ca", "HealthRelationshipEdge", { source: "c", target: "a" }))));
    expect([nodes.length, edges.map((item) => item.id)]).toEqual([3, ["ab", "bc"]]);
  });
});

describe.each(SPELLINGS)("C21 a collapsed card hides its descendants, shows what it hides, and tells the host when the user toggles it, lists spelled %s", (spelling) => {
  const surfaceOf = surfaceIn(spelling);
  const tree = (collapsed: boolean): GraphSurface => surfaceOf(canvas({ children: ["r", "a", "b", "c"], edges: ["ra", "rb", "ac"] },
    part("r", "HealthEntityNode", { label: "R", collapsed }),
    part("a", "HealthEntityNode", { label: "A", state: "Degraded" }),
    part("b", "HealthEntityNode", { label: "B", state: "Unhealthy" }),
    part("c", "HealthEntityNode", { label: "C", state: "Deleted" }),
    part("ra", "HealthRelationshipEdge", { source: "r", target: "a" }),
    part("rb", "HealthRelationshipEdge", { source: "r", target: "b" }),
    part("ac", "HealthRelationshipEdge", { source: "a", target: "c" })));

  it("C21 collapsed in the surface leaves the card, and counts what it hides by state", () => {
    const { nodes, edges } = drawn(tree(true));
    expect([nodes.map((item) => item.id), edges]).toEqual([["r"], []]);
    const root = nodes[0] as FlowNode;
    expect([root.data.collapsed, root.data.expandable, root.data.hidden?.count]).toEqual([true, true, 3]);
    expect([...(root.data.hidden?.states ?? [])].sort()).toEqual([["Degraded", 1], ["Deleted", 1], ["Unhealthy", 1]]);
  });

  it("C21 open in the surface draws every card", () => {
    const { nodes, edges } = drawn(tree(false));
    expect([nodes.length, edges.length, nodes.filter((item) => item.data.collapsed).length]).toEqual([4, 3, 0]);
  });

  it.each([
    ["closes an open card", false, true],
    ["opens a collapsed card", true, false],
  ])("C21 the toggle of the user %s, and onToggleCollapse is told", (_name, startsCollapsed, collapsedNow) => {
    const told: [string, boolean][] = [];
    const root = drawn(tree(startsCollapsed), { onToggleCollapse: (entityId, collapsed) => told.push([entityId, collapsed]) }).nodes[0] as FlowNode;
    root.data.onToggle(root.data.node, root.data.collapsed);
    expect(told).toEqual([["r", collapsedNow]]);
  });
});

describe.each(SPELLINGS)("C22 a selected card has the ring, and a selection is sent with the entity, lists spelled %s", (spelling) => {
  const pair = pairIn(surfaceIn(spelling));
  const ring = (selected: boolean) => renderToStaticMarkup(createElement(ReactFlowProvider, null, createElement(HealthEntityNode, {
    data: { node: node("a", "A"), selected, expandable: false, collapsed: false, hidden: undefined, onSelect: () => undefined, onToggle: () => undefined },
  } as never)));

  beforeEach(() => void vi.spyOn(console, "warn").mockImplementation(() => undefined));
  afterEach(() => vi.restoreAllMocks());

  it("C22 the card that selectedEntityId names is the selected one, by a literal and by a path", () => {
    expect(drawn(pair({ selectedEntityId: "b" })).nodes.map((item) => item.data.selected)).toEqual([false, true]);
    expect(drawn({ ...pair({ selectedEntityId: { "@path": "/ui/selected" } }), dataModel: { ui: { selected: "a" } } }).nodes.map((item) => item.data.selected)).toEqual([true, false]);
    expect(drawn(pair()).nodes.map((item) => item.data.selected)).toEqual([false, false]);
  });

  it.each([[true, true], [false, false]])("C22 a card that is selected %s has the ring %s", (selected, ringed) => {
    expect(ring(selected).includes("is-selected")).toBe(ringed);
  });

  it("C22 a selection is the select action with the entity written into its context", () => {
    const sent: unknown[] = [];
    const props = drawn(pair({ selectAction: select }), { onAction: (action) => sent.push(action) });
    (props.nodes[1] as FlowNode).data.onSelect("b");
    expect(sent).toEqual([{ name: "select_entity", sourceComponentId: "root", context: { scene: "x", entityId: "b" } }]);
  });

  it("C22 a canvas without a select action sends nothing", () => {
    const sent: unknown[] = [];
    (drawn(pair(), { onAction: (action) => sent.push(action) }).nodes[0] as FlowNode).data.onSelect("a");
    expect(sent).toEqual([]);
  });
});

describe.each(SPELLINGS)("C24 a canvas with a move action lets the user drag the cards and reports where one is dropped, lists spelled %s", (spelling) => {
  const surfaceOf = surfaceIn(spelling);
  const pair = pairIn(surfaceOf);
  const moving = { event: { name: "move_entity", context: { scene: "x" } } };

  it("C24 the cards are fixed without a move action and draggable with one", () => {
    expect(drawn(pair()).nodesDraggable).toBe(false);
    expect(drawn(pair({ moveAction: moving })).nodesDraggable).toBe(true);
  });

  it("C24 a card with a position is placed at it", () => {
    const { nodes } = drawn(surfaceOf(canvas({ children: ["a", "b"] }, part("a", "HealthEntityNode", { label: "A", position: { x: 500, y: 40 } }), part("b", "HealthEntityNode", { label: "B" }))));
    expect((nodes[0] as FlowNode).position).toEqual({ x: 500, y: 40 });
  });

  it("C24 a drop is the move action with the entity and the rounded position, and the click that ends it selects nothing", async () => {
    const sent: { name: string }[] = [];
    const props = drawn(pair({ selectAction: select, moveAction: moving }), { onAction: (action) => sent.push(action) });
    const card = props.nodes[0] as FlowNode;
    props.onNodeDragStart();
    card.data.onSelect("a");
    props.onNodeDragStop({}, { id: "a", position: { x: 10.4, y: 19.6 } });
    expect(sent).toEqual([{ name: "move_entity", sourceComponentId: "root", context: { scene: "x", entityId: "a", position: { x: 10, y: 20 } } }]);
    await new Promise((done) => setTimeout(done, 0));
    card.data.onSelect("a");
    expect(sent.map((action) => action.name)).toEqual(["move_entity", "select_entity"]);
  });

  it("C24 a drop without a move action sends nothing", () => {
    const sent: unknown[] = [];
    drawn(pair(), { onAction: (action) => sent.push(action) }).onNodeDragStop({}, { id: "a", position: { x: 1, y: 2 } });
    expect(sent).toEqual([]);
  });
});

describe.each(SPELLINGS)("C25 a signal row and an edge show their kind, unit, verification and rollup, lists spelled %s", (spelling) => {
  const surfaceOf = surfaceIn(spelling);
  const row = (more: Partial<GraphNode["signals"][number]> = {}) =>
    renderToStaticMarkup(createElement(HealthSignalRow, { signal: { id: "s", label: "Errors", state: "Degraded", value: 2.4137, series: [], ...more } }));

  it("C25 a signal row shows the mark of its kind, its value with the unit, and its verification as a mark and a word", () => {
    const markup = row({ kind: "LogAnalyticsQuery", unit: "%", verification: "failed" });
    for (const text of ['data-kind="LogAnalyticsQuery"', ", Log query", ">2.414 %<", 'data-verification="failed"', "✕", ", Failed"]) expect(markup).toContain(text);
  });

  it.each(VERIFICATIONS)("C25 the verification %s has its mark and its word", (status) => {
    const markup = row({ verification: status });
    expect(markup).toContain(`>${VERIFICATION_TOKENS[status].glyph}<`);
    expect(markup).toContain(`, ${VERIFICATION_TOKENS[status].word}<`);
  });

  it.each(SIGNAL_KINDS)("C25 the kind %s has its word for a reader of the page", (kind) => {
    expect(row({ kind })).toContain(`, ${SIGNAL_KIND_WORDS[kind]}<`);
  });

  it("C25 a row that names no kind has the bars of a metric, no unit and no verification", () => {
    const markup = row();
    expect(markup).toContain("hg-metric");
    for (const text of ["data-kind", "data-verification", "hg-row__check", "hg-kind"]) expect(markup).not.toContain(text);
    expect(markup).toContain(">2.414<");
  });

  it("C25 an edge shows its rollup in its pill and its sentence, and its impact replaces the impact of the child", () => {
    const [link] = drawn(surfaceOf(canvas({ children: ["p", "c"], edges: ["e"] },
      part("p", "HealthEntityNode", { label: "Shop" }), part("c", "HealthEntityNode", { label: "API", state: "Unhealthy" }),
      part("e", "HealthRelationshipEdge", { source: "p", target: "c", label: "orders", rollup: { policy: "MinHealthy", impact: "Limited", weight: 2, threshold: 3 } })))).edges as FlowEdge[];
    expect(link?.data.pill).toBe("orders · Min healthy · threshold 3 · weight 2 · Limited impact");
    expect(link?.ariaLabel).toBe("API is Unhealthy. For Shop it counts as Degraded. Shop rolls up its children as min healthy, with a threshold of 3 and a weight of 2.");
    expect(link?.data.appearance).toMatchObject({ dash: "6 4", stroke: stateTokens.Degraded.line });
  });
});

describe("C16 a card has no control inside a control, and one word for a state", () => {
  const card = (state: GraphNode["state"], more: Partial<EntityNodeData> = {}) => renderToStaticMarkup(createElement(ReactFlowProvider, null, createElement(HealthEntityNode, {
    data: {
      node: node("a", "Orders API", state, { signals: [{ id: "s", label: "CPU", state, value: 41, series: [] }] }),
      selected: false, expandable: true, collapsed: false, hidden: undefined, onSelect: () => undefined, onToggle: () => undefined, ...more,
    },
  } as never)));

  beforeEach(() => void vi.spyOn(console, "warn").mockImplementation(() => undefined));
  afterEach(() => vi.restoreAllMocks());

  it.each(HEALTH_STATES)("C16 a %s card is a group with a name button and a toggle button that hold no other control", (state) => {
    const markup = card(state);
    expect(markup).toContain('role="group"');
    expect(markup).not.toContain('role="button"');
    expect(markup).toContain('<button type="button" class="hg-node__name">Orders API</button>');
    expect(markup).not.toMatch(/<button[^>]*>(?:(?!<\/button>)[\s\S])*<button/);
    expect(markup.match(/<button/g)).toHaveLength(2);
  });

  it("C16 a Deleted card, its row and its hidden summary say Standby, as the pill does", () => {
    const hidden = { count: 2, states: new Map<GraphNode["state"], number>([["Deleted", 1], ["Healthy", 1]]) };
    const markup = card("Deleted", { collapsed: true, hidden });
    expect(markup).toContain('aria-label="Orders API (Standby)"');
    expect(markup).toContain(">Standby</span>");
    expect(markup).toContain("Standby: ");
    expect(markup).toContain('aria-label="2 hidden: 1 Healthy, 1 Standby"');
    expect(markup.replaceAll('data-state="Deleted"', "")).not.toContain("Deleted");
  });

  it.each(HEALTH_STATES)("C16 the label of a %s card has the word of its pill", (state) => {
    expect(card(state)).toContain(`aria-label="Orders API (${stateTokens[state].word})"`);
  });
});

// ---- C19: the Playwright configs ----

describe("C19 the default Playwright config ignores the graph spec, and the config of the graph spec runs that spec only", () => {
  const listed = (config: string): string[] => {
    const report = JSON.parse(execFileSync("npx", ["playwright", "test", "--list", "--reporter=json", "--config", config], { cwd: new URL("../../../", import.meta.url), encoding: "utf8" })) as { suites: { file: string }[] };
    return report.suites.map((suite) => suite.file).sort();
  };

  it.each([
    ["the default config", "playwright.config.ts", ["a2ui-builder.spec.ts", "workbench.spec.ts"]],
    ["the config of the graph spec", "playwright.health-graph.config.ts", ["health-graph-catalog.spec.ts"]],
  ])("C19 %s lists %j", (_name, config, files) => {
    expect(listed(config)).toEqual(files);
  }, 30_000);
});
