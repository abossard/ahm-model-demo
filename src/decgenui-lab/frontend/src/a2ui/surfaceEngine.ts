import type { z } from "zod";
import {
  A2UI_VERSION,
  componentSchema,
  createSurfaceMessageSchema,
  deleteSurfaceMessageSchema,
  updateComponentsMessageSchema,
  updateDataModelMessageSchema,
} from "./contracts";
import type { A2uiComponent, CheckRule, ChildList, CommittedSurface, FunctionCall, JsonObject, JsonValue } from "./contracts";
import { CHILD_SLOTS, slotNames, slotProblem } from "./healthGraph/vocabulary";
import type { ChildSlot } from "./healthGraph/vocabulary";

/**
 * The pure A2UI v1.0 surface engine. It holds no state and does no I/O. Every function takes values and returns new values.
 * The browser shell (store.ts, the renderers) calls it. It mirrors the server rules of A2uiSurfaceReducer and DataModelRootPolicy.
 * Of a HealthGraphCanvas it mirrors the child lists. The server also checks the entity keys and the edges, and the canvas draws only what it can read.
 */

// ---- results and diagnostics ----

export type DiagnosticCode = "A2UI_VALIDATION" | "GRAPH_INVALID" | "RESERVED_DATA_PATH";
export type SurfaceDiagnostic = { readonly code: DiagnosticCode; readonly path: string; readonly message: string };

export type Surface = {
  readonly surfaceId: string;
  readonly catalogId: string;
  readonly components: ReadonlyMap<string, A2uiComponent>;
  readonly dataModel: JsonObject;
};

export type ApplyResult =
  | { readonly ok: true; readonly surface: Surface | null }
  | { readonly ok: false; readonly diagnostics: readonly SurfaceDiagnostic[] };

export type LocalWriteResult =
  | { readonly ok: true; readonly surface: Surface }
  | { readonly ok: false; readonly diagnostics: readonly SurfaceDiagnostic[] };

const fail = (diagnostics: readonly SurfaceDiagnostic[]): { ok: false; diagnostics: readonly SurfaceDiagnostic[] } => ({ ok: false, diagnostics });
const diagnostic = (code: DiagnosticCode, path: string, message: string): SurfaceDiagnostic => ({ code, path, message });

// ---- JSON values ----

export function isJsonObject(value: unknown): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

const hasOwn = (object: object, key: string): boolean => Object.hasOwn(object, key);

// ---- RFC 6901 JSON Pointer ----

const RESERVED_KEYS: ReadonlySet<string> = new Set(["__proto__", "constructor", "prototype"]);

export const isReservedKey = (key: string): boolean => RESERVED_KEYS.has(key);

export type PointerError = { readonly kind: "syntax" | "reserved"; readonly message: string };
export type PointerParse = { readonly ok: true; readonly tokens: string[] } | { readonly ok: false; readonly error: PointerError };

export const escapePointerToken = (token: string): string => token.replaceAll("~", "~0").replaceAll("/", "~1");

export const encodePointer = (tokens: readonly string[]): string =>
  tokens.length === 0 ? "" : `/${tokens.map(escapePointerToken).join("/")}`;

function unescapeToken(raw: string): string | null {
  let token = "";
  for (let i = 0; i < raw.length; i += 1) {
    if (raw[i] !== "~") {
      token += raw[i];
      continue;
    }
    const next = raw[i + 1];
    if (next !== "0" && next !== "1") return null;
    token += next === "0" ? "~" : "/";
    i += 1;
  }
  return token;
}

/** "" is the whole document. Any other pointer starts with "/". Only ~0 and ~1 may follow "~". A reserved key is no segment. */
export function parsePointer(pointer: string): PointerParse {
  if (pointer.length === 0) return { ok: true, tokens: [] };
  if (pointer[0] !== "/") return { ok: false, error: { kind: "syntax", message: `'${pointer}' is not a valid RFC 6901 JSON Pointer.` } };
  const tokens: string[] = [];
  for (const raw of pointer.slice(1).split("/")) {
    const token = unescapeToken(raw);
    if (token === null) {
      return { ok: false, error: { kind: "syntax", message: `'${pointer}' is not a valid RFC 6901 JSON Pointer. Only ~0 and ~1 may follow '~'.` } };
    }
    if (isReservedKey(token)) return { ok: false, error: { kind: "reserved", message: `'${token}' is a reserved key. Use another name.` } };
    tokens.push(token);
  }
  return { ok: true, tokens };
}

const ARRAY_INDEX = /^(?:0|[1-9][0-9]*)$/;
const toIndex = (token: string): number | null => (ARRAY_INDEX.test(token) ? Number(token) : null);

function child(node: JsonValue | undefined, token: string): JsonValue | undefined {
  if (Array.isArray(node)) {
    const index = toIndex(token);
    return index !== null && index < node.length ? node[index] : undefined;
  }
  if (isJsonObject(node) && hasOwn(node, token)) return node[token];
  return undefined;
}

/** The value at the pointer, or undefined when the pointer is malformed or names nothing. */
export function getAtPointer(root: JsonValue | undefined, pointer: string): JsonValue | undefined {
  const parsed = parsePointer(pointer);
  if (!parsed.ok) return undefined;
  let node = root;
  for (const token of parsed.tokens) {
    node = child(node, token);
    if (node === undefined) return undefined;
  }
  return node;
}

type PointerResult<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly error: PointerError };
const pointerFail = (message: string): { ok: false; error: PointerError } => ({ ok: false, error: { kind: "syntax", message } });
const isContainer = (value: JsonValue | undefined): value is JsonObject | JsonValue[] => Array.isArray(value) || isJsonObject(value);

function withIndex(array: readonly JsonValue[], index: number, value: JsonValue): JsonValue[] {
  const next = [...array];
  next[index] = value;
  return next;
}

