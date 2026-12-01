import { questionGraph } from "./data";
import {
  decisionTrace, outcomeMatches, pathNodeIds, questionPlan, scenarioMatches, scenarioState, tailoredQuestions,
  projectQuestionView, questionStatuses, scopedGraph, withDryRunAnswers,
} from "./model";
import type { EvidenceState, GraphNode, QuestionGraph, QuestionNode, ScenarioNode } from "./types";

const scenario = (id: string, requirements: string[], priority = 50): ScenarioNode => ({
  id,
  kind: "scenario",
  title: id,
  summary: id,
  description: id,
  sourceClass: "research",
  resolution: "proposed",
  confidence: "inferred",
  priority,
  tags: [],
  workloadClasses: ["interactive", "api"],
  triggerTypes: requirements,
  resourceRequirements: requirements.map(type => ({ label: type, anyOf: [type] })),
});

const node = (id: string, kind: Exclude<GraphNode["kind"], "scenario" | "question">): GraphNode => ({
  id, kind, title: id, summary: id, description: id, sourceClass: "research",
  resolution: "open", confidence: "inferred", priority: 40, tags: [],
});

const question = (id: string, changes: Partial<QuestionNode> = {}): QuestionNode => ({
  id,
  title: id,
  summary: id,
  description: id,
  sourceClass: "user",
  resolution: "open",
  confidence: "proposed",
  priority: 40,
  tags: [],
  kind: "question",
  decisionKey: id,
  dependsOn: [],
  resolutionChannel: "user",
  answerState: "unanswered",
  proposalMode: "none",
  priorityFactors: { decisionImpact: 3, downstreamGain: 3, uncertainty: 3, answerBurden: 2 },
  question: { id: `Q_${id}`, gap_refs: [`G_${id}`], question: `${id}?`, rationale: id, widget: { type: "boolean" } },
  ...changes,
});

const graph = (): QuestionGraph => ({
  schema_version: "2.0.0",
  title: "Test graph",
  summary: "Test graph",
  workloadClasses: [],
  resources: [],
  nodes: [
    node("outcome", "outcome"),
    node("flow", "flow"),
    question("question"),
    scenario("regional", ["web", "db", "edge"]),
  ],
  edges: [
    { id: "outcome-flow", source: "outcome", target: "flow", relation: "requires" },
    { id: "flow-question", source: "flow", target: "question", relation: "details" },
  ],
  research: [],
});

test.each([
  { selected: [], state: "explore" },
  { selected: ["web"], state: "candidate" },
  { selected: ["web", "db", "edge"], state: "ready" },
])("matches a scenario as $state", ({ selected, state }) => {
  expect(scenarioState(scenario("regional", ["web", "db", "edge"]), new Set(selected))).toBe(state);
});

test("path traversal reaches transitive questions and stops at unrelated nodes", () => {
  const data = graph();
  expect([...pathNodeIds(data, "outcome")]).toEqual(["outcome", "flow", "question"]);
  expect(tailoredQuestions(data, pathNodeIds(data, "outcome")).map(item => item.question.id)).toEqual(["Q_question"]);
});

test.each([
  [[], false],
  [["web"], true],
] as const)("traverses a resource-specific branch only for selected types %j", (selected, expected) => {
  const data = graph();
  const resource: GraphNode = { ...node("web-resource", "resource"), kind: "resource", resourceTypes: ["web"] };
  const branch: GraphNode = { ...node("web-component", "component"), kind: "component", resourceTypes: ["web"] };
  const extended: QuestionGraph = {
    ...data,
    nodes: [...data.nodes, branch, resource, question("web-question")],
    edges: [...data.edges,
      { id: "flow-web", source: "flow", target: "web-component", relation: "requires" },
      { id: "web-resource", source: "web-component", target: "web-resource", relation: "requires" },
      { id: "web-question", source: "web-component", target: "web-question", relation: "answers" }],
  };
  const path = pathNodeIds(extended, "outcome", new Set(selected));
  expect(path.has("web-resource")).toBe(expected);
  expect(path.has("web-question")).toBe(expected);
});

