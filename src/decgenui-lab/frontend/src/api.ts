import type { Spec } from "@json-render/core";
import { z } from "zod";
import type { CatalogDocument } from "./catalog";
import type { TraceEntry } from "./debug/trace";
import { diffSchema, fixtureSchema } from "./domain";
import type { PreviewReply } from "./domain";
import { applyLine, checkComplete, emptySpec, patchSchema } from "./patches";

export type HttpTraceListener = (entry: Omit<TraceEntry, "id">) => void;

let traceListener: HttpTraceListener | null = null;

export function setHttpTraceListener(listener: HttpTraceListener | null) {
  traceListener = listener;
}

export function emitTrace(entry: Omit<TraceEntry, "id">) {
  traceListener?.(entry);
}

function resolveApiBase(): string {
  const explicit = import.meta.env.VITE_API_BASE_URL;
  if (typeof explicit === "string" && explicit.trim().length > 0) {
    return explicit.trim().replace(/\/+$/, "");
  }
  return "";
}

export const apiBase = resolveApiBase();
export const healthUrl = `${apiBase}/healthz`;
export const catalogUrl = `${apiBase}/api/catalog`;
export const sessionsUrl = `${apiBase}/api/sessions`;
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
  currentRevision: z.number().int().optional(),
  currentEtag: z.string().nullable().optional(),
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

const healthSchema = z.object({
  status: z.string(),
  agentMode: z.string().optional(),
  catalogVersion: z.string().optional(),
});

const createSessionSchema = z.object({
  sessionId: z.string(),
  revision: z.number().int().min(0),
  etag: z.string().nullable().optional(),
  catalogVersion: z.string().nullable().optional(),
  agentMode: z.string().optional(),
});

const turnUsageSchema = z.object({
  inputTokens: z.number().int().min(0),
  outputTokens: z.number().int().min(0),
  totalTokens: z.number().int().min(0),
  latencyMs: z.number().min(0),
  cachedTokens: z.number().int().min(0).optional(),
  reasoningTokens: z.number().int().min(0).optional(),
});

const turnHistoryItemSchema = z.object({
  turnId: z.string(),
  revision: z.number().int(),
  kind: z.string(),
  inputSummary: z.string(),
  outputSummary: z.string(),
  timestampUtc: z.string(),
  usage: turnUsageSchema.nullable().optional(),
});

export type TurnUsage = z.infer<typeof turnUsageSchema>;
export type TurnProgressEvent = {
  stage: string;
  message: string;
  round?: number | null;
  tokensIn?: number | null;
  tokensOut?: number | null;
  tokensTotal?: number | null;
  elapsedMs?: number | null;
};

const sessionSnapshotSchema = z.object({
  sessionId: z.string(),
  revision: z.number().int().min(0),
  etag: z.string().nullable().optional(),
  turnId: z.string().nullable().optional(),
  catalogVersion: z.string().nullable().optional(),
  title: z.string().nullable().optional(),
  domain: z.string().nullable().optional(),
  summary: z.string().nullable().optional(),
  state: z.record(z.string(), z.unknown()).nullable().optional(),
  uiSpec: z.object({
    root: z.string(),
    elements: z.record(z.string(), z.unknown()),
  }).nullable().optional(),
  history: z.array(turnHistoryItemSchema).optional(),
});

export type SessionTurnHistoryItem = z.infer<typeof turnHistoryItemSchema>;
export type CreatedSession = z.infer<typeof createSessionSchema>;
export type SessionSnapshot = {
  sessionId: string;
  revision: number;
  etag: string | null;
  turnId: string | null;
  catalogVersion: string | null;
  title: string;
  domain: string;
  summary: string | null;
  state: Record<string, unknown>;
  uiSpec: Spec;
  history: SessionTurnHistoryItem[];
};

export type SessionTurnPayload = {
  turnId: string;
  kind: "prompt" | "action";
  prompt?: string;
  actionId?: string;
  payload?: Record<string, unknown>;
  expectedRevision: number;
};

