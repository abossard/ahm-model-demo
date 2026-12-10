import { create } from "zustand";
import { describeError, RevisionConflictError } from "../api";
import type { ErrorInfo } from "../api";
import {
  buildActionMessage,
  buildChatMessage,
  buildErrorFromDiagnostics,
  chatTextProblem,
} from "./actions";
import { CHAT_ACTION_NAME } from "./contracts";
import {
  createBuilderSession,
  fetchAzureResourceGroups,
  fetchBuilderCatalog,
  fetchBuilderWorkloads,
  loadBuilderSession,
  streamBuilderTurn,
} from "./api";
import type {
  ActionEnvelope,
  AgentMessageEnvelope,
  AzureResource,
  AzureResourceGroup,
  BuilderCatalogDocument,
  BuilderProgress,
  BuilderSessionSnapshot,
  BuilderState,
  BuilderTurnUsage,
  ChatEntry,
  CompiledPreview,
  CreateSessionRequest,
  DefaultAzureScope,
  JsonObject,
  JsonValue,
  RendererTurnMessage,
  StarterWorkload,
  TurnResponse,
} from "./contracts";
import { applyAgentMessages, serverRootsOf, setLocalDataValue, surfaceFromCommitted } from "./surfaceEngine";
import type { Surface, SurfaceDiagnostic } from "./surfaceEngine";

/** One UI state for the A2UI model builder: session, surface, stream, selection and chat draft. The turn runner is the only writer of a committed revision. */

export type BuilderSource =
  | { readonly kind: "workload"; readonly workloadId: string }
  | { readonly kind: "azure"; readonly subscriptionId: string; readonly resourceGroup: string; readonly location?: string };

export type ChatItemKind = "user" | "agent" | "action";
export type ChatItem = ChatEntry & {
  readonly pending?: boolean;
  readonly kind?: ChatItemKind;
  readonly usage?: BuilderTurnUsage;
  readonly a2uiOps?: number;
};

export const SESSION_STORAGE_KEY = "decgenui.a2uiBuilderSessionId";
const HASH_PREFIX = "#a2ui-builder";
const HASH_ID = /^#a2ui-builder=([A-Za-z0-9_-]{8,64})$/;

/** The first turn of a new session. It names the button of the revision-0 surface. */
const ANALYZE = {
  name: "analyze_workload",
  sourceComponentId: "hero-go",
  userMessage: "Analyze this workload and propose a health model.",
} as const;

// ---- pure calculations ----

export function requestOf(source: BuilderSource): CreateSessionRequest {
  return source.kind === "workload"
    ? { workloadId: source.workloadId }
    : {
      customScope: {
        subscriptionId: source.subscriptionId,
        resourceGroup: source.resourceGroup,
        ...(source.location ? { location: source.location } : {}),
      },
    };
}

/** The toolbar value of an Azure resource group. A starter workload uses its own id. */
export const AZURE_CHOICE = "azure";

export type ToolbarScope = {
  readonly choice: string;
  readonly azure?: { readonly subscriptionId?: string; readonly resourceGroup: string };
};

const ARM_SUBSCRIPTION = /^\/subscriptions\/([^/]+)\//i;

/**
 * The toolbar selection that matches a restored session. A starter workload that owns the resource group wins.
 * Any other group came from live Azure, and the ARM id of a resource names its subscription.
 */
export function toolbarScopeOf(
  state: Pick<BuilderState, "resourceGroup" | "availableResources">,
  workloads: readonly Pick<StarterWorkload, "id" | "resourceGroup">[],
): ToolbarScope {
  const group = state.resourceGroup.toLowerCase();
  const starter = workloads.find(workload => workload.resourceGroup.toLowerCase() === group);
  if (starter) return { choice: starter.id };
  const subscriptionId = state.availableResources.map(resource => ARM_SUBSCRIPTION.exec(resource.id)?.[1]).find(Boolean);
  return { choice: AZURE_CHOICE, azure: { resourceGroup: state.resourceGroup, ...(subscriptionId ? { subscriptionId } : {}) } };
}

type SnapshotState = Pick<
  BuilderStore,
  "sessionId" | "revision" | "etag" | "state" | "compiledPreview" | "chatHistory" | "surface" | "surfaceDiagnostics" | "conflictRevision"
>;

