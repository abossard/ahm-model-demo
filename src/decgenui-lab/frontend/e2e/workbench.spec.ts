import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { expect, test } from "@playwright/test";
import type { Page, Request, TestInfo } from "@playwright/test";
import { fixtureSchema } from "../src/domain";

const oracle = fixtureSchema.parse(JSON.parse(
  readFileSync(new URL("../../backend/Fixtures/reviewed-plan.json", import.meta.url), "utf8"),
));
const backend = "http://127.0.0.1:5081";
const actionUrl = `${backend}/api/ui-action`;

async function screenshot(page: Page, info: TestInfo, name: string, fullPage = false) {
  const directory = process.env.LAB_SCREENSHOT_DIR;
  const filename = `${name}.png`;
  await page.screenshot({
    path: directory ? resolve(directory, filename) : info.outputPath(filename),
    fullPage,
    animations: "disabled",
  });
}

function waitForUiAction(page: Page) {
  return page.waitForResponse(response =>
    response.url() === actionUrl && response.request().method() === "POST");
}

test("composition keeps local drafts, restores snapshots, branches, and confirms the reviewed diff", async ({ page }, info) => {
  const errors: string[] = [];
  const actionRequests: Request[] = [];
  page.on("pageerror", error => errors.push(error.message));
  page.on("request", request => {
    if (request.url() === actionUrl && request.method() === "POST") actionRequests.push(request);
  });
  await page.goto("/");
  const builder = page.getByTestId("health-builder");
  const canvas = page.getByTestId("generated-canvas");
  const inspector = page.getByTestId("debug-inspector");
  const history = builder.getByTestId("update-history");
  const historyEntries = history.getByTestId("update-history-entry");
  const answer = builder.getByLabel("Prepared answer", { exact: true });
  const updateButton = builder.getByTestId("update-button");
  const resourceIds = oracle.resources.map(resource => resource.id);

  await expect(builder.getByRole("checkbox")).toHaveCount(3);
  for (const checkbox of await builder.getByRole("checkbox").all()) {
    await expect(checkbox).not.toBeChecked();
  }
  await expect(answer).toHaveValue(oracle.answer);
  await expect(historyEntries).toHaveCount(0);
  await expect(builder.getByRole("heading", { name: "Model now" })).toBeVisible();
  await expect(builder.getByRole("heading", { name: "Proposed changes" })).toHaveCount(0);

  const stream = page.waitForResponse(response =>
    response.url() === `${backend}/api/generate-ui` && response.request().method() === "POST");
  await page.getByRole("button", { name: "Generate UI" }).click();
  expect((await stream).headers()["content-type"]).toContain("application/x-ndjson");
  await expect(canvas.getByRole("heading", { name: oracle.title })).toBeVisible();
  await expect(canvas.getByRole("status")).toHaveText("Streaming patches");
  await expect(canvas.getByRole("status")).toHaveText("Stream complete");
  await expect(canvas.getByRole("row")).toHaveCount(2);

  const web = builder.getByRole("checkbox", { name: "Select web", exact: true });
  await web.focus();
  await page.keyboard.press("Space");
  await expect(web).toBeChecked();
  await expect(builder.getByRole("checkbox", { name: "Select cache", exact: true })).not.toBeChecked();
  await builder.getByRole("button", { name: "Select all", exact: true }).click();
  for (const checkbox of await builder.getByRole("checkbox").all()) await expect(checkbox).toBeChecked();

  const invalidAnswer = "Draft a different plan";
  await answer.fill(invalidAnswer);
  await expect(updateButton).toBeEnabled();
  expect(actionRequests).toHaveLength(0);

  const failedAction = waitForUiAction(page);
  await updateButton.click();
  const failedResponse = await failedAction;
  expect(failedResponse.status()).toBe(400);
  expect(await failedResponse.json()).toMatchObject({
    errors: { "payload.answer": ["Use the prepared answer for this demo."] },
  });
  expect(failedResponse.request().postDataJSON()).toEqual({
    actionId: "preview-revision",
    payload: { resourceIds, answer: invalidAnswer },
  });
  expect(actionRequests).toHaveLength(1);

  await expect(historyEntries).toHaveCount(1);
  const failedEntry = historyEntries.nth(0);
  await expect(failedEntry).toHaveAttribute("data-status", "failed");
  await expect(failedEntry.getByRole("region", { name: "Your update 1" }))
    .toContainText(`Submitted ${oracle.resources.length} resources.`);
  await expect(failedEntry.getByRole("region", { name: "Your update 1" })).toContainText(invalidAnswer);
  await expect(failedEntry.getByRole("region", { name: "Assistant result 1" }))
    .toContainText("Use the prepared answer for this demo.");
  await expect(answer).toBeEditable();
  await expect(builder.getByRole("button", { name: "Confirm revision", exact: true })).toBeDisabled();
  for (const checkbox of await builder.getByRole("checkbox").all()) await expect(checkbox).toBeEnabled();

  const mutableDraft = "A later local draft";
  const cache = builder.getByRole("checkbox", { name: "Select cache", exact: true });
  await answer.fill(mutableDraft);
  await cache.uncheck();
  await expect(failedEntry).toHaveAttribute("data-status", "failed");
  await expect(failedEntry.getByRole("region", { name: "Your update 1" })).toContainText(invalidAnswer);
  await expect(failedEntry.getByRole("region", { name: "Your update 1" })).not.toContainText(mutableDraft);
  expect(actionRequests).toHaveLength(1);

  await answer.fill(oracle.answer);
  for (const checkbox of await builder.getByRole("checkbox").all()) await checkbox.uncheck();
  await expect(answer).toHaveValue(oracle.answer);
  expect(actionRequests).toHaveLength(1);
  await failedEntry.getByRole("button", {
    name: /^Restore or revise update 1/,
  }).click();
  await expect(failedEntry).toHaveAttribute("aria-current", "true");
  await expect(answer).toHaveValue(invalidAnswer);
  for (const checkbox of await builder.getByRole("checkbox").all()) await expect(checkbox).toBeChecked();
  expect(actionRequests).toHaveLength(1);

  await builder.getByRole("button", { name: "Use prepared answer", exact: true }).click();
  const preview = waitForUiAction(page);
  await canvas.getByRole("button", { name: "Preview revision" }).click();
  const previewResponse = await preview;
  expect(previewResponse.status()).toBe(200);
  const readyReply = await previewResponse.json();
  expect(readyReply).toMatchObject({ actionId: "preview-revision" });
  expect(readyReply.patches).toHaveLength(2);
  expect(readyReply.diff).toEqual(oracle.diff);
  expect(previewResponse.request().postDataJSON()).toEqual({
    actionId: "preview-revision",
    payload: { resourceIds, answer: oracle.answer },
  });
  expect(actionRequests).toHaveLength(2);

  await expect(historyEntries).toHaveCount(2);
  const readyEntry = historyEntries.nth(1);
  await expect(readyEntry).toHaveAttribute("data-status", "ready");
  await expect(readyEntry).toHaveAttribute("aria-current", "true");
  await expect(readyEntry.getByRole("region", { name: "Assistant result 2" }))
    .toContainText("2 UI patches ready for review.");
  await expect(canvas.getByRole("row")).toHaveCount(1 + oracle.after.entities.length + oracle.after.relationships.length);
  await expect(builder.getByText("Request handler", { exact: true }).first()).toBeVisible();
  await expect(builder.getByRole("heading", { name: "Model after the changes" })).toBeVisible();
  await expect(builder.getByRole("heading", { name: "Proposed changes" })).toBeVisible();
  await expect(builder.getByRole("heading", { name: "Signal test" })).toBeVisible();
  await inspector.getByRole("tab", { name: /^Diff/ }).click();
  await expect(inspector).toContainText(oracle.diff.changes[0].id);

  const entriesBeforeBranch = await historyEntries.evaluateAll(entries =>
    entries.map(entry => entry.getAttribute("data-entry-id")));
  await failedEntry.getByRole("button", {
    name: /^Restore or revise update 1/,
  }).click();
  await expect(failedEntry).toHaveAttribute("aria-current", "true");
  await expect(answer).toHaveValue(invalidAnswer);
  await expect(updateButton).toBeEnabled();
  await builder.getByRole("button", { name: "Use prepared answer", exact: true }).click();
  const branchAction = waitForUiAction(page);
  await updateButton.click();
  const branchResponse = await branchAction;
  expect(branchResponse.status()).toBe(200);
  expect(branchResponse.request().postDataJSON()).toEqual({
    actionId: "preview-revision",
    payload: { resourceIds, answer: oracle.answer },
  });
  expect(actionRequests).toHaveLength(3);

  await expect(historyEntries).toHaveCount(3);
  const branchEntry = historyEntries.nth(2);
  await expect(branchEntry).toHaveAttribute("data-status", "ready");
  await expect(branchEntry).toHaveAttribute("aria-current", "true");
  await expect(branchEntry.getByText("Branch of update 1", { exact: true })).toBeVisible();
  await expect(readyEntry).toHaveAttribute("data-status", "ready");
  await expect(failedEntry).toHaveAttribute("data-status", "failed");
  const entriesAfterBranch = await historyEntries.evaluateAll(entries =>
    entries.map(entry => entry.getAttribute("data-entry-id")));
  expect(entriesAfterBranch.slice(0, 2)).toEqual(entriesBeforeBranch);
  await page.evaluate(() => window.scrollTo(0, 0));
  await screenshot(page, info, "01-health-model-builder", true);

  const dirtyAnswer = "An unsaved draft that Cancel must preserve";
  await answer.fill(dirtyAnswer);
  await expect(builder.getByText("Unsaved draft", { exact: true })).toBeVisible();
  await readyEntry.getByRole("button", {
    name: /^Restore or revise update 2/,
  }).click();
  const restoreBarrier = history.getByRole("alert");
  await expect(restoreBarrier).toContainText("Restore update 2?");
  await expect(restoreBarrier).toContainText("Your unsaved draft changes will be replaced");
  await expect(answer).toHaveValue(dirtyAnswer);
  await expect(branchEntry).toHaveAttribute("aria-current", "true");
  await restoreBarrier.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(restoreBarrier).toHaveCount(0);
  await expect(answer).toHaveValue(dirtyAnswer);
  await expect(branchEntry).toHaveAttribute("aria-current", "true");
  expect(actionRequests).toHaveLength(3);

  await readyEntry.getByRole("button", {
    name: /^Restore or revise update 2/,
  }).click();
  await expect(restoreBarrier).toBeVisible();
  await restoreBarrier.getByRole("button", { name: "Restore anyway", exact: true }).click();
  await expect(readyEntry).toHaveAttribute("aria-current", "true");
  await expect(branchEntry).not.toHaveAttribute("aria-current", "true");
  await expect(answer).toHaveValue(oracle.answer);
  for (const checkbox of await builder.getByRole("checkbox").all()) await expect(checkbox).toBeChecked();
  await expect(readyEntry.getByRole("region", { name: "Assistant result 2" }))
    .toContainText("2 UI patches ready for review.");
  await expect(canvas.getByRole("row")).toHaveCount(1 + oracle.after.entities.length + oracle.after.relationships.length);
  await expect(inspector).toContainText(oracle.diff.changes[0].id);
  expect(actionRequests).toHaveLength(3);
  await page.evaluate(() => window.scrollTo(0, 0));
  await screenshot(page, info, "01-health-model-builder-restored", true);

  const idsBeforeConfirmation = await historyEntries.evaluateAll(entries =>
    entries.map(entry => entry.getAttribute("data-entry-id")));
  const receipt = waitForUiAction(page);
  await builder.getByRole("button", { name: "Confirm revision", exact: true }).click();
  const receiptResponse = await receipt;
  expect(receiptResponse.status()).toBe(200);
  expect(await receiptResponse.json()).toEqual({
    actionId: "confirm-revision",
    revision: readyReply.revision,
    status: "confirmed",
  });
  expect(receiptResponse.request().postDataJSON()).toEqual({
    actionId: "confirm-revision",
    payload: { revision: readyReply.revision },
  });
  expect(actionRequests).toHaveLength(4);

  await expect(historyEntries).toHaveCount(4);
  const confirmationEntry = historyEntries.nth(3);
  await expect(confirmationEntry).toHaveAttribute("data-status", "confirmed");
  await expect(confirmationEntry).toHaveAttribute("aria-current", "true");
  await expect(confirmationEntry.getByText("Confirmation of update 2", { exact: true })).toBeVisible();
  await expect(failedEntry).toHaveAttribute("data-status", "failed");
  await expect(readyEntry).toHaveAttribute("data-status", "ready");
  await expect(branchEntry).toHaveAttribute("data-status", "ready");
  const idsAfterConfirmation = await historyEntries.evaluateAll(entries =>
    entries.map(entry => entry.getAttribute("data-entry-id")));
  expect(idsAfterConfirmation.slice(0, 3)).toEqual(idsBeforeConfirmation);
  expect(idsAfterConfirmation[3]).not.toBeNull();
  expect(idsBeforeConfirmation).not.toContain(idsAfterConfirmation[3]);
  await expect(builder.getByText("Revision confirmed locally", { exact: true })).toBeVisible();
  await expect(canvas.getByRole("button", { name: "Revision confirmed" })).toBeDisabled();
  expect(errors).toEqual([]);
});

