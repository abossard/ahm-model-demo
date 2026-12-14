import { workspaceLink } from "../auth/workspaceLink";
import { useEffect, useRef, useState } from "react";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { AppBridge, PostMessageTransport, RESOURCE_MIME_TYPE } from "@modelcontextprotocol/ext-apps/app-bridge";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { authorized } from "../store/api";
import { searchFromSelection } from "../model/selection";
import { actions, useStore } from "../store/store";
import { applyTheme, persistTheme, watchSystemTheme } from "../model/theme";
import { FluentProvider, webDarkTheme, webLightTheme } from "@fluentui/react-components";
import { UserMenu } from "./UserMenu";
import "./builderHost.css";

function messageOf(result: CallToolResult): string {
  return result.content.find(item => item.type === "text")?.text ?? "The builder is unavailable.";
}

export default function BuilderHost() {
  const frame = useRef<HTMLIFrameElement>(null);
  const activeBridge = useRef<AppBridge | null>(null);
  const [error, setError] = useState("");
  const [ready, setReady] = useState(false);
  const [retry, setRetry] = useState(0);
  const theme = useStore(s => s.theme);
  const themeExplicit = useStore(s => s.themeExplicit);
  const currentTheme = useRef(theme);
  currentTheme.current = theme;
  useEffect(() => {
    applyTheme(theme, document, themeExplicit);
    persistTheme(theme, themeExplicit, window);
  }, [theme, themeExplicit]);
  useEffect(() => themeExplicit ? undefined : watchSystemTheme(window, actions.setTheme), [themeExplicit]);
  useEffect(() => {
    if (!ready || !activeBridge.current) return;
    Promise.resolve(activeBridge.current.sendHostContextChange({ theme })).catch(error =>
      setError(error instanceof Error ? error.message : "The builder theme could not be updated."));
  }, [ready, theme]);
  useEffect(() => {
    const iframe = frame.current;
    const child = iframe?.contentWindow;
    if (!iframe || !child) return;
    let closed = false;
    const client = new Client({ name: "Health Pulse", version: "1" }, {
      capabilities: { extensions: { "io.modelcontextprotocol/ui": { mimeTypes: [RESOURCE_MIME_TYPE] } } },
    });
    const bridge = new AppBridge(null, { name: "Health Pulse", version: "1" }, { serverTools: {}, downloadFile: {} }, { hostContext: {theme: currentTheme.current} });
    activeBridge.current = bridge;
    const params = new URLSearchParams(location.search);
    const parseVersion = (value: unknown): "v1" | "v2" | "v3" =>
      value === "v3" ? "v3" : value === "v2" ? "v2" : "v1";
    let activeVersion: "v1" | "v2" | "v3" = parseVersion(params.get("version"));
    const timer = window.setTimeout(() => fail("The builder took too long to open. Try again."), 30000);
    function fail(message: string) {
      if (!closed) setError(message);
    }
    async function connect() {
      await client.connect(new StreamableHTTPClientTransport(new URL("/api/builder/mcp", location.origin), {
        fetch: (url, init) => authorized(String(url), init),
      }));
      const list = await client.listTools();
      const entry = list.tools.find(t => t.name === "builder_open");
      const uri = (entry?._meta?.ui as {resourceUri?: string} | undefined)?.resourceUri;
      if (!uri || !client.getServerCapabilities()?.extensions?.["io.modelcontextprotocol/ui"])
        throw new Error("The server does not offer the health model builder.");
      const sessionId = params.get("session");
      const requestedVersion = params.get("version");
      const [resource, initial] = await Promise.all([
        client.readResource({ uri }),
        client.callTool({ name: "builder_open", arguments: {
          ...(sessionId ? { sessionId } : {}),
          ...(requestedVersion === "v1" || requestedVersion === "v2" || requestedVersion === "v3"
            ? { version: requestedVersion } : {}),
        } }) as Promise<CallToolResult>,
      ]);
      if (initial.isError) throw new Error(messageOf(initial));
      if (initial.structuredContent?.version) activeVersion = parseVersion(initial.structuredContent.version);
      const requestedComposition = params.get("composition");
      if (
        requestedComposition &&
        /^r4-[1-6]$/.test(requestedComposition) &&
        initial.structuredContent &&
        typeof initial.structuredContent === "object"
      ) {
        const sc = initial.structuredContent as Record<string, unknown>;
        sc.initialComposition = requestedComposition;
        if (sc.v3 && typeof sc.v3 === "object") {
          sc.v3 = { ...(sc.v3 as Record<string, unknown>), composition: requestedComposition };
        }
      }
      const content = resource.contents.find(r => r.uri === uri && r.mimeType === RESOURCE_MIME_TYPE);
      if (!content || !("text" in content)) throw new Error("The builder View could not be read.");
      const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(content.text)));
      const digest = Array.from(hash, byte => byte.toString(16).padStart(2, "0")).join("");
      bridge.oninitialized = () => {
        void bridge.sendToolResult(initial).then(() => {
          if (!closed) { clearTimeout(timer); setReady(true); }
        }).catch(e => fail(String(e)));
      };
      bridge.ondownloadfile = async ({contents}) => {
        const file = contents[0];
        if (contents.length !== 1 || file?.type !== "resource" || !("text" in file.resource) ||
            !/^file:\/\/\/(plan|modelspec)\.md$|^file:\/\/\/request_for_answers\.json$/.test(file.resource.uri)) return {isError: true};
        const mimeType = file.resource.mimeType ?? "application/octet-stream";
        const href = URL.createObjectURL(new Blob([file.resource.text], {type: mimeType + ";charset=utf-8"}));
        const a = document.createElement("a");
        a.href = href; a.download = file.resource.uri.split("/").pop()!; a.click();
        window.setTimeout(() => URL.revokeObjectURL(href), 1000);
        return {};
      };
      bridge.oncalltool = async params => {
        if (!list.tools.some(t => t.name === params.name && (t._meta?.ui as {resourceUri?: string})?.resourceUri === uri))
          throw new Error("Unknown builder action.");
        const result = await client.callTool(params, undefined, {timeout: 600000}) as CallToolResult;
        const state = result.structuredContent;
        if (!closed && !result.isError && state) {
          if (params.name === "builder_switch_version" &&
              (state.version === "v1" || state.version === "v2" || state.version === "v3")) {
            activeVersion = state.version;
            const url = new URL(location.href);
            url.searchParams.set("version", activeVersion);
            if (typeof state.sessionId === "string") url.searchParams.set("session", state.sessionId);
            else url.searchParams.delete("session");
            if (activeVersion !== "v3") url.searchParams.delete("composition");
            history.replaceState(null, "", url);
          } else if (typeof state.sessionId === "string" && parseVersion(state.version) === activeVersion) {
            const url = new URL(location.href);
            url.searchParams.set("session", state.sessionId);
            const v3 = state.v3 as { composition?: unknown } | undefined;
            if (activeVersion === "v3" && typeof v3?.composition === "string") {
              url.searchParams.set("composition", v3.composition);
            }
            history.replaceState(null, "", url);
          }
          if (params.name === "builder_open_model") {
            const target = state.target as {name:string; resourceGroup:string; subscriptionId:string};
            const search = new URLSearchParams(searchFromSelection(target));
            if (state.tour === "created") search.set("tour", "created");
            window.location.assign(workspaceLink("/?" + search));
          }
          if (params.name === "builder_open_question_graph" && typeof state.sessionId === "string") {
            const search = new URLSearchParams({ session: state.sessionId });
            window.location.assign(workspaceLink("/question-graph?" + search));
          }
        }
        return result;
      };
      if (closed) return;
      await bridge.connect(new PostMessageTransport(child!, child!));
      if (!closed) iframe!.src = "/builder/view/" + digest;
    }
    connect().catch(e => fail(e instanceof Error ? e.message : "The builder could not be opened."));
    return () => {
      closed = true; clearTimeout(timer);
      if (activeBridge.current === bridge) activeBridge.current = null;
      void bridge.close().catch(() => {});
      void client.close().catch(() => {});
    };
  }, [retry]);
  return <main className="hp-builder-host">
    <FluentProvider theme={theme === "dark" ? webDarkTheme : webLightTheme}>
      <nav className="hp-builder-nav" aria-label="Workspace"><a href={workspaceLink("/")}>‹ Health models</a><UserMenu /></nav>
    </FluentProvider>
    {error ? <div role="alert">{error} <button onClick={() => {setError(""); setReady(false); setRetry(n=>n+1);}}>Try again</button></div> :
      !ready && <p role="status">Opening health model builder…</p>}
    <iframe ref={frame} title="Health model builder" sandbox="allow-scripts allow-forms" referrerPolicy="no-referrer" hidden={!ready || Boolean(error)} />
  </main>;
}
