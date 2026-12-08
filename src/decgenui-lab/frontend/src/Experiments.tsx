import type { Spec } from "@json-render/core";
import { useCallback, useEffect, useRef, useState } from "react";
import { expectSuccess, fixtureUrl, messageOf, readPreview, runAction, traceDetail } from "./api";
import type { ActionRequest } from "./api";
import { A2uiPlayer } from "./debug/A2uiPlayer";
import type { TraceEntry } from "./debug/trace";
import type { ModelDiff, ReviewedPlan } from "./domain";
import { SpecCanvas } from "./registry";
import { replayTranscript } from "./replay";
import type { Fault, Frame } from "./replay";

type Mode = Fault | "clean";

export function Experiments({ fixture, onRecord, onSnapshot }: {
  fixture: ReviewedPlan | null;
  onRecord(entry: Omit<TraceEntry, "id">): void;
  onSnapshot(spec: Spec | null, diff: ModelDiff | null): void;
}) {
  const [fault, setFault] = useState<Fault>("malformed");
  const [mode, setMode] = useState<Mode>("malformed");
  const [playing, setPlaying] = useState(false);
  const [loading, setLoading] = useState(false);
  const [frames, setFrames] = useState<Frame[]>([]);
  const [cursor, setCursor] = useState(-1);
  const [problem, setProblem] = useState<string | null>(null);
  const [diff, setDiff] = useState<ModelDiff | null>(null);
  const abort = useRef<AbortController | null>(null);
  const frame = frames[cursor];
  const hasNext = cursor + 1 < frames.length;
  const totalRecords = frames.length + (frames.at(-1)?.unprocessed ?? 0);

  useEffect(() => () => abort.current?.abort(), []);

  const advance = useCallback(() => {
    const nextIndex = cursor + 1;
    const next = frames[nextIndex];
    if (!next) return;
    setCursor(nextIndex);
    onRecord({
      protocol: "patch",
      status: next.rejection ? "rejected" : "accepted",
      title: next.rejection ? `Replay rejected: ${next.rejection}` : `Replay patch ${nextIndex + 1}`,
      raw: next.raw,
    });
    const finished = nextIndex === frames.length - 1;
    onSnapshot(next.spec, finished && !next.rejection ? diff : null);
    if (finished) setPlaying(false);
  }, [cursor, diff, frames, onRecord, onSnapshot]);

  useEffect(() => {
    if (!playing || !hasNext) return;
    const timer = window.setTimeout(advance, 125);
    return () => window.clearTimeout(timer);
  }, [advance, hasNext, playing]);

  async function start(profile: Mode) {
    if (!fixture) return;
    abort.current?.abort();
    const controller = new AbortController();
    abort.current = controller;
    setMode(profile);
    setLoading(true);
    setPlaying(false);
    setProblem(null);
    setFrames([]);
    setCursor(-1);
    setDiff(null);
    onSnapshot(null, null);

    const request: ActionRequest = {
      actionId: "preview-revision",
      payload: { resourceIds: fixture.resources.map(resource => resource.id), answer: fixture.answer },
    };
    onRecord({ protocol: "action", status: "sent", title: "Replay input: preview-revision", raw: JSON.stringify(request) });
    try {
      const [response, rawReply] = await Promise.all([
        fetch(`${fixtureUrl}/patches`, { signal: controller.signal }).then(expectSuccess),
        runAction(request, controller.signal),
      ]);
      if (!response.headers.get("content-type")?.startsWith("application/x-ndjson")) {
        throw new Error("The fixture endpoint did not return an NDJSON transcript.");
      }
      const baseline = (await response.text()).split(/\r?\n/).filter(line => line.trim());
      if (controller.signal.aborted) return;
      if (!baseline.length) throw new Error("The fixture transcript is empty.");
      const reply = readPreview(rawReply);
      onRecord({ protocol: "action", status: "accepted", title: "Replay input: reviewed revision", raw: JSON.stringify(rawReply) });
      setDiff(reply.diff);
      setFrames(replayTranscript(baseline, reply.patches, profile === "clean" ? undefined : profile));
      setPlaying(true);
    } catch (error) {
      if (controller.signal.aborted) return;
      const reason = messageOf(error);
      setProblem(reason);
      onRecord({ protocol: "system", status: "rejected", title: "Replay could not load", raw: traceDetail(error) });
    } finally {
      if (!controller.signal.aborted) setLoading(false);
    }
  }

  return (
    <div className="experiment-stack">
      <section className="lab-panel" aria-labelledby="experiments-heading">
        <header className="panel-heading">
          <div>
            <h2 id="experiments-heading">JSON Patch replay</h2>
            <p>Play the demo plan with or without a fault. The fault occurs before the revision patches.</p>
          </div>
        </header>
        <div className="replay-controls">
          <label>
            <span>Fault type</span>
            <select value={fault} onChange={event => {
              setFault(event.target.value === "catalog" ? "catalog" : "malformed");
            }}>
              <option value="malformed">Malformed JSON</option>
              <option value="catalog">Invalid catalog props</option>
            </select>
          </label>
          <button type="button" className="button" disabled={!fixture || loading}
            onClick={() => void start(fault)}>Play with fault</button>
          <button type="button" className="button button-secondary" disabled={!fixture || loading}
            onClick={() => void start("clean")}>Play without a fault</button>
        </div>
        <div className="replay-tape">
          <span>{loading ? "Loading transcript…" : totalRecords ? `${cursor + 1} / ${totalRecords} records` : "No replay yet"}</span>
          <div className="tape-leds" aria-hidden="true">{Array.from({ length: totalRecords }, (_, index) => (
            <i key={index} className={index > cursor ? "" : frames[index].rejection ? "led-error" : "led-ok"} />
          ))}</div>
          <button type="button" className="button button-quiet" disabled={!hasNext}
            onClick={() => setPlaying(value => !value)}>{playing ? "Pause" : "Resume"}</button>
          <button type="button" className="button button-quiet" disabled={playing || !hasNext}
            onClick={advance}>Next patch</button>
        </div>
        {problem && <p className="lab-error" role="alert">{problem}</p>}
        {frame?.rejection && (
          <div className="replay-rejection" role="status" data-testid="replay-rejection">
            <strong>The player rejected a record and kept the last valid preview.</strong>
            <span>{frame.rejection}{frame.unprocessed ? ` The player did not apply ${frame.unprocessed} more records.` : ""}</span>
          </div>
        )}
        {frame && !hasNext && !frame.rejection && (
          <p className="lab-notice" role="status">{mode === "clean" ? "The player applied all revision patches." : "Replay complete."}</p>
        )}
        <div className="replay-preview" role="region" aria-label="Replay output">
          {frame?.spec.root
            ? <SpecCanvas spec={frame.spec} />
            : <p className="canvas-placeholder">Start the replay to see the result.</p>}
        </div>
      </section>
      <A2uiPlayer endpoint={`${fixtureUrl}/a2ui`} onRecord={onRecord} />
    </div>
  );
}
