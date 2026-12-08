import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import { describeError, tracedFetch } from "../api";
import type { ErrorInfo } from "../api";
import { modelSchema } from "../domain";
import { ModelTopology } from "../health/HealthBuilder";
import {
  A2UI_BASIC_CATALOG_ID,
  a2uiPlayerReducer,
  createA2uiReplayState,
  type A2uiRenderedNode,
  type A2uiReplayAction,
  type A2uiReplayFrame,
  type A2uiReplayState,
} from "./a2uiReplay";
import "./A2uiPlayer.css";
import type { TraceEntry } from "./trace";

export function A2uiPlayer({
  endpoint,
  onRecord,
}: {
  endpoint: string;
  onRecord: (entry: Omit<TraceEntry, "id">) => void;
}) {
  const headingId = useId();
  const [replay, setReplay] = useState<A2uiReplayState>(
    createA2uiReplayState,
  );
  const replayRef = useRef(replay);
  const onRecordRef = useRef(onRecord);
  const requestRef = useRef<AbortController | null>(null);
  const [loading, setLoading] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [loadError, setLoadError] = useState<ErrorInfo | null>(null);

  onRecordRef.current = onRecord;

  const commit = useCallback(
    (action: A2uiReplayAction): A2uiReplayState => {
      const next = a2uiPlayerReducer(replayRef.current, action);
      replayRef.current = next;
      setReplay(next);
      return next;
    },
    [],
  );

  useEffect(
    () => () => {
      requestRef.current?.abort();
    },
    [],
  );

  useEffect(() => {
    requestRef.current?.abort();
    setLoading(false);
    setPlaying(false);
    setLoadError(null);
    const next = createA2uiReplayState();
    replayRef.current = next;
    setReplay(next);
  }, [endpoint]);

  const nextMessage = useCallback(() => {
    const previous = replayRef.current;
    if (previous.cursor >= previous.lines.length) {
      setPlaying(false);
      return;
    }
    const next = commit({ type: "next" });
    const frame = next.frames[next.cursor - 1];
    if (!frame) return;
    onRecordRef.current({
      protocol: "a2ui",
      status: frame.status,
      title: frame.title,
      raw: frame.raw,
    });
    if (next.cursor >= next.lines.length) setPlaying(false);
  }, [commit]);

  useEffect(() => {
    if (!playing) return;
    if (replay.cursor >= replay.lines.length) {
      setPlaying(false);
      return;
    }
    const timer = window.setTimeout(nextMessage, 420);
    return () => window.clearTimeout(timer);
  }, [nextMessage, playing, replay.cursor, replay.lines.length]);

  async function loadReplay() {
    requestRef.current?.abort();
    const controller = new AbortController();
    requestRef.current = controller;
    setLoading(true);
    setPlaying(false);
    setLoadError(null);

    try {
      const response = await tracedFetch(endpoint, {
        method: "GET",
        headers: { Accept: "application/x-ndjson" },
        signal: controller.signal,
      });
      if (!response.ok) {
        throw new Error(
          `A2UI request failed with ${response.status} ${response.statusText || "HTTP error"}.`,
        );
      }
      const contentType = response.headers.get("content-type");
      if (
        contentType &&
        !contentType.toLowerCase().startsWith("application/x-ndjson")
      ) {
        throw new Error(
          `Expected application/x-ndjson but received ${contentType}.`,
        );
      }
      const source = await response.text();
      const loaded = commit({ type: "load", source });
      if (loaded.lines.length === 0) {
        throw new Error("The A2UI endpoint returned an empty replay.");
      }
    } catch (error) {
      if (controller.signal.aborted) return;
      setLoadError(describeError(error, `A2UI replay request failed for GET ${endpoint}`));
    } finally {
      if (!controller.signal.aborted) setLoading(false);
    }
  }

  const frame = replay.frames[replay.cursor - 1];
  const hasMessages = replay.lines.length > 0;
  const complete = hasMessages && replay.cursor >= replay.lines.length;
  const queuedRaw =
    replay.cursor < replay.lines.length ? replay.lines[replay.cursor] : "";
  const displayedRaw = frame?.raw ?? queuedRaw;
  const displayedLine = frame?.line ?? (queuedRaw ? replay.cursor + 1 : null);
  const displayedStatus = frame?.status ?? (queuedRaw ? "queued" : "idle");

  function play() {
    if (!hasMessages || loading) return;
    if (complete) commit({ type: "reset" });
    setPlaying(true);
  }

  const previewModel = useMemo(() => {
    const preview = replay.surface?.dataModel?.preview;
    if (!preview || typeof preview !== "object" || Array.isArray(preview)) return null;
    const parsed = modelSchema.safeParse((preview as Record<string, unknown>).model);
    return parsed.success ? parsed.data : null;
  }, [replay.surface]);

  const placeholderText = !hasMessages
    ? "Select Load A2UI replay first to fetch the 4 A2UI messages."
    : replay.cursor === 0
      ? "Select Play replay (or Next message 3 times) to mount the Column + Text preview and health model graph."
      : replay.cursor === 1
        ? "Surface created. Select Next message 2 more times to load the data model and mount root."
        : "Data model loaded. Select Next message 1 more time to mount the root component.";

  return (
    <section className="a2ui-player lab-panel" aria-labelledby={headingId}>
      <header className="a2ui-player__header">
        <div>
          <h2 id={headingId}>A2UI 1.0 replay</h2>
          <p>
            The player accepts <code>Column</code> and <code>Text</code> from the Basic Catalog.
            It keeps the surface data separate from the component tree.
          </p>
        </div>
      </header>

      <div className="a2ui-player__endpoint">
        <span>GET</span>
        <code>{endpoint}</code>
      </div>

      <div className="a2ui-player__controls" aria-label="A2UI replay controls">
        <button
          type="button"
          className="button"
          onClick={() => void loadReplay()}
          disabled={loading}
        >
          {loading ? "Loading A2UI replay…" : "Load A2UI replay"}
        </button>
        <button
          type="button"
          className="button button-secondary"
          onClick={() => (playing ? setPlaying(false) : play())}
          disabled={!hasMessages || loading}
        >
          {playing ? "Pause replay" : "Play replay"}
        </button>
        <button
          type="button"
          className="button button-quiet"
          onClick={nextMessage}
          disabled={!hasMessages || loading || playing || complete}
        >
          Next message
        </button>
        <button
          type="button"
          className="button button-quiet"
          onClick={() => {
            setPlaying(false);
            commit({ type: "back" });
          }}
          disabled={replay.cursor === 0 || loading}
        >
          Back
        </button>
        <button
          type="button"
          className="button button-quiet"
          onClick={() => {
            setPlaying(false);
            commit({ type: "reset" });
          }}
          disabled={replay.cursor === 0 || loading}
        >
          Reset replay
        </button>
      </div>

      <div className="a2ui-player__status" role="status" aria-live="polite">
        <span>
          {loading
            ? "Loading"
            : hasMessages
              ? complete
                ? "Complete"
                : playing
                  ? "Playing"
                  : "Ready"
              : "Not loaded"}
        </span>
        <strong>
          {hasMessages
            ? `${replay.cursor} / ${replay.lines.length} messages`
            : "0 messages"}
        </strong>
      </div>

      {loadError && (
        <div className="a2ui-player__diagnostic lab-error" role="alert">
          <strong>{loadError.title}</strong>
          {loadError.detail && (
            <details className="lab-error__details">
              <summary>Error details</summary>
              <pre>{loadError.detail}</pre>
            </details>
          )}
        </div>
      )}

      <div className="a2ui-player__workbench">
        <section className="a2ui-player__message" aria-label="Current NDJSON line">
          <header>
            <div>
              <span>{displayedLine ? `Message ${displayedLine}` : "No message"}</span>
              <strong>{frame?.title ?? "Select Next message to move one step"}</strong>
            </div>
            <span
              className={`a2ui-player__message-status a2ui-player__message-status--${displayedStatus}`}
            >
              {displayedStatus}
            </span>
          </header>
          <pre aria-label="Raw A2UI line">
            {displayedRaw || "Select Load A2UI replay to see the NDJSON records."}
          </pre>
          {frame?.diagnostic && (
            <div className="a2ui-player__rejection" role="alert">
              <strong>Message rejected</strong>
              <span>{frame.diagnostic}</span>
            </div>
          )}
        </section>

        <section
          className="a2ui-player__preview"
          aria-label="A2UI rendered preview"
          role="region"
          aria-live="polite"
        >
          <header>
            <div>
              <span>Rendered preview</span>
              <strong>
                {replay.surface
                  ? replay.surface.surfaceId
                  : "No surface"}
              </strong>
            </div>
            <span>root</span>
          </header>
          <div className="a2ui-player__surface">
            {replay.surface?.components.some(
              (component) => component.id === "root",
            ) ? (
              <A2uiPreview
                node={renderedPreview(replay)}
                sourceId={replay.surface.surfaceId}
              />
            ) : (
              <p className="a2ui-player__placeholder">{placeholderText}</p>
            )}
            {previewModel && (
              <div className="health-builder a2ui-player__topology" data-testid="a2ui-topology">
                <ModelTopology model={previewModel} />
              </div>
            )}
          </div>
          <footer>
            <code>{A2UI_BASIC_CATALOG_ID}</code>
            <span>Column + Text only</span>
          </footer>
        </section>
      </div>

      <section className="a2ui-player__inspection" aria-label="Replay state">
        <StateComparison
          title="Protocol state"
          frame={frame}
          read={(snapshot) => snapshot.state}
        />
        <StateComparison
          title="Rendered state"
          frame={frame}
          read={(snapshot) => snapshot.rendered}
        />
      </section>
    </section>
  );
}

