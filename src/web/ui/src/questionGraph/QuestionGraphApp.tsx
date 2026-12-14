import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  combineMultiSelectValues,
  dryRunResourceId,
  normalizeQuestionValue,
  numberInputStep,
  parseRequestForAnswers,
} from "./answers";
import { questionGraph } from "./data";
import { GraphCanvas, KIND_LABELS, SOURCE_LABELS } from "./GraphCanvas";
import {
  projectRequestForAnswers,
  projectQuestionView,
  mergeImportedRequest,
  scenarioState,
} from "./model";
import { loadRatings, saveRatings } from "./ratings";
import {
  deletePlanningAnswer,
  fetchPlanning,
  importPlanningRequest,
  putPlanningAnswer,
  putPlanningScope,
} from "../store/api";
import type {
  DryRunAnswer,
  DryRunAnswers,
  GraphEdge,
  GraphNode,
  NodeRating,
  PlanningSelection,
  QuestionNode,
  QuestionGraph,
  QuestionValue,
  QuestionViewState,
  QuestionViewStatus,
  PlanningState,
  Ratings,
  ResourceChoice,
  ScenarioNode,
  UnlockState,
} from "./types";
import "./questionGraph.css";

const UNLOCK_LABELS: Record<UnlockState, string> = {
  ready: "All types match · candidate",
  candidate: "Partial match · candidate",
  explore: "Needs resources",
};

const REPOSITORY_REPORT_BASE =
  "https://github.com/abossard/ahm-model-demo/blob/main/";

const PLAIN_ENUMS: Record<string, string> = {
  open: "Open",
  available: "Available",
  resolved: "Resolved",
  proposed: "Proposed",
  observed: "Observed",
  inferred: "Inferred",
  unanswered: "Not answered",
  answered: "Answered",
  unknown: "Unknown",
  declined: "Declined",
  denied: "Denied",
  unsupported: "Unsupported",
  absent: "Absent",
  inventory: "Inventory",
  reader: "Reader",
  measurement: "Measurement",
  assumption: "Assumption",
  user: "User",
  none: "No proposal",
  prefill: "Suggested starting value",
};

function errorMessage(error: unknown, fallback: string): string {
  return error instanceof Error && error.message ? error.message : fallback;
}

type RatingDraft = { readonly score: number | null; readonly note: string };

function plain(value: string): string {
  return PLAIN_ENUMS[value] ?? value.replace(/_/g, " ").replace(/\b\w/g, letter => letter.toUpperCase());
}

function counted(count: number, singular: string, plural = `${singular}s`): string {
  return `${count} ${count === 1 ? singular : plural}`;
}

function compactList(items: readonly string[], limit = 2): string {
  if (items.length <= limit) return items.join(", ");
  return `${items.slice(0, limit).join(", ")} +${items.length - limit} more`;
}

function initialWorkloads(planning: PlanningState | undefined): readonly string[] {
  if (!planning) return [];
  if (planning.scope.workloadClasses !== undefined) return [...planning.scope.workloadClasses];
  return planning.scope.workloadClass ? [planning.scope.workloadClass] : [];
}

function initialFlavors(planning: PlanningState | undefined): Readonly<Record<string, string>> {
  if (!planning) return {};
  if (planning.scope.architectureFlavors !== undefined) return { ...planning.scope.architectureFlavors };
  const { workloadClass, architectureFlavor } = planning.scope;
  return workloadClass && architectureFlavor && architectureFlavor !== "unknown"
    ? { [workloadClass]: architectureFlavor }
    : {};
}

function initialOutcomes(planning: PlanningState | undefined, graph: QuestionGraph): readonly string[] {
  if (!planning) return [];
  const outcomeSet = new Set(graph.nodes.filter(node => node.kind === "outcome").map(node => node.id));
  const raw = planning.scope.outcomeIds !== undefined
    ? planning.scope.outcomeIds
    : planning.scope.outcomeId ? [planning.scope.outcomeId] : [];
  return [...new Set(raw.filter(id => outcomeSet.has(id)))];
}

function initialScenarios(planning: PlanningState | undefined, graph: QuestionGraph): readonly string[] {
  if (!planning) return [];
  const scenarioSet = new Set(graph.nodes.filter(node => node.kind === "scenario").map(node => node.id));
  const raw = planning.scope.focusIds !== undefined
    ? planning.scope.focusIds
    : planning.scope.focusId ? [planning.scope.focusId] : [];
  return [...new Set(raw.filter(id => scenarioSet.has(id)))];
}

function sourceSummary(node: GraphNode, selectedTypes: ReadonlySet<string>): string {
  if (node.sourceClass === "inventory") {
    return node.resourceTypes?.filter(type => selectedTypes.has(type)).join(", ") || "Azure inventory type";
  }
  if (node.sourceClass === "reader") return "Azure Monitor, configuration, or other Reader-visible evidence";
  if (node.sourceClass === "user") return "A workload owner decides";
  if (node.sourceClass === "assumption") return "A replaceable starting assumption";
  return "A research-backed pattern to verify";
}

function matchingRequirements(node: ScenarioNode, selectedTypes: ReadonlySet<string>): string[] {
  return node.resourceRequirements.map(group =>
    `${group.label}: ${group.anyOf.some(type => selectedTypes.has(type)) ? "matched" : "missing"}`,
  );
}

function initialRatings(): { readonly ratings: Ratings; readonly error: string | null } {
  return loadRatings(() => window.localStorage);
}

function relationWords(edge: GraphEdge): string {
  if (edge.label && !edge.label.startsWith("Via ")) return edge.label;
  if (edge.relation === "measures") return "measured by";
  if (edge.relation === "answers") return "answered by";
  if (edge.relation === "enables") return "enabled by";
  if (edge.relation === "suggests") return "possible pattern";
  if (edge.relation === "details") return "drills into";
  return "requires";
}

function downloadJson(filename: string, payload: unknown): void {
  const href = URL.createObjectURL(new Blob([JSON.stringify(payload, null, 2)], {
    type: "application/json;charset=utf-8",
  }));
  const link = document.createElement("a");
  link.href = href;
  link.download = filename;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(href), 1000);
}

function formatValue(
  node: QuestionNode,
  value: QuestionValue | undefined,
  resources: readonly ResourceChoice[],
): string {
  if (value === undefined) return "";
  if (typeof value === "boolean") return value ? "Yes" : "No";
  const widget = node.question.widget;
  if (Array.isArray(value)) {
    const entries = value as readonly string[];
    if (widget.type === "multi_select") {
      return entries.map(item => widget.options.find(option => option.value === item)?.label ?? item).join(", ");
    }
    return entries.join(", ");
  }
  if (widget.type === "single_select") {
    return widget.options.find(option => option.value === value)?.label ?? String(value);
  }
  if (widget.type === "select_resource") {
    return resources.find(resource => dryRunResourceId(resource) === value)?.name ?? String(value);
  }
  return `${value}${widget.type === "number" && widget.unit ? ` ${widget.unit}` : ""}`;
}

function RatingForm({ node, rating, draft, onDraft, onSave }: {
  node: GraphNode;
  rating: NodeRating | undefined;
  draft: RatingDraft;
  onDraft: (nodeId: string, draft: RatingDraft) => void;
  onSave: (nodeId: string, rating: NodeRating) => string | null;
}) {
  const [saved, setSaved] = useState(false);
  const statusRef = useRef<HTMLSpanElement | null>(null);
  const focusStatusAfterSave = useRef(false);
  const meaningful = draft.score !== null &&
    (draft.score !== rating?.score || draft.note.trim() !== (rating?.note ?? ""));
  const unchanged = Boolean(rating && !meaningful);
  useLayoutEffect(() => {
    if (!saved || !focusStatusAfterSave.current) return;
    focusStatusAfterSave.current = false;
    statusRef.current?.focus({ preventScroll: true });
  }, [saved, meaningful]);
  return <form className="question-graph-rating" onSubmit={event => {
    event.preventDefault();
    if (draft.score === null || !meaningful) return;
    const error = onSave(node.id, {
      score: draft.score,
      note: draft.note.trim(),
      updatedAt: new Date().toISOString(),
    });
    focusStatusAfterSave.current = error === null;
    setSaved(error === null);
  }}>
    <fieldset>
      <legend>How useful is this idea?</legend>
      <div className="question-graph-score">
        {[1, 2, 3, 4, 5].map(value =>
          <label key={value} data-selected={value === draft.score || undefined}>
            <input type="radio" name={`rating-${node.id}`} value={value} checked={draft.score === value}
              aria-label={`${value}, ${value === 1 ? "Discard" : value === 5 ? "Keep" : "out of 5"}`}
              onChange={() => {
                onDraft(node.id, { ...draft, score: value });
                setSaved(false);
              }} />
            <span aria-hidden="true">{value}</span>
          </label>)}
      </div>
      <p className="question-graph-scale"><span>1 · Discard</span><span>5 · Keep</span></p>
    </fieldset>
    <label className="question-graph-note">
      Note
      <textarea rows={3} maxLength={500} value={draft.note} placeholder="What would make this clearer or more useful?"
        disabled={draft.score === null}
        onChange={event => {
          onDraft(node.id, { ...draft, note: event.target.value });
          setSaved(false);
        }} />
      {draft.score === null && <small>Choose a score before adding a note.</small>}
    </label>
    <div className="question-graph-rating-actions">
      <button type="submit" disabled={!meaningful}>Save locally</button>
      <span ref={statusRef} tabIndex={-1} data-rating-status="" role="status">
        {saved ? "Saved" : unchanged ? "Last rating loaded" : meaningful ? "Unsaved changes" : "Not rated"}
      </span>
    </div>
  </form>;
}

