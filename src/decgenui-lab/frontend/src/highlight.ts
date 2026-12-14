import type { Spec } from "@json-render/core";
import { useEffect } from "react";
import type { RefObject } from "react";
import { elementIdFromPath } from "./patches";
import type { UiPatchInput } from "./patches";

export type HighlightTarget = {
  readonly elementIds: readonly string[];
  readonly componentTypes: readonly string[];
};

const EMPTY_TARGET: HighlightTarget = { elementIds: [], componentTypes: [] };
const HIGHLIGHTED_ATTR = "data-highlighted";
const CATALOG_TAB_ATTR = "data-highlight-catalog";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isSpecLike(value: unknown): value is Spec {
  return isRecord(value) && typeof value.root === "string" && isRecord(value.elements);
}

export function specFromSnapshot(snapshot: unknown): Spec | null {
  if (isSpecLike(snapshot)) return snapshot;
  if (isRecord(snapshot) && isSpecLike(snapshot.uiSpec)) return snapshot.uiSpec;
  return null;
}

export function isEmptyTarget(target: HighlightTarget | null): boolean {
  return !target || (target.elementIds.length === 0 && target.componentTypes.length === 0);
}

export function targetFromPatch(
  patch: UiPatchInput,
  spec?: Spec | null,
  fallbackSpec?: Spec | null,
): HighlightTarget {
  if (patch.path === "/root") {
    if (patch.op === "remove" || typeof patch.value !== "string" || !patch.value) return EMPTY_TARGET;
    const type = spec?.elements[patch.value]?.type ?? fallbackSpec?.elements[patch.value]?.type;
    return { elementIds: [patch.value], componentTypes: type ? [type] : [] };
  }

  const elementId = elementIdFromPath(patch.path);
  if (!elementId) return EMPTY_TARGET;

  const valueType = patch.op !== "remove" && isRecord(patch.value) && typeof patch.value.type === "string"
    ? patch.value.type
    : undefined;
  const componentType = valueType ?? spec?.elements[elementId]?.type ?? fallbackSpec?.elements[elementId]?.type;
  return {
    elementIds: [elementId],
    componentTypes: componentType ? [componentType] : [],
  };
}

export function targetFromPatches(
  patches: readonly UiPatchInput[],
  spec?: Spec | null,
  fallbackSpec?: Spec | null,
): HighlightTarget {
  const elementIds = new Set<string>();
  const componentTypes = new Set<string>();
  for (const patch of patches) {
    const target = targetFromPatch(patch, spec, fallbackSpec);
    for (const id of target.elementIds) elementIds.add(id);
    for (const type of target.componentTypes) componentTypes.add(type);
  }
  return { elementIds: [...elementIds], componentTypes: [...componentTypes] };
}

function asPatchInput(value: unknown): UiPatchInput | null {
  if (!isRecord(value) || typeof value.path !== "string") return null;
  if (value.op === "remove") return { op: "remove", path: value.path };
  if (value.op === "add" || value.op === "replace") return { op: value.op, path: value.path, value: value.value };
  return null;
}

export function targetFromRawTrace(raw: string, spec?: Spec | null): HighlightTarget {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return EMPTY_TARGET;
  }
  if (Array.isArray(parsed)) {
    const patches = parsed.map(asPatchInput).filter((item): item is UiPatchInput => item !== null);
    return targetFromPatches(patches, spec);
  }
  const single = asPatchInput(parsed);
  return single ? targetFromPatch(single, spec) : EMPTY_TARGET;
}

export function targetFromComponentType(componentType: string, spec?: Spec | null): HighlightTarget {
  if (!componentType) return EMPTY_TARGET;
  const elementIds = spec
    ? Object.entries(spec.elements)
        .filter(([, element]) => element.type === componentType)
        .map(([id]) => id)
    : [];
  return { elementIds, componentTypes: [componentType] };
}

function sameList(left: readonly string[], right: readonly string[]): boolean {
  return left.length === right.length && left.every((item, index) => item === right[index]);
}

function targetsEqual(left: HighlightTarget | null, right: HighlightTarget | null): boolean {
  if (left === right) return true;
  if (!left || !right) return false;
  return sameList(left.elementIds, right.elementIds) && sameList(left.componentTypes, right.componentTypes);
}

let activeTarget: HighlightTarget | null = null;
const listeners = new Set<() => void>();

function notify(): void {
  for (const listener of listeners) listener();
}

export function setHighlightTarget(target: HighlightTarget | null): void {
  const next = isEmptyTarget(target) ? null : target;
  if (targetsEqual(activeTarget, next)) return;
  activeTarget = next;
  notify();
}

export function clearHighlightTarget(expected?: HighlightTarget | null): void {
  if (activeTarget === null) return;
  if (expected && !targetsEqual(activeTarget, expected)) return;
  activeTarget = null;
  notify();
}

export function subscribeHighlight(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function syncHighlightAttributes(root: ParentNode, target: HighlightTarget | null): void {
  for (const node of root.querySelectorAll(`[${HIGHLIGHTED_ATTR}]`)) {
    node.removeAttribute(HIGHLIGHTED_ATTR);
  }
  for (const node of root.querySelectorAll(`[${CATALOG_TAB_ATTR}]`)) {
    node.removeAttribute(CATALOG_TAB_ATTR);
  }

  if (isEmptyTarget(target) || !target) return;

  const elementSet = new Set(target.elementIds);
  const typeSet = new Set(target.componentTypes);

  if (elementSet.size > 0) {
    for (const node of root.querySelectorAll<HTMLElement>("[data-jr-key], [data-component-id]")) {
      const id = node.dataset.jrKey ?? node.dataset.componentId;
      if (id && elementSet.has(id)) node.setAttribute(HIGHLIGHTED_ATTR, "true");
    }
  }

  for (const node of root.querySelectorAll<HTMLElement>("[data-highlight-element]")) {
    const id = node.dataset.highlightElement;
    const type = node.dataset.highlightType;
    if ((id && elementSet.has(id)) || (elementSet.size === 0 && type && typeSet.has(type))) {
      node.setAttribute(HIGHLIGHTED_ATTR, "true");
    }
  }

  if (typeSet.size > 0) {
    let scrolledCatalog = false;
    for (const node of root.querySelectorAll<HTMLElement>("[data-highlight-type]:not([data-highlight-element])")) {
      const type = node.dataset.highlightType;
      if (!type || !typeSet.has(type)) continue;
      node.setAttribute(HIGHLIGHTED_ATTR, "true");
      if (
        !scrolledCatalog
        && node.classList.contains("debug-panel__catalog-row")
        && node.offsetParent !== null
        && !node.matches(":hover")
      ) {
        node.scrollIntoView({ block: "nearest" });
        scrolledCatalog = true;
      }
    }

    for (const tab of root.querySelectorAll<HTMLElement>("[data-highlight-catalog-tab]")) {
      if (tab.getAttribute("aria-selected") !== "true") {
        tab.setAttribute(CATALOG_TAB_ATTR, "true");
      }
    }
  }
}

export function useHighlightSync(rootRef: RefObject<HTMLElement | null>, resetKey?: unknown): void {
  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const apply = () => syncHighlightAttributes(root, activeTarget);
    apply();
    return subscribeHighlight(apply);
  }, [rootRef, resetKey]);
}
