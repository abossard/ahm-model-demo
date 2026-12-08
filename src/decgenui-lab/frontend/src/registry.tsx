import type { Spec } from "@json-render/core";
import { defineRegistry, JSONUIProvider, Renderer } from "@json-render/react";
import { createContext, useContext } from "react";
import { catalog } from "./catalog";

type Dispatch = (actionId: string) => void;
const DispatchContext = createContext<{ onAction?: Dispatch; confirmed?: boolean }>({});

function RegisteredButton({ label, actionId, variant }: {
  label: string;
  actionId: string;
  variant?: "primary" | "secondary";
}) {
  const { onAction, confirmed } = useContext(DispatchContext);
  const isConfirmed = confirmed && actionId === "confirm-revision";
  return (
    <button type="button" className={`button ${variant === "secondary" ? "button-secondary" : ""}`}
      disabled={!onAction || isConfirmed}
      onClick={() => onAction?.(actionId)}>{isConfirmed ? "Revision confirmed" : label}</button>
  );
}

const { registry } = defineRegistry(catalog, {
  components: {
    LayoutGrid: ({ props, children }) => (
      <div className={`catalog-grid${props.columns > 2 ? " catalog-grid-dense" : ""}`}
        style={{ gridTemplateColumns: `repeat(${props.columns}, minmax(0, 1fr))` }}>
        {children}
      </div>
    ),
    Card: ({ props, children }) => (
      <section className="catalog-card">
        <h4>{props.title}</h4>
        {props.description && <p>{props.description}</p>}
        {children && <div className="catalog-card-body">{children}</div>}
      </section>
    ),
    Metric: ({ props }) => (
      <div className="catalog-metric">
        <span>{props.label}</span>
        <strong>{props.value}</strong>
        {props.trend && <small className={`trend-${props.trend}`}>{{
          up: "Up", down: "Down", neutral: "No change",
        }[props.trend]}</small>}
      </div>
    ),
    DataTable: ({ props }) => (
      <div className="catalog-table-wrap" tabIndex={0} role="region" aria-label="Generated data table">
        <table className="catalog-table">
          <thead><tr>{props.headers.map((header, index) => <th scope="col" key={index}>{header}</th>)}</tr></thead>
          <tbody>{props.rows.map((row, index) => (
            <tr key={index}>{row.map((cell, column) => <td key={column}>{cell}</td>)}</tr>
          ))}</tbody>
        </table>
      </div>
    ),
    ActionButton: ({ props }) => <RegisteredButton {...props} />,
  },
});

export function SpecCanvas({ spec, onAction, loading = false, confirmed = false }: {
  spec: Spec;
  onAction?: Dispatch;
  loading?: boolean;
  confirmed?: boolean;
}) {
  return (
    <DispatchContext.Provider value={{ onAction, confirmed }}>
      <JSONUIProvider registry={registry}>
        <Renderer registry={registry} spec={spec} loading={loading} />
      </JSONUIProvider>
    </DispatchContext.Provider>
  );
}
