#!/usr/bin/env node

import { spawn } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { closeSync, openSync } from "node:fs";
import {
  chmod,
  mkdir,
  readFile,
  readdir,
  rename,
  rm,
  writeFile,
} from "node:fs/promises";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { homedir } from "node:os";
import { basename, join, resolve } from "node:path";
import { performance } from "node:perf_hooks";
import { fileURLToPath } from "node:url";

const require = createRequire(new URL("../frontend/package.json", import.meta.url));
const { chromium } = require("@playwright/test");

const SCRIPT_PATH = fileURLToPath(import.meta.url);
const BASE_URL = process.env.DECGENUI_EVAL_URL ?? "http://localhost:5195/#a2ui-builder";
const STATE_HOME = resolve(
  process.env.DECGENUI_EVAL_HOME
    ?? join(homedir(), ".local", "state", "decgenui-eval"),
);
const SLOT_PATTERN = /^[a-z0-9][a-z0-9_-]{0,63}$/;
const TURN_ARCHIVE_PATTERN = "turn-NNN.json";
const WAIT_TIMEOUT_MS = 240_000;

const usage = `Usage:
  node src/decgenui-lab/eval/driver.mjs start <slot> <workload>
  node src/decgenui-lab/eval/driver.mjs act <slot> <actions-json>
  node src/decgenui-lab/eval/driver.mjs inspect <slot>
  node src/decgenui-lab/eval/driver.mjs screenshot <slot> <output.png>
  node src/decgenui-lab/eval/driver.mjs export <slot> [output-directory]
  node src/decgenui-lab/eval/driver.mjs stop <slot>`;

function assertSlot(slot) {
  if (!SLOT_PATTERN.test(slot ?? "")) {
    throw new Error(`Invalid slot '${slot ?? ""}'.`);
  }
  return slot;
}

function slotRoot(stateHome, slot) {
  return join(stateHome, "slots", assertSlot(slot));
}

function metadataPath(stateHome, slot) {
  return join(slotRoot(stateHome, slot), "worker.json");
}

async function atomicJson(path, value) {
  await mkdir(join(path, ".."), { recursive: true });
  const temporary = `${path}.${randomUUID()}.next`;
  await writeFile(temporary, `${JSON.stringify(value, null, 2)}\n`, {
    encoding: "utf8",
    mode: 0o600,
  });
  await rename(temporary, path);
  await chmod(path, 0o600);
}

async function readJson(path) {
  return JSON.parse(await readFile(path, "utf8"));
}

async function readMetadata(stateHome, slot) {
  try {
    const value = await readJson(metadataPath(stateHome, slot));
    if (
      typeof value.port !== "number"
      || typeof value.token !== "string"
    ) {
      throw new Error(`Invalid worker metadata for slot '${slot}'.`);
    }
    return value;
  } catch (error) {
    if (error?.code === "ENOENT") return null;
    throw error;
  }
}

async function workerRequest(stateHome, slot, pathname, body = {}) {
  const metadata = await readMetadata(stateHome, slot);
  if (!metadata) throw new Error(`Slot '${slot}' is not running. Run start first.`);
  const response = await fetch(`http://127.0.0.1:${metadata.port}${pathname}`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-decgenui-token": metadata.token,
    },
    body: JSON.stringify(body),
  }).catch(error => {
    throw new Error(`Cannot reach slot '${slot}': ${error.message}`);
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(payload.error ?? `Slot '${slot}' failed with HTTP ${response.status}.`);
  return payload;
}

async function runningWorker(stateHome, slot) {
  try {
    await workerRequest(stateHome, slot, "/health");
    return true;
  } catch {
    return false;
  }
}

async function waitForWorker(stateHome, slot, child, timeoutMs = 60_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const metadata = await readMetadata(stateHome, slot);
    if (metadata) {
      try {
        const payload = await workerRequest(stateHome, slot, "/health");
        if (payload.ok) return metadata;
      } catch {
        // The worker writes metadata before its server finishes accepting requests.
      }
    }
    if (child.exitCode !== null) {
      const logPath = join(slotRoot(stateHome, slot), "worker.log");
      let tail = "";
      try {
        const text = await readFile(logPath, "utf8");
        tail = text.split(/\r?\n/).slice(-12).join("\n");
      } catch {
        // The log may not exist when process setup fails.
      }
      throw new Error(`Slot '${slot}' exited during start.${tail ? `\n${tail}` : ""}`);
    }
    await new Promise(resolveSleep => setTimeout(resolveSleep, 150));
  }
  throw new Error(`Timed out while starting slot '${slot}'.`);
}

