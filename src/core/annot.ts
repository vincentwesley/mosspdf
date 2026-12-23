// Read and annotate: the geometry behind highlighting by dragging over text, line boxes for a marked passage and lighter ink strokes.
// Pure (boxes in, boxes out), so it runs in Node tests. Boxes are fractions of the displayed page from its top left (core/textpos.ts).
import { rangeRects, type PageText, type Rect } from "./textpos";

export type Pt = [number, number];

/** Joins boxes that sit on the same line and touch or nearly touch into one box per line run, top to bottom, left to right. */
export function lineRuns(rects: readonly Rect[]): Rect[] {
  const rs = rects.filter((r) => r.w > 0 && r.h > 0).map((r) => ({ ...r }));
  rs.sort((a, b) => (Math.abs(a.y - b.y) > Math.min(a.h, b.h) * 0.5 ? a.y - b.y : a.x - b.x));
  const out: Rect[] = [];
  for (const r of rs) {
    const p = out.at(-1);
    if (p) {
      const overlap = Math.min(p.y + p.h, r.y + r.h) - Math.max(p.y, r.y);
      const gap = r.x - (p.x + p.w);
      if (overlap > Math.min(p.h, r.h) * 0.5 && gap < Math.max(p.h, r.h) * 1.2 && r.x + r.w >= p.x) {
        const x0 = Math.min(p.x, r.x), y0 = Math.min(p.y, r.y);
        p.w = Math.max(p.x + p.w, r.x + r.w) - x0; p.h = Math.max(p.y + p.h, r.y + r.h) - y0; p.x = x0; p.y = y0;
        continue;
      }
    }
    out.push(r);
  }
  return out;
}

/** Index in `pt.text` of the character nearest to the point (x, y), or -1 when the page has no text. A point inside a box wins;
 *  otherwise the distance counts vertical misses three times, so a point in the margin picks its own line, not the line below. */
export function charAt(pt: PageText, x: number, y: number): number {
  let best = -1, bestD = Infinity;
  pt.chars.forEach((c, i) => {
    const r = c.r;
    if (!r) return;
    const dx = x < r.x ? r.x - x : x > r.x + r.w ? x - r.x - r.w : 0;
    const dy = y < r.y ? r.y - y : y > r.y + r.h ? y - r.y - r.h : 0;
    const d = dx + 3 * dy;
    if (d < bestD) { bestD = d; best = i; }
  });
  return best;
}

/** The passage a drag from `a` to `b` marks, like selecting text: every character from the one nearest the start to the one nearest the
 *  end in reading order, without spaces at either end. Null when the page has no text or the drag only covers spaces. */
export function dragRange(pt: PageText, a: Pt, b: Pt): { start: number; end: number; text: string } | null {
  const i = charAt(pt, a[0], a[1]), j = charAt(pt, b[0], b[1]);
  if (i < 0 || j < 0) return null;
  let start = Math.min(i, j), end = Math.max(i, j) + 1;
  while (start < end && /\s/.test(pt.text[start])) start++;
  while (end > start && /\s/.test(pt.text[end - 1])) end--;
  if (start >= end) return null;
  return { start, end, text: pt.text.slice(start, end) };
}

/** Line boxes for the characters start..end of a page, ready to save as a highlight. */
export const passageRects = (pt: PageText, start: number, end: number): Rect[] => lineRuns(rangeRects(pt, start, end));

/** Ramer-Douglas-Peucker: drops points of a pen stroke that lie within `tol` of the line through their neighbours. Ends are kept. */
export function simplify(points: readonly Pt[], tol: number): Pt[] {
  if (points.length < 3) return points.map((p) => [p[0], p[1]]);
  const keep = new Uint8Array(points.length);
  keep[0] = keep[points.length - 1] = 1;
  const stack: [number, number][] = [[0, points.length - 1]];
  while (stack.length) {
    const [s, e] = stack.pop()!;
    const [ax, ay] = points[s], [bx, by] = points[e];
    const len = Math.hypot(bx - ax, by - ay);
    let far = -1, farD = tol;
    for (let k = s + 1; k < e; k++) {
      const [px, py] = points[k];
      const d = len ? Math.abs((bx - ax) * (ay - py) - (ax - px) * (by - ay)) / len : Math.hypot(px - ax, py - ay);
      if (d > farD) { farD = d; far = k; }
    }
    if (far >= 0) { keep[far] = 1; stack.push([s, far], [far, e]); }
  }
  return points.filter((_, k) => keep[k]).map((p) => [p[0], p[1]]);
}

/** A short excerpt of marked text for lists and screen readers: spaces collapsed, cut at a word near `max` characters. */
export function excerpt(text: string, max = 60): string {
  const t = text.replace(/\s+/g, " ").trim();
  if (t.length <= max) return t;
  const cut = t.lastIndexOf(" ", max);
  return `${t.slice(0, cut > max * 0.6 ? cut : max)}…`;
}
