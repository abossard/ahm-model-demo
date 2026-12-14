import { useEffect, useMemo, useRef, useState } from "react";
import type { PlanningSelection } from "../../questionGraph/types";
import { ResourcesStep } from "../ResourcesStep";
import {
  errorMessage,
  type BuilderState,
  type BuilderV2Tools,
  type Preview,
  type SteeringIntent,
  type V3ActivityEvent,
  type V3AnswerEdit,
  type V3Composition,
  type V3Lens,
} from "../types";
import { CompositionWorkspace } from "./Compositions";
import { ReviewDialog } from "./ReviewDialog";
import { RightRail, type QueuedSteering } from "./RightRail";
import {
  buildDirtyItems,
  COMPOSITIONS,
  computeBlurPx,
  sameIdSet,
  selectVisibleGaps,
  type DraftEntry,
} from "./model";
import "./builderV3.css";

interface ReviewSnapshot {
  preview: Preview;
  seq: number;
  ledgerCount: number;
}

export function BuilderV3({
  initial,
  tools,
  onBusyChange,
  onSessionChange,
}: {
  initial: BuilderState;
  tools: BuilderV2Tools;
  onBusyChange: (busy: boolean) => void;
  onSessionChange: (sessionId: string | null) => void;
}) {
  const [state, setState] = useState<BuilderState>(initial);
  const [stage, setStage] = useState<"resources" | "active" | "review">(
    !initial.sessionId || !initial.v3
      ? "resources"
      : initial.v3.stage === "review"
        ? "review"
        : initial.v3.stage === "resources"
          ? "resources"
          : "active",
  );
  const [composition, setComposition] = useState<V3Composition>(
    initial.v3?.composition ?? initial.initialComposition ?? "r4-1",
  );
  const [lens, setLens] = useState<V3Lens>(initial.v3?.lens ?? "balanced");
  const [workloads, setWorkloads] = useState<readonly string[]>(
    initial.planning?.scope.workloadClasses ?? [],
  );
  const [outcomes, setOutcomes] = useState<readonly string[]>(
    initial.planning?.scope.outcomeIds ?? [],
  );
  const [drafts, setDrafts] = useState<Record<string, DraftEntry>>({});
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [focusedGapId, setFocusedGapId] = useState<string | null>(
    initial.v3?.reopenedQuestionId ?? initial.v3?.pressingGaps?.[0]?.questionId ?? null,
  );
  const [editingDecisionId, setEditingDecisionId] = useState<string | null>(null);
  const [committedBatches, setCommittedBatches] = useState<number>(() =>
    initial.v3 && !initial.v3.baseline ? 1 : 0,
  );
  const [review, setReview] = useState<ReviewSnapshot | null>(null);
  const [operation, setOperation] = useState("");
  const [error, setError] = useState("");
  const [pollError, setPollError] = useState("");
  const [queuedSteer, setQueuedSteer] = useState<QueuedSteering | null>(null);
  const locked = useRef(false);

  const v3 = state.v3;
  const planning = state.planning;
  const updating = Boolean(state.updating);
  const creating = state.creation?.status === "creating" && state.creation.inProgress === true;
  const busy = Boolean(operation) || updating || creating;

  useEffect(() => onBusyChange(busy), [busy, onBusyChange]);
  useEffect(() => onSessionChange(state.sessionId), [state.sessionId, onSessionChange]);

  const savedWorkloads = planning?.scope.workloadClasses ?? [];
  const savedOutcomes = planning?.scope.outcomeIds ?? [];
  const suggestedWorkloads = v3?.suggestedWorkloads ?? [];
  const suggestedOutcomes = v3?.suggestedOutcomes ?? [];
  const pressingGaps = v3?.pressingGaps ?? [];
  const answers = planning?.answers ?? {};
  const resources = planning?.resources ?? [];
  const preview = v3?.preview;

  const visibleGaps = useMemo(
    () => selectVisibleGaps(pressingGaps, drafts, v3?.reopenedQuestionId, 3),
    [pressingGaps, drafts, v3?.reopenedQuestionId],
  );

  const dirtyItems = useMemo(
    () =>
      buildDirtyItems({
        drafts,
        draftWorkloads: workloads,
        draftOutcomes: outcomes,
        savedWorkloads,
        savedOutcomes,
        gaps: pressingGaps,
        workloads: suggestedWorkloads,
        outcomes: suggestedOutcomes,
        resources,
        ...(v3?.questionTargets ? { questionTargets: v3.questionTargets } : {}),
      }),
    [
      drafts,
      workloads,
      outcomes,
      savedWorkloads,
      savedOutcomes,
      pressingGaps,
      suggestedWorkloads,
      suggestedOutcomes,
      resources,
      v3?.questionTargets,
    ],
  );

  const invalidDraft = Object.values(drafts).some(item => item.response === null);
  const dirtyCount = dirtyItems.length;
  const canUpdate = !busy && !invalidDraft && (dirtyCount > 0 || Boolean(v3?.needsUpdate));
  const canBuild = !busy && dirtyCount === 0 && !v3?.needsUpdate && Boolean(state.sessionId && state.proposal && preview);
  const blurPx = computeBlurPx(state, committedBatches);

  const selectedEntity = useMemo(
    () => (selectedNodeId && preview ? preview.entities.find(item => item.name === selectedNodeId) ?? null : null),
    [selectedNodeId, preview],
  );

  const readinessScore = v3?.readiness?.score ?? (state.creation?.status === "created" ? 10 : updating ? 2 : 0);
  const readinessMax = v3?.readiness?.maxScore ?? 10;
  const executionSteps = v3?.executionSteps ?? [];
  const activeTask = state.updating ?? state.failedRevision ?? state.analysis;

  function applyState(next: BuilderState, options?: { resetDrafts?: boolean; bumpBatch?: boolean; syncLayout?: boolean }) {
    setState(next);
    setPollError("");
    setWorkloads(next.planning?.scope.workloadClasses ?? []);
    setOutcomes(next.planning?.scope.outcomeIds ?? []);
    if (options?.syncLayout && next.v3?.composition) setComposition(next.v3.composition);
    if (options?.syncLayout && next.v3?.lens) setLens(next.v3.lens);
    if (options?.resetDrafts) {
      setDrafts({});
      setEditingDecisionId(null);
    }
    if (options?.bumpBatch) {
      setCommittedBatches(count => count + 1);
    }
    if (next.v3?.reopenedQuestionId) {
      setFocusedGapId(next.v3.reopenedQuestionId);
    } else if (next.v3?.pressingGaps?.length && !focusedGapId) {
      setFocusedGapId(next.v3.pressingGaps[0]!.questionId);
    }
  }

  async function act(label: string, work: () => Promise<void>) {
    if (locked.current) return;
    locked.current = true;
    setOperation(label);
    setError("");
    try {
      await work();
    } catch (problem) {
      setError(errorMessage(problem));
    } finally {
      locked.current = false;
      setOperation("");
    }
  }

  // Poll while backend analysis or Azure creation is running.
  useEffect(() => {
    if ((!updating && !creating) || !state.sessionId || pollError) return;
    let active = true;
    const sid = state.sessionId;
    const timer = window.setTimeout(() => {
      tools
        .open(sid, "v3")
        .then(next => {
          if (!active) return;
          setState(next);
          if (!next.updating && next.v3 && !next.v3.baseline) {
            setCommittedBatches(prev => Math.max(prev, 1));
          }
          if (next.v3?.reopenedQuestionId) {
            setFocusedGapId(next.v3.reopenedQuestionId);
          }
        })
        .catch(problem => {
          if (active) setPollError(errorMessage(problem));
        });
    }, 1000);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [state, tools, updating, creating, pollError]);

  // Flush queued steering sent while analysis was active.
  useEffect(() => {
    if (updating || !queuedSteer || !state.sessionId || !tools.steer || locked.current) return;
    const pending = queuedSteer;
    setQueuedSteer(null);
    void act("Applying queued steering…", async () => {
      const next = await tools.steer!({
        sessionId: state.sessionId!,
        instruction: pending.instruction,
        intent: pending.intent,
        ...(pending.targetNodeIds.length ? { targetNodeIds: pending.targetNodeIds } : {}),
        ...(pending.targetResourceIds.length ? { targetResourceIds: pending.targetResourceIds } : {}),
        runAgent: true,
        requestId: `steer-${crypto.randomUUID().slice(0, 12)}`,
      });
      applyState(next, { bumpBatch: true });
    });
  }, [updating, queuedSteer, state.sessionId, tools]);

  // Load review snapshot automatically when reopening in review stage.
  useEffect(() => {
    if (
      stage !== "review" ||
      review ||
      !state.sessionId ||
      !state.proposal ||
      !planning ||
      v3?.needsUpdate ||
      state.creation?.status === "created"
    ) {
      return;
    }
    let active = true;
    const seq = state.proposal.seq;
    const ledgerCount = planning.ledgerCount;
    tools
      .previewV2(state.sessionId, seq, ledgerCount)
      .then(loaded => {
        if (active) setReview({ preview: loaded, seq, ledgerCount });
      })
      .catch(problem => {
        if (active) setError(errorMessage(problem));
      });
    return () => {
      active = false;
    };
  }, [stage, review, state, planning, v3?.needsUpdate, tools]);

  async function startSession(scope: Parameters<BuilderV2Tools["startV2"]>[0]) {
    await act("Building initial resource baseline…", async () => {
      const starter = tools.startV3 ?? ((s, sid) => tools.startV2(s, sid));
      let next = await starter(scope, state.sessionId, true);
      if (next.sessionId && composition !== (next.v3?.composition ?? "r4-1") && !next.updating) {
        try {
          next = await tools.navigateV2(next.sessionId, "active", undefined, { composition });
        } catch {
          // Keep local composition choice even if navigation defers during analysis.
        }
      }
      applyState(next, { resetDrafts: true });
      setStage("active");
      setReview(null);
      setSelectedNodeId(null);
    });
  }

  async function selectComposition(nextComp: V3Composition) {
    if (nextComp === composition) return;
    setComposition(nextComp);
    if (!state.sessionId || busy || stage === "resources" || state.creation) return;
    try {
      const saved = await tools.navigateV2(state.sessionId, stage, undefined, { composition: nextComp });
      setState(saved);
    } catch {
      // Composition switches remain non-destructive locally even if a poll is in flight.
    }
  }

  async function selectLens(nextLens: V3Lens) {
    setLens(nextLens);
    if (!state.sessionId || busy || stage !== "active" || state.creation) return;
    try {
      const saved = await tools.navigateV2(state.sessionId, "active", undefined, { lens: nextLens });
      setState(saved);
    } catch {
      // Preserve interactive lens locally.
    }
  }

  function handleDraftChange(questionId: string, entry: DraftEntry | null) {
    setDrafts(current => {
      if (entry === null) {
        const copy = { ...current };
        delete copy[questionId];
        return copy;
      }
      return { ...current, [questionId]: entry };
    });
  }

  function discardItem(item: (typeof dirtyItems)[number]) {
    if (item.kind === "gap") {
      handleDraftChange(item.id, null);
    } else if (item.kind === "workload") {
      setWorkloads(current =>
        savedWorkloads.includes(item.id)
          ? [...new Set([...current, item.id])]
          : current.filter(id => id !== item.id),
      );
    } else {
      setOutcomes(current =>
        savedOutcomes.includes(item.id)
          ? [...new Set([...current, item.id])]
          : current.filter(id => id !== item.id),
      );
    }
  }

  function discardAll() {
    setDrafts({});
    setWorkloads(savedWorkloads);
    setOutcomes(savedOutcomes);
    setEditingDecisionId(null);
  }

  async function commitUpdate() {
    if (!state.sessionId || !planning || !tools.steer || !canUpdate) return;
    const scopeChanged = !sameIdSet(workloads, savedWorkloads) || !sameIdSet(outcomes, savedOutcomes);
    const edits: V3AnswerEdit[] = Object.entries(drafts).flatMap(([questionId, entry]) =>
      entry.response ? [{ questionId, response: entry.response }] : [],
    );
    const selection: Partial<PlanningSelection> | undefined = scopeChanged
      ? {
          workloadIds: workloads,
          outcomeIds: outcomes,
          focusIds: outcomes,
          selectedResourceTypes: planning.scope.selectedTypes ?? [],
        }
      : undefined;

    await act("Updating model with your edits…", async () => {
      const next = await tools.steer!({
        sessionId: state.sessionId!,
        ...(selection ? { selection } : {}),
        ...(edits.length ? { edits } : {}),
        ...(editingDecisionId ? { editDecisionId: editingDecisionId } : {}),
        runAgent: true,
        requestId: `batch-${crypto.randomUUID().slice(0, 12)}`,
        expectedLedgerCount: planning.ledgerCount,
      });
      applyState(next, { resetDrafts: true, bumpBatch: true });
    });
  }

  async function shuffleGaps() {
    if (!state.sessionId || !tools.steer || busy) return;
    await act("Shuffling pressing gaps…", async () => {
      const next = await tools.steer!({
        sessionId: state.sessionId!,
        shuffle: true,
        runAgent: false,
      });
      applyState(next);
      const nextVisible = selectVisibleGaps(
        next.v3?.pressingGaps ?? [],
        drafts,
        next.v3?.reopenedQuestionId,
        3,
      );
      if (nextVisible[0]) setFocusedGapId(nextVisible[0].questionId);
    });
  }

  async function deferGap(questionId: string) {
    if (!state.sessionId || !tools.steer || busy) return;
    await act("Deferring decision…", async () => {
      handleDraftChange(questionId, null);
      const next = await tools.steer!({
        sessionId: state.sessionId!,
        edits: [{ questionId, response: { state: "deferred" } }],
        runAgent: false,
      });
      applyState(next);
    });
  }

  async function editDecision(event: V3ActivityEvent) {
    if (!state.sessionId || !tools.steer || busy || !event.questionId) return;
    await act("Reopening decision…", async () => {
      const next = await tools.steer!({
        sessionId: state.sessionId!,
        ...(event.decisionId ? { editDecisionId: event.decisionId } : {}),
        reopenQuestionId: event.questionId!,
        runAgent: false,
      });
      setEditingDecisionId(event.decisionId ?? null);
      setFocusedGapId(event.questionId!);
      applyState(next);
    });
  }

  function sendSteer(instruction: string, intent: SteeringIntent) {
    if (!state.sessionId || !tools.steer) return;
    const targetNodeIds = selectedEntity ? [selectedEntity.name] : [];
    const targetResourceIds = selectedEntity?.resourceId ? [selectedEntity.resourceId] : [];
    if (updating || locked.current) {
      setQueuedSteer({ instruction, intent, targetNodeIds, targetResourceIds });
      return;
    }
    void act("Steering model…", async () => {
      const next = await tools.steer!({
        sessionId: state.sessionId!,
        instruction,
        intent,
        ...(targetNodeIds.length ? { targetNodeIds } : {}),
        ...(targetResourceIds.length ? { targetResourceIds } : {}),
        runAgent: true,
        requestId: `steer-${crypto.randomUUID().slice(0, 12)}`,
      });
      applyState(next, { bumpBatch: true });
    });
  }

  async function openReview() {
    if (!canBuild || !state.sessionId || !state.proposal || !planning) return;
    const sid = state.sessionId;
    const seq = state.proposal.seq;
    const ledgerCount = planning.ledgerCount;
    await act("Preparing model review…", async () => {
      const saved = await tools.navigateV2(sid, "review", "active", { composition });
      setState(saved);
      setStage("review");
      const loaded = await tools.previewV2(sid, seq, ledgerCount);
      setReview({ preview: loaded, seq, ledgerCount });
    });
  }

  async function backFromReview() {
    if (!state.sessionId || busy) return;
    await act("Returning to workspace…", async () => {
      const saved = await tools.navigateV2(state.sessionId!, "active", undefined, { composition });
      setState(saved);
      setStage("active");
      setReview(null);
    });
  }

  async function applyModel() {
    if (!state.sessionId || !review || busy) return;
    await act("Creating health model in Azure…", async () => {
      const next = await tools.createV2(state.sessionId!, review.seq, review.ledgerCount);
      applyState(next);
    });
  }

  const toggleItem = (list: readonly string[], id: string) =>
    list.includes(id) ? list.filter(item => item !== id) : [...list, id];

  const statusTone = state.creation?.status === "created"
    ? "created"
    : dirtyCount > 0 || updating || v3?.needsUpdate
      ? "dirty"
      : "clean";

  const phaseText =
    stage === "resources"
      ? "Select Azure resources"
      : state.creation?.status === "created"
        ? "Model created"
        : updating
          ? "Analyzing workload"
          : stage === "review"
            ? "Review before Apply"
            : dirtyCount > 0
              ? `${dirtyCount} unsaved edit(s)`
              : v3?.baseline
                ? "Resource baseline ready"
                : "Outcome model ready";

  return (
    <main className="builder-v3" data-status={statusTone} data-composition={composition} data-stage={stage}>
      <header className="v3-topbar" data-status={statusTone}>
        <div className="v3-status-stripe" aria-hidden="true" />
        <div className="v3-top-progress">
          <div className="v3-phase-row">
            <strong>{phaseText}</strong>
            <span className="v3-score-text">
              Readiness {readinessScore}/{readinessMax}
            </span>
          </div>
          <div
            className="v3-meter"
            role="progressbar"
            aria-label="Model readiness"
            aria-valuemin={0}
            aria-valuemax={readinessMax}
            aria-valuenow={readinessScore}
          >
            {Array.from({ length: readinessMax }, (_, idx) => (
              <span
                key={idx}
                className="v3-meter-seg"
                data-state={
                  idx < readinessScore
                    ? "done"
                    : idx === readinessScore && (dirtyCount > 0 || updating)
                      ? "active"
                      : "empty"
                }
              />
            ))}
          </div>
        </div>

        <nav className="v3-comp-switcher" aria-label="Round 4 composition layout">
          {COMPOSITIONS.map(item => (
            <button
              key={item.id}
              type="button"
              className="v3-comp-btn"
              aria-pressed={composition === item.id}
              title={item.summary}
              onClick={() => void selectComposition(item.id)}
            >
              {item.shortLabel}
            </button>
          ))}
        </nav>

        <div className="v3-top-actions">
          {stage !== "resources" && !state.creation && (
            <button
              type="button"
              className="v3-btn v3-btn--xs"
              disabled={busy || dirtyCount > 0}
              onClick={() => setStage("resources")}
            >
              Resources
            </button>
          )}
          <button
            type="button"
            className="v3-btn v3-btn--build"
            disabled={!canBuild || stage === "review"}
            title={dirtyCount > 0 ? "Click Update or Discard unsaved edits before building." : "Open compact review before Apply"}
            onClick={() => void openReview()}
          >
            Build model
          </button>
        </div>
      </header>

      {error && (
        <div className="v3-banner v3-banner--error" role="alert">
          {error}
        </div>
      )}
      {pollError && (
        <div className="v3-banner v3-banner--error" role="alert">
          {pollError}{" "}
          <button type="button" className="v3-btn v3-btn--xs" onClick={() => setPollError("")}>
            Retry status
          </button>
        </div>
      )}
      {state.failedRevision && (
        <div className="v3-banner v3-banner--error" role="alert">
          Update failed: {state.failedRevision.error?.message} Click Update to retry.
        </div>
      )}

      {stage === "resources" ? (
        <section className="v3-resources-stage" aria-label="Select Azure resources for V3">
          <div className="v3-resources-card">
            <div className="v3-resources-intro">
              <h2>Start with Azure resources</h2>
              <p>
                Pick a resource group or individual resources. The builder compiles a live preview immediately and proposes workloads and outcomes on the fly.
              </p>
            </div>
            <ResourcesStep
              tools={tools}
              {...(state.analysis?.builder ? { initial: state.analysis.builder } : {})}
              busy={busy}
              actionLabel="Start model"
              namePlaceholder="e.g. workload"
              onAnalyze={scope => void startSession(scope)}
            />
            {state.sessionId && preview && (
              <div className="v3-resources-back">
                <button type="button" className="v3-btn" disabled={busy} onClick={() => setStage("active")}>
                  Return to active workspace
                </button>
              </div>
            )}
          </div>
        </section>
      ) : (
        <div className="v3-frame">
          <div className="v3-main">
            {/* AI UX Pattern #4: Reviewable Orange Diff Strip with per-item Discard */}
            {dirtyItems.length > 0 && stage === "active" && (
              <section className="v3-diff-bar" aria-label="Unsaved changes">
                <div className="v3-diff-head">
                  <strong>Pending edits ({dirtyItems.length})</strong>
                  <span>Review each change or click Update to apply this batch.</span>
                </div>
                <ul className="v3-diff-list">
                  {dirtyItems.map(item => (
                    <li key={`${item.kind}-${item.id}`} className="v3-diff-item">
                      <span>
                        <strong>{item.label}:</strong> {item.valueLabel}
                      </span>
                      <button
                        type="button"
                        className="v3-btn v3-btn--xs"
                        disabled={busy}
                        aria-label={`Discard ${item.label}`}
                        onClick={() => discardItem(item)}
                      >
                        Discard
                      </button>
                    </li>
                  ))}
                </ul>
              </section>
            )}

            {stage === "review" && preview ? (
              <ReviewDialog
                state={state}
                preview={review?.preview ?? preview}
                busy={busy}
                onBack={() => void backFromReview()}
                onApply={() => void applyModel()}
                onDownload={(name, contents) =>
                  void act(`Downloading ${name}…`, () => tools.download(name, contents))
                }
                onGrantMonitoring={() => {
                  if (state.sessionId && state.proposal) {
                    void act("Granting Monitoring Reader…", async () => {
                      const next = await tools.grantMonitoring(state.sessionId!, state.proposal!.seq);
                      applyState(next);
                    });
                  }
                }}
                onOpenModel={() => {
                  if (state.sessionId && state.proposal) {
                    void act("Opening model…", () => tools.showModel(state.sessionId!, state.proposal!.seq));
                  }
                }}
              />
            ) : preview ? (
              <CompositionWorkspace
                composition={composition}
                lens={lens}
                preview={preview}
                blurPx={blurPx}
                updating={updating}
                busy={busy}
                executionSteps={executionSteps}
                visibleGaps={visibleGaps}
                questionTargets={v3?.questionTargets}
                workloads={suggestedWorkloads}
                outcomes={suggestedOutcomes}
                selectedWorkloads={workloads}
                selectedOutcomes={outcomes}
                savedWorkloads={savedWorkloads}
                savedOutcomes={savedOutcomes}
                drafts={drafts}
                answers={answers}
                resources={resources}
                selectedNodeId={selectedNodeId}
                focusedGapId={focusedGapId}
                dirtyCount={dirtyCount}
                canUpdate={canUpdate}
                onSelectNode={setSelectedNodeId}
                onFocusGap={setFocusedGapId}
                onDraftChange={handleDraftChange}
                onDefer={qid => void deferGap(qid)}
                onToggleWorkload={id => setWorkloads(current => toggleItem(current, id))}
                onToggleOutcome={id => setOutcomes(current => toggleItem(current, id))}
                onShuffle={() => void shuffleGaps()}
                onUpdate={() => void commitUpdate()}
                onDiscardAll={discardAll}
                onLensChange={nextLens => void selectLens(nextLens)}
              />
            ) : (
              <p className="v3-muted">Waiting for model preview…</p>
            )}
          </div>

          <RightRail
            selectedEntity={selectedEntity}
            activityEvents={v3?.activityEvents ?? []}
            executionSteps={executionSteps}
            activeTask={activeTask}
            updating={updating}
            reopenedQuestionId={v3?.reopenedQuestionId ?? null}
            queuedSteer={queuedSteer}
            onClearNodeScope={() => setSelectedNodeId(null)}
            onSendSteer={sendSteer}
            onEditDecision={event => void editDecision(event)}
          />
        </div>
      )}

      {operation && (
        <div className="v3-status-toast" role="status">
          {operation}
        </div>
      )}
    </main>
  );
}
