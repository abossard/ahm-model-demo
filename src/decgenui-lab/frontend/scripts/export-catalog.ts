import { readFileSync, writeFileSync } from "node:fs";
import { buildCatalogDocument } from "../src/catalog";

const path = new URL("../../shared/component-catalog.json", import.meta.url);
const content = `${JSON.stringify(buildCatalogDocument(), null, 2)}\n`;

if (process.argv.includes("--check")) {
  if (readFileSync(path, "utf8") !== content) {
    console.error("The shared catalog has drifted. Run npm run catalog:export and review the diff.");
    process.exitCode = 1;
  }
} else {
  writeFileSync(path, content);
}
