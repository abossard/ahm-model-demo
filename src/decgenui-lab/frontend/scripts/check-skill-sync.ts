import { existsSync, readFileSync } from "node:fs";

const files = ["SKILL.md", "templates/modelspec.md", "templates/plan.md"];
const sourceRoot = new URL("../../../agent/skills/healthmodel-plan/", import.meta.url);
const copyRoot = new URL("../../shared/skills/healthmodel-plan/", import.meta.url);
const compareWithSource = existsSync(sourceRoot);
let drifted = false;

for (const file of files) {
  const copyUrl = new URL(file, copyRoot);
  if (!existsSync(copyUrl)) {
    console.error(`Missing shared health model planning skill file: ${file}`);
    drifted = true;
    continue;
  }

  const copy = readFileSync(copyUrl);
  if (copy.length === 0) {
    console.error(`Shared health model planning skill file is empty: ${file}`);
    drifted = true;
  }
  if (!compareWithSource)
    continue;

  const sourceUrl = new URL(file, sourceRoot);
  if (!existsSync(sourceUrl)) {
    console.error(`Missing source health model planning skill file: ${file}`);
    drifted = true;
    continue;
  }

  const source = readFileSync(sourceUrl);
  if (!source.equals(copy)) {
    console.error(`Health model planning skill copy has drifted: ${file}`);
    drifted = true;
  }
}

if (drifted) {
  if (compareWithSource)
    console.error("Copy the three files from src/agent/skills/healthmodel-plan to the shared skill copy.");
  process.exitCode = 1;
}
