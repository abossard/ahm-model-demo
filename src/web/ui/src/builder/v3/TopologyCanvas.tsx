import { useMemo, useState, type ReactNode } from "react";
import type { DryRunAnswer, LiveAzureResource } from "../../questionGraph/types";
import type {
  ExecutionStep,
  PressingGap,
  Preview,
  PreviewEntity,
  QuestionTargetBinding,
  V3Composition,
} from "../types";
import { GapControl } from "./GapControl";
import {
  buildTopologyLayout,
  computeSpotlight,
  PROVENANCE_INFO,
  resourceAbbr,
  sameAnswerResponse,
  type DraftEntry,
} from "./model";

const CIRCLED = ["①", "②", "③", "④", "⑤", "⑥"] as const;

export interface TopologyCanvasProps {
  preview: Preview;
  composition: V3Composition;
  orientation?: "wide" | "compact";
  blurPx: number;
  updating: boolean;
  executionSteps: readonly ExecutionStep[];
  visibleGaps: readonly PressingGap[];
  questionTargets: Readonly<Record<string, QuestionTargetBinding>> | undefined;
  drafts: Readonly<Record<string, DraftEntry>>;
  answers: Readonly<Record<string, DryRunAnswer>>;
  resources: readonly LiveAzureResource[];
  selectedNodeId: string | null;
  focusedGapId: string | null;
  hoveredSlotIndex?: number | null;
  spotlightOverview?: boolean;
  openPopoverGapId?: string | null;
  busy: boolean;
  toolbarExtra?: ReactNode;
  onSelectNode: (nodeId: string | null) => void;
  onSelectGap?: (questionId: string) => void;
  onTogglePopover?: (questionId: string | null) => void;
  onDraftChange?: (questionId: string, entry: DraftEntry | null) => void;
  onDefer?: (questionId: string) => void;
}

