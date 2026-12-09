import { create } from "zustand";
import type { ErrorInfo } from "./api";
import type { TraceEntry } from "./debug/trace";

export type Tier = "workspace" | "foundations" | "experiments" | "a2ui-builder";

// A link such as #a2ui-builder=<sessionId> opens the builder tab.
function initialTier(): Tier {
  return typeof window !== "undefined" && /^#a2ui-builder(?:=|$)/.test(window.location.hash) ? "a2ui-builder" : "foundations";
}

type Lab = {
  tier: Tier;
  error: ErrorInfo | null;
  notice: string | null;
  entries: TraceEntry[];
  sequence: number;
  setTier(tier: Tier): void;
  record(entry: Omit<TraceEntry, "id">): void;
  clear(): void;
};

export const useLab = create<Lab>()((set) => ({
  tier: initialTier(),
  error: null,
  notice: null,
  entries: [],
  sequence: 0,
  // Clear transient notices and errors on tab switch so Session status never leaks into Foundations.
  setTier: tier => set({ tier, error: null, notice: null }),
  record: entry => set(state => ({
    sequence: state.sequence + 1,
    entries: [...state.entries.slice(-299), { ...entry, id: state.sequence + 1 }],
  })),
  clear: () => set({ entries: [] }),
}));
