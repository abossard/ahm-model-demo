import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { BuilderStreamHandlers } from "./api";
import { catalogDocumentSchema, HEALTH_CATALOG_ID, starterWorkloadCatalogSchema } from "./contracts";
import type { A2uiComponent, BuilderSessionSnapshot, TurnRequest, TurnResponse } from "./contracts";
import { createSurfaceMessage, questionComponents, SESSION, SURFACE_ID, validSnapshot } from "./testFixtures";

const api = vi.hoisted(() => ({
  fetchBuilderCatalog: vi.fn(),
  fetchBuilderWorkloads: vi.fn(),
  loadBuilderSession: vi.fn(),
  createBuilderSession: vi.fn(),
  streamBuilderTurn: vi.fn(),
}));
vi.mock("./api", () => api);

const shared = (name: string): unknown => JSON.parse(readFileSync(new URL(`../../../shared/a2ui/${name}`, import.meta.url), "utf8"));
const SAVED = "ses_savedsavedsavedsavedsaved0001";
const HASHED = "ses_hashedhashedhashedhashed00002";

/** A fresh copy of the store module, with a browser stub that holds the storage and the address bar. */
async function stubWindow(options: { hash?: string; saved?: string } = {}) {
  vi.resetModules();
  const key = "decgenui.a2uiBuilderSessionId";
  const storage = new Map<string, string>();
  if (options.saved) storage.set(key, options.saved);
  const replaceState = vi.fn();
  vi.stubGlobal("window", {
    location: { hash: options.hash ?? "", pathname: "/", search: "" },
    history: { replaceState },
    localStorage: { getItem: (name: string) => storage.get(name) ?? null, setItem: (name: string, value: string) => storage.set(name, value), removeItem: (name: string) => storage.delete(name) },
  });
  const store = await import("./store");
  const lab = await import("../api");
  return { store, storage, replaceState, key, RevisionConflictError: lab.RevisionConflictError };
}

const catalog = catalogDocumentSchema.parse(shared("health-builder-catalog.json"));
const workloads = { ...starterWorkloadCatalogSchema.parse(shared("starter-workloads.json")), defaultAzureScope: { subscriptionId: "11111111-1111-1111-1111-111111111111", resourceGroup: "rg-anboahmdemo" } };

const created = (snapshot: BuilderSessionSnapshot) => ({ sessionId: snapshot.sessionId, revision: snapshot.revision, etag: snapshot.etag, surfaceId: SURFACE_ID, catalogId: HEALTH_CATALOG_ID, snapshot });
const turn = (snapshot: BuilderSessionSnapshot, reply = "I read 2 resources."): TurnResponse => ({
  status: "ok", sessionId: snapshot.sessionId, turnId: "trn_1_abcd", baseRevision: snapshot.revision - 1, revision: snapshot.revision, etag: snapshot.etag,
  summary: "Done.", assistantReply: reply, messages: [createSurfaceMessage(questionComponents.slice(0, 1)) as never], repairAttempts: 0, snapshot,
  usage: { inputTokens: 10, outputTokens: 5, totalTokens: 15, latencyMs: 1200 },
});
const broken: A2uiComponent[] = [{ id: "root", component: "Column", children: ["ghost"] }];

