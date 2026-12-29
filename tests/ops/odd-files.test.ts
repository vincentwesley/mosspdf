// Files made in ways other programs really make them, and names people really use (Inbox 610). Each case broke or lost something before.
import { PDFArray, PDFBool, PDFDict, PDFDocument, PDFName, PDFNumber, PDFString, StandardFonts, type PDFObject, type PDFRef } from "@cantoo/pdf-lib";
import { describe, expect, it } from "vitest";
import { findText, detect } from "../../src/core/detect";
import { uniqueNames } from "../../src/core/names";
import { addPageNumbers, assemble, editPages, extractImages, flowToPdf, imagesToPdf, inspect, merge, nupPages, protect, readForm, readMetadata, readOutline, setOutline, split, writeMetadata } from "../../src/ops";
import { safeName, titleName } from "../../src/ops/assemble";
import { encodePng } from "../../src/ops/extractimages";
import { xmpSet } from "../../src/ops/xmp";
import { engines, opts } from "../helpers/env";
import { qpdfCheck, readPdf } from "../helpers/qpdf";

const N = PDFName.of;
const make = async (pages: number, edit?: (d: PDFDocument) => unknown, name = "t.pdf") => {
  const d = await PDFDocument.create();
  const font = await d.embedFont(StandardFonts.Helvetica);
  for (let i = 0; i < pages; i++) d.addPage([300, 300]).drawText(`body${i + 1}`, { x: 50, y: 150, font });
  await d.flush();
  await edit?.(d);
  return { name, bytes: await d.save({ useObjectStreams: false, updateFieldAppearances: false }) };
};
/** The decoded drawing steps of each page, joined. */
const drawn = async (bytes: Uint8Array) => {
  const r = await engines.qpdf(["--qdf", "--object-streams=disable", "/i.pdf", "/o.pdf"], { "/i.pdf": bytes }, ["/o.pdf"]);
  const doc = await PDFDocument.load(r.files["/o.pdf"]);
  return doc.getPages().map((p) => {
    const c = p.node.Contents();
    const parts = c instanceof PDFArray ? c.asArray().map((x) => doc.context.lookup(x)) : [c];
    return parts.map((s) => new TextDecoder("latin1").decode((s as unknown as { getContents(): Uint8Array }).getContents())).join("\n");
  });
};

describe("bookmark titles with brackets and backslashes", () => {
  const titles = ["1) Set up", "Appendix (draft", "C:\\new\\table", "ends in \\", "plain (ok)"];
  it("are written so the file stays readable", async () => {
    const items = titles.map((title, i) => ({ title, page: i + 1, level: 0 }));
    const r = await setOutline(await make(5), { items }, opts(), engines);
    qpdfCheck(r.bytes);
    expect((await readOutline({ name: "o.pdf", bytes: r.bytes }, {}, engines)).items).toEqual(items);
  });
  it("survive a merge, where a file name can hold them too", async () => {
    const a = await setOutline(await make(2), { items: [{ title: "a) One", page: 2, level: 0 }] }, opts(), engines);
    const r = await merge([{ name: "quote 1).pdf", bytes: a.bytes }, await make(1, undefined, "b.pdf")], opts(), engines, { bookmarks: true });
    qpdfCheck(r.bytes);
    expect((await readOutline({ name: "m.pdf", bytes: r.bytes }, {}, engines)).items.map((i) => [i.title, i.page])).toEqual([["quote 1)", 1], ["a) One", 2], ["b", 3]]);
  });
  it("come out of a document's headings", async () => {
    const r = await flowToPdf({ title: "", blocks: [{ t: "h", level: 1, runs: [{ text: "1) Aim" }] }], images: [] }, {}, opts());
    qpdfCheck(r.bytes);
    expect((await readOutline({ name: "d.pdf", bytes: r.bytes }, {}, engines)).items[0].title).toBe("1) Aim");
  });
});

