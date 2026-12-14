import {
  combineMultiSelectValues,
  computeScopeHash,
  dryRunResourceId,
  normalizeQuestionValue,
  numberInputStep,
  questionValueFits,
  parseRequestForAnswers,
} from "./answers";
import type { ResourceOption } from "./types";

test.each([
  ["text", { type: "text" } as const, "  a useful answer  ", "a useful answer"],
  ["boolean", { type: "boolean" } as const, false, false],
  ["number", { type: "number", unit: "min", min: 1, max: 60 } as const, 15, 15],
  ["single option", { type: "single_select", options: [{ value: "one", label: "One" }] } as const, "one", "one"],
  ["single other", { type: "single_select", options: [{ value: "one", label: "One" }], allow_other: true } as const,
    "  custom answer  ", "custom answer"],
  ["multi option", { type: "multi_select", options: [{ value: "one", label: "One" }] } as const, ["one"], ["one"]],
  ["multi other", { type: "multi_select", options: [{ value: "one", label: "One" }], allow_other: true } as const,
    [" one ", " custom "], ["one", "custom"]],
  ["resource ID", {
    type: "select_resource",
    resource_types: ["Microsoft.Insights/actionGroups"],
  } as const,
    "/subscriptions/demo/resourceGroups/ops/providers/Microsoft.Insights/actionGroups/oncall",
    "/subscriptions/demo/resourceGroups/ops/providers/Microsoft.Insights/actionGroups/oncall"],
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

test("select-resource keeps valid manual IDs even when local samples are supplied", () => {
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
    .toBe(true);
});

test.each([
  ["percentage", { type: "number", unit: "%", min: 0, max: 100 } as const, 0.1],
  ["seconds", { type: "number", unit: "s", min: 0.1, max: 60 } as const, 0.1],
  ["minutes", { type: "number", unit: "min", min: 1, max: 10080 } as const, 1],
  ["unbounded whole values", { type: "number" } as const, 1],
] as const)("derives the %s input step", (_name, widget, expected) => {
  expect(numberInputStep(widget)).toBe(expected);
});

test.each([
  ["raw comma and spaces", ["listed"], "first phrase, second", ["listed", "first phrase", "second"]],
  ["duplicate listed and custom entries", ["one"], "one, one, two", ["one", "two"]],
  ["trailing comma", [], "first, ", ["first"]],
] as const)("combines multi-select $name without mutating raw entry", (_label, listed, other, expected) => {
  expect(combineMultiSelectValues(listed, other)).toEqual(expected);
});

test("scope hashes use the same deterministic encoding as the Session store", () => {
  expect(computeScopeHash(
    "interactive",
    "spa",
    ["Microsoft.Web/sites", "Microsoft.Cdn/profiles/afdEndpoints"],
    ["/subscriptions/S/resourceGroups/G/providers/Microsoft.Web/sites/web"],
  )).toBe("8246bed6dc6f11ff");
  expect(computeScopeHash(
    ["interactive"],
    { interactive: "spa" },
    ["Microsoft.Cdn/profiles/afdEndpoints", "Microsoft.Web/sites"],
    ["/subscriptions/S/resourceGroups/G/providers/Microsoft.Web/sites/web"],
  )).toBe("8246bed6dc6f11ff");
  expect(computeScopeHash(
    ["ai", "interactive"],
    { interactive: "spa", ai: "grounded" },
    ["Microsoft.Web/sites"],
  )).toBe(computeScopeHash(
    ["interactive", "ai"],
    { ai: "grounded", interactive: "spa" },
    ["Microsoft.Web/sites"],
  ));
});

test("request import accepts the optional response provenance fields", () => {
  const parsed = parseRequestForAnswers({
    schema_version: "1.0.0",
    questions: [{
      id: "Q_OWNER",
      gap_refs: ["G_OWNER"],
      question: "Who owns the alert?",
      rationale: "The owner receives it.",
      widget: { type: "text" },
      response: {
        state: "answered",
        value: "Orders",
        by: "user@example.test",
        at: "2026-12-01T10:00:00Z",
      },
    }],
  });
  expect(parsed.ok).toBe(true);
  if (parsed.ok) {
    expect(parsed.value.questions[0]?.response).toMatchObject({
      by: "user@example.test",
      at: "2026-12-01T10:00:00Z",
    });
  }
});
