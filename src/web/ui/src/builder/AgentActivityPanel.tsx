import { useEffect, useMemo, useRef, useState } from "react";
import { pairToolEvents, presentActivity } from "../model/activity";
import { formatDuration, formatOffset, taskDuration } from "../model/duration";
import type { ActivityEvent } from "../model/types";
import { isRunning, type BuilderTask } from "./types";

const INLINE_PARAM_LIMIT = 420;
const tokenCounts = [
  ["inputTokens", "Input"],
  ["cachedInputTokens", "Cached input"],
  ["outputTokens", "Output"],
  ["reasoningTokens", "Reasoning"],
] as const;

type ParamEntry = readonly [key: string, value: string];

function formatParamValue(value: unknown): string {
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean" || value === null) return String(value);
  return JSON.stringify(value, null, 2);
}

function parseParameters(raw: unknown): {
  readonly entries: readonly ParamEntry[];
  readonly pretty: string;
  readonly large: boolean;
} | null {
  if (typeof raw !== "string" || !raw.trim()) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      const pretty = JSON.stringify(parsed, null, 2);
      const entries = Object.entries(parsed as Record<string, unknown>).map(
        ([key, value]): ParamEntry => [key, formatParamValue(value)],
      );
      return { entries, pretty, large: pretty.length > INLINE_PARAM_LIMIT };
    }
    const pretty = JSON.stringify(parsed, null, 2);
    return { entries: [], pretty, large: pretty.length > INLINE_PARAM_LIMIT };
  } catch {
    return { entries: [], pretty: raw, large: raw.length > INLINE_PARAM_LIMIT };
  }
}

function stepBadge(event: ActivityEvent): { readonly label: string; readonly tone: "running" | "ok" | "error" | "neutral" } {
  if (event.kind === "tool_call") {
    return event.payload.missingResult
      ? { label: "No result", tone: "error" }
      : { label: "Running", tone: "running" };
  }
  if (event.kind === "tool_result") {
    if (event.payload.ok === true) return { label: "Done", tone: "ok" };
    if (Array.isArray(event.payload.problems) && event.payload.problems.length > 0) {
      return { label: "Rejected", tone: "error" };
    }
    return { label: "Failed", tone: "error" };
  }
  if (event.kind === "result") return { label: "Accepted", tone: "ok" };
  if (event.kind === "error") return { label: "Error", tone: "error" };
  return { label: "Status", tone: "neutral" };
}

function formatBytes(size: unknown): string | null {
  if (typeof size !== "number" || !Number.isFinite(size)) return null;
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
  return `${(size / (1024 * 1024)).toFixed(1)} MB`;
}