test("scenario matching ranks matching patterns without showing unrelated patterns", () => {
  const data = {
    ...graph(),
    nodes: [scenario("explore", ["cache"]), scenario("candidate", ["web", "cache"]), scenario("ready", ["web", "db"])],
  };
  expect(scenarioMatches(data.nodes, new Set(["web", "db"]), "interactive").map(item => item.id)).toEqual(["ready", "candidate"]);
});

test.each([
  { workload: "interactive", selected: [], expected: ["generic", "website"] },
  { workload: "api", selected: ["db"], expected: ["generic", "azure"] },
  { workload: "api", selected: ["db", "edge"], expected: ["generic", "azure", "multi"] },
  { workload: "workflow", selected: ["db", "cdn"], expected: ["generic", "azure", "multi"] },
])("offers only compatible outcomes for $workload and $selected", ({ workload, selected, expected }) => {
  const data = [
    { ...node("generic", "outcome"), kind: "outcome" as const },
    { ...node("website", "outcome"), kind: "outcome" as const, workloadClasses: ["interactive"] },
    { ...node("azure", "outcome"), kind: "outcome" as const, resourceRequirements: [{ label: "database", anyOf: ["db"] }] },
    { ...node("multi", "outcome"), kind: "outcome" as const, resourceRequirements: [
      { label: "database", anyOf: ["db"] },
      { label: "entry", anyOf: ["edge", "cdn"] },
    ] },
  ];
  expect(outcomeMatches(data, new Set(selected), workload).map(item => item.id)).toEqual(expected);
});

test("traces only paths to the active decisions and their real prerequisites", () => {
  const data = graph();
  const first = question("first", { dependsOn: ["evidence"] });
  const evidence = { ...node("evidence", "evidence"), evidenceState: "observed" as const };
  const other = question("other");
  const extended: QuestionGraph = {
    ...data,
    nodes: [...data.nodes, first, other, evidence],
    edges: [
      ...data.edges,
      { id: "flow-first", source: "flow", target: "first", relation: "answers" },
      { id: "flow-other", source: "flow", target: "other", relation: "answers" },
    ],
  };
  const trace = decisionTrace(extended, "outcome", [first]);
  expect([...trace.nodes].sort()).toEqual(["evidence", "first", "flow", "outcome"]);
  expect(trace.edges.map(edge => [edge.source, edge.target])).toEqual(expect.arrayContaining([
    ["outcome", "flow"],
    ["evidence", "first"],
  ]));
});

test("keeps blocked decisions and their prerequisite edges in the trace", () => {
  const data = graph();
  const first = question("first");
  const later = question("later", { dependsOn: ["first"] });
  const extended: QuestionGraph = {
    ...data,
    nodes: [...data.nodes, first, later],
    edges: [...data.edges,
      { id: "flow-first", source: "flow", target: "first", relation: "answers" },
      { id: "flow-later", source: "flow", target: "later", relation: "answers" }],
  };
  const trace = decisionTrace(extended, "outcome", [first, later]);
  expect(trace.nodes.has("later")).toBe(true);
  expect(trace.edges.some(edge => edge.source === "first" && edge.target === "later")).toBe(true);
});

test.each([
  "S_WEBSITE_AVAILABILITY",
  "S_REGIONAL_FAILOVER",
] as const)("every %s trace node is reachable from its root", root => {
  const resources = new Set(questionGraph.resources.map(resource => resource.type));
  const scoped = scopedGraph(questionGraph, [root], resources);
  const path = pathNodeIds(scoped, root, resources);
  const plan = questionPlan(scoped, path);
  const trace = decisionTrace(scoped, root, [...plan.backlog, ...plan.suppressed]);
  const reachable = new Set<string>([root]);
  for (let changed = true; changed;) {
    changed = false;
    for (const edge of trace.edges) {
      if (reachable.has(edge.source) && !reachable.has(edge.target)) {
        reachable.add(edge.target);
        changed = true;
      }
    }
  }
  expect([...trace.nodes].filter(id => !reachable.has(id))).toEqual([]);
});

