import {
  DIFF_MARKS,
  HEALTH_STATES,
  ICON_NAMES,
  IMPACTS,
  LAYOUT_MODES,
  ROLLUPS,
  SIGNAL_KINDS,
  VERIFICATIONS,
  type DiffMark,
  type GraphEdge,
  type GraphNode,
  type GraphSignal,
  type LayoutMode,
  type Point,
  type ResolvedAction,
} from "./graphModel";
import { CHILD_SLOTS, slotNames, slotProblem, type ChildSlot } from "./vocabulary";

/*
 * An A2UI surface to the graph that the renderer draws. A mounted HealthGraphCanvas is read from its components and from
 * the data model, with templates and @path bindings. A mounted HealthModelPreview is adapted from its /model and /diff.
 * The entities of a canvas and the signal rows of an entity are the `children` of that component. `nodes` and `signals`
 * are the aliases of `children`. A component that sets both lists is ambiguous, so it draws neither of them.
 * Nothing here throws. What the surface gets wrong is listed in `issues`, and the best graph that remains is returned.
 */

export interface GraphComponent {
  readonly id: string;
  readonly component: string;
  readonly [property: string]: unknown;
}

export interface GraphSurface {
  readonly components: readonly GraphComponent[];
  readonly dataModel: unknown;
}

export type IssueCode =
  | "WRONG_ROOT"
  | "MISSING_COMPONENT"
  | "WRONG_CHILD_TYPE"
  | "BAD_CHILD_LIST"
  | "NOT_A_LIST"
  | "LIST_CONFLICT"
  | "MISSING_LIST"
  | "UNKNOWN_ENTITY"
  | "DUPLICATE_ENTITY"
  | "INVALID_KEY"
  | "CYCLE"
  | "UNSUPPORTED_FUNCTION"
  | "MISSING_MODEL";

export interface GraphIssue {
  readonly code: IssueCode;
  readonly at: string;
  readonly message: string;
}

export interface ResolvedGraph {
  readonly kind: "canvas" | "preview";
  readonly rootId: string;
  readonly layoutMode: LayoutMode;
  readonly selectedEntityId: string | null;
  readonly selectAction: ResolvedAction | null;
  /** The action to send when the user drops a card at a new place. Without it the cards stay where the layout puts them. */
  readonly moveAction: ResolvedAction | null;
  readonly nodes: readonly GraphNode[];
  readonly edges: readonly GraphEdge[];
  readonly issues: readonly GraphIssue[];
}

type Scope = readonly string[];
type JsonObject = Readonly<Record<string, unknown>>;
type Parts = Pick<ResolvedGraph, "nodes" | "edges">;

interface Context {
  readonly components: ReadonlyMap<string, GraphComponent>;
  readonly data: unknown;
  readonly issues: GraphIssue[];
}

const isObject = (value: unknown): value is JsonObject => typeof value === "object" && value !== null && !Array.isArray(value);
const asArray = (value: unknown): readonly unknown[] => (Array.isArray(value) ? value : []);
const oneOf = <T extends string>(allowed: readonly T[], value: unknown): value is T => allowed.includes(value as T);
const text = (value: unknown): string | undefined => (typeof value === "string" && value.length > 0 ? value : undefined);
const finite = (value: unknown): number | undefined => (typeof value === "number" && Number.isFinite(value) ? value : undefined);

// The names that every object has through its prototype. An entity with one of them would break a map that is a plain object.
const INHERITED_KEYS = new Set([...Object.getOwnPropertyNames(Object.prototype), "prototype"]);
const isEntityKey = (key: string): boolean => key.trim().length > 0 && !INHERITED_KEYS.has(key);

// ---- Data model paths ----

const RESERVED_KEYS = new Set(["__proto__", "constructor", "prototype"]);

/** The tokens of an absolute JSON Pointer, or of a path below the scope of a template item. Null when an escape is malformed. */
function pointerTokens(path: string, scope: Scope): string[] | null {
  const absolute = path.startsWith("/");
  const raw = path === "" || path === "/" ? [] : (absolute ? path.slice(1) : path).split("/");
  if (raw.some((token) => /~(?![01])/.test(token))) return null;
  const tokens = raw.map((token) => token.replaceAll("~1", "/").replaceAll("~0", "~"));
  return absolute ? tokens : [...scope, ...tokens];
}

