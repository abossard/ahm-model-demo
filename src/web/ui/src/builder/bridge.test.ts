import type { App } from "@modelcontextprotocol/ext-apps";
import { describe, expect, it, vi } from "vitest";
import { builderTools } from "./bridge";

describe("builder MCP turn descriptors", () => {
  it.each([undefined, "created"] as const)("opens the saved model with tour=%s", async tour => {
    const callServerTool = vi.fn().mockResolvedValue({structuredContent: {target: {}}});
    const client = builderTools({callServerTool} as unknown as App);
    await client.showModel("topic", 2, tour);
    expect(callServerTool.mock.calls[0]![0]).toEqual({
      name: "builder_open_model", arguments: tour ? {sessionId: "topic", proposalSeq: 2, tour} : {sessionId: "topic", proposalSeq: 2},
    });
  });
  it.each(["analyze", "revise", "propose"] as const)("sends the current %s destination vocabulary", async phase => {
    const callServerTool = vi.fn().mockResolvedValue({structuredContent: {sessionId: "session"}});
    const client = builderTools({callServerTool} as unknown as App);
    if (phase === "analyze") await client.analyze({groupIds: [], resourceIds: ["id"], modelName: "demo", destinationGroupId: "group"}, null);
    else if (phase === "revise") await client.revise("session", 1, [], "Check latency.");
    else await client.propose("session", 2, []);
    const request = callServerTool.mock.calls[0]![0];
    expect(request.name).toBe("builder_" + phase);
    expect(request.arguments.showMeHandles).toHaveLength(1);
    const [descriptor] = request.arguments.showMeHandles;
    expect(descriptor).toMatchObject({name: "builder", idDescription: expect.stringContaining("signal/Rn")});
    expect(descriptor.idDescription.includes("design/<id>")).toBe(phase === "propose");
    expect(descriptor.idDescription.length).toBeLessThanOrEqual(256);
  });
  it("uses the shared Session planning tools for scope, answers, clears and imports", async () => {
    const callServerTool = vi.fn().mockResolvedValue({ structuredContent: { planning: {} } });
    const client = builderTools({ callServerTool } as unknown as App);
    const selection = {
      workloadId: "interactive",
      architectureId: "spa",
      selectedResourceTypes: ["Microsoft.Web/sites"],
    };
    await client.planningScope("topic", selection);
    await client.planningAnswer("topic", "Q_LATENCY", { state: "answered", value: 3 });
    await client.planningClear("topic", "Q_LATENCY");
    await client.planningImport("topic", { schema_version: "1.0.0", questions: [] });
    await client.openQuestionGraph("topic");

    expect(callServerTool.mock.calls.map(([request]) => request)).toEqual([
      { name: "builder_planning_scope", arguments: { sessionId: "topic", selection } },
      {
        name: "builder_planning_answer",
        arguments: { sessionId: "topic", questionId: "Q_LATENCY", response: { state: "answered", value: 3 } },
      },
      { name: "builder_planning_clear", arguments: { sessionId: "topic", questionId: "Q_LATENCY" } },
      {
        name: "builder_planning_import",
        arguments: { sessionId: "topic", document: { schema_version: "1.0.0", questions: [] } },
      },
      { name: "builder_open_question_graph", arguments: { sessionId: "topic" } },
    ]);
  });

  it("wires unified V3 builder tools through the shared MCP client", async () => {
    const callServerTool = vi.fn().mockResolvedValue({ structuredContent: { sessionId: "s3", version: "v3" } });
    const client = builderTools({ callServerTool } as unknown as App);

    await client.switchVersion("v3", "s3");
    await client.startV3!(
      { groupIds: ["/subscriptions/sub/resourceGroups/rg-web-stack"], resourceIds: [], destinationGroupId: "/subscriptions/sub/resourceGroups/rg-web-stack", modelName: "hm-web" },
      null,
      true,
    );
    await client.navigateV2("s3", "active", undefined, { lens: "graph75", composition: "r4-4" });
    await client.steer!({
      sessionId: "s3",
      instruction: "Prioritize latency on ingress.",
      intent: "latency",
      targetNodeIds: ["hm-web-resource-1"],
      edits: [{ questionId: "Q_WORKLOAD_COMPLETION", response: { state: "answered", value: "stored" } }],
      editDecisionId: "dec-1-0",
      reopenQuestionId: "Q_WORKLOAD_COMPLETION",
      shuffle: false,
      runAgent: true,
      requestId: "req-1",
      expectedLedgerCount: 2,
    });

    expect(callServerTool.mock.calls.map(([request]) => request)).toEqual([
      { name: "builder_switch_version", arguments: { version: "v3", sessionId: "s3" } },
      {
        name: "builder_v3_start",
        arguments: {
          groupIds: ["/subscriptions/sub/resourceGroups/rg-web-stack"],
          resourceIds: [],
          destinationGroupId: "/subscriptions/sub/resourceGroups/rg-web-stack",
          modelName: "hm-web",
          autoAnalyze: true,
        },
      },
      {
        name: "builder_v2_navigate",
        arguments: { sessionId: "s3", stage: "active", lens: "graph75", composition: "r4-4" },
      },
      {
        name: "builder_steer",
        arguments: {
          sessionId: "s3",
          instruction: "Prioritize latency on ingress.",
          intent: "latency",
          targetNodeIds: ["hm-web-resource-1"],
          edits: [{ questionId: "Q_WORKLOAD_COMPLETION", response: { state: "answered", value: "stored" } }],
          editDecisionId: "dec-1-0",
          reopenQuestionId: "Q_WORKLOAD_COMPLETION",
          shuffle: false,
          runAgent: true,
          requestId: "req-1",
          expectedLedgerCount: 2,
        },
      },
    ]);
  });
});
