import { describe, expect, it } from "vitest";
import {
  buildActionMessage,
  buildChatMessage,
  buildErrorFromDiagnostics,
  buildErrorMessage,
  chatTextProblem,
  evaluateButtonChecks,
  planButtonPress,
  planGraphAction,
  planSelectAction,
  resolveActionContext,
} from "./actions";
import { actionEnvelopeSchema, errorEnvelopeSchema, rendererTurnMessageSchema } from "./contracts";
import type { A2uiAction, A2uiComponent, ComponentOf, JsonObject } from "./contracts";
import type { GraphAction } from "./healthGraph/graphModel";
import { buildSurface, questionComponents } from "./testFixtures";

const AT = "2026-12-09T08:30:00.000Z";
const SURFACE = "health-builder";
const button = (patch: Partial<ComponentOf<"Button">> = {}): ComponentOf<"Button"> => ({
  ...(questionComponents.find(component => component.id === "q-go") as ComponentOf<"Button">),
  ...patch,
});
const withButton = (component: ComponentOf<"Button">, draft: JsonObject) =>
  buildSurface([{ id: "root", component: "Column", children: ["q-go"] }, component as A2uiComponent, { id: "q-go-label", component: "Text", text: "Go" }], draft);

describe("renderer to agent envelopes", () => {
  it.each([
    ["only the required fields", { name: "go" }, { name: "go", context: {} }],
    ["a user message and context", { name: "go", userMessage: "Go now.", context: { id: "x", n: 1 } }, { name: "go", userMessage: "Go now.", context: { id: "x", n: 1 } }],
    ["metadata", { name: "go", metadata: { extensions: { a2ui_demo: true } } }, { name: "go", context: {}, metadata: { extensions: { a2ui_demo: true } } }],
    ["an empty user message", { name: "go", userMessage: "" }, { name: "go", context: {} }],
  ])("buildActionMessage builds a strict v1.0 action with %s", (_name, input, expected) => {
    const message = buildActionMessage({ surfaceId: SURFACE, sourceComponentId: "q-go", timestamp: AT, ...input });
    expect(message).toEqual({ version: "1.0", action: { surfaceId: SURFACE, sourceComponentId: "q-go", timestamp: AT, ...expected } });
    expect(Object.keys(message)).toEqual(["version", "action"]);
    expect(actionEnvelopeSchema.safeParse(message).success).toBe(true);
    expect(rendererTurnMessageSchema.safeParse(message).success).toBe(true);
  });

  it("stamps the time of the call when the caller gives none", () => {
    const before = Date.now();
    const message = buildActionMessage({ surfaceId: SURFACE, sourceComponentId: "c", name: "go" });
    expect(Date.parse(message.action.timestamp)).toBeGreaterThanOrEqual(before);
  });

  it.each([
    ["plain text", "Add an availability signal", "Add an availability signal"],
    ["padded text", "  Move to review.  \n", "Move to review."],
    ["several lines", "Line one\nLine two", "Line one\nLine two"],
    ["a markup-looking text", "<img src=x onerror=alert(1)>", "<img src=x onerror=alert(1)>"],
  ])("buildChatMessage builds the chat action for %s", (_name, typed, sent) => {
    const message = buildChatMessage({ surfaceId: SURFACE, userMessage: typed, context: { stage: "model" }, timestamp: AT });
    expect(message).toEqual({
      version: "1.0",
      action: { name: "chat_message", userMessage: sent, surfaceId: SURFACE, sourceComponentId: "chat-rail", timestamp: AT, context: { stage: "model" } },
    });
    expect(rendererTurnMessageSchema.safeParse(message).success).toBe(true);
  });

  it.each([["empty", ""], ["blank", "  \n "], ["too long", "x".repeat(16_001)]])("buildChatMessage refuses a text that is %s", (_name, typed) => {
    expect(chatTextProblem(typed)).not.toBeNull();
    expect(() => buildChatMessage({ surfaceId: SURFACE, userMessage: typed })).toThrow(RangeError);
  });

  it("accepts a chat text of the longest allowed length", () => {
    expect(chatTextProblem("x".repeat(16_000))).toBeNull();
  });

  it.each([
    ["a chat action without userMessage", { version: "1.0", action: { name: "chat_message", surfaceId: SURFACE, sourceComponentId: "chat-rail", timestamp: AT, context: {} } }],
    ["a chat action from another component", { version: "1.0", action: { name: "chat_message", userMessage: "hi", surfaceId: SURFACE, sourceComponentId: "btn", timestamp: AT, context: {} } }],
    ["an action with a loose timestamp", { version: "1.0", action: { name: "go", surfaceId: SURFACE, sourceComponentId: "btn", timestamp: "yesterday", context: {} } }],
    ["an action with an extra field", { version: "1.0", action: { name: "go", surfaceId: SURFACE, sourceComponentId: "btn", timestamp: AT, context: {} }, extra: 1 }],
  ])("the wire schema refuses %s", (_name, message) => {
    expect(rendererTurnMessageSchema.safeParse(message).success).toBe(false);
  });

  it.each([
    ["VALIDATION_FAILED", { code: "VALIDATION_FAILED", surfaceId: SURFACE, path: "/components/0/text", message: "Bad text." }],
    ["UNALLOWED_PARENT", { code: "UNALLOWED_PARENT", surfaceId: SURFACE, path: "/", message: "Bad." }],
    ["GRAPH_INVALID", { code: "GRAPH_INVALID", message: "Bad.", surfaceId: SURFACE, path: "/components/x" }],
  ])("buildErrorMessage builds a %s error", (code, expected) => {
    const message = buildErrorMessage({ surfaceId: SURFACE, code, path: expected.path, message: expected.message });
    expect(message).toEqual({ version: "1.0", error: expected });
    expect(errorEnvelopeSchema.safeParse(message).success).toBe(true);
    expect(rendererTurnMessageSchema.safeParse(message).success).toBe(true);
  });

  it("gives a validation error a root path when none is known, and a generic error no path", () => {
    expect(buildErrorMessage({ surfaceId: SURFACE, code: "VALIDATION_FAILED", message: "m" }).error).toMatchObject({ path: "/" });
    expect(buildErrorMessage({ surfaceId: SURFACE, code: "RENDER_CRASH", message: "m" }).error).not.toHaveProperty("path");
  });

  it.each([
    ["one schema problem", [{ code: "A2UI_VALIDATION", path: "/a", message: "Bad a." }] as const, "VALIDATION_FAILED", "Bad a."],
    ["a graph problem and one more", [{ code: "GRAPH_INVALID", path: "/b", message: "Bad b." }, { code: "GRAPH_INVALID", path: "/c", message: "Bad c." }] as const, "GRAPH_INVALID", "Bad b. (1 more problem)"],
    ["a reserved path and two more", [{ code: "RESERVED_DATA_PATH", path: "/m", message: "No." }, { code: "GRAPH_INVALID", path: "/c", message: "c" }, { code: "GRAPH_INVALID", path: "/d", message: "d" }] as const, "RESERVED_DATA_PATH", "No. (2 more problems)"],
  ])("buildErrorFromDiagnostics reports %s", (_name, diagnostics, code, message) => {
    const envelope = buildErrorFromDiagnostics(SURFACE, diagnostics);
    expect(envelope.error).toMatchObject({ code, message, surfaceId: SURFACE, path: diagnostics[0].path });
    expect(rendererTurnMessageSchema.safeParse(envelope).success).toBe(true);
  });
});

