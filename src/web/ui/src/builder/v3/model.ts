import type {
  DryRunAnswer,
  LiveAzureResource,
  QuestionValue,
  QuestionWidget,
} from "../../questionGraph/types";
import type {
  BuilderState,
  PressingGap,
  Preview,
  PreviewEntity,
  PreviewRelationship,
  QuestionTargetBinding,
  SteeringIntent,
  SuggestedOutcome,
  SuggestedWorkload,
  V3AnswerEdit,
  V3Composition,
  V3Lens,
  V3Provenance,
} from "../types";

export interface DraftEntry {
  response: V3AnswerEdit["response"] | null;
  raw?: string;
  other?: string;
}

export interface CompositionInfo {
  id: V3Composition;
  shortLabel: string;
  title: string;
  summary: string;
}

export const COMPOSITIONS: readonly CompositionInfo[] = [
  {
    id: "r4-1",
    shortLabel: "1 · Popovers",
    title: "Contextual anchored popovers",
    summary: "Open node-anchored popovers from badges or the 56px bottom dock.",
  },
  {
    id: "r4-2",
    shortLabel: "2 · Filmstrip",
    title: "3-slot filmstrip tray",
    summary: "Compare three gap cards side by side with visual SVG tethers to graph nodes.",
  },
  {
    id: "r4-3",
    shortLabel: "3 · Spotlight",
    title: "Spotlight path lens",
    summary: "Highlight the active node path while keeping the bottom inspector fixed.",
  },
  {
    id: "r4-4",
    shortLabel: "4 · Resizable Split",
    title: "Resizable horizontal split",
    summary: "Drag the divider or snap across 75% graph, 50% balanced, and 70% inputs lenses.",
  },
  {
    id: "r4-5",
    shortLabel: "5 · Node Controls",
    title: "Inline node controls",
    summary: "Edit active gap controls directly on graph nodes above a slim context bar.",
  },
  {
    id: "r4-6",
    shortLabel: "6 · Gap Ribbon",
    title: "Tabbed gap ribbon",
    summary: "Switch numbered gap tabs or toggle Expand all to inspect every active card.",
  },
];

export const PROVENANCE_INFO: Readonly<Record<V3Provenance, { label: string; short: string; tone: string }>> = {
  azure_verified: { label: "Azure-verified", short: "Verified", tone: "verified" },
  inferred: { label: "Inferred", short: "Inferred", tone: "inferred" },
  user_provided: { label: "User-provided", short: "User", tone: "user" },
  uncertain: { label: "Uncertain", short: "Uncertain", tone: "uncertain" },
  needs_input: { label: "Needs input", short: "Input", tone: "input" },
};

export const STEERING_CHIPS: readonly { id: string; label: string; intent: SteeringIntent; instruction: string }[] = [
  {
    id: "uptime",
    label: "Prioritize uptime",
    intent: "availability",
    instruction: "Prioritize service availability and entry-point uptime signals.",
  },
  {
    id: "alerts",
    label: "Reduce alert noise",
    intent: "alerts",
    instruction: "Keep alerts focused on high-confidence unhealthy states with minimal noise.",
  },
  {
    id: "latency",
    label: "Check latency",
    intent: "latency",
    instruction: "Review response-time thresholds on synchronous workload paths.",
  },
  {
    id: "assumptions",
    label: "Review assumptions",
    intent: "assumptions",
    instruction: "Surface uncertain assumptions and missing signal bindings first.",
  },
];

export function sameIdSet(left: readonly string[], right: readonly string[]): boolean {
  return left.length === right.length && left.every(id => right.includes(id));
}

export function sameAnswerResponse(
  draft: V3AnswerEdit["response"] | null | undefined,
  recorded: DryRunAnswer | undefined,
): boolean {
  if (!draft) return false;
  if (!recorded || recorded.stale) return false;
  if (draft.state !== recorded.state) return false;
  if (draft.state === "answered" && recorded.state === "answered") {
    return JSON.stringify(draft.value) === JSON.stringify(recorded.value);
  }
  return true;
}

