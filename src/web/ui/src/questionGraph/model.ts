import { normalizeQuestionValue } from "./answers";
import type {
  DryRunAnswers,
  GraphEdge,
  GraphNode,
  OutcomeNode,
  QuestionGraph,
  QuestionNode,
  QuestionPlan,
  QuestionViewStatus,
  QuestionWidget,
  ScenarioNode,
  ResourceRequirement,
  UnlockState,
} from "./types";

const PATH_RELATIONS = new Set<GraphEdge["relation"]>(["requires", "measures", "answers", "details"]);

function rankQuestion(left: QuestionNode, right: QuestionNode): number {
  return right.priorityFactors.decisionImpact - left.priorityFactors.decisionImpact ||
    right.priorityFactors.downstreamGain - left.priorityFactors.downstreamGain ||
    right.priorityFactors.uncertainty - left.priorityFactors.uncertainty ||
    left.priorityFactors.answerBurden - right.priorityFactors.answerBurden ||
    right.priority - left.priority ||
    left.question.id.localeCompare(right.question.id);
}

export function pathNodeIds(
  graph: QuestionGraph,
  rootId: string,
  selectedTypes?: ReadonlySet<string>,
): ReadonlySet<string> {
  const index = nodesById(graph);
  const bySource = new Map<string, GraphEdge[]>();
  for (const edge of graph.edges) {
    if (!PATH_RELATIONS.has(edge.relation)) continue;
    const outgoing = bySource.get(edge.source) ?? [];
    outgoing.push(edge);
    bySource.set(edge.source, outgoing);
  }
  const allowed = (id: string, visiting = new Set<string>()): boolean => {
    const node = index.get(id);
    if (!node || visiting.has(id)) return false;
    if (selectedTypes && node.resourceTypes?.length && !node.resourceTypes.some(type => selectedTypes.has(type))) return false;
    if (node.kind !== "question") return true;
    visiting.add(id);
    const result = node.dependsOn.every(dependency => allowed(dependency, visiting));
    visiting.delete(id);
    return result;
  };
  const seen = new Set<string>();
  const pending = [rootId];
  while (pending.length) {
    const id = pending.pop()!;
    if (seen.has(id)) continue;
    if (!allowed(id)) continue;
    seen.add(id);
    for (const edge of bySource.get(id) ?? []) pending.push(edge.target);
  }
  const prerequisites = [...seen];
  for (let cursor = 0; cursor < prerequisites.length; cursor++) {
    const node = index.get(prerequisites[cursor]!);
    if (node?.kind !== "question") continue;
    for (const id of [...node.dependsOn, ...(node.suppressedByAbsentEvidence ?? [])]) {
      if (!seen.has(id) && allowed(id)) {
        seen.add(id);
        prerequisites.push(id);
      }
    }
  }
  return seen;
}

export function scopedGraph(
  graph: QuestionGraph,
  rootIds: readonly string[],
  selectedTypes: ReadonlySet<string>,
): QuestionGraph {
  const ids = new Set(rootIds.flatMap(id => [...pathNodeIds(graph, id, selectedTypes)]));
  return {
    ...graph,
    nodes: graph.nodes.filter(node => ids.has(node.id)),
    edges: graph.edges.filter(edge => ids.has(edge.source) && ids.has(edge.target)),
  };
}

export function scenarioState(node: ScenarioNode, selectedTypes: ReadonlySet<string>): UnlockState {
  const matched = node.resourceRequirements.filter(group => group.anyOf.some(type => selectedTypes.has(type))).length;
  if (matched === node.resourceRequirements.length) return "ready";
  if (matched > 0) return "candidate";
  return "explore";
}

function requirementsMet(requirements: readonly ResourceRequirement[], selectedTypes: ReadonlySet<string>): boolean {
  return requirements.every(group => group.anyOf.some(type => selectedTypes.has(type)));
}