function setIn(node: JsonValue, tokens: readonly string[], value: JsonValue, pointer: string): PointerResult<JsonValue> {
  const [head, ...rest] = tokens;
  if (Array.isArray(node)) {
    const index = head === "-" ? node.length : toIndex(head);
    if (index === null || index > node.length) return pointerFail(`'${head}' is not a valid index of the array at '${pointer}'.`);
    if (rest.length === 0) return { ok: true, value: withIndex(node, index, value) };
    const existing = node[index];
    if (!isContainer(existing)) return pointerFail(`'${pointer}' does not lead through an object or array at '${head}'.`);
    const next = setIn(existing, rest, value, pointer);
    return next.ok ? { ok: true, value: withIndex(node, index, next.value) } : next;
  }
  if (!isJsonObject(node)) return pointerFail(`'${pointer}' does not lead through an object or array at '${head}'.`);
  if (rest.length === 0) return { ok: true, value: { ...node, [head]: value } };
  const existing = hasOwn(node, head) ? node[head] : null;
  const base = existing === null ? {} : existing;
  if (!isContainer(base)) return pointerFail(`'${pointer}' does not lead through an object or array at '${head}'.`);
  const next = setIn(base, rest, value, pointer);
  return next.ok ? { ok: true, value: { ...node, [head]: next.value } } : next;
}

function removeIn(node: JsonValue | undefined, tokens: readonly string[]): JsonValue | undefined {
  const [head, ...rest] = tokens;
  if (Array.isArray(node)) {
    const index = toIndex(head);
    if (index === null || index >= node.length) return node;
    if (rest.length === 0) return node.filter((_, at) => at !== index);
    return withIndex(node, index, removeIn(node[index], rest) ?? null);
  }
  if (!isJsonObject(node) || !hasOwn(node, head)) return node;
  if (rest.length === 0) {
    const { [head]: _removed, ...kept } = node;
    return kept;
  }
  return { ...node, [head]: removeIn(node[head], rest) ?? null };
}

/** A copy of root with the value set. A null value removes the key or element, as A2UI v1.0 defines. Missing object keys on the way are created. */
export function setAtPointer(root: JsonObject, pointer: string, value: JsonValue): PointerResult<JsonObject> {
  const parsed = parsePointer(pointer);
  if (!parsed.ok) return parsed;
  if (parsed.tokens.length === 0) return pointerFail("The root pointer cannot be set. Replace the whole object instead.");
  if (value === null) return removeAtPointer(root, pointer);
  const next = setIn(root, parsed.tokens, value, pointer);
  return next.ok ? { ok: true, value: next.value as JsonObject } : next;
}

/** A copy of root without the key or element. A missing target is not an error. */
export function removeAtPointer(root: JsonObject, pointer: string): PointerResult<JsonObject> {
  const parsed = parsePointer(pointer);
  if (!parsed.ok) return parsed;
  if (parsed.tokens.length === 0) return pointerFail("The root pointer cannot be removed.");
  return { ok: true, value: removeIn(root, parsed.tokens) as JsonObject };
}

/** The first object key at any depth that no pointer may name. Returns its path inside the value, or null. */
export function findReservedKey(value: JsonValue, at = ""): string | null {
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i += 1) {
      const found = findReservedKey(value[i], `${at}/${i}`);
      if (found !== null) return found;
    }
  } else if (isJsonObject(value)) {
    for (const [key, entry] of Object.entries(value)) {
      const path = `${at}/${escapePointerToken(key)}`;
      if (isReservedKey(key)) return path;
      const found = findReservedKey(entry, path);
      if (found !== null) return found;
    }
  }
  return null;
}

// ---- data model ownership ----

export const SERVER_OWNED_ROOTS = [
  "model", "diff", "signals", "gaps", "readiness", "milestones", "resources", "stage",
  "intentHypotheses", "questionList", "planDocuments", "planMarkdown", "modelspecMarkdown", "modelSpecMarkdown", "workloadConfirmed",
] as const;
export const AGENT_OWNED_ROOTS = ["draft", "ui"] as const;
export type RootOwnership = "ServerOwned" | "AgentOwned" | "Unknown";

export function classifyRoot(root: string): RootOwnership {
  if ((SERVER_OWNED_ROOTS as readonly string[]).includes(root)) return "ServerOwned";
  if ((AGENT_OWNED_ROOTS as readonly string[]).includes(root)) return "AgentOwned";
  return "Unknown";
}

/** The ownership of the root a pointer starts in. A whole-model pointer or a malformed pointer is Unknown. */
export function classifyPointer(pointer: string): RootOwnership {
  const parsed = parsePointer(pointer);
  return parsed.ok && parsed.tokens.length > 0 ? classifyRoot(parsed.tokens[0]) : "Unknown";
}

/** A local input edit may change only a path strictly below /draft or /ui. */
export function isLocallyWritable(pointer: string): boolean {
  const parsed = parsePointer(pointer);
  return parsed.ok && parsed.tokens.length >= 2 && classifyRoot(parsed.tokens[0]) === "AgentOwned";
}

/** The check of an agent updateDataModel write. The path is required and lies below /draft or /ui. */
export function checkDataModelUpdate(path: string | undefined, value: JsonValue): SurfaceDiagnostic | null {
  const at = "/updateDataModel/path";
  if (path === undefined || path === "" || path === "/") {
    return diagnostic("RESERVED_DATA_PATH", at, "An update needs a path below /draft or /ui. The whole data model is not writable.");
  }
  const parsed = parsePointer(path);
  if (!parsed.ok) {
    return diagnostic(parsed.error.kind === "reserved" ? "RESERVED_DATA_PATH" : "A2UI_VALIDATION", at, parsed.error.message);
  }
  const root = parsed.tokens[0];
  switch (classifyRoot(root)) {
    case "ServerOwned":
      return diagnostic("RESERVED_DATA_PATH", at, `'/${root}' is derived by the server. Write only below /draft or /ui.`);
    case "Unknown":
      return diagnostic("RESERVED_DATA_PATH", at, `'/${root}' is not a data-model root. Write only below /draft or /ui.`);
    case "AgentOwned": {
      if (parsed.tokens.length === 1 && value !== null && !isJsonObject(value)) {
        return diagnostic("A2UI_VALIDATION", "/updateDataModel/value", `'/${root}' holds an object.`);
      }
      const reserved = findReservedKey(value);
      return reserved === null ? null : diagnostic("RESERVED_DATA_PATH", `/updateDataModel/value${reserved}`, "A reserved key is not allowed. Use another name.");
    }
  }
}

