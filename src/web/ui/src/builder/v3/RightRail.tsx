import { useState } from "react";
import type {
  Analysis,
  BuilderTask,
  ExecutionStep,
  PreviewEntity,
  SteeringIntent,
  V3ActivityEvent,
} from "../types";
import { AgentActivityPanel } from "../AgentActivityPanel";
import { STEERING_CHIPS } from "./model";

export interface QueuedSteering {
  instruction: string;
  intent: SteeringIntent;
  targetNodeIds: string[];
  targetResourceIds: string[];
}

export interface RightRailProps {
  selectedEntity: PreviewEntity | null;
  activityEvents: readonly V3ActivityEvent[];
  executionSteps: readonly ExecutionStep[];
  activeTask: BuilderTask<Analysis> | undefined;
  updating: boolean;
  reopenedQuestionId: string | null;
  queuedSteer: QueuedSteering | null;
  onClearNodeScope: () => void;
  onSendSteer: (instruction: string, intent: SteeringIntent) => void;
  onEditDecision: (event: V3ActivityEvent) => void;
}

export function RightRail({
  selectedEntity,
  activityEvents,
  executionSteps,
  activeTask,
  updating,
  reopenedQuestionId,
  queuedSteer,
  onClearNodeScope,
  onSendSteer,
  onEditDecision,
}: RightRailProps) {
  const [text, setText] = useState("");

  function submit(event: React.FormEvent) {
    event.preventDefault();
    const trimmed = text.trim();
    if (!trimmed) return;
    onSendSteer(trimmed, "custom");
    setText("");
  }

  return (
    <aside className="v3-rail" aria-label="Chat steering and activity log">
      <section className="v3-chat" aria-label="Chat and Steer">
        <div className="v3-chat-head">
          <h2>Chat &amp; Steer</h2>
          {updating && <span className="v3-live-pill">Active during analysis</span>}
        </div>

        {selectedEntity && (
          <div className="v3-scope-banner" role="status">
            <span>
              Scoped to: <strong>{selectedEntity.displayName}</strong>
            </span>
            <button type="button" className="v3-btn v3-btn--xs" onClick={onClearNodeScope}>
              Clear scope
            </button>
          </div>
        )}

        <form className="v3-chat-form" onSubmit={submit}>
          <input
            type="text"
            aria-label="Steer the health model"
            maxLength={2000}
            value={text}
            placeholder={
              selectedEntity
                ? `Steer ${selectedEntity.displayName}...`
                : "Guide signals, alerts, or scope..."
            }
            onChange={event => setText(event.target.value)}
          />
          <button type="submit" className="v3-btn v3-btn--primary" disabled={!text.trim()}>
            Send
          </button>
        </form>

        <div className="v3-steer-chips" role="group" aria-label="Quick steering actions">
          {STEERING_CHIPS.map(chip => (
            <button
              key={chip.id}
              type="button"
              className="v3-btn v3-btn--xs"
              onClick={() => onSendSteer(chip.instruction, chip.intent)}
            >
              {chip.label}
            </button>
          ))}
        </div>

        {queuedSteer && (
          <div className="v3-queued-note" role="status">
            Queued while analysis runs: <strong>{queuedSteer.instruction}</strong>
          </div>
        )}
      </section>

      <section className="v3-log" aria-label="Activity and decided log">
        <div className="v3-log-head">
          <h3>Activity &amp; Decided</h3>
          <span className="v3-log-count">{activityEvents.length}</span>
        </div>

        <div className="v3-log-list">
          {activityEvents.length === 0 ? (
            <p className="v3-log-empty">
              Recorded decisions, chat steering, and gap updates appear here.
            </p>
          ) : (
            activityEvents.map(event => {
              const isReopened =
                Boolean(reopenedQuestionId) &&
                event.questionId === reopenedQuestionId &&
                event.kind === "decision" &&
                !event.replaced;
              return (
                <article
                  key={event.id}
                  className={`v3-log-item v3-log-item--${event.kind}`}
                  data-replaced={event.replaced || undefined}
                  data-reopened={isReopened || undefined}
                >
                  <div className="v3-log-item-head">
                    <span className="v3-log-kind">{event.kind}</span>
                    <span className="v3-log-seq">#{event.seq}</span>
                  </div>
                  <p className="v3-log-label">{event.label}</p>
                  <p className="v3-log-detail">{event.detail}</p>
                  {event.editable && !event.replaced && event.questionId && (
                    <div className="v3-log-actions">
                      <button
                        type="button"
                        className="v3-btn v3-btn--xs"
                        disabled={updating}
                        aria-label={`Edit ${event.label}`}
                        onClick={() => onEditDecision(event)}
                      >
                        Edit
                      </button>
                    </div>
                  )}
                </article>
              );
            })
          )}
        </div>

        {executionSteps.length > 0 && (
          <details className="v3-trace-details">
            <summary>Execution trace ({executionSteps.length})</summary>
            <ol className="v3-trace-list">
              {executionSteps.map(step => (
                <li key={step.id} data-status={step.status}>
                  <strong>{step.label}</strong>
                  <span>{step.detail}</span>
                </li>
              ))}
            </ol>
            {activeTask && activeTask.activity && activeTask.activity.length > 0 && (
              <div className="v3-agent-mini">
                <AgentActivityPanel task={activeTask} label="Agent calls" />
              </div>
            )}
          </details>
        )}
      </section>
    </aside>
  );
}