describe("action context", () => {
  const data: JsonObject = { draft: { outcome: ["latency"], note: "slow", n: 3 }, items: [{ name: "Al" }] };

  it.each<[string, Record<string, unknown> | undefined, string | undefined, JsonObject | undefined, JsonObject]>([
    ["no context", undefined, undefined, undefined, {}],
    ["literals", { id: "web", count: 2 }, undefined, undefined, { id: "web", count: 2 }],
    ["bindings", { outcome: { "@path": "/draft/outcome" }, note: { "@path": "/draft/note" } }, undefined, undefined, { outcome: ["latency"], note: "slow" }],
    ["a missing binding", { gone: { "@path": "/draft/gone" }, note: { "@path": "/draft/note" } }, undefined, undefined, { note: "slow" }],
    ["a relative binding in a template scope", { name: { "@path": "name" } }, "/items/0", undefined, { name: "Al" }],
    ["a function call", { label: { "@call": "formatString", args: { value: "n=${/draft/n}" } }, ok: { "@call": "required", args: { value: { "@path": "/draft/note" } } } }, undefined, undefined, { label: "n=3", ok: { valid: true } }],
    ["extra context that wins", { id: "author" }, undefined, { id: "clicked" }, { id: "clicked" }],
    ["extra context added to the rest", { note: { "@path": "/draft/note" } }, undefined, { id: "m1" }, { note: "slow", id: "m1" }],
  ])("resolves %s", (_name, context, scope, extra, expected) => {
    expect(resolveActionContext(context as never, data, scope, extra)).toEqual(expected);
  });

  it("skips a prototype key", () => {
    const context = JSON.parse('{"__proto__":{"polluted":true},"ok":1}');
    expect(resolveActionContext(context, data)).toEqual({ ok: 1 });
    expect(({} as { polluted?: boolean }).polluted).toBeUndefined();
  });
});

