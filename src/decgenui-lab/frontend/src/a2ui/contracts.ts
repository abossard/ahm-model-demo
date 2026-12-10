import { z } from "zod";
import {
  DIFF_MARKS,
  HEALTH_STATES,
  ICON_NAMES as ENTITY_ICON_NAMES,
  IMPACTS,
  LAYOUT_MODES,
  ROLLUPS,
  SIGNAL_KINDS,
  VERIFICATIONS,
} from "./healthGraph/vocabulary";

/**
 * Frozen contracts of the A2UI model builder, as Zod 4 schemas and the types they infer.
 * Sources: shared/a2ui/health-builder-wire.schema.json, health-builder-state.schema.json,
 * health-builder-catalog.json and the vendored v1_0 schemas.
 * Deep CloudHealth resource internals (signal rules, ARM properties) stay loose here. The server validates them.
 */

export const A2UI_VERSION = "1.0" as const;
export const HEALTH_CATALOG_ID = "https://decgenui-lab.local/a2ui/catalogs/health-builder/catalog.json" as const;

export const jsonValueSchema = z.json();
export type JsonValue = z.infer<typeof jsonValueSchema>;
export type JsonObject = { [key: string]: JsonValue };

// ---- catalog vocabulary ----

export const BASIC_COMPONENT_NAMES = [
  "Text", "Column", "Row", "List", "Card", "Tabs", "Modal", "Divider",
  "Button", "TextField", "CheckBox", "ChoicePicker", "Slider", "Icon",
] as const;
export const HEALTH_COMPONENT_NAMES = [
  "HealthModelPreview", "HealthDiffLedger", "HealthMilestoneStrip", "HealthReadinessBar",
  "HealthGraphCanvas", "HealthEntityNode", "HealthSignalRow", "HealthRelationshipEdge",
] as const;
export const COMPONENT_NAMES = [...BASIC_COMPONENT_NAMES, ...HEALTH_COMPONENT_NAMES] as const;
export const FUNCTION_NAMES = [
  "required", "regex", "length", "numeric", "email", "formatString", "formatNumber",
  "formatCurrency", "formatDate", "pluralize", "openUrl", "and", "or", "not",
] as const;
export type BasicComponentName = (typeof BASIC_COMPONENT_NAMES)[number];
export type HealthComponentName = (typeof HEALTH_COMPONENT_NAMES)[number];
export type ComponentName = (typeof COMPONENT_NAMES)[number];
export type FunctionName = (typeof FUNCTION_NAMES)[number];

export const ICON_NAMES = [
  "accountCircle", "add", "arrowBack", "arrowForward", "attachFile", "calendarToday", "call", "camera", "check",
  "close", "delete", "download", "edit", "event", "error", "fastForward", "favorite", "favoriteOff", "folder",
  "help", "home", "info", "locationOn", "lock", "lockOpen", "mail", "menu", "moreVert", "moreHoriz",
  "notificationsOff", "notifications", "pause", "payment", "person", "phone", "photo", "play", "print", "refresh",
  "rewind", "search", "send", "settings", "share", "shoppingCart", "skipNext", "skipPrevious", "star", "starHalf",
  "starOff", "stop", "upload", "visibility", "visibilityOff", "volumeDown", "volumeMute", "volumeOff", "volumeUp",
  "warning",
] as const;
export type IconName = (typeof ICON_NAMES)[number];

// ---- A2UI v1.0 common types ----

export const dataBindingSchema = z.strictObject({ "@path": z.string() });
export type DataBinding = z.infer<typeof dataBindingSchema>;

export const functionCallSchema = z.strictObject({
  "@call": z.union([z.enum(FUNCTION_NAMES), z.literal("@index")]),
  catalogId: z.string().optional(),
  args: z.record(z.string(), jsonValueSchema).optional(),
});
export type FunctionCall = z.infer<typeof functionCallSchema>;

export const dynamicStringSchema = z.union([z.string(), dataBindingSchema, functionCallSchema]);
export const dynamicNumberSchema = z.union([z.number(), dataBindingSchema, functionCallSchema]);
export const dynamicBooleanSchema = z.union([z.boolean(), dataBindingSchema, functionCallSchema]);
export const dynamicStringListSchema = z.union([z.array(z.string()), dataBindingSchema, functionCallSchema]);
export type DynamicString = z.infer<typeof dynamicStringSchema>;
export type DynamicNumber = z.infer<typeof dynamicNumberSchema>;
export type DynamicBoolean = z.infer<typeof dynamicBooleanSchema>;
export type DynamicStringList = z.infer<typeof dynamicStringListSchema>;

export const checkRuleSchema = z.strictObject({
  condition: z.union([dataBindingSchema, functionCallSchema]),
  message: z.string().optional(),
});
export type CheckRule = z.infer<typeof checkRuleSchema>;

