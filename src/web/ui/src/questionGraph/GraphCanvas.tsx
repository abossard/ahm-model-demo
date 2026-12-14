import { memo, useEffect, useMemo, useRef, useState } from "react";
import {
  Controls,
  Handle,
  MarkerType,
  MiniMap,
  Position,
  ReactFlow,
  type Edge,
  type Node,
  type NodeProps,
  type ReactFlowInstance,
  type XYPosition,
} from "@xyflow/react";
import { FloatingEdge, type FloatingRfEdge } from "../components/FloatingEdge";
import { arrange, scoreArrangement } from "../model/arrange";
import { attachmentPoint, edgePorts } from "../model/edgeRouting";
import { routeSteps, throughCards, type RouteEdge, type RouteNode } from "../model/stepRouter";
import { scenarioState, type DecisionTrace } from "./model";
import type { GraphEdge, GraphNode, QuestionGraph, QuestionViewStatus, SourceClass } from "./types";

const NODE_WIDTH = 264;
const NODE_HEIGHT = 132;
const BLOCKER_ROW_HEIGHT = 60;
const LANE_HEADER = 56;
const ROW_GAP = 48;
const LANE_NUDGE = 16;
const MIN_ZOOM = 0.75;
const FIT_OPTIONS = { padding: 0.18, minZoom: MIN_ZOOM, maxZoom: 1 } as const;

export const KIND_LABELS: Record<GraphNode["kind"], string> = {
  outcome: "Desired outcome",
  scenario: "Scenario candidate",
  flow: "Flow",
  component: "Component",
  resource: "Azure resource",
  signal: "Signal",
  evidence: "Evidence",
  question: "Question",
  decision: "Decision",
};

export const SOURCE_LABELS: Record<SourceClass, string> = {
  inventory: "Inventory",
  reader: "Reader",
  user: "User intent",
  assumption: "Assumption",
  research: "Research",
};

type CardData = {
  item: GraphNode;
  selected: boolean;
  status: string;
  statusKind: string;
  blockers: readonly { readonly id: string; readonly title: string }[];
  height: number;
  onSelect: (id: string) => void;
  onMove: (id: string, key: string) => void;
  onNavigate: (id: string, key: string) => void;
  onReveal: (id: string) => void;
  onDragStart: (id: string) => void;
  onDragMove: (id: string, dx: number, dy: number) => void;
  onDragEnd: (id: string) => void;
  onDragCancel: (id: string) => void;
};

type CardNode = Node<CardData, "card">;
type StoredLayout = {
  readonly dx: Readonly<Record<string, number>>;
  readonly order?: readonly (readonly string[])[];
};

const GraphCard = memo(function GraphCard({ data }: NodeProps<CardNode>) {
  const { item } = data;
  const grip = useRef<HTMLDivElement | null>(null);
  const current = useRef(data);
  current.current = data;
  const drag = useRef<{ readonly pointerId: number; readonly x: number; readonly y: number } | null>(null);
  useEffect(() => {
    const element = grip.current;
    const finish = (cancelled: boolean) => {
      const active = drag.current;
      if (!active) return;
      drag.current = null;
      if (element?.hasPointerCapture(active.pointerId)) element.releasePointerCapture(active.pointerId);
      if (cancelled) current.current.onDragCancel(item.id);
      else current.current.onDragEnd(item.id);
    };
    const begin = (event: PointerEvent) => {
      if (event.button !== 0) return;
      event.preventDefault();
      event.stopPropagation();
      drag.current = { pointerId: event.pointerId, x: event.clientX, y: event.clientY };
      element?.setPointerCapture(event.pointerId);
      current.current.onDragStart(item.id);
    };
    const move = (event: PointerEvent) => {
      const active = drag.current;
      if (!active || active.pointerId !== event.pointerId) return;
      event.preventDefault();
      current.current.onDragMove(item.id, event.clientX - active.x, event.clientY - active.y);
    };
    const up = (event: PointerEvent) => {
      if (drag.current?.pointerId === event.pointerId) finish(false);
    };
    const cancel = (event: PointerEvent) => {
      if (drag.current?.pointerId === event.pointerId) finish(true);
    };
    const blur = () => finish(true);
    const visibility = () => {
      if (document.visibilityState !== "visible") finish(true);
    };
    element?.addEventListener("pointerdown", begin);
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", cancel);
    window.addEventListener("blur", blur);
    document.addEventListener("visibilitychange", visibility);
    return () => {
      element?.removeEventListener("pointerdown", begin);
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", cancel);
      window.removeEventListener("blur", blur);
      document.removeEventListener("visibilitychange", visibility);
    };
  }, [item.id]);
  const blocked = data.blockers.length > 0;
  return <div className="question-map-card" data-state={data.statusKind} data-selected={data.selected || undefined}
    style={{ height: data.height }}>
    <Handle type="target" position={Position.Left} id="target-left" />
    <Handle type="source" position={Position.Right} id="source-right" />
    <Handle type="target" position={Position.Right} id="target-right" />
    <Handle type="source" position={Position.Left} id="source-left" />
    <Handle type="target" position={Position.Top} id="target-top" />
    <Handle type="source" position={Position.Bottom} id="source-bottom" />
    <Handle type="target" position={Position.Bottom} id="target-bottom" />
    <Handle type="source" position={Position.Top} id="source-top" />
    <button className="question-map-card-button nodrag" type="button" aria-pressed={data.selected}
      aria-current={data.selected ? "true" : undefined} data-node-id={item.id}
      tabIndex={data.selected ? 0 : -1}
      aria-label={`${item.title}, ${KIND_LABELS[item.kind]}, ${data.status}${blocked
        ? `. Blocked by ${data.blockers.map(blocker => blocker.title).join(", ")}`
        : ""}`}
      onClick={() => data.onSelect(item.id)}
      onFocus={event => {
        if (event.currentTarget.matches(":focus-visible")) data.onReveal(item.id);
      }}
      onKeyDown={event => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          event.stopPropagation();
          data.onSelect(item.id);
          return;
        }
        if (!event.key.startsWith("Arrow")) return;
        event.preventDefault();
        event.stopPropagation();
        if (event.altKey) data.onMove(item.id, event.key);
        else data.onNavigate(item.id, event.key);
      }}>
      <span className="question-map-card-kind">{KIND_LABELS[item.kind]}</span>
      <strong data-clipped={item.title.length > 52 || undefined}>{item.title}</strong>
      {item.title.length > 52 && <span className="question-map-card-cue">Full title in inspector</span>}
      <span className="question-map-card-status">{data.status}</span>
      {blocked && <span className="question-map-card-blocked-hint">
        This question waits for prerequisite information.
      </span>}
    </button>
    {blocked && <div className="question-map-card-blockers" aria-label={`Prerequisites for ${item.title}`}>
      <span>Blocked by:</span>
      {data.blockers.map(blocker => <button type="button" className="nodrag" key={blocker.id}
        tabIndex={-1}
        aria-label={`Inspect prerequisite: ${blocker.title}`}
        onClick={event => {
          event.stopPropagation();
          data.onSelect(blocker.id);
        }}>
        {blocker.title}
      </button>)}
    </div>}
    <div ref={grip} className="question-map-drag" title="Drag to rearrange" aria-hidden="true">
      <svg viewBox="0 0 12 16" width="12" height="16" focusable="false">
        <circle cx="3" cy="3" r="1" /><circle cx="9" cy="3" r="1" />
        <circle cx="3" cy="8" r="1" /><circle cx="9" cy="8" r="1" />
        <circle cx="3" cy="13" r="1" /><circle cx="9" cy="13" r="1" />
      </svg>
    </div>
  </div>;
});

