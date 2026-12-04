// PDF to PowerPoint and PDF to Markdown on a generated 2-page PDF.
import { PDFDocument, StandardFonts } from "@cantoo/pdf-lib";
import { unzipSync, strFromU8 } from "fflate";
import { test, expect, downloadAndCheck, loadApp } from "./fixtures";
/** A ready single file shows as the bench bar (single-PDF tools) or a file row (batch tools). */
const READY = '[data-testid="bench"], [data-testid="file-row"][data-status="ready"]';

async function pdf() {
  const d = await PDFDocument.create();
  const font = await d.embedFont(StandardFonts.Helvetica);
  const p1 = d.addPage([595, 842]);
  p1.drawText("Big Heading", { x: 72, y: 760, size: 28, font });
  p1.drawText("A plain paragraph", { x: 72, y: 700, size: 12, font });
  d.addPage([595, 842]).drawText("Page two", { x: 72, y: 760, size: 12, font });
  return Buffer.from(await d.save());
}
async function open(page: import("@playwright/test").Page, id: string) {
  await loadApp(page, `/#/${id}`);
  await page.getByTestId("file-input").setInputFiles({ name: "doc.pdf", mimeType: "application/pdf", buffer: await pdf() });
  await expect(page.locator(READY)).toHaveCount(1);
  await page.getByTestId("primary-action").click();
}

test("pdf to ppt: one slide and one picture per page", async ({ page }) => {
  await open(page, "convert?to=pptx");
  const dl = await downloadAndCheck(page, () => page.getByTestId("result-download").click());
  expect(dl.name).toBe("doc.pptx");
  const z = unzipSync(new Uint8Array(dl.bytes));
  expect(Object.keys(z).filter((k) => /^ppt\/slides\/slide\d+\.xml$/.test(k))).toHaveLength(2);
  expect(Object.keys(z).filter((k) => k.startsWith("ppt/media/"))).toHaveLength(2);
  expect([...z["ppt/media/image1.jpeg"].subarray(0, 2)]).toEqual([0xff, 0xd8]);
});

test("pdf to markdown: heading and paragraph", async ({ page }) => {
  await open(page, "convert?to=md");
  const dl = await downloadAndCheck(page, () => page.getByTestId("result-download").click());
  expect(dl.name).toBe("doc.md");
  const md = strFromU8(new Uint8Array(dl.bytes));
  expect(md).toContain("# Big Heading");
  expect(md).toContain("A plain paragraph");
  expect(md).toContain("Page two");
});

// Password: add, then remove, round trip checked with qpdf.
import { spawnSync } from "node:child_process";
import { resolve } from "node:path";
import { qpdfBin } from "../scripts/qpdf-bin.mjs";
import { qpdfCheck } from "./fixtures";
import { readPdf, marker } from "../tests/helpers/qpdf";

test("password: add a password, qpdf needs it, then remove it again", async ({ page }) => {
  await loadApp(page, "/#/password?do=add");
  await expect(page.getByTestId("pw-do-add")).toBeChecked();
  await page.getByTestId("file-input").setInputFiles(resolve("tests/corpus/generated/plain-3p.pdf"));
  await expect(page.locator(READY)).toHaveCount(1);
  await page.getByTestId("pw-input").fill("abcdefgh");
  await page.getByTestId("pw-confirm").fill("abcdefgh");
  await page.getByTestId("primary-action").click();
  const locked = await downloadAndCheck(page, () => page.getByTestId("result-download").click());
  const q = (args: string[]) => spawnSync(qpdfBin(), args, { encoding: "utf8" });
  expect(q(["--check", "--password=abcdefgh", locked.path]).status).toBe(0);
  expect(q(["--check", locked.path]).status).not.toBe(0); // no password, no way in

  await page.goto("about:blank");
  await loadApp(page, "/#/password?do=remove");
  await expect(page.getByTestId("pw-do-remove")).toBeChecked();
  await page.getByTestId("file-input").setInputFiles(locked.path);
  const row = page.getByTestId("file-row").first();
  await expect(row).toHaveAttribute("data-status", "locked");
  await row.getByTestId("file-password").fill("abcdefgh");
  await row.getByTestId("file-unlock").click();
  await expect(page.locator(READY)).toHaveCount(1);
  await expect(page.getByTestId("pw-input")).toHaveValue("abcdefgh"); // the unlock password is carried into the tool
  await expect(page.getByTestId("primary-action")).toBeEnabled();
  await page.getByTestId("primary-action").click();
  const open = await downloadAndCheck(page, () => page.getByTestId("result-download").click());
  expect(qpdfCheck(open.path).ok).toBe(true); // opens without a password now
  expect((await readPdf(open.bytes)).map((p) => marker(p as never))).toEqual(["p1", "p2", "p3"]);
});
