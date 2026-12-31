// PDF to Word: a generated PDF with a heading and two paragraphs comes back as a .docx.
import { PDFDocument, StandardFonts, degrees } from "@cantoo/pdf-lib";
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

test("pdf to word: a landscape page stored turned gives whole lines, and its picture upright in its place (Inbox 610)", async ({ page }) => {
  // left half red, right half blue, twice as wide as high
  const px = new Uint8Array(100 * 50 * 3);
  for (let i = 0; i < 5000; i++) px[i * 3 + (i % 100 < 50 ? 0 : 2)] = 220;
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const im = await pdf.embedPng(Buffer.from(encodePng(100, 50, 3, px)));
  const p = pdf.addPage([595, 842]);
  p.setRotation(degrees(90));
  const at = (x: number, y: number) => ({ x: 595 - y, y: x, rotate: degrees(90) }); // a place on the page as it is shown
  p.drawText("Stock list", { ...at(60, 540), size: 12, font });
  p.drawText("for March", { ...at(400, 540), size: 12, font });
  p.drawImage(im, { ...at(60, 300), width: 200, height: 100 });
  p.drawText("Counted by hand", { ...at(60, 200), size: 12, font });
  // the picture again, inside a drawing that is placed at half size
  const inner = await PDFDocument.create();
  inner.addPage([400, 400]).drawImage(await inner.embedPng(Buffer.from(encodePng(100, 50, 3, px))), { x: 0, y: 100, width: 200, height: 100 });
  const q = pdf.addPage([595, 842]);
  q.drawText("Above", { x: 60, y: 700, size: 12, font });
  q.drawPage((await pdf.embedPdf(await inner.save()))[0], { x: 60, y: 400, xScale: 0.5, yScale: 0.5 });
  q.drawText("Below", { x: 60, y: 350, size: 12, font });
  await loadApp(page, "/#/convert?to=docx");
  await page.getByTestId("file-input").setInputFiles({ name: "turned.pdf", mimeType: "application/pdf", buffer: Buffer.from(await pdf.save()) });
  await expect(page.locator(READY)).toHaveCount(1);
  await page.getByTestId("primary-action").click();
  const z = unzipSync(new Uint8Array((await downloadAndCheck(page, () => page.getByTestId("result-download").click())).bytes));
  const xml = strFromU8(z["word/document.xml"]);
  const seen = [...xml.matchAll(/<w:p>(.*?)<\/w:p>/g)].map((m) => (m[1].includes("<w:drawing>") ? "picture" : [...m[1].matchAll(/<w:t[^>]*>([^<]*)/g)].map((t) => t[1]).join("").replace(/\s+/g, " ")));
  expect(seen).toEqual(["Stock list for March", "picture", "Counted by hand", "Above", "picture", "Below"]);
  const sizes = [...xml.matchAll(/<wp:extent cx="(\d+)" cy="(\d+)"/g)].map((m) => [+m[1], +m[2]]);
  expect(sizes[0][0] / sizes[0][1]).toBeCloseTo(2, 1);
  expect(sizes[1][0]).toBeCloseTo(100 / 595 * 7560310, -3);
  const colours = await page.evaluate(async (b64) => {
    const bmp = await createImageBitmap(new Blob([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))]));
    const c = document.createElement("canvas"); c.width = bmp.width; c.height = bmp.height;
    const g = c.getContext("2d")!; g.drawImage(bmp, 0, 0);
    return { w: bmp.width, h: bmp.height, left: [...g.getImageData(10, 25, 1, 1).data], right: [...g.getImageData(90, 25, 1, 1).data] };
  }, Buffer.from(z["word/media/image1.png"]).toString("base64"));
  expect(colours).toEqual({ w: 100, h: 50, left: [220, 0, 0, 255], right: [0, 0, 220, 255] });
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
