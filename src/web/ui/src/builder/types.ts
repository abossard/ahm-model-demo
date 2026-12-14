import type { ActivityEvent, DiffTaskResult, ModelSelection, TaskStatus } from "../model/types";
import type { DryRunAnswer, PlannerQuestion, PlanningSelection, PlanningState, RequestForAnswers } from "../questionGraph/types";
import type { NextStep, ShowMeAction, ShowMeDescriptor } from "../showMe";

export interface ResourceGroup {
  id: string;
  name: string;
  subscriptionId: string;
  location: string;
}

export interface AzureResource {
  id: string;
  name: string;
  type: string;
  location: string;
}

export interface ResourceScope {
  groupIds: string[];
  resourceIds: string[];
  destinationGroupId: string;
  modelName: string;
}

export interface AnalysisRow {
  resourceId: string;
  displayName: string;
  purpose: string;
  impact: "Standard" | "Limited" | "Suppressed";
}

export interface Analysis {
  nextSteps?: NextStep[];
  kind: "builderAnalysis";
  showMe?: Record<string, ShowMeAction>;
  summary: string;
  rows: AnalysisRow[];
  plan?: {
    objective: string;
    flows: { name: string; objective: string; failureScenario: string;
      components: { name: string; resourceIds: string[]; signal: string }[] }[];
    gaps: string[];
    decisions?: { choice: string; reason: string; basis: "inventory" | "measurement" | "assumption" | "userInput"; resourceIds: string[] }[];
  };
  metrics?: (MetricSample & { operator: "GreaterThan" | "LessThan"; threshold: number })[];
  omittedMetrics?: {resourceId: string; reason: string}[];
  questions?: PlannerQuestion[];
  gapItems?: { id: string; kind: "research" | "lookup" | "user input" | "assumption"; summary: string; questionId?: string }[];
}

interface MetricSample {
  resourceId: string;
  metricNamespace: string;
  metricName: string;
  aggregation: string;
  sample: number;
}

export interface BuilderEvidence {
  resources?: (AzureResource & {availabilityState?: string})[];
  observedMetrics?: (MetricSample & {unit: string; observedAt: string; count?: number})[];
  signalChecks?: {resourceId: string; status: string; detail: string}[];
}

export interface Proposal {
  id: string;
  title: string;
  summary: string;
  tradeoff: string;
  groups: { name: string; purpose: string; resourceIds: string[] }[];
}

export type BuilderVersion = "v1" | "v2" | "v3";
export type V3Composition = "r4-1" | "r4-2" | "r4-3" | "r4-4" | "r4-5" | "r4-6";
export type V3Lens = "graph75" | "balanced" | "inputs70";
export type V3Provenance = "azure_verified" | "inferred" | "user_provided" | "uncertain" | "needs_input";
export type SteeringIntent = "availability" | "latency" | "alerts" | "assumptions" | "outcomes" | "resilience" | "custom";

export interface PreviewEntitySignal {
  name: string;
  kind: string;
  status: string;
  value?: string | number | null;
  threshold?: number;
  operator?: string;
  provenance?: V3Provenance;
}

export interface PreviewEntity {
  name: string;
  displayName: string;
  x: number;
  y: number;
  resourceId?: string;
  impact: string;
  purpose?: string;
  kind?: "root" | "flow" | "component" | "group" | "resource";
  sourceId?: string;
  provenance?: V3Provenance;
  proposalState?: "confirmed" | "proposed";
  signals?: PreviewEntitySignal[];
}

export interface PreviewRelationship {
  parent: string;
  child: string;
  provenance?: V3Provenance;
  proposalState?: "confirmed" | "proposed";
}

export interface SuggestedWorkload {
  id: string;
  label: string;
  rationale: string;
  backed: boolean;
  matchedResourceIds: string[];
  expectedResourceTypes: string[];
  provenance: V3Provenance;
}

export interface SuggestedOutcome {
  id: string;
  label: string;
  summary: string;
  backed: boolean;
  requiredResourceTypes: string[];
  missingResourceTypes: string[];
  relatedWorkloadIds: string[];
  provenance: V3Provenance;
}

export interface PressingGap {
  questionId: string;
  decisionKey: string;
  title: string;
  question: string;
  rationale: string;
  scope: "workload" | "flow" | "node" | string;
  targetNodeId?: string | null;
  targetResourceIds: string[];
  provenance: V3Provenance;
  priorityFactors?: {
    decisionImpact: number;
    downstreamGain: number;
    uncertainty: number;
    answerBurden: number;
  };
  dependsOn: string[];
  widget: PlannerQuestion["widget"];
  score: number;
  deferred: boolean;
  reopened: boolean;
}

