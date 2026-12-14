import { useEffect, useMemo, useRef, useState } from "react";
import { useShallow } from "zustand/react/shallow";
import { describeError } from "../api";
import type { ErrorInfo } from "../api";
import { useEntraAuth } from "../auth/entraObo";
import type { CatalogDocument } from "../catalog";
import { DebugPanel } from "../debug/DebugPanel";
import type { DebugTab } from "../debug/DebugPanel";
import { JsonBlock } from "../debug/JsonBlock";
import { useLab } from "../store";
import "./a2uiBuilder.css";
import { fetchAzureResources } from "./api";
import { A2uiDiagnostics, A2uiSurfaceBody, A2uiSurfaceProvider, A2uiSurfaceStrip } from "./A2uiSurface";
import { BuilderChatPane } from "./BuilderChatRail";
import { IntentSummary, PlanDocuments } from "./HealthCustomComponents";
import { catalogViewOf } from "./catalogView";
import { planningDataSchema } from "./contracts";
import type { AzureResource } from "./contracts";
import { AZURE_CHOICE, toolbarScopeOf, useBuilder, writeBuilderHash } from "./store";
import type { BuilderSource } from "./store";

/**
 * The fourth tab. A milestone strip on top, the agent-authored workplace in the middle and a chat rail that never unmounts.
 * The layout follows the Portal health model builder. The look follows the lab's dark tokens.
 */

const NO_CATALOG: CatalogDocument = { components: {} };

function ErrorBanner({
  error,
  onDismiss,
  onRetry,
  busy,
}: {
  error: ErrorInfo;
  onDismiss(): void;
  onRetry?: (() => void) | null;
  busy?: boolean;
}) {
  return (
    <div className="lab-error" role="alert">
      <strong>{error.title}</strong>
      {error.detail && (
        <details className="lab-error__details">
          <summary>Error details</summary>
          <pre>{error.detail}</pre>
        </details>
      )}
      {onRetry && (
        <button type="button" className="button button-secondary" disabled={busy} onClick={onRetry}>
          Retry last action
        </button>
      )}
      <button type="button" className="button button-quiet" onClick={onDismiss}>Dismiss</button>
    </div>
  );
}

function StartPanel({ booted, hasSession }: { booted: boolean; hasSession: boolean }) {
  return (
    <section className="a2b-card a2b-start" aria-label="Start a session">
      <h2>Build an Azure health model with the agent</h2>
      <p className="a2b-muted">
        {!booted
          ? "Loading the catalog and the starter workloads."
          : hasSession
            ? "The session surface has no root component yet."
            : "Pick a starter workload or an Azure resource group, then press Start. Existing health models in the resource group are excluded automatically."}
      </p>
    </section>
  );
}

const groupKeyOf = (subscriptionId: string, resourceGroup: string) =>
  `${subscriptionId.trim().toLowerCase()}::${resourceGroup.trim().toLowerCase()}`;

