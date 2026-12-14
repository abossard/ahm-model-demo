import { isValidElement, memo, useEffect, useId, useRef, useState } from "react";
import type { ReactNode } from "react";
import Markdown from "react-markdown";
import type { Components } from "react-markdown";
import remarkGfm from "remark-gfm";

type MermaidApi = (typeof import("mermaid"))["default"];

let mermaidPromise: Promise<MermaidApi> | null = null;

function loadMermaid(): Promise<MermaidApi> {
  mermaidPromise ??= import("mermaid").then(mod => {
    const api = mod.default;
    api.initialize({
      startOnLoad: false,
      securityLevel: "strict",
      theme: "dark",
      flowchart: {
        useMaxWidth: true,
        htmlLabels: true,
        curve: "basis",
      },
      themeVariables: {
        darkMode: true,
        background: "#0b0d0e",
        primaryColor: "#142820",
        primaryTextColor: "#e6eeec",
        primaryBorderColor: "#2f5e4d",
        lineColor: "#8ca5ad",
        secondaryColor: "#172554",
        tertiaryColor: "#1f2937",
        fontFamily: "system-ui, -apple-system, sans-serif",
      },
    });
    return api;
  });
  return mermaidPromise;
}

function safeHref(href: string | undefined): string | null {
  if (!href) return null;
  try {
    const url = new URL(href);
    return url.protocol === "http:" || url.protocol === "https:" ? url.toString() : null;
  } catch {
    return null;
  }
}

function textOf(node: ReactNode): string {
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(textOf).join("");
  if (isValidElement<{ children?: ReactNode }>(node)) return textOf(node.props.children);
  return "";
}

/** Strips any script elements or inline event attributes defensively before inserting Mermaid's SVG into the DOM. */
function mountSafeSvg(container: HTMLElement, svgMarkup: string): boolean {
  // Parse as HTML5 so Mermaid's <foreignObject> HTML labels (such as <br>) parse cleanly while keeping full DOM sanitization.
  const parsed = new DOMParser().parseFromString(svgMarkup, "text/html");
  const svg = parsed.body.querySelector("svg");
  if (!svg) return false;
  for (const dangerous of svg.querySelectorAll("script, iframe, object, embed")) {
    dangerous.remove();
  }
  for (const element of [svg, ...svg.querySelectorAll("*")]) {
    for (const attr of [...element.attributes]) {
      const name = attr.name.toLowerCase();
      if (name.startsWith("on") || ((name === "href" || name === "xlink:href") && /^\s*javascript:/i.test(attr.value))) {
        element.removeAttribute(attr.name);
      }
    }
  }
  container.replaceChildren(document.importNode(svg, true));
  return true;
}

const MermaidDiagram = memo(function MermaidDiagram({ code }: { readonly code: string }) {
  const rawId = useId();
  const containerRef = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<{ readonly status: "loading" | "ready" | "error"; readonly message?: string }>({
    status: "loading",
  });

  useEffect(() => {
    let cancelled = false;
    const renderId = `mmd_${rawId.replace(/[^a-zA-Z0-9_-]/g, "")}_${Date.now().toString(36)}`;
    setState({ status: "loading" });

    void loadMermaid()
      .then(api => api.render(renderId, code))
      .then(({ svg }) => {
        if (cancelled) return;
        const container = containerRef.current;
        if (!container || !mountSafeSvg(container, svg)) {
          setState({ status: "error", message: "Mermaid produced invalid SVG output." });
          return;
        }
        setState({ status: "ready" });
      })
      .catch(error => {
        if (cancelled) return;
        const message = error instanceof Error ? error.message : String(error);
        setState({ status: "error", message });
      });

    return () => {
      cancelled = true;
    };
  }, [code, rawId]);

  return (
    <figure className="a2b-mermaid" data-testid="a2ui-mermaid-diagram" data-mermaid-status={state.status}>
      <div
        ref={containerRef}
        className="a2b-mermaid-canvas"
        role="img"
        aria-label="Mermaid diagram"
        hidden={state.status !== "ready"}
      />
      {state.status === "loading" && (
        <p className="a2b-muted a2b-mermaid-note" role="status">Rendering Mermaid diagram…</p>
      )}
      {state.status === "error" && (
        <>
          <p className="a2b-mermaid-error" role="status">Could not render Mermaid diagram: {state.message}</p>
          <pre className="a2b-md-code"><code>{code}</code></pre>
        </>
      )}
    </figure>
  );
});

const REMARK_PLUGINS = [remarkGfm];

const MARKDOWN_COMPONENTS: Components = {
  pre({ children }) {
    if (isValidElement<{ className?: string; children?: ReactNode }>(children)) {
      const className = children.props.className ?? "";
      if (/\blanguage-mermaid\b/i.test(className)) {
        const code = textOf(children.props.children).trim();
        if (code.length > 0) return <MermaidDiagram code={code} />;
      }
    }
    return <pre className="a2b-md-code">{children}</pre>;
  },
  table({ children }) {
    return (
      <div className="a2b-md-table-wrap">
        <table className="a2b-md-table">{children}</table>
      </div>
    );
  },
  a({ href, children }) {
    const safe = safeHref(href);
    if (!safe) return <span>{children}</span>;
    return <a href={safe} target="_blank" rel="noopener noreferrer">{children}</a>;
  },
};

export default function MarkdownDocument({ markdown }: { readonly markdown: string }) {
  return (
    <div className="a2b-md">
      <Markdown remarkPlugins={REMARK_PLUGINS} components={MARKDOWN_COMPONENTS}>
        {markdown}
      </Markdown>
    </div>
  );
}
