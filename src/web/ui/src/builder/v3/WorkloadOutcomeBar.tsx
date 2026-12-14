import type { SuggestedOutcome, SuggestedWorkload } from "../types";
import { PROVENANCE_INFO } from "./model";

export interface WorkloadOutcomeBarProps {
  workloads: readonly SuggestedWorkload[];
  outcomes: readonly SuggestedOutcome[];
  selectedWorkloads: readonly string[];
  selectedOutcomes: readonly string[];
  savedWorkloads: readonly string[];
  savedOutcomes: readonly string[];
  busy: boolean;
  compact?: boolean;
  onToggleWorkload: (id: string) => void;
  onToggleOutcome: (id: string) => void;
}

export function WorkloadOutcomeBar({
  workloads,
  outcomes,
  selectedWorkloads,
  selectedOutcomes,
  savedWorkloads,
  savedOutcomes,
  busy,
  compact = false,
  onToggleWorkload,
  onToggleOutcome,
}: WorkloadOutcomeBarProps) {
  if (!workloads.length && !outcomes.length) {
    return (
      <div className="v3-wo-empty">
        No dynamic workloads or outcomes are proposed yet. Run an update or steer from chat.
      </div>
    );
  }

  return (
    <div className={`v3-wo-bar${compact ? " v3-wo-bar--compact" : ""}`} aria-label="Dynamic workloads and outcomes">
      {workloads.length > 0 && (
        <div className="v3-wo-group">
          <span className="v3-wo-heading">Workloads</span>
          <div className="v3-wo-chips">
            {workloads.map(item => {
              const selected = selectedWorkloads.includes(item.id);
              const dirty = selected !== savedWorkloads.includes(item.id);
              const prov = PROVENANCE_INFO[item.provenance] ?? PROVENANCE_INFO.inferred;
              return (
                <button
                  key={item.id}
                  type="button"
                  className="v3-wo-chip"
                  aria-pressed={selected}
                  data-backed={item.backed ? "true" : "false"}
                  data-dirty={dirty || undefined}
                  disabled={busy}
                  title={`${item.rationale} Expected types: ${item.expectedResourceTypes.join(", ") || "none"}`}
                  onClick={() => onToggleWorkload(item.id)}
                >
                  <span className="v3-wo-label">{item.label}</span>
                  <span className={`v3-wo-badge ${item.backed ? "is-backed" : "is-unbacked"}`}>
                    {item.backed ? "Backed" : "Unbacked"}
                  </span>
                  {!compact && <span className={`v3-prov-dot v3-prov-dot--${prov.tone}`} title={prov.label} />}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {outcomes.length > 0 && (
        <div className="v3-wo-group">
          <span className="v3-wo-heading">Outcomes</span>
          <div className="v3-wo-chips">
            {outcomes.map(item => {
              const selected = selectedOutcomes.includes(item.id);
              const dirty = selected !== savedOutcomes.includes(item.id);
              const missing = item.missingResourceTypes ?? [];
              const prov = PROVENANCE_INFO[item.provenance] ?? PROVENANCE_INFO.inferred;
              return (
                <button
                  key={item.id}
                  type="button"
                  className="v3-wo-chip"
                  aria-pressed={selected}
                  data-backed={item.backed ? "true" : "false"}
                  data-dirty={dirty || undefined}
                  disabled={busy}
                  title={
                    missing.length
                      ? `${item.summary} Needs: ${missing.join(", ")}`
                      : item.summary
                  }
                  onClick={() => onToggleOutcome(item.id)}
                >
                  <span className="v3-wo-label">{item.label}</span>
                  <span className={`v3-wo-badge ${item.backed ? "is-backed" : "is-unbacked"}`}>
                    {item.backed ? "Backed" : missing.length ? `Needs ${missing.length}` : "Unbacked"}
                  </span>
                  {!compact && <span className={`v3-prov-dot v3-prov-dot--${prov.tone}`} title={prov.label} />}
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
