import { createContext, useContext, useMemo } from "react";
import type { ReactNode } from "react";
import type { ControlPress } from "./actions";
import { basicRenderers } from "./BasicCatalogRenderer";
import type { A2uiComponent, ActionEnvelope, ComponentName, JsonValue } from "./contracts";
import { healthRenderers } from "./HealthCustomComponents";
import { SurfaceRuntimeContext, useRuntime } from "./renderContext";
import type { NodeRenderer, SurfaceRuntime } from "./renderContext";
import { resolveDynamicValue, toBoolean } from "./surfaceEngine";
import type { Surface, SurfaceDiagnostic } from "./surfaceEngine";

/**
 * Mounts an A2UI v1.0 surface from its "root" component. Each component renders through the Basic Catalog or the health catalog.
 * The surface never renders markup from the agent: every value is a React text node or an attribute.
 */

const MAX_DEPTH = 40;

// A component tree is checked for cycles when it is applied. The depth limit guards the render anyway.
const DepthContext = createContext(0);
// The id of the milestone strip that the workspace shows above the workplace.
const HoistContext = createContext<string | null>(null);

const renderers = { ...basicRenderers, ...healthRenderers } as unknown as Readonly<Record<ComponentName, NodeRenderer<ComponentName>>>;

/** The first milestone strip of the surface. The workspace pins it above the workplace and the chat rail. */
export function findMilestoneStripId(surface: Surface): string | null {
  for (const [id, component] of surface.components) if (component.component === "HealthMilestoneStrip") return id;
  return null;
}

function NodeView({ id, scope, skipHoist = false }: { id: string; scope?: string; skipHoist?: boolean }) {
  const runtime = useRuntime();
  const depth = useContext(DepthContext);
  const hoisted = useContext(HoistContext);
  const component: A2uiComponent | undefined = runtime.surface.components.get(id);

  if (!component) return <div className="a2b-missing" role="note">Missing component <code>{id}</code>.</div>;
  if (depth > MAX_DEPTH) return <div className="a2b-missing" role="note">The component tree is too deep at <code>{id}</code>.</div>;
  if (!skipHoist && id === hoisted) return null;

  const Render = renderers[component.component];
  const accessibility = component["@accessibility"];
  const hidden = accessibility?.hidden !== undefined && toBoolean(runtime.resolve(accessibility.hidden, scope));
  let node: ReactNode = <Render component={component} scope={scope} />;
  if (accessibility?.live !== undefined || hidden) {
    node = <div className="a2b-contents" aria-live={accessibility?.live} aria-hidden={hidden || undefined}>{node}</div>;
  }
  // A card, a signal row and an edge of a graph have no weight: they are never a direct child of a Row or a Column.
  const weight = "weight" in component ? component.weight : undefined;
  if (weight !== undefined) {
    node = <div className="a2b-weighted" style={{ flex: `${weight} 1 0%` }}>{node}</div>;
  }
  return <DepthContext.Provider value={depth + 1}>{node}</DepthContext.Provider>;
}

export type A2uiSurfaceProviderProps = {
  readonly surface: Surface | null;
  readonly busy?: boolean;
  readonly selectedEntityId?: string | null;
  /** Leave the milestone strip out of the tree, so that A2uiSurfaceStrip can show it elsewhere. */
  readonly hoistMilestoneStrip?: boolean;
  onAction(message: ActionEnvelope): void;
  onEdit(path: string, value: JsonValue, scopePrefix?: string): void;
  onSelectEntity(id: string): void;
  readonly children?: ReactNode;
};

export function A2uiSurfaceProvider({
  surface,
  busy = false,
  selectedEntityId = null,
  hoistMilestoneStrip = false,
  onAction,
  onEdit,
  onSelectEntity,
  children,
}: A2uiSurfaceProviderProps) {
  const runtime = useMemo<SurfaceRuntime | null>(() => {
    if (!surface) return null;
    const dataModel = surface.dataModel;
    return {
      surface,
      busy,
      selectedEntityId,
      renderNode: (id, scopePrefix) => <NodeView id={id} scope={scopePrefix} />,
      edit: onEdit,
      run(press: ControlPress) {
        if (press.kind === "send") onAction(press.message);
        else if (press.kind === "open-url") window.open(press.url, "_blank", "noopener,noreferrer");
      },
      selectEntity: onSelectEntity,
      resolve: (expr, scopePrefix) => resolveDynamicValue(expr, dataModel, scopePrefix),
    };
  }, [surface, busy, selectedEntityId, onAction, onEdit, onSelectEntity]);
  const hoisted = hoistMilestoneStrip && surface ? findMilestoneStripId(surface) : null;
  return (
    <SurfaceRuntimeContext.Provider value={runtime}>
      <HoistContext.Provider value={hoisted}>{children}</HoistContext.Provider>
    </SurfaceRuntimeContext.Provider>
  );
}

/** The pinned milestone strip, when the provider hoists it. */
export function A2uiSurfaceStrip() {
  const runtime = useContext(SurfaceRuntimeContext);
  const hoisted = useContext(HoistContext);
  return runtime && hoisted ? <div className="a2b-strip"><NodeView id={hoisted} skipHoist /></div> : null;
}

/** The component tree from "root". With no surface or no root, it shows the fallback. */
export function A2uiSurfaceBody({ fallback = null }: { fallback?: ReactNode }) {
  const runtime = useContext(SurfaceRuntimeContext);
  if (!runtime || !runtime.surface.components.has("root")) return <>{fallback}</>;
  return <div className="a2b-surface" data-surface-id={runtime.surface.surfaceId}><NodeView id="root" /></div>;
}

/** The problems that this renderer found in a surface. The person can ask the agent to repair it. */
export function A2uiDiagnostics({ diagnostics, onReport, disabled }: { diagnostics: readonly SurfaceDiagnostic[]; onReport?(): void; disabled?: boolean }) {
  if (diagnostics.length === 0) return null;
  return (
    <div className="a2b-banner a2b-banner--danger" role="alert">
      <strong>The surface has {diagnostics.length} {diagnostics.length === 1 ? "problem" : "problems"}.</strong>
      <ul>
        {diagnostics.slice(0, 3).map((item, index) => (
          <li key={`${item.path}:${index}`}><code>{item.path}</code> {item.message}</li>
        ))}
      </ul>
      {onReport && <button type="button" className="a2b-button a2b-button--default" disabled={disabled} onClick={onReport}>Ask the agent to repair it</button>}
    </div>
  );
}

export type A2uiSurfaceProps = Omit<A2uiSurfaceProviderProps, "children" | "hoistMilestoneStrip"> & {
  readonly diagnostics?: readonly SurfaceDiagnostic[];
  onReportDiagnostics?(): void;
};

/** A whole surface: the diagnostics, then the component tree from "root". */
export function A2uiSurface({ diagnostics = [], onReportDiagnostics, ...provider }: A2uiSurfaceProps) {
  return (
    <A2uiSurfaceProvider {...provider}>
      <A2uiDiagnostics diagnostics={diagnostics} onReport={onReportDiagnostics} disabled={provider.busy} />
      <A2uiSurfaceBody />
    </A2uiSurfaceProvider>
  );
}
