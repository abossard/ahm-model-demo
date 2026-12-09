import dagre from "@dagrejs/dagre";
import type { DiffMark, HealthState, IconName, Impact, LayoutMode, Rollup, SignalKind, Verification } from "./vocabulary";

/*
 * The calculations of the health graph: palette tokens, glyph and icon shapes, layout, edge ports,
 * collapse and sparkline math. Pure: no DOM, no React and no I/O. The catalog in
 * shared/a2ui/health-builder-catalog.json owns the vocabulary. vocabulary.ts holds it, and the tests keep the two equal.
 */

export {
  DIFF_MARKS,
  HEALTH_STATES,
  ICON_NAMES,
  IMPACTS,
  LAYOUT_MODES,
  ROLLUPS,
  SIGNAL_KINDS,
  VERIFICATIONS,
} from "./vocabulary";
export type { DiffMark, HealthState, IconName, Impact, LayoutMode, Rollup, SignalKind, Verification } from "./vocabulary";

// ---- The resolved graph ----

export interface GraphSignal {
  readonly id: string;
  readonly label: string;
  readonly state: HealthState;
  readonly value: string | number | null;
  readonly series: readonly number[];
  /** What kind of signal it is, when the surface says. */
  readonly kind?: SignalKind;
  /** The unit that follows the value. */
  readonly unit?: string;
  /** Whether a reading of the signal exists, when the surface says. */
  readonly verification?: Verification;
}

export interface GraphNode {
  /** The name that edges use for the entity. */
  readonly key: string;
  readonly label: string;
  readonly state: HealthState;
  readonly impact: Impact;
  readonly icon: IconName | null;
  readonly badge: DiffMark | null;
  readonly collapsed: boolean;
  readonly showSignals: boolean;
  readonly signals: readonly GraphSignal[];
  /** Where the surface pins the card. A card without one is placed by the layout. */
  readonly position?: Point;
}

export interface GraphEdge {
  readonly id: string;
  /** The key of the parent entity. */
  readonly source: string;
  /** The key of the child entity, which rolls its health up to the parent. */
  readonly target: string;
  readonly label: string;
  /** The policy of the rollup. */
  readonly rollup: Rollup | null;
  readonly badge: DiffMark | null;
  /** How much the child counts for the parent over this edge. It replaces the impact of the child. */
  readonly impact?: Impact;
  readonly weight?: number;
  readonly threshold?: number;
}

export interface ResolvedAction {
  readonly name: string;
  readonly context: Readonly<Record<string, unknown>>;
}

/** What the renderer sends to the agent when the user selects or moves an entity: the body of the A2UI action message. */
export interface GraphAction extends ResolvedAction {
  readonly sourceComponentId: string;
}

export function selectionAction(rootId: string, declared: ResolvedAction | null, entityId: string): GraphAction | null {
  return declared ? { name: declared.name, sourceComponentId: rootId, context: { ...declared.context, entityId } } : null;
}

/** The action of a card that the user dropped at `position`. The entity and the position are written over the same names of the declared context. */
export function movementAction(rootId: string, declared: ResolvedAction | null, entityId: string, position: Point): GraphAction | null {
  return declared ? { name: declared.name, sourceComponentId: rootId, context: { ...declared.context, entityId, position: { x: position.x, y: position.y } } } : null;
}

// ---- Palette: the values live in healthGraph.css as --hg-* custom properties ----

const hg = (...parts: string[]): string => `var(--hg-${parts.join("-")})`;

export type GlyphShape = "check" | "triangle" | "square" | "ring" | "diamond";

export interface StateToken {
  readonly word: string;
  readonly shape: GlyphShape;
  readonly dashed: boolean;
  readonly border: string;
  /** Opaque, so a line behind a card never shows through it. */
  readonly fill: string;
  readonly dot: string;
  /** The line from a parent to a child in this state: the health that flows up. */
  readonly line: string;
  /** The mark drawn on a dot. */
  readonly on: string;
  readonly label: string;
}

function stateToken(name: string, word: string, shape: GlyphShape, dashed: boolean, dot = "dot"): StateToken {
  return {
    word, shape, dashed,
    border: hg(name, "border"), fill: hg(name, "fill"), dot: hg(name, dot), line: hg(name, "line"),
    on: hg(name, "on"), label: hg(name, "label"),
  };
}

