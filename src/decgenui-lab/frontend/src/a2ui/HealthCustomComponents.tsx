import { Fragment, lazy, Suspense, useId, useMemo, useState } from "react";
import type { ReactNode } from "react";
import type { z } from "zod";
import { planGraphAction, planSelectAction } from "./actions";
import type { ActionEnvelope, DataBinding, DiffChange, HealthComponentName, HealthDiff, JsonValue, Milestone, PreviewModel, Readiness } from "./contracts";
import { healthDiffSchema, milestoneSchema, previewModelSchema, readinessSchema } from "./contracts";
import { nextTabIndex } from "./controls";
import { countDiff, entityNameOfChange } from "./healthGraph";
import type { DiffOp, LayoutMode } from "./healthGraph";
import {
  buildIntentUpdateAction,
  diffIntentPlanningDraft,
  effectiveHypothesisStatus,
  effectiveQuestionView,
  EMPTY_INTENT_DRAFT,
  isHypothesisDirty,
  pendingIntentChangeCount,
  setQuestionFreeform,
  toggleHypothesisDecision,
  toggleQuestionOption,
  toggleQuestionSkip,
} from "./intentDraft";
import type { IntentHypothesisItem, PlanningQuestionItem } from "./intentDraft";
import { useRuntime } from "./renderContext";
import type { NodeRenderer } from "./renderContext";
import { toText } from "./surfaceEngine";

/**
 * The health components. Each is a read-only view of server-owned data-model paths.
 * The views take plain props, so a renderer can change its insides without touching the catalog wiring.
 * The HealthModelPreview and the HealthGraphCanvas draw their graph with the React Flow canvas of ./healthGraph.
 */

// ---- shared ----

const OP_LABEL: Readonly<Record<DiffOp, string>> = { add: "Added", change: "Changed", remove: "Removed" };
const OP_GLYPH: Readonly<Record<DiffOp, string>> = { add: "+", change: "Δ", remove: "−" };

function useBound<T>(binding: DataBinding | undefined, schema: z.ZodType<T>, scope?: string): { data: T | null; path: string } {
  const runtime = useRuntime();
  const value = binding ? runtime.resolve(binding, scope) : undefined;
  const parsed = useMemo(() => (value === undefined ? null : schema.safeParse(value)), [schema, value]);
  return { data: parsed?.success ? parsed.data : null, path: binding?.["@path"] ?? "" };
}

function Unbound({ path, what }: { path: string; what: string }) {
  return <div className="a2b-unbound" role="note">No {what} at <code>{path || "(unbound)"}</code> yet.</div>;
}