export type SessionTurnResult = {
  sessionId: string;
  baseRevision: number;
  revision: number;
  etag: string | null;
  turnId: string | null;
  catalogVersion: string | null;
  latencyMs: number;
  tokensIn?: number;
  tokensOut?: number;
  tokensTotal?: number;
  sizeBytes: number;
  lines: string[];
  nextSpec: Spec;
};

export type ErrorInfo = {
  title: string;
  detail: string;
};

export class NetworkFailure extends Error {
  constructor(
    readonly title: string,
    readonly detail: string,
    readonly method: string,
    readonly url: string,
  ) {
    super(title);
    this.name = "NetworkFailure";
  }
}

export class ApiFailure extends Error {
  constructor(
    readonly title: string,
    readonly detail: string,
    readonly raw: string,
    readonly status: number,
  ) {
    super(title);
    this.name = "ApiFailure";
  }
}

export class RevisionConflictError extends Error {
  constructor(
    readonly title: string,
    readonly detail: string,
    readonly currentRevision: number | null,
    readonly raw: string,
  ) {
    super(detail || title);
    this.name = "RevisionConflictError";
  }
}

export function isNetworkFetchError(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  const msg = error.message.toLowerCase();
  return (
    error.name === "TypeError" &&
    (msg.includes("load failed") ||
      msg.includes("failed to fetch") ||
      msg.includes("networkerror") ||
      msg.includes("network request failed"))
  );
}

function inferProtocol(path: string, contentType?: string | null): TraceEntry["protocol"] {
  if (path.includes("/a2ui")) return "a2ui";
  if (path.includes("/ui-action")) return "action";
  if (path.includes("/turns") || path.includes("/patches") || contentType?.includes("application/x-ndjson")) {
    return "patch";
  }
  return "system";
}

export function shortPathOf(url: string): string {
  try {
    const parsed = new URL(url, "http://localhost");
    return `${parsed.pathname}${parsed.search}`;
  } catch {
    return url || "/";
  }
}

