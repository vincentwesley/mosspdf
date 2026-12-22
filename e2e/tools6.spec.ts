// PDF to Word: a generated PDF with a heading and two paragraphs comes back as a .docx.
import { PDFDocument, StandardFonts } from "@cantoo/pdf-lib";
import { strFromU8, unzipSync } from "fflate";
import { encodePng } from "../src/ops/extractimages";
import { test, expect, downloadAndCheck, loadApp } from "./fixtures";
/** A ready single file shows as the bench bar (single-PDF tools) or a file row (batch tools). */
const READY = '[data-testid="bench"], [data-testid="file-row"][data-status="ready"]';

test("pdf to word: heading, paragraphs and escaped characters", async ({ page }) => {
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const p = pdf.addPage([595, 842]);
  p.drawText("Big Heading", { x: 72, y: 760, size: 28, font });
  p.drawText("First paragraph line one", { x: 72, y: 700, size: 12, font });
  p.drawText("continues here <&> done", { x: 72, y: 686, size: 12, font });
  p.drawText("Second paragraph", { x: 72, y: 640, size: 12, font });
  const bytes = Buffer.from(await pdf.save());
  await loadApp(page, "/#/convert?to=docx");
  await page.getByTestId("file-input").setInputFiles({ name: "doc.pdf", mimeType: "application/pdf", buffer: bytes });
  await expect(page.locator(READY)).toHaveCount(1);
  await page.getByTestId("primary-action").click();
  const dl = await downloadAndCheck(page, () => page.getByTestId("result-download").click());
  expect(dl.name).toBe("doc.docx");
  const xml = strFromU8(unzipSync(new Uint8Array(dl.bytes))["word/document.xml"]);
  expect(xml).toContain('<w:pStyle w:val="Heading1"/>');
  expect(xml).toContain("Big Heading");
  expect(xml).toContain("First paragraph line one continues here &lt;&amp;&gt; done");
  expect(xml).toContain("Second paragraph");
  expect((xml.match(/<w:p>/g) ?? []).length).toBe(3);
});

test("pdf to word: bold heading and a picture", async ({ page }) => {
  const png = Buffer.from(encodePng(64, 64, 3, new Uint8Array(64 * 64 * 3).map((_, i) => (i % 3 === 0 ? 200 : 40))));
  const pdf = await PDFDocument.create();
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const p = pdf.addPage([595, 842]);
  p.drawText("Bold Title", { x: 72, y: 780, size: 20, font: bold });
  p.drawText("Body text here", { x: 72, y: 500, size: 12, font });
  p.drawImage(await pdf.embedPng(png), { x: 72, y: 600, width: 128, height: 128 });
  await loadApp(page, "/#/convert?to=docx");
  await page.getByTestId("file-input").setInputFiles({ name: "pic.pdf", mimeType: "application/pdf", buffer: Buffer.from(await pdf.save()) });
  await expect(page.locator(READY)).toHaveCount(1);
  await page.getByTestId("primary-action").click();
  const z = unzipSync(new Uint8Array((await downloadAndCheck(page, () => page.getByTestId("result-download").click())).bytes));
  const xml = strFromU8(z["word/document.xml"]);
  expect(xml).toContain("<w:b/>");
  expect(Object.keys(z).some((k) => /^word\/media\/image1\.(png|jpg)$/.test(k))).toBe(true);
  expect(xml.indexOf("<w:drawing>")).toBeGreaterThan(xml.indexOf("Bold Title"));
  expect(xml.indexOf("<w:drawing>")).toBeLessThan(xml.indexOf("Body text here"));
});

// Convert: every format produces a valid file (zip signature for the Office formats, text for md and txt, a zip of PNGs for images).
const PLAIN = "tests/corpus/generated/plain-3p.pdf";
for (const [to, name, check] of [
  ["docx", "plain-3p.docx", (b: Buffer) => expect(Object.keys(unzipSync(new Uint8Array(b)))).toContain("word/document.xml")],
  ["xlsx", "plain-3p.xlsx", (b: Buffer) => expect(Object.keys(unzipSync(new Uint8Array(b)))).toContain("xl/workbook.xml")],
  ["pptx", "plain-3p.pptx", (b: Buffer) => expect(Object.keys(unzipSync(new Uint8Array(b)))).toContain("ppt/presentation.xml")],
  ["md", "plain-3p.md", (b: Buffer) => expect(b.toString("utf8")).toContain("PAGE-MARKER")],
  ["txt", "plain-3p.txt", (b: Buffer) => expect(b.toString("utf8")).toContain("PAGE-MARKER")],
] as const)
  test(`convert to ${to}: a valid ${to} file is saved`, async ({ page }) => {
    await loadApp(page, `/#/convert?to=${to}`);
    await expect(page.getByTestId(`cv-to-${to}`)).toBeChecked();
    await page.getByTestId("file-input").setInputFiles(PLAIN);
    await expect(page.locator(READY)).toHaveCount(1);
    await page.getByTestId("primary-action").click();
    const dl = await downloadAndCheck(page, () => page.getByTestId("result-download").click());
    expect(dl.name).toBe(name);
    if (["docx", "xlsx", "pptx"].includes(to)) expect([...dl.bytes.subarray(0, 2)]).toEqual([0x50, 0x4b]); // "PK"
    check(dl.bytes);
  });

test("convert to images: one PNG per page in a zip, and the old pdf-to-images link opens the same preset", async ({ page }) => {
  await loadApp(page, "/#/pdf-to-images");
  await expect(page).toHaveURL(/#\/convert\?to=images/);
  await expect(page.getByTestId("cv-to-images")).toBeChecked();
  await page.getByTestId("file-input").setInputFiles(PLAIN);
  await expect(page.locator(READY)).toHaveCount(1);
  await page.getByTestId("format-png").check();
  await page.getByTestId("primary-action").click();
  const dl = await downloadAndCheck(page, () => page.getByTestId("download-zip").click());
  const files = unzipSync(new Uint8Array(dl.bytes));
  expect(Object.keys(files)).toHaveLength(3);
  for (const k of Object.keys(files)) expect([...files[k].subarray(1, 4)]).toEqual([0x50, 0x4e, 0x47]);
});