function checkInitialModel(dataModel: JsonObject | undefined): SurfaceDiagnostic | null {
  if (dataModel === undefined) return null;
  for (const [key, root] of Object.entries(dataModel)) {
    const at = `/createSurface/dataModel/${escapePointerToken(key)}`;
    const ownership = classifyRoot(key);
    if (ownership !== "AgentOwned") {
      return diagnostic("RESERVED_DATA_PATH", at, ownership === "ServerOwned"
        ? `'/${key}' is derived by the server. Write only below /draft or /ui.`
        : `'/${key}' is not a data-model root. Write only below /draft or /ui.`);
    }
    if (root !== null && !isJsonObject(root)) return diagnostic("A2UI_VALIDATION", at, `'/${key}' holds an object.`);
    const reserved = findReservedKey(root);
    if (reserved !== null) return diagnostic("RESERVED_DATA_PATH", `${at}${reserved}`, "A reserved key is not allowed. Use another name.");
  }
  return null;
}

// ---- component graph ----

type Edge = {
  readonly path: string;
  readonly target: string;
  /** The binding path of a template, and where it is written. */
  readonly template?: { readonly binding: string; readonly at: string };
  /** The component that every child of the list must be. */
  readonly expected?: string;
};

/** The references of a child list: an array of component ids, or a template over a list of the data model. */
function listEdges(at: string, name: string, list: ChildList, expected?: string): Edge[] {
  return Array.isArray(list)
    ? list.map((target, index) => ({ path: `${at}/${name}/${index}`, target, expected }))
    : [{ path: `${at}/${name}/componentId`, target: list.componentId, template: { binding: list.path, at: `${at}/${name}/path` }, expected }];
}

/** The names of a slot that a component sets: its property, its alias, or both. */
const namesSet = (component: A2uiComponent, slot: ChildSlot): string[] => slotNames(slot).filter(name => name in component);

/** The list of a slot, from its property or its alias. A component that sets both is reported by checkSurfaceGraph, and the property wins here. */
function slotEdges(at: string, component: A2uiComponent, slot: ChildSlot): Edge[] {
  const [name] = namesSet(component, slot);
  return name === undefined ? [] : listEdges(at, name, (component as Record<string, unknown>)[name] as ChildList, slot.type);
}

function referencesOf(id: string, component: A2uiComponent): Edge[] {
  const at = `/components/${escapePointerToken(id)}`;
  switch (component.component) {
    case "Column":
    case "Row":
    case "List":
      return listEdges(at, "children", component.children);
    case "HealthGraphCanvas":
    case "HealthEntityNode":
      return CHILD_SLOTS[component.component].flatMap(slot => slotEdges(at, component, slot));
    case "Card":
    case "Button":
      return [{ path: `${at}/child`, target: component.child }];
    case "Tabs":
      return component.tabs.map((tab, index) => ({ path: `${at}/tabs/${index}/child`, target: tab.child }));
    case "Modal":
      return [
        { path: `${at}/trigger`, target: component.trigger },
        { path: `${at}/content`, target: component.content },
      ];
    default:
      return [];
  }
}

function reachableFromRoot(components: ReadonlyMap<string, A2uiComponent>): Set<string> {
  const reached = new Set<string>();
  if (!components.has("root")) return reached;
  const pending = ["root"];
  reached.add("root");
  for (let id = pending.pop(); id !== undefined; id = pending.pop()) {
    for (const edge of referencesOf(id, components.get(id)!)) {
      if (components.has(edge.target) && !reached.has(edge.target)) {
        reached.add(edge.target);
        pending.push(edge.target);
      }
    }
  }
  return reached;
}

function findCycle(
  id: string,
  edges: ReadonlyMap<string, readonly string[]>,
  state: Map<string, 1 | 2>,
  stack: string[],
): string[] | null {
  const seen = state.get(id);
  if (seen === 2) return null;
  if (seen === 1) return [...stack.slice(stack.indexOf(id)), id];
  state.set(id, 1);
  stack.push(id);
  for (const next of edges.get(id) ?? []) {
    const cycle = findCycle(next, edges, state, stack);
    if (cycle) return cycle;
  }
  stack.pop();
  state.set(id, 2);
  return null;
}

function bindingProblem(path: string, at: string): SurfaceDiagnostic | null {
  if (path.length === 0) return diagnostic("GRAPH_INVALID", at, "A binding path has at least one character.");
  const parsed = parsePointer(path.startsWith("/") ? path : `/${path}`);
  if (parsed.ok) return null;
  return diagnostic(parsed.error.kind === "reserved" ? "RESERVED_DATA_PATH" : "GRAPH_INVALID", at, parsed.error.message);
}

function scanBindings(node: unknown, at: string, problems: SurfaceDiagnostic[]): void {
  if (Array.isArray(node)) {
    node.forEach((item, index) => scanBindings(item, `${at}/${index}`, problems));
  } else if (typeof node === "object" && node !== null) {
    for (const [key, value] of Object.entries(node)) {
      const path = `${at}/${escapePointerToken(key)}`;
      if (key === "@path" && typeof value === "string") {
        const problem = bindingProblem(value, path);
        if (problem) problems.push(problem);
      } else {
        scanBindings(value, path, problems);
      }
    }
  }
}

