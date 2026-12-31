// Phone scan, pure parts: find a page in a photo, straighten it, clean it up. No DOM, so the tests run in Node.
// Points are in pixels of the picture they were found in; the UI keeps them as fractions (0..1) so one set of corners
// serves the small preview and the full-size picture.

export interface Pt { x: number; y: number }
/** Corners in reading order: top-left, top-right, bottom-right, bottom-left. */
export type Quad = [Pt, Pt, Pt, Pt];

export type CleanUp = "colour" | "grey" | "bw";

/** Grey value (0..255) of each pixel of an RGBA buffer. */
export function luminance(rgba: Uint8ClampedArray | Uint8Array, w: number, h: number): Uint8Array {
  const out = new Uint8Array(w * h);
  for (let i = 0, j = 0; i < out.length; i++, j += 4) out[i] = (rgba[j] * 77 + rgba[j + 1] * 150 + rgba[j + 2] * 29) >> 8;
  return out;
}

/** Otsu's threshold of a grey picture: the cut that best splits it into two groups. */
export function otsu(grey: Uint8Array): number {
  const hist = new Float64Array(256);
  for (const v of grey) hist[v]++;
  const n = grey.length;
  let sum = 0;
  for (let i = 0; i < 256; i++) sum += i * hist[i];
  let wB = 0, sumB = 0, best = 0, cut = 127;
  for (let t = 0; t < 256; t++) {
    wB += hist[t];
    if (!wB) continue;
    const wF = n - wB;
    if (!wF) break;
    sumB += t * hist[t];
    const mB = sumB / wB, mF = (sum - sumB) / wF;
    const between = wB * wF * (mB - mF) * (mB - mF);
    if (between > best) { best = between; cut = t; }
  }
  return cut;
}

/** Signed area of a polygon (positive when clockwise in screen coordinates). */
export function area(q: readonly Pt[]): number {
  let s = 0;
  for (let i = 0; i < q.length; i++) {
    const a = q[i], b = q[(i + 1) % q.length];
    s += a.x * b.y - b.x * a.y;
  }
  return s / 2;
}

/** Puts four points in reading order (top-left, top-right, bottom-right, bottom-left) around their centre. */
export function order(pts: readonly Pt[]): Quad {
  const cx = pts.reduce((s, p) => s + p.x, 0) / pts.length;
  const cy = pts.reduce((s, p) => s + p.y, 0) / pts.length;
  const by = [...pts].sort((a, b) => Math.atan2(a.y - cy, a.x - cx) - Math.atan2(b.y - cy, b.x - cx)); // clockwise from the left
  // the angle sort starts near -180°; rotate so the point with the smallest x+y (top-left) comes first
  let k = 0;
  for (let i = 1; i < 4; i++) if (by[i].x + by[i].y < by[k].x + by[k].y) k = i;
  return [0, 1, 2, 3].map((i) => by[(k + i) % 4]) as Quad;
}

/** The biggest group of touching pixels where `on[i]` is set (4-neighbour), as a mask. */
function biggestBlob(on: Uint8Array, w: number, h: number): { mask: Uint8Array; size: number } {
  const label = new Int32Array(w * h);
  const stack = new Int32Array(w * h);
  let best = 0, bestId = 0, id = 0;
  for (let s = 0; s < on.length; s++) {
    if (!on[s] || label[s]) continue;
    id++;
    let top = 0, size = 0;
    stack[top++] = s;
    label[s] = id;
    while (top) {
      const p = stack[--top];
      size++;
      const x = p % w;
      if (x > 0 && on[p - 1] && !label[p - 1]) { label[p - 1] = id; stack[top++] = p - 1; }
      if (x < w - 1 && on[p + 1] && !label[p + 1]) { label[p + 1] = id; stack[top++] = p + 1; }
      if (p >= w && on[p - w] && !label[p - w]) { label[p - w] = id; stack[top++] = p - w; }
      if (p + w < on.length && on[p + w] && !label[p + w]) { label[p + w] = id; stack[top++] = p + w; }
    }
    if (size > best) { best = size; bestId = id; }
  }
  const mask = new Uint8Array(w * h);
  if (bestId) for (let i = 0; i < mask.length; i++) mask[i] = label[i] === bestId ? 1 : 0;
  return { mask, size: best };
}

