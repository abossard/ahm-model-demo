import { Fragment, lazy, Suspense, useId, useMemo, useState } from "react";
import type { KeyboardEvent } from "react";
import type { z } from "zod";
import { planGraphAction, planSelectAction } from "./actions";
import type { DataBinding, DiffChange, HealthComponentName, HealthDiff, Milestone, PreviewModel, Readiness } from "./contracts";
import { healthDiffSchema, milestoneSchema, previewModelSchema, readinessSchema } from "./contracts";
import {
  countDiff,
  diffOpsByEntity,
  entityNameOfChange,
  healthOf,
  kindLabelOf,
  layoutModel,
  signalCountOf,
} from "./healthGraph";
import type { DiffOp, EntityHealth, GraphNode, LayoutMode } from "./healthGraph";
import { useRuntime } from "./renderContext";
import type { NodeRenderer } from "./renderContext";
import { toText } from "./surfaceEngine";

/**
 * The four health components. Each is a read-only view of server-owned data-model paths.
 * The views take plain props, so a renderer can change its insides without touching the catalog wiring.
 *
 * Plug-in point for the nested graph canvas: replace the body of HealthModelGraph. Its props stay the same:
 * the compiled model, the diff, the selected entity, the layout mode and one onSelect(entityName) callback.
 */

// ---- shared ----

const OP_LABEL: Readonly<Record<DiffOp, string>> = { add: "Added", change: "Changed", remove: "Removed" };
const OP_GLYPH: Readonly<Record<DiffOp, string>> = { add: "+", change: "Δ", remove: "−" };

// A node card is 188 wide. The name gets the width inside both insets, about 22 characters of 13px semibold text. The clip is the hard stop for wide letters.
const NAME_INSET = 14;
const NAME_BUDGET = 22;

function truncate(text: string, length: number): string {
  return text.length > length ? `${text.slice(0, length - 1)}…` : text;
}

const onActivate = (action: () => void) => (event: KeyboardEvent) => {
  if (event.key === "Enter" || event.key === " ") {
    event.preventDefault();
    action();
  }
};

function useBound<T>(binding: DataBinding | undefined, schema: z.ZodType<T>, scope?: string): { data: T | null; path: string } {
  const runtime = useRuntime();
  const value = binding ? runtime.resolve(binding, scope) : undefined;
  const parsed = useMemo(() => (value === undefined ? null : schema.safeParse(value)), [schema, value]);
  return { data: parsed?.success ? parsed.data : null, path: binding?.["@path"] ?? "" };
}

