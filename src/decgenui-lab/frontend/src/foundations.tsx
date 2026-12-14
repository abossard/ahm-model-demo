import type { Spec } from "@json-render/core";
import { useEffect, useMemo } from "react";
import type { ComponentName } from "./catalog";
import type { TraceEntry } from "./debug/trace";
import {
  clearHighlightTarget,
  setHighlightTarget,
  targetFromComponentType,
  targetFromPatch,
} from "./highlight";
import { applyPatch, checkComplete, emptySpec } from "./patches";
import type { UiPatch } from "./patches";
import { SpecCanvas } from "./registry";
import type { ActionPayload } from "./registry";

type FoundationLevel = {
  level: 1 | 2 | 3 | 4;
  shortTitle: string;
  heading: string;
  summary: string;
  rule: string;
  usedComponents: ComponentName[];
  patches: UiPatch[];
  diffPatches?: UiPatch[];
};

const level1Patches: UiPatch[] = [
  {
    op: "add",
    path: "/elements/m_latency",
    value: { type: "Metric", props: { label: "Request latency", value: "218 ms", trend: "down" } },
  },
  { op: "add", path: "/root", value: "m_latency" },
];

const level2Patches: UiPatch[] = [
  {
    op: "add",
    path: "/elements/m_latency",
    value: { type: "Metric", props: { label: "Request latency", value: "218 ms", trend: "down" } },
  },
  {
    op: "add",
    path: "/elements/m_availability",
    value: { type: "Metric", props: { label: "Availability", value: "99.9%", trend: "up" } },
  },
  {
    op: "add",
    path: "/elements/metrics_grid",
    value: { type: "LayoutGrid", props: { columns: 2 }, children: ["m_latency", "m_availability"] },
  },
  {
    op: "add",
    path: "/elements/root_card",
    value: {
      type: "Card",
      props: { title: "Orders service", description: "Containers nest leaves by string ID." },
      children: ["metrics_grid"],
    },
  },
  { op: "add", path: "/root", value: "root_card" },
];

const level3Patches: UiPatch[] = [
  {
    op: "add",
    path: "/elements/m_latency",
    value: { type: "Metric", props: { label: "Request latency", value: "218 ms", trend: "down" } },
  },
  {
    op: "add",
    path: "/elements/m_availability",
    value: { type: "Metric", props: { label: "Availability", value: "99.9%", trend: "up" } },
  },
  {
    op: "add",
    path: "/elements/m_temp",
    value: { type: "Metric", props: { label: "Temporary spike", value: "3 alerts", trend: "down" } },
  },
  {
    op: "add",
    path: "/elements/metrics_grid",
    value: {
      type: "LayoutGrid",
      props: { columns: 3 },
      children: ["m_latency", "m_availability", "m_temp"],
    },
  },
  {
    op: "add",
    path: "/elements/checks_table",
    value: {
      type: "DataTable",
      props: {
        headers: ["Component", "Signal", "State"],
        rows: [
          ["Orders API", "HTTP 5xx", "Degraded"],
          ["Orders cache", "Availability", "Healthy"],
        ],
      },
    },
  },
  {
    op: "add",
    path: "/elements/root_card",
    value: {
      type: "Card",
      props: { title: "Orders service", description: "Apply the diff below to see replace and remove." },
      children: ["metrics_grid", "checks_table"],
    },
  },
  { op: "add", path: "/root", value: "root_card" },
];

const level3DiffPatches: UiPatch[] = [
  {
    op: "replace",
    path: "/elements/m_latency",
    value: { type: "Metric", props: { label: "Request latency", value: "142 ms", trend: "up" } },
  },
  {
    op: "replace",
    path: "/elements/checks_table",
    value: {
      type: "DataTable",
      props: {
        headers: ["Component", "Signal", "State"],
        rows: [
          ["Orders API", "HTTP 5xx", "Healthy"],
          ["Orders cache", "Availability", "Healthy"],
        ],
      },
    },
  },
  {
    op: "replace",
    path: "/elements/metrics_grid",
    value: { type: "LayoutGrid", props: { columns: 2 }, children: ["m_latency", "m_availability"] },
  },
  { op: "remove", path: "/elements/m_temp" },
];

