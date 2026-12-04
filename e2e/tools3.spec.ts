// Pages editor, Crop PDF and PDF to text: each downloads a result that is read back (rotation, page count, CropBox, text).
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { PDFDocument } from "@cantoo/pdf-lib";
import type { Page } from "@playwright/test";
import { test, expect, downloadAndCheck, loadApp, qpdfCheck } from "./fixtures";
/** A ready single file shows as the bench bar (single-PDF tools) or a file row (batch tools). */
const READY = '[data-testid="bench"], [data-testid="file-row"][data-status="ready"]';

const fixture = resolve("tests/corpus/generated/plain-3p.pdf");
const primary = (page: Page) => page.getByTestId("primary-action");
async function open(page: Page, route: string) {
  await page.goto("about:blank"); // a fresh document, so a second open in one test starts clean
  await loadApp(page, route);
  await page.getByTestId("file-input").setInputFiles(fixture);
  await expect(page.locator(READY)).toHaveCount(1);
}
const download = (page: Page) => downloadAndCheck(page, () => page.getByTestId("result-download").click());

const cards = (page: Page) => page.getByTestId("page-card");
const angles = async (bytes: Buffer) => (await PDFDocument.load(bytes)).getPages().map((p) => p.getRotation().angle);

test("pages (rotate preset): the grid opens with every page; Ctrl+A then Rotate right turns them all", async ({ page }) => {
  await open(page, "/#/pages?do=rotate");
  await expect(cards(page)).toHaveCount(3);
  await page.getByTestId("pg-select-mode").click();
  await page.keyboard.press("Control+a");
  await expect(page.getByTestId("pg-sel-count")).toHaveText("3 selected");
  await page.getByTestId("pg-sel-rotate-right").click();
  await expect(cards(page).first().getByTestId("page-select")).toHaveAccessibleName(/rotated 90 degrees/);
});

test("pages: delete, keep only selected and insert blank change the grid", async ({ page }) => {
  await open(page, "/#/pages");
  await cards(page).nth(0).getByTestId("page-delete").click();
  await expect(cards(page)).toHaveCount(2);
  await page.getByTestId("pg-select-mode").click();
  await cards(page).nth(1).getByTestId("page-select").click();
  await page.getByTestId("pg-keep").click();
  await expect(cards(page)).toHaveCount(1);
  await page.getByTestId("pg-insert-blank").click(); // none selected after keep? a blank page goes to the end
  await expect(cards(page)).toHaveCount(2);
});

// v3-bug: Pages save never finishes (no result card, no error; the action bar stays on "Working… N of N"), with one or two files. Merge > Edit pages saves fine.
test.fixme("pages: rotate selected, delete, keep selected and insert blank are saved with the right page count", async ({ page }) => {
  await open(page, "/#/pages?do=rotate");
  await page.getByTestId("pg-select-mode").click();
  await cards(page).nth(1).getByTestId("page-select").click();
  await page.getByTestId("pg-sel-rotate-left").click();
  await primary(page).click();
  const a = await download(page);
  expect(qpdfCheck(a.path).ok).toBe(true);
  expect(await angles(a.bytes)).toEqual([0, 270, 0]);

  await open(page, "/#/pages");
  await cards(page).nth(0).getByTestId("page-delete").click();
  await primary(page).click();
  expect((await PDFDocument.load((await download(page)).bytes)).getPageCount()).toBe(2);

  await open(page, "/#/pages?do=blank");
  await page.getByTestId("pg-insert-blank").click();
  await primary(page).click();
  const c = await download(page);
  expect(qpdfCheck(c.path).ok).toBe(true);
  expect((await PDFDocument.load(c.bytes)).getPageCount()).toBe(4);
});

test("crop: margins set CropBox and TrimBox on every page; the note points to Redact", async ({ page }) => {
  await open(page, "/#/crop");
  await expect(primary(page)).toBeDisabled();
  await expect(page.getByTestId("crop-note")).toContainText("still in the file");
  await expect(page.getByTestId("crop-note").getByRole("link", { name: "Redact" })).toBeVisible();
  await page.getByTestId("crop-top").fill("10");
  await page.getByTestId("crop-left").fill("20");
  await expect(page.getByTestId("crop-preview")).toBeVisible();
  await expect(primary(page)).toBeEnabled();
  await primary(page).click();
  const dl = await download(page);
  expect(dl.name).toBe("plain-3p-cropped.pdf");
  expect(qpdfCheck(dl.path).ok).toBe(true);
  const src = (await PDFDocument.load(readFileSync(fixture))).getPages();
  const out = (await PDFDocument.load(dl.bytes)).getPages();
  const mm = 72 / 25.4;
  out.forEach((p, i) => {
    const m = src[i].getMediaBox();
    const c = p.getCropBox();
    expect(c.x).toBeCloseTo(m.x + 20 * mm, 1);
    expect(c.y + c.height).toBeCloseTo(m.y + m.height - 10 * mm, 1);
    expect(c.width).toBeCloseTo(m.width - 20 * mm, 1);
    expect(p.getTrimBox()).toEqual(c);
  });
});

test("pdf to text: preview, copy and .txt with page separators", async ({ page, context, browserName }) => {
  if (browserName === "chromium") await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await open(page, "/#/convert?to=txt");
  await primary(page).click();
  const area = page.getByTestId("ptt-text");
  await expect(area).toBeVisible();
  await expect(area).toHaveValue(/--- Page 1 ---[\s\S]*--- Page 3 ---/);
  const dl = await download(page);
  expect(dl.name).toBe("plain-3p.txt");
  const txt = dl.bytes.toString("utf8");
  expect(txt).toContain("--- Page 2 ---");
  expect(txt.replace(/--- Page \d ---/g, "").trim().length).toBeGreaterThan(0);
  expect(await area.inputValue()).toBe(txt);
  await page.getByTestId("ptt-copy").click();
  await expect(page.getByTestId("ptt-copy")).toHaveText("Copied");
  await expect(page.getByTestId("ptt-scan")).toBeHidden();
});