async function startSlot(slot, workload) {
  assertSlot(slot);
  if (!workload) throw new Error("start requires <workload>.");
  if (await runningWorker(STATE_HOME, slot)) {
    throw new Error(`Slot '${slot}' is already running.`);
  }
  await rm(slotRoot(STATE_HOME, slot), { recursive: true, force: true });
  await mkdir(slotRoot(STATE_HOME, slot), { recursive: true });

  const timestamp = new Date().toISOString().replaceAll(":", "").replaceAll(".", "");
  const runDir = join(STATE_HOME, "runs", slot, timestamp);
  await mkdir(join(runDir, "turns"), { recursive: true });
  const config = {
    slot,
    workload,
    runDir,
    stateHome: STATE_HOME,
    baseUrl: BASE_URL,
  };
  const logFd = openSync(join(slotRoot(STATE_HOME, slot), "worker.log"), "a", 0o600);
  const child = spawn(
    process.execPath,
    [SCRIPT_PATH, "__worker", JSON.stringify(config)],
    {
      detached: true,
      stdio: ["ignore", logFd, logFd],
      env: process.env,
    },
  );
  closeSync(logFd);
  child.unref();
  await waitForWorker(STATE_HOME, slot, child);
  return workerRequest(STATE_HOME, slot, "/inspect");
}

function parseActions(raw) {
  if (!raw) throw new Error("act requires <actions-json>.");
  let value;
  try {
    value = JSON.parse(raw);
  } catch (error) {
    throw new Error(`Invalid actions JSON: ${error.message}`);
  }
  const actions = Array.isArray(value) ? value : [value];
  if (!actions.length) throw new Error("The action list cannot be empty.");
  return actions;
}

async function runClient() {
  const [, , command, slotValue, argument] = process.argv;
  if (!command || command === "--help" || command === "-h") {
    console.log(usage);
    return;
  }
  const commandSet = new Set(["start", "act", "inspect", "screenshot", "export", "stop"]);
  if (!commandSet.has(command)) throw new Error(`Unknown command '${command}'.\n${usage}`);
  const slot = assertSlot(slotValue);

  if (command === "start") {
    console.log(JSON.stringify(await startSlot(slot, argument), null, 2));
    return;
  }
  if (command === "act") {
    console.log(JSON.stringify(
      await workerRequest(STATE_HOME, slot, "/act", { actions: parseActions(argument) }),
      null,
      2,
    ));
    return;
  }
  if (command === "inspect") {
    console.log(JSON.stringify(await workerRequest(STATE_HOME, slot, "/inspect"), null, 2));
    return;
  }
  if (command === "screenshot") {
    if (!argument) throw new Error("screenshot requires <output.png>.");
    console.log(JSON.stringify(
      await workerRequest(STATE_HOME, slot, "/screenshot", {
        outputPng: resolve(argument),
      }),
      null,
      2,
    ));
    return;
  }
  if (command === "export") {
    console.log(JSON.stringify(
      await workerRequest(STATE_HOME, slot, "/export", {
        outputDir: argument ? resolve(argument) : null,
      }),
      null,
      2,
    ));
    return;
  }
  console.log(JSON.stringify(await workerRequest(STATE_HOME, slot, "/stop"), null, 2));
}

