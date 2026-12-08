import { createServer } from "node:http";

const port = Number(process.env.FAKE_AGENT_PORT ?? "18088");
const sessions = new Map();

function keyOf(ownerId, sessionId) {
  return `${ownerId}\0${sessionId}`;
}

function buildBoardSpec(title, items) {
  const rows = items.map(item => [item.name, String(item.amount), item.status]);
  const total = items.reduce((sum, item) => sum + Number(item.amount || 0), 0);
  const doneCount = items.filter(item => item.status === "done").length;

  const elements = {
    m_total: { type: "Metric", props: { label: "Total", value: String(total) } },
    m_done: { type: "Metric", props: { label: "Completed", value: String(doneCount), trend: doneCount > 0 ? "up" : "neutral" } },
    metrics: { type: "LayoutGrid", props: { columns: 2 }, children: ["m_total", "m_done"] },
    tbl: { type: "DataTable", props: { headers: ["Item", "Amount", "Status"], rows } },
    btn_complete: {
      type: "ActionButton",
      props: { label: "Mark first done", actionId: "mark-done", payload: { index: 0 } },
    },
    form_checks: {
      type: "InputForm",
      props: {
        title: "Batch status checks",
        actionId: "save-checks",
        submitLabel: "Save checks",
        fields: items.map((item, idx) => ({
          name: `item_${idx}`,
          label: item.name,
          kind: "checkbox",
          defaultChecked: item.status === "done",
        })),
      },
    },
    form_add: {
      type: "InputForm",
      props: {
        title: "Add entry",
        actionId: "add-entry",
        submitLabel: "Add entry",
        fields: [
          { name: "name", label: "Name", kind: "text", required: true },
          { name: "amount", label: "Amount", kind: "number", required: true },
          { name: "status", label: "Status", kind: "select", options: ["open", "done"] },
        ],
      },
    },
    root: {
      type: "Card",
      props: { title, description: "Stateful session rendered from canonical storage." },
      children: ["metrics", "tbl", "form_checks", "btn_complete", "form_add"],
    },
  };

  return { root: "root", elements };
}

function initialPatches(spec) {
  const order = ["m_total", "m_done", "metrics", "tbl", "form_checks", "btn_complete", "form_add", "root"];
  const lines = order.map(id => JSON.stringify({ op: "add", path: `/elements/${id}`, value: spec.elements[id] }));
  lines.push(JSON.stringify({ op: "add", path: "/root", value: spec.root }));
  return lines;
}

function updatePatches(spec) {
  return [
    JSON.stringify({ op: "replace", path: "/elements/m_total", value: spec.elements.m_total }),
    JSON.stringify({ op: "replace", path: "/elements/m_done", value: spec.elements.m_done }),
    JSON.stringify({ op: "replace", path: "/elements/tbl", value: spec.elements.tbl }),
    JSON.stringify({ op: "replace", path: "/elements/form_checks", value: spec.elements.form_checks }),
  ];
}

