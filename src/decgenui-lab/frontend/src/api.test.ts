import { afterEach, describe, expect, it, vi } from "vitest";
import { describeError, setHttpTraceListener, streamSessionTurn, tracedFetch } from "./api";
import type { TraceEntry } from "./debug/trace";
import { emptySpec } from "./patches";

afterEach(() => {
  setHttpTraceListener(null);
  vi.unstubAllGlobals();
});

describe("describeError", () => {
  it.each([
    {
      name: "WebKit network Load failed",
      error: new TypeError("Load failed"),
      expectedTitle: /Cannot reach the API server/,
      forbiddenTitle: /^Load failed$/i,
    },
    {
      name: "Chromium network Failed to fetch",
      error: new TypeError("Failed to fetch"),
      expectedTitle: /Cannot reach the API server/,
      forbiddenTitle: /^Load failed$/i,
    },
    {
      name: "Plain Load failed error uses fallback title",
      error: new Error("Load failed"),
      expectedTitle: /Session request failed/,
      forbiddenTitle: /^Load failed$/i,
    },
  ])("replaces $name with a descriptive title and preserves raw detail", ({ error, expectedTitle, forbiddenTitle }) => {
    const info = describeError(error, "Session request failed");
    expect(info.title).toMatch(expectedTitle);
    expect(info.title).not.toMatch(forbiddenTitle);
    expect(info.detail).toContain(error.message);
  });
});

describe("tracedFetch", () => {
  it.each([
    {
      name: "200 NDJSON turn with token headers",
      url: "/api/sessions/ses_1/turns",
      init: { method: "POST", body: '{"kind":"prompt","prompt":"hi"}' },
      response: () => new Response('{"op":"add","path":"/root","value":"r"}\n', {
        status: 200,
        statusText: "OK",
        headers: {
          "content-type": "application/x-ndjson",
          "X-Session-Revision": "1",
          "X-Turn-Tokens-In": "120",
          "X-Turn-Tokens-Out": "45",
          "X-Turn-Tokens-Total": "165",
          "X-Turn-Latency-Ms": "310",
        },
      }),
      expectedServerStatus: "accepted",
      expectedTitle: /200 OK · rev 1 \(1 patches · 165 tok\)/,
      expectedTokens: 165,
    },
    {
      name: "409 conflict problem response",
      url: "/api/sessions/ses_1/turns",
      init: { method: "POST", body: '{"expectedRevision":0}' },
      response: () => new Response('{"status":409,"title":"Stale session revision"}', {
        status: 409,
        statusText: "Conflict",
        headers: { "content-type": "application/problem+json" },
      }),
      expectedServerStatus: "rejected",
      expectedTitle: /409 Conflict/,
      expectedTokens: undefined,
    },
  ])("transparently records client and server bubbles for $name", async ({
    url, init, response, expectedServerStatus, expectedTitle, expectedTokens,
  }) => {
    const recorded: Omit<TraceEntry, "id">[] = [];
    setHttpTraceListener(entry => recorded.push(entry));
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(response()));

    await tracedFetch(url, init);

    expect(recorded).toHaveLength(2);
    expect(recorded[0]).toMatchObject({ sender: "client", status: "sent", title: `POST ${url}` });
    expect(recorded[1]).toMatchObject({ sender: "server", status: expectedServerStatus });
    expect(recorded[1].title).toMatch(expectedTitle);
    expect(recorded[1].meta?.sizeBytes).toBeGreaterThan(0);
    expect(recorded[1].meta?.tokensTotal).toBe(expectedTokens);
  });

  it("transparently records network failures with a descriptive title", async () => {
    const recorded: Omit<TraceEntry, "id">[] = [];
    setHttpTraceListener(entry => recorded.push(entry));
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("Load failed")));

    await expect(tracedFetch("/api/sessions/ses_1", { method: "GET" })).rejects.toThrow(/Cannot reach server/);
    expect(recorded).toHaveLength(2);
    expect(recorded[0]).toMatchObject({ sender: "client", status: "sent", title: "GET /api/sessions/ses_1" });
    expect(recorded[1]).toMatchObject({ sender: "server", status: "rejected" });
    expect(recorded[1].title).not.toBe("Load failed");
  });

  it("streams SSE progress, patches, and token usage cleanly in streamSessionTurn", async () => {
    const recorded: Omit<TraceEntry, "id">[] = [];
    const progressEvents: string[] = [];
    const patchCounts: number[] = [];
    setHttpTraceListener(entry => recorded.push(entry));

    const sseBody = [
      `event: progress\ndata: ${JSON.stringify({ stage: "model_round", message: "Calling gpt-54-mini (round 1)" })}\n\n`,
      `event: patch\ndata: ${JSON.stringify({ index: 0, total: 2, patch: { op: "add", path: "/elements/m1", value: { type: "Metric", props: { label: "CPU", value: "42%" } } } })}\n\n`,
      `event: patch\ndata: ${JSON.stringify({ index: 1, total: 2, patch: { op: "add", path: "/root", value: "m1" } })}\n\n`,
      `event: committed\ndata: ${JSON.stringify({
        sessionId: "ses_sse_1",
        baseRevision: 0,
        revision: 1,
        etag: "\"v1\"",
        turnId: "trn_1",
        title: "CPU check",
        domain: "metrics",
        summary: "Added CPU metric",
        usage: { inputTokens: 800, outputTokens: 120, totalTokens: 920, latencyMs: 610, cachedTokens: 100, reasoningTokens: 20 },
        state: { cpu: 42 },
        uiSpec: { root: "m1", elements: { m1: { type: "Metric", props: { label: "CPU", value: "42%" } } } },
        history: [],
      })}\n\n`,
    ].join("");

    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(sseBody, {
      status: 200,
      headers: { "content-type": "text/event-stream" },
    })));

    const result = await streamSessionTurn(
      "ses_sse_1",
      { turnId: "trn_1", kind: "prompt", prompt: "Show CPU", expectedRevision: 0 },
      emptySpec(),
      {
        onProgress: evt => progressEvents.push(evt.stage),
        onPatch: (_spec, applied) => patchCounts.push(applied),
      },
    );

    expect(progressEvents).toEqual(["model_round"]);
    expect(patchCounts).toEqual([2]);
    expect(result.snapshot.revision).toBe(1);
    expect(result.usage?.totalTokens).toBe(920);
    expect(recorded).toHaveLength(2);
    expect(recorded[1].title).toContain("920 tok");
    expect(recorded[1].meta?.tokensTotal).toBe(920);
    expect(recorded[1].meta?.tokensCached).toBe(100);
    expect(recorded[1].meta?.tokensReasoning).toBe(20);
  });
});