function hydratedChatHistory(
  snapshot: BuilderSessionSnapshot,
  previous: readonly ChatItem[],
): ChatItem[] {
  const previousById = new Map(previous.map(entry => [entry.id, entry]));
  const kindByTurn = new Map<string, ChatItemKind>();
  const a2uiOpsByTurn = new Map<string, number>();

  for (const record of snapshot.transcript) {
    if (record.direction === "agent_to_renderer") {
      a2uiOpsByTurn.set(record.turnId, (a2uiOpsByTurn.get(record.turnId) ?? 0) + 1);
      continue;
    }
    if ("action" in record.message) {
      kindByTurn.set(
        record.turnId,
        record.message.action.name === CHAT_ACTION_NAME ? "user" : "action",
      );
    }
  }

  return snapshot.chatHistory.map(entry => {
    const previousEntry = previousById.get(entry.id);
    const kind = previousEntry?.kind
      ?? (entry.role === "assistant" ? "agent" : kindByTurn.get(entry.turnId) ?? "user");
    const a2uiOps = entry.role === "assistant"
      ? previousEntry?.a2uiOps ?? a2uiOpsByTurn.get(entry.turnId)
      : undefined;
    return {
      ...previousEntry,
      ...entry,
      pending: false,
      kind,
      ...(a2uiOps !== undefined ? { a2uiOps } : {}),
    };
  });
}

/** The store fields that a committed snapshot sets. A surface that the engine cannot read leaves surface null and lists the problems. */
export function stateFromSnapshot(
  snapshot: BuilderSessionSnapshot,
  previousChatHistory: readonly ChatItem[] = [],
): SnapshotState {
  const hydrated = surfaceFromCommitted(snapshot.surface);
  return {
    sessionId: snapshot.sessionId,
    revision: snapshot.revision,
    etag: snapshot.etag,
    state: snapshot.state,
    compiledPreview: snapshot.compiledPreview,
    chatHistory: hydratedChatHistory(snapshot, previousChatHistory),
    surface: hydrated.ok ? hydrated.surface : null,
    surfaceDiagnostics: hydrated.ok ? [] : [...hydrated.diagnostics],
    conflictRevision: null,
  };
}

export function readHashSessionId(hash: string): string | null {
  return HASH_ID.exec(hash)?.[1] ?? null;
}

export const isBuilderHash = (hash: string): boolean => hash === HASH_PREFIX || hash.startsWith(`${HASH_PREFIX}=`);

/** The context a chat message carries: where the person is and what is typed in the draft. */
export function chatContextOf(surface: Surface, selectedEntityId: string | null): JsonObject {
  const { stage, draft } = surface.dataModel;
  return {
    ...(typeof stage === "string" ? { stage } : {}),
    ...(selectedEntityId ? { selectedEntityId } : {}),
    ...(draft !== undefined ? { draft } : {}),
  };
}

// ---- browser shell: persistence ----

function readStoredSessionId(): string | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage.getItem(SESSION_STORAGE_KEY);
  } catch {
    return null;
  }
}

function storeSessionId(sessionId: string | null): void {
  if (typeof window === "undefined") return;
  try {
    if (sessionId) window.localStorage.setItem(SESSION_STORAGE_KEY, sessionId);
    else window.localStorage.removeItem(SESSION_STORAGE_KEY);
  } catch {
    // Storage access can fail in restricted browser contexts.
  }
}

/** Forget a session that the server does not know. A stored id that belongs to another session stays. */
function forgetSessionId(sessionId: string): void {
  if (readStoredSessionId() === sessionId) storeSessionId(null);
}

/** Show the active session in the address bar, so a reload or a shared link opens it again. */
export function writeBuilderHash(sessionId: string | null): void {
  if (typeof window === "undefined") return;
  const next = sessionId ? `${HASH_PREFIX}=${encodeURIComponent(sessionId)}` : HASH_PREFIX;
  if (window.location.hash !== next) window.history.replaceState(null, "", next);
}

export function clearBuilderHash(): void {
  if (typeof window === "undefined" || !isBuilderHash(window.location.hash)) return;
  window.history.replaceState(null, "", `${window.location.pathname}${window.location.search}`);
}

// A reload keeps the address, and the legacy session tab may rewrite the hash after it loads. Read the session id once, at start.
const initialHashSessionId = typeof window === "undefined" ? null : readHashSessionId(window.location.hash);

// ---- store ----

