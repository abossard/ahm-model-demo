import rawGraph from "./graph.json";
import { questionValueFits } from "./answers";
import { questionPlan } from "./model";
import type {
  EvidenceRef,
  GraphEdge,
  GraphNode,
  PlannerQuestion,
  PriorityFactors,
  QuestionGraph,
  QuestionWidget,
  ResearchLens,
  ResourceOption,
  ResourceRequirement,
  WorkloadClass,
} from "./types";

const KINDS = new Set(["outcome", "scenario", "flow", "component", "resource", "signal", "evidence", "question", "decision"]);
const SOURCE_CLASSES = new Set(["inventory", "reader", "user", "assumption", "research"]);
const RESOLUTIONS = new Set(["resolved", "available", "open", "proposed"]);
const CONFIDENCE = new Set(["observed", "inferred", "proposed"]);
const RELATIONS = new Set(["requires", "measures", "answers", "enables", "details", "suggests"]);
const EVIDENCE_STATES = new Set(["observed", "absent", "denied", "unsupported", "unknown"]);
const ANSWER_STATES = new Set(["unanswered", "answered", "unknown", "declined"]);
const RESOLUTION_CHANNELS = new Set(["inventory", "reader", "measurement", "assumption", "user"]);
const PROPOSAL_MODES = new Set(["none", "prefill", "assumption"]);
const ORIGINS = new Set(["catalog", "agent"]);
const SCHEMA_MAJOR_2 = /^2\.\d+\.\d+$/;

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function strings(value: unknown): value is readonly string[] {
  return Array.isArray(value) && value.every(item => typeof item === "string");
}

function finiteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function optionalString(value: unknown): boolean {
  return value === undefined || typeof value === "string";
}

function nonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.length > 0;
}

function hasOnlyKeys(value: Record<string, unknown>, allowed: readonly string[]): boolean {
  const allowedKeys = new Set(allowed);
  return Object.keys(value).every(key => allowedKeys.has(key));
}

function evidence(value: unknown): value is EvidenceRef {
  return record(value) &&
    hasOnlyKeys(value, ["label", "url"]) &&
    nonEmptyString(value.label) &&
    optionalString(value.url);
}

function option(value: unknown): value is { readonly value: string; readonly label: string } {
  return record(value) &&
    hasOnlyKeys(value, ["value", "label"]) &&
    nonEmptyString(value.value) &&
    nonEmptyString(value.label);
}

function options(value: unknown): value is readonly { readonly value: string; readonly label: string }[] {
  return Array.isArray(value) && value.length > 0 && value.every(option) &&
    new Set(value.map(item => item.value)).size === value.length;
}

