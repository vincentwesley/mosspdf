// Edit PDF, "Change text" (D55): a line is picked on the page, typed over, seen on the page, saved and read back.
import { resolve } from "node:path";
import type { Page } from "@playwright/test";
import { readPdf } from "../tests/helpers/qpdf";
import { checkA11y, downloadAndCheck, expect, expectNoOverflow, loadApp, qpdfCheck, setTheme, test } from "./fixtures";

const doc = (n: string) => resolve(`tests/fixtures/retext/${n}.pdf`);
const line = (page: Page, has: string) => page.getByRole("button", { name: has });
const field = (page: Page) => page.getByTestId("tx-text");
async function open(page: Page, file: string) {
  await loadApp(page, "/#/edit");
  await page.getByTestId("file-input").setInputFiles(file);
  await expect(page.getByTestId("tx-line").first()).toBeAttached({ timeout: 20_000 });
}
async function save(page: Page) {
  await page.getByTestId("primary-action").click();
  const dl = await downloadAndCheck(page, () => page.getByTestId("result-download").click());
  expect(qpdfCheck(dl.path).ok).toBe(true);
  return { ...dl, text: (await readPdf(dl.bytes)).map((p) => p.text.replace(/\s+/g, " ")).join("\n") };
}
/** How dark the first page is inside a box given in fractions of it. */
const ink = (page: Page, box: number[]) => page.locator(".vw canvas").first().evaluate((c: HTMLCanvasElement, [x, y, w, h]) => {
  const d = c.getContext("2d")!.getImageData(x * c.width, y * c.height, w * c.width, h * c.height).data;
  let n = 0;
  for (let i = 0; i < d.length; i += 4) if (d[i] < 128) n++;
  return n;
}, box);

test("a line is changed, seen on the page and saved; the old words are gone", async ({ page }) => {
  await open(page, doc("chrome"));
  await expect(page.getByTestId("primary-action")).toBeDisabled();
  const l = line(page, "Change: Delivery"), at = (await l.boundingBox())!, pg = (await page.locator(".vw canvas").first().boundingBox())!;
  const beside = [(at.x + at.width + 2 - pg.x) / pg.width, (at.y - pg.y) / pg.height, 0.1, at.height / pg.height];
  expect(await ink(page, beside)).toBe(0);
  await l.click();
  await expect(field(page)).toBeFocused();
  await expect(field(page)).toHaveValue("Delivery");
  await field(page).fill("Delivery to the first floor");
  await expect.poll(() => ink(page, beside)).toBeGreaterThan(20); // drawn on the page itself
  await page.getByTestId("tx-done").click();
  await expect(page.getByTestId("tx-editor")).toHaveCount(0);
  await expect(page.getByTestId("ed-row")).toContainText('"Delivery" is now "Delivery to the first floor", page 1');
  const r = await save(page);
  expect(r.name).toBe("chrome-edited.pdf");
  expect(r.text).toContain("Delivery to the first floor");
  expect(r.text).toContain("Please pay within thirty days");
});

test("keyboard only: Tab to the page, arrows to a line, Enter, type, Enter; Undo, Redo and Put back", async ({ page, isMobile }) => {
  test.skip(isMobile, "no keyboard");
  await open(page, doc("tex"));
  const lines = page.getByTestId("tx-line");
  await lines.first().focus();
  await page.keyboard.press("ArrowDown");
  await expect(lines.nth(1)).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(field(page)).toBeFocused();
  await page.keyboard.type("Noor Example");
  await page.keyboard.press("Enter");
  await expect(lines.nth(1)).toBeFocused();
  await expect(lines.nth(1)).toHaveAccessibleName("Changed to: Noor Example. It said: Mira Sample");
  await page.getByTestId("ed-undo").click();
  await expect(page.getByTestId("ed-row")).toHaveCount(0);
  await expect(lines.nth(1)).toHaveAccessibleName("Change: Mira Sample");
  await page.getByTestId("ed-redo").click();
  await expect(page.getByTestId("ed-row")).toHaveCount(1);
  // Escape leaves the line as it was before this visit
  await lines.nth(1).click();
  await field(page).fill("Someone else");
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("ed-row")).toContainText('is now "Noor Example"');
  await page.getByTestId("ed-row-remove").click();
  await expect(page.getByTestId("ed-row")).toHaveCount(0);
  await expect(page.getByTestId("primary-action")).toBeDisabled();
});

