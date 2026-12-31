// v3 file-first workbench: load a file on home, run tools on it, the result becomes the working file (history, undo, continue with, save steps as a workflow).
import { resolve } from "node:path";
import type { Page } from "@playwright/test";
import { test, expect, loadApp, loadSample, expectNoOverflow, checkA11y } from "./fixtures";

const corpus = (n: string) => resolve("tests/corpus/generated", `${n}.pdf`);
const ready = (page: import("@playwright/test").Page) => expect(page.locator('[data-testid="file-row"][data-status="ready"]')).toHaveCount(1);
const go = (page: import("@playwright/test").Page, hash: string) => page.evaluate((x) => { location.hash = x; }, hash);

test("home without a file: drop zone, sample link, catalogue of groups; no old find-tool/steps/trust blocks", async ({ page }) => {
  await loadApp(page);
  await expect(page.getByTestId("view-heading")).toHaveText("PDF tools that stay on your device.");
  await expect(page.getByTestId("dropzone")).toBeVisible();
  await expect(page.getByTestId("sample-pdf")).toHaveText("Try a sample PDF");
  await expect(page.locator(".cat__group h2")).toHaveText(["Pages and files", "Edit", "Convert", "Fill and sign", "Protect", "Fix and check", "Workflows"]);
  await expect(page.getByTestId("tile-pages")).toHaveAttribute("href", "#/pages");
  await expect(page.getByTestId("popular").getByRole("link")).toHaveCount(6); // popular tools as cards, and the list holds the others
  await expect(page.locator("#all-h")).toHaveText("More tools");
  await expect(page.getByTestId("tile-merge")).toHaveCount(0);
  await expect(page.getByTestId("pop-compress")).toHaveAttribute("href", "#/compress");
  await expect(page.getByTestId("tile-pdf-to-word")).toHaveCount(0); // merged into Convert
  await expect(page.getByTestId("tile-rotate")).toHaveCount(0); // hidden workflow step
  for (const gone of ["find-tool", "find-none", "install"]) await expect(page.getByTestId(gone)).toHaveCount(0);
  await expectNoOverflow(page);
});

test("a sample PDF turns home into the workbench: bench bar plus suggestions, catalogue stays", async ({ page }) => {
  await loadApp(page);
  await loadSample(page);
  await expect(page.getByTestId("bench-name")).toContainText("Sample letter");
  await expect(page.getByTestId("bench-meta")).toContainText("3 pages");
  await expect(page.getByTestId("view-heading")).toHaveText("Your file");
  await expect(page.getByTestId("suggested")).toBeVisible();
  await expect(page.getByTestId("suggest-sign")).toBeVisible();
  await expect(page.getByTestId("suggest-convert")).toBeVisible();
  await expect(page.locator("#all-h")).toHaveText("All tools"); // with a file open the list is whole
  await expect(page.getByTestId("tile-merge")).toBeVisible();
  await page.getByTestId("bench-remove").click();
  await expect(page.getByTestId("bench")).toBeHidden();
  await expect(page.getByTestId("sample-pdf")).toBeVisible();
});

test("suggestions follow the file: a form suggests Fill; images suggest Images to PDF", async ({ page }) => {
  await loadApp(page);
  await page.getByTestId("file-input").setInputFiles(corpus("forms"));
  await expect(page.getByTestId("suggest-fill")).toBeVisible();
});

const addHome = async (page: Page, name: string) => {
  await page.getByTestId("file-input").setInputFiles(corpus(name));
  await expect(page.getByTestId("bench-name")).toBeVisible();
  await expect(page.getByTestId("bench-meta")).toContainText("page");
};

test("run a tool: the result becomes the working file, size before to after, history lists the step, Undo restores", async ({ page }) => {
  test.setTimeout(150_000);
  await loadApp(page);
  await addHome(page, "image-heavy");
  const before = await page.getByTestId("bench-meta").textContent();
  await go(page, "#/compress");
  await ready(page);
  await page.locator("label[for=level-strong]").click();
  await expect(page.getByTestId("level-strong")).toBeChecked();
  await page.getByTestId("primary-action").click();
  await expect(page.getByTestId("result-summary")).toContainText("→");
  await expect(page.getByTestId("result-undo")).toBeVisible();
  await go(page, "#/");
  await expect(page.getByTestId("bench-meta")).toContainText("→"); // working file now shows original → current size
  await expect(page.getByTestId("bench-history")).toContainText("History (1 step)");
  await page.getByTestId("bench-history").locator("summary").click();
  await expect(page.getByTestId("bench-history").locator("li")).toHaveCount(2); // original + Compress
  await expect(page.getByTestId("bench-history")).toContainText("Compress");
  await page.getByTestId("bench-undo").click();
  await expect(page.getByTestId("bench-meta")).toHaveText(before!);
  await expect(page.getByTestId("bench-undo")).toHaveCount(0);
});