function widget(value: unknown): value is QuestionWidget {
  if (!record(value)) return false;
  switch (value.type) {
    case "boolean":
      return hasOnlyKeys(value, ["type", "proposed"]) &&
        (value.proposed === undefined || questionValueFits({ type: "boolean" }, value.proposed));
    case "number":
      return hasOnlyKeys(value, ["type", "unit", "min", "max", "proposed"]) &&
        (value.unit === undefined || nonEmptyString(value.unit)) &&
        (value.min === undefined || finiteNumber(value.min)) &&
        (value.max === undefined || finiteNumber(value.max)) &&
        (value.min === undefined || value.max === undefined || Number(value.min) <= Number(value.max)) &&
        (value.proposed === undefined || questionValueFits({
          type: "number",
          ...(value.unit === undefined ? {} : { unit: value.unit as string }),
          ...(value.min === undefined ? {} : { min: Number(value.min) }),
          ...(value.max === undefined ? {} : { max: Number(value.max) }),
        }, value.proposed));
    case "text":
      return hasOnlyKeys(value, ["type", "proposed"]) &&
        (value.proposed === undefined || questionValueFits({ type: "text" }, value.proposed));
    case "single_select":
      return hasOnlyKeys(value, ["type", "options", "allow_other", "proposed"]) &&
        options(value.options) &&
        (value.allow_other === undefined || typeof value.allow_other === "boolean") &&
        (value.proposed === undefined || questionValueFits({
          type: "single_select",
          options: value.options,
          ...(value.allow_other === undefined ? {} : { allow_other: value.allow_other === true }),
        }, value.proposed));
    case "multi_select": {
      const entries = value.options;
      return hasOnlyKeys(value, ["type", "options", "allow_other", "proposed"]) &&
        options(entries) &&
        (value.allow_other === undefined || typeof value.allow_other === "boolean") &&
        (value.proposed === undefined || questionValueFits({
          type: "multi_select",
          options: entries,
          ...(value.allow_other === undefined ? {} : { allow_other: value.allow_other === true }),
        }, value.proposed));
    }
    case "select_resource":
      return hasOnlyKeys(value, ["type", "resource_types", "scope", "proposed"]) &&
        (value.resource_types === undefined ||
          Array.isArray(value.resource_types) && value.resource_types.length > 0 &&
          strings(value.resource_types) && value.resource_types.every(nonEmptyString)) &&
        (value.scope === undefined || typeof value.scope === "string" && value.scope.startsWith("/subscriptions/")) &&
        (value.proposed === undefined ||
          questionValueFits({
            type: "select_resource",
            ...(value.resource_types === undefined ? {} : { resource_types: value.resource_types as readonly string[] }),
            ...(value.scope === undefined ? {} : { scope: value.scope as string }),
          }, value.proposed));
    default:
      return false;
  }
}

function priorityFactors(value: unknown): value is PriorityFactors {
  if (!record(value)) return false;
  return hasOnlyKeys(value, ["decisionImpact", "downstreamGain", "uncertainty", "answerBurden"]) &&
    ["decisionImpact", "downstreamGain", "uncertainty", "answerBurden"].every(key =>
      finiteNumber(value[key]) && Number.isInteger(value[key]) && value[key] >= 1 && value[key] <= 5);
}

function question(value: unknown): value is PlannerQuestion {
  return record(value) &&
    hasOnlyKeys(value, ["id", "gap_refs", "question", "rationale", "widget"]) &&
    typeof value.id === "string" && /^Q_[A-Z0-9_]+$/.test(value.id) &&
    strings(value.gap_refs) &&
    value.gap_refs.length > 0 &&
    value.gap_refs.every(nonEmptyString) &&
    nonEmptyString(value.question) &&
    nonEmptyString(value.rationale) &&
    widget(value.widget);
}

function requirement(value: unknown): value is ResourceRequirement {
  return record(value) &&
    hasOnlyKeys(value, ["label", "anyOf"]) &&
    nonEmptyString(value.label) &&
    strings(value.anyOf) &&
    value.anyOf.length > 0 && value.anyOf.every(nonEmptyString);
}

function architectureFlavors(value: unknown): boolean {
  if (!record(value)) return false;
  const entries = Object.entries(value);
  return entries.length > 0 && entries.every(([key, list]) =>
    nonEmptyString(key) && Array.isArray(list) && list.length > 0 &&
    strings(list) && list.every(nonEmptyString));
}

