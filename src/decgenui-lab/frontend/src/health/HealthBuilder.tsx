import { useId, useMemo, useState } from "react";
import type { FormEvent } from "react";
import type { Model, ReviewedPlan } from "../domain";
import type { SessionHistoryDisplayFact, SessionReview } from "../session";
import "./HealthBuilder.css";
import { SessionHistory } from "./SessionHistory";

export interface HealthBuilderProps {
  fixture: ReviewedPlan;
  selectedIds: readonly string[];
  answer: string;
  revision: SessionReview | null;
  history: readonly SessionHistoryDisplayFact[];
  dirty: boolean;
  confirmed: boolean;
  pending: boolean;
  error: string | null;
  onToggleResource(id: string): void;
  onSelectAll(): void;
  onAnswerChange(value: string): void;
  onPreview(): void;
  onConfirm(): void;
  onRestore(entryId: string): void;
}

type JsonRecord = Record<string, unknown>;

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function titleCase(value: string) {
  return value
    .replace(/[_-]+/g, " ")
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replace(/\b\w/g, (letter) => letter.toUpperCase());
}

function shortId(value: string) {
  const segments = value.split("/").filter(Boolean);
  return segments.length > 3 ? segments.slice(-3).join(" / ") : value;
}

function getAzureResourceId(properties: unknown) {
  if (!isRecord(properties) || !isRecord(properties.signalGroups)) return undefined;
  const azureResource = properties.signalGroups.azureResource;
  return isRecord(azureResource) && typeof azureResource.azureResourceId === "string"
    ? azureResource.azureResourceId
    : undefined;
}

function getResourceSignalCount(properties: unknown) {
  if (!isRecord(properties) || !isRecord(properties.signalGroups)) return 0;
  const azureResource = properties.signalGroups.azureResource;
  return isRecord(azureResource) && Array.isArray(azureResource.signals)
    ? azureResource.signals.length
    : 0;
}

function entityDepths(model: Model) {
  const relationships = new Map(
    model.relationships.map((relationship) => [
      relationship.properties.childEntityName,
      relationship.properties.parentEntityName,
    ]),
  );
  const cache = new Map<string, number>();

  const depthOf = (name: string, trail: Set<string>): number => {
    const cached = cache.get(name);
    if (cached !== undefined) return cached;
    if (trail.has(name)) return 0;
    const parent = relationships.get(name);
    const nextTrail = new Set(trail).add(name);
    const depth = parent && model.entities.some((entity) => entity.name === parent)
      ? depthOf(parent, nextTrail) + 1
      : 0;
    cache.set(name, depth);
    return depth;
  };

  return model.entities.reduce<Map<string, number>>((depths, entity) => {
    depths.set(entity.name, depthOf(entity.name, new Set()));
    return depths;
  }, new Map());
}

function entityKind(entity: Model["entities"][number], depth: number) {
  if (getAzureResourceId(entity.properties)) return "Resource";
  if (depth === 0) return "Health model";
  if (depth === 1) return "Flow";
  if (depth === 2) return "Component";
  return "Entity";
}

function conciseName(name: string) {
  return name.length > 27 ? `${name.slice(0, 24)}…` : name;
}

