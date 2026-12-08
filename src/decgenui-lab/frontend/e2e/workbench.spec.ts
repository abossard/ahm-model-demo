import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { expect, test } from "@playwright/test";
import type { Page, TestInfo } from "@playwright/test";
import { fixtureSchema } from "../src/domain";

const oracle = fixtureSchema.parse(JSON.parse(
  readFileSync(new URL("../../backend/Fixtures/reviewed-plan.json", import.meta.url), "utf8"),
));
const backend = "http://127.0.0.1:5081";

async function screenshot(page: Page, info: TestInfo, name: string, fullPage = false) {
  const directory = process.env.LAB_SCREENSHOT_DIR;
  const filename = `${name}.png`;
  await page.screenshot({
    path: directory ? resolve(directory, filename) : info.outputPath(filename),
    fullPage,
    animations: "disabled",
  });
}

test("composition renders before EOF and confirms the independently reviewed diff", async ({ page }, info) => {
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.goto("/");
  const builder = page.getByTestId("health-builder");
  const canvas = page.getByTestId("generated-canvas");
  const inspector = page.getByTestId("debug-inspector");
  await expect(builder.getByRole("checkbox")).toHaveCount(3);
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
  await builder.getByRole("button", { name: "Select all" }).click();
  for (const checkbox of await builder.getByRole("checkbox").all()) await expect(checkbox).toBeChecked();
  await builder.getByRole("button", { name: "Clear selection" }).click();
  await expect(web).not.toBeChecked();
  await builder.getByRole("button", { name: "Select all" }).click();

  await builder.getByLabel("Prepared answer", { exact: true }).fill("Draft a different plan");
  await builder.getByRole("button", { name: "Preview revision" }).click();
  await expect(builder.getByRole("alert")).toContainText("Use the prepared answer for this demo.");
  await expect(builder.getByRole("button", { name: "Confirm revision" })).toBeDisabled();
  await builder.getByRole("button", { name: "Use prepared answer" }).click();

  const preview = page.waitForResponse(response => response.url() === `${backend}/api/ui-action`);
  await canvas.getByRole("button", { name: "Preview revision" }).click();
  expect((await (await preview).json()).diff).toEqual(oracle.diff);
  await expect(canvas.getByRole("row")).toHaveCount(1 + oracle.after.entities.length + oracle.after.relationships.length);
  await expect(builder.getByText("Request handler", { exact: true }).first()).toBeVisible();
  await expect(builder.getByRole("heading", { name: "Model after the changes" })).toBeVisible();
  await expect(builder.getByRole("heading", { name: "Proposed changes" })).toBeVisible();
  await expect(builder.getByRole("heading", { name: "Signal test" })).toBeVisible();
  await inspector.getByRole("tab", { name: /^Diff/ }).click();
  await expect(inspector).toContainText(oracle.diff.changes[0].id);

  const receipt = page.waitForResponse(response => response.url() === `${backend}/api/ui-action`);
  await builder.getByRole("button", { name: "Confirm revision" }).click();
  expect(await (await receipt).json()).toMatchObject({ actionId: "confirm-revision", status: "confirmed" });
  await expect(builder.getByText("Revision confirmed locally", { exact: true })).toBeVisible();
  await expect(canvas.getByRole("button", { name: "Revision confirmed" })).toBeDisabled();
  await page.evaluate(() => window.scrollTo(0, 0));
  await screenshot(page, info, "01-health-model-builder", true);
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
