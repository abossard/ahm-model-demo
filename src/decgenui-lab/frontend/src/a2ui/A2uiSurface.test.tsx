import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { A2uiSurface, A2uiSurfaceBody, A2uiSurfaceProvider, A2uiSurfaceStrip } from "./A2uiSurface";
import type { A2uiSurfaceProps } from "./A2uiSurface";
import { ModalDialog } from "./BasicCatalogRenderer";
import type { A2uiComponent, JsonObject } from "./contracts";
import { ICON_PATHS } from "./controls";
import { HealthDiffLedgerView, HealthMilestoneStripView, HealthModelPreviewView, HealthReadinessBarView } from "./HealthCustomComponents";
import type { Surface } from "./surfaceEngine";
import { buildSurface, diff, milestones, model, questionComponents, readiness, rootOnlyModel, serverRoots } from "./testFixtures";

const noop = () => undefined;

/** The markup of an element. React separates adjacent text nodes with comments. They are dropped here. */
const markup = (element: ReactElement): string => renderToStaticMarkup(element).replaceAll("<!-- -->", "");

function render(surface: Surface, props: Partial<A2uiSurfaceProps> = {}): string {
  return markup(<A2uiSurface surface={surface} busy={false} onAction={noop} onEdit={noop} onSelectEntity={noop} {...props} />);
}

/** The root column holds every component that no other component of the list references. */
function withRoot(components: A2uiComponent[], draft: JsonObject = {}, roots?: JsonObject): Surface {
  const referenced = new Set<string>();
  for (const component of components) {
    const record = component as unknown as Record<string, unknown>;
    if (Array.isArray(record.children)) for (const id of record.children) referenced.add(String(id));
    if (typeof record.child === "string") referenced.add(record.child);
    if (typeof record.trigger === "string") referenced.add(record.trigger);
    if (typeof record.content === "string") referenced.add(record.content);
    if (Array.isArray(record.tabs)) for (const tab of record.tabs) referenced.add((tab as { child: string }).child);
  }
  const top = components.filter(component => !referenced.has(component.id)).map(component => component.id);
  return buildSurface([{ id: "root", component: "Column", children: top }, ...components], draft, roots);
}

const text = (id: string, value: string | { "@path": string }, variant?: "body" | "caption"): A2uiComponent =>
  ({ id, component: "Text", text: value, ...(variant ? { variant } : {}) }) as A2uiComponent;