function handleEnvelope(envelope) {
  const key = keyOf(envelope.ownerId, envelope.sessionId);
  const existing = sessions.get(key) ?? null;

  if (envelope.op === "create_session") {
    if (existing) {
      return { status: "ok", ...existing };
    }
    const created = {
      sessionId: envelope.sessionId,
      revision: 0,
      etag: '"v0"',
      turnId: null,
      baseRevision: 0,
      catalogVersion: "e2e",
      conversationId: envelope.conversationId ?? null,
      title: "New session",
      domain: "general",
      summary: null,
      state: { items: [] },
      uiSpec: { root: "", elements: {} },
      patches: [],
      history: [],
    };
    sessions.set(key, created);
    return { status: "ok", ...created };
  }

  if (envelope.op === "get_session") {
    if (!existing) {
      return { status: "not_found", sessionId: envelope.sessionId, revision: 0, error: "Session not found." };
    }
    return { status: "ok", ...existing };
  }

  if (envelope.op !== "turn") {
    return { status: "failed", sessionId: envelope.sessionId, revision: existing?.revision ?? 0, error: "Unsupported op." };
  }

  if (existing && existing.turnId === envelope.turnId) {
    return { status: "ok", ...existing };
  }

  const currentRevision = existing?.revision ?? 0;
  if (envelope.expectedRevision !== currentRevision) {
    return {
      status: "conflict",
      sessionId: envelope.sessionId,
      revision: currentRevision,
      etag: existing?.etag ?? null,
      error: `Revision conflict: expected ${envelope.expectedRevision}, current is ${currentRevision}.`,
    };
  }

  const hasUi = Boolean(existing?.uiSpec?.root);
  let title = existing?.title ?? "Workspace";
  let domain = existing?.domain ?? "general";
  let items = hasUi ? existing.state.items.map(item => ({ ...item })) : [];
  let summary = "Updated session";

  if (envelope.kind === "prompt") {
    const prompt = String(envelope.prompt ?? "");
    if (/lisbon|budget|trip/i.test(prompt)) {
      title = "Lisbon trip budget";
      domain = "trip-budget";
      if (!hasUi) items = [{ name: "Hotel", amount: 240, status: "open" }];
    } else if (/incident|outage|triage/i.test(prompt)) {
      title = "Incident triage";
      domain = "incident-triage";
      if (!hasUi) items = [{ name: "API latency", amount: 1, status: "open" }];
    } else {
      title = "Study checklist";
      domain = "study-checklist";
      if (!hasUi) items = [{ name: "Raft paper", amount: 1, status: "open" }];
    }
    summary = `Processed prompt: ${prompt.slice(0, 80)}`;
  } else if (envelope.kind === "action") {
    if (envelope.actionId === "add-entry") {
      items.push({
        name: String(envelope.payload?.name ?? "Entry"),
        amount: Number(envelope.payload?.amount ?? 0),
        status: String(envelope.payload?.status ?? "open"),
      });
      summary = `Added ${envelope.payload?.name ?? "Entry"}`;
    } else if (envelope.actionId === "mark-done") {
      const idx = Number(envelope.payload?.index ?? 0);
      if (items[idx]) items[idx].status = "done";
      summary = `Marked item ${idx} done`;
    } else if (envelope.actionId === "save-checks") {
      items = items.map((item, idx) => ({
        ...item,
        status: envelope.payload?.[`item_${idx}`] ? "done" : "open",
      }));
      summary = "Saved batched checks";
    }
  }

  const nextSpec = buildBoardSpec(title, items);
  const patches = hasUi ? updatePatches(nextSpec) : initialPatches(nextSpec);
  const nextRevision = currentRevision + 1;
  const usage = {
    inputTokens: 420,
    outputTokens: 115,
    totalTokens: 535,
    latencyMs: 90,
    cachedTokens: 64,
    reasoningTokens: 0,
  };
  const nextDoc = {
    sessionId: envelope.sessionId,
    revision: nextRevision,
    etag: `"v${nextRevision}"`,
    turnId: envelope.turnId,
    baseRevision: currentRevision,
    catalogVersion: "e2e",
    conversationId: envelope.conversationId ?? existing?.conversationId ?? null,
    title,
    domain,
    summary,
    usage,
    state: { items },
    uiSpec: nextSpec,
    patches,
    history: [
      ...(existing?.history ?? []),
      {
        turnId: envelope.turnId,
        revision: nextRevision,
        kind: envelope.kind,
        inputSummary: envelope.kind === "prompt" ? String(envelope.prompt) : `action:${envelope.actionId}`,
        outputSummary: summary,
        timestampUtc: new Date().toISOString(),
        usage,
      },
    ],
  };

  sessions.set(key, nextDoc);
  return { status: "ok", ...nextDoc };
}

const server = createServer((req, res) => {
  if (req.method === "GET" && req.url === "/readiness") {
    res.writeHead(200, { "Content-Type": "text/plain" });
    res.end("Healthy");
    return;
  }

  if (req.method === "POST" && req.url === "/responses") {
    let body = "";
    req.on("data", chunk => { body += chunk; });
    req.on("end", () => {
      try {
        const parsed = JSON.parse(body);
        const envelope = JSON.parse(parsed.input);
        const result = handleEnvelope(envelope);
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({
          id: "resp_test",
          status: "completed",
          output: [{ type: "message", role: "assistant", content: [{ type: "output_text", text: JSON.stringify(result) }] }],
        }));
      } catch (error) {
        res.writeHead(400, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: String(error) }));
      }
    });
    return;
  }

  res.writeHead(404);
  res.end();
});

server.listen(port, "127.0.0.1", () => {
  process.stdout.write(`Fake agent server listening on http://127.0.0.1:${port}\n`);
});
