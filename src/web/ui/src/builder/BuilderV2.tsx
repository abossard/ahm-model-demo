import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { CSSProperties } from "react";
import {
  combineMultiSelectValues,
  normalizeQuestionValue,
  numberInputStep,
} from "../questionGraph/answers";
import { projectQuestionView, scenarioMatches, suggestOutcomes, suggestWorkloads } from "../questionGraph/model";
import type {
  DryRunAnswer,
  LiveAzureResource,
  PlanningSelection,
  QuestionNode,
  QuestionValue,
} from "../questionGraph/types";
import { presentActivity } from "../model/activity";
import { AgentActivityPanel } from "./AgentActivityPanel";
import { designerDiagram, PlanDiagram } from "./PlanDiagram";
import { ResourcesStep } from "./ResourcesStep";
import {
  errorMessage,
  type BuilderState,
  type BuilderV2Tools,
  type Preview,
  type V2AnswerEdit,
  type V2ReviewStage,
  type V2Stage,
} from "./types";
import "./builderV2.css";

type DraftAnswer = { response: V2AnswerEdit["response"] | null; raw?: string; other?: string };
type Review = { preview: Preview; seq: number; ledgerCount: number };
type Tooltip = { id: string; mode: "hover" | "focus" | "pinned"; anchor: HTMLButtonElement; style: CSSProperties };

const stages: { id: V2Stage; label: string }[] = [
  { id: "resources", label: "Resources" },
  { id: "resource-model", label: "Resource Model" },
  { id: "workload", label: "Workload & Outcomes" },
  { id: "customize", label: "Customize More" },
  { id: "review", label: "Review & Apply" },
];
const sources = {
  inventory: "Azure inventory",
  measurement: "Signal check",
  assumption: "Planning assumption",
  userInput: "Your input",
} as const;

function sameIds(left: readonly string[], right: readonly string[]): boolean {
  return left.length === right.length && left.every(id => right.includes(id));
}

function formatValue(value: QuestionValue): string {
  if (typeof value === "boolean") return value ? "Yes" : "No";
  return Array.isArray(value) ? value.join(", ") : String(value);
}

function tooltipStyle(button: HTMLButtonElement): CSSProperties {
  const rect = button.getBoundingClientRect();
  const width = Math.min(280, window.innerWidth - 24);
  const above = rect.top - 8;
  const below = window.innerHeight - rect.bottom - 8;
  const showBelow = below >= above;
  return {
    width,
    left: Math.max(12, Math.min(rect.right - width, window.innerWidth - width - 12)),
    maxHeight: Math.max(32, (showBelow ? below : above) - 4),
    ...(showBelow ? { top: rect.bottom + 4 } : { bottom: window.innerHeight - rect.top + 4 }),
  };
}

