import { useEffect, useState } from "react";
import type { SessionHistoryDisplayFact } from "../session";

export interface SessionHistoryProps {
  entries: readonly SessionHistoryDisplayFact[];
  dirty: boolean;
  pending: boolean;
  onRestore(entryId: string): void;
}

const statusLabels = {
  pending: "Pending",
  ready: "Ready",
  failed: "Error",
  confirmed: "Confirmed",
} as const;

function resourceName(resourceId: string) {
  return resourceId.split("/").filter(Boolean).at(-1) ?? resourceId;
}

function resultDescription(entry: SessionHistoryDisplayFact) {
  if (entry.status === "pending") return "Waiting for the assistant response.";
  if (entry.status === "failed") return entry.error ?? "The update failed.";
  if (entry.status === "confirmed") {
    return `Revision ${entry.revision} was confirmed locally.`;
  }
  return `${entry.patchCount} UI patch${entry.patchCount === 1 ? "" : "es"} ready for review.`;
}

export function SessionHistory({
  entries,
  dirty,
  pending,
  onRestore,
}: SessionHistoryProps) {
  const [restoreCandidateId, setRestoreCandidateId] = useState<string | null>(null);
  const positions = new Map(entries.map((entry, index) => [entry.id, index + 1]));
  const restoreCandidate = entries.find((entry) => entry.id === restoreCandidateId);
  const restoreCandidateNumber = restoreCandidate
    ? positions.get(restoreCandidate.id)
    : null;

  useEffect(() => {
    if (!dirty || pending) setRestoreCandidateId(null);
  }, [dirty, pending]);

  const requestRestore = (entry: SessionHistoryDisplayFact) => {
    if (pending || !entry.canRestore) return;
    if (dirty) {
      setRestoreCandidateId(entry.id);
      return;
    }
    onRestore(entry.id);
  };

  const restoreAnyway = () => {
    if (!restoreCandidate || pending) return;
    setRestoreCandidateId(null);
    onRestore(restoreCandidate.id);
  };

  return (
    <section
      className="health-history"
      aria-labelledby="health-history-title"
      data-testid="update-history"
    >
      <header className="health-history__header">
        <div>
          <span className="health-history__eyebrow">Session</span>
          <h3 id="health-history-title">Update history</h3>
        </div>
        <span className="health-history__count">
          {entries.length} update{entries.length === 1 ? "" : "s"}
        </span>
      </header>

      {pending && (
        <p className="health-history__pending" role="status">
          Restore is unavailable while an action is pending.
        </p>
      )}

      {dirty && restoreCandidate && (
        <div className="health-history__barrier" role="alert">
          <div>
            <strong>Restore update {restoreCandidateNumber}?</strong>
            <p>Your unsaved draft changes will be replaced by the submitted answers.</p>
          </div>
          <div className="health-history__barrier-actions">
            <button
              type="button"
              className="health-quiet-button"
              onClick={() => setRestoreCandidateId(null)}
            >
              Cancel
            </button>
            <button
              type="button"
              className="health-primary-button"
              onClick={restoreAnyway}
            >
              Restore anyway
            </button>
          </div>
        </div>
      )}

      {entries.length === 0 && (
        <p className="health-history__empty">
          Your first update will appear here with its assistant result.
        </p>
      )}
      <ol className="health-history__list" aria-label="Update history">
          {entries.map((entry, index) => {
            const updateNumber = index + 1;
            const parentNumber = entry.parentId ? positions.get(entry.parentId) : null;
            const confirmation = entry.kind === "confirmation";
            return (
              <li
                key={entry.id}
                className="health-history__entry"
                data-active={entry.isActive || undefined}
                data-testid="update-history-entry"
                data-entry-id={entry.id}
                data-status={entry.status}
                aria-current={entry.isActive ? "true" : undefined}
              >
                <article>
                  <header className="health-history__entry-header">
                    <div>
                      <strong>Update {updateNumber}</strong>
                      {entry.revision && <code>{entry.revision}</code>}
                    </div>
                    <span
                      className={`health-history__status health-history__status--${entry.status}`}
                    >
                      {statusLabels[entry.status]}
                    </span>
                  </header>

                  <div className="health-history__cards">
                    <section
                      className="health-history__card"
                      aria-label={`Your update ${updateNumber}`}
                    >
                      <span className="health-history__card-label">Your update</span>
                      <p className="health-history__action-copy">
                        {confirmation
                          ? `Confirmed revision ${entry.revision}.`
                          : `Submitted ${entry.resourceIds.length} resource${entry.resourceIds.length === 1 ? "" : "s"}.`}
                      </p>
                      <p className="health-history__answer">{entry.answer}</p>
                      <div className="health-history__resources" aria-label="Submitted resources">
                        {entry.resourceIds.map((resourceId) => (
                          <code key={resourceId} title={resourceId}>
                            {resourceName(resourceId)}
                          </code>
                        ))}
                      </div>
                    </section>

                    <section
                      className="health-history__card health-history__card--result"
                      aria-label={`Assistant result ${updateNumber}`}
                    >
                      <span className="health-history__card-label">Assistant result</span>
                      <strong>{statusLabels[entry.status]}</strong>
                      <p>{resultDescription(entry)}</p>
                      {entry.status === "failed" && (
                        <code className="health-history__error">{entry.error}</code>
                      )}
                    </section>
                  </div>

                  <footer className="health-history__entry-footer">
                    <span>
                      {parentNumber
                        ? `${confirmation ? "Confirmation of" : "Branch of"} update ${parentNumber}`
                        : confirmation
                          ? "Local confirmation"
                          : "Root update"}
                    </span>
                    <button
                      type="button"
                      className="health-quiet-button health-history__restore"
                      disabled={pending || !entry.canRestore}
                      aria-pressed={entry.isActive}
                      aria-label={`Restore or revise update ${updateNumber}${entry.revision ? `, revision ${entry.revision}` : ""}`}
                      onClick={() => requestRestore(entry)}
                    >
                      {entry.isActive ? "Current update" : `Restore / revise ${updateNumber}`}
                    </button>
                  </footer>
                </article>
              </li>
            );
          })}
      </ol>
    </section>
  );
}
