import { describe, expect, it } from "vitest";
import { splitBlanks } from "../../src/ops/assemble";
import type { PageSpec } from "../../src/ops/types";
import { insertAfterSelected, shownSize } from "../../src/ui/gridlogic";
import { presetOf } from "../../src/tools/aliases";

describe("insertAfterSelected", () => {
  const sel = (s: number[]) => (x: number) => s.includes(x);
  const make = (x: number) => x * 10;
  it("puts one after each selected item", () => expect(insertAfterSelected([1, 2, 3], sel([1, 3]), make)).toEqual([1, 10, 2, 3, 30]));
  it("goes to the end when nothing is selected", () => expect(insertAfterSelected([1, 2, 3], sel([]), make)).toEqual([1, 2, 3, 30]));
  it("leaves an empty list alone", () => expect(insertAfterSelected([], sel([]), make)).toEqual([]));
});

describe("shownSize", () => {
  it("swaps the sides for a quarter turn", () => {
    expect(shownSize({ w: 100, h: 200 }, 0, 90)).toEqual({ w: 200, h: 100 });
    expect(shownSize({ w: 100, h: 200 }, 90, 90)).toEqual({ w: 100, h: 200 });
    expect(shownSize({ w: 100, h: 200 }, 0, 270)).toEqual({ w: 200, h: 100 });
  });
});

describe("splitBlanks", () => {
  it("separates real pages from blank ones and keeps the blanks' final places", () => {
    const real = (page: number): PageSpec => ({ source: 0, page, rotate: 0 });
    const blank: PageSpec = { source: 0, page: 0, rotate: 0, blank: { w: 10, h: 20 } };
    const r = splitBlanks([real(0), blank, real(1), blank]);
    expect(r.real).toHaveLength(2);
    expect(r.blanks).toEqual([{ at: 1, w: 10, h: 20 }, { at: 3, w: 10, h: 20 }]);
  });
});

describe("presetOf", () => {
  const q = (s: string) => new URLSearchParams(s);
  it("takes a listed value", () => expect(presetOf(q("to=xlsx"), "to", ["docx", "xlsx"], "docx")).toBe("xlsx"));
  it("falls back on anything else", () => {
    expect(presetOf(q("to=evil"), "to", ["docx", "xlsx"], "docx")).toBe("docx");
    expect(presetOf(q(""), "do", ["add", "remove"], "add")).toBe("add");
    expect(presetOf(q("to=toString"), "to", ["docx"], "docx")).toBe("docx");
  });
});