export interface V3ActivityEvent {
  id: string;
  seq: number;
  kind: "decision" | "clear" | "defer" | "scope" | "shuffle" | "reopen" | "steer" | "batch";
  timestamp: string;
  label: string;
  detail: string;
  decisionId?: string;
  decisionKey?: string;
  questionId?: string;
  value?: unknown;
  previousValue?: unknown;
  state?: string;
  editable: boolean;
  replaced: boolean;
  batchId?: string;
}

export interface SteeringDirective {
  id: string;
  seq: number;
  instruction: string;
  intent: SteeringIntent;
  targetNodeIds: string[];
  targetResourceIds: string[];
  timestamp: string;
}

export interface QuestionTargetBinding {
  questionId: string;
  targetNodeId: string;
  targetResourceIds: string[];
  scope: string;
  ancestorNodeIds: string[];
  edgeIds: string[];
}

export interface ReadinessSummary {
  score: number;
  maxScore: number;
  maturity: "resource_only" | "outcome_oriented" | "applied" | string;
  answeredCount: number;
  openGapCount: number;
  blockerCount: number;
  warningCount: number;
  applyEligible: boolean;
}

export interface ExecutionStep {
  id: string;
  label: string;
  status: "done" | "running" | "pending" | "failed" | string;
  detail: string;
}

export interface DiffSummary {
  entityCount: number;
  relationshipCount: number;
  changedEntities: string[];
  changedEdges: string[];
  blockers: number;
  warnings: number;
  delta: NonNullable<Preview["delta"]>;
}

export interface Preview {
  structure?: "planned" | "direct" | "grouped";
  id: string;
  title: string;
  summary: string;
  tradeoff: string;
  entities: PreviewEntity[];
  relationships: PreviewRelationship[];
  monitoringScopes: string[];
  diff: Pick<DiffTaskResult, "findings" | "verification">;
  plan: string;
  modelspec: string;
  requestForAnswers?: RequestForAnswers;
  plannedAlerts?: {
    entity: string;
    entityDisplayName: string;
    states: ("Degraded" | "Unhealthy")[];
    reason: string;
    basis: "assumption" | "userInput";
    status: "proposed";
    provenance?: V3Provenance;
  }[];
  delta?: {
    kind: "composition" | "signal" | "threshold" | "alert" | "question" | "gap";
    summary: string;
    basis: "inventory" | "measurement" | "assumption" | "userInput";
    resourceIds?: string[];
    questionIds?: string[];
  }[];
}

export interface BuilderTask<Result> {
  seq: number;
  status: TaskStatus;
  showMeHandles?: ShowMeDescriptor[];
  builder: Partial<ResourceScope> & BuilderEvidence & {
    phase: string;
    updateId?: string;
    rows?: AnalysisRow[];
    metrics?: Analysis["metrics"];
    analysisSeq?: number;
    revision?: { analysisSeq: number; prompt: string };
    previousPlan?: Analysis["plan"];
    previousMetrics?: Analysis["metrics"];
    previousOmittedMetrics?: Analysis["omittedMetrics"];
  };
  result?: Result;
  activity?: ActivityEvent[];
  createdAt?: string;
  finishedAt?: string;
  usage?: {
    inputTokens?: number;
    cachedInputTokens?: number;
    outputTokens?: number;
    reasoningTokens?: number;
    totalTokens?: number;
  };
  error?: { message: string };
}

export interface BuilderV2StateBlock {
  stage: BuilderStage;
  reviewFrom: BuilderReviewStage;
  baseline: boolean;
  needsUpdate: boolean;
  preview: Preview;
  questionTargets?: Record<string, QuestionTargetBinding>;
  openQuestionIdsByNode?: Record<string, string[]>;
  readiness?: ReadinessSummary;
  executionSteps?: ExecutionStep[];
  diffSummary?: DiffSummary;
  pendingUpdate?: {
    selection: PlanningSelection;
    answers: V2AnswerEdit[];
    refinement: string;
    requestId: string;
    expectedLedgerCount: number;
  };
}

export interface BuilderV3StateBlock extends BuilderV2StateBlock {
  lens: V3Lens;
  composition: V3Composition;
  suggestedWorkloads: SuggestedWorkload[];
  suggestedOutcomes: SuggestedOutcome[];
  pressingGaps: PressingGap[];
  shuffleCursor: number;
  steering: SteeringDirective[];
  activityEvents: V3ActivityEvent[];
  reopenedQuestionId: string | null;
}

