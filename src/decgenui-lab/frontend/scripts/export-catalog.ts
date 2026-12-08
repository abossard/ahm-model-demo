import { readFileSync, writeFileSync } from "node:fs";
import { z } from "zod";
import { components } from "../src/catalog";

const path = new URL("../../shared/component-catalog.json", import.meta.url);
const exported = Object.fromEntries(Object.entries(components).map(([name, component]) => {
  const { $schema, ...props } = z.toJSONSchema(component.props, { target: "draft-2020-12" });
  return [name, { description: component.description, hasChildren: component.slots.some(slot => slot === "default"), props }];
}));
const content = `${JSON.stringify({ components: exported }, null, 2)}\n`;

if (process.argv.includes("--check")) {
  if (readFileSync(path, "utf8") !== content) {
    console.error("The shared catalog has drifted. Run npm run catalog:export and review the diff.");
    process.exitCode = 1;
  }
} else {
  writeFileSync(path, content);
}
