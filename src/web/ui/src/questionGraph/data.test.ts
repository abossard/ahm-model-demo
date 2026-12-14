import { parseQuestionGraph, questionGraph } from "./data";
import {
  outcomeMatches, pathNodeIds, questionPlan, scenarioMatches, scopedGraph,
  suggestOutcomes, suggestResources, suggestWorkloads,
} from "./model";
import type { QuestionGraph } from "./types";

test("the graph has one stable identity and one valid endpoint for every piece", () => {
  const ids = questionGraph.nodes.map(node => node.id);
  expect(new Set(ids).size).toBe(ids.length);
  for (const edge of questionGraph.edges) {
    expect(ids, edge.id + " source").toContain(edge.source);
    expect(ids, edge.id + " target").toContain(edge.target);
  }
});

test("the graph accepts additive 2.x versions and declared flavor applicability", () => {
  const updated = parseQuestionGraph({ ...questionGraph, schema_version: "2.1.0" });
  const retrieval = updated.nodes.find(node => node.id === "Q_AI_RETRIEVAL");
  expect(retrieval?.architectureFlavors).toEqual({ ai: ["grounded"] });
  expect(() => parseQuestionGraph({ ...questionGraph, schema_version: "3.0.0" })).toThrow();
});

test("the shipped question catalog has no bare-text widgets", () => {
  expect(questionGraph.nodes
    .filter(node => node.kind === "question" && node.question.widget.type === "text")
    .map(node => node.id)).toEqual([]);
});

test.each([
  ["Q_CRITICAL_ROUTE", "single_select", ["page-view", "api-operation", "user-transaction", "tool-invocation", "background-output"]],
  ["Q_REGIONS", "single_select", ["single-region", "active-active", "active-passive", "primary-read-only-secondary", "not-sure-yet"]],
  ["Q_DEPENDENCY_TOPOLOGY", "multi_select", ["entry-routing", "compute", "authoritative-data", "cache-session", "queue-broker", "model-inference", "external-service"]],
  ["Q_WORK_COMPLETION", "single_select", ["accepted-enqueued", "durable-state-stored", "downstream-processing-finished", "caller-visible-output-produced", "notification-delivered"]],
  ["Q_CONTINUITY_RESULT", "single_select", ["read-requests", "write-transaction-requests", "reads-and-writes", "background-processing", "named-user-operation"]],
  ["Q_INGESTION_POINT", "single_select", ["raw-landing", "transformation-complete", "serving-destination", "consumer-visible-read", "report-dashboard"]],
  ["Q_AI_RETRIEVAL", "single_select", ["azure-ai-search", "azure-sql", "storage-blob", "external-knowledge-source", "direct-model"]],
] as const)("%s uses a structured %s widget", (id, type, values) => {
  const node = questionGraph.nodes.find(item => item.id === id);
  expect(node?.kind).toBe("question");
  if (node?.kind !== "question") return;
  expect(node.question.widget.type).toBe(type);
  if (node.question.widget.type !== "single_select" && node.question.widget.type !== "multi_select") return;
  expect(node.question.widget.options.map(option => option.value)).toEqual(values);
  expect(node.question.widget.allow_other).toBe(true);
});

test.each([
  ["Q_BATCH_DEADLINE", "min", 1, 10080],
  ["Q_AI_FRESHNESS", "min", 0, 10080],
] as const)("%s is bounded in %s", (id, unit, min, max) => {
  const node = questionGraph.nodes.find(item => item.id === id);
  expect(node?.kind).toBe("question");
  if (node?.kind !== "question") return;
  expect(node.question.widget).toMatchObject({ type: "number", unit, min, max });
});

test("the alert recipient and AI throttle questions are contract-specific", () => {
  const recipient = questionGraph.nodes.find(node => node.id === "Q_ALERT_RECIPIENT");
  expect(recipient?.kind === "question" && recipient.question.widget).toEqual({
    type: "select_resource",
    resource_types: ["Microsoft.Insights/actionGroups"],
  });
  const throttle = questionGraph.nodes.find(node => node.id === "Q_AI_THROTTLE");
  expect(throttle?.kind === "question" && throttle.question.question).toContain("percentage");
  expect(throttle?.kind === "question" && throttle.question.question).not.toContain("retry delay");
});