function Unbound({ path, what }: { path: string; what: string }) {
  return <div className="a2b-unbound" role="note">No {what} at <code>{path || "(unbound)"}</code> yet.</div>;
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

// ---- model graph ----

export type HealthModelGraphProps = {
  readonly model: PreviewModel;
  readonly diff: HealthDiff | null;
  readonly selectedEntityId: string | null;
  readonly layoutMode: LayoutMode;
  onSelect(entityId: string): void;
};

const HEALTH_TEXT: Readonly<Record<EntityHealth, string>> = { healthy: "Healthy", degraded: "Degraded", unhealthy: "Unhealthy", unknown: "Not evaluated" };

/** A shape for each health state, so the state does not rest on color alone. */
function HealthGlyph({ health }: { health: EntityHealth }) {
  return (
    <g className={`a2b-glyph a2b-glyph--${health}`} aria-hidden="true">
      {health === "healthy" && (<><circle r="7" /><path d="M-3.5 0l2.5 2.5 4.5-5" /></>)}
      {health === "degraded" && (<><path d="M0-7.5L8 6.5H-8z" /><path d="M0-2v4" /></>)}
      {health === "unhealthy" && (<><path d="M0-8L8 0 0 8-8 0z" /><path d="M-3-3l6 6M3-3l-6 6" /></>)}
      {health === "unknown" && <circle r="7" strokeDasharray="3 2.5" />}
    </g>
  );
}

function EntityNode({ node, op, selected, onSelect }: { node: GraphNode; op: DiffOp | undefined; selected: boolean; onSelect(id: string): void }) {
  const { entity } = node;
  const name = entity.properties.displayName ?? entity.name;
  const health = healthOf(entity);
  const signals = signalCountOf(entity);
  const impact = entity.properties.impact;
  const kind = kindLabelOf(node.depth);
  const label = `${name}. ${kind}. ${HEALTH_TEXT[health]}. ${signals} ${signals === 1 ? "signal" : "signals"}.${impact ? ` ${impact} impact.` : ""}${op ? ` ${OP_LABEL[op]} in this draft.` : ""}`;
  const select = () => onSelect(entity.name);
  const clipId = `a2b-name-${useId().replace(/[^\w-]/g, "")}`;
  return (
    <g
      className={`a2b-node${selected ? " is-selected" : ""}${op ? ` is-${op}` : ""}`}
      transform={`translate(${node.x} ${node.y})`}
      role="button"
      tabIndex={0}
      aria-pressed={selected}
      aria-label={label}
      onClick={select}
      onKeyDown={onActivate(select)}
    >
      <title>{label}</title>
      <clipPath id={clipId}><rect x={NAME_INSET} y="36" width={node.width - 2 * NAME_INSET} height="20" /></clipPath>
      <rect className="a2b-node-box" width={node.width} height={node.height} rx="9" />
      <g transform="translate(20 22)"><HealthGlyph health={health} /></g>
      <text className="a2b-node-kind" x="36" y="26">{kind.toUpperCase()}</text>
      {op && (
        <g transform={`translate(${node.width - 12} 22)`} className={`a2b-diff-badge a2b-diff-badge--${op}`}>
          <rect x={op === "change" ? -46 : -34} y="-10" width={op === "change" ? 46 : 34} height="19" rx="9.5" />
          <text x={op === "change" ? -23 : -17} y="4" textAnchor="middle">{OP_GLYPH[op]} {op === "change" ? "edit" : op === "add" ? "new" : "del"}</text>
        </g>
      )}
      <text className="a2b-node-name" x={NAME_INSET} y="50" clipPath={`url(#${clipId})`}>{truncate(name, NAME_BUDGET)}</text>
      <text className="a2b-node-meta" x="14" y="68">{signals} {signals === 1 ? "signal" : "signals"}</text>
      {impact && (
        <g transform={`translate(${node.width - 12} 62)`} className={`a2b-impact a2b-impact--${impact}`}>
          <rect x="-66" y="-10" width="66" height="18" rx="9" />
          <text x="-33" y="3" textAnchor="middle">{impact}</text>
        </g>
      )}
    </g>
  );
}

/** The interactive SVG graph: entity cards joined by curved parent to child edges. */
export function HealthModelGraph({ model, diff, selectedEntityId, layoutMode, onSelect }: HealthModelGraphProps) {
  const layout = useMemo(() => layoutModel(model, layoutMode), [model, layoutMode]);
  const ops = useMemo(() => diffOpsByEntity(diff), [diff]);
  return (
    <div className="a2b-graph-scroll">
      <svg className="a2b-graph" viewBox={`0 0 ${layout.width} ${layout.height}`} width={layout.width} height={layout.height} role="group" aria-label="Health model graph">
        <g aria-hidden="true">
          {layout.edges.map(edge => (
            <path
              key={edge.id}
              d={edge.d}
              className={`a2b-edge${selectedEntityId !== null && (edge.from === selectedEntityId || edge.to === selectedEntityId) ? " is-active" : ""}`}
            />
          ))}
        </g>
        {layout.nodes.map(node => (
          <EntityNode key={node.id} node={node} op={ops.get(node.id)} selected={node.id === selectedEntityId} onSelect={onSelect} />
        ))}
      </svg>
    </div>
  );
}

export type HealthModelPreviewViewProps = HealthModelGraphProps & { onLayoutModeChange?(mode: LayoutMode): void };

export function HealthModelPreviewView({ onLayoutModeChange, ...graph }: HealthModelPreviewViewProps) {
  const { model, diff, layoutMode } = graph;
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
      {model.entities.length > 0 && <HealthModelGraph {...graph} />}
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

const HealthModelPreview: NodeRenderer<"HealthModelPreview"> = ({ component, scope }) => {
  const runtime = useRuntime();
  const model = useBound(component.model, previewModelSchema, scope);
  const diff = useBound(component.diff, healthDiffSchema, scope);
  const [layoutMode, setLayoutMode] = useState<LayoutMode>(component.layoutMode ?? "vertical");
  if (!model.data) return <Unbound path={model.path} what="health model" />;
  const agentSelected = component.selectedEntityId === undefined ? "" : toText(runtime.resolve(component.selectedEntityId, scope));
  return (
    <HealthModelPreviewView
      model={model.data}
      diff={diff.data}
      selectedEntityId={runtime.selectedEntityId ?? (agentSelected || null)}
      layoutMode={layoutMode}
      onLayoutModeChange={setLayoutMode}
      onSelect={id => {
        runtime.selectEntity(id);
        runtime.run(planSelectAction({
          action: component.selectAction,
          id,
          surface: runtime.surface,
          sourceComponentId: component.id,
          scopePrefix: scope,
          busy: runtime.busy,
        }));
      }}
    />
  );
};

const HealthDiffLedger: NodeRenderer<"HealthDiffLedger"> = ({ component, scope }) => {
  const runtime = useRuntime();
  const diff = useBound(component.diff, healthDiffSchema, scope);
  const model = useBound(component.model, previewModelSchema, scope);
  if (!diff.data || !model.data) return <Unbound path={diff.path} what="diff" />;
  return <HealthDiffLedgerView diff={diff.data} model={model.data} selectedEntityId={runtime.selectedEntityId} onSelectEntity={runtime.selectEntity} />;
};

// The canvas loads when a surface first holds one, so the workspace does not carry React Flow until then.
const LazyGraphCanvas = lazy(async () => ({ default: (await import("./healthGraph/HealthGraphCanvas")).HealthGraphCanvas }));

const HealthGraphCanvas: NodeRenderer<"HealthGraphCanvas"> = ({ component }) => {
  const runtime = useRuntime();
  const { surface } = runtime;
  const graph = useMemo(() => ({ components: [...surface.components.values()], dataModel: surface.dataModel }), [surface]);
  return (
    <Suspense fallback={<div className="a2b-unbound" role="status">Loading the graph…</div>}>
      <LazyGraphCanvas
        surface={graph}
        rootId={component.id}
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
