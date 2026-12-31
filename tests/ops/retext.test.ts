// Change text (D55): files from several programs, one line changed, everything else where it was.
import { PDFDocument, PDFName, PDFRawStream, StandardFonts, decodePDFRawStream } from "@cantoo/pdf-lib";
import { readFileSync } from "node:fs";
import { beforeAll, describe, expect, it, test } from "vitest";
import { retext, retextPreview, textPage, type Keep, type PageText, type TextEdit } from "../../src/ops/retext";
import { toUnicode } from "../../src/ops/pagefont";
import { setUnicodeFont } from "../../src/ops/ufont";
import type { InFile } from "../../src/ops/types";
import { corpus, engines, opts } from "../helpers/env";
import { drawPage } from "../helpers/pagepixels";
import { qpdfCheck, readPdf } from "../helpers/qpdf";

const fixture = (n: string): InFile => ({ name: `${n}.pdf`, bytes: new Uint8Array(readFileSync(new URL(`../fixtures/retext/${n}.pdf`, import.meta.url))) });
const lineOf = (p: PageText, has: string) => { const i = p.lines.findIndex((l) => l.text.includes(has)); if (i < 0) throw new Error(`no line with "${has}"`); return i; };
/** Changes `from` to `to` in the lines that hold it. */
async function change(file: InFile, list: [from: string, to: string, keep?: Keep][], page = 0) {
  const p = await textPage(file, page, opts(), engines);
  const edits = list.map(([from, to, keep]): TextEdit => { const line = lineOf(p, from), l = p.lines[line]; return { page, line, was: l.text, text: l.text.replace(from, to), keep: keep ?? l.keep }; });
  const r = await retext(file, edits, { [page]: p.seen }, opts(), engines);
  qpdfCheck(r.bytes);
  return { ...r, before: p, after: await textPage({ name: "x.pdf", bytes: r.bytes }, page, opts(), engines), edits };
}
const all = (b: Uint8Array) => readPdf(b).then((p) => p.map((x) => x.text.replace(/\s+/g, " ")).join("\n"));
/** Every stream of the file, unpacked, plus the rest. */
async function insides(b: Uint8Array) {
  const doc = await PDFDocument.load(b);
  return doc.context.enumerateIndirectObjects().map(([, o]) => { if (!(o instanceof PDFRawStream)) return String(o); try { return Buffer.from(decodePDFRawStream(o).decode()).toString("latin1"); } catch { return ""; } }).join("\n");
}

beforeAll(() => setUnicodeFont(new Uint8Array(readFileSync(new URL("../../src/fonts/notosans-unicode-400-normal.ttf", import.meta.url)))));

describe("files from different programs", () => {
  for (const [name, from, to] of [["chrome", "within thirty days", "within fifteen days"], ["lo", "within thirty days", "within fifteen days"], ["tex", "The difficult part", "The hard part"], ["weasy", "within thirty days", "within fifteen days"]] as const) {
    it(`${name}: the new words are there, in the file's own font, and nothing else moved`, async () => {
      const r = await change(fixture(name), [[from, to]]);
      const t = await all(r.bytes), old = await all(fixture(name).bytes);
      expect(t).toContain(to);
      expect(t).not.toContain(from);
      expect(t.replace(/\s/g, "")).toBe(old.replace(from, to).replace(/\s/g, ""));
      const i = r.edits[0].line;
      expect(r.after.lines[i].font).toBe(r.before.lines[i].font);
      expect(await insides(r.bytes)).not.toContain("BaseFont /Helvetica");
      // every other line of text is the same, in the same place
      const rest = (p: PageText) => p.lines.filter((_, k) => k !== i).map((l) => [l.text, ...l.box.map((v) => Math.round(v * 5))].join());
      expect(rest(r.after)).toEqual(rest(r.before));
    });
  }

  it("the page looks the same outside the changed line", async () => {
    const r = await change(fixture("chrome"), [["Delivery", "Delivery to the first floor"]]);
    const [a, b] = [await drawPage(fixture("chrome").bytes, 1, 72), await drawPage(r.bytes, 1, 72)];
    const box = r.before.lines[r.edits[0].line].box;
    const rows = new Set<number>();
    a.grey.forEach((v, k) => { if (Math.abs(v - b.grey[k]) > 8) rows.add(Math.floor(k / a.w)); });
    expect(rows.size).toBeGreaterThan(3);
    for (const y of rows) { expect(a.h - y).toBeLessThan(box[3] + 3); expect(a.h - y).toBeGreaterThan(box[1] - 3); }
  });
});