function node(value: unknown): value is GraphNode {
  if (!record(value)) return false;
  const noQuestionMetadata =
    value.question === undefined &&
    value.decisionKey === undefined &&
    value.dependsOn === undefined &&
    value.suppressedByAbsentEvidence === undefined &&
    value.resolutionChannel === undefined &&
    value.answerState === undefined &&
    value.answerValue === undefined &&
    value.proposalMode === undefined &&
    value.proposalSource === undefined &&
    value.priorityFactors === undefined;
  const base = hasOnlyKeys(value, [
    "id", "kind", "title", "summary", "description", "sourceClass", "resolution", "confidence",
    "priority", "tags", "resourceTypes", "resourceIds", "architectureFlavors", "origin",
    "evidence", "children", "evidenceState", "observedAt",
    "resourceRequirements", "workloadClasses", "triggerTypes",
    "preferredWorkloadClasses", "preferredResourceTypes",
    "question", "decisionKey", "dependsOn", "suppressedByAbsentEvidence",
    "resolutionChannel", "answerState", "answerValue", "proposalMode", "proposalSource", "priorityFactors",
  ]) &&
    nonEmptyString(value.id) &&
    typeof value.kind === "string" && KINDS.has(value.kind) &&
    nonEmptyString(value.title) &&
    nonEmptyString(value.summary) &&
    nonEmptyString(value.description) &&
    typeof value.sourceClass === "string" && SOURCE_CLASSES.has(value.sourceClass) &&
    typeof value.resolution === "string" && RESOLUTIONS.has(value.resolution) &&
    typeof value.confidence === "string" && CONFIDENCE.has(value.confidence) &&
    finiteNumber(value.priority) &&
    strings(value.tags) &&
    (value.resourceTypes === undefined || strings(value.resourceTypes) && value.resourceTypes.every(nonEmptyString)) &&
    (value.resourceIds === undefined || strings(value.resourceIds) && value.resourceIds.every(nonEmptyString)) &&
    (value.architectureFlavors === undefined || architectureFlavors(value.architectureFlavors)) &&
    (value.origin === undefined || typeof value.origin === "string" && ORIGINS.has(value.origin)) &&
    (value.evidence === undefined || (Array.isArray(value.evidence) && value.evidence.every(evidence))) &&
    (value.children === undefined || strings(value.children)) &&
    (value.evidenceState === undefined || typeof value.evidenceState === "string" && EVIDENCE_STATES.has(value.evidenceState)) &&
    optionalString(value.observedAt);
  if (!base) return false;
  if (value.kind === "question") {
    if (!(value.resourceRequirements === undefined &&
      value.workloadClasses === undefined &&
      value.triggerTypes === undefined &&
      value.preferredWorkloadClasses === undefined &&
      value.preferredResourceTypes === undefined &&
      question(value.question) &&
      nonEmptyString(value.decisionKey) &&
      strings(value.dependsOn) &&
      (value.suppressedByAbsentEvidence === undefined || strings(value.suppressedByAbsentEvidence)) &&
      typeof value.resolutionChannel === "string" && RESOLUTION_CHANNELS.has(value.resolutionChannel) &&
      typeof value.answerState === "string" && ANSWER_STATES.has(value.answerState) &&
      typeof value.proposalMode === "string" && PROPOSAL_MODES.has(value.proposalMode) &&
      (value.proposalSource === undefined || value.proposalSource === "agent") &&
      priorityFactors(value.priorityFactors))) return false;
    if ((value.proposalMode === "none") !== (value.question.widget.proposed === undefined)) return false;
    if (value.proposalSource === "agent" && value.question.widget.proposed === undefined) return false;
    if (value.proposalMode === "assumption" && value.resolutionChannel !== "assumption") return false;
    return value.answerState === "answered"
      ? questionValueFits(value.question.widget, value.answerValue)
      : value.answerValue === undefined;
  }
  if (!noQuestionMetadata) return false;
  if (value.kind === "outcome") {
    return value.triggerTypes === undefined &&
      (value.resourceRequirements === undefined ||
        Array.isArray(value.resourceRequirements) && value.resourceRequirements.every(requirement)) &&
      (value.workloadClasses === undefined ||
        Array.isArray(value.workloadClasses) && value.workloadClasses.length > 0 && strings(value.workloadClasses)) &&
      (value.preferredWorkloadClasses === undefined ||
        Array.isArray(value.preferredWorkloadClasses) && value.preferredWorkloadClasses.length > 0 &&
        strings(value.preferredWorkloadClasses)) &&
      (value.preferredResourceTypes === undefined ||
        Array.isArray(value.preferredResourceTypes) && value.preferredResourceTypes.length > 0 &&
        strings(value.preferredResourceTypes));
  }
  if (value.kind === "scenario") {
    const requirements = value.resourceRequirements;
    return value.preferredWorkloadClasses === undefined &&
      value.preferredResourceTypes === undefined &&
      Array.isArray(requirements) &&
      requirements.length > 0 &&
      requirements.every(requirement) &&
      Array.isArray(value.workloadClasses) &&
      value.workloadClasses.length > 0 &&
      strings(value.workloadClasses) &&
      Array.isArray(value.triggerTypes) &&
      value.triggerTypes.length > 0 &&
      strings(value.triggerTypes) &&
      value.triggerTypes.every(type =>
        requirements.some(group => group.anyOf.includes(type)));
  }
  if (value.resourceRequirements !== undefined || value.workloadClasses !== undefined ||
      value.triggerTypes !== undefined || value.preferredWorkloadClasses !== undefined ||
      value.preferredResourceTypes !== undefined) return false;
  if (value.kind === "evidence") {
    return typeof value.evidenceState === "string" && EVIDENCE_STATES.has(value.evidenceState);
  }
  return true;
}