test.each(questionGraph.resources.map(resource => [resource.name, resource.type] as const))(
  "every %s resource type is referenced by a requirement or node",
  (_name, type) => {
    const referenced = questionGraph.nodes.some(node =>
      node.resourceTypes?.includes(type) ||
      (node.kind === "scenario" && node.resourceRequirements.some(group => group.anyOf.includes(type))));
    expect(referenced).toBe(true);
  },
);

test("eight research lenses feed the aggregate", () => {
  expect(questionGraph.research).toHaveLength(8);
  expect(new Set(questionGraph.research.map(item => item.model)).size).toBe(8);
  expect(questionGraph.research.every(item => item.report.startsWith("docs/research/question-graph/"))).toBe(true);
});

test("the graph contains the six resource-combination scenarios", () => {
  expect(questionGraph.nodes.filter(node => node.kind === "scenario").map(node => node.id)).toEqual([
    "S_WEBSITE_AVAILABILITY",
    "S_REGIONAL_FAILOVER",
    "S_ASYNC_WORK",
    "S_DATA_INGESTION",
    "S_BATCH_WORK",
    "S_MANAGED_AI",
  ]);
});

test.each([
  ["interactive", [], ["O_WEBSITE_AVAILABLE", "O_COMPLETE_TRANSACTION"], ["O_AZURE_SQL_AVAILABILITY", "O_FINISH_BATCH"]],
  ["api", [], ["O_WEBSITE_AVAILABLE"], ["O_COMPLETE_TRANSACTION", "O_AZURE_SQL_AVAILABILITY"]],
  ["data", ["Microsoft.Sql/servers/databases"], ["O_AZURE_SQL_AVAILABILITY", "O_FRESH_DATA"], ["O_GROUNDED_AI"]],
  ["batch", ["Microsoft.Storage/storageAccounts"], ["O_FINISH_BATCH"], ["O_AZURE_SQL_AVAILABILITY"]],
] as const)(
  "keeps every outcome selectable and marks preferred outcomes for %s and %j",
  (workload, types, preferredIds, nonPreferredIds) => {
    const suggestions = suggestOutcomes(questionGraph, new Set(types), [workload]);
    const allOutcomeIds = questionGraph.nodes.filter(node => node.kind === "outcome").map(node => node.id);
    expect(suggestions.map(entry => entry.outcome.id).sort()).toEqual([...allOutcomeIds].sort());
    const preferred = new Set(suggestions.filter(entry => entry.preferred).map(entry => entry.outcome.id));
    for (const id of preferredIds) expect(preferred.has(id), `${id} preferred`).toBe(true);
    for (const id of nonPreferredIds) expect(preferred.has(id), `${id} not preferred`).toBe(false);
  },
);

test.each([
  ["Microsoft.Compute/virtualMachines", ["interactive", "api", "workflow", "batch", "data"]],
  ["Microsoft.CognitiveServices/accounts", ["ai"]],
  ["Microsoft.ServiceBus/namespaces", ["workflow", "api", "middleware"]],
] as const)("selecting %s suggests matching workload types", (resourceType, expectedWorkloads) => {
  const suggested = suggestWorkloads(questionGraph, new Set([resourceType]))
    .filter(entry => entry.suggested)
    .map(entry => entry.workload.id);
  for (const id of expectedWorkloads) expect(suggested).toContain(id);
});

test.each([
  [["ai"], ["Microsoft.CognitiveServices/accounts", "Microsoft.Search/searchServices"]],
  [["workflow"], ["Microsoft.ServiceBus/namespaces", "Microsoft.Web/sites/functions"]],
  [["interactive", "ai"], ["Microsoft.Cdn/profiles/afdEndpoints", "Microsoft.CognitiveServices/accounts"]],
] as const)("selecting workloads %j suggests expected Azure resource types", (workloads, expectedTypes) => {
  const suggested = suggestResources(questionGraph, workloads)
    .filter(entry => entry.suggested)
    .map(entry => entry.resource.type);
  for (const type of expectedTypes) expect(suggested).toContain(type);
});

test("selecting the SQL outcome without pre-selecting Azure SQL still reaches SQL decisions", () => {
  const path = pathNodeIds(questionGraph, "O_AZURE_SQL_AVAILABILITY", new Set());
  const plan = questionPlan(questionGraph, path);
  expect(plan.activeRound.map(node => node.id)).toContain("Q_SQL_RESOURCE");
  expect(plan.blockedBy.Q_SQL_VISIBILITY).toContain("Q_SQL_RESOURCE");
});