async function runWorker(config) {
  const slot = assertSlot(config.slot);
  const stateHome = resolve(config.stateHome);
  const runDir = resolve(config.runDir);
  const baseUrl = String(config.baseUrl);
  const token = randomBytes(24).toString("hex");
  const telemetry = {
    structuredInputs: 0,
    freeTextEvents: 0,
    freeTextChars: 0,
    effectiveClicks: 0,
    noOpClicks: 0,
    turnLatenciesMs: [],
    errors: [],
  };
  let browser;
  let context;
  let page;
  let server;
  let turnNumber = 0;
  let preTextSaved = false;
  let stopping = false;
  let resolveStopped;
  const stopped = new Promise(resolve => { resolveStopped = resolve; });

  const cleanMetadata = async () => {
    const metadata = await readMetadata(stateHome, slot).catch(() => null);
    if (metadata?.pid === process.pid) {
      await rm(metadataPath(stateHome, slot), { force: true });
    }
  };

  const stopWorker = async () => {
    if (stopping) return;
    stopping = true;
    if (server?.listening) {
      await new Promise(resolveClose => server.close(() => resolveClose()));
    }
    await context?.close().catch(() => {});
    await browser?.close().catch(() => {});
    await cleanMetadata();
    resolveStopped();
  };

  try {
    browser = await chromium.launch({ headless: true });
    context = await browser.newContext({
      viewport: { width: 1600, height: 1100 },
    });
    page = await context.newPage();
    page.on("pageerror", error => recordError(telemetry, "ui", error));
    page.on("requestfailed", request => {
      recordError(
        telemetry,
        "network",
        new Error(`${request.method()} ${request.url()} failed: ${request.failure()?.errorText ?? "unknown"}`),
      );
    });

    await page.goto(BASE_URL || baseUrl, { waitUntil: "domcontentloaded" });
    await startWorkload(page, String(config.workload));

    server = createServer((request, response) => {
      void handleControlRequest(
        request,
        response,
        {
          slot,
          token,
          telemetry,
          page,
          runDir,
          stopWorker,
          savePreTextSnapshot: async () => {
            if (preTextSaved) return false;
            const snapshot = await inspectPage(page);
            await atomicJson(join(runDir, "pre_text_snapshot.json"), snapshot);
            preTextSaved = true;
            return true;
          },
          nextTurn: async (actions, operation) => {
            turnNumber += 1;
            const startedAt = performance.now();
            let result = null;
            let error = null;
            try {
              result = await operation(turnNumber);
            } catch (actionError) {
              error = actionError instanceof Error
                ? actionError
                : new Error(String(actionError));
              recordError(telemetry, "action", error);
            }
            const latencyMs = Math.round(performance.now() - startedAt);
            telemetry.turnLatenciesMs.push(latencyMs);
            const archive = {
              turn: turnNumber,
              latencyMs,
              actions,
              telemetry: structuredClone(telemetry),
              ...(error ? { error: error.message } : {}),
              ...(result ? { result } : {}),
            };
            await atomicJson(
              join(runDir, "turns", `turn-${String(turnNumber).padStart(3, "0")}.json`),
              archive,
            );
            if (error) throw error;
            return result;
          },
        },
      );
    });

    await new Promise((resolveListen, rejectListen) => {
      server.once("error", rejectListen);
      server.listen(0, "127.0.0.1", resolveListen);
    });
    const address = server.address();
    if (!address || typeof address === "string") {
      throw new Error("The control server did not bind to a TCP port.");
    }
    await atomicJson(metadataPath(stateHome, slot), {
      pid: process.pid,
      slot,
      port: address.port,
      token,
      startedAtUtc: new Date().toISOString(),
    });

    const shutdown = () => { void stopWorker(); };
    process.once("SIGINT", shutdown);
    process.once("SIGTERM", shutdown);
    await stopped;
  } catch (error) {
    await stopWorker();
    throw error;
  }
}

