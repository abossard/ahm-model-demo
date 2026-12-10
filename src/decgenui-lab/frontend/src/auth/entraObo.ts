import { InteractionRequiredAuthError, PublicClientApplication } from "@azure/msal-browser";
import type { AccountInfo } from "@azure/msal-browser";
import { create } from "zustand";
import { apiBase } from "../api";

export type AuthMode = "local" | "entra";

export type EntraUserAccount = {
  readonly name: string;
  readonly username: string;
  readonly tenantId: string;
};

type AuthConfigResponse = {
  authMode?: string;
  clientId?: string | null;
  apiScope?: string | null;
  homeDirectory?: string | null;
};

type EntraAuthStore = {
  authMode: AuthMode;
  loaded: boolean;
  busy: boolean;
  account: EntraUserAccount | null;
  error: string | null;
  init(): Promise<void>;
  signIn(claims?: string): Promise<boolean>;
  signOut(): Promise<void>;
};

let msalClient: PublicClientApplication | null = null;
let configuredScope: string | null = null;
let configuredClientId: string | null = null;
let initPromise: Promise<void> | null = null;

function toUserAccount(info: AccountInfo | null): EntraUserAccount | null {
  if (!info) return null;
  return {
    name: info.name ?? info.username,
    username: info.username,
    tenantId: info.tenantId,
  };
}

function defaultConsentScope(clientId: string): string {
  return `${clientId}/.default`;
}

export const useEntraAuth = create<EntraAuthStore>()((set, get) => ({
  authMode: "local",
  loaded: false,
  busy: false,
  account: null,
  error: null,

  init() {
    if (get().loaded) return Promise.resolve();
    initPromise ??= (async () => {
      try {
        const response = await fetch(`${apiBase}/api/auth/config`, { credentials: "include" });
        if (!response.ok) {
          set({ authMode: "local", loaded: true });
          return;
        }
        const config = (await response.json()) as AuthConfigResponse;
        if (config.authMode !== "entra" || !config.clientId || !config.apiScope) {
          set({ authMode: "local", loaded: true });
          return;
        }

        configuredClientId = config.clientId;
        configuredScope = config.apiScope;
        const origin = window.location.origin;
        msalClient = new PublicClientApplication({
          auth: {
            clientId: config.clientId,
            authority: "https://login.microsoftonline.com/common",
            redirectUri: `${origin}/`,
            postLogoutRedirectUri: `${origin}/`,
          },
          cache: { cacheLocation: "sessionStorage" },
        });
        await msalClient.initialize();
        const redirectResult = await msalClient.handleRedirectPromise();
        const active = redirectResult?.account ?? msalClient.getActiveAccount() ?? msalClient.getAllAccounts()[0] ?? null;
        if (active) msalClient.setActiveAccount(active);
        set({
          authMode: "entra",
          account: toUserAccount(active),
          loaded: true,
          error: null,
        });
      } catch (error) {
        set({
          authMode: "local",
          loaded: true,
          error: error instanceof Error ? error.message : String(error),
        });
      }
    })().finally(() => {
      initPromise = null;
    });
    return initPromise;
  },

  async signIn(claims?: string) {
    if (!msalClient || !configuredScope || !configuredClientId) return false;
    set({ busy: true, error: null });
    try {
      const scopes = claims ? [configuredScope] : [defaultConsentScope(configuredClientId)];
      const result = await msalClient.loginPopup({
        scopes,
        ...(claims ? { claims } : {}),
      });
      if (result.account) msalClient.setActiveAccount(result.account);
      set({ account: toUserAccount(result.account ?? msalClient.getActiveAccount()), busy: false, error: null });
      return true;
    } catch (error) {
      set({
        busy: false,
        error: error instanceof Error ? error.message : "Microsoft sign-in failed.",
      });
      return false;
    }
  },

  async signOut() {
    if (!msalClient) return;
    set({ busy: true, error: null });
    try {
      const active = msalClient.getActiveAccount();
      await msalClient.logoutPopup(active ? { account: active } : undefined);
      set({ account: null, busy: false });
    } catch (error) {
      set({
        busy: false,
        error: error instanceof Error ? error.message : "Sign-out failed.",
      });
    }
  },
}));

/** Returns Authorization header for Entra OBO mode, or an empty object in local DefaultAzureCredential mode. */
export async function getEntraAuthHeaders(): Promise<Record<string, string>> {
  const state = useEntraAuth.getState();
  if (!state.loaded) await state.init();
  if (useEntraAuth.getState().authMode !== "entra" || !msalClient || !configuredScope) {
    return {};
  }
  const active = msalClient.getActiveAccount() ?? msalClient.getAllAccounts()[0] ?? null;
  if (!active) return {};

  try {
    const result = await msalClient.acquireTokenSilent({
      account: active,
      scopes: [configuredScope],
      authority: `https://login.microsoftonline.com/${active.tenantId}`,
    });
    return result.accessToken ? { Authorization: `Bearer ${result.accessToken}` } : {};
  } catch (error) {
    if (error instanceof InteractionRequiredAuthError) {
      return {};
    }
    return {};
  }
}