export const actionSchema = z.union([
  z.strictObject({
    event: z.strictObject({
      name: z.string(),
      userMessage: dynamicStringSchema.optional(),
      context: z.record(z.string(), jsonValueSchema).optional(),
    }),
  }),
  z.strictObject({ functionCall: functionCallSchema }),
]);
export type A2uiAction = z.infer<typeof actionSchema>;
export type A2uiEvent = { name: string; userMessage?: DynamicString; context?: Record<string, JsonValue> };

const extensionsSchema = z.record(z.string(), z.unknown());
const metadataSchema = z.strictObject({ extensions: extensionsSchema.optional() });

const accessibilitySchema = z.strictObject({
  label: dynamicStringSchema.optional(),
  description: dynamicStringSchema.optional(),
  live: z.enum(["off", "polite", "assertive"]).optional(),
  hidden: dynamicBooleanSchema.optional(),
});

const childListSchema = z.union([
  z.array(z.string()),
  z.strictObject({ componentId: z.string(), path: z.string() }),
]);
export type ChildList = z.infer<typeof childListSchema>;

// ---- catalog components ----

const common = {
  id: z.string().min(1),
  "@catalogId": z.string().optional(),
  "@accessibility": accessibilitySchema.optional(),
  "@metadata": metadataSchema.optional(),
};
const weight = z.number().optional();
const checks = z.array(checkRuleSchema).optional();
const justify = z.enum(["start", "center", "end", "spaceBetween", "spaceAround", "spaceEvenly", "stretch"]).optional();
const align = z.enum(["start", "center", "end", "stretch"]).optional();

// The fields of the health graph components take a literal of the vocabulary, a path or a function call.
const dynamicOf = <Literal extends z.ZodType>(literal: Literal) => z.union([literal, dataBindingSchema, functionCallSchema]);
const healthState = dynamicOf(z.enum(HEALTH_STATES));
const diffMark = dynamicOf(z.enum(DIFF_MARKS));
const rollupSchema = z.union([
  z.enum(ROLLUPS),
  z.strictObject({
    policy: dynamicOf(z.enum(ROLLUPS)).optional(), impact: dynamicOf(z.enum(IMPACTS)).optional(),
    weight: dynamicNumberSchema.optional(), threshold: dynamicNumberSchema.optional(),
  }),
  dataBindingSchema,
  functionCallSchema,
]);
const positionSchema = dynamicOf(z.strictObject({ x: dynamicNumberSchema, y: dynamicNumberSchema }));

