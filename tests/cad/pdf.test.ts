import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { readDxf } from "../../src/cad/dxf/parse";
import type { Drawing, Prim, TextPrim } from "../../src/cad/dxf/types";
import { CAP, widthOf, winAnsi } from "../../src/cad/pdf/helv";
import { defaultLayers, dim, drawingToPdf, fillOf, inkOf, layout, PRODUCER, scaleLabel, textOps, type PdfOptions } from "../../src/cad/pdf/write";
import { PRODUCER as OPS_PRODUCER } from "../../src/ops/assemble";
import { findText, qpdfCheck, readPdf } from "../helpers/qpdf";

const plan = readDxf(readFileSync("tests/fixtures/cad/sample-plan.dxf"));
const r12 = readDxf(readFileSync("tests/fixtures/cad/sample-r12.dxf"));
const opts = (o: Partial<PdfOptions> = {}): PdfOptions => ({ sheet: "a3", orient: "auto", scale: 0, mono: false, title: "sample-plan.dxf", producer: false, ...o });
const MM = 72 / 25.4;

/** A drawing made of the given primitives, in millimetres, every layer on. */
function drawing(prims: Prim[], mm = 1): Drawing {
  const names = [...new Set(prims.map((p) => p.layer))];
  return { prims, layers: names.map((name) => ({ name, color: 0, off: false, noPlot: false, count: 1 })), unit: { mm, name: "millimetres", assumed: false }, bounds: null, warnings: [], counts: {} };
}
const line = (x0: number, y0: number, x1: number, y1: number, layer = "0"): Prim => ({ k: "path", pts: [x0, y0, x1, y1], closed: false, layer, color: 0, lw: 0.25 });
const text = (t: Partial<TextPrim>): TextPrim => ({ k: "text", x: 0, y: 0, h: 10, rot: 0, s: "ABC", ha: 0, va: 0, wf: 1, wrap: 0, layer: "0", color: 0, lw: 0.25, ...t });

describe("layout", () => {
  it("fits the sample plan on A3, landscape when the drawing is wider", () => {
    const L = layout(plan, opts());
    if (!L.ok) throw new Error(L.message);
    expect(L.fitted).toBe(true);
    expect(L.pageW).toBe(420);
    expect(L.landscape).toBe(true);
    // Fitted: the extent fills the usable width or height exactly.
    const w = (L.bounds.maxX - L.bounds.minX) / L.n, h = (L.bounds.maxY - L.bounds.minY) / L.n;
    expect(Math.max(w / 400, h / (297 - 20 - 6))).toBeCloseTo(1, 6);
  });

  it("uses only the layers that print by default", () => {
    expect(defaultLayers(plan)).not.toContain("A-GRID"); // no-plot
    expect(defaultLayers(plan)).not.toContain("A-OLD"); // frozen
    expect(defaultLayers(plan)).toContain("A-WALL");
  });

  it("places a drawing at a fixed scale, centred", () => {
    const d = drawing([line(0, 0, 1000, 0), line(0, 0, 0, 500)]);
    const L = layout(d, opts({ scale: 10, sheet: "a4", title: "" }));
    if (!L.ok) throw new Error(L.message);
    expect(L.n).toBe(10);
    expect(L.k).toBeCloseTo(MM / 10);
    expect(L.landscape).toBe(true);
    // 100 x 50 mm on 297 x 210, centred inside the 10 mm margins.
    expect(L.ox / MM).toBeCloseTo(10 + (277 - 100) / 2);
    expect(L.oy / MM).toBeCloseTo(10 + (190 - 50) / 2);
  });

  it("says plainly when a scale is too big for the sheet, and what would fit", () => {
    const L = layout(plan, opts({ scale: 20, sheet: "a4" }));
    expect(L.ok).toBe(false);
    if (L.ok) return;
    expect(L.message).toMatch(/^At 1:20 the drawing is 493 mm by 389 mm, bigger than A4 landscape leaves room for\./);
    expect(L.message).toContain("Try 1:50, or a bigger sheet such as A2");
  });

  it("keeps the page for portrait or landscape when asked", () => {
    const L = layout(plan, opts({ orient: "portrait" }));
    expect(L.ok && L.pageW).toBe(297);
  });

  it("refuses when every layer is off, or there is nothing to draw", () => {
    const off = layout(plan, opts({ layers: [] }));
    expect(!off.ok && off.message).toMatch(/Turn at least one on/);
    const none = layout(drawing([]), opts());
    expect(!none.ok && none.message).toMatch(/nothing MossPDF can draw/);
  });

  it("gives a lone point a sheet too", () => {
    const L = layout(drawing([line(5, 5, 5, 5)]), opts());
    expect(L.ok).toBe(true);
  });

  it("labels scales and sizes for people", () => {
    expect(scaleLabel(100, false)).toBe("1:100");
    expect(scaleLabel(137.2649, true)).toBe("about 1:137");
    expect(scaleLabel(0.25, true)).toBe("about 4:1");
    expect(dim(420.4)).toBe("420 mm");
    expect(dim(1210)).toBe("1.21 m");
  });
});