describe("bookmarks keep what the editor doesn't show", () => {
  const withOutline = () => make(3, (d) => {
    const c = d.context;
    const root = c.nextRef(), a = c.nextRef(), a1 = c.nextRef(), b = c.nextRef();
    c.assign(a, c.obj({ Title: PDFString.of("Part"), Parent: root, Next: b, First: a1, Last: a1, Count: -1, Dest: [d.getPage(0).ref, N("XYZ"), 72, 640, null] }));
    c.assign(a1, c.obj({ Title: PDFString.of("Section"), Parent: a, Dest: [d.getPage(1).ref, N("FitH"), 500] }));
    c.assign(b, c.obj({ Title: PDFString.of("Site"), Parent: root, Prev: a, A: { S: "URI", URI: PDFString.of("https://example.com/a?b=(c)") } }));
    c.assign(root, c.obj({ First: a, Last: b, Count: 2 }));
    d.catalog.set(N("Outlines"), root);
  });
  const want = [
    { title: "Part", page: 1, view: ["XYZ", 72, 640, null], level: 0, closed: true },
    { title: "Section", page: 2, view: ["FitH", 500], level: 1 },
    { title: "Site", page: null, uri: "https://example.com/a?b=(c)", level: 0 },
  ];
  it("place on the page, web address and folded state survive a rename", async () => {
    const f = await withOutline();
    const { items } = await readOutline(f, {}, engines);
    expect(items).toEqual(want);
    items[0].title = "Part 1";
    const r = await setOutline(f, { items }, opts(), engines);
    qpdfCheck(r.bytes);
    expect((await readOutline({ name: "o.pdf", bytes: r.bytes }, {}, engines)).items).toEqual([{ ...want[0], title: "Part 1" }, ...want.slice(1)]);
    const doc = await PDFDocument.load(r.bytes);
    expect((doc.catalog.lookup(N("Outlines"), PDFDict).lookup(N("Count")) as PDFNumber).asNumber()).toBe(2); // the folded one hides its child
  });
  it("a merge moves the pages and keeps the place", async () => {
    const r = await merge([await make(2, undefined, "a.pdf"), await withOutline()], opts(), engines, { bookmarks: true });
    const items = (await readOutline({ name: "m.pdf", bytes: r.bytes }, {}, engines)).items;
    expect(items[2]).toEqual({ ...want[0], page: 3, level: 1 });
    expect(items[4].uri).toBe(want[2].uri);
  });
  it("a manual with thousands of named places is read in a moment", async () => {
    const n = 3000;
    const f = await make(10, (d) => {
      const c = d.context;
      const names: PDFObject[] = [];
      for (let i = 0; i < n * 2; i++) names.push(PDFString.of(`s.${String(i).padStart(6, "0")}`), c.obj([d.getPage(i % 10).ref, N("Fit")]));
      d.catalog.set(N("Names"), c.obj({ Dests: c.register(c.obj({ Names: names })) }));
      const root = c.nextRef();
      const refs: PDFRef[] = Array.from({ length: n }, () => c.nextRef());
      refs.forEach((r, i) => c.assign(r, c.obj({ Title: PDFString.of(`t${i}`), Parent: root, Dest: PDFString.of(`s.${String(i * 2).padStart(6, "0")}`), ...(i < n - 1 ? { Next: refs[i + 1] } : {}) })));
      c.assign(root, c.obj({ First: refs[0], Last: refs[n - 1], Count: n }));
      d.catalog.set(N("Outlines"), root);
    });
    const t = performance.now();
    const { items } = await readOutline(f, {}, engines);
    expect(items).toHaveLength(n);
    expect(items[7].page).toBe(5);
    expect(performance.now() - t).toBeLessThan(6000); // was 10 s and more: every bookmark read the whole list again
  });
});

describe("pages that share their parts", () => {
  const rect = { items: [{ kind: "rect" as const, page: 0, x: 0.1, y: 0.1, w: 0.2, h: 0.2, stroke: 2 }] };
  it("a copy of a page doesn't get what is drawn on the other one", async () => {
    const f = await make(1, (d) => { const n = d.getPage(0).node; n.normalize(); n.set(N("Contents"), d.context.register(n.Contents()!)); });
    const two = await assemble([f], [0, 0].map((page) => ({ source: 0, page, rotate: 0 as const })), "two", opts(), engines);
    const r = await editPages({ name: "two.pdf", bytes: two.bytes }, rect, opts(), engines);
    const [a, b] = await drawn(r.bytes);
    expect(a).toMatch(/ re S/);
    expect(b).not.toMatch(/ re S/);
  });
  it("one page listed twice becomes two pages", async () => {
    const f = await make(1, (d) => { const t = d.catalog.Pages(); t.Kids().push(d.getPage(0).ref); t.set(N("Count"), PDFNumber.of(2)); });
    expect((await inspect(f, engines)).pageCount).toBe(2);
    const r = await editPages(f, rect, opts(), engines);
    const [a, b] = await drawn(r.bytes);
    expect(a).toMatch(/ re S/);
    expect(b).not.toMatch(/ re S/);
    expect((await readPdf((await addPageNumbers(f, { format: "No {n}" }, opts(), engines)).bytes)).map((p) => /No \d/.exec(p.text)?.[0])).toEqual(["No 1", "No 2"]);
  });
  it("a page size given by reference is read", async () => {
    const f = await make(1, (d) => { const c = d.context; d.getPage(0).node.set(N("MediaBox"), c.obj([0, 0, c.register(PDFNumber.of(300)), c.register(PDFNumber.of(200))])); });
    expect((await inspect(f, engines)).pageSizes[0]).toMatchObject({ w: 300, h: 200 });
  });
});

