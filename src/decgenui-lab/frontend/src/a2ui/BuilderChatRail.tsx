import { memo, useEffect, useId, useRef, useState } from "react";
import type { KeyboardEvent } from "react";
import { useShallow } from "zustand/react/shallow";
import { formattedJson, JsonBlock, jsonSegmentsOf } from "../debug/JsonBlock";
import { formatLatency } from "../debug/trace";
import type { BuilderProgress } from "./contracts";
import { shouldSendOnKey } from "./controls";
import { useBuilder } from "./store";
import type { ChatItem, ChatItemKind } from "./store";

/** The persistent chat pane hosted inside the shared dense conversation rail. */

export const CHAT_SUGGESTIONS: readonly string[] = [
  "Add an availability signal to the web app",
  "Set non-critical monitoring resources to Limited impact",
  "Move to review and show the diff",
];

const COMPACT_SUGGESTIONS: Readonly<Record<string, string>> = {
  "Add an availability signal to the web app": "add-signal:web",
  "Set non-critical monitoring resources to Limited impact": "impact:limited",
  "Move to review and show the diff": "review:diff",
};

export type BuilderChatRailProps = {
  readonly entries: readonly ChatItem[];
  readonly busy: boolean;
  readonly progress: BuilderProgress | null;
  readonly progressFrames: number;
  readonly a2uiMessageCount: number;
  readonly draft: string;
  /** False until a session exists. */
  readonly canSend: boolean;
  readonly suggestions?: readonly string[];
  onDraftChange(text: string): void;
  onSend(text: string): void;
};

const ChatMessageBody = memo(function ChatMessageBody({ text }: { readonly text: string }) {
  const json = formattedJson(text);
  if (json) return <JsonBlock value={json} />;

  const segments = jsonSegmentsOf(text);
  if (!segments) return <p className="a2b-msg-text">{text}</p>;

  return (
    <div className="a2b-msg-rich">
      {segments.map((segment, index) => segment.kind === "json"
        ? <JsonBlock key={`json-${index}`} value={segment.value} />
        : <p className="a2b-msg-text" key={`text-${index}`}>{segment.value}</p>)}
    </div>
  );
});

function shortTurnId(turnId: string): string {
  return turnId.length <= 14 ? turnId : `${turnId.slice(0, 8)}…${turnId.slice(-4)}`;
}

function utcTimeOf(timestamp: string): string {
  const date = new Date(timestamp);
  return Number.isNaN(date.getTime()) ? timestamp : `${date.toISOString().slice(11, 19)}Z`;
}

function roleOf(entry: ChatItem): ChatItemKind {
  return entry.kind ?? (entry.role === "assistant" ? "agent" : "user");
}

function useElapsedMs(active: boolean): number {
  const startedAt = useRef(0);
  const [elapsed, setElapsed] = useState(0);

  useEffect(() => {
    if (!active) {
      setElapsed(0);
      return;
    }
    startedAt.current = performance.now();
    const update = () => setElapsed(Math.max(0, Math.round(performance.now() - startedAt.current)));
    update();
    const timer = window.setInterval(update, 200);
    return () => window.clearInterval(timer);
  }, [active]);

  return elapsed;
}

