// UI shell: the home catalogue, image and pdf-pair intake, zip download of multi-file results.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { unzipSync } from "fflate";
import type { Page } from "@playwright/test";
import { test, expect, checkA11y, downloadAndCheck, expectNoOverflow, loadApp, setTheme, type Theme } from "./fixtures";

const corpus = (n: string) => resolve("tests/corpus/generated", `${n}.pdf`);
const image = (n: string) => resolve("tests/fixtures/images", n);
const input = (page: Page) => page.getByTestId("file-input");
const GROUPS = ["Pages and files", "Edit", "Convert", "Fill and sign", "Protect", "Fix and check", "Workflows"];
// Visible tools = the rows of src/tools/index.ts without `hidden`.
const rows = readFileSync("src/tools/index.ts", "utf8").split(String.fromCharCode(10)).filter((l) => l.trimStart().startsWith("{ id: "));
const VISIBLE = rows.filter((l) => !/hidden: true/.test(l)).map((l) => /id: "([^"]+)"/.exec(l)![1]);
const HIDDEN = rows.filter((l) => /hidden: true/.test(l)).map((l) => /id: "([^"]+)"/.exec(l)![1]);

for (const theme of ["dark", "light"] as Theme[]) {
  test(`A-E2E-10 home shows the six groups plus Workflows, every visible tool as a link, hidden steps not listed (${theme})`, async ({ page }) => {
    await loadApp(page);
    await setTheme(page, theme);
    await expect(page.locator(".cat__group h2")).toHaveText(GROUPS);
    expect(VISIBLE.length).toBeGreaterThanOrEqual(25);
    for (const id of VISIBLE) await expect(page.getByTestId(`tile-${id}`).or(page.getByTestId(`pop-${id}`)), "once: as a card or in the list").toHaveAttribute("href", `#/${id}`);
    for (const id of HIDDEN) await expect(page.getByTestId(`tile-${id}`)).toHaveCount(0);
    await checkA11y(page, `home map ${theme}`);
  });
}

test("A-E2E-10 images: PNG and a JPG with EXIF orientation 6 show their upright size and a preview", async ({ page }) => {
  await loadApp(page, "/#/images-to-pdf");
  await input(page).setInputFiles([image("wide-40x20.png"), image("exif6-40x20.jpg")]);
  const rows = page.getByTestId("file-row");
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(0).getByTestId("file-meta")).toContainText("40 × 20 px");
  await expect(rows.nth(1).getByTestId("file-meta")).toContainText("20 × 40 px"); // stored 40x20, upright 20x40
  await expect(rows.locator("canvas.file__thumb")).toHaveCount(2);
  await expect(page.getByTestId("primary-action")).toBeEnabled(); // live tool: two pictures are ready to convert
  await expect(page.getByTestId("coming-soon")).toBeHidden();
  // a PDF is not an image here: skipped with a plain notice
  await input(page).setInputFiles([corpus("plain-3p")]);
  await expect(page.getByTestId("notice")).toContainText("not a JPG, PNG or WebP image");
  await expect(rows).toHaveCount(2);
});

test("A-E2E-10 images are ignored by PDF tools and PDFs by image tools", async ({ page }) => {
  await loadApp(page, "/#/split");
  await input(page).setInputFiles([image("wide-40x20.png")]);
  await expect(page.getByTestId("file-row")).toHaveCount(0);
  await expect(page.getByTestId("notice")).toContainText("not a PDF");
});

test("A-E2E-10 images dropped on the home page become the working file and suggest Images to PDF", async ({ page }) => {
  await loadApp(page);
  await input(page).setInputFiles([image("exif6-40x20.jpg")]);
  await expect(page.getByTestId("bench-meta")).toContainText("20 × 40 px");
  await expect(page.getByTestId("suggest-images-to-pdf")).toBeVisible();
  await page.getByTestId("suggest-images-to-pdf").click();
  await expect(page).toHaveURL(/#\/images-to-pdf$/);
  await expect(page.getByTestId("file-meta")).toContainText("20 × 40 px");
});

test("A-E2E-10 pdf-pair: two PDFs are labelled Original and Changed, a third replaces the oldest", async ({ page }) => {
  await loadApp(page, "/#/compare");
  await input(page).setInputFiles([corpus("plain-3p"), corpus("mixed-sizes")]);
  const rows = page.getByTestId("file-row");
  await expect(rows).toHaveCount(2);
  await expect(page.getByTestId("file-label")).toHaveText(["Original", "Changed"]);
  await expect(rows.nth(0)).toContainText("plain-3p.pdf");
  await input(page).setInputFiles([corpus("rotated")]);
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(0)).toContainText("mixed-sizes.pdf");
  await expect(rows.nth(1)).toContainText("rotated.pdf");
  await expect(page.getByTestId("notice")).toContainText("two PDFs");
  await expect(page.getByTestId("file-label")).toHaveText(["Original", "Changed"]);
});

