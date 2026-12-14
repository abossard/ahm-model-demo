import { useEffect, useRef, useState } from "react";
import type { DryRunAnswer, LiveAzureResource } from "../../questionGraph/types";
import type {
  ExecutionStep,
  PressingGap,
  Preview,
  QuestionTargetBinding,
  SuggestedOutcome,
  SuggestedWorkload,
  V3Composition,
  V3Lens,
} from "../types";
import { GapControl } from "./GapControl";
import { TopologyCanvas } from "./TopologyCanvas";
import { WorkloadOutcomeBar } from "./WorkloadOutcomeBar";
import {
  clampSplitFraction,
  lensToFraction,
  sameAnswerResponse,
  type DraftEntry,
} from "./model";

export interface CompositionWorkspaceProps {
  composition: V3Composition;
  lens: V3Lens;
  preview: Preview;
  blurPx: number;
  updating: boolean;
  busy: boolean;
  executionSteps: readonly ExecutionStep[];
  visibleGaps: readonly PressingGap[];
  questionTargets: Readonly<Record<string, QuestionTargetBinding>> | undefined;
  workloads: readonly SuggestedWorkload[];
  outcomes: readonly SuggestedOutcome[];
  selectedWorkloads: readonly string[];
  selectedOutcomes: readonly string[];
  savedWorkloads: readonly string[];
  savedOutcomes: readonly string[];
  drafts: Readonly<Record<string, DraftEntry>>;
  answers: Readonly<Record<string, DryRunAnswer>>;
  resources: readonly LiveAzureResource[];
  selectedNodeId: string | null;
  focusedGapId: string | null;
  dirtyCount: number;
  canUpdate: boolean;
  onSelectNode: (nodeId: string | null) => void;
  onFocusGap: (questionId: string | null) => void;
  onDraftChange: (questionId: string, entry: DraftEntry | null) => void;
  onDefer: (questionId: string) => void;
  onToggleWorkload: (id: string) => void;
  onToggleOutcome: (id: string) => void;
  onShuffle: () => void;
  onUpdate: () => void;
  onDiscardAll: () => void;
  onLensChange: (lens: V3Lens) => void;
}