export function IntentSummary({
  hypotheses = [],
  questions = [],
  stage,
  surfaceId,
  revisionKey,
  busy = false,
  onUpdate,
}: {
  hypotheses?: readonly IntentHypothesisItem[];
  questions?: readonly PlanningQuestionItem[];
  stage?: JsonValue;
  surfaceId?: string;
  revisionKey?: string;
  busy?: boolean;
  onUpdate?(message: ActionEnvelope): void;
}) {
  const [draft, setDraft] = useState(EMPTY_INTENT_DRAFT);
  const [seenRevisionKey, setSeenRevisionKey] = useState(revisionKey);
  if (seenRevisionKey !== revisionKey) {
    setSeenRevisionKey(revisionKey);
    setDraft(EMPTY_INTENT_DRAFT);
  }

  const diff = useMemo(
    () => diffIntentPlanningDraft(hypotheses, questions, draft),
    [hypotheses, questions, draft],
  );
  const pendingCount = pendingIntentChangeCount(diff);

  if (!hypotheses.length && !questions.length) return null;

  const interactive = Boolean(surfaceId && onUpdate);

  const sections = (
    <>
      {hypotheses.length ? (
        <section className="a2b-planning" aria-label="Candidate hypotheses" data-testid="a2ui-intent-hypotheses">
          <h3>Candidate hypotheses</h3>
          <ul className="a2b-hypotheses" role="list">
            {hypotheses.map(hypothesis => {
              const status = effectiveHypothesisStatus(hypothesis, draft);
              const dirty = isHypothesisDirty(hypothesis, draft);
              const accepted = status === "accepted" || status === "edited";
              const rejected = status === "rejected";
              if (!interactive) {
                return (
                  <li key={hypothesis.id} data-status={status}>
                    <span>{hypothesis.title}</span>
                    <span className="a2b-planning-status" data-status={status}>{status}</span>
                  </li>
                );
              }
              return (
                <li
                  key={hypothesis.id}
                  className="a2b-hypothesis-item"
                  data-status={status}
                  data-dirty={dirty || undefined}
                >
                  <button
                    type="button"
                    className="a2b-hypothesis-toggle"
                    aria-pressed={accepted}
                    title={hypothesis.rationale ?? hypothesis.title}
                    disabled={busy}
                    onClick={() => setDraft(current => toggleHypothesisDecision(current, hypothesis, "accepted"))}
                  >
                    <span>{hypothesis.title}</span>
                    <span className="a2b-planning-status" data-status={status}>{status}</span>
                  </button>
                  <button
                    type="button"
                    className="a2b-hypothesis-reject"
                    aria-pressed={rejected}
                    aria-label={`Reject hypothesis: ${hypothesis.title}`}
                    title={rejected ? "Undo reject" : "Reject hypothesis"}
                    disabled={busy}
                    onClick={() => setDraft(current => toggleHypothesisDecision(current, hypothesis, "rejected"))}
                  >
                    ×
                  </button>
                </li>
              );
            })}
          </ul>
        </section>
      ) : null}
      {questions.length ? (
        <section className="a2b-planning" aria-label="Question list" data-testid="a2ui-question-list">
          <h3>Question list</h3>
          <ol className="a2b-questions">
            {questions.map(question => {
              const view = effectiveQuestionView(question, draft);
              const showFreeform = question.allowFreeform || question.options.length === 0;
              return (
                <li key={question.id} className="a2b-question-item" data-status={view.status} data-dirty={view.dirty || undefined}>
                  <div className="a2b-question-head">
                    <span>{question.prompt}</span>
                    <span className="a2b-planning-status" data-status={view.status}>{view.status}</span>
                  </div>
                  {interactive && question.rationale ? (
                    <p className="a2b-question-rationale">{question.rationale}</p>
                  ) : null}
                  {interactive ? (
                    <div className="a2b-question-controls">
                      {question.options.length > 0 ? (
                        <div className="a2b-chips" role="group" aria-label={`Choices for: ${question.prompt}`}>
                          {question.options.map(option => {
                            const selected = view.selectedOptions.includes(option);
                            return (
                              <button
                                key={option}
                                type="button"
                                className="a2b-chip a2b-chip--toggle"
                                aria-pressed={selected}
                                disabled={busy}
                                onClick={() => setDraft(current => toggleQuestionOption(current, question, option))}
                              >
                                {option}
                              </button>
                            );
                          })}
                        </div>
                      ) : null}
                      <div className="a2b-question-input-row">
                        {showFreeform ? (
                          <input
                            type="text"
                            className="a2b-input a2b-question-freeform"
                            aria-label={`Answer for: ${question.prompt}`}
                            placeholder={question.options.length > 0 ? "Optional custom answer or note" : "Type your answer"}
                            value={view.freeformText}
                            disabled={busy}
                            onChange={event => {
                              const value = event.target.value;
                              setDraft(current => setQuestionFreeform(current, question, value));
                            }}
                          />
                        ) : null}
                        <button
                          type="button"
                          className="a2b-chip a2b-chip--skip"
                          aria-pressed={view.status === "skipped"}
                          disabled={busy}
                          onClick={() => setDraft(current => toggleQuestionSkip(current, question))}
                        >
                          Skip (assumption)
                        </button>
                      </div>
                    </div>
                  ) : null}
                </li>
              );
            })}
          </ol>
        </section>
      ) : null}
      {interactive ? (
        <div className="a2b-planning a2b-planning-actions" data-testid="a2ui-intent-actions">
          <span className="a2b-muted" role="status">
            {pendingCount === 0
              ? "Select hypotheses or answer questions, then press Update."
              : `${pendingCount} pending ${pendingCount === 1 ? "change" : "changes"}`}
          </span>
          <div className="a2b-planning-buttons">
            {pendingCount > 0 ? (
              <button
                type="button"
                className="button button-quiet"
                disabled={busy}
                onClick={() => setDraft(EMPTY_INTENT_DRAFT)}
              >
                Clear
              </button>
            ) : null}
            <button
              type="button"
              className="a2b-button a2b-button--primary"
              data-testid="a2ui-intent-update"
              disabled={busy || pendingCount === 0}
              onClick={() => {
                if (!surfaceId || !onUpdate) return;
                const action = buildIntentUpdateAction(surfaceId, diff);
                if (action) onUpdate(action);
              }}
            >
              Update
            </button>
          </div>
        </div>
      ) : null}
    </>
  );

  if ((stage === "analysis" || stage === "plan" || stage === "review")
    && !questions.some(({ status }) => status === "open")) {
    return (
      <details className="a2b-planning a2b-planning--collapsed">
        <summary>Intent &amp; questions · {questions.length} resolved</summary>
        {sections}
      </details>
    );
  }
  return sections;
}