/** The four corners of a filled shape: of every turn of the diagonals (3° steps), the one whose four extreme points span the biggest area. */
export function cornersOf(mask: Uint8Array, w: number, h: number): Quad | null {
  // only the outline matters: pixels with an empty neighbour (or on the picture's edge)
  const xs: number[] = [], ys: number[] = [];
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (!mask[i]) continue;
      if (x === 0 || y === 0 || x === w - 1 || y === h - 1 || !mask[i - 1] || !mask[i + 1] || !mask[i - w] || !mask[i + w]) { xs.push(x); ys.push(y); }
    }
  if (xs.length < 4) return null;
  let best: Quad | null = null, bestArea = 0;
  for (let deg = 0; deg < 90; deg += 3) {
    const a = (deg * Math.PI) / 180;
    // two perpendicular diagonal directions, each read both ways
    const u = { x: Math.cos(a + Math.PI / 4), y: Math.sin(a + Math.PI / 4) };
    const v = { x: -u.y, y: u.x };
    let uMin = Infinity, uMax = -Infinity, vMin = Infinity, vMax = -Infinity;
    let iuMin = 0, iuMax = 0, ivMin = 0, ivMax = 0;
    for (let i = 0; i < xs.length; i++) {
      const du = xs[i] * u.x + ys[i] * u.y, dv = xs[i] * v.x + ys[i] * v.y;
      if (du < uMin) { uMin = du; iuMin = i; }
      if (du > uMax) { uMax = du; iuMax = i; }
      if (dv < vMin) { vMin = dv; ivMin = i; }
      if (dv > vMax) { vMax = dv; ivMax = i; }
    }
    const pts = [iuMin, ivMax, iuMax, ivMin].map((i) => ({ x: xs[i], y: ys[i] }));
    const ar = Math.abs(area(pts));
    if (ar > bestArea) { bestArea = ar; best = order(pts); }
  }
  return best;
}

/** Finds a sheet of paper in a small grey picture (about 256 pixels across): the biggest bright patch, separated from a darker
 * background. Returns its corners, or null when nothing page-like stands out (the photo is all page, or all background). */
export function findPage(grey: Uint8Array, w: number, h: number): Quad | null {
  if (w < 8 || h < 8) return null;
  const cut = otsu(grey);
  // paper must be clearly brighter than what's around it
  let lo = 0, hi = 0, nLo = 0, nHi = 0;
  for (const g of grey) if (g > cut) { hi += g; nHi++; } else { lo += g; nLo++; }
  if (!nLo || !nHi || hi / nHi - lo / nLo < 30) return null;
  const on = new Uint8Array(w * h);
  for (let i = 0; i < on.length; i++) on[i] = grey[i] > cut ? 1 : 0;
  // fill dark specks inside the page (text, lines) so they don't break it up: a dark pixel with bright on all four sides within r
  const r = Math.max(2, Math.round(Math.min(w, h) / 40));
  const filled = on.slice();
  for (let y = r; y < h - r; y++)
    for (let x = r; x < w - r; x++) {
      const i = y * w + x;
      if (!on[i] && on[i - r] && on[i + r] && on[i - r * w] && on[i + r * w]) filled[i] = 1;
    }
  const { mask, size } = biggestBlob(filled, w, h);
  const total = w * h;
  if (size < total * 0.12 || size > total * 0.985) return null;
  const q = cornersOf(mask, w, h);
  if (!q) return null;
  const a = Math.abs(area(q));
  // a page fills most of its outline; a blob that is mostly holes or a thin strip is not a page
  if (a < total * 0.1 || size < a * 0.8) return null;
  if (!convex(q)) return null;
  return q;
}

/** All four turns of the outline go the same way. */
export function convex(q: readonly Pt[]): boolean {
  let sign = 0;
  for (let i = 0; i < 4; i++) {
    const a = q[i], b = q[(i + 1) % 4], c = q[(i + 2) % 4];
    const z = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x);
    if (Math.abs(z) < 1e-9) return false;
    const s = Math.sign(z);
    if (sign && s !== sign) return false;
    sign = s;
  }
  return true;
}

