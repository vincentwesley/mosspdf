import { describe, expect, it } from "vitest";
import { charAt, dragRange, excerpt, lineRuns, passageRects, simplify } from "../../src/core/annot";
import { layoutText, type TextItem } from "../../src/core/textpos";

// Two lines of text on a 600 x 800 page (viewport transform flips y: top-left origin).
const vt = [1, 0, 0, -1, 0, 800];
const items: TextItem[] = [
  { str: "Hello brave", transform: [10, 0, 0, 10, 50, 700], width: 60, hasEOL: true },
  { str: "new world", transform: [10, 0, 0, 10, 50, 680], width: 50 },
];
const pt = layoutText(items, vt, 600, 800);

describe("lineRuns", () => {
  it("joins boxes on one line and keeps lines apart, top to bottom", () => {
    const r = lineRuns([
      { x: 0.3, y: 0.5, w: 0.1, h: 0.02 },
      { x: 0.1, y: 0.1, w: 0.1, h: 0.02 },
      { x: 0.205, y: 0.101, w: 0.1, h: 0.02 },
      { x: 0.1, y: 0.5, w: 0.1, h: 0.02 },
    ]);
    expect(r).toHaveLength(3);
    expect(r[0].x).toBeCloseTo(0.1); expect(r[0].w).toBeCloseTo(0.205);
    expect(r[1].y).toBeCloseTo(0.5); expect(r[1].x).toBeCloseTo(0.1);
    expect(r[2].x).toBeCloseTo(0.3);
  });
  it("drops empty boxes", () => expect(lineRuns([{ x: 0, y: 0, w: 0, h: 0.1 }])).toEqual([]));
});

describe("dragRange", () => {
  it("selects from the start word to the end word across lines, trimmed", () => {
    const at = (s: string) => pt.text.indexOf(s);
    const c = (i: number) => { const r = pt.chars[i].r!; return [r.x + r.w / 2, r.y + r.h / 2] as [number, number]; };
    const d = dragRange(pt, c(at("brave")), c(at("world") + 2))!;
    expect(d.text).toBe("brave\nnew wor");
    const rects = passageRects(pt, d.start, d.end);
    expect(rects).toHaveLength(2);
    expect(rects[0].y).toBeLessThan(rects[1].y);
  });
  it("a point in the margin picks its own line", () => {
    const line2 = pt.chars[pt.text.indexOf("new")].r!;
    expect(pt.text[charAt(pt, 0.01, line2.y + line2.h / 2)]).toBe("n");
  });
  it("is null on a page without text", () => {
    expect(dragRange(layoutText([], vt, 600, 800), [0.1, 0.1], [0.5, 0.5])).toBeNull();
  });
});

describe("simplify and excerpt", () => {
  it("keeps the ends and the corners of a stroke", () => {
    const pts: [number, number][] = [[0, 0], [0.1, 0.0001], [0.2, 0], [0.3, 0], [0.3, 0.1], [0.3, 0.2]];
    expect(simplify(pts, 0.001)).toEqual([[0, 0], [0.3, 0], [0.3, 0.2]]);
    expect(simplify([[0.5, 0.5]], 0.01)).toEqual([[0.5, 0.5]]);
  });
  it("cuts long text at a word", () => {
    expect(excerpt("  a   b  ")).toBe("a b");
    expect(excerpt("one two three four five six seven", 20)).toBe("one two three four…");
  });
});
