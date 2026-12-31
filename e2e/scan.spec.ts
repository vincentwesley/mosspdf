// Scan to PDF: a photo of a tilted page on a dark table -> corners found -> adjust, turn, clean up -> one PDF page per photo.
// The photos are drawn in the page (no fixture files). The fixture fails the test on any request after the seal.
import * as pdfjs from "pdfjs-dist/legacy/build/pdf.mjs";
import type { Page } from "@playwright/test";
import { test, expect, checkA11y, downloadAndCheck, loadApp } from "./fixtures";

/** A 600 x 800 PNG: dark table, a white page with corners `q` and lines of "text", or flat grey when q is null. */
async function photo(page: Page, q: number[][] | null): Promise<Buffer> {
  const url = await page.evaluate((q) => {
    const c = document.createElement("canvas");
    c.width = 600;
    c.height = 800;
    const g = c.getContext("2d")!;
    g.fillStyle = q ? "#3a3530" : "#888";
    g.fillRect(0, 0, 600, 800);
    if (q) {
      g.fillStyle = "#f4f1ea";
      g.beginPath();
      q.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
      g.closePath();
      g.fill();
      g.save();
      g.clip();
      g.fillStyle = "#222";
      for (let y = 140; y < 650; y += 40) g.fillRect(170, y, 260, 8);
      g.restore();
    }
    return c.toDataURL("image/png");
  }, q);
  return Buffer.from(url.split(",")[1], "base64");
}
const PAGE = [[160, 70], [500, 130], [450, 730], [90, 680]];
const corner = (page: Page, i: number, n = 0) => page.getByTestId("scan-page").nth(n).getByTestId(`scan-corner-${i}`);
const pos = async (page: Page, i: number, n = 0) => {
  const s = await corner(page, i, n).evaluate((b) => [parseFloat((b as HTMLElement).style.left), parseFloat((b as HTMLElement).style.top)]);
  return { x: s[0] / 100, y: s[1] / 100 };
};
const resultSize = (page: Page, n = 0) => page.getByTestId("scan-result").nth(n).evaluate((c) => [(c as HTMLCanvasElement).width, (c as HTMLCanvasElement).height]);

