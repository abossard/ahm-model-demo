import type { Spec, UIElement } from "@json-render/core";
import { z } from "zod";
import { components, isComponentName } from "./catalog";

const upsertPatchSchema = z.strictObject({
  op: z.enum(["add", "replace"]),
  path: z.string(),
  value: z.json(),
});

const removePatchSchema = z.strictObject({
  op: z.literal("remove"),
  path: z.string(),
});

export const patchSchema = z.union([upsertPatchSchema, removePatchSchema]);

export type UiPatch = z.infer<typeof patchSchema>;
export type UiPatchInput =
  | Readonly<{ op: "add" | "replace"; path: string; value: unknown }>
  | Readonly<{ op: "remove"; path: string }>;

const elementSchema = z.strictObject({
  type: z.string(),
  props: z.record(z.string(), z.unknown()),
  children: z.array(z.string()).optional(),
});
const reservedIds = new Set(["__proto__", "constructor", "prototype"]);

export function emptySpec(): Spec {
  return { root: "", elements: {} };
}

function readElement(value: unknown): UIElement {
  const element = elementSchema.safeParse(value);
  if (!element.success) throw new Error("Expected an element with type, props, and optional children.");
  const { type, props, children } = element.data;
  if (!isComponentName(type)) throw new Error(`Unknown catalog component: ${type}.`);
  const definition = components[type];
  const validated = definition.props.safeParse(props);
  if (!validated.success) {
    const issue = validated.error.issues[0];
    throw new Error(`${type} ${issue.path.join(".") || "props"}: ${issue.message}`);
  }
  if (children && !definition.slots.some(slot => slot === "default")) {
    throw new Error(`${type} cannot have children.`);
  }
  return { type, props: validated.data, children };
}

export function elementIdFromPath(path: string): string | null {
  const id = /^\/elements\/([A-Za-z0-9_-]{1,64})$/.exec(path)?.[1];
  return id && !reservedIds.has(id) ? id : null;
}

function extractElementId(path: string): string {
  const id = elementIdFromPath(path);
  if (!id) throw new Error("Unsupported UI patch path.");
  return id;
}

export function applyPatch(spec: Spec, patch: UiPatchInput): Spec {
  if (patch.op === "remove") {
    if (patch.path === "/root") throw new Error("The /root element cannot be removed.");
    const id = extractElementId(patch.path);
    if (!Object.hasOwn(spec.elements, id)) throw new Error(`Cannot remove missing element ${id}.`);
    if (id === spec.root) throw new Error("Cannot remove the mounted root element.");
    for (const [parentId, element] of Object.entries(spec.elements)) {
      if ((element.children ?? []).includes(id)) {
        throw new Error(`Detach element ${id} from parent ${parentId} before removing it.`);
      }
    }
    const nextElements = { ...spec.elements };
    delete nextElements[id];
    const next = { ...spec, elements: nextElements };
    checkTopology(next);
    return next;
  }

  if (patch.path === "/root") {
    const expectedRootOp = spec.root ? "replace" : "add";
    if (patch.op !== expectedRootOp || typeof patch.value !== "string"
      || !Object.hasOwn(spec.elements, patch.value)) {
      throw new Error(`Use ${expectedRootOp} /root referencing an existing element.`);
    }
    const next = { ...spec, root: patch.value };
    checkTopology(next);
    return next;
  }

  const id = extractElementId(patch.path);
  const expected = Object.hasOwn(spec.elements, id) ? "replace" : "add";
  if (patch.op !== expected) throw new Error(`Expected ${expected} for ${patch.path}.`);
  const next = { ...spec, elements: { ...spec.elements, [id]: readElement(patch.value) } };
  checkTopology(next);
  return next;
}

function checkTopology(spec: Spec) {
  const parents = new Map<string, string>();
  for (const [parent, element] of Object.entries(spec.elements)) {
    for (const child of element.children ?? []) {
      if (!Object.hasOwn(spec.elements, child)) throw new Error(`Child ${child} is not declared.`);
      if (child === spec.root || parents.has(child)) throw new Error(`Child ${child} cannot have this parent.`);
      parents.set(child, parent);
    }
  }
  for (const [id, parent] of parents) {
    for (let ancestor: string | undefined = parent; ancestor; ancestor = parents.get(ancestor)) {
      if (ancestor === id) throw new Error(`Cycle involving ${id}.`);
    }
  }
}

export function checkComplete(spec: Spec) {
  if (!spec.root) throw new Error("The transcript did not mount a root element.");
  const pending = [spec.root];
  let reachable = 0;
  while (pending.length) {
    const element = spec.elements[pending.pop()!];
    reachable += 1;
    pending.push(...(element.children ?? []));
  }
  if (reachable !== Object.keys(spec.elements).length) throw new Error("The root does not reach every element.");
}

export function applyLine(spec: Spec, line: string): Spec {
  let parsed: unknown;
  try {
    parsed = JSON.parse(line);
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
    throw new Error("The record is not valid JSON.");
  }
  const patch = patchSchema.safeParse(parsed);
  if (!patch.success) throw new Error("Expected a supported RFC 6902 operation with op, path, and value.");
  return applyPatch(spec, patch.data);
}