const pointerOf = (tokens: Scope): string => tokens.map((token) => `/${token.replaceAll("~", "~0").replaceAll("/", "~1")}`).join("");

function lookup(data: unknown, tokens: Scope): unknown {
  let value = data;
  for (const token of tokens) {
    if (RESERVED_KEYS.has(token)) return undefined;
    if (Array.isArray(value)) value = /^(0|[1-9]\d*)$/.test(token) ? value[Number(token)] : undefined;
    else if (isObject(value) && Object.hasOwn(value, token)) value = value[token];
    else return undefined;
  }
  return value;
}

/** A literal, or the value that a @path binding points to. A path that points nowhere, and a function call, give undefined. */
function dynamic(context: Context, value: unknown, scope: Scope, at: string): unknown {
  if (isObject(value) && typeof value["@path"] === "string") {
    const tokens = pointerTokens(value["@path"], scope);
    return tokens ? lookup(context.data, tokens) : undefined;
  }
  if (isObject(value) && "@call" in value) {
    context.issues.push({ code: "UNSUPPORTED_FUNCTION", at, message: `The function '${String(value["@call"])}' is not evaluated. The field keeps its default.` });
    return undefined;
  }
  return value;
}

/** The fields of one component, read in the scope of its template item. A field of another type than asked reads as absent. */
function reader(context: Context, component: GraphComponent, scope: Scope) {
  const raw = (property: string): unknown => dynamic(context, component[property], scope, `${component.id}/${property}`);
  return {
    raw,
    string: (property: string): string | undefined => {
      const value = raw(property);
      return typeof value === "string" || typeof value === "number" ? String(value) : undefined;
    },
    flag: (property: string): boolean | undefined => {
      const value = raw(property);
      return typeof value === "boolean" ? value : undefined;
    },
    pick: <T extends string>(property: string, allowed: readonly T[]): T | undefined => {
      const value = raw(property);
      return oneOf(allowed, value) ? value : undefined;
    },
    numbers: (property: string): number[] =>
      asArray(raw(property)).filter((value): value is number => typeof value === "number" && Number.isFinite(value)),
  };
}

/** The named members of an object value that a literal or a path gave, each a literal or a path in turn. Another value has none. */
function members(context: Context, value: unknown, scope: Scope, at: string, names: readonly string[]): Record<string, unknown> {
  return isObject(value) ? Object.fromEntries(names.map((name) => [name, dynamic(context, value[name], scope, `${at}/${name}`)])) : {};
}

// ---- Child lists ----

interface Instance {
  readonly component: GraphComponent;
  /** The data path of the template item that makes the instance. A static child keeps the scope of its parent. */
  readonly scope: Scope;
  readonly templated: boolean;
}

function child(context: Context, id: unknown, expected: string, at: string): GraphComponent | null {
  const component = typeof id === "string" ? context.components.get(id) : undefined;
  if (!component) context.issues.push({ code: "MISSING_COMPONENT", at, message: `The reference '${String(id)}' names no component.` });
  else if (component.component !== expected)
    context.issues.push({ code: "WRONG_CHILD_TYPE", at, message: `'${component.id}' is a ${component.component}. This list holds ${expected} components.` });
  return component?.component === expected ? component : null;
}

/** The children of a ChildList: an array of component ids, or a template over a list of the data model. */
function children(context: Context, list: unknown, expected: string, scope: Scope, at: string): Instance[] {
  if (list === undefined) return [];
  if (Array.isArray(list)) {
    return list.flatMap((id, index) => {
      const component = child(context, id, expected, `${at}/${index}`);
      return component ? [{ component, scope, templated: false }] : [];
    });
  }
  if (isObject(list) && typeof list.componentId === "string" && typeof list.path === "string") {
    const tokens = pointerTokens(list.path, scope);
    if (!tokens) {
      context.issues.push({ code: "BAD_CHILD_LIST", at, message: `'${list.path}' is not a valid JSON Pointer.` });
      return [];
    }
    const template = child(context, list.componentId, expected, `${at}/componentId`);
    const items = lookup(context.data, tokens);
    if (items !== undefined && !Array.isArray(items)) context.issues.push({ code: "NOT_A_LIST", at, message: `'${list.path}' does not hold a list.` });
    return template ? asArray(items).map((_, index) => ({ component: template, scope: [...tokens, String(index)], templated: true })) : [];
  }
  context.issues.push({ code: "BAD_CHILD_LIST", at, message: "A child list is an array of component ids, or a template with componentId and path." });
  return [];
}

