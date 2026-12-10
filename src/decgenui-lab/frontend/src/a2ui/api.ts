import type { z } from "zod";
import { getEntraAuthHeaders } from "../auth/entraObo";
import {
  ApiFailure,
  apiBase,
  emitTrace,
  expectSuccess,
  isNetworkFetchError,
  NetworkFailure,
  RevisionConflictError,
  serializeOwnerMint,
  shortPathOf,
  tracedFetch,
} from "../api";
import {
  agentMessageEnvelopeSchema,
  azureResourceGroupListSchema,
  azureResourceListSchema,
  builderSessionSnapshotSchema,
  catalogDocumentSchema,
  assistantDataSchema,
  createSessionResponseSchema,
  messageDataSchema,
  problemDetailsSchema,
  progressDataSchema,
  rendererTurnMessageSchema,
  starterWorkloadCatalogSchema,
  transcriptRecordSchema,
  turnResponseSchema,
} from "./contracts";
import type {
  AgentMessageEnvelope,
  AzureResourceGroupList,
  AzureResourceList,
  BuilderCatalogDocument,
  BuilderMessageData,
  BuilderProgress,
  BuilderSessionSnapshot,
  CreateSessionRequest,
  CreateSessionResponse,
  RendererTurnMessage,
  StarterWorkloadCatalog,
  TranscriptDirection,
  TranscriptRecord,
  TurnRequest,
  TurnResponse,
} from "./contracts";

export const builderBase = `${apiBase}/api/a2ui-builder`;

const sessionUrl = (sessionId: string) => `${builderBase}/sessions/${encodeURIComponent(sessionId)}`;

const now = (): number => (typeof performance !== "undefined" ? performance.now() : Date.now());

// ---- reading wire values ----

function describeIssues(error: z.ZodError): string {
  return error.issues.slice(0, 8)
    .map(issue => `${issue.path.length > 0 ? issue.path.join(".") : "(root)"}: ${issue.message}`)
    .join("\n");
}

function parseWire<S extends z.ZodType>(schema: S, value: unknown, label: string, raw: string): z.infer<S> {
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw new ApiFailure(`${label}: the response does not match the frozen contract`, describeIssues(parsed.error), raw, 502);
  return parsed.data;
}

async function readJson<S extends z.ZodType>(response: Response, schema: S, label: string): Promise<z.infer<S>> {
  const raw = await response.text();
  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    throw new ApiFailure(`${label}: the response is not JSON`, raw.slice(0, 2000), raw, 502);
  }
  return parseWire(schema, body, label, raw);
}

/** Parse NDJSON text, one value per non-empty line. */
export function parseNdjson<S extends z.ZodType>(text: string, schema: S, label: string): z.infer<S>[] {
  return text.split(/\r?\n/).filter(line => line.trim().length > 0).map((line, index) => {
    let value: unknown;
    try {
      value = JSON.parse(line);
    } catch {
      throw new ApiFailure(`${label}: line ${index + 1} is not JSON`, line.slice(0, 2000), line, 502);
    }
    return parseWire(schema, value, `${label} line ${index + 1}`, line);
  });
}

// ---- plain requests ----

export async function fetchBuilderCatalog(signal?: AbortSignal): Promise<BuilderCatalogDocument> {
  const response = await expectSuccess(await tracedFetch(`${builderBase}/catalog`, { signal, credentials: "include" }));
  return readJson(response, catalogDocumentSchema, "Builder catalog");
}

/** The starter workloads and, when the server sets AZURE_SUBSCRIPTION_ID and AZURE_RESOURCE_GROUP, the default Azure scope. */
export async function fetchBuilderWorkloads(signal?: AbortSignal): Promise<StarterWorkloadCatalog> {
  const response = await expectSuccess(await tracedFetch(`${builderBase}/workloads`, { signal, credentials: "include" }));
  return readJson(response, starterWorkloadCatalogSchema, "Starter workloads");
}

export async function fetchAzureResourceGroups(signal?: AbortSignal): Promise<AzureResourceGroupList> {
  const headers = await getEntraAuthHeaders();
  const response = await expectSuccess(await tracedFetch(`${builderBase}/azure/resource-groups`, { signal, credentials: "include", headers }));
  return readJson(response, azureResourceGroupListSchema, "Azure resource groups");
}

export async function fetchAzureResources(subscriptionId: string, resourceGroup: string, signal?: AbortSignal): Promise<AzureResourceList> {
  const query = new URLSearchParams({ subscriptionId, resourceGroup });
  const headers = await getEntraAuthHeaders();
  const response = await expectSuccess(await tracedFetch(`${builderBase}/azure/resources?${query}`, { signal, credentials: "include", headers }));
  return readJson(response, azureResourceListSchema, "Azure resources");
}

function postJson(url: string, body: unknown, signal?: AbortSignal, extraHeaders?: Record<string, string>): Promise<Response> {
  return tracedFetch(url, {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json", ...extraHeaders },
    body: JSON.stringify(body),
    signal,
  });
}