const LazyMarkdownDocument = lazy(() => import("./MarkdownDocument"));

export function PlanDocuments({ plan, spec }: { plan?: string; spec?: string }) {
  const baseId = useId();
  const [selected, setSelected] = useState("plan");
  const [mode, setMode] = useState<"rendered" | "raw">("rendered");
  const documents = [
    { id: "plan", name: "Plan (plan.md)", text: plan },
    { id: "modelspec", name: "Spec (modelspec.md)", text: spec },
  ].filter((document): document is { id: string; name: string; text: string } => Boolean(document.text));
  if (!documents.length) return null;
  const current = Math.max(0, documents.findIndex(document => document.id === selected));

  return (
    <section className="a2b-planning a2b-plan-documents" aria-label="Plan documents">
      <div className="a2b-plan-bar">
        <div className="a2b-tablist" role="tablist" aria-label="Plan documents">
          {documents.map(({ id, name }, index) => (
            <button
              key={id}
              type="button"
              role="tab"
              id={`${baseId}-${id}-tab`}
              aria-selected={index === current}
              aria-controls={`${baseId}-${id}`}
              tabIndex={index === current ? 0 : -1}
              className="a2b-tab"
              onClick={() => setSelected(id)}
              onKeyDown={event => {
                const next = nextTabIndex(index, event.key, documents.length);
                if (next === null) return;
                event.preventDefault();
                setSelected(documents[next].id);
                (event.currentTarget.parentElement?.children[next] as HTMLButtonElement | undefined)?.focus();
              }}
            >
              {name}
            </button>
          ))}
        </div>
        <div className="a2b-segmented a2b-plan-mode" role="group" aria-label="Document view mode">
          {(["rendered", "raw"] as const).map(option => (
            <button
              key={option}
              type="button"
              aria-pressed={mode === option}
              onClick={() => setMode(option)}
            >
              {option === "rendered" ? "Rendered" : "Raw"}
            </button>
          ))}
        </div>
      </div>
      {documents.map(({ id, text }, index) => {
        const active = index === current;
        return (
          <div
            key={id}
            role="tabpanel"
            id={`${baseId}-${id}`}
            aria-labelledby={`${baseId}-${id}-tab`}
            data-testid={`a2ui-${id}-md`}
            tabIndex={active ? 0 : -1}
            hidden={!active}
          >
            {active ? (
              mode === "raw" ? (
                <pre className="a2b-plan-text">{text}</pre>
              ) : (
                <Suspense fallback={<pre className="a2b-plan-text">{text}</pre>}>
                  <LazyMarkdownDocument markdown={text} />
                </Suspense>
              )
            ) : null}
          </div>
        );
      })}
    </section>
  );
}

// ---- milestone strip ----

const milestoneListSchema = milestoneSchema.array();

export type HealthMilestoneStripViewProps = {
  readonly milestones: readonly Milestone[];
  readonly staleNotice?: string;
  readonly disabled?: boolean;
  onSelect?(id: Milestone["id"]): void;
};

const STATUS_TEXT: Readonly<Record<Milestone["status"], string>> = { pending: "not started", active: "current", done: "done", stale: "needs an update" };

export function HealthMilestoneStripView({ milestones, staleNotice, disabled, onSelect }: HealthMilestoneStripViewProps) {
  const notice = staleNotice || milestones.find(milestone => milestone.status === "stale")?.detail;
  return (
    <nav aria-label="Health model progress" className="a2b-milestones">
      {milestones.map((milestone, index) => (
        <Fragment key={milestone.id}>
          {index > 0 && <span aria-hidden="true" className={`a2b-milestone-line${milestones[index - 1].status === "done" ? " is-done" : ""}`} />}
          <button
            type="button"
            className={`a2b-milestone a2b-milestone--${milestone.status}`}
            aria-current={milestone.status === "active" ? "step" : undefined}
            disabled={disabled || milestone.status === "pending"}
            title={milestone.detail}
            onClick={() => onSelect?.(milestone.id)}
          >
            <span aria-hidden="true" className="a2b-milestone-num">
              {milestone.status === "done" ? "✓" : milestone.status === "stale" ? "!" : index + 1}
            </span>
            <span>{milestone.label}</span>
            <span className="a2b-sr"> ({STATUS_TEXT[milestone.status]})</span>
          </button>
        </Fragment>
      ))}
      {notice && <span className="a2b-stale-pill" role="status">{notice}</span>}
    </nav>
  );
}

