import { memo, useState } from "react";
import type { ReactNode } from "react";

const JSON_TOKEN_PATTERN = /"(?:\\.|[^"\\])*"|-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?|\b(?:true|false|null)\b|[{}\[\],:]/g;
const RAINBOW_LEVELS = 6;

export type JsonSegment =
  | { readonly kind: "text"; readonly value: string }
  | { readonly kind: "json"; readonly value: string };

export function formattedJson(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed.startsWith("{") && !trimmed.startsWith("[")) return null;
  try {
    return JSON.stringify(JSON.parse(trimmed), null, 2);
  } catch {
    return null;
  }
}

export function jsonSegmentsOf(text: string): JsonSegment[] | null {
  const pattern = /```json[ \t]*\r?\n([\s\S]*?)```/gi;
  const segments: JsonSegment[] = [];
  let cursor = 0;
  let found = false;

  for (const match of text.matchAll(pattern)) {
    const start = match.index ?? 0;
    if (start > cursor) segments.push({ kind: "text", value: text.slice(cursor, start) });
    const json = formattedJson(match[1]);
    if (json) {
      segments.push({ kind: "json", value: json });
      found = true;
    } else {
      segments.push({ kind: "text", value: match[0] });
    }
    cursor = start + match[0].length;
  }

  if (!found) return null;
  if (cursor < text.length) segments.push({ kind: "text", value: text.slice(cursor) });
  return segments;
}

function jsonTokenOf(token: string, line: string, end: number): string {
  if (token.startsWith("\"")) {
    return /^\s*:/.test(line.slice(end)) ? "key" : "string";
  }
  if (token === "true" || token === "false") return "boolean";
  if (token === "null") return "null";
  if (/^-?\d/.test(token)) return "number";
  return "punctuation";
}

function highlightedJsonLine(line: string): ReactNode[] {
  const nodes: ReactNode[] = [];
  let cursor = 0;

  for (const match of line.matchAll(JSON_TOKEN_PATTERN)) {
    const start = match.index ?? 0;
    const token = match[0];
    if (start > cursor) nodes.push(line.slice(cursor, start));
    const end = start + token.length;
    const tokenKind = jsonTokenOf(token, line, end);
    nodes.push(
      <span className={`a2b-json-token a2b-json-token--${tokenKind}`} key={`${start}-${tokenKind}`}>
        {token}
      </span>,
    );
    cursor = end;
  }

  if (cursor < line.length) nodes.push(line.slice(cursor));
  return nodes;
}

export const JsonBlock = memo(function JsonBlock({ value, label = "JSON content", className }: {
  readonly value: string;
  readonly label?: string;
  readonly className?: string;
}) {
  return (
    <pre className={className ? `a2b-msg-json ${className}` : "a2b-msg-json"} aria-label={label}>
      {value.split("\n").map((line, lineIndex) => {
        const indentation = line.match(/^ */)?.[0].length ?? 0;
        const depth = Math.floor(indentation / 2);
        return (
          <span className="a2b-json-line" key={`${lineIndex}-${line}`}>
            <span className="a2b-json-line-number" aria-hidden="true">{lineIndex + 1}</span>
            <span className="a2b-json-guides" aria-hidden="true">
              {Array.from({ length: depth }, (_, guideIndex) => (
                <span
                  className={`a2b-json-guide a2b-json-guide--${guideIndex % RAINBOW_LEVELS}`}
                  key={guideIndex}
                />
              ))}
            </span>
            <span className="a2b-json-line-code">{highlightedJsonLine(line.slice(indentation))}</span>
          </span>
        );
      })}
    </pre>
  );
});

export function CollapsibleJson({
  summary,
  value,
  isJson = true,
  defaultOpen = false,
  label = "JSON content",
  detailsClassName = "debug-panel__payload",
  jsonClassName = "debug-panel__json",
  plainClassName = "debug-panel__code",
}: {
  readonly summary: string;
  readonly value: () => string;
  readonly isJson?: boolean;
  readonly defaultOpen?: boolean;
  readonly label?: string;
  readonly detailsClassName?: string;
  readonly jsonClassName?: string;
  readonly plainClassName?: string;
}) {
  const [isOpen, setIsOpen] = useState(defaultOpen);
  const [prevDefaultOpen, setPrevDefaultOpen] = useState(defaultOpen);
  if (prevDefaultOpen !== defaultOpen) {
    setPrevDefaultOpen(defaultOpen);
    setIsOpen(defaultOpen);
  }

  const text = isOpen ? value() : null;

  return (
    <details
      className={detailsClassName}
      open={isOpen}
      onToggle={event => setIsOpen(event.currentTarget.open)}
    >
      <summary>{summary}</summary>
      {text !== null && (
        isJson
          ? <JsonBlock value={text} label={label} className={jsonClassName} />
          : <pre className={plainClassName} aria-label={label}>{text}</pre>
      )}
    </details>
  );
}
