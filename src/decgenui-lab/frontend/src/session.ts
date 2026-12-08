import type { ModelDiff, PreviewReply } from "./domain";
import type { UiPatch } from "./patches";

type DeepReadonly<T> =
  T extends readonly (infer Item)[] ? readonly DeepReadonly<Item>[] :
  T extends object ? { readonly [Key in keyof T]: DeepReadonly<T[Key]> } :
  T;

export type SessionAnswers = Readonly<{
  resourceIds: readonly string[];
  answer: string;
}>;

export type SessionAnswersEdit = Readonly<{
  resourceIds?: readonly string[];
  answer?: string;
}>;

export type SessionReviewInput = Pick<PreviewReply, "revision" | "patches" | "diff">;
export type SessionReview = DeepReadonly<SessionReviewInput>;

export type SessionLifecycleStatus = "pending" | "ready" | "failed" | "confirmed";
export type SessionTimestamp = string | number;

type SessionHistoryEntryBase = Readonly<{
  kind: "update" | "confirmation";
  role: "transaction";
  id: string;
  parentId?: string;
  answers: SessionAnswers;
  requestId: string;
  createdAt: SessionTimestamp;
  updatedAt: SessionTimestamp;
  draftRevision: number;
}>;

export type PendingSessionHistoryEntry = SessionHistoryEntryBase & Readonly<{
  kind: "update";
  status: "pending";
  review: null;
  error?: never;
}>;

export type ReadySessionHistoryEntry = SessionHistoryEntryBase & Readonly<{
  kind: "update";
  status: "ready";
  review: SessionReview;
  error?: never;
  completedAt?: SessionTimestamp;
}>;

export type FailedSessionHistoryEntry = SessionHistoryEntryBase & Readonly<{
  kind: "update";
  status: "failed";
  review: null;
  error: string;
  completedAt?: SessionTimestamp;
}>;

export type ConfirmedSessionHistoryEntry = SessionHistoryEntryBase & Readonly<{
  kind: "confirmation";
  status: "confirmed";
  review: SessionReview;
  error?: never;
  completedAt?: SessionTimestamp;
  confirmationOf: string;
}>;

export type SessionHistoryEntry =
  | PendingSessionHistoryEntry
  | ReadySessionHistoryEntry
  | FailedSessionHistoryEntry
  | ConfirmedSessionHistoryEntry;

export type SessionUpdateSubmission = Readonly<{
  requestId: string;
  entryId: string;
  parentId?: string;
  answers: SessionAnswers;
  draftRevision: number;
  createdAt: SessionTimestamp;
}>;

export type SessionState = Readonly<{
  draft: SessionAnswers;
  draftBase: SessionAnswers;
  activeSnapshotId: string | null;
  entries: readonly SessionHistoryEntry[];
  pendingRequest: SessionUpdateSubmission | null;
  draftRevision: number;
  dirty: boolean;
}>;

export type SessionBeginUpdateResult = Readonly<{
  state: SessionState;
  submission: SessionUpdateSubmission | null;
}>;

export type SessionConfirmationTarget =
  | Readonly<{ entryId: string; requestId?: never }>
  | Readonly<{ requestId: string; entryId?: never }>;

export type SessionConfirmationOptions = Readonly<{
  snapshotId?: string;
  createdAt?: SessionTimestamp;
}>;

export type SessionEvent =
  | Readonly<{ type: "initialize"; answers?: SessionAnswers }>
  | Readonly<{ type: "localEdit"; answers: SessionAnswersEdit }>
  | Readonly<{ type: "beginUpdate"; requestId: string; entryId: string; createdAt: SessionTimestamp }>
  | Readonly<{
      type: "completeUpdate";
      requestId: string;
      review: SessionReviewInput;
      completedAt?: SessionTimestamp;
    }>
  | Readonly<{
      type: "failUpdate";
      requestId: string;
      error: unknown;
      failedAt?: SessionTimestamp;
    }>
  | Readonly<{ type: "restore"; entryId: string }>
  | Readonly<{
      type: "confirm";
      target: string | SessionConfirmationTarget;
      revision: string;
      options?: SessionConfirmationOptions;
    }>;

export type SessionHistoryDisplayFact = Readonly<{
  id: string;
  parentId: string | null;
  kind: SessionHistoryEntry["kind"];
  status: SessionLifecycleStatus;
  requestId: string;
  createdAt: SessionTimestamp;
  updatedAt: SessionTimestamp;
  resourceIds: readonly string[];
  answer: string;
  revision: string | null;
  patchCount: number;
  error: string | null;
  isActive: boolean;
  canRestore: boolean;
  isPending: boolean;
}>;

type FrozenJson = DeepReadonly<Extract<UiPatch, { op: "add" | "replace" }>["value"]>;

