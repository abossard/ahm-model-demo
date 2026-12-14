import type { Spec } from "@json-render/core";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { A2uiBuilderWorkspace } from "./a2ui/A2uiBuilderWorkspace";
import { clearBuilderHash } from "./a2ui/store";
import {
  createSession,
  describeError,
  fetchCatalog,
  fetchHealth,
  loadFixture,
  loadSession,
  readReceipt,
  RevisionConflictError,
  runAction,
  streamSessionTurn,
} from "./api";
import type { ActionRequest, ErrorInfo, SessionSnapshot, TurnProgressEvent, TurnUsage } from "./api";
import { useEntraAuth } from "./auth/entraObo";
import { buildCatalogDocument } from "./catalog";
import type { CatalogDocument } from "./catalog";
import { DebugPanel } from "./debug/DebugPanel";
import { formatLatency, formatTokens } from "./debug/trace";
import type { ModelDiff, ReviewedPlan } from "./domain";
import { Experiments } from "./Experiments";
import { buildFoundationSpec, Foundations } from "./foundations";
import { clearHighlightTarget, useHighlightSync } from "./highlight";
import { emptySpec } from "./patches";
import { SpecCanvas } from "./registry";
import type { ActionPayload } from "./registry";
import { useLab } from "./store";
import type { Tier } from "./store";

const tiers: { id: Tier; title: string }[] = [
  { id: "foundations", title: "1. Foundations" },
  { id: "workspace", title: "2. Session" },
  { id: "experiments", title: "3. Experiments" },
  { id: "a2ui-builder", title: "4. A2UI Model Builder" },
];

const starterPrompts: { label: string; prompt: string }[] = [
  {
    label: "Incident board",
    prompt: "Create an incident triage board with 3 active incidents, severity metrics, buttons to mark incidents mitigated, and a form to log a new incident.",
  },
  {
    label: "Trip budget",
    prompt: "Create a budget planner for a 3-day Lisbon trip with a 600 EUR cap, 2 starter expenses, metrics for spent and remaining EUR, and a form to add an expense.",
  },
  {
    label: "Study checklist",
    prompt: "Create a study checklist for distributed systems with 3 topics, a completion metric, an InputForm with checkbox fields so I can check multiple topics and submit them in one batch, and a second form to add a new topic.",
  },
];

const SESSION_STORAGE_KEY = "decgenui.activeSessionId";

function readInitialSessionId(): string | null {
  if (typeof window === "undefined") return null;
  const hashMatch = /session=([A-Za-z0-9_-]{8,64})/.exec(window.location.hash);
  if (hashMatch) return hashMatch[1];
  try {
    return window.localStorage.getItem(SESSION_STORAGE_KEY);
  } catch {
    return null;
  }
}

function persistSessionId(sessionId: string | null) {
  if (typeof window === "undefined") return;
  try {
    if (sessionId) {
      window.localStorage.setItem(SESSION_STORAGE_KEY, sessionId);
      const nextHash = `#session=${encodeURIComponent(sessionId)}`;
      // The builder tab owns the hash while it is open.
      if (window.location.hash !== nextHash && !window.location.hash.startsWith("#a2ui-builder")) {
        window.history.replaceState(null, "", nextHash);
      }
    } else {
      window.localStorage.removeItem(SESSION_STORAGE_KEY);
    }
  } catch {
    // Storage access can fail in restricted browser contexts.
  }
}

function nextTurnId(sequence: number): string {
  const random = typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID().replace(/-/g, "").slice(0, 12)
    : Date.now().toString(36);
  return `trn_${sequence}_${random}`;
}

function formatUsageSummary(usage: TurnUsage | null | undefined, fallbackLatencyMs?: number): string {
  const parts: string[] = [];
  if (usage) {
    const tok = formatTokens({
      tokensIn: usage.inputTokens,
      tokensOut: usage.outputTokens,
      tokensTotal: usage.totalTokens,
      tokensCached: usage.cachedTokens,
      tokensReasoning: usage.reasoningTokens,
    });
    if (tok) parts.push(tok);
    parts.push(formatLatency(usage.latencyMs));
  } else if (fallbackLatencyMs !== undefined) {
    parts.push(formatLatency(fallbackLatencyMs));
  }
  return parts.join(" · ");
}

