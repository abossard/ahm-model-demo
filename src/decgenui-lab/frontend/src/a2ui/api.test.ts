import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { ApiFailure, createSession, RevisionConflictError, setHttpTraceListener } from "../api";
import type { TraceEntry } from "../debug/trace";
import {
  createBuilderSession,
  fetchAzureResources,
  fetchBuilderCatalog,
  fetchBuilderTranscript,
  fetchBuilderWorkloads,
  loadBuilderSession,
  parseNdjson,
  parseSseFrames,
  sendBuilderTurn,
  streamBuilderTurn,
} from "./api";
import { rendererTurnMessageSchema } from "./contracts";
import type { BuilderMessageData, BuilderProgress, TurnRequest } from "./contracts";
import { createSurfaceMessage, questionComponents, SESSION, validSnapshot } from "./testFixtures";

const fetchMock = vi.fn();
let traces: Omit<TraceEntry, "id">[] = [];

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
  traces = [];
  setHttpTraceListener(entry => traces.push(entry));
});
afterEach(() => {
  vi.unstubAllGlobals();
  setHttpTraceListener(null);
});

const shared = (name: string): unknown => JSON.parse(readFileSync(new URL(`../../../shared/a2ui/${name}`, import.meta.url), "utf8"));
const json = (body: unknown, status = 200, type = "application/json") =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": type } });
const frame = (event: string, data: unknown) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;

function sse(text: string, size: number): Response {
  const bytes = new TextEncoder().encode(text);
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (let at = 0; at < bytes.length; at += size) controller.enqueue(bytes.slice(at, at + size));
      controller.close();
    },
  });
  return new Response(body, { status: 200, headers: { "content-type": "text/event-stream" } });
}

const message = createSurfaceMessage(questionComponents.slice(0, 1));
const snapshot = validSnapshot({ revision: 1 });
const committed = {
  status: "ok", sessionId: SESSION, turnId: "trn_1_abcd", baseRevision: 0, revision: 1, etag: "etag-1", summary: "Analyzed.",
  assistantReply: "I read 2 resources.", messages: [message], repairAttempts: 0, snapshot,
  usage: { inputTokens: 100, outputTokens: 20, totalTokens: 120, latencyMs: 2500 },
};
const request: TurnRequest = {
  turnId: "trn_1_abcd",
  expectedRevision: 0,
  message: { version: "1.0", action: { name: "analyze_workload", surfaceId: "health-builder", sourceComponentId: "hero-go", timestamp: "2026-12-09T00:00:00.000Z", context: {} } },
};
const happyStream = [
  frame("progress", { stage: "tools", message: "Reading resources", round: 1 }),
  frame("progress", { stage: "model", message: "Building the model", round: 2, tokensTotal: 90 }),
  frame("a2ui_message", { index: 0, total: 1, message }),
  frame("assistant_reply", { text: "I read 2 resources." }),
  frame("committed", committed),
].join("");

describe("server-sent event frames", () => {
  it.each<[string, string, { event: string; data: string }[], string]>([
    ["one frame", 'event: progress\ndata: {"a":1}\n\n', [{ event: "progress", data: '{"a":1}' }], ""],
    ["a frame with CRLF", 'event: progress\r\ndata: {"a":1}\r\n\r\n', [{ event: "progress", data: '{"a":1}' }], ""],
    ["a cut frame", 'event: progress\ndata: {"a"', [], 'event: progress\ndata: {"a"'],
    ["a frame and a cut frame", 'event: a\ndata: 1\n\nevent: b\ndata: 2', [{ event: "a", data: "1" }], "event: b\ndata: 2"],
    ["two frames", "event: a\ndata: 1\n\nevent: b\ndata: 2\n\n", [{ event: "a", data: "1" }, { event: "b", data: "2" }], ""],
    ["a frame with several data lines", "event: a\ndata: x\ndata: y\n\n", [{ event: "a", data: "x\ny" }], ""],
    ["a frame without an event name", "data: 3\n\n", [{ event: "message", data: "3" }], ""],
    ["a comment and a retry line", ": keep-alive\nretry: 10\nevent: a\ndata: 4\n\n", [{ event: "a", data: "4" }], ""],
    ["a frame with no data", "event: a\n\n", [], ""],
    ["no data at all", "", [], ""],
  ])("splits %s", (_name, buffer, frames, rest) => {
    expect(parseSseFrames(buffer)).toEqual({ frames, rest });
  });

  it("gives the same frames however the text is cut", () => {
    const whole = parseSseFrames(happyStream).frames;
    for (const size of [1, 2, 3, 7, 50]) {
      let buffer = "";
      const frames: { event: string; data: string }[] = [];
      for (let at = 0; at < happyStream.length; at += size) {
        buffer += happyStream.slice(at, at + size);
        const parsed = parseSseFrames(buffer);
        frames.push(...parsed.frames);
        buffer = parsed.rest;
      }
      expect(frames, `size ${size}`).toEqual(whole);
    }
    expect(whole.map(item => item.event)).toEqual(["progress", "progress", "a2ui_message", "assistant_reply", "committed"]);
  });
});