/** The graph invariants of a component set: a root, valid references, one parent each, no cycle, valid binding paths. */
export function checkSurfaceGraph(components: ReadonlyMap<string, A2uiComponent>): SurfaceDiagnostic[] {
  const problems: SurfaceDiagnostic[] = [];
  if (!components.has("root")) problems.push(diagnostic("GRAPH_INVALID", "/components", "The surface needs a component with the id 'root'."));

  const reached = reachableFromRoot(components);
  const parents = new Map<string, string>();
  const edges = new Map<string, string[]>();
  for (const [id, component] of components) {
    const targets: string[] = [];
    edges.set(id, targets);
    for (const edge of referencesOf(id, component)) {
      if (edge.template !== undefined) {
        const problem = bindingProblem(edge.template.binding, edge.template.at);
        if (problem) problems.push(problem);
      }
      const target = components.get(edge.target);
      if (edge.target === "root") {
        problems.push(diagnostic("GRAPH_INVALID", edge.path, "'root' is the top of the surface. No component can hold it as a child."));
      } else if (target === undefined) {
        problems.push(diagnostic("GRAPH_INVALID", edge.path, `The reference '${edge.target}' names no component.`));
      } else if (edge.expected !== undefined && target.component !== edge.expected) {
        problems.push(diagnostic("GRAPH_INVALID", edge.path, `'${edge.target}' is a ${target.component}. This list of ${component.component} '${id}' holds ${edge.expected} components.`));
      } else if (parents.has(edge.target)) {
        problems.push(diagnostic("GRAPH_INVALID", edge.path, `Component '${edge.target}' has more than one parent: '${parents.get(edge.target)}' and '${id}'.`));
      } else {
        parents.set(edge.target, id);
        targets.push(edge.target);
      }
    }
    const at = `/components/${escapePointerToken(id)}`;
    scanBindings(component, at, problems);
    if (components.has("root") && !reached.has(id)) {
      problems.push(diagnostic("GRAPH_INVALID", at, `Component '${id}' is not reachable from 'root'. Reference it from a parent or remove it.`));
    }
    // A list is set by its property or by its alias, never by both, and a required list is set by one of them.
    for (const slot of CHILD_SLOTS[component.component] ?? []) {
      const problem = slotProblem(slot, namesSet(component, slot));
      if (problem) problems.push(diagnostic("GRAPH_INVALID", problem.at === null ? at : `${at}/${problem.at}`, `${component.component} '${id}': ${problem.message}`));
    }
  }

  const state = new Map<string, 1 | 2>();
  for (const id of edges.keys()) {
    const cycle = findCycle(id, edges, state, []);
    if (cycle) {
      problems.push(diagnostic("GRAPH_INVALID", `/components/${escapePointerToken(cycle[0])}`, `Components form a cycle: ${cycle.join(" > ")}.`));
      break;
    }
  }
  return problems;
}

// ---- applying agent messages ----

const MAX_ISSUES = 10;

function issuesOf(error: z.ZodError, at: string): SurfaceDiagnostic[] {
  return error.issues.slice(0, MAX_ISSUES).map(issue =>
    diagnostic("A2UI_VALIDATION", `${at}${encodePointer(issue.path.map(String))}` || "/", issue.message));
}

type Working = { readonly surface: Surface | null; readonly submitted: ReadonlySet<string> };
type StepResult = { readonly ok: true; readonly working: Working } | { readonly ok: false; readonly diagnostics: readonly SurfaceDiagnostic[] };

const OPERATIONS = ["createSurface", "updateComponents", "updateDataModel", "deleteSurface", "callRendererFunction", "agentFunctionResponse"] as const;

function agentRoots(dataModel: JsonObject | undefined): JsonObject {
  const roots: JsonObject = {};
  for (const root of AGENT_OWNED_ROOTS) roots[root] = dataModel && hasOwn(dataModel, root) ? dataModel[root] : {};
  return roots;
}

function sendSurface(working: Working, surfaceId: string, at: string): SurfaceDiagnostic | null {
  if (working.surface === null) return diagnostic("A2UI_VALIDATION", `${at}/surfaceId`, `Surface '${surfaceId}' does not exist. Send createSurface first.`);
  if (working.surface.surfaceId !== surfaceId) {
    return diagnostic("A2UI_VALIDATION", `${at}/surfaceId`, `Surface '${surfaceId}' is not the session surface '${working.surface.surfaceId}'.`);
  }
  return null;
}

function addComponents(
  components: ReadonlyMap<string, A2uiComponent>,
  submitted: ReadonlySet<string>,
  list: readonly A2uiComponent[],
  at: string,
): { components: Map<string, A2uiComponent>; submitted: Set<string> } | SurfaceDiagnostic[] {
  const next = new Map(components);
  const sent = new Set(submitted);
  const inMessage = new Set<string>();
  const problems: SurfaceDiagnostic[] = [];
  list.forEach((component, index) => {
    if (inMessage.has(component.id)) {
      problems.push(diagnostic("GRAPH_INVALID", `${at}/${index}/id`, `Component id '${component.id}' appears more than once in this message.`));
      return;
    }
    inMessage.add(component.id);
    next.set(component.id, component);
    sent.add(component.id);
  });
  return problems.length > 0 ? problems : { components: next, submitted: sent };
}

function parseMessage(raw: unknown, at: string): { ok: true; operation: (typeof OPERATIONS)[number]; message: unknown } | { ok: false; diagnostics: SurfaceDiagnostic[] } {
  if (!isJsonObject(raw)) return { ok: false, diagnostics: [diagnostic("A2UI_VALIDATION", at || "/", "The A2UI message must be a JSON object.")] };
  if (raw.version !== A2UI_VERSION) {
    return { ok: false, diagnostics: [diagnostic("A2UI_VALIDATION", `${at}/version`, `Unsupported A2UI version ${JSON.stringify(raw.version ?? null)}. Expected "1.0".`)] };
  }
  const operations = Object.keys(raw).filter(key => key !== "version");
  if (operations.length !== 1 || !(OPERATIONS as readonly string[]).includes(operations[0])) {
    return { ok: false, diagnostics: [diagnostic("A2UI_VALIDATION", at || "/", "An A2UI message has \"version\" and exactly one known operation.")] };
  }
  return { ok: true, operation: operations[0] as (typeof OPERATIONS)[number], message: raw };
}