test.each([
  ["no resource types", []],
  ["website resource types", questionGraph.resources.filter(resource =>
    ["Microsoft.Web/sites", "Microsoft.Cdn/profiles", "Microsoft.Cache/Redis"].includes(resource.type))
    .map(resource => resource.type)],
  ["all resource types", [...new Set(questionGraph.resources.map(resource => resource.type))]],
] as const)("decision traces keep every edge and visible node connected for %s", (_name, types) => {
  const selected = new Set(types);
  for (const workload of questionGraph.workloadClasses) {
    const roots = [
      ...outcomeMatches(questionGraph.nodes, selected, workload.id),
      ...scenarioMatches(questionGraph.nodes, selected, workload.id),
    ];
    for (const root of roots) {
      const scoped = scopedGraph(questionGraph, [root.id], selected);
      const path = pathNodeIds(scoped, root.id, selected);
      const plan = questionPlan(scoped, path);
      const trace = decisionTrace(scoped, root.id, [...plan.backlog, ...plan.suppressed]);
      expect(trace.edges.filter(edge =>
        !trace.nodes.has(edge.source) || !trace.nodes.has(edge.target))).toEqual([]);
      const reachable = new Set([root.id]);
      const visibleEdges = trace.edges.filter(edge =>
        trace.nodes.has(edge.source) && trace.nodes.has(edge.target));
      for (let changed = true; changed;) {
        changed = false;
        for (const edge of visibleEdges) {
          if (reachable.has(edge.source) && !reachable.has(edge.target)) {
            reachable.add(edge.target);
            changed = true;
          }
        }
      }
      expect([...trace.nodes].filter(id => !reachable.has(id))).toEqual([]);
    }
  }
});

test.each([
    ["answered", { state: "answered", value: true } as const, true],
    ["unknown", { state: "unknown" } as const, false],
    ["declined", { state: "declined" } as const, false],
  ] as const)("a dry-run %s prerequisite resolves dependants only when answered", (_name, answer, resolved) => {
    const data = graph();
    const prerequisite = question("prerequisite");
    const dependent = question("dependent", { dependsOn: [prerequisite.id] });
    const extended: QuestionGraph = {
      ...data,
      nodes: [...data.nodes, prerequisite, dependent],
      edges: [
        ...data.edges,
        { id: "flow-prerequisite", source: "flow", target: prerequisite.id, relation: "details" },
        { id: "flow-dependent", source: "flow", target: dependent.id, relation: "details" },
      ],
    };
    const runtime = withDryRunAnswers(extended, { [prerequisite.id]: answer });
    const plan = questionPlan(runtime, pathNodeIds(runtime, "outcome"));
    expect(plan.ready.some(node => node.id === dependent.id)).toBe(resolved);
    expect(plan.blocked.some(node => node.id === dependent.id)).toBe(!resolved);
  });

  test("dry-run answers leave static priority order unchanged for unrelated questions", () => {
    const data = graph();
    const prerequisite = question("prerequisite", {
      priorityFactors: { decisionImpact: 5, downstreamGain: 5, uncertainty: 5, answerBurden: 1 },
    });
    const first = question("first", { dependsOn: [prerequisite.id] });
    const unrelated = question("unrelated", {
      priorityFactors: { decisionImpact: 2, downstreamGain: 2, uncertainty: 2, answerBurden: 1 },
    });
    const extended: QuestionGraph = {
      ...data,
      nodes: [...data.nodes, prerequisite, first, unrelated],
      edges: [
        ...data.edges,
        { id: "flow-prerequisite", source: "flow", target: prerequisite.id, relation: "details" },
        { id: "flow-first", source: "flow", target: first.id, relation: "details" },
        { id: "flow-unrelated", source: "flow", target: unrelated.id, relation: "details" },
      ],
    };
    const before = questionPlan(extended, pathNodeIds(extended, "outcome")).blocked.map(node => node.id);
    const after = questionPlan(
      withDryRunAnswers(extended, { [prerequisite.id]: { state: "answered", value: true } }),
      pathNodeIds(extended, "outcome"),
    ).backlog.map(node => node.id);
    expect(before).toContain(first.id);
    expect(after.indexOf(unrelated.id)).toBeGreaterThan(-1);
    expect(after.filter(id => id === unrelated.id || id === first.id)).toEqual([first.id, unrelated.id]);
  });