export const componentSchema = z.discriminatedUnion("component", [
  z.strictObject({
    ...common, component: z.literal("Text"), text: dynamicStringSchema,
    variant: z.enum(["caption", "body"]).optional(), weight,
  }),
  z.strictObject({ ...common, component: z.literal("Column"), children: childListSchema, justify, align, weight }),
  z.strictObject({ ...common, component: z.literal("Row"), children: childListSchema, justify, align, weight }),
  z.strictObject({
    ...common, component: z.literal("List"), children: childListSchema,
    direction: z.enum(["vertical", "horizontal"]).optional(), align, weight,
  }),
  z.strictObject({ ...common, component: z.literal("Card"), child: z.string(), weight }),
  z.strictObject({
    ...common, component: z.literal("Tabs"), weight,
    tabs: z.array(z.strictObject({ title: dynamicStringSchema, child: z.string() })).min(1),
  }),
  z.strictObject({ ...common, component: z.literal("Modal"), trigger: z.string(), content: z.string(), weight }),
  z.strictObject({ ...common, component: z.literal("Divider"), axis: z.enum(["horizontal", "vertical"]).optional(), weight }),
  z.strictObject({
    ...common, component: z.literal("Button"), child: z.string(), action: actionSchema,
    variant: z.enum(["default", "primary", "borderless"]).optional(), "@checks": checks, weight,
  }),
  z.strictObject({
    ...common, component: z.literal("TextField"), label: dynamicStringSchema, value: dynamicStringSchema,
    placeholder: dynamicStringSchema.optional(),
    variant: z.enum(["longText", "number", "shortText", "obscured"]).optional(), "@checks": checks, weight,
  }),
  z.strictObject({
    ...common, component: z.literal("CheckBox"), label: dynamicStringSchema, value: dynamicBooleanSchema,
    "@checks": checks, weight,
  }),
  z.strictObject({
    ...common, component: z.literal("ChoicePicker"),
    label: dynamicStringSchema.optional(),
    variant: z.enum(["multipleSelection", "mutuallyExclusive"]).optional(),
    options: z.array(z.strictObject({ label: dynamicStringSchema, value: z.string() })),
    value: dynamicStringListSchema,
    displayStyle: z.enum(["checkbox", "chips"]).optional(),
    filterable: z.boolean().optional(),
    "@checks": checks, weight,
  }),
  z.strictObject({
    ...common, component: z.literal("Slider"), label: dynamicStringSchema.optional(),
    min: z.number().optional(), max: z.number(), value: dynamicNumberSchema,
    steps: z.number().int().min(1).optional(), "@checks": checks, weight,
  }),
  z.strictObject({
    ...common, component: z.literal("Icon"), weight,
    name: z.union([z.enum(ICON_NAMES), z.strictObject({ svgPath: dynamicStringSchema }), dataBindingSchema]),
  }),
  z.strictObject({
    ...common, component: z.literal("HealthModelPreview"), model: dataBindingSchema, diff: dataBindingSchema.optional(),
    selectedEntityId: dynamicStringSchema.optional(), layoutMode: z.enum(["vertical", "horizontal"]).optional(),
    selectAction: actionSchema.optional(), weight,
  }),
  z.strictObject({
    ...common, component: z.literal("HealthDiffLedger"), diff: dataBindingSchema, model: dataBindingSchema, weight,
  }),
  z.strictObject({
    ...common, component: z.literal("HealthMilestoneStrip"), milestones: dataBindingSchema,
    staleNotice: dynamicStringSchema.optional(), selectAction: actionSchema.optional(), weight,
  }),
  z.strictObject({ ...common, component: z.literal("HealthReadinessBar"), readiness: dataBindingSchema, weight }),
  // A list of the graph is set by its property or by its alias, never by both. The surface graph checks that, as the server does.
  z.strictObject({
    ...common, component: z.literal("HealthGraphCanvas"),
    children: childListSchema.optional(), nodes: childListSchema.optional(), edges: childListSchema.optional(),
    layoutMode: dynamicOf(z.enum(LAYOUT_MODES)).optional(), showSignals: dynamicBooleanSchema.optional(),
    selectedEntityId: dynamicStringSchema.optional(), selectAction: actionSchema.optional(), moveAction: actionSchema.optional(), weight,
  }),
  z.strictObject({
    ...common, component: z.literal("HealthEntityNode"),
    entityId: dynamicStringSchema.optional(), label: dynamicStringSchema, state: healthState.optional(),
    impact: dynamicOf(z.enum(IMPACTS)).optional(), icon: dynamicOf(z.enum(ENTITY_ICON_NAMES)).optional(), badge: diffMark.optional(),
    collapsed: dynamicBooleanSchema.optional(), position: positionSchema.optional(), showSignals: dynamicBooleanSchema.optional(),
    children: childListSchema.optional(), signals: childListSchema.optional(),
  }),
  z.strictObject({
    ...common, component: z.literal("HealthSignalRow"),
    label: dynamicStringSchema, state: healthState.optional(), value: dynamicOf(z.union([z.string(), z.number()])).optional(), unit: dynamicStringSchema.optional(),
    signalKind: dynamicOf(z.enum(SIGNAL_KINDS)).optional(), verification: dynamicOf(z.enum(VERIFICATIONS)).optional(),
    series: dynamicOf(z.array(z.number())).optional(),
  }),
  z.strictObject({
    ...common, component: z.literal("HealthRelationshipEdge"),
    source: dynamicStringSchema, target: dynamicStringSchema, label: dynamicStringSchema.optional(), rollup: rollupSchema.optional(), badge: diffMark.optional(),
  }),
]);
export type A2uiComponent = z.infer<typeof componentSchema>;
export type ComponentOf<Name extends ComponentName> = Extract<A2uiComponent, { component: Name }>;

// ---- agent to renderer (v1_0/agent_to_renderer.json) ----

const componentsListSchema = z.array(componentSchema).min(1);
const dataModelSchema = z.record(z.string(), jsonValueSchema);

