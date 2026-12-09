import { useEffect, useId, useRef } from "react";
import type { KeyboardEvent } from "react";
import { formatLatency, formatTokens } from "../debug/trace";
import type { BuilderProgress, BuilderTurnUsage } from "./contracts";
import { shouldSendOnKey } from "./controls";
import type { ChatItem } from "./store";

/** The persistent chat rail. It stays mounted through every stage, so the timeline and the draft never reset. */

export const CHAT_SUGGESTIONS: readonly string[] = [
  "Add an availability signal to the web app",
  "Set non-critical monitoring resources to Limited impact",
  "Move to review and show the diff",
];

export type BuilderChatRailProps = {
  readonly entries: readonly ChatItem[];
  readonly busy: boolean;
  readonly progress: BuilderProgress | null;
  readonly usage: BuilderTurnUsage | null;
  readonly draft: string;
  /** False until a session exists. */
  readonly canSend: boolean;
  readonly suggestions?: readonly string[];
  onDraftChange(text: string): void;
  onSend(text: string): void;
};

function progressText(progress: BuilderProgress): string {
  const parts = [progress.message];
  if (progress.round !== undefined) parts.push(`round ${progress.round}`);
  const tokens = formatTokens({ tokensIn: progress.tokensIn, tokensOut: progress.tokensOut, tokensTotal: progress.tokensTotal });
  if (tokens) parts.push(tokens);
  return parts.join(" · ");
}

export function BuilderChatRail({
  entries,
  busy,
  progress,
  usage,
  draft,
  canSend,
  suggestions = CHAT_SUGGESTIONS,
  onDraftChange,
  onSend,
}: BuilderChatRailProps) {
  const headingId = useId();
  const inputId = useId();
  const timeline = useRef<HTMLDivElement>(null);
  const disabled = busy || !canSend;
  const ready = !disabled && draft.trim().length > 0;

  useEffect(() => {
    const element = timeline.current;
    if (element) element.scrollTop = element.scrollHeight;
  }, [entries.length, busy]);

  const submit = () => {
    if (ready) onSend(draft);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (shouldSendOnKey({ key: event.key, shiftKey: event.shiftKey, isComposing: event.nativeEvent.isComposing })) {
      event.preventDefault();
      submit();
    }
  };

  return (
    <aside className="a2b-chat" aria-labelledby={headingId}>
      <header className="a2b-chat-head">
        <h3 id={headingId}>Builder agent</h3>
        <span className="a2b-muted">A2UIBuilderAgent · read-only on Azure</span>
      </header>

      <div className="a2b-chat-timeline" ref={timeline} role="log" aria-label="Model conversation" aria-live="polite">
        {entries.length === 0 && (
          <p className="a2b-muted a2b-chat-empty">
            {canSend ? "The agent reads your resources first. Ask a question or describe the workload at any time." : "Start a session to talk with the builder agent."}
          </p>
        )}
        {entries.map(entry => (
          <article key={entry.id} className={`a2b-msg a2b-msg--${entry.role}${entry.pending ? " is-pending" : ""}`}>
            <span className="a2b-msg-role">{entry.role === "user" ? "You" : "A2UIBuilderAgent"}</span>
            <p className="a2b-msg-text">{entry.text}</p>
          </article>
        ))}
        {busy && (
          <div className="a2b-chat-busy" role="status">
            <span className="a2b-dot" aria-hidden="true" />
            <span>{progress ? progressText(progress) : "Working"}</span>
          </div>
        )}
      </div>

      {!busy && usage && (
        <p className="a2b-chat-usage a2b-muted" data-testid="a2ui-last-usage">
          Last turn: {formatTokens({ tokensIn: usage.inputTokens, tokensOut: usage.outputTokens, tokensTotal: usage.totalTokens })} · {formatLatency(usage.latencyMs)}
        </p>
      )}

      <div className="a2b-suggestions" aria-label="Suggestions">
        {suggestions.map(suggestion => (
          <button key={suggestion} type="button" className="a2b-suggestion" disabled={disabled} onClick={() => onSend(suggestion)}>
            {suggestion}
          </button>
        ))}
      </div>

      <form className="a2b-composer" onSubmit={event => { event.preventDefault(); submit(); }}>
        <label className="a2b-sr" htmlFor={inputId}>Message the builder agent</label>
        <textarea
          id={inputId}
          className="a2b-input"
          rows={3}
          value={draft}
          disabled={!canSend}
          maxLength={16000}
          placeholder={canSend ? "Message the agent. Describe your workload or ask a question." : "Start a session first."}
          onChange={event => onDraftChange(event.target.value)}
          onKeyDown={onKeyDown}
        />
        <div className="a2b-composer-foot">
          <span className="a2b-muted">Enter to send · Shift+Enter for a new line</span>
          <button type="submit" className="a2b-button a2b-button--primary" disabled={!ready}>Send</button>
        </div>
      </form>
    </aside>
  );
}
