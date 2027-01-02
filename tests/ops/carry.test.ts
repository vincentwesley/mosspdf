// What a file holds outside its pages and must not lose when its pages go into a new one: where its links go, which layers are hidden, what a form shows.
import { PDFArray, PDFDict, PDFDocument, PDFName, PDFNumber, PDFRef, PDFStream, PDFString, StandardFonts, degrees } from "@cantoo/pdf-lib";
import { describe, expect, it } from "vitest";
import { assemble, flatten, merge, nupPages, split } from "../../src/ops";
import { engines, opts } from "../helpers/env";
import { qpdfCheck, readPdf } from "../helpers/qpdf";

const N = PDFName.of;
const load = (b: Uint8Array) => PDFDocument.load(b, { updateMetadata: false });

/** Three pages; page 1 links by name to 2 (name tree, in an action), 3 (old list) and 2 again (straight on the link), and once to a name that isn't there. */
async function contents() {
  const d = await PDFDocument.create();
  const pages = [1, 2, 3].map(() => d.addPage([300, 300]));
  const c = d.context;
  const link = (rest: object) => c.register(c.obj({ Type: "Annot", Subtype: "Link", Rect: [10, 10, 90, 30], Border: [0, 0, 0], ...rest }));
  pages[0].node.set(N("Annots"), c.obj([
    link({ A: { S: "GoTo", D: PDFString.of("section.2") } }), link({ Dest: "old3" }), link({ Dest: PDFString.of("section.2") }), link({ Dest: PDFString.of("gone") }),
  ]));
  const leaf = c.register(c.obj({ Limits: [PDFString.of("section.2"), PDFString.of("section.2")], Names: [PDFString.of("section.2"), c.obj({ D: [pages[1].ref, "XYZ", 5, 250, null] })] }));
  d.catalog.set(N("Names"), c.obj({ Dests: { Kids: [leaf] } }));
  d.catalog.set(N("Dests"), c.obj({ old3: [pages[2].ref, "Fit"] }));
  return { name: "toc.pdf", bytes: await d.save() };
}
/** Per page, the page each link goes to (1-based), or "?" when it goes nowhere. */
async function goes(bytes: Uint8Array) {
  const d = await load(bytes), refs = d.getPages().map((p) => p.ref);
  return d.getPages().map((p) => (p.node.Annots()?.asArray() ?? []).map((r) => {
    const a = d.context.lookup(r, PDFDict);
    const dest = a.lookup(N("Dest")) ?? a.lookupMaybe(N("A"), PDFDict)?.lookup(N("D"));
    const i = dest instanceof PDFArray ? refs.indexOf(dest.get(0) as PDFRef) : -1;
    return i < 0 ? "?" : i + 1;
  }));
}

/** One page with a shown and a hidden layer, the hidden one locked, both in a named group. */
async function layered(mark: string, base = false) {
  const d = await PDFDocument.create();
  const f = await d.embedFont(StandardFonts.Helvetica);
  const c = d.context;
  const [on, off] = ["Shown", "Hidden"].map((n) => c.register(c.obj({ Type: "OCG", Name: PDFString.of(n + mark) })));
  const page = d.addPage([300, 300]);
  page.drawText(`base${mark}`, { x: 20, y: 200, size: 20, font: f });
  page.node.Resources()!.set(N("Properties"), c.obj({ L0: on, L1: off }));
  for (const [i, y] of [[0, 150], [1, 100]]) page.node.addContentStream(c.register(c.flateStream(`/OC /L${i} BDC 0 0 1 rg 20 ${y} 100 30 re f EMC`)));
  d.addPage([300, 300]).drawText(`plain${mark}`, { x: 20, y: 200, size: 20, font: f });
  d.catalog.set(N("OCProperties"), c.obj({ OCGs: [on, off], D: { ...(base ? { BaseState: "OFF", ON: [on] } : { OFF: [off] }), Locked: [off], Order: [PDFString.of(`Group${mark}`), [on, off]], RBGroups: [[on, off]] } }));
  return { name: `${mark}.pdf`, bytes: await d.save() };
}
/** The layers as the file's catalog has them: all, hidden, locked, and the list a reader shows. Also fails when a private mark was left behind. */
async function layers(bytes: Uint8Array) {
  const d = await load(bytes);
  for (const [, o] of d.context.enumerateIndirectObjects()) expect(o instanceof PDFDict && o.has(N("MossLayer"))).toBe(false);
  const p = d.catalog.lookupMaybe(N("OCProperties"), PDFDict);
  if (!p) return null;
  const show = (a: PDFArray | undefined): unknown[] => (a?.asArray() ?? []).map((r) => {
    const v = d.context.lookup(r);
    return v instanceof PDFArray ? show(v) : v instanceof PDFDict ? v.lookup(N("Name"), PDFString).decodeText() : (v as PDFString).decodeText();
  });
  const D = p.lookup(N("D"), PDFDict), list = (k: string) => show(D.lookupMaybe(N(k), PDFArray));
  return { all: show(p.lookup(N("OCGs"), PDFArray)).sort(), off: list("OFF"), locked: list("Locked"), order: list("Order"), radio: list("RBGroups") };
}
const ONE = { all: ["HiddenA", "ShownA"], off: ["HiddenA"], locked: ["HiddenA"], order: ["GroupA", ["ShownA", "HiddenA"]], radio: [["ShownA", "HiddenA"]] };
const page = (n: number, source = 0) => ({ source, page: n, rotate: 0 as const });

