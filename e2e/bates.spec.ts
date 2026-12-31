// Bates numbers (D45, docs/bates-plan.md): Page numbers and headers in "Bates numbers" mode counts on across several files.
import { resolve } from "node:path";
import { unzipSync } from "fflate";
import type { Page } from "@playwright/test";
import { test, expect, checkA11y, downloadAndCheck, loadApp, qpdfCheck } from "./fixtures";
import { readPdf } from "../tests/helpers/qpdf";

const corpus = (n: string) => resolve("tests/corpus/generated", `${n}.pdf`);
const add = (page: Page, ...names: string[]) => page.getByTestId("file-input").setInputFiles(names.map(corpus));
const readyRows = (page: Page, n: number) => expect(page.locator('[data-testid="file-row"][data-status="ready"]')).toHaveCount(n);
const texts = async (bytes: Uint8Array) => (await readPdf(bytes)).map((p) => /ABC\d+/.exec(p.text)?.[0] ?? "");

test.describe("Bates numbers", () => {
  test("three files: numbers carry on, files renamed, index lists the ranges", async ({ page }) => {
    await loadApp(page, "/#/page-numbers");
    await add(page, "plain-3p", "mixed-sizes", "rotated");
    await readyRows(page, 3);
    await page.getByTestId("kind-bates").check();
    await expect(page.getByTestId("pos-bottom-right")).toBeChecked(); // Bates sits bottom right unless you moved it
    await expect(page.getByTestId("text-input")).toBeHidden();
    await page.getByTestId("bates-prefix").fill("ABC");
    await expect(page.getByTestId("bates-sample")).toHaveText("3 files: ABC000001 to ABC000010");
    await page.getByTestId("bates-rename").check();
    await page.getByTestId("primary-action").filter({ hasText: /^Add Bates numbers \(3 files\)$/ }).waitFor(); // waitFor before axe: expect() then axe crashes Firefox (#43)
    await checkA11y(page, "bates options");
    await page.getByTestId("primary-action").click();
    await expect(page.getByTestId("result-row")).toHaveCount(4);
    await expect(page.locator(".out__name")).toHaveText(["ABC000001-ABC000003.pdf", "ABC000004-ABC000006.pdf", "ABC000007-ABC000010.pdf", "ABC-index.csv"]);
    await expect(page.getByTestId("result-summary")).toHaveText("Numbered ABC000001 to ABC000010 across 3 files.");
    const zip = await downloadAndCheck(page, () => page.getByTestId("download-zip").click());
    const files = unzipSync(new Uint8Array(zip.bytes));
    expect(await texts(files["ABC000001-ABC000003.pdf"])).toEqual(["ABC000001", "ABC000002", "ABC000003"]);
    expect(await texts(files["ABC000007-ABC000010.pdf"])).toEqual(["ABC000007", "ABC000008", "ABC000009", "ABC000010"]);
    const csv = new TextDecoder().decode(files["ABC-index.csv"]);
    expect(csv.split("\r\n").slice(1, 4)).toEqual([
      '"plain-3p.pdf","ABC000001-ABC000003.pdf","ABC000001","ABC000003","3"',
      '"mixed-sizes.pdf","ABC000004-ABC000006.pdf","ABC000004","ABC000006","3"',
      '"rotated.pdf","ABC000007-ABC000010.pdf","ABC000007","ABC000010","4"',
    ]);
  });

  test("one file, start and digits, skip the first page; no index for one file", async ({ page }) => {
    await loadApp(page, "/#/page-numbers");
    await add(page, "plain-3p");
    await readyRows(page, 1);
    await page.getByTestId("kind-bates").check();
    await expect(page.getByTestId("bates-index")).toBeHidden();
    await page.getByTestId("bates-prefix").fill("ABC");
    await page.getByTestId("bates-digits").fill("4");
    await page.getByTestId("start-input").fill("120");
    await page.getByTestId("pages-skip").check();
    await expect(page.getByTestId("bates-sample")).toHaveText("ABC0120 to ABC0121");
    await page.getByTestId("primary-action").click();
    await expect(page.getByTestId("result-row")).toHaveCount(1);
    const dl = await downloadAndCheck(page, () => page.getByTestId("result-download").click());
    expect(qpdfCheck(dl.path).ok).toBe(true);
    expect(dl.name).toBe("plain-3p.pdf");
    expect(await texts(dl.bytes)).toEqual(["", "ABC0120", "ABC0121"]);
  });

  test("a locked file holds the run: Bates numbers count every file", async ({ page }) => {
    await loadApp(page, "/#/page-numbers");
    await add(page, "plain-3p", "encrypted-user-owner");
    await readyRows(page, 1);
    await page.getByTestId("kind-bates").check();
    await page.getByTestId("bates-prefix").fill("ABC");
    await expect(page.getByTestId("primary-action")).toBeDisabled();
    await expect(page.getByText("Unlock or remove encrypted-user-owner.pdf first")).toBeVisible();
    await page.getByTestId("kind-page").check(); // plain page numbers still run on the ready file
    await expect(page.getByTestId("primary-action")).toBeEnabled();
  });

  test("prefix check: braces are refused", async ({ page }) => {
    await loadApp(page, "/#/page-numbers");
    await add(page, "plain-3p");
    await readyRows(page, 1);
    await page.getByTestId("kind-bates").check();
    await page.getByTestId("bates-prefix").fill("A{n}");
    await expect(page.getByTestId("bates-prefix-msg")).toContainText("Leave out { and }");
    await expect(page.getByTestId("primary-action")).toBeDisabled();
  });

  test("its own page opens the tool with Bates numbers already picked, and links to its help", async ({ page }) => {
    await page.goto("/tools/bates-numbers/");
    await expect(page.locator('main a[href="/help/#bates"], a[href="/help/#bates"]').first()).toBeVisible();
    await page.getByRole("link", { name: "Open Bates numbers" }).click();
    await expect(page).toHaveURL(/#\/page-numbers\?do=bates$/);
    await add(page, "plain-3p");
    await expect(page.getByTestId("kind-bates")).toBeChecked();
    await expect(page.getByTestId("bates-opts")).toBeVisible();
  });
});
