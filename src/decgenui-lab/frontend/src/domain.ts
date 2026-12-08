import { z } from "zod";
import type { UiPatch } from "./patches";

const entityProperties = z.looseObject({
  displayName: z.string().optional(),
  impact: z.string().optional(),
  canvasPosition: z.object({ x: z.number(), y: z.number() }).optional(),
});

export const modelSchema = z.object({
  entities: z.array(z.object({ name: z.string(), properties: entityProperties })),
  relationships: z.array(z.object({
    name: z.string(),
    properties: z.object({ parentEntityName: z.string(), childEntityName: z.string() }),
  })),
  signalDefinitions: z.array(z.object({ name: z.string() })),
});

export const diffSchema = z.object({
  kind: z.string(),
  summary: z.string(),
  changes: z.array(z.object({
    id: z.string(), op: z.string(), kind: z.string(), name: z.string(), reason: z.string(),
    before: z.json().optional(), after: z.json().optional(),
  })),
  findings: z.array(z.object({
    severity: z.string(), entity: z.string(), text: z.string(), changeIds: z.array(z.string()),
  })),
  verification: z.array(z.object({
    entity: z.string(), signal: z.string(), query: z.string(), status: z.string(),
    value: z.json().optional(), error: z.string().nullable().optional(),
  })),
});

export const fixtureSchema = z.object({
  title: z.string(),
  resources: z.array(z.object({ id: z.string(), label: z.string() })),
  answer: z.string(),
  before: modelSchema,
  after: modelSchema,
  diff: diffSchema,
});

export type ReviewedPlan = z.infer<typeof fixtureSchema>;
export type Model = z.infer<typeof modelSchema>;
export type ModelDiff = z.infer<typeof diffSchema>;
export type PreviewReply = { actionId: "preview-revision"; revision: string; patches: UiPatch[]; diff: ModelDiff };
