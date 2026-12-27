// Page lists that viewers shrug off (wrong page count, no page size, an empty visible area) and that used to stop some tools.
import { PDFDocument, PDFName, StandardFonts } from "@cantoo/pdf-lib";
import { describe, expect, it } from "vitest";
import { addPageNumbers, compress, inspect, nupPages, repair, watermark } from "../../src/ops";
import { engines, opts } from "../helpers/env";
import { qpdfCheck, readPdf } from "../helpers/qpdf";

type Doc = PDFDocument;
async function made(change: (d: Doc) => void) {
  const d = await PDFDocument.create();
  const f = await d.embedFont(StandardFonts.Helvetica);
  for (let i = 1; i <= 3; i++) d.addPage([612, 792]).drawText(`Page ${i} text`, { x: 100, y: 100, size: 20, font: f });
  await d.flush();
  change(d);
  return { name: "odd.pdf", bytes: await d.save({ useObjectStreams: false }) };
}
const root = (d: Doc) => d.catalog.Pages();
const count = async (b: Uint8Array) => (await PDFDocument.load(b, { updateMetadata: false })).catalog.Pages().get(PDFName.of("Count"))?.toString();
const box = (d: Doc, page: number, key: string, v: number[] | null) => {
  const n = d.getPage(page).node;
  if (v) n.set(PDFName.of(key), d.context.obj(v));
  else n.delete(PDFName.of(key));
};

describe("page lists with mistakes in them", () => {
  for (const wrong of [9, 1, -1]) {
    it(`a page count of ${wrong} for 3 pages is put right, also by Repair`, async () => {
      const f = await made((d) => root(d).set(PDFName.of("Count"), d.context.obj(wrong)));
      expect(await inspect(f, engines)).toMatchObject({ pageCount: 3, repaired: false, pagesFixed: true });
      const r = await repair(f, opts(), engines);
      expect(await count(r.bytes)).toBe("3");
      expect(r.actions.join(" ")).toContain("Corrected the page count");
      expect((await readPdf(r.bytes)).map((p) => p.text.trim())).toEqual(["Page 1 text", "Page 2 text", "Page 3 text"]);
    });
  }

  it("also when qpdf has another remark about the file", async () => {
    const f = await made((d) => root(d).set(PDFName.of("Count"), d.context.obj(9)));
    const text = new TextDecoder("latin1").decode(f.bytes);
    const bytes = Uint8Array.from(text.replace(/startxref\n(\d+)/, (_, n: string) => `startxref\n${+n - 1}`), (c) => c.charCodeAt(0)); // lands on the blank before "xref"
    expect(await inspect({ name: "odd.pdf", bytes }, engines)).toMatchObject({ pageCount: 3, pagesFixed: true });
  });

  it("a page without a size is US Letter, as viewers show it", async () => {
    const f = await made((d) => box(d, 1, "MediaBox", null));
    for (const r of [
      await nupPages(f, { layout: "2" }, opts(), engines),
      await watermark(f, { text: "DRAFT" }, opts(), engines),
      await addPageNumbers(f, {}, opts(), engines),
    ]) {
      qpdfCheck(r.bytes);
      expect((await readPdf(r.bytes)).map((p) => p.text).join(" ")).toMatch(/Page 1 text[\s\S]*Page 2 text[\s\S]*Page 3 text/);
    }
    const info = await inspect(f, engines);
    expect(info.pageSizes[1]).toEqual({ w: 612, h: 792, rotate: 0 });
  });

  it("an empty visible area, or one off the page, means the whole page", async () => {
    const f = await made((d) => { box(d, 0, "CropBox", [100, 100, 100, 100]); box(d, 1, "CropBox", [900, 900, 1000, 1000]); box(d, 2, "CropBox", [0, 0, 300, 400]); });
    const r = await nupPages(f, { layout: "2" }, opts(), engines);
    qpdfCheck(r.bytes);
    expect((await readPdf(r.bytes)).map((p) => p.text).join(" ")).toMatch(/Page 1 text[\s\S]*Page 2 text[\s\S]*Page 3 text/);
    const w = await PDFDocument.load((await watermark(f, { text: "DRAFT" }, opts(), engines)).bytes);
    expect(w.getPages().map((p) => { const c = p.getCropBox(); return [c.x, c.y, c.width, c.height]; })).toEqual([[0, 0, 612, 792], [0, 0, 612, 792], [0, 0, 300, 400]]);
  });

  it("works on a locked file, with its password", async () => {
    const f = await made((d) => root(d).set(PDFName.of("Count"), d.context.obj(9)));
    const q = await engines.qpdf(["--encrypt", "open me", "own", "256", "--", "/in.pdf", "/out.pdf"], { "/in.pdf": f.bytes }, ["/out.pdf"]);
    const locked = { name: "odd.pdf", bytes: q.files["/out.pdf"], password: "open me" };
    expect(await inspect(locked, engines)).toMatchObject({ pageCount: 3, encrypted: true, pagesFixed: true });
    const r = await compress(locked, { level: "light" }, opts(), engines);
    expect((await readPdf(r.bytes)).length).toBe(3);
  });

  it("a header without a readable version is no reason to refuse the file", async () => {
    const f = await made(() => {});
    const at = new TextDecoder("latin1").decode(f.bytes).indexOf("%PDF-") + 5;
    f.bytes.set([0x31, 0x2e, 0x20], at); // "%PDF-1. "
    expect(await inspect(f, engines)).toMatchObject({ pageCount: 3, repaired: false });
    const r = await watermark(f, { text: "DRAFT" }, opts(), engines);
    qpdfCheck(r.bytes);
    expect((await readPdf(r.bytes)).length).toBe(3);
  });

  it("a sound file is left exactly as it is", async () => {
    const f = await made(() => {});
    expect((await inspect(f, engines)).pagesFixed).toBeUndefined();
  });
});