test("plans at most three dependency-ready questions and retains blocked work", () => {
  const data = graph();
  const ready = question("ready", {
    priorityFactors: { decisionImpact: 5, downstreamGain: 5, uncertainty: 5, answerBurden: 1 },
  });
  const blocked = question("blocked", { dependsOn: ["ready"] });
  const extended: QuestionGraph = {
    ...data,
    nodes: [...data.nodes, ready, blocked],
    edges: [
      ...data.edges,
      { id: "flow-ready", source: "flow", target: ready.id, relation: "details" },
      { id: "flow-blocked", source: "flow", target: blocked.id, relation: "details" },
    ],
  };

  const plan = questionPlan(extended, pathNodeIds(extended, "outcome"));
  expect(plan.activeRound.map(item => item.id)).toEqual(["ready", "question"]);
  expect(plan.blocked.map(item => item.id)).toEqual(["blocked"]);
  expect(plan.blockedBy.blocked).toEqual(["ready"]);
});

test("classifies ready questions beyond the active round consistently", () => {
  const data = graph();
  const ready = ["one", "two", "three", "four"].map((id, index) => question(id, {
    priority: 100 - index,
  }));
  const extended: QuestionGraph = {
    ...data,
    nodes: [...data.nodes, ...ready],
    edges: [...data.edges, ...ready.map(item => ({
      id: `flow-${item.id}`,
      source: "flow",
      target: item.id,
      relation: "details" as const,
    }))],
  };
  const path = pathNodeIds(extended, "outcome");
  const plan = questionPlan(extended, path);
  const statuses = questionStatuses(plan, path, extended.nodes);
  expect(plan.activeRound.some(item => item.id === "four")).toBe(false);
  expect(statuses.get("four")).toMatchObject({ state: "ready", label: "Ready", blockers: [] });
});

test("a dry-run answer propagates through duplicate decision identities without conflict", () => {
  const data = graph();
  const first = question("first", { decisionKey: "shared" });
  const duplicate = question("duplicate", { decisionKey: "shared" });
  const dependent = question("dependent", { dependsOn: [first.id] });
  const extended: QuestionGraph = {
    ...data,
    nodes: [...data.nodes, first, duplicate, dependent],
    edges: [
      ...data.edges,
      { id: "flow-first", source: "flow", target: first.id, relation: "details" },
      { id: "flow-duplicate", source: "flow", target: duplicate.id, relation: "details" },
      { id: "flow-dependent", source: "flow", target: dependent.id, relation: "details" },
    ],
  };
  const answered = withDryRunAnswers(extended, { shared: { state: "answered", value: true } });
  const view = projectQuestionView(extended, {
    workloadId: "",
    outcomeId: "",
    focusId: "",
    inspectedId: dependent.id,
    selectedTypes: new Set(),
    showOnlyPath: true,
    dryRunAnswers: { shared: { state: "answered", value: true } },
  });
  expect(answered.nodes.filter(node => node.kind === "question" && node.decisionKey === "shared")
    .every(node => node.kind === "question" && node.answerState === "answered")).toBe(true);
  expect(view.plan.ready.some(node => node.id === dependent.id)).toBe(true);
  expect(view.dryRunAnswers.shared).toEqual({ state: "answered", value: true });
});

test("projection prunes a dry-run answer whose resource-scoped question left the scope", () => {
  const data = graph();
  const resourceQuestion: QuestionNode = {
    ...question("resource-question"),
    decisionKey: "resource.scope",
    resourceTypes: ["db"],
  };
  const extended: QuestionGraph = {
    ...data,
    resources: [{
      id: "db",
      name: "Database",
      type: "db",
      sampleName: "db",
    }],
    nodes: [...data.nodes, resourceQuestion],
    edges: [...data.edges, { id: "flow-resource", source: "flow", target: resourceQuestion.id, relation: "details" }],
  };
  const view = projectQuestionView(extended, {
    workloadId: "",
    outcomeId: "",
    focusId: "",
    inspectedId: "",
    selectedTypes: new Set(),
    showOnlyPath: false,
    dryRunAnswers: { "resource.scope": { state: "answered", value: true } },
  });
  expect(view.dryRunAnswers).toEqual({});
});