// ---- readiness bar ----

export function HealthReadinessBarView({ readiness }: { readonly readiness: Readiness }) {
  const percent = Math.min(100, Math.round((readiness.score / readiness.maxScore) * 100));
  return (
    <section className="a2b-readiness" aria-label="Readiness">
      <div className="a2b-readiness-head">
        <strong>Readiness</strong>
        <span className="a2b-readiness-score">{readiness.score} / {readiness.maxScore}</span>
        <span className="a2b-pill">{readiness.maturity}</span>
      </div>
      <div
        className="a2b-meter"
        role="progressbar"
        aria-label="Readiness score"
        aria-valuemin={0}
        aria-valuemax={readiness.maxScore}
        aria-valuenow={readiness.score}
      >
        <span style={{ transform: `scaleX(${percent / 100})` }} />
      </div>
      <ul className="a2b-badges">
        <li>{readiness.answeredCount} answered</li>
        <li className={readiness.openGapCount > 0 ? "is-warn" : undefined}>{readiness.openGapCount} open gaps</li>
        <li className={readiness.blockerCount > 0 ? "is-bad" : undefined}>{readiness.blockerCount} blockers</li>
        <li className={readiness.warningCount > 0 ? "is-warn" : undefined}>{readiness.warningCount} warnings</li>
        <li className={readiness.applyEligible ? "is-good" : undefined}>{readiness.applyEligible ? "Eligible to apply" : "Not eligible to apply"}</li>
      </ul>
    </section>
  );
}

// ---- model preview ----

export type HealthModelPreviewViewProps = {
  readonly model: PreviewModel;
  readonly diff: HealthDiff | null;
  readonly layoutMode: LayoutMode;
  onLayoutModeChange?(mode: LayoutMode): void;
  /** The graph canvas. */
  readonly children?: ReactNode;
};

export function HealthModelPreviewView({ model, diff, layoutMode, onLayoutModeChange, children }: HealthModelPreviewViewProps) {
  const counts = countDiff(diff);
  const empty = model.entities.length <= 1;
  return (
    <section className="a2b-preview" aria-label="Health model preview">
      <header className="a2b-preview-head">
        <div>
          <strong>Health model preview</strong>
          <span className="a2b-muted"> {model.entities.length} {model.entities.length === 1 ? "entity" : "entities"} · {model.relationships.length} {model.relationships.length === 1 ? "relationship" : "relationships"}</span>
        </div>
        <div className="a2b-segmented" role="group" aria-label="Graph layout">
          {(["vertical", "horizontal"] as const).map(mode => (
            <button key={mode} type="button" aria-pressed={layoutMode === mode} onClick={() => onLayoutModeChange?.(mode)}>
              {mode === "vertical" ? "Top down" : "Left to right"}
            </button>
          ))}
        </div>
      </header>
      {model.entities.length > 0 && children}
      {empty && (
        <p className="a2b-empty" role="note">
          No entities beyond the root yet. Answer the questions or ask in the chat, and flows, components and signals appear here as the agent builds them.
        </p>
      )}
      <footer className="a2b-legend" aria-label="Draft changes">
        <span className="is-add">+ {counts.add} added</span>
        <span className="is-change">Δ {counts.change} changed</span>
        <span className="is-remove">− {counts.remove} removed</span>
      </footer>
    </section>
  );
}

// ---- diff ledger ----

export type HealthDiffLedgerViewProps = {
  readonly diff: HealthDiff;
  readonly model: PreviewModel;
  readonly selectedEntityId: string | null;
  onSelectEntity?(entityId: string): void;
};

function displayNameOf(model: PreviewModel, change: DiffChange): string {
  const entity = model.entities.find(candidate => candidate.name === change.name);
  return entity?.properties.displayName ?? change.name;
}

function jsonText(value: unknown): string {
  const text = JSON.stringify(value, null, 2) ?? "";
  return text.length > 4000 ? `${text.slice(0, 4000)}\n…` : text;
}