describe("Basic Catalog display components", () => {
  it.each<[string, A2uiComponent[], JsonObject, (string | RegExp)[]]>([
    ["body and caption text with a binding", [text("a", "Hello"), text("b", { "@path": "/draft/name" }, "caption")], { name: "Ada" },
      ['a2b-text a2b-text--body">Hello<', 'a2b-text a2b-text--caption">Ada<']],
    ["a row with justify and align", [{ id: "r", component: "Row", children: ["a"], justify: "spaceBetween", align: "center" }, text("a", "x")], {},
      ['class="a2b-row"', "justify-content:space-between", "align-items:center"]],
    ["a column with end alignment", [{ id: "c", component: "Column", children: ["a"], justify: "end", align: "start" }, text("a", "x")], {},
      ["justify-content:flex-end", "align-items:flex-start"]],
    ["a card around a child", [{ id: "c", component: "Card", child: "a" }, text("a", "Inside")], {}, ['<section class="a2b-card">', "Inside"]],
    ["a horizontal list", [{ id: "l", component: "List", children: ["a"], direction: "horizontal" }, text("a", "x")], {}, ["a2b-list--horizontal", 'role="list"']],
    ["a horizontal divider", [{ id: "d", component: "Divider" }], {}, ['<hr class="a2b-divider"/>']],
    ["a vertical divider", [{ id: "d", component: "Divider", axis: "vertical" }], {}, ['role="separator"', 'aria-orientation="vertical"']],
    ["a named icon", [{ id: "i", component: "Icon", name: "check" }], {}, [`d="${ICON_PATHS.check}"`, 'aria-hidden="true"']],
    ["an icon from a binding", [{ id: "i", component: "Icon", name: { "@path": "/draft/icon" } }], { icon: "close" }, [`d="${ICON_PATHS.close}"`]],
    ["an icon with a safe svgPath", [{ id: "i", component: "Icon", name: { svgPath: "M1 1L5 5z" } }], {}, ['d="M1 1L5 5z"']],
    ["an icon with a hostile svgPath", [{ id: "i", component: "Icon", name: { svgPath: 'M0 0"/><script>alert(1)</script>' } }], {}, [`d="${ICON_PATHS.help}"`]],
    ["an icon with an unknown name", [{ id: "i", component: "Icon", name: { "@path": "/draft/icon" } }], { icon: "nope" }, [`d="${ICON_PATHS.help}"`]],
    ["an icon with an accessible label", [{ id: "i", component: "Icon", name: "info", "@accessibility": { label: "More information" } }], {}, ['role="img"', 'aria-label="More information"']],
    ["a hidden component", [{ ...text("a", "Secret"), "@accessibility": { hidden: true } } as A2uiComponent], {}, ['class="a2b-contents"', 'aria-hidden="true"', "Secret"]],
    ["a weighted child", [{ id: "r", component: "Row", children: ["a"] }, { ...text("a", "W"), weight: 2 } as A2uiComponent], {}, ["flex:2 1 0%"]],
  ])("renders %s", (_name, components, draft, expected) => {
    const html = render(withRoot(components, draft));
    for (const part of expected) {
      if (typeof part === "string") expect(html).toContain(part);
      else expect(html).toMatch(part);
    }
  });

  it("expands a List template over the data model and fills relative bindings in each item", () => {
    const html = render(buildSurface(questionComponents));
    expect(html).toContain("web-app");
    expect(html).toContain("Microsoft.Web/sites");
    expect(html.match(/a2b-row/g)?.length).toBeGreaterThanOrEqual(2);
    expect(html).toContain("&lt;b&gt;api&lt;/b&gt;");
    expect(html).not.toContain("<b>api</b>");
  });

  it("renders Tabs with the tab roles, the first tab selected and only its panel", () => {
    const html = render(buildSurface(questionComponents));
    expect(html).toContain('role="tablist"');
    expect(html.match(/role="tab"/g)).toHaveLength(2);
    expect(html.match(/aria-selected="true"/g)).toHaveLength(1);
    expect(html).toMatch(/role="tab"[^>]*aria-selected="true"[^>]*tabindex="0"[^>]*>Model</);
    expect(html).toMatch(/role="tab"[^>]*aria-selected="false"[^>]*tabindex="-1"[^>]*>Changes</);
    expect(html).toContain('role="tabpanel"');
    expect(html).toContain("Health model preview");
    expect(html).not.toContain("Proposed changes");
  });

  it("renders a closed Modal as its trigger alone, and an open dialog with its roles", () => {
    const closed = render(buildSurface([
      { id: "root", component: "Column", children: ["m"] },
      { id: "m", component: "Modal", trigger: "t", content: "c" },
      { id: "t", component: "Button", child: "tl", action: { event: { name: "noop" } } },
      { id: "tl", component: "Text", text: "Open details" },
      { id: "c", component: "Text", text: "Dialog body" },
    ]));
    expect(closed).toContain("Open details");
    expect(closed).not.toContain("Dialog body");
    expect(closed).not.toContain('role="dialog"');

    const open = markup(<ModalDialog onClose={noop} label="Details"><p>Dialog body</p></ModalDialog>);
    expect(open).toContain('role="dialog"');
    expect(open).toContain('aria-modal="true"');
    expect(open).toContain('aria-label="Details"');
    expect(open).toContain('aria-label="Close dialog"');
    expect(open).toContain("Dialog body");
  });
});

