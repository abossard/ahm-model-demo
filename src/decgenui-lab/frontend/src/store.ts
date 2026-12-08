import { create } from "zustand";
import type { TraceEntry } from "./debug/trace";

export type Tier = "foundations" | "compositions" | "experiments";

type Lab = {
  tier: Tier;
  error: string | null;
  notice: string | null;
  entries: TraceEntry[];
  sequence: number;
  setTier(tier: Tier): void;
  record(entry: Omit<TraceEntry, "id">): void;
  clear(): void;
};

export const useLab = create<Lab>()((set) => ({
  tier: "compositions",
  error: null,
  notice: null,
  entries: [],
  sequence: 0,
  setTier: tier => set({ tier }),
  record: entry => set(state => ({
    sequence: state.sequence + 1,
    entries: [...state.entries.slice(-299), { ...entry, id: state.sequence + 1 }],
  })),
  clear: () => set({ entries: [] }),
}));
