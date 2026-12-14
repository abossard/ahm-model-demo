import { useState } from "react";
import { Builder } from "./Builder";
import { BuilderV2 } from "./BuilderV2";
import { BuilderV3 } from "./v3/BuilderV3";
import { errorMessage, type BuilderState, type BuilderV2Tools, type BuilderVersion } from "./types";

const VERSIONS: readonly BuilderVersion[] = ["v1", "v2", "v3"];

export function BuilderShell({ initial, tools }: { initial: BuilderState; tools: BuilderV2Tools }) {
  const first: BuilderVersion = initial.version === "v3" ? "v3" : initial.version === "v2" ? "v2" : "v1";
  const [version, setVersion] = useState<BuilderVersion>(first);
  const [visited, setVisited] = useState<Record<BuilderVersion, boolean>>({
    v1: first === "v1",
    v2: first === "v2",
    v3: first === "v3",
  });
  const [initials] = useState<Record<BuilderVersion, BuilderState>>({
    v1: first === "v1" ? initial : { sessionId: null },
    v2: first === "v2" ? initial : { sessionId: null, version: "v2" },
    v3: first === "v3" ? initial : {
      sessionId: null,
      version: "v3",
      ...(initial.initialComposition ? { initialComposition: initial.initialComposition } : {}),
    },
  });
  const [sessions, setSessions] = useState<Record<BuilderVersion, string | null>>({
    v1: first === "v1" ? initial.sessionId : null,
    v2: first === "v2" ? initial.sessionId : null,
    v3: first === "v3" ? initial.sessionId : null,
  });
  const [busy, setBusy] = useState<Record<BuilderVersion, boolean>>({ v1: false, v2: false, v3: false });
  const [switching, setSwitching] = useState(false);
  const [error, setError] = useState("");
  const anyBusy = switching || busy.v1 || busy.v2 || busy.v3;

  async function select(next: BuilderVersion) {
    if (next === version || anyBusy) return;
    setSwitching(true);
    setError("");
    try {
      await tools.switchVersion(next, sessions[next]);
      setVisited(current => ({ ...current, [next]: true }));
      setVersion(next);
    } catch (problem) {
      setError(errorMessage(problem));
    } finally {
      setSwitching(false);
    }
  }

  return <>
    <header className="builder-version">
      <h1>Health model builder</h1>
      <div role="tablist" aria-label="Builder version">
        {VERSIONS.map((item, idx) => <button key={item} type="button" role="tab"
          id={`builder-tab-${item}`} aria-controls={`builder-panel-${item}`} aria-selected={version === item}
          tabIndex={version === item ? 0 : -1} disabled={anyBusy}
          onKeyDown={event => {
            if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
            event.preventDefault();
            const next: BuilderVersion =
              event.key === "Home" ? "v1"
                : event.key === "End" ? "v3"
                  : event.key === "ArrowRight" ? VERSIONS[(idx + 1) % VERSIONS.length]!
                    : VERSIONS[(idx - 1 + VERSIONS.length) % VERSIONS.length]!;
            void select(next).then(() => document.getElementById(`builder-tab-${next}`)?.focus());
          }}
          onClick={() => void select(item)}>
          {item.toUpperCase()}
        </button>)}
      </div>
    </header>
    {error && <p className="builder-switch-error" role="alert">{error}</p>}
    <div role="tabpanel" id="builder-panel-v1" aria-labelledby="builder-tab-v1" hidden={version !== "v1"}>
      {visited.v1 && <Builder initial={initials.v1} tools={tools}
        onBusyChange={value => setBusy(current => current.v1 === value ? current : { ...current, v1: value })}
        onSessionChange={value => setSessions(current => current.v1 === value ? current : { ...current, v1: value })} />}
    </div>
    <div role="tabpanel" id="builder-panel-v2" aria-labelledby="builder-tab-v2" hidden={version !== "v2"}>
      {visited.v2 && <BuilderV2 initial={initials.v2} tools={tools}
        onBusyChange={value => setBusy(current => current.v2 === value ? current : { ...current, v2: value })}
        onSessionChange={value => setSessions(current => current.v2 === value ? current : { ...current, v2: value })} />}
    </div>
    <div role="tabpanel" id="builder-panel-v3" aria-labelledby="builder-tab-v3" hidden={version !== "v3"}>
      {visited.v3 && <BuilderV3 initial={initials.v3} tools={tools}
        onBusyChange={value => setBusy(current => current.v3 === value ? current : { ...current, v3: value })}
        onSessionChange={value => setSessions(current => current.v3 === value ? current : { ...current, v3: value })} />}
    </div>
  </>;
}