const [ENTITIES, EDGES] = CHILD_SLOTS.HealthGraphCanvas as readonly [ChildSlot, ChildSlot];
const [SIGNALS] = CHILD_SLOTS.HealthEntityNode as readonly [ChildSlot];

/**
 * The children of a component in a slot, from its property or from its alias. A component that sets both is ambiguous: it is
 * listed as an issue and neither list is drawn. A required list that is not set is listed as an issue, and the component draws none.
 */
function listed(context: Context, component: GraphComponent, slot: ChildSlot, scope: Scope): Instance[] {
  const set = slotNames(slot).filter((name) => component[name] !== undefined);
  const problem = slotProblem(slot, set);
  if (problem) {
    context.issues.push({
      code: problem.kind === "conflict" ? "LIST_CONFLICT" : "MISSING_LIST",
      at: problem.at === null ? component.id : `${component.id}/${problem.at}`,
      message: `${component.component} '${component.id}': ${problem.message}`,
    });
  }
  const [name] = set;
  return set.length === 1 && name !== undefined ? children(context, component[name], slot.type, scope, `${component.id}/${name}`) : [];
}

// ---- A mounted canvas ----

function signal(context: Context, { component, scope }: Instance): GraphSignal {
  const read = reader(context, component, scope);
  const value = read.raw("value");
  return {
    id: component.id + pointerOf(scope),
    label: read.string("label") ?? "",
    state: read.pick("state", HEALTH_STATES) ?? "Unknown",
    value: typeof value === "string" || typeof value === "number" ? value : null,
    series: read.numbers("series"),
    kind: read.pick("signalKind", SIGNAL_KINDS),
    unit: read.string("unit"),
    verification: read.pick("verification", VERIFICATIONS),
  };
}

function node(context: Context, { component, scope, templated }: Instance, showSignals: boolean): GraphNode {
  const read = reader(context, component, scope);
  const place = members(context, read.raw("position"), scope, `${component.id}/position`, ["x", "y"]);
  const [x, y] = [finite(place.x), finite(place.y)];
  return {
    key: read.string("entityId") ?? (templated ? pointerOf(scope) : component.id),
    label: read.string("label") ?? "",
    state: read.pick("state", HEALTH_STATES) ?? "Unknown",
    impact: read.pick("impact", IMPACTS) ?? "Standard",
    icon: read.pick("icon", ICON_NAMES) ?? null,
    badge: read.pick("badge", DIFF_MARKS) ?? null,
    collapsed: read.flag("collapsed") ?? false,
    showSignals: read.flag("showSignals") ?? showSignals,
    signals: listed(context, component, SIGNALS, scope).map((item) => signal(context, item)),
    position: x === undefined || y === undefined ? undefined : { x, y },
  };
}

function edge(context: Context, { component, scope, templated }: Instance): GraphEdge {
  const read = reader(context, component, scope);
  // The rollup is a policy, or an object with the policy, the impact, the weight and the threshold.
  const rollup = read.raw("rollup");
  const detail = members(context, rollup, scope, `${component.id}/rollup`, ["policy", "impact", "weight", "threshold"]);
  const policy = isObject(rollup) ? detail.policy : rollup;
  return {
    id: component.id + (templated ? pointerOf(scope) : ""),
    source: read.string("source") ?? "",
    target: read.string("target") ?? "",
    label: read.string("label") ?? "",
    rollup: oneOf(ROLLUPS, policy) ? policy : null,
    badge: read.pick("badge", DIFF_MARKS) ?? null,
    impact: oneOf(IMPACTS, detail.impact) ? detail.impact : undefined,
    weight: finite(detail.weight),
    threshold: finite(detail.threshold),
  };
}

function canvas(context: Context, root: GraphComponent): Parts {
  const showSignals = reader(context, root, []).flag("showSignals") ?? true;
  return {
    nodes: listed(context, root, ENTITIES, []).map((item) => node(context, item, showSignals)),
    edges: listed(context, root, EDGES, []).map((item) => edge(context, item)),
  };
}

// ---- A mounted preview ----

const MARKS: Readonly<Record<string, DiffMark>> = { add: "added", change: "changed", remove: "removed" };

interface Part {
  readonly name: string;
  readonly properties: JsonObject;
}

