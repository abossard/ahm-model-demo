import { create } from "zustand";
import type { TraceEntry } from "./debug/trace";
import type { PreviewReply, ReviewedPlan } from "./domain";

export type Tier = "foundations" | "compositions" | "experiments";

type Lab = {
  tier: Tier;
  selectedIds: string[];
  answer: string;
  scopeVersion: number;
  revision: PreviewReply | null;
  confirmed: boolean;
  pending: boolean;
  error: string | null;
  notice: string | null;
  entries: TraceEntry[];
  sequence: number;
  setTier(tier: Tier): void;
  setScope(selectedIds: string[], answer: string): void;
  initFixture(fixture: ReviewedPlan): void;
  record(entry: Omit<TraceEntry, "id">): void;
  clear(): void;
};

export const useLab = create<Lab>()((set) => ({
  tier: "compositions",
  selectedIds: [],
  answer: "",
  scopeVersion: 0,
  revision: null,
  confirmed: false,
  pending: false,
  error: null,
  notice: null,
  entries: [],
  sequence: 0,
  setTier: tier => set({ tier }),
  setScope: (selectedIds, answer) => set(state => ({
    selectedIds, answer, scopeVersion: state.scopeVersion + 1, revision: null,
    confirmed: false, error: null, notice: null,
  })),
  initFixture: fixture => set({ selectedIds: [], answer: fixture.answer }),
  record: entry => set(state => ({
    sequence: state.sequence + 1,
    entries: [...state.entries.slice(-299), { ...entry, id: state.sequence + 1 }],
  })),
  clear: () => set({ entries: [] }),
}));