export function outcomeMatches(
  nodes: readonly GraphNode[],
  selectedTypes: ReadonlySet<string>,
  workloadClass: string,
): readonly OutcomeNode[] {
  return nodes.filter((node): node is OutcomeNode =>
    node.kind === "outcome" &&
    (node.workloadClasses === undefined || node.workloadClasses.includes(workloadClass)) &&
    requirementsMet(node.resourceRequirements ?? [], selectedTypes));
}

export function scenarioMatches(
  nodes: readonly GraphNode[],
  selectedTypes: ReadonlySet<string>,
  workloadClass: string,
): ReadonlyArray<ScenarioNode> {
  return nodes
    .filter((node): node is ScenarioNode =>
      node.kind === "scenario" &&
      node.workloadClasses.includes(workloadClass) &&
      node.triggerTypes.some(type => selectedTypes.has(type)) &&
      scenarioState(node, selectedTypes) !== "explore")
    .sort((left, right) => {
      const stateRank: Record<UnlockState, number> = { ready: 0, candidate: 1, explore: 2 };
      const state = stateRank[scenarioState(left, selectedTypes)] - stateRank[scenarioState(right, selectedTypes)];
      return state || right.priority - left.priority || left.title.localeCompare(right.title);
    });
}

export interface DecisionTrace {
  readonly nodes: ReadonlySet<string>;
  readonly edges: readonly GraphEdge[];
  readonly routes: Readonly<Record<string, readonly string[]>>;
}

