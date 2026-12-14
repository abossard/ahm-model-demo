import { markDevtoolsActive } from "@json-render/core";
import type { Spec } from "@json-render/core";
import { defineRegistry, JSONUIProvider, Renderer } from "@json-render/react";
import { createContext, useContext, useEffect, useState } from "react";
import { catalog } from "./catalog";

export type ActionPayload = Record<string, string | number | boolean>;
export type Dispatch = (actionId: string, payload?: ActionPayload) => void;

const DispatchContext = createContext<{ onAction?: Dispatch; confirmed?: boolean }>({});

function RegisteredButton({ label, actionId, variant, payload }: {
  label: string;
  actionId: string;
  variant?: "primary" | "secondary";
  payload?: ActionPayload;
}) {
  const { onAction, confirmed } = useContext(DispatchContext);
  const isConfirmed = confirmed && actionId === "confirm-revision";
  return (
    <button type="button" className={`button ${variant === "secondary" ? "button-secondary" : ""}`}
      disabled={!onAction || isConfirmed}
      onClick={() => onAction?.(actionId, payload)}>{isConfirmed ? "Revision confirmed" : label}</button>
  );
}

type FormField = {
  name: string;
  label: string;
  kind: "text" | "number" | "select" | "checkbox";
  placeholder?: string;
  defaultValue?: string;
  defaultChecked?: boolean;
  required?: boolean;
  options?: string[];
};

function initialFieldState(field: FormField): string | boolean {
  if (field.kind === "checkbox") {
    return field.defaultChecked ?? field.defaultValue === "true";
  }
  return field.defaultValue ?? (field.kind === "select" ? (field.options?.[0] ?? "") : "");
}

function RegisteredInputForm({ title, description, actionId, submitLabel, fields }: {
  title?: string;
  description?: string;
  actionId: string;
  submitLabel: string;
  fields: FormField[];
}) {
  const { onAction } = useContext(DispatchContext);
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [values, setValues] = useState<Record<string, string | boolean>>(() =>
    Object.fromEntries(fields.map(field => [field.name, initialFieldState(field)])),
  );

  const signature = fields
    .map(field => `${field.name}:${field.kind}:${field.defaultValue ?? ""}:${String(field.defaultChecked ?? "")}:${field.options?.join("|") ?? ""}`)
    .join(";");

  // Reset form values only when the schema signature changes, never on parent re-renders.
  useEffect(() => {
    setFieldError(null);
    setValues(Object.fromEntries(fields.map(field => [field.name, initialFieldState(field)])));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signature]);

  function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!onAction) return;
    const payload: ActionPayload = {};
    for (const field of fields) {
      if (field.kind === "checkbox") {
        payload[field.name] = Boolean(values[field.name]);
        continue;
      }
      const raw = String(values[field.name] ?? "").trim();
      if (field.required && raw === "") {
        setFieldError(`Enter a value for ${field.label}.`);
        return;
      }
      if (raw === "") continue;
      if (field.kind === "number") {
        const parsed = Number(raw);
        if (Number.isNaN(parsed)) {
          setFieldError(`Enter a valid number for ${field.label}.`);
          return;
        }
        payload[field.name] = parsed;
      } else {
        payload[field.name] = raw;
      }
    }
    setFieldError(null);
    onAction(actionId, payload);
  }

  return (
    <form className="catalog-form" onSubmit={handleSubmit}>
      {title && <h5>{title}</h5>}
      {description && <p className="catalog-form-desc">{description}</p>}
      <div className="catalog-form-fields">
        {fields.map(field => (
          field.kind === "checkbox" ? (
            <label key={field.name} className="catalog-field catalog-field--checkbox">
              <input
                type="checkbox"
                name={field.name}
                checked={Boolean(values[field.name])}
                disabled={!onAction}
                onChange={event => {
                  if (fieldError) setFieldError(null);
                  setValues(prev => ({ ...prev, [field.name]: event.target.checked }));
                }}
              />
              <span>{field.label}</span>
            </label>
          ) : (
            <label key={field.name} className="catalog-field">
              <span>{field.label}</span>
              {field.kind === "select" ? (
                <select
                  name={field.name}
                  value={String(values[field.name] ?? "")}
                  required={field.required}
                  disabled={!onAction}
                  onChange={event => {
                    if (fieldError) setFieldError(null);
                    setValues(prev => ({ ...prev, [field.name]: event.target.value }));
                  }}
                >
                  {(field.options ?? []).map(option => (
                    <option key={option} value={option}>{option}</option>
                  ))}
                </select>
              ) : (
                <input
                  type={field.kind === "number" ? "number" : "text"}
                  step={field.kind === "number" ? "any" : undefined}
                  name={field.name}
                  value={String(values[field.name] ?? "")}
                  placeholder={field.placeholder}
                  required={field.required}
                  disabled={!onAction}
                  onChange={event => {
                    if (fieldError) setFieldError(null);
                    setValues(prev => ({ ...prev, [field.name]: event.target.value }));
                  }}
                />
              )}
            </label>
          )
        ))}
      </div>
      <button type="submit" className="button" disabled={!onAction}>{submitLabel}</button>
      {fieldError && <p className="lab-error" role="alert">{fieldError}</p>}
    </form>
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
    InputForm: ({ props }) => <RegisteredInputForm {...props} />,
  },
});

export function SpecCanvas({ spec, onAction, loading = false, confirmed = false }: {
  spec: Spec;
  onAction?: Dispatch;
  loading?: boolean;
  confirmed?: boolean;
}) {
  // Enable @json-render/react's data-jr-key wrappers so wire/catalog hover maps to rendered DOM nodes generically.
  useEffect(() => markDevtoolsActive(), []);

  return (
    <DispatchContext.Provider value={{ onAction, confirmed }}>
      <JSONUIProvider registry={registry}>
        <Renderer registry={registry} spec={spec} loading={loading} />
      </JSONUIProvider>
    </DispatchContext.Provider>
  );
}
