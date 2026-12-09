import { memo, useEffect, useId, useMemo, useRef, useState } from "react";
import type { KeyboardEvent, ReactNode } from "react";
import { formatLatency } from "../debug/trace";
import type { BuilderProgress, BuilderTurnUsage } from "./contracts";
import { shouldSendOnKey } from "./controls";
import type { ChatItem, ChatItemKind } from "./store";

/** The persistent chat rail. It stays mounted through every stage, so the timeline and the draft never reset. */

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

const JSON_TOKEN_PATTERN = /"(?:\\.|[^"\\])*"|-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?|\b(?:true|false|null)\b|[{}\[\],:]/g;
const RAINBOW_LEVELS = 6;

export type BuilderChatRailProps = {
  readonly entries: readonly ChatItem[];
  readonly revision: number;
  readonly protocolVersion: string | null;
  readonly busy: boolean;
  readonly progress: BuilderProgress | null;
  readonly progressFrames: number;
  readonly a2uiMessageCount: number;
  readonly usage: BuilderTurnUsage | null;
  readonly draft: string;
  /** False until a session exists. */
  readonly canSend: boolean;
  readonly suggestions?: readonly string[];
  onDraftChange(text: string): void;
  onSend(text: string): void;
};

type JsonSegment =
  | { readonly kind: "text"; readonly value: string }
  | { readonly kind: "json"; readonly value: string };

function formattedJson(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed.startsWith("{") && !trimmed.startsWith("[")) return null;
  try {
    return JSON.stringify(JSON.parse(trimmed), null, 2);
  } catch {
    return null;
  }
}

function jsonSegmentsOf(text: string): JsonSegment[] | null {
  const pattern = /```json[ \t]*\r?\n([\s\S]*?)```/gi;
  const segments: JsonSegment[] = [];
  let cursor = 0;
  let found = false;

  for (const match of text.matchAll(pattern)) {
    const start = match.index ?? 0;
    if (start > cursor) segments.push({ kind: "text", value: text.slice(cursor, start) });
    const json = formattedJson(match[1]);
    if (json) {
      segments.push({ kind: "json", value: json });
      found = true;
    } else {
      segments.push({ kind: "text", value: match[0] });
    }
    cursor = start + match[0].length;
  }

  if (!found) return null;
  if (cursor < text.length) segments.push({ kind: "text", value: text.slice(cursor) });
  return segments;
}

function jsonTokenOf(token: string, line: string, end: number): string {
  if (token.startsWith("\"")) {
    return /^\s*:/.test(line.slice(end)) ? "key" : "string";
  }
  if (token === "true" || token === "false") return "boolean";
  if (token === "null") return "null";
  if (/^-?\d/.test(token)) return "number";
  return "punctuation";
}

function highlightedJsonLine(line: string): ReactNode[] {
  const nodes: ReactNode[] = [];
  let cursor = 0;

  for (const match of line.matchAll(JSON_TOKEN_PATTERN)) {
    const start = match.index ?? 0;
    const token = match[0];
    if (start > cursor) nodes.push(line.slice(cursor, start));
    const end = start + token.length;
    const tokenKind = jsonTokenOf(token, line, end);
    nodes.push(
      <span className={`a2b-json-token a2b-json-token--${tokenKind}`} key={`${start}-${tokenKind}`}>
        {token}
      </span>,
    );
    cursor = end;
  }

  if (cursor < line.length) nodes.push(line.slice(cursor));
  return nodes;
}

function JsonBlock({ value }: { readonly value: string }) {
  return (
    <pre className="a2b-msg-json" aria-label="JSON content">
      {value.split("\n").map((line, lineIndex) => {
        const indentation = line.match(/^ */)?.[0].length ?? 0;
        const depth = Math.floor(indentation / 2);
        return (
          <span className="a2b-json-line" key={`${lineIndex}-${line}`}>
            <span className="a2b-json-line-number" aria-hidden="true">{lineIndex + 1}</span>
            <span className="a2b-json-guides" aria-hidden="true">
              {Array.from({ length: depth }, (_, guideIndex) => (
                <span
                  className={`a2b-json-guide a2b-json-guide--${guideIndex % RAINBOW_LEVELS}`}
                  key={guideIndex}
                />
              ))}
            </span>
            <code className="a2b-json-line-code">{highlightedJsonLine(line.slice(indentation))}</code>
          </span>
        );
      })}
    </pre>
  );
}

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
  revision,
  protocolVersion,
  busy,
  progress,
  progressFrames,
  a2uiMessageCount,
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
  const elapsedMs = useElapsedMs(busy);
  const turnCount = useMemo(() => new Set(entries.map(entry => entry.turnId)).size, [entries]);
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
    <aside className="a2b-chat" aria-labelledby={headingId}>
      <header className="a2b-chat-head">
        <h3 id={headingId} className="a2b-sr">Builder agent</h3>
        <div className="a2b-chat-identity">
          <span className={`a2b-chat-status ${busy ? "is-busy" : ""}`} aria-hidden="true" />
          <code className="a2b-chat-agent">A2UIBuilderAgent</code>
          <code className="a2b-chat-mode">A2UI {protocolVersion ?? "1.0"} · RO</code>
        </div>
        <div className="a2b-chat-counters">
          <span>rev {revision}</span>
          <span>turn {turnCount}</span>
          {usage && (
            <span className="a2b-chat-usage" data-testid="a2ui-last-usage">
              {usage.totalTokens.toLocaleString()} tok
              {" · "}
              {usage.inputTokens.toLocaleString()} in
              {" · "}
              {usage.outputTokens.toLocaleString()} out
              {" · "}
              {(usage.cachedTokens ?? 0).toLocaleString()} cached
              {" · "}
              {formatLatency(usage.latencyMs)}
            </span>
          )}
        </div>
      </header>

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
    </aside>
  );
}