function applyOne(working: Working, raw: unknown, at: string): StepResult {
  const parsed = parseMessage(raw, at);
  if (!parsed.ok) return fail(parsed.diagnostics);

  switch (parsed.operation) {
    case "createSurface": {
      const result = createSurfaceMessageSchema.safeParse(parsed.message);
      if (!result.success) return fail(issuesOf(result.error, at));
      const { createSurface } = result.data;
      if (working.surface !== null) {
        return fail([diagnostic("A2UI_VALIDATION", `${at}/createSurface/surfaceId`, `Surface '${working.surface.surfaceId}' exists. Send deleteSurface before createSurface.`)]);
      }
      // The checks read the message as it arrived. A schema parse may drop a prototype key, so it cannot vouch for the data.
      const initial = (parsed.message as { createSurface: { dataModel?: JsonObject } }).createSurface.dataModel;
      const violation = checkInitialModel(initial);
      if (violation) return fail([{ ...violation, path: `${at}${violation.path}` }]);
      const base: Surface = {
        surfaceId: createSurface.surfaceId,
        catalogId: createSurface.catalogId ?? "",
        components: new Map(),
        dataModel: agentRoots(initial),
      };
      if (!createSurface.components) return { ok: true, working: { surface: base, submitted: new Set() } };
      const added = addComponents(base.components, new Set(), createSurface.components, `${at}/createSurface/components`);
      return Array.isArray(added)
        ? fail(added)
        : { ok: true, working: { surface: { ...base, components: added.components }, submitted: added.submitted } };
    }
    case "updateComponents": {
      const result = updateComponentsMessageSchema.safeParse(parsed.message);
      if (!result.success) return fail(issuesOf(result.error, at));
      const { updateComponents } = result.data;
      const missing = sendSurface(working, updateComponents.surfaceId, `${at}/updateComponents`);
      if (missing) return fail([missing]);
      const added = addComponents(working.surface!.components, working.submitted, updateComponents.components, `${at}/updateComponents/components`);
      return Array.isArray(added)
        ? fail(added)
        : { ok: true, working: { surface: { ...working.surface!, components: added.components }, submitted: added.submitted } };
    }
    case "updateDataModel": {
      const result = updateDataModelMessageSchema.safeParse(parsed.message);
      if (!result.success) return fail(issuesOf(result.error, at));
      const { updateDataModel } = result.data;
      const value = (parsed.message as { updateDataModel: { value: JsonValue } }).updateDataModel.value;
      const missing = sendSurface(working, updateDataModel.surfaceId, `${at}/updateDataModel`);
      if (missing) return fail([missing]);
      const violation = checkDataModelUpdate(updateDataModel.path, value);
      if (violation) return fail([{ ...violation, path: `${at}${violation.path}` }]);
      const tokens = (parsePointer(updateDataModel.path!) as { tokens: string[] }).tokens;
      const surface = working.surface!;
      if (tokens.length === 1) {
        const dataModel = { ...surface.dataModel, [tokens[0]]: value ?? {} };
        return { ok: true, working: { ...working, surface: { ...surface, dataModel } } };
      }
      const written = setAtPointer(surface.dataModel, updateDataModel.path!, value);
      return written.ok
        ? { ok: true, working: { ...working, surface: { ...surface, dataModel: written.value } } }
        : fail([diagnostic("A2UI_VALIDATION", `${at}/updateDataModel/path`, written.error.message)]);
    }
    case "deleteSurface": {
      const result = deleteSurfaceMessageSchema.safeParse(parsed.message);
      if (!result.success) return fail(issuesOf(result.error, at));
      const missing = sendSurface(working, result.data.deleteSurface.surfaceId, `${at}/deleteSurface`);
      return missing ? fail([missing]) : { ok: true, working: { surface: null, submitted: new Set() } };
    }
    default:
      return fail([diagnostic("A2UI_VALIDATION", at || "/", "The builder surface applies createSurface, updateComponents, updateDataModel and deleteSurface only.")]);
  }
}

/**
 * Apply one agent message. A single message may leave a half-built tree, so the graph check waits for the end of a batch.
 * Server-owned roots are never touched here.
 */
export function applyAgentMessage(surface: Surface | null, message: unknown): ApplyResult {
  const step = applyOne({ surface, submitted: new Set() }, message, "");
  return step.ok ? { ok: true, surface: step.working.surface } : step;
}

/** A component that lost its parent leaves the surface. One that this batch sent again stays, and the graph check reports it. */
function prune(surface: Surface, submitted: ReadonlySet<string>): Surface {
  const reached = reachableFromRoot(surface.components);
  if (reached.size === 0) return surface;
  const kept = new Map([...surface.components].filter(([id]) => reached.has(id) || submitted.has(id)));
  return kept.size === surface.components.size ? surface : { ...surface, components: kept };
}

function mergeServerRoots(surface: Surface, current: Surface | null, serverDataRoots: JsonObject): Surface {
  const dataModel: JsonObject = agentRoots(surface.dataModel);
  for (const root of SERVER_OWNED_ROOTS) {
    if (hasOwn(serverDataRoots, root)) dataModel[root] = serverDataRoots[root];
    else if (current && hasOwn(current.dataModel, root)) dataModel[root] = current.dataModel[root];
  }
  return { ...surface, dataModel };
}

/**
 * Apply an ordered batch as one atomic step: the first problem rejects the whole batch.
 * After the last message, a component that lost its parent is pruned and the graph invariants must hold.
 * The server roots in serverDataRoots always win. A root it omits keeps its value from the current surface.
 */
export function applyAgentMessages(surface: Surface | null, messages: readonly unknown[], serverDataRoots: JsonObject = {}): ApplyResult {
  const foreign = Object.keys(serverDataRoots).find(key => classifyRoot(key) !== "ServerOwned");
  if (foreign !== undefined) return fail([diagnostic("RESERVED_DATA_PATH", `/serverDataRoots/${escapePointerToken(foreign)}`, `'${foreign}' is not a server-owned data-model root.`)]);

  let working: Working = { surface, submitted: new Set() };
  for (let index = 0; index < messages.length; index += 1) {
    const step = applyOne(working, messages[index], `/messages/${index}`);
    if (!step.ok) return step;
    working = step.working;
  }
  if (working.surface === null) return { ok: true, surface: null };

  const pruned = prune(working.surface, working.submitted);
  const problems = checkSurfaceGraph(pruned.components);
  return problems.length > 0 ? fail(problems) : { ok: true, surface: mergeServerRoots(pruned, surface, serverDataRoots) };
}

/** The surface a committed snapshot describes. The committed data model already holds the server roots. */
export function surfaceFromCommitted(committed: CommittedSurface): ApplyResult {
  const components = new Map<string, A2uiComponent>();
  const problems: SurfaceDiagnostic[] = [];
  committed.components.forEach((raw, index) => {
    const parsed = componentSchema.safeParse(raw);
    if (parsed.success) components.set(parsed.data.id, parsed.data);
    else problems.push(...issuesOf(parsed.error, `/components/${index}`));
  });
  if (problems.length === 0) problems.push(...checkSurfaceGraph(components));
  if (problems.length > 0) return fail(problems);
  return {
    ok: true,
    surface: {
      surfaceId: committed.surfaceId,
      catalogId: committed.catalogId,
      components,
      dataModel: committed.dataModel as unknown as JsonObject,
    },
  };
}

