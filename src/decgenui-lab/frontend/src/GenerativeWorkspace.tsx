import type { Spec } from "@json-render/core";
import { useUIStream } from "@json-render/react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { generationUrl, loadFixture, messageOf, readPreview, readReceipt, runAction, traceDetail } from "./api";
import type { ActionRequest } from "./api";
import { DebugPanel } from "./debug/DebugPanel";
import type { ModelDiff, ReviewedPlan } from "./domain";
import { Experiments } from "./Experiments";
import { foundationSpec, Foundations } from "./foundations";
import { HealthBuilder } from "./health/HealthBuilder";
import { applyPatch } from "./patches";
import { SpecCanvas } from "./registry";
import {
  beginUpdate,
  canUpdate,
  completeUpdate,
  confirm,
  failUpdate,
  getActiveEntry,
  getActiveReview,
  initializeSession,
  localEdit,
  restore,
  selectHistory,
} from "./session";
import type { SessionAnswersEdit, SessionState } from "./session";
import { useLab } from "./store";
import type { Tier } from "./store";

const tiers: { id: Tier; title: string }[] = [
  { id: "foundations", title: "Foundations" },
  { id: "compositions", title: "Compositions" },
  { id: "experiments", title: "Experiments" },
];

const examplePrompt = "Show the proposed changes to the health model for the orders workload.";

