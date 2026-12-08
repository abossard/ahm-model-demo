import { z } from "zod";

export const A2UI_BASIC_CATALOG_ID =
  "https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json";

export type A2uiJson =
  | null
  | boolean
  | number
  | string
  | readonly A2uiJson[]
  | { readonly [key: string]: A2uiJson };

export type A2uiDataBinding = { readonly "@path": string };

export type A2uiTextComponent = {
  readonly id: string;
  readonly component: "Text";
  readonly text: string | A2uiDataBinding;
  readonly variant?: "caption" | "body";
  readonly weight?: number;
};

export type A2uiColumnComponent = {
  readonly id: string;
  readonly component: "Column";
  readonly children: readonly string[];
  readonly justify?:
    | "start"
    | "center"
    | "end"
    | "spaceBetween"
    | "spaceAround"
    | "spaceEvenly"
    | "stretch";
  readonly align?: "center" | "end" | "start" | "stretch";
  readonly weight?: number;
};

export type A2uiSupportedComponent =
  | A2uiTextComponent
  | A2uiColumnComponent;

export type A2uiSurfaceState = {
  readonly surfaceId: string;
  readonly catalogId: typeof A2UI_BASIC_CATALOG_ID;
  readonly dataModel: { readonly [key: string]: A2uiJson };
  readonly components: readonly A2uiSupportedComponent[];
};

export type A2uiRenderedText = {
  readonly component: "Text";
  readonly id: string;
  readonly state: "resolved" | "unresolved" | "invalid";
  readonly text: string | null;
  readonly binding?: string;
  readonly diagnostic?: string;
  readonly variant: "caption" | "body";
  readonly weight?: number;
};

export type A2uiRenderedColumn = {
  readonly component: "Column";
  readonly id: string;
  readonly children: readonly A2uiRenderedNode[];
  readonly justify?: A2uiColumnComponent["justify"];
  readonly align?: A2uiColumnComponent["align"];
  readonly weight?: number;
};

export type A2uiRenderedNode = A2uiRenderedText | A2uiRenderedColumn;

export type A2uiReplaySnapshot = {
  readonly state: A2uiSurfaceState | null;
  readonly rendered: A2uiRenderedNode | null;
};

export type A2uiReplayFrame = {
  readonly line: number;
  readonly raw: string;
  readonly operation:
    | "createSurface"
    | "updateComponents"
    | "updateDataModel"
    | "invalid";
  readonly status: "accepted" | "rejected";
  readonly title: string;
  readonly diagnostic: string | null;
  readonly before: A2uiReplaySnapshot;
  readonly after: A2uiReplaySnapshot;
};

export type A2uiReplayState = {
  readonly source: string;
  readonly lines: readonly string[];
  readonly cursor: number;
  readonly surface: A2uiSurfaceState | null;
  readonly frames: readonly A2uiReplayFrame[];
};

export type A2uiReplayAction =
  | { readonly type: "load"; readonly source: string }
  | { readonly type: "next" }
  | { readonly type: "back" }
  | { readonly type: "reset" };

type CreateSurfaceMessage = {
  readonly operation: "createSurface";
  readonly payload: {
    readonly surfaceId: string;
    readonly catalogId: string;
  };
};

type UpdateComponentsMessage = {
  readonly operation: "updateComponents";
  readonly payload: {
    readonly surfaceId: string;
    readonly components: readonly A2uiSupportedComponent[];
  };
};

type UpdateDataModelMessage = {
  readonly operation: "updateDataModel";
  readonly payload: {
    readonly surfaceId: string;
    readonly path?: string;
    readonly value: A2uiJson;
  };
};

type SupportedMessage =
  | CreateSurfaceMessage
  | UpdateComponentsMessage
  | UpdateDataModelMessage;

class A2uiReplayDiagnostic extends Error {
  override name = "A2uiReplayDiagnostic";
}

const identifier = z
  .string()
  .refine((value) => value.trim().length > 0, "Expected a non-empty string.");

const pointer = z
  .string()
  .startsWith("/", "JSON Pointer paths must start with '/'.")
  .refine(
    (value) => !/~(?:[^01]|$)/.test(value),
    "JSON Pointer '~' escapes must be followed by 0 or 1.",
  );

const bindingSchema = z.object({ "@path": pointer }).strict();

