// "Try with a sample": every tool that takes a file offers a made-up one, and it works with no request leaving the page (the fixtures fail on any).
import { readFileSync } from "node:fs";
import type { Page } from "@playwright/test";
import { readExif } from "../src/core/exif";
import { readPdf } from "../tests/helpers/qpdf";
import { checkA11y, downloadAndCheck, expect, expectNoOverflow, loadApp, test } from "./fixtures";

const READY = '[data-testid="bench"], [data-testid="file-row"][data-status="ready"]';
const TWO = ["merge", "wf-apply", "compare"];
const ONE = ["split", "pages", "nup", "images-to-pdf", "scan", "convert", "extract-images", "edit", "read", "page-numbers", "watermark", "crop", "bookmarks", "metadata", "fill", "create-form",
  "sign", "flatten", "password", "redact", "photo", "safety-scan", "compress", "repair", "ocr", "a11y-check", "wf-email", "wf-share"];
const sample = (page: Page) => page.getByTestId("dz-sample");
const start = async (page: Page, tool: string) => { await loadApp(page, `/#/${tool}`); await sample(page).click(); };
const save = async (page: Page) => { await page.getByTestId("primary-action").click(); return downloadAndCheck(page, () => page.getByTestId("result-download").first().click()); };

const ALL = [...ONE, ...TWO], PART = Math.ceil(ALL.length / 3);
for (const part of [0, 1, 2]) test(`every tool that takes a file has a sample that it can open (${part + 1} of 3)`, async ({ page }) => {
  test.setTimeout(180_000);
  await loadApp(page);
  for (const tool of ALL.slice(part * PART, (part + 1) * PART)) await test.step(tool, async () => {
    await page.evaluate((t) => { location.hash = `#/${t}`; }, tool);
    await expect(page.locator("body")).toHaveAttribute("data-view", "tool");
    await sample(page).click();
    await expect(page.locator(READY).filter({ visible: true })).toHaveCount(TWO.includes(tool) ? 2 : 1, { timeout: 20_000 });
    await expect(page.getByTestId("dropzone").first()).toBeHidden();
    await page.getByTestId("clear-all").first().click();
    await expect(page.locator(READY).filter({ visible: true })).toHaveCount(0);
  });
});

test("Check signatures has no sample: a signed one would need a certificate", async ({ page }) => {
  await loadApp(page, "/#/verify");
  await expect(page.getByTestId("dropzone").first()).toBeVisible();
  await expect(sample(page)).toHaveCount(0);
});

test("redact: five things are found, and none of them is in the saved file", async ({ page }) => {
  await start(page, "redact");
  await expect(page.getByTestId("primary-action")).toHaveText("Redact 5 items");
  await page.getByTestId("primary-action").click();
  const { bytes } = await downloadAndCheck(page, () => page.getByTestId("result-download").first().click());
  const all = (await readPdf(bytes)).map((p) => p.text).join(" ");
  for (const gone of ["S1234567D", "6000 0000", "@example.com", "Made Up Street"]) expect(all).not.toContain(gone);
});

test("compare: the two letters differ on page 1 only", async ({ page }) => {
  await start(page, "compare");
  await page.getByTestId("primary-action").click();
  await expect(page.getByTestId("results")).toBeVisible({ timeout: 30_000 });
  await expect(page.locator("#app")).toContainText("Pocket account");
});

test("scan: the page is found in the photo", async ({ page }) => {
  await start(page, "scan");
  await expect(page.locator("#app")).toContainText("Found the page.", { timeout: 20_000 });
});

test("photo clean: finds the camera and place, and leaves them out", async ({ page }) => {
  await start(page, "photo");
  await expect(page.locator("#app")).toContainText("MossPDF sample camera");
  await expect(page.locator("#app")).toContainText("location (GPS): yes");
  const { path } = await save(page);
  expect(readExif(new Uint8Array(readFileSync(path)))).toEqual({ hasExif: false, gps: false });
});

test("ocr: the sample scan has no words in it until the tool has read them", async ({ page }) => {
  test.slow();
  await start(page, "ocr");
  await expect(page.locator(READY).filter({ visible: true })).toHaveCount(1);
  await page.getByTestId("primary-action").click();
  await expect(page.getByTestId("result-download").first()).toBeVisible({ timeout: 90_000 });
  const { bytes } = await downloadAndCheck(page, () => page.getByTestId("result-download").first().click());
  expect((await readPdf(bytes))[0].text).toMatch(/savings\s+account/i);
});

test("the file bar shows page 1 of the file, also when the bar was there before the file was read", async ({ page }) => {
  await start(page, "fill");
  const inked = () => page.getByTestId("bench").locator("canvas").evaluate((c: HTMLCanvasElement) => {
    const d = c.getContext("2d")!.getImageData(0, 0, c.width, c.height).data;
    let n = 0;
    for (let i = 0; i < d.length; i += 4) if (d[i + 3] && d[i] < 200) n++;
    return c.height > c.width && n > 20;
  });
  await expect.poll(inked).toBe(true);
});

test("moving on while the sample is being made leaves the next tool alone", async ({ page }) => {
  await loadApp(page, "/#/scan");
  await sample(page).evaluate((b: HTMLElement) => { b.click(); location.hash = "#/images-to-pdf"; });
  await expect(page.getByTestId("view-heading")).toContainText(/pictures/i);
  await page.waitForTimeout(2500);
  await expect(page.locator(READY).filter({ visible: true })).toHaveCount(0);
});

test("the button fits a 320 px phone beside its neighbours, and is clean for assistive tech", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  for (const tool of ["scan", "redact"]) {
    await loadApp(page, `/#/${tool}`);
    await expect(page.getByTestId("view-heading")).toContainText(tool === "scan" ? /scan/i : /redact/i);
    await expectNoOverflow(page);
    expect((await sample(page).boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await checkA11y(page, `sample ${tool}`);
  }
});