export interface BuilderState {
  sessionId: string | null;
  version?: BuilderVersion;
  target?: ModelSelection & { location?: string };
  analysis?: BuilderTask<Analysis>;
  planning?: PlanningState;
  failedRevision?: BuilderTask<Analysis>;
  updating?: BuilderTask<Analysis>;
  proposal?: BuilderTask<{ kind: "builderProposals"; proposals: Proposal[]; showMe?: Record<string, ShowMeAction>; nextSteps?: NextStep[] }>;
  creation?: {
    status: "creating" | "partial" | "created";
    inProgress?: boolean;
    proposalId: string;
    error?: string;
    written: string[];
    principalId?: string;
    monitoringScopes?: string[];
    monitoringAccess?: Record<string, { status: "confirmed" | "failed"; message?: string }>;
    target?: ModelSelection;
  };
  v2?: BuilderV2StateBlock;
  v3?: BuilderV3StateBlock;
  initialComposition?: V3Composition;
}

export type V2ReviewStage = "resource-model" | "workload" | "customize";
export type V2Stage = "resources" | V2ReviewStage | "review";
export type BuilderReviewStage = V2ReviewStage | "active";
export type BuilderStage = "resources" | BuilderReviewStage | "review";
export type V2AnswerEdit = {
  questionId: string;
  response: DryRunAnswer | { state: "cleared" };
};
export type V3AnswerEdit = {
  questionId: string;
  response: DryRunAnswer | { state: "cleared" | "deferred" };
};

export interface SteeringInput {
  text?: string;
  intent?: SteeringIntent;
  targetNodeIds?: string[];
  targetResourceIds?: string[];
}

export interface BuilderSteerRequest {
  sessionId: string;
  instruction?: string;
  intent?: SteeringIntent;
  targetNodeIds?: string[];
  targetResourceIds?: string[];
  selection?: Partial<PlanningSelection>;
  edits?: V3AnswerEdit[];
  editDecisionId?: string;
  reopenQuestionId?: string;
  shuffle?: boolean;
  runAgent?: boolean;
  requestId?: string;
  expectedLedgerCount?: number;
}

export interface BuilderTools {
  open(sessionId: string, version?: BuilderVersion): Promise<BuilderState>;
  groups(): Promise<{ groups: ResourceGroup[] }>;
  resources(groupId: string): Promise<{ resources: AzureResource[] }>;
  analyze(scope: ResourceScope, sessionId: string | null): Promise<BuilderState>;
  revise(sessionId: string, analysisSeq: number, rows: AnalysisRow[], prompt?: string): Promise<BuilderState>;
  propose(sessionId: string, analysisSeq: number, rows: AnalysisRow[]): Promise<BuilderState>;
  preview(sessionId: string, proposalSeq: number, proposalId: string): Promise<Preview>;
  create(sessionId: string, proposalSeq: number, proposalId: string): Promise<BuilderState>;
  grantMonitoring(sessionId: string, proposalSeq: number): Promise<BuilderState>;
  showModel(sessionId: string, proposalSeq: number, tour?: "created"): Promise<void>;
  download(name: "plan.md" | "modelspec.md" | "request_for_answers.json", contents: string): Promise<void>;
  planning(sessionId: string): Promise<{ planning: PlanningState }>;
  planningScope(sessionId: string, selection: PlanningSelection): Promise<{ planning: PlanningState }>;
  planningAnswer(sessionId: string, questionId: string, answer: DryRunAnswer): Promise<{ planning: PlanningState }>;
  planningClear(sessionId: string, questionId: string): Promise<{ planning: PlanningState }>;
  planningImport(sessionId: string, document: unknown): Promise<{ planning: PlanningState }>;
  openQuestionGraph(sessionId: string): Promise<void>;
}

export interface BuilderV2Tools extends BuilderTools {
  switchVersion(version: BuilderVersion, sessionId: string | null): Promise<{ sessionId: string | null; version: BuilderVersion }>;
  startV2(scope: ResourceScope, sessionId: string | null): Promise<BuilderState>;
  startV3?(scope: ResourceScope, sessionId: string | null, autoAnalyze?: boolean): Promise<BuilderState>;
  updateV2(
    sessionId: string,
    selection: PlanningSelection,
    answers: V2AnswerEdit[],
    requestId: string,
    expectedLedgerCount: number,
    refinement: string,
    options?: { editDecisionId?: string; steering?: SteeringInput },
  ): Promise<BuilderState>;
  navigateV2(
    sessionId: string,
    stage: BuilderStage,
    reviewFrom?: BuilderReviewStage,
    options?: { lens?: V3Lens; composition?: V3Composition },
  ): Promise<BuilderState>;
  steer?(request: BuilderSteerRequest): Promise<BuilderState>;
  previewV2(sessionId: string, proposalSeq: number, ledgerCount: number): Promise<Preview>;
  createV2(sessionId: string, proposalSeq: number, ledgerCount: number): Promise<BuilderState>;
}

export const isRunning = (task: { status: TaskStatus } | undefined): boolean =>
  task?.status === "queued" || task?.status === "running";

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : "The operation could not be completed.";
}