describe("links by name", () => {
  it("still go to their page after a reorder, a merge and with a password", async () => {
    const f = await contents();
    const r = await assemble([f], [page(2), page(1), page(0)], "x", opts(), engines);
    qpdfCheck(r.bytes);
    expect(await goes(r.bytes)).toEqual([[], [], [2, 1, 2, "?"]]);
    expect(await goes((await merge([f, f], opts(), engines)).bytes)).toEqual([[2, 3, 2, "?"], [], [], [5, 6, 5, "?"], [], []]);
    const locked = await engines.qpdf(["--encrypt", "pw", "owner", "256", "--", "/in.pdf", "/out.pdf"], { "/in.pdf": f.bytes }, ["/out.pdf"]);
    const open = await assemble([{ ...f, bytes: locked.files["/out.pdf"], password: "pw" }], [page(0), page(1), page(2)], "x", opts(), engines);
    expect(await goes(open.bytes)).toEqual([[2, 3, 2, "?"], [], []]);
  });
  it("still go to their page in the parts of a split", async () => {
    const [a] = await split(await contents(), { kind: "every", n: 2 }, opts(), engines);
    qpdfCheck(a.bytes);
    const [first] = await goes(a.bytes);
    expect([first[0], first[2]]).toEqual([2, 2]);
  });
});

describe("layers", () => {
  it.each([["OFF list", false], ["everything off but one", true]])("stay hidden when pages go into a new file (%s)", async (_, base) => {
    for (const producerCredit of [true, false]) {
      const r = await assemble([await layered("A", base)], [page(1), page(0)], "x", { ...opts(), producerCredit }, engines);
      qpdfCheck(r.bytes);
      expect(await layers(r.bytes)).toEqual(ONE);
    }
  });
  it("of two files are both kept, each with its own setting", async () => {
    const r = await merge([await layered("A"), await layered("B", true)], opts(), engines);
    qpdfCheck(r.bytes);
    expect(await layers(r.bytes)).toEqual({ all: ["HiddenA", "HiddenB", "ShownA", "ShownB"], off: ["HiddenA", "HiddenB"], locked: ["HiddenA", "HiddenB"], order: ["GroupA", ["ShownA", "HiddenA"], "GroupB", ["ShownB", "HiddenB"]], radio: [["ShownA", "HiddenA"], ["ShownB", "HiddenB"]] });
  });
  it("go with their page in a split, and a file with a password works too", async () => {
    const f = await layered("A");
    const parts = await split(f, { kind: "every", n: 1 }, opts(), engines);
    expect(await layers(parts[0].bytes)).toEqual(ONE);
    expect(await layers(parts[1].bytes)).toBeNull();
    const locked = await engines.qpdf(["--encrypt", "pw", "owner", "256", "--", "/in.pdf", "/out.pdf"], { "/in.pdf": f.bytes }, ["/out.pdf"]);
    expect(await layers((await assemble([{ ...f, bytes: locked.files["/out.pdf"], password: "pw" }], [page(0)], "x", opts(), engines)).bytes)).toEqual(ONE);
  });
  it("stay hidden with two pages on a sheet", async () => {
    const r = await nupPages(await layered("A"), { layout: "2" }, opts(), engines);
    qpdfCheck(r.bytes);
    expect(await layers(r.bytes)).toEqual(ONE);
  });
});

