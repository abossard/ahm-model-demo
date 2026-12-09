import type { CatalogComponentSpec, CatalogDocument, JsonSchemaNode } from "../catalog";
import type { BuilderCatalogDocument } from "./contracts";

/** The A2UI Health Builder catalog in the shape that the Catalog tab of the inspector lists. */

const CHILD_PROPERTIES = ["child", "children", "tabs", "trigger", "content"];

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

/** A component with shared rules, such as a Button with @checks, keeps its own properties inside allOf. */
function specOf(name: string, entry: Record<string, unknown>): CatalogComponentSpec {
  const parts = [entry, ...(Array.isArray(entry.allOf) ? entry.allOf.filter(isRecord) : [])];
  const properties: Record<string, unknown> = {};
  const required: string[] = [];
  let description: string | undefined;
  for (const part of parts) {
    if (isRecord(part.properties)) Object.assign(properties, part.properties);
    if (Array.isArray(part.required)) required.push(...part.required.filter((item): item is string => typeof item === "string"));
    if (description === undefined && typeof part.description === "string") description = part.description;
  }
  delete properties.component;
  const props: JsonSchemaNode = { type: "object", properties, required: required.filter(item => item !== "component") };
  return {
    description: description ?? `The ${name} component of the A2UI Health Builder catalog.`,
    hasChildren: CHILD_PROPERTIES.some(property => property in properties),
    props,
  };
}

export function catalogViewOf(catalog: BuilderCatalogDocument): CatalogDocument {
  return { components: Object.fromEntries(Object.entries(catalog.components).map(([name, entry]) => [name, specOf(name, entry)])) };
}