export type BuilderStore = {
  workloads: StarterWorkload[];
  starterResources: AzureResource[];
  defaultAzureScope: DefaultAzureScope | null;
  azureResourceGroups: AzureResourceGroup[];
  azureResourceGroupsLoaded: boolean;
  azureResourceGroupsLoading: boolean;
  azureResourceGroupsError: string | null;
  azureAllowAnyScope: boolean;
  catalogSummary: string | null;
  catalog: BuilderCatalogDocument | null;
  booted: boolean;

  sessionId: string | null;
  revision: number;
  etag: string | null;
  catalogVersion: string | null;
  state: BuilderState | null;
  compiledPreview: CompiledPreview | null;
  surface: Surface | null;
  surfaceDiagnostics: SurfaceDiagnostic[];
  chatHistory: ChatItem[];

  busy: boolean;
  streamProgress: BuilderProgress | null;
  streamProgressFrames: number;
  liveMessages: AgentMessageEnvelope[];
  lastUsage: BuilderTurnUsage | null;
  selectedEntityId: string | null;
  conflictRevision: number | null;
  error: ErrorInfo | null;
  lastFailedTurn: { readonly message: RendererTurnMessage; readonly options: TurnOptions } | null;
  chatDraft: string;

  boot(): Promise<void>;
  loadAzureResourceGroups(force?: boolean): Promise<void>;
  startSession(source: BuilderSource): Promise<void>;
  reload(): Promise<void>;
  dispatchAction(message: ActionEnvelope): Promise<void>;
  sendChat(text: string): Promise<void>;
  retryLastTurn(): Promise<void>;
  reportSurfaceError(): Promise<void>;
  editLocal(path: string, value: JsonValue, scopePrefix?: string): void;
  selectEntity(id: string | null): void;
  setChatDraft(text: string): void;
  clearError(): void;
};

const emptySession = {
  sessionId: null,
  revision: 0,
  etag: null,
  state: null,
  compiledPreview: null,
  surface: null,
  surfaceDiagnostics: [],
  chatHistory: [],
  streamProgress: null,
  streamProgressFrames: 0,
  liveMessages: [],
  lastUsage: null,
  selectedEntityId: null,
  conflictRevision: null,
  lastFailedTurn: null,
} satisfies Partial<BuilderStore>;

let turnCounter = 0;

function nextTurnId(): string {
  turnCounter += 1;
  const random = typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID().replaceAll("-", "").slice(0, 10)
    : Date.now().toString(36);
  return `trn_${turnCounter}_${random}`;
}

const localEntry = (
  role: ChatEntry["role"],
  text: string,
  turnId: string,
  revision: number,
  kind: ChatItemKind,
): ChatItem => ({
  id: `local-${role}-${turnId}`,
  role,
  text,
  turnId,
  revision,
  timestampUtc: new Date().toISOString(),
  pending: true,
  kind,
});

type TurnOptions = {
  /** The text that appears in the chat as the person's message. */
  echo?: string;
  /** The text to put back in the composer when the turn does not commit. */
  restoreDraft?: string;
  /** A turn that the shell sends by itself to report a surface error. It never chains. */
  automatic?: boolean;
};

let bootPromise: Promise<void> | null = null;
let groupsPromise: Promise<void> | null = null;
let automaticReports = 0;