function Lane({ data }: NodeProps) {
  return <div className="question-map-lane"><span>{String(data.label)}</span></div>;
}

const NODE_TYPES = { card: GraphCard, lane: Lane };
const EDGE_TYPES = { floating: FloatingEdge };

function statusFor(
  node: GraphNode,
  questionStatuses: ReadonlyMap<string, QuestionViewStatus>,
  selectedTypes: ReadonlySet<string>,
): [string, string] {
  if (node.kind === "question") {
    const status = questionStatuses.get(node.id);
    if (!status) return ["Not in this path", "settled"];
    const kind = status.state === "ask-next" ? "next"
      : status.state === "waiting" ? "blocked"
        : status.state === "not-asked" || status.state === "outside" ? "settled" : "neutral";
    const branchNote = status.branchIds && status.branchIds.length > 1
      ? ` · ${status.branchIds.length} branches`
      : "";
    return [`${status.label}${branchNote}`, kind];
  }
  if (node.kind === "scenario") {
    return scenarioState(node, selectedTypes) === "ready"
      ? ["All selected types match", "matched"]
      : ["Partial type match", "candidate"];
  }
  if (node.kind === "evidence") {
    return [`Evidence: ${plainLabel(node.evidenceState ?? "unknown")}`, node.evidenceState ?? "unknown"];
  }
  return [SOURCE_LABELS[node.sourceClass], "neutral"];
}

function plainLabel(value: string): string {
  return value.replace(/_/g, " ").replace(/\b\w/g, letter => letter.toUpperCase());
}

function clamp(value: number, low: number, high: number): number {
  return Math.max(low, Math.min(high, value));
}

function laneEnvelopeNode(
  id: string,
  baseX: number,
  cardY: number,
  cardHeight: number,
  rowKey?: number,
): RouteNode {
  return {
    id,
    x: cardY,
    y: baseX - LANE_NUDGE,
    width: cardHeight,
    height: NODE_WIDTH + LANE_NUDGE * 2,
    ...(rowKey === undefined ? {} : { rowKey }),
  };
}