describe("where the line stays", () => {
  const right = (p: PageText, has: string) => p.lines[lineOf(p, has)].box[2], left = (p: PageText, has: string) => p.lines[lineOf(p, has)].box[0];
  it("is guessed from the lines around it: a column of amounts, a centred title, a justified paragraph, the rest", async () => {
    const p = await textPage(fixture("chrome"), 0, opts(), engines), t = await textPage(fixture("tex"), 0, opts(), engines);
    expect(p.lines[lineOf(p, "240.00")].keep).toBe("end");
    expect(p.lines[lineOf(p, "Please pay")].keep).toBe("both");
    expect(p.lines[lineOf(p, "Delivery")].keep).toBe("start");
    expect(t.lines[lineOf(t, "small report")].keep).toBe("middle");
  });
  it("an amount grows to the left, a justified line keeps both ends", async () => {
    const r = await change(fixture("chrome"), [["240.00", "1,240.00"], ["within thirty days", "within fifteen days"]]);
    expect(right(r.after, "1,240.00")).toBeCloseTo(right(r.before, "240.00"), 0);
    expect(left(r.after, "1,240.00")).toBeLessThan(left(r.before, "240.00") - 5);
    expect(right(r.after, "Please pay")).toBeCloseTo(right(r.before, "Please pay"), 0);
  });
  it("words in bold inside a sentence push the rest of it along", async () => {
    const r = await change(fixture("chrome"), [["Mira Sample", "Mira"]]);
    const moved = left(r.before, ", thank you") - left(r.after, ", thank you");
    expect(moved).toBeCloseTo(r.before.lines[lineOf(r.before, "Mira Sample")].box[2] - r.after.lines[lineOf(r.after, "Mira")].box[2], 0);
    expect(moved).toBeGreaterThan(20);
    expect((await all(r.bytes))).toMatch(/Dear Mira ?, thank you/);
  });
});

describe("letters the file's font doesn't have", () => {
  it("the whole line goes to a font of the same kind, and says so in the preview", async () => {
    const file = fixture("chrome"), p = await textPage(file, 0, opts(), engines), line = lineOf(p, "Invoice 2026");
    expect(p.lines[line].chars).not.toContain("7");
    const d = await retextPreview(p.single, [{ page: 0, line, was: p.lines[line].text, text: "Invoice 2027-118" }], p.seen);
    expect(d.similar).toEqual(["Invoice 2027-118"]);
    const r = await change(file, [["Invoice 2026", "Invoice 2027"]]);
    expect(await all(r.bytes)).toContain("Invoice 2027-118");
    expect(r.after.lines[lineOf(r.after, "Invoice 2027")]).toMatchObject({ font: "Times-Bold", pt: expect.closeTo(22, 1) });
  });
  it("other alphabets use Noto Sans; what no font here can draw is refused", async () => {
    const r = await change(fixture("lo"), [["Delivery", "Доставка"]]);
    expect(await all(r.bytes)).toContain("Доставка");
    await expect(change(fixture("lo"), [["Delivery", "ภาษาไทย"]])).rejects.toMatchObject({ code: "unsupported" });
  });
});

it("a letterhead shared by two pages changes on the page that was edited only; tilted and spaced lines work", async () => {
  const r = await change(fixture("shared-form"), [["Moss Office Pte Ltd", "Fern Office Pte Ltd"], ["Tilted words", "Leaning words"], ["narrow words here", "slim words here"]]);
  const [one, two] = await readPdf(r.bytes);
  expect(one.text).toContain("Fern Office Pte Ltd");
  expect(one.text).toContain("Leaning words");
  expect(one.text.replace(/\s/g, "")).toContain("slimwordshere"); // letters set apart
  expect(two.text).toContain("Moss Office Pte Ltd");
  expect(two.text).toContain("Tilted words");
});

it("the old words leave the file, also from a copy kept for screen readers", async () => {
  const doc = await PDFDocument.create(), page = doc.addPage([300, 200]), font = await doc.embedFont(StandardFonts.Helvetica);
  page.node.normalize();
  const key = page.node.newFontDictionary("F", font.ref).decodeText();
  page.node.set(PDFName.of("Contents"), doc.context.register(doc.context.flateStream(`BT /${key} 12 Tf 20 100 Td /Span <</MCID 0 /ActualText (Secret sum)>> BDC (Secret sum) Tj EMC 0 -20 Td (Stays) Tj ET`)));
  page.node.set(PDFName.of("PieceInfo"), doc.context.obj({ Old: "Secret sum" }));
  const r = await change({ name: "a.pdf", bytes: await doc.save() }, [["Secret sum", "Open sum"]]);
  const raw = await insides(r.bytes);
  expect(raw).not.toMatch(/Secret|536563726574/i);
  expect(raw).not.toContain("ActualText");
  expect(await all(r.bytes)).toContain("Open sum");
});

