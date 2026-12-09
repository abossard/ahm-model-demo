import type { DiffChange, HealthDiff, PreviewEntity, PreviewModel } from "./contracts";

/** Pure calculations of the health model graph and its diff. The preview and the ledger render their results. */

export type LayoutMode = "vertical" | "horizontal";
export type DiffOp = DiffChange["op"];
export type EntityHealth = "healthy" | "degraded" | "unhealthy" | "unknown";

export type GraphNode = {
  readonly id: string;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly depth: number;
  readonly entity: PreviewEntity;
};
export type GraphEdge = { readonly id: string; readonly from: string; readonly to: string; readonly d: string };
export type GraphLayout = { readonly nodes: GraphNode[]; readonly edges: GraphEdge[]; readonly width: number; readonly height: number };

export const NODE_WIDTH = 188;
export const NODE_HEIGHT = 78;
const GAP_ACROSS = 24;
const GAP_ALONG = 52;
const PADDING = 14;

/**
 * A tidy tree of the model: a parent sits over its children, a leaf takes the next free slot.
 * An entity with several parents hangs under its first parent and keeps an edge to each of the others.
 */
export function layoutModel(model: PreviewModel, mode: LayoutMode): GraphLayout {
  const names = new Set(model.entities.map(entity => entity.name));
  const children = new Map<string, string[]>();
  const hasParent = new Set<string>();
  for (const { properties } of model.relationships) {
    const { parentEntityName: parent, childEntityName: child } = properties;
    if (!names.has(parent) || !names.has(child)) continue;
    children.set(parent, [...(children.get(parent) ?? []), child]);
    hasParent.add(child);
  }

  const slotOf = new Map<string, number>();
  const depthOf = new Map<string, number>();
  let nextSlot = 0;
  const place = (name: string, depth: number): number => {
    depthOf.set(name, depth);
    slotOf.set(name, -1);
    const slots: number[] = [];
    for (const child of children.get(name) ?? []) if (!slotOf.has(child)) slots.push(place(child, depth + 1));
    const slot = slots.length > 0 ? (Math.min(...slots) + Math.max(...slots)) / 2 : nextSlot++;
    slotOf.set(name, slot);
    return slot;
  };
  const roots = model.entities.filter(entity => !hasParent.has(entity.name));
  for (const entity of roots.length > 0 ? roots : model.entities.slice(0, 1)) if (!slotOf.has(entity.name)) place(entity.name, 0);
  for (const entity of model.entities) if (!slotOf.has(entity.name)) place(entity.name, 0);

  const vertical = mode === "vertical";
  const nodes: GraphNode[] = model.entities.map(entity => {
    const slot = slotOf.get(entity.name)!;
    const depth = depthOf.get(entity.name)!;
    const across = slot * ((vertical ? NODE_WIDTH : NODE_HEIGHT) + GAP_ACROSS);
    const along = depth * ((vertical ? NODE_HEIGHT : NODE_WIDTH) + GAP_ALONG);
    return {
      id: entity.name,
      x: PADDING + (vertical ? across : along),
      y: PADDING + (vertical ? along : across),
      width: NODE_WIDTH,
      height: NODE_HEIGHT,
      depth,
      entity,
    };
  });

  const byId = new Map(nodes.map(node => [node.id, node]));
  const edges: GraphEdge[] = [];
  for (const { name, properties } of model.relationships) {
    const from = byId.get(properties.parentEntityName);
    const to = byId.get(properties.childEntityName);
    if (from && to) edges.push({ id: name, from: from.id, to: to.id, d: edgePath(from, to, vertical) });
  }

  return {
    nodes,
    edges,
    width: Math.max(0, ...nodes.map(node => node.x + node.width)) + PADDING,
    height: Math.max(0, ...nodes.map(node => node.y + node.height)) + PADDING,
  };
}

/** A cubic curve from the parent to the child: down in a vertical layout, right in a horizontal layout. */
function edgePath(from: GraphNode, to: GraphNode, vertical: boolean): string {
  if (vertical) {
    const startX = from.x + from.width / 2;
    const startY = from.y + from.height;
    const endX = to.x + to.width / 2;
    const endY = to.y;
    const pull = Math.max(16, Math.abs(endY - startY) / 2);
    return `M${startX} ${startY}C${startX} ${startY + pull} ${endX} ${endY - pull} ${endX} ${endY}`;
  }
  const startX = from.x + from.width;
  const startY = from.y + from.height / 2;
  const endX = to.x;
  const endY = to.y + to.height / 2;
  const pull = Math.max(16, Math.abs(endX - startX) / 2);
  return `M${startX} ${startY}C${startX + pull} ${startY} ${endX - pull} ${endY} ${endX} ${endY}`;
}

/** The compiler builds Model, Flow, Component and Resource levels. */
export function kindLabelOf(depth: number): string {
  return ["Model", "Flow", "Component", "Resource"][depth] ?? "Entity";
}

/** The signals an entity holds: its metric, query and resource health signals. */
export function signalCountOf(entity: PreviewEntity): number {
  const groups = entity.properties.signalGroups;
  const listed = [groups?.azureResource, groups?.azureLogAnalytics, groups?.azureMonitorWorkspace]
    .reduce((total, group) => total + (group?.signals?.length ?? 0), 0);
  const resourceHealth = (groups?.azureResource as { resourceHealth?: { enabled?: string } } | undefined)?.resourceHealth;
  return listed + (resourceHealth?.enabled === "Enabled" ? 1 : 0);
}

export function healthOf(entity: PreviewEntity): EntityHealth {
  const state = entity.properties.healthState?.toLowerCase() ?? "";
  if (state.includes("unhealthy")) return "unhealthy";
  if (state.includes("degraded")) return "degraded";
  return state.includes("healthy") ? "healthy" : "unknown";
}

// ---- diff ----

/** The entity a change is about: the entity itself, or the child end of a relationship. A signal definition has none. */
export function entityNameOfChange(change: DiffChange): string | null {
  if (change.kind === "entity") return change.name;
  if (change.kind !== "relationship") return null;
  const payload = change.after ?? change.before;
  const child = typeof payload === "object" && payload !== null && !Array.isArray(payload) ? payload.childEntityName : undefined;
  return typeof child === "string" ? child : null;
}

export function diffOpsByEntity(diff: HealthDiff | null): Map<string, DiffOp> {
  const ops = new Map<string, DiffOp>();
  for (const change of diff?.changes ?? []) if (change.kind === "entity") ops.set(change.name, change.op);
  return ops;
}

export function countDiff(diff: HealthDiff | null): Record<DiffOp, number> {
  const counts: Record<DiffOp, number> = { add: 0, change: 0, remove: 0 };
  for (const change of diff?.changes ?? []) counts[change.op] += 1;
  return counts;
}