it("pages per sheet keep the answers in a form", async () => {
  const f = await make(2, (d) => { const t = d.getForm().createTextField("name"); t.setText("FILLED IN"); t.addToPage(d.getPage(0), { x: 20, y: 20, width: 150, height: 20 }); t.updateAppearances(d.getForm().getDefaultFont()); });
  const r = await nupPages(f, { layout: "2" }, opts(), engines);
  expect((await readPdf(r.bytes))[0].text).toContain("FILLED IN");
});

describe("details and forms that are stored oddly", () => {
  it.each(["Tue Jan 01 2015", "", "20150101", "D:20159999"])("a date like %j doesn't stop the details from opening", async (date) => {
    const f = await make(1, (d) => { d.setTitle("Lease"); d.context.lookup(d.context.trailerInfo.Info, PDFDict).set(N("CreationDate"), PDFString.of(date)); });
    const m = await readMetadata(f, engines);
    expect(m).toMatchObject({ title: "Lease", created: undefined });
    await writeMetadata(f, { title: "New lease" }, opts(), engines);
  });
  it("a title stored as a name is left out, not fatal", async () => {
    const f = await make(1, (d) => { d.setAuthor("Vin"); d.context.lookup(d.context.trailerInfo.Info, PDFDict).set(N("Title"), N("Odd")); });
    expect(await readMetadata(f, engines)).toMatchObject({ title: undefined, author: "Vin" });
  });
  it("an empty field that allows formatted text opens like any other", async () => {
    const f = await make(1, (d) => { const t = d.getForm().createTextField("notes"); t.addToPage(d.getPage(0)); t.acroField.setFlagTo(1 << 25, true); });
    expect((await readForm(f, {}, engines)).fields).toMatchObject([{ name: "notes", type: "text", value: "" }]);
  });
  it("XMP with one block per namespace stays well formed", () => {
    const x = `<rdf:RDF xmlns:rdf="r"><rdf:Description xmlns:xmp="http://ns.adobe.com/xap/1.0/"><xmp:CreatorTool>W</xmp:CreatorTool></rdf:Description><rdf:Description xmlns:pdf="http://ns.adobe.com/pdf/1.3/"><pdf:Producer>Q</pdf:Producer></rdf:Description></rdf:RDF>`;
    expect(xmpSet(x, "pdf:Producer", "M")).toContain(`<rdf:Description xmlns:xmp="http://ns.adobe.com/xap/1.0/" xmlns:pdf="http://ns.adobe.com/pdf/1.3/"><pdf:Producer>M</pdf:Producer>`);
  });
});

describe("pictures", () => {
  it("one marked 'not a mask' is saved", async () => {
    const f = await make(1, (d) => {
      const s = d.context.flateStream(new Uint8Array(100 * 80 * 3).fill(90), { Type: "XObject", Subtype: "Image", Width: 100, Height: 80, BitsPerComponent: 8, ColorSpace: "DeviceRGB", ImageMask: PDFBool.False });
      d.getPage(0).node.newXObject("Im", d.context.register(s));
    });
    expect(await extractImages(f, {}, opts(), engines)).toHaveLength(1);
  });
  it("a panorama wider than a PDF page may be is fitted to the limit", async () => {
    const r = await imagesToPdf([{ name: "pano.png", format: "png", bytes: encodePng(16000, 20, 1, new Uint8Array(16000 * 20)), width: 16000, height: 20 }], {}, opts());
    expect((await readPdf(r.bytes)).map((p) => [Math.round(p.w), Math.round(p.h)])).toEqual([[14400, 18]]);
  });
});