export const createSurfaceMessageSchema = z.strictObject({
  version: z.literal(A2UI_VERSION),
  createSurface: z.strictObject({
    surfaceId: z.string(),
    catalogId: z.string().optional(),
    sendDataModel: z.boolean().optional(),
    components: componentsListSchema.optional(),
    dataModel: dataModelSchema.optional(),
    metadata: metadataSchema.optional(),
  }),
});
export const updateComponentsMessageSchema = z.strictObject({
  version: z.literal(A2UI_VERSION),
  updateComponents: z.strictObject({ surfaceId: z.string(), components: componentsListSchema }),
});
export const updateDataModelMessageSchema = z.strictObject({
  version: z.literal(A2UI_VERSION),
  updateDataModel: z.strictObject({ surfaceId: z.string(), path: z.string().optional(), value: jsonValueSchema }),
});
export const deleteSurfaceMessageSchema = z.strictObject({
  version: z.literal(A2UI_VERSION),
  deleteSurface: z.strictObject({ surfaceId: z.string() }),
});
export const callRendererFunctionMessageSchema = z.strictObject({
  version: z.literal(A2UI_VERSION),
  callRendererFunction: z.strictObject({
    surfaceId: z.string().optional(),
    functionCallId: z.string(),
    callFunction: functionCallSchema,
  }),
});
export const agentFunctionResponseMessageSchema = z.strictObject({
  version: z.literal(A2UI_VERSION),
  agentFunctionResponse: z.strictObject({
    functionCallId: z.string(),
    value: jsonValueSchema.optional(),
    error: z.strictObject({ code: z.string(), message: z.string() }).optional(),
  }),
});

export const agentMessageSchema = z.union([
  createSurfaceMessageSchema,
  updateComponentsMessageSchema,
  updateDataModelMessageSchema,
  deleteSurfaceMessageSchema,
  callRendererFunctionMessageSchema,
  agentFunctionResponseMessageSchema,
]);
export type A2uiAgentMessage = z.infer<typeof agentMessageSchema>;

/**
 * An agent message as it crosses the wire. Only the version is checked here. A component that this renderer cannot read
 * must reach the surface engine, which names the problem and lets the shell report it to the agent. A wire failure would hide it.
 */
export const agentMessageEnvelopeSchema = z.looseObject({ version: z.literal(A2UI_VERSION) });
export type AgentMessageEnvelope = z.infer<typeof agentMessageEnvelopeSchema>;
export type CreateSurfaceMessage = z.infer<typeof createSurfaceMessageSchema>;
export type UpdateComponentsMessage = z.infer<typeof updateComponentsMessageSchema>;
export type UpdateDataModelMessage = z.infer<typeof updateDataModelMessageSchema>;
export type DeleteSurfaceMessage = z.infer<typeof deleteSurfaceMessageSchema>;

// ---- renderer to agent (v1_0/renderer_to_agent.json, narrowed by RendererTurnMessage) ----

export const timestampSchema = z.iso.datetime({ offset: true });

export const actionEnvelopeSchema = z.strictObject({
  version: z.literal(A2UI_VERSION),
  action: z.strictObject({
    name: z.string(),
    userMessage: z.string().optional(),
    surfaceId: z.string(),
    sourceComponentId: z.string(),
    timestamp: timestampSchema,
    context: z.record(z.string(), jsonValueSchema),
    metadata: metadataSchema.optional(),
  }),
});
export type ActionEnvelope = z.infer<typeof actionEnvelopeSchema>;

export const VALIDATION_ERROR_CODES = ["VALIDATION_FAILED", "UNALLOWED_PARENT", "UNALLOWED_CHILD"] as const;
export type ValidationErrorCode = (typeof VALIDATION_ERROR_CODES)[number];
export const validationErrorSchema = z.strictObject({
  code: z.enum(VALIDATION_ERROR_CODES),
  surfaceId: z.string(),
  path: z.string(),
  message: z.string(),
});
export const genericErrorSchema = z.looseObject({
  code: z.string().refine(code => !(VALIDATION_ERROR_CODES as readonly string[]).includes(code)),
  message: z.string(),
  surfaceId: z.string().optional(),
  functionCallId: z.string().optional(),
}).refine(error => (error.surfaceId === undefined) !== (error.functionCallId === undefined), {
  message: "A generic error names a surfaceId or a functionCallId, not both.",
});
export const errorEnvelopeSchema = z.strictObject({
  version: z.literal(A2UI_VERSION),
  error: z.union([validationErrorSchema, genericErrorSchema]),
});
export type ErrorEnvelope = z.infer<typeof errorEnvelopeSchema>;

export const CHAT_ACTION_NAME = "chat_message" as const;
export const CHAT_SOURCE_COMPONENT_ID = "chat-rail" as const;
export const MAX_CHAT_LENGTH = 16_000;

export const rendererTurnMessageSchema = z.union([actionEnvelopeSchema, errorEnvelopeSchema]).refine(message => {
  if (!("action" in message) || message.action.name !== CHAT_ACTION_NAME) return true;
  const { userMessage, sourceComponentId } = message.action;
  return sourceComponentId === CHAT_SOURCE_COMPONENT_ID
    && typeof userMessage === "string" && userMessage.length >= 1 && userMessage.length <= MAX_CHAT_LENGTH;
}, { message: "A chat_message action needs userMessage (1 to 16000 characters) and sourceComponentId 'chat-rail'." });
export type RendererTurnMessage = ActionEnvelope | ErrorEnvelope;

// ---- shared wire primitives ----