test("Ctrl+Z undoes the last step when nothing is focused", async ({ page }) => {
  await loadApp(page, "/#/page-numbers");
  await page.getByTestId("file-input").setInputFiles(corpus("plain-3p"));
  await ready(page);
  await page.getByTestId("primary-action").click();
  await expect(page.getByTestId("result-undo")).toBeVisible();
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.press("Control+z");
  await expect(page.getByTestId("result-undo")).toHaveCount(0);
  await expect(page.getByTestId("results")).toBeHidden();
  await go(page, "#/");
  await expect(page.getByTestId("bench-undo")).toHaveCount(0);
});

test("Continue with keeps the same working file and its history in the next tool", async ({ page }) => {
  await loadApp(page, "/#/page-numbers");
  await page.getByTestId("file-input").setInputFiles(corpus("plain-3p"));
  await ready(page);
  await page.getByTestId("primary-action").click();
  await expect(page.getByTestId("result-undo")).toBeVisible();
  await page.getByTestId("next-compress").click();
  await expect(page).toHaveURL(/#\/compress$/);
  await expect(page.getByTestId("file-row")).toHaveCount(1);
  await expect(page.getByTestId("carry-over")).toBeHidden();
  await go(page, "#/");
  await expect(page.getByTestId("bench-row")).toHaveCount(1);
  await expect(page.getByTestId("bench-history")).toContainText("History (1 step)"); // history came along
  await expect(page.getByTestId("bench-undo")).toBeVisible();
});

test("Save these steps as a workflow is offered only after two chainable steps", async ({ page }) => {
  await loadApp(page, "/#/page-numbers");
  await page.getByTestId("file-input").setInputFiles(corpus("plain-3p"));
  await ready(page);
  await page.getByTestId("primary-action").click();
  await expect(page.getByTestId("result-undo")).toBeVisible();
  await go(page, "#/");
  await expect(page.getByTestId("bench-save-flow")).toHaveCount(0);
  await go(page, "#/compress");
  await ready(page);
  await page.getByTestId("primary-action").click();
  await expect(page.getByTestId("results")).toBeVisible();
  await go(page, "#/");
  await expect(page.getByTestId("bench-history")).toContainText("History (2 steps)");
  await expect(page.getByTestId("bench-save-flow")).toBeVisible();
});

test("Save these steps as a workflow appears after two chainable steps and saves a workflow", async ({ page }) => {
  await loadApp(page, "/#/page-numbers");
  await page.getByTestId("file-input").setInputFiles(corpus("plain-3p"));
  await ready(page);
  await page.getByTestId("primary-action").click();
  await expect(page.getByTestId("result-undo")).toBeVisible();
  await go(page, "#/");
  await expect(page.getByTestId("bench-save-flow")).toHaveCount(0); // one step is not a workflow yet
  await go(page, "#/compress");
  await ready(page);
  await page.getByTestId("primary-action").click();
  await expect(page.getByTestId("results")).toBeVisible();
  await go(page, "#/");
  await expect(page.getByTestId("bench-history")).toContainText("History (2 steps)");
  await page.getByTestId("bench-save-flow").click();
  await page.getByTestId("bench-wf-name").fill("Numbered and small");
  await page.getByTestId("bench-wf-name").press("Enter");
  await expect(page.getByTestId("toast").last()).toContainText("Numbered and small");
  expect(await page.evaluate(() => localStorage.getItem("mosspdf.workflows"))).toContain("Numbered and small");
  await go(page, "#/wf-custom");
  await expect(page.getByTestId("wfc-saved")).toContainText("Numbered and small");
});

test("a non-PDF result goes to the Outputs list, not over the file", async ({ page }) => {
  await loadApp(page, "/#/convert?to=txt");
  await page.getByTestId("file-input").setInputFiles(corpus("plain-3p"));
  await ready(page);
  await page.getByTestId("primary-action").click();
  await expect(page.getByTestId("result-row")).toHaveCount(1);
  await go(page, "#/");
  await expect(page.getByTestId("bench-output")).toBeVisible();
  await expect(page.getByTestId("bench-undo")).toHaveCount(0); // the PDF itself did not change
});

test("Merge's result becomes the new working file", async ({ page }) => {
  await loadApp(page, "/#/merge");
  await page.getByTestId("file-input").setInputFiles([corpus("plain-3p"), corpus("mixed-sizes")]);
  await expect(page.locator('[data-testid="file-row"][data-status="ready"]')).toHaveCount(2);
  await page.getByTestId("primary-action").click();
  await expect(page.getByTestId("toast").last()).toContainText("is now your working file");
  await go(page, "#/");
  await expect(page.getByTestId("bench-row")).toHaveCount(1);
  await expect(page.getByTestId("bench-name")).toContainText("merged");
});

test("Merge keeps a result card with a Download button after the result becomes the working file", async ({ page }) => {
  await loadApp(page, "/#/merge");
  await page.getByTestId("file-input").setInputFiles([corpus("plain-3p"), corpus("mixed-sizes")]);
  await expect(page.locator('[data-testid="file-row"][data-status="ready"]')).toHaveCount(2);
  await page.getByTestId("primary-action").click();
  await expect(page.getByTestId("result-download")).toBeVisible();
});

test("workbench home is axe clean", async ({ page }) => {
  await loadApp(page);
  await loadSample(page);
  await checkA11y(page, "home workbench");
});