async function handleControlRequest(request, response, worker) {
  const send = (status, payload) => {
    const data = JSON.stringify(payload, null, 2);
    response.writeHead(status, {
      "content-type": "application/json; charset=utf-8",
      "content-length": Buffer.byteLength(data),
    });
    response.end(data);
  };
  try {
    if (request.method !== "POST") {
      send(405, { error: "The control server accepts POST only." });
      return;
    }
    if (request.headers["x-decgenui-token"] !== worker.token) {
      send(403, { error: "Invalid slot token." });
      return;
    }
    const body = await readRequestJson(request);
    const context = { ...worker, body };
    if (request.url === "/health") {
      send(200, { ok: true, slot: worker.slot });
      return;
    }
    if (request.url === "/act") {
      const actions = validateActions(body.actions);
      const result = await worker.nextTurn(actions, async turn => {
        const actionResults = [];
        for (const [actionIndex, action] of actions.entries()) {
          actionResults.push(await performAction(
            worker.page,
            worker.telemetry,
            action,
            worker.savePreTextSnapshot,
            {
              actionIndex,
              runDir: worker.runDir,
              slot: worker.slot,
              turn,
            },
          ));
        }
        return {
          slot: worker.slot,
          actionResults,
          telemetry: structuredClone(worker.telemetry),
          page: await inspectPage(worker.page),
        };
      });
      send(200, result);
      return;
    }
    if (request.url === "/inspect") {
      send(200, {
        slot: worker.slot,
        archivePattern: TURN_ARCHIVE_PATTERN,
        telemetry: structuredClone(worker.telemetry),
        page: await inspectPage(worker.page),
      });
      return;
    }
    if (request.url === "/screenshot") {
      send(200, await takeModelScreenshot(worker.page, body.outputPng, worker.slot));
      return;
    }
    if (request.url === "/export") {
      send(200, await exportRun(worker.page, worker.telemetry, worker.runDir, body.outputDir));
      return;
    }
    if (request.url === "/stop") {
      send(200, { slot: worker.slot, stopped: true });
      setTimeout(() => { void worker.stopWorker(); }, 20);
      return;
    }
    send(404, { error: `Unknown control path '${request.url}'.` });
  } catch (error) {
    const failure = error instanceof Error ? error : new Error(String(error));
    recordError(worker.telemetry, "control", failure);
    send(500, { error: failure.message });
  }
}

async function readRequestJson(request) {
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > 10 * 1024 * 1024) throw new Error("Control request is too large.");
    chunks.push(chunk);
  }
  if (!size) return {};
  const value = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("Control request must be an object.");
  }
  return value;
}

function validateActions(value) {
  if (!Array.isArray(value) || !value.length) {
    throw new Error("act requires a non-empty action list.");
  }
  for (const action of value) {
    if (!action || typeof action !== "object" || Array.isArray(action)) {
      throw new Error("Each action must be an object.");
    }
    if (typeof action.op !== "string") throw new Error("Each action needs an op string.");
  }
  return value;
}

async function startWorkload(page, workload) {
  await page.getByTestId("a2ui-builder").waitFor({ state: "visible", timeout: 30_000 });
  const select = page.getByLabel("Workload", { exact: true });
  await select.waitFor({ state: "visible", timeout: 20_000 });
  const options = await select.locator("option").evaluateAll(elements =>
    elements.map(element => ({
      value: element.value,
      label: (element.textContent ?? "").trim(),
    }))
  );
  const exact = options.filter(option =>
    option.value === workload || option.label.toLowerCase() === workload.toLowerCase()
  );
  const partial = options.filter(option =>
    option.value.toLowerCase().includes(workload.toLowerCase())
    || option.label.toLowerCase().includes(workload.toLowerCase())
  );
  const matches = exact.length ? exact : partial;
  if (matches.length !== 1) {
    throw new Error(
      matches.length
        ? `Workload '${workload}' is ambiguous.`
        : `Workload '${workload}' was not found.`,
    );
  }
  await select.selectOption(matches[0].value);
  await page.getByTestId("a2ui-builder").getByRole("button", {
    name: /^(Start|Reset)$/,
  }).click();
  await waitUntilSynced(page);
}