const level4Patches: UiPatch[] = [
  {
    op: "add",
    path: "/elements/m_latency",
    value: { type: "Metric", props: { label: "Request latency", value: "142 ms", trend: "up" } },
  },
  {
    op: "add",
    path: "/elements/m_availability",
    value: { type: "Metric", props: { label: "Availability", value: "99.9%", trend: "up" } },
  },
  {
    op: "add",
    path: "/elements/metrics_grid",
    value: { type: "LayoutGrid", props: { columns: 2 }, children: ["m_latency", "m_availability"] },
  },
  {
    op: "add",
    path: "/elements/checks_table",
    value: {
      type: "DataTable",
      props: {
        headers: ["Component", "Signal", "State"],
        rows: [
          ["Orders API", "HTTP 5xx", "Healthy"],
          ["Orders cache", "Availability", "Healthy"],
        ],
      },
    },
  },
  {
    op: "add",
    path: "/elements/ack_button",
    value: {
      type: "ActionButton",
      props: {
        label: "Acknowledge sample",
        actionId: "acknowledge",
        variant: "secondary",
        payload: { source: "foundations-level-4" },
      },
    },
  },
  {
    op: "add",
    path: "/elements/sample_form",
    value: {
      type: "InputForm",
      props: {
        title: "Send a typed action payload",
        description: "Submits a real request to the backend and shows the exchange in the conversation panel.",
        actionId: "acknowledge",
        submitLabel: "Send action",
        fields: [
          { name: "note", label: "Note", kind: "text", placeholder: "Check orders latency", required: true },
          { name: "priority", label: "Priority", kind: "select", options: ["low", "normal", "high"] },
        ],
      },
    },
  },
  {
    op: "add",
    path: "/elements/root_card",
    value: {
      type: "Card",
      props: { title: "Interactive workspace", description: "Controls send structured client messages back to the server." },
      children: ["metrics_grid", "checks_table", "ack_button", "sample_form"],
    },
  },
  { op: "add", path: "/root", value: "root_card" },
];

export const foundationLevels: readonly FoundationLevel[] = [
  {
    level: 1,
    shortTitle: "1. One element",
    heading: "Level 1: One element and a root",
    summary: "Start with the smallest possible UI: two JSON Patch lines. The first line adds one Metric under /elements/<id>. The second line mounts it at /root.",
    rule: "Declare an element before you mount it as /root.",
    usedComponents: ["Metric"],
    patches: level1Patches,
  },
  {
    level: 2,
    shortTitle: "2. Nest by ID",
    heading: "Level 2: Flat map, nested tree",
    summary: "Add a second Metric, group both inside a LayoutGrid, and wrap the grid in a Card. The JSON stays flat because containers list child IDs as strings.",
    rule: "Declare every child leaf before the parent container that references it.",
    usedComponents: ["Metric", "LayoutGrid", "Card"],
    patches: level2Patches,
  },
  {
    level: 3,
    shortTitle: "3. Diff & remove",
    heading: "Level 3: Incremental replace and remove",
    summary: "Instead of rebuilding the screen, the server sends small diffs. Use replace to change an existing element, and detach a child from its parent before calling remove.",
    rule: "Never remove an element while a parent still lists its ID.",
    usedComponents: ["Metric", "LayoutGrid", "Card", "DataTable"],
    patches: level3Patches,
    diffPatches: level3DiffPatches,
  },
  {
    level: 4,
    shortTitle: "4. Server actions",
    heading: "Level 4: Send actions back to the server",
    summary: "ActionButton and InputForm close the loop. Clicking a button or submitting a form sends a Client message to the server, which answers with a receipt or new patches.",
    rule: "Rendered controls send typed payloads; the server validates every turn.",
    usedComponents: ["Metric", "LayoutGrid", "Card", "DataTable", "ActionButton", "InputForm"],
    patches: level4Patches,
  },
];

function buildSpec(patches: readonly UiPatch[]): Spec {
  const spec = patches.reduce(applyPatch, emptySpec());
  checkComplete(spec);
  return spec;
}

export function buildFoundationSpec(levelIndex: number, diffApplied: boolean): Spec {
  const current = foundationLevels[levelIndex] ?? foundationLevels[0];
  const base = buildSpec(current.patches);
  const next = current.level === 3 && diffApplied && current.diffPatches
    ? current.diffPatches.reduce(applyPatch, base)
    : base;
  checkComplete(next);
  return next;
}

export const foundationSpec = buildFoundationSpec(0, false);

type TreeRow = {
  readonly id: string;
  readonly type: string;
  readonly prefix: string;
};

function buildTreeRows(spec: Spec, id: string, prefix = ""): TreeRow[] {
  const element = spec.elements[id];
  if (!element) return [];
  return [
    { id, type: element.type, prefix },
    ...(element.children ?? []).flatMap(child => buildTreeRows(spec, child, `${prefix}  `)),
  ];
}