export const sessionIdSchema = z.string().regex(/^[A-Za-z0-9_-]{8,64}$/);
export const turnIdSchema = z.string().regex(/^[A-Za-z0-9_-]{4,64}$/);
export const revisionSchema = z.number().int().min(0);
export const etagSchema = z.string().min(1).max(512);

export const problemDetailsSchema = z.strictObject({
  type: z.string(),
  title: z.string().min(1).max(200),
  status: z.number().int().min(400).max(599),
  detail: z.string().min(1).max(4000),
  instance: z.string().optional(),
  errors: z.record(z.string(), z.array(z.string())).optional(),
  currentRevision: revisionSchema.optional(),
  currentEtag: etagSchema.optional(),
  repairAttempt: z.number().int().min(0).max(3).optional(),
});
export type ProblemDetails = z.infer<typeof problemDetailsSchema>;

export const turnUsageSchema = z.strictObject({
  inputTokens: z.number().int().min(0),
  outputTokens: z.number().int().min(0),
  totalTokens: z.number().int().min(0),
  latencyMs: z.number().int().min(0),
  cachedTokens: z.number().int().min(0).optional(),
  reasoningTokens: z.number().int().min(0).optional(),
});
export type BuilderTurnUsage = z.infer<typeof turnUsageSchema>;

// ---- canonical state (health-builder-state.schema.json) ----

export const stageSchema = z.enum(["intent", "analysis", "plan", "review", "resources", "model"]);
export type Stage = z.infer<typeof stageSchema>;
export const impactSchema = z.enum(["Limited", "Standard", "Suppressed"]);
export type Impact = z.infer<typeof impactSchema>;
export const provenanceSchema = z.enum(["inventory", "reader", "measurement", "assumption", "user"]);

export const intentHypothesisSchema = z.strictObject({
  id: z.string().min(1),
  kind: z.enum(["workload_class", "outcome", "scope", "flow", "goal"]),
  title: z.string().min(1),
  rationale: z.string().optional(),
  suggestedValue: z.string().optional(),
  status: z.enum(["proposed", "accepted", "edited", "rejected"]),
});

export const planningQuestionItemSchema = z.strictObject({
  id: z.string().min(1),
  topic: z.string().min(1),
  prompt: z.string().min(1),
  rationale: z.string().optional(),
  options: z.array(z.string()),
  allowFreeform: z.boolean(),
  defaultOption: z.string().optional(),
  status: z.enum(["open", "answered", "skipped"]),
  selectedOptions: z.array(z.string()).optional(),
  freeformText: z.string().optional(),
});

export const planDocumentsSchema = z.strictObject({
  planMarkdown: z.string(),
  modelSpecMarkdown: z.string(),
  generatedAtUtc: timestampSchema,
});

export const planningDataSchema = z.object({
  intentHypotheses: z.array(intentHypothesisSchema).optional(),
  questionList: z.array(planningQuestionItemSchema).optional(),
  planDocuments: planDocumentsSchema.optional(),
  workloadConfirmed: z.boolean().optional(),
});

export const outcomeSchema = z.strictObject({
  id: z.string(),
  name: z.string().min(1),
  summary: z.string().optional(),
  healthObjective: z.number().min(0).max(100).optional(),
});

export const azureResourceSchema = z.strictObject({
  id: z.string(),
  name: z.string().min(1),
  type: z.string().min(1),
  resourceGroup: z.string().min(1),
  location: z.string().min(1),
  availabilityState: z.enum(["Available", "Degraded", "Unavailable", "Unknown"]),
  availabilityObservedAtUtc: timestampSchema.optional(),
  metrics: z.array(z.looseObject({ id: z.string(), displayName: z.string() })),
  tags: z.record(z.string(), z.string()).optional(),
});
export type AzureResource = z.infer<typeof azureResourceSchema>;

export const milestoneSchema = z.strictObject({
  id: stageSchema,
  label: z.string().min(1),
  status: z.enum(["pending", "active", "done", "stale"]),
  detail: z.string().optional(),
});
export type Milestone = z.infer<typeof milestoneSchema>;

export const readinessSchema = z.strictObject({
  score: z.number().min(0),
  maxScore: z.number().min(1),
  maturity: z.string().min(1),
  answeredCount: z.number().int().min(0),
  openGapCount: z.number().int().min(0),
  blockerCount: z.number().int().min(0),
  warningCount: z.number().int().min(0),
  applyEligible: z.boolean(),
});
export type Readiness = z.infer<typeof readinessSchema>;

export const openGapSchema = z.strictObject({
  id: z.string(),
  summary: z.string().min(1),
  questionId: z.string().optional(),
  targetEntityId: z.string().optional(),
  targetResourceIds: z.array(z.string()).optional(),
  severity: z.enum(["info", "warning", "blocking"]).optional(),
  provenance: provenanceSchema,
});

