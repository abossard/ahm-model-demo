import { A2UI_VERSION, CHAT_ACTION_NAME, CHAT_SOURCE_COMPONENT_ID, MAX_CHAT_LENGTH, VALIDATION_ERROR_CODES } from "./contracts";
import type { A2uiAction, A2uiEvent, ActionEnvelope, ComponentOf, ErrorEnvelope, JsonObject, JsonValue, ValidationErrorCode } from "./contracts";
import type { GraphAction } from "./healthGraph/graphModel";
import { evaluateChecks, isBinding, isJsonObject, isReservedKey, resolvePath, resolveDynamicValue, resolveOpenUrl } from "./surfaceEngine";
import type { Surface, SurfaceDiagnostic } from "./surfaceEngine";

/** Pure builders of renderer-to-agent messages and the plan of a control press. The shell sends the result. */

const nowIso = (): string => new Date().toISOString();

// ---- renderer-to-agent envelopes ----

export type ActionMetadata = { extensions?: Record<string, unknown> };

export function buildActionMessage(input: {
  surfaceId: string;
  sourceComponentId: string;
  name: string;
  context?: JsonObject;
  userMessage?: string;
  metadata?: ActionMetadata;
  timestamp?: string;
}): ActionEnvelope {
  return {
    version: A2UI_VERSION,
    action: {
      name: input.name,
      ...(input.userMessage ? { userMessage: input.userMessage } : {}),
      surfaceId: input.surfaceId,
      sourceComponentId: input.sourceComponentId,
      timestamp: input.timestamp ?? nowIso(),
      context: input.context ?? {},
      ...(input.metadata ? { metadata: input.metadata } : {}),
    },
  };
}

/** The reason a chat text cannot be sent, or null. */
export function chatTextProblem(text: string): string | null {
  if (text.trim().length === 0) return "Type a message first.";
  return text.trim().length > MAX_CHAT_LENGTH ? `A message has at most ${MAX_CHAT_LENGTH} characters.` : null;
}

export function buildChatMessage(input: { surfaceId: string; userMessage: string; context?: JsonObject; timestamp?: string }): ActionEnvelope {
  const problem = chatTextProblem(input.userMessage);
  if (problem) throw new RangeError(problem);
  return buildActionMessage({
    surfaceId: input.surfaceId,
    sourceComponentId: CHAT_SOURCE_COMPONENT_ID,
    name: CHAT_ACTION_NAME,
    userMessage: input.userMessage.trim(),
    context: input.context,
    timestamp: input.timestamp,
  });
}

export function buildErrorMessage(input: { surfaceId: string; code: string; message: string; path?: string }): ErrorEnvelope {
  if ((VALIDATION_ERROR_CODES as readonly string[]).includes(input.code)) {
    return {
      version: A2UI_VERSION,
      error: { code: input.code as ValidationErrorCode, surfaceId: input.surfaceId, path: input.path ?? "/", message: input.message },
    };
  }
  return {
    version: A2UI_VERSION,
    error: { code: input.code, message: input.message, surfaceId: input.surfaceId, ...(input.path ? { path: input.path } : {}) },
  };
}

/** One renderer error for the first diagnostic. The agent repairs the surface from its path and message. */
export function buildErrorFromDiagnostics(surfaceId: string, diagnostics: readonly SurfaceDiagnostic[]): ErrorEnvelope {
  const [first, ...rest] = diagnostics;
  const suffix = rest.length > 0 ? ` (${rest.length} more problem${rest.length === 1 ? "" : "s"})` : "";
  return buildErrorMessage({
    surfaceId,
    code: first.code === "A2UI_VALIDATION" ? "VALIDATION_FAILED" : first.code,
    path: first.path,
    message: `${first.message}${suffix}`,
  });
}

// ---- action context ----

/**
 * The context of an event with every binding and function call resolved against the data model.
 * extraContext wins: the renderer adds the clicked item as "id" for a selectAction.
 */
export function resolveActionContext(
  eventContext: Readonly<Record<string, JsonValue>> | undefined,
  dataModel: JsonObject,
  scopePrefix?: string,
  extraContext?: JsonObject,
): JsonObject {
  const resolved: JsonObject = {};
  for (const [key, expr] of Object.entries(eventContext ?? {})) {
    if (isReservedKey(key)) continue;
    const value = resolveDynamicValue(expr, dataModel, scopePrefix);
    if (value !== undefined) resolved[key] = value;
  }
  return { ...resolved, ...extraContext };
}

export function buildEventAction(input: {
  surfaceId: string;
  sourceComponentId: string;
  event: A2uiEvent;
  dataModel: JsonObject;
  scopePrefix?: string;
  extraContext?: JsonObject;
  timestamp?: string;
}): ActionEnvelope {
  const userMessage = resolveDynamicValue(input.event.userMessage, input.dataModel, input.scopePrefix);
  return buildActionMessage({
    surfaceId: input.surfaceId,
    sourceComponentId: input.sourceComponentId,
    name: input.event.name,
    userMessage: typeof userMessage === "string" ? userMessage : undefined,
    context: resolveActionContext(input.event.context, input.dataModel, input.scopePrefix, input.extraContext),
    timestamp: input.timestamp,
  });
}

