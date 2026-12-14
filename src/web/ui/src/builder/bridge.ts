import { App } from "@modelcontextprotocol/ext-apps";
import type { AnalysisRow, BuilderV2Tools } from "./types";
import { builderDestination } from "./builderDestinations";

type ToolResult = Awaited<ReturnType<App["callServerTool"]>>;

export function toolValue<T>(result: ToolResult): T {
  if (result.isError) {
    throw new Error(
      result.content?.find((c) => c.type === "text")?.text || "The host could not complete this action.",
    );
  }
  if (!result.structuredContent) throw new Error("The host returned an incomplete builder response.");
  return result.structuredContent as T;
}

export function builderTools(app: App): BuilderV2Tools {
  async function call<T>(name: string, args: Record<string, unknown>): Promise<T> {
    return toolValue<T>(await app.callServerTool({ name, arguments: args }, { timeout: 300_000 }));
  }
  const reviewedRows = (rows: AnalysisRow[]) =>
    rows.map(({ resourceId, purpose, impact }) => ({ resourceId, purpose, impact }));
  return {
    open: (sessionId, version) => call("builder_open", {
      sessionId, ...(version ? { version } : {}),
    }),
    groups: () => call("builder_inventory", {}),
    resources: (groupId) => call("builder_inventory", { groupId }),
    analyze: (scope, sessionId) => call("builder_analyze", { ...scope, ...(sessionId ? { sessionId } : {}),
      showMeHandles: [builderDestination("analyze")] }),
    revise: (sessionId, analysisSeq, rows, prompt) => call("builder_revise", {
      sessionId, analysisSeq, rows: reviewedRows(rows),
      ...(prompt ? { prompt } : {}),
      showMeHandles: [builderDestination("analyze")],
    }),
    propose: (sessionId, analysisSeq, rows) => call("builder_propose", {
      sessionId, analysisSeq, rows: reviewedRows(rows), showMeHandles: [builderDestination("propose")],
    }),
    preview: (sessionId, proposalSeq, proposalId) =>
      call("builder_preview", { sessionId, proposalSeq, proposalId }),
    create: (sessionId, proposalSeq, proposalId) =>
      call("builder_create", { sessionId, proposalSeq, proposalId, confirmed: true }),
    grantMonitoring: (sessionId, proposalSeq) =>
      call("builder_grant_monitoring", { sessionId, proposalSeq, confirmed: true }),
    showModel: (sessionId, proposalSeq, tour) => call("builder_open_model", { sessionId, proposalSeq, ...(tour && { tour }) }),
    download: async (name, text) => {
      const mimeType = name.endsWith(".json") ? "application/json" : "text/markdown";
      const result = await app.downloadFile({
        contents: [{ type: "resource", resource: { uri: "file:///" + name, mimeType, text } }],
      });
      if (result.isError) throw new Error("The host could not download " + name + ".");
    },
    planning: (sessionId) => call("builder_planning_open", { sessionId }),
    planningScope: (sessionId, selection) =>
      call("builder_planning_scope", { sessionId, selection }),
    planningAnswer: (sessionId, questionId, answer) =>
      call("builder_planning_answer", {
        sessionId,
        questionId,
        response: answer.state === "answered"
          ? { state: "answered", value: answer.value }
          : { state: answer.state },
      }),
    planningClear: (sessionId, questionId) =>
      call("builder_planning_clear", { sessionId, questionId }),
    planningImport: (sessionId, document) =>
      call("builder_planning_import", { sessionId, document }),
    openQuestionGraph: async (sessionId) => {
      await call("builder_open_question_graph", { sessionId });
    },
    switchVersion: (version, sessionId) => call("builder_switch_version", {
      version, ...(sessionId ? { sessionId } : {}),
    }),
    startV2: (scope, sessionId) => call("builder_v2_start", {
      ...scope, ...(sessionId ? { sessionId } : {}),
    }),
    startV3: (scope, sessionId, autoAnalyze) => call("builder_v3_start", {
      ...scope,
      ...(sessionId ? { sessionId } : {}),
      ...(autoAnalyze !== undefined ? { autoAnalyze } : {}),
    }),
    updateV2: (sessionId, selection, answers, requestId, expectedLedgerCount, refinement, options) =>
      call("builder_v2_update", {
        sessionId,
        selection,
        answers,
        requestId,
        expectedLedgerCount,
        ...(refinement ? { refinement } : {}),
        ...(options?.editDecisionId ? { editDecisionId: options.editDecisionId } : {}),
        ...(options?.steering ? { steering: options.steering } : {}),
      }),
    navigateV2: (sessionId, stage, reviewFrom, options) =>
      call("builder_v2_navigate", {
        sessionId,
        stage,
        ...(reviewFrom ? { reviewFrom } : {}),
        ...(options?.lens ? { lens: options.lens } : {}),
        ...(options?.composition ? { composition: options.composition } : {}),
      }),
    steer: (request) => {
      const args: Record<string, unknown> = { sessionId: request.sessionId };
      if (request.instruction !== undefined && request.instruction !== "") args.instruction = request.instruction;
      if (request.intent !== undefined) args.intent = request.intent;
      if (request.targetNodeIds?.length) args.targetNodeIds = request.targetNodeIds;
      if (request.targetResourceIds?.length) args.targetResourceIds = request.targetResourceIds;
      if (request.selection !== undefined) args.selection = request.selection;
      if (request.edits?.length) args.edits = request.edits;
      if (request.editDecisionId !== undefined) args.editDecisionId = request.editDecisionId;
      if (request.reopenQuestionId !== undefined) args.reopenQuestionId = request.reopenQuestionId;
      if (request.shuffle !== undefined) args.shuffle = request.shuffle;
      if (request.runAgent !== undefined) args.runAgent = request.runAgent;
      if (request.requestId !== undefined) args.requestId = request.requestId;
      if (request.expectedLedgerCount !== undefined) args.expectedLedgerCount = request.expectedLedgerCount;
      return call("builder_steer", args);
    },
    previewV2: (sessionId, proposalSeq, ledgerCount) =>
      call("builder_preview", { sessionId, proposalSeq, proposalId: "v2-model", ledgerCount }),
    createV2: (sessionId, proposalSeq, ledgerCount) =>
      call("builder_create", { sessionId, proposalSeq, proposalId: "v2-model", ledgerCount, confirmed: true }),
  };
}