/** Each state has a shape of its own, so no state rests on colour alone. */
export const stateTokens: Readonly<Record<HealthState, StateToken>> = {
  Healthy: stateToken("healthy", "Healthy", "check", false),
  Degraded: stateToken("degraded", "Degraded", "triangle", false),
  Unhealthy: stateToken("unhealthy", "Unhealthy", "square", false),
  Unknown: stateToken("unknown", "Unknown", "ring", true),
  Deleted: stateToken("deleted", "Standby", "diamond", false, "border"),
};

export function tokensFor(state: string): StateToken {
  return stateTokens[state as HealthState] ?? stateTokens.Unknown;
}

export const neutralTokens = {
  ink: hg("ink"), muted: hg("muted"), hair: hg("hair"), stroke: hg("stroke"), surface: hg("surface"),
  pillFill: hg("pill-fill"), pillStroke: hg("pill-stroke"), grid: hg("grid"), edge: hg("edge"),
  metricBars: [hg("deleted", "border"), hg("brand"), hg("healthy", "dot")],
} as const;

export interface DiffToken {
  readonly line: string;
  readonly word: string;
  /** Drawn before the word, so the mark does not rest on colour alone. */
  readonly glyph: string;
}

export const diffTokens: Readonly<Record<DiffMark, DiffToken>> = {
  added: { line: hg("added", "line"), word: "Added", glyph: "+" },
  changed: { line: hg("changed", "line"), word: "Changed", glyph: "≠" },
  removed: { line: hg("removed", "line"), word: "Removed", glyph: "−" },
};

export const impactStyle: Readonly<Record<Exclude<Impact, "Standard">, { dash: string; cap: "butt" | "round"; word: string; glyph: string }>> = {
  Limited: { dash: "6 4", cap: "butt", word: "Limited impact", glyph: "◐" },
  Suppressed: { dash: "1.5 4", cap: "round", word: "Suppressed", glyph: "⊘" },
};

const ROLLUP_WORDS: Readonly<Record<Rollup, string>> = {
  WorstOf: "Worst of", BestOf: "Best of", MinHealthy: "Min healthy", MaxNotHealthy: "Max not healthy",
};

export const SIGNAL_KIND_WORDS: Readonly<Record<SignalKind, string>> = {
  AzureResourceMetric: "Metric", LogAnalyticsQuery: "Log query", PrometheusMetricsQuery: "Prometheus query", AzureResourceHealth: "Resource health",
};

export interface VerificationToken {
  readonly word: string;
  /** Drawn before the word, so the status does not rest on colour alone. */
  readonly glyph: string;
}

export const VERIFICATION_TOKENS: Readonly<Record<Verification, VerificationToken>> = {
  verified: { word: "Verified", glyph: "✓" },
  not_run: { word: "Not run", glyph: "○" },
  denied: { word: "Denied", glyph: "⊘" },
  unsupported: { word: "Unsupported", glyph: "∅" },
  unknown: { word: "Unknown", glyph: "?" },
  failed: { word: "Failed", glyph: "✕" },
};

export interface EdgeAppearance {
  readonly width: number;
  readonly stroke: string;
  readonly cap: "butt" | "round";
  readonly dash: string | undefined;
}

const LINE_WIDTH: Readonly<Record<HealthState, number>> = { Healthy: 1.6, Degraded: 2, Unhealthy: 2.4, Unknown: 1.4, Deleted: 1.6 };

/** What a parent receives from a child: Limited caps Unhealthy at Degraded, and Suppressed carries nothing. */
export function carriedState(state: HealthState, impact: Impact): HealthState | null {
  if (impact === "Suppressed") return null;
  return impact === "Limited" && state === "Unhealthy" ? "Degraded" : state;
}

/**
 * The line from a parent to its child, in the colour of the health it carries up. The louder the state, the heavier
 * the line. Limited is dashed, Suppressed is dotted and neutral, and a change of a compared diff has the colour of the diff.
 */
