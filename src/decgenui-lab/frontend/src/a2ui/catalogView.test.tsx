import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { DebugPanel } from "../debug/DebugPanel";
import { catalogViewOf } from "./catalogView";
import { catalogDocumentSchema, COMPONENT_NAMES } from "./contracts";

const catalog = catalogDocumentSchema.parse(JSON.parse(readFileSync(new URL("../../../shared/a2ui/health-builder-catalog.json", import.meta.url), "utf8")));
const view = catalogViewOf(catalog);
const propertiesOf = (name: string) => Object.keys((view.components[name].props as { properties: object }).properties);

describe("the A2UI catalog in the inspector", () => {
  it("lists every component of the catalog, 18 in all", () => {
    expect(Object.keys(view.components)).toEqual(expect.arrayContaining([...COMPONENT_NAMES]));
    expect(Object.keys(view.components)).toHaveLength(18);
  });

  it.each([
    ["Column", ["children", "justify", "align", "weight"], ["children"], true],
    ["Card", ["child"], ["child"], true],
    ["Button", ["child", "variant", "action", "weight"], ["child", "action"], true],
    ["TextField", ["label", "value", "variant"], ["label", "value"], false],
    ["HealthReadinessBar", ["readiness", "weight"], ["readiness"], false],
  ])("describes %s with its own properties, its required ones, and whether it holds children", (name, properties, required, hasChildren) => {
    expect(propertiesOf(name)).toEqual(expect.arrayContaining(properties));
    expect(propertiesOf(name)).not.toContain("component");
    expect((view.components[name].props as { required: string[] }).required).toEqual(expect.arrayContaining(required));
    expect((view.components[name].props as { required: string[] }).required).not.toContain("component");
    expect(view.components[name].hasChildren).toBe(hasChildren);
  });

  it("shows the A2UI components and not the json-render ones in the Catalog tab", () => {
    const html = renderToStaticMarkup(
      <DebugPanel entries={[]} snapshot={{}} diff={null} onClear={vi.fn()} catalog={view} catalogVersion={catalog.protocolVersion} liveCatalogStatus={catalog.catalogId} />,
    );
    expect(html).toContain("18 components");
    expect(html).toContain("HealthModelPreview");
    expect(html).toContain("ChoicePicker");
    expect(html).toContain(catalog.catalogId);
    expect(html).not.toContain("LayoutGrid");
    expect(html).not.toContain("InputForm");
    expect(html).toContain("DataBinding");
  });
});
