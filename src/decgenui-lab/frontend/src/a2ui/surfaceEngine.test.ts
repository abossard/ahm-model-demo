import { describe, expect, it } from "vitest";
import type { A2uiComponent, JsonObject, JsonValue } from "./contracts";
import {
  applyAgentMessage,
  applyAgentMessages,
  checkSurfaceGraph,
  classifyPointer,
  encodePointer,
  evaluateChecks,
  getAtPointer,
  isLocallyWritable,
  parsePointer,
  resolveDynamicValue,
  resolveOpenUrl,
  sanitizeUrl,
  serverRootsOf,
  setAtPointer,
  setLocalDataValue,
  surfaceFromCommitted,
  templateScopes,
} from "./surfaceEngine";
import type { Surface } from "./surfaceEngine";
import { buildSurface, committedSurface, createSurfaceMessage, questionComponents, serverRoots, SURFACE_ID } from "./testFixtures";

const text = (id: string, value: JsonValue = "hi"): A2uiComponent => ({ id, component: "Text", text: value as string });
const column = (id: string, children: string[]): A2uiComponent => ({ id, component: "Column", children });
const update = (components: A2uiComponent[]) => ({ version: "1.0", updateComponents: { surfaceId: SURFACE_ID, components } });
const write = (path: string | undefined, value: JsonValue) => ({ version: "1.0", updateDataModel: { surfaceId: SURFACE_ID, ...(path === undefined ? {} : { path }), value } });
const simple = (): Surface => buildSurface([column("root", ["a"]), text("a")], { name: "Ada", items: ["x", "y"], n: 5 });

describe("JSON Pointer", () => {
  it.each<[string, string[] | "syntax" | "reserved"]>([
    ["", []],
    ["/a/b", ["a", "b"]],
    ["/a~1b/c~0d", ["a/b", "c~d"]],
    ["/~01", ["~1"]],
    ["/", [""]],
    ["/a~2", "syntax"],
    ["/a~", "syntax"],
    ["a/b", "syntax"],
    ["/__proto__/x", "reserved"],
    ["/a/constructor", "reserved"],
    ["/prototype", "reserved"],
  ])("parses %j", (pointer, expected) => {
    const parsed = parsePointer(pointer);
    if (Array.isArray(expected)) expect(parsed).toEqual({ ok: true, tokens: expected });
    else expect(parsed.ok === false && parsed.error.kind).toBe(expected);
  });

  it.each<[string[], string]>([
    [[], ""],
    [["a", "b"], "/a/b"],
    [["a/b", "c~d"], "/a~1b/c~0d"],
  ])("encodes %j as %j and parses it back", (tokens, pointer) => {
    expect(encodePointer(tokens)).toBe(pointer);
    expect(parsePointer(pointer)).toEqual({ ok: true, tokens });
  });

  it.each<[string, JsonValue | undefined]>([
    ["/a/0/b", 1],
    ["/a/1/b", undefined],
    ["/a/00/b", undefined],
    ["/a/-", undefined],
    ["/k~1x", "slash"],
    ["/k~0x", "tilde"],
    ["/missing", undefined],
    ["/__proto__", undefined],
    ["", { a: [{ b: 1 }], "k/x": "slash", "k~x": "tilde" }],
  ])("reads %j", (pointer, expected) => {
    expect(getAtPointer({ a: [{ b: 1 }], "k/x": "slash", "k~x": "tilde" }, pointer)).toEqual(expected);
  });

  it.each<[string, string, JsonValue, JsonValue | "error"]>([
    ["creates missing keys", "/a/b/c", 1, { list: ["x", "y"], keep: true, a: { b: { c: 1 } } }],
    ["replaces an array element", "/list/1", "z", { list: ["x", "z"], keep: true }],
    ["appends at the length", "/list/2", "z", { list: ["x", "y", "z"], keep: true }],
    ["appends with the dash", "/list/-", "z", { list: ["x", "y", "z"], keep: true }],
    ["removes a key with null", "/keep", null, { list: ["x", "y"] }],
    ["removes an element with null", "/list/0", null, { list: ["y"], keep: true }],
    ["ignores a missing target on removal", "/nothing/here", null, { list: ["x", "y"], keep: true }],
    ["rejects an index past the end", "/list/5", "z", "error"],
    ["rejects a path through a scalar", "/keep/x", 1, "error"],
    ["rejects a prototype key", "/__proto__/polluted", 1, "error"],
    ["rejects the root", "", 1, "error"],
  ])("writes: %s", (_name, pointer, value, expected) => {
    const input: JsonObject = { list: ["x", "y"], keep: true };
    const result = setAtPointer(input, pointer, value);
    if (expected === "error") expect(result.ok).toBe(false);
    else expect(result).toEqual({ ok: true, value: expected });
    expect(input).toEqual({ list: ["x", "y"], keep: true });
    expect(({} as { polluted?: number }).polluted).toBeUndefined();
  });
});