export function decisionTrace(
  graph: QuestionGraph,
  rootId: string,
  questions: readonly QuestionNode[],
): DecisionTrace {
  const index = nodesById(graph);
  const bySource = new Map<string, GraphEdge[]>();
  for (const edge of graph.edges) {
    if (!PATH_RELATIONS.has(edge.relation)) continue;
    const outgoing = bySource.get(edge.source) ?? [];
    outgoing.push(edge);
    bySource.set(edge.source, outgoing);
  }
  const nodes = new Set<string>();
  const edges = new Map<string, GraphEdge>();
  const routes: Record<string, readonly string[]> = {};
  if (index.has(rootId)) nodes.add(rootId);
  const uniqueQuestions = [...new Map(questions.map(question => [question.id, question])).values()];
  for (const question of uniqueQuestions) {
    const previous = new Map<string, GraphEdge>();
    const visited = new Set([rootId]);
    const pending = [rootId];
    for (let cursor = 0; cursor < pending.length && !visited.has(question.id); cursor++) {
      for (const edge of bySource.get(pending[cursor]!) ?? []) {
        if (visited.has(edge.target)) continue;
        visited.add(edge.target);
        previous.set(edge.target, edge);
        pending.push(edge.target);
      }
    }
    if (visited.has(question.id)) {
      let id = question.id;
      const route = [id];
      const pathEdges: GraphEdge[] = [];
      while (id !== rootId) {
        const edge = previous.get(id)!;
        pathEdges.unshift(edge);
        id = edge.source;
        route.unshift(id);
      }
      routes[question.id] = route;
      if (question.dependsOn.length > 0) {
        const first = pathEdges[0];
        nodes.add(question.id);
        if (first && pathEdges.length > 1) {
          nodes.add(first.source);
          nodes.add(first.target);
          edges.set(first.id, first);
        }
      } else if (pathEdges.length > 2) {
        const first = pathEdges[0]!;
        nodes.add(first.source);
        nodes.add(first.target);
        nodes.add(question.id);
        edges.set(first.id, first);
        edges.set(`folded:${question.id}`, {
          id: `folded:${question.id}`,
          source: first.target,
          target: question.id,
          relation: "details",
          label: `Via ${route.slice(2, -1).map(item => index.get(item)?.title ?? item).join(" → ")}`,
        });
      } else {
        for (const edge of pathEdges) {
          if (!(index.get(edge.source)?.kind === "question" && index.get(edge.target)?.kind === "evidence")) {
            edges.set(edge.id, edge);
          }
          nodes.add(edge.source);
          nodes.add(edge.target);
        }
      }
    } else if (index.has(question.id)) {
      nodes.add(question.id);
    }
    for (const dependency of question.dependsOn) {
      if (!index.has(dependency)) continue;
      nodes.add(dependency);
      const existing = (bySource.get(question.id) ?? []).find(edge => edge.target === dependency);
      const edge: GraphEdge = existing ?? {
        id: `prerequisite:${question.id}:${dependency}`,
        source: dependency,
        target: question.id,
        relation: "requires",
        label: "prerequisite",
      };
      edges.set(edge.id, existing ? { ...existing, source: dependency, target: question.id, label: "prerequisite" } : edge);
    }
  }
  const distinct = new Map<string, GraphEdge>();
  for (const edge of edges.values()) {
    const key = `${edge.source}\u0000${edge.target}`;
    if (!distinct.has(key) || edge.label === "prerequisite") distinct.set(key, edge);
  }
  const routed = [...distinct.values()].filter(edge => nodes.has(edge.source) && nodes.has(edge.target));
  const reachable = new Set([rootId]);
  const pending = [rootId];
  const outgoing = new Map<string, GraphEdge[]>();
  for (const edge of routed) {
    const list = outgoing.get(edge.source) ?? [];
    list.push(edge);
    outgoing.set(edge.source, list);
  }
  while (pending.length) {
    const current = pending.pop()!;
    for (const edge of outgoing.get(current) ?? []) {
      if (reachable.has(edge.target)) continue;
      reachable.add(edge.target);
      pending.push(edge.target);
    }
  }
  if (index.has(rootId)) {
    const pathEdges = new Map(
      graph.edges.map(edge => [`${edge.source}\u0000${edge.target}`, edge] as const),
    );
    for (const route of Object.values(routes)) {
      for (let position = 1; position < route.length; position++) {
        const source = route[position - 1]!;
        const target = route[position]!;
        if (!nodes.has(source) || !nodes.has(target) || !reachable.has(source) || reachable.has(target)) continue;
        const existing = pathEdges.get(`${source}\u0000${target}`);
        routed.push(existing ?? {
          id: `context:${source}:${target}`,
          source,
          target,
          relation: "details",
          label: "context",
        });
        reachable.add(target);
      }
    }
  }
  if (index.has(rootId)) {
    for (const id of nodes) {
      if (id === rootId || reachable.has(id) || !index.has(id)) continue;
      routed.push({
        id: `context:${rootId}:${id}`,
        source: rootId,
        target: id,
        relation: "details",
        label: "context",
      });
      reachable.add(id);
    }
  }
  return {
    nodes,
    edges: routed.filter(edge => nodes.has(edge.source) && nodes.has(edge.target)),
    routes,
  };
}

function isSuppressed(node: QuestionNode, index: ReadonlyMap<string, GraphNode>): boolean {
  return node.resolution === "resolved" ||
    node.answerState !== "unanswered" ||
    node.proposalMode === "assumption" && node.resolutionChannel === "assumption" ||
    (node.suppressedByAbsentEvidence ?? []).some(id => {
      const dependency = index.get(id);
      return dependency?.kind === "evidence" && dependency.evidenceState === "absent";
    });
}

function isSatisfied(node: QuestionNode): boolean {
  if (node.answerState === "unknown" || node.answerState === "declined") return false;
  return node.answerState === "answered" ||
    node.resolution === "resolved" ||
    node.proposalMode === "assumption" && node.resolutionChannel === "assumption";
}

function dependencyIsSatisfied(
  node: GraphNode | undefined,
  satisfiedDecisionKeys: ReadonlySet<string>,
): boolean {
  if (!node) return false;
  if (node.kind === "question") return satisfiedDecisionKeys.has(node.decisionKey);
  if (node.kind === "evidence") {
    return (node.evidenceState === "observed" || node.evidenceState === "absent") &&
      (node.resolution === "resolved" || node.resolution === "available");
  }
  return node.resolution === "resolved" || node.resolution === "available";
}