export const useBuilder = create<BuilderStore>()((set, get) => {
  const failWith = (error: unknown, fallback: string) => set({ error: describeError(error, fallback) });

  /** The committed snapshot is the truth. A surface that this renderer cannot read keeps the last good one and lists the problems. */
  function applyCommitted(
    committed: TurnResponse,
    before: Surface | null,
    previousChatHistory: readonly ChatItem[],
    turnKind: ChatItemKind,
  ): SurfaceDiagnostic[] {
    const next = stateFromSnapshot(committed.snapshot, previousChatHistory);
    const chatHistory = next.chatHistory.map(entry => {
      if (entry.turnId !== committed.turnId) return entry;
      if (entry.role === "user") return { ...entry, kind: turnKind };
      return {
        ...entry,
        kind: "agent" as const,
        a2uiOps: committed.messages.length,
        ...(committed.usage ? { usage: committed.usage } : {}),
      };
    });
    set({
      ...next,
      chatHistory,
      surface: next.surface ?? before,
      lastUsage: committed.usage ?? null,
    });
    return next.surfaceDiagnostics;
  }

  async function runTurn(message: RendererTurnMessage, options: TurnOptions = {}): Promise<void> {
    const before = get();
    if (!before.sessionId || before.busy) return;
    const { sessionId, surface: baseSurface, chatHistory } = before;
    const turnId = nextTurnId();
    if (!options.automatic) automaticReports = 0;
    const turnKind: ChatItemKind =
      "action" in message && message.action.name === CHAT_ACTION_NAME ? "user" : "action";

    set({
      busy: true,
      error: null,
      lastFailedTurn: null,
      conflictRevision: null,
      liveMessages: [],
      streamProgressFrames: 0,
      streamProgress: { stage: "starting", message: "Connecting to the builder agent" },
      chatHistory: options.echo
        ? [...chatHistory, localEntry("user", options.echo, turnId, before.revision, turnKind)]
        : chatHistory,
    });

    let diagnostics: SurfaceDiagnostic[] = [];
    try {
      const committed = await streamBuilderTurn(sessionId, { turnId, expectedRevision: before.revision, message }, {
        onProgress: streamProgress => set(state => ({
          streamProgress,
          streamProgressFrames: state.streamProgressFrames + 1,
        })),
        onMessage: data => {
          const liveMessages = [...get().liveMessages, data.message];
          // A half-built tree is not shown: the surface changes only when the messages so far make a valid whole.
          const live = baseSurface ? applyAgentMessages(baseSurface, liveMessages, serverRootsOf(baseSurface.dataModel)) : null;
          set(live?.ok && live.surface ? { liveMessages, surface: live.surface } : { liveMessages });
        },
        onAssistantReply: text => set(state => ({
          chatHistory: [
            ...state.chatHistory,
            localEntry("assistant", text, turnId, state.revision + 1, "agent"),
          ],
        })),
      });
      diagnostics = applyCommitted(committed, baseSurface, chatHistory, turnKind);
    } catch (error) {
      set({ surface: baseSurface, chatHistory, ...(options.restoreDraft ? { chatDraft: options.restoreDraft } : {}) });
      if (error instanceof RevisionConflictError) {
        set({ conflictRevision: error.currentRevision ?? before.revision + 1, error: null, lastFailedTurn: null });
      } else {
        set({ lastFailedTurn: options.automatic ? null : { message, options } });
        failWith(error, "The builder turn failed");
      }
    } finally {
      set({
        busy: false,
        streamProgress: null,
        streamProgressFrames: 0,
        liveMessages: [],
      });
    }

    // Tell the agent once when this renderer cannot read the surface it committed. A second report would only loop.
    const { surface } = get();
    if (diagnostics.length > 0 && surface && !options.automatic && automaticReports === 0) {
      automaticReports += 1;
      await runTurn(buildErrorFromDiagnostics(surface.surfaceId, diagnostics), { automatic: true });
    }
  }

  return {
    workloads: [],
    starterResources: [],
    defaultAzureScope: null,
    azureResourceGroups: [],
    azureResourceGroupsLoaded: false,
    azureResourceGroupsLoading: false,
    azureResourceGroupsError: null,
    azureAllowAnyScope: false,
    catalogSummary: null,
    catalog: null,
    booted: false,
    ...emptySession,
    catalogVersion: null,
    busy: false,
    error: null,
    chatDraft: "",

    loadAzureResourceGroups(force = false) {
      if (!force && get().azureResourceGroupsLoaded) return Promise.resolve();
      groupsPromise ??= (async () => {
        set({ azureResourceGroupsLoading: true, azureResourceGroupsError: null });
        try {
          const list = await fetchAzureResourceGroups();
          set(state => ({
            azureResourceGroups: list.resourceGroups,
            azureAllowAnyScope: list.allowAnyScope,
            defaultAzureScope: list.defaultScope ?? state.defaultAzureScope,
            azureResourceGroupsLoaded: true,
            azureResourceGroupsLoading: false,
            azureResourceGroupsError: null,
          }));
        } catch (error) {
          const info = describeError(error, "Could not list Azure resource groups");
          set({
            azureResourceGroupsLoading: false,
            azureResourceGroupsError: info.title,
          });
        }
      })().finally(() => { groupsPromise = null; });
      return groupsPromise;
    },

    boot() {
      if (get().booted) return Promise.resolve();
      bootPromise ??= (async () => {
        try {
          const [catalog, workloads] = await Promise.all([fetchBuilderCatalog(), fetchBuilderWorkloads()]);
          set({
            workloads: workloads.workloads,
            starterResources: workloads.resources,
            defaultAzureScope: workloads.defaultAzureScope ?? null,
            catalog,
            catalogVersion: catalog.protocolVersion,
            catalogSummary: `${catalog.title} · ${Object.keys(catalog.components).length} components · ${Object.keys(catalog.functions).length} functions`,
          });
          const savedId = initialHashSessionId ?? readStoredSessionId();
          if (savedId && !get().sessionId) {
            try {
              const snapshot = await loadBuilderSession(savedId);
              if (snapshot) {
                set(stateFromSnapshot(snapshot, get().chatHistory));
                // A session that opened from the address is the active one, so a reload without the address finds it again.
                storeSessionId(snapshot.sessionId);
              } else {
                forgetSessionId(savedId);
              }
            } catch (error) {
              // Keep the saved id on a transient failure. The person can reload.
              set({ sessionId: savedId });
              failWith(error, `Could not resume session ${savedId}`);
            }
          }
          // Booted means the saved session is resolved too. The address keeps its session id until then.
          set({ booted: true });
        } catch (error) {
          failWith(error, "Could not load the builder");
        }
      })().finally(() => { bootPromise = null; });
      return bootPromise;
    },

    async startSession(source) {
      if (get().busy) return;
      set({ busy: true, error: null, chatDraft: "" });
      try {
        const created = await createBuilderSession(requestOf(source));
        storeSessionId(created.sessionId);
        set({ ...emptySession, ...stateFromSnapshot(created.snapshot), busy: false });
      } catch (error) {
        set({ busy: false });
        failWith(error, "Could not start the session");
        return;
      }
      const { surface } = get();
      if (!surface) return;
      await runTurn(
        buildActionMessage({ surfaceId: surface.surfaceId, sourceComponentId: ANALYZE.sourceComponentId, name: ANALYZE.name, userMessage: ANALYZE.userMessage }),
        { echo: ANALYZE.userMessage },
      );
    },

    async reload() {
      const { sessionId, busy } = get();
      if (!sessionId || busy) return;
      set({ busy: true, error: null });
      try {
        const snapshot = await loadBuilderSession(sessionId);
        if (snapshot) {
          set(stateFromSnapshot(snapshot, get().chatHistory));
        } else {
          forgetSessionId(sessionId);
          set({ ...emptySession });
          set({ error: { title: "Session not found", detail: `The server has no session ${sessionId} for this browser.` } });
        }
      } catch (error) {
        failWith(error, "Could not reload the session");
      } finally {
        set({ busy: false });
      }
    },

    dispatchAction(message) {
      const userMessage = "action" in message ? message.action.userMessage : undefined;
      return runTurn(message, { echo: userMessage });
    },

    async sendChat(text) {
      const { surface, selectedEntityId, busy } = get();
      if (!surface || busy) return;
      const problem = chatTextProblem(text);
      if (problem) {
        set({ error: { title: problem, detail: "" } });
        return;
      }
      set({ chatDraft: "" });
      await runTurn(
        buildChatMessage({ surfaceId: surface.surfaceId, userMessage: text, context: chatContextOf(surface, selectedEntityId) }),
        { echo: text.trim(), restoreDraft: text },
      );
    },

    async retryLastTurn() {
      const { lastFailedTurn, busy } = get();
      if (!lastFailedTurn || busy) return;
      await runTurn(lastFailedTurn.message, lastFailedTurn.options);
    },

    async reportSurfaceError() {
      const { surfaceDiagnostics, state } = get();
      const surfaceId = get().surface?.surfaceId ?? state?.surface.surfaceId;
      if (surfaceDiagnostics.length === 0 || !surfaceId) return;
      await runTurn(buildErrorFromDiagnostics(surfaceId, surfaceDiagnostics), { automatic: true });
    },

    editLocal(path, value, scopePrefix) {
      const { surface } = get();
      if (!surface) return;
      const result = setLocalDataValue(surface, path, value, scopePrefix);
      if (result.ok) set({ surface: result.surface });
      else set({ error: { title: "The input was not accepted", detail: result.diagnostics.map(item => `${item.path}: ${item.message}`).join("\n") } });
    },

    selectEntity: selectedEntityId => set({ selectedEntityId }),
    setChatDraft: chatDraft => set({ chatDraft }),
    clearError: () => set({ error: null, lastFailedTurn: null }),
  };
});
