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
export type ResolutionChannel = "inventory" | "reader" | "measurement" | "assumption" | "user";
export type ProposalMode = "none" | "prefill" | "assumption";
export type QuestionValue = boolean | number | string | readonly string[];

export type DryRunAnswer =
  | { readonly state: "answered"; readonly value: QuestionValue }
  | { readonly state: "unknown" | "declined" };

export type DryRunAnswers = Readonly<Record<string, DryRunAnswer>>;
export type QuestionViewState = "ask-next" | "ready" | "waiting" | "not-asked" | "outside";

export interface QuestionViewStatus {
  readonly state: QuestionViewState;
  readonly label: string;
  readonly activeOrder?: number;
  readonly blockers: readonly string[];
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
}

export interface WorkloadClass {
  readonly id: string;
  readonly label: string;
  readonly architectures: readonly { readonly id: string; readonly label: string }[];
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
  readonly evidence?: readonly EvidenceRef[];
  readonly children?: readonly string[];
  readonly evidenceState?: EvidenceState;
  readonly observedAt?: string;
}

export interface OutcomeNode extends NodeBase {
  readonly kind: "outcome";
  readonly workloadClasses?: readonly string[];
  readonly resourceRequirements?: readonly ResourceRequirement[];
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
  readonly schema_version: "2.0.0";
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
  readonly blockedBy: Readonly<Record<string, readonly string[]>>;
}

export interface NodeRating {
  readonly score: number;
  readonly note: string;
  readonly updatedAt: string;
}

export type Ratings = Readonly<Record<string, NodeRating>>;
