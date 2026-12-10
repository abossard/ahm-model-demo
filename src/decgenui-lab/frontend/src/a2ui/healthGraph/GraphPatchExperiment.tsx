import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import type { TraceEntry } from "../../debug/trace";
import { HealthGraphCanvas } from "./HealthGraphCanvas";
import type { GraphAction } from "./graphModel";
import { applyMessage, replay, scenesOf } from "./HealthGraphHarness";
import type { A2uiMessage, Scene } from "./HealthGraphHarness";
import type { GraphSurface } from "./resolveGraphSurface";

const SCENES = scenesOf("children");

function summarizeMessages(messages: readonly A2uiMessage[]): string {
  let components = 0;
  let dataPaths = 0;
  for (const message of messages) {
    if (message.updateComponents) components += message.updateComponents.components.length;
    if (message.updateDataModel) dataPaths += 1;
  }
  const parts: string[] = [];
  if (components > 0) parts.push(`${components} component${components === 1 ? "" : "s"}`);
  if (dataPaths > 0) parts.push(`${dataPaths} data path${dataPaths === 1 ? "" : "s"}`);
  return parts.join(" · ") || `${messages.length} message${messages.length === 1 ? "" : "s"}`;
}

export function GraphPatchExperiment({
  onRecord,
}: {
  onRecord(entry: Omit<TraceEntry, "id">): void;
}) {
  const headingId = useId();
  const [sceneId, setSceneId] = useState<Scene["id"]>("static");
  const scene = useMemo(() => SCENES.find(item => item.id === sceneId) ?? SCENES[0], [sceneId]);
  const [surface, setSurface] = useState<GraphSurface>(() => replay(scene.start));
  const [cursor, setCursor] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [lastStep, setLastStep] = useState<string>("Initial surface loaded");
  const surfaceRef = useRef(surface);
  surfaceRef.current = surface;
  const onRecordRef = useRef(onRecord);
  onRecordRef.current = onRecord;

  const hasNext = cursor < scene.steps.length;

  const resetScene = useCallback((target: Scene) => {
    setPlaying(false);
    setCursor(0);
    const fresh = replay(target.start);
    surfaceRef.current = fresh;
    setSurface(fresh);
    setLastStep(`Initial ${target.title.toLowerCase()} loaded`);
  }, []);

  const applyStep = useCallback((index: number) => {
    const step = scene.steps[index];
    if (!step) {
      setPlaying(false);
      return;
    }
    const messages = step.messages(surfaceRef.current);
    const next = replay(messages, surfaceRef.current);
    surfaceRef.current = next;
    setSurface(next);
    setCursor(index + 1);
    setLastStep(`${step.label} (${summarizeMessages(messages)})`);
    for (const message of messages) {
      onRecordRef.current({
        protocol: "a2ui",
        status: "accepted",
        title: `${scene.title} · ${step.label}`,
        raw: JSON.stringify(message),
      });
    }
    if (index + 1 >= scene.steps.length) setPlaying(false);
  }, [scene]);

  useEffect(() => {
    if (!playing || !hasNext) return;
    const timer = window.setTimeout(() => applyStep(cursor), 650);
    return () => window.clearTimeout(timer);
  }, [applyStep, cursor, hasNext, playing]);

  const handleAction = useCallback((action: GraphAction) => {
    onRecordRef.current({
      protocol: "action",
      status: "sent",
      title: `${scene.title} · ${action.name}`,
      raw: JSON.stringify(action),
    });
    if (action.name === "select_entity") {
      const entityId = typeof action.context.entityId === "string" ? action.context.entityId : null;
      const msg: A2uiMessage = {
        version: "1.0",
        updateDataModel: { surfaceId: "health-graph-harness", path: "/ui/selected", value: entityId },
      };
      const next = applyMessage(surfaceRef.current, msg);
      surfaceRef.current = next;
      setSurface(next);
      return;
    }
    if (action.name === "move_entity" && scene.place) {
      const entityId = typeof action.context.entityId === "string" ? action.context.entityId : null;
      const position = action.context.position as { x?: number; y?: number } | undefined;
      if (!entityId || typeof position?.x !== "number" || typeof position?.y !== "number") return;
      const messages = scene.place(surfaceRef.current, entityId, { x: position.x, y: position.y });
      const next = replay(messages, surfaceRef.current);
      surfaceRef.current = next;
      setSurface(next);
      setLastStep(`Pinned ${entityId} (${Math.round(position.x)}, ${Math.round(position.y)})`);
      for (const message of messages) {
        onRecordRef.current({
          protocol: "a2ui",
          status: "accepted",
          title: `${scene.title} · pin ${entityId}`,
          raw: JSON.stringify(message),
        });
      }
    }
  }, [scene]);

  const uiModel = (surface.dataModel as { ui?: { layout?: string; showSignals?: boolean } } | null)?.ui;
  const layout = uiModel?.layout === "horizontal" ? "horizontal" : "vertical";
  const showSignals = uiModel?.showSignals !== false;

  const patchUi = (path: string, value: unknown, label: string) => {
    const msg: A2uiMessage = {
      version: "1.0",
      updateDataModel: { surfaceId: "health-graph-harness", path, value },
    };
    const next = applyMessage(surfaceRef.current, msg);
    surfaceRef.current = next;
    setSurface(next);
    setLastStep(label);
    onRecordRef.current({
      protocol: "a2ui",
      status: "accepted",
      title: `${scene.title} · ${label}`,
      raw: JSON.stringify(msg),
    });
  };

  return (
    <section className="lab-panel" aria-labelledby={headingId} data-testid="graph-patch-experiment">
      <header className="panel-heading">
        <div>
          <h2 id={headingId}>Gradual HealthGraphCanvas patches</h2>
          <p>{scene.summary}</p>
        </div>
        <span className="lab-chip" role="status">{cursor} / {scene.steps.length} patches</span>
      </header>

      <div className="replay-controls">
        <label>
          <span>Graph mode</span>
          <select
            aria-label="Graph patch mode"
            value={scene.id}
            onChange={event => {
              const chosen = SCENES.find(item => item.id === event.target.value) ?? SCENES[0];
              setSceneId(chosen.id);
              resetScene(chosen);
            }}
          >
            {SCENES.map(item => (
              <option key={item.id} value={item.id}>{item.title}</option>
            ))}
          </select>
        </label>
        <button
          type="button"
          className="button"
          disabled={!hasNext}
          onClick={() => setPlaying(value => !value)}
        >
          {playing ? "Pause patches" : "Play patches"}
        </button>
        <button
          type="button"
          className="button button-secondary"
          disabled={playing || !hasNext}
          onClick={() => applyStep(cursor)}
        >
          Step patch
        </button>
        <button
          type="button"
          className="button button-quiet"
          onClick={() => resetScene(scene)}
        >
          Reset graph
        </button>
        {scene.bindsUi && (
          <>
            <button
              type="button"
              className="button button-quiet"
              onClick={() => patchUi("/ui/layout", layout === "vertical" ? "horizontal" : "vertical", `Layout: ${layout === "vertical" ? "horizontal" : "vertical"}`)}
            >
              Layout: {layout}
            </button>
            <button
              type="button"
              className="button button-quiet"
              aria-pressed={showSignals}
              onClick={() => patchUi("/ui/showSignals", !showSignals, showSignals ? "Hide signals" : "Show signals")}
            >
              {showSignals ? "Hide signals" : "Show signals"}
            </button>
          </>
        )}
      </div>

      <div className="replay-tape">
        <span data-testid="graph-patch-status">{lastStep}</span>
        <div className="tape-leds" aria-hidden="true">
          {scene.steps.map((step, index) => (
            <i key={step.id} className={index < cursor ? "led-ok" : ""} title={step.label} />
          ))}
        </div>
      </div>

      <div className="graph-experiment-stage">
        <HealthGraphCanvas
          surface={surface}
          rootId={scene.rootId}
          theme="dark"
          onAction={handleAction}
        />
      </div>
    </section>
  );
}

export default GraphPatchExperiment;
