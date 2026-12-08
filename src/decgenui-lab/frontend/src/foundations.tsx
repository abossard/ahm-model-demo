import type { Spec } from "@json-render/core";
import { components } from "./catalog";
import { applyPatch, checkComplete, emptySpec } from "./patches";
import type { UiPatch } from "./patches";
import { SpecCanvas } from "./registry";

const foundationPatches: UiPatch[] = [
  { op: "add", path: "/elements/latency", value: { type: "Metric", props: { label: "Request latency", value: "218 ms", trend: "down" } } },
  { op: "add", path: "/elements/availability", value: { type: "Metric", props: { label: "Availability", value: "99.9%", trend: "up" } } },
  { op: "add", path: "/elements/metrics", value: { type: "LayoutGrid", props: { columns: 2 }, children: ["latency", "availability"] } },
  { op: "add", path: "/elements/checks", value: { type: "DataTable", props: { headers: ["Component", "Signal", "State"], rows: [
    ["Orders API", "HTTP 5xx", "Healthy"], ["Orders cache", "Availability", "Unknown"],
  ] } } },
  { op: "add", path: "/elements/ack", value: { type: "ActionButton", props: { label: "Acknowledge sample", actionId: "acknowledge", variant: "secondary" } } },
  { op: "add", path: "/elements/root", value: { type: "Card", props: { title: "Orders workload", description: "Sample values. These are not measurements." }, children: ["metrics", "checks", "ack"] } },
  { op: "add", path: "/root", value: "root" },
];

export const foundationSpec = foundationPatches.reduce(applyPatch, emptySpec());
checkComplete(foundationSpec);

function showTree(spec: Spec, id: string, prefix = ""): string[] {
  const element = spec.elements[id];
  return [`${prefix}${id}  ${element.type}`, ...(element.children ?? []).flatMap(child => showTree(spec, child, `${prefix}  `))];
}

export function Foundations({ onTrace, onAction }: {
  onTrace(lines: string[]): void;
  onAction?(actionId: string): void;
}) {
  return (
    <section className="lab-panel foundations" aria-labelledby="foundations-heading">
      <header className="panel-heading">
        <div>
          <h2 id="foundations-heading">Foundations</h2>
          <p>A flat tree defines these five components. A container refers to each child by its ID.</p>
        </div>
        <button type="button" className="button button-secondary"
          onClick={() => onTrace(foundationPatches.map(patch => JSON.stringify(patch)))}>Trace sample patches</button>
      </header>
      <div className="component-legend">
        {Object.entries(components).map(([type, definition]) => (
          <div key={type}>
            <code>{type}</code>
            <span>{definition.slots.length ? "Container" : "Leaf"}</span>
          </div>
        ))}
      </div>
      <SpecCanvas spec={foundationSpec} onAction={onAction} />
      <details className="foundation-tree" open>
        <summary>Element nesting</summary>
        <pre aria-label="Foundation element tree">{showTree(foundationSpec, foundationSpec.root).join("\n")}</pre>
      </details>
    </section>
  );
}