export function formatQuestionValue(
  widget: QuestionWidget,
  value: QuestionValue,
  resources: readonly LiveAzureResource[] = [],
): string {
  if (typeof value === "boolean") return value ? "Yes" : "No";
  if (widget.type === "single_select" && typeof value === "string") {
    return widget.options.find(item => item.value === value)?.label ?? value;
  }
  if (widget.type === "multi_select" && Array.isArray(value)) {
    return value
      .map(entry => widget.options.find(item => item.value === entry)?.label ?? entry)
      .join(", ");
  }
  if (widget.type === "select_resource" && typeof value === "string") {
    return resources.find(item => item.id.toLowerCase() === value.toLowerCase())?.name ?? value.split("/").pop() ?? value;
  }
  if (widget.type === "number" && typeof value === "number") {
    return widget.unit ? `${value} ${widget.unit}` : String(value);
  }
  return Array.isArray(value) ? value.join(", ") : String(value);
}

export function formatDraftResponse(
  widget: QuestionWidget,
  response: V3AnswerEdit["response"] | DryRunAnswer | null | undefined,
  resources: readonly LiveAzureResource[] = [],
): string {
  if (!response) return "Unanswered";
  if (response.state === "answered") return formatQuestionValue(widget, response.value, resources);
  if (response.state === "deferred") return "Decide later";
  if (response.state === "unknown") return "Unknown";
  if (response.state === "declined") return "Declined";
  if (response.state === "cleared") return "Cleared";
  return String(response.state);
}

export function computeBlurPx(state: BuilderState, committedBatches: number): number {
  if (state.updating) return 7;
  if (state.creation?.status === "created") return 0;
  const v3 = state.v3;
  if (!v3) return 4;
  const answered = v3.readiness?.answeredCount ?? 0;
  const effectiveBatches = Math.max(committedBatches, v3.baseline ? 0 : 1);
  if (effectiveBatches >= 2 || answered >= 3) return 0;
  if (effectiveBatches >= 1 || answered >= 1) return 2;
  return 4;
}

export function resourceAbbr(resourceIdOrType?: string, displayName?: string): string {
  const text = `${resourceIdOrType ?? ""} ${displayName ?? ""}`.toLowerCase();
  if (text.includes("frontdoor") || text.includes("afd")) return "AFD";
  if (text.includes("sites/functions") || text.includes("func")) return "FNC";
  if (text.includes("containerapps")) return "APP";
  if (text.includes("web/sites")) return "WEB";
  if (text.includes("sql")) return "SQL";
  if (text.includes("cache/redis") || text.includes("redis")) return "RDS";
  if (text.includes("eventhub")) return "EVH";
  if (text.includes("servicebus")) return "SB";
  if (text.includes("documentdb") || text.includes("cosmos")) return "CDB";
  if (text.includes("cognitiveservices") || text.includes("openai")) return "AI";
  if (text.includes("search")) return "SRH";
  if (text.includes("keyvault")) return "KV";
  if (text.includes("storage")) return "STG";
  if (text.includes("compute")) return "VM";
  return "RES";
}

export interface LayoutNode {
  entity: PreviewEntity;
  tier: number;
  x: number;
  y: number;
  width: number;
  height: number;
  cx: number;
  cy: number;
}

export interface LayoutEdge {
  id: string;
  parent: string;
  child: string;
  relationship: PreviewRelationship;
  points: string;
  pathD: string;
}

export interface TopologyLayout {
  width: number;
  height: number;
  nodes: LayoutNode[];
  edges: LayoutEdge[];
  byName: Map<string, LayoutNode>;
  childrenOf: Map<string, string[]>;
  parentOf: Map<string, string>;
}

