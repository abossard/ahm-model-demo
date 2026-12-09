import { createContext, useContext } from "react";
import type { ReactNode } from "react";
import type { ControlPress } from "./actions";
import type { ComponentName, ComponentOf, JsonValue } from "./contracts";
import type { Surface } from "./surfaceEngine";

/** What a component renderer may do. The surface provider builds it. A renderer never reaches the network or the store. */
export type SurfaceRuntime = {
  readonly surface: Surface;
  readonly busy: boolean;
  readonly selectedEntityId: string | null;
  /** Render a child component. A template child passes the pointer of its list item as scopePrefix. */
  renderNode(id: string, scopePrefix?: string): ReactNode;
  /** Write an input value below /draft or /ui. */
  edit(path: string, value: JsonValue, scopePrefix?: string): void;
  /** Carry out the plan of a button press or a selection. */
  run(press: ControlPress): void;
  selectEntity(id: string): void;
  resolve(expr: unknown, scopePrefix?: string): JsonValue | undefined;
};

export const SurfaceRuntimeContext = createContext<SurfaceRuntime | null>(null);

export function useRuntime(): SurfaceRuntime {
  const runtime = useContext(SurfaceRuntimeContext);
  if (!runtime) throw new Error("A surface component needs an A2uiSurface above it.");
  return runtime;
}

export type NodeProps<Name extends ComponentName> = { readonly component: ComponentOf<Name>; readonly scope?: string };
export type NodeRenderer<Name extends ComponentName> = (props: NodeProps<Name>) => ReactNode;