function answerDomain(widget: QuestionWidget): string {
  if (widget.type === "single_select" || widget.type === "multi_select") {
    return JSON.stringify([widget.type, widget.options.map(option => option.value).sort(), widget.allow_other ?? false]);
  }
  if (widget.type === "number") return JSON.stringify([widget.type, widget.min, widget.max, widget.unit]);
  if (widget.type === "select_resource") return JSON.stringify([widget.type, [...(widget.resource_types ?? [])].sort(), widget.scope]);
  return widget.type;
}

function mergeEquivalentQuestions(nodes: readonly QuestionNode[]): QuestionNode {
  const representative = nodes[0];
  if (!representative) throw new Error("A semantic question group cannot be empty.");
  const equivalents = nodes.slice(1);
  const gapRefs = new Set(representative.question.gap_refs);
  const dependsOn = new Set(representative.dependsOn);
  const suppressors = new Set(representative.suppressedByAbsentEvidence ?? []);
  const domain = answerDomain(representative.question.widget);
  const proposals = new Set(nodes.flatMap(node => {
    const proposed = node.question.widget.proposed;
    return proposed === undefined ? [] : [JSON.stringify(Array.isArray(proposed) ? [...proposed].sort() : proposed)];
  }));
  const terminalStates = new Set(nodes.map(node => node.answerState).filter(state => state !== "unanswered"));
  const answers = new Set(nodes.flatMap(node => node.answerValue === undefined ? [] :
    [JSON.stringify(Array.isArray(node.answerValue) ? [...node.answerValue].sort() : node.answerValue)]));
  if (proposals.size > 1 || terminalStates.size > 1 || answers.size > 1) {
    throw new Error("Equivalent questions have conflicting proposals or answers.");
  }
  for (const node of equivalents) {
    if (answerDomain(node.question.widget) !== domain) throw new Error("Equivalent questions have conflicting answer domains.");
    for (const gapRef of node.question.gap_refs) gapRefs.add(gapRef);
    for (const dependency of node.dependsOn) dependsOn.add(dependency);
    for (const evidence of node.suppressedByAbsentEvidence ?? []) suppressors.add(evidence);
  }
  if (nodes.some(node => dependsOn.has(node.id))) throw new Error("Equivalent questions cannot depend on the same decision.");
  return {
    ...representative,
    dependsOn: [...dependsOn],
    ...(suppressors.size ? { suppressedByAbsentEvidence: [...suppressors] } : {}),
    question: { ...representative.question, gap_refs: [...gapRefs] },
  };
}

export function questionPlan(graph: QuestionGraph, path: ReadonlySet<string>): QuestionPlan {
  const index = nodesById(graph);
  const satisfiedDecisionKeys = new Set(graph.nodes.flatMap(node =>
    node.kind === "question" && path.has(node.id) && isSatisfied(node) ? [node.decisionKey] : []));
  const groups = new Map<string, QuestionNode[]>();
  for (const node of graph.nodes) {
    if (node.kind !== "question" || !path.has(node.id)) continue;
    const group = groups.get(node.decisionKey) ?? [];
    group.push(node);
    groups.set(node.decisionKey, group);
  }

  const canonical = new Map<string, QuestionNode>();
  const suppressed: QuestionNode[] = [];
  for (const [decisionKey, equivalents] of groups) {
    equivalents.sort(rankQuestion);
    const merged = mergeEquivalentQuestions(equivalents);
    if (equivalents.some(node => isSuppressed(node, index)) || isSuppressed(merged, index)) {
      suppressed.push(...equivalents);
      continue;
    }
    const [, ...duplicates] = equivalents;
    canonical.set(decisionKey, merged);
    suppressed.push(...duplicates);
  }

  const ready: QuestionNode[] = [];
  const blocked: QuestionNode[] = [];
  const blockedBy: Record<string, readonly string[]> = {};
  for (const node of canonical.values()) {
    const blockers = node.dependsOn.filter(dependency =>
      !dependencyIsSatisfied(index.get(dependency), satisfiedDecisionKeys));
    if (blockers.length) {
      blocked.push(node);
      blockedBy[node.id] = blockers;
    } else {
      ready.push(node);
    }
  }
  ready.sort(rankQuestion);
  blocked.sort(rankQuestion);
  return {
    backlog: [...ready, ...blocked],
    ready,
    activeRound: ready.slice(0, 3),
    blocked,
    suppressed,
    blockedBy,
  };
}