export function CompositionWorkspace(props: CompositionWorkspaceProps) {
  const {
    composition,
    lens,
    preview,
    blurPx,
    updating,
    busy,
    executionSteps,
    visibleGaps,
    questionTargets,
    workloads,
    outcomes,
    selectedWorkloads,
    selectedOutcomes,
    savedWorkloads,
    savedOutcomes,
    drafts,
    answers,
    resources,
    selectedNodeId,
    focusedGapId,
    dirtyCount,
    canUpdate,
    onSelectNode,
    onFocusGap,
    onDraftChange,
    onDefer,
    onToggleWorkload,
    onToggleOutcome,
    onShuffle,
    onUpdate,
    onDiscardAll,
    onLensChange,
  } = props;

  // r4-1 state: open popover & collapsible workloads bar
  const [openPopoverId, setOpenPopoverId] = useState<string | null>(null);
  const [showWorkloadsDrawer, setShowWorkloadsDrawer] = useState(false);

  // r4-2 state: hovered filmstrip slot for SVG tether
  const [hoveredSlot, setHoveredSlot] = useState<number | null>(null);

  // r4-3 state: spotlight overview toggle
  const [spotlightOverview, setSpotlightOverview] = useState(false);

  // r4-4 state: resizable horizontal split fraction & dragging state
  const [splitFraction, setSplitFraction] = useState<number>(() => lensToFraction(lens));
  const [dragging, setDragging] = useState(false);
  const [tempReveal, setTempReveal] = useState(false);
  const splitRef = useRef<HTMLDivElement>(null);

  // r4-6 state: expanded mode showing all active cards
  const [ribbonExpanded, setRibbonExpanded] = useState(false);

  useEffect(() => {
    setSplitFraction(lensToFraction(lens));
    if (lens !== "graph75") setTempReveal(false);
  }, [lens]);

  // Keep focusedGapId valid when visibleGaps changes (or when a decision is reopened).
  const activeGap =
    visibleGaps.find(item => item.questionId === focusedGapId) ??
    visibleGaps[0] ??
    null;

  // Auto-open popover in r4-1 or reveal drawer in r4-4 when a decision is reopened from the right log.
  useEffect(() => {
    const reopened = visibleGaps.find(gap => gap.reopened);
    if (!reopened) return;
    if (composition === "r4-1") setOpenPopoverId(reopened.questionId);
    if (composition === "r4-4" && lens === "graph75") setTempReveal(true);
    if (composition === "r4-6") setRibbonExpanded(false);
  }, [visibleGaps, composition, lens]);

  // Global Escape handler for popovers (r4-1), temporary reveal (r4-4), and expand-all (r4-6).
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      if (openPopoverId) setOpenPopoverId(null);
      if (tempReveal) setTempReveal(false);
      if (ribbonExpanded) setRibbonExpanded(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [openPopoverId, tempReveal, ribbonExpanded]);

  const entityLabel = (gap: PressingGap): string => {
    const targetId = questionTargets?.[gap.questionId]?.targetNodeId ?? gap.targetNodeId;
    if (!targetId) return "Workload";
    return preview.entities.find(entity => entity.name === targetId)?.displayName ?? "Workload";
  };

  const isGapDirty = (gap: PressingGap): boolean =>
    drafts[gap.questionId] !== undefined && !sameAnswerResponse(drafts[gap.questionId]?.response, answers[gap.decisionKey]);

  const batchControls = (
    <div className="v3-batch-actions">
      <button
        type="button"
        className="v3-btn v3-btn--dice"
        disabled={busy}
        title="Rotate open pressing gaps"
        aria-label="Shuffle pressing gaps"
        onClick={onShuffle}
      >
        🎲
      </button>
      {dirtyCount > 0 && (
        <button type="button" className="v3-btn" disabled={busy} onClick={onDiscardAll}>
          Discard ({dirtyCount})
        </button>
      )}
      <button
        type="button"
        className="v3-btn v3-btn--update"
        disabled={!canUpdate}
        onClick={onUpdate}
      >
        {dirtyCount > 0 ? `Update (${dirtyCount})` : "Update"}
      </button>
    </div>
  );

  // ── 1. r4-1: Contextual Anchored Popovers + 56px Dock ──
  if (composition === "r4-1") {
    return (
      <div className="v3-comp v3-comp--r4-1">
        {showWorkloadsDrawer && (
          <div className="v3-wo-drawer">
            <WorkloadOutcomeBar
              workloads={workloads}
              outcomes={outcomes}
              selectedWorkloads={selectedWorkloads}
              selectedOutcomes={selectedOutcomes}
              savedWorkloads={savedWorkloads}
              savedOutcomes={savedOutcomes}
              busy={busy}
              onToggleWorkload={onToggleWorkload}
              onToggleOutcome={onToggleOutcome}
            />
          </div>
        )}

        <TopologyCanvas
          preview={preview}
          composition="r4-1"
          blurPx={blurPx}
          updating={updating}
          executionSteps={executionSteps}
          visibleGaps={visibleGaps}
          questionTargets={questionTargets}
          drafts={drafts}
          answers={answers}
          resources={resources}
          selectedNodeId={selectedNodeId}
          focusedGapId={openPopoverId ?? focusedGapId}
          openPopoverGapId={openPopoverId}
          busy={busy}
          toolbarExtra={
            <button
              type="button"
              className="v3-btn v3-btn--xs"
              aria-expanded={showWorkloadsDrawer}
              onClick={() => setShowWorkloadsDrawer(current => !current)}
            >
              Workloads &amp; Outcomes ({selectedWorkloads.length + selectedOutcomes.length})
            </button>
          }
          onSelectNode={onSelectNode}
          onSelectGap={qid => onFocusGap(qid)}
          onTogglePopover={setOpenPopoverId}
          onDraftChange={onDraftChange}
          onDefer={onDefer}
        />

        <footer className="v3-dock-56" data-dirty={dirtyCount > 0 || undefined} aria-label="Gap dock">
          <div className="v3-dock-pills">
            {visibleGaps.slice(0, 3).map((gap, index) => {
              const dirty = isGapDirty(gap);
              const open = openPopoverId === gap.questionId;
              return (
                <button
                  key={gap.questionId}
                  type="button"
                  className="v3-dock-pill"
                  aria-pressed={open}
                  data-dirty={dirty || undefined}
                  data-reopened={gap.reopened || undefined}
                  onClick={() => {
                    onFocusGap(gap.questionId);
                    setOpenPopoverId(open ? null : gap.questionId);
                  }}
                >
                  <span className="v3-slot-badge">{dirty ? "●" : gap.reopened ? "✎" : index + 1}</span>
                  <span>{gap.title}</span>
                </button>
              );
            })}
            {visibleGaps.length === 0 && <span className="v3-muted">No open gaps.</span>}
          </div>
          <div className="v3-dock-right">
            <span className="v3-unsaved-summary" data-dirty={dirtyCount > 0 || undefined}>
              {dirtyCount > 0 ? `● ${dirtyCount} unsaved` : "Saved"}
            </span>
            {batchControls}
          </div>
        </footer>
      </div>
    );
  }

  // ── 2. r4-2: Horizontal 3-Slot Filmstrip Tray + Visual Tethers ──
  if (composition === "r4-2") {
    const slots = [0, 1, 2].map(idx => visibleGaps[idx] ?? null);
    return (
      <div className="v3-comp v3-comp--r4-2">
        <TopologyCanvas
          preview={preview}
          composition="r4-2"
          blurPx={blurPx}
          updating={updating}
          executionSteps={executionSteps}
          visibleGaps={visibleGaps}
          questionTargets={questionTargets}
          drafts={drafts}
          answers={answers}
          resources={resources}
          selectedNodeId={selectedNodeId}
          focusedGapId={activeGap?.questionId ?? null}
          hoveredSlotIndex={hoveredSlot}
          busy={busy}
          toolbarExtra={
            <button
              type="button"
              className="v3-btn v3-btn--xs"
              aria-expanded={showWorkloadsDrawer}
              onClick={() => setShowWorkloadsDrawer(current => !current)}
            >
              Scope chips ({selectedWorkloads.length + selectedOutcomes.length})
            </button>
          }
          onSelectNode={onSelectNode}
          onSelectGap={qid => onFocusGap(qid)}
        />

        {showWorkloadsDrawer && (
          <div className="v3-wo-drawer">
            <WorkloadOutcomeBar
              workloads={workloads}
              outcomes={outcomes}
              selectedWorkloads={selectedWorkloads}
              selectedOutcomes={selectedOutcomes}
              savedWorkloads={savedWorkloads}
              savedOutcomes={savedOutcomes}
              busy={busy}
              compact
              onToggleWorkload={onToggleWorkload}
              onToggleOutcome={onToggleOutcome}
            />
          </div>
        )}

        <section className="v3-filmstrip-tray" aria-label="Three-slot pressing gap filmstrip">
          <div className="v3-filmstrip-grid">
            {slots.map((gap, index) => (
              <div
                key={gap ? gap.questionId : `empty-${index}`}
                className="v3-filmstrip-slot"
                data-hovered={hoveredSlot === index || undefined}
                onMouseEnter={() => {
                  setHoveredSlot(index);
                  if (gap) onFocusGap(gap.questionId);
                }}
                onMouseLeave={() => setHoveredSlot(null)}
              >
                {gap ? (
                  <GapControl
                    gap={gap}
                    recorded={answers[gap.decisionKey]}
                    draft={drafts[gap.questionId]}
                    resources={resources}
                    density="card"
                    busy={busy}
                    slotIndex={index}
                    targetLabel={entityLabel(gap)}
                    onDraftChange={onDraftChange}
                    onDefer={onDefer}
                    onFocusNode={() => onFocusGap(gap.questionId)}
                  />
                ) : (
                  <div className="v3-filmstrip-empty">No open gap in slot {index + 1}.</div>
                )}
              </div>
            ))}
          </div>
        </section>

        <footer className="v3-batch-bar" data-dirty={dirtyCount > 0 || undefined}>
          <span className="v3-unsaved-summary" data-dirty={dirtyCount > 0 || undefined}>
            {dirtyCount > 0 ? `${dirtyCount} unrecorded change(s) ready for batch Update.` : "Hover a slot to trace its tether to the graph."}
          </span>
          {batchControls}
        </footer>
      </div>
    );
  }

  // ── 3. r4-3: Spotlight Path Lens + Fixed 176px Bottom Inspector Strip ──
  if (composition === "r4-3") {
    const activeIndex = activeGap ? visibleGaps.findIndex(item => item.questionId === activeGap.questionId) : -1;
    const stepGap = (delta: number) => {
      if (!visibleGaps.length) return;
      const next = (Math.max(0, activeIndex) + delta + visibleGaps.length) % visibleGaps.length;
      onFocusGap(visibleGaps[next]!.questionId);
    };
    return (
      <div className="v3-comp v3-comp--r4-3">
        <TopologyCanvas
          preview={preview}
          composition="r4-3"
          blurPx={blurPx}
          updating={updating}
          executionSteps={executionSteps}
          visibleGaps={visibleGaps}
          questionTargets={questionTargets}
          drafts={drafts}
          answers={answers}
          resources={resources}
          selectedNodeId={selectedNodeId}
          focusedGapId={activeGap?.questionId ?? null}
          spotlightOverview={spotlightOverview}
          busy={busy}
          toolbarExtra={
            <>
              <button
                type="button"
                className="v3-btn v3-btn--xs"
                aria-pressed={spotlightOverview}
                onClick={() => setSpotlightOverview(current => !current)}
              >
                {spotlightOverview ? "Spotlight lens" : "Overview"}
              </button>
              <button
                type="button"
                className="v3-btn v3-btn--xs"
                aria-expanded={showWorkloadsDrawer}
                onClick={() => setShowWorkloadsDrawer(current => !current)}
              >
                Workloads ({selectedWorkloads.length + selectedOutcomes.length})
              </button>
            </>
          }
          onSelectNode={onSelectNode}
          onSelectGap={qid => onFocusGap(qid)}
        />

        {showWorkloadsDrawer && (
          <div className="v3-wo-drawer">
            <WorkloadOutcomeBar
              workloads={workloads}
              outcomes={outcomes}
              selectedWorkloads={selectedWorkloads}
              selectedOutcomes={selectedOutcomes}
              savedWorkloads={savedWorkloads}
              savedOutcomes={savedOutcomes}
              busy={busy}
              compact
              onToggleWorkload={onToggleWorkload}
              onToggleOutcome={onToggleOutcome}
            />
          </div>
        )}

        <div className="v3-gap-rim" role="tablist" aria-label="Spotlight pressing gaps">
          {visibleGaps.slice(0, 3).map((gap, index) => {
            const active = activeGap?.questionId === gap.questionId;
            const dirty = isGapDirty(gap);
            return (
              <button
                key={gap.questionId}
                type="button"
                role="tab"
                className="v3-rim-pill"
                aria-selected={active}
                data-dirty={dirty || undefined}
                data-reopened={gap.reopened || undefined}
                onClick={() => onFocusGap(gap.questionId)}
              >
                <span className="v3-slot-badge">{index + 1}</span>
                <span className="v3-rim-label">{gap.title}</span>
                {dirty && <span className="v3-dirty-dot">●</span>}
                {gap.reopened && !dirty && <span className="v3-edit-tag">EDIT</span>}
              </button>
            );
          })}
        </div>

        <section
          className="v3-inspector-strip"
          data-dirty={Boolean(activeGap && isGapDirty(activeGap)) || dirtyCount > 0 || undefined}
          data-reopened={activeGap?.reopened || undefined}
          aria-label="Fixed bottom gap inspector"
        >
          <div className="v3-inspector-body">
            {activeGap ? (
              <GapControl
                gap={activeGap}
                recorded={answers[activeGap.decisionKey]}
                draft={drafts[activeGap.questionId]}
                resources={resources}
                density="strip"
                busy={busy}
                slotIndex={Math.max(0, activeIndex)}
                targetLabel={entityLabel(activeGap)}
                onDraftChange={onDraftChange}
                onDefer={onDefer}
              />
            ) : (
              <p className="v3-muted">No open gaps remain. You can build the model now.</p>
            )}
          </div>
          <footer className="v3-inspector-foot">
            <div className="v3-inspector-nav">
              <button type="button" className="v3-btn v3-btn--xs" disabled={visibleGaps.length < 2} onClick={() => stepGap(-1)}>
                Prev
              </button>
              <button type="button" className="v3-btn v3-btn--xs" disabled={visibleGaps.length < 2} onClick={() => stepGap(1)}>
                Next
              </button>
            </div>
            {batchControls}
          </footer>
        </section>
      </div>
    );
  }

  // ── 4. r4-4: Resizable Horizontal Split + 3 Snap Lenses (75% / 50% / 70%) ──
  if (composition === "r4-4") {
    const compactDrawer = lens === "graph75" && !tempReveal && !dragging;
    const effectiveFraction = tempReveal ? 0.42 : splitFraction;
    const compactGraph = effectiveFraction <= 0.34;
    const graphPercent = Math.round(effectiveFraction * 100);

    const startPointerDrag = (event: React.PointerEvent<HTMLDivElement>) => {
      if ((event.target as HTMLElement).closest("button")) return;
      const container = splitRef.current;
      if (!container) return;
      event.currentTarget.setPointerCapture(event.pointerId);
      setDragging(true);
      setTempReveal(false);

      const move = (e: PointerEvent) => {
        const rect = container.getBoundingClientRect();
        if (rect.height < 80) return;
        const frac = clampSplitFraction((e.clientY - rect.top) / rect.height);
        setSplitFraction(frac);
      };
      const end = () => {
        setDragging(false);
        window.removeEventListener("pointermove", move);
        window.removeEventListener("pointerup", end);
      };
      window.addEventListener("pointermove", move);
      window.addEventListener("pointerup", end);
    };

    const onDividerKey = (event: React.KeyboardEvent<HTMLDivElement>) => {
      const step = event.shiftKey ? 0.10 : 0.04;
      if (event.key === "ArrowUp" || event.key === "ArrowLeft") {
        event.preventDefault();
        setTempReveal(false);
        setSplitFraction(prev => clampSplitFraction(prev - step));
      } else if (event.key === "ArrowDown" || event.key === "ArrowRight") {
        event.preventDefault();
        setTempReveal(false);
        setSplitFraction(prev => clampSplitFraction(prev + step));
      } else if (event.key === "Home") {
        event.preventDefault();
        setTempReveal(false);
        onLensChange("graph75");
      } else if (event.key === "End") {
        event.preventDefault();
        setTempReveal(false);
        onLensChange("inputs70");
      }
    };

    return (
      <div
        ref={splitRef}
        className="v3-comp v3-comp--r4-4"
        data-dragging={dragging || undefined}
        style={{
          gridTemplateRows: compactDrawer
            ? "minmax(220px, 1fr) 36px 52px"
            : `minmax(160px, ${graphPercent}fr) 36px minmax(140px, ${100 - graphPercent}fr)`,
        }}
      >
        <TopologyCanvas
          preview={preview}
          composition="r4-4"
          orientation={compactGraph ? "compact" : "wide"}
          blurPx={blurPx}
          updating={updating}
          executionSteps={executionSteps}
          visibleGaps={visibleGaps}
          questionTargets={questionTargets}
          drafts={drafts}
          answers={answers}
          resources={resources}
          selectedNodeId={selectedNodeId}
          focusedGapId={activeGap?.questionId ?? null}
          busy={busy}
          onSelectNode={onSelectNode}
          onSelectGap={qid => {
            onFocusGap(qid);
            if (compactDrawer) setTempReveal(true);
          }}
        />

        <div
          className="v3-split-divider"
          role="separator"
          aria-orientation="horizontal"
          aria-label="Resize graph and input panels"
          aria-valuenow={graphPercent}
          aria-valuemin={22}
          aria-valuemax={82}
          tabIndex={0}
          onPointerDown={startPointerDrag}
          onKeyDown={onDividerKey}
        >
          <span className="v3-split-grip" aria-hidden="true">≡</span>
          <div className="v3-lens-group" role="group" aria-label="Split snap lenses">
            {(
              [
                ["graph75", "Graph 75%"],
                ["balanced", "Balanced 50%"],
                ["inputs70", "Inputs 70%"],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                className="v3-btn v3-btn--xs"
                aria-pressed={lens === id && !tempReveal}
                onClick={() => {
                  setTempReveal(false);
                  onLensChange(id);
                }}
              >
                {label}
              </button>
            ))}
          </div>
          <span className="v3-split-readout">{graphPercent}% graph</span>
        </div>

        {compactDrawer ? (
          <div className="v3-split-compact-bar" data-dirty={dirtyCount > 0 || undefined}>
            <div className="v3-dock-pills">
              {visibleGaps.slice(0, 3).map((gap, index) => (
                <button
                  key={gap.questionId}
                  type="button"
                  className="v3-dock-pill"
                  data-dirty={isGapDirty(gap) || undefined}
                  onClick={() => {
                    onFocusGap(gap.questionId);
                    setTempReveal(true);
                  }}
                >
                  <span className="v3-slot-badge">{index + 1}</span>
                  <span>{gap.title}</span>
                </button>
              ))}
            </div>
            {batchControls}
          </div>
        ) : (
          <section className="v3-split-drawer" aria-label="Inputs drawer">
            <div className="v3-split-drawer-scroll">
              <WorkloadOutcomeBar
                workloads={workloads}
                outcomes={outcomes}
                selectedWorkloads={selectedWorkloads}
                selectedOutcomes={selectedOutcomes}
                savedWorkloads={savedWorkloads}
                savedOutcomes={savedOutcomes}
                busy={busy}
                compact
                onToggleWorkload={onToggleWorkload}
                onToggleOutcome={onToggleOutcome}
              />
              <div className="v3-split-cards">
                {visibleGaps.slice(0, 3).map((gap, index) => (
                  <GapControl
                    key={gap.questionId}
                    gap={gap}
                    recorded={answers[gap.decisionKey]}
                    draft={drafts[gap.questionId]}
                    resources={resources}
                    density="card"
                    busy={busy}
                    slotIndex={index}
                    targetLabel={entityLabel(gap)}
                    onDraftChange={onDraftChange}
                    onDefer={onDefer}
                    onFocusNode={() => onFocusGap(gap.questionId)}
                  />
                ))}
              </div>
            </div>
            <footer className="v3-batch-bar" data-dirty={dirtyCount > 0 || undefined}>
              <span className="v3-unsaved-summary" data-dirty={dirtyCount > 0 || undefined}>
                {dirtyCount > 0 ? `${dirtyCount} unsaved edit(s)` : "Drag divider or choose a snap lens."}
              </span>
              {batchControls}
            </footer>
          </section>
        )}
      </div>
    );
  }

  // ── 5. r4-5: Inline Node-Attached Micro-Controls + Slim Workload Context Bar ──
  if (composition === "r4-5") {
    return (
      <div className="v3-comp v3-comp--r4-5">
        <TopologyCanvas
          preview={preview}
          composition="r4-5"
          blurPx={blurPx}
          updating={updating}
          executionSteps={executionSteps}
          visibleGaps={visibleGaps}
          questionTargets={questionTargets}
          drafts={drafts}
          answers={answers}
          resources={resources}
          selectedNodeId={selectedNodeId}
          focusedGapId={activeGap?.questionId ?? null}
          busy={busy}
          onSelectNode={onSelectNode}
          onSelectGap={qid => onFocusGap(qid)}
          onDraftChange={onDraftChange}
          onDefer={onDefer}
        />

        <footer className="v3-context-bar" data-dirty={dirtyCount > 0 || undefined} aria-label="Workload context bar">
          <div className="v3-context-label">
            <strong>Workload scope</strong>
            <small>Dynamic classes</small>
          </div>
          <div className="v3-context-chips">
            <WorkloadOutcomeBar
              workloads={workloads}
              outcomes={outcomes}
              selectedWorkloads={selectedWorkloads}
              selectedOutcomes={selectedOutcomes}
              savedWorkloads={savedWorkloads}
              savedOutcomes={savedOutcomes}
              busy={busy}
              compact
              onToggleWorkload={onToggleWorkload}
              onToggleOutcome={onToggleOutcome}
            />
          </div>
          {batchControls}
        </footer>
      </div>
    );
  }

  // ── 6. r4-6: Tabbed Gap Ribbon + Expand-All Toggle ──
  const ribbonGaps = visibleGaps.slice(0, 3);
  const currentRibbonGap = ribbonGaps.find(g => g.questionId === activeGap?.questionId) ?? ribbonGaps[0] ?? null;

  const onTabKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>, index: number) => {
    if (!ribbonGaps.length) return;
    if (event.key === "ArrowRight") {
      event.preventDefault();
      onFocusGap(ribbonGaps[(index + 1) % ribbonGaps.length]!.questionId);
    } else if (event.key === "ArrowLeft") {
      event.preventDefault();
      onFocusGap(ribbonGaps[(index - 1 + ribbonGaps.length) % ribbonGaps.length]!.questionId);
    } else if (event.key === "Home") {
      event.preventDefault();
      onFocusGap(ribbonGaps[0]!.questionId);
    } else if (event.key === "End") {
      event.preventDefault();
      onFocusGap(ribbonGaps[ribbonGaps.length - 1]!.questionId);
    }
  };

  return (
    <div className="v3-comp v3-comp--r4-6" data-expanded={ribbonExpanded || undefined}>
      <TopologyCanvas
        preview={preview}
        composition="r4-6"
        blurPx={blurPx}
        updating={updating}
        executionSteps={executionSteps}
        visibleGaps={ribbonGaps}
        questionTargets={questionTargets}
        drafts={drafts}
        answers={answers}
        resources={resources}
        selectedNodeId={selectedNodeId}
        focusedGapId={currentRibbonGap?.questionId ?? null}
        busy={busy}
        toolbarExtra={
          <button
            type="button"
            className="v3-btn v3-btn--xs"
            aria-expanded={showWorkloadsDrawer}
            onClick={() => setShowWorkloadsDrawer(current => !current)}
          >
            Workloads ({selectedWorkloads.length + selectedOutcomes.length})
          </button>
        }
        onSelectNode={onSelectNode}
        onSelectGap={qid => onFocusGap(qid)}
      />

      {showWorkloadsDrawer && (
        <div className="v3-wo-drawer">
          <WorkloadOutcomeBar
            workloads={workloads}
            outcomes={outcomes}
            selectedWorkloads={selectedWorkloads}
            selectedOutcomes={selectedOutcomes}
            savedWorkloads={savedWorkloads}
            savedOutcomes={savedOutcomes}
            busy={busy}
            compact
            onToggleWorkload={onToggleWorkload}
            onToggleOutcome={onToggleOutcome}
          />
        </div>
      )}

      <div className="v3-ribbon-bar">
        <div className="v3-ribbon-tabs" role="tablist" aria-label="Pressing gap ribbon">
          {ribbonGaps.map((gap, index) => {
            const active = currentRibbonGap?.questionId === gap.questionId;
            const dirty = isGapDirty(gap);
            return (
              <button
                key={gap.questionId}
                type="button"
                role="tab"
                className="v3-ribbon-tab"
                aria-selected={active}
                tabIndex={active ? 0 : -1}
                data-dirty={dirty || undefined}
                onKeyDown={event => onTabKeyDown(event, index)}
                onClick={() => onFocusGap(gap.questionId)}
              >
                <span className="v3-slot-badge">{index + 1}</span>
                <span>{gap.title}</span>
                {dirty && <span className="v3-dirty-dot">●</span>}
              </button>
            );
          })}
        </div>
        <button
          type="button"
          className="v3-btn v3-btn--xs"
          aria-pressed={ribbonExpanded}
          onClick={() => setRibbonExpanded(current => !current)}
        >
          {ribbonExpanded ? "Collapse tabs" : "Expand all"}
        </button>
      </div>

      <div className="v3-ribbon-panel" role="tabpanel">
        {ribbonExpanded ? (
          <div className="v3-ribbon-expanded-list">
            {ribbonGaps.map((gap, index) => (
              <GapControl
                key={gap.questionId}
                gap={gap}
                recorded={answers[gap.decisionKey]}
                draft={drafts[gap.questionId]}
                resources={resources}
                density="compact"
                busy={busy}
                slotIndex={index}
                targetLabel={entityLabel(gap)}
                onDraftChange={onDraftChange}
                onDefer={onDefer}
                onFocusNode={() => onFocusGap(gap.questionId)}
              />
            ))}
          </div>
        ) : currentRibbonGap ? (
          <GapControl
            gap={currentRibbonGap}
            recorded={answers[currentRibbonGap.decisionKey]}
            draft={drafts[currentRibbonGap.questionId]}
            resources={resources}
            density="card"
            busy={busy}
            slotIndex={ribbonGaps.findIndex(item => item.questionId === currentRibbonGap.questionId)}
            targetLabel={entityLabel(currentRibbonGap)}
            onDraftChange={onDraftChange}
            onDefer={onDefer}
          />
        ) : (
          <p className="v3-muted">No open gaps remain.</p>
        )}
      </div>

      <footer className="v3-batch-bar" data-dirty={dirtyCount > 0 || undefined}>
        <span className="v3-unsaved-summary" data-dirty={dirtyCount > 0 || undefined}>
          {dirtyCount > 0 ? `${dirtyCount} unsaved edit(s) waiting for Update.` : "Select a tab or click Expand all."}
        </span>
        {batchControls}
      </footer>
    </div>
  );
}