function workloadClass(value: unknown): value is WorkloadClass {
  if (!record(value) ||
      !hasOnlyKeys(value, ["id", "label", "architectures", "recommendedResourceTypes"]) ||
      !nonEmptyString(value.id) ||
      !nonEmptyString(value.label) ||
      (value.recommendedResourceTypes !== undefined &&
        (!strings(value.recommendedResourceTypes) || !value.recommendedResourceTypes.every(nonEmptyString))) ||
      !Array.isArray(value.architectures) ||
      value.architectures.length === 0 ||
      !value.architectures.every(item =>
        record(item) && hasOnlyKeys(item, ["id", "label"]) &&
        nonEmptyString(item.id) && nonEmptyString(item.label))) return false;
  return new Set(value.architectures.map(item => item.id)).size === value.architectures.length &&
    value.architectures.some(item => item.id === "unknown");
}

function resource(value: unknown): value is ResourceOption {
  return record(value) &&
    hasOnlyKeys(value, ["id", "name", "type", "sampleName", "workloadClasses"]) &&
    nonEmptyString(value.id) &&
    nonEmptyString(value.name) &&
    nonEmptyString(value.type) &&
    typeof value.sampleName === "string" &&
    (value.workloadClasses === undefined ||
      strings(value.workloadClasses) && value.workloadClasses.every(nonEmptyString));
}

function edge(value: unknown): value is GraphEdge {
  return record(value) &&
    hasOnlyKeys(value, ["id", "source", "target", "relation", "label"]) &&
    nonEmptyString(value.id) &&
    nonEmptyString(value.source) &&
    nonEmptyString(value.target) &&
    typeof value.relation === "string" && RELATIONS.has(value.relation) &&
    optionalString(value.label);
}

function lens(value: unknown): value is ResearchLens {
  return record(value) &&
    hasOnlyKeys(value, ["id", "title", "model", "report"]) &&
    nonEmptyString(value.id) &&
    nonEmptyString(value.title) &&
    nonEmptyString(value.model) &&
    nonEmptyString(value.report);
}

function hasQuestionDependencyCycle(nodes: readonly GraphNode[]): boolean {
  const questions = new Map(nodes.flatMap(node => node.kind === "question" ? [[node.id, node] as const] : []));
  const visiting = new Set<string>();
  const visited = new Set<string>();
  const visit = (id: string): boolean => {
    if (visiting.has(id)) return true;
    if (visited.has(id)) return false;
    const node = questions.get(id);
    if (!node) return false;
    visiting.add(id);
    if (node.dependsOn.some(dependency => visit(dependency))) return true;
    visiting.delete(id);
    visited.add(id);
    return false;
  };
  return [...questions.keys()].some(visit);
}

