import { useEffect, useId, useMemo, useRef, useState } from "react";
import { buildCatalogDocument } from "../catalog";
import type { CatalogDocument } from "../catalog";
import "./DebugPanel.css";
import { byteSizeOf, formatBytes, formatLatency, formatPayload, formatTokens, senderOf } from "./trace";
import type { TraceEntry } from "./trace";

export type DebugPanelProps = {
  entries: readonly TraceEntry[];
  snapshot: unknown;
  diff: unknown;
  onClear: () => void;
  catalog?: CatalogDocument;
  catalogVersion?: string | null;
  liveCatalogStatus?: string | null;
  onFetchLiveCatalog?: () => Promise<void> | void;
};

type DebugTab = "trace" | "state" | "catalog" | "diff";
type TraceFilter = "all" | "client" | "accepted" | "rejected";

const tabs: readonly { id: DebugTab; label: string }[] = [
  { id: "trace", label: "Conversation" },
  { id: "state", label: "State" },
  { id: "catalog", label: "Catalog" },
  { id: "diff", label: "Diff" },
];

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
}: DebugPanelProps) {
  const instanceId = useId();
  const [activeTab, setActiveTab] = useState<DebugTab>("trace");
  const [filter, setFilter] = useState<TraceFilter>("all");
  const [expandAll, setExpandAll] = useState(false);
  const [loadingCatalog, setLoadingCatalog] = useState(false);
  const feedRef = useRef<HTMLDivElement | null>(null);

  const catalogEntries = useMemo(() => Object.entries(catalog.components), [catalog]);

  const clientCount = entries.filter((entry) => senderOf(entry) === "client").length;
  const accepted = entries.filter((entry) => entry.status === "accepted").length;
  const rejected = entries.filter((entry) => entry.status === "rejected").length;

  const visibleEntries = useMemo(() => {
    if (filter === "all") return entries;
    if (filter === "client") return entries.filter((entry) => senderOf(entry) === "client");
    return entries.filter((entry) => entry.status === filter);
  }, [entries, filter]);

  useEffect(() => {
    if (activeTab !== "trace") return;
    const node = feedRef.current;
    if (node) node.scrollTop = node.scrollHeight;
  }, [activeTab, visibleEntries.length]);

  const filters: readonly { id: TraceFilter; label: string }[] = [
    { id: "all", label: `All ${entries.length}` },
    { id: "client", label: `Client ${clientCount}` },
    { id: "accepted", label: `Accepted ${accepted}` },
    { id: "rejected", label: `Rejected ${rejected}` },
  ];

  return (
    <section className="debug-panel" aria-label="Developer debug panel">
      <header className="debug-panel__header">
        <div>
          <h2>Protocol inspector</h2>
          <p className="debug-panel__subtitle">
            <span className="debug-panel__legend-server">Server (left)</span>
            {" · "}
            <span className="debug-panel__legend-client">Client (right)</span>
          </p>
        </div>
        <div className="debug-panel__totals" aria-live="polite">
          <span className="debug-panel__total debug-panel__total--accepted">
            <strong>{accepted}</strong> accepted
          </span>
          <span className="debug-panel__total debug-panel__total--rejected">
            <strong>{rejected}</strong> rejected
          </span>
        </div>
      </header>

      <div className="debug-panel__tab-row">
        <div
          className="debug-panel__tabs"
          role="tablist"
          aria-label="Debug views"
        >
          {tabs.map((tab) => (
            <button
              className="debug-panel__tab"
              id={`${instanceId}-tab-${tab.id}`}
              type="button"
              role="tab"
              aria-selected={activeTab === tab.id}
              aria-controls={`${instanceId}-panel-${tab.id}`}
              tabIndex={activeTab === tab.id ? 0 : -1}
              key={tab.id}
              onClick={() => setActiveTab(tab.id)}
            >
              {tab.label}
              {tab.id === "trace" && <span>{entries.length}</span>}
              {tab.id === "catalog" && <span>{catalogEntries.length}</span>}
            </button>
          ))}
        </div>
        <button
          className="debug-panel__clear"
          type="button"
          onClick={onClear}
          disabled={entries.length === 0}
        >
          Clear
        </button>
      </div>

      <div
        className="debug-panel__body"
        id={`${instanceId}-panel-trace`}
        role="tabpanel"
        aria-labelledby={`${instanceId}-tab-trace`}
        hidden={activeTab !== "trace"}
      >
        <div className="debug-panel__trace-toolbar">
          <div className="debug-panel__filters" aria-label="Filter messages">
            {filters.map((item) => (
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
          {visibleEntries.length > 0 && (
            <button
              type="button"
              className="debug-panel__toggle-all"
              onClick={() => setExpandAll((value) => !value)}
            >
              {expandAll ? "Collapse JSON" : "Expand JSON"}
            </button>
          )}
        </div>

        {visibleEntries.length > 0 ? (
          <div
            ref={feedRef}
            className="debug-panel__chat"
            role="log"
            aria-label="Client and server message thread"
            aria-live="polite"
          >
            {visibleEntries.map((entry, index) => {
              const sender = senderOf(entry);
              const isClient = sender === "client";
              const sizeBytes = entry.meta?.sizeBytes ?? byteSizeOf(entry.raw);
              const payload = formatPayload(entry.raw);
              const tokenLabel = formatTokens(entry.meta);

              return (
                <article
                  key={`${entry.id}-${expandAll ? "open" : "closed"}`}
                  data-sender={sender}
                  data-status={entry.status}
                  aria-label={`${isClient ? "Client" : "Server"}: ${entry.title}`}
                  className={`debug-panel__bubble debug-panel__bubble--${sender} debug-panel__bubble--${entry.status}`}
                >
                  <header className="debug-panel__bubble-meta">
                    <span className="debug-panel__sender">
                      {isClient ? "Client" : "Server"}
                    </span>
                    <div className="debug-panel__badges">
                      <span className="debug-panel__seq">#{index + 1}</span>
                      <span className="debug-panel__protocol">{entry.protocol}</span>
                      <span className={`debug-panel__status debug-panel__status--${entry.status}`}>
                        {entry.status}
                      </span>
                    </div>
                  </header>
                  <h3 className="debug-panel__bubble-title">{entry.title}</h3>
                  <div className="debug-panel__telemetry" aria-label="Message metrics">
                    <span className="debug-panel__metric">{formatBytes(sizeBytes)}</span>
                    {entry.meta?.latencyMs !== undefined && (
                      <span className="debug-panel__metric">{formatLatency(entry.meta.latencyMs)}</span>
                    )}
                    {tokenLabel && (
                      <span className="debug-panel__metric debug-panel__metric--tokens">{tokenLabel}</span>
                    )}
                  </div>
                  <details
                    className="debug-panel__payload"
                    open={expandAll || entry.status === "rejected"}
                  >
                    <summary>{payload.isJson ? "JSON payload" : "Raw payload"}</summary>
                    <pre className="debug-panel__code" aria-label="Raw trace record">
                      {payload.formatted}
                    </pre>
                  </details>
                </article>
              );
            })}
          </div>
        ) : (
          <div className="debug-panel__empty" role="status">
            No messages yet. Client requests appear on the right and server replies appear on the left.
          </div>
        )}
      </div>

      <div
        className="debug-panel__body"
        id={`${instanceId}-panel-state`}
        role="tabpanel"
        aria-labelledby={`${instanceId}-tab-state`}
        hidden={activeTab !== "state"}
      >
        <div className="debug-panel__inspector-heading">
          <div>
            <h3>Session and UI state</h3>
          </div>
          <span>Exact snapshot</span>
        </div>
        <pre className="debug-panel__code debug-panel__code--inspector">
          {inspectJson(snapshot)}
        </pre>
      </div>

      <div
        className="debug-panel__body"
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

        <ul className="debug-panel__catalog-list" aria-label="Registered UI components">
          {catalogEntries.map(([name, spec]) => {
            const props = summarizeProps(spec.props);
            return (
              <li key={name} className="debug-panel__catalog-card">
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
                <details className="debug-panel__payload">
                  <summary>JSON Schema</summary>
                  <pre className="debug-panel__code">{inspectJson(spec.props)}</pre>
                </details>
              </li>
            );
          })}
        </ul>

        <details className="debug-panel__payload debug-panel__catalog-raw">
          <summary>Full catalog JSON</summary>
          <pre className="debug-panel__code debug-panel__code--inspector">{inspectJson(catalog)}</pre>
        </details>
      </div>

      <div
        className="debug-panel__body"
        id={`${instanceId}-panel-diff`}
        role="tabpanel"
        aria-labelledby={`${instanceId}-tab-diff`}
        hidden={activeTab !== "diff"}
      >
        <div className="debug-panel__inspector-heading">
          <div>
            <h3>Model diff</h3>
          </div>
          <span>Read only</span>
        </div>
        <pre className="debug-panel__code debug-panel__code--inspector">
          {inspectJson(diff)}
        </pre>
      </div>
    </section>
  );
}

export default DebugPanel;
