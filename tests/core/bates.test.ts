import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { affixError, batesCsv, batesFormat, batesRanges, batesText, csvCell, rangeName, safeName, span } from "../../src/core/bates";

const B = { prefix: "ABC", suffix: "", digits: 6, start: 1 };

describe("Bates helpers (D45)", () => {
  it("text, format and ranges across files", () => {
    expect(batesText(B, 7)).toBe("ABC000007");
    expect(batesText({ ...B, suffix: "-C", digits: 2 }, 123)).toBe("ABC123-C");
    expect(batesFormat({ ...B, suffix: "!" })).toBe("ABC{n}!");
    expect(batesRanges([10, 0, 3], 1)).toEqual([{ first: 1, last: 10, pages: 10 }, { first: 11, last: 10, pages: 0 }, { first: 11, last: 13, pages: 3 }]);
    expect(span(batesRanges([10, 0, 3], 1))).toEqual({ first: 1, last: 13 });
    expect(span(batesRanges([0, 0], 5))).toBeNull();
  });
  it("ranges never overlap and never leave a gap", () => {
    fc.assert(fc.property(fc.array(fc.integer({ min: 0, max: 500 }), { maxLength: 30 }), fc.integer({ min: 0, max: 1e9 }), (counts, start) => {
      const rs = batesRanges(counts, start);
      let next = start;
      for (const r of rs) { expect(r.first).toBe(next); expect(r.last - r.first + 1).toBe(r.pages); next = r.last + 1; }
    }));
  });
  it("prefix and suffix checks", () => {
    expect(affixError("ABC")).toBe("");
    expect(affixError("A{n}")).toMatch(/\{/);
    expect(affixError("x".repeat(41))).toMatch(/40/);
  });
  it("file names: range, one page, unsafe characters", () => {
    expect(rangeName(B, { first: 1, last: 10, pages: 10 })).toBe("ABC000001-ABC000010.pdf");
    expect(rangeName(B, { first: 7, last: 7, pages: 1 })).toBe("ABC000007.pdf");
    expect(rangeName(B, { first: 7, last: 6, pages: 0 })).toBeNull();
    expect(rangeName({ ...B, prefix: "A/B:" }, { first: 1, last: 2, pages: 2 })).toBe("A_B_000001-A_B_000002.pdf");
    expect(safeName(" ..\u0001x?. ")).toBe("_x_");
    expect(safeName("...")).toBe("file");
  });
  it("CSV: quoted, formulas defused, BOM and CRLF", () => {
    expect(csvCell('a"b')).toBe('"a""b"');
    expect(csvCell("=HYPERLINK(1)")).toBe(`"'=HYPERLINK(1)"`);
    expect(csvCell("+1")).toBe(`"'+1"`);
    expect(csvCell("@x")).toBe(`"'@x"`);
    expect(csvCell(-3)).toBe('"-3"'); // numbers are numbers
    const csv = batesCsv([{ file: "a.pdf", saved: "ABC000001-ABC000002.pdf", first: "ABC000001", last: "ABC000002", pages: 2 }]);
    expect(csv.startsWith("\uFEFF\"File\",")).toBe(true);
    expect(csv.split("\r\n")).toEqual(['\uFEFF"File","Saved as","First number","Last number","Pages numbered"', '"a.pdf","ABC000001-ABC000002.pdf","ABC000001","ABC000002","2"', ""]);
  });
});