test.each([
  ["answered", { answerState: "answered" }],
  ["unknown", { answerState: "unknown" }],
  ["declined", { answerState: "declined" }],
  ["assumption", { sourceClass: "assumption", resolution: "proposed", resolutionChannel: "assumption", proposalMode: "assumption" }],
] as const)("suppresses a %s question", (_name, changes) => {
  const data = graph();
  const extended: QuestionGraph = {
    ...data,
    nodes: [...data.nodes, question("suppressed", changes)],
    edges: [...data.edges, { id: "flow-suppressed", source: "flow", target: "suppressed", relation: "details" }],
  };

  const plan = questionPlan(extended, pathNodeIds(extended, "outcome"));
  expect(plan.backlog.map(item => item.id)).not.toContain("suppressed");
  expect(plan.suppressed.map(item => item.id)).toContain("suppressed");
});

test("deduplicates questions by semantic decision key", () => {
  const data = graph();
  const extended: QuestionGraph = {
    ...data,
    nodes: [
      ...data.nodes,
      question("duplicate-low", { decisionKey: "same-decision", priority: 10 }),
      question("duplicate-high", { decisionKey: "same-decision", priority: 80 }),
    ],
    edges: [
      ...data.edges,
      { id: "flow-duplicate-low", source: "flow", target: "duplicate-low", relation: "details" },
      { id: "flow-duplicate-high", source: "flow", target: "duplicate-high", relation: "details" },
    ],
  };

  const plan = questionPlan(extended, pathNodeIds(extended, "outcome"));
  expect(plan.backlog.filter(item => item.decisionKey === "same-decision").map(item => item.id)).toEqual(["duplicate-high"]);
  expect(plan.backlog.find(item => item.id === "duplicate-high")?.question.gap_refs).toEqual([
    "G_duplicate-high",
    "G_duplicate-low",
  ]);
});

test("merges prerequisites and absent-evidence suppressors for equivalent in-path questions", () => {
  const data = graph();
  const extended: QuestionGraph = {
    ...data,
    nodes: [
      ...data.nodes,
      { ...node("evidence", "evidence"), kind: "evidence", evidenceState: "unknown" },
      question("duplicate-high", { decisionKey: "shared", priority: 100 }),
      question("duplicate-low", { decisionKey: "shared", priority: 10, dependsOn: ["evidence"], suppressedByAbsentEvidence: ["evidence"] }),
    ],
  };
  const plan = questionPlan(extended, new Set(["duplicate-high", "duplicate-low", "evidence"]));
  expect(plan.blockedBy["duplicate-high"]).toEqual(["evidence"]);
  expect(plan.blocked[0]?.suppressedByAbsentEvidence).toEqual(["evidence"]);
});

test("an absent suppressor on an unrelated path does not suppress the current decision", () => {
  const data = graph();
  const extended: QuestionGraph = {
    ...data,
    nodes: [
      ...data.nodes,
      { ...node("absent", "evidence"), kind: "evidence", evidenceState: "absent", resolution: "available" },
      question("current", { decisionKey: "shared" }),
      question("other-scope", { decisionKey: "shared", suppressedByAbsentEvidence: ["absent"] }),
    ],
  };
  const plan = questionPlan(extended, new Set(["current"]));
  expect(plan.ready.map(item => item.id)).toContain("current");
});

test("rejects equivalent decisions with incompatible answer domains", () => {
  const data = graph();
  const first = question("first", { decisionKey: "shared" });
  const second = question("second", {
    decisionKey: "shared",
    question: { ...first.question, id: "Q_second", widget: { type: "text" } },
  });
  expect(() => questionPlan({ ...data, nodes: [...data.nodes, first, second] }, new Set(["first", "second"])))
    .toThrow(/answer domain/i);
});

test.each(["answered", "unknown", "declined"] as const)(
  "a lower-priority %s duplicate suppresses the equivalent open decision",
  answerState => {
    const data = graph();
    const extended: QuestionGraph = {
      ...data,
      nodes: [
        ...data.nodes,
        question("duplicate-terminal", {
          decisionKey: "same-decision",
          answerState,
          priority: 10,
        }),
        question("duplicate-open", {
          decisionKey: "same-decision",
          priority: 100,
        }),
      ],
      edges: [
        ...data.edges,
        { id: "flow-duplicate-terminal", source: "flow", target: "duplicate-terminal", relation: "details" },
        { id: "flow-duplicate-open", source: "flow", target: "duplicate-open", relation: "details" },
      ],
    };

    const plan = questionPlan(extended, pathNodeIds(extended, "outcome"));
    expect(plan.backlog.some(item => item.decisionKey === "same-decision")).toBe(false);
    expect(plan.suppressed.filter(item => item.decisionKey === "same-decision")).toHaveLength(2);
  },
);