describe("streamBuilderTurn", () => {
  it.each([1, 13, 4096])("hands each event to its handler in order, in chunks of %i bytes, and returns the committed turn", async size => {
    fetchMock.mockResolvedValueOnce(sse(happyStream, size));
    const seen: string[] = [];
    const result = await streamBuilderTurn(SESSION, request, {
      onProgress: (progress: BuilderProgress) => seen.push(`progress:${progress.message}`),
      onMessage: (data: BuilderMessageData) => seen.push(`message:${data.index}/${data.total}`),
      onAssistantReply: text => seen.push(`reply:${text}`),
    });
    expect(seen).toEqual(["progress:Reading resources", "progress:Building the model", "message:0/1", "reply:I read 2 resources."]);
    expect(result.revision).toBe(1);
    expect(result.snapshot.sessionId).toBe(SESSION);
    expect(result.usage?.totalTokens).toBe(120);
  });

  it("posts the turn as JSON with the owner cookie and records the trace", async () => {
    fetchMock.mockResolvedValueOnce(sse(happyStream, 64));
    await streamBuilderTurn(SESSION, request);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe(`/api/a2ui-builder/sessions/${SESSION}/turns/stream`);
    expect(init).toMatchObject({ method: "POST", credentials: "include" });
    expect(init.headers).toMatchObject({ "Content-Type": "application/json", Accept: "text/event-stream" });
    expect(JSON.parse(init.body)).toEqual(request);
    expect(rendererTurnMessageSchema.safeParse(JSON.parse(init.body).message).success).toBe(true);
    expect(traces.map(entry => [entry.sender, entry.protocol, entry.status])).toEqual([["client", "a2ui", "sent"], ["server", "a2ui", "accepted"]]);
    expect(traces[1].title).toContain("rev 1");
    expect(traces[1].title).toContain("1 a2ui messages");
    expect(traces[1].meta).toMatchObject({ tokensTotal: 120, tokensIn: 100, tokensOut: 20 });
    expect(JSON.parse(traces[1].raw)).toMatchObject({ revision: 1, assistantReply: "I read 2 resources.", messages: [message] });
  });

  it("throws a revision conflict for a conflict frame and keeps the current revision", async () => {
    fetchMock.mockResolvedValueOnce(sse(frame("progress", { stage: "a", message: "b" }) + frame("conflict", { type: "t", title: "Stale session revision", status: 409, detail: "Session is at revision 4.", currentRevision: 4, currentEtag: "e4" }), 20));
    const error = await streamBuilderTurn(SESSION, request).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(RevisionConflictError);
    expect((error as RevisionConflictError).currentRevision).toBe(4);
    expect(traces.at(-1)).toMatchObject({ status: "rejected" });
  });

  it("throws a revision conflict for the 409 status before the stream opens", async () => {
    fetchMock.mockResolvedValueOnce(json({ type: "t", title: "Stale session revision", status: 409, detail: "Stale.", currentRevision: 7 }, 409, "application/problem+json"));
    const error = await streamBuilderTurn(SESSION, request).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(RevisionConflictError);
    expect((error as RevisionConflictError).currentRevision).toBe(7);
    expect(traces.at(-1)).toMatchObject({ sender: "server", status: "rejected" });
  });

  it.each([
    ["a failed frame", frame("failed", { type: "t", title: "Turn failed", status: 502, detail: "The agent gave up." }), 502, "HTTP 502: Turn failed"],
    ["a 400 status", "", 400, "HTTP 400"],
  ])("throws an API failure for %s", async (name, body, status, title) => {
    fetchMock.mockResolvedValueOnce(name === "a failed frame"
      ? sse(body, 32)
      : json({ type: "t", title: "The request is not valid", status: 400, detail: "d", errors: { "/turnId": ["bad"] } }, 400, "application/problem+json"));
    const error = await streamBuilderTurn(SESSION, request).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(ApiFailure);
    expect((error as ApiFailure).status).toBe(status);
    expect((error as ApiFailure).title).toContain(title);
  });

  it.each([
    ["no committed event", frame("progress", { stage: "a", message: "b" }), "Incomplete event stream"],
    ["a committed event that breaks the contract", frame("committed", { ...committed, messages: [] }), "does not match the frozen contract"],
    ["an event that is not JSON", "event: progress\ndata: {oops\n\n", "is not JSON"],
    ["a message event with a wrong version", frame("a2ui_message", { index: 0, total: 1, message: { version: "0.8", deleteSurface: { surfaceId: "x" } } }), "does not match the frozen contract"],
  ])("fails for %s", async (_name, body, title) => {
    fetchMock.mockResolvedValueOnce(sse(body, 25));
    const error = await streamBuilderTurn(SESSION, request).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(ApiFailure);
    expect((error as ApiFailure).title).toContain(title);
  });

  it("ignores an event name it does not know", async () => {
    fetchMock.mockResolvedValueOnce(sse(frame("future_event", { a: 1 }) + frame("committed", committed), 30));
    await expect(streamBuilderTurn(SESSION, request)).resolves.toMatchObject({ revision: 1 });
  });

  it("reports a network failure with a trace entry", async () => {
    fetchMock.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    await expect(streamBuilderTurn(SESSION, request)).rejects.toMatchObject({ title: expect.stringContaining("Cannot reach server") });
    expect(traces.map(entry => entry.status)).toEqual(["sent", "rejected"]);
  });
});

