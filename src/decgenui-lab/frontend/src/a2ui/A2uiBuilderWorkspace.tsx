import { useEffect, useMemo, useRef, useState } from "react";
import type { ErrorInfo } from "../api";
import type { CatalogDocument } from "../catalog";
import { DebugPanel } from "../debug/DebugPanel";
import { useLab } from "../store";
import "./a2uiBuilder.css";
import { A2uiDiagnostics, A2uiSurfaceBody, A2uiSurfaceProvider, A2uiSurfaceStrip } from "./A2uiSurface";
import { BuilderChatRail } from "./BuilderChatRail";
import { catalogViewOf } from "./catalogView";
import { AZURE_CHOICE, toolbarScopeOf, useBuilder, writeBuilderHash } from "./store";
import type { BuilderSource } from "./store";

/**
 * The fourth tab. A milestone strip on top, the agent-authored workplace in the middle and a chat rail that never unmounts.
 * The layout follows the Portal health model builder. The look follows the lab's dark tokens.
 */

const NO_CATALOG: CatalogDocument = { components: {} };

function ErrorBanner({ error, onDismiss }: { error: ErrorInfo; onDismiss(): void }) {
  return (
    <div className="lab-error" role="alert">
      <strong>{error.title}</strong>
      {error.detail && (
        <details className="lab-error__details">
          <summary>Error details</summary>
          <pre>{error.detail}</pre>
        </details>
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
  const builder = useBuilder();
  const entries = useLab(state => state.entries);
  const clearEntries = useLab(state => state.clear);
  const {
    boot,
    booted,
    sessionId,
    workloads,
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
  const [inspect, setInspect] = useState(false);

  useEffect(() => { void boot(); }, [boot]);
  // The toolbar is local state. A session that boot or a tab switch restores must show its own scope, once.
  const toolbarSynced = useRef(false);
  useEffect(() => {
    if (!booted || toolbarSynced.current) return;
    toolbarSynced.current = true;
    if (!builder.state) return;
    const scope = toolbarScopeOf(builder.state, workloads);
    setChoice(scope.choice);
    if (scope.azure) setAzure(scope.azure);
  }, [booted, builder.state, workloads]);
  // The address keeps the id of a session to resume until boot has read it. The tab bar clears it when the person leaves the tab.
  useEffect(() => {
    if (booted) writeBuilderHash(sessionId);
  }, [booted, sessionId]);

  const selected = choice ?? workloads[0]?.id ?? AZURE_CHOICE;
  useEffect(() => {
    if (booted && selected === AZURE_CHOICE && !azureResourceGroupsLoaded && !azureResourceGroupsLoading && !azureResourceGroupsError) {
      void loadAzureResourceGroups();
    }
  }, [booted, selected, azureResourceGroupsLoaded, azureResourceGroupsLoading, azureResourceGroupsError, loadAzureResourceGroups]);

  const defaultMatchedGroup = useMemo(() => {
    if (azureResourceGroups.length === 0) return null;
    if (defaultAzureScope) {
      const key = groupKeyOf(defaultAzureScope.subscriptionId, defaultAzureScope.resourceGroup);
      const match = azureResourceGroups.find(group => groupKeyOf(group.subscriptionId, group.resourceGroup) === key);
      if (match) return match;
    }
    return azureResourceGroups[0];
  }, [azureResourceGroups, defaultAzureScope]);

  const subscriptionId = azure.subscriptionId ?? defaultMatchedGroup?.subscriptionId ?? defaultAzureScope?.subscriptionId ?? "";
  const resourceGroup = azure.resourceGroup ?? defaultMatchedGroup?.resourceGroup ?? defaultAzureScope?.resourceGroup ?? "";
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
            showGroupDropdown ? (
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
          <button type="button" className="button" disabled={busy || !source} onClick={() => { if (source) void builder.startSession(source); }}>
            {sessionId ? "Reset" : "Start"}
          </button>
        </div>
        <div className="a2b-toolbar-group a2b-toolbar-status">
          {sessionId && <span className="lab-chip" data-testid="a2ui-session-id" title={sessionId}>{sessionId.length > 16 ? `${sessionId.slice(0, 12)}…` : sessionId}</span>}
          <span className="lab-chip chip-live" data-testid="a2ui-revision">rev {builder.revision}</span>
          <span className="lab-chip" data-testid="a2ui-sync" role="status">{busy ? "streaming" : "synced"}</span>
          {builder.catalogVersion && <span className="lab-chip" title={builder.catalogSummary ?? undefined}>A2UI {builder.catalogVersion}</span>}
          <button type="button" className="button button-quiet" aria-pressed={inspect} onClick={() => setInspect(open => !open)}>
            Inspect A2UI
          </button>
        </div>
      </header>

      {builder.conflictRevision !== null && (
        <div className="a2b-banner a2b-banner--warn" role="alert" data-testid="a2ui-conflict-banner">
          <span>Session updated elsewhere (rev {builder.conflictRevision}). Reload latest to continue.</span>
          <button type="button" className="button button-secondary" disabled={busy} onClick={() => { void builder.reload(); }}>Reload latest</button>
        </div>
      )}
      {builder.error && <ErrorBanner error={builder.error} onDismiss={builder.clearError} />}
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
            <A2uiSurfaceBody fallback={<StartPanel booted={builder.booted} hasSession={Boolean(sessionId)} />} />
          </section>
          <BuilderChatRail
            entries={builder.chatHistory}
            revision={builder.revision}
            protocolVersion={builder.catalogVersion}
            busy={busy}
            progress={builder.streamProgress}
            progressFrames={builder.streamProgressFrames}
            a2uiMessageCount={builder.liveMessages.length}
            usage={builder.lastUsage}
            draft={builder.chatDraft}
            canSend={Boolean(builder.surface)}
            onDraftChange={builder.setChatDraft}
            onSend={text => { void builder.sendChat(text); }}
          />
        </div>
      </A2uiSurfaceProvider>

      {inspect && (
        <aside className="a2b-trace" aria-label="Protocol trace" data-testid="a2ui-trace">
          <DebugPanel
            entries={entries}
            snapshot={traceSnapshot}
            diff={builder.compiledPreview?.diff ?? null}
            onClear={clearEntries}
            catalog={catalogView}
            catalogVersion={builder.catalogVersion}
            liveCatalogStatus={builder.catalog?.catalogId}
          />
        </aside>
      )}
    </section>
  );
}