/** The server-owned roots of a data model. Pass them to applyAgentMessages. */
export function serverRootsOf(dataModel: JsonObject): JsonObject {
  const roots: JsonObject = {};
  for (const root of SERVER_OWNED_ROOTS) if (hasOwn(dataModel, root)) roots[root] = dataModel[root];
  return roots;
}

/** Write one input value. Only a path strictly below /draft or /ui may change. A relative path continues the template scope. */
export function setLocalDataValue(surface: Surface, path: string, value: JsonValue, scopePrefix?: string): LocalWriteResult {
  if (!path.startsWith("/") && scopePrefix === undefined) {
    return fail([diagnostic("A2UI_VALIDATION", path, "A relative path needs the scope of a template item. Use an absolute pointer below /draft or /ui.")]);
  }
  const pointer = resolvePath(path, scopePrefix);
  const parsed = parsePointer(pointer);
  if (!parsed.ok) return fail([diagnostic(parsed.error.kind === "reserved" ? "RESERVED_DATA_PATH" : "A2UI_VALIDATION", pointer, parsed.error.message)]);
  if (!isLocallyWritable(pointer)) {
    const root = parsed.tokens[0];
    return fail([diagnostic("RESERVED_DATA_PATH", pointer, root !== undefined && classifyRoot(root) === "ServerOwned"
      ? `'/${root}' is derived by the server. An input writes only below /draft or /ui.`
      : "An input writes only to a path strictly below /draft or /ui.")]);
  }
  const reserved = findReservedKey(value);
  if (reserved !== null) return fail([diagnostic("RESERVED_DATA_PATH", `${pointer}${reserved}`, "A reserved key is not allowed. Use another name.")]);
  const written = setAtPointer(surface.dataModel, pointer, value);
  return written.ok
    ? { ok: true, surface: { ...surface, dataModel: written.value } }
    : fail([diagnostic("A2UI_VALIDATION", pointer, written.error.message)]);
}

// ---- bindings ----

export const isBinding = (expr: unknown): expr is { "@path": string } =>
  isJsonObject(expr) && hasOwn(expr, "@path") && typeof expr["@path"] === "string";

export const isFunctionCall = (expr: unknown): expr is FunctionCall =>
  isJsonObject(expr) && hasOwn(expr, "@call") && typeof expr["@call"] === "string";

/** An absolute pointer stays. A relative path continues the scope of the enclosing template item. */
export function resolvePath(path: string, scopePrefix?: string): string {
  if (path.startsWith("/")) return path;
  const scope = scopePrefix ?? "";
  return path === "" ? scope : `${scope}/${path}`;
}

/** The absolute pointer of a bound value that a local edit may write, or null for a literal, a call or a read-only root. */
export function writablePathOf(expr: unknown, scopePrefix?: string): string | null {
  if (!isBinding(expr) || (!expr["@path"].startsWith("/") && scopePrefix === undefined)) return null;
  const pointer = resolvePath(expr["@path"], scopePrefix);
  return isLocallyWritable(pointer) ? pointer : null;
}

/** The scope pointers of the items of a List or template Column and Row. */
export function templateScopes(path: string, dataModel: JsonObject, scopePrefix?: string): string[] {
  const absolute = resolvePath(path, scopePrefix);
  const list = getAtPointer(dataModel, absolute);
  return Array.isArray(list) ? list.map((_, index) => `${absolute}/${index}`) : [];
}

// ---- coercion ----

export const toBoolean = (value: JsonValue | undefined): boolean => {
  if (typeof value === "boolean") return value;
  if (isJsonObject(value) && typeof value.valid === "boolean") return value.valid;
  return Boolean(value);
};

export function toText(value: JsonValue | undefined): string {
  if (value === undefined || value === null) return "";
  return typeof value === "object" ? JSON.stringify(value) : String(value);
}

export function toNumber(value: JsonValue | undefined): number | undefined {
  if (typeof value === "number") return Number.isFinite(value) ? value : undefined;
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : undefined;
  }
  return undefined;
}

export function toStringList(value: JsonValue | undefined): string[] {
  if (Array.isArray(value)) return value.filter((item): item is string => typeof item === "string");
  return typeof value === "string" ? [value] : [];
}

// ---- functions ----

type Context = { readonly dataModel: JsonObject; readonly scope: string | undefined; readonly depth: number };

/** A function call inside a function call, or a ${...} inside a ${...}, may nest this deep. A deeper one is cut off, so a hostile text cannot exhaust the stack. */
const MAX_NESTING = 8;
const deeper = (ctx: Context): Context => ({ ...ctx, depth: ctx.depth + 1 });

const valid = (ok: boolean): JsonObject => ({ valid: ok });

function codePointLength(value: JsonValue | undefined): number {
  if (typeof value === "string") return [...value].length;
  if (Array.isArray(value)) return value.length;
  return value === undefined || value === null ? 0 : [...String(value)].length;
}

/** True when a group that a quantifier repeats holds a nested group, an alternation or its own quantifier. Such a pattern can backtrack without end. */
function repeatsComplexGroup(pattern: string): boolean {
  const open: { complex: boolean }[] = [];
  let inClass = false;
  for (let i = 0; i < pattern.length; i += 1) {
    const char = pattern[i];
    if (char === "\\") {
      i += 1;
    } else if (inClass) {
      inClass = char !== "]";
    } else if (char === "[") {
      inClass = true;
    } else if (char === "(") {
      const top = open.at(-1);
      if (top) top.complex = true;
      open.push({ complex: false });
      // A non-capturing group or a lookahead names its kind with "?". That "?" is no quantifier.
      if (pattern[i + 1] === "?") i += 2;
    } else if (char === ")") {
      const next = pattern[i + 1];
      if (open.pop()?.complex && (next === "+" || next === "*" || next === "{")) return true;
    } else if (char === "|" || char === "+" || char === "*" || char === "{" || char === "?") {
      const top = open.at(-1);
      if (top) top.complex = true;
    }
  }
  return false;
}