// A component that this renderer cannot read must reach the surface engine, which reports it. The wire must not fail first.
const unreadable = { version: "1.0", updateComponents: { surfaceId: "health-builder", components: [{ id: "q-title", component: "Text", text: "x", variant: "heading" }] } };

describe("a component that the renderer cannot read", () => {
  it.each<[string, string, unknown[]]>([
    ["in a live message event", frame("a2ui_message", { index: 0, total: 1, message: unreadable }) + frame("committed", committed), [unreadable]],
    ["in the messages of the committed event", frame("committed", { ...committed, messages: [unreadable] }), []],
    ["in the committed surface", frame("committed", { ...committed, snapshot: { ...snapshot, surface: { ...snapshot.surface, messages: [unreadable] } } }), []],
  ])("passes the wire %s", async (_name, body, live) => {
    fetchMock.mockResolvedValueOnce(sse(body, 40));
    const seen: unknown[] = [];
    await expect(streamBuilderTurn(SESSION, request, { onMessage: data => seen.push(data.message) })).resolves.toMatchObject({ revision: 1 });
    expect(seen).toEqual(live);
  });

  it("passes the plain turn response, the snapshot transcript and the agent transcript", async () => {
    fetchMock.mockResolvedValueOnce(json({ ...committed, messages: [unreadable] }));
    await expect(sendBuilderTurn(SESSION, request)).resolves.toMatchObject({ revision: 1 });
    const record = { direction: "agent_to_renderer", turnId: "trn_1_abcd", revision: 1, message: unreadable };
    fetchMock.mockResolvedValueOnce(json({ ...snapshot, transcript: [record] }));
    await expect(loadBuilderSession(SESSION)).resolves.toMatchObject({ revision: 1 });
    fetchMock.mockResolvedValueOnce(new Response(`${JSON.stringify(unreadable)}\n`, { status: 200, headers: { "content-type": "application/x-ndjson" } }));
    await expect(fetchBuilderTranscript(SESSION, "agent_to_renderer")).resolves.toHaveLength(1);
  });

  it.each([
    ["a message of another version", { version: "0.8", updateComponents: {} }],
    ["a message that is not an object", "text"],
  ])("still refuses %s", async (_name, bad) => {
    fetchMock.mockResolvedValueOnce(sse(frame("committed", { ...committed, messages: [bad] }), 40));
    await expect(streamBuilderTurn(SESSION, request)).rejects.toBeInstanceOf(ApiFailure);
  });
});