export function buildTopologyLayout(preview: Preview, orientation: "wide" | "compact"): TopologyLayout {
  const entities = preview.entities ?? [];
  const relationships = preview.relationships ?? [];
  const parentOf = new Map<string, string>();
  const childrenOf = new Map<string, string[]>();
  for (const rel of relationships) {
    parentOf.set(rel.child, rel.parent);
    const list = childrenOf.get(rel.parent) ?? [];
    list.push(rel.child);
    childrenOf.set(rel.parent, list);
  }
  const byEntity = new Map(entities.map(entity => [entity.name, entity]));
  const depthOf = new Map<string, number>();

  const computeDepth = (name: string, seen = new Set<string>()): number => {
    if (depthOf.has(name)) return depthOf.get(name)!;
    if (seen.has(name)) return 0;
    seen.add(name);
    const parent = parentOf.get(name);
    const depth = parent && byEntity.has(parent) ? computeDepth(parent, seen) + 1 : 0;
    depthOf.set(name, depth);
    return depth;
  };
  for (const entity of entities) computeDepth(entity.name);

  const maxTier = Math.max(0, ...depthOf.values());
  const byTier: PreviewEntity[][] = Array.from({ length: maxTier + 1 }, () => []);
  for (const entity of entities) {
    byTier[depthOf.get(entity.name) ?? 0]!.push(entity);
  }

  const nodes: LayoutNode[] = [];
  const byName = new Map<string, LayoutNode>();

  if (orientation === "compact") {
    const width = 940;
    const tierGap = 62;
    const padX = 16;
    const padY = 10;
    let maxY = 180;
    byTier.forEach((tierEntities, tier) => {
      const count = Math.max(1, tierEntities.length);
      const gap = 10;
      const nodeWidth = Math.max(92, Math.min(200, Math.floor((width - padX * 2 - gap * (count - 1)) / count)));
      const nodeHeight = tier === 0 ? 40 : 42;
      const totalWidth = count * nodeWidth + (count - 1) * gap;
      const startX = Math.max(padX, Math.round((width - totalWidth) / 2));
      const y = padY + tier * tierGap;
      maxY = Math.max(maxY, y + nodeHeight + 14);
      tierEntities.forEach((entity, index) => {
        const x = startX + index * (nodeWidth + gap);
        const item: LayoutNode = {
          entity,
          tier,
          x,
          y,
          width: nodeWidth,
          height: nodeHeight,
          cx: x + nodeWidth / 2,
          cy: y + nodeHeight / 2,
        };
        nodes.push(item);
        byName.set(entity.name, item);
      });
    });

    const edges: LayoutEdge[] = [];
    for (const rel of relationships) {
      const parent = byName.get(rel.parent);
      const child = byName.get(rel.child);
      if (!parent || !child) continue;
      const x1 = parent.cx;
      const y1 = parent.y + parent.height;
      const x2 = child.cx;
      const y2 = child.y;
      const midY = Math.round((y1 + y2) / 2);
      const pts = `${x1},${y1} ${x1},${midY} ${x2},${midY} ${x2},${y2}`;
      const pathD = `M ${x1} ${y1} L ${x1} ${midY} L ${x2} ${midY} L ${x2} ${y2}`;
      edges.push({ id: `${rel.parent}->${rel.child}`, parent: rel.parent, child: rel.child, relationship: rel, points: pts, pathD });
    }
    return { width, height: maxY, nodes, edges, byName, childrenOf, parentOf };
  }

  // Wide left-to-right horizontal layout (fits 1..32 resources cleanly without narrow vertical stacking).
  const leafTier = maxTier;
  const maxRows = Math.max(1, ...byTier.map(list => list.length));
  const rowHeight = maxRows > 8 ? 44 : maxRows > 5 ? 52 : 62;
  const rowGap = maxRows > 8 ? 8 : 12;
  const padY = 24;
  const padX = 20;
  const canvasHeight = Math.max(290, padY * 2 + maxRows * rowHeight + Math.max(0, maxRows - 1) * rowGap);
  const colWidths = byTier.map((_, tier) => (tier === 0 ? 174 : tier === leafTier ? 204 : 182));
  const colGap = maxTier >= 3 ? 44 : 74;
  const colX: number[] = [];
  let cursorX = padX;
  for (let tier = 0; tier <= maxTier; tier++) {
    colX.push(cursorX);
    cursorX += colWidths[tier]! + colGap;
  }
  const canvasWidth = Math.max(780, cursorX - colGap + padX);

  // Place leaf tier first, then center parents over their children for crisp orthogonal routing.
  const leafList = byTier[leafTier] ?? [];
  const leafBlockHeight = leafList.length * rowHeight + Math.max(0, leafList.length - 1) * rowGap;
  const leafStartY = Math.max(padY, Math.round((canvasHeight - leafBlockHeight) / 2));
  const yCenter = new Map<string, number>();
  leafList.forEach((entity, idx) => {
    yCenter.set(entity.name, leafStartY + idx * (rowHeight + rowGap) + rowHeight / 2);
  });

  for (let tier = leafTier - 1; tier >= 0; tier--) {
    const list = byTier[tier] ?? [];
    const blockHeight = list.length * rowHeight + Math.max(0, list.length - 1) * rowGap;
    const fallbackStart = Math.max(padY, Math.round((canvasHeight - blockHeight) / 2));
    const desired = list.map((entity, idx) => {
      const kids = (childrenOf.get(entity.name) ?? []).filter(kid => yCenter.has(kid));
      const avg = kids.length
        ? kids.reduce((sum, kid) => sum + yCenter.get(kid)!, 0) / kids.length
        : fallbackStart + idx * (rowHeight + rowGap) + rowHeight / 2;
      return { entity, cy: avg };
    });
    // Resolve any vertical overlap between siblings in the same column.
    desired.sort((a, b) => a.cy - b.cy);
    const minStep = rowHeight + rowGap;
    for (let i = 1; i < desired.length; i++) {
      const prev = desired[i - 1]!;
      const cur = desired[i]!;
      if (cur.cy < prev.cy + minStep) cur.cy = prev.cy + minStep;
    }
    for (const item of desired) yCenter.set(item.entity.name, item.cy);
  }

  let actualMaxY = canvasHeight;
  for (let tier = 0; tier <= maxTier; tier++) {
    const list = byTier[tier] ?? [];
    const w = colWidths[tier]!;
    const h = tier === 0 ? Math.max(54, rowHeight) : rowHeight;
    const x = colX[tier]!;
    for (const entity of list) {
      const cy = yCenter.get(entity.name) ?? canvasHeight / 2;
      const y = Math.max(padY, Math.round(cy - h / 2));
      actualMaxY = Math.max(actualMaxY, y + h + padY);
      const item: LayoutNode = {
        entity,
        tier,
        x,
        y,
        width: w,
        height: h,
        cx: x + w / 2,
        cy: y + h / 2,
      };
      nodes.push(item);
      byName.set(entity.name, item);
    }
  }

  const edges: LayoutEdge[] = [];
  for (const rel of relationships) {
    const parent = byName.get(rel.parent);
    const child = byName.get(rel.child);
    if (!parent || !child) continue;
    const x1 = parent.x + parent.width;
    const y1 = parent.cy;
    const x2 = child.x;
    const y2 = child.cy;
    const midX = Math.round(x1 + (x2 - x1) / 2);
    const pts = `${x1},${y1} ${midX},${y1} ${midX},${y2} ${x2},${y2}`;
    const pathD = `M ${x1} ${y1} L ${midX} ${y1} L ${midX} ${y2} L ${x2} ${y2}`;
    edges.push({ id: `${rel.parent}->${rel.child}`, parent: rel.parent, child: rel.child, relationship: rel, points: pts, pathD });
  }

  return { width: canvasWidth, height: actualMaxY, nodes, edges, byName, childrenOf, parentOf };
}

