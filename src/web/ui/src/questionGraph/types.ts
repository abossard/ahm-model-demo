export type NodeKind =
  | "outcome"
  | "scenario"
  | "flow"
  | "component"
  | "resource"
  | "signal"
  | "evidence"
  | "question"
  | "decision";

export type SourceClass = "inventory" | "reader" | "user" | "assumption" | "research";
export type Resolution = "resolved" | "available" | "open" | "proposed";
export type Confidence = "observed" | "inferred" | "proposed";
export type Relation = "requires" | "measures" | "answers" | "enables" | "details" | "suggests";
export type UnlockState = "ready" | "candidate" | "explore";
export type EvidenceState = "observed" | "absent" | "denied" | "unsupported" | "unknown";
export type AnswerState = "unanswered" | "answered" | "unknown" | "declined";
export type Provenance = "inventory" | "reader" | "measurement" | "assumption" | "user";
export type ResolutionChannel = Provenance;
export type ProposalMode = "none" | "prefill" | "assumption";
export type QuestionValue = boolean | number | string | readonly string[];
export type ArchitectureFlavorMap = Readonly<Record<string, readonly string[]>>;

export type DryRunAnswer = (
  | { readonly state: "answered"; readonly value: QuestionValue }
  | { readonly state: "unknown" | "declined" }
) & {
  readonly scopeHash?: string;
  readonly provenance?: Provenance;
  readonly updatedAt?: string;
  readonly questionId?: string;
  readonly stale?: boolean;
};

export type RecordedAnswer = DryRunAnswer;
export type RecordedAnswers = Readonly<Record<string, RecordedAnswer>>;
export type DryRunAnswers = RecordedAnswers;
export type QuestionViewState = "ask-next" | "ready" | "waiting" | "not-asked" | "outside";

export interface QuestionViewStatus {
  readonly state: QuestionViewState;
  readonly label: string;
  readonly activeOrder?: number;
  readonly blockers: readonly string[];
  readonly escalatedFrom?: readonly string[];
  readonly stale?: boolean;
  readonly branchIds?: readonly string[];
}

export interface LiveAzureResource {
  readonly id: string;
  readonly name: string;
  readonly type: string;
  readonly location?: string;
  readonly availabilityState?: string;
}

export interface AnswerLedgerEvent {
  readonly seq: number;
  readonly ts: string;
  readonly decisionKey: string;
  readonly questionId: string;
  readonly state: "answered" | "unknown" | "declined" | "cleared";
  readonly value?: QuestionValue;
  readonly provenance: Provenance;
  readonly scopeHash: string;
}

export interface PlanningSelection {
  readonly workloadId?: string;
  readonly workloadIds?: readonly string[];
  readonly architectureId?: string;
  readonly architectureFlavors?: Readonly<Record<string, string>>;
  readonly outcomeId?: string;
  readonly outcomeIds?: readonly string[];
  readonly focusId?: string;
  readonly focusIds?: readonly string[];
  readonly selectedResourceTypes: readonly string[];
}

export interface PlanningScope {
  readonly workloadClass: string;
  readonly workloadClasses?: readonly string[];
  readonly architectureFlavor: string;
  readonly architectureFlavors?: Readonly<Record<string, string>>;
  readonly outcomeId?: string;
  readonly outcomeIds?: readonly string[];
  readonly focusId?: string;
  readonly focusIds?: readonly string[];
  readonly selectedTypes?: readonly string[];
}

export interface PlanningState {
  readonly sessionId: string;
  readonly analysisSeq?: number;
  readonly graph: QuestionGraph;
  readonly scope: PlanningScope;
  readonly scopeHash: string;
  readonly answers: RecordedAnswers;
  readonly ledgerCount: number;
  readonly resources: readonly LiveAzureResource[];
  readonly requestForAnswers: RequestForAnswers;
  readonly selection?: PlanningSelection;
  readonly gaps?: readonly (string | { readonly id?: string; readonly summary?: string })[];
  readonly suggestedWorkloads?: readonly unknown[];
  readonly suggestedOutcomes?: readonly unknown[];
  readonly pressingGaps?: readonly unknown[];
  readonly shuffleCursor?: number;
  readonly steering?: readonly unknown[];
  readonly activityEvents?: readonly unknown[];
  readonly reopenedQuestionId?: string | null;
}

export interface PriorityFactors {
  readonly decisionImpact: number;
  readonly downstreamGain: number;
  readonly uncertainty: number;
  readonly answerBurden: number;
}

export interface EvidenceRef {
  readonly label: string;
  readonly url?: string;
}

export interface ResourceRequirement {
  readonly label: string;
  readonly anyOf: readonly string[];
}

export interface ResourceOption {
  readonly id: string;
  readonly name: string;
  readonly type: string;
  readonly sampleName: string;
  readonly workloadClasses?: readonly string[];
}

export type ResourceChoice = Pick<ResourceOption, "id" | "name" | "type"> & {
  readonly sampleName?: string;
};

export interface WorkloadClass {
  readonly id: string;
  readonly label: string;
  readonly architectures: readonly { readonly id: string; readonly label: string }[];
  readonly recommendedResourceTypes?: readonly string[];
  readonly rationale?: string;
  readonly backed?: boolean;
  readonly matchedResourceIds?: readonly string[];
  readonly provenance?: string;
  readonly dynamic?: boolean;
}

export interface WorkloadSuggestion {
  readonly workload: WorkloadClass;
  readonly suggested: boolean;
  readonly matchedResourceTypes: readonly string[];
  readonly matchedResourceNames: readonly string[];
}

