import { describe, expect, it } from "vitest";
import { applyLine, applyPatch, checkComplete, emptySpec } from "./patches";
import type { UiPatchInput } from "./patches";

function buildBaseSpec() {
  const ops: UiPatchInput[] = [
    { op: "add", path: "/elements/m1", value: { type: "Metric", props: { label: "Open", value: "2" } } },
    { op: "add", path: "/elements/b1", value: { type: "ActionButton", props: { label: "Close", actionId: "close", payload: { id: "INC-1", done: true } } } },
    {
      op: "add",
      path: "/elements/f1",
      value: {
        type: "InputForm",
        props: {
          title: "Add item",
          actionId: "add-item",
          submitLabel: "Add",
          fields: [
            { name: "title", label: "Title", kind: "text", required: true },
            { name: "amount", label: "Amount", kind: "number" },
            { name: "done", label: "Completed", kind: "checkbox", defaultChecked: true },
          ],
        },
      },
    },
    { op: "add", path: "/elements/root", value: { type: "Card", props: { title: "Board" }, children: ["m1", "b1", "f1"] } },
    { op: "add", path: "/root", value: "root" },
  ];
  const spec = ops.reduce(applyPatch, emptySpec());
  checkComplete(spec);
  return spec;
}

describe("incremental patches with remove and form/payload catalog", () => {
  it("detaches and removes an element while keeping the tree valid", () => {
    const base = buildBaseSpec();
    const detached = applyPatch(base, {
      op: "replace",
      path: "/elements/root",
      value: { type: "Card", props: { title: "Board" }, children: ["m1", "f1"] },
    });
    const removed = applyPatch(detached, { op: "remove", path: "/elements/b1" });
    checkComplete(removed);
    expect(removed.elements["b1"]).toBeUndefined();
    expect(Object.keys(removed.elements).sort()).toEqual(["f1", "m1", "root"]);
  });

  it.each([
    {
      name: "removing a child still referenced by its parent",
      line: JSON.stringify({ op: "remove", path: "/elements/b1" }),
      expected: /Detach element b1/,
    },
    {
      name: "removing the mounted root element",
      line: JSON.stringify({ op: "remove", path: "/elements/root" }),
      expected: /mounted root/,
    },
    {
      name: "removing /root directly",
      line: JSON.stringify({ op: "remove", path: "/root" }),
      expected: /\/root/,
    },
    {
      name: "removing a missing element",
      line: JSON.stringify({ op: "remove", path: "/elements/missing" }),
      expected: /missing element/,
    },
    {
      name: "invalid InputForm field kind",
      line: JSON.stringify({
        op: "add",
        path: "/elements/badform",
        value: {
          type: "InputForm",
          props: {
            actionId: "go",
            submitLabel: "Go",
            fields: [{ name: "x", label: "X", kind: "radio" }],
          },
        },
      }),
      expected: /InputForm/,
    },
  ])("rejects $name", ({ line, expected }) => {
    const base = buildBaseSpec();
    expect(() => applyLine(base, line)).toThrow(expected);
  });

  it("rejects an orphaned element left after detaching without removing", () => {
    const base = buildBaseSpec();
    const detached = applyPatch(base, {
      op: "replace",
      path: "/elements/root",
      value: { type: "Card", props: { title: "Board" }, children: ["m1", "f1"] },
    });
    expect(() => checkComplete(detached)).toThrow(/reach every element/);
  });
});
