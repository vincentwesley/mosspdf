// Finds the places to fill in on a form that has no fields of its own: printed lines, dotted lines, boxes, rows of letter boxes and tick boxes.
// It looks at the drawn page, so a scan works like a page of vector lines. Pure (a grey picture in, places out): runs in Node tests too.
// It guesses. The rules lean towards leaving a doubtful line out, and Fill forms says that places can be missed.
import type { Rect } from "./textpos";

export interface Place extends Rect { // fractions of the shown page, from its top left
  kind: "text" | "multiline" | "checkbox";
  /** A row of boxes for one letter each. */
  cells?: number;
}
/** A line on the page, in pixels: x0..x1 along it, y0..y1 across. `ink` counts its dark pixels. */
interface Seg { x0: number; x1: number; y0: number; y1: number; ink: number }

/** Paper is the most common bright level; anything clearly darker is ink, so pale grey rules count too. */
export function inkMask(grey: Uint8Array): Uint8Array {
  const hist = new Uint32Array(256);
  for (const v of grey) hist[v]++;
  let paper = 255;
  for (let v = 254; v >= 128; v--) if (hist[v] > hist[paper]) paper = v;
  const cut = paper - 30, out = new Uint8Array(grey.length);
  for (let i = 0; i < grey.length; i++) if (grey[i] < cut) out[i] = 1;
  return out;
}
const flip = (m: Uint8Array, w: number, h: number) => { const o = new Uint8Array(m.length); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) o[x * h + y] = m[y * w + x]; return o; };

/** Long thin horizontal strokes. A tilted scan breaks a line into steps, one row down each: neighbouring steps are joined. */
function strokes(m: Uint8Array, w: number, h: number, gap: number, min: number, thick: number): Seg[] {
  const done: Seg[] = [];
  let open: Seg[] = [];
  for (let y = 0; y < h; y++) {
    const next: Seg[] = [];
    for (let x = 0; x < w; ) {
      if (!m[y * w + x]) { x++; continue; }
      const x0 = x;
      let x1 = x, ink = 0;
      for (; x < w && x - x1 <= gap; x++) if (m[y * w + x]) { x1 = x; ink++; }
      if (x1 - x0 + 1 < Math.min(min, 24)) continue;
      const s: Seg = { x0, x1, y0: y, y1: y, ink };
      for (const o of open) if (o.x0 <= x1 + gap + 1 && o.x1 >= x0 - gap - 1) { s.x0 = Math.min(s.x0, o.x0); s.x1 = Math.max(s.x1, o.x1); s.y0 = Math.min(s.y0, o.y0); s.ink += o.ink; o.ink = -1; }
      next.push(s);
    }
    done.push(...open.filter((o) => o.ink >= 0));
    open = next;
  }
  done.push(...open);
  return done.filter((s) => { const len = s.x1 - s.x0 + 1; return len >= min && s.ink / len <= thick && s.y1 - s.y0 <= thick + len * 0.03; });
}