beforeEach(() => {
  for (const mock of Object.values(api)) mock.mockReset();
  api.fetchBuilderCatalog.mockResolvedValue(catalog);
  api.fetchBuilderWorkloads.mockResolvedValue(workloads);
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe("store calculations", () => {
  it("restores the exact state of a committed snapshot", async () => {
    const store = await import("./store");
    const snapshot = validSnapshot({ revision: 3, draft: { note: "kept" } });
    const restored = store.stateFromSnapshot(snapshot);
    expect(restored).toMatchObject({ sessionId: SESSION, revision: 3, etag: "etag-3", conflictRevision: null, surfaceDiagnostics: [] });
    expect(restored.chatHistory).toEqual(snapshot.chatHistory);
    expect(restored.compiledPreview).toEqual(snapshot.compiledPreview);
    expect(restored.state).toBe(snapshot.state);
    expect([...restored.surface!.components.keys()]).toEqual(questionComponents.map(component => component.id));
    expect(restored.surface!.dataModel.draft).toEqual({ note: "kept" });
    expect(restored.surface!.dataModel.stage).toBe("model");
  });

  it("keeps no surface and lists the problems when the committed surface cannot be read", async () => {
    const store = await import("./store");
    const restored = store.stateFromSnapshot(validSnapshot({ components: broken }));
    expect(restored.surface).toBeNull();
    expect(restored.surfaceDiagnostics[0]).toMatchObject({ code: "GRAPH_INVALID" });
    expect(restored.revision).toBe(1);
  });

  it.each([
    ["#a2ui-builder=ses_abcdefgh", "ses_abcdefgh"],
    ["#a2ui-builder=ses_abcdefgh-12_AB", "ses_abcdefgh-12_AB"],
    ["#a2ui-builder=short", null],
    ["#a2ui-builder=has space here", null],
    ["#a2ui-builder", null],
    ["#session=ses_abcdefgh", null],
    ["", null],
  ])("reads the session id of the address %j as %j", async (hash, expected) => {
    const store = await import("./store");
    expect(store.readHashSessionId(hash)).toBe(expected);
  });

  it.each([
    ["#a2ui-builder", true], ["#a2ui-builder=ses_abcdefgh", true], ["#a2ui-builderx", false], ["#session=ses_abcdefgh", false], ["", false],
  ])("says whether %j is a builder address: %s", async (hash, expected) => {
    const store = await import("./store");
    expect(store.isBuilderHash(hash)).toBe(expected);
  });

  it.each([
    [{ kind: "workload", workloadId: "contoso-commerce" } as const, { workloadId: "contoso-commerce" }],
    [{ kind: "azure", subscriptionId: "sub", resourceGroup: "rg-anboahmdemo" } as const, { customScope: { subscriptionId: "sub", resourceGroup: "rg-anboahmdemo" } }],
  ])("builds the create request of %j", async (source, expected) => {
    const store = await import("./store");
    expect(store.requestOf(source)).toEqual(expected);
  });

  const SUBSCRIPTION = "11111111-1111-4111-8111-111111111111";
  const armId = (group: string, subscription = SUBSCRIPTION) => `/subscriptions/${subscription}/resourceGroups/${group}/providers/Microsoft.Web/sites/api`;
  const starters = [{ id: "contoso-commerce", resourceGroup: "rg-contoso-commerce-prod" }, { id: "contoso-orders", resourceGroup: "rg-contoso-orders-prod" }];

  it.each([
    ["a starter workload group", "rg-contoso-orders-prod", [armId("rg-contoso-orders-prod")], { choice: "contoso-orders" }],
    ["a starter workload group in other letter case", "RG-Contoso-Commerce-Prod", [armId("rg-contoso-commerce-prod")], { choice: "contoso-commerce" }],
    ["a live Azure group", "rg-anboahmdemo", [armId("rg-anboahmdemo")], { choice: "azure", azure: { resourceGroup: "rg-anboahmdemo", subscriptionId: SUBSCRIPTION } }],
    ["a subscription in upper case", "rg-anboahmdemo", [armId("rg-anboahmdemo", SUBSCRIPTION.toUpperCase())], { choice: "azure", azure: { resourceGroup: "rg-anboahmdemo", subscriptionId: SUBSCRIPTION.toUpperCase() } }],
    ["a live group whose first id is not an ARM id", "rg-anboahmdemo", ["not-an-arm-id", armId("rg-anboahmdemo")], { choice: "azure", azure: { resourceGroup: "rg-anboahmdemo", subscriptionId: SUBSCRIPTION } }],
    ["a live group without any ARM id", "rg-anboahmdemo", [], { choice: "azure", azure: { resourceGroup: "rg-anboahmdemo" } }],
  ])("selects the toolbar of a restored session with %s", async (_name, resourceGroup, ids, expected) => {
    const store = await import("./store");
    const availableResources = ids.map(id => ({ id, name: "api", type: "Microsoft.Web/sites", resourceGroup, location: "westeurope", availabilityState: "Unknown" as const, metrics: [] }));
    expect(store.toolbarScopeOf({ resourceGroup, availableResources }, starters)).toEqual(expected);
  });

  it.each([
    ["the stage and the draft", "demo-model", { stage: "model", draft: { note: "x" } }],
    ["a selected entity", "e1", { selectedEntityId: "e1" }],
    ["nothing selected", null, {}],
  ])("builds the chat context from %s", async (_name, selected, expected) => {
    const store = await import("./store");
    const restored = store.stateFromSnapshot(validSnapshot({ draft: { note: "x" } }));
    const context = store.chatContextOf(restored.surface!, selected);
    expect(context).toMatchObject(selected === "demo-model" ? { stage: "model", draft: { note: "x" } } : expected);
    expect(context.selectedEntityId).toEqual(selected === "demo-model" ? "demo-model" : selected ?? undefined);
  });
});

describe("loading the builder", () => {
  it("loads the catalog and the starter workloads, and offers the default Azure scope", async () => {
    const { store } = await stubWindow();
    await store.useBuilder.getState().boot();
    const state = store.useBuilder.getState();
    expect(state).toMatchObject({ booted: true, catalogVersion: "1.0", sessionId: null, error: null });
    expect(state.workloads.map(workload => workload.id)).toEqual(expect.arrayContaining(["contoso-commerce", "contoso-orders"]));
    expect(state.defaultAzureScope).toEqual({ subscriptionId: "11111111-1111-1111-1111-111111111111", resourceGroup: "rg-anboahmdemo" });
    expect(state.catalogSummary).toContain("22 components");
    expect(state.catalog).toEqual(catalog);
    expect(api.loadBuilderSession).not.toHaveBeenCalled();
  });

  it.each([
    ["the address over the saved id", "#a2ui-builder=" + HASHED, SAVED, HASHED],
    ["the saved id without an address", "", SAVED, SAVED],
  ])("resumes the session from %s", async (_name, hash, saved, expectedId) => {
    const { store } = await stubWindow({ hash, saved });
    const snapshot = validSnapshot({ revision: 4, draft: { note: "kept" } });
    api.loadBuilderSession.mockResolvedValue(snapshot);
    await store.useBuilder.getState().boot();
    expect(api.loadBuilderSession).toHaveBeenCalledTimes(1);
    expect(api.loadBuilderSession).toHaveBeenCalledWith(expectedId);
    const state = store.useBuilder.getState();
    expect(state).toMatchObject({ sessionId: SESSION, revision: 4, etag: "etag-4" });
    expect(state.chatHistory).toEqual(snapshot.chatHistory);
    expect(state.surface!.dataModel.draft).toEqual({ note: "kept" });
  });

  it.each([
    ["the address over the saved id", "#a2ui-builder=" + HASHED, SAVED, HASHED, SESSION],
    ["the saved id without an address", "", SAVED, SAVED, SESSION],
    ["the address alone", "#a2ui-builder=" + HASHED, undefined, HASHED, SESSION],
  ])("stores the id of a session that it resumed from %s", async (_name, hash, saved, loadedId, expectedStored) => {
    const { store, storage, key } = await stubWindow({ hash, saved });
    api.loadBuilderSession.mockResolvedValue(validSnapshot({ revision: 2 }));
    await store.useBuilder.getState().boot();
    expect(api.loadBuilderSession).toHaveBeenCalledWith(loadedId);
    expect(storage.get(key)).toBe(expectedStored);
  });

  it.each([
    ["resolves", validSnapshot({ revision: 2 })],
    ["finds no session", null],
  ])("is not booted until the saved session %s", async (_name, snapshot) => {
    const { store } = await stubWindow({ hash: "#a2ui-builder=" + HASHED });
    let finish: (value: BuilderSessionSnapshot | null) => void = () => undefined;
    api.loadBuilderSession.mockReturnValue(new Promise<BuilderSessionSnapshot | null>(resolve => { finish = resolve; }));
    const booting = store.useBuilder.getState().boot();
    await vi.waitFor(() => expect(api.loadBuilderSession).toHaveBeenCalledTimes(1));
    expect(store.useBuilder.getState()).toMatchObject({ booted: false, catalogVersion: "1.0" });
    finish(snapshot);
    await booting;
    expect(store.useBuilder.getState().booted).toBe(true);
  });

  it.each([
    ["the saved id", "", SAVED, undefined],
    ["an address that holds the saved id", "#a2ui-builder=" + SAVED, SAVED, undefined],
    ["an address that is not the saved id", "#a2ui-builder=" + HASHED, SAVED, SAVED],
    ["an address without a saved id", "#a2ui-builder=" + HASHED, undefined, undefined],
  ])("forgets %s that the server does not know, and keeps another saved id", async (_name, hash, saved, kept) => {
    const { store, storage, key } = await stubWindow({ hash, saved });
    api.loadBuilderSession.mockResolvedValue(null);
    await store.useBuilder.getState().boot();
    expect(storage.get(key)).toBe(kept);
    expect(store.useBuilder.getState()).toMatchObject({ sessionId: null, error: null, booted: true });
  });

  it("keeps the saved id and shows the error when the server fails", async () => {
    const { store } = await stubWindow({ saved: SAVED });
    api.loadBuilderSession.mockRejectedValue(new Error("down"));
    await store.useBuilder.getState().boot();
    expect(store.useBuilder.getState()).toMatchObject({ sessionId: SAVED, error: { title: "down" } });
  });

  it("shows the error and stays unloaded when the catalog fails, so a retry can load it", async () => {
    const { store } = await stubWindow();
    api.fetchBuilderCatalog.mockRejectedValueOnce(new Error("no catalog"));
    await store.useBuilder.getState().boot();
    expect(store.useBuilder.getState()).toMatchObject({ booted: false, error: { title: "no catalog" } });
    await store.useBuilder.getState().boot();
    expect(store.useBuilder.getState().booted).toBe(true);
  });

  it("loads once when several callers start it together", async () => {
    const { store } = await stubWindow();
    await Promise.all([store.useBuilder.getState().boot(), store.useBuilder.getState().boot()]);
    expect(api.fetchBuilderCatalog).toHaveBeenCalledTimes(1);
  });
});

describe("the turn runner", () => {
  async function loaded(revision = 1) {
    const ctx = await stubWindow();
    ctx.store.useBuilder.setState({ ...ctx.store.stateFromSnapshot(validSnapshot({ revision })), booted: true });
    return ctx;
  }

  it.each([
    ["a starter workload", { kind: "workload", workloadId: "contoso-commerce" } as const, { workloadId: "contoso-commerce" }],
    ["the Azure resource group", { kind: "azure", subscriptionId: "11111111-1111-1111-1111-111111111111", resourceGroup: "rg-anboahmdemo" } as const, { customScope: { subscriptionId: "11111111-1111-1111-1111-111111111111", resourceGroup: "rg-anboahmdemo" } }],
  ])("starts a session from %s and runs the analysis at once", async (_name, source, expectedRequest) => {
    const { store, storage, key } = await stubWindow();
    const first = validSnapshot({ revision: 0 });
    const second = validSnapshot({ revision: 1 });
    api.createBuilderSession.mockResolvedValue(created(first));
    const midStream: { busy: boolean; progress: unknown; chat: string[] }[] = [];
    api.streamBuilderTurn.mockImplementation(async (_id: string, _request: TurnRequest, handlers: BuilderStreamHandlers) => {
      handlers.onProgress?.({ stage: "model", message: "Reading the resources", round: 1 });
      const state = store.useBuilder.getState();
      midStream.push({ busy: state.busy, progress: state.streamProgress, chat: state.chatHistory.map(entry => entry.text) });
      return turn(second);
    });

    await store.useBuilder.getState().startSession(source);

    expect(api.createBuilderSession).toHaveBeenCalledWith(expectedRequest);
    expect(storage.get(key)).toBe(SESSION);
    expect(api.streamBuilderTurn).toHaveBeenCalledTimes(1);
    const [sessionId, request] = api.streamBuilderTurn.mock.calls[0] as [string, TurnRequest];
    expect(sessionId).toBe(SESSION);
    expect(request.expectedRevision).toBe(0);
    expect(request.turnId).toMatch(/^trn_\d+_[A-Za-z0-9]+$/);
    expect(request.message).toMatchObject({
      version: "1.0",
      action: { name: "analyze_workload", sourceComponentId: "hero-go", surfaceId: SURFACE_ID, context: {}, userMessage: "Analyze this workload and propose a health model." },
    });
    expect(midStream).toEqual([{ busy: true, progress: { stage: "model", message: "Reading the resources", round: 1 }, chat: ["Analyze this workload and propose a health model."] }]);
    const state = store.useBuilder.getState();
    expect(state).toMatchObject({ busy: false, revision: 1, etag: "etag-1", streamProgress: null, liveMessages: [], error: null });
    expect(state.chatHistory).toEqual(second.chatHistory);
    expect(state.lastUsage).toMatchObject({ totalTokens: 15 });
  });

  it("applies the agent messages of a stream as they arrive, and ignores a half-built tree", async () => {
    const { store } = await loaded();
    const seen: unknown[] = [];
    api.streamBuilderTurn.mockImplementation(async (_id: string, _request: TurnRequest, handlers: BuilderStreamHandlers) => {
      const update = (components: A2uiComponent[]) => ({ version: "1.0" as const, updateComponents: { surfaceId: SURFACE_ID, components } });
      handlers.onMessage?.({ index: 0, total: 2, message: update([{ id: "q-title", component: "Text", text: "Changed question" }]) });
      seen.push((store.useBuilder.getState().surface!.components.get("q-title") as { text: string }).text);
      handlers.onMessage?.({ index: 1, total: 2, message: update([{ id: "q-body", component: "Column", children: ["ghost"] }]) });
      seen.push((store.useBuilder.getState().surface!.components.get("q-body") as { children: string[] }).children, store.useBuilder.getState().liveMessages.length);
      return turn(validSnapshot({ revision: 2 }));
    });
    const before = store.useBuilder.getState().surface;
    await store.useBuilder.getState().dispatchAction({ version: "1.0", action: { name: "go", surfaceId: SURFACE_ID, sourceComponentId: "q-go", timestamp: "2026-12-09T00:00:00.000Z", context: {} } });
    expect(seen).toEqual(["Changed question", ["q-title", "q-pick", "q-note", "q-go"], 2]);
    expect(store.useBuilder.getState().surface).not.toBe(before);
    expect((store.useBuilder.getState().surface!.components.get("q-title") as { text: string }).text).toBe("Which outcome matters most?");
  });

  it("sends the chat as a chat_message action with the context, and shows the message before the reply commits", async () => {
    const { store } = await loaded();
    store.useBuilder.getState().setChatDraft("  Add an availability signal  ");
    const chatDuring: string[][] = [];
    api.streamBuilderTurn.mockImplementation(async (_id: string, _request: TurnRequest, handlers: BuilderStreamHandlers) => {
      handlers.onAssistantReply?.("Added.");
      chatDuring.push(store.useBuilder.getState().chatHistory.map(entry => `${entry.role}:${entry.text}`));
      return turn(validSnapshot({ revision: 2, chat: [{ id: "u", role: "user", text: "Add an availability signal", turnId: "trn_1_abcd", revision: 2, timestampUtc: "2026-12-09T00:00:00.000Z" }, { id: "a", role: "assistant", text: "Added.", turnId: "trn_1_abcd", revision: 2, timestampUtc: "2026-12-09T00:00:01.000Z" }] }));
    });
    await store.useBuilder.getState().sendChat("  Add an availability signal  ");
    const [, request] = api.streamBuilderTurn.mock.calls[0] as [string, TurnRequest];
    expect(request.expectedRevision).toBe(1);
    expect(request.message).toMatchObject({
      version: "1.0",
      action: { name: "chat_message", userMessage: "Add an availability signal", sourceComponentId: "chat-rail", surfaceId: SURFACE_ID, context: { stage: "model", draft: {} } },
    });
    expect(chatDuring[0].slice(-2)).toEqual(["user:Add an availability signal", "assistant:Added."]);
    const state = store.useBuilder.getState();
    expect(state.chatDraft).toBe("");
    expect(state.chatHistory.map(entry => entry.text)).toEqual(["Add an availability signal", "Added."]);
    expect(state.revision).toBe(2);
  });

  it.each([
    ["an empty text", "   "],
    ["a text that is too long", "x".repeat(16_001)],
  ])("does not send %s", async (_name, text) => {
    const { store } = await loaded();
    await store.useBuilder.getState().sendChat(text);
    expect(api.streamBuilderTurn).not.toHaveBeenCalled();
    expect(store.useBuilder.getState().error).not.toBeNull();
  });

  it("puts the chat back and shows the error when a turn fails", async () => {
    const { store } = await loaded();
    const before = store.useBuilder.getState();
    api.streamBuilderTurn.mockRejectedValue(new Error("The agent is down."));
    await store.useBuilder.getState().sendChat("Please help");
    const state = store.useBuilder.getState();
    expect(state).toMatchObject({ busy: false, revision: 1, chatDraft: "Please help", error: { title: "The agent is down." }, conflictRevision: null });
    expect(state.chatHistory).toEqual(before.chatHistory);
    expect(state.surface).toBe(before.surface);
  });

  it("shows the conflict banner for a stale revision and recovers with a reload", async () => {
    const { store, RevisionConflictError } = await loaded();
    api.streamBuilderTurn.mockRejectedValue(new RevisionConflictError("HTTP 409 Conflict", "Stale.", 5, "{}"));
    await store.useBuilder.getState().sendChat("Hello");
    expect(store.useBuilder.getState()).toMatchObject({ conflictRevision: 5, error: null, busy: false, revision: 1, chatDraft: "Hello" });

    api.loadBuilderSession.mockResolvedValue(validSnapshot({ revision: 5 }));
    await store.useBuilder.getState().reload();
    expect(api.loadBuilderSession).toHaveBeenCalledWith(SESSION);
    expect(store.useBuilder.getState()).toMatchObject({ conflictRevision: null, revision: 5, etag: "etag-5", busy: false });
  });

  it("runs one turn at a time", async () => {
    const { store } = await loaded();
    let finish: (value: TurnResponse) => void = () => undefined;
    api.streamBuilderTurn.mockReturnValue(new Promise<TurnResponse>(resolve => { finish = resolve; }));
    const first = store.useBuilder.getState().sendChat("First");
    await store.useBuilder.getState().sendChat("Second");
    expect(store.useBuilder.getState().busy).toBe(true);
    finish(turn(validSnapshot({ revision: 2 })));
    await first;
    expect(api.streamBuilderTurn).toHaveBeenCalledTimes(1);
    expect(store.useBuilder.getState().busy).toBe(false);
  });

  it.each([
    ["a component that breaks the schema", [{ id: "root", component: "Column", children: ["a"] }, { id: "a", component: "Text", text: "x", variant: "heading" }], "VALIDATION_FAILED"],
    ["a tree that is not connected", broken, "GRAPH_INVALID"],
  ])("reports %s to the agent with the code %s", async (_name, components, code) => {
    const { store } = await loaded();
    api.streamBuilderTurn
      .mockResolvedValueOnce(turn(validSnapshot({ revision: 2, components: components as A2uiComponent[] })))
      .mockResolvedValueOnce(turn(validSnapshot({ revision: 3 })));
    await store.useBuilder.getState().sendChat("Change it");
    expect(api.streamBuilderTurn).toHaveBeenCalledTimes(2);
    const [, second] = api.streamBuilderTurn.mock.calls[1] as [string, TurnRequest];
    expect(second.message).toMatchObject({ version: "1.0", error: { code, surfaceId: SURFACE_ID, path: expect.stringContaining("/components/") } });
    expect(store.useBuilder.getState()).toMatchObject({ revision: 3, surfaceDiagnostics: [] });
  });

  it("reports a surface that this renderer cannot read once, and never in a loop", async () => {
    const { store } = await loaded();
    const before = store.useBuilder.getState().surface;
    api.streamBuilderTurn
      .mockResolvedValueOnce(turn(validSnapshot({ revision: 2, components: broken })))
      .mockResolvedValueOnce(turn(validSnapshot({ revision: 3, components: broken })));
    await store.useBuilder.getState().sendChat("Change it");
    expect(api.streamBuilderTurn).toHaveBeenCalledTimes(2);
    const [, second] = api.streamBuilderTurn.mock.calls[1] as [string, TurnRequest];
    expect(second.expectedRevision).toBe(2);
    expect(second.message).toMatchObject({ version: "1.0", error: { code: "GRAPH_INVALID", surfaceId: SURFACE_ID, path: expect.stringContaining("/components/") } });
    const state = store.useBuilder.getState();
    expect(state.revision).toBe(3);
    expect(state.surface).toBe(before);
    expect(state.surfaceDiagnostics.length).toBeGreaterThan(0);
    expect(state.busy).toBe(false);

    api.streamBuilderTurn.mockResolvedValueOnce(turn(validSnapshot({ revision: 4 })));
    await store.useBuilder.getState().reportSurfaceError();
    expect(api.streamBuilderTurn).toHaveBeenCalledTimes(3);
    expect(store.useBuilder.getState()).toMatchObject({ revision: 4, surfaceDiagnostics: [] });
  });
});

describe("local edits", () => {
  it.each([
    ["a draft value", "/draft/note", "hello", true],
    ["a ui value", "/ui/panel/open", true, true],
    ["a server root", "/model/entities", [], false],
    ["the draft root", "/draft", {}, false],
    ["a relative path", "note", "x", false],
  ])("writes %s: %s", async (_name, path, value, accepted) => {
    const ctx = await stubWindow();
    ctx.store.useBuilder.setState(ctx.store.stateFromSnapshot(validSnapshot()));
    const before = ctx.store.useBuilder.getState().surface!;
    ctx.store.useBuilder.getState().editLocal(path, value as never);
    const state = ctx.store.useBuilder.getState();
    expect(state.surface !== before).toBe(accepted);
    expect(state.error === null).toBe(accepted);
    expect(state.surface!.dataModel.model).toBe(before.dataModel.model);
    expect(state.surface!.dataModel.diff).toBe(before.dataModel.diff);
  });

  it("selects an entity and keeps the chat draft", async () => {
    const { store } = await stubWindow();
    store.useBuilder.getState().selectEntity("demo-model-flow-1");
    store.useBuilder.getState().setChatDraft("Half a thought");
    expect(store.useBuilder.getState()).toMatchObject({ selectedEntityId: "demo-model-flow-1", chatDraft: "Half a thought" });
  });
});