export function edgeAppearance(state: HealthState, impact: Impact, mark: DiffMark | null): EdgeAppearance {
  if (mark === "added") return { stroke: diffTokens.added.line, width: 2.6, dash: undefined, cap: "butt" };
  if (mark === "removed") return { stroke: diffTokens.removed.line, width: 1.8, dash: "3 3", cap: "butt" };
  const carried = carriedState(state, impact);
  if (carried === null) return { stroke: neutralTokens.edge, width: 1.4, dash: impactStyle.Suppressed.dash, cap: impactStyle.Suppressed.cap };
  const style = impact === "Standard" ? null : impactStyle[impact];
  return {
    stroke: stateTokens[carried].line,
    width: LINE_WIDTH[carried],
    dash: style?.dash ?? (carried === "Unknown" ? "4 3" : undefined),
    cap: style?.cap ?? "butt",
  };
}

/**
 * The sentence that a screen reader gets for an edge: what the child sends up and how the parent combines it.
 * The impact of the detail replaces the impact of the child. Every state is spoken by the word that its pill shows.
 */
export function rollupSentence(
  parent: GraphNode,
  child: GraphNode,
  rollup: Rollup | null,
  detail: Pick<GraphEdge, "impact" | "weight" | "threshold"> = {},
): string {
  const carried = carriedState(child.state, detail.impact ?? child.impact);
  const counts = carried === null ? "it does not count" : `it counts as ${tokensFor(carried).word}`;
  const terms = [
    detail.threshold === undefined ? "" : `a threshold of ${detail.threshold}`,
    detail.weight === undefined ? "" : `a weight of ${detail.weight}`,
  ].filter(Boolean).join(" and ");
  const how = rollup
    ? ` ${parent.label} rolls up its children as ${ROLLUP_WORDS[rollup].toLowerCase()}${terms ? `, with ${terms}` : ""}.`
    : terms ? ` ${parent.label} rolls up its children with ${terms}.` : "";
  return `${child.label} is ${tokensFor(child.state).word}. For ${parent.label} ${counts}.${how}`;
}

/** The text of the label pill of an edge: the label, then the rollup that the edge declares, with its threshold, weight and impact. */
export function edgePillText(edge: GraphEdge): string {
  return [
    edge.label,
    edge.rollup ? ROLLUP_WORDS[edge.rollup] : "",
    edge.threshold === undefined ? "" : `threshold ${edge.threshold}`,
    edge.weight === undefined ? "" : `weight ${edge.weight}`,
    edge.impact === undefined ? "" : edge.impact === "Standard" ? "Standard impact" : impactStyle[edge.impact].word,
  ].filter(Boolean).join(" · ");
}

// ---- Glyphs and icons: shapes as data, drawn by the components ----

export type GlyphPaint = "body" | "rim" | "mark" | "ink" | "ring" | "question";

export interface GlyphPart {
  readonly tag: "circle" | "path" | "rect" | "text";
  readonly paint: GlyphPaint;
  /** React property names. */
  readonly attrs: Readonly<Record<string, string | number>>;
  readonly text?: string;
}

const glyph = (tag: GlyphPart["tag"], paint: GlyphPaint, attrs: GlyphPart["attrs"], text?: string): GlyphPart =>
  text === undefined ? { tag, paint, attrs } : { tag, paint, attrs, text };

/** Drawn about the origin in a 16 by 16 box. */
export const GLYPHS: Readonly<Record<GlyphShape, readonly GlyphPart[]>> = {
  check: [glyph("circle", "body", { r: 7 }), glyph("path", "mark", { d: "M-3 0.3 L-0.6 2.8 L3.6 -2.3" })],
  triangle: [
    glyph("path", "rim", { d: "M0 -6.8 L7.2 5.6 L-7.2 5.6 Z", strokeWidth: 2 }),
    glyph("path", "mark", { d: "M0 -2.2 V1.6" }),
    glyph("circle", "ink", { cy: 3.9, r: 0.9 }),
  ],
  square: [
    glyph("rect", "body", { x: -6.4, y: -6.4, width: 12.8, height: 12.8, rx: 2.4 }),
    glyph("path", "mark", { d: "M-2.6 -2.6 L2.6 2.6 M2.6 -2.6 L-2.6 2.6" }),
  ],
  ring: [glyph("circle", "ring", { r: 6.1 }), glyph("text", "question", { y: 3.6, textAnchor: "middle", fontSize: 9.5, fontWeight: 700 }, "?")],
  diamond: [glyph("path", "rim", { d: "M0 -7.4 L7.4 0 L0 7.4 L-7.4 0 Z", strokeWidth: 1 })],
};