function graph(value: unknown): value is QuestionGraph {
  if (!record(value) ||
      !hasOnlyKeys(value, ["schema_version", "title", "summary", "workloadClasses", "resources", "nodes", "edges", "research"]) ||
      typeof value.schema_version !== "string" || !SCHEMA_MAJOR_2.test(value.schema_version) ||
      !nonEmptyString(value.title) ||
      !nonEmptyString(value.summary) ||
      !Array.isArray(value.workloadClasses) || value.workloadClasses.length === 0 ||
      !value.workloadClasses.every(workloadClass) ||
      !Array.isArray(value.resources) || !value.resources.every(resource) ||
      !Array.isArray(value.nodes) || !value.nodes.every(node) ||
      !Array.isArray(value.edges) || !value.edges.every(edge) ||
      !Array.isArray(value.research) || !value.research.every(lens)) return false;
  const nodeIds = value.nodes.map(item => item.id);
  const edgeIds = value.edges.map(item => item.id);
  const nodeIdSet = new Set(nodeIds);
  const nodeKinds = new Map(value.nodes.map(item => [item.id, item.kind]));
  const evidenceIdSet = new Set(value.nodes.filter(item => item.kind === "evidence").map(item => item.id));
  const workloadIds = new Set(value.workloadClasses.map(item => item.id));
  const architecturesByWorkload = new Map(
    value.workloadClasses.map(item => [item.id, new Set(item.architectures.map(arch => arch.id))] as const),
  );
  const resourceTypes = new Set(value.resources.map(item => item.type));
  return new Set(nodeIds).size === nodeIds.length &&
    new Set(edgeIds).size === edgeIds.length &&
    workloadIds.size === value.workloadClasses.length &&
    value.workloadClasses.every(item =>
      (item.recommendedResourceTypes ?? []).every(type => resourceTypes.has(type))) &&
    value.resources.every(item =>
      (item.workloadClasses ?? []).every(id => workloadIds.has(id))) &&
    value.nodes.every(item => (item.resourceTypes ?? []).every(type => resourceTypes.has(type))) &&
    value.nodes.every(item => !item.architectureFlavors ||
      Object.entries(item.architectureFlavors).every(([workloadId, flavors]) => {
        const known = architecturesByWorkload.get(workloadId);
        return Boolean(known && flavors.every(flavor => known.has(flavor)));
      })) &&
    value.nodes.every(item => item.kind !== "scenario" && item.kind !== "outcome" ||
      (item.workloadClasses ?? []).every(id => workloadIds.has(id)) &&
      (item.resourceRequirements ?? []).every(group => group.anyOf.every(type => resourceTypes.has(type))) &&
      (item.kind !== "outcome" ||
        (item.preferredWorkloadClasses ?? []).every(id => workloadIds.has(id)) &&
        (item.preferredResourceTypes ?? []).every(type => resourceTypes.has(type)))) &&
    value.edges.every(item => nodeIdSet.has(item.source) && nodeIdSet.has(item.target)) &&
    value.edges.every(item => {
      const source = nodeKinds.get(item.source);
      const target = nodeKinds.get(item.target);
      if (source === "outcome" && target === "scenario") return item.relation === "suggests";
      return source !== "scenario" || target !== "outcome";
    }) &&
    value.nodes.every(item => item.kind !== "question" || item.dependsOn.every(dependency => nodeIdSet.has(dependency))) &&
    value.nodes.every(item => item.kind !== "question" ||
      (item.suppressedByAbsentEvidence ?? []).every(dependency => evidenceIdSet.has(dependency))) &&
    !hasQuestionDependencyCycle(value.nodes) &&
    new Set(value.research.map(item => item.model)).size === value.research.length;
}

export function parseQuestionGraph(value: unknown): QuestionGraph {
  if (!graph(value)) throw new Error("The question graph does not match schema 2.0.0.");
  try {
    questionPlan(value, new Set(value.nodes.map(node => node.id)));
  } catch {
    throw new Error("The question graph has conflicting equivalent decisions.");
  }
  return value;
}

export const questionGraph = parseQuestionGraph(rawGraph);