export function ModelTopology({ model }: { model: Model }) {
  const topologyId = useId().replace(/:/g, "");
  const depths = useMemo(() => entityDepths(model), [model]);
  const nodes = useMemo(() => {
    const levels = new Map<number, number>();
    const positioned = model.entities.map((entity) => {
      const depth = depths.get(entity.name) ?? 0;
      const position = entity.properties.canvasPosition;
      if (position) {
        return {
          entity,
          depth,
          x: position.x,
          y: position.y,
          fromCanvas: true,
        };
      }
      const rowIndex = levels.get(depth) ?? 0;
      levels.set(depth, rowIndex + 1);
      return {
        entity,
        depth,
        x: rowIndex * 224,
        y: depth * 166,
        fromCanvas: false,
      };
    });
    const minX = positioned.length ? Math.min(...positioned.map((node) => node.x)) : 0;
    const minY = positioned.length ? Math.min(...positioned.map((node) => node.y)) : 0;
    return positioned.map((node) => ({
      ...node,
      x: node.x - minX + 44,
      y: node.y - minY + 38,
    }));
  }, [depths, model]);

  const nodeByName = new Map(nodes.map((node) => [node.entity.name, node]));
  const nodeWidth = 188;
  const nodeHeight = 80;
  const width = Math.max(420, ...nodes.map((node) => node.x + nodeWidth + 38));
  const height = Math.max(154, ...nodes.map((node) => node.y + nodeHeight + 34));
  const levelRows = Array.from(new Set(nodes.map((node) => node.depth)))
    .sort((a, b) => a - b)
    .map((depth) => {
      const matching = nodes.filter((node) => node.depth === depth);
      return {
        depth,
        y: Math.min(...matching.map((node) => node.y)),
        label: depth === 0 ? "Outcome" : depth === 1 ? "Journey" : depth === 2 ? "Service" : "Evidence",
      };
    });

  if (model.entities.length === 0) {
    return (
      <div className="health-topology health-topology--empty">
        <p>This health model has no entities.</p>
      </div>
    );
  }

  return (
    <div className="health-topology">
      <svg
        className="health-topology__svg"
        viewBox={`0 0 ${width} ${height}`}
        role="img"
        aria-labelledby={`${topologyId}-title ${topologyId}-desc`}
      >
        <title id={`${topologyId}-title`}>Health model diagram</title>
        <desc id={`${topologyId}-desc`}>
          The diagram shows {model.entities.length} entities and {model.relationships.length} relationships.
        </desc>
        <defs>
          <pattern id={`${topologyId}-grid`} width="22" height="22" patternUnits="userSpaceOnUse">
            <path d="M 22 0 L 0 0 0 22" className="health-topology__grid-path" fill="none" />
          </pattern>
          <marker
            id={`${topologyId}-arrow`}
            viewBox="0 0 10 10"
            refX="9"
            refY="5"
            markerWidth="6"
            markerHeight="6"
            orient="auto-start-reverse"
          >
            <path d="M 0 0 L 10 5 L 0 10 z" className="health-topology__arrow" />
          </marker>
        </defs>

        <rect width={width} height={height} fill={`url(#${topologyId}-grid)`} />
        {levelRows.map((row) => (
          <g key={row.depth} aria-hidden="true">
            <line
              className="health-topology__level-line"
              x1="18"
              x2={width - 18}
              y1={row.y - 18}
              y2={row.y - 18}
            />
            <text className="health-topology__level-label" x="20" y={row.y - 27}>
              {`L${row.depth} · ${row.label}`}
            </text>
          </g>
        ))}

        <g className="health-topology__links" aria-hidden="true">
          {model.relationships.map((relationship) => {
            const parent = nodeByName.get(relationship.properties.parentEntityName);
            const child = nodeByName.get(relationship.properties.childEntityName);
            if (!parent || !child) return null;
            const startX = parent.x + nodeWidth / 2;
            const startY = parent.y + nodeHeight;
            const endX = child.x + nodeWidth / 2;
            const endY = child.y;
            const middleY = startY + (endY - startY) / 2;
            return (
              <path
                key={relationship.name}
                d={`M ${startX} ${startY} C ${startX} ${middleY}, ${endX} ${middleY}, ${endX} ${endY}`}
                markerEnd={`url(#${topologyId}-arrow)`}
              />
            );
          })}
        </g>

        <g className="health-topology__nodes">
          {nodes.map(({ entity, depth }) => {
            const node = nodeByName.get(entity.name)!;
            const kind = entityKind(entity, depth);
            const signalCount = getResourceSignalCount(entity.properties);
            const displayName = entity.properties.displayName ?? entity.name;
            const detail = getAzureResourceId(entity.properties)
              ? `${signalCount} signal${signalCount === 1 ? "" : "s"}${entity.properties.impact ? `, ${entity.properties.impact} impact` : ""}`
              : entity.properties.impact ?? "No impact value";
            return (
              <g
                key={entity.name}
                className={`health-topology__node health-topology__node--${kind.toLowerCase().replaceAll(" ", "-")}`}
                transform={`translate(${node.x} ${node.y})`}
              >
                <title>{`${displayName}: ${kind}. ${detail}`}</title>
                <rect className="health-topology__node-shadow" x="0" y="5" width={nodeWidth} height={nodeHeight} rx="12" />
                <rect className="health-topology__node-body" x="0" y="0" width={nodeWidth} height={nodeHeight} rx="12" />
                <circle className="health-topology__node-dot" cx="17" cy="18" r="4" />
                <text className="health-topology__node-kind" x="29" y="21">{kind.toUpperCase()}</text>
                <text className="health-topology__node-name" x="14" y="45">{conciseName(displayName)}</text>
                <text className="health-topology__node-detail" x="14" y="65">{conciseName(detail)}</text>
              </g>
            );
          })}
        </g>
      </svg>
      <div className="health-topology__meta" aria-hidden="true">
        <span>{model.entities.length} entities</span>
        <span>{model.relationships.length} relationships</span>
        <span>{model.signalDefinitions.length} named signals</span>
      </div>
    </div>
  );
}

