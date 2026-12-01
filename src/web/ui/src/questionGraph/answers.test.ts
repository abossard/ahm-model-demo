import { combineMultiSelectValues, dryRunResourceId, normalizeQuestionValue, questionValueFits } from "./answers";
import type { ResourceOption } from "./types";

test.each([
  ["text", { type: "text" } as const, "  a useful answer  ", "a useful answer"],
  ["boolean", { type: "boolean" } as const, false, false],
  ["single option", { type: "single_select", options: [{ value: "one", label: "One" }] } as const, "one", "one"],
  ["single other", { type: "single_select", options: [{ value: "one", label: "One" }], allow_other: true } as const,
    "  custom answer  ", "custom answer"],
  ["multi option", { type: "multi_select", options: [{ value: "one", label: "One" }] } as const, ["one"], ["one"]],
  ["multi other", { type: "multi_select", options: [{ value: "one", label: "One" }], allow_other: true } as const,
    [" one ", " custom "], ["one", "custom"]],
] as const)("normalizes a valid %s answer", (_name, widget, value, expected) => {
  expect(normalizeQuestionValue(widget, value)).toEqual(expected);
});

test.each([
  ["empty text", { type: "text" } as const, "   "],
  ["blank other", { type: "single_select", options: [{ value: "one", label: "One" }], allow_other: true } as const, "  "],
  ["empty multi", { type: "multi_select", options: [{ value: "one", label: "One" }] } as const, []],
  ["duplicate multi", { type: "multi_select", options: [{ value: "one", label: "One" }] } as const, ["one", "one"]],
  ["blank multi other", {
    type: "multi_select",
    options: [{ value: "one", label: "One" }],
    allow_other: true,
  } as const, ["one", " "] ],
] as const)("rejects an invalid %s answer", (_name, widget, value) => {
  expect(questionValueFits(widget, value)).toBe(false);
});

test.each([
  ["matching type and scope", "/subscriptions/demo/resourceGroups/rg/providers/Microsoft.Sql/servers/server/databases/db", true],
  ["wrong type", "/subscriptions/demo/resourceGroups/rg/providers/Microsoft.Storage/storageAccounts/data", false],
  ["outside scope", "/subscriptions/other/resourceGroups/rg/providers/Microsoft.Sql/servers/server/databases/db", false],
  ["relative path", "subscriptions/demo/resourceGroups/rg/providers/Microsoft.Sql/servers/server/databases/db", false],
] as const)("validates a select-resource answer with %s", (_name, value, expected) => {
  const widget = {
    type: "select_resource",
    resource_types: ["Microsoft.Sql/servers/databases"],
    scope: "/subscriptions/demo/resourceGroups/rg",
  } as const;
  expect(questionValueFits(widget, value)).toBe(expected);
});

test("select-resource can be restricted to explicitly supplied local samples", () => {
  const resource: ResourceOption = {
    id: "sql",
    name: "Azure SQL database",
    type: "Microsoft.Sql/servers/databases",
    sampleName: "db",
  };
  const widget = { type: "select_resource", resource_types: [resource.type] } as const;
  const id = dryRunResourceId(resource);
  expect(questionValueFits(widget, id, [resource])).toBe(true);
  expect(questionValueFits(widget, "/subscriptions/another/resourceGroups/another/providers/Microsoft.Sql/servers/s/databases/x", [resource]))
    .toBe(false);
});

test.each([
  ["raw comma and spaces", ["listed"], "first phrase, second", ["listed", "first phrase", "second"]],
  ["duplicate listed and custom entries", ["one"], "one, one, two", ["one", "two"]],
  ["trailing comma", [], "first, ", ["first"]],
] as const)("combines multi-select $name without mutating raw entry", (_label, listed, other, expected) => {
  expect(combineMultiSelectValues(listed, other)).toEqual(expected);
});