describe("data model ownership", () => {
  it.each([
    ["/model", "ServerOwned"], ["/model/entities/0", "ServerOwned"], ["/diff", "ServerOwned"], ["/signals", "ServerOwned"],
    ["/gaps", "ServerOwned"], ["/readiness/score", "ServerOwned"], ["/milestones/0", "ServerOwned"], ["/resources/1", "ServerOwned"],
    ["/stage", "ServerOwned"], ["/draft", "AgentOwned"], ["/draft/a/b", "AgentOwned"], ["/ui", "AgentOwned"],
    ["/elsewhere", "Unknown"], ["", "Unknown"], ["bad", "Unknown"],
  ])("classifies %j as %s", (pointer, expected) => {
    expect(classifyPointer(pointer)).toBe(expected);
  });

  it.each([
    ["/draft", false], ["/ui", false], ["/draft/a", true], ["/ui/a/b", true], ["/draft/__proto__", false],
    ["/model/x", false], ["/diff/x", false], ["/signals/0", false], ["/gaps/0", false], ["/readiness/score", false],
    ["/milestones/0/status", false], ["/resources/0/name", false], ["/stage/x", false], ["/other/x", false],
  ])("allows a local edit of %j: %s", (pointer, writable) => {
    expect(isLocallyWritable(pointer)).toBe(writable);
  });

  it.each([
    ["/model/entities", "/model/entities"], ["/diff/summary", "/diff/summary"], ["/signals", "/signals"], ["/gaps", "/gaps"],
    ["/readiness/score", "/readiness/score"], ["/milestones", "/milestones"], ["/resources/0/name", "/resources/0/name"], ["/stage", "/stage"],
  ])("rejects an agent write to %j and keeps every server root", (path, expectedPath) => {
    const surface = simple();
    const result = applyAgentMessages(surface, [write(path, "forged")], serverRoots());
    expect(result.ok).toBe(false);
    expect(!result.ok && result.diagnostics[0]).toMatchObject({ code: "RESERVED_DATA_PATH", path: `/messages/0/updateDataModel/path` });
    expect(path).toBe(expectedPath);
    expect(serverRootsOf(surface.dataModel)).toEqual(serverRoots());
  });

  it.each([
    ["/model/x", "RESERVED_DATA_PATH"],
    ["/draft", "RESERVED_DATA_PATH"],
    ["/ui", "RESERVED_DATA_PATH"],
    ["/nope/x", "RESERVED_DATA_PATH"],
    ["/draft/__proto__/x", "RESERVED_DATA_PATH"],
    ["draft/x", "A2UI_VALIDATION"],
  ])("setLocalDataValue rejects %j with %s", (path, code) => {
    const surface = simple();
    const result = setLocalDataValue(surface, path, "x");
    expect(result.ok).toBe(false);
    expect(!result.ok && result.diagnostics[0].code).toBe(code);
    expect(surface.dataModel.draft).toEqual({ name: "Ada", items: ["x", "y"], n: 5 });
  });

  it.each<[string, string, JsonValue, string | undefined, string, JsonValue | undefined]>([
    ["a new key", "/draft/note", "hello", undefined, "/draft/note", "hello"],
    ["a nested key", "/ui/panel/open", true, undefined, "/ui/panel", { open: true }],
    ["an array element", "/draft/items/1", "z", undefined, "/draft/items", ["x", "z"]],
    ["a relative path in a template scope", "name", "Bo", "/draft/people/0", "/draft/people/0/name", "Bo"],
    ["a null as removal", "/draft/name", null, undefined, "/draft/name", undefined],
  ])("setLocalDataValue writes %s without touching the old surface", (_name, path, value, scope, readPointer, expected) => {
    const surface = buildSurface([column("root", ["a"]), text("a")], { name: "Ada", items: ["x", "y"], people: [{ name: "Al" }] });
    const result = setLocalDataValue(surface, path, value, scope);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(getAtPointer(result.surface.dataModel, readPointer)).toEqual(expected);
    expect(result.surface.components).toBe(surface.components);
    expect(serverRootsOf(result.surface.dataModel)).toEqual(serverRootsOf(surface.dataModel));
    expect(getAtPointer(surface.dataModel, "/draft/name")).toBe("Ada");
    expect(getAtPointer(surface.dataModel, "/draft/items")).toEqual(["x", "y"]);
  });
});

