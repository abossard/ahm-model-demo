import { Fragment, useCallback, useEffect, useId, useRef, useState } from "react";
import type { KeyboardEvent, ReactNode } from "react";
import { evaluateButtonChecks, planButtonPress } from "./actions";
import type { A2uiComponent, BasicComponentName, ChildList } from "./contracts";
import { clampNumber, filterChoices, iconPathFor, nextChoiceValue, nextTabIndex, sanitizeSvgPath, sliderStep } from "./controls";
import { useRuntime } from "./renderContext";
import type { NodeRenderer, SurfaceRuntime } from "./renderContext";
import { evaluateChecks, isBinding, resolvePath, templateScopes, toBoolean, toNumber, toStringList, toText, writablePathOf } from "./surfaceEngine";

/**
 * The 14 Basic Catalog components. Each one reads its bindings through the surface runtime and writes only below /draft or /ui.
 * Every value reaches the page as a React text node or an attribute, never as markup.
 */

const JUSTIFY: Readonly<Record<string, string>> = {
  start: "flex-start", center: "center", end: "flex-end", spaceBetween: "space-between",
  spaceAround: "space-around", spaceEvenly: "space-evenly", stretch: "stretch",
};
const ALIGN: Readonly<Record<string, string>> = { start: "flex-start", center: "center", end: "flex-end", stretch: "stretch" };

function ariaLabelOf(component: A2uiComponent, runtime: SurfaceRuntime, scope?: string): string | undefined {
  const label = component["@accessibility"]?.label;
  return label === undefined ? undefined : toText(runtime.resolve(label, scope));
}

function Children({ children, scope }: { children: ChildList; scope?: string }) {
  const runtime = useRuntime();
  if (Array.isArray(children)) {
    return children.map((id, index) => <Fragment key={`${id}:${index}`}>{runtime.renderNode(id, scope)}</Fragment>);
  }
  return templateScopes(children.path, runtime.surface.dataModel, scope)
    .map(itemScope => <Fragment key={itemScope}>{runtime.renderNode(children.componentId, itemScope)}</Fragment>);
}

function Messages({ id, messages }: { id: string; messages: readonly string[] }) {
  if (messages.length === 0) return null;
  return (
    <div className="a2b-field-errors" id={id} role="status" aria-live="polite">
      {messages.map((message, index) => <span key={`${message}:${index}`}>{message}</span>)}
    </div>
  );
}

// ---- display ----

const PLAN_DOCUMENT_PATH = /^\/(?:planDocuments(?:\/|$)|planMarkdown$|modelSpecMarkdown$|modelspecMarkdown$)/;

function isPlanDocumentText(component: A2uiComponent, scope?: string): boolean {
  if (component.component !== "Text" || !isBinding(component.text)) return false;
  return PLAN_DOCUMENT_PATH.test(resolvePath(component.text["@path"], scope));
}

/** True when a tab subtree only dumps /planDocuments text that PlanDocuments already renders with Markdown and Mermaid below. */
function isRedundantPlanDocumentSubtree(
  components: ReadonlyMap<string, A2uiComponent>,
  rootId: string,
  scope?: string,
): boolean {
  const seen = new Set<string>();
  const stack = [rootId];
  let foundDocumentText = false;

  while (stack.length > 0) {
    const id = stack.pop()!;
    if (seen.has(id)) continue;
    seen.add(id);
    const node = components.get(id);
    if (!node) continue;
    if (isPlanDocumentText(node, scope)) {
      foundDocumentText = true;
      continue;
    }
    if (node.component === "Text" || node.component === "Divider" || node.component === "Icon") continue;
    if (node.component === "Card") {
      stack.push(node.child);
      continue;
    }
    if ((node.component === "Column" || node.component === "Row" || node.component === "List") && Array.isArray(node.children)) {
      stack.push(...node.children);
      continue;
    }
    if (node.component === "Tabs") {
      for (const tab of node.tabs) stack.push(tab.child);
      continue;
    }
    // Any interactive control or health visualization keeps the tab visible.
    return false;
  }

  return foundDocumentText;
}

const Text: NodeRenderer<"Text"> = ({ component, scope }) => {
  const runtime = useRuntime();
  if (isPlanDocumentText(component, scope) && runtime.surface.dataModel.planDocuments !== undefined) return null;
  return <span className={`a2b-text a2b-text--${component.variant ?? "body"}`}>{toText(runtime.resolve(component.text, scope))}</span>;
};