export function glyphPaint(paint: GlyphPaint, token: StateToken): Readonly<Record<string, string | number>> {
  switch (paint) {
    case "body": return { fill: token.dot };
    case "rim": return { fill: token.dot, stroke: token.dot, strokeLinejoin: "round" };
    case "mark": return { fill: "none", stroke: token.on, strokeWidth: 1.7, strokeLinecap: "round", strokeLinejoin: "round" };
    case "ink": return { fill: token.on };
    case "ring": return { fill: "none", stroke: token.dot, strokeWidth: 1.9, strokeDasharray: "3.4 2.6" };
    case "question": return { fill: token.dot };
  }
}

type IconShape = readonly [tag: "circle" | "path" | "rect" | "ellipse", attrs: Readonly<Record<string, string | number>>];

const cube: readonly IconShape[] = [
  ["path", { d: "M12 3.2l7.6 4.4v8.8L12 20.8l-7.6-4.4V7.6z" }],
  ["path", { d: "M4.6 7.8l7.4 4.3 7.4-4.3M12 12.1v8.6" }],
];

/** Drawn in a 24 by 24 box, with a stroke and no fill. */
export const ICON_SHAPES: Readonly<Record<IconName, readonly IconShape[]>> = {
  root: [["circle", { cx: 12, cy: 12, r: 8.4 }], ["path", { d: "M4.2 12h3l2-3.6 2.8 7.2 1.8-3.6h4" }]],
  flow: [
    ["circle", { cx: 5.5, cy: 6, r: 2 }], ["circle", { cx: 5.5, cy: 18, r: 2 }], ["circle", { cx: 18.5, cy: 12, r: 2 }],
    ["path", { d: "M7.5 6h3a4 4 0 0 1 4 4M7.5 18h3a4 4 0 0 0 4-4" }],
  ],
  web: [["circle", { cx: 12, cy: 12, r: 8.4 }], ["path", { d: "M3.6 12h16.8M12 3.6c3 3 3 13.8 0 16.8M12 3.6c-3 3-3 13.8 0 16.8" }]],
  app: [
    ["rect", { x: 4, y: 4.5, width: 16, height: 6, rx: 1.2 }], ["rect", { x: 4, y: 13.5, width: 16, height: 6, rx: 1.2 }],
    ["path", { d: "M7.2 7.5h.01M7.2 16.5h.01" }],
  ],
  db: [
    ["ellipse", { cx: 12, cy: 6, rx: 7, ry: 2.8 }],
    ["path", { d: "M5 6v12c0 1.55 3.13 2.8 7 2.8s7-1.25 7-2.8V6" }],
    ["path", { d: "M5 12c0 1.55 3.13 2.8 7 2.8s7-1.25 7-2.8" }],
  ],
  queue: [
    ["rect", { x: 4, y: 5, width: 16, height: 3, rx: 1 }], ["rect", { x: 4, y: 10.5, width: 16, height: 3, rx: 1 }],
    ["rect", { x: 4, y: 16, width: 10, height: 3, rx: 1 }],
  ],
  ship: cube,
  analytics: [["path", { d: "M4 20h16" }], ["path", { d: "M6.5 20v-6M12 20V6.5M17.5 20v-9" }]],
  bolt: [["path", { d: "M13 2.5 5.5 13.5H11l-1 8 8.5-12H12z" }]],
  cache: [["rect", { x: 3.5, y: 4, width: 17, height: 16, rx: 2 }], ["path", { d: "M8 4v16M3.5 9.5h4M3.5 14.5h4" }]],
  shield: [
    ["path", { d: "M12 3l7 2.6v5.2c0 4.6-3 7.9-7 9.2-4-1.3-7-4.6-7-9.2V5.6z" }],
    ["path", { d: "M8.8 12.2l2.2 2.2 4-4.6" }],
  ],
  cube,
};