export function createBuilderSession(request: CreateSessionRequest, signal?: AbortSignal): Promise<CreateSessionResponse> {
  return serializeOwnerMint(async () => {
    const headers = "customScope" in request ? await getEntraAuthHeaders() : undefined;
    const response = await expectSuccess(await postJson(`${builderBase}/sessions`, request, signal, headers));
    return readJson(response, createSessionResponseSchema, "Created session");
  });
}

/** The committed snapshot of a session, or null when the owner has no such session. */
export async function loadBuilderSession(sessionId: string, signal?: AbortSignal): Promise<BuilderSessionSnapshot | null> {
  const response = await tracedFetch(sessionUrl(sessionId), { credentials: "include", signal });
  if (response.status === 404) return null;
  await expectSuccess(response);
  return readJson(response, builderSessionSnapshotSchema, "Session snapshot");
}

export async function sendBuilderTurn(sessionId: string, request: TurnRequest, signal?: AbortSignal): Promise<TurnResponse> {
  const response = await expectSuccess(await postJson(`${sessionUrl(sessionId)}/turns`, request, signal));
  return readJson(response, turnResponseSchema, "Turn response");
}

export async function fetchBuilderTranscript(sessionId: string, direction?: undefined, signal?: AbortSignal): Promise<TranscriptRecord[]>;
export async function fetchBuilderTranscript(sessionId: string, direction: "agent_to_renderer", signal?: AbortSignal): Promise<AgentMessageEnvelope[]>;
export async function fetchBuilderTranscript(sessionId: string, direction: "renderer_to_agent", signal?: AbortSignal): Promise<RendererTurnMessage[]>;
export async function fetchBuilderTranscript(
  sessionId: string,
  direction?: TranscriptDirection,
  signal?: AbortSignal,
): Promise<TranscriptRecord[] | AgentMessageEnvelope[] | RendererTurnMessage[]> {
  const query = direction ? `?${new URLSearchParams({ direction })}` : "";
  const response = await expectSuccess(await tracedFetch(`${sessionUrl(sessionId)}/transcript${query}`, { credentials: "include", signal }));
  const text = await response.text();
  if (direction === undefined) return parseNdjson(text, transcriptRecordSchema, "Transcript");
  return direction === "agent_to_renderer"
    ? parseNdjson(text, agentMessageEnvelopeSchema, "Agent transcript")
    : parseNdjson(text, rendererTurnMessageSchema, "Renderer transcript");
}

// ---- server-sent events ----

export type SseFrame = { readonly event: string; readonly data: string };

/** Split a buffer into the complete frames and the rest. A frame ends with a blank line. Chunks may cut a frame anywhere. */
export function parseSseFrames(buffer: string): { frames: SseFrame[]; rest: string } {
  const blocks = buffer.replaceAll("\r\n", "\n").split("\n\n");
  const rest = blocks.pop() ?? "";
  const frames: SseFrame[] = [];
  for (const block of blocks) {
    let event = "message";
    const data: string[] = [];
    for (const line of block.split("\n")) {
      if (line.startsWith("event:")) event = line.slice(6).trim();
      else if (line.startsWith("data:")) data.push(line.slice(5).replace(/^ /, ""));
    }
    if (data.length > 0) frames.push({ event, data: data.join("\n") });
  }
  return { frames, rest };
}

export type BuilderStreamHandlers = {
  onProgress?(progress: BuilderProgress): void;
  onMessage?(data: BuilderMessageData): void;
  onAssistantReply?(text: string): void;
};

type StreamOutcome = { committed: TurnResponse | null; timeline: BuilderProgress[] };

function prettyJson(raw: string): string {
  try {
    return JSON.stringify(JSON.parse(raw), null, 2);
  } catch {
    return raw;
  }
}

/** Handle one frame. A conflict or failed frame throws the same errors as the HTTP statuses. */
function handleFrame(frame: SseFrame, handlers: BuilderStreamHandlers, outcome: StreamOutcome): void {
  let value: unknown;
  try {
    value = JSON.parse(frame.data);
  } catch {
    throw new ApiFailure(`Stream event '${frame.event}' is not JSON`, frame.data.slice(0, 2000), frame.data, 502);
  }
  switch (frame.event) {
    case "progress": {
      const progress = parseWire(progressDataSchema, value, "Progress event", frame.data);
      outcome.timeline.push(progress);
      handlers.onProgress?.(progress);
      return;
    }
    case "a2ui_message":
      handlers.onMessage?.(parseWire(messageDataSchema, value, "A2UI message event", frame.data));
      return;
    case "assistant_reply":
      handlers.onAssistantReply?.(parseWire(assistantDataSchema, value, "Assistant reply event", frame.data).text);
      return;
    case "committed":
      outcome.committed = parseWire(turnResponseSchema, value, "Committed event", frame.data);
      return;
    case "conflict":
    case "failed": {
      const problem = parseWire(problemDetailsSchema, value, `${frame.event} event`, frame.data);
      const pretty = prettyJson(frame.data);
      if (frame.event === "conflict") {
        throw new RevisionConflictError(`HTTP 409 Conflict: ${problem.title}`, problem.detail, problem.currentRevision ?? null, pretty);
      }
      throw new ApiFailure(`HTTP ${problem.status}: ${problem.title}`, pretty, frame.data, problem.status);
    }
    default:
      // An unknown event is ignored so that a newer server can add events.
  }
}

