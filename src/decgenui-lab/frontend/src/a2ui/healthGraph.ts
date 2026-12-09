import type { DiffChange, HealthDiff } from "./contracts";

/** Pure calculations of the health model diff. The preview legend and the ledger render their results. The canvas draws the graph. */

export type LayoutMode = "vertical" | "horizontal";
export type DiffOp = DiffChange["op"];

/** The entity a change is about: the entity itself, or the child end of a relationship. A signal definition has none. */
export function entityNameOfChange(change: DiffChange): string | null {
  if (change.kind === "entity") return change.name;
  if (change.kind !== "relationship") return null;
  const payload = change.after ?? change.before;
  const child = typeof payload === "object" && payload !== null && !Array.isArray(payload) ? payload.childEntityName : undefined;
  return typeof child === "string" ? child : null;
}

export function countDiff(diff: HealthDiff | null): Record<DiffOp, number> {
  const counts: Record<DiffOp, number> = { add: 0, change: 0, remove: 0 };
  for (const change of diff?.changes ?? []) counts[change.op] += 1;
  return counts;
}