test.each([
  ["interactive", [], []],
  ["interactive", ["Microsoft.Web/sites"], ["S_WEBSITE_AVAILABILITY"]],
  ["interactive", ["Microsoft.Cdn/profiles/afdEndpoints"], ["S_WEBSITE_AVAILABILITY", "S_REGIONAL_FAILOVER"]],
  ["workflow", ["Microsoft.ServiceBus/namespaces"], ["S_ASYNC_WORK"]],
  ["data", ["Microsoft.EventHub/namespaces"], ["S_DATA_INGESTION"]],
] as const)("offers only supported %s pattern candidates", (workload, types, expected) => {
  expect(scenarioMatches(questionGraph.nodes, new Set(types), workload).map(node => node.id)).toEqual(expected);
});

test("a possible scenario is not a required outcome path", () => {
  for (const outcome of questionGraph.nodes.filter(node => node.kind === "outcome")) {
    const path = pathNodeIds(questionGraph, outcome.id);
    expect(questionGraph.nodes.some(node => node.kind === "scenario" && path.has(node.id)), outcome.id).toBe(false);
  }
});

const suggestionCases = questionGraph.edges.flatMap(edge => {
  const outcome = questionGraph.nodes.find(node => node.id === edge.source);
  const scenario = questionGraph.nodes.find(node => node.id === edge.target);
  if (edge.relation !== "suggests" || outcome?.kind !== "outcome" || scenario?.kind !== "scenario") return [];
  return questionGraph.workloadClasses
    .filter(workload => (!outcome.workloadClasses || outcome.workloadClasses.includes(workload.id)) &&
      scenario.workloadClasses.includes(workload.id))
    .map(workload => [outcome.id, scenario.id, workload.id] as const);
});

test.each(suggestionCases)("the %s suggestion %s is compatible with %s", (outcome, scenario, workload) => {
  const types = new Set(questionGraph.resources.map(resource => resource.type));
  expect(outcomeMatches(questionGraph.nodes, types, workload).some(node => node.id === outcome)).toBe(true);
  expect(scenarioMatches(questionGraph.nodes, types, workload).some(node => node.id === scenario)).toBe(true);
});

test.each([
  ["ai", "O_GROUNDED_AI", "F_RUN_BATCH"],
  ["batch", "O_FINISH_BATCH", "F_AI_ANSWER"],
] as const)("the %s scoped map for %s excludes %s", (workload, outcomeId, unrelated) => {
  const types = new Set(questionGraph.resources.map(resource => resource.type));
  const roots = [outcomeId, ...scenarioMatches(questionGraph.nodes, types, workload).map(node => node.id)];
  expect(scopedGraph(questionGraph, roots, types).nodes.some(node => node.id === unrelated)).toBe(false);
});

test("key user transactions reach their abstract flow without requiring a scenario", () => {
  const path = pathNodeIds(questionGraph, "O_COMPLETE_TRANSACTION", new Set());
  expect(path.has("F_COMPLETE_TRANSACTION")).toBe(true);
  expect(questionGraph.nodes.some(node => node.kind === "scenario" && path.has(node.id))).toBe(false);
});

test("grounded answers do not ask for a different AI outcome", () => {
  const path = pathNodeIds(questionGraph, "O_GROUNDED_AI", new Set());
  expect(path.has("Q_AI_RETRIEVAL")).toBe(true);
  expect(path.has("Q_AI_FRESHNESS")).toBe(true);
  const freshness = questionGraph.nodes.find(node => node.id === "Q_AI_FRESHNESS");
  expect(freshness?.kind === "question" && freshness.question.widget.type).toBe("number");
  expect(freshness?.kind === "question" && freshness.dependsOn).toEqual(["Q_AI_RETRIEVAL"]);
  expect(["Q_AI_OUTCOME", "Q_AI_FILTER", "Q_AI_THROTTLE"].some(id => path.has(id))).toBe(false);
});