// The first row that names a word of the label wins, so the order of the rows is the priority of the icons.
const ICON_WORDS: readonly (readonly [IconName, readonly string[]])[] = [
  ["root", ["root"]],
  ["web", ["front door", "frontend", "web ", "website", "cdn", "web app"]],
  ["bolt", ["api", "function", "serverless", "endpoint", "event", "grid"]],
  ["cache", ["cache", "redis"]],
  ["db", ["database", "sql", "cosmos", "db", "store", "storage"]],
  ["queue", ["queue", "message", "dead-letter", "service bus", "event hub", "hub"]],
  ["ship", ["ship", "carrier", "logistics", "delivery", "sink"]],
  ["analytics", ["analytics", "report", "pipeline", "ingest", "index", "search", "batch", "scheduler"]],
  ["shield", ["security", "defender", "firewall", "waf", "auth", "identity", "entra", "key vault", "secret", "safety"]],
  ["cube", ["container", "model", "nested"]],
  ["app", ["app", "hosting", "compute", "vm", "worker", "processor", "agent", "tool"]],
  ["flow", ["shop", "commerce", "checkout", "catalog", "order", "payment", "fraud", "flow", "gateway"]],
];

export function pickIcon(label: string): IconName {
  const text = label.toLowerCase();
  return ICON_WORDS.find(([, words]) => words.some((word) => text.includes(word)))?.[0] ?? "cube";
}

// ---- Sparkline ----

export const SPARK_WIDTH = 56;
export const SPARK_HEIGHT = 14;
const SPARK_INSET = 1.5;
const SPARK_MARKER_ROOM = 2;

export interface Sparkline {
  /** SVG path data in the sparkline's own pixels. One value is a zero-length segment, which a round cap draws as a dot. */
  readonly d: string;
  /** The last value. */
  readonly marker: { readonly x: number; readonly y: number } | null;
}

const round1 = (value: number): number => Math.round(value * 10) / 10;

/** The line of `values`, oldest first, scaled to their own range. A flat line runs through the middle. */
export function sparkline(values: readonly number[], width = SPARK_WIDTH, height = SPARK_HEIGHT): Sparkline {
  const finite = values.filter(Number.isFinite);
  if (finite.length === 0) return { d: "", marker: null };
  const lo = Math.min(...finite);
  const span = Math.max(...finite) - lo;
  const reach = width - SPARK_MARKER_ROOM;
  const x = (index: number): number => round1(finite.length === 1 ? reach : (index / (finite.length - 1)) * reach);
  const y = (value: number): number => round1(span === 0 ? height / 2 : SPARK_INSET + (1 - (value - lo) / span) * (height - 2 * SPARK_INSET));
  const points = finite.map((value, index) => `${index === 0 ? "M" : "L"}${x(index)} ${y(value)}`).join("");
  return { d: finite.length === 1 ? `${points}h0` : points, marker: { x: x(finite.length - 1), y: y(finite[finite.length - 1] as number) } };
}

/** A value as a card row shows it: a fraction is rounded, text is kept, null has no text, and a unit follows a value. */
export function formatSignalValue(value: string | number | null, unit?: string): string {
  if (value === null) return "";
  const text = typeof value === "string" || !Number.isFinite(value) || Number.isInteger(value)
    ? String(value)
    : String(Math.abs(value) >= 1 ? Number(value.toFixed(3)) : Number(value.toPrecision(3)));
  return unit ? `${text} ${unit}` : text;
}

// ---- Layout ----

export interface Point { readonly x: number; readonly y: number }
export interface Size { readonly width: number; readonly height: number }
export interface Rect extends Point, Size {}

export const CARD_WIDTH = 260;
const HEADER_MIN = 54;
const CHIP_ROW = 26;
const SIGNAL_PAD = 16;
const SIGNAL_ROW = 22;
const HIDDEN_ROW = 28;
const TOGGLE_BOX = 26;
const TOGGLE_MIN_RENDERED = 25;