export function selectVisibleGaps(
  pressingGaps: readonly PressingGap[],
  drafts: Readonly<Record<string, DraftEntry>>,
  reopenedQuestionId: string | null | undefined,
  limit = 3,
): PressingGap[] {
  const byId = new Map(pressingGaps.map(gap => [gap.questionId, gap]));
  const picked: PressingGap[] = [];
  const seen = new Set<string>();

  const take = (gap: PressingGap | undefined) => {
    if (!gap || seen.has(gap.questionId)) return;
    seen.add(gap.questionId);
    picked.push(gap);
  };

  if (reopenedQuestionId) take(byId.get(reopenedQuestionId));
  for (const qid of Object.keys(drafts)) take(byId.get(qid));
  for (const gap of pressingGaps) {
    if (picked.length >= limit) break;
    if (!gap.deferred) take(gap);
  }
  for (const gap of pressingGaps) {
    if (picked.length >= limit) break;
    take(gap);
  }
  return picked.slice(0, Math.max(limit, Object.keys(drafts).length));
}

export interface SpotlightState {
  activeNodeId: string | null;
  pathNodeIds: ReadonlySet<string>;
  pathEdgeIds: ReadonlySet<string>;
}

export function computeSpotlight(
  activeGapId: string | null,
  selectedNodeId: string | null,
  targets: Readonly<Record<string, QuestionTargetBinding>> | undefined,
  preview: Preview,
): SpotlightState {
  const parentOf = new Map(preview.relationships.map(rel => [rel.child, rel.parent]));
  const childrenOf = new Map<string, string[]>();
  for (const rel of preview.relationships) {
    const kids = childrenOf.get(rel.parent) ?? [];
    kids.push(rel.child);
    childrenOf.set(rel.parent, kids);
  }

  const binding = activeGapId ? targets?.[activeGapId] : undefined;
  const targetId = selectedNodeId ?? binding?.targetNodeId ?? preview.entities[0]?.name ?? null;
  if (!targetId) {
    return { activeNodeId: null, pathNodeIds: new Set(), pathEdgeIds: new Set() };
  }

  const nodeIds = new Set<string>([targetId]);
  const edgeIds = new Set<string>();

  // Walk ancestors up to root.
  let current = targetId;
  const visited = new Set<string>();
  while (parentOf.has(current) && !visited.has(current)) {
    visited.add(current);
    const parent = parentOf.get(current)!;
    nodeIds.add(parent);
    edgeIds.add(`${parent}->${current}`);
    current = parent;
  }

  // If root or flow is selected, also highlight its direct children so the spotlight shows impact.
  for (const child of childrenOf.get(targetId) ?? []) {
    nodeIds.add(child);
    edgeIds.add(`${targetId}->${child}`);
  }

  return { activeNodeId: targetId, pathNodeIds: nodeIds, pathEdgeIds: edgeIds };
}