const signalListSchema = z.array(z.unknown());
const signalGroupsSchema = z.looseObject({
  azureResource: z.looseObject({ signals: signalListSchema.optional() }).optional(),
  azureLogAnalytics: z.looseObject({ signals: signalListSchema.optional() }).optional(),
  azureMonitorWorkspace: z.looseObject({ signals: signalListSchema.optional() }).optional(),
});
export const previewEntitySchema = z.strictObject({
  name: z.string().min(1),
  properties: z.looseObject({
    displayName: z.string().optional(),
    impact: impactSchema.optional(),
    healthObjective: z.number().optional(),
    icon: z.looseObject({ iconName: z.string() }).optional(),
    canvasPosition: z.strictObject({ x: z.number(), y: z.number() }).optional(),
    signalGroups: signalGroupsSchema.optional(),
    healthState: z.string().optional(),
  }),
});
export const previewRelationshipSchema = z.strictObject({
  name: z.string().min(1),
  properties: z.looseObject({
    parentEntityName: z.string().min(1),
    childEntityName: z.string().min(1),
    displayName: z.string().optional(),
  }),
});
export const previewSignalDefinitionSchema = z.strictObject({
  name: z.string().min(1),
  properties: z.looseObject({}),
});
export const previewModelSchema = z.strictObject({
  entities: z.array(previewEntitySchema),
  relationships: z.array(previewRelationshipSchema),
  signalDefinitions: z.array(previewSignalDefinitionSchema),
});
export type PreviewEntity = z.infer<typeof previewEntitySchema>;
export type PreviewRelationship = z.infer<typeof previewRelationshipSchema>;
export type PreviewModel = z.infer<typeof previewModelSchema>;

export const diffChangeSchema = z.strictObject({
  id: z.string().min(1),
  op: z.enum(["add", "change", "remove"]),
  kind: z.enum(["entity", "relationship", "signalDefinition"]),
  name: z.string().min(1),
  before: jsonValueSchema.optional(),
  after: jsonValueSchema.optional(),
  reason: z.string().min(1),
});
export const healthDiffSchema = z.strictObject({
  kind: z.literal("diff"),
  summary: z.string().min(1),
  changes: z.array(diffChangeSchema),
  verification: z.array(z.strictObject({
    entity: z.string(),
    signal: z.string(),
    query: z.string(),
    status: z.enum(["verified", "not_run", "denied", "unsupported", "unknown", "failed"]),
    value: jsonValueSchema.optional(),
    error: z.string().nullable().optional(),
  })),
  findings: z.array(z.strictObject({
    severity: z.enum(["low", "medium", "high", "blocking"]),
    entity: z.string(),
    text: z.string(),
    changeIds: z.array(z.string()).optional(),
  })),
});
export type DiffChange = z.infer<typeof diffChangeSchema>;
export type HealthDiff = z.infer<typeof healthDiffSchema>;

const healthSignalSchema = z.looseObject({
  id: z.string(),
  name: z.string(),
  kind: z.enum(["AzureResourceMetric", "LogAnalyticsQuery", "PrometheusMetricsQuery", "AzureResourceHealth"]),
});

export const chatEntrySchema = z.strictObject({
  id: z.string().min(1),
  role: z.enum(["user", "assistant"]),
  text: z.string().min(1),
  turnId: z.string().min(4).max(64),
  revision: revisionSchema,
  timestampUtc: timestampSchema,
});
export type ChatEntry = z.infer<typeof chatEntrySchema>;

export const compiledPreviewSchema = z.strictObject({
  planDocuments: planningDataSchema.shape.planDocuments,
  schemaVersion: z.literal("1.0.0"),
  scopeHash: z.string().regex(/^[0-9a-f]{16}$/),
  compiledAtUtc: timestampSchema,
  model: previewModelSchema,
  diff: healthDiffSchema,
  signals: z.array(healthSignalSchema),
  readiness: readinessSchema,
  milestones: z.array(milestoneSchema),
  domainErrors: z.array(z.strictObject({
    code: z.string(), path: z.string().optional(), message: z.string(), repairable: z.boolean().optional(),
  })),
});
export type CompiledPreview = z.infer<typeof compiledPreviewSchema>;

export const surfaceDataModelSchema = z.strictObject({
  ...planningDataSchema.omit({ workloadConfirmed: true }).shape,
  model: previewModelSchema,
  diff: healthDiffSchema,
  signals: z.array(healthSignalSchema),
  gaps: z.array(openGapSchema),
  readiness: readinessSchema,
  milestones: z.array(milestoneSchema),
  resources: z.array(azureResourceSchema),
  stage: stageSchema,
  draft: z.record(z.string(), jsonValueSchema),
  ui: z.record(z.string(), jsonValueSchema),
});
export type SurfaceDataModel = z.infer<typeof surfaceDataModelSchema>;