function ErrorBanner({ error }: { error: ErrorInfo }) {
  return (
    <div className="lab-error" role="alert">
      <strong>{error.title}</strong>
      {error.detail && (
        <details className="lab-error__details">
          <summary>Error details</summary>
          <pre>{error.detail}</pre>
        </details>
      )}
    </div>
  );
}

// Deduplicate initial uncookied POST /api/sessions across React StrictMode double-mounts so two owner cookies cannot race.
let inflightInitialSession: Promise<Awaited<ReturnType<typeof createSession>>> | null = null;

function createSessionOnce(): Promise<Awaited<ReturnType<typeof createSession>>> {
  if (!inflightInitialSession) {
    inflightInitialSession = createSession().finally(() => {
      inflightInitialSession = null;
    });
  }
  return inflightInitialSession;
}

export function GenerativeWorkspace() {
  const lab = useLab();
  const { record } = lab;
  const entraAuth = useEntraAuth();
  const [agentMode, setAgentMode] = useState<string>("Connecting");
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [revision, setRevision] = useState<number>(0);
  const [etag, setEtag] = useState<string | null>(null);
  const [catalogVersion, setCatalogVersion] = useState<string | null>(null);
  const [liveCatalog, setLiveCatalog] = useState<CatalogDocument>(() => buildCatalogDocument());
  const [liveCatalogStatus, setLiveCatalogStatus] = useState<string | null>(null);
  const [title, setTitle] = useState<string>("Interactive session");
  const [domain, setDomain] = useState<string>("general");
  const [canonicalState, setCanonicalState] = useState<Record<string, unknown>>({});
  const [canonicalRevision, setCanonicalRevision] = useState<number>(0);
  const [history, setHistory] = useState<SessionSnapshot["history"]>([]);
  const [spec, setSpec] = useState<Spec>(() => emptySpec());
  const [prompt, setPrompt] = useState<string>("");
  const [initializing, setInitializing] = useState<boolean>(true);
  const [busy, setBusy] = useState<boolean>(false);
  const [streamProgress, setStreamProgress] = useState<TurnProgressEvent | null>(null);
  const [patchProgress, setPatchProgress] = useState<{ applied: number; total: number } | null>(null);
  const [conflictRevision, setConflictRevision] = useState<number | null>(null);

  // Foundations state lifted here so rendered preview and Protocol Inspector State never drift.
  const [foundationLevelIndex, setFoundationLevelIndex] = useState<number>(0);
  const [foundationDiffApplied, setFoundationDiffApplied] = useState<boolean>(false);
  const activeFoundationSpec = useMemo(
    () => buildFoundationSpec(foundationLevelIndex, foundationDiffApplied),
    [foundationLevelIndex, foundationDiffApplied],
  );

  // Lazy fixture state used only when the user opens the Experiments tab.
  const [fixture, setFixture] = useState<ReviewedPlan | null>(null);
  const [fixtureError, setFixtureError] = useState<ErrorInfo | null>(null);
  const [fixtureAttempt, setFixtureAttempt] = useState(0);
  const [experiment, setExperiment] = useState<{ spec: Spec | null; diff: ModelDiff | null }>({ spec: null, diff: null });

  const mainRef = useRef<HTMLElement | null>(null);
  const turnCounter = useRef(0);
  const bootstrapAbortRef = useRef<AbortController | null>(null);
  const sessionBootstrapped = useRef(false);
  const promptRef = useRef(prompt);
  promptRef.current = prompt;
  const sessionRef = useRef({ sessionId, revision, spec });
  sessionRef.current = { sessionId, revision, spec };

  const applySnapshot = useCallback((snapshot: SessionSnapshot) => {
    setSessionId(snapshot.sessionId);
    setRevision(snapshot.revision);
    setCanonicalRevision(snapshot.revision);
    setEtag(snapshot.etag);
    setCatalogVersion(snapshot.catalogVersion);
    setTitle(snapshot.title);
    setDomain(snapshot.domain);
    setCanonicalState(snapshot.state);
    setHistory(snapshot.history);
    setSpec(snapshot.uiSpec);
    setConflictRevision(null);
    persistSessionId(snapshot.sessionId);
  }, []);

  const startFreshSession = useCallback(async (signal?: AbortSignal, deduplicate = false) => {
    const created = deduplicate ? await createSessionOnce() : await createSession(signal);
    if (signal?.aborted) return;
    setSessionId(created.sessionId);
    setRevision(created.revision);
    setCanonicalRevision(created.revision);
    setEtag(created.etag ?? null);
    setCatalogVersion(created.catalogVersion ?? null);
    setTitle("New session");
    setDomain("general");
    setCanonicalState({});
    setHistory([]);
    setSpec(emptySpec());
    setConflictRevision(null);
    if (created.agentMode) setAgentMode(created.agentMode);
    persistSessionId(created.sessionId);
  }, []);

  const reloadActiveSession = useCallback(async (targetId?: string, signal?: AbortSignal) => {
    const id = targetId ?? sessionRef.current.sessionId;
    if (!id) return false;
    const loaded = await loadSession(id, signal);
    if (signal?.aborted) return false;
    if (!loaded) return false;
    applySnapshot(loaded);
    return true;
  }, [applySnapshot]);

  useEffect(() => {
    const abort = new AbortController();
    fetchHealth(abort.signal)
      .then(health => {
        if (abort.signal.aborted) return;
        if (health.agentMode) setAgentMode(health.agentMode);
        if (health.catalogVersion) setCatalogVersion(prev => prev ?? health.catalogVersion ?? null);
      })
      .catch(() => {
        if (!abort.signal.aborted) setAgentMode("Unavailable");
      });
    return () => abort.abort();
  }, []);

  // The session starts when the person opens the Session tab. A page load that never opens it creates no session and sets no owner cookie.
  useEffect(() => {
    if (lab.tier !== "workspace" || sessionBootstrapped.current) return;
    const abort = new AbortController();
    bootstrapAbortRef.current = abort;

    async function bootstrap() {
      setInitializing(true);
      try {
        const savedId = readInitialSessionId();
        if (savedId) {
          try {
            const resumed = await reloadActiveSession(savedId, abort.signal);
            if (resumed || abort.signal.aborted) return;
            // Confirmed 404: saved session no longer exists, create a fresh owned session.
          } catch (error) {
            if (abort.signal.aborted) return;
            // Preserve the saved session ID on transient failures rather than replacing it silently.
            setSessionId(savedId);
            const info = describeError(error, `Could not resume saved session ${savedId}`);
            useLab.setState({ error: { title: `Could not resume saved session ${savedId}: ${info.title}`, detail: info.detail }, notice: null });
            return;
          }
        }
        await startFreshSession(abort.signal, true);
      } catch (error) {
        if (abort.signal.aborted) return;
        const info = describeError(error, "Could not start a new session");
        useLab.setState({ error: info, notice: null });
      } finally {
        if (!abort.signal.aborted) {
          sessionBootstrapped.current = true;
          setInitializing(false);
        }
      }
    }

    void bootstrap();
    return () => {
      abort.abort();
      if (bootstrapAbortRef.current === abort) bootstrapAbortRef.current = null;
    };
  }, [lab.tier, reloadActiveSession, startFreshSession]);

  useEffect(() => {
    if (lab.tier !== "experiments" || fixture !== null) return;
    const abort = new AbortController();
    loadFixture(abort.signal)
      .then(data => {
        if (!abort.signal.aborted) {
          setFixture(data);
          setFixtureError(null);
        }
      })
      .catch((error: unknown) => {
        if (abort.signal.aborted) return;
        const info = describeError(error, "Could not fetch the optional replay fixture");
        setFixtureError(info);
      });
    return () => abort.abort();
  }, [fixture, fixtureAttempt, lab.tier]);

  const onSnapshot = useCallback((next: Spec | null, diff: ModelDiff | null) => {
    setExperiment({ spec: next, diff });
  }, []);

  async function runTurn(turn: { kind: "prompt"; prompt: string } | { kind: "action"; actionId: string; payload?: ActionPayload }) {
    if (busy || initializing) return;
    let activeSessionId = sessionRef.current.sessionId;
    let expectedRevision = sessionRef.current.revision;
    let baseSpec = sessionRef.current.spec;

    setBusy(true);
    setStreamProgress({ stage: "starting", message: "Connecting to SSE turn stream" });
    setPatchProgress(null);
    setConflictRevision(null);
    useLab.setState({ error: null, notice: null });

    try {
      if (!activeSessionId) {
        const created = await createSession();
        activeSessionId = created.sessionId;
        expectedRevision = created.revision;
        baseSpec = emptySpec();
        setSessionId(activeSessionId);
        setRevision(expectedRevision);
        persistSessionId(activeSessionId);
      }

      turnCounter.current += 1;
      const turnId = nextTurnId(turnCounter.current);
      const request = {
        turnId,
        kind: turn.kind,
        prompt: turn.kind === "prompt" ? turn.prompt : undefined,
        actionId: turn.kind === "action" ? turn.actionId : undefined,
        payload: turn.kind === "action" ? (turn.payload ?? {}) : undefined,
        expectedRevision,
      };

      const submittedPrompt = turn.kind === "prompt" ? turn.prompt : null;
      const committed = await streamSessionTurn(
        activeSessionId,
        request,
        baseSpec,
        {
          onProgress: event => {
            setStreamProgress(event);
          },
          onPatch: (progressiveSpec, applied, total) => {
            setPatchProgress({ applied, total });
            setSpec(progressiveSpec);
          },
        },
      );

      applySnapshot(committed.snapshot);
      // Clear only the submitted draft, never a newer unsent edit typed while the turn ran.
      if (submittedPrompt !== null && promptRef.current.trim() === submittedPrompt) {
        setPrompt("");
      }

      const usageText = formatUsageSummary(committed.usage, committed.latencyMs);
      useLab.setState({
        error: null,
        notice: `Committed rev ${committed.snapshot.revision}${usageText ? ` · ${usageText}` : ""}.`,
      });
    } catch (error) {
      if (error instanceof RevisionConflictError) {
        setConflictRevision(error.currentRevision);
        const info = describeError(error, "Revision conflict (HTTP 409)");
        useLab.setState({ error: info, notice: null });
      } else {
        const info = describeError(error, "Turn request failed");
        useLab.setState({ error: info, notice: null });
      }
    } finally {
      setStreamProgress(null);
      setPatchProgress(null);
      setBusy(false);
    }
  }

  async function handleReloadClick() {
    if (busy || initializing || !sessionId) return;
    setBusy(true);
    useLab.setState({ error: null, notice: null });
    try {
      const ok = await reloadActiveSession();
      if (!ok) {
        useLab.setState({
          error: {
            title: "Session not found on the server (HTTP 404)",
            detail: JSON.stringify({ sessionId }, null, 2),
          },
          notice: null,
        });
      }
    } catch (error) {
      const info = describeError(error, "Reload from store failed");
      useLab.setState({ error: info, notice: null });
    } finally {
      setBusy(false);
    }
  }

  async function handleNewSessionClick() {
    if (busy || initializing) return;
    bootstrapAbortRef.current?.abort();
    setBusy(true);
    useLab.setState({ error: null, notice: null });
    try {
      await startFreshSession();
    } catch (error) {
      const info = describeError(error, "Could not create a new session");
      useLab.setState({ error: info, notice: null });
    } finally {
      setBusy(false);
    }
  }

  const foundationBusyRef = useRef(false);

  async function onFoundationAction(actionId: string, payload?: ActionPayload) {
    if (actionId !== "acknowledge" || foundationBusyRef.current) return;
    const wireRequest = { actionId, payload: payload ?? {} };
    foundationBusyRef.current = true;
    try {
      const rawReply = await runAction(wireRequest as ActionRequest);
      const receipt = readReceipt(rawReply);
      if (receipt.actionId !== actionId) throw new Error("Receipt mismatch.");
      useLab.setState({ error: null, notice: "Server accepted the sample action." });
    } catch (error) {
      const info = describeError(error, `Action ${actionId} failed`);
      useLab.setState({ error: info, notice: null });
    } finally {
      foundationBusyRef.current = false;
    }
  }

  const sessionTokensTotal = useMemo(
    () => history.reduce((sum, item) => sum + (item.usage?.totalTokens ?? 0), 0),
    [history],
  );

  const liveStagePill = patchProgress
    ? `Streaming patches ${patchProgress.applied} / ${patchProgress.total}`
    : streamProgress
      ? `${streamProgress.message}${streamProgress.tokensTotal ? ` · ${streamProgress.tokensTotal.toLocaleString()} tok` : ""}`
      : spec.root
        ? `Rendered UI · rev ${revision}`
        : "Awaiting prompt";

  const metadataSynced = canonicalRevision === revision;
  const snapshot = lab.tier === "foundations"
    ? activeFoundationSpec
    : lab.tier === "experiments"
      ? experiment.spec
      : {
          sessionId,
          revision,
          etag,
          catalogVersion,
          title,
          domain,
          canonicalMetadataSynced: metadataSynced,
          canonicalMetadataRevision: canonicalRevision,
          state: metadataSynced ? canonicalState : { stale: true, lastSyncedRevision: canonicalRevision, values: canonicalState },
          uiSpec: spec,
          history,
        };

  const visibleDiff = lab.tier === "experiments" ? experiment.diff : null;
  useHighlightSync(mainRef, `${lab.tier}:${foundationLevelIndex}:${foundationDiffApplied}:${revision}:${spec.root}`);

  const initAuth = useEntraAuth(state => state.init);
  useEffect(() => {
    void initAuth();
  }, [initAuth]);

  const fetchLiveCatalog = useCallback(async () => {
    try {
      const serverCatalog = await fetchCatalog();
      const localJson = JSON.stringify(buildCatalogDocument());
      const serverJson = JSON.stringify(serverCatalog);
      setLiveCatalog(serverCatalog);
      setLiveCatalogStatus(localJson === serverJson ? "matches server" : "synced from server");
    } catch (error) {
      setLiveCatalogStatus("fetch failed");
      useLab.setState({ error: describeError(error, "Could not fetch /api/catalog"), notice: null });
    }
  }, []);

  return (
    <>
      <header className="lab-masthead">
        <div className="lab-shell masthead-inner">
          <div className="wordmark">decgenui-lab</div>
          <div className="masthead-status">
            <span>Agent mode: {agentMode}</span>
            {entraAuth.authMode === "entra" && (
              entraAuth.account ? (
                <>
                  {" · "}
                  <span>{entraAuth.account.username}</span>
                  {" "}
                  <button type="button" className="button button-quiet" disabled={entraAuth.busy} onClick={() => { void entraAuth.signOut(); }}>
                    Sign out
                  </button>
                </>
              ) : (
                <>
                  {" · "}
                  <button type="button" className="button button-quiet" disabled={entraAuth.busy} onClick={() => { void entraAuth.signIn(); }}>
                    Sign in with Microsoft
                  </button>
                </>
              )
            )}
          </div>
        </div>
      </header>
      <main ref={mainRef} className="lab-shell">
        <section className="lab-intro" aria-labelledby="page-title">
          <h1 id="page-title">Generative UI lab</h1>
          <p>Run interactive sessions across any domain with durable per-session state and validated RFC 6902 patches.</p>
        </section>
        <nav className="lab-tiers" aria-label="Lab sections">
          {tiers.map(tier => (
            <button key={tier.id} type="button" aria-current={lab.tier === tier.id ? "page" : undefined}
              className={lab.tier === tier.id ? "tier-active" : ""}
              onClick={() => {
                clearHighlightTarget();
                if (tier.id === "experiments" && lab.tier !== tier.id) setExperiment({ spec: null, diff: null });
                if (lab.tier === "a2ui-builder" && tier.id !== lab.tier) clearBuilderHash();
                lab.setTier(tier.id);
              }}>
              {tier.title}
            </button>
          ))}
        </nav>
        {lab.tier === "a2ui-builder" ? <A2uiBuilderWorkspace /> : (
        <div className="workbench">
          <div className="workspace">
            {lab.tier === "workspace" && (
              <>
                <section className="lab-panel" aria-label="Session controls" data-testid="session-bar">
                  <div className="session-bar">
                    <div className="session-meta">
                      <span className="lab-chip" data-testid="session-id">{sessionId ?? "initializing"}</span>
                      <span className="lab-chip chip-live" data-testid="session-revision">rev {revision}</span>
                      <span className="lab-chip">{domain}</span>
                      {sessionTokensTotal > 0 && (
                        <span className="lab-chip chip-tokens" data-testid="session-tokens">
                          {sessionTokensTotal.toLocaleString()} tok total
                        </span>
                      )}
                    </div>
                    <div className="session-actions">
                      <button type="button" className="button button-secondary" disabled={busy || initializing || !sessionId}
                        onClick={() => { void handleReloadClick(); }}>
                        Reload from store
                      </button>
                      <button type="button" className="button button-quiet" disabled={busy || initializing}
                        onClick={() => { void handleNewSessionClick(); }}>
                        New session
                      </button>
                    </div>
                  </div>
                </section>

                <section className="lab-panel prompt-panel" aria-label="Session prompt">
                  <form onSubmit={event => {
                    event.preventDefault();
                    const text = prompt.trim();
                    if (!text || busy) return;
                    void runTurn({ kind: "prompt", prompt: text });
                  }}>
                    <label htmlFor="generate-prompt">Prompt (any domain)</label>
                    <div className="prompt-input">
                      <input id="generate-prompt" value={prompt} maxLength={4_000}
                        onChange={event => setPrompt(event.target.value)}
                        placeholder="Describe a workspace or follow-up change" />
                      <button type="submit" className="button" disabled={busy || initializing || !prompt.trim()}>
                        {busy ? "Running turn" : "Send prompt"}
                      </button>
                    </div>
                  </form>
                  <div className="starter-prompts" aria-label="Example domains">
                    {starterPrompts.map(item => (
                      <button key={item.label} type="button" className="button button-quiet" disabled={busy}
                        onClick={() => setPrompt(item.prompt)}>
                        {item.label}
                      </button>
                    ))}
                  </div>
                </section>

                {conflictRevision !== null && (
                  <div className="conflict-banner" role="alert" data-testid="conflict-banner">
                    <span>Stale revision rejected (409). Current stored revision is {conflictRevision}.</span>
                    <button type="button" className="button button-secondary" disabled={busy || initializing}
                      onClick={() => { void handleReloadClick(); }}>
                      Load revision {conflictRevision}
                    </button>
                  </div>
                )}

                {lab.error && <ErrorBanner error={lab.error} />}

                <section className="ui-stage" aria-labelledby="canvas-heading" data-testid="generated-canvas">
                  <header className="stage-bar">
                    <div className="stage-bar__left">
                      <span className="stage-dots" aria-hidden="true"><i /><i /><i /></span>
                      <h2 id="canvas-heading" className="stage-title">{title}</h2>
                    </div>
                    <div className="stage-bar__right">
                      <span className={`stage-pill ${busy ? "stage-pill--live" : ""}`} role="status">
                        {liveStagePill}
                      </span>
                    </div>
                  </header>
                  <div className={`stage-canvas ${busy ? "stage-canvas--streaming" : ""}`}>
                    {spec.root
                      ? <SpecCanvas spec={spec} loading={busy}
                          onAction={busy ? undefined : (actionId, payload) => {
                            void runTurn({ kind: "action", actionId, payload });
                          }} />
                      : <p className="stage-empty">{busy
                        ? (streamProgress?.message ?? "Streaming live updates from the Foundry hosted agent...")
                        : "Enter a prompt for any domain or pick a starter above to render a live UI here."}</p>}
                  </div>
                  <footer className="stage-footer" role="status" aria-live="polite">
                    {busy ? (
                      <span className="stage-status stage-status--streaming">
                        <span className="stream-dot" aria-hidden="true" />
                        {patchProgress
                          ? `Applying committed patch ${patchProgress.applied} of ${patchProgress.total}`
                          : streamProgress?.message ?? "Streaming from hosted agent"}
                        {streamProgress?.tokensTotal ? ` · ${streamProgress.tokensTotal.toLocaleString()} tok so far` : ""}
                      </span>
                    ) : lab.notice ? (
                      <span className="stage-status stage-status--ok">{lab.notice}</span>
                    ) : (
                      <span className="stage-status">Generated components run inside this stage; wire messages and token counts appear in the Protocol inspector.</span>
                    )}
                  </footer>
                </section>

                {history.length > 0 && (
                  <section className="lab-panel" aria-label="Committed turn history">
                    <header className="panel-heading">
                      <div>
                        <h2>Session history</h2>
                        <p>Committed revisions stored durably for this session.</p>
                      </div>
                    </header>
                    <ol className="turn-history-list">
                      {history.map(item => (
                        <li key={item.turnId} className="turn-history-item">
                          <div>
                            <code>rev {item.revision} · {item.kind}</code>
                            <p>{item.inputSummary}</p>
                            <p>{item.outputSummary}</p>
                            {item.usage && (
                              <p className="turn-history-usage">{formatUsageSummary(item.usage)}</p>
                            )}
                          </div>
                          <code>{item.turnId}</code>
                        </li>
                      ))}
                    </ol>
                  </section>
                )}
              </>
            )}

            {lab.tier === "foundations" && (
              <>
                {lab.error && <ErrorBanner error={lab.error} />}
                <Foundations
                  levelIndex={foundationLevelIndex}
                  diffApplied={foundationDiffApplied}
                  notice={lab.notice}
                  onSelectLevel={index => {
                    setFoundationLevelIndex(index);
                    setFoundationDiffApplied(false);
                    useLab.setState({ error: null, notice: null });
                  }}
                  onToggleDiff={setFoundationDiffApplied}
                  onRecord={record}
                  onOpenSession={() => lab.setTier("workspace")}
                  onAction={(actionId, payload) => { void onFoundationAction(actionId, payload); }}
                />
              </>
            )}

            {lab.tier === "experiments" && (
              fixture ? (
                <Experiments fixture={fixture} onRecord={record} onSnapshot={onSnapshot} />
              ) : (
                <section className="lab-panel fixture-wait" aria-label="Experiments replay fixture">
                  {fixtureError ? (
                    <>
                      <ErrorBanner error={fixtureError} />
                      <button type="button" className="button button-secondary"
                        onClick={() => { setFixtureError(null); setFixtureAttempt(attempt => attempt + 1); }}>
                        Try loading replay fixture
                      </button>
                    </>
                  ) : <p role="status">Loading optional replay fixture.</p>}
                </section>
              )
            )}
          </div>
          <div className="inspector-shell" data-testid="debug-inspector">
            <DebugPanel
              entries={lab.entries}
              snapshot={snapshot}
              diff={visibleDiff}
              onClear={lab.clear}
              catalog={liveCatalog}
              catalogVersion={catalogVersion}
              liveCatalogStatus={liveCatalogStatus}
              onFetchLiveCatalog={fetchLiveCatalog}
              agentName={lab.tier === "foundations" ? "Foundations" : lab.tier === "experiments" ? "Experiments" : "DecGenUiAgent"}
              modeTag={lab.tier === "foundations" ? `Level ${foundationLevelIndex + 1}/4` : lab.tier === "experiments" ? "Replay · Patch/A2UI" : "RFC 6902 · SSE"}
              revision={lab.tier === "workspace" ? revision : undefined}
              turnCount={lab.tier === "workspace" ? history.length : undefined}
              busy={lab.tier === "workspace" ? busy : false}
              liveActivity={lab.tier === "workspace" && busy ? {
                round: streamProgress?.round,
                stage: streamProgress?.stage ?? "streaming",
                message: patchProgress
                  ? `Applying committed patch ${patchProgress.applied} of ${patchProgress.total}`
                  : streamProgress?.message ?? "Streaming from hosted agent",
                elapsedMs: streamProgress?.elapsedMs,
                extraMetric: streamProgress?.tokensTotal ? `${streamProgress.tokensTotal.toLocaleString()} tok` : undefined,
              } : null}
              lastUsage={lab.tier === "workspace" ? (history[history.length - 1]?.usage ?? null) : null}
              panelLabel="Protocol inspector"
            />
          </div>
        </div>
        )}
        <footer className="lab-footer">Stateful declarative UI workbench backed by a Foundry hosted agent.</footer>
      </main>
    </>
  );
}
