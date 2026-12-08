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
  const { record, initFixture } = lab;
  const [fixture, setFixture] = useState<ReviewedPlan | null>(null);
  const [fixtureError, setFixtureError] = useState<string | null>(null);
  const [fixtureAttempt, setFixtureAttempt] = useState(0);
  const [prompt, setPrompt] = useState(examplePrompt);
  const [experiment, setExperiment] = useState<{ spec: Spec | null; diff: ModelDiff | null }>({ spec: null, diff: null });
  const inspectedLines = useRef(0);
  const { spec, send, isStreaming, rawLines, error: generationError } = useUIStream({ api: generationUrl });

  useEffect(() => {
    const abort = new AbortController();
    loadFixture(abort.signal).then(data => {
      if (abort.signal.aborted) return;
      setFixture(data);
      initFixture(data);
    }).catch((error: unknown) => {
      if (abort.signal.aborted) return;
      const reason = messageOf(error);
      setFixtureError(reason);
      record({ protocol: "system", status: "rejected", title: "Reviewed fixture unavailable", raw: traceDetail(error) });
    });
    return () => abort.abort();
  }, [fixtureAttempt, initFixture, record]);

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
    if (!spec || isStreaming || !lab.revision || spec.elements["model-preview"]?.type !== "DataTable"
      || spec.elements["revision-action"]?.props.actionId !== "preview-revision") {
      return { spec };
    }
    try {
      return { spec: lab.revision.patches.reduce(applyPatch, spec) };
    } catch (error) {
      return { spec, problem: messageOf(error) };
    }
  }, [isStreaming, lab.revision, spec]);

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

  async function onAction(actionId: string) {
    const state = useLab.getState();
    if (state.pending || (actionId === "confirm-revision" && state.confirmed)) return;
    let request: ActionRequest;
    if (actionId === "preview-revision") {
      request = { actionId, payload: { resourceIds: state.selectedIds, answer: state.answer } };
    } else if (actionId === "confirm-revision" && state.revision) {
      request = { actionId, payload: { revision: state.revision.revision } };
    } else if (actionId === "acknowledge") {
      request = { actionId, payload: {} };
    } else {
      const reason = actionId === "confirm-revision" ? "Preview a revision before confirming." : "This action is not registered.";
      record({ protocol: "action", status: "rejected", title: actionId, raw: reason });
      useLab.setState({ error: reason, notice: null });
      return;
    }

    useLab.setState({ pending: true, error: null, notice: null });
    record({ protocol: "action", status: "sent", title: `${actionId} → /api/ui-action`, raw: JSON.stringify(request) });
    const isCurrent = () => useLab.getState().scopeVersion === state.scopeVersion;
    try {
      const rawReply = await runAction(request);
      if (request.actionId === "preview-revision") {
        const reply = readPreview(rawReply);
        if (isCurrent()) useLab.setState({ revision: reply, confirmed: false });
      } else {
        const receipt = readReceipt(rawReply);
        if (receipt.actionId !== request.actionId
          || (request.actionId === "confirm-revision" && receipt.revision !== request.payload.revision)) {
          throw new Error("The receipt does not match the requested action.");
        }
        if (receipt.actionId === "acknowledge") useLab.setState({ notice: ".NET accepted the sample action." });
        else if (isCurrent()) useLab.setState({ confirmed: true });
      }
      record({
        protocol: "action",
        status: "accepted",
        title: `${actionId} reply${isCurrent() ? "" : " (previous scope)"}`,
        raw: JSON.stringify(rawReply),
      });
    } catch (error) {
      const reason = messageOf(error);
      if (isCurrent() || request.actionId === "acknowledge") useLab.setState({ error: reason });
      record({ protocol: "action", status: "rejected", title: `${actionId} failed`, raw: traceDetail(error) });
    } finally {
      useLab.setState({ pending: false });
    }
  }

  const dispatch = (actionId: string) => { void onAction(actionId); };
  const snapshot = lab.tier === "foundations" ? foundationSpec : lab.tier === "experiments" ? experiment.spec : {
    spec: overlay.spec,
    review: {
      selectedIds: lab.selectedIds,
      answer: lab.answer,
      revision: lab.revision?.revision ?? null,
      confirmed: lab.confirmed,
      model: (lab.revision ? fixture?.after : fixture?.before) ?? null,
    },
  };
  const visibleDiff = lab.tier === "experiments" ? experiment.diff : lab.tier === "compositions" ? lab.revision?.diff : null;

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
            {lab.tier === "foundations" && <Foundations onAction={dispatch} onTrace={lines => {
              lines.forEach((raw, index) => record({ protocol: "patch", status: "accepted", title: `Foundation patch ${index + 1}`, raw }));
            }} />}
            {lab.tier === "compositions" && (fixture ? (
              <div data-testid="health-builder">
                <HealthBuilder fixture={fixture} selectedIds={lab.selectedIds} answer={lab.answer}
                  revision={lab.revision} confirmed={lab.confirmed} pending={lab.pending} error={lab.error}
                  onToggleResource={id => lab.setScope(lab.selectedIds.includes(id)
                    ? lab.selectedIds.filter(item => item !== id) : [...lab.selectedIds, id], lab.answer)}
                  onSelectAll={() => lab.setScope(lab.selectedIds.length === fixture.resources.length
                    ? [] : fixture.resources.map(resource => resource.id), lab.answer)}
                  onAnswerChange={answer => lab.setScope(lab.selectedIds, answer)}
                  onPreview={() => dispatch("preview-revision")} onConfirm={() => dispatch("confirm-revision")} />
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
                ? <SpecCanvas spec={overlay.spec} loading={isStreaming} confirmed={lab.confirmed}
                    onAction={isStreaming || lab.pending ? undefined : dispatch} />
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