async function waitUntilSynced(page) {
  const sync = page.getByTestId("a2ui-sync");
  await sync.waitFor({ state: "visible", timeout: 30_000 });
  await page.waitForTimeout(350);
  const start = Date.now();
  while (Date.now() - start < WAIT_TIMEOUT_MS) {
    if ((await sync.textContent())?.trim() === "synced") {
      await page.waitForTimeout(250);
      return;
    }
    await page.waitForTimeout(400);
  }
  throw new Error(`The builder did not finish syncing within ${WAIT_TIMEOUT_MS}ms.`);
}

async function performAction(page, telemetry, action, savePreTextSnapshot, turnContext) {
  const builder = page.getByTestId("a2ui-builder");
  const workplace = builder.locator('section[aria-label="Workplace"]');
  if (action.op === "clickOption") return clickOption(
    workplace,
    telemetry,
    action,
  );
  if (action.op === "fillText") {
    await savePreTextSnapshot();
    const field = exactLabelLocator(workplace, action.label);
    await assertUniqueVisible(field, `Text field '${action.label}'`);
    const value = String(action.value ?? "");
    await field.fill(value);
    telemetry.freeTextEvents += 1;
    telemetry.freeTextChars += value.length;
    await archiveFrictionRecord(
      turnContext,
      telemetry,
      action,
      String(action.label),
      value,
    );
    return { op: action.op, label: action.label, chars: value.length };
  }
  if (action.op === "setSlider") {
    const slider = exactLabelLocator(workplace, action.label);
    await assertUniqueVisible(slider, `Slider '${action.label}'`);
    const value = String(action.value ?? "");
    await slider.fill(value);
    telemetry.structuredInputs += 1;
    return { op: action.op, label: action.label, value };
  }
  if (action.op === "clickButton") {
    const button = namedRoleLocator(builder, "button", action);
    await clickEffective(button, `Button '${action.name ?? ""}'`, telemetry, true);
    await waitUntilSynced(page);
    return { op: action.op, name: action.name };
  }
  if (action.op === "clickTab") {
    const tab = namedRoleLocator(workplace, "tab", action);
    await clickEffective(tab, `Tab '${action.name ?? ""}'`, telemetry, true);
    await page.waitForTimeout(200);
    return { op: action.op, name: action.name };
  }
  if (action.op === "sendChat") {
    await savePreTextSnapshot();
    const text = String(action.text ?? "");
    const composer = builder.getByLabel("Message the builder agent", { exact: true });
    await assertUniqueVisible(composer, "Message composer");
    await composer.fill(text);
    const send = builder.getByRole("button", { name: "Send", exact: true });
    await assertUniqueVisible(send, "Send button");
    await send.click();
    await waitUntilSynced(page);
    telemetry.freeTextEvents += 1;
    telemetry.freeTextChars += text.length;
    await archiveFrictionRecord(
      turnContext,
      telemetry,
      action,
      "Message the builder agent",
      text,
    );
    return { op: action.op, chars: text.length };
  }
  throw new Error(`Unknown action op '${action.op}'.`);
}