export interface ResourceSuggestion {
  readonly resource: ResourceOption;
  readonly suggested: boolean;
  readonly matchedWorkloads: readonly WorkloadClass[];
  readonly matchedOutcomes: readonly OutcomeNode[];
}

export interface OutcomeSuggestion {
  readonly outcome: OutcomeNode;
  readonly preferred: boolean;
  readonly score: number;
  readonly matchedWorkloads: readonly WorkloadClass[];
  readonly matchedResourceNames: readonly string[];
}

export interface BranchCoverage {
  readonly rootId: string;
  readonly title: string;
  readonly kind: "outcome" | "scenario";
  readonly answeredCount: number;
  readonly readyCount: number;
  readonly blockedCount: number;
  readonly totalQuestions: number;
}

interface QuestionOption {
  readonly value: string;
  readonly label: string;
}

export type QuestionWidget =
  | { readonly type: "boolean"; readonly proposed?: boolean }
  | { readonly type: "number"; readonly unit?: string; readonly min?: number; readonly max?: number; readonly proposed?: number }
  | { readonly type: "text"; readonly proposed?: string }
  | {
      readonly type: "single_select";
      readonly options: readonly QuestionOption[];
      readonly allow_other?: boolean;
      readonly proposed?: string;
    }
  | {
      readonly type: "multi_select";
      readonly options: readonly QuestionOption[];
      readonly allow_other?: boolean;
      readonly proposed?: readonly string[];
    }
  | {
      readonly type: "select_resource";
      readonly resource_types?: readonly string[];
      readonly scope?: string;
      readonly proposed?: string;
    };

export interface PlannerQuestion {
  readonly id: string;
  readonly gap_refs: readonly string[];
  readonly question: string;
  readonly rationale: string;
  readonly widget: QuestionWidget;
}

export type QuestionResponse =
  | { readonly state: "answered"; readonly value: QuestionValue; readonly by?: string; readonly at?: string }
  | { readonly state: "unknown" | "declined"; readonly by?: string; readonly at?: string };

export interface RequestQuestion extends PlannerQuestion {
  readonly response?: QuestionResponse;
}

export interface RequestForAnswers {
  readonly schema_version: "1.0.0";
  readonly questions: readonly RequestQuestion[];
}

interface NodeBase {
  readonly id: string;
  readonly kind: NodeKind;
  readonly title: string;
  readonly summary: string;
  readonly description: string;
  readonly sourceClass: SourceClass;
  readonly resolution: Resolution;
  readonly confidence: Confidence;
  readonly priority: number;
  readonly tags: readonly string[];
  readonly resourceTypes?: readonly string[];
  readonly resourceIds?: readonly string[];
  readonly architectureFlavors?: ArchitectureFlavorMap;
  readonly origin?: "catalog" | "agent";
  readonly evidence?: readonly EvidenceRef[];
  readonly children?: readonly string[];
  readonly evidenceState?: EvidenceState;
  readonly observedAt?: string;
}

export interface OutcomeNode extends NodeBase {
  readonly kind: "outcome";
  readonly workloadClasses?: readonly string[];
  readonly resourceRequirements?: readonly ResourceRequirement[];
  readonly preferredWorkloadClasses?: readonly string[];
  readonly preferredResourceTypes?: readonly string[];
}

export interface ScenarioNode extends NodeBase {
  readonly kind: "scenario";
  readonly workloadClasses: readonly string[];
  readonly triggerTypes: readonly string[];
  readonly resourceRequirements: readonly ResourceRequirement[];
}

export interface QuestionNode extends NodeBase {
  readonly kind: "question";
  readonly question: PlannerQuestion;
  readonly decisionKey: string;
  readonly dependsOn: readonly string[];
  readonly suppressedByAbsentEvidence?: readonly string[];
  readonly resolutionChannel: ResolutionChannel;
  readonly answerState: AnswerState;
  readonly answerValue?: QuestionValue;
  readonly proposalMode: ProposalMode;
  readonly proposalSource?: "agent";
  readonly priorityFactors: PriorityFactors;
}

export type GraphNode =
  | OutcomeNode
  | ScenarioNode
  | QuestionNode
  | (NodeBase & { readonly kind: Exclude<NodeKind, "outcome" | "scenario" | "question"> });

export interface GraphEdge {
  readonly id: string;
  readonly source: string;
  readonly target: string;
  readonly relation: Relation;
  readonly label?: string;
}

export interface ResearchLens {
  readonly id: string;
  readonly title: string;
  readonly model: string;
  readonly report: string;
}

export interface QuestionGraph {
  readonly schema_version: string;
  readonly title: string;
  readonly summary: string;
  readonly workloadClasses: readonly WorkloadClass[];
  readonly resources: readonly ResourceOption[];
  readonly nodes: readonly GraphNode[];
  readonly edges: readonly GraphEdge[];
  readonly research: readonly ResearchLens[];
}

export interface QuestionPlan {
  readonly backlog: readonly QuestionNode[];
  readonly ready: readonly QuestionNode[];
  readonly activeRound: readonly QuestionNode[];
  readonly blocked: readonly QuestionNode[];
  readonly suppressed: readonly QuestionNode[];
  readonly escalated: readonly QuestionNode[];
  readonly stale: readonly QuestionNode[];
  readonly blockedBy: Readonly<Record<string, readonly string[]>>;
  readonly escalatedBy: Readonly<Record<string, readonly string[]>>;
  readonly questionBranches: Readonly<Record<string, readonly string[]>>;
  readonly branchCoverage: readonly BranchCoverage[];
}

export interface NodeRating {
  readonly score: number;
  readonly note: string;
  readonly updatedAt: string;
}

export type Ratings = Readonly<Record<string, NodeRating>>;
