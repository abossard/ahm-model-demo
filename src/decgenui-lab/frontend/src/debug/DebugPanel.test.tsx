import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { DebugPanel, inspectJson } from "./DebugPanel";
import type { TraceEntry } from "./trace";

describe("DebugPanel", () => {
  it("renders client and server messages as a conversation with tabs, counts, and raw lines", () => {
    const entries: TraceEntry[] = [
      {
        id: 1,
        protocol: "action",
        status: "sent",
        title: "Submit prompt",
        raw: '{"prompt":"Show status"}',
      },
      {
        id: 2,
        protocol: "patch",
        status: "accepted",
        title: "Add root",
        raw: '{"op":"add","path":"/root","value":"root"}',
        meta: { latencyMs: 1450, tokensIn: 320, tokensOut: 140, tokensTotal: 460 },
      },
      {
        id: 3,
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
    expect(html).toContain("Conversation");
    expect(html).toContain("State");
    expect(html).toContain("Catalog");
    expect(html).toContain("Diff");
    expect(html).toContain("LayoutGrid");
    expect(html).toContain("InputForm");
    expect(html).toContain("Container");
    expect(html).toContain("Leaf");
    expect(html).toContain('role="log"');
    expect(html).toContain('data-sender="client"');
    expect(html).toContain('data-sender="server"');
    expect(html).toContain("<strong>1</strong> accepted");
    expect(html).toContain("<strong>1</strong> rejected");
    expect(html).toContain("Submit prompt");
    expect(html).toContain("Malformed envelope");
    expect(html).toContain(
      '{&quot;version&quot;:&quot;1.0&quot;,&quot;updateComponents&quot;:',
    );
    expect(html).toContain("460 tok (320 in / 140 out)");
    expect(html).toContain("1.45 s");
    expect(html).toContain("42 B");
    expect(html).toContain("<details");
    expect(html).toContain("Add root");
    expect(html).toContain("replace");
  });

  it("shows an empty conversation state and serializes exact inspector values", () => {
    const html = renderToStaticMarkup(
      <DebugPanel
        entries={[]}
        snapshot={undefined}
        diff={null}
        onClear={vi.fn()}
      />,
    );

    expect(html).toContain("No messages yet.");
    expect(html).toContain("undefined");
    expect(html).toContain("null");
    expect(inspectJson({ exact: ["a", 1, false] })).toBe(
      '{\n  "exact": [\n    "a",\n    1,\n    false\n  ]\n}',
    );
  });
});