export const committedSurfaceSchema = z.strictObject({
  surfaceId: z.string().min(1).max(128),
  catalogId: z.literal(HEALTH_CATALOG_ID),
  revision: revisionSchema,
  components: z.array(z.looseObject({ id: z.string().min(1), component: z.string().min(1) })).min(1),
  dataModel: surfaceDataModelSchema,
  messages: z.array(agentMessageEnvelopeSchema),
  updatedAtUtc: timestampSchema,
});
export type CommittedSurface = z.infer<typeof committedSurfaceSchema>;

export const builderStateSchema = z.strictObject({
  ...planningDataSchema.omit({ planDocuments: true }).shape,
  deepAnalysisCompleted: z.boolean().optional(),
  modelName: z.string(),
  resourceGroup: z.string().min(1),
  location: z.string().min(1),
  workloadClass: z.string().min(1),
  architectureFlavor: z.string().min(1),
  outcomes: z.array(outcomeSchema),
  availableResources: z.array(azureResourceSchema),
  selectedResourceIds: z.array(z.string()),
  resourceOverrides: z.record(z.string(), z.strictObject({
    purpose: z.string(), impact: impactSchema, provenance: provenanceSchema,
  })),
  flows: z.array(z.looseObject({
    id: z.string(), name: z.string(), components: z.array(z.looseObject({ id: z.string(), name: z.string() })),
  })),
  answerLedger: z.array(z.looseObject({ questionId: z.string(), state: z.string() })),
  openGaps: z.array(openGapSchema),
  stage: stageSchema,
  chatHistory: z.array(chatEntrySchema),
  compiledPreview: compiledPreviewSchema,
  dataModelOwnership: z.looseObject({
    serverOwnedPaths: z.array(z.string()),
    surfaceOwnedPaths: z.array(z.string()),
  }),
  surface: committedSurfaceSchema,
});
export type BuilderState = z.infer<typeof builderStateSchema>;

// ---- wire (health-builder-wire.schema.json) ----

export const transcriptRecordSchema = z.discriminatedUnion("direction", [
  z.strictObject({
    direction: z.literal("agent_to_renderer"), turnId: turnIdSchema, revision: revisionSchema, message: agentMessageEnvelopeSchema,
  }),
  z.strictObject({
    direction: z.literal("renderer_to_agent"), turnId: turnIdSchema, revision: revisionSchema, message: rendererTurnMessageSchema,
  }),
]);
export type TranscriptRecord = z.infer<typeof transcriptRecordSchema>;
export type TranscriptDirection = TranscriptRecord["direction"];

export const builderSessionSnapshotSchema = z.strictObject({
  sessionId: sessionIdSchema,
  revision: revisionSchema,
  etag: etagSchema,
  updatedAtUtc: timestampSchema,
  state: builderStateSchema,
  surface: committedSurfaceSchema,
  compiledPreview: compiledPreviewSchema,
  chatHistory: z.array(chatEntrySchema),
  transcript: z.array(transcriptRecordSchema),
});
export type BuilderSessionSnapshot = z.infer<typeof builderSessionSnapshotSchema>;

export const customScopeSchema = z.strictObject({
  subscriptionId: z.string(),
  resourceGroup: z.string().min(1).max(90).optional(),
  location: z.string().min(1).max(100).optional(),
  resourceIds: z.array(z.string()).min(1).optional(),
});
export type CustomScope = z.infer<typeof customScopeSchema>;

export type CreateSessionRequest = { workloadId: string } | { customScope: CustomScope };

export const createSessionResponseSchema = z.strictObject({
  sessionId: sessionIdSchema,
  revision: revisionSchema,
  etag: etagSchema,
  surfaceId: z.string().min(1).max(128),
  catalogId: z.literal(HEALTH_CATALOG_ID),
  snapshot: builderSessionSnapshotSchema,
});
export type CreateSessionResponse = z.infer<typeof createSessionResponseSchema>;

export type TurnRequest = { turnId: string; expectedRevision: number; message: RendererTurnMessage };

export const turnResponseSchema = z.strictObject({
  status: z.literal("ok"),
  sessionId: sessionIdSchema,
  turnId: turnIdSchema,
  baseRevision: revisionSchema,
  revision: revisionSchema,
  etag: etagSchema,
  summary: z.string().min(1).max(400),
  assistantReply: z.string().min(1).max(MAX_CHAT_LENGTH),
  messages: z.array(agentMessageEnvelopeSchema).min(1).max(128),
  repairAttempts: z.number().int().min(0).max(3),
  snapshot: builderSessionSnapshotSchema,
  usage: turnUsageSchema.optional(),
});
export type TurnResponse = z.infer<typeof turnResponseSchema>;