test("an answered equivalent satisfies dependencies that reference a duplicate node", () => {
  const data = graph();
  const extended: QuestionGraph = {
    ...data,
    nodes: [
      ...data.nodes,
      question("answered", { decisionKey: "shared", answerState: "answered", priority: 10 }),
      question("duplicate", { decisionKey: "shared", priority: 100 }),
      question("dependent", { dependsOn: ["duplicate"] }),
    ],
    edges: [
      ...data.edges,
      { id: "flow-answered", source: "flow", target: "answered", relation: "details" },
      { id: "flow-duplicate", source: "flow", target: "duplicate", relation: "details" },
      { id: "flow-dependent", source: "flow", target: "dependent", relation: "details" },
    ],
  };

  const plan = questionPlan(extended, pathNodeIds(extended, "outcome"));
  expect(plan.ready.map(item => item.id)).toContain("dependent");
  expect(plan.blockedBy.dependent).toBeUndefined();
});

test.each(["unknown", "declined"] as const)(
  "an %s prerequisite suppresses its prompt without satisfying dependants",
  answerState => {
    const data = graph();
    const extended: QuestionGraph = {
      ...data,
      nodes: [
        ...data.nodes,
        question("prerequisite", { answerState }),
        question("dependent", { dependsOn: ["prerequisite"] }),
      ],
      edges: [
        ...data.edges,
        { id: "flow-prerequisite", source: "flow", target: "prerequisite", relation: "details" },
        { id: "prerequisite-dependent", source: "prerequisite", target: "dependent", relation: "details" },
      ],
    };

    const plan = questionPlan(extended, pathNodeIds(extended, "outcome"));
    expect(plan.suppressed.map(item => item.id)).toContain("prerequisite");
    expect(plan.blockedBy.dependent).toEqual(["prerequisite"]);
  },
);

test.each([
  ["observed", true],
  ["absent", true],
  ["denied", false],
  ["unsupported", false],
  ["unknown", false],
] as const)("treats %s Reader evidence as %s for dependency readiness", (evidenceState, satisfied) => {
  const data = graph();
  const prerequisite: GraphNode = {
    ...node("reader-evidence", "evidence"),
    sourceClass: "reader",
    resolution: "available",
    evidenceState: evidenceState as EvidenceState,
  };
  const extended: QuestionGraph = {
    ...data,
    nodes: [...data.nodes, prerequisite, question("dependent", { dependsOn: ["reader-evidence"] })],
    edges: [
      ...data.edges,
      { id: "flow-reader", source: "flow", target: "reader-evidence", relation: "details" },
      { id: "flow-dependent", source: "flow", target: "dependent", relation: "details" },
    ],
  };

  const plan = questionPlan(extended, pathNodeIds(extended, "outcome"));
  expect(plan.ready.some(item => item.id === "dependent")).toBe(satisfied);
  expect(plan.blocked.some(item => item.id === "dependent")).toBe(!satisfied);
});

test("suppresses a question when linked evidence is completely absent", () => {
  const data = graph();
  const prerequisite: GraphNode = {
    ...node("reader-evidence", "evidence"),
    sourceClass: "reader",
    resolution: "available",
    evidenceState: "absent",
  };
  const extended: QuestionGraph = {
    ...data,
    nodes: [
      ...data.nodes,
      prerequisite,
      question("inapplicable", {
        dependsOn: ["reader-evidence"],
        suppressedByAbsentEvidence: ["reader-evidence"],
      }),
    ],
    edges: [
      ...data.edges,
      { id: "flow-reader", source: "flow", target: "reader-evidence", relation: "details" },
      { id: "flow-inapplicable", source: "flow", target: "inapplicable", relation: "details" },
    ],
  };

  const plan = questionPlan(extended, pathNodeIds(extended, "outcome"));
  expect(plan.backlog.some(item => item.id === "inapplicable")).toBe(false);
  expect(plan.suppressed.map(item => item.id)).toContain("inapplicable");
});