function Question({
  node, recorded, draft, resources, onDraft,
}: {
  node: QuestionNode;
  recorded: DryRunAnswer | undefined;
  draft: DraftAnswer | undefined;
  resources: readonly LiveAzureResource[];
  onDraft: (value: DraftAnswer) => void;
}) {
  const widget = node.question.widget;
  const response = draft ? draft.response : recorded?.stale ? undefined : recorded;
  const value = response?.state === "answered" ? response.value : undefined;
  const id = `v2-answer-${node.id}`;
  const valid = (next: unknown, raw?: string, other?: string) => {
    const normalized = normalizeQuestionValue(widget, next, resources);
    onDraft({
      response: normalized === null ? null : { state: "answered", value: normalized },
      ...(raw !== undefined ? { raw } : {}),
      ...(other !== undefined ? { other } : {}),
    });
  };
  const proposed = widget.proposed;
  const proposalLabel = proposed === undefined ? "" :
    (widget.type === "single_select" || widget.type === "multi_select")
      ? (Array.isArray(proposed) ? proposed : [proposed]).map(item =>
        widget.options.find(option => option.value === item)?.label ?? item).join(", ")
      : formatValue(proposed);
  const proposalRecorded = proposed !== undefined && recorded?.state === "answered" && !recorded.stale &&
    JSON.stringify(recorded.value) === JSON.stringify(proposed);
  if (node.tags.includes("stale-scope") && recorded) {
    return <article className="v2-question" data-dirty={Boolean(draft)}>
      <div className="v2-question-heading"><h3>{node.question.question}</h3><span>Previous scope</span></div>
      <p>This question belonged to earlier resources and is not part of the current model.</p>
      <p><strong>Previous answer:</strong> {recorded.state === "answered" ? formatValue(recorded.value) : recorded.state}.</p>
      <button type="button" onClick={() => onDraft({ response: { state: "cleared" } })}>Clear answer</button>
    </article>;
  }
  let control;
  if (widget.type === "boolean") {
    control = <fieldset className="v2-answer-options"><legend>Answer</legend>
      {[true, false].map(option => <label key={String(option)}>
        <input type="radio" name={id} checked={value === option} onChange={() => valid(option)} />
        {option ? "Yes" : "No"}
      </label>)}
    </fieldset>;
  } else if (widget.type === "number") {
    control = <label className="field">Answer{widget.unit ? ` (${widget.unit})` : ""}
      <input type="number" min={widget.min} max={widget.max} step={numberInputStep(widget)}
        value={draft?.raw ?? (typeof value === "number" ? String(value) : "")}
        onChange={event => {
          const raw = event.target.value;
          valid(raw === "" ? null : Number(raw), raw);
        }} />
      <small>Enter a value{widget.min !== undefined ? ` of at least ${widget.min}` : ""}
        {widget.max !== undefined ? ` and at most ${widget.max}` : ""}.</small>
    </label>;
  } else if (widget.type === "text") {
    control = <label className="field">Answer
      <textarea rows={2} maxLength={800} value={draft?.raw ?? (typeof value === "string" ? value : "")}
        onChange={event => valid(event.target.value, event.target.value)} />
    </label>;
  } else if (widget.type === "single_select") {
    control = widget.allow_other ? <label className="field">Answer
      <input list={`${id}-options`} value={draft?.raw ?? (typeof value === "string" ? value : "")}
        placeholder="Choose an option or enter another answer"
        onChange={event => valid(event.target.value, event.target.value)} />
      <datalist id={`${id}-options`}>{widget.options.map(option =>
        <option key={option.value} value={option.value}>{option.label}</option>)}</datalist>
    </label> : <label className="field">Answer
      <select value={typeof value === "string" ? value : ""} onChange={event => valid(event.target.value)}>
        <option value="">Choose an answer</option>
        {widget.options.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
      </select>
    </label>;
  } else if (widget.type === "multi_select") {
    const values = Array.isArray(value) ? value : [];
    const listed = values.filter(item => widget.options.some(option => option.value === item));
    const other = draft?.other ?? values.filter(item => !widget.options.some(option => option.value === item)).join(", ");
    control = <div className="v2-multi">
      <fieldset className="v2-answer-options"><legend>Choose all that apply</legend>
        {widget.options.map(option => <label key={option.value}>
          <input type="checkbox" checked={listed.includes(option.value)} onChange={event => {
            const next = event.target.checked ? [...listed, option.value] : listed.filter(item => item !== option.value);
            valid(combineMultiSelectValues(next, other), undefined, other);
          }} />{option.label}
        </label>)}
      </fieldset>
      {widget.allow_other && <label className="field">Other selections
        <input value={other} placeholder="Separate multiple values with commas"
          onChange={event => valid(combineMultiSelectValues(listed, event.target.value), undefined, event.target.value)} />
      </label>}
    </div>;
  } else {
    const matching = resources.filter(resource =>
      (!widget.resource_types?.length || widget.resource_types.some(type => type.toLowerCase() === resource.type.toLowerCase())) &&
      normalizeQuestionValue(widget, resource.id, resources) !== null);
    control = <label className="field">Azure resource
      <select value={typeof value === "string" ? value : ""} onChange={event => valid(event.target.value)}>
        <option value="">Choose a selected resource</option>
        {matching.map(resource => <option key={resource.id} value={resource.id}>{resource.name} · {resource.type}</option>)}
      </select>
      {!matching.length && <small>No selected resource matches this question. The missing binding remains a gap.</small>}
    </label>;
  }
  return <article className="v2-question" data-dirty={Boolean(draft)}>
    <div className="v2-question-heading">
      <h3>{node.question.question}</h3>
      <span>{draft ? "Pending update" : recorded?.stale ? "Previous scope" : recorded ? recorded.state : "Open"}</span>
    </div>
    <p>{node.question.rationale}</p>
    {recorded?.stale && <div className="v2-proposal">
      <span><strong>Previous answer:</strong> {recorded.state === "answered" ? formatValue(recorded.value) : recorded.state}.
        Review it for this scope.</span>
      {recorded.state === "answered" && <button type="button"
        disabled={widget.type === "select_resource" && !resources.some(resource =>
          typeof recorded.value === "string" && resource.id.toLowerCase() === recorded.value.toLowerCase())}
        onClick={() => valid(recorded.value)}>Use previous answer</button>}
    </div>}
    {proposed !== undefined && <div className="v2-proposal">
      <span><strong>{node.proposalSource === "agent" ? "Proposed by agent:" : "Proposed:"}</strong> {proposalLabel}.
        {" "}{proposalRecorded ? "Recorded in this Session." : "Not recorded."}</span>
      <button type="button" onClick={() => valid(proposed)}>Use suggestion</button>
    </div>}
    {control}
    {draft && draft.response === null && <p className="error" role="alert">Enter a valid answer or choose Unknown or Declined.</p>}
    <div className="v2-answer-actions">
      <button type="button" aria-pressed={response?.state === "unknown"}
        onClick={() => onDraft({ response: { state: "unknown" } })}>Unknown</button>
      <button type="button" aria-pressed={response?.state === "declined"}
        onClick={() => onDraft({ response: { state: "declined" } })}>Declined</button>
      {recorded && <button type="button" onClick={() => onDraft({ response: { state: "cleared" } })}>Clear answer</button>}
    </div>
  </article>;
}

function ModelPreview({ state, gaps }: { state: BuilderState; gaps: readonly string[] }) {
  const preview = state.v2!.preview;
  const resourceCount = preview.entities.filter(entity => entity.resourceId).length;
  const diagram = useMemo(() => designerDiagram(preview, state.analysis?.result, state.analysis?.builder),
    [preview, state.analysis]);
  const [expanded, setExpanded] = useState(true);
  return <section className="v2-preview" aria-label="Health model preview">
    <header className="v2-section-heading">
      <div>
        <h2>{state.v2!.baseline ? "Resource health model" : "Outcome-oriented health model"}</h2>
        <p>{resourceCount} Azure {resourceCount === 1 ? "resource" : "resources"} ·
          {state.updating || state.v2!.needsUpdate ? " Previous saved preview" : " Current saved preview"}</p>
      </div>
      <button type="button" aria-expanded={expanded} onClick={() => setExpanded(current => !current)}>
        {expanded ? "Collapse preview" : "Expand preview"}
      </button>
    </header>
    {expanded && <>
      <PlanDiagram diagram={diagram} title="Model preview" />
      <div className="v2-preview-notes">
        <strong>What this preview reflects</strong>
        {preview.delta?.length ? <ul>{preview.delta.map((change, index) =>
          <li key={`${change.kind}-${index}`}>{change.summary} <small>({sources[change.basis]})</small></li>)}</ul> :
          <p>Selected resources and Azure Resource Health readings where available. Workload signals have not been added.</p>}
        <strong>Visible gaps</strong>
        {gaps.length ? <ul>{gaps.map((gap, index) => <li key={`${gap}-${index}`}>{gap}</li>)}</ul> :
          <p>No additional gaps are recorded for this preview.</p>}
      </div>
    </>}
  </section>;
}

export function BuilderV2({ initial, tools, onBusyChange, onSessionChange }: {
  initial: BuilderState;
  tools: BuilderV2Tools;
  onBusyChange: (busy: boolean) => void;
  onSessionChange: (sessionId: string | null) => void;
}) {
  const [state, setState] = useState(initial);
  const [stage, setStage] = useState<V2Stage>(
    initial.v2?.stage && initial.v2.stage !== "active" ? initial.v2.stage : "resources",
  );
  const [workloads, setWorkloads] = useState<readonly string[]>(initial.planning?.scope.workloadClasses ?? []);
  const [outcomes, setOutcomes] = useState<readonly string[]>(initial.planning?.scope.outcomeIds ?? []);
  const [drafts, setDrafts] = useState<Record<string, DraftAnswer>>({});
  const [refinement, setRefinement] = useState("");
  const [review, setReview] = useState<Review | null>(null);
  const [operation, setOperation] = useState("");
  const [error, setError] = useState("");
  const [pollError, setPollError] = useState("");
  const [tooltip, setTooltip] = useState<Tooltip | null>(null);
  const [resourceDirty, setResourceDirty] = useState(false);
  const [resourceKey, setResourceKey] = useState(0);
  const locked = useRef(false);
  const heading = useRef<HTMLDivElement>(null);
  const planning = state.planning;
  const updating = Boolean(state.updating);
  const creating = state.creation?.status === "creating" && state.creation.inProgress === true;
  const busy = Boolean(operation) || updating || creating;
  const savedWorkloads = planning?.scope.workloadClasses ?? [];
  const savedOutcomes = planning?.scope.outcomeIds ?? [];
  const localScopeDirty = !sameIds(workloads, savedWorkloads) || !sameIds(outcomes, savedOutcomes);
  const unappliedScope = Boolean(state.v2?.baseline && (savedWorkloads.length || savedOutcomes.length));
  const scopeDirty = localScopeDirty ||
    Boolean(stage === "workload" && unappliedScope);
  const answerDirty = Object.keys(drafts).length > 0 || Boolean(refinement.trim());
  const dirty = scopeDirty || answerDirty || Boolean(stage === "resources" && state.sessionId && resourceDirty);
  const invalid = Object.values(drafts).some(item => item.response === null);

  useEffect(() => onBusyChange(busy), [busy, onBusyChange]);
  useEffect(() => onSessionChange(state.sessionId), [state.sessionId, onSessionChange]);
  useLayoutEffect(() => {
    if (!tooltip) return;
    const { anchor, id } = tooltip;
    let frame = 0;
    const dismiss = (event: PointerEvent) => {
      const owner = event.target instanceof Element ? event.target.closest("[data-tooltip-id]") : null;
      if (owner?.getAttribute("data-tooltip-id") !== id) setTooltip(null);
    };
    const reposition = () => {
      window.cancelAnimationFrame(frame);
      frame = window.requestAnimationFrame(() => {
        const rect = anchor.getBoundingClientRect();
        if (rect.bottom <= 0 || rect.top >= window.innerHeight || rect.right <= 0 || rect.left >= window.innerWidth) {
          setTooltip(null);
        } else {
          setTooltip(current => current?.anchor === anchor ? { ...current, style: tooltipStyle(anchor) } : current);
        }
      });
    };
    document.addEventListener("pointerdown", dismiss);
    window.addEventListener("scroll", reposition, true);
    window.addEventListener("resize", reposition);
    reposition();
    return () => {
      window.cancelAnimationFrame(frame);
      document.removeEventListener("pointerdown", dismiss);
      window.removeEventListener("scroll", reposition, true);
      window.removeEventListener("resize", reposition);
    };
  }, [tooltip?.id, tooltip?.anchor]);
  useEffect(() => {
    setTooltip(null);
    heading.current?.focus({ preventScroll: true });
    window.scrollTo?.({ top: 0, behavior: "instant" });
  }, [stage]);
  useEffect(() => {
    if ((!updating && !creating) || !state.sessionId || pollError) return;
    let active = true;
    const sessionId = state.sessionId;
    const timer = window.setTimeout(() => {
      tools.open(sessionId).then(next => {
        if (active) setState(next);
      }).catch(problem => {
        if (active) setPollError(errorMessage(problem));
      });
    }, 1000);
    return () => { active = false; window.clearTimeout(timer); };
  }, [state, tools, updating, creating, pollError]);

  const selectedTypes = useMemo(() => new Set(planning?.scope.selectedTypes ?? []), [planning]);
  const workloadOptions = useMemo(() => planning ? suggestWorkloads(planning.graph, selectedTypes) : [],
    [planning, selectedTypes]);
  const outcomeOptions = useMemo(() => planning ? suggestOutcomes(planning.graph, selectedTypes, workloads) : [],
    [planning, selectedTypes, workloads]);
  const scenarios = useMemo(() => planning
    ? scenarioMatches(planning.graph.nodes, selectedTypes, savedWorkloads)
    : [], [planning, selectedTypes, savedWorkloads]);
  const draftScenarios = useMemo(() => planning
    ? scenarioMatches(planning.graph.nodes, selectedTypes, workloads)
    : [], [planning, selectedTypes, workloads]);
  const questionView = useMemo(() => {
    if (!planning) return null;
    const sessionRoot = planning.graph.nodes.find(node => node.kind === "outcome" && node.tags.includes("session"));
    return projectQuestionView(planning.graph, {
      workloadIds: savedWorkloads,
      outcomeIds: [...savedOutcomes, ...(sessionRoot ? [sessionRoot.id] : [])],
      focusIds: scenarios.map(item => item.id),
      selectedTypes,
      resourceIds: planning.resources.map(resource => resource.id),
      dryRunAnswers: planning.answers,
      inspectedId: "",
      showOnlyPath: true,
      escalateUnknownEvidence: true,
    });
  }, [planning, savedOutcomes, savedWorkloads, scenarios, selectedTypes]);
  const gaps = useMemo(() => {
    if (!state.v2) return [];
    const found = new Set<string>();
    if (state.v2.baseline) found.add("No workload or outcome context has been applied.");
    for (const gap of planning?.gaps ?? []) found.add(typeof gap === "string" ? gap : gap.summary ?? gap.id ?? "Open decision");
    for (const finding of state.v2.preview.diff.findings) found.add(finding.text);
    for (const item of workloadOptions) {
      if (savedWorkloads.includes(item.workload.id) && !item.suggested)
        found.add(`${item.workload.label} has no matching selected resource.`);
    }
    for (const item of outcomeOptions) {
      if (!savedOutcomes.includes(item.outcome.id)) continue;
      for (const requirement of item.outcome.resourceRequirements ?? []) {
        if (!requirement.anyOf.some(type => selectedTypes.has(type)))
          found.add(`${item.outcome.title} needs ${requirement.anyOf.join(" or ")}.`);
      }
    }
    if (questionView?.plan.backlog.length)
      found.add(`${questionView.plan.backlog.length} planning decisions remain unanswered or are waiting on prerequisites.`);
    return [...found];
  }, [state.v2, planning, workloadOptions, savedWorkloads, outcomeOptions, savedOutcomes, selectedTypes, questionView]);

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
  function accept(next: BuilderState) {
    setState(next);
    setPollError("");
    setWorkloads(next.planning?.scope.workloadClasses ?? []);
    setOutcomes(next.planning?.scope.outcomeIds ?? []);
  }
  async function navigate(next: V2Stage) {
    if (!state.sessionId || busy || dirty) return;
    await act("Saving your place…", async () => {
      const saved = await tools.navigateV2(state.sessionId!, next);
      setState(saved);
      setStage(next);
      if (next !== "review") setReview(null);
    });
  }
  async function update() {
    if (!state.sessionId || !planning || busy || invalid) return;
    const sessionId = state.sessionId;
    const selection: PlanningSelection = {
      workloadIds: workloads,
      outcomeIds: outcomes,
      focusIds: [...outcomes, ...draftScenarios.map(item => item.id)],
      selectedResourceTypes: [...selectedTypes],
    };
    const answers: V2AnswerEdit[] = Object.entries(drafts).flatMap(([questionId, item]) =>
      item.response ? [{ questionId, response: item.response }] : []);
    const pending = state.v2?.needsUpdate && !localScopeDirty && !answerDirty ? state.v2.pendingUpdate : undefined;
    const requestId = pending?.requestId ?? crypto.randomUUID();
    await act("Updating the model with the agent…", async () => {
      try {
        const next = await tools.updateV2(
          sessionId, pending?.selection ?? selection, pending?.answers ?? answers, requestId,
          pending?.expectedLedgerCount ?? planning.ledgerCount, pending?.refinement ?? refinement,
        );
        accept(next);
        setDrafts({});
        setRefinement("");
      } catch (problem) {
        const latest = await tools.open(sessionId);
        setState(latest);
        const savedRequest = latest.v2?.pendingUpdate?.requestId === requestId ||
          latest.analysis?.builder.updateId === requestId || latest.updating?.builder.updateId === requestId;
        if (savedRequest) {
          setDrafts({});
          setRefinement("");
          setWorkloads(latest.planning?.scope.workloadClasses ?? []);
          setOutcomes(latest.planning?.scope.outcomeIds ?? []);
        }
        throw problem;
      }
    });
  }
  async function build(from: V2ReviewStage) {
    if (!state.sessionId || !state.proposal || !planning || busy || dirty || state.v2?.needsUpdate) return;
    const sessionId = state.sessionId;
    const seq = state.proposal.seq;
    const ledgerCount = planning.ledgerCount;
    await act("Preparing Review…", async () => {
      const saved = await tools.navigateV2(sessionId, "review", from);
      setState(saved);
      setStage("review");
      const preview = await tools.previewV2(sessionId, seq, ledgerCount);
      setReview({ preview, seq, ledgerCount });
    });
  }
  useEffect(() => {
    if (stage !== "review" || review || !state.sessionId || !state.proposal || !planning ||
        state.v2?.needsUpdate || state.creation?.status === "created") return;
    let current = true;
    const seq = state.proposal.seq;
    const ledgerCount = planning.ledgerCount;
    tools.previewV2(state.sessionId, seq, ledgerCount).then(preview => {
      if (current) setReview({ preview, seq, ledgerCount });
    }).catch(problem => {
      if (current) setError(errorMessage(problem));
    });
    return () => { current = false; };
  }, [stage, review, state, planning, tools]);

  const activeQuestionIds = new Set(questionView?.plan.activeRound.map(node => node.id) ?? []);
  const moreReady = questionView?.plan.ready.filter(node => !activeQuestionIds.has(node.id)) ?? [];
  const visibleDecisions = new Set([
    ...(questionView?.plan.activeRound ?? []), ...moreReady,
  ].map(node => node.decisionKey));
  const recordedNodes = [...new Map((questionView?.runtimeGraph.nodes ?? []).flatMap(node =>
    node.kind === "question" && planning?.answers[node.decisionKey] && !visibleDecisions.has(node.decisionKey)
      ? [[node.decisionKey, node] as const] : [],
  )).values()];
  const canUpdate = !busy && !invalid && (dirty || Boolean(state.v2?.needsUpdate));
  const canBuild = !busy && !dirty && !state.v2?.needsUpdate;
  const toggle = (values: readonly string[], id: string) =>
    values.includes(id) ? values.filter(value => value !== id) : [...values, id];
  function showTooltip(id: string, button: HTMLButtonElement, mode: Tooltip["mode"]) {
    setTooltip(current => {
      if (current?.id === id && current.mode === "pinned") return mode === "pinned" ? null : current;
      return { id, mode, anchor: button, style: tooltipStyle(button) };
    });
  }

  const activeRun = state.updating ?? state.failedRevision ??
    (state.analysis?.activity?.length ? state.analysis : undefined);
  const latestActivity = activeRun?.activity?.at(-1);
  const latestTitle = latestActivity ? presentActivity(latestActivity).title : null;
  const activityLabel = updating ? "Live agent activity" : state.failedRevision ? "Failed agent run" : "Last agent run";

  return <main className="builder builder-v2" data-has-activity={Boolean(activeRun) || undefined}>
    <nav aria-label="V2 builder progress"><ol className="v2-steps">
      {stages.map((item, index) => <li key={item.id}>
        <button type="button" aria-current={stage === item.id ? "step" : undefined}
          disabled={busy || dirty || (!state.sessionId && item.id !== "resources") || Boolean(state.creation) ||
            (item.id === "review" && (stage === "resources" || Boolean(state.v2?.needsUpdate))) ||
            (item.id === "customize" && unappliedScope && stage !== "customize")}
          onClick={() => {
            if (item.id === "review" && stage !== "resources" && stage !== "review") void build(stage);
            else if (item.id !== "review") void navigate(item.id);
          }}><span>{index + 1}</span>{item.label}</button>
      </li>)}
    </ol></nav>
    <div className="v2-workspace" data-has-activity={Boolean(activeRun) || undefined}>
    <div className="builder-stack" ref={heading} tabIndex={-1} aria-label={stages.find(item => item.id === stage)?.label}>
      {stage === "resources" && <>
        <section className="v2-explainer">
          <h2>What a health model does</h2>
          <p>Connect Azure resources to the outcomes they support, so you can see how failures affect the workload.</p>
          <ol aria-label="How a health model works">
            <li><strong>Azure resources</strong><span>Select the services in your workload.</span></li>
            <li><strong>Outcomes and dependencies</strong><span>Describe the results and paths that matter.</span></li>
            <li><strong>Health from signals</strong><span>Combine readings and plan actionable alerts.</span></li>
          </ol>
        </section>
        <ResourcesStep key={resourceKey} tools={tools} {...(state.analysis?.builder ? { initial: state.analysis.builder } : {})} busy={busy}
          actionLabel="Preview resource model" namePlaceholder="e.g. workload"
          onDirtyChange={setResourceDirty}
          onAnalyze={scope => void act("Preparing the resource model…", async () => {
            const next = await tools.startV2(scope, state.sessionId);
            accept(next);
            setDrafts({});
            setRefinement("");
            setResourceDirty(false);
            setStage("resource-model");
          })} />
        {resourceDirty && state.sessionId && <button type="button" disabled={busy} onClick={() => {
          setResourceDirty(false);
          setResourceKey(current => current + 1);
        }}>Discard resource edits</button>}
        <section className="v2-permissions" aria-label="Model permissions">
          <h3>Separate permissions</h3>
          <p><strong>Model write:</strong> Apply uses your signed-in Azure identity to create the model.</p>
          <p><strong>Telemetry read:</strong> After creation, you can grant the model's managed identity Monitoring Reader on its signal sources.</p>
        </section>
      </>}

      {state.v2 && stage !== "resources" && stage !== "review" && !state.creation && <>
        <ModelPreview state={state} gaps={gaps} />
        {stage === "resource-model" && <>
          <div className="v2-warning" role="status"><strong>Limited context.</strong> Resource Health can show platform outages,
            but this model may miss failures in requests, background work, or other outcomes.</div>
          <div className="actions">
            <button type="button" disabled={busy} onClick={() => void navigate("resources")}>Change resources</button>
            <button type="button" disabled={busy} onClick={() => void navigate("workload")}>Add Information</button>
            <button type="button" className="primary" disabled={!canBuild} onClick={() => void build("resource-model")}>Build</button>
          </div>
        </>}
        {stage === "workload" && planning && <>
          <section className="v2-section">
            <h2>Select workload classes</h2>
            <p>Choose any classes that describe the workload. Recommendations reflect your selected resource types.</p>
            <div className="v2-choice-grid">
              {workloadOptions.map(item => {
                const checked = workloads.includes(item.workload.id);
                const changed = checked !== savedWorkloads.includes(item.workload.id);
                return <div key={item.workload.id} className="v2-choice" data-dirty={changed}
                  data-match={item.suggested ? "backed" : "unbacked"}>
                  <div className="v2-choice-heading"><label>
                    <input type="checkbox" checked={checked} disabled={busy}
                      onChange={() => setWorkloads(current => toggle(current, item.workload.id))} />
                    <strong>{item.workload.label}</strong>
                  </label>
                    {item.suggested ? <span className="v2-backed">{checked ? "Backed" : "Recommended"}</span> :
                      <span className="v2-tooltip" data-tooltip-id={item.workload.id}
                        onMouseEnter={event => {
                          const button = event.currentTarget.querySelector("button");
                          if (button) showTooltip(item.workload.id, button, "hover");
                        }}
                        onMouseLeave={() => setTooltip(current => current?.mode === "hover" ? null : current)}>
                        <button type="button" aria-expanded={tooltip?.id === item.workload.id}
                          aria-describedby={`v2-tip-${item.workload.id}`}
                          onFocus={event => showTooltip(item.workload.id, event.currentTarget, "focus")}
                          onBlur={() => setTooltip(current => current?.id === item.workload.id ? null : current)}
                          onClick={event => showTooltip(item.workload.id, event.currentTarget, "pinned")}>
                          No match
                        </button>
                        <span id={`v2-tip-${item.workload.id}`} role="tooltip" hidden={tooltip?.id !== item.workload.id}
                          style={tooltip?.id === item.workload.id ? tooltip.style : undefined}>
                          Common resource types: {(item.workload.recommendedResourceTypes ?? []).join(", ") || "No types listed."}
                        </span>
                      </span>}
                  </div>
                  <small>{item.suggested ? `Matched: ${item.matchedResourceNames.join(", ")}` :
                    "No selected resource matches this class. You can still select it."}</small>
                </div>;
              })}
            </div>
          </section>
          <section className="v2-section">
            <h2>Select outcomes</h2>
            <p>All outcomes remain available. Missing resource bindings stay visible as gaps.</p>
            <div className="v2-choice-grid">
              {outcomeOptions.filter(item => !item.outcome.tags.includes("session")).map(item => {
                const checked = outcomes.includes(item.outcome.id);
                const missing = (item.outcome.resourceRequirements ?? []).filter(requirement =>
                  !requirement.anyOf.some(type => selectedTypes.has(type)));
                return <label key={item.outcome.id} className="v2-choice"
                  data-dirty={checked !== savedOutcomes.includes(item.outcome.id)}>
                  <span className="v2-choice-heading"><span><input type="checkbox" checked={checked} disabled={busy}
                    onChange={() => setOutcomes(current => toggle(current, item.outcome.id))} />
                    <strong>{item.outcome.title}</strong></span>
                    {missing.length ? <span className="v2-unbacked">Binding missing</span> :
                      item.preferred ? <span className="v2-backed">Preferred</span> : null}
                  </span>
                  <small>{item.outcome.summary}</small>
                  {missing.map(requirement => <small key={requirement.label}>Needs {requirement.anyOf.join(" or ")}.</small>)}
                </label>;
              })}
            </div>
          </section>
          {scopeDirty && <div className="v2-warning" role="status">Update applies the highlighted choices to the model.</div>}
          <div className="actions">
            <button type="button" disabled={!canUpdate} onClick={() => void update()}>Update</button>
            <button type="button" disabled={!canBuild} onClick={() => void navigate("customize")}>Customize More</button>
            <button type="button" className="primary" disabled={!canBuild} onClick={() => void build("workload")}>Build</button>
          </div>
        </>}
        {stage === "customize" && planning && questionView && <>
          <section className="v2-section">
            <h2>Customize More</h2>
            <p>Answer the decisions that matter to your selected outcomes. Suggestions remain proposed until you update.</p>
            {scenarios.length > 0 && <div className="v2-patterns"><strong>Proposed patterns</strong>
              <ul>{scenarios.map(item => <li key={item.id}>{item.title} <small>Proposed assumption</small></li>)}</ul>
            </div>}
            {questionView.plan.activeRound.length ? questionView.plan.activeRound.map(node =>
              <Question key={node.id} node={node} recorded={planning.answers[node.decisionKey]}
                draft={drafts[node.question.id]} resources={planning.resources}
                onDraft={draft => setDrafts(current => ({ ...current, [node.question.id]: draft }))} />) :
              <p>No further questions are ready. You can build with the current gaps.</p>}
            {moreReady.length > 0 && <details>
              <summary>More ready decisions ({moreReady.length})</summary>
              {moreReady.map(node => <Question key={node.id} node={node} recorded={planning.answers[node.decisionKey]}
                draft={drafts[node.question.id]} resources={planning.resources}
                onDraft={draft => setDrafts(current => ({ ...current, [node.question.id]: draft }))} />)}
            </details>}
            {questionView.plan.blocked.length > 0 && <details>
              <summary>Waiting on earlier decisions ({questionView.plan.blocked.length})</summary>
              <ul>{questionView.plan.blocked.map(node => <li key={node.id}>{node.question.question}</li>)}</ul>
            </details>}
            {recordedNodes.length > 0 && <details>
              <summary>Recorded and previous answers ({recordedNodes.length})</summary>
              {recordedNodes.map(node => <Question key={node.id} node={node} recorded={planning.answers[node.decisionKey]}
                draft={drafts[node.question.id]} resources={planning.resources}
                onDraft={draft => setDrafts(current => ({ ...current, [node.question.id]: draft }))} />)}
            </details>}
            <label className="field v2-refinement" data-dirty={Boolean(refinement.trim())}>Refinement note (optional)
              <textarea rows={3} maxLength={2000} value={refinement} disabled={busy}
                placeholder="Describe an operational detail or a change to the model."
                onChange={event => setRefinement(event.target.value)} />
            </label>
          </section>
          {answerDirty && <div className="v2-warning" role="status">Update saves the highlighted edits and refreshes the model.</div>}
          <div className="actions">
            <button type="button" disabled={!canUpdate} onClick={() => void update()}>Update</button>
            <button type="button" disabled={busy || dirty} onClick={() => void navigate("workload")}>Back to Workload &amp; Outcomes</button>
            <button type="button" className="primary" disabled={!canBuild} onClick={() => void build("customize")}>Build</button>
          </div>
          <p className="muted">Unknown, Declined and unanswered decisions remain visible as gaps and do not block Build.</p>
        </>}
      </>}

      {stage === "review" && !state.creation && review && <>
        <section className="v2-section">
          <h2>Review before Apply</h2>
          <p>Apply writes this model to Azure. The app cannot undo the creation.</p>
          {state.v2?.baseline && <div className="v2-warning" role="status"><strong>Limited context.</strong>
            {" "}This resource-only model may miss failures in requests, background work, or other outcomes.</div>}
          <dl className="target">
            <div><dt>Model name</dt><dd>{state.target?.name}</dd></div>
            <div><dt>Resource group</dt><dd>{state.target?.resourceGroup}</dd></div>
            <div><dt>Subscription</dt><dd>{state.target?.subscriptionId}</dd></div>
            {state.target?.location && <div><dt>Region</dt><dd>{state.target.location}</dd></div>}
          </dl>
          <PlanDiagram diagram={designerDiagram(review.preview, state.analysis?.result, state.analysis?.builder)} title="Reviewed model" />
          <p><strong>Rollup:</strong> WorstOf, including Unknown.</p>
          <details open><summary>Signals and checks</summary><ul>
            {review.preview.diff.verification.map(item => <li key={`${item.entity}-${item.signal}`}>
              {review.preview.entities.find(entity => entity.name === item.entity)?.displayName ?? item.entity}: {item.signal} · {item.status}
              {item.error ? ` (${item.error})` : ""}
            </li>)}
            {state.analysis?.result?.metrics?.map(metric => {
              const sample = state.analysis?.builder.observedMetrics?.find(item =>
                item.resourceId.toLowerCase() === metric.resourceId.toLowerCase() &&
                item.metricName.toLowerCase() === metric.metricName.toLowerCase());
              return <li key={`${metric.resourceId}-${metric.metricName}-threshold`}>
                {review.preview.entities.find(entity => entity.resourceId?.toLowerCase() === metric.resourceId.toLowerCase())?.displayName ?? metric.resourceId}:
                {" "}{metric.metricName} is Unhealthy {metric.operator === "GreaterThan" ? "above" : "below"}{" "}
                {metric.threshold}{sample?.unit ? ` ${sample.unit}` : ""} (proposed threshold).
              </li>;
            })}
            {review.preview.structure === "planned" && state.analysis?.result?.plan?.flows.flatMap(flow => flow.components.map(component =>
              <li key={`${flow.name}-${component.name}-candidate`}>{flow.name} / {component.name}:
                {" "}{component.signal} (candidate; not necessarily a configured signal).</li>))}
          </ul></details>
          <details open><summary>Planned alerts</summary>
            {review.preview.plannedAlerts?.length ? <ul>{review.preview.plannedAlerts.map((alert, index) =>
              <li key={`${alert.entity}-${index}`}>{alert.entityDisplayName}: {alert.states.join(", ")} · Proposed ({sources[alert.basis]}).
                {" "}{alert.reason}</li>)}</ul> :
              <p>No alert placement has been proposed.</p>}
            <p>Apply does not create alert rules.</p>
          </details>
          {Boolean(state.analysis?.result?.plan?.decisions?.length || review.preview.delta?.length) &&
            <details><summary>Why the model changed</summary>
              <ul>
                {state.analysis?.result?.plan?.decisions?.map((decision, index) =>
                  <li key={`${decision.choice}-${index}`}><strong>{decision.choice}</strong>: {decision.reason}
                    {" "}({sources[decision.basis]})</li>)}
                {review.preview.delta?.map((change, index) =>
                  <li key={`${change.kind}-${index}`}>{change.summary} ({sources[change.basis]})</li>)}
              </ul>
            </details>}
          <details open><summary>Visible gaps</summary>
            {gaps.length ? <ul>{gaps.map((gap, index) => <li key={`${gap}-${index}`}>{gap}</li>)}</ul> :
              <p>No additional gaps are recorded.</p>}
          </details>
          <div className="v2-permissions">
            <p><strong>Model write:</strong> Your signed-in identity creates the model.</p>
            <p><strong>Telemetry read:</strong> Grant Monitoring Reader to the model identity after creation.</p>
          </div>
          <div className="v2-downloads">
            {(["plan.md", "modelspec.md", "request_for_answers.json"] as const).map(name =>
              <button type="button" key={name} disabled={busy || (name === "request_for_answers.json" && !review.preview.requestForAnswers)}
                onClick={() => void act(`Downloading ${name}…`, () => tools.download(name,
                  name === "plan.md" ? review.preview.plan : name === "modelspec.md" ? review.preview.modelspec :
                    JSON.stringify(review.preview.requestForAnswers, null, 2)))}>Download {name}</button>)}
          </div>
        </section>
        <div className="actions">
          <button type="button" disabled={busy} onClick={() => void navigate(
            state.v2?.reviewFrom && state.v2.reviewFrom !== "active" ? state.v2.reviewFrom : "resource-model",
          )}>Back</button>
          <button type="button" className="primary" disabled={busy} onClick={() => {
            if (state.sessionId) void act("Creating the model in Azure…", async () =>
              accept(await tools.createV2(state.sessionId!, review.seq, review.ledgerCount)));
          }}>Apply</button>
        </div>
      </>}
      {stage === "review" && !state.creation && !review && !operation && <button type="button" onClick={() =>
        void navigate(
          state.v2?.reviewFrom && state.v2.reviewFrom !== "active" ? state.v2.reviewFrom : "resource-model",
        )}>Back to editing</button>}

      {state.creation && <section className="v2-section">
        <h2>{state.creation.status === "created" ? "Health model created" :
          creating ? "Creating the health model" : "Creation needs attention"}</h2>
        <p>{state.creation.target?.name ?? state.target?.name}</p>
        {state.creation.error && <p role="alert" className="error">{state.creation.error}</p>}
        {state.creation.status === "created" && <>
          <p>The model is saved. Its identity needs Monitoring Reader to collect readings from its signal sources.</p>
          {Boolean(state.creation.monitoringScopes?.length) && <ul>
            {state.creation.monitoringScopes!.map(scope => {
              const access = state.creation?.monitoringAccess?.[scope];
              return <li key={scope}><code>{scope}</code> ·
                {access?.status === "confirmed" ? " Access confirmed" : ` ${access?.message ?? "Awaiting grant"}`}</li>;
            })}
          </ul>}
          <div className="actions">
            {state.creation.monitoringScopes?.some(scope => state.creation?.monitoringAccess?.[scope]?.status !== "confirmed") &&
              <button type="button" disabled={busy} onClick={() => {
                if (state.sessionId && state.proposal) void act("Granting Monitoring Reader…", async () =>
                  accept(await tools.grantMonitoring(state.sessionId!, state.proposal!.seq)));
              }}>Grant Monitoring Reader</button>}
            <button type="button" className="primary" disabled={busy} onClick={() => {
              if (state.sessionId && state.proposal) void act("Opening the model…", () =>
                tools.showModel(state.sessionId!, state.proposal!.seq));
            }}>Open model</button>
          </div>
        </>}
        {state.creation.status !== "created" && !creating && review && <button type="button" disabled={Boolean(operation) || updating} onClick={() => {
          if (state.sessionId) void act("Resuming creation…", async () =>
            accept(await tools.createV2(state.sessionId!, review.seq, review.ledgerCount)));
        }}>Retry Apply</button>}
      </section>}
      {operation && <p role="status" className="operation">{operation}</p>}
      {updating && <p role="status" className="operation">
        {latestTitle ? `Agent working: ${latestTitle}` : "The agent is updating the saved model…"}
      </p>}
      {state.failedRevision && <div className="error" role="alert">
        The update did not finish. {state.failedRevision.error?.message} Use Update to retry.
      </div>}
      {error && <div className="error" role="alert">{error}</div>}
      {pollError && <div className="error" role="alert">{pollError} <button type="button" onClick={() => setPollError("")}>Retry status</button></div>}
    </div>
    {activeRun && <AgentActivityPanel task={activeRun} label={activityLabel} />}
    </div>
  </main>;
}
