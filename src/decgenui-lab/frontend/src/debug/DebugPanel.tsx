import { useEffect, useId, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import { buildCatalogDocument } from "../catalog";
import type { CatalogDocument } from "../catalog";
import {
  clearHighlightTarget,
  isEmptyTarget,
  setHighlightTarget,
  specFromSnapshot,
  targetFromComponentType,
  targetFromRawTrace,
} from "../highlight";
import "./DebugPanel.css";
import { CollapsibleJson, JsonBlock } from "./JsonBlock";
import { byteSizeOf, formatBytes, formatLatency, formatPayload, formatTokens, senderOf } from "./trace";
import type { TraceEntry } from "./trace";

export type DebugTab = "chat" | "trace" | "state" | "catalog" | "diff";

export type LiveActivity = {
  readonly round?: number | null;
  readonly stage: string;
  readonly message: string;
  readonly elapsedMs?: number | null;
  readonly frameCount?: number;
  readonly extraMetric?: string;
};

export type PanelUsage = {
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly totalTokens: number;
  readonly latencyMs: number;
  readonly cachedTokens?: number;
  readonly reasoningTokens?: number;
};

export type ChatTabConfig = {
  readonly label?: string;
  readonly count?: number;
  readonly content: ReactNode;
};

export type DebugPanelProps = {
  entries: readonly TraceEntry[];
  snapshot: unknown;
  diff: unknown;
  onClear: () => void;
  catalog?: CatalogDocument;
  catalogVersion?: string | null;
  liveCatalogStatus?: string | null;
  onFetchLiveCatalog?: () => Promise<void> | void;
  agentName?: string;
  modeTag?: string;
  revision?: number;
  turnCount?: number;
  busy?: boolean;
  liveActivity?: LiveActivity | null;
  lastUsage?: PanelUsage | null;
  usageTestId?: string;
  chatTab?: ChatTabConfig;
  activeTab?: DebugTab;
  onTabChange?: (tab: DebugTab) => void;
  panelLabel?: string;
  testId?: string;
};

type TraceFilter = "all" | "client" | "accepted" | "rejected";

const defaultCatalog: CatalogDocument = buildCatalogDocument();

type PropSummary = {
  name: string;
  required: boolean;
  typeLabel: string;
};

function describePropSchema(schema: Record<string, unknown>): string {
  if (typeof schema.$ref === "string") return schema.$ref.split("/").pop() ?? schema.$ref;
  if (Array.isArray(schema.enum)) {
    return schema.enum.map(item => JSON.stringify(item)).join(" | ");
  }
  const type = typeof schema.type === "string" ? schema.type : "any";
  if (type === "integer" || type === "number") {
    const min = typeof schema.minimum === "number" ? schema.minimum : null;
    const max = typeof schema.maximum === "number" ? schema.maximum : null;
    if (min !== null && max !== null) return `${type} (${min}..${max})`;
    if (min !== null) return `${type} (>= ${min})`;
    if (max !== null) return `${type} (<= ${max})`;
    return type;
  }
  if (type === "array") {
    const min = typeof schema.minItems === "number" ? schema.minItems : null;
    const max = typeof schema.maxItems === "number" ? schema.maxItems : null;
    const items = schema.items && typeof schema.items === "object"
      ? describePropSchema(schema.items as Record<string, unknown>)
      : "any";
    const bounds = min !== null || max !== null ? ` (${min ?? 0}..${max ?? "*"})` : "";
    return `${items}[]${bounds}`;
  }
  if (type === "object") {
    return "object";
  }
  return type;
}

function summarizeProps(propsSchema: Record<string, unknown>): PropSummary[] {
  const properties = propsSchema.properties;
  if (!properties || typeof properties !== "object") return [];
  const required = new Set(
    Array.isArray(propsSchema.required)
      ? propsSchema.required.filter((item): item is string => typeof item === "string")
      : [],
  );
  return Object.entries(properties as Record<string, unknown>).map(([name, rawSchema]) => ({
    name,
    required: required.has(name),
    typeLabel: rawSchema && typeof rawSchema === "object"
      ? describePropSchema(rawSchema as Record<string, unknown>)
      : "any",
  }));
}

export function inspectJson(value: unknown): string {
  if (value === undefined) return "undefined";
  try {
    const result = JSON.stringify(value, null, 2);
    return result ?? String(value);
  } catch (error) {
    return `Unable to inspect value: ${
      error instanceof Error ? error.message : String(error)
    }`;
  }
}

export function DebugPanel({
  entries,
  snapshot,
  diff,
  onClear,
  catalog = defaultCatalog,
  catalogVersion = null,
  liveCatalogStatus = null,
  onFetchLiveCatalog,
  agentName = "Protocol inspector",
  modeTag,
  revision,
  turnCount,
  busy = false,
  liveActivity = null,
  lastUsage = null,
  usageTestId,
  chatTab,
  activeTab: controlledTab,
  onTabChange,
  panelLabel = "Developer debug panel",
  testId,
}: DebugPanelProps) {
  const instanceId = useId();
  const hasChatTab = Boolean(chatTab);
  const [uncontrolledTab, setUncontrolledTab] = useState<DebugTab>(hasChatTab ? "chat" : "trace");
  const [filter, setFilter] = useState<TraceFilter>("all");
  const [expandAll, setExpandAll] = useState(false);
  const [loadingCatalog, setLoadingCatalog] = useState(false);
  const feedRef = useRef<HTMLDivElement | null>(null);

  const rawTab = controlledTab ?? uncontrolledTab;
  const activeTab: DebugTab = rawTab === "chat" && !hasChatTab ? "trace" : rawTab;

  const selectTab = (tab: DebugTab) => {
    clearHighlightTarget();
    if (controlledTab === undefined) setUncontrolledTab(tab);
    onTabChange?.(tab);
  };

  const activeSpec = useMemo(() => specFromSnapshot(snapshot), [snapshot]);
  const catalogEntries = useMemo(() => Object.entries(catalog.components), [catalog]);
  const clientCount = entries.filter(entry => senderOf(entry) === "client").length;
  const accepted = entries.filter(entry => entry.status === "accepted").length;
  const rejected = entries.filter(entry => entry.status === "rejected").length;

  const visibleEntries = useMemo(() => {
    if (filter === "all") return entries;
    if (filter === "client") return entries.filter(entry => senderOf(entry) === "client");
    return entries.filter(entry => entry.status === filter);
  }, [entries, filter]);

  useEffect(() => {
    if (activeTab !== "trace") return;
    const node = feedRef.current;
    if (node) node.scrollTop = node.scrollHeight;
  }, [activeTab, visibleEntries.length, busy, liveActivity?.message]);

  const chatLabel = chatTab?.label ?? "Chat";
  const chatCount = chatTab?.count;
  const tabs = useMemo(() => {
    const list: { id: DebugTab; label: string; count?: number }[] = [];
    if (hasChatTab) list.push({ id: "chat", label: chatLabel, count: chatCount });
    list.push(
      { id: "trace", label: "Conversation", count: entries.length },
      { id: "state", label: "State" },
      { id: "catalog", label: "Catalog", count: catalogEntries.length },
      { id: "diff", label: "Diff" },
    );
    return list;
  }, [hasChatTab, chatLabel, chatCount, entries.length, catalogEntries.length]);

  const filters: readonly { id: TraceFilter; label: string }[] = [
    { id: "all", label: `All ${entries.length}` },
    { id: "client", label: `Client ${clientCount}` },
    { id: "accepted", label: `Accepted ${accepted}` },
    { id: "rejected", label: `Rejected ${rejected}` },
  ];

  const isServerRender = typeof window === "undefined";
  const snapshotJson = useMemo(
    () => (activeTab === "state" || isServerRender ? inspectJson(snapshot) : ""),
    [activeTab, isServerRender, snapshot],
  );
  const diffJson = useMemo(
    () => (activeTab === "diff" || isServerRender ? inspectJson(diff) : ""),
    [activeTab, isServerRender, diff],
  );

  return (
    <aside className="debug-panel" aria-label={panelLabel} data-testid={testId}>
      <header className="debug-panel__header">
        <div className="debug-panel__identity">
          <span className={`debug-panel__dot${busy ? " is-busy" : ""}`} aria-hidden="true" />
          <code className="debug-panel__agent">{agentName}</code>
          {modeTag && <code className="debug-panel__mode">{modeTag}</code>}
        </div>
        <div className="debug-panel__counters" aria-live="polite">
          {revision !== undefined && <span>rev {revision}</span>}
          {turnCount !== undefined && <span>turn {turnCount}</span>}
          <span className="debug-panel__total debug-panel__total--accepted">
            <strong>{accepted}</strong> accepted
          </span>
          <span className="debug-panel__total debug-panel__total--rejected">
            <strong>{rejected}</strong> rejected
          </span>
          {lastUsage && (
            <span className="debug-panel__usage" data-testid={usageTestId}>
              {lastUsage.totalTokens.toLocaleString()} tok
              {" · "}
              {lastUsage.inputTokens.toLocaleString()} in
              {" · "}
              {lastUsage.outputTokens.toLocaleString()} out
              {" · "}
              {(lastUsage.cachedTokens ?? 0).toLocaleString()} cached
              {" · "}
              {formatLatency(lastUsage.latencyMs)}
            </span>
          )}
        </div>
      </header>

      <div className="debug-panel__tab-row">
        <div className="debug-panel__tabs" role="tablist" aria-label="Debug views">
          {tabs.map(tab => (
            <button
              className="debug-panel__tab"
              id={`${instanceId}-tab-${tab.id}`}
              type="button"
              role="tab"
              aria-selected={activeTab === tab.id}
              aria-controls={`${instanceId}-panel-${tab.id}`}
              data-highlight-catalog-tab={tab.id === "catalog" ? "true" : undefined}
              tabIndex={activeTab === tab.id ? 0 : -1}
              key={tab.id}
              onClick={() => selectTab(tab.id)}
            >
              {tab.label}
              {tab.count !== undefined && <span>{tab.count}</span>}
            </button>
          ))}
        </div>
      </div>

      {chatTab && (
        <div
          className="debug-panel__chat-slot"
          id={`${instanceId}-panel-chat`}
          role="tabpanel"
          aria-labelledby={`${instanceId}-tab-chat`}
          hidden={activeTab !== "chat"}
        >
          {chatTab.content}
        </div>
      )}

      <div
        className="debug-panel__body debug-panel__body--trace"
        id={`${instanceId}-panel-trace`}
        role="tabpanel"
        aria-labelledby={`${instanceId}-tab-trace`}
        hidden={activeTab !== "trace"}
      >
        <div className="debug-panel__trace-toolbar">
          <div className="debug-panel__filters" aria-label="Filter messages">
            {filters.map(item => (
              <button
                type="button"
                className="debug-panel__filter"
                aria-pressed={filter === item.id}
                key={item.id}
                onClick={() => setFilter(item.id)}
              >
                {item.label}
              </button>
            ))}
          </div>
          <div className="debug-panel__filters">
            {visibleEntries.length > 0 && (
              <button
                type="button"
                className="debug-panel__toggle-all"
                onClick={() => setExpandAll(value => !value)}
              >
                {expandAll ? "Collapse JSON" : "Expand JSON"}
              </button>
            )}
            <button
              className="debug-panel__clear"
              type="button"
              onClick={onClear}
              disabled={entries.length === 0}
            >
              Clear
            </button>
          </div>
        </div>

        <div
          ref={feedRef}
          className="debug-panel__chat"
          role="log"
          aria-label="Client and server message thread"
          aria-live="polite"
        >
          {visibleEntries.length > 0 ? (
            visibleEntries.map((entry, index) => {
              const sender = senderOf(entry);
              const isClient = sender === "client";
              const sizeBytes = entry.meta?.sizeBytes ?? byteSizeOf(entry.raw);
              const payload = formatPayload(entry.raw);
              const tokenLabel = formatTokens(entry.meta);
              const traceTarget = entry.protocol === "patch" ? targetFromRawTrace(entry.raw, activeSpec) : null;
              const hasTraceTarget = traceTarget !== null && !isEmptyTarget(traceTarget);

              return (
                <article
                  key={entry.id}
                  data-sender={sender}
                  data-status={entry.status}
                  data-highlight-trace={hasTraceTarget ? "true" : undefined}
                  className={`debug-panel__row debug-panel__row--${sender} debug-panel__row--${entry.status}`}
                  onPointerEnter={hasTraceTarget ? () => setHighlightTarget(traceTarget) : undefined}
                  onPointerLeave={hasTraceTarget ? () => clearHighlightTarget(traceTarget) : undefined}
                >
                  <div className="debug-panel__row-meta">
                    <span className="debug-panel__sender">
                      {isClient ? "CLIENT" : "SERVER"}
                    </span>
                    <span className="debug-panel__seq">#{index + 1}</span>
                    <span className="debug-panel__protocol">{entry.protocol}</span>
                    <span className={`debug-panel__status debug-panel__status--${entry.status}`}>
                      {entry.status}
                    </span>
                    <span className="debug-panel__metric">{formatBytes(sizeBytes)}</span>
                    {entry.meta?.latencyMs !== undefined && (
                      <span className="debug-panel__metric">{formatLatency(entry.meta.latencyMs)}</span>
                    )}
                    {tokenLabel && (
                      <span className="debug-panel__metric debug-panel__metric--tokens">{tokenLabel}</span>
                    )}
                  </div>
                  <p className="debug-panel__row-title">{entry.title}</p>
                  <CollapsibleJson
                    summary={payload.isJson ? "JSON payload" : "Raw payload"}
                    value={() => payload.formatted}
                    isJson={payload.isJson}
                    defaultOpen={expandAll || entry.status === "rejected"}
                    label="Raw trace record"
                  />
                </article>
              );
            })
          ) : (
            <div className="debug-panel__empty" role="status">
              No messages yet. Client requests and server replies appear here in chronological order.
            </div>
          )}

          {busy && liveActivity && (
            <div className="debug-panel__live" role="status" aria-label="Live turn activity">
              <span className="debug-panel__dot is-busy" aria-hidden="true" />
              {liveActivity.round !== undefined && <code>r{liveActivity.round ?? "?"}</code>}
              <code className="debug-panel__live-stage">stage:{liveActivity.stage}</code>
              <code className="debug-panel__live-phase" title={liveActivity.message}>
                phase:{liveActivity.message}
              </code>
              {liveActivity.elapsedMs !== undefined && liveActivity.elapsedMs !== null && (
                <code>{liveActivity.elapsedMs.toLocaleString()} ms</code>
              )}
              {liveActivity.frameCount !== undefined && <code>frames {liveActivity.frameCount}</code>}
              {liveActivity.extraMetric && <code>{liveActivity.extraMetric}</code>}
            </div>
          )}
        </div>
      </div>

      <div
        className="debug-panel__body debug-panel__body--scroll"
        id={`${instanceId}-panel-state`}
        role="tabpanel"
        aria-labelledby={`${instanceId}-tab-state`}
        hidden={activeTab !== "state"}
      >
        <div className="debug-panel__inspector-heading">
          <h3>Session and UI state</h3>
          <span>Exact snapshot</span>
        </div>
        {(activeTab === "state" || isServerRender) && (
          snapshot === undefined ? (
            <pre className="debug-panel__code debug-panel__code--inspector">{snapshotJson}</pre>
          ) : (
            <JsonBlock value={snapshotJson} label="Session and UI state JSON" className="debug-panel__json--full" />
          )
        )}
      </div>

      <div
        className="debug-panel__body debug-panel__body--scroll"
        id={`${instanceId}-panel-catalog`}
        role="tabpanel"
        aria-labelledby={`${instanceId}-tab-catalog`}
        hidden={activeTab !== "catalog"}
      >
        <div className="debug-panel__inspector-heading">
          <div>
            <h3>Component catalog</h3>
            <p className="debug-panel__catalog-sub">
              {catalogEntries.length} components
              {catalogVersion ? ` · v ${catalogVersion.slice(0, 12)}` : ""}
              {liveCatalogStatus ? ` · ${liveCatalogStatus}` : ""}
            </p>
          </div>
          {onFetchLiveCatalog && (
            <button
              type="button"
              className="debug-panel__toggle-all"
              disabled={loadingCatalog}
              onClick={() => {
                setLoadingCatalog(true);
                Promise.resolve(onFetchLiveCatalog()).finally(() => setLoadingCatalog(false));
              }}
            >
              {loadingCatalog ? "Fetching..." : "GET /api/catalog"}
            </button>
          )}
        </div>

        {(activeTab === "catalog" || isServerRender) && (
          <>
            <ul className="debug-panel__catalog-list" aria-label="Registered UI components">
              {catalogEntries.map(([name, spec]) => {
                const props = summarizeProps(spec.props);
                const catalogTarget = targetFromComponentType(name, activeSpec);
                return (
                  <li
                    key={name}
                    tabIndex={0}
                    data-highlight-type={name}
                    onPointerEnter={() => setHighlightTarget(catalogTarget)}
                    onPointerLeave={() => clearHighlightTarget(catalogTarget)}
                    onFocus={() => setHighlightTarget(catalogTarget)}
                    onBlur={() => clearHighlightTarget(catalogTarget)}
                    className={`debug-panel__catalog-row debug-panel__catalog-row--${spec.hasChildren ? "container" : "leaf"}`}
                  >
                    <div className="debug-panel__catalog-card-head">
                      <code className="debug-panel__catalog-name">{name}</code>
                      <span className={`debug-panel__catalog-role debug-panel__catalog-role--${spec.hasChildren ? "container" : "leaf"}`}>
                        {spec.hasChildren ? "Container" : "Leaf"}
                      </span>
                    </div>
                    <p className="debug-panel__catalog-desc">{spec.description}</p>
                    {props.length > 0 && (
                      <ul className="debug-panel__catalog-props" aria-label={`${name} props`}>
                        {props.map(prop => (
                          <li key={prop.name} className="debug-panel__catalog-prop">
                            <code>
                              {prop.name}
                              {prop.required ? <span className="debug-panel__prop-req" title="required">*</span> : null}
                            </code>
                            <span>{prop.typeLabel}</span>
                          </li>
                        ))}
                      </ul>
                    )}
                    <CollapsibleJson
                      summary="JSON Schema"
                      value={() => inspectJson(spec.props)}
                      label={`${name} JSON Schema`}
                    />
                  </li>
                );
              })}
            </ul>

            <CollapsibleJson
              summary="Full catalog JSON"
              value={() => inspectJson(catalog)}
              label="Full catalog JSON"
              detailsClassName="debug-panel__payload debug-panel__catalog-raw"
            />
          </>
        )}
      </div>

      <div
        className="debug-panel__body debug-panel__body--scroll"
        id={`${instanceId}-panel-diff`}
        role="tabpanel"
        aria-labelledby={`${instanceId}-tab-diff`}
        hidden={activeTab !== "diff"}
      >
        <div className="debug-panel__inspector-heading">
          <h3>Model diff</h3>
          <span>Read only</span>
        </div>
        {(activeTab === "diff" || isServerRender) && (
          diff === null || diff === undefined ? (
            <pre className="debug-panel__code debug-panel__code--inspector">{diffJson}</pre>
          ) : (
            <JsonBlock value={diffJson} label="Model diff JSON" className="debug-panel__json--full" />
          )
        )}
      </div>
    </aside>
  );
}

export default DebugPanel;