const dist = (a: Pt, b: Pt) => Math.hypot(a.x - b.x, a.y - b.y);

/** Output size for a page: the average lengths of opposite sides, scaled down so the long side is at most `maxLong`. */
export function pageSize(q: Quad, maxLong: number): { w: number; h: number } {
  let w = (dist(q[0], q[1]) + dist(q[3], q[2])) / 2;
  let h = (dist(q[0], q[3]) + dist(q[1], q[2])) / 2;
  const s = Math.min(1, maxLong / Math.max(w, h));
  w = Math.max(1, Math.round(w * s));
  h = Math.max(1, Math.round(h * s));
  return { w, h };
}

/** The 3x3 matrix (row-major, last entry 1) that maps the corners of a w-by-h rectangle onto `q`. */
export function homography(w: number, h: number, q: Quad): number[] {
  const src: Pt[] = [{ x: 0, y: 0 }, { x: w, y: 0 }, { x: w, y: h }, { x: 0, y: h }];
  // 8 equations, 8 unknowns: x' = (a x + b y + c) / (g x + h y + 1), y' = (d x + e y + f) / (g x + h y + 1)
  const A: number[][] = [];
  for (let i = 0; i < 4; i++) {
    const { x, y } = src[i], X = q[i].x, Y = q[i].y;
    A.push([x, y, 1, 0, 0, 0, -x * X, -y * X, X]);
    A.push([0, 0, 0, x, y, 1, -x * Y, -y * Y, Y]);
  }
  for (let c = 0; c < 8; c++) {
    let p = c;
    for (let r = c + 1; r < 8; r++) if (Math.abs(A[r][c]) > Math.abs(A[p][c])) p = r;
    [A[c], A[p]] = [A[p], A[c]];
    const d = A[c][c];
    if (Math.abs(d) < 1e-12) throw new Error("These corners don't make a page shape.");
    for (let k = c; k < 9; k++) A[c][k] /= d;
    for (let r = 0; r < 8; r++) {
      if (r === c) continue;
      const f = A[r][c];
      if (f) for (let k = c; k < 9; k++) A[r][k] -= f * A[c][k];
    }
  }
  return [...A.map((row) => row[8]), 1];
}

export function apply(m: number[], x: number, y: number): Pt {
  const z = m[6] * x + m[7] * y + m[8];
  return { x: (m[0] * x + m[1] * y + m[2]) / z, y: (m[3] * x + m[4] * y + m[5]) / z };
}

/** Straightens the page inside `q` of an RGBA picture into a new ow-by-oh RGBA picture (bilinear sampling). */
export function warp(src: Uint8ClampedArray | Uint8Array, sw: number, sh: number, q: Quad, ow: number, oh: number): Uint8ClampedArray<ArrayBuffer> {
  const m = homography(ow, oh, q);
  const out = new Uint8ClampedArray(ow * oh * 4);
  for (let y = 0; y < oh; y++) {
    // walk the row in homogeneous coordinates: three additions per pixel
    const cy = y + 0.5;
    let X = m[0] * 0.5 + m[1] * cy + m[2], Y = m[3] * 0.5 + m[4] * cy + m[5], Z = m[6] * 0.5 + m[7] * cy + m[8];
    for (let x = 0, o = y * ow * 4; x < ow; x++, o += 4, X += m[0], Y += m[3], Z += m[6]) {
      let fx = X / Z - 0.5, fy = Y / Z - 0.5;
      fx = fx < 0 ? 0 : fx > sw - 1 ? sw - 1 : fx;
      fy = fy < 0 ? 0 : fy > sh - 1 ? sh - 1 : fy;
      const x0 = fx | 0, y0 = fy | 0;
      const x1 = x0 + 1 < sw ? x0 + 1 : x0, y1 = y0 + 1 < sh ? y0 + 1 : y0;
      const ax = fx - x0, ay = fy - y0;
      const i00 = (y0 * sw + x0) * 4, i10 = (y0 * sw + x1) * 4, i01 = (y1 * sw + x0) * 4, i11 = (y1 * sw + x1) * 4;
      for (let c = 0; c < 3; c++) {
        const top = src[i00 + c] + (src[i10 + c] - src[i00 + c]) * ax;
        const bot = src[i01 + c] + (src[i11 + c] - src[i01 + c]) * ax;
        out[o + c] = top + (bot - top) * ay;
      }
      out[o + 3] = 255;
    }
  }
  return out;
}

