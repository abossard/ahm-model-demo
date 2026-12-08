import { describe, expect, it } from "vitest";
import type { PreviewReply } from "./domain";
import type { UiPatch } from "./patches";
import {
  beginUpdate,
  canUpdate,
  completeUpdate,
  confirm,
  failUpdate,
  getActiveReview,
  getHistoryDisplayFacts,
  initialize,
  isDirty,
  localEdit,
  restore,
} from "./session";

function preview(revision: string, patches?: UiPatch[]): PreviewReply {
  return {
    actionId: "preview-revision",
    revision,
    patches: patches ?? [{
      op: "add",
      path: "/elements/summary",
      value: { type: "Text", props: { value: revision }, children: ["detail"] },
    }],
    diff: {
      kind: "review",
      summary: `Review ${revision}`,
      changes: [{
        id: `change-${revision}`,
        op: "replace",
        kind: "entity",
        name: "orders",
        reason: "reviewed",
        before: { rows: [["before"]] },
        after: { rows: [["after", revision]] },
      }],
      findings: [{
        severity: "info",
        entity: "orders",
        text: `Finding ${revision}`,
        changeIds: [`change-${revision}`],
      }],
      verification: [{
        entity: "orders",
        signal: "count",
        query: "orders | count",
        status: "valid",
        value: { value: 1, tags: ["ready"] },
      }],
    },
  };
}