describe("file names", () => {
  it("in any script stay readable, and only refused characters go", () => {
    for (const n of ["สัญญาเช่า", "தமிழ் ஒப்பந்தம்", "हिन्दी", "re\u0301sume\u0301", "租约", "Tom & Jerry's bill, 50% #3 [final] + tax"]) expect(safeName(`${n}.pdf`, "x")).toBe(`${n}.pdf`);
    expect(safeName('a/b\\c:d*e?"f<g>h|i\n.pdf', "x")).toBe("a_b_c_d_e_f_g_h_i_.pdf");
    expect(safeName("report\u202efdp.pdf", "x")).toBe("reportfdp.pdf");
    expect(safeName("???.pdf", "x")).toBe("_.pdf");
    expect(safeName(".pdf", "document")).toBe("document.pdf");
  });
  it("a long one is never cut inside a letter or an emoji", () => {
    expect(safeName(`${"a".repeat(59)}😀😀.pdf`, "x")).toBe(`${"a".repeat(59)}😀.pdf`);
    expect(titleName(`${"a".repeat(79)}😀b`)).toBe(`${"a".repeat(79)}😀`);
  });
  it("in a zip are each used once, whatever their case", () => {
    expect(uniqueNames(["a.pdf", "a.pdf", "a-2.pdf"])).toEqual(["a.pdf", "a-3.pdf", "a-2.pdf"]);
    expect(uniqueNames(["Scan.pdf", "scan.pdf", "x"])).toEqual(["Scan.pdf", "scan-2.pdf", "x"]);
    const many = uniqueNames(["b-2.pdf", "b.pdf", "b.pdf", "b.pdf", "B-3.pdf", "b-2.pdf"]);
    expect(new Set(many.map((n) => n.toLowerCase())).size).toBe(6);
  });
});

describe("text as word processors type it", () => {
  it("a search finds curly quotes, unbreakable spaces and hyphens", () => {
    const s = "Mr O\u2019Brien, co\u2011owner of Lee\u00a0&\u00a0Sons";
    expect(findText(s, "O'Brien", false)[0]).toMatchObject({ text: "O\u2019Brien", start: 3, end: 10 });
    expect(findText(s, "co-owner", true)).toHaveLength(1);
    expect(findText("it's", "it\u2019s", true)).toHaveLength(1);
    expect(findText(s, "Lee & Sons", true)[0].text).toBe("Lee\u00a0&\u00a0Sons");
  });
  it("a phone number with an unbreakable space or hyphen is found", () => {
    expect(detect("Call +65\u00a09123\u00a04567 or 6123\u20114567.").map((h) => h.text)).toEqual(["+65\u00a09123\u00a04567", "6123\u20114567"]);
  });
});

describe("very long files", () => {
  it("two long scans are interleaved", async () => {
    const [a, b] = [await make(2500, undefined, "fronts.pdf"), await make(2500, undefined, "backs.pdf")];
    const r = await assemble([a, b], Array.from({ length: 5000 }, (_, i) => ({ source: i % 2, page: i >> 1, rotate: 0 as const })), "both", opts({ producerCredit: false }), engines);
    expect((await inspect({ name: "both.pdf", bytes: r.bytes }, engines)).pageCount).toBe(5000);
  });
  it("splitting into single pages reads the file once", async () => {
    const f = await make(400);
    const t = performance.now();
    const parts = await split(f, { kind: "every", n: 1 }, opts(), engines);
    expect(performance.now() - t).toBeLessThan(12_000);
    expect(parts).toHaveLength(400);
    expect(parts[399].name).toBe("t-page-400.pdf");
    expect((await readPdf(parts[122].bytes))[0].text).toContain("body123");
  });
  it("equal parts of a locked file open without the password, like any other split", async () => {
    const locked = await protect(await make(5), { userPassword: "pässword", permissions: {} }, opts(), engines);
    const parts = await split({ name: "l.pdf", bytes: locked.bytes, password: "pässword" }, { kind: "every", n: 2 }, opts(), engines);
    expect(parts.map((p) => p.name)).toEqual(["l-pages-1-2.pdf", "l-pages-3-4.pdf", "l-page-5.pdf"]);
    expect((await inspect(parts[2], engines)).encrypted).toBe(false);
  });
});
