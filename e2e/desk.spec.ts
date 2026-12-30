// The page tools with a file open (workspace.ts, "desk"): one slim bar, the page gets the screen, the options stand beside it or in a sheet.
import { resolve } from "node:path";
import { test, expect, loadApp, checkA11y, expectNoOverflow, setTheme } from "./fixtures";
import type { Page } from "@playwright/test";

const PDF = "tests/corpus/generated/plain-3p.pdf", PHOTO = "tests/corpus/generated/photo-alpha.png";
const open = async (page: Page, tool: string) => {
  await loadApp(page, `/#/${tool}`);
  await page.getByTestId("file-input").setInputFiles(resolve(tool === "photo" ? PHOTO : PDF));
  await expect(page.locator(".is-desk")).toBeVisible();
  await expect(tool === "photo" ? page.getByTestId("ph-canvas") : page.locator(".vw__page.is-drawn").first()).toBeVisible();
};
/** The part of the window that shows the page (bars on top of it count against it). */
const share = (page: Page) => page.evaluate(() => {
  const bars = [...document.querySelectorAll(".desk__top, .actionbar, .rdr-bar")].map((e) => e.getBoundingClientRect());
  let hit = 0, n = 0;
  for (let y = 5; y < innerHeight; y += 10) for (let x = 5; x < innerWidth; x += 10) {
    n++;
    const inside = (r: DOMRect) => x >= r.left && x < r.right && y >= r.top && y < r.bottom;
    if ([...document.querySelectorAll(".vw__page, .ph-stage")].some((e) => inside(e.getBoundingClientRect())) && !bars.some(inside)) hit++;
  }
  return hit / n;
});

for (const [w, hh] of [[390, 844], [1280, 800]] as const) for (const tool of ["read", "edit", "redact", "sign", "create-form", "photo"]) {
  test(`${tool} at ${w}x${hh}: the page has most of the screen, Clear all and a new file are one tap away`, async ({ page }) => {
    await page.setViewportSize({ width: w, height: hh });
    await open(page, tool);
    if (tool !== "photo") await expect.poll(() => share(page)).toBeGreaterThanOrEqual(0.6); // a photo keeps its own shape
    for (const id of ["desk-more", "clear-all", "primary-action"]) await expect(page.getByTestId(id)).toBeInViewport({ ratio: 1 });
    await expect(page.getByTestId("view-heading")).toBeInViewport();
    await expectNoOverflow(page);
    await setTheme(page, w === 390 ? "dark" : "light");
    await checkA11y(page, `desk-${tool}-${w}`);
    const chooser = page.waitForEvent("filechooser", { timeout: 5000 }).catch(() => null); // Chromium's own picker for PDFs isn't a filechooser event
    if (tool === "photo") { await page.getByTestId("desk-more").click(); expect(await chooser).not.toBeNull(); }
    await page.getByTestId("clear-all").click();
    await expect(page.locator(".is-desk")).toHaveCount(0);
    await expect(page.getByTestId("dropzone")).toBeVisible();
    await expect(page.locator(".view__head .view__lede")).toBeVisible();
  });
}

test("phone: Options is a sheet over the page; a tap that needs something from it opens it; Escape and a tap on the page close it", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page, "edit");
  const side = page.locator(".sg-side"), btn = page.getByTestId("desk-options");
  await expect(side).not.toBeInViewport();
  await btn.click();
  await page.getByTestId("ed-kind-text").check();
  await btn.click();
  await expect(side).not.toBeInViewport();
  await page.getByTestId("pv-overlay").first().click({ position: { x: 100, y: 150 } }); // no text typed yet
  await expect(page.getByTestId("ed-msg")).toHaveText("Type the text to add first.");
  await expect(side).toBeInViewport();
  await expect(btn).toHaveAttribute("aria-expanded", "true");
  await page.getByTestId("ed-text").fill("Hello");
  await page.getByTestId("ed-text").press("Escape");
  await expect(side).not.toBeInViewport();
  await expect(btn).toBeFocused();
  await btn.click();
  await expect(side).toBeInViewport();
  await page.waitForTimeout(250); // the sheet has slid in
  await page.getByTestId("pv-overlay").first().click({ position: { x: 100, y: 60 } });
  await expect(page.getByTestId("sg-item")).toHaveCount(1);
  await expect(btn).toHaveAttribute("aria-expanded", "false");
  await expect(page.getByTestId("primary-action")).toBeEnabled();
});

test("saving leaves the desk for the result; Change options brings it back; Undo keeps the page", async ({ page }) => {
  await open(page, "edit");
  await page.getByTestId("ed-kind-highlight").check();
  await page.getByTestId("pv-overlay").first().click({ position: { x: 200, y: 200 } });
  await page.getByTestId("primary-action").click();
  await expect(page.getByTestId("result-download")).toBeVisible();
  await expect(page.locator(".is-desk")).toHaveCount(0);
  await expect(page.locator(".view__head .view__lede")).toBeVisible();
  await page.getByTestId("opts-change").click();
  await expect(page.locator(".is-desk")).toBeVisible();
  await expect(page.locator(".vw__page").first()).toBeInViewport();
  await page.locator(".is-desk").getByTestId("bench-undo").click();
  await expect(page.getByTestId("bench-undo")).toHaveCount(0);
  await expect(page.locator(".vw__page.is-drawn").first()).toBeVisible();
});

test("every option can be reached beside the page at 1280x800 and 1024x600", async ({ page }) => {
  for (const [width, height] of [[1280, 800], [1024, 600]]) {
    await page.setViewportSize({ width, height });
    await open(page, "redact");
    const last = page.locator(".sg-side :is(button, input, textarea)").last();
    await last.focus();
    const [a, b] = await Promise.all([last.boundingBox(), page.locator(".actionbar").boundingBox()]);
    expect(a!.y + a!.height).toBeLessThanOrEqual(b!.y + 1);
    await page.getByTestId("clear-all").click();
  }
});
