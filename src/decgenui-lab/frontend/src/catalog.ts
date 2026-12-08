import { schema } from "@json-render/react/schema";
import { z } from "zod";

const scalarValue = z.union([z.string(), z.number(), z.boolean()]);

const formFieldSchema = z.strictObject({
  name: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/),
  label: z.string().min(1).max(80),
  kind: z.enum(["text", "number", "select", "checkbox"]),
  placeholder: z.string().max(120).optional(),
  defaultValue: z.string().max(400).optional(),
  defaultChecked: z.boolean().optional(),
  required: z.boolean().optional(),
  options: z.array(z.string().min(1).max(80)).min(1).max(20).optional(),
});

export const components = {
  LayoutGrid: {
    description: "An even grid of child elements.",
    slots: ["default"],
    props: z.strictObject({ columns: z.number().int().min(1).max(6) }),
  },
  Card: {
    description: "A titled container that can nest other components.",
    slots: ["default"],
    props: z.strictObject({ title: z.string(), description: z.string().optional() }),
  },
  Metric: {
    description: "A value with a label and an optional trend.",
    slots: [],
    props: z.strictObject({
      label: z.string(),
      value: z.string(),
      trend: z.enum(["up", "down", "neutral"]).optional(),
    }),
  },
  DataTable: {
    description: "Labeled columns and rows of plain text.",
    slots: [],
    props: z.strictObject({ headers: z.array(z.string()), rows: z.array(z.array(z.string())) }),
  },
  ActionButton: {
    description: "A button that sends an action ID and optional structured payload to the session.",
    slots: [],
    props: z.strictObject({
      label: z.string(),
      actionId: z.string().min(1).max(64),
      variant: z.enum(["primary", "secondary"]).optional(),
      payload: z.record(z.string(), scalarValue).optional(),
    }),
  },
  InputForm: {
    description: "A declarative form with typed fields that submits its values as an action payload.",
    slots: [],
    props: z.strictObject({
      title: z.string().max(120).optional(),
      description: z.string().max(300).optional(),
      actionId: z.string().min(1).max(64),
      submitLabel: z.string().min(1).max(60),
      fields: z.array(formFieldSchema).min(1).max(8),
    }),
  },
};

export const catalog = schema.createCatalog({ components, actions: {} });

export type ComponentName = keyof typeof components;

export type JsonSchemaNode = Record<string, unknown>;

export type CatalogComponentSpec = {
  description: string;
  hasChildren: boolean;
  props: JsonSchemaNode;
};

export type CatalogDocument = {
  components: Record<string, CatalogComponentSpec>;
};

export function buildCatalogDocument(): CatalogDocument {
  const exported: Record<string, CatalogComponentSpec> = {};
  for (const [name, component] of Object.entries(components)) {
    const { $schema: _unused, ...props } = z.toJSONSchema(component.props, { target: "draft-2020-12" }) as JsonSchemaNode;
    exported[name] = {
      description: component.description,
      hasChildren: component.slots.some(slot => slot === "default"),
      props,
    };
  }
  return { components: exported };
}

export function isComponentName(value: string): value is ComponentName {
  return Object.hasOwn(components, value);
}