describe("the owner cookie", () => {
  const created = (url: string) => (url.endsWith("/api/sessions")
    ? json({ sessionId: SESSION, revision: 0, etag: null }, 201)
    : json({ sessionId: SESSION, revision: 0, etag: "etag-0", surfaceId: "health-builder", catalogId: snapshot.surface.catalogId, snapshot: validSnapshot({ revision: 0 }) }, 201));
  const start = (kind: "lab" | "builder") => (kind === "lab" ? createSession() : createBuilderSession({ workloadId: "contoso-commerce" }));
  const tick = () => new Promise(resolve => setTimeout(resolve, 0));

  it.each<["lab" | "builder", "lab" | "builder", boolean]>([
    ["lab", "builder", false],
    ["builder", "lab", false],
    ["lab", "builder", true],
    ["builder", "lab", true],
  ])("sends the %s POST and the %s POST one at a time, when the first fails: %s", async (first, second, firstFails) => {
    const answers: ((response: Response | Error) => void)[] = [];
    fetchMock.mockImplementation(() => new Promise((resolve, reject) => answers.push(answer => (answer instanceof Error ? reject(answer) : resolve(answer)))));

    const one = start(first).catch((error: unknown) => error);
    const two = start(second);
    await tick();
    expect(fetchMock).toHaveBeenCalledTimes(1);

    answers[0](firstFails ? new TypeError("Failed to fetch") : created(fetchMock.mock.calls[0][0] as string));
    await tick();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    answers[1](created(fetchMock.mock.calls[1][0] as string));
    await expect(two).resolves.toMatchObject({ sessionId: SESSION });
    expect(await one).toEqual(firstFails ? expect.any(Error) : expect.objectContaining({ sessionId: SESSION }));
  });
});