export function tailoredQuestions(graph: QuestionGraph, path: ReadonlySet<string>): readonly QuestionNode[] {
  return questionPlan(graph, path).backlog;
}

export function nodesById(graph: QuestionGraph): ReadonlyMap<string, GraphNode> {
  return new Map(graph.nodes.map(node => [node.id, node]));
}

export function withDryRunAnswers(graph: QuestionGraph, answers: DryRunAnswers): QuestionGraph {
  return {
    ...graph,
    nodes: graph.nodes.map(node => {
      if (node.kind !== "question") return node;
      const answer = answers[node.decisionKey] ?? answers[node.id];
      if (!answer) return node;
      if (answer.state === "answered") {
        const value = normalizeQuestionValue(node.question.widget, answer.value, graph.resources);
        return value === null ? node : { ...node, answerState: "answered", answerValue: value };
      }
      return (() => {
        const { answerValue: _answerValue, ...withoutValue } = node;
        return { ...withoutValue, answerState: answer.state };
      })();
    }),
  };
}

export function questionStatuses(
  plan: QuestionPlan,
  path: ReadonlySet<string>,
  nodes: readonly GraphNode[],
): ReadonlyMap<string, QuestionViewStatus> {
  const active = new Map(plan.activeRound.map((node, index) => [node.id, index + 1]));
  const ready = new Set(plan.ready.map(node => node.id));
  const blocked = new Set(plan.blocked.map(node => node.id));
  const suppressed = new Set(plan.suppressed.map(node => node.id));
  const status = new Map<string, QuestionViewStatus>();
  for (const node of nodes) {
    if (node.kind !== "question") continue;
    if (!path.has(node.id)) {
      status.set(node.id, { state: "outside", label: "Not in this path", blockers: [] });
    } else if (active.has(node.id)) {
      const order = active.get(node.id)!;
      status.set(node.id, {
        state: "ask-next",
        label: `Ask next · ${order} of ${plan.activeRound.length}`,
        activeOrder: order,
        blockers: [],
      });
    } else if (blocked.has(node.id)) {
      status.set(node.id, {
        state: "waiting",
        label: "Waiting on prerequisites",
        blockers: plan.blockedBy[node.id] ?? [],
      });
    } else if (suppressed.has(node.id)) {
      status.set(node.id, { state: "not-asked", label: "Not asked now", blockers: [] });
    } else if (ready.has(node.id)) {
      status.set(node.id, { state: "ready", label: "Ready", blockers: [] });
    }
  }
  return status;
}

export interface QuestionViewOptions {
  readonly workloadId: string;
  readonly outcomeId: string;
  readonly focusId: string;
  readonly inspectedId: string;
  readonly selectedTypes: ReadonlySet<string>;
  readonly showOnlyPath: boolean;
  readonly dryRunAnswers: DryRunAnswers;
}