test("scenario paths exclude unselected resources and their dependent branches", () => {
  const path = pathNodeIds(questionGraph, "S_WEBSITE_AVAILABILITY", new Set(["Microsoft.Web/sites"]));
  for (const id of ["C_EDGE", "R_EDGE", "C_DATA", "R_DATA", "C_OBSERVABILITY", "R_OBSERVABILITY", "Q_CACHE_ROLE"]) {
    expect(path.has(id), id).toBe(false);
  }
  expect(path.has("R_WEB")).toBe(true);
});

test("the SQL outcome asks for a resource and its visibility policy", () => {
  const path = pathNodeIds(questionGraph, "O_AZURE_SQL_AVAILABILITY", new Set(["Microsoft.Sql/servers/databases"]));
  const plan = questionPlan(questionGraph, path);
  expect(plan.activeRound.map(node => node.id)).toContain("Q_SQL_RESOURCE");
  expect(plan.blockedBy.Q_SQL_VISIBILITY).toContain("Q_SQL_RESOURCE");
});

test.each([
  ["an outcome requiring a scenario", "O_FINISH_JOBS", "S_ASYNC_WORK", "requires"],
  ["a scenario inferring an outcome", "S_ASYNC_WORK", "O_FINISH_JOBS", "suggests"],
] as const)("the runtime rejects %s", (_name, source, target, relation) => {
  const invalid = {
    ...questionGraph,
    edges: [...questionGraph.edges, { id: "invalid-outcome-scenario", source, target, relation }],
  };
  expect(() => parseQuestionGraph(invalid)).toThrow("schema 2.0.0");
});

test.each([
  ["an unknown workload class", { workloadClasses: ["missing"] }],
  ["an unknown required resource type", { resourceRequirements: [{ label: "missing", anyOf: ["Missing/type"] }] }],
  ["scenario-only trigger metadata", { triggerTypes: ["Microsoft.Web/sites"] }],
] as const)("the runtime rejects %s on an outcome", (_name, metadata) => {
  const invalid = {
    ...questionGraph,
    nodes: questionGraph.nodes.map(node =>
      node.id === "O_WEBSITE_AVAILABLE" ? { ...node, ...metadata } : node),
  };
  expect(() => parseQuestionGraph(invalid)).toThrow("schema 2.0.0");
});

test.each([
  ["no trigger types", { triggerTypes: [] }],
  ["a trigger outside its requirements", { triggerTypes: ["Microsoft.Sql/servers/databases"] }],
  ["an unknown workload", { workloadClasses: ["missing"] }],
] as const)("the runtime rejects a scenario with %s", (_name, metadata) => {
  const invalid = {
    ...questionGraph,
    nodes: questionGraph.nodes.map(node => node.id === "S_ASYNC_WORK" ? { ...node, ...metadata } : node),
  };
  expect(() => parseQuestionGraph(invalid)).toThrow("schema 2.0.0");
});

test("the runtime rejects duplicate architecture choices within a workload class", () => {
  const first = questionGraph.workloadClasses[0]!;
  const invalid = {
    ...questionGraph,
    workloadClasses: [
      { ...first, architectures: [first.architectures[0], first.architectures[0]] },
      ...questionGraph.workloadClasses.slice(1),
    ],
  };
  expect(() => parseQuestionGraph(invalid)).toThrow("schema 2.0.0");
});

test("the runtime rejects conflicting equivalent decision domains", () => {
  const original = questionGraph.nodes.find(node => node.id === "Q_CRITICAL_ROUTE");
  if (!original || original.kind !== "question") throw new Error("Missing critical-result question");
  const invalid = {
    ...questionGraph,
    nodes: [...questionGraph.nodes, {
      ...original,
      id: "Q_CONFLICT",
      question: { ...original.question, id: "Q_CONFLICT", widget: { type: "boolean" } },
    }],
  };
  expect(() => parseQuestionGraph(invalid)).toThrow(/conflicting equivalent decisions/);
});

test("the graph rejects question dependency cycles", () => {
  const cyclic: QuestionGraph = {
    ...questionGraph,
    nodes: questionGraph.nodes.map(node => {
      if (node.id === "Q_ALERT_PLACEMENT") return { ...node, dependsOn: ["Q_ALERT_STATES"] };
      return node;
    }),
  };
  expect(() => parseQuestionGraph(cyclic)).toThrow("schema 2.0.0");
});