export function HealthDiffLedgerView({ diff, model, selectedEntityId, onSelectEntity }: HealthDiffLedgerViewProps) {
  const focusFor = (entityId: string | null) =>
    entityId === null ? undefined : diff.changes.find(change => entityNameOfChange(change) === entityId);
  const [inspectedId, setInspectedId] = useState<string | null>(() => focusFor(selectedEntityId)?.id ?? null);
  const [seenSelection, setSeenSelection] = useState(selectedEntityId);
  // A selection elsewhere, such as a click on the graph, focuses the matching change.
  if (seenSelection !== selectedEntityId) {
    setSeenSelection(selectedEntityId);
    const match = focusFor(selectedEntityId);
    if (match) setInspectedId(match.id);
  }

  const counts = countDiff(diff);
  const inspected = diff.changes.find(change => change.id === inspectedId) ?? diff.changes[0];
  const payload = inspected ? inspected.after ?? inspected.before : undefined;
  const findings = inspected ? diff.findings.filter(finding => finding.entity === inspected.name || finding.changeIds?.includes(inspected.id)) : [];
  const select = (change: DiffChange) => {
    setInspectedId(change.id);
    const entity = entityNameOfChange(change);
    if (entity) onSelectEntity?.(entity);
  };

  return (
    <section className="a2b-ledger" aria-labelledby="a2b-ledger-heading">
      <header className="a2b-preview-head">
        <div>
          <strong id="a2b-ledger-heading">Proposed changes</strong>
          <span className="a2b-muted"> {diff.summary}</span>
        </div>
        <div className="a2b-legend" aria-label={`${counts.add} added, ${counts.change} changed, ${counts.remove} removed`}>
          <span className="is-add"><b>{counts.add}</b> added</span>
          <span className="is-change"><b>{counts.change}</b> changed</span>
          <span className="is-remove"><b>{counts.remove}</b> removed</span>
        </div>
      </header>
      {diff.changes.length === 0 ? (
        <p className="a2b-empty" role="note">The draft holds no model changes yet.</p>
      ) : (
        <div className="a2b-ledger-body">
          <div className="a2b-ledger-list" role="group" aria-label="Change list">
            {diff.changes.map(change => (
              <button
                key={change.id}
                type="button"
                className="a2b-change"
                aria-pressed={inspected?.id === change.id}
                onClick={() => select(change)}
              >
                <span className={`a2b-op a2b-op--${change.op}`} aria-hidden="true">{OP_GLYPH[change.op]}</span>
                <span className="a2b-change-copy">
                  <span className="a2b-change-name">{displayNameOf(model, change)}</span>
                  <span className="a2b-change-meta">{OP_LABEL[change.op]} {change.kind === "signalDefinition" ? "signal definition" : change.kind}</span>
                </span>
              </button>
            ))}
          </div>
          {inspected && (
            <div className="a2b-inspector-pane" aria-live="polite">
              <h4>{displayNameOf(model, inspected)}</h4>
              <p className="a2b-muted">{OP_LABEL[inspected.op]} {inspected.kind === "signalDefinition" ? "signal definition" : inspected.kind} · <code>{inspected.name}</code></p>
              <p>{inspected.reason}</p>
              {findings.map((finding, index) => (
                <p key={`${finding.text}:${index}`} className={`a2b-finding a2b-finding--${finding.severity}`}>{finding.severity}: {finding.text}</p>
              ))}
              {payload !== undefined && <pre className="a2b-json">{jsonText(payload)}</pre>}
            </div>
          )}
        </div>
      )}
    </section>
  );
}

// ---- catalog renderers ----

const HealthMilestoneStrip: NodeRenderer<"HealthMilestoneStrip"> = ({ component, scope }) => {
  const runtime = useRuntime();
  const milestones = useBound(component.milestones, milestoneListSchema, scope);
  if (!milestones.data) return <Unbound path={milestones.path} what="milestones" />;
  const staleNotice = component.staleNotice === undefined ? undefined : toText(runtime.resolve(component.staleNotice, scope));
  return (
    <HealthMilestoneStripView
      milestones={milestones.data}
      staleNotice={staleNotice}
      disabled={runtime.busy}
      onSelect={id => runtime.run(planSelectAction({
        action: component.selectAction,
        id,
        surface: runtime.surface,
        sourceComponentId: component.id,
        scopePrefix: scope,
        busy: runtime.busy,
      }))}
    />
  );
};