describe("button presses", () => {
  const send = (message: JsonObject, extra: JsonObject = {}) => ({ kind: "send", message: { version: "1.0", action: { ...message, surfaceId: SURFACE, sourceComponentId: "q-go", timestamp: AT, ...extra } } });

  it("sends the action with resolved context and user message when the checks pass", () => {
    const surface = withButton(button(), { outcome: ["latency"], note: "slow" });
    const press = planButtonPress({ component: button(), surface, sourceComponentId: "q-go", busy: false, timestamp: AT });
    expect(press).toEqual(send({ name: "answer_question", userMessage: "Save my answer.", context: { outcome: ["latency"], note: "slow" } }));
    expect(press.kind === "send" && actionEnvelopeSchema.safeParse(press.message).success).toBe(true);
  });

  it.each([
    ["an empty required field", { note: "" }, ["Add a short note."]],
    ["a missing required field", {}, ["Add a short note."]],
  ])("blocks the agent call for %s", (_name, draft, messages) => {
    const surface = withButton(button(), draft);
    expect(planButtonPress({ component: button(), surface, sourceComponentId: "q-go", busy: false })).toEqual({ kind: "blocked", messages });
  });

  it("blocks every press while a turn runs, even a valid one", () => {
    const surface = withButton(button(), { note: "ok" });
    expect(planButtonPress({ component: button(), surface, sourceComponentId: "q-go", busy: true })).toEqual({ kind: "blocked", messages: [] });
  });

  it.each<[string, A2uiAction, string | null]>([
    ["an https link", { functionCall: { "@call": "openUrl", args: { url: "https://example.com/help" } } }, "https://example.com/help"],
    ["a bound link", { functionCall: { "@call": "openUrl", args: { url: { "@path": "/draft/link" } } } }, "https://example.com/bound"],
    ["a javascript link", { functionCall: { "@call": "openUrl", args: { url: "javascript:alert(1)" } } }, null],
    ["a data link", { functionCall: { "@call": "openUrl", args: { url: "data:text/html,x" } } }, null],
  ])("opens %s only when it is http or https", (_name, action, url) => {
    const component = button({ action, "@checks": undefined });
    const surface = withButton(component, { link: "https://example.com/bound" });
    const press = planButtonPress({ component, surface, sourceComponentId: "q-go", busy: false });
    expect(press).toEqual(url ? { kind: "open-url", url } : { kind: "blocked", messages: ["The link is not an http or https URL."] });
  });

  it("does nothing for another local function", () => {
    const component = button({ action: { functionCall: { "@call": "required", args: { value: 1 } } }, "@checks": undefined });
    expect(planButtonPress({ component, surface: withButton(component, {}), sourceComponentId: "q-go", busy: false })).toEqual({ kind: "none" });
  });
});