it("an emptied line goes, words drawn twice for bold change together", async () => {
  const doc = await PDFDocument.create(), page = doc.addPage([300, 200]), font = await doc.embedFont(StandardFonts.Helvetica);
  for (const dx of [0, 0.3]) page.drawText("Heavy title", { x: 20 + dx, y: 150, size: 14, font });
  page.drawText("Goes away", { x: 20, y: 100, size: 12, font });
  page.drawText("Stays", { x: 20, y: 60, size: 12, font });
  const r = await change({ name: "a.pdf", bytes: await doc.save() }, [["Heavy", "Light"], ["Goes away", ""]]);
  const t = await all(r.bytes);
  expect(t.match(/Light title/g)).toHaveLength(2);
  expect(t).not.toMatch(/Heavy|Goes/);
  expect(t).toContain("Stays");
});

it("text it can't read says why; a scan's hidden text is counted, not offered", async () => {
  const doc = await PDFDocument.create(), page = doc.addPage([300, 200]);
  page.node.normalize();
  const f = doc.context.obj({ Type: "Font", Subtype: "Type0", BaseFont: "ABCDEF+Odd", Encoding: "Identity-H", DescendantFonts: [{ Type: "Font", Subtype: "CIDFontType2", BaseFont: "ABCDEF+Odd", DW: 500 }] });
  const key = page.node.newFontDictionary("F", doc.context.register(f)).decodeText();
  page.node.set(PDFName.of("Contents"), doc.context.register(doc.context.stream(`BT /${key} 12 Tf 20 100 Td <00010002> Tj 3 Tr 0 -20 Td <00030004> Tj ET`)));
  const file = { name: "a.pdf", bytes: await doc.save() };
  const p = await textPage(file, 0, opts(), engines);
  expect(p.lines).toHaveLength(1);
  expect(p.lines[0].why).toContain("codes of the file's own");
  expect(p.hidden).toBe(2);
  await expect(retext(file, [{ page: 0, line: 0, was: p.lines[0].text, text: "x" }], {}, opts(), engines)).rejects.toMatchObject({ code: "unsupported" });
});

it("right-to-left and joined writing can be read but not changed", async () => {
  const doc = await PDFDocument.create(), page = doc.addPage([300, 200]);
  page.node.normalize();
  const map = doc.context.register(doc.context.stream("3 beginbfchar <0001> <05D0> <0002> <0E01> <0003> <0041> endbfchar"));
  const f = doc.context.obj({ Type: "Font", Subtype: "Type0", BaseFont: "ABCDEF+Mix", Encoding: "Identity-H", ToUnicode: map, DescendantFonts: [{ Type: "Font", Subtype: "CIDFontType2", BaseFont: "ABCDEF+Mix", DW: 500 }] });
  const key = page.node.newFontDictionary("F", doc.context.register(f)).decodeText();
  page.node.set(PDFName.of("Contents"), doc.context.register(doc.context.stream(`BT /${key} 12 Tf 20 100 Td <00010001> Tj 0 -30 Td <00020002> Tj 0 -30 Td <00030003> Tj ET`)));
  const p = await textPage({ name: "a.pdf", bytes: await doc.save() }, 0, opts(), engines);
  expect(p.lines.map((l) => [l.text, !!l.why])).toEqual([["אא", true], ["กก", true], ["AA", false]]);
  expect(p.lines[0].why).toContain("right to left");
});

test("a stale pick is refused, rotated and cropped pages work", async () => {
  const file = corpus("rotated-crop"), p = await textPage(file, 0, opts(), engines);
  await expect(retext(file, [{ page: 0, line: 0, was: "something else", text: "x" }], {}, opts(), engines)).rejects.toMatchObject({ code: "unsupported" });
  const r = await change(file, [["PAGE-MARKER", "PAGE-CHANGED"]]);
  expect((await readPdf(r.bytes))[0].text).toContain("PAGE-CHANGED");
  expect(p.lines[0].pt).toBeGreaterThan(5);
});

test("ToUnicode tables: single codes, ranges, lists, ligatures", () => {
  const m = toUnicode("2 beginbfchar <01> <0041> <02> <006600660069> endbfchar 2 beginbfrange <10> <12> <0061> <20> <21> [<0031> <D83DDE00>] endbfrange 1 beginbfchar <30> <F001> endbfchar");
  expect([m.get(1), m.get(2), m.get(0x10), m.get(0x12), m.get(0x20), m.get(0x21), m.get(0x30)]).toEqual(["A", "ffi", "a", "c", "1", "😀", undefined]);
});