function renderedPreview(state: A2uiReplayState): A2uiRenderedNode | null {
  const frame = state.frames[state.cursor - 1];
  if (frame) return frame.after.rendered;
  return null;
}

function A2uiPreview({
  node,
  sourceId,
}: {
  node: A2uiRenderedNode | null;
  sourceId: string;
}) {
  if (!node) {
    return (
      <p className="a2ui-player__placeholder">
        The player has not shown the root component.
      </p>
    );
  }
  return <A2uiPreviewNode node={node} key={`${sourceId}:${node.id}`} />;
}

function A2uiPreviewNode({ node }: { node: A2uiRenderedNode }) {
  if (node.component === "Column") {
    return (
      <div
        className="a2ui-player__column"
        data-component-id={node.id}
        style={{
          alignItems: flexAlign(node.align),
          justifyContent: flexJustify(node.justify),
          flexGrow: node.weight,
        }}
      >
        {node.children.map((child, index) => (
          <A2uiPreviewNode node={child} key={`${child.id}:${index}`} />
        ))}
      </div>
    );
  }

  return (
    <p
      className={`a2ui-player__text a2ui-player__text--${node.variant}`}
      data-component-id={node.id}
      data-binding={node.binding}
      data-state={node.state}
      style={{ flexGrow: node.weight }}
    >
      {node.state === "resolved"
        ? node.text
        : node.state === "unresolved"
          ? `Waiting for ${node.binding}`
          : node.diagnostic}
    </p>
  );
}