describe("Basic Catalog inputs", () => {
  const field = (extra: Record<string, unknown>) => ({ id: "f", ...extra }) as A2uiComponent;

  it.each<[string, A2uiComponent, JsonObject, RegExp[]]>([
    ["a short text field", field({ component: "TextField", label: "Notes", value: { "@path": "/draft/note" } }), { note: "Hello" },
      [/<label class="a2b-label" for="[^"]+">Notes<\/label>/, /<input[^>]*type="text"[^>]*value="Hello"/]],
    ["a long text field", field({ component: "TextField", label: "Notes", variant: "longText", value: { "@path": "/draft/note" } }), { note: "Long text" },
      [/<textarea[^>]*rows="4"[^>]*>Long text<\/textarea>/]],
    ["a number field", field({ component: "TextField", label: "Count", variant: "number", value: { "@path": "/draft/n" } }), { n: "7" },
      [/<input[^>]*type="number"[^>]*value="7"/, /inputMode="decimal"|inputmode="decimal"/i]],
    ["an obscured field", field({ component: "TextField", label: "Secret", variant: "obscured", value: { "@path": "/draft/s" } }), { s: "pw" },
      [/<input[^>]*type="password"[^>]*autoComplete="off"|autocomplete="off"/i]],
    ["a field with a placeholder", field({ component: "TextField", label: "Notes", placeholder: "Type here", value: { "@path": "/draft/note" } }), {},
      [/placeholder="Type here"/]],
    ["a field bound to a server root", field({ component: "TextField", label: "Name", value: { "@path": "/resources/0/name" } }), {},
      [/readOnly=""|readonly=""/i, /value="web-app"/]],
    ["a field with a literal value", field({ component: "TextField", label: "Fixed", value: "Constant" }), {},
      [/readOnly=""|readonly=""/i, /value="Constant"/]],
    ["a failing check on a field", field({ component: "TextField", label: "Notes", value: { "@path": "/draft/note" }, "@checks": [{ condition: { "@call": "required", args: { value: { "@path": "/draft/note" } } }, message: "Add a short note." }] }), {},
      [/aria-invalid="true"/, /aria-describedby="[^"]+-errors"/, /class="a2b-field-errors"[^>]*>.*Add a short note\./]],
    ["a passing check on a field", field({ component: "TextField", label: "Notes", value: { "@path": "/draft/note" }, "@checks": [{ condition: { "@call": "required", args: { value: { "@path": "/draft/note" } } }, message: "Add a short note." }] }), { note: "ok" },
      [/^(?!.*aria-invalid)(?!.*Add a short note)/s]],
    ["a checked box", field({ component: "CheckBox", label: "Include logs", value: { "@path": "/draft/logs" } }), { logs: true },
      [/<input[^>]*type="checkbox"[^>]*checked=""/, /Include logs/]],
    ["an unchecked box", field({ component: "CheckBox", label: "Include logs", value: { "@path": "/draft/logs" } }), { logs: false },
      [/^(?!.*checked="")/s]],
    ["a failing check on a box", field({ component: "CheckBox", label: "Agree", value: { "@path": "/draft/agree" }, "@checks": [{ condition: { "@path": "/draft/agree" }, message: "You must agree." }] }), { agree: false },
      [/You must agree\./, /aria-invalid="true"/]],
    ["a slider", field({ component: "Slider", label: "Threshold", min: 0, max: 10, steps: 5, value: { "@path": "/draft/t" } }), { t: 4 },
      [/<input[^>]*type="range"[^>]*min="0"[^>]*max="10"[^>]*step="2"[^>]*value="4"/, /<output[^>]*>4<\/output>/, />Threshold</]],
    ["a slider without steps and with a value beyond the range", field({ component: "Slider", min: 1, max: 5, value: { "@path": "/draft/t" } }), { t: 99 },
      [/step="any"/, /value="5"/]],
  ])("renders %s", (_name, component, draft, expected) => {
    const html = render(withRoot([component], draft));
    for (const pattern of expected) expect(html).toMatch(pattern);
  });

  const picker = (extra: Record<string, unknown>) => field({
    component: "ChoicePicker", label: "Outcome",
    options: [{ label: "Availability", value: "availability" }, { label: "Latency", value: "latency" }, { label: "Cost", value: "cost" }],
    value: { "@path": "/draft/outcome" },
    ...extra,
  });

  const inputsOf = (html: string, type: string) => [...html.matchAll(/<input([^>]*)\/>/g)]
    .map(match => match[1])
    .filter(attributes => attributes.includes(`type="${type}"`))
    .map(attributes => ({ value: /value="([^"]*)"/.exec(attributes)?.[1], checked: attributes.includes('checked=""') }));
  const chipsOf = (html: string) => [...html.matchAll(/<button[^>]*role="(radio|checkbox)"[^>]*aria-checked="(true|false)"[^>]*>([^<]*)</g)]
    .map(match => ({ role: match[1], label: match[3], checked: match[2] === "true" }));

  it.each<[string, A2uiComponent, JsonObject, string, string[]]>([
    ["a single choice", picker({ variant: "mutuallyExclusive" }), { outcome: ["latency"] }, "radiogroup", ["latency"]],
    ["the default variant", picker({}), { outcome: ["availability"] }, "radiogroup", ["availability"]],
    ["a list that holds one value read from a string", picker({}), { outcome: "latency" }, "radiogroup", ["latency"]],
    ["no selection", picker({}), {}, "radiogroup", []],
  ])("renders %s as radios and checks %j", (_name, component, draft, role, checked) => {
    const html = render(withRoot([component], draft));
    expect(html).toContain(`role="${role}"`);
    const radios = inputsOf(html, "radio");
    expect(radios.map(radio => radio.value)).toEqual(["availability", "latency", "cost"]);
    expect(radios.filter(radio => radio.checked).map(radio => radio.value)).toEqual(checked);
    expect(inputsOf(html, "checkbox")).toEqual([]);
  });

  it("renders a multiple choice as checkboxes with every selected value checked", () => {
    const html = render(withRoot([picker({ variant: "multipleSelection" })], { outcome: ["latency", "cost"] }));
    expect(html).toContain('role="group"');
    expect(inputsOf(html, "checkbox")).toEqual([
      { value: "availability", checked: false }, { value: "latency", checked: true }, { value: "cost", checked: true },
    ]);
    expect(inputsOf(html, "radio")).toEqual([]);
  });

  it.each<[string, A2uiComponent, JsonObject, string, string[]]>([
    ["a single choice", picker({ variant: "mutuallyExclusive", displayStyle: "chips" }), { outcome: ["cost"] }, "radio", ["Cost"]],
    ["a multiple choice", picker({ variant: "multipleSelection", displayStyle: "chips" }), { outcome: ["cost", "latency"] }, "checkbox", ["Latency", "Cost"]],
  ])("renders %s as chips with aria-checked", (_name, component, draft, role, checked) => {
    const html = render(withRoot([component], draft));
    const chips = chipsOf(html);
    expect(chips.map(chip => chip.label)).toEqual(["Availability", "Latency", "Cost"]);
    expect(new Set(chips.map(chip => chip.role))).toEqual(new Set([role]));
    expect(chips.filter(chip => chip.checked).map(chip => chip.label)).toEqual(checked);
    expect(html).not.toContain("<input");
  });

  it("renders a search box for a filterable picker", () => {
    const html = render(withRoot([picker({ filterable: true })]));
    expect(html).toMatch(/<input[^>]*type="search"/);
    expect(html).toContain('aria-label="Filter options"');
  });

  it("shows the message of a failing check on a picker", () => {
    const check = { condition: { "@call": "required", args: { value: { "@path": "/draft/outcome" } } }, message: "Pick one." };
    expect(render(withRoot([picker({ "@checks": [check] })]))).toContain("Pick one.");
    expect(render(withRoot([picker({ "@checks": [check] })], { outcome: ["cost"] }))).not.toContain("Pick one.");
  });
});

describe("Button checks and busy state", () => {
  const surfaceFor = (draft: JsonObject) => buildSurface(questionComponents, draft);

  it.each<[string, JsonObject, boolean, boolean, boolean]>([
    ["a filled required field", { note: "slow" }, false, false, false],
    ["an empty required field", { note: "" }, false, true, true],
    ["a missing required field", {}, false, true, true],
    ["a running turn with valid data", { note: "slow" }, true, true, false],
  ])("with %s the primary button disabled is %s", (_name, draft, busy, disabled, hint) => {
    const html = render(surfaceFor(draft), { busy });
    const button = /<button type="button" class="a2b-button a2b-button--primary"([^>]*)>/.exec(html);
    expect(button).not.toBeNull();
    expect(button![1].includes('disabled=""')).toBe(disabled);
    expect(html.includes("Add a short note.")).toBe(hint);
    expect(html).toContain(">Save answer<");
  });

  it.each<[string, JsonObject, boolean]>([
    ["an empty input that the button reads", { note: "" }, true],
    ["a filled input that the button reads", { note: "slow" }, false],
  ])("disables a button without its own rule for %s", (_name, draft, disabled) => {
    // The prompt example puts @checks on the input and none on the button.
    const components = questionComponents.map(component => (component.id === "q-go" ? { ...component, "@checks": undefined } as A2uiComponent : component));
    const html = render(buildSurface(components, draft));
    const button = /<button type="button" class="a2b-button a2b-button--primary"([^>]*)>/.exec(html);
    expect(button![1].includes('disabled=""')).toBe(disabled);
  });

  it("renders the variants of a button", () => {
    const html = render(buildSurface([
      { id: "root", component: "Row", children: ["b1", "b2", "b3"] },
      ...["b1", "b2", "b3"].flatMap((id, index) => [
        { id, component: "Button", child: `${id}l`, variant: (["default", "primary", "borderless"] as const)[index], action: { event: { name: "go" } } } as A2uiComponent,
        { id: `${id}l`, component: "Text", text: id } as A2uiComponent,
      ]),
    ]));
    for (const variant of ["default", "primary", "borderless"]) expect(html).toContain(`a2b-button--${variant}`);
  });
});

describe("health components", () => {
  it.each<[string, () => string, (string | RegExp)[], (string | RegExp)[]]>([
    ["a milestone strip", () => markup(<HealthMilestoneStripView milestones={milestones} />),
      ['aria-label="Health model progress"', /aria-current="step"[^>]*>.*Model/s, /disabled=""[^>]*title=""|<button[^>]*disabled=""[^>]*>.*Review &amp; apply/s, "a2b-milestone--done", "a2b-milestone--active", "a2b-milestone--pending", "✓", "(not started)", "(current)", "a2b-milestone-line is-done"],
      ["a2b-stale-pill"]],
    ["a milestone strip with a stale notice", () => markup(<HealthMilestoneStripView milestones={milestones.map(item => item.id === "model" ? { ...item, status: "stale" as const } : item)} staleNotice="The resources changed." />),
      ['class="a2b-stale-pill" role="status">The resources changed.<', "a2b-milestone--stale", ">!<"], ["aria-current"]],
    ["a milestone strip with a stale detail", () => markup(<HealthMilestoneStripView milestones={[{ id: "review", label: "Review", status: "stale", detail: "Draft changed. Review again." }]} />),
      ["Draft changed. Review again."], []],
    ["a readiness bar", () => markup(<HealthReadinessBarView readiness={readiness} />),
      ['role="progressbar"', 'aria-valuenow="42"', 'aria-valuemax="100"', "42 / 100", "Draft", "3 answered", "2 open gaps", "0 blockers", "1 warnings", "Not eligible to apply", "scaleX(0.42)"], ["is-good"]],
    ["a ready readiness bar", () => markup(<HealthReadinessBarView readiness={{ ...readiness, applyEligible: true, blockerCount: 2 }} />),
      ["Eligible to apply", 'class="is-good"', 'class="is-bad"'], []],
  ])("renders %s", (_name, build, expected, absent) => {
    const html = build();
    for (const part of expected) {
      if (typeof part === "string") expect(html).toContain(part);
      else expect(html).toMatch(part);
    }
    for (const part of absent) expect(html).not.toContain(part);
  });

  const preview = (props: Partial<Parameters<typeof HealthModelPreviewView>[0]> = {}) =>
    markup(<HealthModelPreviewView model={model} diff={diff} selectedEntityId={null} layoutMode="vertical" onSelect={noop} {...props} />);

  it("renders an entity card with kind, name, state, signals, impact and diff badge", () => {
    const html = preview();
    expect(html).toContain('role="group" aria-label="Health model graph"');
    expect(html.match(/role="button"/g)).toHaveLength(4);
    expect(html).toContain("Web front end. Component. Not evaluated. 2 signals. Standard impact. Added in this draft.");
    expect(html).toContain("web-app. Resource. Degraded. 1 signal. Limited impact. Changed in this draft.");
    expect(html).toContain("Demo model. Model. Not evaluated. 0 signals.");
    expect(html).toContain("a2b-diff-badge--add");
    expect(html).toContain("a2b-diff-badge--change");
    expect(html).toContain("a2b-glyph--degraded");
    expect(html).toContain("a2b-glyph--unknown");
    expect(html.match(/class="a2b-edge/g)).toHaveLength(3);
    expect(html).toContain("+ 3 added");
    expect(html).toContain("Δ 1 changed");
    expect(html).toContain("− 0 removed");
  });

  it.each([
    ["a name that fits", "Web front end", "Web front end"],
    ["a container app name", "ca-anboahmdemo-playground", "ca-anboahmdemo-playgr…"],
    ["an AI Foundry account name", "aif-anboahmdemo-iqub3z72abcd", "aif-anboahmdemo-iqub3…"],
  ])("keeps %s inside the card with an ellipsis and a clip", (_name, displayName, shown) => {
    const named = { ...model, entities: model.entities.map(entity => (entity.name === "demo-model-component-1-1" ? { ...entity, properties: { ...entity.properties, displayName } } : entity)) };
    const html = preview({ model: named });
    const clips = [...html.matchAll(/<clipPath id="([^"]+)"><rect x="14" y="36" width="160" height="20"><\/rect><\/clipPath>/g)].map(match => match[1]);
    const names = [...html.matchAll(/<text class="a2b-node-name" x="14" y="50" clip-path="url\(#([^)]+)\)">([^<]*)<\/text>/g)];
    expect(names).toHaveLength(4);
    expect(names.map(match => match[1]).sort()).toEqual([...clips].sort());
    expect(new Set(clips).size).toBe(4);
    expect(names.map(match => match[2])).toContain(shown);
    expect(Math.max(...names.map(match => match[2].length))).toBeLessThanOrEqual(22);
  });

  it.each([
    ["no selection", null, 0],
    ["a selected entity", "demo-model-component-1-1", 1],
  ])("marks %s with aria-pressed", (_name, selected, pressed) => {
    const html = preview({ selectedEntityId: selected });
    expect(html.match(/aria-pressed="true"/g)?.length ?? 0).toBe(pressed + 1);
    expect(html.match(/class="a2b-edge is-active"/g)?.length ?? 0).toBe(selected ? 2 : 0);
  });

  it("lays out top down and left to right differently, and marks the layout in use", () => {
    const vertical = preview({ layoutMode: "vertical" });
    const horizontal = preview({ layoutMode: "horizontal" });
    const size = (html: string) => /viewBox="0 0 (\d+) (\d+)"/.exec(html)!.slice(1).map(Number);
    expect(size(vertical)[1]).toBeGreaterThan(size(horizontal)[1]);
    expect(size(vertical)[0]).toBeLessThan(size(horizontal)[0]);
    expect(vertical).toMatch(/aria-pressed="true">Top down</);
    expect(horizontal).toMatch(/aria-pressed="true">Left to right</);
  });

  it("shows guidance when no entity exists beyond the root", () => {
    const html = preview({ model: rootOnlyModel, diff: null });
    expect(html).toContain("No entities beyond the root yet.");
    expect(html).toContain("1 entity");
    expect(html.match(/role="button"/g)).toHaveLength(1);
    expect(preview()).not.toContain("No entities beyond the root yet.");
  });

  const ledger = (selected: string | null = null) =>
    markup(<HealthDiffLedgerView diff={diff} model={model} selectedEntityId={selected} />);

  it("renders the diff ledger with counts, rows and the first change inspected", () => {
    const html = ledger();
    expect(html).toContain("Proposed changes");
    expect(html).toContain("3 additions and 1 change");
    expect(html).toContain("<b>3</b> added");
    expect(html).toContain("<b>1</b> changed");
    expect(html.match(/class="a2b-change"/g)).toHaveLength(4);
    expect(html).toContain("Place an order");
    expect(html).toContain("A user flow.");
    expect(html.match(/aria-pressed="true"/g)).toHaveLength(1);
  });

  it.each([
    ["an entity", "demo-model-component-1-1", "The web tier.", "No degraded rule yet."],
    ["a changed entity", "demo-model-resource-1", "Not critical.", ""],
  ])("focuses the change of %s when it is selected", (_name, selected, reason, finding) => {
    const html = ledger(selected);
    expect(html).toContain(`<p>${reason}</p>`);
    if (finding) expect(html).toContain(finding);
    expect(html.match(/aria-pressed="true"/g)).toHaveLength(1);
  });

  it("says so when the draft holds no changes", () => {
    const html = markup(<HealthDiffLedgerView diff={{ ...diff, changes: [] }} model={model} selectedEntityId={null} />);
    expect(html).toContain("The draft holds no model changes yet.");
  });

  it("reads the data model through the catalog bindings", () => {
    const html = render(buildSurface(questionComponents));
    expect(html).toContain("a2b-milestones");
    expect(html).toContain("a2b-readiness");
    expect(html).toContain("Health model preview");
  });

  // The canvas loads when the surface first holds one. Until then the page shows a placeholder, and the cards, rows and edges draw nothing of their own.
  it.each<[string, string, string]>([
    ["children", "children", "children"],
    ["its aliases", "nodes", "signals"],
  ])("C23 mounts a graph that spells its lists with %s", (_spelling, nodes, signals) => {
    const html = render(buildSurface([
      { id: "root", component: "Column", children: ["graph"] },
      { id: "graph", component: "HealthGraphCanvas", [nodes]: ["a", "b"], edges: ["e"] },
      { id: "a", component: "HealthEntityNode", label: "Orders API", [signals]: ["r"] },
      { id: "b", component: "HealthEntityNode", label: "Orders database" },
      { id: "r", component: "HealthSignalRow", label: "Error rate" },
      { id: "e", component: "HealthRelationshipEdge", source: "a", target: "b" },
    ] as A2uiComponent[]));
    expect(html).toContain("Loading the graph");
    expect(html).not.toMatch(/Orders|Error rate|Missing component/);
  });

  it.each([
    ["milestones", { id: "s", component: "HealthMilestoneStrip", milestones: { "@path": "/draft/none" } }, "No milestones at"],
    ["readiness of the wrong shape", { id: "s", component: "HealthReadinessBar", readiness: { "@path": "/stage" } }, "No readiness at"],
    ["a model that is not there", { id: "s", component: "HealthModelPreview", model: { "@path": "/ui/none" } }, "No health model at"],
    ["a diff that is not there", { id: "s", component: "HealthDiffLedger", diff: { "@path": "/ui/none" }, model: { "@path": "/model" } }, "No diff at"],
  ])("tells the person when %s cannot be read", (_name, component, message) => {
    const html = render(buildSurface([{ id: "root", component: "Column", children: ["s"] }, component as A2uiComponent]));
    expect(html).toContain(message);
  });
});

describe("hoisted milestone strip", () => {
  it("renders the strip in its own slot and leaves it out of the body", () => {
    const surface = buildSurface(questionComponents);
    const html = markup(
      <A2uiSurfaceProvider surface={surface} hoistMilestoneStrip onAction={noop} onEdit={noop} onSelectEntity={noop}>
        <div id="top"><A2uiSurfaceStrip /></div>
        <div id="rest"><A2uiSurfaceBody /></div>
      </A2uiSurfaceProvider>,
    );
    const [top, rest] = html.split('<div id="rest">');
    expect(top).toContain("a2b-milestones");
    expect(rest).not.toContain("a2b-milestones");
    expect(rest).toContain("a2b-readiness");
    expect(html.match(/a2b-milestones/g)).toHaveLength(1);
  });

  it("shows the fallback when no surface exists", () => {
    const html = markup(
      <A2uiSurfaceProvider surface={null} onAction={noop} onEdit={noop} onSelectEntity={noop}>
        <A2uiSurfaceStrip />
        <A2uiSurfaceBody fallback={<p>Nothing yet</p>} />
      </A2uiSurfaceProvider>,
    );
    expect(html).toBe("<p>Nothing yet</p>");
  });
});

describe("surface problems", () => {
  it("lists the diagnostics and offers a repair request", () => {
    const html = render(buildSurface(questionComponents), {
      diagnostics: [{ code: "GRAPH_INVALID", path: "/components/x", message: "Bad reference." }],
      onReportDiagnostics: noop,
    });
    expect(html).toContain('role="alert"');
    expect(html).toContain("The surface has 1 problem.");
    expect(html).toContain("/components/x");
    expect(html).toContain("Ask the agent to repair it");
    expect(render(buildSurface(questionComponents), { diagnostics: [] })).not.toContain('role="alert"');
  });

  it("stops at a missing child and at a runaway tree instead of failing", () => {
    const column = (id: string, children: string[]): A2uiComponent => ({ id, component: "Column", children });
    const base = buildSurface(questionComponents);
    const missing: Surface = { ...base, components: new Map([["root", column("root", ["ghost"])]]) };
    expect(render(missing)).toContain("Missing component <code>ghost</code>");
    const loop: Surface = { ...base, components: new Map([["root", column("root", ["a"])], ["a", column("a", ["b"])], ["b", column("b", ["a"])]]) };
    expect(render(loop)).toContain("The component tree is too deep");
  });

  it("shows nothing but the fallback when the surface has no root", () => {
    const base = buildSurface(questionComponents);
    const html = render({ ...base, components: new Map() });
    expect(html).toBe("");
  });
});

describe("markup safety", () => {
  const payloads = [
    "<script>alert(1)</script>",
    "<img src=x onerror=alert(1)>",
    '"><svg onload=alert(1)>',
    "</textarea><script>alert(2)</script>",
  ];

  it.each(payloads)("renders %j as text in every text, label, value, option and graph slot", payload => {
    const roots = serverRoots({
      model: { ...model, entities: model.entities.map(entity => ({ ...entity, properties: { ...entity.properties, displayName: payload } })) },
      milestones: milestones.map(item => ({ ...item, label: payload, detail: payload })),
      readiness: { ...readiness, maturity: payload },
      diff: { ...diff, summary: payload, changes: diff.changes.map(change => ({ ...change, reason: payload })) },
    });
    const surface = buildSurface([
      { id: "root", component: "Column", children: ["t", "f", "a", "c", "p", "tabs", "strip", "ready", "preview", "ledger", "b"] },
      { id: "t", component: "Text", text: payload },
      { id: "f", component: "TextField", label: payload, placeholder: payload, value: { "@path": "/draft/x" }, variant: "longText" },
      { id: "a", component: "TextField", label: "Plain", placeholder: payload, value: { "@path": "/draft/x" } },
      { id: "c", component: "CheckBox", label: payload, value: { "@path": "/draft/ok" } },
      { id: "p", component: "ChoicePicker", label: payload, variant: "multipleSelection", displayStyle: "chips", options: [{ label: payload, value: "o" }], value: { "@path": "/draft/pick" } },
      { id: "tabs", component: "Tabs", tabs: [{ title: payload, child: "t2" }] },
      { id: "t2", component: "Text", text: payload, variant: "caption" },
      { id: "strip", component: "HealthMilestoneStrip", milestones: { "@path": "/milestones" }, staleNotice: payload },
      { id: "ready", component: "HealthReadinessBar", readiness: { "@path": "/readiness" } },
      { id: "preview", component: "HealthModelPreview", model: { "@path": "/model" }, diff: { "@path": "/diff" } },
      { id: "ledger", component: "HealthDiffLedger", diff: { "@path": "/diff" }, model: { "@path": "/model" } },
      { id: "b", component: "Button", child: "bl", action: { event: { name: "go", userMessage: payload } }, "@accessibility": { label: payload } },
      { id: "bl", component: "Text", text: payload },
    ], { x: payload, pick: [] }, roots);
    const html = render(surface);
    expect(html).not.toMatch(/<(script|img)\b/i);
    expect(html).not.toContain("</textarea><script");
    // An injected handler would show up as an attribute outside every quoted value.
    for (const tag of html.match(/<[a-zA-Z][^>]*>/g) ?? []) expect(tag.replace(/"[^"]*"/g, '""')).not.toMatch(/\son\w+\s*=/i);
    expect(html).toContain("&lt;");
  });

  it("never builds markup from the agent in the app code", () => {
    const dir = fileURLToPath(new URL(".", import.meta.url));
    const sources = readdirSync(dir).filter(name => /\.(ts|tsx)$/.test(name) && !/\.test\.|testFixtures/.test(name));
    expect(sources.length).toBeGreaterThan(8);
    for (const name of sources) {
      const code = readFileSync(`${dir}${name}`, "utf8");
      expect(code, name).not.toMatch(/dangerouslySetInnerHTML|\.innerHTML|insertAdjacentHTML|document\.write|\beval\(|new Function\(/);
    }
  });
});