const Column: NodeRenderer<"Column"> = ({ component, scope }) => (
  <div className="a2b-column" style={{ justifyContent: JUSTIFY[component.justify ?? "start"], alignItems: ALIGN[component.align ?? "stretch"] }}>
    <Children scope={scope}>{component.children}</Children>
  </div>
);

const Row: NodeRenderer<"Row"> = ({ component, scope }) => (
  <div className="a2b-row" style={{ justifyContent: JUSTIFY[component.justify ?? "start"], alignItems: ALIGN[component.align ?? "stretch"] }}>
    <Children scope={scope}>{component.children}</Children>
  </div>
);

const List: NodeRenderer<"List"> = ({ component, scope }) => (
  <div
    className={`a2b-list a2b-list--${component.direction ?? "vertical"}`}
    role="list"
    style={{ alignItems: ALIGN[component.align ?? "stretch"] }}
  >
    <Children scope={scope}>{component.children}</Children>
  </div>
);

const Card: NodeRenderer<"Card"> = ({ component, scope }) => {
  const runtime = useRuntime();
  return <section className="a2b-card">{runtime.renderNode(component.child, scope)}</section>;
};

const Divider: NodeRenderer<"Divider"> = ({ component }) =>
  component.axis === "vertical"
    ? <span className="a2b-divider a2b-divider--vertical" role="separator" aria-orientation="vertical" />
    : <hr className="a2b-divider" />;

const Icon: NodeRenderer<"Icon"> = ({ component, scope }) => {
  const runtime = useRuntime();
  const { name } = component;
  const label = ariaLabelOf(component, runtime, scope);
  const path = typeof name === "object" && "svgPath" in name
    ? sanitizeSvgPath(toText(runtime.resolve(name.svgPath, scope))) ?? iconPathFor("help")
    : iconPathFor(typeof name === "string" ? name : toText(runtime.resolve(name, scope)));
  return (
    <svg className="a2b-icon" viewBox="0 0 24 24" aria-hidden={label === undefined} aria-label={label} role={label === undefined ? undefined : "img"}>
      <path d={path} />
    </svg>
  );
};

// ---- tabs and modal ----

const Tabs: NodeRenderer<"Tabs"> = ({ component, scope }) => {
  const runtime = useRuntime();
  const baseId = useId();
  const [selected, setSelected] = useState(0);
  const hasPlanDocuments = runtime.surface.dataModel.planDocuments !== undefined;
  const visibleTabs = hasPlanDocuments
    ? component.tabs.filter(tab => !isRedundantPlanDocumentSubtree(runtime.surface.components, tab.child, scope))
    : component.tabs;
  const tabs = visibleTabs.length > 0 ? visibleTabs : component.tabs;
  const current = Math.min(selected, tabs.length - 1);

  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    const next = nextTabIndex(current, event.key, tabs.length);
    if (next === null) return;
    event.preventDefault();
    setSelected(next);
    (event.currentTarget.parentElement?.children[next] as HTMLElement | undefined)?.focus();
  };

  return (
    <div className="a2b-tabs">
      <div className="a2b-tablist" role="tablist">
        {tabs.map((tab, index) => (
          <button
            key={`${tab.child}:${index}`}
            type="button"
            role="tab"
            id={`${baseId}-tab-${index}`}
            aria-selected={index === current}
            aria-controls={`${baseId}-panel`}
            tabIndex={index === current ? 0 : -1}
            className="a2b-tab"
            onClick={() => setSelected(index)}
            onKeyDown={onKeyDown}
          >
            {toText(runtime.resolve(tab.title, scope))}
          </button>
        ))}
      </div>
      <div className="a2b-tabpanel" role="tabpanel" id={`${baseId}-panel`} aria-labelledby={`${baseId}-tab-${current}`}>
        {runtime.renderNode(tabs[current].child, scope)}
      </div>
    </div>
  );
};