test.each([
  ["single select without options", { type: "single_select" }],
  ["single select with string options", { type: "single_select", options: ["One"] }],
  ["boolean with select fields", { type: "boolean", options: [] }],
  ["resource with a relative scope", { type: "select_resource", scope: "resource-groups/one" }],
] as const)("the runtime rejects a %s widget shape", (_name, widget) => {
  const invalid = {
    ...questionGraph,
    nodes: questionGraph.nodes.map(node =>
      node.kind === "question" && node.id === "Q_CRITICAL_ROUTE"
        ? { ...node, question: { ...node.question, widget } }
        : node),
  };
  expect(() => parseQuestionGraph(invalid)).toThrow("schema 2.0.0");
});

test.each([
  ["inverted numeric bounds", { type: "number", min: 10, max: 1 }],
  ["numeric proposal outside bounds", { type: "number", min: 1, max: 5, proposed: 6 }],
  ["proposal outside options", { type: "single_select", options: [{ value: "a", label: "A" }], proposed: "b" }],
  ["duplicate options", { type: "single_select", options: [{ value: "a", label: "A" }, { value: "a", label: "Again" }] }],
  ["invalid multi-select proposal", { type: "multi_select", options: [{ value: "a", label: "A" }], proposed: ["b"] }],
] as const)("the runtime rejects %s", (_name, widget) => {
  const invalid = {
    ...questionGraph,
    nodes: questionGraph.nodes.map(node => node.id === "Q_CRITICAL_ROUTE" && node.kind === "question"
      ? { ...node, proposalMode: "proposed" in widget ? "prefill" : "none", question: { ...node.question, widget } }
      : node),
  };
  expect(() => parseQuestionGraph(invalid)).toThrow("schema 2.0.0");
});

test.each([
  ["missing answer", { type: "boolean" }, undefined],
  ["wrong answer type", { type: "boolean" }, "yes"],
  ["number outside bounds", { type: "number", min: 1, max: 5 }, 6],
  ["answer outside options", { type: "single_select", options: [{ value: "a", label: "A" }] }, "b"],
  ["resource with wrong type", { type: "select_resource", resource_types: ["Microsoft.Sql/servers/databases"] },
    "/subscriptions/s/resourceGroups/g/providers/Microsoft.Storage/storageAccounts/a"],
] as const)("the runtime rejects an answered question with %s", (_name, widget, answerValue) => {
  const invalid = {
    ...questionGraph,
    nodes: questionGraph.nodes.map(node => node.id === "Q_CRITICAL_ROUTE" && node.kind === "question"
      ? { ...node, answerState: "answered", answerValue, question: { ...node.question, widget } }
      : node),
  };
  expect(() => parseQuestionGraph(invalid)).toThrow("schema 2.0.0");
});

test.each([
  ["boolean", { type: "boolean" }, true],
  ["bounded number", { type: "number", min: 1, max: 5 }, 5],
  ["allowed option", { type: "single_select", options: [{ value: "a", label: "A" }] }, "a"],
  ["other option", { type: "single_select", options: [{ value: "a", label: "A" }], allow_other: true }, "other"],
  ["scoped resource", { type: "select_resource", resource_types: ["Microsoft.Sql/servers/databases"], scope: "/subscriptions/s/resourceGroups/g" },
    "/subscriptions/s/resourceGroups/g/providers/Microsoft.Sql/servers/s/databases/d"],
] as const)("the runtime accepts a valid %s answer", (_name, widget, answerValue) => {
  const valid = {
    ...questionGraph,
    nodes: questionGraph.nodes.map(node => node.id === "Q_CRITICAL_ROUTE" && node.kind === "question"
      ? { ...node, answerState: "answered", answerValue, question: { ...node.question, widget } }
      : node),
  };
  expect(() => parseQuestionGraph(valid)).not.toThrow();
});

test("the runtime requires each resource sample name", () => {
  const invalid = {
    ...questionGraph,
    resources: questionGraph.resources.map((resource, index) =>
      index === 0 ? { id: resource.id, name: resource.name, type: resource.type } : resource),
  };
  expect(() => parseQuestionGraph(invalid)).toThrow("schema 2.0.0");
});

