import { createElement, memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { JSX, SVGAttributes } from "react";
import { Background, BaseEdge, Handle, Position, ReactFlow, ReactFlowProvider, getBezierPath, useInternalNode, useReactFlow, useStore } from "@xyflow/react";
import type { Edge, EdgeProps, EdgeTypes, InternalNode, Node, NodeChange, NodeProps, NodeTypes } from "@xyflow/react";
import "./healthGraph.css";
import {
  CARD_WIDTH,
  GLYPHS,
  ICON_SHAPES,
  SIGNAL_KIND_WORDS,
  SPARK_HEIGHT,
  SPARK_WIDTH,
  VERIFICATION_TOKENS,
  attachmentPoint,
  collapsedKeys,
  edgeAppearance,
  edgePillText,
  edgePorts,
  estimateNodeSize,
  formatSignalValue,
  glyphPaint,
  impactStyle,
  layoutGraph,
  movementAction,
  neutralTokens,
  pickIcon,
  rollupSentence,
  selectionAction,
  settleOverrides,
  sparkline,
  toggleOverride,
  toggleScale,
  tokensFor,
  visibleGraph,
  type CollapseOverrides,
  type EdgeAppearance,
  type EdgePorts,
  type GraphAction,
  type GraphNode,
  type GraphSignal,
  type HealthState,
  type HiddenSummary,
  type Point,
  type Rect,
  type SignalKind,
  type Size,
} from "./graphModel";
import { resolveGraphSurface, type GraphSurface } from "./resolveGraphSurface";

// ---- State glyph, icon and sparkline ----

/**
 * The mark of a health state, with a shape of its own so no state rests on colour alone. It is decorative:
 * the state is always named in text beside it.
 */
export function StateGlyph({ state, size = 12, className }: { readonly state: string; readonly size?: number; readonly className?: string }): JSX.Element {
  const token = tokensFor(state);
  return (
    <svg className={className} viewBox="-8 -8 16 16" width={size} height={size} aria-hidden="true" focusable="false" data-shape={token.shape}>
      {GLYPHS[token.shape].map((part, index) =>
        createElement(part.tag as string, { key: index, ...part.attrs, ...glyphPaint(part.paint, token) }, part.text))}
    </svg>
  );
}

function EntityIcon({ name }: { readonly name: string }): JSX.Element {
  return (
    <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      {ICON_SHAPES[name as keyof typeof ICON_SHAPES].map(([tag, attrs], index) => createElement(tag, { key: index, ...attrs }))}
    </svg>
  );
}

function MetricGlyph(): JSX.Element {
  const [low, mid, high] = neutralTokens.metricBars;
  return (
    <svg className="hg-metric" viewBox="0 0 16 16" aria-hidden="true" focusable="false">
      <rect x="1.5" y="8" width="2.6" height="6" rx="0.6" fill={low} />
      <rect x="5.7" y="4.5" width="2.6" height="9.5" rx="0.6" fill={mid} />
      <rect x="9.9" y="6.5" width="2.6" height="7.5" rx="0.6" fill={high} />
    </svg>
  );
}

// The mark of each kind of signal in a 16 by 16 box. A metric is the bars that a row without a kind has.
const KIND_PATHS: Readonly<Record<Exclude<SignalKind, "AzureResourceMetric">, string>> = {
  LogAnalyticsQuery: "M2 4h12M2 8h12M2 12h7",
  PrometheusMetricsQuery: "M2 13 6 8l3 3 5-7",
  AzureResourceHealth: "M1 8h3l2-4 3 8 2-4h4",
};

function KindGlyph({ kind }: { readonly kind: SignalKind | undefined }): JSX.Element {
  if (kind === undefined || kind === "AzureResourceMetric") return <MetricGlyph />;
  return (
    <svg className="hg-metric hg-kind" viewBox="0 0 16 16" aria-hidden="true" focusable="false" data-kind={kind}>
      <path d={KIND_PATHS[kind]} fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function Sparkline({ values, state }: { readonly values: readonly number[]; readonly state: HealthState }): JSX.Element {
  const line = sparkline(values);
  const colour = tokensFor(state).dot;
  return (
    <svg className="hg-spark" viewBox={`0 0 ${SPARK_WIDTH} ${SPARK_HEIGHT}`} width={SPARK_WIDTH} height={SPARK_HEIGHT} aria-hidden="true" focusable="false" data-testid="sparkline">
      <path d={line.d} stroke={colour} />
      <path className="hg-spark__moment" d={`M${SPARK_WIDTH - 0.5} 0V${SPARK_HEIGHT}`} />
      {line.marker ? <circle cx={line.marker.x} cy={line.marker.y} r={1.8} fill={colour} /> : null}
    </svg>
  );
}

// ---- Interaction ----

export interface KeyLike {
  readonly key: string;
  preventDefault(): void;
  stopPropagation(): void;
}

/** Enter and Space run the action as a click does. A contained key does not reach the card around the control. */
export function activateOnKey(run: () => void, contained = false): (event: KeyLike) => void {
  return (event) => {
    if (event.key !== "Enter" && event.key !== " ") return;
    event.preventDefault();
    if (contained) event.stopPropagation();
    run();
  };
}

// ---- Signal row, entity card and relationship edge ----

/** One signal in a card: the state, the kind, the name, an optional sparkline, the latest value with its unit, and the verification. */
export function HealthSignalRow({ signal }: { readonly signal: GraphSignal }): JSX.Element {
  const token = tokensFor(signal.state);
  const calm = signal.state === "Healthy";
  const check = signal.verification ? VERIFICATION_TOKENS[signal.verification] : null;
  return (
    <li className="hg-row" data-state={signal.state} data-kind={signal.kind} data-verification={signal.verification}>
      <StateGlyph state={signal.state} className="hg-glyph" />
      <KindGlyph kind={signal.kind} />
      <span className="hg-sr">{token.word}: </span>
      <span className="hg-row__name" title={signal.label}>{signal.label}</span>
      {signal.kind ? <span className="hg-sr">, {SIGNAL_KIND_WORDS[signal.kind]}</span> : null}
      {signal.series.length > 0 ? <Sparkline values={signal.series} state={signal.state} /> : null}
      <span
        className="hg-row__value"
        title={signal.value === null ? undefined : String(signal.value)}
        style={{ fontWeight: calm ? 400 : 600, color: calm ? neutralTokens.muted : token.label }}
      >
        {formatSignalValue(signal.value, signal.unit)}
      </span>
      {check ? (
        <span className="hg-row__check" data-testid="verification" title={check.word}>
          <span aria-hidden="true">{check.glyph}</span>
          <span className="hg-sr">, {check.word}</span>
        </span>
      ) : null}
    </li>
  );
}

const SEVERITY: readonly HealthState[] = ["Unhealthy", "Degraded", "Unknown", "Healthy", "Deleted"];

function HiddenSummaryRow({ summary }: { readonly summary: HiddenSummary }): JSX.Element {
  const buckets = SEVERITY.filter((state) => (summary.states.get(state) ?? 0) > 0).map((state) => [state, summary.states.get(state) as number] as const);
  const spoken = buckets.map(([state, count]) => `${count} ${tokensFor(state).word}`).join(", ");
  return (
    <div className="hg-hidden" data-testid="hidden-summary" role="group" aria-label={`${summary.count} hidden${spoken ? `: ${spoken}` : ""}`}>
      <span className="hg-hidden__count" data-testid="hidden-count">{summary.count}</span>
      <span>hidden</span>
      {buckets.map(([state, count]) => (
        <span className="hg-hidden__chip" key={state} data-state={state}>
          <StateGlyph state={state} className="hg-glyph" />
          <span>{count}</span>
        </span>
      ))}
    </div>
  );
}

function CollapseToggle({ node, collapsed, hiddenCount, onToggle }: {
  readonly node: GraphNode;
  readonly collapsed: boolean;
  readonly hiddenCount: number;
  readonly onToggle: (node: GraphNode, collapsedNow: boolean) => void;
}): JSX.Element {
  // The card lives inside the zoomed viewport, so far out the toggle is counter-scaled to stay a usable target.
  const scale = toggleScale(useStore((state) => state.transform[2]));
  const toggle = (): void => onToggle(node, collapsed);
  return (
    <button
      type="button"
      className="hg-toggle nodrag"
      data-testid="collapse-toggle"
      style={scale === 1 ? undefined : { transform: `scale(${scale})` }}
      aria-expanded={!collapsed}
      aria-label={collapsed ? `Expand ${node.label}, ${hiddenCount} hidden` : `Collapse ${node.label}`}
      onClick={(event) => {
        event.stopPropagation();
        toggle();
      }}
      onKeyDown={activateOnKey(toggle, true)}
    >
      <svg className={`hg-toggle__chevron${collapsed ? " is-collapsed" : ""}`} viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" focusable="false">
        <path d="M4 6.5 8 10.5 12 6.5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    </button>
  );
}

export interface EntityNodeData extends Record<string, unknown> {
  readonly node: GraphNode;
  readonly selected: boolean;
  readonly expandable: boolean;
  readonly collapsed: boolean;
  readonly hidden: HiddenSummary | undefined;
  readonly onSelect: (key: string) => void;
  readonly onToggle: (node: GraphNode, collapsedNow: boolean) => void;
}

type EntityRfNode = Node<EntityNodeData, "entity">;

/**
 * One entity card: icon, name, state pill, impact chip, diff badge, signal rows and a collapse toggle.
 * The card is a group. Its name is the one control that selects it from the keyboard, and the toggle is another control,
 * so no control holds another. A click anywhere on the card selects it.
 */
function EntityNodeImpl({ data }: NodeProps<EntityRfNode>): JSX.Element {
  const { node, selected, expandable, collapsed, hidden, onSelect, onToggle } = data;
  const token = tokensFor(node.state);
  const impact = node.impact === "Standard" ? null : impactStyle[node.impact];
  const activate = (): void => onSelect(node.key);
  return (
    <div className="hg-node-shell" style={{ width: CARD_WIDTH }}>
      <Handle type="target" position={Position.Top} className="hg-handle" />
      <div
        className={`hg-node${selected ? " is-selected" : ""}`}
        data-entity={node.key}
        data-state={node.state}
        data-badge={node.badge ?? undefined}
        role="group"
        aria-label={`${node.label} (${token.word}${impact ? `, ${impact.word}` : ""})${node.badge ? `, ${node.badge} in the proposed changes` : ""}`}
        style={{
          borderStyle: node.impact === "Suppressed" ? "dotted" : token.dashed ? "dashed" : "solid",
          borderColor: token.border,
          backgroundColor: token.fill,
        }}
        onClick={activate}
      >
        {node.badge ? <span className="hg-node__badge" data-testid="change-badge" data-badge={node.badge}>{node.badge}</span> : null}
        <span className="hg-node__header">
          <span className="hg-node__icon" aria-hidden="true"><EntityIcon name={node.icon ?? pickIcon(node.label)} /></span>
          <button type="button" className="hg-node__name">{node.label}</button>
          <span className="hg-node__pill" style={{ borderColor: token.border }}>
            <StateGlyph state={node.state} className="hg-glyph" />
            <span className="hg-node__pill-word">{token.word}</span>
          </span>
          {expandable ? <CollapseToggle node={node} collapsed={collapsed} hiddenCount={hidden?.count ?? 0} onToggle={onToggle} /> : null}
        </span>
        {impact ? (
          <div className="hg-node__chips">
            <span className="hg-chip" data-testid="impact-chip" data-impact={node.impact}>
              <span aria-hidden="true">{impact.glyph}</span> {impact.word}
            </span>
          </div>
        ) : null}
        {node.showSignals && node.signals.length > 0 ? (
          <>
            <div className="hg-node__divider" />
            <ul className="hg-node__rows">
              {node.signals.map((signal) => <HealthSignalRow key={signal.id} signal={signal} />)}
            </ul>
          </>
        ) : null}
        {collapsed && hidden && hidden.count > 0 ? <HiddenSummaryRow summary={hidden} /> : null}
      </div>
      <Handle type="source" position={Position.Bottom} className="hg-handle" />
    </div>
  );
}

export const HealthEntityNode = memo(EntityNodeImpl);

export interface RelationshipEdgeData extends Record<string, unknown>, EdgePorts {
  readonly appearance: EdgeAppearance;
  readonly pill: string;
}

type RelationshipRfEdge = Edge<RelationshipEdgeData, "relationship">;

/** The card as React Flow measured it, so an end lands on the painted border. */
function rectOf({ internals, measured, width, height }: InternalNode<Node>): Rect {
  const { x, y } = internals.positionAbsolute;
  return { x, y, width: measured.width ?? width ?? 0, height: measured.height ?? height ?? 0 };
}

/** A native curve without arrowheads, from a port of the parent to a port of the child, with a label pill at its middle. */
function RelationshipEdgeImpl({ id, source, target, data }: EdgeProps<RelationshipRfEdge>): JSX.Element | null {
  const sourceNode = useInternalNode(source);
  const targetNode = useInternalNode(target);
  if (!sourceNode || !targetNode || !data) return null;
  const from = attachmentPoint(rectOf(sourceNode), data.sourceSide, data.sourceLane, data.sourceLaneCount);
  const to = attachmentPoint(rectOf(targetNode), data.targetSide, data.targetLane, data.targetLaneCount);
  const [path, labelX, labelY] = getBezierPath({
    sourceX: from.x, sourceY: from.y, sourcePosition: data.sourceSide as Position,
    targetX: to.x, targetY: to.y, targetPosition: data.targetSide as Position,
  });
  const { stroke, width, dash, cap } = data.appearance;
  return (
    <BaseEdge
      id={id}
      path={path}
      style={{ stroke, strokeWidth: width, ...(dash ? { strokeDasharray: dash, strokeLinecap: cap } : {}) }}
      {...(data.pill
        ? {
          label: data.pill, labelX, labelY, labelShowBg: true, labelBgPadding: [6, 3] as [number, number], labelBgBorderRadius: 9,
          labelBgStyle: { fill: neutralTokens.pillFill, stroke: neutralTokens.pillStroke }, labelStyle: { fill: neutralTokens.ink, fontSize: 10.5 },
        }
        : {})}
    />
  );
}

export const HealthRelationshipEdge = memo(RelationshipEdgeImpl);

// ---- The canvas ----

const NODE_TYPES: NodeTypes = { entity: HealthEntityNode };
const EDGE_TYPES: EdgeTypes = { relationship: HealthRelationshipEdge };
const MIN_HEIGHT = 280;
const MAX_HEIGHT = 760;
const FIT = { padding: 0.1, minZoom: 0.25, maxZoom: 1, duration: 0 } as const;
/** The canvas is as high as its layout plus the padding of the fit, so the cards keep their size when the width allows. */
const FIT_ROOM = 1 + 2 * FIT.padding;

export interface HealthGraphCanvasProps {
  /** The surface that holds the component and the data model it reads. */
  readonly surface: GraphSurface;
  /** The id of the HealthGraphCanvas, or of the HealthModelPreview, to draw. */
  readonly rootId: string;
  /** The colours of the canvas. Without it the canvas follows the system. */
  readonly theme?: "light" | "dark";
  /** The user selected an entity and the component declares a selectAction. Send it to the agent. */
  readonly onAction?: (action: GraphAction) => void;
  /** The user opened or closed the descendants of an entity with its toggle. */
  readonly onToggleCollapse?: (entityId: string, collapsed: boolean) => void;
}

function Canvas({ surface, rootId, theme, onAction, onToggleCollapse }: HealthGraphCanvasProps): JSX.Element {
  const graph = useMemo(() => resolveGraphSurface(surface, rootId), [surface, rootId]);
  const [overrides, setOverrides] = useState<CollapseOverrides>(new Map());
  const [measured, setMeasured] = useState<ReadonlyMap<string, Size>>(new Map());
  const [dragged, setDragged] = useState<ReadonlyMap<string, Point>>(new Map());
  const [lastToggle, setLastToggle] = useState<{ readonly node: GraphNode; readonly collapsed: boolean } | null>(null);
  // The click that ends a drag comes after the drop. It selects nothing.
  const dropping = useRef(false);

  const collapsed = useMemo(() => collapsedKeys(graph.nodes, overrides), [graph.nodes, overrides]);
  // A patch of the surface outdates the toggle of the user on a card that it changed or removed, and the patch wins from then on.
  useEffect(() => setOverrides((current) => settleOverrides(current, graph.nodes)), [graph.nodes]);
  const visible = useMemo(() => visibleGraph(graph.nodes, graph.edges, collapsed), [graph, collapsed]);
  const sizes = useMemo(
    () => new Map(visible.nodes.map((node) => [node.key, measured.get(node.key) ?? estimateNodeSize(node, (visible.hidden.get(node.key)?.count ?? 0) > 0)] as const)),
    [visible, measured],
  );
  const layout = useMemo(() => layoutGraph(visible.nodes, visible.edges, sizes, graph.layoutMode), [visible, sizes, graph.layoutMode]);
  const ports = useMemo(() => {
    const rects = new Map(visible.nodes.map((node) => [node.key, { ...(layout.positions.get(node.key) as Rect), ...(sizes.get(node.key) as Size) }] as const));
    return edgePorts(visible.edges, rects, graph.layoutMode);
  }, [visible, layout, sizes, graph.layoutMode]);

  const select = useCallback((key: string): void => {
    if (dropping.current) return;
    const action = selectionAction(rootId, graph.selectAction, key);
    if (action) onAction?.(action);
  }, [rootId, graph.selectAction, onAction]);
  const toggle = useCallback((node: GraphNode, collapsedNow: boolean): void => {
    setOverrides((current) => toggleOverride(current, node, collapsedNow));
    setLastToggle({ node, collapsed: !collapsedNow });
    onToggleCollapse?.(node.key, !collapsedNow);
  }, [onToggleCollapse]);
  // The card follows the pointer while the user drags it. The surface decides where it stays: the move action tells the agent
  // where the user dropped it, and a patch of its position moves it there.
  const drop = useCallback((_event: unknown, moved: Node): void => {
    const action = movementAction(rootId, graph.moveAction, moved.id, { x: Math.round(moved.position.x), y: Math.round(moved.position.y) });
    if (action) onAction?.(action);
    setDragged(new Map());
    setTimeout(() => { dropping.current = false; }, 0);
  }, [rootId, graph.moveAction, onAction]);

  const nodes = useMemo<EntityRfNode[]>(() => visible.nodes.map((node) => {
    const size = sizes.get(node.key) as Size;
    return {
      id: node.key,
      type: "entity",
      position: dragged.get(node.key) ?? (layout.positions.get(node.key) as Point),
      width: CARD_WIDTH,
      // Without measured bounds React Flow hides a replaced node until it has measured it again.
      measured: { width: size.width, height: size.height },
      data: {
        node,
        selected: node.key === graph.selectedEntityId,
        expandable: visible.expandable.has(node.key),
        collapsed: collapsed.has(node.key),
        hidden: visible.hidden.get(node.key),
        onSelect: select,
        onToggle: toggle,
      },
    };
  }), [visible, sizes, layout, dragged, graph.selectedEntityId, collapsed, select, toggle]);

  const edges = useMemo<RelationshipRfEdge[]>(() => {
    const byKey = new Map(visible.nodes.map((node) => [node.key, node] as const));
    return visible.edges.flatMap((edge) => {
      const parent = byKey.get(edge.source) as GraphNode;
      const child = byKey.get(edge.target) as GraphNode;
      const port = ports.get(edge.id);
      return port
        ? [{
          id: edge.id,
          source: edge.source,
          target: edge.target,
          type: "relationship" as const,
          ariaLabel: rollupSentence(parent, child, edge.rollup, edge),
          // The ends of the edge, for tools that read the page.
          domAttributes: { "data-source": edge.source, "data-target": edge.target } as SVGAttributes<SVGGElement>,
          data: { ...port, appearance: edgeAppearance(child.state, edge.impact ?? child.impact, edge.badge), pill: edgePillText(edge) },
        }]
        : [];
    });
  }, [visible, ports]);

  // React Flow measures the cards. What it measured replaces the estimates, and the layout runs again with it.
  // It also reports each step of a drag, and the card shows it until the drop.
  const onNodesChange = useCallback((changes: NodeChange[]): void => {
    setMeasured((current) => {
      let next: Map<string, Size> | undefined;
      for (const change of changes) {
        if (change.type !== "dimensions" || !change.dimensions) continue;
        const { width, height } = change.dimensions;
        const before = current.get(change.id);
        if (before?.width === width && before.height === height) continue;
        next ??= new Map(current);
        next.set(change.id, { width, height });
      }
      return next ?? current;
    });
    const steps = changes.flatMap((change) => (change.type === "position" && change.dragging && change.position ? [[change.id, change.position] as const] : []));
    if (steps.length > 0) setDragged((current) => new Map([...current, ...steps]));
  }, []);

  // The canvas is as high as its layout, so the view fits again when the layout changes its height, a card comes or goes or
  // the direction changes. React Flow reads the new size of the pane one frame later, so the fit waits two frames.
  const height = Math.round(Math.min(MAX_HEIGHT, Math.max(MIN_HEIGHT, layout.height * FIT_ROOM + 24)));
  const { fitView } = useReactFlow();
  const fit = useRef(fitView);
  fit.current = fitView;
  const fitKey = `${graph.layoutMode}|${height}|${visible.nodes.map((node) => node.key).join("|")}`;
  useEffect(() => {
    let second = 0;
    const first = requestAnimationFrame(() => { second = requestAnimationFrame(() => void fit.current(FIT)); });
    return () => { cancelAnimationFrame(first); cancelAnimationFrame(second); };
  }, [fitKey]);

  const hiding = lastToggle ? visible.hidden.get(lastToggle.node.key)?.count ?? 0 : 0;
  return (
    <div
      className="hg"
      data-theme={theme}
      data-testid="health-graph"
      data-root={rootId}
      role="group"
      aria-label="Health model graph"
      style={{ height }}
    >
      <ReactFlow
        nodes={nodes}
        edges={edges}
        nodeTypes={NODE_TYPES}
        edgeTypes={EDGE_TYPES}
        nodeOrigin={[0, 0]}
        colorMode={theme ?? "system"}
        minZoom={FIT.minZoom}
        maxZoom={1.5}
        fitView
        fitViewOptions={FIT}
        nodesDraggable={graph.moveAction !== null}
        nodeDragThreshold={4}
        elementsSelectable={false}
        nodesConnectable={false}
        edgesFocusable={false}
        nodesFocusable={false}
        zoomOnScroll={false}
        preventScrolling={false}
        onNodesChange={onNodesChange}
        onNodeDragStart={() => { dropping.current = true; }}
        onNodeDragStop={drop}
      >
        <Background color={neutralTokens.grid} />
      </ReactFlow>
      {graph.nodes.length === 0 ? <div className="hg-empty" data-testid="graph-empty">This graph has no entities.</div> : null}
      <div className="hg-sr" role="status" aria-live="polite" data-testid="graph-status">
        {lastToggle ? (lastToggle.collapsed ? `${lastToggle.node.label} collapsed, ${hiding} hidden.` : `${lastToggle.node.label} expanded.`) : ""}
      </div>
    </div>
  );
}

/**
 * Draws the HealthGraphCanvas, or the HealthModelPreview, with the id `rootId` in `surface`.
 * A patch of the surface moves, adds, removes and restyles cards and edges. It needs no other input.
 */
export function HealthGraphCanvas(props: HealthGraphCanvasProps): JSX.Element {
  return (
    <ReactFlowProvider>
      <Canvas {...props} />
    </ReactFlowProvider>
  );
}