function compileSafeRegex(pattern: string): RegExp | null {
  if ([...pattern].length > 256) return null;
  // The A2UI regex dialect forbids backreferences, lookbehind, named groups and \p{...}.
  if (/\\[1-9]|\\k<|\(\?<[=!]|\(\?<[A-Za-z_]|\\[pP]\{/.test(pattern)) return null;
  if (repeatsComplexGroup(pattern)) return null;
  try {
    return new RegExp(pattern, "u");
  } catch {
    return null;
  }
}

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const DATE_TOKEN = /'([^']*)'|yyyy|yy|MMMM|MMM|MM|M|EEEE|EEE|E|dd|d|HH|H|hh|h|mm|ss|a/g;

/** A Unicode TR35 date pattern, read in UTC so that the text does not depend on the machine. */
function formatDatePattern(date: Date, pattern: string): string {
  const pad = (value: number, width = 2) => String(value).padStart(width, "0");
  const hours = date.getUTCHours();
  return pattern.replace(DATE_TOKEN, (token, literal: string | undefined) => {
    if (literal !== undefined) return literal;
    switch (token) {
      case "yyyy": return pad(date.getUTCFullYear(), 4);
      case "yy": return pad(date.getUTCFullYear() % 100);
      case "MMMM": return MONTHS[date.getUTCMonth()];
      case "MMM": return MONTHS[date.getUTCMonth()].slice(0, 3);
      case "MM": return pad(date.getUTCMonth() + 1);
      case "M": return String(date.getUTCMonth() + 1);
      case "EEEE": return DAYS[date.getUTCDay()];
      case "EEE":
      case "E": return DAYS[date.getUTCDay()].slice(0, 3);
      case "dd": return pad(date.getUTCDate());
      case "d": return String(date.getUTCDate());
      case "HH": return pad(hours);
      case "H": return String(hours);
      case "hh": return pad(hours % 12 || 12);
      case "h": return String(hours % 12 || 12);
      case "mm": return pad(date.getUTCMinutes());
      case "ss": return pad(date.getUTCSeconds());
      default: return hours < 12 ? "AM" : "PM";
    }
  });
}

/** An http or https URL, or null. Any other scheme, such as javascript:, is refused. */
export function sanitizeUrl(value: unknown): string | null {
  if (typeof value !== "string") return null;
  try {
    const url = new URL(value.trim());
    return url.protocol === "http:" || url.protocol === "https:" ? url.href : null;
  } catch {
    return null;
  }
}

function numberFormat(options: Intl.NumberFormatOptions, call: FunctionCall, ctx: Context, value: number): string | undefined {
  const decimals = toNumber(argOf(call, "decimals", ctx));
  const grouping = argOf(call, "grouping", ctx);
  // Without decimals a number shows up to two and a currency shows its own default.
  const digits: Intl.NumberFormatOptions = decimals !== undefined
    ? { minimumFractionDigits: decimals, maximumFractionDigits: decimals }
    : options.style === "currency" ? {} : { maximumFractionDigits: 2 };
  try {
    return new Intl.NumberFormat("en-US", { ...options, ...digits, useGrouping: grouping === undefined ? true : toBoolean(grouping) }).format(value);
  } catch {
    return undefined;
  }
}

function argOf(call: FunctionCall, name: string, ctx: Context): JsonValue | undefined {
  const args = call.args;
  return args && hasOwn(args, name) ? resolveIn(args[name], deeper(ctx)) : undefined;
}

function listArg(call: FunctionCall, name: string, ctx: Context): (JsonValue | undefined)[] {
  const raw = call.args && hasOwn(call.args, name) ? call.args[name] : undefined;
  return Array.isArray(raw) ? raw.map(item => resolveIn(item, deeper(ctx))) : [];
}

function isPresent(value: JsonValue | undefined): boolean {
  if (value === undefined || value === null) return false;
  if (typeof value === "string") return value.length > 0;
  return !Array.isArray(value) || value.length > 0;
}

function callFunction(call: FunctionCall, ctx: Context): JsonValue | undefined {
  if (ctx.depth > MAX_NESTING) return undefined;
  switch (call["@call"]) {
    case "required":
      return valid(isPresent(argOf(call, "value", ctx)));
    case "regex": {
      const value = argOf(call, "value", ctx);
      const pattern = argOf(call, "pattern", ctx);
      const regex = typeof pattern === "string" ? compileSafeRegex(pattern) : null;
      return valid(regex !== null && typeof value === "string" && regex.test(value));
    }
    case "length": {
      const size = codePointLength(argOf(call, "value", ctx));
      const min = toNumber(argOf(call, "min", ctx));
      const max = toNumber(argOf(call, "max", ctx));
      return valid((min === undefined || size >= min) && (max === undefined || size <= max));
    }
    case "numeric": {
      const value = toNumber(argOf(call, "value", ctx));
      const min = toNumber(argOf(call, "min", ctx));
      const max = toNumber(argOf(call, "max", ctx));
      return valid(value !== undefined && (min === undefined || value >= min) && (max === undefined || value <= max));
    }
    case "email": {
      const value = argOf(call, "value", ctx);
      return valid(typeof value === "string" && value.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value));
    }
    case "formatString": {
      const template = argOf(call, "value", ctx);
      return typeof template === "string" ? interpolate(template, deeper(ctx)) : "";
    }
    case "formatNumber": {
      const value = toNumber(argOf(call, "value", ctx));
      return value === undefined ? undefined : numberFormat({}, call, ctx, value);
    }
    case "formatCurrency": {
      const value = toNumber(argOf(call, "value", ctx));
      const currency = argOf(call, "currency", ctx);
      return value === undefined || typeof currency !== "string" ? undefined : numberFormat({ style: "currency", currency }, call, ctx, value);
    }
    case "formatDate": {
      const value = argOf(call, "value", ctx);
      const format = argOf(call, "format", ctx);
      if ((typeof value !== "string" && typeof value !== "number") || typeof format !== "string") return undefined;
      const date = new Date(value);
      return Number.isNaN(date.getTime()) ? undefined : formatDatePattern(date, format);
    }
    case "pluralize": {
      const count = toNumber(argOf(call, "value", ctx));
      if (count === undefined) return undefined;
      const category = new Intl.PluralRules("en-US").select(count);
      const zero = argOf(call, "zero", ctx);
      const chosen = count === 0 && zero !== undefined ? zero : argOf(call, category, ctx);
      return chosen ?? argOf(call, "other", ctx);
    }
    case "and":
      return listArg(call, "values", ctx).every(toBoolean);
    case "or":
      return listArg(call, "values", ctx).some(toBoolean);
    case "not":
      return !toBoolean(argOf(call, "value", ctx));
    case "@index": {
      const index = Number(ctx.scope?.split("/").pop());
      return Number.isInteger(index) ? index + (toNumber(argOf(call, "offset", ctx)) ?? 0) : undefined;
    }
    default:
      // openUrl is an effect. The shell asks resolveOpenUrl and opens the URL itself.
      return undefined;
  }
}