test("S-E2E-1 finds a tilted page, lets you fix the corners, turn and clean up, saves one PDF page per photo", async ({ page }) => {
  await loadApp(page, "/#/scan");
  await expect(page.getByTestId("primary-action")).toBeDisabled();
  await expect(page.getByTestId("dz-camera")).toBeVisible();
  await page.getByTestId("file-input").setInputFiles({ name: "receipt.png", mimeType: "image/png", buffer: await photo(page, PAGE) });
  await expect(page.getByTestId("scan-msg")).toHaveText("Found the page. Drag a corner if it's off, or tap it and then tap its place.");
  // corners land near the drawn page (fractions of 600 x 800)
  for (const [i, [x, y]] of PAGE.entries()) {
    const p = await pos(page, i);
    expect(Math.abs(p.x - x / 600)).toBeLessThan(0.03);
    expect(Math.abs(p.y - y / 800)).toBeLessThan(0.03);
  }
  await expect(page.getByTestId("primary-action")).toBeEnabled();
  await expect(page.getByTestId("primary-action")).toHaveText("Save as PDF");
  await expect(page.getByTestId("scan-camera")).toBeVisible();
  await expect.poll(() => resultSize(page)).not.toEqual([300, 150]); // drawn a frame after the corners are placed; 300 x 150 is an empty canvas
  const [w0, h0] = await resultSize(page);
  expect(h0).toBeGreaterThan(w0); // a tall page

  // keyboard: nudge the top-left corner right
  const before = await pos(page, 0);
  await corner(page, 0).focus();
  await page.keyboard.press("Shift+ArrowRight");
  expect((await pos(page, 0)).x).toBeCloseTo(before.x + 0.05, 2);
  await expect(corner(page, 0)).toHaveAttribute("aria-label", /^Top-left corner, \d+% across, \d+% down$/);

  // without dragging: click the corner, then the photo where it should go; a click with no corner picked moves nothing
  await corner(page, 0).click();
  // Measured after that click, which may scroll; the photo in the middle of the view, clear of the bar at the bottom.
  await page.getByTestId("scan-stage").evaluate((e) => e.scrollIntoView({ block: "center" }));
  const box = (await page.getByTestId("scan-stage").boundingBox())!;
  await page.mouse.click(box.x + box.width * 0.3, box.y + box.height * 0.25);
  expect((await pos(page, 0)).x).toBeCloseTo(0.3, 1);
  expect((await pos(page, 0)).y).toBeCloseTo(0.25, 1);
  await expect(corner(page, 0)).toBeFocused();
  await corner(page, 0).evaluate((e) => e.blur());
  await page.mouse.click(box.x + box.width * 0.5, box.y + box.height * 0.5);
  expect((await pos(page, 0)).x).toBeCloseTo(0.3, 1);

  // drag the top-left corner past the bottom-right one: corners cross, saving waits
  const stage = await page.getByTestId("scan-stage").boundingBox();
  const h = await corner(page, 0).boundingBox();
  await page.mouse.move(h!.x + h!.width / 2, h!.y + h!.height / 2);
  await page.mouse.down();
  await page.mouse.move(stage!.x + stage!.width * 0.9, stage!.y + stage!.height * 0.9, { steps: 6 }); // inside the photo, clear of the buttons under it
  await page.mouse.up();
  await expect(page.getByTestId("scan-msg")).toHaveText("These corners cross over. Move them so they outline the page.");
  await expect(page.getByTestId("primary-action")).toBeDisabled();
  await expect(page.getByTestId("primary-why")).toHaveText("Page 1's corners cross over. Move them so they outline the page.");
  await page.getByTestId("scan-found").click();
  await expect(page.getByTestId("primary-action")).toBeEnabled();

  // turn: the saved page goes sideways
  await page.getByTestId("scan-turn").click();
  await expect.poll(() => resultSize(page)).toEqual([h0, w0]);
  await page.getByTestId("scan-turn").click();
  await page.getByTestId("scan-turn").click();
  await page.getByTestId("scan-turn").click();
  await expect.poll(() => resultSize(page)).toEqual([w0, h0]);

  // black and white: the preview has only black and white pixels, paper white
  await page.getByTestId("scan-clean-bw").check();
  const tones = await page.getByTestId("scan-result").evaluate((c) => {
    const cv = c as HTMLCanvasElement;
    const d = cv.getContext("2d")!.getImageData(0, 0, cv.width, cv.height).data;
    const seen = new Set<number>();
    for (let i = 0; i < d.length; i += 4) seen.add(d[i]);
    return [...seen].sort((a, b) => a - b);
  });
  expect(tones).toEqual([0, 255]);

  // a second photo with no page in it: the whole photo is used
  await page.getByTestId("add-more-input").setInputFiles({ name: "wall.png", mimeType: "image/png", buffer: await photo(page, null) });
  await expect(page.getByTestId("scan-page")).toHaveCount(2);
  await expect(page.getByTestId("scan-msg").nth(1)).toHaveText("Couldn't find the page's edges. Drag the four corners to the page's corners.");
  await expect(page.getByTestId("scan-found").nth(1)).toBeDisabled();
  expect(await pos(page, 2, 1)).toEqual({ x: 1, y: 1 });
  await expect(page.getByTestId("primary-action")).toHaveText("Save 2 pages as PDF");

  await checkA11y(page, "scan-tool");
  await page.getByTestId("primary-action").click();
  const dl = await downloadAndCheck(page, () => page.getByTestId("result-download").click());
  expect(dl.name).toBe("receipt-scan.pdf");
  const task = pdfjs.getDocument({ data: new Uint8Array(dl.bytes), verbosity: 0 });
  const doc = await task.promise;
  try {
    expect(doc.numPages).toBe(2);
    const [, , pw, ph] = (await doc.getPage(1)).view;
    expect(Math.round(pw)).toBe(595); // A4
    expect(Math.round(ph)).toBe(842);
  } finally { await task.destroy(); }
});
