import { computeScopeHash, normalizeQuestionValue } from "./answers";
import type {
  ArchitectureFlavorMap,
  BranchCoverage,
  DryRunAnswers,
  GraphEdge,
  GraphNode,
  OutcomeNode,
  OutcomeSuggestion,
  QuestionGraph,
  QuestionNode,
  QuestionPlan,
  QuestionViewStatus,
  QuestionWidget,
  RecordedAnswers,
  RequestForAnswers,
  ResourceOption,
  ResourceRequirement,
  ResourceSuggestion,
  ScenarioNode,
  UnlockState,
  WorkloadClass,
  WorkloadSuggestion,
} from "./types";

const PATH_RELATIONS = new Set<GraphEdge["relation"]>(["requires", "measures", "answers", "details"]);

function normalizeWorkloadIds(input: string | readonly string[] | undefined): readonly string[] {
  if (!input) return [];
  const raw = typeof input === "string" ? [input] : input;
  return [...new Set(raw.map(item => item.trim()).filter(Boolean))];
}

function normalizeArchitectureMap(
  workloadIds: readonly string[],
  architecture?: string | Readonly<Record<string, string>>,
): Readonly<Record<string, string>> {
  if (!architecture) return {};
  if (typeof architecture === "string") {
    const trimmed = architecture.trim();
    if (!trimmed || trimmed === "unknown" || trimmed === "other") return {};
    return workloadIds.length ? Object.fromEntries(workloadIds.map(id => [id, trimmed])) : {};
  }
  const normalized: Record<string, string> = {};
  for (const [workload, flavor] of Object.entries(architecture)) {
    const value = flavor.trim();
    if (workload && value && value !== "unknown" && value !== "other") {
      normalized[workload] = value;
    }
  }
  return normalized;
}

export function architectureMatches(
  flavors: ArchitectureFlavorMap | undefined,
  workloadClasses: string | readonly string[],
  architecture?: string | Readonly<Record<string, string>>,
): boolean {
  if (!flavors) return true;
  const workloads = normalizeWorkloadIds(workloadClasses);
  if (workloads.length === 0) return true;
  const relevant = workloads.filter(id => {
    const allowed = flavors[id];
    return Boolean(allowed && allowed.length > 0);
  });
  if (relevant.length === 0) return true;
  const archMap = normalizeArchitectureMap(workloads, architecture);
  return relevant.some(id => {
    const chosen = archMap[id];
    if (!chosen || chosen === "unknown" || chosen === "other") return true;
    return flavors[id]!.includes(chosen);
  });
}

function rankQuestion(left: QuestionNode, right: QuestionNode): number {
  return right.priorityFactors.decisionImpact - left.priorityFactors.decisionImpact ||
    right.priorityFactors.downstreamGain - left.priorityFactors.downstreamGain ||
    right.priorityFactors.uncertainty - left.priorityFactors.uncertainty ||
    left.priorityFactors.answerBurden - right.priorityFactors.answerBurden ||
    right.priority - left.priority ||
    left.question.id.localeCompare(right.question.id);
}

function effectiveTypesForRoot(
  root: GraphNode | undefined,
  selectedTypes: ReadonlySet<string> | undefined,
): ReadonlySet<string> | undefined {
  if (!selectedTypes) return undefined;
  if (root?.kind !== "outcome" || !root.resourceRequirements?.length) return selectedTypes;
  const missing = root.resourceRequirements.flatMap(group =>
    group.anyOf.some(type => selectedTypes.has(type)) ? [] : group.anyOf);
  if (missing.length === 0) return selectedTypes;
  return new Set([...selectedTypes, ...missing]);
}