/** Local average of a grey picture over a (2r+1)-square window, from a summed-area table. */
function boxMean(g: Uint8Array | Float32Array, w: number, h: number, r: number): Float32Array {
  const S = new Float64Array((w + 1) * (h + 1));
  for (let y = 0; y < h; y++) {
    let row = 0;
    for (let x = 0; x < w; x++) {
      row += g[y * w + x];
      S[(y + 1) * (w + 1) + x + 1] = S[y * (w + 1) + x + 1] + row;
    }
  }
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    const y0 = Math.max(0, y - r), y1 = Math.min(h, y + r + 1);
    for (let x = 0; x < w; x++) {
      const x0 = Math.max(0, x - r), x1 = Math.min(w, x + r + 1);
      const s = S[y1 * (w + 1) + x1] - S[y0 * (w + 1) + x1] - S[y1 * (w + 1) + x0] + S[y0 * (w + 1) + x0];
      out[y * w + x] = s / ((x1 - x0) * (y1 - y0));
    }
  }
  return out;
}

/** Cleans a straightened page in place.
 * colour: stretch each channel so the paper is white and the ink dark (1st to 99th percentile).
 * grey: grey, with uneven light (a shadow across the page) divided out against the local paper brightness.
 * bw: black ink on white, each pixel compared with its neighbourhood, so shadows don't turn into black patches. */
export function cleanUp(px: Uint8ClampedArray, w: number, h: number, mode: CleanUp): void {
  const n = w * h;
  if (mode === "colour") {
    for (let c = 0; c < 3; c++) {
      const hist = new Uint32Array(256);
      for (let i = c; i < px.length; i += 4) hist[px[i]]++;
      let lo = 0, hi = 255, acc = 0;
      while (lo < 255 && (acc += hist[lo]) < n * 0.01) lo++;
      acc = 0;
      while (hi > 0 && (acc += hist[hi]) < n * 0.01) hi--;
      if (hi - lo < 32) continue; // a flat picture: leave it
      const s = 255 / (hi - lo);
      for (let i = c; i < px.length; i += 4) px[i] = (px[i] - lo) * s;
    }
    return;
  }
  const g = luminance(px, w, h);
  const r = Math.max(4, Math.round(Math.max(w, h) / 24));
  const mean = boxMean(g, w, h, r);
  if (mode === "grey") {
    // paper brightness near each pixel, from paper pixels only (ink would darken the estimate and leave a pale halo round each word)
    const paper = new Float32Array(n), weight = new Float32Array(n);
    for (let i = 0; i < n; i++) if (g[i] >= mean[i] * 0.9) { paper[i] = g[i]; weight[i] = 1; }
    const ps = boxMean(paper, w, h, r), ws = boxMean(weight, w, h, r);
    for (let i = 0, j = 0; i < n; i++, j += 4) {
      const bg = ws[i] > 0.02 ? ps[i] / ws[i] : mean[i];
      const v = Math.min(255, (g[i] / Math.max(16, bg)) * 245);
      px[j] = px[j + 1] = px[j + 2] = v;
    }
    return;
  }
  for (let i = 0, j = 0; i < n; i++, j += 4) {
    const v = g[i] < mean[i] * 0.86 && g[i] < 200 ? 0 : 255;
    px[j] = px[j + 1] = px[j + 2] = v;
  }
}

/** Corners as fractions of a w-by-h picture, and back. */
export const toFrac = (q: Quad, w: number, h: number): Quad => q.map((p) => ({ x: p.x / w, y: p.y / h })) as Quad;
export const fromFrac = (q: Quad, w: number, h: number): Quad => q.map((p) => ({ x: p.x * w, y: p.y * h })) as Quad;
/** The whole picture, as fractions. */
export const WHOLE: Quad = [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }];