test("fault replay leaves the last accepted preview intact, then A2UI updates bound text", async ({ page }, info) => {
  await page.goto("/");
  await page.getByRole("button", { name: /Experiments/ }).click();
  await page.getByRole("button", { name: "Play with fault" }).click();
  await page.getByRole("button", { name: "Pause", exact: true }).click();
  await page.getByRole("button", { name: "Next patch" }).click();
  await page.getByRole("button", { name: "Resume", exact: true }).click();
  const output = page.getByRole("region", { name: "Replay output" });
  const inspector = page.getByTestId("debug-inspector");
  await expect(page.getByTestId("replay-rejection")).toContainText("kept the last valid preview");
  await expect(output.getByRole("row")).toHaveCount(2);
  await expect(output.getByRole("cell", { name: "orders-health", exact: true })).toBeVisible();
  await expect(inspector).toContainText("The record is not valid JSON.");
  await expect(inspector).toContainText('/elements/model-preview","value":');
  await page.evaluate(() => window.scrollTo(0, 0));
  await screenshot(page, info, "02-fault-inspector");

  await page.getByRole("button", { name: "Play without a fault" }).click();
  await expect(page.getByText("The player applied all revision patches.")).toBeVisible();
  await expect(output.getByRole("row")).toHaveCount(1 + oracle.after.entities.length + oracle.after.relationships.length);

  await page.getByRole("button", { name: "Load A2UI replay" }).click();
  const next = page.getByRole("button", { name: "Next message" });
  await next.click();
  await next.click();
  await next.click();
  const a2ui = page.getByRole("region", { name: "A2UI rendered preview" });
  await expect(a2ui).toContainText(`${oracle.title}: 1 entity, 0 relationships`);
  await next.click();
  await expect(a2ui).toContainText(`${oracle.title}: 8 entities, 7 relationships`);
  await page.getByRole("button", { name: "Back", exact: true }).click();
  await expect(a2ui).toContainText(`${oracle.title}: 1 entity, 0 relationships`);
  await page.getByRole("button", { name: "Play replay" }).click();
  await expect(a2ui).toContainText(`${oracle.title}: 8 entities, 7 relationships`);
  await page.getByRole("button", { name: "Reset replay" }).click();
  await expect(a2ui).toContainText("No surface");
});