test("A-E2E-10 split results download as one zip with the right file names", async ({ page }) => {
  await loadApp(page, "/#/split");
  await input(page).setInputFiles([corpus("plain-3p")]);
  await expect(page.locator('[data-testid="file-row"][data-status="ready"]')).toHaveCount(1);
  await page.getByTestId("range-input").fill("1-2, 3");
  await page.getByTestId("primary-action").click();
  await expect(page.getByTestId("result-row")).toHaveCount(2);
  const names = await page.locator(".out__name").allTextContents();
  const zip = await downloadAndCheck(page, () => page.getByTestId("download-zip").click());
  expect(zip.name).toBe("plain-3p-split.zip");
  const files = unzipSync(new Uint8Array(zip.bytes));
  expect(Object.keys(files)).toEqual(names);
  for (const bytes of Object.values(files)) expect(new TextDecoder().decode(bytes.subarray(0, 5))).toBe("%PDF-");
});

test("A-E2E-10 a single result has no zip button", async ({ page }) => {
  await loadApp(page, "/#/compress");
  await input(page).setInputFiles([corpus("plain-3p")]);
  await expect(page.locator('[data-testid="file-row"][data-status="ready"]')).toHaveCount(1);
  await page.getByTestId("primary-action").click();
  await expect(page.getByTestId("result-row")).toHaveCount(1);
  await expect(page.getByTestId("download-zip")).toHaveCount(0);
});

for (const theme of ["dark", "light"] as Theme[]) {
  test(`A-E2E-3 axe: image tool with pictures (${theme})`, async ({ page }) => {
    await loadApp(page, "/#/images-to-pdf");
    await setTheme(page, theme);
    await input(page).setInputFiles([image("wide-40x20.png"), image("exif6-40x20.jpg")]);
    await expect(page.getByTestId("file-row")).toHaveCount(2);
    await checkA11y(page, `images ${theme}`);
  });
  test(`A-E2E-3 axe: compare with two PDFs (${theme})`, async ({ page }) => {
    await loadApp(page, "/#/compare");
    await setTheme(page, theme);
    await input(page).setInputFiles([corpus("plain-3p"), corpus("mixed-sizes")]);
    await expect(page.locator('[data-testid="file-row"][data-status="ready"]')).toHaveCount(2);
    await checkA11y(page, `compare ${theme}`);
  });
}

test("A-E2E-5 no horizontal overflow: image tool", async ({ page }) => {
  await loadApp(page, "/#/images-to-pdf");
  await input(page).setInputFiles([image("wide-40x20.png"), image("exif6-40x20.jpg")]);
  await expect(page.getByTestId("file-row")).toHaveCount(2);
  for (const w of [1280, 375, 320]) {
    await page.setViewportSize({ width: w, height: 800 });
    await page.waitForTimeout(200);
    await expectNoOverflow(page);
  }
});

test("A-E2E-5 no horizontal overflow: compare with files", async ({ page }) => {
  await loadApp(page, "/#/compare");
  await input(page).setInputFiles([corpus("plain-3p"), corpus("mixed-sizes")]);
  await expect(page.getByTestId("file-label")).toHaveCount(2);
  await expectNoOverflow(page);
});

test("a tool page doesn't jump while it loads: the footer stays below the fold (CLS)", async ({ page, browserName }) => {
  test.skip(browserName !== "chromium", "layout-shift entries exist in Chromium only");
  for (const route of ["/#/verify", "/#/merge", "/#/read", "/"]) {
    await page.goto("about:blank");
    await loadApp(page, route);
    const cls = await page.evaluate(() => new Promise<number>((done) => {
      let sum = 0;
      new PerformanceObserver((l) => { for (const e of l.getEntries() as (PerformanceEntry & { value: number })[]) sum += e.value; }).observe({ type: "layout-shift", buffered: true });
      setTimeout(() => done(sum), 400);
    }));
    expect(cls, route).toBeLessThan(0.02);
  }
});
