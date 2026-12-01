import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { combineMultiSelectValues, dryRunResourceId, normalizeQuestionValue } from "./answers";
import { questionGraph } from "./data";
import { GraphCanvas, KIND_LABELS, SOURCE_LABELS } from "./GraphCanvas";
import {
  projectQuestionView,
  scenarioState,
} from "./model";
import { loadRatings, saveRatings } from "./ratings";
import type {
  DryRunAnswer,
  DryRunAnswers,
  GraphEdge,
  GraphNode,
  NodeRating,
  QuestionNode,
  QuestionValue,
  QuestionViewState,
  QuestionViewStatus,
  Ratings,
  ResourceOption,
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

type RatingDraft = { readonly score: number | null; readonly note: string };

function plain(value: string): string {
  return PLAIN_ENUMS[value] ?? value.replace(/_/g, " ").replace(/\b\w/g, letter => letter.toUpperCase());
}

function counted(count: number, singular: string, plural = `${singular}s`): string {
  return `${count} ${count === 1 ? singular : plural}`;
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

function downloadReview(payload: unknown): void {
  const href = URL.createObjectURL(new Blob([JSON.stringify(payload, null, 2)], {
    type: "application/json;charset=utf-8",
  }));
  const link = document.createElement("a");
  link.href = href;
  link.download = "question-graph-review.json";
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(href), 1000);
}

function formatValue(
  node: QuestionNode,
  value: QuestionValue | undefined,
  resources: readonly ResourceOption[],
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

export function QuestionAnswer({ node, answer, state, resources, onRecord, onClear }: {
  node: QuestionNode;
  answer: DryRunAnswer | undefined;
  state: QuestionViewState;
  resources: readonly ResourceOption[];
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
        <span>Dry-run state</span><strong>{plain(answer.state)}</strong>
      </div>
      {state === "outside" && <p>This recorded answer belongs outside the active trace path. It remains unchanged unless you clear it.</p>}
      {answer.state === "answered" && <p>{formatValue(node, answer.value, resources)}</p>}
      <div className="question-graph-answer-actions">
        <button type="button" data-clear-dry-run-answer="" onClick={() => onClear(node.id)}>
          Clear dry-run answer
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
    field = <label className="question-answer-field">
      <span>Answer{widget.unit ? ` (${widget.unit})` : ""}</span>
      <input type="number" min={widget.min} max={widget.max} step="any" value={typeof value === "number" ? value : ""}
        aria-describedby={`${id}-range`}
        onChange={event => setValue(event.target.value === "" ? undefined : Number(event.target.value))} />
      <small id={`${id}-range`}>{widget.min === undefined && widget.max === undefined
        ? "Enter a finite number."
        : `Range: ${widget.min ?? "no minimum"} to ${widget.max ?? "no maximum"}${widget.unit ? ` ${widget.unit}` : ""}.`}</small>
    </label>;
  } else if (widget.type === "text") {
    field = <label className="question-answer-field">
      <span>Answer</span>
      <textarea rows={3} maxLength={800} value={typeof value === "string" ? value : ""}
        onChange={event => setValue(event.target.value)} />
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
        placeholder="Choose a listed option or enter another answer"
        onChange={event => setValue(event.target.value)} />
      <datalist id={listId}>{widget.options.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}</datalist>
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
        <span>Other selections</span>
        <input aria-label="Other selections, separate multiple values with commas"
          value={otherText}
          onChange={event => setOtherText(event.target.value)} />
        <small>Separate multiple values with commas.</small>
      </label>}
    </div>;
  } else {
    const matching = resources.filter(resource =>
      !widget.resource_types?.length || widget.resource_types.includes(resource.type));
    field = <label className="question-answer-field">
      <span>Azure resource</span>
      <select value={typeof value === "string" ? value : ""} onChange={event => setValue(event.target.value)}>
        <option value="">Choose a dry-run resource</option>
        {matching.map(resource => <option key={resource.id} value={dryRunResourceId(resource)}>
          {resource.name} ({resource.sampleName})
        </option>)}
      </select>
      <small>These are local sample names. No inventory or Azure data is read.</small>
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
      <span>Dry-run state</span>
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
        Clear dry-run answer
      </button>}
    </div>
    <p className="question-graph-answer-note">
      Answers only resolve prerequisites. They do not branch, rerank, or reorder unrelated questions.
    </p>
  </div>;
}

function NodeInspector({
  node, graphIndex, incoming, outgoing, rating, draft, route, questionStatus, selectedTypes, answer,
  resources, focusToken, selectionRevision, manageScroll, onFocusHandled, onSelect, onDraft, onSave, onAnswer, onClearAnswer,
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
  resources: readonly ResourceOption[];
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
    {node.kind === "evidence" && <p className="question-graph-example">No live Reader data has been read.</p>}
    {node.kind === "resource" && <p className="question-graph-example">Selected type, not a live resource read.</p>}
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
      </dl>
      {blockers.length > 0 && <div className="question-graph-blocker-list">
        <span>Blocked by:</span>
        {blockers.map(id => <button type="button" key={id} onClick={() => onSelect(id)}>
          {graphIndex.get(id)?.title ?? id}
        </button>)}
      </div>}
      <QuestionAnswer key={node.id} node={node} answer={answer} state={questionStatus?.state ?? "outside"}
        resources={resources} onRecord={onAnswer} onClear={onClearAnswer} />
    </section>}
    {(incoming.length > 0 || outgoing.length > 0) && <section className="question-graph-section">
      <h4>Connections</h4>
      {incoming.length > 0 && <div className="question-graph-links"><small>Comes from</small>{links(incoming, "source")}</div>}
      {outgoing.length > 0 && <div className="question-graph-links"><small>Leads to</small>{links(outgoing, "target")}</div>}
    </section>}
    <RatingForm key={node.id} node={node} rating={rating} draft={draft} onDraft={onDraft} onSave={onSave} />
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

export default function QuestionGraphApp() {
  const initial = useMemo(initialRatings, []);
  const compactInspector = useCompactInspector();
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const inspectorOpener = useRef<HTMLElement | null>(null);
  const scopeSummaryRef = useRef<HTMLElement | null>(null);
  const outcomeSummaryRef = useRef<HTMLElement | null>(null);
  const dryRunActionRef = useRef<HTMLButtonElement | null>(null);
  const focusCollapsedScope = useRef(false);
  const focusDryRunActionAfterReset = useRef(false);
  const focusAnswerAfterCommit = useRef<string | null>(null);
  const [workloadId, setWorkloadId] = useState("");
  const [architectureId, setArchitectureId] = useState("");
  const [outcomeId, setOutcomeId] = useState("");
  const [focusId, setFocusId] = useState("");
  const [inspectedId, setInspectedId] = useState("");
  const [selectedTypes, setSelectedTypes] = useState<Set<string>>(() => new Set());
  const [showOnlyPath, setShowOnlyPath] = useState(true);
  const [ratings, setRatings] = useState<Ratings>(initial.ratings);
  const [ratingDrafts, setRatingDrafts] = useState<Record<string, RatingDraft>>({});
  const [storageError, setStorageError] = useState<string | null>(initial.error);
  const [scopeOpen, setScopeOpen] = useState(true);
  const [outcomesOpen, setOutcomesOpen] = useState(false);
  const [inspectorOpen, setInspectorOpen] = useState(false);
  const [announcement, setAnnouncement] = useState("");
  const [focusRequest, setFocusRequest] = useState<{ readonly id: string; readonly token: number } | null>(null);
  const focusRequestToken = useRef(0);
  const [selectionRevision, setSelectionRevision] = useState(0);
  const [dryRunAnswers, setDryRunAnswers] = useState<DryRunAnswers>({});
  const [simulationActive, setSimulationActive] = useState(false);
  const ratingsRef = useRef(ratings);
  ratingsRef.current = ratings;

  const workload = questionGraph.workloadClasses.find(item => item.id === workloadId);
  const ready = Boolean(workload);
  const projection = useMemo(() => projectQuestionView(questionGraph, {
    workloadId,
    outcomeId,
    focusId,
    inspectedId,
    selectedTypes,
    showOnlyPath,
    dryRunAnswers,
  }), [workloadId, outcomeId, focusId, inspectedId, selectedTypes, showOnlyPath, dryRunAnswers]);
  const {
    scoped,
    graphIndex,
    outcomes,
    scenarios,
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
  const questions = queue.backlog;
  const inspectedQuestionStatus = inspected?.kind === "question" ? questionStatuses.get(inspected.id) : undefined;
  const effectiveDryRunAnswers = projection.dryRunAnswers;
  const dryRunAnswersRef = useRef<DryRunAnswers>(effectiveDryRunAnswers);
  dryRunAnswersRef.current = effectiveDryRunAnswers;
  const simulationActiveRef = useRef(simulationActive);
  simulationActiveRef.current = simulationActive;
  const projectionOptionsRef = useRef({
    workloadId, outcomeId, focusId, inspectedId, selectedTypes, showOnlyPath,
  });
  projectionOptionsRef.current = {
    workloadId, outcomeId, focusId, inspectedId, selectedTypes, showOnlyPath,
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
    document.title = "Question map · Health Pulse";
  }, []);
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
    if (scopeOpen || !focusCollapsedScope.current) return;
    focusCollapsedScope.current = false;
    scopeSummaryRef.current?.focus({ preventScroll: true });
  }, [scopeOpen]);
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
  const focus = (id: string) => {
    const target = graphIndex.get(id);
    if (target?.kind === "outcome") setOutcomeId(id);
    setFocusId(id);
    setInspectedId(id);
    setFocusRequest(null);
    setSelectionRevision(current => current + 1);
    setInspectorOpen(false);
    projectionOptionsRef.current.focusId = id;
    projectionOptionsRef.current.inspectedId = id;
    if (target?.kind === "outcome") projectionOptionsRef.current.outcomeId = id;
    if (target) setAnnouncement(`${target.title} selected as the active trace.`);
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
    const next = new Set(selectedTypes);
    if (next.has(type)) next.delete(type); else next.add(type);
    const nextProjection = projectQuestionView(questionGraph, {
      ...projectionOptionsRef.current,
      selectedTypes: next,
      dryRunAnswers: dryRunAnswersRef.current,
    });
    dryRunAnswersRef.current = nextProjection.dryRunAnswers;
    setDryRunAnswers(nextProjection.dryRunAnswers);
    setOutcomeId(nextProjection.outcomeId);
    setFocusId(nextProjection.focusId);
    setInspectedId(nextProjection.inspectedId);
    setSelectedTypes(next);
    setFocusRequest(null);
    setSelectionRevision(current => current + 1);
    projectionOptionsRef.current = {
      ...projectionOptionsRef.current,
      selectedTypes: next,
      outcomeId: nextProjection.outcomeId,
      focusId: nextProjection.focusId,
      inspectedId: nextProjection.inspectedId,
    };
    setInspectorOpen(false);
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
    const nextProjection = projectQuestionView(questionGraph, {
      ...projectionOptionsRef.current,
      dryRunAnswers: nextAnswers,
    });
    const advancing = simulationActiveRef.current && nextProjection.plan.activeRound[0] !== undefined;
    if (!advancing) focusAnswerAfterCommit.current = nextProjection.inspectedId;
    dryRunAnswersRef.current = nextAnswers;
    setDryRunAnswers(nextAnswers);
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
    setFocusRequest({ id: nodeId, token: ++focusRequestToken.current });
    setAnnouncement("Dry-run answer cleared. The plan was recalculated.");
  };
  const resetDryRun = () => {
    focusDryRunActionAfterReset.current = true;
    dryRunAnswersRef.current = {};
    setDryRunAnswers({});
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
  const exportReview = () => downloadReview({
    schemaVersion: "2.0.0",
    graphVersion: questionGraph.schema_version,
    exportedAt: new Date().toISOString(),
    workloadClass: workloadId,
    architectureFlavor: architectureId,
    architectureFlavorPurpose: "export-context-only",
    selectedOutcomeId: currentOutcomeId,
    focusId: currentFocusId,
    focusKind: focusNode?.kind,
    selectedResourceTypes: [...selectedTypes],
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
  const inspector = inspected ? <NodeInspector
    node={inspected} graphIndex={graphIndex} incoming={incoming} outgoing={outgoing}
    rating={savedRating} draft={ratingDraft} route={inspectedRoute}
    questionStatus={inspectedQuestionStatus}
    selectedTypes={selectedTypes}
    answer={inspected.kind === "question" ? effectiveDryRunAnswers[inspected.decisionKey] : undefined}
    resources={questionGraph.resources}
    focusToken={!compactInspector && focusRequest?.id === inspected.id ? focusRequest.token : null}
    selectionRevision={selectionRevision}
    manageScroll={!compactInspector}
    onFocusHandled={token => setFocusRequest(current => current?.token === token ? null : current)}
    onSelect={inspect} onDraft={(nodeId, draft) => setRatingDrafts(current => ({ ...current, [nodeId]: draft }))}
    onSave={save} onAnswer={recordAnswer} onClearAnswer={clearAnswer} /> : null;

  return <div className="question-graph-shell">
    <a className="question-graph-skip" href="#question-graph-main">Skip to question map</a>
    <header className="question-graph-header">
      <div>
        <a className="question-graph-back" href="/">Health Pulse</a>
        <h1>Health model question map</h1>
        <p>Choose a workload, trace an outcome or scenario candidate, then resolve the planning questions.</p>
      </div>
      <div className="question-graph-header-actions">
        <span aria-live="polite">{counted(ratedCount, "saved rating")}</span>
        <button className="question-graph-export" type="button" onClick={exportReview} disabled={!ready}
          aria-label={`Export review, ${ratedCount} saved ${ratedCount === 1 ? "rating" : "ratings"}`}>
          Export review
        </button>
      </div>
    </header>
    <main id="question-graph-main" className="question-graph-app" tabIndex={-1}>
      {storageError && <p className="question-graph-error" role="alert">{storageError}</p>}
      <details className="question-graph-setup" open={scopeOpen}
        onToggle={event => setScopeOpen(event.currentTarget.open)}>
        <summary ref={scopeSummaryRef}>
          <span className="question-graph-setup-title">
            <strong>{ready ? "Edit scope" : "Define the scope"}</strong>
            {ready
              ? <small>{workload?.label} · {architectureId === "unknown" ? "architecture not specified" : questionGraph.workloadClasses
                .find(item => item.id === workloadId)?.architectures.find(item => item.id === architectureId)?.label}
                · {counted(selectedTypes.size, "Azure type")}</small>
              : <small>No live inventory is read.</small>}
          </span>
          <span className="question-graph-step-label">Steps 01–03</span>
        </summary>
        <div className="question-graph-setup-body">
          <div className="question-graph-controls">
            <label>
              <span><b aria-hidden="true">01</b> Workload class</span>
              <select aria-label="Workload class" value={workloadId} onChange={event => {
                const selected = event.target.value;
                const initialSelection = workloadId === "";
                setWorkloadId(selected);
                setArchitectureId(selected ? "unknown" : "");
                setOutcomeId("");
                setFocusId("");
                setInspectedId("");
                setInspectorOpen(false);
                setFocusRequest(null);
                setSelectionRevision(current => current + 1);
                dryRunAnswersRef.current = {};
                setDryRunAnswers({});
                simulationActiveRef.current = false;
                setSimulationActive(false);
                projectionOptionsRef.current = {
                  workloadId: selected,
                  outcomeId: "",
                  focusId: "",
                  inspectedId: "",
                  selectedTypes,
                  showOnlyPath,
                };
                if (initialSelection && selected) {
                  focusCollapsedScope.current = true;
                  setScopeOpen(false);
                }
              }}>
                <option value="">Choose a workload</option>
                {questionGraph.workloadClasses.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}
              </select>
            </label>
            {workload && <label>
              <span><b aria-hidden="true">02</b> Architecture flavor</span>
              <small>Export context only. It does not filter this graph.</small>
              <select aria-label="Architecture flavor, export context only" value={architectureId}
                onChange={event => setArchitectureId(event.target.value)}>
                {workload.architectures.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}
              </select>
            </label>}
          </div>
          {ready && <fieldset className="question-graph-resources">
            <legend><b aria-hidden="true">03</b> Azure types involved</legend>
            <p>Select only the types you know. Continuing with none is valid.</p>
            <div>{questionGraph.resources.map(resource =>
              <label key={resource.id} data-selected={selectedTypes.has(resource.type) || undefined}>
                <input type="checkbox" checked={selectedTypes.has(resource.type)} onChange={() => toggleType(resource.type)} />
                <span>{resource.name}</span>
              </label>)}</div>
          </fieldset>}
        </div>
      </details>
      {!ready && <section className="question-graph-empty-state" aria-live="polite">
        <strong>Choose the workload to begin</strong>
        <p>A workload can be an API, workflow, pipeline, capability, website, or something else.</p>
      </section>}
      {ready && inspected && focusNode && <>
        <details className="question-graph-outcomes" open={outcomesOpen}
          onToggle={event => setOutcomesOpen(event.currentTarget.open)}>
          <summary ref={outcomeSummaryRef}>
            <span className="question-graph-active-root">
              <small>Active trace · {KIND_LABELS[focusNode.kind]}</small>
              <strong>{focusNode.title}</strong>
            </span>
            <span>{counted(outcomes.length, "desired outcome")} · {counted(scenarios.length, "scenario candidate")}</span>
          </summary>
          <div className="question-graph-outcomes-body">
            <div className="question-graph-outcome">
              <div>
                <h2>Desired outcome</h2>
                <p>A result people or the business need, independent of its implementation.</p>
              </div>
              <div className="question-graph-outcome-select">
                <label>
                  <span>Outcome</span>
                  <select aria-label="Outcome" value={currentOutcomeId} onChange={event => focus(event.target.value)}>
                    {outcomes.map(node => <option key={node.id} value={node.id}>{node.title}</option>)}
                  </select>
                </label>
                {focusNode.kind === "scenario" &&
                  <button type="button" onClick={() => {
                    outcomeSummaryRef.current?.focus({ preventScroll: true });
                    focus(currentOutcomeId);
                  }}>Trace desired outcome</button>}
              </div>
            </div>
            <section className="question-graph-scenarios" aria-label="Scenario hypotheses">
              <div className="question-graph-scenario-heading">
                <div><h2>Scenario candidates</h2><p>These are hypotheses suggested by selected types, not extra desired outcomes.</p></div>
              </div>
              {scenarios.length === 0
                ? <p className="question-graph-no-scenarios">No candidates yet. Select relevant Azure types to explore patterns.</p>
                : <div className="question-graph-scenario-list">
                  {scenarios.map(scenario => {
                    const state = scenarioState(scenario, selectedTypes);
                    return <button type="button" key={scenario.id} data-state={state}
                      aria-pressed={currentFocusId === scenario.id} aria-current={currentFocusId === scenario.id ? "true" : undefined}
                      onClick={() => focus(scenario.id)}>
                      <span>{UNLOCK_LABELS[state]}</span>
                      <strong>{scenario.title}</strong>
                      <small>{matchingRequirements(scenario, selectedTypes).join(" · ")}</small>
                    </button>;
                  })}
                </div>}
            </section>
          </div>
        </details>
        <section className="question-graph-workbench" aria-label="Question graph workbench">
          <div className="question-graph-canvas-column">
            <div className="question-graph-map-heading">
              <div>
                <span className="question-graph-focus-kind">Active trace · {KIND_LABELS[focusNode.kind]}</span>
                <h2>{focusNode.title}</h2>
                <p>{mapCountSummary}</p>
              </div>
              <div className="question-graph-map-actions">
                <button ref={dryRunActionRef} className="question-graph-primary-action" type="button"
                  disabled={queue.activeRound.length === 0} onClick={startDryRun}>
                  {simulationActive ? "Restart dry-run round" : "Start dry-run walkthrough"}
                </button>
                {dryRunCount > 0 && <button type="button" className="question-graph-secondary-action"
                  onClick={resetDryRun}>
                  Reset {counted(dryRunCount, "answer")}
                </button>}
                <label className="question-graph-path-toggle">
                  <input type="checkbox" checked={showOnlyPath} onChange={event => setShowOnlyPath(event.target.checked)} />
                  <span>Trace selected path only</span>
                </label>
              </div>
            </div>
            <GraphCanvas graph={scoped} allowedNodes={visibleNodes} rootId={currentFocusId} trace={trace}
              inspectedId={inspected.id} showOnlyPath={showOnlyPath} questionStatuses={questionStatuses}
              selectedTypes={selectedTypes} workloadClass={workloadId} onSelect={inspect} onAnnounce={setAnnouncement} />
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
              <div><h2>Decision queue</h2><p>Static priority stays fixed. Answering a prerequisite only changes which questions are ready.</p></div>
              <ol>{questions.map((node, index) => {
                const selected = inspected.id === node.id;
                const status = questionStatuses.get(node.id);
                const blocked = status?.state === "waiting";
                const blockers = status?.blockers ?? [];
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
    </main>
    {ready && <footer className="question-graph-footer">
      <details><summary>{counted(questionGraph.research.length, "research lens", "research lenses")}</summary>
        <p>Research suggests candidates. It does not verify a live workload.</p>
        <div className="question-graph-research-links">{questionGraph.research.map(item =>
          <a key={item.id} href={`${REPOSITORY_REPORT_BASE}${item.report}`} target="_blank" rel="noreferrer">
            <strong>{item.title}</strong><small>{item.model} · {item.report}</small>
            <span aria-hidden="true"> ↗</span><span className="question-graph-sr-only"> (opens in a new tab)</span>
          </a>)}</div>
      </details>
    </footer>}
  </div>;
}