const textComponentSchema = z
  .object({
    id: identifier,
    component: z.literal("Text"),
    text: z.union([z.string(), bindingSchema]),
    variant: z.enum(["caption", "body"]).optional(),
    weight: z.number().finite().optional(),
  })
  .strict();

const columnComponentSchema = z
  .object({
    id: identifier,
    component: z.literal("Column"),
    children: z.array(identifier),
    justify: z
      .enum([
        "start",
        "center",
        "end",
        "spaceBetween",
        "spaceAround",
        "spaceEvenly",
        "stretch",
      ])
      .optional(),
    align: z.enum(["center", "end", "start", "stretch"]).optional(),
    weight: z.number().finite().optional(),
  })
  .strict();

const createSurfaceSchema = z
  .object({
    surfaceId: identifier,
    catalogId: identifier,
  })
  .strict();

const updateComponentsSchema = z
  .object({
    surfaceId: identifier,
    components: z.array(z.unknown()).min(1),
  })
  .strict();

const updateDataModelSchema = z
  .object({
    surfaceId: identifier,
    path: pointer.optional(),
    value: z.unknown(),
  })
  .strict();

const supportedOperations = new Set([
  "createSurface",
  "updateComponents",
  "updateDataModel",
]);

const protocolOperations = new Set([
  ...supportedOperations,
  "deleteSurface",
  "callRendererFunction",
  "agentFunctionResponse",
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function diagnosticMessage(label: string, error: z.ZodError): string {
  const issue = error.issues[0];
  const path =
    issue?.path && issue.path.length > 0
      ? issue.path.map(String).join(".")
      : label;
  return `${path}: ${issue?.message ?? "Invalid value."}`;
}

function parseStrict<T>(
  schema: z.ZodType<T>,
  value: unknown,
  label: string,
): T {
  const result = schema.safeParse(value);
  if (!result.success) {
    throw new A2uiReplayDiagnostic(diagnosticMessage(label, result.error));
  }
  return result.data;
}

function parseComponent(value: unknown, index: number): A2uiSupportedComponent {
  if (!isRecord(value) || typeof value.component !== "string") {
    throw new A2uiReplayDiagnostic(
      `components.${index}: A component object with a string 'component' is required.`,
    );
  }

  if (value.component === "Text") {
    return parseStrict(
      textComponentSchema,
      value,
      `components.${index}`,
    ) as A2uiTextComponent;
  }
  if (value.component === "Column") {
    return parseStrict(
      columnComponentSchema,
      value,
      `components.${index}`,
    ) as A2uiColumnComponent;
  }

  throw new A2uiReplayDiagnostic(
    `components.${index}: Basic component '${value.component}' is outside this player's Column/Text scope.`,
  );
}

export function parseA2uiMessage(raw: string): SupportedMessage {
  if (raw.trim().length === 0) {
    throw new A2uiReplayDiagnostic("The NDJSON line is blank.");
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    throw new A2uiReplayDiagnostic(
      `Malformed JSON: ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
  }

  if (!isRecord(parsed)) {
    throw new A2uiReplayDiagnostic("The A2UI envelope must be a JSON object.");
  }

  if (parsed.version !== "1.0") {
    throw new A2uiReplayDiagnostic(
      `Unsupported A2UI version ${JSON.stringify(parsed.version)}; expected "1.0".`,
    );
  }

  const operationKeys = Object.keys(parsed).filter(
    (key) => key !== "version" && protocolOperations.has(key),
  );
  if (operationKeys.length !== 1) {
    throw new A2uiReplayDiagnostic(
      operationKeys.length === 0
        ? "The A2UI envelope does not contain a supported protocol operation."
        : "The A2UI envelope must contain exactly one protocol operation.",
    );
  }

  const operation = operationKeys[0];
  const unexpected = Object.keys(parsed).filter(
    (key) => key !== "version" && key !== operation,
  );
  if (unexpected.length > 0) {
    throw new A2uiReplayDiagnostic(
      `Unexpected envelope field${unexpected.length === 1 ? "" : "s"}: ${unexpected
        .map((key) => JSON.stringify(key))
        .join(", ")}.`,
    );
  }

  if (!supportedOperations.has(operation)) {
    throw new A2uiReplayDiagnostic(
      `A2UI operation '${operation}' is outside this read-only replay scope.`,
    );
  }

  if (operation === "createSurface") {
    return {
      operation,
      payload: parseStrict(
        createSurfaceSchema,
        parsed.createSurface,
        "createSurface",
      ),
    };
  }

  if (operation === "updateComponents") {
    const payload = parseStrict(
      updateComponentsSchema,
      parsed.updateComponents,
      "updateComponents",
    );
    const components = payload.components.map(parseComponent);
    return {
      operation,
      payload: { surfaceId: payload.surfaceId, components },
    };
  }

  const rawPayload = parsed.updateDataModel;
  if (!isRecord(rawPayload) || !Object.hasOwn(rawPayload, "value")) {
    throw new A2uiReplayDiagnostic(
      "updateDataModel.value: The update value is required, including an explicit null to delete.",
    );
  }
  const payload = parseStrict(
    updateDataModelSchema,
    rawPayload,
    "updateDataModel",
  );
  return {
    operation: "updateDataModel",
    payload: {
      ...payload,
      value: payload.value as A2uiJson,
    },
  };
}

function decodePointer(path: string | undefined): string[] {
  if (path === undefined || path === "/") return [];
  const segments = path.slice(1).split("/");
  return segments.map((segment) => {
    if (/~(?:[^01]|$)/.test(segment)) {
      throw new A2uiReplayDiagnostic(
        `Invalid JSON Pointer escape in ${JSON.stringify(path)}.`,
      );
    }
    return segment.replaceAll("~1", "/").replaceAll("~0", "~");
  });
}

function valueAtPointer(
  root: { readonly [key: string]: A2uiJson },
  path: string,
): { readonly found: boolean; readonly value?: A2uiJson } {
  const segments = decodePointer(path);
  let value: A2uiJson = root;
  for (const segment of segments) {
    if (Array.isArray(value)) {
      if (!/^(0|[1-9]\d*)$/.test(segment)) return { found: false };
      const index = Number(segment);
      if (index >= value.length) return { found: false };
      value = value[index] as A2uiJson;
      continue;
    }
    if (!isRecord(value) || !Object.hasOwn(value, segment)) {
      return { found: false };
    }
    value = value[segment] as A2uiJson;
  }
  return { found: true, value };
}

function updateAtPointer(
  root: { readonly [key: string]: A2uiJson },
  path: string | undefined,
  replacement: A2uiJson,
): { readonly [key: string]: A2uiJson } {
  const segments = decodePointer(path);
  if (segments.length === 0) {
    if (replacement === null || Array.isArray(replacement) || !isRecord(replacement)) {
      throw new A2uiReplayDiagnostic(
        "A whole-surface data model update must be a JSON object.",
      );
    }
    return replacement as { readonly [key: string]: A2uiJson };
  }

  const update = (
    current: A2uiJson,
    depth: number,
  ): A2uiJson => {
    const segment = segments[depth];
    const final = depth === segments.length - 1;

    if (Array.isArray(current)) {
      if (!/^(0|[1-9]\d*)$/.test(segment)) {
        throw new A2uiReplayDiagnostic(
          `Cannot address array value with segment ${JSON.stringify(segment)} at ${JSON.stringify(path)}.`,
        );
      }
      const index = Number(segment);
      const next = [...current];
      if (index > next.length) {
        throw new A2uiReplayDiagnostic(
          `Cannot update array index ${index} beyond the current length at ${JSON.stringify(path)}.`,
        );
      }
      if (final) {
        if (replacement === null) next.splice(index, 1);
        else next[index] = replacement;
      } else {
        const child = next[index];
        if (
          child === null ||
          child === undefined ||
          typeof child !== "object"
        ) {
          throw new A2uiReplayDiagnostic(
            `Cannot descend through ${JSON.stringify(segments.slice(0, depth + 1).join("/"))} at ${JSON.stringify(path)}.`,
          );
        }
        next[index] = update(child, depth + 1);
      }
      return next;
    }

    if (!isRecord(current)) {
      throw new A2uiReplayDiagnostic(
        `Cannot descend through a non-object value at ${JSON.stringify(path)}.`,
      );
    }

    if (final) {
      if (replacement === null) {
        return Object.fromEntries(
          Object.entries(current).filter(([key]) => key !== segment),
        ) as { readonly [key: string]: A2uiJson };
      }
      return { ...current, [segment]: replacement };
    }

    const child = Object.hasOwn(current, segment) ? current[segment] : {};
    if (child === null || typeof child !== "object") {
      throw new A2uiReplayDiagnostic(
        `Cannot descend through non-container field ${JSON.stringify(segment)} at ${JSON.stringify(path)}.`,
      );
    }
    return { ...current, [segment]: update(child as A2uiJson, depth + 1) };
  };

  return update(root, 0) as { readonly [key: string]: A2uiJson };
}

function renderComponent(
  id: string,
  components: ReadonlyMap<string, A2uiSupportedComponent>,
  dataModel: { readonly [key: string]: A2uiJson },
): A2uiRenderedNode {
  const component = components.get(id);
  if (!component) {
    throw new A2uiReplayDiagnostic(`Component '${id}' is missing.`);
  }
  if (component.component === "Column") {
    return {
      component: "Column",
      id: component.id,
      children: component.children.map((child) =>
        renderComponent(child, components, dataModel),
      ),
      justify: component.justify,
      align: component.align,
      weight: component.weight,
    };
  }

  const common = {
    component: "Text" as const,
    id: component.id,
    variant: component.variant ?? "body",
    weight: component.weight,
  };
  if (typeof component.text === "string") {
    return { ...common, state: "resolved", text: component.text };
  }

  const binding = component.text["@path"];
  const resolved = valueAtPointer(dataModel, binding);
  if (!resolved.found) {
    return {
      ...common,
      state: "unresolved",
      text: null,
      binding,
      diagnostic: `No value is present at ${binding}.`,
    };
  }
  if (typeof resolved.value !== "string") {
    return {
      ...common,
      state: "invalid",
      text: null,
      binding,
      diagnostic: `The Text binding at ${binding} resolved to a non-string value.`,
    };
  }
  return {
    ...common,
    state: "resolved",
    text: resolved.value,
    binding,
  };
}

export function renderA2uiSurface(
  state: A2uiSurfaceState | null,
): A2uiRenderedNode | null {
  if (!state) return null;
  const components = new Map(
    state.components.map((component) => [component.id, component] as const),
  );
  if (!components.has("root")) return null;
  return renderComponent("root", components, state.dataModel);
}

function validateComponentGraph(
  components: readonly A2uiSupportedComponent[],
): void {
  const ids = new Map<string, A2uiSupportedComponent>();
  for (const component of components) {
    if (ids.has(component.id)) {
      throw new A2uiReplayDiagnostic(
        `Component ID '${component.id}' is duplicated in this update.`,
      );
    }
    ids.set(component.id, component);
  }

  if (!ids.has("root")) {
    throw new A2uiReplayDiagnostic(
      "The first component update must define the canonical 'root' component.",
    );
  }

  for (const component of components) {
    if (component.component !== "Column") continue;
    for (const child of component.children) {
      if (!ids.has(child)) {
        throw new A2uiReplayDiagnostic(
          `Column '${component.id}' references missing child '${child}'.`,
        );
      }
    }
  }

  const visiting = new Set<string>();
  const visited = new Set<string>();
  const visit = (id: string) => {
    if (visiting.has(id)) {
      throw new A2uiReplayDiagnostic(
        `Component graph contains a cycle through '${id}'.`,
      );
    }
    if (visited.has(id)) return;
    visiting.add(id);
    const component = ids.get(id);
    if (component?.component === "Column") {
      component.children.forEach(visit);
    }
    visiting.delete(id);
    visited.add(id);
  };
  components.forEach((component) => visit(component.id));
}

function requireSurface(
  state: A2uiSurfaceState | null,
  surfaceId: string,
): A2uiSurfaceState {
  if (!state) {
    throw new A2uiReplayDiagnostic(
      `Surface '${surfaceId}' has not been created; createSurface must come before updates.`,
    );
  }
  if (state.surfaceId !== surfaceId) {
    throw new A2uiReplayDiagnostic(
      `Surface '${surfaceId}' does not exist; the active surface is '${state.surfaceId}'.`,
    );
  }
  return state;
}

function applyMessage(
  message: SupportedMessage,
  state: A2uiSurfaceState | null,
): A2uiSurfaceState {
  if (message.operation === "createSurface") {
    if (state) {
      throw new A2uiReplayDiagnostic(
        `Surface '${message.payload.surfaceId}' cannot be created because '${state.surfaceId}' already exists.`,
      );
    }
    if (message.payload.catalogId !== A2UI_BASIC_CATALOG_ID) {
      throw new A2uiReplayDiagnostic(
        `Unknown catalog '${message.payload.catalogId}'. This player supports only ${A2UI_BASIC_CATALOG_ID}.`,
      );
    }
    return {
      surfaceId: message.payload.surfaceId,
      catalogId: A2UI_BASIC_CATALOG_ID,
      dataModel: {},
      components: [],
    };
  }

  const surface = requireSurface(state, message.payload.surfaceId);
  if (message.operation === "updateDataModel") {
    return {
      ...surface,
      dataModel: updateAtPointer(
        surface.dataModel,
        message.payload.path,
        message.payload.value,
      ),
    };
  }

  const merged = new Map(
    surface.components.map((component) => [component.id, component] as const),
  );
  const newIds = new Set<string>();
  for (const component of message.payload.components) {
    if (newIds.has(component.id)) {
      throw new A2uiReplayDiagnostic(
        `Component ID '${component.id}' is duplicated in this update.`,
      );
    }
    newIds.add(component.id);
    merged.set(component.id, component);
  }

  const components = [...merged.values()];
  validateComponentGraph(components);
  return { ...surface, components };
}

function titleFor(message: SupportedMessage): string {
  if (message.operation === "createSurface") {
    return `Create surface ${message.payload.surfaceId}`;
  }
  if (message.operation === "updateDataModel") {
    return `Update data model ${message.payload.path ?? "/"}`;
  }
  const count = message.payload.components.length;
  return `Update ${count} component${count === 1 ? "" : "s"}`;
}

function snapshot(state: A2uiSurfaceState | null): A2uiReplaySnapshot {
  return {
    state,
    rendered: renderA2uiSurface(state),
  };
}

export function splitNdjson(source: string): string[] {
  if (source.length === 0) return [];
  const lines = source.split("\n");
  if (lines.at(-1) === "") lines.pop();
  return lines.map((line) => (line.endsWith("\r") ? line.slice(0, -1) : line));
}

export function createA2uiReplayState(): A2uiReplayState {
  return {
    source: "",
    lines: [],
    cursor: 0,
    surface: null,
    frames: [],
  };
}

function advance(state: A2uiReplayState): A2uiReplayState {
  if (state.cursor >= state.lines.length) return state;

  const raw = state.lines[state.cursor] as string;
  const before = snapshot(state.surface);
  let operation: A2uiReplayFrame["operation"] = "invalid";
  let title = "Malformed A2UI message";
  let nextSurface = state.surface;
  let diagnostic: string | null = null;
  let status: A2uiReplayFrame["status"] = "accepted";

  try {
    const message = parseA2uiMessage(raw);
    operation = message.operation;
    title = titleFor(message);
    nextSurface = applyMessage(message, state.surface);
  } catch (error) {
    status = "rejected";
    diagnostic =
      error instanceof Error
        ? error.message
        : `A2UI replay failed: ${String(error)}`;
  }

  const after = status === "accepted" ? snapshot(nextSurface) : before;
  const frame: A2uiReplayFrame = {
    line: state.cursor + 1,
    raw,
    operation,
    status,
    title,
    diagnostic,
    before,
    after,
  };

  return {
    ...state,
    cursor: state.cursor + 1,
    surface: status === "accepted" ? nextSurface : state.surface,
    frames: [...state.frames.slice(0, state.cursor), frame],
  };
}

function restoreSurface(snapshotValue: A2uiReplaySnapshot): A2uiSurfaceState | null {
  return snapshotValue.state;
}

export function a2uiPlayerReducer(
  state: A2uiReplayState,
  action: A2uiReplayAction,
): A2uiReplayState {
  switch (action.type) {
    case "load":
      return {
        source: action.source,
        lines: splitNdjson(action.source),
        cursor: 0,
        surface: null,
        frames: [],
      };
    case "next":
      return advance(state);
    case "back": {
      if (state.cursor === 0) return state;
      const cursor = state.cursor - 1;
      return {
        ...state,
        cursor,
        surface:
          cursor === 0 ? null : restoreSurface(state.frames[cursor - 1].after),
      };
    }
    case "reset":
      return {
        ...state,
        cursor: 0,
        surface: null,
        frames: [],
      };
  }
}
