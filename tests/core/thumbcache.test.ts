import { describe, expect, it } from "vitest";
import { BitmapLru, thumbKey } from "../../src/core/thumbcache";

const bmp = (w = 10, h = 10) => ({ width: w, height: h, closed: false, close() { this.closed = true; } });

describe("BitmapLru", () => {
  it("evicts the least recently used by bytes and closes it", () => {
    const l = new BitmapLru<ReturnType<typeof bmp>>(800); // two 10x10 bitmaps (400 B each)
    const a = bmp(), b = bmp(), c = bmp();
    l.put("a", a); l.put("b", b);
    l.get("a"); // b is now the oldest
    l.put("c", c);
    expect(l.get("b")).toBeUndefined();
    expect(b.closed).toBe(true);
    expect(a.closed).toBe(false);
    expect(l.bytes).toBe(800);
  });
  it("replacing a key closes the old bitmap; one that never fits is closed", () => {
    const l = new BitmapLru<ReturnType<typeof bmp>>(500);
    const a = bmp(), a2 = bmp(), big = bmp(20, 20);
    l.put("a", a); l.put("a", a2);
    expect(a.closed).toBe(true);
    l.put("big", big);
    expect(big.closed).toBe(true);
    expect(l.size).toBe(1);
  });
  it("dropWhere clears stale revisions", () => {
    const l = new BitmapLru<ReturnType<typeof bmp>>(10_000);
    const old = bmp();
    l.put(thumbKey(1, 0, 1, 0, "M"), old); l.put(thumbKey(1, 1, 1, 0, "M"), bmp());
    l.dropWhere((k) => k.startsWith("1.") && !k.startsWith("1.1|"));
    expect(old.closed).toBe(true);
    expect(l.size).toBe(1);
  });
});
