import { z } from "zod";
import { diffSchema, fixtureSchema } from "./domain";
import type { PreviewReply } from "./domain";
import { patchSchema } from "./patches";

export const apiBase = (import.meta.env.VITE_API_BASE_URL ?? "http://127.0.0.1:5081").replace(/\/+$/, "");
export const fixtureUrl = `${apiBase}/api/fixtures/reviewed-plan`;
export const generationUrl = `${apiBase}/api/generate-ui`;
export const actionUrl = `${apiBase}/api/ui-action`;

export type ActionRequest =
  | Readonly<{
      actionId: "preview-revision";
      payload: Readonly<{ resourceIds: readonly string[]; answer: string }>;
    }>
  | Readonly<{ actionId: "confirm-revision"; payload: Readonly<{ revision: string }> }>
  | Readonly<{ actionId: "acknowledge"; payload: Readonly<Record<string, never>> }>;

const problemSchema = z.object({
  title: z.string().optional(),
  detail: z.string().optional(),
  errors: z.record(z.string(), z.array(z.string())).optional(),
});

const previewReplySchema = z.object({
  actionId: z.literal("preview-revision"),
  revision: z.string(),
  patches: z.array(patchSchema),
  diff: diffSchema,
});

const receiptSchema = z.discriminatedUnion("actionId", [
  z.strictObject({
    actionId: z.literal("confirm-revision"),
    revision: z.string(),
    status: z.literal("confirmed"),
  }),
  z.strictObject({
    actionId: z.literal("acknowledge"),
    status: z.literal("confirmed"),
  }),
]);

export async function expectSuccess(response: Response): Promise<Response> {
  if (response.ok) return response;
  const fallback = `HTTP ${response.status} ${response.statusText}`.trim();
  const raw = await response.text();
  if (response.headers.get("content-type")?.startsWith("application/problem+json")) {
    let body: unknown;
    try {
      body = JSON.parse(raw);
    } catch (error) {
      if (!(error instanceof SyntaxError)) throw error;
      throw new ApiFailure(`${fallback}: invalid problem response`, raw);
    }
    const parsed = problemSchema.safeParse(body);
    if (parsed.success) {
      const { errors, detail, title } = parsed.data;
      throw new ApiFailure(Object.values(errors ?? {}).flat().join(" ") || detail || title || fallback, raw);
    }
  }
  throw new ApiFailure(fallback, raw);
}

class ApiFailure extends Error {
  constructor(message: string, readonly raw: string) {
    super(message);
  }
}

export async function loadFixture(signal: AbortSignal) {
  const response = await expectSuccess(await fetch(fixtureUrl, { signal }));
  return fixtureSchema.parse(await response.json());
}

export async function runAction(request: ActionRequest, signal?: AbortSignal): Promise<unknown> {
  const response = await expectSuccess(await fetch(actionUrl, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(request),
    signal,
  }));
  return response.json();
}

export function readPreview(reply: unknown): PreviewReply {
  return previewReplySchema.parse(reply);
}

export function readReceipt(reply: unknown) {
  return receiptSchema.parse(reply);
}

export function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function traceDetail(error: unknown): string {
  return error instanceof ApiFailure && error.raw ? error.raw : messageOf(error);
}
