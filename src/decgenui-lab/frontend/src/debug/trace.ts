export type TraceMeta = {
  latencyMs?: number;
  tokensIn?: number;
  tokensOut?: number;
  tokensTotal?: number;
  tokensCached?: number;
  tokensReasoning?: number;
  sizeBytes?: number;
};

export type TraceEntry = {
  id: number;
  sender?: "client" | "server";
  protocol: "patch" | "action" | "a2ui" | "system";
  status: "accepted" | "rejected" | "sent" | "info";
  title: string;
  raw: string;
  meta?: TraceMeta;
};

export function senderOf(entry: TraceEntry): "client" | "server" {
  if (entry.sender) return entry.sender;
  return entry.status === "sent" ? "client" : "server";
}

export function byteSizeOf(text: string): number {
  return new TextEncoder().encode(text).length;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  return `${(bytes / 1024).toFixed(bytes >= 10 * 1024 ? 1 : 2)} KB`;
}

export function formatLatency(ms: number): string {
  if (ms < 1000) return `${Math.round(ms)} ms`;
  return `${(ms / 1000).toFixed(2)} s`;
}

export function formatTokens(meta?: TraceMeta): string | null {
  if (!meta) return null;
  const total =
    meta.tokensTotal ??
    (meta.tokensIn !== undefined && meta.tokensOut !== undefined
      ? meta.tokensIn + meta.tokensOut
      : undefined);
  if (total === undefined) return null;
  const parts: string[] = [];
  if (meta.tokensIn !== undefined && meta.tokensOut !== undefined) {
    parts.push(`${total.toLocaleString()} tok (${meta.tokensIn.toLocaleString()} in / ${meta.tokensOut.toLocaleString()} out)`);
  } else {
    parts.push(`${total.toLocaleString()} tok`);
  }
  if (meta.tokensCached && meta.tokensCached > 0) {
    parts.push(`${meta.tokensCached.toLocaleString()} cached`);
  }
  if (meta.tokensReasoning && meta.tokensReasoning > 0) {
    parts.push(`${meta.tokensReasoning.toLocaleString()} reasoning`);
  }
  return parts.join(" · ");
}

export function formatPayload(raw: string): { formatted: string; isJson: boolean } {
  try {
    const parsed: unknown = JSON.parse(raw);
    return { formatted: JSON.stringify(parsed, null, 2), isJson: true };
  } catch {
    return { formatted: raw, isJson: false };
  }
}