async function archiveFrictionRecord(
  turnContext,
  telemetry,
  action,
  defaultWidget,
  wanted,
) {
  const supplied = (
    action.friction
    && typeof action.friction === "object"
    && !Array.isArray(action.friction)
  )
    ? action.friction
    : {};
  const optionsSeen = Array.isArray(supplied.optionsSeen)
    ? supplied.optionsSeen.map(String)
    : [];
  const fixturesAffected = Array.isArray(supplied.fixturesAffected)
    ? supplied.fixturesAffected.map(String)
    : [turnContext.slot];
  const record = {
    turn: turnContext.turn,
    action: turnContext.actionIndex + 1,
    event: telemetry.freeTextEvents,
    op: action.op,
    widget: String(supplied.widget ?? defaultWidget),
    options_seen: optionsSeen,
    wanted: String(supplied.wanted ?? wanted),
    typed_chars: wanted.length,
    structural_cause: supplied.structuralCause ?? null,
    fixtures_affected: fixturesAffected,
  };
  const turn = String(turnContext.turn).padStart(3, "0");
  const event = String(record.event).padStart(3, "0");
  await atomicJson(
    join(
      turnContext.runDir,
      "friction",
      `turn-${turn}-event-${event}.json`,
    ),
    record,
  );
}

async function clickOption(workplace, telemetry, action) {
  const groupName = String(action.group ?? "");
  const label = String(action.label ?? "");
  if (!groupName || !label) {
    throw new Error("clickOption requires exact group and label strings.");
  }
  const groupMatches = [];
  for (const role of ["group", "radiogroup"]) {
    const candidates = workplace.getByRole(role, { name: groupName, exact: true });
    const count = await candidates.count();
    for (let index = 0; index < count; index += 1) {
      const candidate = candidates.nth(index);
      if (await candidate.isVisible()) groupMatches.push(candidate);
    }
  }
  if (groupMatches.length !== 1) {
    throw new Error(
      `Group '${groupName}' resolved to ${groupMatches.length} visible elements.`,
    );
  }

  const optionMatches = [];
  for (const role of ["checkbox", "radio"]) {
    const candidates = groupMatches[0].getByRole(role, { name: label, exact: true });
    const count = await candidates.count();
    for (let index = 0; index < count; index += 1) {
      const candidate = candidates.nth(index);
      if (await candidate.isVisible()) optionMatches.push({ role, locator: candidate });
    }
  }
  if (optionMatches.length !== 1) {
    throw new Error(
      `Option '${label}' in group '${groupName}' resolved to ${optionMatches.length} visible controls.`,
    );
  }

  const target = optionMatches[0].locator;
  if (await target.isDisabled()) {
    throw new Error(`Option '${label}' in group '${groupName}' is disabled.`);
  }
  const before = await checkedState(target);
  const desired = typeof action.checked === "boolean"
    ? action.checked
    : optionMatches[0].role === "checkbox"
      ? !before
      : true;
  telemetry.structuredInputs += 1;
  if (before === desired) {
    telemetry.noOpClicks += 1;
    return {
      op: action.op,
      group: groupName,
      label,
      before,
      after: before,
      effective: false,
    };
  }

  await target.click();
  await target.page().waitForTimeout(120);
  const after = await checkedState(target);
  if (after !== desired) {
    throw new Error(
      `Option '${label}' in group '${groupName}' remained ${after ? "checked" : "unchecked"}.`,
    );
  }
  telemetry.effectiveClicks += 1;
  return {
    op: action.op,
    group: groupName,
    label,
    before,
    after,
    effective: true,
  };
}

async function checkedState(locator) {
  const tag = await locator.evaluate(element => element.tagName);
  if (tag === "INPUT") return locator.isChecked();
  return (await locator.getAttribute("aria-checked") ?? await locator.getAttribute("aria-pressed"))
    === "true";
}

function exactLabelLocator(scope, label) {
  if (typeof label !== "string" || !label) {
    throw new Error("This action requires an exact label string.");
  }
  return scope.getByLabel(label, { exact: true });
}

function namedRoleLocator(scope, role, action) {
  const name = String(action.name ?? "");
  if (!name) throw new Error(`The ${action.op} action requires a name.`);
  return scope.getByRole(
    role,
    action.regex === true
      ? { name: new RegExp(name, "i") }
      : { name, exact: true },
  );
}

async function clickEffective(locator, description, telemetry, structured = false) {
  await assertUniqueVisible(locator, description);
  if (await locator.isDisabled()) throw new Error(`${description} is disabled.`);
  if (structured) telemetry.structuredInputs += 1;
  await locator.click();
  telemetry.effectiveClicks += 1;
}

