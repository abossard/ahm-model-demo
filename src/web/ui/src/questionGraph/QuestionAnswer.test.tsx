import { act } from "react";
import { createRoot } from "react-dom/client";
import { QuestionAnswer } from "./QuestionGraphApp";
import type { DryRunAnswer, QuestionNode, QuestionWidget, ResourceOption } from "./types";

const node: QuestionNode = {
  id: "Q_MULTI_OTHER",
  kind: "question",
  title: "Choose values",
  summary: "Choose values",
  description: "Choose values",
  sourceClass: "user",
  resolution: "open",
  confidence: "proposed",
  priority: 1,
  tags: [],
  question: {
    id: "Q_MULTI_OTHER",
    gap_refs: ["G_MULTI_OTHER"],
    question: "Which values apply?",
    rationale: "Multiple values are valid.",
    widget: {
      type: "multi_select",
      options: [{ value: "listed", label: "Listed" }],
      allow_other: true,
    },
  },
  decisionKey: "multi.other",
  dependsOn: [],
  resolutionChannel: "user",
  answerState: "unanswered",
  proposalMode: "none",
  priorityFactors: { decisionImpact: 3, downstreamGain: 3, uncertainty: 3, answerBurden: 2 },
};

function withWidget(widget: QuestionWidget): QuestionNode {
  return {
    ...node,
    id: `Q_${widget.type.toUpperCase()}`,
    question: {
      ...node.question,
      id: `Q_${widget.type.toUpperCase()}`,
      widget,
    },
    proposalMode: "proposed" in widget ? "prefill" : "none",
  };
}

function setInputValue(input: HTMLInputElement, value: string): void {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
  setter?.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

test.each([
  ["trailing comma", "first, "],
  ["multi-word value", "first value "],
] as const)("keeps raw multi-select %s text during entry", (_name, raw) => {
  const host = document.createElement("div");
  document.body.append(host);
  let recorded: DryRunAnswer | undefined;
  const root = createRoot(host);
  act(() => root.render(<QuestionAnswer node={node} answer={undefined} state="ready" resources={[]}
    onRecord={(_id, answer) => { recorded = answer; }} onClear={() => undefined} />));

  const input = host.querySelector<HTMLInputElement>('input[aria-label^="Other selections"]')!;
  act(() => setInputValue(input, raw));
  expect(input.value).toBe(raw);
  const listed = host.querySelector<HTMLInputElement>('input[type="checkbox"]')!;
  act(() => listed.click());
  const save = [...host.querySelectorAll<HTMLButtonElement>("button")]
    .find(button => button.textContent === "Record answer")!;
  expect(save.disabled).toBe(false);
  act(() => save.click());
  expect(recorded?.state).toBe("answered");

  act(() => root.unmount());
  host.remove();
});

test.each([
  ["boolean", { type: "boolean" } as const, 'input[type="radio"]'],
  ["number", { type: "number", unit: "min", min: 1, max: 60 } as const, 'input[type="range"]'],
  ["text", { type: "text" } as const, "textarea"],
  ["single select", {
    type: "single_select",
    options: [{ value: "one", label: "One" }],
  } as const, "select"],
  ["multi select", {
    type: "multi_select",
    options: [{ value: "one", label: "One" }],
  } as const, 'input[type="checkbox"]'],
  ["Azure resource", {
    type: "select_resource",
    resource_types: ["Microsoft.Insights/actionGroups"],
  } as const, "input[list]"],
] as const)("renders the rich %s control", (_name, widget, selector) => {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  act(() => root.render(
    <QuestionAnswer node={withWidget(widget)} answer={undefined} state="ready" resources={[]}
      onRecord={() => undefined} onClear={() => undefined} />,
  ));
  expect(host.querySelector(selector)).not.toBeNull();
  if (widget.type === "text") expect(host.textContent).toContain("last resort");
  act(() => root.unmount());
  host.remove();
});

test("synchronizes bounded range and exact number without applying the proposal", () => {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const question = withWidget({
    type: "number",
    unit: "%",
    min: 0,
    max: 100,
    proposed: 99,
  });
  act(() => root.render(
    <QuestionAnswer node={question} answer={undefined} state="ready" resources={[]}
      onRecord={() => undefined} onClear={() => undefined} />,
  ));
  const range = host.querySelector<HTMLInputElement>('input[type="range"]')!;
  const exact = host.querySelector<HTMLInputElement>('input[type="number"]')!;
  const record = [...host.querySelectorAll<HTMLButtonElement>("button")]
    .find(button => button.textContent === "Record answer")!;
  expect(range.value).toBe("0");
  expect(exact.value).toBe("");
  expect(record.disabled).toBe(true);

  act(() => setInputValue(range, "97.5"));
  expect(exact.value).toBe("97.5");
  act(() => setInputValue(exact, "98.6"));
  expect(range.value).toBe("98.6");
  act(() => setInputValue(exact, "101"));
  expect(record.disabled).toBe(true);
  const proposal = [...host.querySelectorAll<HTMLButtonElement>("button")]
    .find(button => button.textContent === "Use proposal")!;
  act(() => proposal.click());
  expect(exact.value).toBe("99");
  expect(range.value).toBe("99");
  expect(record.disabled).toBe(false);

  act(() => root.unmount());
  host.remove();
});

test("keeps unbounded numbers as an exact numeric field without a range thumb", () => {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  act(() => root.render(
    <QuestionAnswer node={withWidget({ type: "number", unit: "ms" })} answer={undefined}
      state="ready" resources={[]} onRecord={() => undefined} onClear={() => undefined} />,
  ));
  expect(host.querySelector('input[type="number"]')).not.toBeNull();
  expect(host.querySelector('input[type="range"]')).toBeNull();
  act(() => root.unmount());
  host.remove();
});

test.each([
  ["valid action group ID in scope", "/subscriptions/demo/resourceGroups/ops/providers/Microsoft.Insights/actionGroups/oncall", false],
  ["action group outside scope", "/subscriptions/other/resourceGroups/ops/providers/Microsoft.Insights/actionGroups/oncall", true],
  ["wrong resource type in scope", "/subscriptions/demo/resourceGroups/ops/providers/Microsoft.Storage/storageAccounts/data", true],
] as const)("resource combobox accepts manual input with %s", (_name, resourceId, disabled) => {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const resources: ResourceOption[] = [];
  let recorded: DryRunAnswer | undefined;
  const question = withWidget({
    type: "select_resource",
    resource_types: ["Microsoft.Insights/actionGroups"],
    scope: "/subscriptions/demo/resourceGroups/ops",
  });
  act(() => root.render(
    <QuestionAnswer node={question} answer={undefined} state="ready" resources={resources}
      onRecord={(_id, answer) => { recorded = answer; }} onClear={() => undefined} />,
  ));
  const input = host.querySelector<HTMLInputElement>('input[list]')!;
  act(() => setInputValue(input, resourceId));
  const record = [...host.querySelectorAll<HTMLButtonElement>("button")]
    .find(button => button.textContent === "Record answer")!;
  expect(record.disabled).toBe(disabled);
  if (!disabled) {
    act(() => record.click());
    expect(recorded).toEqual({ state: "answered", value: resourceId });
  }
  expect(host.textContent).toContain("Microsoft.Insights/actionGroups");
  expect(host.textContent).toContain("/subscriptions/demo/resourceGroups/ops");
  expect(host.textContent).toContain("No local sample matches");
  expect(host.textContent).toContain("No Azure inventory is read");

  act(() => root.unmount());
  host.remove();
});