/** `grey` is the page drawn at `dpi`, white paper bright. Places come in reading order. */
export function findPlaces(grey: Uint8Array, w: number, h: number, dpi: number): Place[] {
  const inch = (n: number) => Math.round(n * dpi);
  const m = inkMask(grey), t = flip(m, w, h);
  const thick = inch(0.045);
  const rows = strokes(m, w, h, 2, inch(0.3), thick);
  const cols = strokes(t, h, w, 2, inch(0.12), thick); // x and y swapped: x0..x1 run down the page
  // Dotted and dashed lines: a run with regular gaps, and nothing right above or below it (a line of text has both).
  const empty = (x0: number, x1: number, y0: number, y1: number, allow = 0) => {
    let n = 0;
    for (let y = Math.max(0, y0); y <= Math.min(h - 1, y1); y++) for (let x = Math.max(0, x0); x <= Math.min(w - 1, x1); x++) n += m[y * w + x];
    return n <= allow;
  };
  const low = new Uint8Array(m.length); // only the ink that is a dot or a dash: at most `thick` high, with nothing near it above or below
  const far = inch(0.03);
  for (let x = 0; x < w; x++) for (let y = 0; y < h; ) {
    if (!m[y * w + x]) { y++; continue; }
    const y0 = y;
    while (y < h && m[y * w + x]) y++;
    if (y - y0 <= thick && empty(x, x, y0 - far, y0 - 1) && empty(x, x, y, y + far)) for (let k = y0; k < y; k++) low[k * w + x] = 1;
  }
  for (const s of strokes(low, w, h, inch(0.07), inch(0.8), thick)) {
    const len = s.x1 - s.x0, tall = s.y1 - s.y0 + 1;
    if (tall > thick || s.ink / (len * tall) < 0.1 || rows.some((r) => r.y0 <= s.y1 + 2 && r.y1 >= s.y0 - 2 && r.x0 < s.x1 && r.x1 > s.x0)) continue;
    if (empty(s.x0, s.x1, s.y0 - inch(0.05), s.y0 - 2, len * 0.03)) rows.push(s);
  }
  // A pale line on a poor scan falls into pieces: follow each one outwards for as long as specks of it go on, then keep one of those that meet.
  const step = inch(0.1);
  for (const s of rows) for (const dir of [-1, 1]) {
    const edge = dir < 0 ? s.x0 : s.x1, at = (y: number, x: number) => { let n = 0; for (let i = 0; i < step; i++) { const c = x + dir * i; if (c >= 0 && c < w && !empty(c, c, y - 1, y + 1)) n++; } return n; };
    let y = s.y0, x = edge;
    for (let k = s.y0, most = 0; k <= s.y1; k++) { const n = at(k, edge - dir * step); if (n > most) [most, y] = [n, k]; }
    for (;;) {
      const [n, next] = [y, y - 1, y + 1].map((v) => [at(v, x + dir), v] as const).reduce((p, q) => (q[0] > p[0] ? q : p));
      if (n < step * 0.25 || !empty(dir > 0 ? x : x - step, dir > 0 ? x + step : x, next - inch(0.04), next - 3, 6)) break;
      x += dir * step; y = next;
      s.y0 = Math.min(s.y0, y); s.y1 = Math.max(s.y1, y);
    }
    while (x !== edge && !at(y, x - dir * 3)) x -= dir;
    x = Math.max(0, Math.min(w - 1, x));
    if (dir < 0) s.x0 = x; else s.x1 = x;
  }
  rows.sort((a, b) => b.x1 - b.x0 - (a.x1 - a.x0));
  for (let i = 0; i < rows.length; i++) for (let k = rows.length - 1; k > i; k--) {
    const a = rows[i], b = rows[k];
    if (b.x0 >= a.x0 - 2 && b.x1 <= a.x1 + 2 && b.y0 >= a.y0 - 2 && b.y1 <= a.y1 + 2) rows.splice(k, 1);
  }
  rows.sort((a, b) => a.y0 - b.y0);

  const out: Place[] = [];
  const add = (x0: number, y0: number, x1: number, y1: number, kind: Place["kind"], cells?: number) => {
    const p: Place = { x: x0 / w, y: y0 / h, w: (x1 - x0) / w, h: (y1 - y0) / h, kind, ...(cells ? { cells } : {}) };
    const over = out.some((o) => { const ix = Math.min(o.x + o.w, p.x + p.w) - Math.max(o.x, p.x), iy = Math.min(o.y + o.h, p.y + p.h) - Math.max(o.y, p.y); return ix > 0 && iy > 0 && ix * iy > 0.3 * Math.min(o.w * o.h, p.w * p.h); });
    if (!over) out.push(p);
  };
  /** The longest stretch of columns with no ink between y0 and y1. */
  const blank = (x0: number, x1: number, y0: number, y1: number): [number, number] => {
    let best: [number, number] = [x0, x0], from = x0;
    for (let x = x0; x <= x1 + 1; x++) {
      if (x <= x1 && empty(x, x, y0, y1)) continue;
      if (x - from > best[1] - best[0]) best = [from, x];
      from = x + 1;
    }
    return best;
  };

  const LINE = inch(0.23), PAD = 3;
  for (const s of rows) {
    const len = s.x1 - s.x0, at = s.y0;
    if (at < h * 0.03) continue;
    // The next line above that covers most of this one: the top of its box or table row.
    const lid = rows.filter((r) => r.y1 < at - inch(0.08) && Math.min(r.x1, s.x1) - Math.max(r.x0, s.x0) > len * 0.6).at(-1);
    const depth = lid ? at - lid.y1 : Infinity;
    const walls = (y0: number, y1: number) => cols.filter((c) => c.x0 <= y0 + (y1 - y0) * 0.15 && c.x1 >= y1 - (y1 - y0) * 0.15 && c.y1 >= s.x0 - 6 && c.y0 <= s.x1 + 6).sort((a, b) => a.y0 - b.y0);
    const boxed = lid && depth <= inch(2.6) ? walls(lid.y1, at) : [];
    if (boxed.length >= 2) {
      const cells = boxed.slice(1).map((c, i) => ({ a: boxed[i].y1 + 1, b: c.y0 - 1 })).filter((c) => c.b - c.a > inch(0.06));
      const top = lid!.y1 + 1, bottom = at - 1;
      for (let i = 0; i < cells.length; i++) {
        const { a, b } = cells[i], wide = b - a, tall = bottom - top;
        // Four or more small equal boxes side by side hold one letter each.
        let n = i;
        while (n < cells.length && Math.abs(cells[n].b - cells[n].a - wide) <= wide * 0.15 && cells[n].a - (n > i ? cells[n - 1].b : cells[n].a) < inch(0.06) && empty(cells[n].a + PAD, cells[n].b - PAD, top + PAD, bottom - PAD)) n++;
        if (wide <= inch(0.45) && n - i >= 4) { add(a, top, cells[n - 1].b, bottom, "text", n - i); i = n - 1; continue; }
        if (wide <= inch(0.3) && Math.abs(wide - tall) <= wide * 0.3) { if (empty(a + PAD, b - PAD, top + PAD, bottom - PAD)) add(a, top, b, bottom, "checkbox"); continue; }
        if (tall < inch(0.13)) continue;
        // A label at the top of the box: the part below it is free. A label at its left: the part beside it is.
        let free = bottom - PAD;
        while (free > top + PAD && empty(a + PAD, b - PAD, free, free)) free--;
        const under = bottom - free, [l, r] = blank(a + PAD, b - PAD, top + PAD, bottom - PAD);
        if (under >= Math.min(tall * 0.9, inch(0.15)) && wide >= inch(0.4)) add(a + PAD, free > top + PAD ? free + 2 : top + PAD, b - PAD, bottom - PAD, under > inch(0.5) ? "multiline" : "text");
        else if (r - l >= inch(0.5) && r >= b - inch(0.1)) add(l + PAD, top + PAD, r - PAD, bottom - PAD, tall > inch(0.5) ? "multiline" : "text");
      }
      continue;
    }
    // A bare line to write on. Something printed on it at its right end means a table row or an underlined heading.
    if (walls(at - inch(0.5), at).filter((c) => c.x1 - c.x0 > inch(2.6)).length >= 2) continue; // the bottom of a frame round the page
    if (walls(s.y1, s.y1 + inch(0.12)).filter((c) => c.x0 >= at - inch(0.06)).length >= 2) continue; // the top of a box or a table
    for (const tall of [LINE, inch(0.15)]) {
      const y0 = Math.max(at - tall, lid ? lid.y1 + 2 : 0), [l, r] = blank(s.x0, s.x1, y0, at - 2);
      if (at - y0 < inch(0.12) || r - l < Math.max(inch(0.4), tall === LINE ? len * 0.6 : 0) || r < s.x1 - 6) continue;
      const alone = len > w * 0.72 && !rows.some((o) => o !== s && Math.abs(o.y0 - at) < inch(0.6) && o.x1 - o.x0 > len * 0.8); // one rule across the page is decoration
      if (!alone) add(l, y0, r, at, "text");
      break;
    }
  }

  // Tick boxes printed on their own: a small closed square with clear corners and nothing in it.
  const dark = (x0: number, x1: number, y0: number, y1: number, down: boolean) => { // every step along the edge meets ink within its thickness
    let miss = 0;
    const [n, f] = down ? [y1 - y0, (i: number) => !empty(x0, x1, y0 + i, y0 + i)] : [x1 - x0, (i: number) => !empty(x0 + i, x0 + i, y0, y1)];
    for (let i = 0; i <= n; i++) if (!f(i)) miss++;
    return miss <= Math.max(1, n * 0.06);
  };
  for (const s of strokes(m, w, h, 1, inch(0.085), thick)) {
    const side = s.x1 - s.x0;
    if (side > inch(0.3)) continue;
    for (let d = Math.round(side * 0.85); d <= side * 1.15; d++) {
      const y1 = s.y0 + d;
      if (y1 + 2 >= h) break;
      if (empty(s.x0, s.x1, y1, y1) || !dark(s.x0, s.x1, y1 - 2, y1, false)) continue;
      if (!dark(s.x0, s.x0 + 2, s.y0, y1, true) || !dark(s.x1 - 2, s.x1, s.y0, y1, true)) continue;
      const q = Math.max(3, Math.round(side * 0.2));
      if (empty(s.x0 + q, s.x1 - q, s.y0 + q, y1 - q) && empty(s.x0 - 5, s.x0 - 3, s.y0, y1, 2) && empty(s.x1 + 3, s.x1 + 4, s.y0, y1, 2) && empty(s.x0, s.x1, y1 + 3, y1 + 5, 2) && empty(s.x0, s.x1, s.y0 - 5, s.y0 - 3, 2)) { add(s.x0, s.y0, s.x1, y1, "checkbox"); break; }
    }
  }
  return out.sort((a, b) => (Math.abs(a.y + a.h - b.y - b.h) < 0.008 ? a.x - b.x : a.y + a.h - b.y - b.h));
}