test("Tab and the arrow keys go on to the next page", async ({ page, isMobile }) => {
  test.skip(isMobile, "no keyboard");
  await open(page, resolve("tests/corpus/generated/plain-3p.pdf"));
  const layer = (n: number) => page.getByRole("group", { name: `Lines of page ${n}.` }).getByTestId("tx-line");
  await expect(layer(3).first()).toBeAttached(); // read before it is scrolled to
  await layer(1).last().focus();
  await page.keyboard.press("ArrowDown");
  await expect(layer(2).first()).toBeFocused();
  await page.keyboard.press("ArrowUp");
  await expect(layer(1).last()).toBeFocused();
});

test("letters the file's font lacks: it says a similar font is used; an empty line goes; letters nobody here can draw are refused", async ({ page }) => {
  await open(page, doc("chrome"));
  await line(page, "Change: Invoice 2026").click();
  await field(page).fill("Invoice 2027-118");
  await expect(page.getByTestId("tx-msg")).toContainText("The file's font has no \"7\", so this line uses a similar one.");
  await field(page).fill("ภาษา");
  await expect(page.getByTestId("tx-msg")).toContainText("MossPDF has no letters for");
  await field(page).fill("Invoice 2027-118");
  await page.getByTestId("tx-done").click();
  await line(page, "Change: Delivery").click();
  await field(page).fill("");
  await expect(page.getByTestId("tx-msg")).toHaveText("Nothing typed: the line goes.");
  await page.getByTestId("tx-done").click();
  const r = await save(page);
  expect(r.text).toContain("Invoice 2027-118");
  expect(r.text).not.toContain("Delivery");
});

test("changed words and added items go into one copy", async ({ page }) => {
  await open(page, doc("lo"));
  await line(page, "Change: Delivery").click();
  await field(page).fill("Delivery by van");
  await page.getByTestId("tx-done").click();
  await page.getByTestId("ed-kind-text").check();
  await page.getByTestId("ed-text").fill("Checked by Noor");
  await page.getByTestId("ed-place").click();
  await expect(page.getByTestId("ed-row")).toHaveCount(2);
  const r = await save(page);
  expect(r.text).toContain("Delivery by van");
  expect(r.text).toContain("Checked by Noor");
});

test("a scan has no words to change: adding text is offered instead", async ({ page }) => {
  await loadApp(page, "/#/edit");
  await page.getByTestId("file-input").setInputFiles(resolve("tests/corpus/generated/scan-1p.pdf"));
  await expect(page.getByTestId("ed-kind-text")).toBeChecked({ timeout: 20_000 });
  await page.getByTestId("ed-kind-change").check();
  await expect(page.getByTestId("ed-change-help")).toContainText("cover words with White-out");
});

for (const width of [320, 390, 1280]) test(`the editor fits at ${width} px, in both looks, and has no accessibility faults`, async ({ page, isMobile }) => {
  test.skip(isMobile, "sizes are set here");
  await page.setViewportSize({ width, height: 720 });
  await open(page, doc("chrome"));
  await line(page, "Change: Please pay").click();
  await expect(page.getByTestId("tx-editor")).toBeInViewport({ ratio: 0.95 });
  const f = field(page);
  expect(await f.evaluate((e) => e.scrollHeight - e.clientHeight)).toBeLessThanOrEqual(1); // the whole line shows
  await expectNoOverflow(page);
  for (const t of ["dark", "light"] as const) { await setTheme(page, t); await checkA11y(page, `edit-text-${width}-${t}`); }
});