function freezeJson(value: Extract<UiPatch, { op: "add" | "replace" }>["value"]): FrozenJson {
  if (value === null || typeof value !== "object") return value;
  if (Array.isArray(value)) {
    return Object.freeze(value.map(item => freezeJson(item)));
  }
  const copy: Record<string, FrozenJson> = {};
  for (const [key, item] of Object.entries(value)) copy[key] = freezeJson(item);
  return Object.freeze(copy);
}

function freezePatch(patch: UiPatch): SessionReview["patches"][number] {
  if (patch.op === "remove") {
    return Object.freeze({ op: patch.op, path: patch.path });
  }
  return Object.freeze({
    op: patch.op,
    path: patch.path,
    value: freezeJson(patch.value),
  });
}

function freezeDiff(diff: ModelDiff): SessionReview["diff"] {
  const changes = diff.changes.map(change => {
    const before = change.before === undefined ? {} : { before: freezeJson(change.before) };
    const after = change.after === undefined ? {} : { after: freezeJson(change.after) };
    return Object.freeze({ ...change, ...before, ...after });
  });
  const findings = diff.findings.map(finding => Object.freeze({
    ...finding,
    changeIds: Object.freeze([...finding.changeIds]),
  }));
  const verification = diff.verification.map(check => {
    const value = check.value === undefined ? {} : { value: freezeJson(check.value) };
    return Object.freeze({ ...check, ...value });
  });
  return Object.freeze({
    ...diff,
    changes: Object.freeze(changes),
    findings: Object.freeze(findings),
    verification: Object.freeze(verification),
  });
}

export function freezeSessionAnswers(answers: SessionAnswers): SessionAnswers {
  return Object.freeze({
    resourceIds: Object.freeze([...answers.resourceIds]),
    answer: answers.answer,
  });
}

export function freezeSessionReview(review: SessionReviewInput): SessionReview {
  return Object.freeze({
    revision: review.revision,
    patches: Object.freeze(review.patches.map(freezePatch)),
    diff: freezeDiff(review.diff),
  });
}

function answersEqual(left: SessionAnswers, right: SessionAnswers): boolean {
  return left.answer === right.answer
    && left.resourceIds.length === right.resourceIds.length
    && left.resourceIds.every((id, index) => id === right.resourceIds[index]);
}

function stateIsFrozen(next: SessionState): SessionState {
  return Object.freeze(next);
}

export function initialize(answers?: SessionAnswers): SessionState {
  const draft = freezeSessionAnswers(answers ?? { resourceIds: [], answer: "" });
  return stateIsFrozen({
    draft,
    draftBase: draft,
    activeSnapshotId: null,
    entries: Object.freeze([]),
    pendingRequest: null,
    draftRevision: 0,
    dirty: false,
  });
}

export const initializeSession = initialize;

export function localEdit(state: SessionState, edit: SessionAnswersEdit): SessionState {
  const resourceIds = edit.resourceIds ?? state.draft.resourceIds;
  const answer = edit.answer ?? state.draft.answer;
  if (answer === state.draft.answer
    && resourceIds.length === state.draft.resourceIds.length
    && resourceIds.every((id, index) => id === state.draft.resourceIds[index])) {
    return state;
  }
  const draft = freezeSessionAnswers({ resourceIds, answer });
  return stateIsFrozen({
    ...state,
    draft,
    draftRevision: state.draftRevision + 1,
    dirty: !answersEqual(draft, state.draftBase),
  });
}

export const edit = localEdit;
export const editSession = localEdit;

function blockedBegin(state: SessionState): SessionBeginUpdateResult {
  return Object.freeze({ state, submission: null });
}

export function beginUpdate(
  state: SessionState,
  requestId: string,
  entryId: string,
  createdAt: SessionTimestamp,
): SessionBeginUpdateResult {
  if (state.pendingRequest
    || state.entries.some(entry => entry.id === entryId || entry.requestId === requestId)) {
    return blockedBegin(state);
  }

  const parentId = state.activeSnapshotId ?? undefined;
  const answers = freezeSessionAnswers(state.draft);
  const submission: SessionUpdateSubmission = Object.freeze({
    requestId,
    entryId,
    ...(parentId === undefined ? {} : { parentId }),
    answers,
    draftRevision: state.draftRevision,
    createdAt,
  });
  const entry: PendingSessionHistoryEntry = Object.freeze({
    kind: "update",
    role: "transaction",
    id: entryId,
    ...(parentId === undefined ? {} : { parentId }),
    answers,
    requestId,
    status: "pending",
    review: null,
    createdAt,
    updatedAt: createdAt,
    draftRevision: state.draftRevision,
  });
  const entries = Object.freeze([...state.entries, entry]);
  const next = stateIsFrozen({
    ...state,
    entries,
    pendingRequest: submission,
  });
  return Object.freeze({ state: next, submission });
}

