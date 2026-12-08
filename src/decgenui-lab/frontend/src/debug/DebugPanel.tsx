import { useId, useMemo, useState } from "react";
import "./DebugPanel.css";
import type { TraceEntry } from "./trace";

export type DebugPanelProps = {
  entries: readonly TraceEntry[];
  snapshot: unknown;
  diff: unknown;
  onClear: () => void;
};

type DebugTab = "trace" | "state" | "diff";
type TraceFilter = "all" | "accepted" | "rejected";

const tabs: readonly { id: DebugTab; label: string }[] = [
  { id: "trace", label: "Live trace" },
  { id: "state", label: "State" },
  { id: "diff", label: "Diff" },
];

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
}: DebugPanelProps) {
  const instanceId = useId();
  const [activeTab, setActiveTab] = useState<DebugTab>("trace");
  const [filter, setFilter] = useState<TraceFilter>("all");
  const [selectedId, setSelectedId] = useState<number | null>(null);

  const accepted = entries.filter((entry) => entry.status === "accepted").length;
  const rejected = entries.filter((entry) => entry.status === "rejected").length;
  const visibleEntries = useMemo(
    () =>
      filter === "all"
        ? entries
        : entries.filter((entry) => entry.status === filter),
    [entries, filter],
  );
  const selected =
    visibleEntries.find((entry) => entry.id === selectedId) ??
    visibleEntries.at(-1);

  const filters: readonly { id: TraceFilter; label: string }[] = [
    { id: "all", label: `All ${entries.length}` },
    { id: "accepted", label: `Accepted ${accepted}` },
    { id: "rejected", label: `Rejected ${rejected}` },
  ];

  return (
    <section className="debug-panel" aria-label="Developer debug panel">
      <header className="debug-panel__header">
        <div>
          <h2>Protocol inspector</h2>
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
            </button>
          ))}
        </div>
        <button
          className="debug-panel__clear"
          type="button"
          onClick={onClear}
          disabled={entries.length === 0}
        >
          Clear trace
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
          <div className="debug-panel__filters" aria-label="Filter trace">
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
          <label className="debug-panel__record-selector">
            <span>Record</span>
            <select
              aria-label="Select trace record"
              value={selected?.id ?? ""}
              onChange={(event) => {
                const value = Number(event.target.value);
                setSelectedId(Number.isFinite(value) ? value : null);
              }}
              disabled={visibleEntries.length === 0}
            >
              {visibleEntries.length === 0 ? (
                <option value="">No records</option>
              ) : (
                visibleEntries.map((entry, index) => (
                  <option value={entry.id} key={entry.id}>
                    {index + 1}. {entry.title}
                  </option>
                ))
              )}
            </select>
          </label>
        </div>

        {selected ? (
          <article className="debug-panel__record" aria-label={selected.title}>
            <div className="debug-panel__record-heading">
              <div>
                <span
                  className={`debug-panel__status debug-panel__status--${selected.status}`}
                >
                  {selected.status}
                </span>
                <span className="debug-panel__protocol">
                  {selected.protocol}
                </span>
              </div>
              <h3>{selected.title}</h3>
            </div>
            <pre className="debug-panel__code" aria-label="Raw trace record">
              {selected.raw}
            </pre>
          </article>
        ) : (
          <div className="debug-panel__empty" role="status">
            No trace records yet. Generated patches and A2UI messages will
            appear here unchanged.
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
            <h3>Renderer state</h3>
          </div>
          <span>Exact snapshot</span>
        </div>
        <pre className="debug-panel__code debug-panel__code--inspector">
          {inspectJson(snapshot)}
        </pre>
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
            <h3>Health model diff</h3>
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
