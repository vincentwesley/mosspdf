import * as pdfjs from "pdfjs-dist/legacy/build/pdf.mjs";
import { describe, expect, it } from "vitest";
import { annotate, type AnnotItem } from "../../src/ops";
import { pdfDate } from "../../src/ops/annotate";
import { corpus, engines, opts } from "../helpers/env";
import { qpdfCheck, readPdf } from "../helpers/qpdf";

const run = (name: string, items: AnnotItem[]) => annotate(corpus(name), { items, date: "D:20261223040000Z" }, opts(), engines);

/** Annotations of one page as pdf.js reads them, with their rect as fractions of the displayed page from its top left. */
async function annots(bytes: Uint8Array, i: number) {
  const task = pdfjs.getDocument({ data: new Uint8Array(bytes), verbosity: 0 });
  const doc = await task.promise;
  try {
    const p = await doc.getPage(i + 1);
    const vp = p.getViewport({ scale: 1 });
    return (await p.getAnnotations()).map((a) => {
      const [x0, y0] = vp.convertToViewportPoint(a.rect[0], a.rect[1]), [x1, y1] = vp.convertToViewportPoint(a.rect[2], a.rect[3]);
      return { subtype: a.subtype as string, contents: (a.contentsObj?.str ?? "") as string, quads: a.quadPoints as Float32Array | undefined, ink: a.inkLists as unknown[] | undefined,
        left: Math.min(x0, x1) / vp.width, top: Math.min(y0, y1) / vp.height, w: Math.abs(x1 - x0) / vp.width, h: Math.abs(y1 - y0) / vp.height };
    });
  } finally { await task.destroy(); }
}