export function QuestionAnswer({ node, answer, state, resources, persistent = false, onRecord, onClear }: {
  node: QuestionNode;
  answer: DryRunAnswer | undefined;
  state: QuestionViewState;
  resources: readonly ResourceChoice[];
  persistent?: boolean;
  onRecord: (nodeId: string, answer: DryRunAnswer) => void;
  onClear: (nodeId: string) => void;
}) {
  const widget = node.question.widget;
  const [value, setValue] = useState<QuestionValue | undefined>(answer?.state === "answered" ? answer.value : undefined);
  const [otherText, setOtherText] = useState("");
  useEffect(() => {
    const next = answer?.state === "answered" ? answer.value : undefined;
    setValue(next);
    if (widget.type === "multi_select" && widget.allow_other === true && Array.isArray(next)) {
      setOtherText(next.filter(item => !widget.options.some(option => option.value === item)).join(", "));
    } else {
      setOtherText("");
    }
  }, [answer, widget]);
  const disabled = (state === "waiting" || state === "outside" || state === "not-asked") && answer === undefined;
  const answerState = answer?.state ?? node.answerState;
  const id = `question-answer-${node.id}`;

  if (disabled) {
    return <div className="question-graph-answer-disabled">
      <p>{state === "waiting"
        ? "This question cannot be asked yet because prerequisite questions or evidence must be resolved."
        : state === "outside"
          ? "This question belongs outside the active trace path. Select that outcome or scenario before answering it."
          : "This question is not in the current dry-run round. It may already be satisfied or not applicable."}</p>
    </div>;
  }

  if ((state === "not-asked" || state === "outside") && answer) {
    return <div className="question-graph-answer">
      <div className="question-graph-answer-state">
        <span>{persistent ? "Recorded state" : "Dry-run state"}</span><strong>{plain(answer.state)}</strong>
      </div>
      {state === "outside" && <p>This recorded answer belongs outside the active trace path. It remains unchanged unless you clear it.</p>}
      {answer.state === "answered" && <p>{formatValue(node, answer.value, resources)}</p>}
      <div className="question-graph-answer-actions">
        <button type="button" data-clear-dry-run-answer="" onClick={() => onClear(node.id)}>
          {persistent ? "Clear answer" : "Clear dry-run answer"}
        </button>
      </div>
    </div>;
  }

  const proposal = widget.proposed;
  const proposalControl = proposal === undefined ? null : <div className="question-graph-proposal">
    <div><strong>Suggested starting value</strong><span>{formatValue(node, proposal, resources)}</span></div>
    <small>Not applied until you choose it.</small>
    <button type="button" onClick={() => {
      setValue(Array.isArray(proposal) ? [...proposal] : proposal);
      if (widget.type === "multi_select" && widget.allow_other === true && Array.isArray(proposal)) {
        setOtherText(proposal.filter(item => !widget.options.some(option => option.value === item)).join(", "));
      }
    }}>Use proposal</button>
  </div>;

  let field;
  if (widget.type === "boolean") {
    field = <fieldset className="question-answer-fieldset">
      <legend>Answer</legend>
      <label><input type="radio" name={id} checked={value === true} onChange={() => setValue(true)} /> Yes</label>
      <label><input type="radio" name={id} checked={value === false} onChange={() => setValue(false)} /> No</label>
    </fieldset>;
  } else if (widget.type === "number") {
    const step = numberInputStep(widget);
    const bounded = widget.min !== undefined && widget.max !== undefined;
    const unit = widget.unit ? ` ${widget.unit}` : "";
    const displayed = typeof value === "number" ? value : widget.min ?? 0;
    field = <fieldset className="question-answer-number">
      <legend>Answer{widget.unit ? ` (${widget.unit})` : ""}</legend>
      {bounded && <label className="question-answer-range">
        <span>Range selection</span>
        <input type="range" min={widget.min} max={widget.max} step={step} value={displayed}
          aria-label={`Range selection${widget.unit ? ` (${widget.unit})` : ""}`}
          aria-valuetext={typeof value === "number" ? `${value}${unit}` : "Not set"}
          onChange={event => setValue(Number(event.target.value))} />
        <span className="question-answer-range-ends">
          <span>{widget.min}{unit}</span><span>{widget.max}{unit}</span>
        </span>
      </label>}
      <label className="question-answer-field">
        <span>{bounded ? "Exact value" : "Answer"}{widget.unit ? ` (${widget.unit})` : ""}</span>
        <input type="number" min={widget.min} max={widget.max} step={step}
          value={typeof value === "number" ? value : ""}
          aria-label={`Answer${widget.unit ? ` (${widget.unit})` : ""} exact value`}
          aria-describedby={`${id}-range`}
          onChange={event => setValue(event.target.value === "" ? undefined : Number(event.target.value))} />
      </label>
      <small id={`${id}-range`}>{widget.min === undefined && widget.max === undefined
        ? "Enter a finite number."
        : `Bounds: ${widget.min ?? "no minimum"} to ${widget.max ?? "no maximum"}${unit}.`}</small>
    </fieldset>;
  } else if (widget.type === "text") {
    field = <label className="question-answer-field">
      <span>Answer as free text (last resort)</span>
      <textarea rows={3} maxLength={800} value={typeof value === "string" ? value : ""}
        onChange={event => setValue(event.target.value)} />
      <small>Use free text only when no structured choice fits.</small>
    </label>;
  } else if (widget.type === "single_select" && widget.allow_other !== true) {
    field = <label className="question-answer-field">
      <span>Answer</span>
      <select value={typeof value === "string" ? value : ""} onChange={event => setValue(event.target.value)}>
        <option value="">Choose an answer</option>
        {widget.options.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
      </select>
    </label>;
  } else if (widget.type === "single_select") {
    const listId = `${id}-options`;
    field = <label className="question-answer-field">
      <span>Answer</span>
      <input list={listId} value={typeof value === "string" ? value : ""}
        placeholder="Choose a listed option or enter another answer as a last resort"
        onChange={event => setValue(event.target.value)} />
      <datalist id={listId}>{widget.options.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}</datalist>
      <small>Other answers are accepted only when the listed choices do not fit.</small>
    </label>;
  } else if (widget.type === "multi_select") {
    const values = Array.isArray(value)
      ? value.filter(item => widget.options.some(option => option.value === item))
      : [];
    field = <div className="question-answer-multi">
      <fieldset className="question-answer-fieldset">
        <legend>Choose all that apply</legend>
        {widget.options.map(option => <label key={option.value}>
          <input type="checkbox" checked={values.includes(option.value)}
            onChange={event => setValue(event.target.checked
              ? [...values, option.value]
              : values.filter(item => item !== option.value))} />
          {option.label}
        </label>)}
      </fieldset>
      {widget.allow_other === true && <label className="question-answer-field">
        <span>Other selections (last resort)</span>
        <input aria-label="Other selections, separate multiple values with commas"
          value={otherText}
          onChange={event => setOtherText(event.target.value)} />
        <small>Separate multiple values with commas.</small>
      </label>}
    </div>;
  } else {
    const matching = resources.filter(resource =>
      (!widget.resource_types?.length ||
        widget.resource_types.some(type => type.toLowerCase() === resource.type.toLowerCase())) &&
      normalizeQuestionValue(widget, dryRunResourceId(resource)) !== null);
    const listId = `${id}-resources`;
    const expectedTypes = widget.resource_types?.join(", ") ?? "any Azure resource type";
    const hasLiveResources = matching.some(resource => resource.id.toLowerCase().startsWith("/subscriptions/"));
    field = <label className="question-answer-field">
      <span>Azure resource ID</span>
      <input list={listId} value={typeof value === "string" ? value : ""}
        aria-describedby={`${id}-resource-help`}
        placeholder={matching.length ? "Choose a local sample or enter a full resource ID" : "Enter a full Azure resource ID"}
        onChange={event => setValue(event.target.value)} />
      <datalist id={listId}>{matching.map(resource => <option key={resource.id} value={dryRunResourceId(resource)}>
          {resource.name}{resource.sampleName ? ` (${resource.sampleName})` : ""}
        </option>)}</datalist>
      <small id={`${id}-resource-help`}>
        Expected resource {widget.resource_types?.length === 1 ? "type" : "types"}: {expectedTypes}.
        {widget.scope ? ` Scope: ${widget.scope}.` : ""}
        {matching.length
          ? ` ${matching.length} ${hasLiveResources ? "Session" : "local"} ${matching.length === 1 ? "resource is" : "resources are"} available.`
          : " No local sample matches; paste a full resource ID."}
        {hasLiveResources ? " Uses the confirmed Session inventory." : " No Azure inventory is read."}
      </small>
    </label>;
  }

  const answerValue = widget.type === "multi_select" && widget.allow_other === true
    ? combineMultiSelectValues(
      Array.isArray(value) ? value.filter(item => widget.options.some(option => option.value === item)) : [],
      otherText,
    )
    : value;
  const normalized = normalizeQuestionValue(widget, answerValue, resources);
  return <div className="question-graph-answer">
    <div className="question-graph-answer-state">
      <span>{persistent ? "Recorded state" : "Dry-run state"}</span>
      <strong>{plain(answerState)}</strong>
    </div>
    {proposalControl}
    {field}
    <div className="question-graph-answer-actions">
      <button type="button" className="question-graph-answer-primary" disabled={normalized === null}
        onClick={() => normalized !== null && onRecord(node.id, { state: "answered", value: normalized })}>
        Record answer
      </button>
      <button type="button" onClick={() => onRecord(node.id, { state: "unknown" })}>I don’t know</button>
      <button type="button" onClick={() => onRecord(node.id, { state: "declined" })}>Decline to answer</button>
      {answer && <button type="button" data-clear-dry-run-answer="" onClick={() => onClear(node.id)}>
        {persistent ? "Clear answer" : "Clear dry-run answer"}
      </button>}
    </div>
    <p className="question-graph-answer-note">
      {persistent
        ? "Recorded answers resolve prerequisites and are saved to this Session. They do not branch or rerank unrelated questions."
        : "Answers only resolve prerequisites. They do not branch, rerank, or reorder unrelated questions."}
    </p>
  </div>;
}

function NodeInspector({
  node, graphIndex, incoming, outgoing, rating, draft, route, questionStatus, selectedTypes, answer,
  resources, showRating, persistent, previousAnswer, focusToken, selectionRevision, manageScroll,
  onFocusHandled, onSelect, onDraft, onSave, onAnswer, onClearAnswer,
}: {
  node: GraphNode;
  graphIndex: ReadonlyMap<string, GraphNode>;
  incoming: readonly GraphEdge[];
  outgoing: readonly GraphEdge[];
  rating: NodeRating | undefined;
  draft: RatingDraft;
  route: readonly string[];
  questionStatus: QuestionViewStatus | undefined;
  selectedTypes: ReadonlySet<string>;
  answer: DryRunAnswer | undefined;
  resources: readonly ResourceChoice[];
  showRating: boolean;
  persistent: boolean;
  previousAnswer: DryRunAnswer | undefined;
  focusToken: number | null;
  selectionRevision: number;
  manageScroll: boolean;
  onFocusHandled: (token: number) => void;
  onSelect: (id: string) => void;
  onDraft: (nodeId: string, draft: RatingDraft) => void;
  onSave: (nodeId: string, rating: NodeRating) => string | null;
  onAnswer: (nodeId: string, answer: DryRunAnswer) => void;
  onClearAnswer: (nodeId: string) => void;
}) {
  const blockers = questionStatus?.blockers ?? [];
  const inspectorRef = useRef<HTMLElement | null>(null);
  const previousNodeId = useRef(node.id);
  const previousSelectionRevision = useRef(selectionRevision);
  const previousFocusToken = useRef(0);
  useLayoutEffect(() => {
    if (!manageScroll) return;
    const changedNode = previousNodeId.current !== node.id ||
      previousSelectionRevision.current !== selectionRevision;
    const changedFocus = focusToken !== null && focusToken > previousFocusToken.current;
    previousNodeId.current = node.id;
    previousSelectionRevision.current = selectionRevision;
    if (!changedNode && !changedFocus) return;
    const inspector = inspectorRef.current;
    if (!inspector) return;
    inspector.scrollTop = 0;
    if (changedFocus && focusToken !== null) {
      previousFocusToken.current = focusToken;
      inspector.querySelector<HTMLElement>("h3")?.focus({ preventScroll: true });
      onFocusHandled(focusToken);
    }
  }, [node.id, selectionRevision, focusToken, manageScroll, onFocusHandled]);
  const links = (edges: readonly GraphEdge[], direction: "source" | "target") =>
    edges.flatMap(edge => {
      const other = graphIndex.get(edge[direction]);
      return other ? [<button type="button" key={edge.id} onClick={() => onSelect(other.id)}>
        <span>{other.title}</span><small>{relationWords(edge)}</small>
      </button>] : [];
    });
  return <aside ref={inspectorRef} className="question-graph-inspector" aria-label="Selected graph node">
    <p className="question-graph-kicker">
      <span data-kind={node.kind}>{KIND_LABELS[node.kind]}</span>
      {SOURCE_LABELS[node.sourceClass]}
    </p>
    <h3 tabIndex={-1}>{node.title}</h3>
    {node.kind !== "question" && <p className="question-graph-summary">{node.summary}</p>}
    <p>{node.description}</p>
    {route.length > 0 && <p className="question-graph-route"><strong>Path:</strong> {route.join(" → ")}</p>}
    <dl className="question-graph-facts">
      <div><dt>Basis</dt><dd>{sourceSummary(node, selectedTypes)}</dd></div>
      <div><dt>Confidence</dt><dd>{plain(node.confidence)}</dd></div>
      <div><dt>State</dt><dd>{plain(node.resolution)}</dd></div>
      {node.evidenceState && <div><dt>Evidence</dt><dd>{plain(node.evidenceState)}</dd></div>}
      {node.observedAt && <div><dt>Observed</dt><dd>{node.observedAt}</dd></div>}
    </dl>
    {node.kind === "evidence" && <p className="question-graph-example">{node.evidenceState === "observed"
      ? "Evidence was recorded for this Session."
      : "This evidence is not yet available in the current scope."}</p>}
    {node.kind === "resource" && <p className="question-graph-example">{persistent
      ? "A confirmed resource type from the Session inventory."
      : "Selected type, not a live resource read."}</p>}
    {node.evidence && <section className="question-graph-section">
      <h4>Evidence</h4>
      <ul>{node.evidence.map(item => <li key={item.label}>
        {item.url ? <a href={item.url} target="_blank" rel="noreferrer">
          {item.label}<span aria-hidden="true"> ↗</span><span className="question-graph-sr-only"> (opens in a new tab)</span>
        </a> : item.label}
      </li>)}</ul>
    </section>}
    {node.kind === "question" && <section className="question-graph-section question-graph-question">
      <h4>Question</h4>
      <p>{node.question.question}</p>
      <small>{node.question.rationale}</small>
      <dl className="question-graph-question-facts">
        <div><dt>Queue</dt><dd>{questionStatus?.label ?? "Not in this path"}</dd></div>
        <div><dt>Channel</dt><dd>{plain(node.resolutionChannel)}</dd></div>
        <div><dt>Answer</dt><dd>{plain(answer?.state ?? node.answerState)}</dd></div>
        <div><dt>Proposal</dt><dd>{plain(node.proposalMode)}</dd></div>
        {questionStatus?.branchIds && questionStatus.branchIds.length > 0 && <div>
          <dt>{questionStatus.branchIds.length === 1 ? "Branch" : "Branches"}</dt>
          <dd>{questionStatus.branchIds.map(id => graphIndex.get(id)?.title ?? id).join(", ")}</dd>
        </div>}
      </dl>
      {questionStatus?.stale && <p className="question-graph-stale">
        The saved answer belongs to an earlier scope{previousAnswer?.state === "answered"
          ? ` (${formatValue(node as QuestionNode, previousAnswer.value, resources)})`
          : previousAnswer ? ` (${plain(previousAnswer.state)})` : ""}.
        Record it again to confirm that it still applies, or clear it.
      </p>}
      {questionStatus?.escalatedFrom?.length ? <p className="question-graph-escalated">
        This question is being asked directly because prerequisite evidence is unavailable in the current scope.
      </p> : null}
      {blockers.length > 0 && <div className="question-graph-blocker-list">
        <span>Blocked by:</span>
        {blockers.map(id => <button type="button" key={id} onClick={() => onSelect(id)}>
          {graphIndex.get(id)?.title ?? id}
        </button>)}
      </div>}
      <QuestionAnswer key={node.id} node={node} answer={answer} state={questionStatus?.state ?? "outside"}
        resources={resources} persistent={persistent} onRecord={onAnswer} onClear={onClearAnswer} />
    </section>}
    {(incoming.length > 0 || outgoing.length > 0) && <section className="question-graph-section">
      <h4>Connections</h4>
      {incoming.length > 0 && <div className="question-graph-links"><small>Comes from</small>{links(incoming, "source")}</div>}
      {outgoing.length > 0 && <div className="question-graph-links"><small>Leads to</small>{links(outgoing, "target")}</div>}
    </section>}
    {showRating && <RatingForm key={node.id} node={node} rating={rating} draft={draft}
      onDraft={onDraft} onSave={onSave} />}
  </aside>;
}

function useCompactInspector(): boolean {
  const [compact, setCompact] = useState(() => window.matchMedia("(max-width: 1120px)").matches);
  useEffect(() => {
    const media = window.matchMedia("(max-width: 1120px)");
    const change = () => setCompact(media.matches);
    media.addEventListener("change", change);
    return () => media.removeEventListener("change", change);
  }, []);
  return compact;
}

export interface QuestionGraphExplorerProps {
  readonly graph?: QuestionGraph;
  readonly planning?: PlanningState;
  readonly liveResources?: readonly ResourceChoice[];
  readonly embedded?: boolean;
  readonly showCuration?: boolean;
  readonly onScopeChange?: (selection: PlanningSelection) => Promise<unknown> | unknown;
  readonly onRecordAnswer?: (questionId: string, answer: DryRunAnswer) => Promise<unknown> | unknown;
  readonly onClearAnswer?: (questionId: string) => Promise<unknown> | unknown;
  readonly onImportRequest?: (document: unknown) => Promise<unknown> | unknown;
  readonly onOpenFullScreen?: () => Promise<unknown> | unknown;
  readonly onDownloadRequest?: (document: unknown) => Promise<unknown> | unknown;
}

export function QuestionGraphExplorer({
  graph = questionGraph,
  planning,
  liveResources,
  embedded = false,
  showCuration = !embedded,
  onScopeChange,
  onRecordAnswer,
  onClearAnswer,
  onImportRequest,
  onOpenFullScreen,
  onDownloadRequest,
}: QuestionGraphExplorerProps) {
  const initial = useMemo(initialRatings, []);
  const compactInspector = useCompactInspector();
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const inspectorOpener = useRef<HTMLElement | null>(null);
  const scopeSummaryRef = useRef<HTMLElement | null>(null);
  const outcomeSummaryRef = useRef<HTMLElement | null>(null);
  const dryRunActionRef = useRef<HTMLButtonElement | null>(null);
  const requestImportRef = useRef<HTMLInputElement | null>(null);
  const focusDryRunActionAfterReset = useRef(false);
  const focusAnswerAfterCommit = useRef<string | null>(null);
  const [workloadIds, setWorkloadIds] = useState<readonly string[]>(() => initialWorkloads(planning));
  const [architectureFlavors, setArchitectureFlavors] = useState<Readonly<Record<string, string>>>(
    () => initialFlavors(planning),
  );
  const [selectedOutcomeIds, setSelectedOutcomeIds] = useState<readonly string[]>(
    () => initialOutcomes(planning, graph),
  );
  const [selectedScenarioIds, setSelectedScenarioIds] = useState<readonly string[]>(
    () => initialScenarios(planning, graph),
  );
  const [inspectedId, setInspectedId] = useState(
    () => planning?.scope.focusIds?.[0] ?? planning?.scope.focusId ?? planning?.scope.outcomeId ?? "",
  );
  const [selectedTypes, setSelectedTypes] = useState<Set<string>>(
    () => new Set(planning?.scope.selectedTypes ?? []),
  );
  const [showOnlyPath, setShowOnlyPath] = useState(true);
  const [ratings, setRatings] = useState<Ratings>(initial.ratings);
  const [ratingDrafts, setRatingDrafts] = useState<Record<string, RatingDraft>>({});
  const [storageError, setStorageError] = useState<string | null>(initial.error);
  const [scopeOpen, setScopeOpen] = useState(() => !planning);
  const [outcomesOpen, setOutcomesOpen] = useState(() => !planning);
  const [inspectorOpen, setInspectorOpen] = useState(false);
  const [announcement, setAnnouncement] = useState("");
  const [curationEnabled, setCurationEnabled] = useState(showCuration && !planning);
  const [focusRequest, setFocusRequest] = useState<{ readonly id: string; readonly token: number } | null>(null);
  const focusRequestToken = useRef(0);
  const [selectionRevision, setSelectionRevision] = useState(0);
  const [dryRunAnswers, setDryRunAnswers] = useState<DryRunAnswers>(planning?.answers ?? {});
  const [simulationActive, setSimulationActive] = useState(false);
  const ratingsRef = useRef(ratings);
  ratingsRef.current = ratings;

  const answerResources = liveResources ?? planning?.resources ?? graph.resources;
  const scopeResources = useMemo(
    () => planning
      ? graph.resources.filter(resource =>
        (planning.resources ?? []).some(live => live.type.toLowerCase() === resource.type.toLowerCase()))
      : graph.resources,
    [graph.resources, planning],
  );
  const planningResourceIds = useMemo(
    () => planning?.resources.map(resource => resource.id) ?? [],
    [planning?.resources],
  );
  const projection = useMemo(() => projectQuestionView(graph, {
    workloadIds,
    architectureFlavors,
    outcomeIds: selectedOutcomeIds,
    focusIds: [...selectedOutcomeIds, ...selectedScenarioIds],
    inspectedId,
    selectedTypes,
    showOnlyPath,
    dryRunAnswers,
    escalateUnknownEvidence: Boolean(planning),
    resourceIds: planningResourceIds,
    scopeResources,
  }), [graph, planning, planningResourceIds, scopeResources, workloadIds, architectureFlavors,
    selectedOutcomeIds, selectedScenarioIds, inspectedId, selectedTypes, showOnlyPath, dryRunAnswers]);
  const {
    scoped,
    graphIndex,
    workloadSuggestions,
    resourceSuggestions,
    outcomeSuggestions,
    outcomes,
    scenarios,
    activeRootIds,
    activeRoots,
    outcomeId: currentOutcomeId,
    focusId: currentFocusId,
    focusNode,
    plan: queue,
    path,
    trace,
    visibleNodes,
    inspectedId: currentInspectedId,
    inspected,
    incoming,
    outgoing,
    questionStatuses,
  } = projection;
  const ready = activeRootIds.length > 0;
  const questions = queue.backlog;
  const inspectedQuestionStatus = inspected?.kind === "question" ? questionStatuses.get(inspected.id) : undefined;
  const effectiveDryRunAnswers = projection.dryRunAnswers;
  const requestBacklog = useMemo(() => {
    const exportGraph: QuestionGraph = {
      ...graph,
      nodes: graph.nodes.map(node => {
        if (node.kind !== "question") return node;
        const { answerValue: _answerValue, ...question } = node;
        return { ...question, answerState: "unanswered" };
      }),
    };
    return projectQuestionView(exportGraph, {
      workloadIds,
      architectureFlavors,
      outcomeIds: selectedOutcomeIds,
      focusIds: [...selectedOutcomeIds, ...selectedScenarioIds],
      inspectedId,
      selectedTypes,
      showOnlyPath,
      dryRunAnswers: {},
      escalateUnknownEvidence: Boolean(planning),
      resourceIds: planningResourceIds,
      scopeResources,
    }).plan.backlog;
  }, [graph, planning, planningResourceIds, scopeResources, workloadIds, architectureFlavors,
    selectedOutcomeIds, selectedScenarioIds, inspectedId, selectedTypes, showOnlyPath]);
  const requestForAnswers = useMemo(
    () => projectRequestForAnswers(requestBacklog, effectiveDryRunAnswers, graph.resources),
    [graph.resources, requestBacklog, effectiveDryRunAnswers],
  );
  const dryRunAnswersRef = useRef<DryRunAnswers>(effectiveDryRunAnswers);
  dryRunAnswersRef.current = effectiveDryRunAnswers;
  const simulationActiveRef = useRef(simulationActive);
  simulationActiveRef.current = simulationActive;
  const previousPlanningScopeHash = useRef<string | null>(null);
  useEffect(() => {
    if (!planning) return;
    const scopeChanged = previousPlanningScopeHash.current !== planning.scopeHash;
    previousPlanningScopeHash.current = planning.scopeHash;
    setWorkloadIds(initialWorkloads(planning));
    setArchitectureFlavors(initialFlavors(planning));
    if (scopeChanged) {
      const nextOutcomes = initialOutcomes(planning, graph);
      const nextScenarios = initialScenarios(planning, graph);
      setSelectedOutcomeIds(nextOutcomes);
      setSelectedScenarioIds(nextScenarios);
      setInspectedId(
        planning.scope.focusIds?.[0] ?? planning.scope.focusId ?? nextOutcomes[0] ?? nextScenarios[0] ?? "",
      );
    }
    setSelectedTypes(new Set(planning.scope.selectedTypes ?? []));
    dryRunAnswersRef.current = planning.answers;
    setDryRunAnswers(planning.answers);
    setSelectionRevision(current => current + 1);
  }, [planning, graph]);
  const projectionOptionsRef = useRef({
    workloadIds,
    architectureFlavors,
    outcomeIds: selectedOutcomeIds,
    scenarioIds: selectedScenarioIds,
    inspectedId,
    selectedTypes,
    showOnlyPath,
  });
  projectionOptionsRef.current = {
    workloadIds,
    architectureFlavors,
    outcomeIds: selectedOutcomeIds,
    scenarioIds: selectedScenarioIds,
    inspectedId,
    selectedTypes,
    showOnlyPath,
  };
  const buildSelection = (next: {
    workloadIds: readonly string[];
    architectureFlavors: Readonly<Record<string, string>>;
    outcomeIds: readonly string[];
    scenarioIds: readonly string[];
    selectedTypes: ReadonlySet<string>;
  }): PlanningSelection => {
    const primaryWorkload = next.workloadIds[0] ?? "";
    const active = [...new Set([...next.outcomeIds, ...next.scenarioIds])];
    return {
      workloadId: primaryWorkload,
      workloadIds: [...next.workloadIds],
      architectureId: primaryWorkload ? (next.architectureFlavors[primaryWorkload] ?? "unknown") : "unknown",
      architectureFlavors: { ...next.architectureFlavors },
      ...(next.outcomeIds[0] ? { outcomeId: next.outcomeIds[0] } : {}),
      outcomeIds: [...next.outcomeIds],
      ...(active[0] ? { focusId: active[0] } : {}),
      focusIds: active,
      selectedResourceTypes: [...next.selectedTypes],
    };
  };
  const persistScope = (selection: PlanningSelection) => {
    if (!onScopeChange) return;
    void Promise.resolve(onScopeChange(selection)).catch(cause => {
      setStorageError(errorMessage(cause, "The planning scope could not be saved."));
    });
  };
  const inspectedRoute = inspected
    ? (trace.routes[inspected.id] ?? []).map(id => graphIndex.get(id)?.title ?? id)
    : [];
  const savedRating = inspected ? ratings[inspected.id] : undefined;
  const ratingDraft = inspected
    ? ratingDrafts[inspected.id] ?? {
      score: savedRating?.score ?? null,
      note: savedRating?.note ?? "",
    }
    : { score: null, note: "" };
  const dryRunCount = Object.keys(effectiveDryRunAnswers).length;
  const ratedCount = Object.keys(ratings).length;
  const extraReadyCount = Math.max(0, queue.ready.length - queue.activeRound.length);
  const foldedPathCount = showOnlyPath ? Math.max(0, path.size - visibleNodes.length) : 0;
  const outsidePathCount = Math.max(0, scoped.nodes.length - path.size);
  const mapCountSummary = [
    counted(queue.activeRound.length, "ask-next question"),
    ...(extraReadyCount ? [counted(extraReadyCount, "additional ready question")] : []),
    counted(queue.blocked.length, "waiting question"),
    counted(visibleNodes.length, "node") + " shown",
    showOnlyPath
      ? counted(foldedPathCount, "node") + " folded on active path"
      : counted(outsidePathCount, "node") + " outside active path",
  ].join(" · ");
  const indexCountSummary = showOnlyPath
    ? `${counted(visibleNodes.length, "node")} shown · ${counted(foldedPathCount, "node")} folded on active path`
    : `${counted(visibleNodes.length, "node")} shown · ${counted(outsidePathCount, "node")} outside active path`;
  const hasDirtyRating = Object.entries(ratingDrafts).some(([id, draft]) =>
    ratings[id]
      ? draft.score !== null && (draft.score !== ratings[id]!.score || draft.note.trim() !== ratings[id]!.note)
      : draft.score !== null);

  useEffect(() => {
    if (!embedded) document.title = "Question map · Health Pulse";
  }, [embedded]);
  useEffect(() => {
    if (!ready || !scopeOpen) return;
    const closeAfterScope = (event: MouseEvent) => {
      const setup = document.querySelector<HTMLElement>(".question-graph-setup");
      const heading = event.target instanceof Element
        ? event.target.closest(".question-graph-map-heading")
        : null;
      if (setup && heading) setScopeOpen(false);
    };
    document.addEventListener("click", closeAfterScope);
    return () => document.removeEventListener("click", closeAfterScope);
  }, [ready, scopeOpen]);
  useLayoutEffect(() => {
    if (!focusDryRunActionAfterReset.current) return;
    const action = dryRunActionRef.current;
    if (!action || action.disabled) return;
    focusDryRunActionAfterReset.current = false;
    action.focus({ preventScroll: true });
  }, [dryRunCount, queue.activeRound.length, simulationActive]);
  useLayoutEffect(() => {
    const nodeId = focusAnswerAfterCommit.current;
    if (!nodeId || nodeId !== currentInspectedId) return;
    const inspector = compactInspector
      ? dialogRef.current?.querySelector<HTMLElement>(".question-graph-inspector")
      : document.querySelector<HTMLElement>(".question-graph-inspector");
    if (!inspector) return;
    focusAnswerAfterCommit.current = null;
    const target = inspector.querySelector<HTMLElement>("[data-clear-dry-run-answer]") ??
      inspector.querySelector<HTMLElement>("h3");
    target?.focus({ preventScroll: true });
  }, [compactInspector, currentInspectedId, effectiveDryRunAnswers, inspectorOpen]);
  useEffect(() => {
    if (!hasDirtyRating) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [hasDirtyRating]);
  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (!compactInspector) {
      if (dialog.open) dialog.close();
      return;
    }
    if (inspectorOpen) {
      if (!dialog.open) dialog.showModal();
      const inspector = dialog.querySelector<HTMLElement>(".question-graph-inspector");
      if (inspector) inspector.scrollTop = 0;
      if (focusRequest?.id === currentInspectedId) {
        inspector?.querySelector<HTMLElement>("h3")?.focus({ preventScroll: true });
        setFocusRequest(null);
      }
    } else if (!inspectorOpen && dialog.open) {
      dialog.close();
    }
  }, [compactInspector, inspectorOpen, currentInspectedId, selectionRevision, focusRequest]);
  useEffect(() => {
    if (!compactInspector) setInspectorOpen(false);
  }, [compactInspector]);

  const rememberOpener = () => {
    const active = document.activeElement;
    if (!compactInspector || !(active instanceof HTMLElement)) return;
    if (dialogRef.current?.contains(active)) return;
    inspectorOpener.current = active;
  };
  const inspect = (id: string) => {
    const target = graphIndex.get(id);
    rememberOpener();
    projectionOptionsRef.current.inspectedId = id;
    setInspectedId(id);
    setFocusRequest({ id, token: ++focusRequestToken.current });
    if (compactInspector) setInspectorOpen(true);
    if (target) setAnnouncement(`${target.title} selected for inspection.`);
  };
  const applyScopeUpdate = (next: {
    workloadIds: readonly string[];
    architectureFlavors: Readonly<Record<string, string>>;
    outcomeIds: readonly string[];
    scenarioIds: readonly string[];
    selectedTypes: Set<string>;
    inspectedId?: string;
    announcement?: string;
  }) => {
    const nextProjection = projectQuestionView(graph, {
      workloadIds: next.workloadIds,
      architectureFlavors: next.architectureFlavors,
      outcomeIds: next.outcomeIds,
      focusIds: [...next.outcomeIds, ...next.scenarioIds],
      inspectedId: next.inspectedId ?? projectionOptionsRef.current.inspectedId,
      selectedTypes: next.selectedTypes,
      showOnlyPath: projectionOptionsRef.current.showOnlyPath,
      dryRunAnswers: dryRunAnswersRef.current,
      escalateUnknownEvidence: Boolean(planning),
      resourceIds: planningResourceIds,
      scopeResources,
    });
    dryRunAnswersRef.current = nextProjection.dryRunAnswers;
    setDryRunAnswers(nextProjection.dryRunAnswers);
    setWorkloadIds(next.workloadIds);
    setArchitectureFlavors(next.architectureFlavors);
    setSelectedOutcomeIds(nextProjection.selectedOutcomeIds);
    setSelectedScenarioIds(nextProjection.selectedScenarioIds);
    setSelectedTypes(next.selectedTypes);
    setInspectedId(nextProjection.inspectedId);
    setFocusRequest(null);
    setSelectionRevision(current => current + 1);
    setInspectorOpen(false);
    projectionOptionsRef.current = {
      workloadIds: next.workloadIds,
      architectureFlavors: next.architectureFlavors,
      outcomeIds: nextProjection.selectedOutcomeIds,
      scenarioIds: nextProjection.selectedScenarioIds,
      inspectedId: nextProjection.inspectedId,
      selectedTypes: next.selectedTypes,
      showOnlyPath: projectionOptionsRef.current.showOnlyPath,
    };
    if (next.announcement) setAnnouncement(next.announcement);
    persistScope(buildSelection({
      workloadIds: next.workloadIds,
      architectureFlavors: next.architectureFlavors,
      outcomeIds: nextProjection.selectedOutcomeIds,
      scenarioIds: nextProjection.selectedScenarioIds,
      selectedTypes: next.selectedTypes,
    }));
  };
  const closeInspector = () => setInspectorOpen(false);
  const restoreInspectorFocus = () => {
    setInspectorOpen(false);
    const opener = inspectorOpener.current;
    inspectorOpener.current = null;
    if (opener?.isConnected && opener !== document.body && opener !== document.documentElement &&
      opener.tabIndex >= 0 && opener.getClientRects().length > 0 &&
      !opener.matches(':disabled') && !opener.closest("[hidden], [inert]")) {
      opener.focus({ preventScroll: true });
      return;
    }
    const fallback = document.querySelector<HTMLElement>('.question-map-card-button[tabindex="0"]') ??
      document.querySelector<HTMLElement>("#question-graph-main");
    fallback?.focus({ preventScroll: true });
  };
  const toggleType = (type: string) => {
    const nextTypes = new Set(selectedTypes);
    if (nextTypes.has(type)) nextTypes.delete(type); else nextTypes.add(type);
    applyScopeUpdate({
      workloadIds,
      architectureFlavors,
      outcomeIds: selectedOutcomeIds,
      scenarioIds: selectedScenarioIds,
      selectedTypes: nextTypes,
    });
  };
  const toggleWorkload = (id: string) => {
    const exists = workloadIds.includes(id);
    const nextWorkloads = exists ? workloadIds.filter(item => item !== id) : [...workloadIds, id];
    const nextFlavors: Record<string, string> = { ...architectureFlavors };
    if (exists) delete nextFlavors[id];
    applyScopeUpdate({
      workloadIds: nextWorkloads,
      architectureFlavors: nextFlavors,
      outcomeIds: selectedOutcomeIds,
      scenarioIds: selectedScenarioIds,
      selectedTypes: new Set(selectedTypes),
    });
  };
  const setWorkloadFlavor = (id: string, flavor: string) => {
    const nextFlavors: Record<string, string> = { ...architectureFlavors };
    if (!flavor || flavor === "unknown") delete nextFlavors[id];
    else nextFlavors[id] = flavor;
    applyScopeUpdate({
      workloadIds,
      architectureFlavors: nextFlavors,
      outcomeIds: selectedOutcomeIds,
      scenarioIds: selectedScenarioIds,
      selectedTypes: new Set(selectedTypes),
    });
  };
  const toggleOutcome = (id: string) => {
    const exists = selectedOutcomeIds.includes(id);
    const nextOutcomes = exists
      ? selectedOutcomeIds.filter(item => item !== id)
      : [...selectedOutcomeIds, id];
    const target = graphIndex.get(id);
    applyScopeUpdate({
      workloadIds,
      architectureFlavors,
      outcomeIds: nextOutcomes,
      scenarioIds: selectedScenarioIds,
      selectedTypes: new Set(selectedTypes),
      ...(exists ? {} : { inspectedId: id }),
      ...(target ? {
        announcement: exists
          ? `${target.title} removed from active branches.`
          : `${target.title} added as an active branch.`,
      } : {}),
    });
  };
  const selectPreferredOutcomes = () => {
    const preferredIds = outcomeSuggestions.filter(item => item.preferred).map(item => item.outcome.id);
    if (preferredIds.length === 0) return;
    const nextOutcomes = [...new Set([...selectedOutcomeIds, ...preferredIds])];
    applyScopeUpdate({
      workloadIds,
      architectureFlavors,
      outcomeIds: nextOutcomes,
      scenarioIds: selectedScenarioIds,
      selectedTypes: new Set(selectedTypes),
      ...(preferredIds[0] ? { inspectedId: preferredIds[0] } : {}),
      announcement: `Selected ${counted(preferredIds.length, "preferred outcome")} as parallel branches.`,
    });
  };
  const clearOutcomes = () => {
    applyScopeUpdate({
      workloadIds,
      architectureFlavors,
      outcomeIds: [],
      scenarioIds: selectedScenarioIds,
      selectedTypes: new Set(selectedTypes),
      announcement: "Cleared selected outcomes.",
    });
  };
  const toggleScenario = (id: string) => {
    const exists = selectedScenarioIds.includes(id);
    const nextScenarios = exists
      ? selectedScenarioIds.filter(item => item !== id)
      : [...selectedScenarioIds, id];
    const target = graphIndex.get(id);
    applyScopeUpdate({
      workloadIds,
      architectureFlavors,
      outcomeIds: selectedOutcomeIds,
      scenarioIds: nextScenarios,
      selectedTypes: new Set(selectedTypes),
      ...(exists ? {} : { inspectedId: id }),
      ...(target ? {
        announcement: exists
          ? `${target.title} removed from active branches.`
          : `${target.title} added as an active branch.`,
      } : {}),
    });
  };
  const save = (nodeId: string, rating: NodeRating) => {
    const next = { ...ratingsRef.current, [nodeId]: rating };
    const error = saveRatings(() => window.localStorage, next);
    setStorageError(error);
    if (error === null) {
      ratingsRef.current = next;
      setRatings(next);
      setRatingDrafts(current => ({
        ...current,
        [nodeId]: { score: rating.score, note: rating.note },
      }));
      setAnnouncement("Rating saved locally.");
    }
    return error;
  };
  const recordAnswer = (nodeId: string, answer: DryRunAnswer) => {
    const node = graphIndex.get(nodeId);
    if (!node || node.kind !== "question") return;
    const nextAnswers: DryRunAnswers = { ...dryRunAnswersRef.current, [node.decisionKey]: answer };
    const nextProjection = projectQuestionView(graph, {
      workloadIds: projectionOptionsRef.current.workloadIds,
      architectureFlavors: projectionOptionsRef.current.architectureFlavors,
      outcomeIds: projectionOptionsRef.current.outcomeIds,
      focusIds: [...projectionOptionsRef.current.outcomeIds, ...projectionOptionsRef.current.scenarioIds],
      inspectedId: projectionOptionsRef.current.inspectedId,
      selectedTypes: projectionOptionsRef.current.selectedTypes,
      showOnlyPath: projectionOptionsRef.current.showOnlyPath,
      dryRunAnswers: nextAnswers,
      escalateUnknownEvidence: Boolean(planning),
      resourceIds: planningResourceIds,
      scopeResources,
    });
    const advancing = simulationActiveRef.current && nextProjection.plan.activeRound[0] !== undefined;
    if (!advancing) focusAnswerAfterCommit.current = nextProjection.inspectedId;
    dryRunAnswersRef.current = nextAnswers;
    setDryRunAnswers(nextAnswers);
    if (onRecordAnswer) {
      void Promise.resolve(onRecordAnswer(node.question.id, answer)).catch(cause => {
        dryRunAnswersRef.current = effectiveDryRunAnswers;
        setDryRunAnswers(effectiveDryRunAnswers);
        setStorageError(errorMessage(cause, "The planning answer could not be saved."));
      });
    }
    setAnnouncement(`${node?.title ?? nodeId}: dry-run answer set to ${plain(answer.state)}.`);
    if (!simulationActiveRef.current) return;
    const nextId = nextProjection.plan.activeRound[0]?.id;
    if (nextId) {
      const nextNode = nextProjection.graphIndex.get(nextId);
      inspect(nextId);
      if (nextNode) setAnnouncement(`${node?.title ?? nodeId} recorded. ${nextNode.title} is now the next question.`);
    } else {
      simulationActiveRef.current = false;
      setSimulationActive(false);
      setAnnouncement("Dry-run complete. No more questions are ready.");
    }
  };
  const clearAnswer = (nodeId: string) => {
    const node = graphIndex.get(nodeId);
    if (!node || node.kind !== "question") return;
    const next: Record<string, DryRunAnswer> = { ...dryRunAnswersRef.current };
    delete next[node.decisionKey];
    dryRunAnswersRef.current = next;
    setDryRunAnswers(next);
    if (onClearAnswer) {
      void Promise.resolve(onClearAnswer(node.question.id)).catch(cause => {
        dryRunAnswersRef.current = effectiveDryRunAnswers;
        setDryRunAnswers(effectiveDryRunAnswers);
        setStorageError(errorMessage(cause, "The planning answer could not be cleared."));
      });
    }
    setFocusRequest({ id: nodeId, token: ++focusRequestToken.current });
    setAnnouncement("Dry-run answer cleared. The plan was recalculated.");
  };
  const resetDryRun = () => {
    focusDryRunActionAfterReset.current = true;
    if (!planning) {
      dryRunAnswersRef.current = {};
      setDryRunAnswers({});
    }
    simulationActiveRef.current = false;
    setSimulationActive(false);
    setInspectorOpen(false);
    setFocusRequest(null);
    setSelectionRevision(current => current + 1);
    setAnnouncement("Dry-run reset. The original question plan is restored.");
  };
  const startDryRun = () => {
    const next = queue.activeRound[0];
    if (!next) return;
    simulationActiveRef.current = true;
    setSimulationActive(true);
    inspect(next.id);
    setAnnouncement(`Dry-run started. ${next.question.question}`);
  };
  const exportRequest = () => {
    if (onDownloadRequest) {
      void Promise.resolve(onDownloadRequest(requestForAnswers)).catch(cause => {
        setStorageError(errorMessage(cause, "The request file could not be downloaded."));
      });
      return;
    }
    downloadJson("request_for_answers.json", requestForAnswers);
  };
  const importRequest = async (file: File | undefined) => {
    if (!file) return;
    try {
      const parsed = parseRequestForAnswers(JSON.parse(await file.text()));
      if (!parsed.ok) {
        setStorageError(parsed.errors.join(" "));
        return;
      }
      if (onImportRequest) {
        await onImportRequest(parsed.value);
        setAnnouncement(`Imported ${counted(parsed.value.questions.length, "planning question")}.`);
        return;
      }
      const imported = mergeImportedRequest(graph, parsed.value, dryRunAnswersRef.current, projection.scopeHash);
      dryRunAnswersRef.current = imported.answers;
      setDryRunAnswers(imported.answers);
      setStorageError(imported.skipped.length ? imported.skipped.join(" ") : null);
      setAnnouncement(`Imported ${imported.appliedCount} recorded ${imported.appliedCount === 1 ? "answer" : "answers"}.`);
    } catch (cause) {
      setStorageError(errorMessage(cause, "The request file could not be imported."));
    } finally {
      if (requestImportRef.current) requestImportRef.current.value = "";
    }
  };
  const primaryWorkloadId = workloadIds[0] ?? "";
  const primaryArchitectureId = primaryWorkloadId ? (architectureFlavors[primaryWorkloadId] ?? "unknown") : "unknown";
  const exportReview = () => downloadJson("question-graph-review.json", {
    schemaVersion: "2.0.0",
    graphVersion: graph.schema_version,
    exportedAt: new Date().toISOString(),
    workloadClass: primaryWorkloadId,
    workloadClasses: workloadIds,
    architectureFlavor: primaryArchitectureId,
    architectureFlavors,
    architectureFlavorPurpose: "applies-to-declared-predicates",
    selectedOutcomeId: currentOutcomeId,
    selectedOutcomeIds,
    focusId: currentFocusId,
    activeRootIds,
    focusKind: focusNode?.kind,
    selectedResourceTypes: [...selectedTypes],
    branchCoverage: queue.branchCoverage,
    tailoredQuestions: questions.map(node => node.question),
    questionQueue: {
      active: queue.activeRound.map(node => node.question),
      ready: queue.ready.map(node => node.question),
      blocked: queue.blocked.map(node => node.question),
      suppressed: queue.suppressed.map(node => node.question),
    },
    dryRun: {
      active: simulationActive,
      answers: Object.fromEntries(scoped.nodes.flatMap(node => {
        const id = node.id;
        if (node.kind !== "question") return [];
        const answer = effectiveDryRunAnswers[node.decisionKey];
        return answer ? [[id, answer] as const] : [];
      })),
      answersByDecisionKey: effectiveDryRunAnswers,
    },
    ratings,
  });
  const selectedWorkloads = graph.workloadClasses.filter(item => workloadIds.includes(item.id));
  const suggestedWorkloadCount = workloadSuggestions.filter(item => item.suggested).length;
  const suggestedResourceCount = resourceSuggestions.filter(item => item.suggested).length;
  const preferredOutcomes = outcomeSuggestions.filter(item => item.preferred);
  const preferredNotAllSelected = preferredOutcomes.some(item => !selectedOutcomeIds.includes(item.outcome.id));
  const branchCoverageById = useMemo(
    () => new Map(queue.branchCoverage.map(item => [item.rootId, item] as const)),
    [queue.branchCoverage],
  );
  const scopeSummaryText = selectedTypes.size === 0 && workloadIds.length === 0
    ? "Start from Azure resource types, workload types, or jump straight to outcomes below."
    : [
      counted(selectedTypes.size, "Azure type"),
      workloadIds.length === 0
        ? "no workload type selected"
        : compactList(selectedWorkloads.map(item => item.label), 3),
    ].join(" · ");
  const activeBranchesHeading = activeRoots.length === 1
    ? activeRoots[0]!.title
    : `${activeRoots.length} parallel branches`;
  const inspector = inspected ? <NodeInspector
    node={inspected} graphIndex={graphIndex} incoming={incoming} outgoing={outgoing}
    rating={savedRating} draft={ratingDraft} route={inspectedRoute}
    questionStatus={inspectedQuestionStatus}
    selectedTypes={selectedTypes}
    answer={inspected.kind === "question"
      ? effectiveDryRunAnswers[inspected.decisionKey] ??
        (inspectedQuestionStatus?.stale ? planning?.answers[inspected.decisionKey] : undefined)
      : undefined}
    previousAnswer={inspected.kind === "question" ? planning?.answers[inspected.decisionKey] : undefined}
    resources={answerResources} showRating={curationEnabled} persistent={Boolean(planning)}
    focusToken={!compactInspector && focusRequest?.id === inspected.id ? focusRequest.token : null}
    selectionRevision={selectionRevision}
    manageScroll={!compactInspector}
    onFocusHandled={token => setFocusRequest(current => current?.token === token ? null : current)}
    onSelect={inspect} onDraft={(nodeId, draft) => setRatingDrafts(current => ({ ...current, [nodeId]: draft }))}
    onSave={save} onAnswer={recordAnswer} onClearAnswer={clearAnswer} /> : null;
  const MainElement = embedded ? "section" : "main";

  return <div className="question-graph-shell" data-embedded={embedded || undefined}>
    {!embedded && <a className="question-graph-skip" href="#question-graph-main">Skip to question map</a>}
    {!embedded ? <header className="question-graph-header">
      <div>
        <a className="question-graph-back" href="/">Health Pulse</a>
        <h1>Health model question map</h1>
        <p>Start with Azure resources, workload types, or desired outcomes. Select multiple outcomes to trace parallel branches.</p>
      </div>
      <div className="question-graph-header-actions">
        {curationEnabled && <span aria-live="polite">{counted(ratedCount, "saved rating")}</span>}
        {showCuration && planning && <label className="question-graph-curation-toggle">
          <input type="checkbox" checked={curationEnabled}
            onChange={event => setCurationEnabled(event.target.checked)} />
          Review and curation
        </label>}
        {planning?.sessionId && <a className="question-graph-secondary-action"
          href={`/builder?session=${encodeURIComponent(planning.sessionId)}`}>Open health model builder</a>}
        <button className="question-graph-primary-action question-graph-request-export" type="button"
          onClick={exportRequest} disabled={!ready || requestForAnswers.questions.length === 0}
          aria-label={`Export request for answers, ${requestForAnswers.questions.length} ${requestForAnswers.questions.length === 1 ? "question" : "questions"}`}>
          Export request for answers
        </button>
        <button type="button" className="question-graph-secondary-action" onClick={() => requestImportRef.current?.click()}>
          Import request for answers
        </button>
        <input ref={requestImportRef} className="question-graph-file-input" type="file" accept=".json,application/json"
          onChange={event => void importRequest(event.target.files?.[0])} />
        {curationEnabled && <button className="question-graph-export" type="button" onClick={exportReview} disabled={!ready}
          aria-label={`Export review, ${ratedCount} saved ${ratedCount === 1 ? "rating" : "ratings"}`}>
          Export review
        </button>}
      </div>
    </header> : <header className="question-graph-embedded-heading">
      <div>
        <h2>Question explorer</h2>
        <p>Resolve the shared planning graph without blocking model creation.</p>
      </div>
      <div className="question-graph-header-actions">
        {onOpenFullScreen && <button type="button" className="question-graph-secondary-action"
          onClick={() => void Promise.resolve(onOpenFullScreen()).catch(cause =>
            setStorageError(errorMessage(cause, "The full-screen question graph could not be opened.")))}>
          Open full-screen explorer
        </button>}
        <button className="question-graph-primary-action question-graph-request-export" type="button"
          onClick={exportRequest} disabled={!ready || requestForAnswers.questions.length === 0}>
          Export request for answers
        </button>
        <button type="button" className="question-graph-secondary-action" onClick={() => requestImportRef.current?.click()}>
          Import request
        </button>
        <input ref={requestImportRef} className="question-graph-file-input" type="file" accept=".json,application/json"
          onChange={event => void importRequest(event.target.files?.[0])} />
      </div>
    </header>}
    <MainElement id="question-graph-main" className="question-graph-app" tabIndex={-1}
      {...(embedded ? { "aria-label": "Shared planning question graph" } : {})}>
      {storageError && <p className="question-graph-error" role="alert">{storageError}</p>}
      <details className="question-graph-setup" open={scopeOpen}
        onToggle={event => setScopeOpen(event.currentTarget.open)}>
        <summary ref={scopeSummaryRef}>
          <span className="question-graph-setup-title">
            <strong>{selectedTypes.size > 0 || workloadIds.length > 0 ? "Edit scope" : "Define the scope"}</strong>
            <small>{scopeSummaryText}</small>
          </span>
          <span className="question-graph-step-label">Steps 01–02</span>
        </summary>
        <div className="question-graph-setup-body">
          <fieldset className="question-graph-resources">
            <legend>
              <span><b aria-hidden="true">01</b> Azure resource types</span>
              {suggestedResourceCount > 0 && <span className="question-graph-section-meta">
                {counted(suggestedResourceCount, "suggested")} from your selections
              </span>}
            </legend>
            <p>Select the Azure types involved. They suggest matching workloads below, or select workloads first to highlight expected resource types here.</p>
            <div className="question-graph-choice-grid">{resourceSuggestions.map(entry => {
              const checked = selectedTypes.has(entry.resource.type);
              const reasons = [
                ...entry.matchedWorkloads.map(item => item.label),
                ...entry.matchedOutcomes.map(item => item.title),
              ];
              const hint = reasons.length > 0 ? `For ${compactList(reasons)}` : "";
              const hintId = `resource-hint-${entry.resource.id}`;
              return <div key={entry.resource.id} className="question-graph-choice"
                data-selected={checked || undefined}
                data-suggested={entry.suggested || undefined}>
                <label>
                  <input type="checkbox" checked={checked}
                    aria-describedby={hint ? hintId : undefined}
                    onChange={() => toggleType(entry.resource.type)} />
                  <span>{entry.resource.name}</span>
                </label>
                {hint && <small id={hintId} className="question-graph-choice-hint">
                  <span className="question-graph-badge">{checked ? "Expected" : "Suggested"}</span>
                  <span>{hint}</span>
                </small>}
              </div>;
            })}</div>
          </fieldset>
          <fieldset className="question-graph-workloads">
            <legend>
              <span><b aria-hidden="true">02</b> Workload types</span>
              {suggestedWorkloadCount > 0 && <span className="question-graph-section-meta">
                {counted(suggestedWorkloadCount, "suggested")} from selected resources
              </span>}
            </legend>
            <p>Choose one or more workload types. Selected Azure resources suggest matching workloads; choosing workloads highlights the resource types they expect above.</p>
            <div className="question-graph-choice-grid">{workloadSuggestions.map(entry => {
              const checked = workloadIds.includes(entry.workload.id);
              const hint = entry.matchedResourceNames.length > 0
                ? `Via ${compactList(entry.matchedResourceNames)}`
                : "";
              const hintId = `workload-hint-${entry.workload.id}`;
              return <div key={entry.workload.id} className="question-graph-choice"
                data-selected={checked || undefined}
                data-suggested={entry.suggested || undefined}>
                <label>
                  <input type="checkbox" checked={checked}
                    aria-describedby={hint ? hintId : undefined}
                    onChange={() => toggleWorkload(entry.workload.id)} />
                  <span>{entry.workload.label}</span>
                </label>
                {hint && <small id={hintId} className="question-graph-choice-hint">
                  <span className="question-graph-badge">Suggested</span>
                  <span>{hint}</span>
                </small>}
              </div>;
            })}</div>
          </fieldset>
          {selectedWorkloads.length > 0 && <div className="question-graph-flavors">
            <p className="question-graph-flavors-heading">
              <strong>Architecture flavor</strong>
              <span>Optional. Refines only questions that declare a flavor-specific decision.</span>
            </p>
            <div className="question-graph-flavor-controls">
              {selectedWorkloads.map(item => {
                const label = selectedWorkloads.length === 1
                  ? "Architecture flavor"
                  : `${item.label} architecture flavor`;
                return <label key={item.id}>
                  <span>{selectedWorkloads.length === 1 ? item.label : `${item.label} flavor`}</span>
                  <select aria-label={label} value={architectureFlavors[item.id] ?? "unknown"}
                    onChange={event => setWorkloadFlavor(item.id, event.target.value)}>
                    {item.architectures.map(arch =>
                      <option key={arch.id} value={arch.id}>{arch.label}</option>)}
                  </select>
                </label>;
              })}
            </div>
          </div>}
        </div>
      </details>
      <details className="question-graph-outcomes" open={outcomesOpen}
        onToggle={event => setOutcomesOpen(event.currentTarget.open)}>
        <summary ref={outcomeSummaryRef}>
          <span className="question-graph-active-root">
            <small>{activeRoots.length === 0
              ? "Step 03 · Desired outcomes"
              : activeRoots.length === 1
                ? `Active branch · ${KIND_LABELS[activeRoots[0]!.kind]}`
                : `Active parallel branches · ${activeRoots.length}`}</small>
            <strong>{activeRoots.length === 0
              ? "Select one or more outcomes to start tracing"
              : compactList(activeRoots.map(node => node.title), 3)}</strong>
          </span>
          <span>
            {counted(outcomes.length, "outcome")}
            {preferredOutcomes.length > 0 ? ` (${preferredOutcomes.length} preferred)` : ""}
            {" · "}
            {counted(scenarios.length, "scenario candidate")}
          </span>
        </summary>
        <div className="question-graph-outcomes-body">
          <fieldset className="question-graph-outcome-fieldset">
            <legend>
              <span><b aria-hidden="true">03</b> Desired outcomes</span>
              <span className="question-graph-outcome-actions">
                {preferredOutcomes.length > 0 && preferredNotAllSelected && <button type="button"
                  className="question-graph-inline-action" onClick={selectPreferredOutcomes}>
                  Select preferred ({preferredOutcomes.length})
                </button>}
                {selectedOutcomeIds.length > 1 && <button type="button"
                  className="question-graph-inline-action" onClick={clearOutcomes}>
                  Clear outcomes
                </button>}
              </span>
            </legend>
            <p>All outcomes stay selectable at all times. Matching resources and workload types mark preferred outcomes first; select multiple to open parallel branches.</p>
            <div className="question-graph-outcome-grid">{outcomeSuggestions.map(entry => {
              const checked = selectedOutcomeIds.includes(entry.outcome.id);
              const reasons = [
                ...entry.matchedResourceNames,
                ...entry.matchedWorkloads.map(item => item.label),
              ];
              const reasonText = entry.outcome.tags.includes("session")
                ? "From this Session's analysis"
                : reasons.length > 0 ? `Matches ${compactList(reasons)}` : "";
              const coverage = branchCoverageById.get(entry.outcome.id);
              const hintId = `outcome-hint-${entry.outcome.id}`;
              return <div key={entry.outcome.id} className="question-graph-outcome-card"
                data-selected={checked || undefined}
                data-preferred={entry.preferred || undefined}>
                <label>
                  <input type="checkbox" checked={checked}
                    aria-describedby={reasonText ? hintId : undefined}
                    onChange={() => toggleOutcome(entry.outcome.id)} />
                  <span>{entry.outcome.title}</span>
                </label>
                <p>{entry.outcome.summary}</p>
                <div className="question-graph-outcome-meta">
                  {entry.preferred && <small id={hintId} className="question-graph-choice-hint">
                    <span className="question-graph-badge question-graph-badge-preferred">Preferred</span>
                    {reasonText && <span>{reasonText}</span>}
                  </small>}
                  {coverage && <span className="question-graph-branch-progress">
                    {coverage.answeredCount}/{coverage.totalQuestions} answered
                  </span>}
                </div>
              </div>;
            })}</div>
          </fieldset>
          <section className="question-graph-scenarios" aria-label="Scenario hypotheses">
            <div className="question-graph-scenario-heading">
              <div>
                <h2>Scenario candidates</h2>
                <p>Resource-triggered hypotheses you can toggle as additional parallel branches.</p>
              </div>
            </div>
            {scenarios.length === 0
              ? <p className="question-graph-no-scenarios">No candidates yet. Select relevant Azure resource types to explore patterns.</p>
              : <div className="question-graph-scenario-list">
                {scenarios.map(scenario => {
                  const state = scenarioState(scenario, selectedTypes);
                  const active = selectedScenarioIds.includes(scenario.id);
                  return <button type="button" key={scenario.id} data-state={state}
                    aria-pressed={active} aria-current={active ? "true" : undefined}
                    onClick={() => toggleScenario(scenario.id)}>
                    <span>{UNLOCK_LABELS[state]}</span>
                    <strong>{scenario.title}</strong>
                    <small>{matchingRequirements(scenario, selectedTypes).join(" · ")}</small>
                  </button>;
                })}
              </div>}
          </section>
        </div>
      </details>
      {!ready && <section className="question-graph-empty-state" aria-live="polite">
        <strong>Select one or more outcomes to start tracing</strong>
        <p>Pick any combination of desired outcomes (or scenario candidates) above. Selecting multiple opens parallel branches and balances questions across all of them.</p>
        {preferredOutcomes.length > 0 && <button type="button" className="question-graph-primary-action"
          onClick={selectPreferredOutcomes}>
          Trace preferred outcomes ({preferredOutcomes.length})
        </button>}
      </section>}
      {ready && inspected && focusNode && <>
        <section className="question-graph-workbench" aria-label="Question graph workbench">
          <div className="question-graph-canvas-column">
            <div className="question-graph-map-heading">
              <div>
                <span className="question-graph-focus-kind">
                  {activeRoots.length > 1
                    ? `Active trace · ${activeRoots.length} parallel branches`
                    : `Active trace · ${KIND_LABELS[focusNode.kind]}`}
                </span>
                <h2>{activeBranchesHeading}</h2>
                <p>{mapCountSummary}</p>
              </div>
              <div className="question-graph-map-actions">
                <button ref={dryRunActionRef} className="question-graph-primary-action" type="button"
                  disabled={queue.activeRound.length === 0} onClick={startDryRun}>
                  {simulationActive ? "Restart question round" :
                    embedded ? "Start question walkthrough" : "Start dry-run walkthrough"}
                </button>
                {!embedded && dryRunCount > 0 && <button type="button" className="question-graph-secondary-action"
                  onClick={resetDryRun}>
                  Reset {counted(dryRunCount, "answer")}
                </button>}
                <label className="question-graph-path-toggle">
                  <input type="checkbox" checked={showOnlyPath} onChange={event => setShowOnlyPath(event.target.checked)} />
                  <span>Trace selected path only</span>
                </label>
              </div>
            </div>
            {queue.branchCoverage.length > 1 && <div className="question-graph-branches" aria-label="Active parallel branches">
              {queue.branchCoverage.map(branch => <div key={branch.rootId} className="question-graph-branch-chip"
                data-needs-input={(branch.answeredCount === 0 && branch.readyCount > 0) || undefined}
                data-selected={inspected.id === branch.rootId || undefined}>
                <button type="button" onClick={() => inspect(branch.rootId)}>
                  <strong>{branch.title}</strong>
                  <span>{branch.answeredCount}/{branch.totalQuestions} answered</span>
                </button>
                <button type="button" className="question-graph-branch-remove"
                  aria-label={`Remove branch ${branch.title}`}
                  onClick={() => branch.kind === "scenario"
                    ? toggleScenario(branch.rootId)
                    : toggleOutcome(branch.rootId)}>
                  ×
                </button>
              </div>)}
            </div>}
            <GraphCanvas graph={scoped} allowedNodes={visibleNodes} rootIds={activeRootIds} trace={trace}
              inspectedId={inspected.id} showOnlyPath={showOnlyPath} questionStatuses={questionStatuses}
              selectedTypes={selectedTypes} workloadIds={workloadIds} onSelect={inspect} onAnnounce={setAnnouncement} />
            <details className="question-graph-index">
              <summary>Node index · {indexCountSummary}</summary>
              <ul>{visibleNodes.map(node => <li key={node.id}>
                <button type="button" aria-pressed={inspected.id === node.id}
                  aria-current={inspected.id === node.id ? "true" : undefined} onClick={() => inspect(node.id)}>
                  <span data-kind={node.kind}>{KIND_LABELS[node.kind]}</span>
                  <strong>{node.title}</strong>
                  <small>{SOURCE_LABELS[node.sourceClass]}</small>
                </button>
              </li>)}</ul>
            </details>
            <section className="question-graph-path" aria-label="Decision queue">
              <div>
                <h2>Decision queue</h2>
                <p>{activeRootIds.length > 1
                  ? `Weighted across ${activeRootIds.length} active branches so every branch gets input; shared questions rank first.`
                  : "Static priority stays fixed. Answering a prerequisite only changes which questions are ready."}</p>
              </div>
              <ol>{questions.map((node, index) => {
                const selected = inspected.id === node.id;
                const status = questionStatuses.get(node.id);
                const blocked = status?.state === "waiting";
                const blockers = status?.blockers ?? [];
                const branches = status?.branchIds ?? [];
                return <li key={node.id} data-question-id={node.id} data-frontier={status?.state === "ask-next" || undefined}
                  data-blocked={blocked || undefined} data-selected={selected || undefined}>
                  <button className="question-graph-queue-main" type="button" aria-current={selected ? "true" : undefined}
                    aria-pressed={selected} onClick={() => inspect(node.id)}>
                    <span>{String(index + 1).padStart(2, "0")}</span>
                    <strong>{node.question.question}</strong>
                    <small>{status?.state === "ask-next"
                      ? "Ask next"
                      : blocked ? "Waiting on prerequisites" : "Ready"}</small>
                  </button>
                  {activeRootIds.length > 1 && branches.length > 0 && <div className="question-graph-queue-branches">
                    {branches.length > 1 && <span className="question-graph-badge">
                      Shared · {branches.length} branches
                    </span>}
                    {branches.map(id => <span key={id} className="question-graph-queue-branch-tag">
                      {graphIndex.get(id)?.title ?? id}
                    </span>)}
                  </div>}
                  {blocked && <div className="question-graph-queue-blockers">
                    <span>Blocked by:</span>
                    {blockers.map(id => <button type="button" key={id} onClick={() => inspect(id)}>
                      {graphIndex.get(id)?.title ?? id}
                    </button>)}
                  </div>}
                </li>;
              })}</ol>
              {questions.length === 0 && <p>No open decisions on this path.</p>}
              {queue.suppressed.length > 0 && <details className="question-graph-assumptions">
                <summary>{counted(queue.suppressed.length, "decision")} not asked now</summary>
                <ul>{queue.suppressed.map(node => <li key={node.id}>
                  <button type="button" onClick={() => inspect(node.id)}>
                    <strong>{node.question.question}</strong>
                    <small>{effectiveDryRunAnswers[node.decisionKey] ? plain(effectiveDryRunAnswers[node.decisionKey]!.state) :
                      node.answerState !== "unanswered" ? plain(node.answerState) :
                        node.proposalMode === "assumption" ? "Safe assumption" :
                          node.resolution === "resolved" ? "Resolved" : "Duplicate or not applicable"}</small>
                  </button>
                </li>)}</ul>
              </details>}
            </section>
          </div>
          {!compactInspector && inspector}
        </section>
        {compactInspector && <dialog ref={dialogRef} className="question-graph-inspector-dialog"
          aria-label="Selected graph node details"
          onCancel={event => {
            event.preventDefault();
            closeInspector();
          }}
          onClose={restoreInspectorFocus}>
          <div className="question-graph-dialog-header">
            <strong>Selected graph node</strong>
            <button type="button" aria-label="Close selected graph node details" onClick={closeInspector}>Close</button>
          </div>
          {inspector}
        </dialog>}
      </>}
      <div className="question-graph-sr-only" role="status" aria-live="polite" aria-atomic="true">{announcement}</div>
    </MainElement>
    {ready && curationEnabled && <footer className="question-graph-footer">
      <details><summary>{counted(graph.research.length, "research lens", "research lenses")}</summary>
        <p>Research suggests candidates. It does not verify a live workload.</p>
        <div className="question-graph-research-links">{graph.research.map(item =>
          <a key={item.id} href={`${REPOSITORY_REPORT_BASE}${item.report}`} target="_blank" rel="noreferrer">
            <strong>{item.title}</strong><small>{item.model} · {item.report}</small>
            <span aria-hidden="true"> ↗</span><span className="question-graph-sr-only"> (opens in a new tab)</span>
          </a>)}</div>
      </details>
    </footer>}
  </div>;
}