const HealthReadinessBar: NodeRenderer<"HealthReadinessBar"> = ({ component, scope }) => {
  const readiness = useBound(component.readiness, readinessSchema, scope);
  return readiness.data ? <HealthReadinessBarView readiness={readiness.data} /> : <Unbound path={readiness.path} what="readiness" />;
};

// The canvas loads when a surface first holds one, so the workspace does not carry React Flow until then.
const LazyGraphCanvas = lazy(async () => ({ default: (await import("./healthGraph/HealthGraphCanvas")).HealthGraphCanvas }));

const GRAPH_LOADING = <div className="a2b-unbound" role="status">Loading the graph…</div>;

// A preview that declares no selectAction still selects an entity on the page. It sends nothing to the agent.
const LOCAL_SELECT = { event: { name: "select_entity" } };

const HealthModelPreview: NodeRenderer<"HealthModelPreview"> = ({ component, scope }) => {
  const runtime = useRuntime();
  const { surface } = runtime;
  const model = useBound(component.model, previewModelSchema, scope);
  const diff = useBound(component.diff, healthDiffSchema, scope);
  const [layoutMode, setLayoutMode] = useState<LayoutMode>(component.layoutMode ?? "vertical");
  const agentSelected = component.selectedEntityId === undefined ? "" : toText(runtime.resolve(component.selectedEntityId, scope));
  const selectedEntityId = runtime.selectedEntityId ?? (agentSelected || undefined);
  // The canvas reads the layout and the selection from the component, so it gets a copy that holds what the page shows.
  const graph = useMemo(() => ({
    components: [...surface.components.values()].map(candidate => candidate.id === component.id
      ? { ...candidate, layoutMode, selectedEntityId, selectAction: component.selectAction ?? LOCAL_SELECT }
      : candidate),
    dataModel: surface.dataModel,
  }), [surface, component.id, component.selectAction, layoutMode, selectedEntityId]);
  if (!model.data) return <Unbound path={model.path} what="health model" />;
  return (
    <HealthModelPreviewView model={model.data} diff={diff.data} layoutMode={layoutMode} onLayoutModeChange={setLayoutMode}>
      <Suspense fallback={GRAPH_LOADING}>
        <LazyGraphCanvas
          surface={graph}
          rootId={component.id}
          theme="dark"
          onAction={action => {
            const entityId = action.context.entityId ?? action.context.id;
            if (entityId === undefined || entityId === null) return;
            runtime.selectEntity(String(entityId));
            if (component.selectAction) {
              // The agent reads the entity as context.id, as it does for a milestone.
              runtime.run(planGraphAction({ action: { ...action, context: { ...action.context, id: entityId } }, surface, busy: runtime.busy }));
            }
          }}
        />
      </Suspense>
    </HealthModelPreviewView>
  );
};

const HealthDiffLedger: NodeRenderer<"HealthDiffLedger"> = ({ component, scope }) => {
  const runtime = useRuntime();
  const diff = useBound(component.diff, healthDiffSchema, scope);
  const model = useBound(component.model, previewModelSchema, scope);
  if (!diff.data || !model.data) return <Unbound path={diff.path} what="diff" />;
  return <HealthDiffLedgerView diff={diff.data} model={model.data} selectedEntityId={runtime.selectedEntityId} onSelectEntity={runtime.selectEntity} />;
};

const HealthGraphCanvas: NodeRenderer<"HealthGraphCanvas"> = ({ component }) => {
  const runtime = useRuntime();
  const { surface } = runtime;
  const graph = useMemo(() => ({ components: [...surface.components.values()], dataModel: surface.dataModel }), [surface]);
  return (
    <Suspense fallback={GRAPH_LOADING}>
      <LazyGraphCanvas
        surface={graph}
        rootId={component.id}
        theme="dark"
        onAction={action => runtime.run(planGraphAction({ action, surface, busy: runtime.busy }))}
      />
    </Suspense>
  );
};

// The canvas that lists a card, a signal row or an edge draws it. Alone, it has nothing to draw.
const DrawnByCanvas = () => null;

export const healthRenderers: { readonly [Name in HealthComponentName]: NodeRenderer<Name> } = {
  HealthModelPreview, HealthDiffLedger, HealthMilestoneStrip, HealthReadinessBar,
  HealthGraphCanvas, HealthEntityNode: DrawnByCanvas, HealthSignalRow: DrawnByCanvas, HealthRelationshipEdge: DrawnByCanvas,
};