describe("annotate", () => {
  it("saves every kind as a real annotation with an appearance, keeps the page text, names the file -notes", async () => {
    const r = await run("plain-3p", [
      { kind: "highlight", page: 0, rects: [{ x: 0.1, y: 0.2, w: 0.3, h: 0.03 }, { x: 0.1, y: 0.24, w: 0.2, h: 0.03 }], color: "#ffd84d", note: "Check this" },
      { kind: "underline", page: 0, rects: [{ x: 0.1, y: 0.4, w: 0.3, h: 0.03 }], color: "#2f80ed" },
      { kind: "strike", page: 1, rects: [{ x: 0.1, y: 0.4, w: 0.3, h: 0.03 }], color: "#e5484d" },
      { kind: "note", page: 1, x: 0.8, y: 0.1, color: "#ffd84d", note: "Žluťoučký Привет 你好" },
      { kind: "ink", page: 2, strokes: [[[0.1, 0.1], [0.2, 0.2], [0.3, 0.1]], [[0.5, 0.5]]], color: "#1f9d55", width: 2 },
    ]);
    qpdfCheck(r.bytes);
    expect(r.name).toBe("plain-3p-notes.pdf");
    const p0 = await annots(r.bytes, 0);
    expect(p0.map((a) => a.subtype)).toEqual(["Highlight", "Underline"]);
    expect(p0[0].contents).toBe("Check this");
    expect(p0[0].quads).toHaveLength(16);
    expect(p0[0].left).toBeCloseTo(0.1, 1); expect(p0[0].top).toBeCloseTo(0.2, 1);
    const p1 = await annots(r.bytes, 1);
    expect(p1.map((a) => a.subtype)).toEqual(["StrikeOut", "Text"]);
    expect(p1[1].contents).toBe("Žluťoučký Привет 你好");
    const p2 = await annots(r.bytes, 2);
    expect(p2[0].subtype).toBe("Ink");
    expect(p2[0].ink).toHaveLength(2);
    const raw = Buffer.from(r.bytes).toString("latin1");
    expect(raw.match(/\/AP\s*<<\s*\/N/g)).toHaveLength(5);
    expect(raw).toMatch(/\/BM\s*\/Multiply/);
    expect(raw).toContain("/M (D:20261223040000Z)");
    const pages = await readPdf(r.bytes);
    expect(pages[0].text).toContain("PAGE-MARKER p1");
  });
  it("rotated and cropped pages: the marks land at the displayed spot", async () => {
    for (const name of ["rotated", "rotated-crop"]) {
      const box = { x: 0.2, y: 0.3, w: 0.25, h: 0.04 };
      const r = await run(name, [0, 1, 2, 3].flatMap((page): AnnotItem[] => [
        { kind: "highlight", page, rects: [box], color: "#ffd84d" },
        { kind: "note", page, x: 0.6, y: 0.6, color: "#ffd84d", note: "n" },
      ]));
      qpdfCheck(r.bytes);
      for (let i = 0; i < 4; i++) {
        const [hl, note] = await annots(r.bytes, i);
        // the rect is padded by 1 pt on each side
        expect(Math.abs(hl.left - box.x), `${name} page ${i + 1} left`).toBeLessThan(0.01);
        expect(Math.abs(hl.top - box.y), `${name} page ${i + 1} top`).toBeLessThan(0.01);
        expect(Math.abs(hl.w - box.w), `${name} page ${i + 1} w`).toBeLessThan(0.02);
        expect(Math.abs(note.left - 0.6), `${name} page ${i + 1} note`).toBeLessThan(0.01);
        expect(Math.abs(note.top - 0.6), `${name} page ${i + 1} note`).toBeLessThan(0.01);
      }
    }
  });
  it("keeps annotations already in the file", async () => {
    const before = await annots(corpus("links-annots").bytes, 0);
    const r = await run("links-annots", [{ kind: "note", page: 0, x: 0.1, y: 0.1, color: "#ffd84d", note: "added" }]);
    qpdfCheck(r.bytes);
    const after = await annots(r.bytes, 0);
    expect(after).toHaveLength(before.length + 1);
    expect(after.at(-1)!.contents).toBe("added");
  });
  it("works on a password-protected file opened with its password", async () => {
    const r = await annotate(corpus("encrypted-aes256", { password: "test-pass" }), { items: [{ kind: "note", page: 0, x: 0.1, y: 0.1, color: "#ffd84d", note: "x" }] }, opts(), engines);
    qpdfCheck(r.bytes);
    expect((await annots(r.bytes, 0)).map((a) => a.subtype)).toContain("Text");
  });
  it("bad input gives plain errors", async () => {
    await expect(run("plain-3p", [])).rejects.toMatchObject({ code: "unsupported" });
    await expect(run("plain-3p", [{ kind: "note", page: 7, x: 0, y: 0, color: "#000000", note: "x" }])).rejects.toMatchObject({ message: expect.stringContaining("3 pages") });
    await expect(run("plain-3p", [{ kind: "note", page: 0, x: 0, y: 0, color: "#000000", note: "  " }])).rejects.toMatchObject({ message: expect.stringContaining("empty") });
    await expect(run("plain-3p", [{ kind: "highlight", page: 0, rects: [], color: "#000000" }])).rejects.toMatchObject({ code: "unsupported" });
    await expect(run("plain-3p", [{ kind: "highlight", page: 0, rects: [{ x: 0, y: 0, w: 5, h: 0.1 }], color: "#000000" }])).rejects.toMatchObject({ code: "unsupported" });
    await expect(run("plain-3p", [{ kind: "ink", page: 0, strokes: [[[0, 0]]], color: "#000000", width: 99 }])).rejects.toMatchObject({ code: "unsupported" });
    await expect(run("plain-3p", [{ kind: "ink", page: 0, strokes: [[[0, Number.NaN]]], color: "#000000", width: 2 }])).rejects.toMatchObject({ code: "unsupported" });
    await expect(run("plain-3p", [{ kind: "note", page: 0, x: 0, y: 0, color: "red", note: "x" }])).rejects.toMatchObject({ code: "unsupported" });
  });
  it("PDF dates", () => expect(pdfDate(new Date(Date.UTC(2026, 11, 23, 4, 5, 6)))).toBe("D:20261223040506Z"));
});

describe("annotate limits", () => {
  it("a long drawing saves (no spread of every point); too many points in total is refused; odd dates fall back to now", async () => {
    const long: [number, number][] = Array.from({ length: 4000 }, (_, i) => [0.1 + (i % 100) / 200, 0.1 + i / 8000]);
    const r = await annotate(corpus("plain-3p"), { items: [{ kind: "ink", page: 0, strokes: Array.from({ length: 40 }, () => long), color: "#000000", width: 1 }], date: "D:1) /JS (x" }, opts(), engines);
    qpdfCheck(r.bytes);
    expect(Buffer.from(r.bytes).toString("latin1")).not.toContain("/JS");
    const many = Array.from({ length: 60 }, (): AnnotItem => ({ kind: "ink", page: 0, strokes: [long], color: "#000000", width: 1 }));
    await expect(run("plain-3p", many)).rejects.toMatchObject({ message: expect.stringContaining("too many points") });
  });
});