function parseIntHeader(headers: Headers, name: string): number | undefined {
  const raw = headers.get(name);
  if (raw === null) return undefined;
  const parsed = Number(raw);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function formatResponseForTrace(rawText: string, contentType: string | null): { raw: string; lineCount?: number } {
  if (contentType?.toLowerCase().startsWith("application/x-ndjson")) {
    const lines = rawText.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
    const parsed = lines.map(line => {
      try {
        return JSON.parse(line);
      } catch {
        return line;
      }
    });
    return { raw: JSON.stringify(parsed), lineCount: lines.length };
  }
  return { raw: rawText || "{}" };
}

function buildServerTitle(status: number, statusText: string, path: string, headers: Headers, lineCount?: number): string {
  const statusPrefix = `${status}${statusText ? ` ${statusText}` : ""}`;
  const rev = headers.get("X-Session-Revision");
  const totalTok = parseIntHeader(headers, "X-Turn-Tokens-Total");
  if (rev !== null && lineCount !== undefined) {
    const tokSuffix = totalTok !== undefined ? ` · ${totalTok.toLocaleString()} tok` : "";
    return `${statusPrefix} · rev ${rev} (${lineCount} patches${tokSuffix})`;
  }
  return `${statusPrefix} · ${path}`;
}

export async function tracedFetch(url: string, init?: RequestInit): Promise<Response> {
  const method = (init?.method ?? "GET").toUpperCase();
  const path = shortPathOf(url);
  const requestBody = typeof init?.body === "string" ? init.body : undefined;
  const reqProtocol = inferProtocol(path);
  const startedAt = typeof performance !== "undefined" ? performance.now() : Date.now();

  emitTrace({
    sender: "client",
    protocol: reqProtocol,
    status: "sent",
    title: `${method} ${path}`,
    raw: requestBody ?? JSON.stringify({ method, path }),
  });

  let response: Response;
  try {
    response = await fetch(url, init);
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") throw error;
    const latencyMs = Math.round((typeof performance !== "undefined" ? performance.now() : Date.now()) - startedAt);
    const rawMsg = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
    const title = isNetworkFetchError(error)
      ? `Cannot reach server for ${method} ${path}`
      : `Request failed for ${method} ${path}`;
    const detail = JSON.stringify({
      method,
      url: url || "/",
      cause: rawMsg,
      hint: "The browser could not connect to the API server. Confirm the backend is running and reachable.",
    }, null, 2);
    emitTrace({
      sender: "server",
      protocol: reqProtocol,
      status: "rejected",
      title,
      raw: detail,
      meta: { latencyMs },
    });
    throw new NetworkFailure(title, detail, method, url);
  }

  const elapsedMs = Math.round((typeof performance !== "undefined" ? performance.now() : Date.now()) - startedAt);
  const contentType = response.headers.get("content-type");
  const clonedText = await response.clone().text();
  const sizeBytes = new TextEncoder().encode(clonedText).length;
  const formatted = formatResponseForTrace(clonedText, contentType);
  const serverLatency = parseIntHeader(response.headers, "X-Turn-Latency-Ms") ?? elapsedMs;
  const tokensIn = parseIntHeader(response.headers, "X-Turn-Tokens-In");
  const tokensOut = parseIntHeader(response.headers, "X-Turn-Tokens-Out");
  const tokensTotal = parseIntHeader(response.headers, "X-Turn-Tokens-Total");
  const tokensCached = parseIntHeader(response.headers, "X-Turn-Tokens-Cached");
  const tokensReasoning = parseIntHeader(response.headers, "X-Turn-Tokens-Reasoning");

  emitTrace({
    sender: "server",
    protocol: inferProtocol(path, contentType),
    status: response.ok ? "accepted" : "rejected",
    title: buildServerTitle(response.status, response.statusText, path, response.headers, formatted.lineCount),
    raw: formatted.raw,
    meta: {
      latencyMs: serverLatency,
      sizeBytes,
      tokensIn,
      tokensOut,
      tokensTotal,
      tokensCached,
      tokensReasoning,
    },
  });

  return response;
}

async function safeFetch(url: string, init?: RequestInit): Promise<Response> {
  return tracedFetch(url, init);
}

function prettyRaw(raw: string): string {
  try {
    return JSON.stringify(JSON.parse(raw), null, 2);
  } catch {
    return raw;
  }
}

export async function expectSuccess(response: Response): Promise<Response> {
  if (response.ok) return response;
  const statusLabel = `HTTP ${response.status}${response.statusText ? ` ${response.statusText}` : ""}`;
  const raw = await response.text();
  if (response.headers.get("content-type")?.startsWith("application/problem+json")) {
    let body: unknown;
    try {
      body = JSON.parse(raw);
    } catch (error) {
      if (!(error instanceof SyntaxError)) throw error;
      throw new ApiFailure(`${statusLabel}: Invalid problem response`, raw || statusLabel, raw, response.status);
    }
    const parsed = problemSchema.safeParse(body);
    if (parsed.success) {
      const { errors, detail, title, currentRevision } = parsed.data;
      const heading = title ? `${statusLabel}: ${title}` : statusLabel;
      const summary = Object.values(errors ?? {}).flat().join(" ") || detail || title || statusLabel;
      const fullDetail = prettyRaw(raw);
      if (response.status === 409) {
        throw new RevisionConflictError(heading, summary, currentRevision ?? null, fullDetail);
      }
      throw new ApiFailure(heading, fullDetail, raw, response.status);
    }
  }
  if (response.status === 409) {
    throw new RevisionConflictError(`${statusLabel}: Revision conflict`, raw || statusLabel, null, prettyRaw(raw));
  }
  throw new ApiFailure(statusLabel, prettyRaw(raw) || statusLabel, raw, response.status);
}

export async function fetchHealth(signal?: AbortSignal) {
  const response = await expectSuccess(await safeFetch(healthUrl, { signal, credentials: "include" }));
  return healthSchema.parse(await response.json());
}

const catalogDocumentSchema = z.object({
  components: z.record(z.string(), z.object({
    description: z.string(),
    hasChildren: z.boolean(),
    props: z.record(z.string(), z.unknown()),
  })),
});

export async function fetchCatalog(signal?: AbortSignal): Promise<CatalogDocument> {
  const response = await expectSuccess(await safeFetch(catalogUrl, { signal, credentials: "include" }));
  return catalogDocumentSchema.parse(await response.json());
}

let ownerMintGate: Promise<unknown> = Promise.resolve();

/**
 * Both session-creating POSTs set the owner cookie when the browser has none. Two of them in flight at once would set two cookies,
 * and the session of the first would belong to an owner that the browser no longer holds. Run them one at a time.
 */
export function serializeOwnerMint<T>(run: () => Promise<T>): Promise<T> {
  const result = ownerMintGate.then(run);
  ownerMintGate = result.catch(() => undefined);
  return result;
}

export function createSession(signal?: AbortSignal): Promise<CreatedSession> {
  return serializeOwnerMint(async () => {
    const response = await expectSuccess(await safeFetch(sessionsUrl, {
      method: "POST",
      credentials: "include",
      signal,
    }));
    return createSessionSchema.parse(await response.json());
  });
}

export async function loadSession(sessionId: string, signal?: AbortSignal): Promise<SessionSnapshot | null> {
  const response = await safeFetch(`${sessionsUrl}/${encodeURIComponent(sessionId)}`, {
    method: "GET",
    credentials: "include",
    signal,
  });
  if (response.status === 404) return null;
  await expectSuccess(response);
  const parsed = sessionSnapshotSchema.parse(await response.json());
  const uiSpec: Spec = parsed.uiSpec
    ? { root: parsed.uiSpec.root, elements: parsed.uiSpec.elements as Spec["elements"] }
    : emptySpec();
  return {
    sessionId: parsed.sessionId,
    revision: parsed.revision,
    etag: parsed.etag ?? null,
    turnId: parsed.turnId ?? null,
    catalogVersion: parsed.catalogVersion ?? null,
    title: parsed.title ?? "Untitled session",
    domain: parsed.domain ?? "general",
    summary: parsed.summary ?? null,
    state: parsed.state ?? {},
    uiSpec,
    history: parsed.history ?? [],
  };
}

export type StreamedTurnCommit = {
  snapshot: SessionSnapshot;
  baseRevision: number;
  usage: TurnUsage | null;
  latencyMs: number;
  sizeBytes: number;
  patchCount: number;
  timeline: TurnProgressEvent[];
};

const committedEventSchema = z.object({
  sessionId: z.string(),
  baseRevision: z.number().int().min(0),
  revision: z.number().int().min(1),
  etag: z.string().nullable().optional(),
  turnId: z.string().nullable().optional(),
  catalogVersion: z.string().nullable().optional(),
  title: z.string().nullable().optional(),
  domain: z.string().nullable().optional(),
  summary: z.string().nullable().optional(),
  usage: turnUsageSchema.nullable().optional(),
  state: z.record(z.string(), z.unknown()).nullable().optional(),
  uiSpec: z.object({
    root: z.string(),
    elements: z.record(z.string(), z.unknown()),
  }),
  history: z.array(turnHistoryItemSchema).optional(),
});

export async function streamSessionTurn(
  sessionId: string,
  request: SessionTurnPayload,
  baseSpec: Spec,
  callbacks: {
    onProgress?: (event: TurnProgressEvent) => void;
    onPatch?: (nextSpec: Spec, applied: number, total: number) => void;
  } = {},
  signal?: AbortSignal,
): Promise<StreamedTurnCommit> {
  const url = `${sessionsUrl}/${encodeURIComponent(sessionId)}/turns/stream`;
  const path = shortPathOf(url);
  const body = JSON.stringify(request);
  const startedAt = typeof performance !== "undefined" ? performance.now() : Date.now();

  emitTrace({
    sender: "client",
    protocol: "patch",
    status: "sent",
    title: `POST ${path}`,
    raw: body,
  });

  let response: Response;
  try {
    response = await fetch(url, {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json", Accept: "text/event-stream" },
      body,
      signal,
    });
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") throw error;
    const latencyMs = Math.round((typeof performance !== "undefined" ? performance.now() : Date.now()) - startedAt);
    const rawMsg = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
    const title = isNetworkFetchError(error)
      ? `Cannot reach server for POST ${path}`
      : `Request failed for POST ${path}`;
    const detail = JSON.stringify({
      method: "POST",
      url,
      cause: rawMsg,
      hint: "The browser could not connect to the API server. Confirm the backend is running and reachable.",
    }, null, 2);
    emitTrace({
      sender: "server",
      protocol: "patch",
      status: "rejected",
      title,
      raw: detail,
      meta: { latencyMs },
    });
    throw new NetworkFailure(title, detail, "POST", url);
  }

  if (!response.ok) {
    const latencyMs = Math.round((typeof performance !== "undefined" ? performance.now() : Date.now()) - startedAt);
    const errText = await response.clone().text();
    emitTrace({
      sender: "server",
      protocol: "patch",
      status: "rejected",
      title: `${response.status}${response.statusText ? ` ${response.statusText}` : ""} · ${path}`,
      raw: errText || "{}",
      meta: { latencyMs, sizeBytes: new TextEncoder().encode(errText).length },
    });
    await expectSuccess(response);
  }

  if (!response.body) {
    throw new ApiFailure("Streaming response body missing", "The server opened an SSE response without a body.", "", response.status);
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let totalBytes = 0;
  let draftSpec = baseSpec;
  const patches: unknown[] = [];
  const timeline: TurnProgressEvent[] = [];
  let committed: z.infer<typeof committedEventSchema> | null = null;

  const processBlock = (block: string) => {
    let eventName = "message";
    const dataLines: string[] = [];
    for (const line of block.split(/\r?\n/)) {
      if (!line || line.startsWith(":")) continue;
      if (line.startsWith("event:")) eventName = line.slice(6).trim();
      else if (line.startsWith("data:")) dataLines.push(line.slice(5).trimStart());
    }
    if (dataLines.length === 0) return;
    const rawData = dataLines.join("\n");
    const parsed: unknown = JSON.parse(rawData);

    if (eventName === "progress" && parsed && typeof parsed === "object") {
      const evt = parsed as TurnProgressEvent;
      timeline.push(evt);
      callbacks.onProgress?.(evt);
      return;
    }

    if (eventName === "patch" && parsed && typeof parsed === "object") {
      const record = parsed as { index: number; total: number; patch: unknown };
      patches.push(record.patch);
      draftSpec = applyLine(draftSpec, JSON.stringify(record.patch));
      if (draftSpec.root) {
        callbacks.onPatch?.(draftSpec, record.index + 1, record.total);
      }
      return;
    }

    if (eventName === "committed") {
      committed = committedEventSchema.parse(parsed);
      return;
    }

    if (eventName === "conflict" && parsed && typeof parsed === "object") {
      const conflict = parsed as { title?: string; detail?: string; currentRevision?: number };
      const elapsedMs = Math.round((typeof performance !== "undefined" ? performance.now() : Date.now()) - startedAt);
      const pretty = prettyRaw(rawData);
      emitTrace({
        sender: "server",
        protocol: "patch",
        status: "rejected",
        title: `409 Conflict · ${conflict.title ?? "Stale session revision"}`,
        raw: pretty,
        meta: { latencyMs: elapsedMs, sizeBytes: totalBytes },
      });
      throw new RevisionConflictError(
        `HTTP 409 Conflict: ${conflict.title ?? "Stale session revision"}`,
        conflict.detail ?? "The session advanced to a newer revision.",
        conflict.currentRevision ?? null,
        pretty,
      );
    }

    if (eventName === "failed" && parsed && typeof parsed === "object") {
      const failure = parsed as { status?: number; title?: string; detail?: string };
      const elapsedMs = Math.round((typeof performance !== "undefined" ? performance.now() : Date.now()) - startedAt);
      const status = failure.status ?? 502;
      const heading = `HTTP ${status}: ${failure.title ?? "Turn failed"}`;
      const pretty = prettyRaw(rawData);
      emitTrace({
        sender: "server",
        protocol: "patch",
        status: "rejected",
        title: heading,
        raw: pretty,
        meta: { latencyMs: elapsedMs, sizeBytes: totalBytes },
      });
      throw new ApiFailure(heading, pretty, rawData, status);
    }
  };

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    totalBytes += value.byteLength;
    buffer += decoder.decode(value, { stream: true });
    let sep = buffer.indexOf("\n\n");
    while (sep >= 0) {
      const block = buffer.slice(0, sep);
      buffer = buffer.slice(sep + 2);
      if (block.trim().length > 0) processBlock(block);
      sep = buffer.indexOf("\n\n");
    }
  }

  buffer += decoder.decode();
  if (buffer.trim().length > 0) processBlock(buffer);

  if (!committed) {
    throw new ApiFailure("Incomplete SSE turn stream", "The stream closed before receiving a committed event.", "", 502);
  }

  const finalCommit = committed as z.infer<typeof committedEventSchema>;
  const committedSpec: Spec = {
    root: finalCommit.uiSpec.root,
    elements: finalCommit.uiSpec.elements as Spec["elements"],
  };
  checkComplete(committedSpec);

  const elapsedMs = Math.round((typeof performance !== "undefined" ? performance.now() : Date.now()) - startedAt);
  const usage = finalCommit.usage ?? null;
  const tokLabel = usage ? ` · ${usage.totalTokens.toLocaleString()} tok` : "";
  const tracePayload = JSON.stringify({
    revision: finalCommit.revision,
    summary: finalCommit.summary,
    usage,
    patches,
    timeline,
  });

  emitTrace({
    sender: "server",
    protocol: "patch",
    status: "accepted",
    title: `200 OK · rev ${finalCommit.revision} (${patches.length} patches${tokLabel})`,
    raw: tracePayload,
    meta: {
      latencyMs: usage?.latencyMs ?? elapsedMs,
      sizeBytes: totalBytes,
      tokensIn: usage?.inputTokens,
      tokensOut: usage?.outputTokens,
      tokensTotal: usage?.totalTokens,
      tokensCached: usage?.cachedTokens,
      tokensReasoning: usage?.reasoningTokens,
    },
  });

  return {
    snapshot: {
      sessionId: finalCommit.sessionId,
      revision: finalCommit.revision,
      etag: finalCommit.etag ?? null,
      turnId: finalCommit.turnId ?? null,
      catalogVersion: finalCommit.catalogVersion ?? null,
      title: finalCommit.title ?? "Untitled session",
      domain: finalCommit.domain ?? "general",
      summary: finalCommit.summary ?? null,
      state: finalCommit.state ?? {},
      uiSpec: committedSpec,
      history: finalCommit.history ?? [],
    },
    baseRevision: finalCommit.baseRevision,
    usage,
    latencyMs: usage?.latencyMs ?? elapsedMs,
    sizeBytes: totalBytes,
    patchCount: patches.length,
    timeline,
  };
}

export async function submitSessionTurn(
  sessionId: string,
  request: SessionTurnPayload,
  baseSpec: Spec,
  signal?: AbortSignal,
): Promise<SessionTurnResult> {
  const startedAt = typeof performance !== "undefined" ? performance.now() : Date.now();
  const response = await expectSuccess(await safeFetch(`${sessionsUrl}/${encodeURIComponent(sessionId)}/turns`, {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(request),
    signal,
  }));

  const revisionHeader = response.headers.get("X-Session-Revision");
  const baseRevisionHeader = response.headers.get("X-Session-Base-Revision");
  const committedRevision = revisionHeader !== null ? Number(revisionHeader) : NaN;
  const baseRevision = baseRevisionHeader !== null ? Number(baseRevisionHeader) : request.expectedRevision;
  if (!Number.isInteger(committedRevision) || committedRevision < 1) {
    throw new ApiFailure(
      "Invalid turn receipt from server",
      "Missing or invalid X-Session-Revision receipt header.",
      "",
      response.status,
    );
  }

  const rawText = await response.text();
  const elapsedMs = Math.round((typeof performance !== "undefined" ? performance.now() : Date.now()) - startedAt);
  const lines = rawText.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  if (lines.length === 0) {
    throw new ApiFailure(
      "Empty patch stream from server",
      "The turn completed without any RFC 6902 patch records.",
      rawText,
      response.status,
    );
  }

  // Apply patches to a private draft and adopt only after full topology validation passes.
  let draft = baseSpec;
  for (const line of lines) {
    draft = applyLine(draft, line);
  }
  checkComplete(draft);

  const parseIntHeader = (name: string): number | undefined => {
    const raw = response.headers.get(name);
    if (raw === null) return undefined;
    const parsed = Number(raw);
    return Number.isFinite(parsed) ? parsed : undefined;
  };

  return {
    sessionId: response.headers.get("X-Session-Id") ?? sessionId,
    baseRevision,
    revision: committedRevision,
    etag: response.headers.get("X-Session-Etag"),
    turnId: response.headers.get("X-Turn-Id"),
    catalogVersion: response.headers.get("X-Catalog-Version"),
    latencyMs: parseIntHeader("X-Turn-Latency-Ms") ?? elapsedMs,
    tokensIn: parseIntHeader("X-Turn-Tokens-In"),
    tokensOut: parseIntHeader("X-Turn-Tokens-Out"),
    tokensTotal: parseIntHeader("X-Turn-Tokens-Total"),
    sizeBytes: new TextEncoder().encode(rawText).length,
    lines,
    nextSpec: draft,
  };
}

export async function loadFixture(signal: AbortSignal) {
  const response = await expectSuccess(await safeFetch(fixtureUrl, { signal }));
  return fixtureSchema.parse(await response.json());
}

export async function runAction(request: ActionRequest, signal?: AbortSignal): Promise<unknown> {
  const response = await expectSuccess(await safeFetch(actionUrl, {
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

export function describeError(error: unknown, fallbackTitle = "Request failed"): ErrorInfo {
  if (error instanceof NetworkFailure) {
    return { title: error.title, detail: error.detail };
  }
  if (error instanceof RevisionConflictError) {
    return { title: error.title, detail: error.raw || error.detail };
  }
  if (error instanceof ApiFailure) {
    return { title: error.title, detail: error.detail };
  }
  if (isNetworkFetchError(error)) {
    const raw = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
    return {
      title: "Cannot reach the API server (network connection failed)",
      detail: raw,
    };
  }
  if (error instanceof Error) {
    const title = error.message && error.message.toLowerCase() !== "load failed"
      ? error.message
      : fallbackTitle;
    return {
      title,
      detail: error.stack ? `${error.name}: ${error.message}\n${error.stack}` : `${error.name}: ${error.message}`,
    };
  }
  return { title: fallbackTitle, detail: String(error) };
}

export function messageOf(error: unknown): string {
  return describeError(error).title;
}

export function traceDetail(error: unknown): string {
  return describeError(error).detail;
}