export function AgentActivityPanel({
  task,
  label = "Agent activity",
}: {
  readonly task: BuilderTask<unknown>;
  readonly label?: string;
}) {
  const running = isRunning(task);
  const failed = task.status === "failed";
  const rawEvents = task.activity ?? [];
  const events = useMemo(() => pairToolEvents(rawEvents, !running), [rawEvents, running]);
  const [expanded, setExpanded] = useState(true);
  const listRef = useRef<HTMLOListElement>(null);

  useEffect(() => {
    if (running || failed) setExpanded(true);
  }, [running, failed, task.seq]);

  useEffect(() => {
    const scroller = listRef.current;
    if (!scroller || !running) return;
    scroller.scrollTop = scroller.scrollHeight;
  }, [events.length, running]);

  const toolCalls = rawEvents.filter(event => event.kind === "tool_call").length;
  const duration = task.createdAt && task.finishedAt
    ? taskDuration({ createdAt: task.createdAt, finishedAt: task.finishedAt }, 0)
    : null;
  const counts = tokenCounts.flatMap(([key, title]) => {
    const value = task.usage?.[key];
    return value === undefined ? [] : [{ title, value }];
  });
  const stats = [
    `${toolCalls} tool ${toolCalls === 1 ? "call" : "calls"}`,
    duration === null ? null : formatDuration(duration),
    task.usage?.totalTokens === undefined ? null : `${task.usage.totalTokens.toLocaleString()} tokens`,
  ].filter(Boolean).join(" · ");

  const latest = rawEvents.at(-1);
  const latestShown = latest ? presentActivity(latest) : null;
  const latestTool = typeof latest?.payload.name === "string" ? latest.payload.name : null;
  const startedAt = events[0] ? Date.parse(events[0].ts) : 0;

  return (
    <aside className="v2-agent-panel" aria-label={label} data-status={running ? "running" : failed ? "failed" : "done"}>
      <header className="v2-agent-panel-header">
        <div className="v2-agent-panel-title">
          <div className="v2-agent-panel-heading-row">
            <h2 className="v2-agent-panel-heading">{label}</h2>
            <span className="v2-agent-status-pill" data-tone={running ? "running" : failed ? "error" : "ok"}>
              {running ? "Working" : failed ? "Failed" : "Completed"}
            </span>
          </div>
          <small>{stats || "Starting agent run"}</small>
        </div>
        <button type="button" className="v2-agent-toggle" aria-expanded={expanded}
          onClick={() => setExpanded(current => !current)}>
          {expanded ? "Hide" : "Show"}
        </button>
      </header>

      {running && (
        <div className="v2-agent-live" role="status">
          <strong>{latestShown ? latestShown.title : "Connecting to the hosted agent…"}</strong>
          {latestTool && <code className="v2-tool-name">{latestTool}</code>}
        </div>
      )}

      {expanded && (
        <div className="v2-agent-panel-body">
          {events.length === 0 ? (
            <p className="v2-agent-empty">
              {running ? "Waiting for the first tool call from the agent…" : "No tool calls were recorded for this run."}
            </p>
          ) : (
            <ol ref={listRef} className="v2-activity-feed" aria-label="Agent steps and tool calls">
              {events.map(event => {
                const shown = presentActivity(event);
                const badge = stepBadge(event);
                const toolName = typeof event.payload.name === "string" ? event.payload.name : null;
                const params = parseParameters(event.payload.arguments);
                const detail = typeof event.payload.detail === "string" && event.payload.detail.trim()
                  ? event.payload.detail
                  : null;
                const problems = Array.isArray(event.payload.problems)
                  ? event.payload.problems.map(String)
                  : [];
                const bytes = formatBytes(event.payload.size);
                const offset = startedAt ? Math.max(0, Date.parse(event.ts) - startedAt) : 0;

                return (
                  <li key={event.seq} className="v2-activity-item" data-kind={event.kind} data-tone={badge.tone}
                    data-testid={`v2-activity-${event.seq}`}>
                    <div className="v2-activity-item-head">
                      <span className="v2-activity-badge" data-tone={badge.tone}>{badge.label}</span>
                      <span className="v2-activity-title">{shown.title}</span>
                      <span className="v2-activity-offset">{formatOffset(offset)}</span>
                    </div>
                    {toolName && (
                      <div className="v2-activity-tool-meta">
                        <code className="v2-tool-name">{toolName}</code>
                        {bytes && <small>{bytes}</small>}
                      </div>
                    )}
                    {params && (
                      params.large ? (
                        <details className="v2-activity-params-details">
                          <summary>Parameters ({params.entries.length ? `${params.entries.length} fields` : `${params.pretty.length} chars`})</summary>
                          <pre className="v2-activity-params-pre">{params.pretty}</pre>
                        </details>
                      ) : params.entries.length > 0 ? (
                        <dl className="v2-activity-params" aria-label={`Parameters for ${toolName ?? shown.title}`}>
                          {params.entries.map(([key, value]) => (
                            <div key={key}>
                              <dt>{key}</dt>
                              <dd>{value}</dd>
                            </div>
                          ))}
                        </dl>
                      ) : (
                        <pre className="v2-activity-params-pre">{params.pretty}</pre>
                      )
                    )}
                    {detail && <p className="v2-activity-detail">{detail}</p>}
                    {problems.length > 0 && (
                      <ul className="v2-activity-problems" aria-label="Validation problems">
                        {problems.map((problem, index) => <li key={index}>{problem}</li>)}
                      </ul>
                    )}
                  </li>
                );
              })}
            </ol>
          )}
          {counts.length > 0 && (
            <dl className="v2-agent-tokens" aria-label="Reported token usage">
              {counts.map(({ title, value }) => (
                <div key={title}><dt>{title}</dt><dd>{value.toLocaleString()}</dd></div>
              ))}
            </dl>
          )}
        </div>
      )}
    </aside>
  );
}
