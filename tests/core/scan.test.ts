import { describe, expect, it } from "vitest";
import { apply, area, cleanUp, convex, findPage, homography, luminance, order, otsu, pageSize, warp, type Pt, type Quad } from "../../src/core/scan";

/** A grey picture: `bg` everywhere, `fg` inside the polygon q, with a few dark "text" lines inside. */
function photo(w: number, h: number, q: Quad, bg = 60, fg = 230, text = true): Uint8Array {
  const g = new Uint8Array(w * h).fill(bg);
  const inside = (x: number, y: number) => {
    let s = 0;
    for (let i = 0; i < 4; i++) {
      const a = q[i], b = q[(i + 1) % 4];
      const z = (b.x - a.x) * (y - a.y) - (b.y - a.y) * (x - a.x);
      if (s && Math.sign(z) !== s) return false;
      s = Math.sign(z) || s;
    }
    return true;
  };
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (inside(x + 0.5, y + 0.5)) g[y * w + x] = fg;
  if (text) {
    const m = homography(100, 140, q);
    for (let ty = 20; ty < 130; ty += 12)
      for (let tx = 15; tx < 85; tx += 0.5) {
        const p = apply(m, tx, ty);
        const i = Math.round(p.y) * w + Math.round(p.x);
        if (i >= 0 && i < g.length) g[i] = 20;
      }
  }
  return g;
}

const near = (a: Pt, b: Pt, tol: number) => Math.hypot(a.x - b.x, a.y - b.y) <= tol;

describe("order and shape helpers", () => {
  it("puts corners in reading order whatever order they come in", () => {
    const q = order([{ x: 90, y: 95 }, { x: 10, y: 5 }, { x: 12, y: 88 }, { x: 95, y: 8 }]);
    expect(q).toEqual([{ x: 10, y: 5 }, { x: 95, y: 8 }, { x: 90, y: 95 }, { x: 12, y: 88 }]);
    expect(area(q)).toBeGreaterThan(0);
    expect(convex(q)).toBe(true);
    expect(convex([{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 2, y: 2 }, { x: 0, y: 10 }])).toBe(false);
  });

  it("otsu splits two groups between them", () => {
    const g = new Uint8Array(100);
    g.fill(40, 0, 50);
    g.fill(210, 50);
    const t = otsu(g);
    expect(t).toBeGreaterThanOrEqual(40);
    expect(t).toBeLessThan(210);
  });
});

describe("findPage", () => {
  it("finds a straight page on a dark table", () => {
    const q: Quad = [{ x: 40, y: 30 }, { x: 200, y: 30 }, { x: 200, y: 250 }, { x: 40, y: 250 }];
    const got = findPage(photo(256, 290, q), 256, 290)!;
    expect(got).not.toBeNull();
    got.forEach((p, i) => expect(near(p, q[i], 3)).toBe(true));
  });

  it("finds a tilted page, in reading order", () => {
    const q: Quad = [{ x: 70, y: 20 }, { x: 230, y: 60 }, { x: 190, y: 270 }, { x: 25, y: 225 }];
    const got = findPage(photo(256, 290, q), 256, 290)!;
    expect(got).not.toBeNull();
    got.forEach((p, i) => expect(near(p, q[i], 4)).toBe(true));
  });

  it("finds a page seen at an angle (a trapezium)", () => {
    const q: Quad = [{ x: 80, y: 40 }, { x: 180, y: 40 }, { x: 230, y: 260 }, { x: 25, y: 260 }];
    const got = findPage(photo(256, 290, q), 256, 290)!;
    got.forEach((p, i) => expect(near(p, q[i], 4)).toBe(true));
  });

  it("returns null when nothing page-like stands out", () => {
    expect(findPage(new Uint8Array(200 * 200).fill(128), 200, 200)).toBeNull(); // flat
    const all: Quad = [{ x: 0, y: 0 }, { x: 200, y: 0 }, { x: 200, y: 200 }, { x: 0, y: 200 }];
    expect(findPage(photo(200, 200, all, 60, 230, false), 200, 200)).toBeNull(); // all page
    const tiny: Quad = [{ x: 90, y: 90 }, { x: 110, y: 90 }, { x: 110, y: 110 }, { x: 90, y: 110 }];
    expect(findPage(photo(200, 200, tiny, 60, 230, false), 200, 200)).toBeNull(); // too small
    const faint: Quad = [{ x: 30, y: 30 }, { x: 170, y: 30 }, { x: 170, y: 170 }, { x: 30, y: 170 }];
    expect(findPage(photo(200, 200, faint, 120, 135, false), 200, 200)).toBeNull(); // no contrast
    expect(findPage(new Uint8Array(16), 4, 4)).toBeNull();
  });
});