export function getPendingSubmission(state: SessionState): SessionUpdateSubmission | null {
  return state.pendingRequest;
}

function findEntryIndex(state: SessionState, predicate: (entry: SessionHistoryEntry) => boolean): number {
  for (let index = state.entries.length - 1; index >= 0; index -= 1) {
    if (predicate(state.entries[index])) return index;
  }
  return -1;
}

function replaceEntry(
  state: SessionState,
  index: number,
  entry: SessionHistoryEntry,
): readonly SessionHistoryEntry[] {
  return Object.freeze(state.entries.map((candidate, candidateIndex) => (
    candidateIndex === index ? entry : candidate
  )));
}

function isLiveSubmission(state: SessionState, submission: SessionUpdateSubmission): boolean {
  return submission.draftRevision === state.draftRevision
    && (submission.parentId ?? null) === state.activeSnapshotId
    && answersEqual(state.draft, submission.answers);
}

export function completeUpdate(
  state: SessionState,
  requestId: string,
  review: SessionReviewInput,
  completedAt?: SessionTimestamp,
): SessionState {
  const submission = state.pendingRequest;
  if (!submission || submission.requestId !== requestId) return state;

  const index = findEntryIndex(state, entry => entry.id === submission.entryId);
  if (index < 0 || state.entries[index].status !== "pending") return state;
  const frozenReview = freezeSessionReview(review);
  const pendingEntry = state.entries[index];
  const timestamp = completedAt ?? pendingEntry.createdAt;
  const ready: ReadySessionHistoryEntry = Object.freeze({
    kind: "update",
    role: "transaction",
    id: pendingEntry.id,
    ...(pendingEntry.parentId === undefined ? {} : { parentId: pendingEntry.parentId }),
    answers: pendingEntry.answers,
    requestId: pendingEntry.requestId,
    status: "ready",
    review: frozenReview,
    createdAt: pendingEntry.createdAt,
    updatedAt: timestamp,
    draftRevision: pendingEntry.draftRevision,
    ...(completedAt === undefined ? {} : { completedAt }),
  });
  const entries = replaceEntry(state, index, ready);
  if (!isLiveSubmission(state, submission)) {
    return stateIsFrozen({ ...state, entries, pendingRequest: null });
  }
  return stateIsFrozen({
    ...state,
    draft: submission.answers,
    draftBase: submission.answers,
    activeSnapshotId: ready.id,
    entries,
    pendingRequest: null,
    dirty: false,
  });
}

function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error);
}

export function failUpdate(
  state: SessionState,
  requestId: string,
  error: unknown,
  failedAt?: SessionTimestamp,
): SessionState {
  const submission = state.pendingRequest;
  if (!submission || submission.requestId !== requestId) return state;

  const index = findEntryIndex(state, entry => entry.id === submission.entryId);
  if (index < 0 || state.entries[index].status !== "pending") return state;
  const pendingEntry = state.entries[index];
  const timestamp = failedAt ?? pendingEntry.createdAt;
  const failed: FailedSessionHistoryEntry = Object.freeze({
    kind: "update",
    role: "transaction",
    id: pendingEntry.id,
    ...(pendingEntry.parentId === undefined ? {} : { parentId: pendingEntry.parentId }),
    answers: pendingEntry.answers,
    requestId: pendingEntry.requestId,
    status: "failed",
    review: null,
    error: errorMessage(error),
    createdAt: pendingEntry.createdAt,
    updatedAt: timestamp,
    draftRevision: pendingEntry.draftRevision,
    ...(failedAt === undefined ? {} : { completedAt: failedAt }),
  });
  return stateIsFrozen({
    ...state,
    entries: replaceEntry(state, index, failed),
    pendingRequest: null,
  });
}

export function canRestore(entry: SessionHistoryEntry): boolean {
  return entry.status === "ready" || entry.status === "failed" || entry.status === "confirmed";
}

export function restore(state: SessionState, entryId: string): SessionState {
  const index = findEntryIndex(state, entry => entry.id === entryId);
  if (index < 0) return state;
  const entry = state.entries[index];
  if (!canRestore(entry)) return state;

  const draft = freezeSessionAnswers(entry.answers);
  return stateIsFrozen({
    ...state,
    draft,
    draftBase: draft,
    activeSnapshotId: entry.id,
    draftRevision: state.draftRevision + 1,
    dirty: false,
  });
}

export const restoreSession = restore;

