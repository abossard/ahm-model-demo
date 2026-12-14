import type { BuilderState, Preview } from "../types";
import { PROVENANCE_INFO } from "./model";

export interface ReviewDialogProps {
  state: BuilderState;
  preview: Preview;
  busy: boolean;
  onBack: () => void;
  onApply: () => void;
  onDownload: (name: "plan.md" | "modelspec.md" | "request_for_answers.json", contents: string) => void;
  onGrantMonitoring: () => void;
  onOpenModel: () => void;
}

export function ReviewDialog({
  state,
  preview,
  busy,
  onBack,
  onApply,
  onDownload,
  onGrantMonitoring,
  onOpenModel,
}: ReviewDialogProps) {
  const v3 = state.v3;
  const creation = state.creation;
  const verifiedCount = preview.diff.verification.filter(item => item.status === "verified").length;
  const openGaps = v3?.pressingGaps ?? [];
  const steering = v3?.steering ?? [];
  const decisions = (v3?.activityEvents ?? []).filter(item => item.kind === "decision" && !item.replaced);
  const provCounts = preview.entities.reduce<Record<string, number>>((acc, entity) => {
    const key = entity.provenance ?? "inferred";
    acc[key] = (acc[key] ?? 0) + 1;
    return acc;
  }, {});

  return (
    <section className="v3-review-panel" role="region" aria-label="Review and apply model">
      <header className="v3-review-head">
        <div>
          <h2>{creation?.status === "created" ? "Health model created" : "Review before Apply"}</h2>
          <p>
            {creation?.status === "created"
              ? "The model is saved in Azure. Grant Monitoring Reader so it can collect signal readings."
              : "Apply creates this health model in Azure under your signed-in identity. Open gaps do not block Apply."}
          </p>
        </div>
        {!creation && (
          <button type="button" className="v3-btn" disabled={busy} onClick={onBack}>
            Back to workspace
          </button>
        )}
      </header>

      {v3?.baseline && !creation && (
        <div className="v3-banner v3-banner--warn" role="status">
          <strong>Resource-only model.</strong> Platform availability is included, but workload outcomes and custom thresholds are not applied yet.
        </div>
      )}

      <dl className="v3-review-grid">
        <div>
          <dt>Model name</dt>
          <dd>{creation?.target?.name ?? state.target?.name ?? preview.title}</dd>
        </div>
        <div>
          <dt>Resource group</dt>
          <dd>{state.target?.resourceGroup ?? "-"}</dd>
        </div>
        <div>
          <dt>Entities &amp; links</dt>
          <dd>{preview.entities.length} entities · {preview.relationships.length} relationships</dd>
        </div>
        <div>
          <dt>Signals &amp; rollup</dt>
          <dd>{verifiedCount} verified signal(s) · WorstOf rollup including Unknown</dd>
        </div>
        <div>
          <dt>Provenance mix</dt>
          <dd className="v3-review-prov">
            {Object.entries(provCounts).map(([key, count]) => {
              const info = PROVENANCE_INFO[key as keyof typeof PROVENANCE_INFO] ?? PROVENANCE_INFO.inferred;
              return (
                <span key={key} className={`v3-prov-chip v3-prov-chip--${info.tone}`}>
                  {info.label}: {count}
                </span>
              );
            })}
          </dd>
        </div>
        <div>
          <dt>Planned alerts</dt>
          <dd>
            {preview.plannedAlerts?.length
              ? preview.plannedAlerts.map(a => `${a.entityDisplayName} (${a.states.join(", ")})`).join("; ")
              : "No alert rules proposed. Apply never creates alert rules."}
          </dd>
        </div>
        <div>
          <dt>Recorded decisions</dt>
          <dd>
            {decisions.length
              ? decisions.map(item => item.label).join(" · ")
              : "No planning decisions recorded."}
          </dd>
        </div>
        <div>
          <dt>Steering notes</dt>
          <dd>
            {steering.length
              ? steering.map(item => item.instruction || item.intent).join(" · ")
              : "No steering directives recorded."}
          </dd>
        </div>
        <div>
          <dt>Open gaps</dt>
          <dd>
            {openGaps.length > 0
              ? `${openGaps.length} open gap(s) remain tracked and do not block Apply.`
              : "No open gaps remain."}
          </dd>
        </div>
      </dl>

      <div className="v3-review-downloads">
        {(["plan.md", "modelspec.md", "request_for_answers.json"] as const).map(file => (
          <button
            key={file}
            type="button"
            className="v3-btn v3-btn--xs"
            disabled={busy || (file === "request_for_answers.json" && !preview.requestForAnswers)}
            onClick={() =>
              onDownload(
                file,
                file === "plan.md"
                  ? preview.plan
                  : file === "modelspec.md"
                    ? preview.modelspec
                    : JSON.stringify(preview.requestForAnswers, null, 2),
              )
            }
          >
            Download {file}
          </button>
        ))}
      </div>

      {creation?.error && (
        <p className="v3-banner v3-banner--error" role="alert">{creation.error}</p>
      )}

      {creation?.status === "created" ? (
        <div className="v3-review-created">
          {Boolean(creation.monitoringScopes?.length) && (
            <ul className="v3-scope-list">
              {creation.monitoringScopes!.map(scope => {
                const access = creation.monitoringAccess?.[scope];
                return (
                  <li key={scope}>
                    <code>{scope}</code> ·{" "}
                    {access?.status === "confirmed" ? "Access confirmed" : (access?.message ?? "Awaiting grant")}
                  </li>
                );
              })}
            </ul>
          )}
          <div className="v3-review-actions">
            {creation.monitoringScopes?.some(scope => creation.monitoringAccess?.[scope]?.status !== "confirmed") && (
              <button type="button" className="v3-btn" disabled={busy} onClick={onGrantMonitoring}>
                Grant Monitoring Reader
              </button>
            )}
            <button type="button" className="v3-btn v3-btn--primary" disabled={busy} onClick={onOpenModel}>
              Open model
            </button>
          </div>
        </div>
      ) : (
        <div className="v3-review-actions">
          <button type="button" className="v3-btn" disabled={busy} onClick={onBack}>
            Back
          </button>
          <button type="button" className="v3-btn v3-btn--apply" disabled={busy} onClick={onApply}>
            {creation ? "Retry Apply" : "Apply"}
          </button>
        </div>
      )}
    </section>
  );
}
