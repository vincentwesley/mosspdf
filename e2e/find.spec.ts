// Search many PDFs (D56): a whole folder, folders inside it, a locked file, a scan, a broken one; results open in Read at the place.
import { cpSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import type { Page } from "@playwright/test";
import { PDFDocument, StandardFonts } from "@cantoo/pdf-lib";
import { test, expect, checkA11y, downloadAndCheck, loadApp } from "./fixtures";

let dir = "";
async function pdf(pages: string[][]): Promise<Uint8Array> {
  const d = await PDFDocument.create(), font = await d.embedFont(StandardFonts.Helvetica);
  for (const lines of pages) { const p = d.addPage([420, 595]); lines.forEach((t, i) => p.drawText(t, { x: 40, y: 540 - i * 18, size: 11, font })); }
  return d.save();
}
// eslint-disable-next-line no-empty-pattern
test.beforeAll(async ({}, info) => {
  dir = join(info.project.outputDir, `find-${info.workerIndex}`, "Office papers");
  rmSync(dir, { recursive: true, force: true });
  const put = (path: string, b: Uint8Array | string) => { mkdirSync(join(dir, path, ".."), { recursive: true }); writeFileSync(join(dir, path), b); };
  put("lease.pdf", await pdf([["Tenancy agreement", "The deposit is two months of rent."], ["Second page"], ["House rules", "The deposit is returned within", "fourteen days of the end."]]));
  put("2025/invoice 2.pdf", await pdf([["Invoice 2", "Harbour Studio", "Deposit received: $1,200"]]));
  put("2025/invoice 10.pdf", await pdf([["Invoice 10", "Harbour Studio", "Balance due"]]));
  put("2025/busy.pdf", await pdf([Array.from({ length: 12 }, (_, i) => `Line ${i + 1}: a deposit of ${i + 1} dollars`)]));
  put("scan.pdf", await pdf([[]]));
  put("broken.pdf", "%PDF-1.7 and then nothing");
  put("notes.txt", "deposit");
  cpSync(resolve("tests/corpus/generated", "encrypted-user-owner.pdf"), join(dir, "locked.pdf"));
});
// eslint-disable-next-line no-empty-pattern
test.afterAll(({}, info) => { rmSync(join(info.project.outputDir, `find-${info.workerIndex}`), { recursive: true, force: true }); });

const choose = async (page: Page) => {
  await loadApp(page, "/#/find");
  await page.getByTestId("fd-folder-input").setInputFiles(dir);
  await expect(page.getByTestId("fd-count")).toHaveText(/^7 PDFs read, \d+ pages\.$/);
};

test("D56 a folder is searched, and a place opens in Read with the words already found", async ({ page }) => {
  await choose(page);
  await page.getByTestId("fd-q").fill("deposit");
  await expect(page.getByTestId("fd-said")).toHaveText("15 places in 3 files.");
  await expect(page.getByTestId("fd-file").locator("h3")).toHaveText(["Office papers/2025/busy.pdf 12 places", "Office papers/2025/invoice 2.pdf 1 place", "Office papers/lease.pdf 2 places"]);
  await expect(page.getByTestId("fd-file").first().getByTestId("fd-hit")).toHaveCount(3);
  await page.getByTestId("fd-all").click();
  await expect(page.getByTestId("fd-file").first().getByTestId("fd-hit")).toHaveCount(12);
  await expect(page.getByTestId("fd-file").first().getByTestId("fd-hit").nth(3)).toBeFocused();

  // what couldn't be searched is said, with what to do about it
  await page.getByTestId("fd-problems").locator("summary").click();
  await expect(page.getByTestId("fd-problems")).toContainText("3 files not searched, or only in part");
  await expect(page.getByTestId("fd-problems")).toContainText("Needs a password");
  await expect(page.getByTestId("fd-problems")).toContainText("broken.pdf: damaged or not a PDF");
  await expect(page.getByTestId("fd-problems")).toContainText("scan.pdf: 1 page of 1");

  // the second place in the lease, on page 3
  await page.getByTestId("fd-file").last().getByTestId("fd-hit").nth(1).click();
  await expect(page).toHaveURL(/#\/read$/);
  await expect(page.getByTestId("rdr-count")).toHaveText("Match 2 of 2, page 3.");
  await expect(page.locator("main")).not.toContainText("carried over");

  // back: nothing is read again
  await page.goBack();
  await expect(page.getByTestId("fd-said")).toHaveText("15 places in 3 files.");
  await expect(page.getByTestId("fd-q")).toHaveValue("deposit");

  // another file takes the first one's place, on its page of a longer list
  await page.getByTestId("fd-file").first().getByTestId("fd-hit").nth(1).click();
  await expect(page.getByTestId("rdr-count")).toHaveText("Match 2 of 12, page 1.");
  await expect(page.locator(".rdr-main canvas, .rdr-main .pv__page")).not.toHaveCount(0);
});

test("D56 a phrase over a line end, whole words, the list as a table, and Clear all", async ({ page }) => {
  await choose(page);
  await page.getByTestId("fd-q").fill("within fourteen");
  await expect(page.getByTestId("fd-said")).toHaveText("1 place in 1 file.");
  await expect(page.getByTestId("fd-hit")).toHaveText("Page 3House rules The deposit is returned within fourteen days of the end.");
  await page.getByTestId("fd-q").fill("invoice 1");
  await expect(page.getByTestId("fd-said")).toHaveText("1 place in 1 file.");
  await page.getByTestId("fd-whole").check();
  await expect(page.getByTestId("fd-said")).toHaveText("Not found.");
  await expect(page.getByTestId("primary-action")).toBeDisabled();
  await page.getByTestId("fd-q").fill("harbour");
  await expect(page.getByTestId("fd-said")).toHaveText("2 places in 2 files.");
  await page.getByTestId("primary-action").click();
  const { bytes, name } = await downloadAndCheck(page, () => page.getByTestId("result-download").click());
  expect(name).toBe("search-results.csv");
  expect(bytes.toString("utf8")).toBe("\uFEFFFile,Page,Text\r\nOffice papers/2025/invoice 2.pdf,1,\"Invoice 2 Harbour Studio Deposit received: $1,200\"\r\nOffice papers/2025/invoice 10.pdf,1,Invoice 10 Harbour Studio Balance due\r\n");
  await page.getByTestId("clear-all").click();
  await expect(page.getByTestId("fd-list").locator("li")).toHaveCount(0);
  await expect(page.getByTestId("fd-folder")).toHaveText("Choose a folder");
  await expect(page.getByTestId("fd-q")).toBeHidden();
});

test("D56 passes axe with results, in both themes", async ({ page }) => {
  await choose(page);
  await page.getByTestId("fd-q").fill("deposit");
  await expect(page.getByTestId("fd-hit").first()).toBeVisible();
  await page.getByTestId("fd-problems").locator("summary").click();
  await checkA11y(page, "search many, dark");
  await page.evaluate(() => { document.documentElement.dataset.theme = "light"; });
  await checkA11y(page, "search many, light");
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
});
