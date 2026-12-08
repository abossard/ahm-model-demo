import { schema } from "@json-render/react/schema";
import { z } from "zod";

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
    description: "A button that emits an action ID to the host.",
    slots: [],
    props: z.strictObject({
      label: z.string(),
      actionId: z.string(),
      variant: z.enum(["primary", "secondary"]).optional(),
    }),
  },
};

export const catalog = schema.createCatalog({ components, actions: {} });

export type ComponentName = keyof typeof components;

export function isComponentName(value: string): value is ComponentName {
  return Object.hasOwn(components, value);
}
