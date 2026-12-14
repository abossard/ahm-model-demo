import { expect, it } from "vitest";
import { modelNameSuggestions } from "./modelNameSuggestions";

const group = (name: string) => "/subscriptions/sub/resourceGroups/" + name;
const resource = (name: string, rg = "rg-Platform-Prod") => group(rg) + "/providers/Microsoft.App/containerApps/" + name;

it.each([
  { scope: { groupIds: [], resourceIds: [] }, first: "hm-workload" },
  { scope: { groupIds: [group("rg-Platform-Prod")], resourceIds: [] }, first: "hm-platform-prod" },
  { scope: { groupIds: [], resourceIds: [resource("ca-WorkerApi")] }, first: "hm-worker-api" },
  { scope: { groupIds: [], resourceIds: [resource("ca-worker-api"), resource("sql-worker-db")] }, first: "hm-worker" },
  { scope: { groupIds: [], resourceIds: [resource("web"), resource("ingest")] }, first: "hm-platform-prod" },
  { scope: { groupIds: [group("rg-Équipe.83")], resourceIds: [] }, first: "hm-equipe-83" },
  { scope: { groupIds: [group("731")], resourceIds: [] }, first: "hm-731" },
  { scope: { groupIds: [group("rg-" + "a".repeat(35))], resourceIds: [] }, first: "hm-" + "a".repeat(24) },
])("suggests three valid prefixes starting with $first", ({ scope, first }) => {
  const names = modelNameSuggestions(scope);
  expect(names[0]).toBe(first);
  expect(new Set(names).size).toBe(3);
  for (const name of names) expect(name).toMatch(/^[a-z](?:[a-z0-9-]{0,25}[a-z0-9])?$/);
});