async function openStream(url: string, body: string, signal?: AbortSignal): Promise<{ response: Response; startedAt: number }> {
  const path = shortPathOf(url);
  const startedAt = now();
  emitTrace({ sender: "client", protocol: "a2ui", status: "sent", title: `POST ${path}`, raw: body });
  try {
    const response = await fetch(url, {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json", Accept: "text/event-stream" },
      body,
      signal,
    });
    return { response, startedAt };
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") throw error;
    const cause = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
    const title = isNetworkFetchError(error) ? `Cannot reach server for POST ${path}` : `Request failed for POST ${path}`;
    const detail = JSON.stringify({
      method: "POST",
      url,
      cause,
      hint: "The browser could not connect to the API server. Confirm the backend is running and reachable.",
    }, null, 2);
    emitTrace({ sender: "server", protocol: "a2ui", status: "rejected", title, raw: detail, meta: { latencyMs: Math.round(now() - startedAt) } });
    throw new NetworkFailure(title, detail, "POST", url);
  }
}

/**
 * POST a turn and read its event stream. Progress, a2ui_message and assistant_reply frames reach the handlers as they arrive.
 * It resolves with the committed turn. A 409 status or a conflict frame throws RevisionConflictError.
 */
export async function streamBuilderTurn(
  sessionId: string,
  request: TurnRequest,
  handlers: BuilderStreamHandlers = {},
  signal?: AbortSignal,
): Promise<TurnResponse> {
  const url = `${sessionUrl(sessionId)}/turns/stream`;
  const path = shortPathOf(url);
  const { response, startedAt } = await openStream(url, JSON.stringify(request), signal);

  if (!response.ok) {
    const errorText = await response.clone().text();
    emitTrace({
      sender: "server",
      protocol: "a2ui",
      status: "rejected",
      title: `${response.status}${response.statusText ? ` ${response.statusText}` : ""} · ${path}`,
      raw: errorText || "{}",
      meta: { latencyMs: Math.round(now() - startedAt), sizeBytes: new TextEncoder().encode(errorText).length },
    });
    await expectSuccess(response);
  }
  if (!response.body) throw new ApiFailure("Streaming response body missing", "The server opened an event stream without a body.", "", response.status);

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  const outcome: StreamOutcome = { committed: null, timeline: [] };
  const messages: AgentMessageEnvelope[] = [];
  const collecting: BuilderStreamHandlers = { ...handlers, onMessage: data => { messages.push(data.message); handlers.onMessage?.(data); } };
  let buffer = "";
  let totalBytes = 0;

  try {
    for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) {
      totalBytes += chunk.value.byteLength;
      buffer += decoder.decode(chunk.value, { stream: true });
      const { frames, rest } = parseSseFrames(buffer);
      buffer = rest;
      for (const frame of frames) handleFrame(frame, collecting, outcome);
    }
    buffer += decoder.decode();
    for (const frame of parseSseFrames(`${buffer}\n\n`).frames) handleFrame(frame, collecting, outcome);
  } catch (error) {
    if (error instanceof RevisionConflictError || error instanceof ApiFailure) {
      emitTrace({
        sender: "server",
        protocol: "a2ui",
        status: "rejected",
        title: error.message,
        raw: error instanceof RevisionConflictError ? error.raw : error.detail,
        meta: { latencyMs: Math.round(now() - startedAt), sizeBytes: totalBytes },
      });
    }
    throw error;
  }

  const committed = outcome.committed;
  if (!committed) throw new ApiFailure("Incomplete event stream", "The stream closed before it sent a committed event.", "", 502);

  const { usage } = committed;
  emitTrace({
    sender: "server",
    protocol: "a2ui",
    status: "accepted",
    title: `200 OK · rev ${committed.revision} (${messages.length} a2ui messages${usage ? ` · ${usage.totalTokens.toLocaleString()} tok` : ""})`,
    raw: JSON.stringify({
      revision: committed.revision,
      summary: committed.summary,
      assistantReply: committed.assistantReply,
      repairAttempts: committed.repairAttempts,
      usage: usage ?? null,
      messages,
      timeline: outcome.timeline,
    }),
    meta: {
      latencyMs: usage?.latencyMs ?? Math.round(now() - startedAt),
      sizeBytes: totalBytes,
      tokensIn: usage?.inputTokens,
      tokensOut: usage?.outputTokens,
      tokensTotal: usage?.totalTokens,
      tokensCached: usage?.cachedTokens,
      tokensReasoning: usage?.reasoningTokens,
    },
  });
  return committed;
}