function opGroup(op: string) {
  const normalized = op.toLowerCase();
  if (normalized === "add") return "add";
  if (normalized === "remove" || normalized === "delete") return "remove";
  return "change";
}

function formatValue(value: unknown) {
  if (value === undefined) return "Not provided";
  if (value === null) return "No value";
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  return JSON.stringify(value);
}

function DiffLedger({
  diff,
  inspectedId,
  onInspect,
  afterModel,
}: {
  diff: SessionReview["diff"];
  inspectedId: string | null;
  onInspect(id: string): void;
  afterModel: Model;
}) {
  const counts = diff.changes.reduce(
    (total, change) => {
      total[opGroup(change.op)] += 1;
      return total;
    },
    { add: 0, change: 0, remove: 0 },
  );
  const inspected =
    diff.changes.find((change) => change.id === inspectedId) ??
    diff.changes.find((change) => change.kind.toLowerCase() === "entity") ??
    diff.changes[0];
  const inspectedEntity = inspected
    ? afterModel.entities.find((entity) => entity.name === inspected.name)
    : undefined;
  const payload = inspected?.after ?? inspected?.before;
  const relatedChanges = inspected
    ? diff.changes.filter((change) => {
        const candidate = change.after ?? change.before;
        if (!isRecord(candidate)) return false;
        return candidate.parentEntityName === inspected.name || candidate.childEntityName === inspected.name;
      }).length
    : 0;

  return (
    <section className="health-diff" aria-labelledby="health-diff-heading">
      <div className="health-section-heading health-section-heading--compact">
        <div>
          <h4 id="health-diff-heading">Proposed changes</h4>
        </div>
        <div className="health-diff__counts" aria-label={`${counts.add} additions and ${counts.change} changes`}>
          <span className="health-diff__count health-diff__count--add"><strong>{counts.add}</strong> added</span>
          <span className="health-diff__count health-diff__count--change"><strong>{counts.change}</strong> changed</span>
          {counts.remove > 0 && (
            <span className="health-diff__count health-diff__count--remove"><strong>{counts.remove}</strong> removed</span>
          )}
        </div>
      </div>

      {diff.changes.length === 0 ? (
        <div className="health-diff__empty">The revision does not contain model changes.</div>
      ) : (
        <div className="health-diff__workspace">
          <div className="health-diff__ledger" role="group" aria-label="Revision change list">
            {diff.changes.map((change) => {
              const entity = afterModel.entities.find((candidate) => candidate.name === change.name);
              const label = entity?.properties.displayName ?? change.name;
              return (
                <button
                  type="button"
                  key={change.id}
                  className="health-change"
                  data-active={inspected?.id === change.id || undefined}
                  aria-pressed={inspected?.id === change.id}
                  onClick={() => onInspect(change.id)}
                >
                  <span className={`health-change__op health-change__op--${opGroup(change.op)}`}>
                    {opGroup(change.op) === "add" ? "+" : opGroup(change.op) === "remove" ? "−" : "Δ"}
                  </span>
                  <span className="health-change__copy">
                    <span className="health-change__label">{label}</span>
                    <span className="health-change__meta">{titleCase(change.kind)} · {titleCase(change.op)}</span>
                  </span>
                </button>
              );
            })}
          </div>

          {inspected && (
            <article className="health-inspector" aria-live="polite" aria-label={`Details for ${inspected.name}`}>
              <div className="health-inspector__header">
                <span className={`health-pill health-pill--${opGroup(inspected.op)}`}>
                  {titleCase(inspected.op)}
                </span>
                <span className="health-inspector__kind">{titleCase(inspected.kind)}</span>
              </div>
              <h5>{inspectedEntity?.properties.displayName ?? titleCase(inspected.name)}</h5>
              <code className="health-inspector__name">{inspected.name}</code>
              <p className="health-inspector__reason">{inspected.reason}</p>
              <dl className="health-inspector__facts">
                <div><dt>Impact</dt><dd>{inspectedEntity?.properties.impact ?? "No value"}</dd></div>
                <div><dt>Relationship changes</dt><dd>{relatedChanges}</dd></div>
                <div><dt>Change ID</dt><dd><code>{inspected.id}</code></dd></div>
              </dl>
              {payload !== undefined && (
                <div className="health-inspector__payload">
                  <div className="health-inspector__payload-label">
                    <span>{inspected.after !== undefined ? "Proposed value" : "Previous value"}</span>
                    <span>JSON</span>
                  </div>
                  <pre>{JSON.stringify(payload, null, 2)}</pre>
                </div>
              )}
            </article>
          )}
        </div>
      )}
    </section>
  );
}