async function assertUniqueVisible(locator, description) {
  const count = await locator.count();
  if (count !== 1) throw new Error(`${description} resolved to ${count} elements.`);
  if (!await locator.isVisible()) throw new Error(`${description} is not visible.`);
}

async function inspectPage(page) {
  return page.evaluate(async () => {
    const builder = document.querySelector('[data-testid="a2ui-builder"]');
    const workplace = builder?.querySelector('section[aria-label="Workplace"]');
    const text = element => (element?.textContent ?? "").replace(/\s+/g, " ").trim();
    const visible = element => {
      if (!element) return false;
      const style = window.getComputedStyle(element);
      const rectangle = element.getBoundingClientRect();
      return style.display !== "none"
        && style.visibility !== "hidden"
        && (rectangle.width > 0 || rectangle.height > 0);
    };
    const sessionElement = builder?.querySelector('[data-testid="a2ui-session-id"]');
    const sessionId = sessionElement?.getAttribute("title") ?? text(sessionElement);
    let serverSnapshot = null;
    if (sessionId) {
      const response = await fetch(
        `/api/a2ui-builder/sessions/${encodeURIComponent(sessionId)}`,
        { credentials: "include" },
      ).catch(() => null);
      if (response?.ok) serverSnapshot = await response.json();
    }

    const choices = [];
    for (const control of workplace?.querySelectorAll(
      'input[type="checkbox"], input[type="radio"], button[role="checkbox"], button[role="radio"]',
    ) ?? []) {
      if (!visible(control)) continue;
      const group = control.closest('[role="group"], [role="radiogroup"]');
      choices.push({
        group: text(group?.querySelector('.a2b-label')) || group?.getAttribute("aria-label") || "",
        label: control.tagName === "INPUT"
          ? text(control.closest("label"))
          : text(control),
        role: control.getAttribute("role") || control.getAttribute("type"),
        checked: control.checked ?? control.getAttribute("aria-checked") === "true",
        disabled: control.disabled,
      });
    }

    const graph = workplace?.querySelector('[role="group"][aria-label="Health model graph"]');
    const entities = [...(graph?.querySelectorAll("[data-entity]") ?? [])].map(entity => ({
      name: entity.getAttribute("data-entity"),
      state: entity.getAttribute("data-state"),
      text: text(entity),
      signals: [...entity.querySelectorAll("li")].map(signal => ({
        text: text(signal),
        verification: signal.getAttribute("data-verification"),
      })),
    }));
    const focus = document.activeElement;
    return {
      url: window.location.href,
      sessionId: sessionId || null,
      revision: text(builder?.querySelector('[data-testid="a2ui-revision"]')),
      sync: text(builder?.querySelector('[data-testid="a2ui-sync"]')),
      errorBanner: text(builder?.querySelector(".lab-error")) || null,
      focus: focus ? {
        tag: focus.tagName,
        id: focus.id || null,
        label: focus.getAttribute("aria-label"),
        value: "value" in focus ? String(focus.value ?? "") : null,
      } : null,
      choices,
      graph: {
        visible: Boolean(graph),
        entityCount: entities.length,
        entities,
      },
      planMarkdown: workplace?.querySelector('[data-testid="a2ui-plan-md"] pre')?.textContent ?? "",
      modelSpecMarkdown: workplace?.querySelector('[data-testid="a2ui-modelspec-md"] pre')?.textContent ?? "",
      serverSnapshot,
    };
  });
}

