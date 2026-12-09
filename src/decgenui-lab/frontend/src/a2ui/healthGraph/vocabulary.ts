/*
 * The vocabulary of the health graph components of shared/a2ui/health-builder-catalog.json: the values that a field takes,
 * and the child lists that a component holds. The catalog owns it, and the tests keep this file equal to the catalog.
 * It imports nothing, so the contracts of the builder, the surface engine and the graph calculations can all read it.
 */

export const HEALTH_STATES = ["Healthy", "Degraded", "Unhealthy", "Unknown", "Deleted"] as const;
export const IMPACTS = ["Standard", "Limited", "Suppressed"] as const;
export const DIFF_MARKS = ["added", "changed", "removed"] as const;
export const ROLLUPS = ["WorstOf", "BestOf", "MinHealthy", "MaxNotHealthy"] as const;
export const LAYOUT_MODES = ["vertical", "horizontal"] as const;
export const ICON_NAMES = ["root", "flow", "web", "app", "db", "queue", "ship", "analytics", "bolt", "cache", "shield", "cube"] as const;
export const SIGNAL_KINDS = ["AzureResourceMetric", "LogAnalyticsQuery", "PrometheusMetricsQuery", "AzureResourceHealth"] as const;
export const VERIFICATIONS = ["verified", "not_run", "denied", "unsupported", "unknown", "failed"] as const;

export type HealthState = (typeof HEALTH_STATES)[number];
export type Impact = (typeof IMPACTS)[number];
export type DiffMark = (typeof DIFF_MARKS)[number];
export type Rollup = (typeof ROLLUPS)[number];
export type LayoutMode = (typeof LAYOUT_MODES)[number];
export type IconName = (typeof ICON_NAMES)[number];
export type SignalKind = (typeof SIGNAL_KINDS)[number];
export type Verification = (typeof VERIFICATIONS)[number];

// ---- Child lists ----

/**
 * A list of child components that a graph component holds. `type` is the component that its children must be.
 * `alias` is a second name of the same list, kept for earlier surfaces. A component sets the property or its alias, never both.
 * A required list is set by one of them.
 */
export interface ChildSlot {
  readonly property: string;
  readonly type: string;
  readonly alias?: string;
  readonly required?: boolean;
}

/** The names of a slot: the property, then its alias. */
export const slotNames = (slot: ChildSlot): readonly string[] => (slot.alias === undefined ? [slot.property] : [slot.property, slot.alias]);

/** The slots of the graph components, by component. Column, Row and List hold a plain `children` list, which the surface engine reads itself. */
export const CHILD_SLOTS: Readonly<Record<string, readonly ChildSlot[]>> = {
  HealthGraphCanvas: [
    { property: "children", alias: "nodes", type: "HealthEntityNode", required: true },
    { property: "edges", type: "HealthRelationshipEdge" },
  ],
  HealthEntityNode: [{ property: "children", alias: "signals", type: "HealthSignalRow" }],
};

export interface SlotProblem {
  readonly kind: "conflict" | "missing";
  /** The property that the problem points at, or null for the component itself. */
  readonly at: string | null;
  readonly message: string;
}

/** How a component breaks a slot, or null. `set` holds the names of the slot that the component sets. */
export function slotProblem(slot: ChildSlot, set: readonly string[]): SlotProblem | null {
  if (set.length > 1) return { kind: "conflict", at: set[1] as string, message: `Both '${set[0]}' and its alias '${set[1]}' are set. Set '${slot.property}' only.` };
  if (set.length === 0 && slot.required)
    return { kind: "missing", at: null, message: `'${slot.property}' is not set. Set '${slot.property}' to the ${slot.type} components that it holds.` };
  return null;
}