describe("applying agent messages", () => {
  const created = createSurfaceMessage([column("root", ["a"]), text("a")], { name: "Ada" });

  it("creates a surface with inline components and draft data, and adds the server roots", () => {
    const result = applyAgentMessages(null, [created], serverRoots());
    expect(result.ok).toBe(true);
    const surface = result.ok ? result.surface! : null;
    expect([...surface!.components.keys()]).toEqual(["root", "a"]);
    expect(surface!.dataModel).toEqual({ ...serverRoots(), draft: { name: "Ada" }, ui: {} });
  });

  it("updates components by id and keeps the others", () => {
    const base = simple();
    const result = applyAgentMessages(base, [update([text("a", "changed"), text("b", "new"), column("root", ["a", "b"])])], serverRoots());
    expect(result.ok).toBe(true);
    const surface = result.ok ? result.surface! : null;
    expect([...surface!.components.keys()]).toEqual(["root", "a", "b"]);
    expect(surface!.components.get("a")).toMatchObject({ text: "changed" });
    expect(base.components.get("a")).toMatchObject({ text: "hi" });
  });

  it("deletes the surface, and creates it again in the same batch", () => {
    const base = simple();
    const gone = applyAgentMessages(base, [{ version: "1.0", deleteSurface: { surfaceId: SURFACE_ID } }]);
    expect(gone).toEqual({ ok: true, surface: null });
    const again = applyAgentMessages(base, [{ version: "1.0", deleteSurface: { surfaceId: SURFACE_ID } }, created], {});
    expect(again.ok && again.surface?.dataModel.draft).toEqual({ name: "Ada" });
    expect(again.ok && again.surface?.dataModel.model).toEqual(serverRoots().model);
  });

  it.each<[string, JsonValue, JsonValue | undefined]>([
    ["/draft/name", "Bo", "Bo"],
    ["/draft/items/1", "z", "z"],
    ["/draft/items/2", "w", "w"],
    ["/draft/name", null, undefined],
    ["/draft/k~1x", 1, 1],
  ])("writes %j as a draft value", (path, value, expected) => {
    const result = applyAgentMessages(simple(), [write(path, value)], serverRoots());
    expect(result.ok).toBe(true);
    expect(result.ok && getAtPointer(result.surface!.dataModel, path)).toEqual(expected);
  });

  it.each<[string, unknown[], string, string]>([
    ["a wrong version", [{ version: "0.9", deleteSurface: { surfaceId: SURFACE_ID } }], "A2UI_VALIDATION", "/messages/0/version"],
    ["two operations", [{ version: "1.0", deleteSurface: { surfaceId: SURFACE_ID }, createSurface: { surfaceId: "x" } }], "A2UI_VALIDATION", "/messages/0"],
    ["an unknown operation", [{ version: "1.0", renderEverything: {} }], "A2UI_VALIDATION", "/messages/0"],
    ["a function call message", [{ version: "1.0", callRendererFunction: { functionCallId: "f1", callFunction: { "@call": "not", args: { value: true } } } }], "A2UI_VALIDATION", "/messages/0"],
    ["a message that is no object", [42], "A2UI_VALIDATION", "/messages/0"],
    ["an unknown component", [update([{ id: "x", component: "Carousel" } as unknown as A2uiComponent])], "A2UI_VALIDATION", "/messages/0/updateComponents/components/0"],
    ["an unknown property", [update([{ id: "x", component: "Text", text: "a", color: "red" } as unknown as A2uiComponent])], "A2UI_VALIDATION", "/messages/0/updateComponents/components/0"],
    ["a bad Text variant", [update([{ id: "x", component: "Text", text: "a", variant: "heading" } as unknown as A2uiComponent])], "A2UI_VALIDATION", "/messages/0/updateComponents/components/0/variant"],
    ["a second createSurface", [createSurfaceMessage([column("root", [])])], "A2UI_VALIDATION", "/messages/0/createSurface/surfaceId"],
    ["another surface id", [{ version: "1.0", updateComponents: { surfaceId: "other", components: [text("a")] } }], "A2UI_VALIDATION", "/messages/0/updateComponents/surfaceId"],
    ["a duplicate id in one message", [update([text("a"), text("a")])], "GRAPH_INVALID", "/messages/0/updateComponents/components/1/id"],
    ["a write of the whole model", [write("/", {})], "RESERVED_DATA_PATH", "/messages/0/updateDataModel/path"],
    ["a write without a path", [write(undefined, {})], "RESERVED_DATA_PATH", "/messages/0/updateDataModel/path"],
    ["a write to the draft root with a string", [write("/draft", "text")], "A2UI_VALIDATION", "/messages/0/updateDataModel/value"],
    ["a prototype key in the path", [write("/draft/__proto__/x", 1)], "RESERVED_DATA_PATH", "/messages/0/updateDataModel/path"],
    ["a prototype key in the value", [write("/draft/x", JSON.parse('{"__proto__":{"a":1}}'))], "RESERVED_DATA_PATH", "/messages/0/updateDataModel/value/__proto__"],
    ["a bad pointer", [write("draft/x", 1)], "A2UI_VALIDATION", "/messages/0/updateDataModel/path"],
  ])("rejects %s and keeps the surface", (_name, messages, code, path) => {
    const base = simple();
    const result = applyAgentMessages(base, messages, serverRoots());
    expect(result.ok).toBe(false);
    expect(!result.ok && result.diagnostics[0].code).toBe(code);
    expect(!result.ok && result.diagnostics[0].path.startsWith(path)).toBe(true);
    expect(base.components.size).toBe(2);
  });

  it.each<[string, unknown, string]>([
    ["createSurface with a server root", { version: "1.0", createSurface: { surfaceId: SURFACE_ID, dataModel: { model: {} } } }, "/messages/0/createSurface/dataModel/model"],
    ["createSurface with a root of its own", { version: "1.0", createSurface: { surfaceId: SURFACE_ID, dataModel: { extra: {} } } }, "/messages/0/createSurface/dataModel/extra"],
    ["createSurface with a non-object draft", { version: "1.0", createSurface: { surfaceId: SURFACE_ID, dataModel: { draft: [] } } }, "/messages/0/createSurface/dataModel/draft"],
  ])("rejects %s", (_name, message, path) => {
    const result = applyAgentMessages(null, [message]);
    expect(result.ok).toBe(false);
    expect(!result.ok && result.diagnostics[0].path).toBe(path);
  });

  it("rejects an update before createSurface", () => {
    const result = applyAgentMessage(null, update([text("a")]));
    expect(result.ok).toBe(false);
    expect(!result.ok && result.diagnostics[0].message).toContain("Send createSurface first");
  });

  it("lets one message leave a half-built tree and checks the graph at the end of a batch", () => {
    const first = applyAgentMessage(null, createSurfaceMessage([column("root", ["later"])]));
    expect(first.ok).toBe(true);
    const whole = applyAgentMessages(null, [createSurfaceMessage([column("root", ["later"])]), update([text("later")])]);
    expect(whole.ok).toBe(true);
    const missing = applyAgentMessages(null, [createSurfaceMessage([column("root", ["later"])])]);
    expect(missing.ok).toBe(false);
  });

  it("rejects a foreign key in the server roots", () => {
    const result = applyAgentMessages(simple(), [], { draft: {} });
    expect(result.ok).toBe(false);
    expect(!result.ok && result.diagnostics[0].code).toBe("RESERVED_DATA_PATH");
  });

  it("keeps the server roots of the surface when the batch gives none, and lets given roots win", () => {
    const base = simple();
    const kept = applyAgentMessages(base, [write("/draft/name", "Bo")]);
    expect(kept.ok && serverRootsOf(kept.surface!.dataModel)).toEqual(serverRoots());
    const replaced = applyAgentMessages(base, [write("/draft/name", "Bo")], { stage: "review" });
    expect(replaced.ok && replaced.surface!.dataModel.stage).toBe("review");
    expect(replaced.ok && replaced.surface!.dataModel.model).toEqual(serverRoots().model);
  });

  it("prunes a component that lost its parent and was not sent again", () => {
    const result = applyAgentMessages(simple(), [update([column("root", [])])], serverRoots());
    expect(result.ok && [...result.surface!.components.keys()]).toEqual(["root"]);
  });
});