function resolveConfirmationTarget(
  state: SessionState,
  target: string | SessionConfirmationTarget,
): SessionHistoryEntry | undefined {
  let index = -1;
  if (typeof target === "string") {
    index = findEntryIndex(state, entry => entry.id === target);
    if (index < 0) {
      index = findEntryIndex(state, entry => entry.requestId === target);
    }
  } else if (target.entryId !== undefined) {
    index = findEntryIndex(state, entry => entry.id === target.entryId);
  } else {
    index = findEntryIndex(state, entry => entry.requestId === target.requestId);
  }
  return index < 0 ? undefined : state.entries[index];
}

export function confirm(
  state: SessionState,
  target: string | SessionConfirmationTarget,
  revision: string,
  optionsOrSnapshotId: SessionConfirmationOptions | string = {},
  createdAt?: SessionTimestamp,
): SessionState {
  const entry = resolveConfirmationTarget(state, target);
  if (!entry
    || state.pendingRequest !== null
    || state.dirty
    || state.activeSnapshotId !== entry.id
    || (entry.status !== "ready" && entry.status !== "confirmed")
    || entry.review.revision !== revision
    || entry.status === "confirmed") {
    return state;
  }

  const snapshotId = typeof optionsOrSnapshotId === "string"
    ? optionsOrSnapshotId
    : optionsOrSnapshotId.snapshotId ?? revision;
  const timestamp = typeof optionsOrSnapshotId === "string"
    ? createdAt ?? entry.updatedAt
    : optionsOrSnapshotId.createdAt ?? entry.updatedAt;
  if (state.entries.some(candidate => candidate.id === snapshotId)) return state;

  const answers = freezeSessionAnswers(entry.answers);
  const confirmed: ConfirmedSessionHistoryEntry = Object.freeze({
    kind: "confirmation",
    role: "transaction",
    id: snapshotId,
    parentId: entry.id,
    answers,
    requestId: entry.requestId,
    status: "confirmed",
    review: entry.review,
    createdAt: timestamp,
    updatedAt: timestamp,
    draftRevision: entry.draftRevision,
    confirmationOf: entry.id,
  });
  const nextEntries = Object.freeze([...state.entries, confirmed]);
  const makesActive = state.activeSnapshotId === entry.id;
  return stateIsFrozen({
    ...state,
    ...(makesActive ? {
      activeSnapshotId: confirmed.id,
      draftBase: answers,
      dirty: !answersEqual(state.draft, answers),
    } : {}),
    entries: nextEntries,
  });
}

export const confirmUpdate = confirm;

export function transitionSession(state: SessionState, event: SessionEvent): SessionState {
  switch (event.type) {
    case "initialize":
      return initialize(event.answers);
    case "localEdit":
      return localEdit(state, event.answers);
    case "beginUpdate":
      return beginUpdate(state, event.requestId, event.entryId, event.createdAt).state;
    case "completeUpdate":
      return completeUpdate(state, event.requestId, event.review, event.completedAt);
    case "failUpdate":
      return failUpdate(state, event.requestId, event.error, event.failedAt);
    case "restore":
      return restore(state, event.entryId);
    case "confirm":
      return confirm(state, event.target, event.revision, event.options);
  }
}

export const reduceSession = transitionSession;
export const applySessionEvent = transitionSession;

export function getActiveEntry(state: SessionState): SessionHistoryEntry | null {
  if (state.activeSnapshotId === null) return null;
  return state.entries.find(entry => entry.id === state.activeSnapshotId) ?? null;
}

export function getActiveReview(state: SessionState): SessionReview | null {
  const entry = getActiveEntry(state);
  return entry?.status === "ready" || entry?.status === "confirmed" ? entry.review : null;
}

export function canUpdate(state: SessionState): boolean {
  return state.pendingRequest === null;
}

export function isDirty(state: SessionState): boolean {
  return state.dirty;
}

export function history(state: SessionState): readonly SessionHistoryDisplayFact[] {
  return Object.freeze(state.entries.map(entry => Object.freeze({
    id: entry.id,
    parentId: entry.parentId ?? null,
    kind: entry.kind,
    status: entry.status,
    requestId: entry.requestId,
    createdAt: entry.createdAt,
    updatedAt: entry.updatedAt,
    resourceIds: entry.answers.resourceIds,
    answer: entry.answers.answer,
    revision: entry.status === "ready" || entry.status === "confirmed"
      ? entry.review.revision
      : null,
    patchCount: entry.status === "ready" || entry.status === "confirmed"
      ? entry.review.patches.length
      : 0,
    error: entry.status === "failed" ? entry.error : null,
    isActive: entry.id === state.activeSnapshotId,
    canRestore: canRestore(entry),
    isPending: entry.status === "pending",
  })));
}

export const getHistory = history;
export const getHistoryDisplayFacts = history;
export const selectHistory = history;