describe("colours", () => {
  it("prints CAD white and pale yellow as black on paper", () => {
    expect(inkOf(0xffffff, false)).toEqual([0, 0, 0]);
    expect(inkOf(0xffff00, false)).toEqual([0, 0, 0]);
    expect(inkOf(0xff0000, false)).toEqual([255, 0, 0]);
    expect(inkOf(0xff0000, true)).toEqual([0, 0, 0]);
  });
  it("shades patterned hatches lightly and keeps solid fills solid", () => {
    expect(fillOf(0xff0000, false, true)).toEqual([255, 191, 191]);
    expect(fillOf(0xff0000, false, false)).toEqual([255, 0, 0]);
    expect(fillOf(0xff0000, true, true)).toEqual([217, 217, 217]);
    expect(fillOf(0x0000ff, true, false)).toEqual([0, 0, 0]);
  });
});

describe("text", () => {
  it("encodes WinAnsi and knows Helvetica's widths", () => {
    expect(winAnsi("A")).toBe(65);
    expect(winAnsi("é")).toBe(0xe9);
    expect(winAnsi("€")).toBe(0x80);
    expect(winAnsi("Ω")).toBe(-1);
    expect(widthOf([65, 66])).toBe(667 + 667);
  });

  it("sizes text by cap height and aligns it on its insertion point", () => {
    const bad = new Set<string>();
    const left = textOps(text({ ha: 0 }), 1, 100, 100, bad);
    const size = (10 * 1000) / CAP;
    expect(left).toContain(`/F1 ${Math.round(size * 100) / 100} Tf 1 0 0 1 100 100 Tm (ABC) Tj`);
    const w = (widthOf([65, 66, 67]) / 1000) * size;
    const right = textOps(text({ ha: 2 }), 1, 100, 100, bad);
    expect(right).toContain(`1 0 0 1 ${Math.round((100 - w) * 100) / 100} 100 Tm`);
    const top = textOps(text({ va: 3 }), 1, 100, 100, bad);
    expect(top).toContain("1 0 0 1 100 90 Tm"); // the first line hangs a cap height below a top attachment
  });

  it("rotates and stretches with the text", () => {
    const ops = textOps(text({ rot: Math.PI / 2, wf: 0.8 }), 1, 0, 0, new Set());
    expect(ops).toContain("0 0.8 -1 0 0 0 Tm");
  });

  it("wraps MTEXT to its box width and keeps line breaks", () => {
    const ops = textOps(text({ s: "ONE TWO THREE FOUR\nFIVE", wrap: 20, va: 3 }), 1, 0, 0, new Set());
    expect(ops.match(/Tj/g)!.length).toBeGreaterThanOrEqual(3);
    expect(ops).toContain("(FIVE)");
  });

  it("shows characters Helvetica can't as ? and reports them", () => {
    const bad = new Set<string>();
    const ops = textOps(text({ s: "Ω(1)\\" }), 1, 0, 0, bad);
    expect(ops).toContain("(?\\(1\\)\\\\)");
    expect([...bad]).toEqual(["Ω"]);
  });

  it("writes accented letters as octal escapes, so the content stays ASCII", () => {
    expect(textOps(text({ s: "Café" }), 1, 0, 0, new Set())).toContain("(Caf\\351)");
  });

  it("skips text too small to see", () => {
    expect(textOps(text({ h: 0.01 }), 1, 0, 0, new Set())).toBe("");
  });
});