describe("component graph", () => {
  const graph = (...components: A2uiComponent[]) => checkSurfaceGraph(new Map(components.map(component => [component.id, component])));

  it.each<[string, A2uiComponent[], string]>([
    ["a missing root", [text("a")], "needs a component with the id 'root'"],
    ["a dangling reference", [column("root", ["ghost"])], "names no component"],
    ["root as a child", [column("root", ["root"])], "'root' is the top"],
    ["two parents", [column("root", ["a", "b"]), column("b", ["a"]), text("a")], "more than one parent"],
    ["an unreachable component", [column("root", []), text("orphan")], "not reachable"],
    ["a cycle", [column("root", []), column("a", ["b"]), column("b", ["a"])], "form a cycle"],
    ["a button child that does not exist", [column("root", ["btn"]), { id: "btn", component: "Button", child: "ghost", action: { event: { name: "go" } } }], "names no component"],
    ["a tab child that does not exist", [column("root", ["t"]), { id: "t", component: "Tabs", tabs: [{ title: "T", child: "ghost" }] }], "names no component"],
    ["a malformed binding", [column("root", ["a"]), { id: "a", component: "Text", text: { "@path": "/a~2" } }], "not a valid RFC 6901"],
    ["a prototype key in a binding", [column("root", ["a"]), { id: "a", component: "Text", text: { "@path": "/__proto__/x" } }], "reserved key"],
  ])("finds %s", (_name, components, message) => {
    expect(graph(...components).map(problem => problem.message).join("\n")).toContain(message);
  });

  it.each<[string, A2uiComponent[]]>([
    ["a column of texts", [column("root", ["a", "b"]), text("a"), text("b")]],
    ["a template list", [{ id: "root", component: "List", children: { componentId: "row", path: "/resources" } }, text("row", { "@path": "name" })]],
    ["a modal with trigger and content", [column("root", ["m"]), { id: "m", component: "Modal", trigger: "t", content: "c" }, text("t"), text("c")]],
  ])("accepts %s", (_name, components) => {
    expect(graph(...components)).toEqual([]);
  });

  it("reads a committed surface and rejects a committed component the catalog does not know", () => {
    expect(surfaceFromCommitted(committedSurface()).ok).toBe(true);
    const bad = surfaceFromCommitted(committedSurface([column("root", ["a"]), { id: "a", component: "Carousel" } as unknown as A2uiComponent]));
    expect(bad.ok).toBe(false);
    expect(!bad.ok && bad.diagnostics[0].path.startsWith("/components/1")).toBe(true);
    const dangling = surfaceFromCommitted(committedSurface([column("root", ["ghost"])]));
    expect(!dangling.ok && dangling.diagnostics[0].message).toContain("names no component");
  });

  it("builds the whole prompt example surface", () => {
    expect(buildSurface(questionComponents).components.size).toBe(questionComponents.length);
  });

  // A graph sets each list by its property or by its alias: children, or nodes for a canvas and signals for a card.
  describe.each<[string, string, string]>([
    ["children", "children", "children"],
    ["its aliases", "nodes", "signals"],
  ])("C23 a health graph that spells its lists with %s", (_spelling, nodes, signals) => {
    const canvas = (lists: Record<string, unknown>): A2uiComponent => ({ id: "root", component: "HealthGraphCanvas", ...lists }) as A2uiComponent;
    const card = (id: string, lists: Record<string, unknown> = {}): A2uiComponent => ({ id, component: "HealthEntityNode", label: id, ...lists }) as A2uiComponent;
    const row = (id: string): A2uiComponent => ({ id, component: "HealthSignalRow", label: id }) as A2uiComponent;
    const link = (id: string): A2uiComponent => ({ id, component: "HealthRelationshipEdge", source: "a", target: "b" }) as A2uiComponent;

    it.each<[string, A2uiComponent[]]>([
      ["lists of ids", [canvas({ [nodes]: ["a", "b"], edges: ["e"] }), card("a", { [signals]: ["r"] }), card("b"), row("r"), link("e")]],
      ["templates over the data", [
        canvas({ [nodes]: { componentId: "a", path: "/draft/nodes" }, edges: { componentId: "e", path: "/draft/links" } }),
        card("a", { [signals]: { componentId: "r", path: "signals" } }), row("r"), link("e"),
      ]],
      ["no edge", [canvas({ [nodes]: ["a"] }), card("a")]],
    ])("accepts %s", (_name, components) => {
      expect(graph(...components)).toEqual([]);
    });

    it.each<[string, A2uiComponent[], string, string]>([
      ["a canvas without a list of entities", [canvas({ edges: [] })], "/components/root", "'children' is not set"],
      ["a canvas that holds a signal row", [canvas({ [nodes]: ["r"] }), row("r")], `/components/root/${nodes}/0`, "'r' is a HealthSignalRow. This list of HealthGraphCanvas 'root' holds HealthEntityNode components"],
      ["a canvas that holds a card as an edge", [canvas({ [nodes]: ["a"], edges: ["a"] }), card("a")], "/components/root/edges/0", "holds HealthRelationshipEdge components"],
      ["a card that holds an edge", [canvas({ [nodes]: ["a"] }), card("a", { [signals]: ["e"] }), link("e")], `/components/a/${signals}/0`, "holds HealthSignalRow components"],
      ["a card that two cards hold", [canvas({ [nodes]: ["a", "b"] }), card("a", { [signals]: ["r"] }), card("b", { [signals]: ["r"] }), row("r")], `/components/b/${signals}/0`, "more than one parent"],
      ["a card that no canvas holds", [column("root", []), card("a")], "/components/a", "not reachable"],
      ["a template path that is not a pointer", [canvas({ [nodes]: { componentId: "a", path: "/draft/a~2" } }), card("a")], `/components/root/${nodes}/path`, "not a valid RFC 6901"],
    ])("finds %s", (_name, components, path, message) => {
      expect(graph(...components).map(problem => [problem.path, problem.message].join(" "))).toContainEqual(expect.stringContaining(`${path} `));
      expect(graph(...components).map(problem => problem.message).join("\n")).toContain(message);
    });
  });

  it.each<[string, A2uiComponent[], string, string]>([
    ["a canvas that sets children and nodes", [
      { id: "root", component: "HealthGraphCanvas", children: ["a"], nodes: ["a"] }, { id: "a", component: "HealthEntityNode", label: "a" },
    ], "/components/root/nodes", "HealthGraphCanvas 'root': Both 'children' and its alias 'nodes' are set. Set 'children' only."],
    ["a card that sets children and signals", [
      { id: "root", component: "HealthGraphCanvas", children: ["a"] }, { id: "a", component: "HealthEntityNode", label: "a", children: ["r"], signals: ["r"] }, { id: "r", component: "HealthSignalRow", label: "r" },
    ], "/components/a/signals", "HealthEntityNode 'a': Both 'children' and its alias 'signals' are set. Set 'children' only."],
  ])("C26 rejects %s, so that no list is ambiguous", (_name, components, path, message) => {
    expect(graph(...components)).toEqual([{ code: "GRAPH_INVALID", path, message }]);
  });
});