describe("button presses that read inputs", () => {
  // The agent prompt puts the rule on the input and none on the button.
  const bare = (context: Record<string, unknown>) => button({ "@checks": undefined, action: { event: { name: "answer_question", context: context as never } } });
  const surfaceOf = (component: ComponentOf<"Button">, draft: JsonObject) =>
    buildSurface(questionComponents.map(item => (item.id === "q-go" ? (component as A2uiComponent) : item)), draft);
  const note = { "@path": "/draft/note" };
  const required = { "@call": "required", args: { value: note } };

  it.each<[string, Record<string, unknown>, JsonObject, string[] | null]>([
    ["an empty input that the context reads", { note }, { note: "" }, ["Add a short note."]],
    ["a missing input that the context reads", { note }, {}, ["Add a short note."]],
    ["a filled input that the context reads", { note }, { note: "slow" }, null],
    ["an input that a function in the context reads", { ok: required }, { note: "" }, ["Add a short note."]],
    ["an input below a path that the context reads", { all: { "@path": "/draft" } }, { note: "" }, ["Add a short note."]],
    ["an input that the context does not read", { outcome: { "@path": "/draft/outcome" } }, { note: "" }, null],
    ["a context of literals", { id: "x" }, { note: "" }, null],
  ])("handles %s", (_name, context, draft, blocked) => {
    const component = bare(context);
    const press = planButtonPress({ component, surface: surfaceOf(component, draft), sourceComponentId: "q-go", busy: false });
    expect(press.kind === "blocked" ? press.messages : null).toEqual(blocked);
    expect(press.kind === "send").toBe(blocked === null);
  });

  it("lists a rule that the button and the input share once", () => {
    const surface = buildSurface(questionComponents, { note: "" });
    expect(planButtonPress({ component: button(), surface, sourceComponentId: "q-go", busy: false })).toEqual({ kind: "blocked", messages: ["Add a short note."] });
  });

  it("answers for the same rules that it blocks with", () => {
    const component = bare({ note });
    expect(evaluateButtonChecks(component, surfaceOf(component, { note: "" }))).toEqual({ valid: false, messages: ["Add a short note."] });
    expect(evaluateButtonChecks(component, surfaceOf(component, { note: "x" }))).toEqual({ valid: true, messages: [] });
  });
});

describe("selection", () => {
  const select: A2uiAction = { event: { name: "inspect_entity", context: { stage: { "@path": "/stage" }, id: "author" } } };
  const surface = buildSurface(questionComponents, {});

  it.each([
    ["a model entity", "demo-model-component-1-1", "preview"],
    ["a milestone", "review", "strip"],
  ])("sends the clicked %s as context.id and keeps the other context", (_name, id, source) => {
    const press = planSelectAction({ action: select, id, surface, sourceComponentId: source, busy: false, timestamp: AT });
    expect(press).toEqual({
      kind: "send",
      message: { version: "1.0", action: { name: "inspect_entity", surfaceId: SURFACE, sourceComponentId: source, timestamp: AT, context: { stage: "model", id } } },
    });
  });

  it.each<[string, A2uiAction | undefined, boolean]>([
    ["no selectAction", undefined, false],
    ["a running turn", select, true],
  ])("sends nothing with %s", (_name, action, busy) => {
    expect(planSelectAction({ action, id: "x", surface, sourceComponentId: "preview", busy })).toEqual({ kind: "none" });
  });
});

describe("graph canvas actions", () => {
  const surface = buildSurface(questionComponents, {});

  it.each<[string, GraphAction]>([
    ["C22 a selection", { name: "select_entity", sourceComponentId: "graph", context: { from: "canvas", entityId: "api" } }],
    ["C24 a drop", { name: "move_entity", sourceComponentId: "graph", context: { entityId: "api", position: { x: 40, y: 12 } } }],
  ])("%s goes to the agent with the context that the canvas built", (_name, action) => {
    expect(planGraphAction({ action, surface, busy: false, timestamp: AT })).toEqual({
      kind: "send",
      message: { version: "1.0", action: { name: action.name, surfaceId: SURFACE, sourceComponentId: "graph", timestamp: AT, context: action.context } },
    });
  });

  it("C22 sends nothing while a turn runs", () => {
    const action = { name: "select_entity", sourceComponentId: "graph", context: { entityId: "api" } };
    expect(planGraphAction({ action, surface, busy: true })).toEqual({ kind: "none" });
  });
});