function routeCrossings(
  routes: ReadonlyMap<string, { readonly points: readonly XYPosition[] }>,
  relationships: readonly GraphEdge[],
): number {
  const index = new Map<string, { readonly source: string; readonly target: string; readonly points: readonly XYPosition[] }>();
  for (const edge of relationships) {
    const route = routes.get(edge.id);
    if (route) index.set(edge.id, { source: edge.source, target: edge.target, points: route.points });
  }
  const cross = (a: XYPosition, b: XYPosition, c: XYPosition, d: XYPosition) => {
    const abC = (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
    const abD = (b.x - a.x) * (d.y - a.y) - (b.y - a.y) * (d.x - a.x);
    const cdA = (d.x - c.x) * (a.y - c.y) - (d.y - c.y) * (a.x - c.x);
    const cdB = (d.x - c.x) * (b.y - c.y) - (d.y - c.y) * (b.x - c.x);
    return abC * abD < 0 && cdA * cdB < 0;
  };
  const edges = [...index.values()];
  let count = 0;
  for (let first = 0; first < edges.length; first++) {
    for (let second = first + 1; second < edges.length; second++) {
      const left = edges[first]!;
      const right = edges[second]!;
      if ([left.source, left.target].some(id => id === right.source || id === right.target)) continue;
      const intersects = left.points.slice(0, -1).some((point, at) =>
        right.points.slice(0, -1).some((other, next) =>
          cross(point, left.points[at + 1]!, other, right.points[next + 1]!)));
      if (intersects) count++;
    }
  }
  return count;
}

function anchorRoute(
  points: readonly XYPosition[],
  source: XYPosition,
  target: XYPosition,
): readonly XYPosition[] {
  if (points.length < 2) return [source, target];
  if (points.length === 2) {
    const first = points[0]!;
    const last = points[1]!;
    if (first.y === last.y) {
      const middle = (source.x + target.x) / 2;
      return [source, { x: middle, y: source.y }, { x: middle, y: target.y }, target];
    }
    return [source, { x: source.x, y: target.y }, target];
  }
  const anchored = points.map(point => ({ ...point }));
  anchored[0] = source;
  anchored[anchored.length - 1] = target;
  const first = points[0]!;
  const second = points[1]!;
  if (first.y === second.y) anchored[1]!.y = source.y;
  else anchored[1]!.x = source.x;
  const last = points[points.length - 1]!;
  const beforeLast = points[points.length - 2]!;
  if (beforeLast.y === last.y) anchored[anchored.length - 2]!.y = target.y;
  else anchored[anchored.length - 2]!.x = target.x;
  const distinct = anchored.filter((point, index) =>
    index === 0 || point.x !== anchored[index - 1]!.x || point.y !== anchored[index - 1]!.y);
  return distinct.filter((point, index) => {
    if (index === 0 || index === distinct.length - 1) return true;
    const before = distinct[index - 1]!;
    const after = distinct[index + 1]!;
    return !((point.x === before.x && point.x === after.x) ||
      (point.y === before.y && point.y === after.y));
  });
}

function neighbour(
  id: string,
  key: string,
  positions: ReadonlyMap<string, XYPosition>,
  nodeHeight: ReadonlyMap<string, number>,
): string | null {
  const from = positions.get(id);
  if (!from) return null;
  const vector = key === "ArrowLeft" ? [-1, 0] : key === "ArrowRight" ? [1, 0] :
    key === "ArrowUp" ? [0, -1] : [0, 1];
  const origin = { x: from.x + NODE_WIDTH / 2, y: from.y + (nodeHeight.get(id) ?? NODE_HEIGHT) / 2 };
  const choices = [...positions].flatMap(([otherId, point]) => {
    if (otherId === id) return [];
    const centre = { x: point.x + NODE_WIDTH / 2, y: point.y + (nodeHeight.get(otherId) ?? NODE_HEIGHT) / 2 };
    const dx = centre.x - origin.x;
    const dy = centre.y - origin.y;
    const along = dx * vector[0]! + dy * vector[1]!;
    if (along <= 8) return [];
    const across = Math.abs(dx * vector[1]! - dy * vector[0]!);
    return [{ id: otherId, score: Math.hypot(dx, dy) + across * 1.5 }];
  }).sort((left, right) => left.score - right.score || left.id.localeCompare(right.id));
  return choices[0]?.id ?? null;
}

export function GraphCanvas({
  graph, allowedNodes, rootIds, inspectedId, showOnlyPath, questionStatuses, selectedTypes, workloadIds, trace, onSelect, onAnnounce,
}: {
  graph: QuestionGraph;
  allowedNodes: readonly GraphNode[];
  rootIds: readonly string[];
  inspectedId: string;
  showOnlyPath: boolean;
  questionStatuses: ReadonlyMap<string, QuestionViewStatus>;
  selectedTypes: ReadonlySet<string>;
  workloadIds: readonly string[];
  trace: DecisionTrace;
  onSelect: (id: string) => void;
  onAnnounce: (message: string) => void;
}) {
  const flow = useRef<ReactFlowInstance | null>(null);
  const viewportElement = useRef<HTMLDivElement | null>(null);
  const dragOrigins = useRef<Record<string, XYPosition>>({});
  const dragPositions = useRef<Record<string, XYPosition>>({});
  const [layouts, setLayouts] = useState<Record<string, StoredLayout>>({});
  const [dragPreview, setDragPreview] = useState<{ readonly scope: string; readonly id: string; readonly position: XYPosition } | null>(null);

  const rootSet = useMemo(() => new Set(rootIds), [rootIds]);
  const scope = `${showOnlyPath ? `trace:${rootIds.join(",")}` : `map:${[...workloadIds].sort().join(",")}`}:${[...selectedTypes].sort().join("|")}`;
  const scopeRef = useRef(scope);
  scopeRef.current = scope;
  useEffect(() => {
    dragOrigins.current = {};
    dragPositions.current = {};
    setDragPreview(null);
  }, [scope]);
  const index = useMemo(() => new Map(graph.nodes.map(node => [node.id, node])), [graph.nodes]);
  const visible = allowedNodes;
  const visibleIds = useMemo(() => new Set(visible.map(item => item.id)), [visible]);
  const relationships = useMemo(
    () => (showOnlyPath ? trace.edges : graph.edges)
      .filter(edge => visibleIds.has(edge.source) && visibleIds.has(edge.target)),
    [showOnlyPath, trace.edges, graph.edges, visibleIds],
  );
  const blockersFor = (item: GraphNode) => item.kind !== "question" ? [] :
    (questionStatuses.get(item.id)?.blockers ?? []).flatMap(id => {
      const blocker = index.get(id);
      return blocker ? [{ id, title: blocker.title }] : [];
    });
  const heights = useMemo<ReadonlyMap<string, number>>(() => new Map(visible.map(item => {
    const blockers = blockersFor(item).length;
    return [item.id, NODE_HEIGHT + (blockers ? 60 + blockers * BLOCKER_ROW_HEIGHT : 0)] as const;
  })), [visible, questionStatuses, index]);
  const arrangeNodes = useMemo(
    () => visible.map(item => ({ name: item.id, width: NODE_WIDTH, height: heights.get(item.id)! })),
    [visible, heights],
  );
  const arrangeEdges = useMemo(
    () => relationships.map(edge => ({
      parentEntityName: edge.source,
      childEntityName: edge.target,
      ...(edge.label && !edge.label.startsWith("Via ") ? { displayName: edge.label } : {}),
    })),
    [relationships],
  );
  const referenceArrangement = useMemo(
    () => arrange(arrangeNodes, arrangeEdges, "lr"),
    [arrangeNodes, arrangeEdges],
  );
  const storedOrder = layouts[scope]?.order ?? null;
  const baseArrangement = useMemo(() => {
    const referenceRanks = new Map(
      referenceArrangement.ranks.flatMap((rank, at) => rank.map(id => [id, at] as const)),
    );
    const routeEdges = relationships.flatMap(edge => {
      const sourceRank = referenceRanks.get(edge.source);
      const targetRank = referenceRanks.get(edge.target);
      if (sourceRank === undefined || targetRank === undefined || sourceRank === targetRank) return [];
      return [{
        id: edge.id,
        from: sourceRank < targetRank ? edge.source : edge.target,
        to: sourceRank < targetRank ? edge.target : edge.source,
        labelWidth: edge.label && !edge.label.startsWith("Via ")
          ? edge.label.length * 6 + 16
          : 0,
        weight: index.get(edge.target)?.priority ?? 0,
      } satisfies RouteEdge];
    });
    const choices = [
      referenceArrangement,
      arrange(arrangeNodes, arrangeEdges, "lr", {
        order: referenceArrangement.ranks.map(rank => [...rank].reverse()),
      }),
    ];
    const score = (candidate: typeof referenceArrangement) => {
      const rootXs = rootIds
        .map(id => candidate.positions.get(id)?.x)
        .filter((x): x is number => x !== undefined);
      const minRootX = rootXs.length ? Math.min(...rootXs) : Infinity;
      const rootHasCompany = showOnlyPath && rootXs.length > 0 && visible.some(node => !rootSet.has(node.id) &&
        Math.abs((candidate.positions.get(node.id)?.x ?? -Infinity) - minRootX) < 1);
      const rootShift = rootHasCompany ? -NODE_WIDTH - 72 : 0;
      const routing = routeSteps(visible.map(item => {
        const position = candidate.positions.get(item.id)!;
        const baseX = rootSet.has(item.id) ? position.x + rootShift : position.x;
        return laneEnvelopeNode(
          item.id,
          baseX,
          position.y + LANE_HEADER,
          heights.get(item.id)!,
        );
      }), routeEdges);
      const routes = new Map(routing.edges.map(edge => [edge.id, {
        points: edge.points.map(point => ({ x: point.y, y: point.x })),
      }]));
      return {
        through: throughCards(routing).length,
        crossings: routeCrossings(routes, relationships),
        arranged: scoreArrangement(arrangeNodes, arrangeEdges, candidate.positions, "lr").crossings,
      };
    };
    return choices.reduce((best, candidate) => {
      const left = score(best);
      const right = score(candidate);
      return right.through < left.through ||
        right.through === left.through && (
          right.crossings < left.crossings ||
          right.crossings === left.crossings && right.arranged < left.arranged
        ) ? candidate : best;
    });
  }, [
    referenceArrangement, arrangeNodes, arrangeEdges, relationships, index, rootIds, rootSet,
    showOnlyPath, visible, heights,
  ]);
  const arrangement = useMemo(
    () => storedOrder ? arrange(arrangeNodes, arrangeEdges, "lr", { order: storedOrder }) : baseArrangement,
    [arrangeNodes, arrangeEdges, baseArrangement, storedOrder],
  );
  const componentById = useMemo(() => {
    const neighbors = new Map<string, Set<string>>();
    for (const node of visible) neighbors.set(node.id, new Set());
    for (const edge of relationships) {
      neighbors.get(edge.source)?.add(edge.target);
      neighbors.get(edge.target)?.add(edge.source);
    }
    const component = new Map<string, number>();
    let componentId = 0;
    for (const id of neighbors.keys()) {
      if (component.has(id)) continue;
      const pending = [id];
      component.set(id, componentId);
      while (pending.length) {
        const current = pending.pop()!;
        for (const neighbor of neighbors.get(current) ?? []) {
          if (component.has(neighbor)) continue;
          component.set(neighbor, componentId);
          pending.push(neighbor);
        }
      }
      componentId++;
    }
    return component;
  }, [visible, relationships]);
  const shelfOf = useMemo(() => {
    const result = new Map<string, string>();
    baseArrangement.ranks.forEach((rank, rankIndex) => {
      const grouped = new Map<string, string[]>();
      for (const id of rank) {
        const position = baseArrangement.positions.get(id)!;
        const key = `${componentById.get(id) ?? -1}:${Math.round(position.x / 2) * 2}`;
        const entries = grouped.get(key) ?? [];
        entries.push(id);
        grouped.set(key, entries);
      }
      for (const ids of grouped.values()) {
        ids.sort((left, right) =>
          baseArrangement.positions.get(left)!.y - baseArrangement.positions.get(right)!.y ||
          left.localeCompare(right));
        const shelves: string[][] = [];
        for (const id of ids) {
          const previous = shelves.at(-1)?.at(-1);
          const point = baseArrangement.positions.get(id)!;
          const prior = previous ? baseArrangement.positions.get(previous)! : undefined;
          const continued = previous !== undefined && prior !== undefined &&
            point.y - prior.y <= (heights.get(previous) ?? NODE_HEIGHT) + ROW_GAP + 2;
          if (continued) shelves[shelves.length - 1]!.push(id);
          else shelves.push([id]);
        }
        shelves.forEach((shelf, shelfIndex) => {
          const key = `${rankIndex}:${componentById.get(shelf[0]!) ?? -1}:${shelfIndex}`;
          for (const id of shelf) result.set(id, key);
        });
      }
    });
    return result;
  }, [baseArrangement, componentById, heights]);
  const baseShelfMembers = useMemo(() => {
    const result = new Map<string, readonly string[]>();
    for (const id of baseArrangement.ranks.flat()) {
      const key = shelfOf.get(id)!;
      const members = [...(result.get(key) ?? []), id]
        .sort((left, right) =>
          baseArrangement.positions.get(left)!.y - baseArrangement.positions.get(right)!.y);
      result.set(key, members);
    }
    return result;
  }, [baseArrangement, shelfOf]);
  const effectivePositions = useMemo(() => {
    const positions = new Map(baseArrangement.positions);
    if (!storedOrder) return positions;
    for (const [shelfKey, shelf] of baseShelfMembers) {
      const rankIndex = baseArrangement.ranks.findIndex(rank => rank.includes(shelf[0]!));
      const custom = storedOrder[rankIndex] ?? baseArrangement.ranks[rankIndex]!;
      const nextShelf = custom.filter(id => shelfOf.get(id) === shelfKey);
      if (nextShelf.every((id, at) => id === shelf[at])) continue;
      let y = baseArrangement.positions.get(shelf[0]!)!.y;
      for (const id of nextShelf) {
        const base = baseArrangement.positions.get(id)!;
        positions.set(id, { x: base.x, y });
        y += (heights.get(id) ?? NODE_HEIGHT) + ROW_GAP;
      }
    }
    return positions;
  }, [baseArrangement, storedOrder, heights, baseShelfMembers, shelfOf]);
  const rankById = useMemo(
    () => new Map(arrangement.ranks.flatMap((rank, index) => rank.map(id => [id, index] as const))),
    [arrangement.ranks],
  );
  const forwardRouteEdges = useMemo(() => relationships.flatMap(edge => {
    const sourceRank = rankById.get(edge.source);
    const targetRank = rankById.get(edge.target);
    if (sourceRank === undefined || targetRank === undefined || sourceRank === targetRank) return [];
    return [{
      id: edge.id,
      from: sourceRank < targetRank ? edge.source : edge.target,
      to: sourceRank < targetRank ? edge.target : edge.source,
      labelWidth: edge.label && !edge.label.startsWith("Via ")
        ? edge.label.length * 6 + 16
        : 0,
      weight: index.get(edge.target)?.priority ?? 0,
    } satisfies RouteEdge];
  }), [relationships, rankById, index]);
  const rootXs = rootIds
    .map(id => effectivePositions.get(id)?.x)
    .filter((x): x is number => x !== undefined);
  const minRootX = rootXs.length ? Math.min(...rootXs) : Infinity;
  const rootHasCompany = showOnlyPath && rootXs.length > 0 && visible.some(node => !rootSet.has(node.id) &&
    Math.abs((effectivePositions.get(node.id)?.x ?? -Infinity) - minRootX) < 1);
  const rootShift = rootHasCompany ? -NODE_WIDTH - 72 : 0;
  const authoredRouting = useMemo(() => routeSteps(
    visible.map(item => {
      const position = effectivePositions.get(item.id)!;
      const baseX = rootSet.has(item.id) ? position.x + rootShift : position.x;
      return laneEnvelopeNode(
        item.id,
        baseX,
        position.y + LANE_HEADER,
        heights.get(item.id)!,
      );
    }),
    forwardRouteEdges,
  ), [visible, effectivePositions, heights, forwardRouteEdges, rootSet, rootShift]);
  const authoredPositions = useMemo(() => new Map([...authoredRouting.nodes].map(([id, rect]) =>
    [id, { x: rect.y + LANE_NUDGE, y: rect.x }] as const)), [authoredRouting.nodes]);
  const columns = useMemo(() => {
    const grouped = new Map<number, string[]>();
    for (const item of visible) {
      const position = authoredPositions.get(item.id);
      if (!position) continue;
      const x = Math.round(position.x * 100) / 100;
      const column = grouped.get(x) ?? [];
      column.push(item.id);
      grouped.set(x, column);
    }
    return [...grouped]
      .sort(([left], [right]) => left - right)
      .map(([, column]) => column.sort((left, right) =>
        authoredPositions.get(left)!.y - authoredPositions.get(right)!.y ||
        left.localeCompare(right)));
  }, [authoredPositions, visible]);
  const columnById = useMemo(
    () => new Map(columns.flatMap((column, at) => column.map(id => [id, at] as const))),
    [columns],
  );
  const columnX = useMemo(
    () => new Map(columns.flatMap(column => {
      const x = authoredPositions.get(column[0]!)?.x ?? 24;
      return column.map(id => [id, x] as const);
    })),
    [columns, authoredPositions],
  );
  const storedLayout = layouts[scope];
  const interactivePositions = useMemo(() => new Map(visible.flatMap(item => {
    const authored = authoredPositions.get(item.id);
    const column = columnById.get(item.id);
    const homeX = columnX.get(item.id);
    if (!authored || column === undefined || homeX === undefined) return [];
    const position = dragPreview?.scope === scope && dragPreview.id === item.id
      ? dragPreview.position
      : { x: authored.x + clamp(storedLayout?.dx[item.id] ?? 0, -LANE_NUDGE, LANE_NUDGE), y: authored.y };
    return [[item.id, position] as const];
  })), [authoredPositions, columnById, columnX, dragPreview, scope, storedLayout, visible]);
  const renderedPositions = interactivePositions;
  const routeInputs = useMemo(() => visible.map(item => {
    const position = renderedPositions.get(item.id)!;
    const baseX = columnX.get(item.id) ?? position.x;
    return laneEnvelopeNode(item.id, baseX, position.y, heights.get(item.id)!, baseX);
  }), [visible, renderedPositions, heights, columnX]);
  const stepRouting = useMemo(() => routeSteps(routeInputs, forwardRouteEdges),
    [routeInputs, forwardRouteEdges]);
  const routedShift = Math.max(0, ...routeInputs.map(input =>
    Math.abs((stepRouting.nodes.get(input.id)?.y ?? input.y) - input.y)));
  const routedPaths = useMemo(() => new Map(stepRouting.edges.map(edge => {
    const relationship = relationships.find(item => item.id === edge.id);
    const reversed = relationship !== undefined &&
      (rankById.get(relationship.source) ?? 0) > (rankById.get(relationship.target) ?? 0);
    const points = edge.points.map(point => ({ x: point.y, y: point.x }));
    return [edge.id, {
      points: reversed ? [...points].reverse() : points,
      label: edge.label ? { x: edge.label.y, y: edge.label.x } : null,
    }] as const;
  })), [stepRouting.edges, rankById, relationships]);
  const authoredPositionOf = (id: string): XYPosition | undefined => {
    return authoredPositions.get(id);
  };
  const positionOf = (id: string): XYPosition | undefined => {
    return renderedPositions.get(id);
  };
  const positioned = renderedPositions;
  const clampedPosition = (id: string, position: XYPosition): XYPosition => {
    const homeX = columnX.get(id);
    return {
      x: homeX === undefined
        ? position.x
        : clamp(position.x, homeX - LANE_NUDGE, homeX + LANE_NUDGE),
      y: Math.max(LANE_HEADER + 8, position.y),
    };
  };
  const updatePosition = (id: string, position: XYPosition) => {
    const activeScope = scopeRef.current;
    const next = clampedPosition(id, position);
    setLayouts(current => {
      const homeX = columnX.get(id);
      const layout = current[activeScope] ?? { dx: {} };
      return storeScopeLayout(current, activeScope, {
        ...layout.dx,
        [id]: homeX === undefined ? 0 : next.x - homeX,
      }, layout.order ?? null);
    });
  };
  const shelfPeers = (id: string): readonly string[] => {
    const key = shelfOf.get(id);
    if (!key) return [id];
    const rank = rankById.get(id);
    if (rank === undefined) return [id];
    const members = new Set(baseShelfMembers.get(key) ?? [id]);
    return (arrangement.ranks[rank] ?? []).filter(peer => members.has(peer));
  };
  const storeScopeLayout = (
    current: Record<string, StoredLayout>,
    layoutScope: string,
    nextDx: Readonly<Record<string, number>>,
    order: readonly (readonly string[])[] | null,
  ): Record<string, StoredLayout> => {
    const dx = Object.fromEntries(Object.entries(nextDx).filter(([, value]) => Math.abs(value) > 0.001));
    if (Object.keys(dx).length === 0 && order === null) {
      const next = { ...current };
      delete next[layoutScope];
      return next;
    }
    return {
      ...current,
      [layoutScope]: {
        dx,
        ...(order ? { order } : {}),
      },
    };
  };
  const saveOrder = (next: readonly (readonly string[])[]) => {
    const sameAsBase = next.length === baseArrangement.ranks.length && next.every((rank, at) =>
      rank.length === baseArrangement.ranks[at]?.length &&
      rank.every((id, index) => baseArrangement.ranks[at]?.[index] === id));
    setLayouts(current => {
      const layout = current[scope] ?? { dx: {} };
      return storeScopeLayout(current, scope, layout.dx, sameAsBase ? null : next);
    });
  };
  const reorderNode = (id: string, direction: number) => {
    const rank = rankById.get(id);
    if (rank === undefined) return;
    const currentShelf = [...shelfPeers(id)];
    const ordered = [...currentShelf];
    const from = ordered.indexOf(id);
    const to = clamp(from + direction, 0, ordered.length - 1);
    if (from === to) {
      onAnnounce(`${index.get(id)?.title ?? id} has no ${direction < 0 ? "earlier" : "later"} place.`);
      return;
    }
    const [item] = ordered.splice(from, 1);
    ordered.splice(to, 0, item!);
    const nextRank = [...(arrangement.ranks[rank] ?? [])];
    const slots = currentShelf.map(peer => nextRank.indexOf(peer)).sort((left, right) => left - right);
    ordered.forEach((peer, offset) => { nextRank[slots[offset]!] = peer; });
    saveOrder(arrangement.ranks.map((items, at) => at === rank ? nextRank : [...items]));
    onAnnounce(`Moved ${index.get(id)?.title ?? id} ${to === 0 ? "to the first place" : `to place ${to + 1}`} in this column.`);
  };
  const moveNode = (id: string, key: string) => {
    const current = positionOf(id);
    if (!current) return;
    if (key === "ArrowUp") reorderNode(id, -1);
    else if (key === "ArrowDown") reorderNode(id, 1);
    else {
      const next = clampedPosition(id, {
        x: current.x + (key === "ArrowLeft" ? -24 : 24),
        y: current.y,
      });
      if (next.x === current.x) {
        onAnnounce(`${index.get(id)?.title ?? id} has reached the edge of its lane.`);
        return;
      }
      updatePosition(id, next);
      onAnnounce(`Moved ${index.get(id)?.title ?? id} ${key === "ArrowLeft" ? "left" : "right"} in its lane.`);
    }
  };
  const finishDrag = (id: string) => {
    const finalPosition = dragPositions.current[id] ?? positionOf(id);
    delete dragOrigins.current[id];
    delete dragPositions.current[id];
    if (!finalPosition) return;
    const rank = rankById.get(id);
    if (rank === undefined) return;
    const currentShelf = [...shelfPeers(id)];
    const peers = currentShelf
      .filter(peer => peer !== id)
      .sort((left, right) => positionOf(left)!.y - positionOf(right)!.y);
    const target = peers.findIndex(peer => positionOf(peer)!.y > finalPosition.y);
    const indexAt = target < 0 ? peers.length : target;
    peers.splice(indexAt, 0, id);
    const orderChanged = peers.some((peer, at) => peer !== currentShelf[at]);
    let nextOrder = arrangement.ranks.map(items => [...items]);
    if (orderChanged) {
      const nextRank = [...(arrangement.ranks[rank] ?? [])];
      const slots = currentShelf.map(peer => nextRank.indexOf(peer)).sort((left, right) => left - right);
      peers.forEach((peer, offset) => { nextRank[slots[offset]!] = peer; });
      nextOrder = arrangement.ranks.map((items, at) => at === rank ? nextRank : [...items]);
    }
    const sameAsBase = nextOrder.length === baseArrangement.ranks.length && nextOrder.every((items, at) =>
      items.length === baseArrangement.ranks[at]?.length &&
      items.every((peer, index) => baseArrangement.ranks[at]?.[index] === peer));
    setLayouts(current => {
      const layout = current[scope] ?? { dx: {} };
      return storeScopeLayout(current, scope, {
        ...layout.dx,
        [id]: finalPosition.x - (columnX.get(id) ?? finalPosition.x),
      }, sameAsBase ? null : nextOrder);
    });
    setDragPreview(null);
    onAnnounce(`Moved ${index.get(id)?.title ?? id}.`);
  };
  const dragStart = (id: string) => {
    const position = positionOf(id);
    if (!position) return;
    dragOrigins.current[id] = position;
    dragPositions.current[id] = position;
    setDragPreview({ scope, id, position });
    onAnnounce(`Moving ${index.get(id)?.title ?? id}.`);
  };
  const dragMove = (id: string, dx: number, dy: number) => {
    const origin = dragOrigins.current[id];
    if (!origin) return;
    const zoom = Math.max(0.01, flow.current?.getZoom() ?? 1);
    const homeX = columnX.get(id);
    const position = clampedPosition(id, {
      x: homeX === undefined ? origin.x : origin.x + dx / zoom,
      y: origin.y + dy / zoom,
    });
    dragPositions.current[id] = position;
    setDragPreview({ scope, id, position });
  };
  const cancelDrag = (id: string) => {
    delete dragOrigins.current[id];
    delete dragPositions.current[id];
    setDragPreview(null);
    onAnnounce(`Move cancelled for ${index.get(id)?.title ?? id}.`);
  };
  const revealNode = (id: string) => {
    const current = positionOf(id);
    if (current && flow.current) {
      void flow.current.setCenter(current.x + NODE_WIDTH / 2, current.y + (heights.get(id) ?? NODE_HEIGHT) / 2, {
        zoom: Math.max(MIN_ZOOM, flow.current.getZoom()),
        duration: 0,
      });
    }
  };
  const navigate = (id: string, key: string) => {
    const next = neighbour(id, key, positioned, heights);
    if (!next) {
      onAnnounce(`No card ${key.replace("Arrow", "").toLowerCase()} of ${index.get(id)?.title ?? id}.`);
      return;
    }
    revealNode(next);
    onAnnounce(`${index.get(next)?.title ?? next}. Press Enter or Space to inspect.`);
    const button = [...(viewportElement.current?.querySelectorAll<HTMLButtonElement>("[data-node-id]") ?? [])]
      .find(item => item.dataset.nodeId === next);
    button?.focus({ preventScroll: true });
  };

  const laneNodes: Node[] = columns.flatMap((column, at) => {
    if (!column.length) return [];
    const homeX = columnX.get(column[0]!) ?? 24;
    const positions = column.map(id => ({ id, position: positionOf(id)! }))
      .sort((left, right) => left.position.y - right.position.y);
    const top = Math.max(8, positions[0]!.position.y - LANE_HEADER);
    const lastRankBottom = Math.max(...positions.map(({ id, position }) =>
      position.y + (heights.get(id) ?? NODE_HEIGHT)));
    return [{
      id: `lane-${at}`,
      type: "lane",
      position: { x: homeX - LANE_NUDGE, y: top },
      data: { label: `Step ${at + 1} · ${column.length} ${column.length === 1 ? "item" : "items"}` },
      style: { width: NODE_WIDTH + LANE_NUDGE * 2, height: lastRankBottom - top + 24 },
      draggable: false,
      selectable: false,
      focusable: false,
      zIndex: -1,
    } satisfies Node];
  });
  const arrangementScore = scoreArrangement(
    visible.map(item => ({ name: item.id, width: NODE_WIDTH, height: heights.get(item.id)! })),
    relationships.map(edge => ({
      parentEntityName: edge.source,
      childEntityName: edge.target,
      ...(edge.label && !edge.label.startsWith("Via ") ? { displayName: edge.label } : {}),
    })),
    positioned,
    "lr",
  );
  const cardNodes: Node[] = visible.flatMap(item => {
    const position = positionOf(item.id);
    if (!position) return [];
    const height = heights.get(item.id)!;
    const [status, statusKind] = statusFor(item, questionStatuses, selectedTypes);
    const blockers = blockersFor(item);
    return [{
      id: item.id,
      type: "card",
      position,
      width: NODE_WIDTH,
      height,
      measured: { width: NODE_WIDTH, height },
      className: "question-map-node",
      selectable: false,
      data: {
        item,
        selected: inspectedId === item.id,
        status,
        statusKind,
        blockers,
        height,
        onSelect,
        onMove: moveNode,
        onNavigate: navigate,
        onReveal: revealNode,
        onDragStart: dragStart,
        onDragMove: dragMove,
        onDragEnd: finishDrag,
        onDragCancel: cancelDrag,
      } satisfies CardData,
    } satisfies Node];
  });
  const edgeMap = new Map(relationships.map(edge => [edge.id, edge]));
  const ports = edgePorts(
    relationships.map(edge => ({ id: edge.id, from: edge.source, to: edge.target })),
    new Map(visible.map(item => [item.id, {
      ...(positionOf(item.id)!),
      width: NODE_WIDTH,
      height: heights.get(item.id)!,
    }])),
    "lr",
    "with-layout",
  );
  const finalRects = new Map(visible.map(item => [item.id, {
    ...(positionOf(item.id)!),
    width: NODE_WIDTH,
    height: heights.get(item.id)!,
  }]));
  const placedLabels: { readonly x: number; readonly y: number; readonly width: number; readonly height: number }[] = [];
  const labelCanvas = document.createElement("canvas");
  const labelContext = labelCanvas.getContext("2d");
  if (labelContext) labelContext.font = "11px Segoe UI, sans-serif";
  const labelBox = (edge: GraphEdge) => {
    const text = edge.label && !edge.label.startsWith("Via ") ? edge.label : "";
    const measurement = labelContext?.measureText(text);
    return {
      text,
      width: Math.ceil((measurement?.width ?? text.length * 6.2) + 6),
      height: Math.ceil(
        (measurement?.actualBoundingBoxAscent ?? 9) +
        (measurement?.actualBoundingBoxDescent ?? 3) +
        6,
      ),
    };
  };
  const overlaps = (
    left: { readonly x: number; readonly y: number; readonly width: number; readonly height: number },
    right: { readonly x: number; readonly y: number; readonly width: number; readonly height: number },
  ) => left.x < right.x + right.width && right.x < left.x + left.width &&
    left.y < right.y + right.height && right.y < left.y + left.height;
  const overlapsCards = (box: {
    readonly x: number;
    readonly y: number;
    readonly width: number;
    readonly height: number;
  }) => [...finalRects.values()].some(rect => overlaps(box, {
    x: rect.x - 3,
    y: rect.y - 3,
    width: rect.width + 6,
    height: rect.height + 6,
  }));
  const placeLabel = (
    points: readonly XYPosition[],
    width: number,
    height: number,
    preferred: XYPosition | null,
  ): XYPosition => {
    const segments = points.slice(1).flatMap((point, index) => {
      const previous = points[index]!;
      return point.y === previous.y
        ? [{ start: previous, end: point, horizontal: true, length: Math.abs(point.x - previous.x) }]
        : point.x === previous.x
          ? [{ start: previous, end: point, horizontal: false, length: Math.abs(point.y - previous.y) }]
          : [];
    }).sort((left, right) => right.length - left.length);
    const distanceToPath = (point: XYPosition): number => Math.min(...points.slice(1).map((end, index) => {
      const start = points[index]!;
      if (start.y === end.y) {
        return Math.hypot(point.x - clamp(point.x, Math.min(start.x, end.x), Math.max(start.x, end.x)), point.y - start.y);
      }
      return Math.hypot(point.x - start.x, point.y - clamp(point.y, Math.min(start.y, end.y), Math.max(start.y, end.y)));
    }));
    const candidates: XYPosition[] = preferred ? [preferred] : [];
    for (const segment of segments) {
      if (segment.horizontal) {
        const low = Math.min(segment.start.x, segment.end.x);
        const high = Math.max(segment.start.x, segment.end.x);
        const centres = high - low > width
          ? Array.from({ length: 7 }, (_, index) =>
            low + (high - low) * (index + 1) / 8)
          : [(low + high) / 2];
        for (const x of centres) {
          for (const offset of [0, -10, 10, -18, 18]) {
            candidates.push({ x, y: segment.start.y + offset });
          }
        }
      } else {
        const low = Math.min(segment.start.y, segment.end.y);
        const high = Math.max(segment.start.y, segment.end.y);
        const centres = high - low > height
          ? Array.from({ length: 7 }, (_, index) =>
            low + (high - low) * (index + 1) / 8)
          : [(low + high) / 2];
        for (const y of centres) {
          for (const offset of [0, -width / 2 - 8, width / 2 + 8]) {
            candidates.push({ x: segment.start.x + offset, y });
          }
        }
      }
    }
    candidates.sort((left, right) => distanceToPath(left) - distanceToPath(right));
    for (const candidate of candidates) {
      if (distanceToPath(candidate) > 72) continue;
      const box = { x: candidate.x - width / 2, y: candidate.y - height / 2, width, height };
      if (overlapsCards(box)) continue;
      if (placedLabels.some(label => overlaps(box, label))) continue;
      placedLabels.push(box);
      return candidate;
    }
    for (const point of points) {
      for (const dx of [-24, 24, -48, 48, -72, 72, -96, 96]) {
        for (const dy of [-24, 24, -48, 48]) {
          const candidate = { x: point.x + dx, y: point.y + dy };
          if (distanceToPath(candidate) > 72) continue;
          const box = { x: candidate.x - width / 2, y: candidate.y - height / 2, width, height };
          if (overlapsCards(box)) continue;
          if (placedLabels.some(label => overlaps(box, label))) continue;
          placedLabels.push(box);
          return candidate;
        }
      }
    }
    const rects = [...finalRects.values()];
    const minX = Math.min(...rects.map(rect => rect.x)) - width;
    const maxX = Math.max(...rects.map(rect => rect.x + rect.width)) + width;
    const minY = Math.min(...rects.map(rect => rect.y)) - height;
    const maxY = Math.max(...rects.map(rect => rect.y + rect.height)) + height;
    let best: { readonly point: XYPosition; readonly box: { readonly x: number; readonly y: number; readonly width: number; readonly height: number }; readonly distance: number } | null = null;
    for (let y = minY; y <= maxY; y += 12) {
      for (let x = minX; x <= maxX; x += 12) {
        const box = { x: x - width / 2, y: y - height / 2, width, height };
        if (distanceToPath({ x, y }) > 72) continue;
        if (overlapsCards(box) || placedLabels.some(label => overlaps(box, label))) continue;
        const distance = Math.min(...points.map(point => Math.hypot(x - point.x, y - point.y)));
        if (best === null || distance < best.distance) best = { point: { x, y }, box, distance };
      }
    }
    if (best) {
      placedLabels.push(best.box);
      return best.point;
    }
    const escapes = [...finalRects.values()].flatMap(rect =>
      points.flatMap(point => [
        { x: rect.x - width / 2 - 4, y: point.y },
        { x: rect.x + rect.width + width / 2 + 4, y: point.y },
        { x: point.x, y: rect.y - height / 2 - 4 },
        { x: point.x, y: rect.y + rect.height + height / 2 + 4 },
      ])).sort((left, right) => distanceToPath(left) - distanceToPath(right));
    for (const candidate of escapes) {
      const box = {
        x: candidate.x - width / 2,
        y: candidate.y - height / 2,
        width,
        height,
      };
      if (overlapsCards(box) || placedLabels.some(label => overlaps(box, label))) continue;
      placedLabels.push(box);
      return candidate;
    }
    const last = points[points.length - 1]!;
    const fallback = { x: last.x - width / 2 - 12, y: last.y - height - 12 };
    placedLabels.push({ x: fallback.x - width / 2, y: fallback.y - height / 2, width, height });
    return fallback;
  };
  const edges: Edge[] = relationships.flatMap((edge, edgeIndex) => {
    const data = ports.get(edge.id);
    if (!data) return [];
    const original = edgeMap.get(edge.id)!;
    const sourceRect = {
      ...(positionOf(edge.source)!),
      width: NODE_WIDTH,
      height: heights.get(edge.source)!,
    };
    const targetRect = {
      ...(positionOf(edge.target)!),
      width: NODE_WIDTH,
      height: heights.get(edge.target)!,
    };
    const sourcePoint = attachmentPoint(sourceRect, data.sourceSide, data.sourceLane, data.sourceLaneCount);
    const targetPoint = attachmentPoint(targetRect, data.targetSide, data.targetLane, data.targetLaneCount);
    let routed = routedPaths.get(edge.id);
    if (!routed) {
      const sourceRight = sourceRect.x + sourceRect.width;
      const targetRight = targetRect.x + targetRect.width;
      const channel = Math.max(sourceRight, targetRight) + 36 + (edgeIndex % 4) * 10;
      routed = {
        points: [sourcePoint, { x: channel, y: sourcePoint.y }, { x: channel, y: targetPoint.y }, targetPoint],
        label: { x: channel, y: (sourcePoint.y + targetPoint.y) / 2 },
      };
    } else {
      routed = {
        points: routed.points,
        label: routed.label,
      };
    }
    const points = anchorRoute(routed.points, sourcePoint, targetPoint);
    const { width, height, text } = labelBox(original);
    const routeLabel = text ? placeLabel(points, width, height, routed.label) : routed.label;
    return [{
      id: edge.id,
      source: edge.source,
      target: edge.target,
      sourceHandle: `source-${data.sourceSide}`,
      targetHandle: `target-${data.targetSide}`,
      type: "floating",
      data: {
        ...data,
        style: "right-angle",
        routePoints: points,
        routeLabel,
      },
      ariaLabel: `Edge from ${index.get(edge.source)?.title ?? edge.source} to ${index.get(edge.target)?.title ?? edge.target}`,
      markerEnd: { type: MarkerType.ArrowClosed, width: 14, height: 14, color: "var(--qg-line)" },
      style: { stroke: "var(--qg-line)", strokeWidth: 1.75, strokeDasharray: original.relation === "suggests" ? "5 4" : undefined },
      ...(original.label && !original.label.startsWith("Via ") ? {
        label: original.label,
        labelShowBg: true,
        labelBgPadding: [2, 2],
        labelBgBorderRadius: 3,
        labelBgStyle: { fill: "var(--qg-surface)", stroke: "var(--qg-control-border)" },
        labelStyle: { fill: "var(--qg-ink)" },
      } : {}),
    } satisfies FloatingRfEdge];
  });
  const arrangementReferenceScore = scoreArrangement(
    visible.map(item => ({ name: item.id, width: NODE_WIDTH, height: heights.get(item.id)! })),
    relationships.map(edge => ({
      parentEntityName: edge.source,
      childEntityName: edge.target,
      ...(edge.label && !edge.label.startsWith("Via ") ? { displayName: edge.label } : {}),
    })),
    arrangement.positions,
    "lr",
  );
  const finalRoutedPaths = new Map(edges.flatMap(edge => {
    const routePoints = (edge as FloatingRfEdge).data?.routePoints;
    return routePoints ? [[edge.id, { points: routePoints }] as const] : [];
  }));
  const finalRouting = {
    nodes: new Map([...finalRects].map(([id, rect]) => [id, {
      x: rect.y,
      y: rect.x,
      width: rect.height,
      height: rect.width,
    }] as const)),
    edges: relationships.flatMap(edge => {
      const route = finalRoutedPaths.get(edge.id);
      return route ? [{
        id: edge.id,
        from: edge.source,
        to: edge.target,
        points: route.points.map(point => ({ x: point.y, y: point.x })),
        label: null,
      }] : [];
    }),
    bounds: { x: 0, y: 0, width: 0, height: 0 },
  };
  const routedThroughCards = throughCards(finalRouting);
  const routedCrossings = routeCrossings(finalRoutedPaths, relationships);
  useEffect(() => {
    if (!flow.current) return;
    const position = positionOf(inspectedId);
    if (!position) return;
    void flow.current.setCenter(position.x + NODE_WIDTH / 2, position.y + (heights.get(inspectedId) ?? NODE_HEIGHT) / 2, {
      zoom: Math.max(MIN_ZOOM, flow.current.getZoom()),
      duration: 0,
    });
  }, [inspectedId, scope]);

  return <section className="question-graph-map" aria-label="Interactive health-model question graph"
    data-arrangement-through-cards={arrangementScore.throughCards}
    data-arrangement-crossings={arrangementScore.crossings}
    data-routed-through-cards={routedThroughCards.length}
    data-routed-crossings={routedCrossings}
    data-routed-shift={routedShift}
    data-reference-through-cards={arrangementReferenceScore.throughCards}
    data-reference-crossings={arrangementReferenceScore.crossings}>
    <div className="question-map-toolbar">
      <div>
        <p>{showOnlyPath
          ? "Follow the path from the active outcome or scenario hypothesis to the next decisions."
          : "All scoped topics and their relationships are shown."}</p>
        <span>{visible.length} {visible.length === 1 ? "card" : "cards"} · {columns.length} {columns.length === 1 ? "column" : "columns"}</span>
      </div>
      <button type="button" onClick={() => {
        setLayouts(current => {
          const next = { ...current };
          delete next[scope];
          return next;
        });
        setDragPreview(null);
        onAnnounce("Graph layout reset.");
        dragOrigins.current = {};
        dragPositions.current = {};
        const primaryRoot = rootIds[0] ?? "";
        const position = authoredPositionOf(primaryRoot);
        if (position && flow.current) void flow.current.setCenter(
          position.x + NODE_WIDTH / 2,
          position.y + (heights.get(primaryRoot) ?? NODE_HEIGHT) / 2,
          { zoom: Math.max(MIN_ZOOM, flow.current.getZoom()), duration: 0 },
        );
      }}>Reset layout</button>
    </div>
    <p id="question-map-keyboard" className="question-map-help">
      Arrow keys move focus. Enter or Space inspects. Alt+Arrow moves the focused card. Drag only with the grip.
      Use the graph controls to zoom; wheel scrolling continues down the page. Minimum zoom is 75%.
    </p>
    <details className="question-map-legend">
      <summary>Question states</summary>
      <dl>
        <div><dt>Ask next</dt><dd>All prerequisites are resolved, so this question can be answered.</dd></div>
        <div><dt>Ready</dt><dd>All prerequisites are resolved. This is in the queue after the active ask-next round.</dd></div>
        <div><dt>Waiting on prerequisites (blocked)</dt><dd>One or more prerequisite questions or evidence items must be resolved. Use a “Blocked by” control to inspect one.</dd></div>
        <div><dt>Not asked now</dt><dd>The question is already answered, unknown or declined, is not applicable, or is a satisfied duplicate.</dd></div>
      </dl>
    </details>
    <div ref={viewportElement} className="question-map-viewport" aria-describedby="question-map-keyboard">
      <ReactFlow key={scope} nodes={[...laneNodes, ...cardNodes]} edges={edges}
        nodeTypes={NODE_TYPES} edgeTypes={EDGE_TYPES}
        onInit={instance => {
          flow.current = instance;
          const primaryRoot = rootIds[0] ?? "";
          const focalId = positionOf(inspectedId) ? inspectedId : primaryRoot;
          const position = positionOf(focalId);
          if (position) void instance.setCenter(position.x + NODE_WIDTH / 2, position.y + (heights.get(focalId) ?? NODE_HEIGHT) / 2, {
            zoom: 0.9,
            duration: 0,
          });
        }}
        fitView={false} fitViewOptions={FIT_OPTIONS}
        defaultViewport={{ x: 16, y: 16, zoom: 0.9 }}
        minZoom={MIN_ZOOM} maxZoom={1.6}
        nodesDraggable={false} nodesConnectable={false}
        nodesFocusable={false} edgesFocusable={false} elementsSelectable={false}
        deleteKeyCode={null} zoomOnScroll={false} zoomOnDoubleClick={false} preventScrolling={false}>
        <Controls position="bottom-left" orientation="horizontal" showInteractive={false} fitViewOptions={FIT_OPTIONS} />
        {!showOnlyPath && <MiniMap position="bottom-right" pannable zoomable ariaLabel="Map overview"
          bgColor="var(--qg-surface)" maskColor="rgba(96, 165, 250, 0.18)" maskStrokeColor="var(--qg-accent)"
          nodeColor={node => node.type === "lane" ? "transparent" : "var(--qg-line)"}
          nodeStrokeColor={node => node.type === "lane" ? "transparent" : "var(--qg-line)"} />}
      </ReactFlow>
    </div>
  </section>;
}