// ---- control presses ----

export type ControlPress =
  | { readonly kind: "send"; readonly message: ActionEnvelope }
  | { readonly kind: "open-url"; readonly url: string }
  | { readonly kind: "blocked"; readonly messages: readonly string[] }
  | { readonly kind: "none" };

type PressInput = {
  surface: Surface;
  sourceComponentId: string;
  scopePrefix?: string;
  busy: boolean;
  timestamp?: string;
};

function planAction(action: A2uiAction, input: PressInput, extraContext?: JsonObject): ControlPress {
  const { surface } = input;
  if ("event" in action) {
    return {
      kind: "send",
      message: buildEventAction({
        surfaceId: surface.surfaceId,
        sourceComponentId: input.sourceComponentId,
        event: action.event,
        dataModel: surface.dataModel,
        scopePrefix: input.scopePrefix,
        extraContext,
        timestamp: input.timestamp,
      }),
    };
  }
  if (action.functionCall["@call"] !== "openUrl") return { kind: "none" };
  const url = resolveOpenUrl(action.functionCall, surface.dataModel, input.scopePrefix);
  return url ? { kind: "open-url", url } : { kind: "blocked", messages: ["The link is not an http or https URL."] };
}

/** Every pointer that a value reads, in bindings and in function arguments. It walks with a stack, so a deep value cannot overflow the call stack. */
function boundPointers(value: JsonValue, scopePrefix?: string): string[] {
  const pointers: string[] = [];
  const pending: JsonValue[] = [value];
  for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
    if (isBinding(next)) pointers.push(resolvePath(next["@path"], scopePrefix));
    else if (Array.isArray(next)) pending.push(...next);
    else if (isJsonObject(next)) pending.push(...Object.values(next));
  }
  return pointers;
}

const isWithin = (pointer: string, parent: string): boolean => pointer === parent || pointer.startsWith(`${parent}/`);
const overlaps = (a: string, b: string): boolean => isWithin(a, b) || isWithin(b, a);

/**
 * The @checks of a button and of every input (TextField, CheckBox, ChoicePicker, Slider) that its action reads. The agent prompt puts the rules on the input,
 * so a button must not send what an input refuses. A rule that a button and an input share is listed once.
 */
export function evaluateButtonChecks(component: ComponentOf<"Button">, surface: Surface, scopePrefix?: string): { valid: boolean; messages: string[] } {
  const { dataModel } = surface;
  const messages = new Set(evaluateChecks(component["@checks"], dataModel, scopePrefix).messages);
  const context = "event" in component.action ? component.action.event.context : undefined;
  const read = Object.entries(context ?? {}).flatMap(([key, value]) => (isReservedKey(key) ? [] : boundPointers(value, scopePrefix)));
  if (read.length > 0) {
    for (const input of surface.components.values()) {
      if (!("value" in input) || !("@checks" in input) || !isBinding(input.value)) continue;
      const pointer = resolvePath(input.value["@path"], scopePrefix);
      if (read.some(path => overlaps(path, pointer))) {
        for (const message of evaluateChecks(input["@checks"], dataModel, scopePrefix).messages) messages.add(message);
      }
    }
  }
  return { valid: messages.size === 0, messages: [...messages] };
}

/** A button press. A running turn or a failing @checks rule blocks it, so no invalid action reaches the agent. */
export function planButtonPress(input: PressInput & { component: ComponentOf<"Button"> }): ControlPress {
  if (input.busy) return { kind: "blocked", messages: [] };
  const checks = evaluateButtonChecks(input.component, input.surface, input.scopePrefix);
  if (!checks.valid) return { kind: "blocked", messages: checks.messages };
  return planAction(input.component.action, input);
}

/** A click on a milestone or a model entity. The clicked item becomes context.id. Without a selectAction, nothing goes to the agent. */
export function planSelectAction(input: PressInput & { action: A2uiAction | undefined; id: string }): ControlPress {
  if (input.busy || !input.action) return { kind: "none" };
  return planAction(input.action, input, { id: input.id });
}

/** A selection or a drop on a graph canvas. The canvas has built the name and the context, with the entityId and, for a drop, the position. A running turn blocks it. */
export function planGraphAction(input: { action: GraphAction; surface: Surface; busy: boolean; timestamp?: string }): ControlPress {
  if (input.busy) return { kind: "none" };
  const { name, sourceComponentId, context } = input.action;
  return {
    kind: "send",
    message: buildActionMessage({ surfaceId: input.surface.surfaceId, sourceComponentId, name, context: context as JsonObject, timestamp: input.timestamp }),
  };
}