export function BuilderChatRail({
  entries,
  busy,
  progress,
  progressFrames,
  a2uiMessageCount,
  draft,
  canSend,
  suggestions = CHAT_SUGGESTIONS,
  onDraftChange,
  onSend,
}: BuilderChatRailProps) {
  const inputId = useId();
  const timeline = useRef<HTMLDivElement>(null);
  const disabled = busy || !canSend;
  const ready = !disabled && draft.trim().length > 0;
  const elapsedMs = useElapsedMs(busy);
  const liveElapsedMs = progress?.elapsedMs ?? elapsedMs;
  const liveFrameCount = progressFrames + a2uiMessageCount;

  useEffect(() => {
    const element = timeline.current;
    if (element) element.scrollTop = element.scrollHeight;
  }, [entries.length, busy, progress?.message, progressFrames, a2uiMessageCount]);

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
    <>
      <div className="a2b-chat-timeline" ref={timeline} role="log" aria-label="Model conversation" aria-live="polite">
        {entries.length === 0 && (
          <p className="a2b-muted a2b-chat-empty">
            {canSend ? "The agent reads your resources first. Ask a question or describe the workload at any time." : "Start a session to talk with the builder agent."}
          </p>
        )}
        {entries.map(entry => {
          const role = roleOf(entry);
          return (
            <article
              key={entry.id}
              className={`a2b-msg a2b-msg--${role}${entry.pending ? " is-pending" : ""}`}
            >
              <div className="a2b-msg-meta">
                <span className="a2b-msg-role">{role.toUpperCase()}</span>
                <span>rev {entry.revision}</span>
                <span className="a2b-msg-turn" title={entry.turnId}>{shortTurnId(entry.turnId)}</span>
                <time dateTime={entry.timestampUtc}>{utcTimeOf(entry.timestampUtc)}</time>
                {entry.pending && <span className="a2b-msg-pending">pending</span>}
                {entry.role === "assistant" && entry.usage && (
                  <span className="a2b-msg-metrics">
                    {entry.usage.inputTokens.toLocaleString()} in
                    {" / "}
                    {entry.usage.outputTokens.toLocaleString()} out
                    {" · "}
                    {(entry.usage.cachedTokens ?? 0).toLocaleString()} cached
                    {" · "}
                    {formatLatency(entry.usage.latencyMs)}
                  </span>
                )}
                {entry.role === "assistant" && entry.a2uiOps !== undefined && (
                  <span className="a2b-msg-metrics">A2UI ops {entry.a2uiOps}</span>
                )}
              </div>
              <ChatMessageBody text={entry.text} />
            </article>
          );
        })}
        {busy && (
          <div className="a2b-chat-live" role="status" aria-label="Live turn activity">
            <span className="a2b-dot" aria-hidden="true" />
            <code>r{progress?.round ?? "?"}</code>
            <code className="a2b-chat-live-stage">stage:{progress?.stage ?? "starting"}</code>
            <code className="a2b-chat-live-phase" title={progress?.message ?? "Connecting to the builder agent"}>
              phase:{progress?.message ?? "connecting"}
            </code>
            <code>{liveElapsedMs.toLocaleString()} ms</code>
            <code>frames {liveFrameCount}</code>
            <code>A2UI {a2uiMessageCount}</code>
          </div>
        )}
      </div>

      <div className="a2b-suggestions" aria-label="Suggestions">
        {suggestions.map(suggestion => (
          <button
            key={suggestion}
            type="button"
            className="a2b-suggestion"
            aria-label={suggestion}
            title={suggestion}
            disabled={disabled}
            onClick={() => onSend(suggestion)}
          >
            {COMPACT_SUGGESTIONS[suggestion] ?? suggestion}
          </button>
        ))}
      </div>

      <form className="a2b-composer" onSubmit={event => { event.preventDefault(); submit(); }}>
        <label className="a2b-sr" htmlFor={inputId}>Message the builder agent</label>
        <textarea
          id={inputId}
          className="a2b-input"
          rows={2}
          value={draft}
          disabled={!canSend}
          maxLength={16000}
          placeholder={canSend ? "Message the agent. Describe your workload or ask a question." : "Start a session first."}
          onChange={event => onDraftChange(event.target.value)}
          onKeyDown={onKeyDown}
        />
        <div className="a2b-composer-foot">
          <code className="a2b-composer-hint">⏎ send · ⇧⏎ newline</code>
          <button type="submit" className="a2b-button a2b-button--primary" disabled={!ready}>Send</button>
        </div>
      </form>
    </>
  );
}

/** Subscribes only to the chat slice so typing in the composer does not re-render the workplace or graph. */
export function BuilderChatPane() {
  const chat = useBuilder(useShallow(state => ({
    entries: state.chatHistory,
    busy: state.busy,
    progress: state.streamProgress,
    progressFrames: state.streamProgressFrames,
    a2uiMessageCount: state.liveMessages.length,
    draft: state.chatDraft,
    canSend: Boolean(state.surface),
    setChatDraft: state.setChatDraft,
    sendChat: state.sendChat,
  })));

  return (
    <BuilderChatRail
      entries={chat.entries}
      busy={chat.busy}
      progress={chat.progress}
      progressFrames={chat.progressFrames}
      a2uiMessageCount={chat.a2uiMessageCount}
      draft={chat.draft}
      canSend={chat.canSend}
      onDraftChange={chat.setChatDraft}
      onSend={text => { void chat.sendChat(text); }}
    />
  );
}