async function takeModelScreenshot(page, outputPng, slot) {
  if (typeof outputPng !== "string" || !outputPng) {
    throw new Error("screenshot requires outputPng.");
  }
  const builder = page.getByTestId("a2ui-builder");
  const workplace = builder.locator('section[aria-label="Workplace"]');
  const modelTab = workplace.getByRole("tab", { name: "Model", exact: true });
  if (await modelTab.count() === 1 && await modelTab.isVisible()) {
    await modelTab.click();
    await page.waitForTimeout(250);
  }
  const graph = workplace.locator('[role="group"][aria-label="Health model graph"]');
  await assertUniqueVisible(graph, "Health model graph");
  await mkdir(resolve(outputPng, ".."), { recursive: true });
  await graph.screenshot({
    path: outputPng,
    animations: "disabled",
  });
  const pageState = await inspectPage(page);
  return {
    slot,
    screenshot: basename(outputPng),
    revision: pageState.revision,
    entityCount: pageState.graph.entityCount,
  };
}

async function exportRun(page, telemetry, runDir, requestedOutput) {
  const outputDir = requestedOutput ? resolve(requestedOutput) : runDir;
  const state = await inspectPage(page);
  if (!state.planMarkdown || !state.modelSpecMarkdown) {
    throw new Error("The final plan.md and modelspec.md documents are not available.");
  }
  await mkdir(outputDir, { recursive: true });
  const preTextPath = join(runDir, "pre_text_snapshot.json");
  const preTextSnapshot = await readJson(preTextPath).catch(error => {
    if (error?.code === "ENOENT") return null;
    throw error;
  });
  const exportedSnapshot = preTextSnapshot
    ? {
        ...(state.serverSnapshot ?? state),
        preTextSnapshot,
      }
    : state.serverSnapshot ?? state;
  await writeFile(join(outputDir, "plan.md"), state.planMarkdown, "utf8");
  await writeFile(join(outputDir, "modelspec.md"), state.modelSpecMarkdown, "utf8");
  await atomicJson(join(outputDir, "snapshot.json"), exportedSnapshot);
  await atomicJson(join(outputDir, "page.json"), state);
  await atomicJson(join(outputDir, "telemetry.json"), telemetry);
  const exportedDirectories = [];
  for (const directory of ["turns", "friction"]) {
    if (await copyRunDirectory(runDir, outputDir, directory)) {
      exportedDirectories.push(directory);
    }
  }
  const files = ["plan.md", "modelspec.md", "snapshot.json", "page.json", "telemetry.json"];
  if (preTextSnapshot) {
    if (resolve(preTextPath) !== resolve(join(outputDir, "pre_text_snapshot.json"))) {
      await atomicJson(join(outputDir, "pre_text_snapshot.json"), preTextSnapshot);
    }
    files.push("pre_text_snapshot.json");
  }
  return {
    slot: state.serverSnapshot?.state?.workloadId ?? state.sessionId ?? "unknown",
    files,
    directories: exportedDirectories,
  };
}

async function copyRunDirectory(runDir, outputDir, name) {
  const sourceDir = join(runDir, name);
  let entries;
  try {
    entries = await readdir(sourceDir, { withFileTypes: true });
  } catch (error) {
    if (error?.code === "ENOENT") return false;
    throw error;
  }
  if (resolve(sourceDir) === resolve(join(outputDir, name))) return true;
  const destinationDir = join(outputDir, name);
  await rm(destinationDir, { recursive: true, force: true });
  await mkdir(destinationDir, { recursive: true });
  for (const entry of entries) {
    if (!entry.isFile()) continue;
    await writeFile(
      join(destinationDir, entry.name),
      await readFile(join(sourceDir, entry.name)),
    );
  }
  return true;
}

function recordError(telemetry, kind, error) {
  telemetry.errors.push({
    kind,
    message: error instanceof Error ? error.message : String(error),
    atUtc: new Date().toISOString(),
  });
}

async function main() {
  if (process.argv[2] === "__worker") {
    await runWorker(JSON.parse(process.argv[3]));
    return;
  }
  await runClient();
}

main().catch(error => {
  const message = error instanceof Error ? error.message : String(error);
  console.error(`driver: ${message}`);
  process.exitCode = 1;
});