export interface QuestionView {
  readonly runtimeGraph: QuestionGraph;
  readonly scoped: QuestionGraph;
  readonly graphIndex: ReadonlyMap<string, GraphNode>;
  readonly selectedTypes: ReadonlySet<string>;
  readonly outcomes: readonly OutcomeNode[];
  readonly scenarios: readonly ScenarioNode[];
  readonly allowedRoots: ReadonlySet<string>;
  readonly outcomeId: string;
  readonly focusId: string;
  readonly focusNode: GraphNode | undefined;
  readonly path: ReadonlySet<string>;
  readonly plan: QuestionPlan;
  readonly trace: DecisionTrace;
  readonly visibleNodes: readonly GraphNode[];
  readonly allowedIds: ReadonlySet<string>;
  readonly inspectedId: string;
  readonly inspected: GraphNode | undefined;
  readonly incoming: readonly GraphEdge[];
  readonly outgoing: readonly GraphEdge[];
  readonly questionStatuses: ReadonlyMap<string, QuestionViewStatus>;
  readonly dryRunAnswers: DryRunAnswers;
}

export function projectQuestionView(graph: QuestionGraph, options: QuestionViewOptions): QuestionView {
  const selectedTypes = options.selectedTypes;
  const outcomes = outcomeMatches(graph.nodes, selectedTypes, options.workloadId);
  const scenarios = scenarioMatches(graph.nodes, selectedTypes, options.workloadId);
  const outcomeId = outcomes.some(node => node.id === options.outcomeId) ? options.outcomeId : outcomes[0]?.id ?? "";
  const allowedRoots = new Set([...outcomes, ...scenarios].map(node => node.id));
  const focusId = options.workloadId && allowedRoots.has(options.focusId) ? options.focusId : outcomeId;
  const scopedBase = scopedGraph(graph, [...allowedRoots], selectedTypes);
  const scopedQuestions = new Map(scopedBase.nodes.flatMap(node =>
    node.kind === "question" ? [[node.decisionKey, node] as const] : []));
  const reconciledAnswers: Record<string, DryRunAnswers[string]> = {};
  const index = nodesById(graph);
  for (const [key, answer] of Object.entries(options.dryRunAnswers)) {
    const alias = index.get(key);
    const node = scopedQuestions.get(key) ??
      (alias?.kind === "question" ? scopedQuestions.get(alias.decisionKey) : undefined);
    if (!node || node.kind !== "question") continue;
    if (answer.state === "answered") {
      const normalized = normalizeQuestionValue(node.question.widget, answer.value, graph.resources);
      if (normalized === null) continue;
      reconciledAnswers[node.decisionKey] = { state: "answered", value: normalized };
    } else {
      reconciledAnswers[node.decisionKey] = answer;
    }
  }
  const runtimeGraph = withDryRunAnswers(graph, reconciledAnswers);
  const scoped = scopedGraph(runtimeGraph, [...allowedRoots], selectedTypes);
  const graphIndex = nodesById(runtimeGraph);
  const path = pathNodeIds(scoped, focusId, selectedTypes);
  const plan = questionPlan(scoped, path);
  const trace = decisionTrace(scoped, focusId, [...plan.backlog, ...plan.suppressed]);
  const visibleNodes = options.showOnlyPath ? scoped.nodes.filter(node => trace.nodes.has(node.id)) : scoped.nodes;
  const allowedIds = new Set(visibleNodes.map(node => node.id));
  const inspectedId = allowedIds.has(options.inspectedId) ? options.inspectedId : focusId;
  const inspected = graphIndex.get(inspectedId);
  return {
    runtimeGraph,
    scoped,
    graphIndex,
    selectedTypes,
    outcomes,
    scenarios,
    allowedRoots,
    outcomeId,
    focusId,
    focusNode: graphIndex.get(focusId),
    path,
    plan,
    trace,
    visibleNodes,
    allowedIds,
    inspectedId,
    inspected,
    incoming: scoped.edges.filter(edge => edge.target === inspected?.id && allowedIds.has(edge.source)),
    outgoing: scoped.edges.filter(edge => edge.source === inspected?.id && allowedIds.has(edge.target)),
    questionStatuses: questionStatuses(plan, path, scoped.nodes),
    dryRunAnswers: reconciledAnswers,
  };
}
