import type { z } from "zod";
import { buildActionMessage } from "./actions";
import type { ActionEnvelope, intentHypothesisSchema, JsonObject, planningQuestionItemSchema } from "./contracts";

export type IntentHypothesisItem = z.infer<typeof intentHypothesisSchema>;
export type PlanningQuestionItem = z.infer<typeof planningQuestionItemSchema>;
export type HypothesisDecisionStatus = "accepted" | "edited" | "rejected";

export const INTENT_UPDATE_ACTION = "update_intent_planning" as const;
export const INTENT_SUMMARY_SOURCE_ID = "intent-summary" as const;

export type HypothesisDraftPatch = {
  readonly status: HypothesisDecisionStatus;
  readonly editedValue?: string;
};

export type QuestionDraftPatch = {
  readonly status?: "answered" | "skipped";
  readonly selectedOptions: readonly string[];
  readonly freeformText: string;
};

export type IntentPlanningDraft = {
  readonly hypotheses: Readonly<Record<string, HypothesisDraftPatch>>;
  readonly questions: Readonly<Record<string, QuestionDraftPatch>>;
};

export const EMPTY_INTENT_DRAFT: IntentPlanningDraft = {
  hypotheses: {},
  questions: {},
};

export type HypothesisUpdateItem = {
  readonly hypothesisId: string;
  readonly status: HypothesisDecisionStatus;
  readonly editedValue?: string;
};

export type QuestionUpdateItem = {
  readonly questionId: string;
  readonly status: "answered" | "skipped";
  readonly selectedOptions?: readonly string[];
  readonly freeformText?: string;
};

export type IntentPlanningDiff = {
  readonly hypotheses: readonly HypothesisUpdateItem[];
  readonly questions: readonly QuestionUpdateItem[];
};

export type EffectiveQuestionView = {
  readonly selectedOptions: readonly string[];
  readonly freeformText: string;
  readonly status: PlanningQuestionItem["status"];
  readonly dirty: boolean;
};

function normalizeOptions(options: readonly string[] | undefined): string[] {
  return (options ?? []).map(option => option.trim()).filter(option => option.length > 0);
}

function sameStringList(left: readonly string[], right: readonly string[]): boolean {
  return left.length === right.length && left.every((value, index) => value === right[index]);
}

function withoutKey<T>(record: Readonly<Record<string, T>>, key: string): Readonly<Record<string, T>> {
  if (!(key in record)) return record;
  const next = { ...record };
  delete next[key];
  return next;
}

export function effectiveHypothesisStatus(
  hypothesis: IntentHypothesisItem,
  draft: IntentPlanningDraft,
): IntentHypothesisItem["status"] {
  return draft.hypotheses[hypothesis.id]?.status ?? hypothesis.status;
}

export function isHypothesisDirty(hypothesis: IntentHypothesisItem, draft: IntentPlanningDraft): boolean {
  const patch = draft.hypotheses[hypothesis.id];
  if (!patch) return false;
  return patch.status !== hypothesis.status || (patch.status === "edited" && patch.editedValue !== hypothesis.suggestedValue);
}

/**
 * Toggles a hypothesis toward accepted or rejected while keeping uncommitted clicks reversible.
 * Clicking Accept on a proposed item marks it accepted; clicking Accept again returns it to proposed.
 */
export function toggleHypothesisDecision(
  draft: IntentPlanningDraft,
  hypothesis: IntentHypothesisItem,
  target: "accepted" | "rejected",
): IntentPlanningDraft {
  const current = effectiveHypothesisStatus(hypothesis, draft);

  if (target === "accepted") {
    if (current === "accepted" || current === "edited") {
      return { ...draft, hypotheses: withoutKey(draft.hypotheses, hypothesis.id) };
    }
    if (hypothesis.status === "accepted" || hypothesis.status === "edited") {
      return { ...draft, hypotheses: withoutKey(draft.hypotheses, hypothesis.id) };
    }
    return {
      ...draft,
      hypotheses: { ...draft.hypotheses, [hypothesis.id]: { status: "accepted" } },
    };
  }

  if (current === "rejected") {
    if (hypothesis.status !== "rejected") {
      return { ...draft, hypotheses: withoutKey(draft.hypotheses, hypothesis.id) };
    }
    return draft;
  }
  if (hypothesis.status === "rejected") {
    return { ...draft, hypotheses: withoutKey(draft.hypotheses, hypothesis.id) };
  }
  return {
    ...draft,
    hypotheses: { ...draft.hypotheses, [hypothesis.id]: { status: "rejected" } },
  };
}

function questionStatusFor(patch: {
  readonly status?: "answered" | "skipped";
  readonly selectedOptions: readonly string[];
  readonly freeformText: string;
}): PlanningQuestionItem["status"] {
  if (patch.status === "skipped") return "skipped";
  if (normalizeOptions(patch.selectedOptions).length > 0 || patch.freeformText.trim().length > 0) return "answered";
  return "open";
}

function questionMatchesCommitted(question: PlanningQuestionItem, patch: QuestionDraftPatch): boolean {
  const nextStatus = questionStatusFor(patch);
  if (nextStatus !== question.status) return false;
  if (nextStatus === "skipped") return true;
  return sameStringList(normalizeOptions(patch.selectedOptions), normalizeOptions(question.selectedOptions))
    && patch.freeformText.trim() === (question.freeformText ?? "").trim();
}

export function effectiveQuestionView(question: PlanningQuestionItem, draft: IntentPlanningDraft): EffectiveQuestionView {
  const patch = draft.questions[question.id];
  if (!patch) {
    return {
      selectedOptions: question.selectedOptions ?? [],
      freeformText: question.freeformText ?? "",
      status: question.status,
      dirty: false,
    };
  }
  const status = questionStatusFor(patch);
  const dirty = !questionMatchesCommitted(question, patch) && status !== "open";
  return {
    selectedOptions: patch.selectedOptions,
    freeformText: patch.freeformText,
    status,
    dirty,
  };
}