/** The open dialog of a Modal. Escape and a click on the backdrop close it. Focus returns to the trigger. */
export function ModalDialog({ onClose, label, children }: { onClose(): void; label?: string; children: ReactNode }) {
  const dialog = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const trigger = document.activeElement as HTMLElement | null;
    dialog.current?.focus();
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      trigger?.focus?.();
    };
  }, [onClose]);

  return (
    <div className="a2b-modal-backdrop" onClick={event => { if (event.target === event.currentTarget) onClose(); }}>
      <div ref={dialog} className="a2b-modal" role="dialog" aria-modal="true" aria-label={label ?? "Dialog"} tabIndex={-1}>
        <button type="button" className="a2b-modal-close" aria-label="Close dialog" onClick={onClose}>
          <svg className="a2b-icon" viewBox="0 0 24 24" aria-hidden="true"><path d={iconPathFor("close")} /></svg>
        </button>
        {children}
      </div>
    </div>
  );
}

const Modal: NodeRenderer<"Modal"> = ({ component, scope }) => {
  const runtime = useRuntime();
  const [open, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);
  return (
    <div className="a2b-modal-host">
      {/* The trigger opens the dialog. Its own action does not fire. */}
      <div className="a2b-modal-trigger" onClickCapture={event => { event.stopPropagation(); setOpen(true); }}>
        {runtime.renderNode(component.trigger, scope)}
      </div>
      {open && <ModalDialog onClose={close}>{runtime.renderNode(component.content, scope)}</ModalDialog>}
    </div>
  );
};

// ---- button and inputs ----

const Button: NodeRenderer<"Button"> = ({ component, scope }) => {
  const runtime = useRuntime();
  const checks = evaluateButtonChecks(component, runtime.surface, scope);
  const press = () => runtime.run(planButtonPress({
    component,
    surface: runtime.surface,
    sourceComponentId: component.id,
    scopePrefix: scope,
    busy: runtime.busy,
  }));
  const hintId = `${component.id}-hint`;
  return (
    <div className="a2b-button-wrap">
      <button
        type="button"
        className={`a2b-button a2b-button--${component.variant ?? "default"}`}
        disabled={runtime.busy || !checks.valid}
        aria-label={ariaLabelOf(component, runtime, scope)}
        aria-describedby={checks.valid ? undefined : hintId}
        onClick={press}
      >
        {runtime.renderNode(component.child, scope)}
      </button>
      <Messages id={hintId} messages={checks.messages} />
    </div>
  );
};

const TextField: NodeRenderer<"TextField"> = ({ component, scope }) => {
  const runtime = useRuntime();
  const id = useId();
  const path = writablePathOf(component.value, scope);
  const checks = evaluateChecks(component["@checks"], runtime.surface.dataModel, scope);
  const props = {
    id,
    value: toText(runtime.resolve(component.value, scope)),
    placeholder: component.placeholder === undefined ? undefined : toText(runtime.resolve(component.placeholder, scope)),
    readOnly: path === null,
    "aria-label": ariaLabelOf(component, runtime, scope),
    "aria-invalid": checks.valid ? undefined : true,
    "aria-describedby": checks.valid ? undefined : `${id}-errors`,
    className: "a2b-input",
  } as const;
  const write = (value: string) => { if (path) runtime.edit(path, value); };
  return (
    <div className="a2b-field">
      <label className="a2b-label" htmlFor={id}>{toText(runtime.resolve(component.label, scope))}</label>
      {component.variant === "longText"
        ? <textarea {...props} rows={4} onChange={event => write(event.target.value)} />
        : (
          <input
            {...props}
            type={component.variant === "number" ? "number" : component.variant === "obscured" ? "password" : "text"}
            inputMode={component.variant === "number" ? "decimal" : undefined}
            autoComplete={component.variant === "obscured" ? "off" : undefined}
            onChange={event => write(event.target.value)}
          />
        )}
      <Messages id={`${id}-errors`} messages={checks.messages} />
    </div>
  );
};

const CheckBox: NodeRenderer<"CheckBox"> = ({ component, scope }) => {
  const runtime = useRuntime();
  const id = useId();
  const path = writablePathOf(component.value, scope);
  const checks = evaluateChecks(component["@checks"], runtime.surface.dataModel, scope);
  return (
    <div className="a2b-field">
      <label className="a2b-check">
        <input
          type="checkbox"
          checked={toBoolean(runtime.resolve(component.value, scope))}
          disabled={path === null}
          aria-label={ariaLabelOf(component, runtime, scope)}
          aria-invalid={checks.valid ? undefined : true}
          aria-describedby={checks.valid ? undefined : `${id}-errors`}
          onChange={event => { if (path) runtime.edit(path, event.target.checked); }}
        />
        <span>{toText(runtime.resolve(component.label, scope))}</span>
      </label>
      <Messages id={`${id}-errors`} messages={checks.messages} />
    </div>
  );
};