/** The size of a card before the browser has measured it. It follows the rendered header, chip, rows and summary. */
export function estimateNodeSize(node: GraphNode, hidesNodes: boolean): Size {
  const pill = 34 + tokensFor(node.state).word.length * 6.6;
  const room = Math.max(80, CARD_WIDTH - 34 - pill - 12 - TOGGLE_BOX);
  const lines = Math.max(1, Math.ceil((node.label.length * 6.9) / room));
  const rows = node.showSignals && node.signals.length > 0 ? SIGNAL_PAD + node.signals.length * SIGNAL_ROW : 0;
  return {
    width: CARD_WIDTH,
    height: Math.max(HEADER_MIN, 20 + lines * 17) + (node.impact === "Standard" ? 0 : CHIP_ROW) + rows + (hidesNodes ? HIDDEN_ROW : 0),
  };
}

/** The scale that keeps the collapse toggle at its minimum rendered size when the zoom is far out. It never outgrows the header. */
export function toggleScale(zoom: number): number {
  return zoom > 0 && zoom * TOGGLE_BOX < TOGGLE_MIN_RENDERED
    ? Math.min(TOGGLE_MIN_RENDERED / (TOGGLE_BOX * zoom), (HEADER_MIN - 4) / TOGGLE_BOX)
    : 1;
}

export interface GraphLayout {
  readonly width: number;
  readonly height: number;
  readonly positions: ReadonlyMap<string, Point>;
}

/**
 * Places the cards with dagre, in the order of `nodes` and `edges`, so the same graph always has the same layout and a
 * change of that order moves siblings. A parent is above its children in vertical and left of them in horizontal.
 * A card with a position stays there. It still takes part in the layout, so the pin of one card moves no other card.
 * Dagre keeps its nodes in plain objects, so it gets the number of each card in place of its key, and no key can break it.
 */
export function layoutGraph(
  nodes: readonly Pick<GraphNode, "key" | "position">[],
  edges: readonly Pick<GraphEdge, "source" | "target">[],
  sizes: ReadonlyMap<string, Size>,
  mode: LayoutMode,
): GraphLayout {
  const ids = new Map<string, string>();
  for (const { key } of nodes) if (!ids.has(key)) ids.set(key, String(ids.size));
  const graph = new dagre.graphlib.Graph();
  graph.setGraph({ rankdir: mode === "horizontal" ? "LR" : "TB", nodesep: 48, ranksep: 72, marginx: 24, marginy: 24 });
  graph.setDefaultEdgeLabel(() => ({}));
  for (const [key, id] of ids) graph.setNode(id, { ...(sizes.get(key) ?? { width: CARD_WIDTH, height: HEADER_MIN }) });
  for (const { source, target } of edges) {
    const from = ids.get(source);
    const to = ids.get(target);
    if (from !== undefined && to !== undefined && from !== to) graph.setEdge(from, to);
  }
  dagre.layout(graph);

  // Dagre puts the children of a parent in the reverse of their order. Mirroring the cross axis restores it, so the order of
  // the edges is the order of the children, and a card moves when its edge moves in the list.
  const extent = (mode === "vertical" ? graph.graph().width : graph.graph().height) ?? 0;
  // Cards of one rank share a centre line, so in vertical their tops are aligned instead.
  const rankTop = new Map<number, number>();
  for (const { key } of nodes) {
    const placed = graph.node(ids.get(key) as string);
    rankTop.set(placed.y, Math.min(rankTop.get(placed.y) ?? Infinity, placed.y - placed.height / 2));
  }
  const positions = new Map<string, Point>();
  let width = 0;
  let height = 0;
  for (const { key, position } of nodes) {
    const placed = graph.node(ids.get(key) as string);
    const point = position ?? (mode === "vertical"
      ? { x: extent - placed.x - placed.width / 2, y: rankTop.get(placed.y) as number }
      : { x: placed.x - placed.width / 2, y: extent - placed.y - placed.height / 2 });
    positions.set(key, point);
    width = Math.max(width, point.x + placed.width);
    height = Math.max(height, point.y + placed.height);
  }
  return { positions, width, height };
}

// ---- Edge ports ----

export type Side = "top" | "right" | "bottom" | "left";

export interface EdgePorts {
  readonly sourceSide: Side;
  readonly sourceLane: number;
  readonly sourceLaneCount: number;
  readonly targetSide: Side;
  readonly targetLane: number;
  readonly targetLaneCount: number;
}