export function A2uiBuilderWorkspace() {
  // Exclude chatDraft so typing in BuilderChatPane does not re-render the workplace, graph, or debug panel.
  const builder = useBuilder(useShallow(state => ({
    boot: state.boot,
    booted: state.booted,
    sessionId: state.sessionId,
    revision: state.revision,
    etag: state.etag,
    catalog: state.catalog,
    catalogVersion: state.catalogVersion,
    catalogSummary: state.catalogSummary,
    workloads: state.workloads,
    starterResources: state.starterResources,
    defaultAzureScope: state.defaultAzureScope,
    azureResourceGroups: state.azureResourceGroups,
    azureResourceGroupsLoaded: state.azureResourceGroupsLoaded,
    azureResourceGroupsLoading: state.azureResourceGroupsLoading,
    azureResourceGroupsError: state.azureResourceGroupsError,
    azureAllowAnyScope: state.azureAllowAnyScope,
    loadAzureResourceGroups: state.loadAzureResourceGroups,
    state: state.state,
    compiledPreview: state.compiledPreview,
    surface: state.surface,
    surfaceDiagnostics: state.surfaceDiagnostics,
    chatHistory: state.chatHistory,
    busy: state.busy,
    streamProgress: state.streamProgress,
    streamProgressFrames: state.streamProgressFrames,
    liveMessageCount: state.liveMessages.length,
    lastUsage: state.lastUsage,
    selectedEntityId: state.selectedEntityId,
    conflictRevision: state.conflictRevision,
    error: state.error,
    lastFailedTurn: state.lastFailedTurn,
    startSession: state.startSession,
    reload: state.reload,
    dispatchAction: state.dispatchAction,
    retryLastTurn: state.retryLastTurn,
    reportSurfaceError: state.reportSurfaceError,
    editLocal: state.editLocal,
    selectEntity: state.selectEntity,
    clearError: state.clearError,
  })));
  const entries = useLab(state => state.entries);
  const clearEntries = useLab(state => state.clear);
  const {
    boot,
    booted,
    sessionId,
    workloads,
    starterResources,
    defaultAzureScope,
    azureResourceGroups,
    azureResourceGroupsLoaded,
    azureResourceGroupsLoading,
    azureResourceGroupsError,
    azureAllowAnyScope,
    loadAzureResourceGroups,
  } = builder;

  const [choice, setChoice] = useState<string | null>(null);
  const [azure, setAzure] = useState<{ subscriptionId?: string; resourceGroup?: string; location?: string }>({});
  const [manualAzure, setManualAzure] = useState(false);
  const [showScenario, setShowScenario] = useState(false);
  const [azurePreview, setAzurePreview] = useState<{ key: string; loading: boolean; error: string | null; resources: AzureResource[] | null }>({
    key: "",
    loading: false,
    error: null,
    resources: null,
  });
  const loadedPreviewKeyRef = useRef<string | null>(null);
  const [railTab, setRailTab] = useState<DebugTab>("chat");
  const entraAuthMode = useEntraAuth(state => state.authMode);
  const entraAccount = useEntraAuth(state => state.account);
  const entraBusy = useEntraAuth(state => state.busy);
  const signInEntra = useEntraAuth(state => state.signIn);
  const turnCount = useMemo(() => new Set(builder.chatHistory.map(entry => entry.turnId)).size, [builder.chatHistory]);
  const chatTab = useMemo(
    () => ({ label: "Chat", count: builder.chatHistory.length, content: <BuilderChatPane /> }),
    [builder.chatHistory.length],
  );

  useEffect(() => { void boot(); }, [boot]);
  // The address keeps the id of a session to resume until boot has read it. The tab bar clears it when the person leaves the tab.
  useEffect(() => {
    if (booted) writeBuilderHash(sessionId);
  }, [booted, sessionId]);

  const restoredScope = useMemo(
    () => (choice === null && booted && builder.state ? toolbarScopeOf(builder.state, workloads) : null),
    [choice, booted, builder.state, workloads],
  );
  const selected = choice ?? restoredScope?.choice ?? workloads[0]?.id ?? AZURE_CHOICE;
  const needsEntraSignIn = selected === AZURE_CHOICE && entraAuthMode === "entra" && !entraAccount;
  useEffect(() => {
    if (booted && selected === AZURE_CHOICE && !needsEntraSignIn && !azureResourceGroupsLoaded && !azureResourceGroupsLoading && !azureResourceGroupsError) {
      void loadAzureResourceGroups();
    }
  }, [booted, selected, needsEntraSignIn, azureResourceGroupsLoaded, azureResourceGroupsLoading, azureResourceGroupsError, loadAzureResourceGroups]);

  const defaultMatchedGroup = useMemo(() => {
    if (azureResourceGroups.length === 0) return null;
    if (defaultAzureScope) {
      const key = groupKeyOf(defaultAzureScope.subscriptionId, defaultAzureScope.resourceGroup);
      const match = azureResourceGroups.find(group => groupKeyOf(group.subscriptionId, group.resourceGroup) === key);
      if (match) return match;
    }
    return azureResourceGroups[0];
  }, [azureResourceGroups, defaultAzureScope]);

  const subscriptionId = azure.subscriptionId ?? restoredScope?.azure?.subscriptionId ?? defaultMatchedGroup?.subscriptionId ?? defaultAzureScope?.subscriptionId ?? "";
  const resourceGroup = azure.resourceGroup ?? restoredScope?.azure?.resourceGroup ?? defaultMatchedGroup?.resourceGroup ?? defaultAzureScope?.resourceGroup ?? "";
  const selectedGroupKey = subscriptionId.trim() && resourceGroup.trim() ? groupKeyOf(subscriptionId, resourceGroup) : "";
  const matchedGroup = useMemo(
    () => (selectedGroupKey ? azureResourceGroups.find(group => groupKeyOf(group.subscriptionId, group.resourceGroup) === selectedGroupKey) ?? null : null),
    [azureResourceGroups, selectedGroupKey],
  );
  const location = azure.location ?? (matchedGroup?.location || undefined);

  const groupedBySubscription = useMemo(() => {
    const map = new Map<string, { id: string; label: string; groups: typeof azureResourceGroups }>();
    for (const group of azureResourceGroups) {
      const subKey = group.subscriptionId.toLowerCase();
      let bucket = map.get(subKey);
      if (!bucket) {
        bucket = {
          id: group.subscriptionId,
          label: group.subscriptionName ? `${group.subscriptionName} (${group.subscriptionId.slice(0, 8)}…)` : group.subscriptionId,
          groups: [],
        };
        map.set(subKey, bucket);
      }
      bucket.groups.push(group);
    }
    return [...map.values()];
  }, [azureResourceGroups]);

  const showGroupDropdown = !manualAzure && (azureResourceGroupsLoading || azureResourceGroups.length > 0);
  const source: BuilderSource | null = selected === AZURE_CHOICE
    ? subscriptionId.trim() && resourceGroup.trim()
      ? { kind: "azure", subscriptionId: subscriptionId.trim(), resourceGroup: resourceGroup.trim(), ...(location ? { location } : {}) }
      : null
    : { kind: "workload", workloadId: selected };

  const selectedWorkload = useMemo(
    () => (selected === AZURE_CHOICE ? null : workloads.find(item => item.id === selected) ?? null),
    [selected, workloads],
  );
  const selectedWorkloadResources = useMemo(() => {
    if (!selectedWorkload) return [];
    const wanted = new Set(selectedWorkload.resourceIds.map(id => id.toLowerCase()));
    return starterResources.filter(resource => wanted.has(resource.id.toLowerCase()));
  }, [selectedWorkload, starterResources]);

  useEffect(() => {
    if (!showScenario || selected !== AZURE_CHOICE || needsEntraSignIn) return;
    const sub = subscriptionId.trim();
    const rg = resourceGroup.trim();
    if (!sub || !rg) return;
    const key = groupKeyOf(sub, rg);
    if (loadedPreviewKeyRef.current === key) return;
    const abort = new AbortController();
    setAzurePreview({ key, loading: true, error: null, resources: null });
    fetchAzureResources(sub, rg, abort.signal)
      .then(result => {
        if (!abort.signal.aborted) {
          loadedPreviewKeyRef.current = key;
          setAzurePreview({ key, loading: false, error: null, resources: result.resources });
        }
      })
      .catch(error => {
        if (!abort.signal.aborted) {
          setAzurePreview({ key, loading: false, error: describeError(error, "Could not load Azure resources").title, resources: null });
        }
      });
    return () => abort.abort();
  }, [showScenario, selected, needsEntraSignIn, subscriptionId, resourceGroup]);

  const scenarioPayload = useMemo(() => {
    if (!showScenario) return null;
    if (selectedWorkload) {
      return {
        title: `Scenario JSON · ${selectedWorkload.resourceGroup}`,
        meta: `${selectedWorkload.location} · ${selectedWorkloadResources.length} resources · ${selectedWorkloadResources.reduce((sum, item) => sum + item.metrics.length, 0)} metrics (scenario title excluded from AI)`,
        json: JSON.stringify({
          resourceGroup: selectedWorkload.resourceGroup,
          location: selectedWorkload.location,
          resources: selectedWorkloadResources,
        }, null, 2),
      };
    }
    const sub = subscriptionId.trim();
    const rg = resourceGroup.trim();
    const key = sub && rg ? groupKeyOf(sub, rg) : "";
    const live = azurePreview.key === key ? azurePreview.resources : null;
    return {
      title: rg ? `Azure resource group · ${rg}` : "Azure resource group",
      meta: live
        ? `${live.length} usable resources (health models excluded)`
        : azurePreview.loading
          ? "Loading Azure resources…"
          : azurePreview.error ?? "Select a subscription and resource group",
      json: live ? JSON.stringify({ subscriptionId: sub, resourceGroup: rg, resources: live }, null, 2) : null,
    };
  }, [showScenario, selectedWorkload, selectedWorkloadResources, subscriptionId, resourceGroup, azurePreview]);

  const traceSnapshot = useMemo(() => ({
    sessionId: builder.sessionId,
    revision: builder.revision,
    etag: builder.etag,
    catalogVersion: builder.catalogVersion,
    stage: builder.surface?.dataModel.stage ?? null,
    surface: builder.surface && {
      surfaceId: builder.surface.surfaceId,
      catalogId: builder.surface.catalogId,
      components: [...builder.surface.components.values()],
      dataModel: builder.surface.dataModel,
    },
    state: builder.state,
  }), [builder.sessionId, builder.revision, builder.etag, builder.catalogVersion, builder.surface, builder.state]);

  const catalogView = useMemo(() => (builder.catalog ? catalogViewOf(builder.catalog) : NO_CATALOG), [builder.catalog]);

  const surfaceData = builder.surface?.dataModel;
  const surfacePlanning = useMemo(() => planningDataSchema.safeParse(surfaceData).data, [surfaceData]);
  const planningSources = [surfacePlanning, builder.state];
  const hypotheses = planningSources.find(source => source?.intentHypotheses?.length)?.intentHypotheses;
  const questions = planningSources.find(source => source?.questionList?.length)?.questionList;
  const documents = surfacePlanning?.planDocuments ?? builder.compiledPreview?.planDocuments;
  const plan = documents?.planMarkdown;
  const spec = documents?.modelSpecMarkdown;

  const busy = builder.busy;

  return (
    <section className="a2b-root" aria-label="A2UI model builder" data-testid="a2ui-builder">
      <header className="a2b-toolbar">
        <div className="a2b-toolbar-group a2b-toolbar-scope">
          <label className="a2b-label" htmlFor="a2b-source">Workload</label>
          <select id="a2b-source" className="a2b-select" value={selected} disabled={busy} onChange={event => setChoice(event.target.value)}>
            {workloads.map(workload => <option key={workload.id} value={workload.id}>{workload.name}</option>)}
            <option value={AZURE_CHOICE}>
              {defaultAzureScope ? `Azure resource group · ${defaultAzureScope.resourceGroup}` : "Azure resource group"}
            </option>
          </select>
          {selected === AZURE_CHOICE && (
            needsEntraSignIn ? (
              <button
                type="button"
                className="button button-secondary"
                disabled={busy || entraBusy}
                onClick={() => {
                  void signInEntra().then(signedIn => {
                    if (signedIn) void loadAzureResourceGroups(true);
                  });
                }}
              >
                {entraBusy ? "Signing in…" : "Sign in with Microsoft"}
              </button>
            ) : showGroupDropdown ? (
              <>
                <select
                  className="a2b-select a2b-select--rg"
                  aria-label="Azure resource group"
                  value={selectedGroupKey}
                  disabled={busy || azureResourceGroupsLoading}
                  onChange={event => {
                    const match = azureResourceGroups.find(group => groupKeyOf(group.subscriptionId, group.resourceGroup) === event.target.value);
                    if (match) {
                      setAzure({
                        subscriptionId: match.subscriptionId,
                        resourceGroup: match.resourceGroup,
                        ...(match.location ? { location: match.location } : {}),
                      });
                    }
                  }}
                >
                  {azureResourceGroupsLoading && azureResourceGroups.length === 0 && (
                    <option value="">Loading resource groups…</option>
                  )}
                  {selectedGroupKey && !matchedGroup && (
                    <option value={selectedGroupKey}>{resourceGroup}</option>
                  )}
                  {groupedBySubscription.length > 1
                    ? groupedBySubscription.map(bucket => (
                      <optgroup key={bucket.id} label={bucket.label}>
                        {bucket.groups.map(group => {
                          const key = groupKeyOf(group.subscriptionId, group.resourceGroup);
                          return (
                            <option key={key} value={key}>
                              {group.location ? `${group.resourceGroup} (${group.location})` : group.resourceGroup}
                            </option>
                          );
                        })}
                      </optgroup>
                    ))
                    : azureResourceGroups.map(group => {
                      const key = groupKeyOf(group.subscriptionId, group.resourceGroup);
                      return (
                        <option key={key} value={key}>
                          {group.location ? `${group.resourceGroup} (${group.location})` : group.resourceGroup}
                        </option>
                      );
                    })}
                </select>
                <button
                  type="button"
                  className="button button-quiet"
                  disabled={busy || azureResourceGroupsLoading}
                  onClick={() => { void loadAzureResourceGroups(true); }}
                >
                  Refresh
                </button>
                {azureAllowAnyScope && (
                  <button
                    type="button"
                    className="button button-quiet"
                    disabled={busy}
                    onClick={() => setManualAzure(true)}
                  >
                    Manual
                  </button>
                )}
              </>
            ) : (
              <>
                <input
                  className="a2b-input a2b-input--inline a2b-input--guid"
                  aria-label="Subscription ID"
                  placeholder="Subscription ID"
                  value={subscriptionId}
                  disabled={busy}
                  onChange={event => setAzure(current => ({ ...current, subscriptionId: event.target.value, location: undefined }))}
                />
                <input
                  className="a2b-input a2b-input--inline"
                  aria-label="Resource group"
                  placeholder="Resource group"
                  value={resourceGroup}
                  disabled={busy}
                  onChange={event => setAzure(current => ({ ...current, resourceGroup: event.target.value, location: undefined }))}
                />
                {azureResourceGroups.length > 0 && (
                  <button
                    type="button"
                    className="button button-quiet"
                    disabled={busy}
                    onClick={() => setManualAzure(false)}
                  >
                    List
                  </button>
                )}
                {azureResourceGroupsError && (
                  <>
                    <span className="a2b-rg-error" role="status">{azureResourceGroupsError}</span>
                    <button
                      type="button"
                      className="button button-quiet"
                      disabled={busy || azureResourceGroupsLoading}
                      onClick={() => { void loadAzureResourceGroups(true); }}
                    >
                      Retry
                    </button>
                  </>
                )}
              </>
            )
          )}
          <button type="button" className="button" disabled={busy || needsEntraSignIn || !source} onClick={() => { if (source) void builder.startSession(source); }}>
            {sessionId ? "Reset" : "Start"}
          </button>
          <button
            type="button"
            className="button button-quiet"
            aria-pressed={showScenario}
            data-testid="a2ui-scenario-toggle"
            disabled={!source}
            onClick={() => setShowScenario(open => !open)}
          >
            {showScenario ? "Hide scenario" : "Scenario JSON"}
          </button>
        </div>
        <div className="a2b-toolbar-group a2b-toolbar-status">
          {sessionId && <span className="lab-chip" data-testid="a2ui-session-id" title={sessionId}>{sessionId.length > 16 ? `${sessionId.slice(0, 12)}…` : sessionId}</span>}
          <span className="lab-chip chip-live" data-testid="a2ui-revision">rev {builder.revision}</span>
          <span className="lab-chip" data-testid="a2ui-sync" role="status">{busy ? "streaming" : "synced"}</span>
          {builder.catalogVersion && <span className="lab-chip" title={builder.catalogSummary ?? undefined}>A2UI {builder.catalogVersion}</span>}
          <button
            type="button"
            className="button button-quiet"
            aria-pressed={railTab !== "chat"}
            onClick={() => setRailTab(current => (current === "chat" ? "trace" : "chat"))}
          >
            Inspect A2UI
          </button>
        </div>
      </header>

      {showScenario && scenarioPayload && (
        <section className="a2b-scenario-viewer" aria-label="Scenario JSON viewer" data-testid="a2ui-scenario-viewer">
          <header className="a2b-scenario-head">
            <div>
              <strong>{scenarioPayload.title}</strong>
              <span className="a2b-scenario-meta">{scenarioPayload.meta}</span>
            </div>
            <button type="button" className="button button-quiet" onClick={() => setShowScenario(false)}>
              Close
            </button>
          </header>
          {scenarioPayload.json
            ? <JsonBlock value={scenarioPayload.json} label="Selected scenario JSON" className="a2b-scenario-json" />
            : <p className="a2b-muted" role="status">{scenarioPayload.meta}</p>}
        </section>
      )}

      {builder.conflictRevision !== null && (
        <div className="a2b-banner a2b-banner--warn" role="alert" data-testid="a2ui-conflict-banner">
          <span>Session updated elsewhere (rev {builder.conflictRevision}). Reload latest to continue.</span>
          <button type="button" className="button button-secondary" disabled={busy} onClick={() => { void builder.reload(); }}>Reload latest</button>
        </div>
      )}
      {builder.error && (
        <ErrorBanner
          error={builder.error}
          onDismiss={builder.clearError}
          onRetry={builder.lastFailedTurn ? () => { void builder.retryLastTurn(); } : null}
          busy={busy}
        />
      )}
      {!builder.booted && !builder.error && <p className="a2b-muted" role="status">Loading the builder.</p>}
      {!builder.booted && builder.error && <button type="button" className="button button-secondary" onClick={() => { void boot(); }}>Try again</button>}

      <A2uiSurfaceProvider
        surface={builder.surface}
        busy={busy}
        selectedEntityId={builder.selectedEntityId}
        hoistMilestoneStrip
        onAction={builder.dispatchAction}
        onEdit={builder.editLocal}
        onSelectEntity={builder.selectEntity}
      >
        <A2uiSurfaceStrip />
        <div className="a2b-workbench">
          <section className={`a2b-workplace${busy ? " is-busy" : ""}`} aria-label="Workplace" aria-busy={busy}>
            {busy && (
              <div className="a2b-working" role="status">
                <span className="a2b-dot" aria-hidden="true" />
                <span>{builder.streamProgress?.message ?? "Working"}</span>
              </div>
            )}
            <A2uiDiagnostics diagnostics={builder.surfaceDiagnostics} onReport={() => { void builder.reportSurfaceError(); }} disabled={busy} />
            <IntentSummary
              hypotheses={hypotheses}
              questions={questions}
              stage={builder.surface?.dataModel.stage ?? builder.state?.stage}
              surfaceId={builder.surface?.surfaceId}
              revisionKey={`${sessionId ?? ""}:${builder.revision}`}
              busy={busy}
              onUpdate={builder.dispatchAction}
            />
            <A2uiSurfaceBody fallback={<StartPanel booted={builder.booted} hasSession={Boolean(sessionId)} />} />
            {plan || spec ? <PlanDocuments key={sessionId} plan={plan} spec={spec} /> : null}
          </section>
          <DebugPanel
            entries={entries}
            snapshot={traceSnapshot}
            diff={builder.compiledPreview?.diff ?? null}
            onClear={clearEntries}
            catalog={catalogView}
            catalogVersion={builder.catalogVersion}
            liveCatalogStatus={builder.catalog?.catalogId}
            agentName="A2UIBuilderAgent"
            modeTag={`A2UI ${builder.catalogVersion ?? "1.0"} · RO`}
            revision={builder.revision}
            turnCount={turnCount}
            busy={busy}
            liveActivity={busy ? {
              round: builder.streamProgress?.round,
              stage: builder.streamProgress?.stage ?? "starting",
              message: builder.streamProgress?.message ?? "Connecting to the builder agent",
              elapsedMs: builder.streamProgress?.elapsedMs,
              frameCount: builder.streamProgressFrames + builder.liveMessageCount,
              extraMetric: `A2UI ${builder.liveMessageCount}`,
            } : null}
            lastUsage={builder.lastUsage}
            usageTestId="a2ui-last-usage"
            panelLabel="Builder agent"
            testId="a2ui-trace"
            activeTab={railTab}
            onTabChange={setRailTab}
            chatTab={chatTab}
          />
        </div>
      </A2uiSurfaceProvider>
    </section>
  );
}