export default function QuestionGraphApp() {
  const sessionId = new URLSearchParams(window.location.search).get("session");
  return sessionId ? <SessionQuestionGraph sessionId={sessionId} /> : <QuestionGraphExplorer />;
}

function SessionQuestionGraph({ sessionId }: { sessionId: string }) {
  const [planning, setPlanning] = useState<PlanningState | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    void fetchPlanning(sessionId).then(result => {
      if (active) setPlanning(result.planning);
    }).catch(cause => {
      if (active) setError(errorMessage(cause, "The Session question graph could not be opened."));
    });
    return () => { active = false; };
  }, [sessionId]);
  if (error) return <main className="question-graph-error" role="alert">{error}</main>;
  if (!planning) return <p role="status">Opening the Session question graph…</p>;
  const accept = (result: { planning: PlanningState }) => {
    setPlanning(result.planning);
    return result.planning;
  };
  return <QuestionGraphExplorer
    graph={planning.graph}
    planning={planning}
    liveResources={planning.resources}
    onScopeChange={selection => putPlanningScope(sessionId, selection).then(accept)}
    onRecordAnswer={(questionId, answer) => putPlanningAnswer(sessionId, questionId, answer).then(accept)}
    onClearAnswer={questionId => deletePlanningAnswer(sessionId, questionId).then(accept)}
    onImportRequest={document => importPlanningRequest(sessionId, document).then(accept)}
    showCuration
  />;
}