export function pathNodeIds(
  graph: QuestionGraph,
  rootId: string,
  selectedTypes?: ReadonlySet<string>,
  workloadClasses: string | readonly string[] = "",
  architecture?: string | Readonly<Record<string, string>>,
): ReadonlySet<string> {
  const index = nodesById(graph);
  const effectiveTypes = effectiveTypesForRoot(index.get(rootId), selectedTypes);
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
    if (effectiveTypes && node.resourceTypes?.length && !node.resourceTypes.some(type => effectiveTypes.has(type))) return false;
    if (!architectureMatches(node.architectureFlavors, workloadClasses, architecture)) return false;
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
  workloadClasses: string | readonly string[] = "",
  architecture?: string | Readonly<Record<string, string>>,
): QuestionGraph {
  const ids = new Set(rootIds.flatMap(id => [...pathNodeIds(graph, id, selectedTypes, workloadClasses, architecture)]));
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

function resourceWorkloads(graph: QuestionGraph, resource: ResourceOption): readonly string[] {
  if (resource.workloadClasses) return resource.workloadClasses;
  const inferred = new Set<string>();
  for (const node of graph.nodes) {
    if (node.kind === "scenario" &&
      node.resourceRequirements.some(group => group.anyOf.includes(resource.type))) {
      for (const workload of node.workloadClasses) inferred.add(workload);
    }
  }
  return [...inferred];
}

export function suggestWorkloads(
  graph: QuestionGraph,
  selectedTypes: ReadonlySet<string>,
): readonly WorkloadSuggestion[] {
  const selectedResources = graph.resources.filter(item => selectedTypes.has(item.type));
  return graph.workloadClasses
    .map((workload, index) => {
      const matched = selectedResources.filter(resource =>
        resourceWorkloads(graph, resource).includes(workload.id));
      return {
        index,
        suggestion: {
          workload,
          suggested: matched.length > 0,
          matchedResourceTypes: matched.map(item => item.type),
          matchedResourceNames: matched.map(item => item.name),
        },
      };
    })
    .sort((left, right) =>
      Number(right.suggestion.suggested) - Number(left.suggestion.suggested) ||
      right.suggestion.matchedResourceTypes.length - left.suggestion.matchedResourceTypes.length ||
      left.index - right.index)
    .map(entry => entry.suggestion);
}

export function suggestResources(
  graph: QuestionGraph,
  selectedWorkloads: readonly string[],
  selectedOutcomeIds: readonly string[] = [],
  resources: readonly ResourceOption[] = graph.resources,
): readonly ResourceSuggestion[] {
  const workloadSet = new Set(normalizeWorkloadIds(selectedWorkloads));
  const activeWorkloads = graph.workloadClasses.filter(item => workloadSet.has(item.id));
  const outcomeSet = new Set(selectedOutcomeIds);
  const activeOutcomes = graph.nodes.filter((node): node is OutcomeNode =>
    node.kind === "outcome" && outcomeSet.has(node.id));
  return resources
    .map((resource, index) => {
      const matchedWorkloads = activeWorkloads.filter(workload =>
        workload.recommendedResourceTypes
          ? workload.recommendedResourceTypes.includes(resource.type)
          : resourceWorkloads(graph, resource).includes(workload.id));
      const matchedOutcomes = activeOutcomes.filter(outcome =>
        (outcome.resourceRequirements ?? []).some(group => group.anyOf.includes(resource.type)) ||
        (outcome.preferredResourceTypes ?? []).includes(resource.type));
      const suggested = matchedWorkloads.length > 0 || matchedOutcomes.length > 0;
      return {
        index,
        score: matchedWorkloads.length + matchedOutcomes.length,
        suggestion: { resource, suggested, matchedWorkloads, matchedOutcomes },
      };
    })
    .sort((left, right) =>
      Number(right.suggestion.suggested) - Number(left.suggestion.suggested) ||
      right.score - left.score ||
      left.index - right.index)
    .map(entry => entry.suggestion);
}

function outcomePreference(
  outcome: OutcomeNode,
  selectedTypes: ReadonlySet<string>,
  selectedWorkloads: readonly string[],
  workloadById: ReadonlyMap<string, WorkloadClass>,
  resourceNameByType: ReadonlyMap<string, string>,
): OutcomeSuggestion {
  const preferredWorkloads = outcome.preferredWorkloadClasses ?? outcome.workloadClasses ?? [];
  const matchedWorkloads = selectedWorkloads
    .filter(id => preferredWorkloads.includes(id))
    .flatMap(id => {
      const item = workloadById.get(id);
      return item ? [item] : [];
    });
  const matchedWorkloadCount = outcome.preferredWorkloadClasses
    ? selectedWorkloads.filter(id => outcome.preferredWorkloadClasses!.includes(id)).length
    : (outcome.workloadClasses
      ? selectedWorkloads.filter(id => outcome.workloadClasses!.includes(id)).length
      : 0);
  const candidateTypes = new Set([
    ...(outcome.resourceRequirements?.flatMap(group => group.anyOf) ?? []),
    ...(outcome.preferredResourceTypes ?? []),
  ]);
  const matchedResourceTypes = [...candidateTypes].filter(type => selectedTypes.has(type));
  const matchedResourceNames = matchedResourceTypes.map(type => resourceNameByType.get(type) ?? type);
  const allRequirementsMet = Boolean(outcome.resourceRequirements?.length) &&
    requirementsMet(outcome.resourceRequirements!, selectedTypes);
  const sessionDynamic = outcome.tags.includes("session");
  const preferred = sessionDynamic || allRequirementsMet ||
    matchedResourceTypes.length > 0 || matchedWorkloadCount > 0;
  const score = (sessionDynamic ? 100 : 0) +
    (allRequirementsMet ? 4 : 0) +
    matchedResourceTypes.length * 2 +
    matchedWorkloadCount * 2;
  return { outcome, preferred, score, matchedWorkloads, matchedResourceNames };
}

export function suggestOutcomes(
  graph: QuestionGraph,
  selectedTypes: ReadonlySet<string>,
  workloadClasses: string | readonly string[],
): readonly OutcomeSuggestion[] {
  const selectedWorkloads = normalizeWorkloadIds(workloadClasses);
  const workloadById = new Map(graph.workloadClasses.map(item => [item.id, item] as const));
  const resourceNameByType = new Map(graph.resources.map(item => [item.type, item.name] as const));
  return graph.nodes
    .filter((node): node is OutcomeNode => node.kind === "outcome")
    .map((outcome, index) => ({
      index,
      suggestion: outcomePreference(outcome, selectedTypes, selectedWorkloads, workloadById, resourceNameByType),
    }))
    .sort((left, right) =>
      Number(right.suggestion.preferred) - Number(left.suggestion.preferred) ||
      right.suggestion.score - left.suggestion.score ||
      right.suggestion.outcome.priority - left.suggestion.outcome.priority ||
      left.index - right.index)
    .map(entry => entry.suggestion);
}

/** All outcomes remain selectable; matching resources and workloads prefer and order them first. */
export function outcomeMatches(
  nodes: readonly GraphNode[],
  selectedTypes: ReadonlySet<string>,
  workloadClasses: string | readonly string[],
  architecture?: string | Readonly<Record<string, string>>,
): readonly OutcomeNode[] {
  const selectedWorkloads = normalizeWorkloadIds(workloadClasses);
  const emptyWorkloads = new Map<string, WorkloadClass>();
  const emptyResources = new Map<string, string>();
  return nodes
    .filter((node): node is OutcomeNode =>
      node.kind === "outcome" && architectureMatches(node.architectureFlavors, selectedWorkloads, architecture))
    .map((outcome, index) => ({
      index,
      suggestion: outcomePreference(outcome, selectedTypes, selectedWorkloads, emptyWorkloads, emptyResources),
    }))
    .sort((left, right) =>
      Number(right.suggestion.preferred) - Number(left.suggestion.preferred) ||
      right.suggestion.score - left.suggestion.score ||
      right.suggestion.outcome.priority - left.suggestion.outcome.priority ||
      left.index - right.index)
    .map(entry => entry.suggestion.outcome);
}

export function scenarioMatches(
  nodes: readonly GraphNode[],
  selectedTypes: ReadonlySet<string>,
  workloadClasses: string | readonly string[],
  architecture?: string | Readonly<Record<string, string>>,
): ReadonlyArray<ScenarioNode> {
  const selectedWorkloads = normalizeWorkloadIds(workloadClasses);
  return nodes
    .filter((node): node is ScenarioNode =>
      node.kind === "scenario" &&
      (selectedWorkloads.length === 0 || selectedWorkloads.some(id => node.workloadClasses.includes(id))) &&
      architectureMatches(node.architectureFlavors, selectedWorkloads, architecture) &&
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
  rootIds: string | readonly string[],
  questions: readonly QuestionNode[],
): DecisionTrace {
  const index = nodesById(graph);
  const roots = [...new Set((typeof rootIds === "string" ? [rootIds] : rootIds).filter(id => index.has(id)))];
  const bySource = new Map<string, GraphEdge[]>();
  for (const edge of graph.edges) {
    if (!PATH_RELATIONS.has(edge.relation)) continue;
    const outgoing = bySource.get(edge.source) ?? [];
    outgoing.push(edge);
    bySource.set(edge.source, outgoing);
  }
  const nodes = new Set<string>(roots);
  const edges = new Map<string, GraphEdge>();
  const routes: Record<string, readonly string[]> = {};
  const uniqueQuestions = [...new Map(questions.map(question => [question.id, question])).values()];
  const multiRoot = roots.length > 1;
  for (const question of uniqueQuestions) {
    let connectedToAnyRoot = false;
    for (const rootId of roots) {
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
      if (!visited.has(question.id)) continue;
      connectedToAnyRoot = true;
      let id = question.id;
      const route = [id];
      const pathEdges: GraphEdge[] = [];
      while (id !== rootId) {
        const edge = previous.get(id)!;
        pathEdges.unshift(edge);
        id = edge.source;
        route.unshift(id);
      }
      if (!routes[question.id]) routes[question.id] = route;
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
        const foldedId = multiRoot ? `folded:${rootId}:${question.id}` : `folded:${question.id}`;
        edges.set(foldedId, {
          id: foldedId,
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
    }
    if (!connectedToAnyRoot && index.has(question.id)) {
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
  const reachable = new Set(roots);
  const pending = [...roots];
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
  if (roots.length > 0) {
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
    const fallbackRoot = roots[0]!;
    for (const id of nodes) {
      if (reachable.has(id) || !index.has(id)) continue;
      const owningRoot = routes[id]?.[0] ?? fallbackRoot;
      routed.push({
        id: `context:${owningRoot}:${id}`,
        source: owningRoot,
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

export interface QuestionPlanOptions {
  readonly escalateUnknownEvidence?: boolean;
  readonly staleDecisionKeys?: ReadonlySet<string>;
  readonly branchPaths?: ReadonlyMap<string, ReadonlySet<string>>;
}

function evidenceBlockerEscalates(
  question: QuestionNode,
  dependency: GraphNode | undefined,
  escalateUnknownEvidence: boolean,
): boolean {
  if (!dependency || dependency.kind !== "evidence") return false;
  if (!escalateUnknownEvidence) return false;
  if (dependency.evidenceState === "denied" || dependency.evidenceState === "unsupported") return true;
  if (dependency.evidenceState !== "unknown") return false;
  return !(question.suppressedByAbsentEvidence ?? []).includes(dependency.id);
}

function isUserAddressed(node: QuestionNode): boolean {
  return node.answerState !== "unanswered" || node.resolution === "resolved";
}

function isAutoAssumption(node: QuestionNode): boolean {
  return node.proposalMode === "assumption" && node.resolutionChannel === "assumption";
}

export function questionPlan(
  graph: QuestionGraph,
  path: ReadonlySet<string>,
  options: QuestionPlanOptions = {},
): QuestionPlan {
  const index = nodesById(graph);
  const escalateUnknownEvidence = options.escalateUnknownEvidence === true;
  const staleKeys = options.staleDecisionKeys ?? new Set<string>();
  const branchPaths = options.branchPaths;
  const satisfiedDecisionKeys = new Set(graph.nodes.flatMap(node =>
    node.kind === "question" && path.has(node.id) && isSatisfied(node) ? [node.decisionKey] : []));
  const groups = new Map<string, QuestionNode[]>();
  for (const node of graph.nodes) {
    if (node.kind !== "question" || !path.has(node.id)) continue;
    const group = groups.get(node.decisionKey) ?? [];
    group.push(node);
    groups.set(node.decisionKey, group);
  }

  const decisionBranches = new Map<string, readonly string[]>();
  if (branchPaths && branchPaths.size > 0) {
    const branchList = [...branchPaths.entries()];
    for (const [decisionKey, equivalents] of groups) {
      const owners = branchList
        .filter(([, branchSet]) => equivalents.some(node => branchSet.has(node.id)))
        .map(([rootId]) => rootId);
      decisionBranches.set(decisionKey, owners);
    }
  }

  const canonical = new Map<string, QuestionNode>();
  const suppressed: QuestionNode[] = [];
  const stale: QuestionNode[] = [];
  for (const [decisionKey, equivalents] of groups) {
    equivalents.sort(rankQuestion);
    const merged = mergeEquivalentQuestions(equivalents);
    if (staleKeys.has(decisionKey)) stale.push(merged);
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
  const escalated: QuestionNode[] = [];
  const blockedBy: Record<string, readonly string[]> = {};
  const escalatedBy: Record<string, readonly string[]> = {};
  for (const node of canonical.values()) {
    const blockers = node.dependsOn.filter(dependency =>
      !dependencyIsSatisfied(index.get(dependency), satisfiedDecisionKeys));
    if (blockers.length) {
      if (blockers.every(id => evidenceBlockerEscalates(node, index.get(id), escalateUnknownEvidence))) {
        ready.push(node);
        escalated.push(node);
        escalatedBy[node.id] = blockers;
      } else {
        blocked.push(node);
        blockedBy[node.id] = blockers;
      }
    } else {
      ready.push(node);
    }
  }

  const readyKeys = new Set(ready.map(node => node.decisionKey));
  const blockedKeys = new Set(blocked.map(node => node.decisionKey));
  const branchCoverage: BranchCoverage[] = [];
  const branchAnswered = new Map<string, number>();
  if (branchPaths && branchPaths.size > 0) {
    for (const [rootId, branchSet] of branchPaths) {
      const rootNode = index.get(rootId);
      if (!rootNode || (rootNode.kind !== "outcome" && rootNode.kind !== "scenario")) continue;
      const keysInBranch = new Set<string>();
      for (const node of graph.nodes) {
        if (node.kind === "question" && branchSet.has(node.id)) {
          keysInBranch.add(node.decisionKey);
        }
      }
      let answeredCount = 0;
      let readyCount = 0;
      let blockedCount = 0;
      let totalQuestions = 0;
      for (const decisionKey of keysInBranch) {
        const equivalents = groups.get(decisionKey) ?? [];
        const addressed = equivalents.some(isUserAddressed);
        const autoOnly = !addressed && equivalents.every(isAutoAssumption);
        if (autoOnly) continue;
        if (addressed) {
          answeredCount += 1;
          totalQuestions += 1;
        } else if (readyKeys.has(decisionKey)) {
          readyCount += 1;
          totalQuestions += 1;
        } else if (blockedKeys.has(decisionKey)) {
          blockedCount += 1;
          totalQuestions += 1;
        }
      }
      branchAnswered.set(rootId, answeredCount);
      branchCoverage.push({
        rootId,
        title: rootNode.title,
        kind: rootNode.kind,
        answeredCount,
        readyCount,
        blockedCount,
        totalQuestions,
      });
    }
  }

  const multiBranch = Boolean(branchPaths && branchPaths.size > 1);
  const branchesOf = (node: QuestionNode): readonly string[] => decisionBranches.get(node.decisionKey) ?? [];
  const minBranchInput = (node: QuestionNode, counts: ReadonlyMap<string, number>): number => {
    const owners = branchesOf(node);
    if (owners.length === 0) return Number.POSITIVE_INFINITY;
    return Math.min(...owners.map(id => counts.get(id) ?? 0));
  };

  let orderedReady: QuestionNode[];
  let activeRound: QuestionNode[];
  if (!multiBranch) {
    ready.sort(rankQuestion);
    orderedReady = ready;
    activeRound = ready.slice(0, 3);
    blocked.sort(rankQuestion);
  } else {
    const roundLimit = Math.max(3, branchPaths!.size);
    const covered = new Map<string, number>(branchAnswered);
    const remaining = [...ready];
    activeRound = [];
    while (activeRound.length < roundLimit && remaining.length > 0) {
      remaining.sort((left, right) => {
        const leftOwners = branchesOf(left);
        const rightOwners = branchesOf(right);
        const leftUncovered = leftOwners.filter(id => (covered.get(id) ?? 0) === 0).length;
        const rightUncovered = rightOwners.filter(id => (covered.get(id) ?? 0) === 0).length;
        if (rightUncovered !== leftUncovered) return rightUncovered - leftUncovered;
        const leftMin = minBranchInput(left, covered);
        const rightMin = minBranchInput(right, covered);
        if (leftMin !== rightMin) return leftMin - rightMin;
        if (rightOwners.length !== leftOwners.length) return rightOwners.length - leftOwners.length;
        return rankQuestion(left, right);
      });
      const next = remaining.shift()!;
      activeRound.push(next);
      for (const owner of branchesOf(next)) {
        covered.set(owner, (covered.get(owner) ?? 0) + 1);
      }
    }
    const compareRemaining = (left: QuestionNode, right: QuestionNode): number => {
      const leftOwners = branchesOf(left);
      const rightOwners = branchesOf(right);
      if (rightOwners.length !== leftOwners.length) return rightOwners.length - leftOwners.length;
      const leftMin = minBranchInput(left, branchAnswered);
      const rightMin = minBranchInput(right, branchAnswered);
      if (leftMin !== rightMin) return leftMin - rightMin;
      return rankQuestion(left, right);
    };
    remaining.sort(compareRemaining);
    orderedReady = [...activeRound, ...remaining];
    blocked.sort(compareRemaining);
  }

  escalated.sort(rankQuestion);
  stale.sort(rankQuestion);

  const questionBranches: Record<string, readonly string[]> = {};
  for (const node of [...orderedReady, ...blocked, ...suppressed]) {
    const owners = branchesOf(node);
    if (owners.length > 0) questionBranches[node.id] = owners;
  }

  return {
    backlog: [...orderedReady, ...blocked],
    ready: orderedReady,
    activeRound,
    blocked,
    suppressed,
    escalated,
    stale,
    blockedBy,
    escalatedBy,
    questionBranches,
    branchCoverage,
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

export function projectRequestForAnswers(
  questions: readonly QuestionNode[],
  answers: DryRunAnswers,
  resources: readonly QuestionGraph["resources"][number][] = [],
): RequestForAnswers {
  return {
    schema_version: "1.0.0",
    questions: questions.map(node => {
      const question = node.question;
      const answer = answers[node.decisionKey] ?? answers[node.id];
      const base = {
        id: question.id,
        gap_refs: [...question.gap_refs],
        question: question.question,
        rationale: question.rationale,
        widget: question.widget,
      };
      if (!answer) return base;
      if (answer.state !== "answered") return { ...base, response: { state: answer.state } };
      const value = normalizeQuestionValue(question.widget, answer.value, resources);
      return value === null ? base : { ...base, response: { state: "answered", value } };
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
  const stale = new Set(plan.stale.map(node => node.decisionKey));
  const status = new Map<string, QuestionViewStatus>();
  for (const node of nodes) {
    if (node.kind !== "question") continue;
    const escalatedFrom = plan.escalatedBy[node.id];
    const isStale = stale.has(node.decisionKey);
    const branchIds = plan.questionBranches[node.id];
    const extra = {
      ...(escalatedFrom ? { escalatedFrom } : {}),
      ...(isStale ? { stale: true } : {}),
      ...(branchIds?.length ? { branchIds } : {}),
    };
    if (!path.has(node.id)) {
      status.set(node.id, { state: "outside", label: "Not in this path", blockers: [] });
    } else if (active.has(node.id)) {
      const order = active.get(node.id)!;
      status.set(node.id, {
        state: "ask-next",
        label: `Ask next · ${order} of ${plan.activeRound.length}`,
        activeOrder: order,
        blockers: [],
        ...extra,
      });
    } else if (blocked.has(node.id)) {
      status.set(node.id, {
        state: "waiting",
        label: "Waiting on prerequisites",
        blockers: plan.blockedBy[node.id] ?? [],
        ...(isStale ? { stale: true } : {}),
        ...(branchIds?.length ? { branchIds } : {}),
      });
    } else if (suppressed.has(node.id)) {
      status.set(node.id, {
        state: "not-asked",
        label: isStale ? "Scope changed · review answer" : "Not asked now",
        blockers: [],
        ...(isStale ? { stale: true } : {}),
        ...(branchIds?.length ? { branchIds } : {}),
      });
    } else if (ready.has(node.id)) {
      status.set(node.id, {
        state: "ready",
        label: "Ready",
        blockers: [],
        ...extra,
      });
    }
  }
  return status;
}

export interface ImportedAnswersResult {
  readonly answers: RecordedAnswers;
  readonly appliedCount: number;
  readonly skipped: readonly string[];
}

/** Merge responses from a validated request_for_answers.json (1.0.0) into answers keyed by decisionKey. */
export function mergeImportedRequest(
  graph: QuestionGraph,
  request: RequestForAnswers,
  existing: RecordedAnswers = {},
  scopeHash?: string,
): ImportedAnswersResult {
  const byId = new Map<string, QuestionNode>();
  for (const node of graph.nodes) {
    if (node.kind === "question") {
      byId.set(node.question.id, node);
      byId.set(node.id, node);
    }
  }
  const merged: Record<string, RecordedAnswers[string]> = { ...existing };
  let appliedCount = 0;
  const skipped: string[] = [];
  for (const item of request.questions) {
    if (!item.response) continue;
    const target = byId.get(item.id);
    if (!target) {
      skipped.push(`${item.id}: not present in this planning graph`);
      continue;
    }
    const meta = {
      provenance: "user" as const,
      ...(scopeHash ? { scopeHash } : {}),
    };
    if (item.response.state === "answered") {
      const normalized = normalizeQuestionValue(target.question.widget, item.response.value, graph.resources);
      if (normalized === null) {
        skipped.push(`${item.id}: response does not fit the graph widget`);
        continue;
      }
      merged[target.decisionKey] = { state: "answered", value: normalized, ...meta };
      appliedCount += 1;
    } else {
      merged[target.decisionKey] = { state: item.response.state, ...meta };
      appliedCount += 1;
    }
  }
  return { answers: merged, appliedCount, skipped };
}

export interface QuestionViewOptions {
  readonly workloadId?: string;
  readonly workloadIds?: readonly string[];
  readonly architectureId?: string;
  readonly architectureFlavors?: Readonly<Record<string, string>>;
  readonly outcomeId?: string;
  readonly outcomeIds?: readonly string[];
  readonly focusId?: string;
  readonly focusIds?: readonly string[];
  readonly inspectedId: string;
  readonly selectedTypes: ReadonlySet<string>;
  readonly showOnlyPath: boolean;
  readonly dryRunAnswers: DryRunAnswers;
  readonly escalateUnknownEvidence?: boolean;
  readonly resourceIds?: readonly string[];
  readonly scopeResources?: readonly ResourceOption[];
}

export interface QuestionView {
  readonly runtimeGraph: QuestionGraph;
  readonly scoped: QuestionGraph;
  readonly graphIndex: ReadonlyMap<string, GraphNode>;
  readonly selectedTypes: ReadonlySet<string>;
  readonly workloadIds: readonly string[];
  readonly architectureFlavors: Readonly<Record<string, string>>;
  readonly workloadSuggestions: readonly WorkloadSuggestion[];
  readonly resourceSuggestions: readonly ResourceSuggestion[];
  readonly outcomeSuggestions: readonly OutcomeSuggestion[];
  readonly scopeHash: string;
  readonly staleCount: number;
  readonly outcomes: readonly OutcomeNode[];
  readonly scenarios: readonly ScenarioNode[];
  readonly allowedRoots: ReadonlySet<string>;
  readonly selectedOutcomeIds: readonly string[];
  readonly selectedScenarioIds: readonly string[];
  readonly activeRootIds: readonly string[];
  readonly activeRoots: readonly GraphNode[];
  readonly outcomeId: string;
  readonly focusId: string;
  readonly focusNode: GraphNode | undefined;
  readonly branchPaths: ReadonlyMap<string, ReadonlySet<string>>;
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
  const workloadIds = options.workloadIds !== undefined
    ? normalizeWorkloadIds(options.workloadIds)
    : normalizeWorkloadIds(options.workloadId);
  const architectureFlavors = options.architectureFlavors !== undefined
    ? normalizeArchitectureMap(workloadIds, options.architectureFlavors)
    : normalizeArchitectureMap(workloadIds, options.architectureId);
  const scopeHash = computeScopeHash(workloadIds, architectureFlavors, selectedTypes, options.resourceIds ?? []);
  const workloadSuggestions = suggestWorkloads(graph, selectedTypes);
  const outcomeSuggestions = suggestOutcomes(graph, selectedTypes, workloadIds);
  const outcomes = outcomeSuggestions.map(entry => entry.outcome);
  const scenarios = scenarioMatches(graph.nodes, selectedTypes, workloadIds, architectureFlavors);
  const outcomeIdSet = new Set(outcomes.map(node => node.id));
  const scenarioIdSet = new Set(scenarios.map(node => node.id));
  const allowedRoots = new Set([...outcomeIdSet, ...scenarioIdSet]);

  let selectedOutcomeIds: readonly string[];
  let selectedScenarioIds: readonly string[];
  let activeRootIds: readonly string[];
  if (options.outcomeIds !== undefined || options.focusIds !== undefined) {
    const rawOutcomes = options.outcomeIds ?? [];
    selectedOutcomeIds = [...new Set(rawOutcomes.filter(id => outcomeIdSet.has(id)))];
    const rawFocus = options.focusIds ?? [];
    selectedScenarioIds = [...new Set(rawFocus.filter(id => scenarioIdSet.has(id)))];
    const extraOutcomes = rawFocus.filter(id => outcomeIdSet.has(id) && !selectedOutcomeIds.includes(id));
    selectedOutcomeIds = [...selectedOutcomeIds, ...extraOutcomes];
    activeRootIds = [...new Set([...selectedOutcomeIds, ...selectedScenarioIds])];
  } else {
    const legacyOutcome = options.outcomeId && outcomeIdSet.has(options.outcomeId)
      ? options.outcomeId
      : outcomes[0]?.id ?? "";
    selectedOutcomeIds = legacyOutcome ? [legacyOutcome] : [];
    const legacyFocus = options.focusId && allowedRoots.has(options.focusId)
      ? options.focusId
      : legacyOutcome;
    selectedScenarioIds = legacyFocus && scenarioIdSet.has(legacyFocus) ? [legacyFocus] : [];
    activeRootIds = legacyFocus ? [legacyFocus] : [];
  }

  const outcomeId = selectedOutcomeIds[0] ?? "";
  const focusId = activeRootIds[0] ?? "";
  const resourceSuggestions = suggestResources(
    graph,
    workloadIds,
    selectedOutcomeIds,
    options.scopeResources ?? graph.resources,
  );

  const reconciliationBase = scopedGraph(
    graph,
    [...allowedRoots],
    selectedTypes,
    workloadIds,
    architectureFlavors,
  );
  const scopedQuestions = new Map(reconciliationBase.nodes.flatMap(node =>
    node.kind === "question" ? [[node.decisionKey, node] as const] : []));
  const reconciledAnswers: Record<string, DryRunAnswers[string]> = {};
  const staleKeys = new Set<string>();
  const index = nodesById(graph);
  for (const [key, answer] of Object.entries(options.dryRunAnswers)) {
    const alias = index.get(key);
    const node = scopedQuestions.get(key) ??
      (alias?.kind === "question" ? scopedQuestions.get(alias.decisionKey) : undefined);
    if (!node || node.kind !== "question") continue;
    const isStale = Boolean(answer.scopeHash && answer.scopeHash !== scopeHash);
    if (isStale) {
      staleKeys.add(node.decisionKey);
      continue;
    }
    const extra = {
      ...(answer.scopeHash ? { scopeHash: answer.scopeHash } : {}),
      ...(answer.provenance ? { provenance: answer.provenance } : {}),
      ...(answer.updatedAt ? { updatedAt: answer.updatedAt } : {}),
      ...(isStale ? { stale: true } : {}),
    };
    if (answer.state === "answered") {
      const normalized = normalizeQuestionValue(node.question.widget, answer.value, graph.resources);
      if (normalized === null) continue;
      reconciledAnswers[node.decisionKey] = { state: "answered", value: normalized, ...extra };
    } else {
      reconciledAnswers[node.decisionKey] = { state: answer.state, ...extra };
    }
  }
  const runtimeGraph = withDryRunAnswers(graph, reconciledAnswers);
  const scoped = scopedGraph(runtimeGraph, activeRootIds, selectedTypes, workloadIds, architectureFlavors);
  const graphIndex = nodesById(runtimeGraph);
  const branchPaths = new Map<string, ReadonlySet<string>>();
  const path = new Set<string>();
  for (const rootId of activeRootIds) {
    const branch = pathNodeIds(scoped, rootId, selectedTypes, workloadIds, architectureFlavors);
    branchPaths.set(rootId, branch);
    for (const id of branch) path.add(id);
  }
  const plan = questionPlan(scoped, path, {
    escalateUnknownEvidence: options.escalateUnknownEvidence === true,
    staleDecisionKeys: staleKeys,
    branchPaths,
  });
  const trace = decisionTrace(scoped, activeRootIds, [...plan.backlog, ...plan.suppressed]);
  const visibleNodes = options.showOnlyPath ? scoped.nodes.filter(node => trace.nodes.has(node.id)) : scoped.nodes;
  const allowedIds = new Set(visibleNodes.map(node => node.id));
  const inspectedId = allowedIds.has(options.inspectedId) ? options.inspectedId : focusId;
  const inspected = graphIndex.get(inspectedId);
  const activeRoots = activeRootIds.flatMap(id => {
    const node = graphIndex.get(id);
    return node ? [node] : [];
  });
  return {
    runtimeGraph,
    scoped,
    graphIndex,
    selectedTypes,
    workloadIds,
    architectureFlavors,
    workloadSuggestions,
    resourceSuggestions,
    outcomeSuggestions,
    scopeHash,
    staleCount: staleKeys.size,
    outcomes,
    scenarios,
    allowedRoots,
    selectedOutcomeIds,
    selectedScenarioIds,
    activeRootIds,
    activeRoots,
    outcomeId,
    focusId,
    focusNode: graphIndex.get(focusId),
    branchPaths,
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
