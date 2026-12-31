import { describe, expect, it } from "vitest";
import { numbering, numeral, roman, type NumLevel, type NumList } from "../../src/core/wordnum";

const lv = (fmt: string, text: string | null, start = 1, legal = false): NumLevel => ({ fmt, text, start, legal });
const list = (abs: string, levels: NumLevel[], restart: [number, number][] = []): NumList => ({ abs, levels: new Map(levels.map((l, i) => [i, l])), restart: new Map(restart) });

describe("numbers the way Word counts", () => {
  it("writes each format, and doubles letters after z", () => {
    expect([1, 26, 27, 28, 53].map((n) => numeral(n, "lowerLetter"))).toEqual(["a", "z", "aa", "bb", "aaa"]);
    expect([roman(4), roman(1999), numeral(9, "lowerRoman"), numeral(3, "decimalZero"), numeral(2, "upperLetter"), numeral(0, "upperRoman")]).toEqual(["IV", "MCMXCIX", "ix", "03", "B", "0"]);
  });
  it("numbers clauses over several levels, starting deeper ones again", () => {
    const next = numbering(new Map([["1", list("a", [lv("decimal", "%1."), lv("decimal", "%1.%2"), lv("lowerLetter", "(%3)")])]]));
    expect(([["1", 0], ["1", 1], ["1", 1], ["1", 2], ["1", 2], ["1", 0], ["1", 1], ["1", 2]] as [string, number][]).map(([l, d]) => next(l, d).mark)).toEqual(["1.", "1.1", "1.2", "(a)", "(b)", "2.", "2.1", "(a)"]);
  });
  it("goes on over lists made from one definition, unless one starts again", () => {
    const def = [lv("decimal", "%1)")];
    const next = numbering(new Map([["1", list("a", def)], ["2", list("a", def)], ["3", list("a", def, [[0, 5]])], ["4", list("b", def)]]));
    expect(["1", "1", "2", "3", "3", "4"].map((l) => next(l, 0).mark)).toEqual(["1)", "2)", "3)", "5)", "6)", "1)"]);
  });
  it("copes with skipped levels, legal style, a start number, no pattern and unknown lists", () => {
    const next = numbering(new Map([["1", list("a", [lv("upperRoman", "Article %1"), lv("decimal", "%1.%2", 1, true)])], ["2", list("b", [lv("decimal", null, 4)])], ["3", list("c", [lv("none", "")])]]));
    expect([next("1", 1).mark, next("1", 0).mark, next("1", 1).mark]).toEqual(["1.1", "Article II", "2.1"]);
    expect([next("2", 0).mark, next("2", 0).mark]).toEqual(["4.", "5."]);
    expect(next("3", 0)).toEqual({ mark: "", bullet: false });
    expect(next("99", 0)).toEqual({ mark: "\u2022", bullet: true });
  });
});