/** A page with one field answered "abc" and one hidden field; `twice`: the same page stands in the file two times. */
async function form(twice = false) {
  const d = await PDFDocument.create();
  const p = d.addPage([300, 300]);
  const shown = d.getForm().createTextField("a"), hidden = d.getForm().createTextField("h");
  shown.setText("abc");
  shown.addToPage(p, { x: 20, y: 200, width: 100, height: 20 });
  hidden.setText("secret");
  hidden.addToPage(p, { x: 20, y: 100, width: 100, height: 20 });
  d.getForm().updateFieldAppearances();
  hidden.acroField.getWidgets()[0].dict.set(N("F"), PDFNumber.of(2));
  if (twice) {
    const again = d.context.register(p.node.clone());
    d.catalog.Pages().Kids().push(again);
    d.catalog.Pages().set(N("Count"), PDFNumber.of(2));
  }
  return { name: "f.pdf", bytes: await d.save({ updateFieldAppearances: false }) };
}

/** References to objects that are not in the file: a reader then shows nothing where a font or a field should be. */
async function missing(bytes: Uint8Array) {
  const c = (await load(bytes)).context, out: string[] = [];
  const look = (o: unknown) => {
    if (o instanceof PDFRef) { if (!c.lookup(o)) out.push(o.toString()); }
    else if (o instanceof PDFArray) o.asArray().forEach(look);
    else if (o instanceof PDFDict) o.values().forEach(look);
    else if (o instanceof PDFStream) o.dict.values().forEach(look);
  };
  for (const [, o] of c.enumerateIndirectObjects()) look(o);
  return out;
}

describe("form answers", () => {
  it("without a saved look still show with two pages on a sheet", async () => {
    const d = await load((await form()).bytes);
    for (const f of d.getForm().getFields()) f.acroField.getWidgets()[0].dict.delete(N("AP"));
    const r = await nupPages({ name: "f.pdf", bytes: await d.save({ updateFieldAppearances: false }) }, { layout: "2" }, opts(), engines);
    qpdfCheck(r.bytes);
    expect((await readPdf(r.bytes))[0].text).toContain("abc");
    expect(await missing(r.bytes)).toEqual([]);
  });
  it("flattened: what was hidden stays out, and a page that stands twice keeps its answers both times", async () => {
    const r = await flatten(await form(true), { forms: true, annotations: false }, opts(), engines);
    qpdfCheck(r.bytes);
    const text = (await readPdf(r.bytes)).map((p) => p.text);
    expect(text).toHaveLength(2);
    for (const t of text) { expect(t).toContain("abc"); expect(t).not.toContain("secret"); }
    expect(await missing(r.bytes)).toEqual([]);
    const d = await load(r.bytes);
    expect(d.catalog.has(N("AcroForm"))).toBe(false);
    expect(d.getPages().every((p) => !p.node.Annots()?.size())).toBe(true);
  });
  it("flatten says so when a highlight has no picture of itself", async () => {
    const d = await PDFDocument.create();
    const p = d.addPage([300, 300]);
    p.setRotation(degrees(0));
    p.node.set(N("Annots"), d.context.obj([d.context.register(d.context.obj({ Type: "Annot", Subtype: "Highlight", Rect: [10, 10, 90, 30], QuadPoints: [10, 30, 90, 30, 10, 10, 90, 10] }))]));
    const bytes = await d.save();
    await expect(flatten({ name: "h.pdf", bytes }, { forms: true, annotations: true }, opts(), engines)).rejects.toThrow(/without a picture of themselves/);
  });
});
