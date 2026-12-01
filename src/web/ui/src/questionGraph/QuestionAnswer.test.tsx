import { act } from "react";
import { createRoot } from "react-dom/client";
import { QuestionAnswer } from "./QuestionGraphApp";
import type { DryRunAnswer, QuestionNode } from "./types";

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
