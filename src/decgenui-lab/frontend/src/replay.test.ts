import { describe, expect, it } from "vitest";
import { applyPatch, emptySpec } from "./patches";
import type { UiPatch } from "./patches";
import { replayTranscript } from "./replay";

const baseline: UiPatch[] = [
  {
    op: "add", path: "/elements/model-preview",
    value: { type: "DataTable", props: { headers: ["Entity"], rows: [["order service"]] } },
  },
  {
    op: "add", path: "/elements/root",
    value: { type: "Card", props: { title: "Review" }, children: ["model-preview"] },
  },
  { op: "add", path: "/root", value: "root" },
];
const revision: UiPatch[] = [
  {
    op: "replace", path: "/elements/model-preview",
    value: { type: "DataTable", props: { headers: ["Entity"], rows: [["order service"], ["cache"]] } },
  },
];
const lines = baseline.map(patch => JSON.stringify(patch));

describe("reviewed transcript", () => {
  it.each(["malformed", "catalog"] as const)("quarantines the %s record and keeps the exact last valid tree", fault => {
    const frames = replayTranscript(lines, revision, fault);
    const lastValid = frames.at(-2);
    const rejected = frames.at(-1);
    expect(lastValid?.spec.root).toBe("root");
    expect(rejected?.rejection).toBeTruthy();
    expect(rejected?.unprocessed).toBe(1);
    expect(rejected?.spec).toBe(lastValid?.spec);
    expect(rejected?.spec.elements["model-preview"].props.rows).toEqual([["order service"]]);
    expect(replayTranscript(lines, revision, fault)).toEqual(frames);
  });

  it("reaches the revised preview when the same transcript is replayed cleanly", () => {
    const frames = replayTranscript(lines, revision);
    expect(frames).toHaveLength(4);
    expect(frames.at(-1)?.rejection).toBeUndefined();
    expect(frames.at(-1)?.spec.elements["model-preview"].props.rows).toEqual([["order service"], ["cache"]]);
  });
});

it("checks tree topology before publishing a replacement", () => {
  const spec = baseline.reduce(applyPatch, emptySpec());
  expect(() => applyPatch(spec, {
    op: "replace", path: "/elements/model-preview",
    value: { type: "Card", props: { title: "Recursive branch" }, children: ["root"] },
  })).toThrow("cannot have this parent");
  expect(spec.elements["model-preview"].type).toBe("DataTable");
});