test("every scenario path contains its question prerequisites", () => {
  const index = new Map(questionGraph.nodes.map(node => [node.id, node]));
  for (const root of questionGraph.nodes.filter(node => node.kind === "outcome" || node.kind === "scenario")) {
    const path = pathNodeIds(questionGraph, root.id);
    for (const node of questionGraph.nodes) {
      if (node.kind !== "question" || !path.has(node.id)) continue;
      for (const dependency of node.dependsOn) {
        if (index.get(dependency)?.kind === "question") {
          expect(path.has(dependency), `${root.id}: ${node.id} -> ${dependency}`).toBe(true);
        }
      }
    }
  }
});

test.each([
  ["O_COMPLETE_TRANSACTION", "website"],
  ["S_REGIONAL_FAILOVER", "transaction"],
] as const)("the %s active frontier has no %s-specific wording", (rootId, unrelatedScope) => {
  const plan = questionPlan(questionGraph, pathNodeIds(questionGraph, rootId));
  expect(plan.activeRound.map(node => node.question.question).join(" ").toLowerCase()).not.toContain(unrelatedScope);
});

test("unread Reader evidence starts unknown rather than fabricated observed", () => {
  const evidence = questionGraph.nodes.filter(node => node.kind === "evidence");
  expect(evidence.length).toBeGreaterThanOrEqual(8);
  expect(evidence.every(node => node.evidenceState === "unknown" && node.confidence !== "observed")).toBe(true);
});

test("the unavailable-workload outcome includes the alert question frontier", () => {
  const path = pathNodeIds(questionGraph, "O_WEBSITE_AVAILABLE");
  const plan = questionPlan(questionGraph, path);
  expect(plan.activeRound.map(node => node.question.id)).toEqual([
    "Q_CRITICAL_ROUTE",
    "Q_HEALTH_OBJECTIVE",
  ]);
  expect(plan.backlog.map(node => node.question.id)).toContain("Q_HEALTH_OBJECTIVE");
  expect(plan.blocked.map(node => node.question.id)).toEqual(expect.arrayContaining([
    "Q_ALERT_STATES",
    "Q_DEPENDENCY_TOPOLOGY",
    "Q_IMPACT",
    "Q_ALERT_PLACEMENT",
    "Q_ALERT_SEVERITY",
    "Q_ALERT_RECIPIENT",
  ]));
  expect(plan.suppressed.map(node => node.question.id)).toContain("Q_SIGNAL_WINDOW");
});

test("alert placement waits for named flow, topology and impact", () => {
  const path = pathNodeIds(questionGraph, "O_WEBSITE_AVAILABLE", new Set());
  const answered: QuestionGraph = {
    ...questionGraph,
    nodes: questionGraph.nodes.map(node => node.kind === "question" && ["Q_CRITICAL_ROUTE", "Q_DEPENDENCY_TOPOLOGY"].includes(node.id)
      ? {
        ...node,
        answerState: "answered",
        answerValue: node.id === "Q_CRITICAL_ROUTE" ? "user-transaction" : ["compute"],
      }
      : node),
  };
  const plan = questionPlan(answered, path);
  expect(plan.ready.map(node => node.id)).toContain("Q_IMPACT");
  expect(plan.blockedBy.Q_ALERT_PLACEMENT).toContain("Q_IMPACT");
  const impactAnswered: QuestionGraph = {
    ...answered,
    nodes: answered.nodes.map(node => node.kind === "question" && node.id === "Q_IMPACT"
      ? { ...node, answerState: "answered", answerValue: "standard" }
      : node),
  };
  expect(questionPlan(impactAnswered, path).ready.map(node => node.id)).toContain("Q_ALERT_PLACEMENT");
});

test("existing-alert disposition waits for complete alert inventory on a scenario", () => {
  const path = pathNodeIds(questionGraph, "S_WEBSITE_AVAILABILITY", new Set(["Microsoft.Web/sites"]));
  const plan = questionPlan(questionGraph, path);
  expect(plan.blockedBy.Q_EXISTING_RULE).toContain("E_ALERT_INVENTORY");

  const inventoryAbsent: QuestionGraph = {
    ...questionGraph,
    nodes: questionGraph.nodes.map(node =>
      node.id === "E_ALERT_INVENTORY" ? { ...node, evidenceState: "absent", resolution: "available" } : node),
  };
  const withoutRules = questionPlan(inventoryAbsent, path);
  expect(withoutRules.backlog.some(node => node.id === "Q_EXISTING_RULE")).toBe(false);
  expect(withoutRules.suppressed.some(node => node.id === "Q_EXISTING_RULE")).toBe(true);
});