export function TopologyCanvas({
  preview,
  composition,
  orientation = "wide",
  blurPx,
  updating,
  executionSteps,
  visibleGaps,
  questionTargets,
  drafts,
  answers,
  resources,
  selectedNodeId,
  focusedGapId,
  hoveredSlotIndex = null,
  spotlightOverview = false,
  openPopoverGapId = null,
  busy,
  toolbarExtra,
  onSelectNode,
  onSelectGap,
  onTogglePopover,
  onDraftChange,
  onDefer,
}: TopologyCanvasProps) {
  const [inspectEvidence, setInspectEvidence] = useState(false);

  const layout = useMemo(() => buildTopologyLayout(preview, orientation), [preview, orientation]);

  const gapByNode = useMemo(() => {
    const map = new Map<string, { gap: PressingGap; slotIndex: number }[]>();
    const rootName = preview.entities[0]?.name ?? "";
    visibleGaps.forEach((gap, slotIndex) => {
      const targetId = questionTargets?.[gap.questionId]?.targetNodeId ?? gap.targetNodeId ?? rootName;
      if (!targetId) return;
      const list = map.get(targetId) ?? [];
      list.push({ gap, slotIndex });
      map.set(targetId, list);
    });
    return map;
  }, [visibleGaps, questionTargets, preview.entities]);

  const dirtyNodes = useMemo(() => {
    const set = new Set<string>();
    const rootName = preview.entities[0]?.name ?? "";
    for (const qid of Object.keys(drafts)) {
      const targetId = questionTargets?.[qid]?.targetNodeId ?? rootName;
      if (targetId) set.add(targetId);
    }
    return set;
  }, [drafts, questionTargets, preview.entities]);

  const decidedNodes = useMemo(() => {
    const set = new Set<string>();
    const rootName = preview.entities[0]?.name ?? "";
    for (const answer of Object.values(answers)) {
      if (answer.state === "answered" && !answer.stale && answer.questionId) {
        const targetId = questionTargets?.[answer.questionId]?.targetNodeId ?? rootName;
        if (targetId) set.add(targetId);
      }
    }
    return set;
  }, [answers, questionTargets, preview.entities]);

  const spotlight = useMemo(
    () => computeSpotlight(focusedGapId, selectedNodeId, questionTargets, preview),
    [focusedGapId, selectedNodeId, questionTargets, preview],
  );

  const spotlightActive = composition === "r4-3" && !spotlightOverview && !updating && Boolean(spotlight.activeNodeId);
  const selectedEntity: PreviewEntity | null = useMemo(
    () => (selectedNodeId ? preview.entities.find(entity => entity.name === selectedNodeId) ?? null : null),
    [preview.entities, selectedNodeId],
  );

  const openPopoverGap = openPopoverGapId
    ? visibleGaps.find(gap => gap.questionId === openPopoverGapId) ?? null
    : null;
  const openPopoverNode = openPopoverGap
    ? layout.byName.get(
        questionTargets?.[openPopoverGap.questionId]?.targetNodeId ??
          openPopoverGap.targetNodeId ??
          preview.entities[0]?.name ??
          "",
      ) ?? null
    : null;

  // Tether calculation for r4-2 Filmstrip.
  const activeTether = useMemo(() => {
    if (composition !== "r4-2") return null;
    const slotIdx = hoveredSlotIndex !== null ? hoveredSlotIndex : visibleGaps.findIndex(g => g.questionId === focusedGapId);
    if (slotIdx < 0 || slotIdx >= visibleGaps.length) return null;
    const gap = visibleGaps[slotIdx]!;
    const targetId = questionTargets?.[gap.questionId]?.targetNodeId ?? gap.targetNodeId ?? preview.entities[0]?.name ?? "";
    const node = layout.byName.get(targetId);
    if (!node) return null;
    const slotFraction = (slotIdx + 0.5) / Math.max(1, Math.min(3, visibleGaps.length));
    const endX = Math.round(layout.width * slotFraction);
    const endY = layout.height;
    const startX = Math.round(node.cx);
    const startY = Math.round(node.y + node.height);
    const gutterY = Math.min(endY - 12, Math.max(startY + 14, Math.round((startY + endY) / 2)));
    return {
      slotIdx,
      nodeId: node.entity.name,
      pathD: `M ${startX} ${startY} L ${startX} ${gutterY} L ${endX} ${gutterY} L ${endX} ${endY}`,
    };
  }, [composition, hoveredSlotIndex, focusedGapId, visibleGaps, questionTargets, preview.entities, layout]);

  const focusedNodeId = useMemo(() => {
    if (!focusedGapId) return null;
    return questionTargets?.[focusedGapId]?.targetNodeId ?? preview.entities[0]?.name ?? null;
  }, [focusedGapId, questionTargets, preview.entities]);

  const blurStyle = blurPx > 0 ? { filter: `blur(${blurPx}px)` } : undefined;
  const ribbonSelectiveBlur = composition === "r4-6" && blurPx > 0 && Boolean(focusedNodeId);

  return (
    <section className="v3-canvas-wrap" aria-label="Health model topology">
      <header className="v3-canvas-toolbar">
        <div className="v3-canvas-meta">
          <strong>{preview.title || "Health model"}</strong>
          <span className="v3-canvas-counts">
            {preview.entities.length} entities · {preview.relationships.length} links
          </span>
          <span className="v3-blur-pill" data-blur={blurPx}>
            {updating ? "Analyzing" : blurPx === 0 ? "Sharp preview" : `Draft blur ${blurPx}px`}
          </span>
        </div>
        <div className="v3-canvas-tools">
          {toolbarExtra}
          {selectedEntity && (
            <button
              type="button"
              className="v3-btn v3-btn--xs"
              aria-expanded={inspectEvidence}
              onClick={() => setInspectEvidence(current => !current)}
            >
              {inspectEvidence ? "Hide evidence" : "Inspect evidence"}
            </button>
          )}
        </div>
      </header>

      <div
        className="v3-canvas-stage"
        data-composition={composition}
        onClick={event => {
          if (event.target === event.currentTarget && openPopoverGapId && onTogglePopover) {
            onTogglePopover(null);
          }
        }}
      >
        <div className="v3-topology-scroll">
          <div className="v3-topology-frame">
            <svg
              className="v3-svg"
              viewBox={`0 0 ${layout.width} ${layout.height}`}
              role="img"
              aria-label={`Model graph with ${preview.entities.length} entities`}
            >
              <g className="v3-graph-base" style={ribbonSelectiveBlur ? blurStyle : (!updating ? blurStyle : blurStyle)}>
                {layout.edges.map(edge => {
                  const inPath = spotlightActive ? spotlight.pathEdgeIds.has(edge.id) : true;
                  const isProposed = edge.relationship.proposalState === "proposed";
                  const isDirtyEdge = dirtyNodes.has(edge.child) || dirtyNodes.has(edge.parent);
                  return (
                    <path
                      key={edge.id}
                      d={edge.pathD}
                      fill="none"
                      className="v3-edge"
                      data-proposed={isProposed || undefined}
                      data-dirty={isDirtyEdge || undefined}
                      data-spotlight={spotlightActive ? (inPath ? "on" : "dim") : undefined}
                    />
                  );
                })}

                {layout.nodes.map(node => {
                  const entity = node.entity;
                  const isSelected = selectedNodeId === entity.name;
                  const isDirty = dirtyNodes.has(entity.name);
                  const isDecided = decidedNodes.has(entity.name);
                  const isProposed = entity.proposalState === "proposed";
                  const isFocused = focusedNodeId === entity.name;
                  const inSpotlight = spotlightActive ? spotlight.pathNodeIds.has(entity.name) : true;
                  const isRoot = node.tier === 0;
                  const prov = PROVENANCE_INFO[entity.provenance ?? "inferred"] ?? PROVENANCE_INFO.inferred;
                  const nodeGaps = gapByNode.get(entity.name) ?? [];
                  const keepSharpInRibbon = ribbonSelectiveBlur && isFocused;
                  if (keepSharpInRibbon) return null;

                  return (
                    <g
                      key={entity.name}
                      className="v3-node"
                      data-kind={entity.kind ?? (entity.resourceId ? "resource" : isRoot ? "root" : "flow")}
                      data-selected={isSelected || undefined}
                      data-dirty={isDirty || undefined}
                      data-decided={isDecided || undefined}
                      data-proposed={isProposed || undefined}
                      data-focused={isFocused || undefined}
                      data-spotlight={spotlightActive ? (inSpotlight ? "on" : "dim") : undefined}
                      tabIndex={0}
                      role="button"
                      aria-label={`${entity.displayName}, ${prov.label}${isSelected ? ", selected" : ""}`}
                      aria-pressed={isSelected}
                      onClick={event => {
                        event.stopPropagation();
                        onSelectNode(isSelected ? null : entity.name);
                        if (nodeGaps[0] && onSelectGap) onSelectGap(nodeGaps[0].gap.questionId);
                        if (composition === "r4-1" && nodeGaps[0] && onTogglePopover) {
                          onTogglePopover(nodeGaps[0].gap.questionId);
                        }
                      }}
                      onKeyDown={event => {
                        if (event.key === "Enter" || event.key === " ") {
                          event.preventDefault();
                          onSelectNode(isSelected ? null : entity.name);
                          if (nodeGaps[0] && onSelectGap) onSelectGap(nodeGaps[0].gap.questionId);
                        }
                      }}
                    >
                      <rect
                        x={node.x}
                        y={node.y}
                        width={node.width}
                        height={node.height}
                        className="v3-node-rect"
                      />
                      {entity.resourceId && (
                        <>
                          <rect
                            x={node.x + 6}
                            y={node.y + 8}
                            width={30}
                            height={22}
                            className="v3-abbr-box"
                          />
                          <text x={node.x + 21} y={node.y + 23} textAnchor="middle" className="v3-abbr-text">
                            {resourceAbbr(entity.resourceId, entity.displayName)}
                          </text>
                        </>
                      )}
                      <text
                        x={node.x + (entity.resourceId ? 42 : 10)}
                        y={node.y + 21}
                        className="v3-node-title"
                      >
                        {entity.displayName.length > 22 ? `${entity.displayName.slice(0, 21)}…` : entity.displayName}
                      </text>
                      <text
                        x={node.x + (entity.resourceId ? 42 : 10)}
                        y={node.y + Math.min(node.height - 8, 38)}
                        className={`v3-node-sub v3-node-sub--${prov.tone}`}
                      >
                        {prov.short}{entity.signals?.length ? ` · ${entity.signals.length} sig` : ""}
                      </text>
                      {isDecided && !isDirty && (
                        <g className="v3-stamp-done" transform={`translate(${node.x + node.width - 18}, ${node.y + 4})`}>
                          <rect width={14} height={14} />
                          <text x={7} y={11} textAnchor="middle">✓</text>
                        </g>
                      )}
                    </g>
                  );
                })}
              </g>

              {/* Sharp overlay for r4-6 focused node, r4-1 anchored badges, and r4-2 numbered anchors + tether */}
              <g className="v3-graph-sharp">
                {ribbonSelectiveBlur && focusedNodeId && layout.byName.has(focusedNodeId) && (() => {
                  const node = layout.byName.get(focusedNodeId)!;
                  const entity = node.entity;
                  const prov = PROVENANCE_INFO[entity.provenance ?? "inferred"] ?? PROVENANCE_INFO.inferred;
                  return (
                    <g
                      className="v3-node v3-node--ribbon-focus"
                      data-dirty={dirtyNodes.has(entity.name) || undefined}
                      tabIndex={0}
                      role="button"
                      aria-label={`${entity.displayName}, ${prov.label}, focused`}
                      onClick={() => onSelectNode(selectedNodeId === entity.name ? null : entity.name)}
                    >
                      <rect x={node.x} y={node.y} width={node.width} height={node.height} className="v3-node-rect" />
                      <text x={node.x + 10} y={node.y + 21} className="v3-node-title">
                        {entity.displayName.length > 22 ? `${entity.displayName.slice(0, 21)}…` : entity.displayName}
                      </text>
                      <text x={node.x + 10} y={node.y + Math.min(node.height - 8, 38)} className={`v3-node-sub v3-node-sub--${prov.tone}`}>
                        {prov.label}
                      </text>
                    </g>
                  );
                })()}

                {activeTether && (
                  <path d={activeTether.pathD} fill="none" className="v3-tether-line" />
                )}

                {(composition === "r4-1" || composition === "r4-2") &&
                  visibleGaps.map((gap, index) => {
                    const targetId = questionTargets?.[gap.questionId]?.targetNodeId ?? gap.targetNodeId ?? preview.entities[0]?.name ?? "";
                    const node = layout.byName.get(targetId);
                    if (!node) return null;
                    const siblings = gapByNode.get(targetId) ?? [];
                    const localOffset = siblings.findIndex(item => item.gap.questionId === gap.questionId);
                    const badgeX = Math.min(layout.width - 28, node.x + node.width - 24 - Math.max(0, localOffset) * 28);
                    const badgeY = node.y - 12;
                    const isDirty = drafts[gap.questionId] !== undefined && !sameAnswerResponse(drafts[gap.questionId]?.response, answers[gap.decisionKey]);
                    const isActive = openPopoverGapId === gap.questionId || focusedGapId === gap.questionId;
                    const symbol = composition === "r4-2"
                      ? (CIRCLED[index] ?? String(index + 1))
                      : isDirty ? "●" : gap.reopened ? "✎" : "?";
                    return (
                      <g
                        key={gap.questionId}
                        className="v3-anchor-badge"
                        data-dirty={isDirty || undefined}
                        data-reopened={gap.reopened || undefined}
                        data-active={isActive || undefined}
                        tabIndex={0}
                        role="button"
                        aria-label={`Gap ${index + 1}: ${gap.title}`}
                        onClick={event => {
                          event.stopPropagation();
                          if (onSelectGap) onSelectGap(gap.questionId);
                          if (composition === "r4-1" && onTogglePopover) {
                            onTogglePopover(openPopoverGapId === gap.questionId ? null : gap.questionId);
                          }
                        }}
                        onKeyDown={event => {
                          if (event.key === "Enter" || event.key === " ") {
                            event.preventDefault();
                            if (onSelectGap) onSelectGap(gap.questionId);
                            if (composition === "r4-1" && onTogglePopover) {
                              onTogglePopover(openPopoverGapId === gap.questionId ? null : gap.questionId);
                            }
                          }
                        }}
                      >
                        <line x1={badgeX + 12} y1={badgeY + 22} x2={badgeX + 12} y2={node.y} className="v3-anchor-stem" />
                        <rect x={badgeX} y={badgeY} width={24} height={22} className="v3-anchor-rect" />
                        <text x={badgeX + 12} y={badgeY + 15} textAnchor="middle" className="v3-anchor-text">
                          {symbol}
                        </text>
                      </g>
                    );
                  })}
              </g>
            </svg>

            {/* r4-1 Contextual Anchored Popover */}
            {composition === "r4-1" && openPopoverGap && openPopoverNode && onDraftChange && onDefer && (
              <div
                className="v3-anchored-popover"
                role="dialog"
                aria-label={`Edit ${openPopoverGap.title}`}
                style={{
                  left: `${Math.min(58, Math.max(2, Math.round((openPopoverNode.x / layout.width) * 100)))}%`,
                  top: `${Math.min(54, Math.max(6, Math.round(((openPopoverNode.y + openPopoverNode.height) / layout.height) * 100)))}%`,
                }}
              >
                <div className="v3-popover-close-row">
                  <span className="v3-popover-anchor-label">
                    Anchored to: {openPopoverNode.entity.displayName}
                  </span>
                  <button
                    type="button"
                    className="v3-btn v3-btn--xs"
                    aria-label="Close popover"
                    onClick={() => onTogglePopover?.(null)}
                  >
                    ×
                  </button>
                </div>
                <GapControl
                  gap={openPopoverGap}
                  recorded={answers[openPopoverGap.decisionKey]}
                  draft={drafts[openPopoverGap.questionId]}
                  resources={resources}
                  density="popover"
                  busy={busy}
                  targetLabel={openPopoverNode.entity.displayName}
                  onDraftChange={onDraftChange}
                  onDefer={qid => {
                    onDefer(qid);
                    onTogglePopover?.(null);
                  }}
                />
              </div>
            )}
          </div>
        </div>

        {/* r4-5 Inline Node-Attached Micro-Controls Rail inside the Topology Panel */}
        {composition === "r4-5" && visibleGaps.length > 0 && onDraftChange && onDefer && (
          <div className="v3-inline-nodes-strip" aria-label="Node-attached controls">
            {visibleGaps.slice(0, 3).map(gap => {
              const targetId = questionTargets?.[gap.questionId]?.targetNodeId ?? gap.targetNodeId ?? preview.entities[0]?.name ?? "";
              const targetEntity = preview.entities.find(entity => entity.name === targetId);
              return (
                <div
                  key={gap.questionId}
                  className="v3-inline-node-slot"
                  data-selected={selectedNodeId === targetId || undefined}
                  onMouseEnter={() => onSelectGap?.(gap.questionId)}
                >
                  <button
                    type="button"
                    className="v3-inline-node-head"
                    onClick={() => {
                      if (targetId) onSelectNode(targetId);
                      onSelectGap?.(gap.questionId);
                    }}
                  >
                    <span className="v3-abbr-inline">{resourceAbbr(targetEntity?.resourceId, targetEntity?.displayName)}</span>
                    <strong>{targetEntity?.displayName ?? "Workload"}</strong>
                  </button>
                  <GapControl
                    gap={gap}
                    recorded={answers[gap.decisionKey]}
                    draft={drafts[gap.questionId]}
                    resources={resources}
                    density="inline"
                    busy={busy}
                    onDraftChange={onDraftChange}
                    onDefer={onDefer}
                  />
                </div>
              );
            })}
          </div>
        )}

        {/* AI UX Pattern #5: Productive Execution Trace Overlay while analyzing/blurred */}
        {updating && (
          <div className="v3-exec-overlay" role="status" aria-live="polite">
            <div className="v3-exec-card">
              <h3>Updating health model</h3>
              <p>You can still steer from Chat &amp; Steer on the right while analysis runs.</p>
              <ol className="v3-exec-steps">
                {executionSteps.map(step => (
                  <li key={step.id} data-status={step.status}>
                    <span className="v3-step-mark" aria-hidden="true">
                      {step.status === "done" ? "✓" : step.status === "running" ? "▸" : "○"}
                    </span>
                    <div>
                      <strong>{step.label}</strong>
                      <small>{step.detail}</small>
                    </div>
                  </li>
                ))}
              </ol>
            </div>
          </div>
        )}

        {/* AI UX Pattern #3: Claim-to-Evidence Provenance Drawer for selected node */}
        {selectedEntity && inspectEvidence && (
          <aside className="v3-evidence-drawer" aria-label="Node evidence and provenance">
            <header className="v3-evidence-head">
              <div>
                <strong>{selectedEntity.displayName}</strong>
                <span className={`v3-prov-chip v3-prov-chip--${(PROVENANCE_INFO[selectedEntity.provenance ?? "inferred"] ?? PROVENANCE_INFO.inferred).tone}`}>
                  {(PROVENANCE_INFO[selectedEntity.provenance ?? "inferred"] ?? PROVENANCE_INFO.inferred).label}
                </span>
              </div>
              <button type="button" className="v3-btn v3-btn--xs" onClick={() => setInspectEvidence(false)}>
                Close
              </button>
            </header>
            {selectedEntity.purpose && <p>{selectedEntity.purpose}</p>}
            {selectedEntity.resourceId && (
              <p className="v3-evidence-id">
                <span>Resource ID:</span> <code>{selectedEntity.resourceId}</code>
              </p>
            )}
            <p className="v3-evidence-impact">
              Impact: <strong>{selectedEntity.impact}</strong> · State: <strong>{selectedEntity.proposalState ?? "proposed"}</strong>
            </p>
            {selectedEntity.signals && selectedEntity.signals.length > 0 ? (
              <ul className="v3-evidence-signals">
                {selectedEntity.signals.map(sig => {
                  const sp = PROVENANCE_INFO[sig.provenance ?? "inferred"] ?? PROVENANCE_INFO.inferred;
                  return (
                    <li key={`${sig.kind}-${sig.name}`}>
                      <strong>{sig.name}</strong> ({sig.status})
                      {sig.value !== undefined && sig.value !== null ? ` · Observed ${sig.value}` : ""}
                      {sig.threshold !== undefined ? ` · Threshold ${sig.operator ?? ">"} ${sig.threshold}` : ""}
                      {" · "}
                      <span className={`v3-prov-chip v3-prov-chip--${sp.tone}`}>{sp.label}</span>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p className="v3-muted">No verified platform signals are attached to this node yet.</p>
            )}
          </aside>
        )}
      </div>
    </section>
  );
}