export function Foundations({
  levelIndex,
  diffApplied,
  notice,
  onSelectLevel,
  onToggleDiff,
  onRecord,
  onAction,
  onOpenSession,
}: {
  levelIndex: number;
  diffApplied: boolean;
  notice?: string | null;
  onSelectLevel(index: number): void;
  onToggleDiff(applied: boolean): void;
  onRecord(entry: Omit<TraceEntry, "id">): void;
  onAction?(actionId: string, payload?: ActionPayload): void;
  onOpenSession(): void;
}) {
  const current = foundationLevels[levelIndex] ?? foundationLevels[0];
  const baseSpec = useMemo(() => buildSpec(current.patches), [current]);
  const activeSpec = useMemo(
    () => buildFoundationSpec(levelIndex, diffApplied),
    [levelIndex, diffApplied],
  );
  const treeRows = useMemo(
    () => buildTreeRows(activeSpec, activeSpec.root),
    [activeSpec],
  );

  useEffect(() => () => clearHighlightTarget(), [levelIndex, diffApplied]);

  function selectLevel(nextIndex: number) {
    onSelectLevel(nextIndex);
  }

  function traceCurrentLevel() {
    const patches = current.level === 3 && diffApplied && current.diffPatches
      ? current.diffPatches
      : current.patches;
    onRecord({
      sender: "client",
      protocol: "system",
      status: "sent",
      title: `Request ${current.shortTitle}`,
      raw: JSON.stringify({ level: current.level, mode: diffApplied ? "incremental-diff" : "initial-tree" }),
    });
    onRecord({
      sender: "server",
      protocol: "patch",
      status: "accepted",
      title: `Level ${current.level}: ${patches.length} RFC 6902 patches`,
      raw: JSON.stringify(patches),
    });
  }

  function applyLevel3Diff() {
    if (!current.diffPatches || diffApplied) return;
    onToggleDiff(true);
    onRecord({
      sender: "client",
      protocol: "action",
      status: "sent",
      title: "Apply incremental diff (replace + remove)",
      raw: JSON.stringify({ actionId: "apply-sample-diff", level: 3 }),
    });
    onRecord({
      sender: "server",
      protocol: "patch",
      status: "accepted",
      title: `Incremental diff (${current.diffPatches.length} patches: replace + remove)`,
      raw: JSON.stringify(current.diffPatches),
    });
  }

  function resetLevel3Diff() {
    onToggleDiff(false);
  }

  const displayedPatches = current.level === 3 && diffApplied && current.diffPatches
    ? current.diffPatches
    : current.patches;

  const elementCount = Object.keys(activeSpec.elements).length;

  return (
    <section className="foundations" aria-labelledby="foundations-heading">
      <div className="lesson-chrome">
        <div className="lesson-topbar">
          <nav className="foundation-stepper" aria-label="Foundation levels">
            {foundationLevels.map((item, index) => (
              <button
                key={item.level}
                type="button"
                className={`stepper-step ${index === levelIndex ? "stepper-step--active" : ""}`}
                aria-current={index === levelIndex ? "step" : undefined}
                onClick={() => selectLevel(index)}
              >
                {item.shortTitle}
              </button>
            ))}
          </nav>
          <button type="button" className="button button-quiet" onClick={traceCurrentLevel}>
            Log in chat
          </button>
        </div>

        <div className="lesson-guide" data-testid="foundation-lesson">
          <h2 id="foundations-heading">{current.heading}</h2>
          <p className="lesson-summary">{current.summary}</p>
          <p className="lesson-meta">
            <span className="lesson-rule"><strong>Rule:</strong> {current.rule}</span>
            <span className="lesson-components">
              Catalog used:{" "}
              {current.usedComponents.map(name => {
                const target = targetFromComponentType(name, activeSpec);
                return (
                  <code
                    key={name}
                    tabIndex={0}
                    data-highlight-type={name}
                    onPointerEnter={() => setHighlightTarget(target)}
                    onPointerLeave={() => clearHighlightTarget(target)}
                    onFocus={() => setHighlightTarget(target)}
                    onBlur={() => clearHighlightTarget(target)}
                  >
                    {name}
                  </code>
                );
              })}
            </span>
          </p>
        </div>
      </div>

      {/* Cause-and-effect split: dark wire protocol (left) directly drives the light UI specimen stage (right). */}
      <div className="teach-split">
        <section className="wire-pane" aria-label="Wire protocol input">
          <header className="pane-bar pane-bar--wire">
            <span className="pane-role">Wire input · Server sends</span>
            <span className="pane-meta">{displayedPatches.length} RFC 6902 {displayedPatches.length === 1 ? "op" : "ops"}</span>
          </header>

          <ol className="patch-list" aria-label="Foundation RFC 6902 patches">
            {displayedPatches.map((patch, index) => {
              const target = targetFromPatch(patch, activeSpec, baseSpec);
              return (
                <li
                  key={index}
                  tabIndex={0}
                  className={`patch-row patch-row--${patch.op}`}
                  data-highlight-element={target.elementIds[0]}
                  data-highlight-type={target.componentTypes[0]}
                  onPointerEnter={() => setHighlightTarget(target)}
                  onPointerLeave={() => clearHighlightTarget(target)}
                  onFocus={() => setHighlightTarget(target)}
                  onBlur={() => clearHighlightTarget(target)}
                >
                  <span className={`patch-op patch-op--${patch.op}`}>{patch.op}</span>
                  <code>{JSON.stringify(patch)}</code>
                </li>
              );
            })}
          </ol>

          <details className="wire-tree" open>
            <summary>Resulting element tree ({elementCount} {elementCount === 1 ? "element" : "elements"})</summary>
            <pre aria-label="Foundation element tree">
              {treeRows.map(row => {
                const target = { elementIds: [row.id], componentTypes: [row.type] };
                return (
                  <span
                    key={row.id}
                    tabIndex={0}
                    className="wire-tree__row"
                    data-highlight-element={row.id}
                    data-highlight-type={row.type}
                    onPointerEnter={() => setHighlightTarget(target)}
                    onPointerLeave={() => clearHighlightTarget(target)}
                    onFocus={() => setHighlightTarget(target)}
                    onBlur={() => clearHighlightTarget(target)}
                  >
                    {`${row.prefix}${row.id}  ${row.type}`}
                  </span>
                );
              })}
            </pre>
          </details>
        </section>

        <section className="ui-stage" aria-label="Rendered UI specimen" data-testid="foundation-preview">
          <header className="stage-bar">
            <div className="stage-bar__left">
              <span className="stage-dots" aria-hidden="true"><i /><i /><i /></span>
              <span className="stage-title">Rendered UI · Subject</span>
            </div>
            <div className="stage-bar__right">
              {current.level === 3 && (
                <>
                  <button
                    type="button"
                    className="stage-btn stage-btn--primary"
                    disabled={diffApplied}
                    onClick={applyLevel3Diff}
                  >
                    Apply live diff (replace + remove)
                  </button>
                  <button
                    type="button"
                    className="stage-btn"
                    disabled={!diffApplied}
                    onClick={resetLevel3Diff}
                  >
                    Reset Level 3
                  </button>
                </>
              )}
              <span className="stage-pill">root: {activeSpec.root}</span>
            </div>
          </header>

          <div className="stage-canvas">
            <SpecCanvas
              spec={activeSpec}
              onAction={current.level === 4 ? onAction : undefined}
            />
          </div>

          {/* Fixed-height footer reserves status space so clicking Send action never causes layout shift (CLS = 0). */}
          <footer className="stage-footer" role="status" aria-live="polite">
            {notice
              ? <span className="stage-status stage-status--ok">{notice}</span>
              : <span className="stage-status">
                  {current.level === 4
                    ? "Try Acknowledge sample or Send action to watch the Client and Server messages."
                    : current.level === 3
                      ? (diffApplied
                        ? "Applied 4 diff patches: replaced metric and table, detached and removed the alert metric."
                        : "Select Apply live diff above to update Latency, update the table, and remove the third metric.")
                      : `Showing ${elementCount} rendered ${elementCount === 1 ? "component" : "components"} from the patches on the left.`}
                </span>}
          </footer>
        </section>
      </div>

      <div className="foundation-nav-footer">
        <button
          type="button"
          className="button button-quiet"
          disabled={levelIndex === 0}
          onClick={() => selectLevel(levelIndex - 1)}
        >
          Previous level
        </button>
        {levelIndex < foundationLevels.length - 1 ? (
          <button
            type="button"
            className="button"
            onClick={() => selectLevel(levelIndex + 1)}
          >
            Next: {foundationLevels[levelIndex + 1].shortTitle}
          </button>
        ) : (
          <button type="button" className="button" onClick={onOpenSession}>
            Open 2. Session
          </button>
        )}
      </div>
    </section>
  );
}