describe("homography and warp", () => {
  it("maps the rectangle's corners onto the quad", () => {
    const q: Quad = [{ x: 12, y: 7 }, { x: 300, y: 40 }, { x: 280, y: 410 }, { x: 5, y: 380 }];
    const m = homography(200, 300, q);
    [[0, 0], [200, 0], [200, 300], [0, 300]].forEach(([x, y], i) => {
      const p = apply(m, x, y);
      expect(p.x).toBeCloseTo(q[i].x, 6);
      expect(p.y).toBeCloseTo(q[i].y, 6);
    });
  });

  it("throws on corners that don't make a shape", () => {
    expect(() => homography(10, 10, [{ x: 0, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 0 }])).toThrow();
  });

  it("straightens a tilted page into a white rectangle", () => {
    const w = 256, h = 290;
    const q: Quad = [{ x: 70, y: 20 }, { x: 230, y: 60 }, { x: 190, y: 270 }, { x: 25, y: 225 }];
    const g = photo(w, h, q, 60, 230, false);
    const rgba = new Uint8ClampedArray(w * h * 4);
    g.forEach((v, i) => { rgba[i * 4] = rgba[i * 4 + 1] = rgba[i * 4 + 2] = v; rgba[i * 4 + 3] = 255; });
    const size = pageSize(q, 1000);
    const out = warp(rgba, w, h, q, size.w, size.h);
    // everything but a 2-pixel rim is paper
    let dark = 0;
    for (let y = 2; y < size.h - 2; y++) for (let x = 2; x < size.w - 2; x++) if (out[(y * size.w + x) * 4] < 200) dark++;
    expect(dark).toBe(0);
    expect(out[3]).toBe(255);
  });

  it("pageSize averages opposite sides and caps the long side", () => {
    const q: Quad = [{ x: 0, y: 0 }, { x: 400, y: 0 }, { x: 400, y: 800 }, { x: 0, y: 800 }];
    expect(pageSize(q, 2000)).toEqual({ w: 400, h: 800 });
    expect(pageSize(q, 400)).toEqual({ w: 200, h: 400 });
  });
});

describe("cleanUp", () => {
  const page = (w: number, h: number, f: (x: number, y: number) => number) => {
    const px = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = (y * w + x) * 4; px[i] = px[i + 1] = px[i + 2] = f(x, y); px[i + 3] = 255; }
    return px;
  };

  it("black and white keeps ink and drops a shadow", () => {
    const w = 120, h = 120;
    // paper 220 fading to 110 on the right (a shadow); ink lines 40 darker than the paper around them
    const px = page(w, h, (x, y) => { const paper = 220 - x * 0.9; return y % 20 === 10 && x % 30 > 5 ? paper - 60 : paper; });
    cleanUp(px, w, h, "bw");
    const g = luminance(px, w, h);
    expect(g[5 * w + 110]).toBe(255); // shadowed paper is white
    expect(g[10 * w + 100]).toBe(0); // ink in the shadow is black
    expect(g[10 * w + 10]).toBe(0);
    expect([...g].every((v) => v === 0 || v === 255)).toBe(true);
  });

  it("grey evens out the light across the page", () => {
    const w = 100, h = 100;
    const px = page(w, h, (x) => 220 - x);
    cleanUp(px, w, h, "grey");
    const g = luminance(px, w, h);
    expect(Math.abs(g[50 * w + 10] - g[50 * w + 90])).toBeLessThan(25);
  });

  it("colour stretches a dim photo to full range and leaves a flat one", () => {
    const w = 50, h = 50;
    const px = page(w, h, (x) => 80 + x * 2); // 80..178
    cleanUp(px, w, h, "colour");
    const g = luminance(px, w, h);
    expect(Math.max(...g)).toBeGreaterThan(245);
    expect(Math.min(...g)).toBeLessThan(10);
    const flat = page(w, h, () => 128);
    cleanUp(flat, w, h, "colour");
    expect(flat[0]).toBe(128);
  });
});