function flexJustify(value: string | undefined): string | undefined {
  return (
    {
      spaceBetween: "space-between",
      spaceAround: "space-around",
      spaceEvenly: "space-evenly",
    } as Record<string, string>
  )[value ?? ""];
}

function flexAlign(value: string | undefined): string | undefined {
  return value === "start" || value === "end"
    ? value
    : value === "center" || value === "stretch"
      ? value
      : undefined;
}

function StateComparison({
  title,
  frame,
  read,
}: {
  title: string;
  frame: A2uiReplayFrame | undefined;
  read: (
    snapshot: A2uiReplayFrame["before"],
  ) => unknown;
}) {
  return (
    <details open>
      <summary>{title}</summary>
      <div className="a2ui-player__comparison">
        <article>
          <span>Before message</span>
          <pre>{frame ? formatJson(read(frame.before)) : "null"}</pre>
        </article>
        <article>
          <span>After message</span>
          <pre>{frame ? formatJson(read(frame.after)) : "null"}</pre>
        </article>
      </div>
    </details>
  );
}

function formatJson(value: unknown): string {
  try {
    return JSON.stringify(value, null, 2) ?? String(value);
  } catch (error) {
    return `Unable to display state: ${
      error instanceof Error ? error.message : String(error)
    }`;
  }
}

export default A2uiPlayer;