function updateQuestionDraft(
  draft: IntentPlanningDraft,
  question: PlanningQuestionItem,
  patch: QuestionDraftPatch,
): IntentPlanningDraft {
  if (questionMatchesCommitted(question, patch)) {
    return { ...draft, questions: withoutKey(draft.questions, question.id) };
  }
  return {
    ...draft,
    questions: { ...draft.questions, [question.id]: patch },
  };
}

/** Single-select toggle on a question's option chips so contradictory choices cannot accumulate. */
export function toggleQuestionOption(
  draft: IntentPlanningDraft,
  question: PlanningQuestionItem,
  option: string,
): IntentPlanningDraft {
  const view = effectiveQuestionView(question, draft);
  const nextSelected = view.selectedOptions.includes(option) ? [] : [option];
  const nextFreeform = view.status === "skipped" ? "" : view.freeformText;
  const hasAnswer = nextSelected.length > 0 || nextFreeform.trim().length > 0;
  return updateQuestionDraft(draft, question, {
    status: hasAnswer ? "answered" : undefined,
    selectedOptions: nextSelected,
    freeformText: nextFreeform,
  });
}

export function setQuestionFreeform(
  draft: IntentPlanningDraft,
  question: PlanningQuestionItem,
  text: string,
): IntentPlanningDraft {
  const view = effectiveQuestionView(question, draft);
  const nextSelected = view.status === "skipped" ? [] : view.selectedOptions;
  const hasAnswer = nextSelected.length > 0 || text.trim().length > 0;
  return updateQuestionDraft(draft, question, {
    status: hasAnswer ? "answered" : undefined,
    selectedOptions: nextSelected,
    freeformText: text,
  });
}

export function toggleQuestionSkip(
  draft: IntentPlanningDraft,
  question: PlanningQuestionItem,
): IntentPlanningDraft {
  const view = effectiveQuestionView(question, draft);
  if (view.status === "skipped") {
    if (question.status !== "skipped") {
      return { ...draft, questions: withoutKey(draft.questions, question.id) };
    }
    return updateQuestionDraft(draft, question, {
      status: undefined,
      selectedOptions: [],
      freeformText: "",
    });
  }
  return updateQuestionDraft(draft, question, {
    status: "skipped",
    selectedOptions: [],
    freeformText: "",
  });
}

export function diffIntentPlanningDraft(
  hypotheses: readonly IntentHypothesisItem[],
  questions: readonly PlanningQuestionItem[],
  draft: IntentPlanningDraft,
): IntentPlanningDiff {
  const changedHypotheses: HypothesisUpdateItem[] = [];
  for (const hypothesis of hypotheses) {
    const patch = draft.hypotheses[hypothesis.id];
    if (!patch) continue;
    if (patch.status === hypothesis.status && (patch.status !== "edited" || patch.editedValue === hypothesis.suggestedValue)) {
      continue;
    }
    changedHypotheses.push({
      hypothesisId: hypothesis.id,
      status: patch.status,
      ...(patch.editedValue !== undefined ? { editedValue: patch.editedValue } : {}),
    });
  }

  const changedQuestions: QuestionUpdateItem[] = [];
  for (const question of questions) {
    const patch = draft.questions[question.id];
    if (!patch) continue;
    const status = questionStatusFor(patch);
    if (status === "open" || questionMatchesCommitted(question, patch)) continue;
    if (status === "skipped") {
      changedQuestions.push({ questionId: question.id, status: "skipped" });
      continue;
    }
    const selectedOptions = normalizeOptions(patch.selectedOptions);
    const freeformText = patch.freeformText.trim();
    changedQuestions.push({
      questionId: question.id,
      status: "answered",
      ...(selectedOptions.length > 0 ? { selectedOptions } : {}),
      ...(freeformText.length > 0 ? { freeformText } : {}),
    });
  }

  return { hypotheses: changedHypotheses, questions: changedQuestions };
}

export function pendingIntentChangeCount(diff: IntentPlanningDiff): number {
  return diff.hypotheses.length + diff.questions.length;
}

export function buildIntentUpdateAction(
  surfaceId: string,
  diff: IntentPlanningDiff,
  timestamp?: string,
): ActionEnvelope | null {
  if (pendingIntentChangeCount(diff) === 0) return null;

  const parts: string[] = [];
  if (diff.hypotheses.length > 0) {
    parts.push(`${diff.hypotheses.length} ${diff.hypotheses.length === 1 ? "hypothesis" : "hypotheses"}`);
  }
  if (diff.questions.length > 0) {
    parts.push(`${diff.questions.length} ${diff.questions.length === 1 ? "question" : "questions"}`);
  }

  const context: JsonObject = {};
  if (diff.hypotheses.length > 0) {
    context.hypotheses = diff.hypotheses.map(item => ({
      hypothesisId: item.hypothesisId,
      status: item.status,
      ...(item.editedValue !== undefined ? { editedValue: item.editedValue } : {}),
    }));
  }
  if (diff.questions.length > 0) {
    context.questions = diff.questions.map(item => ({
      questionId: item.questionId,
      status: item.status,
      ...(item.selectedOptions ? { selectedOptions: [...item.selectedOptions] } : {}),
      ...(item.freeformText ? { freeformText: item.freeformText } : {}),
    }));
  }

  return buildActionMessage({
    surfaceId,
    sourceComponentId: INTENT_SUMMARY_SOURCE_ID,
    name: INTENT_UPDATE_ACTION,
    userMessage: `Update ${parts.join(" and ")}.`,
    context,
    timestamp,
  });
}
