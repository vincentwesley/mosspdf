import { describe, expect, it } from "vitest";
import { autoScrollSpeed, insertionIndex, moveTo, previewPositions, reorder, type Rect } from "../../src/ui/dropmath";

const grid = (n: number, cols: number): Rect[] => Array.from({ length: n }, (_, i) => ({ x: (i % cols) * 110, y: Math.floor(i / cols) * 160, w: 100, h: 150 }));
const list = (n: number): Rect[] => Array.from({ length: n }, (_, i) => ({ x: 0, y: i * 60, w: 400, h: 50 }));

describe("insertionIndex", () => {
  it("picks the nearest gap in a grid", () => {
    const g = grid(6, 3);
    expect(insertionIndex(g, 5, 70)).toBe(0); // left edge of row 1
    expect(insertionIndex(g, 105, 70)).toBe(1); // between 0 and 1
    expect(insertionIndex(g, 330, 70)).toBe(3); // right end of row 1 (same gap as start of row 2)
    expect(insertionIndex(g, 5, 230)).toBe(3); // start of row 2
    expect(insertionIndex(g, 330, 230)).toBe(6); // end
  });
  it("uses the vertical midpoint in a single column", () => {
    const l = list(4);
    expect(insertionIndex(l, 10, 5)).toBe(0);
    expect(insertionIndex(l, 10, 100)).toBe(2);
    expect(insertionIndex(l, 10, 900)).toBe(4);
  });
  it("handles nothing to drop among", () => expect(insertionIndex([], 1, 1)).toBe(0));
});

describe("reorder and moveTo", () => {
  it("keeps dragged items together in their old order", () => {
    expect(reorder([0, 1, 2, 3, 4], [1, 3], 0)).toEqual([1, 3, 0, 2, 4]);
    expect(reorder([0, 1, 2, 3, 4], [1, 3], 3)).toEqual([0, 2, 4, 1, 3]);
    expect(reorder([0, 1, 2], [0], 0)).toEqual([0, 1, 2]);
  });
  it("moves to a 1-based position, clamped", () => {
    expect(moveTo(["a", "b", "c", "d"], [0], 3)).toEqual(["b", "c", "a", "d"]);
    expect(moveTo(["a", "b", "c", "d"], [3], 1)).toEqual(["d", "a", "b", "c"]);
    expect(moveTo(["a", "b", "c", "d"], [0, 1], 99)).toEqual(["c", "d", "a", "b"]);
    expect(moveTo(["a", "b", "c", "d"], [2], -4)).toEqual(["c", "a", "b", "d"]);
  });
});

describe("previewPositions", () => {
  it("slides grid cards into the slots of the new order", () => {
    const g = grid(4, 2);
    const p = previewPositions(g, [3], 0); // 3 goes first: 0->slot1, 1->slot2, 2->slot3, 3->slot0
    expect(p[3]).toEqual({ x: 0, y: 0 });
    expect(p[0]).toEqual({ x: 110, y: 0 });
    expect(p[2]).toEqual({ x: 110, y: 160 });
  });
  it("stacks list rows of different heights", () => {
    const l: Rect[] = [{ x: 0, y: 0, w: 9, h: 50 }, { x: 0, y: 60, w: 9, h: 100 }, { x: 0, y: 170, w: 9, h: 30 }];
    const p = previewPositions(l, [2], 0);
    expect(p.map((q) => q.y)).toEqual([40, 100, 0]);
  });
});

describe("autoScrollSpeed", () => {
  it("is still in the middle and scales toward the edges", () => {
    expect(autoScrollSpeed(400, 800)).toBe(0);
    expect(autoScrollSpeed(45, 800)).toBeCloseTo(-12);
    expect(autoScrollSpeed(-20, 800)).toBe(-24);
    expect(autoScrollSpeed(800, 800)).toBeGreaterThan(autoScrollSpeed(760, 800));
    expect(autoScrollSpeed(900, 800)).toBe(24);
  });
});