const clean = (s: string) => s.normalize("NFKD").replace(/[^A-Za-z0-9 _-]+/g, " ").replace(/[_\s-]{2,}/g, " ").trim().slice(0, 40).trim();

/** A name for each place from the words printed beside, in, above or below it. Names are unique (`used` holds the earlier pages') and use the letters a form field allows. */
export function namePlaces(places: readonly Place[], words: readonly { text: string; r: Rect }[], ratio: number, used = new Set<string>()): string[] {
  const near = 0.035; // a gap between words, as a fraction of the page's width; the first word beside a place may stand further off
  /** Words of one line that follow each other from `from`, to the right or to the left, until a wide gap or another place. */
  const run = (line: { text: string; r: Rect }[], from: number, dir: 1 | -1, stop: number, first = near) => {
    const got: string[] = [];
    let at = from;
    for (const v of line.sort((a, b) => dir * (a.r.x - b.r.x))) {
      const [near0, far] = dir > 0 ? [v.r.x, v.r.x + v.r.w] : [v.r.x + v.r.w, v.r.x];
      if (dir * (near0 - at) < -0.01) continue;
      if (dir * (near0 - at) > (got.length ? near : first) || dir * (far - stop) > 0.005 || got.length > 9) break;
      if (dir > 0) got.push(v.text); else got.unshift(v.text);
      at = far;
    }
    return clean(got.join(" "));
  };
  return places.map((p, i) => {
    const mid = (v: { r: Rect }) => v.r.y + v.r.h / 2;
    const row = words.filter((v) => mid(v) > p.y - p.h * 0.2 && mid(v) < p.y + p.h * 1.15);
    const others = places.filter((o) => o !== p && o.y < p.y + p.h && o.y + o.h > p.y);
    const left = () => run(row.filter((v) => v.r.x + v.r.w <= p.x + 0.012), p.x, -1, Math.max(0, ...others.filter((o) => o.x < p.x).map((o) => o.x + o.w)), 0.13);
    const right = () => run(row.filter((v) => v.r.x >= p.x + p.w - 0.005), p.x + p.w, 1, Math.min(1, ...others.filter((o) => o.x > p.x).map((o) => o.x)));
    const beside = (gap: (v: { r: Rect }) => number): [string, number] => { // the nearest line of words above or below, starting near the place's left end
      const c = words.filter((v) => gap(v) > -0.006 && gap(v) < 0.026 / ratio * 1.42 && v.r.x + v.r.w > p.x - 0.01 && v.r.x < p.x + p.w);
      if (!c.length) return ["", 9];
      const g = Math.min(...c.map(gap)), line = c.filter((v) => gap(v) - g < 0.006);
      const start = Math.min(...line.map((v) => v.r.x));
      return start < p.x + p.w * 0.4 ? [run(line, start, 1, 1), g] : ["", 9];
    };
    let name = p.kind === "checkbox" ? right() || left() : left();
    if (!name) {
      const [a, ga] = beside((v) => p.y - v.r.y - v.r.h), [b, gb] = beside((v) => v.r.y - p.y - p.h);
      name = a && ga <= gb ? a : b || a;
    }
    name ||= p.kind === "checkbox" ? `Tick box ${i + 1}` : `Field ${i + 1}`;
    let one = name;
    for (let n = 2; used.has(one); n++) one = `${name.slice(0, 36)} ${n}`;
    used.add(one);
    return one;
  });
}
/** A place to sign isn't for typing: Sign does that. */
export const forSigning = (name: string) => /\b(sign|signed|signature|initials?)\b/i.test(name);
