import type { Spec } from "@json-render/core";
import { applyLine, checkComplete, emptySpec } from "./patches";
import type { UiPatch } from "./patches";

export type Fault = "malformed" | "catalog";

export type Frame = { raw: string; spec: Spec; rejection?: string; unprocessed?: number };

const faults: Record<Fault, string> = {
  malformed: '{"op":"replace","path":"/elements/model-preview","value":',
  catalog: '{"op":"replace","path":"/elements/model-preview","value":{"type":"DataTable","props":{"headers":["Name"],"rows":[[42]]}}}',
};

export function replayTranscript(baseline: string[], revision: UiPatch[], fault?: Fault): Frame[] {
  let spec = emptySpec();
  const frames: Frame[] = [];
  const lines = [...baseline, ...(fault ? [faults[fault]] : []), ...revision.map(patch => JSON.stringify(patch))];
  for (const [index, raw] of lines.entries()) {
    try {
      const next = applyLine(spec, raw);
      if (index === lines.length - 1) checkComplete(next);
      spec = next;
      frames.push({ raw, spec });
    } catch (error) {
      frames.push({
        raw, spec,
        rejection: error instanceof Error ? error.message : String(error),
        unprocessed: lines.length - index - 1,
      });
      break;
    }
  }
  return frames;
}