export const progressDataSchema = z.strictObject({
  stage: z.string(),
  message: z.string(),
  round: z.number().int().min(1).optional(),
  revision: revisionSchema.optional(),
  tokensIn: z.number().int().min(0).optional(),
  tokensOut: z.number().int().min(0).optional(),
  tokensTotal: z.number().int().min(0).optional(),
  elapsedMs: z.number().int().min(0).optional(),
});
export type BuilderProgress = z.infer<typeof progressDataSchema>;

export const messageDataSchema = z.strictObject({
  index: z.number().int().min(0),
  total: z.number().int().min(1),
  message: agentMessageEnvelopeSchema,
});
export type BuilderMessageData = z.infer<typeof messageDataSchema>;

export const assistantDataSchema = z.strictObject({ text: z.string().min(1).max(MAX_CHAT_LENGTH) });

export const SSE_EVENT_NAMES = ["progress", "a2ui_message", "assistant_reply", "committed", "conflict", "failed"] as const;
export type SseEventName = (typeof SSE_EVENT_NAMES)[number];

// ---- starter workloads, scope and resources ----

export const starterWorkloadSchema = z.strictObject({
  id: z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/),
  name: z.string().min(1),
  description: z.string().min(1),
  resourceGroup: z.string().min(1),
  location: z.string().min(1),
  workloadClass: z.string().min(1),
  architectureFlavor: z.string().min(1),
  outcomes: z.array(outcomeSchema).min(1),
  resourceIds: z.array(z.string()).min(1),
});
export type StarterWorkload = z.infer<typeof starterWorkloadSchema>;

export const defaultAzureScopeSchema = z.strictObject({
  subscriptionId: z.string().min(1),
  resourceGroup: z.string().min(1).max(90),
});
export type DefaultAzureScope = z.infer<typeof defaultAzureScopeSchema>;

export const azureResourceGroupSchema = z.strictObject({
  subscriptionId: z.string().min(1),
  resourceGroup: z.string().min(1).max(90),
  location: z.string().max(100),
  subscriptionName: z.string().min(1).max(200).optional(),
});
export type AzureResourceGroup = z.infer<typeof azureResourceGroupSchema>;

export const azureResourceGroupListSchema = z.strictObject({
  allowAnyScope: z.boolean(),
  defaultScope: defaultAzureScopeSchema.optional(),
  resourceGroups: z.array(azureResourceGroupSchema),
});
export type AzureResourceGroupList = z.infer<typeof azureResourceGroupListSchema>;

export const starterWorkloadCatalogSchema = z.strictObject({
  schemaVersion: z.literal("1.0.0"),
  subscriptionId: z.string().min(1),
  workloads: z.array(starterWorkloadSchema).min(1),
  resources: z.array(azureResourceSchema).min(1),
  defaultAzureScope: defaultAzureScopeSchema.optional(),
});
export type StarterWorkloadCatalog = z.infer<typeof starterWorkloadCatalogSchema>;

export const azureResourceListSchema = z.strictObject({
  subscriptionId: z.string().min(1),
  resourceGroup: z.string().min(1).max(90),
  resources: z.array(azureResourceSchema),
});
export type AzureResourceList = z.infer<typeof azureResourceListSchema>;

// ---- catalog document (GET /api/a2ui-builder/catalog) ----

const catalogEntrySchema = z.record(z.string(), z.unknown());
const hasKeys = (names: readonly string[]) => (value: Record<string, unknown>) => names.every(name => name in value);

export const catalogDocumentSchema = z.strictObject({
  $schema: z.literal("https://json-schema.org/draft/2020-12/schema"),
  $id: z.literal(HEALTH_CATALOG_ID),
  protocolVersion: z.literal(A2UI_VERSION),
  title: z.string(),
  description: z.string(),
  catalogId: z.literal(HEALTH_CATALOG_ID),
  instructions: z.string().optional(),
  components: z.record(z.string(), catalogEntrySchema).refine(hasKeys(COMPONENT_NAMES), { message: "The catalog lacks a component." }),
  functions: z.record(z.string(), catalogEntrySchema).refine(hasKeys(FUNCTION_NAMES), { message: "The catalog lacks a function." }),
  $defs: z.record(z.string(), catalogEntrySchema).refine(hasKeys(["anyComponent", "anyFunction", "Weight"]), {
    message: "The catalog lacks a shared definition.",
  }),
});
export type BuilderCatalogDocument = z.infer<typeof catalogDocumentSchema>;