/** The URL an openUrl call asks the shell to open, after the sanitizer. Null when the call is another function or the URL is unsafe. */
export function resolveOpenUrl(call: FunctionCall, dataModel: JsonObject, scopePrefix?: string): string | null {
  return call["@call"] === "openUrl" ? sanitizeUrl(argOf(call, "url", { dataModel, scope: scopePrefix, depth: 0 })) : null;
}

// ---- formatString interpolation ----

function closingBrace(text: string, from: number): number {
  let depth = 1;
  let quote: string | null = null;
  for (let i = from; i < text.length; i += 1) {
    const char = text[i];
    if (quote) {
      if (char === quote) quote = null;
    } else if (char === "'" || char === '"') {
      quote = char;
    } else if (char === "{") {
      depth += 1;
    } else if (char === "}" && --depth === 0) {
      return i;
    }
  }
  return -1;
}

function splitTopLevel(text: string, separator: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let quote: string | null = null;
  let start = 0;
  for (let i = 0; i < text.length; i += 1) {
    const char = text[i];
    if (quote) {
      if (char === quote) quote = null;
    } else if (char === "'" || char === '"') {
      quote = char;
    } else if (char === "(" || char === "{") {
      depth += 1;
    } else if (char === ")" || char === "}") {
      depth -= 1;
    } else if (char === separator && depth === 0) {
      parts.push(text.slice(start, i));
      start = i + 1;
    }
  }
  parts.push(text.slice(start));
  return parts;
}

function evaluateOperand(text: string, ctx: Context): JsonValue | undefined {
  const operand = text.trim();
  if (operand.startsWith("${") && operand.endsWith("}")) return evaluateExpression(operand.slice(2, -1), deeper(ctx));
  if ((operand.startsWith("'") && operand.endsWith("'")) || (operand.startsWith('"') && operand.endsWith('"'))) return operand.slice(1, -1);
  if (/^-?\d+(?:\.\d+)?$/.test(operand)) return Number(operand);
  if (operand === "true" || operand === "false") return operand === "true";
  if (operand === "null") return null;
  return getAtPointer(ctx.dataModel, resolvePath(operand, ctx.scope));
}

function evaluateExpression(expression: string, ctx: Context): JsonValue | undefined {
  if (ctx.depth > MAX_NESTING) return undefined;
  const text = expression.trim();
  const call = /^([A-Za-z][A-Za-z0-9]*)\(([\s\S]*)\)$/.exec(text);
  if (!call) return evaluateOperand(text, ctx);
  const name = call[1];
  if (!(FUNCTION_SET as ReadonlySet<string>).has(name)) return undefined;
  const args: JsonObject = {};
  for (const part of splitTopLevel(call[2], ",")) {
    const colon = part.indexOf(":");
    if (colon <= 0) continue;
    const key = part.slice(0, colon).trim();
    const value = isReservedKey(key) ? undefined : evaluateOperand(part.slice(colon + 1), ctx);
    if (value !== undefined) args[key] = value;
  }
  return callFunction({ "@call": name as FunctionCall["@call"], args }, ctx);
}

const FUNCTION_SET: ReadonlySet<string> = new Set([
  "required", "regex", "length", "numeric", "email", "formatString", "formatNumber", "formatCurrency",
  "formatDate", "pluralize", "openUrl", "and", "or", "not",
]);

/** Replace each ${expression} with its value. \${ keeps the text. An unclosed ${ stays as text. */
function interpolate(template: string, ctx: Context): string {
  if (ctx.depth > MAX_NESTING) return template;
  let out = "";
  let i = 0;
  while (i < template.length) {
    if (template.startsWith("\\${", i)) {
      out += "${";
      i += 3;
    } else if (template.startsWith("${", i)) {
      const end = closingBrace(template, i + 2);
      if (end < 0) return out + template.slice(i);
      out += toText(evaluateExpression(template.slice(i + 2, end), ctx));
      i = end + 1;
    } else {
      out += template[i];
      i += 1;
    }
  }
  return out;
}

/**
 * A literal stays. A { "@path" } binding reads the data model. A { "@call", args } function call runs a Basic Catalog function.
 * A relative path continues scopePrefix, the pointer of the enclosing template item.
 */
export function resolveDynamicValue(expr: unknown, dataModel: JsonObject, scopePrefix?: string): JsonValue | undefined {
  return resolveIn(expr, { dataModel, scope: scopePrefix, depth: 0 });
}

function resolveIn(expr: unknown, ctx: Context): JsonValue | undefined {
  if (isBinding(expr)) return getAtPointer(ctx.dataModel, resolvePath(expr["@path"], ctx.scope));
  if (isFunctionCall(expr)) return callFunction(expr, ctx);
  return expr as JsonValue | undefined;
}

/** The result of the @checks of an input or a button. Each failed rule adds its message, or a default text. */
export function evaluateChecks(
  checks: readonly CheckRule[] | undefined,
  dataModel: JsonObject,
  scopePrefix?: string,
): { valid: boolean; messages: string[] } {
  const messages: string[] = [];
  for (const rule of checks ?? []) {
    if (!toBoolean(resolveDynamicValue(rule.condition, dataModel, scopePrefix))) messages.push(rule.message ?? "Invalid value.");
  }
  return { valid: messages.length === 0, messages };
}