function Evidence({ diff }: { diff: SessionReview["diff"] }) {
  const verifiedCount = diff.verification.filter(
    (item) => item.status.toLowerCase() === "verified",
  ).length;
  return (
    <section className="health-evidence" aria-labelledby="health-evidence-heading">
      <div className="health-section-heading health-section-heading--compact">
        <div>
          <h4 id="health-evidence-heading">Signal test</h4>
        </div>
        <div className="health-evidence__score" aria-label={`${verifiedCount} of ${diff.verification.length} tests passed`}>
          <strong>{verifiedCount}</strong>
          <span>/ {diff.verification.length} passed</span>
        </div>
      </div>

      {diff.verification.length > 0 && (
        <div className="health-evidence__table-wrap">
          <table className="health-evidence__table">
            <caption className="health-sr-only">Signal verification evidence</caption>
            <thead>
              <tr>
                <th scope="col">Signal / entity</th>
                <th scope="col">Evidence</th>
                <th scope="col">Result</th>
              </tr>
            </thead>
            <tbody>
              {diff.verification.map((item, index) => {
                const verified = item.status.toLowerCase() === "verified";
                return (
                  <tr key={`${item.entity}-${item.signal}-${index}`}>
                    <th scope="row">
                      <span className="health-evidence__signal">{item.signal}</span>
                      <code>{item.entity}</code>
                    </th>
                    <td><code className="health-evidence__query">{item.query}</code></td>
                    <td>
                      <span className={`health-evidence__status health-evidence__status--${verified ? "verified" : "pending"}`}>
                        <span aria-hidden="true">{verified ? "●" : "◌"}</span>
                        {verified ? "Passed" : item.status === "not_run" ? "Not run" : titleCase(item.status)}
                      </span>
                      <span className="health-evidence__value">{formatValue(item.value)}</span>
                      {item.error && <span className="health-evidence__note">{item.error}</span>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {diff.findings.length > 0 ? (
        <div className="health-findings" aria-label="Review findings">
          {diff.findings.map((finding, index) => (
            <article className="health-finding" key={`${finding.entity}-${index}`}>
              <span className="health-finding__severity">{finding.severity}</span>
              <div>
                <strong>{finding.text}</strong>
                <code>{finding.entity}</code>
              </div>
            </article>
          ))}
        </div>
      ) : (
        <p className="health-evidence__clear">The preview has no open findings.</p>
      )}
    </section>
  );
}

export function HealthBuilder({
  fixture,
  selectedIds,
  answer,
  revision,
  history,
  dirty,
  confirmed,
  pending,
  error,
  onToggleResource,
  onSelectAll,
  onAnswerChange,
  onPreview,
  onConfirm,
  onRestore,
}: HealthBuilderProps) {
  const answerId = useId();
  const answerHelpId = `${answerId}-help`;
  const [inspectedId, setInspectedId] = useState<string | null>(null);
  const selected = useMemo(() => new Set(selectedIds), [selectedIds]);
  const allSelected = fixture.resources.every((resource) => selected.has(resource.id));
  const answerMatches = answer.trim() === fixture.answer;
  const canUpdate = allSelected && Boolean(answer.trim()) && !pending;
  const canConfirm = Boolean(revision) && !pending && !confirmed && !dirty;
  const totalChanges = revision?.diff.changes.length ?? 0;
  const activeStep = revision ? 3 : allSelected ? 2 : 1;

  const handlePreview = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (canUpdate) onPreview();
  };

  return (
    <section className="health-builder" aria-labelledby="health-builder-title">
      <header className="health-builder__header">
        <div className="health-builder__title-block">
          <h2 id="health-builder-title">Health model builder</h2>
          <p>Demo plan: {fixture.title}.</p>
        </div>
        <div className="health-builder__summary" aria-label="Review summary">
          <div><span>Resources</span><strong>{selectedIds.length}<small> / {fixture.resources.length}</small></strong></div>
          <div><span>Proposed entities</span><strong>{revision ? fixture.after.entities.length : "Pending"}</strong></div>
          <div><span>Changes</span><strong>{revision ? totalChanges : "Pending"}</strong></div>
          <div className={`health-builder__state${confirmed && !dirty && !pending ? " health-builder__state--confirmed" : ""}`}>
            <span className="health-builder__state-dot" aria-hidden="true" />
            {pending
              ? "Action pending"
              : dirty
                ? "Unsaved draft"
                : confirmed
                  ? "Confirmed locally"
                  : revision
                    ? "Ready for review"
                    : "Draft revision"}
          </div>
        </div>
      </header>

      <SessionHistory
        entries={history}
        dirty={dirty}
        pending={pending}
        onRestore={onRestore}
      />

      <ol className="health-journey">
        <li className="health-step" data-current={activeStep === 1 || undefined}>
          <div className="health-step__rail" aria-hidden="true"><span>01</span></div>
          <div className="health-step__body">
            <div className="health-section-heading">
              <div>
                <h3 className="health-step__title">Select resources</h3>
                <p>Select the Azure resources for this health model.</p>
              </div>
              <div className="health-selection-actions">
                <span>{selectedIds.length} of {fixture.resources.length} selected</span>
                <button
                  type="button"
                  className="health-text-button"
                  onClick={onSelectAll}
                  disabled={pending}
                  aria-describedby="health-select-all-help"
                >
                  {allSelected ? "Clear selection" : "Select all"}
                </button>
              </div>
            </div>

            <fieldset className="health-resource-fieldset" disabled={pending}>
              <legend className="health-sr-only">Resources in scope</legend>
              <div className="health-resource-grid">
                {fixture.resources.map((resource) => {
                  const checked = selected.has(resource.id);
                  const resourceType = resource.id.split("/").slice(-2, -1)[0] || "Azure resource";
                  return (
                    <label
                      className="health-resource"
                      data-selected={checked || undefined}
                      key={resource.id}
                    >
                      <input
                        type="checkbox"
                        aria-label={`Select ${resource.label}`}
                        checked={checked}
                        onChange={() => onToggleResource(resource.id)}
                      />
                      <span className="health-resource__icon" aria-hidden="true">{resource.label.slice(0, 2).toUpperCase()}</span>
                      <span className="health-resource__copy">
                        <span className="health-resource__type">{titleCase(resourceType)}</span>
                        <strong>{resource.label}</strong>
                        <code title={resource.id}>{shortId(resource.id)}</code>
                      </span>
                      <span className="health-resource__state">{checked ? "Selected" : "Not selected"}</span>
                    </label>
                  );
                })}
              </div>
            </fieldset>
            <p id="health-select-all-help" className="health-step-note">
              {allSelected
                ? "You selected all resources."
                : "The demo plan uses all three resources."}
            </p>
          </div>
        </li>

        <li className="health-step" data-current={activeStep === 2 || undefined}>
          <div className="health-step__rail" aria-hidden="true"><span>02</span></div>
          <div className="health-step__body">
            <form onSubmit={handlePreview}>
              <div className="health-section-heading">
                <div>
                  <h3 className="health-step__title">Set the desired outcome</h3>
                  <p>Use the prepared answer or enter your own answer.</p>
                </div>
                <button
                  type="button"
                  className="health-quiet-button"
                  onClick={() => onAnswerChange(fixture.answer)}
                  disabled={pending || answerMatches}
                >
                  Use prepared answer
                </button>
              </div>

              <div className="health-answer">
                <div className="health-answer__label-row">
                  <label htmlFor={answerId}>Prepared answer</label>
                  <span className={answerMatches ? "health-match health-match--ready" : "health-match"}>
                    {answerMatches ? "Matches the demo plan" : "Draft"}
                  </span>
                </div>
                <textarea
                  id={answerId}
                  value={answer}
                  onChange={(event) => onAnswerChange(event.target.value)}
                  aria-describedby={answerHelpId}
                  disabled={pending}
                  rows={3}
                  spellCheck
                />
                <div className="health-answer__footer">
                  <span id={answerHelpId}>
                    {answerMatches
                      ? "The demo uses this answer to show the proposed changes."
                      : "The demo only accepts the prepared answer."}
                  </span>
                  <span aria-label={`${answer.length} characters`}>{answer.length} chars</span>
                </div>
              </div>

              {error && (
                <div className="health-alert" role="alert">
                  <strong>The action could not be completed</strong>
                  <span>{error}</span>
                </div>
              )}

              <div className="health-action-row">
                <button
                  className="health-primary-button"
                  type="submit"
                  disabled={!canUpdate}
                  aria-busy={pending}
                  data-testid="update-button"
                >
                  {pending ? "Updating revision" : "Update"}
                </button>
              </div>
            </form>
          </div>
        </li>

        <li className="health-step health-step--review" data-current={activeStep === 3 || undefined}>
          <div className="health-step__rail" aria-hidden="true"><span>03</span></div>
          <div className="health-step__body">
            <div className="health-section-heading">
              <div>
                <h3 className="health-step__title">Review the health model</h3>
                <p>Compare the entities and relationships.</p>
              </div>
              <div className="health-revision">
                {revision && <code>{revision.revision}</code>}
              </div>
            </div>

            <div className="health-comparison">
              <article className="health-model-card">
                <header>
                  <div>
                    <h4>Model now</h4>
                  </div>
                </header>
                <ModelTopology model={fixture.before} />
              </article>

              <article className="health-model-card health-model-card--after">
                <header>
                  <div>
                    <h4>Model after the changes</h4>
                  </div>
                </header>
                {revision ? (
                  <ModelTopology model={fixture.after} />
                ) : (
                  <div className="health-topology health-topology--pending" role="status">
                    <p>{pending ? "Preparing the updated review." : "Select Update to see the proposed model."}</p>
                  </div>
                )}
              </article>
            </div>

            {revision && (
              <>
                <DiffLedger
                  diff={revision.diff}
                  inspectedId={inspectedId}
                  onInspect={setInspectedId}
                  afterModel={fixture.after}
                />
                <Evidence diff={revision.diff} />
              </>
            )}

            <div className="health-confirmation">
              <div className="health-confirmation__copy">
                <strong>{confirmed ? "Review complete" : revision ? "Confirm the proposed changes" : "Preview the revision first"}</strong>
                <p>
                  {dirty && revision
                    ? "The draft changed after this review. Update it before confirming."
                    : "The lab records your decision. It does not change the live health model."}
                </p>
              </div>
              <button
                type="button"
                className="health-primary-button health-primary-button--confirm"
                onClick={onConfirm}
                disabled={!canConfirm}
                aria-busy={pending}
              >
                {confirmed ? "Confirmed" : "Confirm revision"}
              </button>
            </div>

            {confirmed && (
              <div className="health-receipt" role="status" aria-live="polite">
                <div>
                  <span className="health-receipt__label">Review receipt</span>
                  <strong>Revision confirmed locally</strong>
                  <p>
                    <code>{revision?.revision}</code>
                    <span>. Changes reviewed: {totalChanges}.</span>
                  </p>
                </div>
              </div>
            )}
          </div>
        </li>
      </ol>
    </section>
  );
}
