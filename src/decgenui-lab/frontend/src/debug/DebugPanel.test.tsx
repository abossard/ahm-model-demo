import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { DebugPanel, inspectJson } from "./DebugPanel";
import type { TraceEntry } from "./trace";

describe("DebugPanel", () => {
  it("exposes accessible tabs, counts, selectors, and the exact raw line", () => {
    const entries: TraceEntry[] = [
      {
        id: 1,
        protocol: "patch",
        status: "accepted",
        title: "Add root",
        raw: '{"op":"add","path":"/root","value":"root"}',
      },
      {
        id: 2,
        protocol: "a2ui",
        status: "rejected",
        title: "Malformed envelope",
        raw: '{"version":"1.0","updateComponents":',
      },
    ];

    const html = renderToStaticMarkup(
      <DebugPanel
        entries={entries}
        snapshot={{ root: "root" }}
        diff={{ replace: "/model" }}
        onClear={vi.fn()}
      />,
    );

    expect(html).toContain('role="tablist"');
    expect(html).toContain("Live trace");
    expect(html).toContain("State");
    expect(html).toContain("Diff");
    expect(html).toContain("<strong>1</strong> accepted");
    expect(html).toContain("<strong>1</strong> rejected");
    expect(html).toContain('aria-label="Select trace record"');
    expect(html).toContain("Malformed envelope");
    expect(html).toContain(
      '{&quot;version&quot;:&quot;1.0&quot;,&quot;updateComponents&quot;:',
    );
    expect(html).toContain("Add root");
    expect(html).toContain("replace");
  });

  it("shows an honest empty trace and serializes exact inspector values", () => {
    const html = renderToStaticMarkup(
      <DebugPanel
        entries={[]}
        snapshot={undefined}
        diff={null}
        onClear={vi.fn()}
      />,
    );

    expect(html).toContain("No trace records yet.");
    expect(html).toContain("undefined");
    expect(html).toContain("null");
    expect(inspectJson({ exact: ["a", 1, false] })).toBe(
      '{\n  "exact": [\n    "a",\n    1,\n    false\n  ]\n}',
    );
  });
});