const ChoicePicker: NodeRenderer<"ChoicePicker"> = ({ component, scope }) => {
  const runtime = useRuntime();
  const id = useId();
  const [query, setQuery] = useState("");
  const multiple = component.variant === "multipleSelection";
  const path = writablePathOf(component.value, scope);
  const checks = evaluateChecks(component["@checks"], runtime.surface.dataModel, scope);
  const selected = toStringList(runtime.resolve(component.value, scope));
  const options = component.options.map(option => ({ value: option.value, label: toText(runtime.resolve(option.label, scope)) }));
  const shown = component.filterable ? filterChoices(options, query) : options;
  const choose = (value: string) => { if (path) runtime.edit(path, nextChoiceValue(selected, value, multiple)); };
  const chips = component.displayStyle === "chips";

  return (
    <div className="a2b-field" role={multiple ? "group" : "radiogroup"} aria-labelledby={component.label === undefined ? undefined : `${id}-label`} aria-label={ariaLabelOf(component, runtime, scope)}>
      {component.label !== undefined && <span className="a2b-label" id={`${id}-label`}>{toText(runtime.resolve(component.label, scope))}</span>}
      {component.filterable && (
        <input
          type="search"
          className="a2b-input a2b-input--search"
          placeholder="Filter options"
          aria-label="Filter options"
          value={query}
          onChange={event => setQuery(event.target.value)}
        />
      )}
      <div className={chips ? "a2b-chips" : "a2b-choices"}>
        {shown.map(option => {
          const on = selected.includes(option.value);
          return chips ? (
            <button
              key={option.value}
              type="button"
              className="a2b-chip"
              role={multiple ? "checkbox" : "radio"}
              aria-checked={on}
              disabled={path === null}
              onClick={() => choose(option.value)}
            >
              {option.label}
            </button>
          ) : (
            <label key={option.value} className="a2b-check">
              <input
                type={multiple ? "checkbox" : "radio"}
                name={id}
                value={option.value}
                checked={on}
                disabled={path === null}
                onChange={() => choose(option.value)}
              />
              <span>{option.label}</span>
            </label>
          );
        })}
        {shown.length === 0 && <span className="a2b-text a2b-text--caption">No option matches the filter.</span>}
      </div>
      <Messages id={`${id}-errors`} messages={checks.messages} />
    </div>
  );
};

const Slider: NodeRenderer<"Slider"> = ({ component, scope }) => {
  const runtime = useRuntime();
  const id = useId();
  const min = component.min ?? 0;
  const path = writablePathOf(component.value, scope);
  const checks = evaluateChecks(component["@checks"], runtime.surface.dataModel, scope);
  const value = clampNumber(toNumber(runtime.resolve(component.value, scope)) ?? min, min, component.max);
  return (
    <div className="a2b-field">
      <div className="a2b-slider-head">
        {component.label !== undefined && <label className="a2b-label" htmlFor={id}>{toText(runtime.resolve(component.label, scope))}</label>}
        <output className="a2b-slider-value" htmlFor={id}>{value}</output>
      </div>
      <input
        id={id}
        type="range"
        className="a2b-range"
        min={min}
        max={component.max}
        step={sliderStep(min, component.max, component.steps)}
        value={value}
        disabled={path === null}
        aria-label={ariaLabelOf(component, runtime, scope)}
        aria-invalid={checks.valid ? undefined : true}
        aria-describedby={checks.valid ? undefined : `${id}-errors`}
        onChange={event => { if (path) runtime.edit(path, Number(event.target.value)); }}
      />
      <Messages id={`${id}-errors`} messages={checks.messages} />
    </div>
  );
};

export const basicRenderers: { readonly [Name in BasicComponentName]: NodeRenderer<Name> } = {
  Text, Column, Row, List, Card, Tabs, Modal, Divider, Button, TextField, CheckBox, ChoicePicker, Slider, Icon,
};