describe("session interaction history", () => {
  it("keeps batched local edits out of history until an update starts", () => {
    const initial = initialize({
      resourceIds: Object.freeze(["orders"]),
      answer: "Prepared answer",
    });
    const selected = localEdit(initial, { resourceIds: ["orders", "payments"] });
    const drafted = localEdit(selected, { answer: "Draft in progress" });

    expect(initial.entries).toHaveLength(0);
    expect(selected.entries).toBe(initial.entries);
    expect(drafted.entries).toBe(initial.entries);
    expect(drafted.draftRevision).toBe(2);
    expect(isDirty(drafted)).toBe(true);

    const started = beginUpdate(drafted, "request-1", "entry-1", 10);
    expect(started.state.entries).toHaveLength(1);
    expect(started.state.entries[0].status).toBe("pending");
    expect(canUpdate(started.state)).toBe(false);
  });

  it("freezes and emits one submission for exactly the current draft", () => {
    const initial = initialize({ resourceIds: ["orders"], answer: "Prepared answer" });
    const edited = localEdit(initial, {
      resourceIds: ["orders", "payments"],
      answer: "Revised answer",
    });
    const started = beginUpdate(edited, "request-1", "entry-1", 20);

    expect(started.submission).not.toBeNull();
    expect(started.submission?.answers).toEqual({
      resourceIds: ["orders", "payments"],
      answer: "Revised answer",
    });
    expect(started.submission?.answers).not.toBe(edited.draft);
    expect(Object.isFrozen(started.submission)).toBe(true);
    expect(Object.isFrozen(started.submission?.answers)).toBe(true);
    expect(Object.isFrozen(started.submission?.answers.resourceIds)).toBe(true);

    const duplicate = beginUpdate(started.state, "request-2", "entry-2", 21);
    expect(duplicate.state).toBe(started.state);
    expect(duplicate.submission).toBeNull();
    expect(started.state.pendingRequest).toBe(started.submission);
  });

  it("ignores unrelated, duplicate, and late replies by reference", () => {
    const started = beginUpdate(
      initialize({ resourceIds: ["orders"], answer: "answer" }),
      "request-1",
      "entry-1",
      1,
    );
    expect(completeUpdate(started.state, "other-request", preview("other"))).toBe(started.state);
    expect(failUpdate(started.state, "other-request", "late failure")).toBe(started.state);

    const ready = completeUpdate(started.state, "request-1", preview("revision-1"));
    expect(completeUpdate(ready, "request-1", preview("duplicate"))).toBe(ready);

    const next = beginUpdate(ready, "request-2", "entry-2", 2).state;
    expect(completeUpdate(next, "request-1", preview("late"))).toBe(next);
    expect(failUpdate(next, "request-1", "late")).toBe(next);
  });

  it("records a multi-patch response as one atomic ready transaction", () => {
    const patches: UiPatch[] = [
      {
        op: "replace",
        path: "/elements/summary",
        value: { type: "Text", props: { value: "first" } },
      },
      {
        op: "add",
        path: "/elements/metrics",
        value: { type: "Text", props: { value: "second" } },
      },
      { op: "add", path: "/root", value: "summary" },
    ];
    const started = beginUpdate(
      initialize({ resourceIds: ["orders"], answer: "answer" }),
      "request-1",
      "entry-1",
      1,
    );
    const ready = completeUpdate(started.state, "request-1", preview("revision-1", patches), 2);

    expect(ready.entries).toHaveLength(1);
    expect(ready.entries[0].status).toBe("ready");
    expect(ready.entries[0].review?.patches.map(patch => patch.path)).toEqual([
      "/elements/summary",
      "/elements/metrics",
      "/root",
    ]);
    expect(ready.activeSnapshotId).toBe("entry-1");
    expect(getActiveReview(ready)?.revision).toBe("revision-1");
    expect(getHistoryDisplayFacts(ready)[0]).toMatchObject({
      id: "entry-1",
      status: "ready",
      patchCount: 3,
      isActive: true,
    });
  });

  it("accepts an in-flight reply into history without replacing a newer local draft", () => {
    const started = beginUpdate(
      initialize({ resourceIds: ["orders"], answer: "submitted" }),
      "request-1",
      "entry-1",
      1,
    );
    const edited = localEdit(started.state, {
      resourceIds: ["orders", "payments"],
      answer: "newer local draft",
    });
    const completed = completeUpdate(edited, "request-1", preview("revision-1"), 2);

    expect(completed.draft).toEqual({
      resourceIds: ["orders", "payments"],
      answer: "newer local draft",
    });
    expect(completed.activeSnapshotId).toBeNull();
    expect(getActiveReview(completed)).toBeNull();
    expect(completed.entries[0]).toMatchObject({
      status: "ready",
      answers: { resourceIds: ["orders"], answer: "submitted" },
    });
  });

  it("keeps restored live state when an older request completes", () => {
    const first = completeUpdate(
      beginUpdate(
        initialize({ resourceIds: ["orders"], answer: "first" }),
        "request-1",
        "entry-1",
        1,
      ).state,
      "request-1",
      preview("revision-1"),
      2,
    );
    const pending = beginUpdate(first, "request-2", "entry-2", 3).state;
    const restored = restore(pending, "entry-1");
    const completed = completeUpdate(restored, "request-2", preview("revision-2"), 4);

    expect(completed.draft.answer).toBe("first");
    expect(completed.activeSnapshotId).toBe("entry-1");
    expect(getActiveReview(completed)?.revision).toBe("revision-1");
    expect(completed.entries[1].status).toBe("ready");
  });

  it("branches from the restored snapshot and preserves earlier history", () => {
    const first = completeUpdate(
      beginUpdate(
        initialize({ resourceIds: ["orders"], answer: "first" }),
        "request-1",
        "entry-1",
        1,
      ).state,
      "request-1",
      preview("revision-1"),
      2,
    );
    const edited = localEdit(first, { answer: "second" });
    const second = completeUpdate(
      beginUpdate(edited, "request-2", "entry-2", 3).state,
      "request-2",
      preview("revision-2"),
      4,
    );
    const restored = restore(second, "entry-1");
    const branched = beginUpdate(restored, "request-3", "entry-3", 5);

    expect(restored.draft.answer).toBe("first");
    expect(getActiveReview(restored)?.revision).toBe("revision-1");
    expect(restored.entries).toBe(second.entries);
    expect(branched.state.entries[2]).toMatchObject({
      id: "entry-3",
      parentId: "entry-1",
    });
  });

  it("deeply freezes new data while leaving old snapshots untouched", () => {
    const started = beginUpdate(
      initialize(Object.freeze({
        resourceIds: Object.freeze(["orders"]),
        answer: "submitted",
      })),
      "request-1",
      "entry-1",
      1,
    );
    const oldEntry = started.state.entries[0];
    const reply = preview("revision-1");
    Object.freeze(reply.patches);
    const completed = completeUpdate(started.state, "request-1", reply, 2);
    const readyEntry = completed.entries[0];

    expect(oldEntry.status).toBe("pending");
    expect(readyEntry).not.toBe(oldEntry);
    expect(completed.activeSnapshotId).toBe("entry-1");
    expect(Object.isFrozen(completed)).toBe(true);
    expect(Object.isFrozen(completed.entries)).toBe(true);
    expect(Object.isFrozen(readyEntry)).toBe(true);
    expect(Object.isFrozen(readyEntry.answers.resourceIds)).toBe(true);
    if (readyEntry.status !== "ready") throw new Error("Expected ready.");
    expect(Object.isFrozen(readyEntry.review)).toBe(true);
    expect(Object.isFrozen(readyEntry.review.patches)).toBe(true);
    const firstPatch = readyEntry.review.patches[0];
    if (firstPatch.op === "remove") throw new Error("Expected upsert patch.");
    expect(Object.isFrozen(firstPatch.value)).toBe(true);
    expect(Object.isFrozen(readyEntry.review.diff.changes[0].before)).toBe(true);
    expect(Object.isFrozen(readyEntry.review.diff.findings[0].changeIds)).toBe(true);
    expect(Object.isFrozen(readyEntry.review.diff.verification[0].value)).toBe(true);
  });

  it("retains failed submitted answers and keeps the draft editable", () => {
    const started = beginUpdate(
      initialize({ resourceIds: ["orders"], answer: "submitted" }),
      "request-1",
      "entry-1",
      1,
    );
    const failed = failUpdate(started.state, "request-1", new Error("offline"), 2);

    expect(failed.entries).toHaveLength(1);
    expect(failed.entries[0]).toMatchObject({
      id: "entry-1",
      status: "failed",
      error: "offline",
      answers: { resourceIds: ["orders"], answer: "submitted" },
    });
    expect(failed.pendingRequest).toBeNull();
    expect(canUpdate(failed)).toBe(true);
    expect(failUpdate(failed, "request-1", "duplicate")).toBe(failed);

    const edited = localEdit(failed, { answer: "try again" });
    expect(edited.entries).toBe(failed.entries);
    expect(edited.draft.answer).toBe("try again");

    const restored = restore(failed, "entry-1");
    expect(restored.activeSnapshotId).toBe("entry-1");
    expect(restored.draft.answer).toBe("submitted");
    expect(getActiveReview(restored)).toBeNull();
  });

  it("confirms by appending a new snapshot instead of mutating the ready one", () => {
    const ready = completeUpdate(
      beginUpdate(
        initialize({ resourceIds: ["orders"], answer: "answer" }),
        "request-1",
        "entry-1",
        1,
      ).state,
      "request-1",
      preview("revision-1"),
      2,
    );
    const oldReady = ready.entries[0];
    const confirmed = confirm(
      ready,
      { requestId: "request-1" },
      "revision-1",
      { snapshotId: "confirmation-1", createdAt: 3 },
    );

    expect(confirmed.entries).toHaveLength(2);
    expect(confirmed.entries[0]).toBe(oldReady);
    expect(oldReady.status).toBe("ready");
    expect(confirmed.entries[1]).toMatchObject({
      id: "confirmation-1",
      parentId: "entry-1",
      status: "confirmed",
      confirmationOf: "entry-1",
    });
    expect(confirmed.activeSnapshotId).toBe("confirmation-1");
    expect(getActiveReview(confirmed)?.revision).toBe("revision-1");
    expect(confirm(confirmed, "request-1", "revision-1")).toBe(confirmed);
  });

  it("rejects confirmation for an inactive, dirty, or pending review", () => {
    const first = completeUpdate(
      beginUpdate(
        initialize({ resourceIds: ["orders"], answer: "first" }),
        "request-1",
        "entry-1",
        1,
      ).state,
      "request-1",
      preview("revision-1"),
      2,
    );
    const second = completeUpdate(
      beginUpdate(
        localEdit(first, { answer: "second" }),
        "request-2",
        "entry-2",
        3,
      ).state,
      "request-2",
      preview("revision-2"),
      4,
    );

    expect(confirm(second, "entry-1", "revision-1")).toBe(second);

    const dirty = localEdit(second, { answer: "unsubmitted" });
    expect(confirm(dirty, "entry-2", "revision-2")).toBe(dirty);

    const pending = beginUpdate(dirty, "request-3", "entry-3", 5).state;
    expect(confirm(pending, "entry-2", "revision-2")).toBe(pending);
  });
});