export interface DirtyDiffItem {
  id: string;
  kind: "gap" | "workload" | "outcome";
  label: string;
  valueLabel: string;
  targetNodeId?: string;
}

export function buildDirtyItems(params: {
  drafts: Readonly<Record<string, DraftEntry>>;
  draftWorkloads: readonly string[];
  draftOutcomes: readonly string[];
  savedWorkloads: readonly string[];
  savedOutcomes: readonly string[];
  gaps: readonly PressingGap[];
  workloads: readonly SuggestedWorkload[];
  outcomes: readonly SuggestedOutcome[];
  resources: readonly LiveAzureResource[];
  questionTargets?: Readonly<Record<string, QuestionTargetBinding>>;
}): DirtyDiffItem[] {
  const items: DirtyDiffItem[] = [];
  const gapMap = new Map(params.gaps.map(item => [item.questionId, item]));
  for (const [qid, entry] of Object.entries(params.drafts)) {
    const gap = gapMap.get(qid);
    const label = gap?.title ?? qid;
    const valueLabel = gap ? formatDraftResponse(gap.widget, entry.response, params.resources) : "Edited";
    const targetNodeId = params.questionTargets?.[qid]?.targetNodeId ?? gap?.targetNodeId ?? undefined;
    items.push({
      id: qid,
      kind: "gap",
      label,
      valueLabel,
      ...(targetNodeId ? { targetNodeId } : {}),
    });
  }
  const workloadMap = new Map(params.workloads.map(item => [item.id, item.label]));
  for (const id of new Set([...params.draftWorkloads, ...params.savedWorkloads])) {
    const now = params.draftWorkloads.includes(id);
    const prev = params.savedWorkloads.includes(id);
    if (now !== prev) {
      items.push({
        id,
        kind: "workload",
        label: workloadMap.get(id) ?? id,
        valueLabel: now ? "Selected" : "Removed",
      });
    }
  }
  const outcomeMap = new Map(params.outcomes.map(item => [item.id, item.label]));
  for (const id of new Set([...params.draftOutcomes, ...params.savedOutcomes])) {
    const now = params.draftOutcomes.includes(id);
    const prev = params.savedOutcomes.includes(id);
    if (now !== prev) {
      items.push({
        id,
        kind: "outcome",
        label: outcomeMap.get(id) ?? id,
        valueLabel: now ? "Selected" : "Removed",
      });
    }
  }
  return items;
}

export function clampSplitFraction(value: number): number {
  return Math.max(0.22, Math.min(0.82, Math.round(value * 100) / 100));
}

export function lensToFraction(lens: V3Lens): number {
  if (lens === "graph75") return 0.75;
  if (lens === "inputs70") return 0.30;
  return 0.50;
}