describe("plain requests", () => {
  it("reads the catalog", async () => {
    fetchMock.mockResolvedValueOnce(json(shared("health-builder-catalog.json")));
    const catalog = await fetchBuilderCatalog();
    expect(catalog.protocolVersion).toBe("1.0");
    expect(fetchMock.mock.calls[0][0]).toBe("/api/a2ui-builder/catalog");
    expect(fetchMock.mock.calls[0][1]).toMatchObject({ credentials: "include" });
  });

  it.each([
    ["without a default scope", undefined],
    ["with the default Azure scope", { subscriptionId: "11111111-1111-1111-1111-111111111111", resourceGroup: "rg-anboahmdemo" }],
  ])("reads the starter workloads %s", async (_name, scope) => {
    fetchMock.mockResolvedValueOnce(json({ ...(shared("starter-workloads.json") as object), ...(scope ? { defaultAzureScope: scope } : {}) }));
    const catalog = await fetchBuilderWorkloads();
    expect(catalog.workloads.length).toBeGreaterThan(1);
    expect(catalog.defaultAzureScope).toEqual(scope);
    expect(fetchMock.mock.calls[0][0]).toBe("/api/a2ui-builder/workloads");
  });

  it("lists the resources of a resource group with an encoded query", async () => {
    fetchMock.mockResolvedValueOnce(json({ subscriptionId: "11111111-1111-1111-1111-111111111111", resourceGroup: "rg (a)", resources: [] }));
    await fetchAzureResources("11111111-1111-1111-1111-111111111111", "rg (a)");
    expect(fetchMock.mock.calls[0][0]).toBe("/api/a2ui-builder/azure/resources?subscriptionId=11111111-1111-1111-1111-111111111111&resourceGroup=rg+%28a%29");
  });

  it.each([
    ["a starter workload", { workloadId: "contoso-commerce" }],
    ["a custom scope", { customScope: { subscriptionId: "11111111-1111-1111-1111-111111111111", resourceGroup: "rg-anboahmdemo" } }],
  ])("creates a session from %s", async (_name, body) => {
    fetchMock.mockResolvedValueOnce(json({ sessionId: SESSION, revision: 0, etag: "etag-0", surfaceId: "health-builder", catalogId: snapshot.surface.catalogId, snapshot: validSnapshot({ revision: 0 }) }, 201));
    const created = await createBuilderSession(body);
    expect(created.sessionId).toBe(SESSION);
    expect(created.revision).toBe(0);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("/api/a2ui-builder/sessions");
    expect(init).toMatchObject({ method: "POST", credentials: "include" });
    expect(JSON.parse(init.body)).toEqual(body);
  });

  it("loads a session, and maps 404 to null", async () => {
    fetchMock.mockResolvedValueOnce(json(snapshot));
    expect((await loadBuilderSession(SESSION))?.revision).toBe(1);
    expect(fetchMock.mock.calls[0][0]).toBe(`/api/a2ui-builder/sessions/${SESSION}`);
    fetchMock.mockResolvedValueOnce(json({ type: "t", title: "Session not found", status: 404, detail: "Session not found." }, 404, "application/problem+json"));
    expect(await loadBuilderSession(SESSION)).toBeNull();
  });

  it("rejects a session that breaks the contract", async () => {
    fetchMock.mockResolvedValueOnce(json({ ...snapshot, revision: "one" }));
    await expect(loadBuilderSession(SESSION)).rejects.toBeInstanceOf(ApiFailure);
  });

  it("posts a turn without the stream", async () => {
    fetchMock.mockResolvedValueOnce(json(committed));
    const turn = await sendBuilderTurn(SESSION, request);
    expect(turn.assistantReply).toBe("I read 2 resources.");
    expect(fetchMock.mock.calls[0][0]).toBe(`/api/a2ui-builder/sessions/${SESSION}/turns`);
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual(request);
  });

  it("throws a revision conflict for the 409 status of a plain turn", async () => {
    fetchMock.mockResolvedValueOnce(json({ type: "t", title: "Stale session revision", status: 409, detail: "Stale.", currentRevision: 3, currentEtag: "e" }, 409, "application/problem+json"));
    await expect(sendBuilderTurn(SESSION, request)).rejects.toBeInstanceOf(RevisionConflictError);
  });

  it.each([
    ["every record", undefined, "", 2],
    ["the agent messages", "agent_to_renderer" as const, "?direction=agent_to_renderer", 1],
    ["the renderer messages", "renderer_to_agent" as const, "?direction=renderer_to_agent", 1],
  ])("reads the transcript: %s", async (_name, direction, query, count) => {
    const agent = message;
    const renderer = request.message;
    const lines = direction === "agent_to_renderer"
      ? [agent]
      : direction === "renderer_to_agent"
        ? [renderer]
        : [{ direction: "agent_to_renderer", turnId: "trn_1_abcd", revision: 1, message: agent }, { direction: "renderer_to_agent", turnId: "trn_1_abcd", revision: 0, message: renderer }];
    fetchMock.mockResolvedValueOnce(new Response(lines.map(line => JSON.stringify(line)).join("\n") + "\n", { status: 200, headers: { "content-type": "application/x-ndjson; charset=utf-8" } }));
    const result = await (direction === undefined ? fetchBuilderTranscript(SESSION) : direction === "agent_to_renderer" ? fetchBuilderTranscript(SESSION, direction) : fetchBuilderTranscript(SESSION, direction));
    expect(result).toHaveLength(count);
    expect(fetchMock.mock.calls[0][0]).toBe(`/api/a2ui-builder/sessions/${SESSION}/transcript${query}`);
  });

  it.each([
    ["blank lines", '\n{"a":1}\n\n{"a":2}\n', 2],
    ["no text", "", 0],
  ])("parses NDJSON with %s", (_name, text, count) => {
    expect(parseNdjson(text, z.object({ a: z.number() }), "Test")).toHaveLength(count);
  });

  it("rejects an NDJSON line that is not JSON or not in the contract", () => {
    expect(() => parseNdjson("{oops", z.object({ a: z.number() }), "Test")).toThrow(ApiFailure);
    expect(() => parseNdjson('{"b":1}', z.object({ a: z.number() }), "Test")).toThrow(ApiFailure);
  });
});