interface PortEnd {
  readonly id: string;
  /** The card at the other end of the edge. */
  readonly other: Rect;
}

const CORNER_PAD = 18;
const LANE_STEP = 16;

/** Where an edge meets a side of a card. Crowded lanes are pressed together so they stay clear of the corners. */
export function attachmentPoint(rect: Rect, side: Side, lane = 0, laneCount = 0): Point {
  const along = side === "top" || side === "bottom" ? rect.width : rect.height;
  const limit = Math.max(0, along / 2 - CORNER_PAD);
  const extreme = (laneCount - 1) / 2;
  const spacing = extreme > 0 ? Math.min(LANE_STEP, limit / extreme) : LANE_STEP;
  const slide = Math.max(-limit, Math.min(limit, lane * spacing));
  const centre = { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
  switch (side) {
    case "top": return { x: centre.x + slide, y: rect.y };
    case "bottom": return { x: centre.x + slide, y: rect.y + rect.height };
    case "left": return { x: rect.x, y: centre.y + slide };
    case "right": return { x: rect.x + rect.width, y: centre.y + slide };
  }
}

/**
 * The lanes of the edges at one side of a card, counted from the middle of the side (-1, 0, 1 for three). They keep the
 * order of the cards at the other ends, so no two edges of a card cross where they leave it. Cards level with each other
 * are told apart by their distance along the side, then by id, so the same neighbours always give the same lanes.
 */
export function spreadPorts(side: Side, ends: readonly PortEnd[]): ReadonlyMap<string, number> {
  const horizontalSide = side === "top" || side === "bottom";
  const across = (rect: Rect): number => (horizontalSide ? rect.x + rect.width / 2 : rect.y + rect.height / 2);
  const along = (rect: Rect): number => (horizontalSide ? rect.y + rect.height / 2 : rect.x + rect.width / 2);
  const ordered = [...ends].sort(
    (a, b) => across(a.other) - across(b.other) || along(a.other) - along(b.other) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
  );
  return new Map(ordered.map((end, index) => [end.id, index - (ordered.length - 1) / 2] as const));
}

/** The sides and lanes of the edges between cards at `rects`. Edges leave a parent and arrive at a child along the layout. */
export function edgePorts(
  edges: readonly Pick<GraphEdge, "id" | "source" | "target">[],
  rects: ReadonlyMap<string, Rect>,
  mode: LayoutMode,
): ReadonlyMap<string, EdgePorts> {
  const [sourceSide, targetSide]: [Side, Side] = mode === "horizontal" ? ["right", "left"] : ["bottom", "top"];
  const drawn = edges.filter((edge) => rects.has(edge.source) && rects.has(edge.target));
  const groups = new Map<string, { side: Side; ends: PortEnd[] }>();
  const join = (card: string, side: Side, end: PortEnd): void => {
    const group = groups.get(`${card}|${side}`) ?? { side, ends: [] };
    group.ends.push(end);
    groups.set(`${card}|${side}`, group);
  };
  for (const edge of drawn) {
    join(edge.source, sourceSide, { id: `${edge.id}|source`, other: rects.get(edge.target) as Rect });
    join(edge.target, targetSide, { id: `${edge.id}|target`, other: rects.get(edge.source) as Rect });
  }
  const lanes = new Map<string, { lane: number; count: number }>();
  for (const { side, ends } of groups.values())
    for (const [id, lane] of spreadPorts(side, ends)) lanes.set(id, { lane, count: ends.length });
  return new Map(
    drawn.map((edge) => {
      const from = lanes.get(`${edge.id}|source`) as { lane: number; count: number };
      const to = lanes.get(`${edge.id}|target`) as { lane: number; count: number };
      return [edge.id, { sourceSide, targetSide, sourceLane: from.lane, targetLane: to.lane, sourceLaneCount: from.count, targetLaneCount: to.count }] as const;
    }),
  );
}

// ---- Collapse ----

export interface HiddenSummary {
  readonly count: number;
  readonly states: ReadonlyMap<HealthState, number>;
}

export interface VisibleGraph {
  readonly nodes: readonly GraphNode[];
  readonly edges: readonly GraphEdge[];
  /** The cards that have descendants, so a toggle can collapse them. */
  readonly expandable: ReadonlySet<string>;
  /** What each visible collapsed card hides. */
  readonly hidden: ReadonlyMap<string, HiddenSummary>;
}

function childrenOf(edges: readonly GraphEdge[]): ReadonlyMap<string, readonly string[]> {
  const children = new Map<string, string[]>();
  for (const { source, target } of edges) children.set(source, [...(children.get(source) ?? []), target]);
  return children;
}

function descendantsOf(root: string, children: ReadonlyMap<string, readonly string[]>): ReadonlySet<string> {
  const found = new Set<string>();
  const pending = [...(children.get(root) ?? [])];
  for (let key = pending.pop(); key !== undefined; key = pending.pop()) {
    if (found.has(key) || key === root) continue;
    found.add(key);
    pending.push(...(children.get(key) ?? []));
  }
  return found;
}

/**
 * Hides what the collapsed cards hide. A descendant stays visible while a path that does not run through the branch of a
 * collapsed card still reaches it, so collapsing one parent of a shared card hides nothing. A collapsed card stays visible
 * and counts what it really hides.
 */
export function visibleGraph(nodes: readonly GraphNode[], edges: readonly GraphEdge[], collapsed: ReadonlySet<string>): VisibleGraph {
  const present = new Set(nodes.map((node) => node.key));
  const real = edges.filter((edge) => edge.source !== edge.target && present.has(edge.source) && present.has(edge.target));
  const children = childrenOf(real);
  const expandable = new Set(nodes.filter((node) => descendantsOf(node.key, children).size > 0).map((node) => node.key));

  const roots = [...collapsed].filter((key) => present.has(key));
  const candidates = new Set(roots.flatMap((root) => [...descendantsOf(root, children)]));
  const open = childrenOf(real.filter((edge) => !collapsed.has(edge.source)));
  const reached = new Set<string>();
  const pending = [...present].filter((key) => !candidates.has(key));
  for (let key = pending.pop(); key !== undefined; key = pending.pop()) {
    if (reached.has(key)) continue;
    reached.add(key);
    pending.push(...(open.get(key) ?? []));
  }
  const gone = new Set([...candidates].filter((key) => !reached.has(key)));

  const byKey = new Map(nodes.map((node) => [node.key, node] as const));
  const hidden = new Map<string, HiddenSummary>();
  for (const root of roots.filter((key) => !gone.has(key))) {
    const members = [...descendantsOf(root, children)].filter((key) => gone.has(key));
    const states = new Map<HealthState, number>();
    for (const key of members) {
      const state = (byKey.get(key) as GraphNode).state;
      states.set(state, (states.get(state) ?? 0) + 1);
    }
    hidden.set(root, { count: members.length, states });
  }
  return {
    nodes: nodes.filter((node) => !gone.has(node.key)),
    edges: real.filter((edge) => !gone.has(edge.source) && !gone.has(edge.target)),
    expandable,
    hidden,
  };
}

/** A user's toggle, with the value that the surface held when the user made it. A later patch of the surface wins. */
export type CollapseOverrides = ReadonlyMap<string, { readonly base: boolean; readonly value: boolean }>;

/** Drops the toggles that a patch outdated: the card is gone, or the surface changed its `collapsed` since the toggle. */
export function settleOverrides(overrides: CollapseOverrides, nodes: readonly GraphNode[]): CollapseOverrides {
  const byKey = new Map(nodes.map((node) => [node.key, node] as const));
  const kept = [...overrides].filter(([key, toggled]) => byKey.get(key)?.collapsed === toggled.base);
  return kept.length === overrides.size ? overrides : new Map(kept);
}

export function collapsedKeys(nodes: readonly GraphNode[], overrides: CollapseOverrides): ReadonlySet<string> {
  const live = settleOverrides(overrides, nodes);
  return new Set(nodes.filter((node) => live.get(node.key)?.value ?? node.collapsed).map((node) => node.key));
}

export function toggleOverride(overrides: CollapseOverrides, node: GraphNode, collapsedNow: boolean): CollapseOverrides {
  return new Map(overrides).set(node.key, { base: node.collapsed, value: !collapsedNow });
}