/** The signal rows of a compiled entity: the signals of its signal groups, with the reading that the diff verified. */
function previewSignals(entity: Part, verification: readonly JsonObject[]): GraphSignal[] {
  const groups = isObject(entity.properties.signalGroups) ? Object.entries(entity.properties.signalGroups) : [];
  return groups
    .filter(([name]) => name !== "dependencies")
    .flatMap(([, group]) => asArray(isObject(group) ? group.signals : undefined))
    .filter(isObject)
    .map((item) => {
      const label = text(item.displayName) ?? text(item.name) ?? "";
      const reading = verification.find((entry) => entry.entity === entity.name && entry.signal === label);
      return {
        id: `${entity.name}/${text(item.name) ?? label}`,
        label,
        state: "Unknown" as const,
        value: typeof reading?.value === "string" || typeof reading?.value === "number" ? reading.value : null,
        series: [],
        kind: oneOf(SIGNAL_KINDS, item.signalKind) ? item.signalKind : undefined,
        unit: text(item.dataUnit),
        verification: oneOf(VERIFICATIONS, reading?.status) ? reading.status : undefined,
      };
    });
}

function preview(context: Context, root: GraphComponent): Parts {
  const read = reader(context, root, []);
  const model = read.raw("model");
  if (!isObject(model)) context.issues.push({ code: "MISSING_MODEL", at: `${root.id}/model`, message: "The data model holds no model at the path of the preview." });
  const diff = read.raw("diff");
  const changes = asArray(isObject(diff) ? diff.changes : undefined).filter(isObject);
  const verification = asArray(isObject(diff) ? diff.verification : undefined).filter(isObject);
  const marked = (kind: string): ReadonlyMap<string, DiffMark> =>
    new Map(changes.filter((change) => change.kind === kind && text(change.name) && MARKS[String(change.op)]).map((change) => [text(change.name) as string, MARKS[String(change.op)] as DiffMark]));
  const entityMarks = marked("entity");
  const linkMarks = marked("relationship");
  // A removed part is not in the model any more. The diff still holds its properties from before.
  const removed = (kind: string): Part[] =>
    changes.filter((change) => change.kind === kind && change.op === "remove" && isObject(change.before))
      .map((change) => ({ name: text(change.name) ?? "", properties: change.before as JsonObject }));
  const parts = (value: unknown): Part[] =>
    asArray(value).filter(isObject).map((item) => ({ name: text(item.name) ?? "", properties: isObject(item.properties) ? item.properties : {} }));

  const entities = parts(isObject(model) ? model.entities : undefined);
  const nodes = [...entities, ...removed("entity").filter((gone) => !entities.some((entity) => entity.name === gone.name))]
    .filter((entity) => entity.name.length > 0)
    .map((entity): GraphNode => ({
      key: entity.name,
      label: text(entity.properties.displayName) ?? entity.name,
      state: "Unknown",
      impact: oneOf(IMPACTS, entity.properties.impact) ? entity.properties.impact : "Standard",
      icon: null,
      badge: entityMarks.get(entity.name) ?? null,
      collapsed: false,
      showSignals: true,
      signals: previewSignals(entity, verification),
    }));

  // WorstOf is what a parent does when it says nothing, so only another rollup is shown on its edges.
  const rollups = new Map(entities.map((entity) => {
    const groups = isObject(entity.properties.signalGroups) ? entity.properties.signalGroups : {};
    const type = isObject(groups.dependencies) ? groups.dependencies.aggregationType : undefined;
    return [entity.name, oneOf(ROLLUPS, type) && type !== "WorstOf" ? type : null] as const;
  }));
  const links = [...parts(isObject(model) ? model.relationships : undefined), ...removed("relationship")];
  const edges = links.map(({ name, properties }): GraphEdge => ({
    id: name || `${String(properties.parentEntityName)}>${String(properties.childEntityName)}`,
    source: text(properties.parentEntityName) ?? "",
    target: text(properties.childEntityName) ?? "",
    label: text(properties.displayName) ?? "",
    rollup: rollups.get(text(properties.parentEntityName) ?? "") ?? null,
    badge: linkMarks.get(name) ?? null,
  }));
  return { nodes, edges };
}

// ---- The entry point ----

