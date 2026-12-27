// Hebrew and Arabic text from PDFs: reading order for Convert, Compare and search, and boxes on the right words for Redact and Read.
import { describe, expect, it } from "vitest";
import { bidiOrder, readingOrder } from "../../src/core/bidi";
import { buildDocx, toLines, toParas, type DocxItem } from "../../src/core/docx";
import { pageText } from "../../src/core/pagetext";
import { mergeRects, wordsFromItems } from "../../src/core/pagewords";
import { layoutText, rangeRects, type TextItem } from "../../src/core/textpos";
import { detectGrid } from "../../src/core/xlsx";
import { strFromU8, unzipSync } from "fflate";

const it0 = (str: string, x: number, y: number, width: number, hasEOL = false) => ({ str, transform: [12, 0, 0, 12, x, y], width, height: 12, hasEOL });
// As LibreOffice writes it: whole runs, first run at the right.
const HE = [
  it0("שלום דנה כהן", 483.6, 800, 69.5), it0(",", 480.2, 800, 3.3), it0("החשבון שלך", 413.7, 800, 63.5), it0("12345678", 356.9, 800, 53.4),
  it0("נסגר ביום ראשון והכתובת", 224.7, 800, 129.4), it0("dana@example.com", 98.1, 800, 123.1), it0("עודכנה", 59.8, 800, 35.5), it0(".", 56.7, 800, 3, true),
];
const HE_TEXT = "שלום דנה כהן, החשבון שלך 12345678 נסגר ביום ראשון והכתובת dana@example.com עודכנה.";
// As Chrome prints it: pieces from left to right, letters in their shaped forms.
const AR = [
  it0("١٢٣", 367.5, 742, 40), it0(" ", 407.8, 742, 7), it0("\ufee2", 414.8, 742, 17.8), it0("\ufed7", 432.6, 742, 12.9), it0("\u0631\u0629 \u0631", 445.5, 742, 40.7),
  it0("\ufeee", 486.2, 742, 14.1), it0("\ufe97", 500.4, 742, 9.7), it0("\ufe8e", 510.1, 742, 8.6), it0("\ufed3", 518.6, 742, 13.6, true),
];

describe("reading order of Hebrew and Arabic", () => {
  it("going to page order and back gives the text again", () => {
    for (const [s, rtl] of [[HE_TEXT, true], ["Invoice for דנה כהן, total 40.", false], ["מחיר 1,250.50 ש״ח (כולל VAT 17%)", true], ["plain English", false]] as const) {
      const chars = s.split("");
      const page = bidiOrder(chars, rtl).map((i) => chars[i]);
      expect(bidiOrder(page, rtl).map((i) => page[i]).join("")).toBe(s);
    }
  });
  it("a line of runs, in whichever order the program wrote them", () => {
    expect(pageText(HE)).toBe(HE_TEXT);
    const byX = [...HE].sort((a, b) => a.transform[4] - b.transform[4]).map((x, i, l) => ({ ...x, hasEOL: i === l.length - 1 }));
    expect(pageText(byX)).toBe(HE_TEXT);
  });
  it("Arabic printed from Chrome: order, plain letters and the number", () => {
    expect(pageText(AR)).toBe("فاتورة رقم ١٢٣");
  });
  it("a Hebrew name inside an English sentence", () => {
    expect(pageText([it0("Invoice for", 56.8, 732, 52.9), it0(" ", 109.7, 732, 3.2), it0("דנה כהן", 113, 732, 38.8), it0(", total 40.", 151.6, 732, 45.3, true)])).toBe("Invoice for דנה כהן, total 40.");
  });
  it("lines without right-to-left text are the same objects as before", () => {
    const plain = [it0("Two", 200, 700, 20), it0("One", 10, 700, 20, true)];
    expect(readingOrder(plain)).toBe(plain);
    const mixed = [...plain, ...HE];
    expect(readingOrder(mixed).slice(0, 2)).toEqual(plain);
  });
  it("Word, with the right-to-left marks Word needs, and Excel", () => {
    const paras = toParas(toLines(HE as DocxItem[]), true);
    expect(paras.map((p) => p.runs.map((r) => r.text).join(""))).toEqual([HE_TEXT]);
    const xml = strFromU8(unzipSync(buildDocx([paras]))["word/document.xml"]);
    expect(xml).toMatch(/<w:pPr><w:bidi\/><\/w:pPr><w:r><w:rPr><w:rtl\/><\/w:rPr>/);
    expect(strFromU8(unzipSync(buildDocx([toParas(toLines([it0("Hi", 10, 10, 9)]), true)]))["word/document.xml"])).not.toMatch(/bidi|rtl/);
    expect(detectGrid([it0("דנה כהן", 300, 700, 40), it0("שלום", 344, 700, 25), it0("40", 100, 700, 12), it0("משה לוי", 300, 680, 40), it0("55", 100, 680, 12)])).toEqual([["40", "שלום דנה כהן"], ["55", "משה לוי"]]);
  });
  it("wrapped right-to-left lines join into one paragraph", () => {
    const lines = toLines([it0("זו שורה ראשונה ארוכה", 100, 700, 400, true), it0("וזו השנייה", 380, 686, 120, true)] as DocxItem[]);
    expect(toParas(lines, true)).toHaveLength(1);
  });
});

describe("boxes on right-to-left words", () => {
  const W = 600, H = 842;
  const pt = layoutText(HE as TextItem[], [1, 0, 0, -1, 0, H], W, H);
  const boxOf = (word: string) => {
    const i = pt.text.indexOf(word);
    expect(i).toBeGreaterThanOrEqual(0);
    const [r, ...more] = rangeRects(pt, i, i + word.length);
    expect(more).toHaveLength(0);
    return [r.x * W, (r.x + r.w) * W];
  };
  it("the first word of a run is at its right end, the last at its left end", () => {
    const pad = 0.3 * 12, per = 69.5 / 12;
    const near = (got: number[], a: number, b: number) => { expect(got[0]).toBeCloseTo(a - pad, 1); expect(got[1]).toBeCloseTo(b + pad, 1); };
    near(boxOf("שלום"), 553.1 - 4 * per, 553.1);
    near(boxOf("דנה"), 553.1 - 8 * per, 553.1 - 5 * per);
    near(boxOf("כהן"), 483.6, 483.6 + 3 * per);
    near(boxOf("12345678"), 356.9, 410.3);
  });
  it("Compare's words carry the same boxes", () => {
    const w = wordsFromItems(HE);
    expect(w.map((x) => x.text).join(" ")).toBe(HE_TEXT);
    const first = w[0].rects[0];
    expect(first[2]).toBeCloseTo(553.1, 1);
    expect(mergeRects(w.slice(0, 2).flatMap((x) => x.rects))).toHaveLength(1);
  });
});