describe("PDF", () => {
  it("writes the sample plan as a valid one-page PDF with its words", async () => {
    const r = await drawingToPdf(plan, opts({ producer: true }));
    qpdfCheck(r.bytes);
    const [page] = await readPdf(r.bytes);
    expect(page.w).toBeCloseTo(420 * MM, 1);
    expect(page.h).toBeCloseTo(297 * MM, 1);
    for (const w of ["LIVING", "BED", "ROOM 1", "Ø600 TABLE", "9000", "sample-plan.dxf"]) expect(page.text).toContain(w);
    expect(page.text).toMatch(/about 1:\d+ on A3/);
    expect(r.warnings).toEqual([]);
    const raw = Buffer.from(r.bytes).toString("latin1");
    expect(raw).toContain("/Filter /FlateDecode");
    expect(raw).toContain(`/Producer (${PRODUCER.replace("'", "'")})`);
    expect(raw).toContain("/Title (sample-plan.dxf)");
  });

  it("leaves out the producer when the credit setting is off, and the title line when there is no title", async () => {
    const r = await drawingToPdf(plan, opts({ title: "" }));
    const raw = Buffer.from(r.bytes).toString("latin1");
    expect(raw).not.toContain("/Producer");
    expect((await readPdf(r.bytes))[0].text).not.toMatch(/on A3/);
  });

  it("puts a 1 m line 10 mm long at 1:100", async () => {
    const r = await drawingToPdf(drawing([line(0, 0, 1000, 0), text({ x: 0, y: 0, h: 200, s: "START" }), text({ x: 1000, y: 0, h: 200, s: "END", ha: 2 })]), opts({ scale: 100, sheet: "a4", title: "" }));
    const a = await findText(r.bytes, 0, "START"), b = await findText(r.bytes, 0, "END");
    const endW = (widthOf([69, 78, 68]) / 1000) * (((200 / 100) * MM * 1000) / CAP);
    expect((b!.x + endW - a!.x) / MM).toBeCloseTo(10, 1);
  });

  it("draws only the chosen layers", async () => {
    const d = drawing([text({ s: "KEEP", layer: "A" }), text({ s: "HIDE", layer: "B", x: 50 })]);
    const [page] = await readPdf((await drawingToPdf(d, opts({ layers: ["A"] }))).bytes);
    expect(page.text).toContain("KEEP");
    expect(page.text).not.toContain("HIDE");
  });

  it("reads back the R12 sample's accented text", async () => {
    const r = await drawingToPdf(r12, opts());
    qpdfCheck(r.bytes);
    expect((await readPdf(r.bytes))[0].text).toContain("Café");
  });

  it("names characters it had to replace", async () => {
    const r = await drawingToPdf(drawing([text({ s: "Ω 中" })]), opts({ title: "" }));
    expect(r.warnings[0]).toMatch(/printed as "\?": Ω 中\./);
  });

  it("refuses with the layout's sentence when the scale is too big", async () => {
    await expect(drawingToPdf(plan, opts({ scale: 1, sheet: "a4" }))).rejects.toThrow(/^At 1:1 the drawing is/);
  });

  it("stops when cancelled", async () => {
    const many = drawing(Array.from({ length: 30000 }, (_, i) => line(i, 0, i, 10)));
    const ac = new AbortController();
    ac.abort();
    await expect(drawingToPdf(many, opts(), { signal: ac.signal })).rejects.toThrow("Cancelled.");
  });

  it("reports progress on big drawings", async () => {
    const many = drawing(Array.from({ length: 30000 }, (_, i) => line(i, 0, i, 10)));
    const seen: number[] = [];
    const r = await drawingToPdf(many, opts(), { progress: (d, t) => seen.push(d / t) });
    qpdfCheck(r.bytes);
    expect(seen.length).toBeGreaterThan(2);
    expect(seen.every((x) => x > 0 && x <= 1)).toBe(true);
  });

  it("credits MossPDF the same way the PDF tools do", () => {
    expect(PRODUCER).toBe(OPS_PRODUCER);
  });
});