function action(context: Context, value: unknown, at: string): ResolvedAction | null {
  if (!isObject(value)) return null;
  const event = value.event;
  if (!isObject(event) || typeof event.name !== "string") {
    if (value.functionCall !== undefined) context.issues.push({ code: "UNSUPPORTED_FUNCTION", at, message: "An action that calls a function is not run." });
    return null;
  }
  const entries = isObject(event.context) ? Object.entries(event.context) : [];
  return { name: event.name, context: Object.fromEntries(entries.map(([name, item]) => [name, dynamic(context, item, [], at)])) };
}

/** Whether `to` can be reached from `from` along `children`. */
function reaches(children: ReadonlyMap<string, readonly string[]>, from: string, to: string): boolean {
  const seen = new Set<string>();
  const pending = [from];
  for (let key = pending.pop(); key !== undefined; key = pending.pop()) {
    if (key === to) return true;
    if (seen.has(key)) continue;
    seen.add(key);
    pending.push(...(children.get(key) ?? []));
  }
  return false;
}

/**
 * Keeps the first entity of a key. Drops an entity with a blank key or the name of an object member, an edge that has no two
 * different entities, an edge id that appears twice, and an edge that closes a cycle. The edges before that one stay.
 */
function consistent(context: Context, { nodes, edges }: Parts): Parts {
  const keys = new Set<string>();
  const ids = new Set<string>();
  const kept: GraphNode[] = [];
  for (const item of nodes) {
    if (!isEntityKey(item.key))
      context.issues.push({ code: "INVALID_KEY", at: item.key.trim() ? item.key : item.label, message: `The entity '${item.label}' has the key '${item.key}'. A key is not blank and is not the name of an object member. The card is not drawn.` });
    else if (keys.has(item.key)) context.issues.push({ code: "DUPLICATE_ENTITY", at: item.key, message: `The entity '${item.key}' appears more than once. The first one is drawn.` });
    else {
      keys.add(item.key);
      kept.push(item);
    }
  }
  const children = new Map<string, string[]>();
  const joined: GraphEdge[] = [];
  for (const item of edges) {
    if (item.source === item.target || !keys.has(item.source) || !keys.has(item.target))
      context.issues.push({ code: "UNKNOWN_ENTITY", at: item.id, message: `The edge '${item.id}' needs two different entities. It names '${item.source}' and '${item.target}'.` });
    else if (ids.has(item.id)) continue;
    else if (reaches(children, item.target, item.source))
      context.issues.push({ code: "CYCLE", at: item.id, message: `The edge '${item.id}' from '${item.source}' to '${item.target}' closes a cycle. It is not drawn.` });
    else {
      const targets = children.get(item.source) ?? [];
      targets.push(item.target);
      children.set(item.source, targets);
      joined.push(item);
    }
    ids.add(item.id);
  }
  return { nodes: kept, edges: joined };
}

/**
 * The graph of the component `rootId`, a HealthGraphCanvas or a HealthModelPreview.
 * A relative path of a template item is read below the data path of that item.
 */
export function resolveGraphSurface(surface: GraphSurface, rootId: string): ResolvedGraph {
  const context: Context = { components: new Map(surface.components.map((component) => [component.id, component])), data: surface.dataModel, issues: [] };
  const root = context.components.get(rootId);
  const kind = root?.component === "HealthGraphCanvas" ? "canvas" : root?.component === "HealthModelPreview" ? "preview" : null;
  if (!root || !kind) {
    context.issues.push({ code: "WRONG_ROOT", at: rootId, message: `'${rootId}' is not a HealthGraphCanvas or a HealthModelPreview in this surface.` });
    return { kind: "canvas", rootId, layoutMode: "vertical", selectedEntityId: null, selectAction: null, moveAction: null, nodes: [], edges: [], issues: context.issues };
  }
  const read = reader(context, root, []);
  const { nodes, edges } = consistent(context, kind === "canvas" ? canvas(context, root) : preview(context, root));
  return {
    kind,
    rootId,
    layoutMode: read.pick("layoutMode", LAYOUT_MODES) ?? "vertical",
    selectedEntityId: read.string("selectedEntityId") ?? null,
    selectAction: action(context, root.selectAction, `${rootId}/selectAction`),
    // Only a canvas has cards that move. A preview shows what the server compiled.
    moveAction: kind === "canvas" ? action(context, root.moveAction, `${rootId}/moveAction`) : null,
    nodes,
    edges,
    issues: context.issues,
  };
}