test("composition history avoids overflow on a narrow screen", async ({ page }, info) => {
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  const builder = page.getByTestId("health-builder");
  const history = builder.getByTestId("update-history");
  const historyEntries = history.getByTestId("update-history-entry");
  await expect(builder.getByRole("checkbox")).toHaveCount(3);
  await builder.getByRole("button", { name: "Select all", exact: true }).click();

  const revision = waitForUiAction(page);
  await builder.getByTestId("update-button").click();
  const response = await revision;
  expect(response.status()).toBe(200);
  await expect(historyEntries).toHaveCount(1);
  await expect(historyEntries.first()).toHaveAttribute("data-status", "ready");
  await expect(historyEntries.first().getByRole("region", { name: "Assistant result 1" }))
    .toContainText("2 UI patches ready for review.");
  const widths = await page.evaluate(() => ({
    client: document.documentElement.clientWidth,
    scroll: document.documentElement.scrollWidth,
  }));
  expect(widths.client).toBe(390);
  expect(widths.scroll).toBeLessThanOrEqual(widths.client);
  await page.evaluate(() => window.scrollTo(0, 0));
  await screenshot(page, info, "04-composition-history-mobile", true);
  expect(errors).toEqual([]);
});

test("foundations show the catalog and dispatch a real action on a narrow screen", async ({ page }, info) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await page.getByRole("button", { name: /Foundations/ }).click();
  await expect(page.getByRole("heading", { name: "Foundations" })).toBeVisible();
  await page.getByRole("button", { name: "Trace sample patches" }).click();
  await expect(page.getByLabel("Foundation element tree")).toContainText("availability  Metric");
  await page.getByRole("button", { name: "Acknowledge sample" }).click();
  await expect(page.getByText(".NET accepted the sample action.")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  await page.evaluate(() => window.scrollTo(0, 0));
  await screenshot(page, info, "03-foundations-mobile", true);
  const inspector = page.getByTestId("debug-inspector");
  await inspector.getByRole("button", { name: "Clear trace" }).click();
  await expect(inspector.getByRole("combobox", { name: "Select trace record" })).toBeDisabled();
});