describe("dynamic values", () => {
  const model: JsonObject = {
    name: "Ada", count: 3, ratio: 1234567.891, flag: true, empty: "", list: ["a", "b"], when: "2026-03-04T15:06:07Z",
    people: [{ name: "Al", tags: ["x"] }, { name: "Bo", tags: [] }],
    "a/b": "slash",
  };
  const call = (name: string, args: JsonObject = {}, scope?: string) => resolveDynamicValue({ "@call": name, args }, model, scope);
  const valid = (name: string, args: JsonObject) => (call(name, args) as { valid: boolean }).valid;

  it.each<[string, unknown, string | undefined, JsonValue | undefined]>([
    ["a string literal", "plain", undefined, "plain"],
    ["a number literal", 7, undefined, 7],
    ["a literal array", [1, 2], undefined, [1, 2]],
    ["an absolute path", { "@path": "/name" }, undefined, "Ada"],
    ["an escaped path", { "@path": "/a~1b" }, undefined, "slash"],
    ["an array index path", { "@path": "/list/1" }, undefined, "b"],
    ["a missing path", { "@path": "/nope" }, undefined, undefined],
    ["a relative path in a scope", { "@path": "name" }, "/people/1", "Bo"],
    ["a nested relative path", { "@path": "tags/0" }, "/people/0", "x"],
    ["an absolute path inside a scope", { "@path": "/name" }, "/people/1", "Ada"],
    ["a prototype path", { "@path": "/__proto__" }, undefined, undefined],
    ["undefined", undefined, undefined, undefined],
  ])("resolves %s", (_name, expr, scope, expected) => {
    expect(resolveDynamicValue(expr, model, scope)).toEqual(expected);
  });

  it.each<[string, JsonObject, boolean]>([
    ["required", { value: "x" }, true],
    ["required", { value: "" }, false],
    ["required", { value: [] }, false],
    ["required", { value: ["a"] }, true],
    ["required", { value: { "@path": "/nope" } }, false],
    ["required", { value: { "@path": "/empty" } }, false],
    ["required", { value: 0 }, true],
    ["regex", { value: "abc123", pattern: "^[a-z]+\\d+$" }, true],
    ["regex", { value: "ABC", pattern: "^[a-z]+$" }, false],
    ["regex", { value: { "@path": "/name" }, pattern: "^A" }, true],
    ["regex", { value: "aa", pattern: "(a)\\1" }, false],
    ["regex", { value: "aaaa", pattern: "(a+)+$" }, false],
    ["regex", { value: "x", pattern: "(" }, false],
    ["regex", { value: "aaaa", pattern: "((a+))+$" }, false],
    ["regex", { value: "aaaa", pattern: "(a|a)+$" }, false],
    ["regex", { value: "aaaa", pattern: "(?:a|a)*$" }, false],
    ["regex", { value: "aaaa", pattern: "(a{1,5})+$" }, false],
    ["regex", { value: "aaaa", pattern: "(a?){4}a{4}" }, false],
    ["regex", { value: "aaaa", pattern: "(x(a+)y)*" }, false],
    ["regex", { value: "abab", pattern: "^(?:ab)+$" }, true],
    ["regex", { value: "http", pattern: "^(http|https)$" }, true],
    ["regex", { value: "(+", pattern: "^[(+*|]+$" }, true],
    ["regex", { value: "a+", pattern: "^(a\\+)+$" }, true],
    ["length", { value: "abc", min: 2, max: 3 }, true],
    ["length", { value: "abcd", max: 3 }, false],
    ["length", { value: "a", min: 2 }, false],
    ["length", { value: "😀😀", max: 2 }, true],
    ["numeric", { value: 5, min: 1, max: 10 }, true],
    ["numeric", { value: 11, max: 10 }, false],
    ["numeric", { value: "7", min: 5 }, true],
    ["numeric", { value: "abc", min: 5 }, false],
    ["email", { value: "ada@example.com" }, true],
    ["email", { value: "ada@example" }, false],
    ["email", { value: "no spaces@x.io" }, false],
    ["and", { values: [true, { "@path": "/flag" }] }, true],
    ["and", { values: [true, false] }, false],
    ["or", { values: [false, { "@path": "/flag" }] }, true],
    ["or", { values: [false, false] }, false],
    ["not", { value: false }, true],
    ["not", { value: { "@path": "/flag" } }, false],
    ["and", { values: [{ "@call": "required", args: { value: "x" } }, { "@call": "numeric", args: { value: 3, min: 1 } }] }, true],
  ])("%s %j is %s", (name, args, expected) => {
    const result = call(name, args);
    expect(typeof result === "boolean" ? result : (result as { valid: boolean }).valid).toBe(expected);
  });

  it.each<[string, JsonObject, JsonValue | undefined]>([
    ["formatNumber", { value: 1234567.891 }, "1,234,567.89"],
    ["formatNumber", { value: 1234567.891, decimals: 1 }, "1,234,567.9"],
    ["formatNumber", { value: 1234567.891, decimals: 0, grouping: false }, "1234568"],
    ["formatNumber", { value: { "@path": "/count" }, decimals: 2 }, "3.00"],
    ["formatNumber", { value: "abc" }, undefined],
    ["formatCurrency", { value: 1234.5, currency: "USD" }, "$1,234.50"],
    ["formatCurrency", { value: 1234.5, currency: "EUR", decimals: 0 }, "€1,235"],
    ["formatCurrency", { value: 1, currency: "not-a-code" }, undefined],
    ["formatDate", { value: { "@path": "/when" }, format: "yyyy-MM-dd HH:mm:ss" }, "2026-03-04 15:06:07"],
    ["formatDate", { value: { "@path": "/when" }, format: "EEEE, d MMMM yy" }, "Wednesday, 4 March 26"],
    ["formatDate", { value: { "@path": "/when" }, format: "MMM d, h:mm a" }, "Mar 4, 3:06 PM"],
    ["formatDate", { value: { "@path": "/when" }, format: "'at' HH" }, "at 15"],
    ["formatDate", { value: "not a date", format: "yyyy" }, undefined],
    ["pluralize", { value: 1, one: "1 item", other: "many items" }, "1 item"],
    ["pluralize", { value: 5, one: "1 item", other: "many items" }, "many items"],
    ["pluralize", { value: 0, zero: "none", one: "1 item", other: "many items" }, "none"],
    ["pluralize", { value: 0, one: "1 item", other: "many items" }, "many items"],
    ["formatString", { value: "Hi ${/name}, you have ${/count} items." }, "Hi Ada, you have 3 items."],
    ["formatString", { value: "Cost: ${formatCurrency(value:${/count}, currency:'USD', decimals:0)}" }, "Cost: $3"],
    ["formatString", { value: "Sorted ${formatNumber(value:${/ratio}, decimals:1)}" }, "Sorted 1,234,567.9"],
    ["formatString", { value: "Keep \\${/name} as text" }, "Keep ${/name} as text"],
    ["formatString", { value: "Missing ${/nope}." }, "Missing ."],
    ["formatString", { value: "Open ${/name" }, "Open ${/name"],
    ["formatString", { value: "${pluralize(value:${/count}, one:'item', other:'items')}" }, "items"],
    ["formatString", { value: "${unknownFn(value:1)}!" }, "!"],
  ])("%s %j gives %j", (name, args, expected) => {
    expect(call(name, args)).toEqual(expected);
  });

  it.each([
    ["a text with a few levels", 3, "x"],
    ["a text that nests as deep as the cap", 7, "x"],
  ])("formatString keeps %s", (_name, levels, expected) => {
    const nested = "${formatString(value:".repeat(levels) + "'x'" + ")}".repeat(levels);
    expect(call("formatString", { value: nested })).toBe(expected);
  });

  it.each([
    ["nested ${ expressions", 5_000, "${formatString(value:", ")}"],
    ["nested ${ operands", 5_000, "${formatNumber(value:", ")}"],
    ["nested braces", 5_000, "${", "}"],
  ])("formatString stops %s at a depth cap instead of overflowing the stack", (_name, levels, open, close) => {
    const hostile = open.repeat(levels) + "1" + close.repeat(levels);
    expect(() => call("formatString", { value: hostile })).not.toThrow();
    expect(typeof call("formatString", { value: hostile })).toBe("string");
  });

  it("formatString shows the text of a template that nests beyond the cap", () => {
    const nested = "${formatString(value:".repeat(12) + "'x'" + ")}".repeat(12);
    expect(call("formatString", { value: nested })).not.toBe("x");
  });

  it.each<[string, number, JsonValue | undefined]>([
    ["within the cap", 4, "1"],
    ["beyond the cap", 12, undefined],
  ])("runs function calls that nest %s", (_name, levels, expected) => {
    let nested: JsonValue = 1;
    for (let level = 0; level < levels; level += 1) nested = { "@call": "formatNumber", args: { value: nested } };
    expect(resolveDynamicValue(nested, model)).toBe(expected);
  });

  it("formatString ignores a reserved argument key", () => {
    expect(call("formatString", { value: "${formatNumber(value:1, __proto__:${/list}, decimals:2)}" })).toBe("1.00");
    expect(({} as { a?: unknown }).a).toBeUndefined();
  });

  it("formats a relative path inside a template scope", () => {
    expect(call("formatString", { value: "${name}: ${tags/0}" }, "/people/0")).toBe("Al: x");
  });

  it.each<[string | undefined, JsonValue | undefined, JsonObject]>([
    ["/people/2", 2, {}],
    ["/people/2", 3, { offset: 1 }],
    [undefined, undefined, {}],
  ])("@index in scope %j is %j", (scope, expected, args) => {
    expect(resolveDynamicValue({ "@call": "@index", args }, model, scope)).toBe(expected);
  });

  it.each<[unknown, string | null]>([
    ["https://example.com/a?b=1", "https://example.com/a?b=1"],
    ["http://localhost:5173/x", "http://localhost:5173/x"],
    ["  https://example.com  ", "https://example.com/"],
    ["javascript:alert(1)", null],
    ["data:text/html,<script>alert(1)</script>", null],
    ["vbscript:x", null],
    ["file:///etc/passwd", null],
    ["/relative/path", null],
    ["", null],
    [42, null],
    [null, null],
  ])("sanitizes the URL %j to %j", (value, expected) => {
    expect(sanitizeUrl(value)).toBe(expected);
  });

  it("returns no value from openUrl and offers the safe URL to the shell", () => {
    const safe = { "@call": "openUrl", args: { url: { "@path": "/link" } } } as const;
    const data: JsonObject = { link: "https://example.com/doc", bad: "javascript:alert(1)" };
    expect(resolveDynamicValue(safe, data)).toBeUndefined();
    expect(resolveOpenUrl(safe, data)).toBe("https://example.com/doc");
    expect(resolveOpenUrl({ "@call": "openUrl", args: { url: { "@path": "/bad" } } }, data)).toBeNull();
    expect(resolveOpenUrl({ "@call": "required", args: { value: 1 } }, data)).toBeNull();
  });

  it.each<[string, JsonObject[], boolean, string[], string?]>([
    ["no checks", [], true, []],
    ["a passing rule", [{ condition: { "@call": "required", args: { value: { "@path": "/name" } } }, message: "Name needed." }], true, []],
    ["a failing rule with its message", [{ condition: { "@call": "required", args: { value: { "@path": "/empty" } } }, message: "Say something." }], false, ["Say something."]],
    ["a failing rule without a message", [{ condition: { "@call": "required", args: { value: { "@path": "/empty" } } } }], false, ["Invalid value."]],
    ["a path to a boolean", [{ condition: { "@path": "/flag" }, message: "Flag off." }], true, []],
    ["a path to a missing value", [{ condition: { "@path": "/nope" }, message: "Gone." }], false, ["Gone."]],
    ["two failing rules", [
      { condition: { "@call": "length", args: { value: { "@path": "/name" }, min: 5 } }, message: "Too short." },
      { condition: { "@call": "email", args: { value: { "@path": "/name" } } }, message: "Not an email." },
    ], false, ["Too short.", "Not an email."]],
    ["a combined rule", [{ condition: { "@call": "and", args: { values: [{ "@call": "required", args: { value: { "@path": "/name" } } }, { "@call": "not", args: { value: { "@path": "/flag" } } }] } }, message: "Bad." }], false, ["Bad."]],
    ["a rule relative to a template scope", [{ condition: { "@call": "required", args: { value: { "@path": "name" } } }, message: "Name." }], true, [], "/people/0"],
  ])("evaluates checks: %s", (_name, rules, valid, messages, scope) => {
    expect(evaluateChecks(rules as never, model, scope)).toEqual({ valid, messages });
  });

  it.each<[string, JsonValue, string[]]>([
    ["/resources", [{}, {}], ["/resources/0", "/resources/1"]],
    ["/resources", "text", []],
    ["/nope", undefined as unknown as JsonValue, []],
    ["tags", ["a", "b", "c"], ["/people/0/tags/0", "/people/0/tags/1", "/people/0/tags/2"]],
  ])("expands the template path %j", (path, value, expected) => {
    const data: JsonObject = path === "tags" ? { people: [{ tags: value }] } : { resources: value };
    expect(templateScopes(path, data, path === "tags" ? "/people/0" : undefined)).toEqual(expected);
  });
});