export function GenerativeWorkspace() {
  const lab = useLab();
  const { record } = lab;
  const [fixture, setFixture] = useState<ReviewedPlan | null>(null);
  const [fixtureError, setFixtureError] = useState<string | null>(null);
  const [fixtureAttempt, setFixtureAttempt] = useState(0);
  const [prompt, setPrompt] = useState(examplePrompt);
  const [experiment, setExperiment] = useState<{ spec: Spec | null; diff: ModelDiff | null }>({ spec: null, diff: null });
  const [session, setSession] = useState<SessionState>(() => initializeSession());
  const sessionRef = useRef(session);
  const interactionSequence = useRef(0);
  const [auxiliaryPending, setAuxiliaryPending] = useState<"confirm-revision" | "acknowledge" | null>(null);
  const auxiliaryPendingRef = useRef<"confirm-revision" | "acknowledge" | null>(null);
  const inspectedLines = useRef(0);
  const { spec, send, isStreaming, rawLines, error: generationError } = useUIStream({ api: generationUrl });

  const commitSession = useCallback((next: SessionState) => {
    sessionRef.current = next;
    setSession(next);
  }, []);

  const nextInteractionId = useCallback((prefix: string) => {
    interactionSequence.current += 1;
    return `${prefix}-${Date.now().toString(36)}-${interactionSequence.current.toString(36)}`;
  }, []);

  useEffect(() => {
    const abort = new AbortController();
    loadFixture(abort.signal).then(data => {
      if (abort.signal.aborted) return;
      setFixture(data);
      commitSession(initializeSession({
        resourceIds: [],
        answer: data.answer,
      }));
      useLab.setState({ error: null, notice: null });
    }).catch((error: unknown) => {
      if (abort.signal.aborted) return;
      const reason = messageOf(error);
      setFixtureError(reason);
      record({ protocol: "system", status: "rejected", title: "Reviewed fixture unavailable", raw: traceDetail(error) });
    });
    return () => abort.abort();
  }, [commitSession, fixtureAttempt, record]);

  useEffect(() => {
    for (const [index, raw] of rawLines.slice(inspectedLines.current).entries()) {
      record({ protocol: "patch", status: "accepted", title: `Live patch ${inspectedLines.current + index + 1}`, raw });
    }
    inspectedLines.current = rawLines.length;
  }, [rawLines, record]);

  useEffect(() => {
    if (generationError) {
      record({ protocol: "system", status: "rejected", title: "Generation interrupted", raw: generationError.message });
    }
  }, [generationError, record]);

  const overlay = useMemo(() => {
    const review = getActiveReview(session);
    if (!spec || isStreaming || !review || spec.elements["model-preview"]?.type !== "DataTable"
      || spec.elements["revision-action"]?.props.actionId !== "preview-revision") {
      return { spec };
    }
    try {
      return {
        spec: review.patches.reduce(
          (next, patch) => applyPatch(next, patch),
          spec,
        ),
      };
    } catch (error) {
      return { spec, problem: messageOf(error) };
    }
  }, [isStreaming, session, spec]);

  const history = useMemo(() => selectHistory(session), [session]);
  const activeEntry = getActiveEntry(session);
  const activeReview = getActiveReview(session);
  const confirmed = activeEntry?.status === "confirmed";
  const pending = session.pendingRequest !== null || auxiliaryPending !== null;

  useEffect(() => {
    if (overlay.problem) {
      record({ protocol: "patch", status: "rejected", title: "Revision patches not applied", raw: overlay.problem });
    }
  }, [overlay.problem, record]);

  const onSnapshot = useCallback((next: Spec | null, diff: ModelDiff | null) => {
    setExperiment({ spec: next, diff });
  }, []);

  function generate() {
    const instruction = prompt.trim();
    if (!instruction || isStreaming) return;
    inspectedLines.current = 0;
    record({ protocol: "patch", status: "sent", title: "Prompt → /api/generate-ui", raw: JSON.stringify({ prompt: instruction }) });
    void send(instruction);
  }

  function rejectAction(actionId: string, reason: string) {
    record({ protocol: "action", status: "rejected", title: actionId, raw: reason });
    useLab.setState({ error: reason, notice: null });
  }

  function setAuxiliaryAction(actionId: "confirm-revision" | "acknowledge" | null) {
    auxiliaryPendingRef.current = actionId;
    setAuxiliaryPending(actionId);
  }

  function editDraft(edit: SessionAnswersEdit) {
    const current = sessionRef.current;
    if (current.pendingRequest || auxiliaryPendingRef.current) return;
    const next = localEdit(current, edit);
    if (next === current) return;
    commitSession(next);
    useLab.setState({ error: null, notice: null });
  }

  function restoreEntry(entryId: string) {
    const current = sessionRef.current;
    if (current.pendingRequest || auxiliaryPendingRef.current) {
      useLab.setState({
        error: "Wait for the pending action before restoring an update.",
        notice: null,
      });
      return;
    }
    const next = restore(current, entryId);
    if (next === current) {
      useLab.setState({ error: "That update cannot be restored.", notice: null });
      return;
    }
    commitSession(next);
    useLab.setState({ error: null, notice: null });
  }

  async function onAction(actionId: string) {
    if (actionId === "preview-revision") {
      if (!fixture) {
        rejectAction(actionId, "Load the reviewed plan before updating it.");
        return;
      }
      const current = sessionRef.current;
      if (!canUpdate(current) || auxiliaryPendingRef.current) {
        rejectAction(actionId, "Wait for the pending action before starting another update.");
        return;
      }

      const requestId = nextInteractionId("request");
      const entryId = nextInteractionId("update");
      const started = beginUpdate(current, requestId, entryId, Date.now());
      if (!started.submission) {
        rejectAction(actionId, "The update could not be started.");
        return;
      }
      commitSession(started.state);

      const request: ActionRequest = Object.freeze({
        actionId,
        payload: Object.freeze({
          resourceIds: Object.freeze([...started.submission.answers.resourceIds]),
          answer: started.submission.answers.answer,
        }),
      });
      useLab.setState({ error: null, notice: null });
      record({
        protocol: "action",
        status: "sent",
        title: `${actionId} → /api/ui-action`,
        raw: JSON.stringify(request),
      });

      try {
        const rawReply = await runAction(request);
        const reply = readPreview(rawReply);
        const before = sessionRef.current;
        const completed = completeUpdate(before, requestId, reply, Date.now());
        if (completed !== before) {
          commitSession(completed);
          useLab.setState({ error: null, notice: null });
        }
        record({
          protocol: "action",
          status: "accepted",
          title: `${actionId} reply${completed === before ? " (stale reply ignored)" : ""}`,
          raw: JSON.stringify(rawReply),
        });
      } catch (error) {
        const before = sessionRef.current;
        const failed = failUpdate(before, requestId, error, Date.now());
        if (failed !== before) {
          commitSession(failed);
          useLab.setState({ error: messageOf(error), notice: null });
        }
        record({
          protocol: "action",
          status: "rejected",
          title: `${actionId} failed${failed === before ? " (stale reply ignored)" : ""}`,
          raw: traceDetail(error),
        });
      }
      return;
    }

    if (actionId !== "confirm-revision" && actionId !== "acknowledge") {
      rejectAction(actionId, "This action is not registered.");
      return;
    }

    if (sessionRef.current.pendingRequest || auxiliaryPendingRef.current) {
      rejectAction(actionId, "Wait for the pending action before starting another action.");
      return;
    }

    if (actionId === "confirm-revision") {
      const current = sessionRef.current;
      const active = getActiveEntry(current);
      if (!active || active.status !== "ready") {
        rejectAction(
          actionId,
          active?.status === "confirmed"
            ? "This revision is already confirmed."
            : "Restore or update a ready revision before confirming.",
        );
        return;
      }
      if (current.dirty) {
        rejectAction(actionId, "Update the draft before confirming this review.");
        return;
      }

      const captured = {
        entryId: active.id,
        revision: active.review.revision,
        draftRevision: current.draftRevision,
      };
      const request: ActionRequest = {
        actionId,
        payload: { revision: captured.revision },
      };
      setAuxiliaryAction(actionId);
      useLab.setState({ error: null, notice: null });
      record({
        protocol: "action",
        status: "sent",
        title: `${actionId} → /api/ui-action`,
        raw: JSON.stringify(request),
      });

      try {
        const rawReply = await runAction(request);
        const receipt = readReceipt(rawReply);
        if (receipt.actionId !== actionId || receipt.revision !== captured.revision) {
          throw new Error("The receipt does not match the requested action.");
        }

        const latest = sessionRef.current;
        const latestActive = getActiveEntry(latest);
        const isLive = latest.pendingRequest === null
          && !latest.dirty
          && latest.draftRevision === captured.draftRevision
          && latestActive?.id === captured.entryId
          && latestActive.status === "ready"
          && latestActive.review.revision === captured.revision;
        if (!isLive) {
          const reason = "The confirmation receipt is stale; the active review did not change.";
          useLab.setState({ error: reason, notice: null });
          record({
            protocol: "action",
            status: "rejected",
            title: `${actionId} reply (stale review)`,
            raw: JSON.stringify(rawReply),
          });
          return;
        }

        const confirmedSession = confirm(
          latest,
          { entryId: captured.entryId },
          captured.revision,
          { snapshotId: nextInteractionId("confirmation"), createdAt: Date.now() },
        );
        if (confirmedSession === latest) {
          throw new Error("The active review can no longer be confirmed.");
        }
        commitSession(confirmedSession);
        useLab.setState({ error: null, notice: null });
        record({
          protocol: "action",
          status: "accepted",
          title: `${actionId} reply`,
          raw: JSON.stringify(rawReply),
        });
      } catch (error) {
        const reason = messageOf(error);
        useLab.setState({ error: reason, notice: null });
        record({
          protocol: "action",
          status: "rejected",
          title: `${actionId} failed`,
          raw: traceDetail(error),
        });
      } finally {
        setAuxiliaryAction(null);
      }
      return;
    }

    const request: ActionRequest = { actionId, payload: {} };
    setAuxiliaryAction(actionId);
    useLab.setState({ error: null, notice: null });
    record({
      protocol: "action",
      status: "sent",
      title: `${actionId} → /api/ui-action`,
      raw: JSON.stringify(request),
    });
    try {
      const rawReply = await runAction(request);
      const receipt = readReceipt(rawReply);
      if (receipt.actionId !== actionId) {
        throw new Error("The receipt does not match the requested action.");
      }
      useLab.setState({ error: null, notice: ".NET accepted the sample action." });
      record({
        protocol: "action",
        status: "accepted",
        title: `${actionId} reply`,
        raw: JSON.stringify(rawReply),
      });
    } catch (error) {
      const reason = messageOf(error);
      useLab.setState({ error: reason });
      record({
        protocol: "action",
        status: "rejected",
        title: `${actionId} failed`,
        raw: traceDetail(error),
      });
    } finally {
      setAuxiliaryAction(null);
    }
  }

  const dispatch = (actionId: string) => { void onAction(actionId); };
  const snapshot = lab.tier === "foundations" ? foundationSpec : lab.tier === "experiments" ? experiment.spec : {
    spec: overlay.spec,
    review: {
      selectedIds: [...session.draft.resourceIds],
      answer: session.draft.answer,
      revision: activeReview?.revision ?? null,
      confirmed,
      model: (activeReview ? fixture?.after : fixture?.before) ?? null,
    },
  };
  const visibleDiff = lab.tier === "experiments"
    ? experiment.diff
    : lab.tier === "compositions"
      ? activeReview?.diff ?? null
      : null;

  return (
    <>
      <header className="lab-masthead">
        <div className="lab-shell masthead-inner">
          <div className="wordmark">decgenui-lab</div>
          <div className="masthead-status">Local demo. No changes to Azure.</div>
        </div>
      </header>
      <main className="lab-shell">
        <section className="lab-intro" aria-labelledby="page-title">
          <h1 id="page-title">Generative UI lab</h1>
          <p>Preview a health model. Examine the messages that change the user interface.</p>
        </section>
        <nav className="lab-tiers" aria-label="Lab sections">
          {tiers.map(tier => (
            <button key={tier.id} type="button" aria-current={lab.tier === tier.id ? "page" : undefined}
              className={lab.tier === tier.id ? "tier-active" : ""}
              onClick={() => {
                if (tier.id === "experiments" && lab.tier !== tier.id) setExperiment({ spec: null, diff: null });
                lab.setTier(tier.id);
              }}>
              {tier.title}
            </button>
          ))}
        </nav>
        <div className="workbench">
          <div className="workspace">
            <section className="lab-panel prompt-panel" aria-label="Generation controls">
              <form onSubmit={event => { event.preventDefault(); generate(); }}>
                <label htmlFor="generate-prompt">Generation prompt</label>
                <div className="prompt-input">
                  <input id="generate-prompt" value={prompt} maxLength={4_000}
                    onChange={event => setPrompt(event.target.value)} placeholder="Enter a UI prompt" />
                  <button type="submit" className="button" disabled={isStreaming || !prompt.trim()}>
                    {isStreaming ? "Receiving patches" : "Generate UI"}
                  </button>
                </div>
              </form>
              <small>Default provider: .NET mock.</small>
            </section>
            {lab.notice && <p className="lab-notice" role="status">{lab.notice}</p>}
            {lab.tier !== "compositions" && lab.error && <p className="lab-error" role="alert">{lab.error}</p>}
            {lab.tier === "foundations" && <Foundations onAction={pending ? undefined : dispatch} onTrace={lines => {
              lines.forEach((raw, index) => record({ protocol: "patch", status: "accepted", title: `Foundation patch ${index + 1}`, raw }));
            }} />}
            {lab.tier === "compositions" && (fixture ? (
              <div data-testid="health-builder">
                <HealthBuilder
                  fixture={fixture}
                  selectedIds={session.draft.resourceIds}
                  answer={session.draft.answer}
                  revision={activeReview}
                  history={history}
                  dirty={session.dirty}
                  confirmed={confirmed}
                  pending={pending}
                  error={lab.error}
                  onToggleResource={id => {
                    const selectedIds = new Set(sessionRef.current.draft.resourceIds);
                    if (selectedIds.has(id)) selectedIds.delete(id);
                    else selectedIds.add(id);
                    editDraft({
                      resourceIds: fixture.resources
                        .filter(resource => selectedIds.has(resource.id))
                        .map(resource => resource.id),
                    });
                  }}
                  onSelectAll={() => {
                    const selectedIds = sessionRef.current.draft.resourceIds;
                    editDraft({
                      resourceIds: selectedIds.length === fixture.resources.length
                        ? []
                        : fixture.resources.map(resource => resource.id),
                    });
                  }}
                  onAnswerChange={answer => editDraft({ answer })}
                  onPreview={() => dispatch("preview-revision")}
                  onConfirm={() => dispatch("confirm-revision")}
                  onRestore={restoreEntry}
                />
              </div>
            ) : (
              <section className="lab-panel fixture-wait" aria-label="Health model builder">
                {fixtureError ? (
                  <>
                    <p className="lab-error" role="alert">Cannot load the demo plan: {fixtureError}</p>
                    <button type="button" className="button button-secondary"
                      onClick={() => { setFixtureError(null); setFixtureAttempt(attempt => attempt + 1); }}>Load plan again</button>
                  </>
                ) : <p role="status">Loading the demo plan.</p>}
              </section>
            ))}
            {lab.tier === "experiments" && <Experiments fixture={fixture} onRecord={record} onSnapshot={onSnapshot} />}
            <section className="lab-panel canvas-panel" aria-labelledby="canvas-heading" data-testid="generated-canvas">
              <header className="panel-heading">
                <div>
                  <h2 id="canvas-heading">Generated UI</h2>
                  <p>JSON Patch stream</p>
                </div>
                <span className={`lab-chip ${isStreaming ? "chip-live" : ""}`} role="status">
                  {isStreaming ? "Streaming patches" : generationError ? "Stream interrupted" : spec?.root ? "Stream complete" : "Awaiting prompt"}
                </span>
              </header>
              {generationError && <p className="lab-error" role="alert">{generationError.message}</p>}
              {overlay.problem && <p className="lab-error" role="alert">{overlay.problem}</p>}
              {overlay.spec?.root
                ? <SpecCanvas spec={overlay.spec} loading={isStreaming} confirmed={confirmed}
                    onAction={isStreaming || pending ? undefined : dispatch} />
                : <p className="canvas-placeholder">{isStreaming
                  ? "Receiving patches. The UI appears when the stream sets the root."
                  : "Select Generate UI to see the result."}</p>}
            </section>
          </div>
          <aside className="inspector-shell" aria-label="Protocol inspector" data-testid="debug-inspector">
            <DebugPanel entries={lab.entries} snapshot={snapshot} diff={visibleDiff} onClear={lab.clear} />
          </aside>
        </div>
        <footer className="lab-footer">Demo data. The lab does not change Azure resources.</footer>
      </main>
    </>
  );
}
