// Hebrew and Arabic: from the order glyphs sit on the page to the order people read and search them in.
// pdf.js puts each text item's own characters in reading order, but not the items of a line: "Hello world" in Hebrew comes out as
// "world Hello", and a place inside an item counted from its left edge is mirrored. Lines without Hebrew or Arabic are never touched. Pure.

/** The part of a pdf.js TextItem used here. `rtl` is set on the pieces of a right-to-left run: their first character sits at the right. */
export interface BidiItem { str: string; transform?: number[]; width?: number; height?: number; hasEOL?: boolean; rtl?: boolean }

const RTL_CHAR = /[\u0590-\u07bf\u0860-\u08ff\ufb1d-\ufdff\ufe70-\ufefc]/;
export const hasRtl = (s: string): boolean => RTL_CHAR.test(s);

type Kind = "R" | "L" | "N" | "M" | "J" | "O"; // right-to-left letter, other letter, digit, combining mark, joins two numbers (1.5 1,000), other
const kind = (c: string): Kind =>
  /[0-9\u0660-\u0669\u06f0-\u06f9]/.test(c) ? "N"
    : /[\u0591-\u05bd\u05bf\u05c1\u05c2\u05c4\u05c5\u05c7\u0610-\u061a\u064b-\u065f\u0670\u06d6-\u06dc\u06df-\u06e4\u06e7\u06e8\u06ea-\u06ed]/.test(c) ? "M"
      : RTL_CHAR.test(c) ? "R"
        : /[.,:/+-]/.test(c) ? "J"
          : /\p{L}/u.test(c) || /[\ud800-\udfff]/.test(c) ? "L" : "O";

/** The Unicode bidirectional algorithm without embeddings: out[k] is the index of the character that goes to place k.
 *  Going from reading order to page order and back is the same operation. */
export function bidiOrder(chars: readonly string[], rtlLine: boolean): number[] {
  const n = chars.length;
  const base = rtlLine ? "R" : "L";
  const t = chars.map(kind);
  for (let i = 0; i < n; i++) if (t[i] === "M") t[i] = i ? t[i - 1] : base;
  for (let i = 0; i < n; i++) if (t[i] === "J") t[i] = t[i - 1] === "N" && t[i + 1] === "N" ? "N" : "O";
  for (let i = 0; i < n; i++) if (/[%$\u00a3\u20ac\u20aa]/.test(chars[i]) && (t[i - 1] === "N" || t[i + 1] === "N")) t[i] = "N"; // a sign stays with its number
  let last: Kind = base;
  for (let i = 0; i < n; i++) {
    if (t[i] === "N" && last === "L") t[i] = "L"; // a number after Latin text belongs to it
    else if (t[i] === "R" || t[i] === "L") last = t[i];
  }
  for (let i = 0; i < n; i++) {
    if (t[i] !== "O") continue;
    let j = i;
    while (j < n && t[j] === "O") j++;
    const side = (k: number): Kind => (k < 0 || k >= n ? base : t[k] === "L" ? "L" : "R");
    const v = side(i - 1) === side(j) ? side(j) : base;
    for (; i < j; i++) t[i] = v;
    i--;
  }
  const level = t.map((k) => (rtlLine ? (k === "R" ? 1 : 2) : k === "L" ? 0 : k === "R" ? 1 : 2));
  const order = chars.map((_, i) => i);
  for (let l = 2; l >= 1; l--) {
    for (let i = 0; i < n; i++) {
      if (level[i] < l) continue;
      let j = i;
      while (j < n && level[j] >= l) j++;
      order.splice(i, j - i, ...order.slice(i, j).reverse());
      i = j;
    }
  }
  return order;
}

/** Letters shaped for their place in a word (one code per form, as Chrome writes them) back to the plain letters people type. */
const plain = (s: string) => s.replace(/[\ufb1d-\ufdef\ufe70-\ufefc]/g, (c) => c.normalize("NFKC").trim() || c);

const letters = (s: string, rtl: boolean) => [...s].filter((c) => (rtl ? RTL_CHAR.test(c) : /\p{L}/u.test(c) && !RTL_CHAR.test(c))).length;

/**
 * The items of a page with every Hebrew or Arabic line cut into pieces that follow each other in reading order. Everything else is passed
 * through as it is. `measure` gives the drawn width of some text of an item (any unit); without it characters count as equally wide.
 */
export function readingOrder<T extends BidiItem>(items: readonly T[], measure?: (text: string, item: T) => number): T[] {
  if (!items.some((it) => hasRtl(it.str))) return items as T[];
  const out: T[] = [];
  let line: T[] = [];
  const flush = () => { out.push(...orderLine(line, measure)); line = []; };
  for (const it of items) {
    const y = it.transform?.[5] ?? 0;
    const size = it.height || Math.abs(it.transform?.[3] ?? 0) || 10;
    if (line.length && Math.abs(y - (line[0].transform?.[5] ?? 0)) > 0.5 * size) flush();
    line.push(it);
    if (it.hasEOL) flush();
  }
  flush();
  return out;
}

function orderLine<T extends BidiItem>(line: T[], measure?: (text: string, item: T) => number): T[] {
  const text = line.map((it) => it.str).join("");
  const level = line.every((it) => !it.str || (it.transform && Math.abs(it.transform[1]) < 1e-3 && it.transform[0] > 0));
  if (!hasRtl(text) || !level) return line;
  const shown = line.filter((it) => it.str).sort((a, b) => a.transform![4] - b.transform![4]);
  // Every character in page order (left to right): which item it is from and its index there. A gap the producer left out becomes a space.
  const seq: { it: T; at: number; c: string }[] = [];
  let end: number | undefined;
  for (const it of shown) {
    const chars = it.str.split("");
    const x = it.transform![4];
    const size = it.height || Math.abs(it.transform![3]) || 10;
    if (end !== undefined && x - end > 0.2 * size && seq.at(-1)!.c.trim() && chars[0].trim() && chars.at(-1)!.trim()) seq.push({ it: { ...it, str: " ", width: x - end, transform: [...it.transform!.slice(0, 4), end, it.transform![5]] }, at: 0, c: " " });
    const nums = chars.filter((c) => RTL_CHAR.test(c)).length;
    // The direction pdf.js took the item for: left to right when under 30% of a longer item is Hebrew or Arabic.
    const order = nums ? bidiOrder(chars, !(nums / chars.length < 0.3 && chars.length > 4)) : chars.map((_, i) => i);
    for (const at of order) seq.push({ it, at, c: chars[at] });
    end = x + (it.width ?? 0);
  }
  const rtlLine = letters(text, true) >= letters(text, false);
  const read = bidiOrder(seq.map((s) => s.c), rtlLine);
  // Neighbours in reading order that are neighbours on the page and in one item form a piece.
  const pieces: { it: T; from: number; to: number; rtl: boolean; str: string }[] = [];
  for (const v of read) {
    const s = seq[v];
    const p = pieces.at(-1);
    const step = p ? v - p.to : 0;
    if (p && p.it === s.it && (p.from === p.to ? Math.abs(step) === 1 : step === (p.rtl ? -1 : 1))) {
      if (p.from === p.to) p.rtl = step < 0;
      p.to = v;
      p.str += s.c;
    } else pieces.push({ it: s.it, from: v, to: v, rtl: hasRtl(s.c) || (rtlLine && !/[\p{L}\p{N}]/u.test(s.c)), str: s.c });
  }
  // Where each piece sits inside its item: its share of the item's width.
  const share = new Map<T, { left: number; w: number; p: (typeof pieces)[number] }[]>();
  for (const p of pieces) {
    const l = share.get(p.it) ?? [];
    l.push({ left: Math.min(p.from, p.to), w: measure?.(p.str, p.it) || p.str.length, p });
    share.set(p.it, l);
  }
  const placed = new Map<(typeof pieces)[number], [number, number]>();
  for (const [it, l] of share) {
    l.sort((a, b) => a.left - b.left);
    const total = l.reduce((s, q) => s + q.w, 0);
    let x = 0;
    for (const q of l) {
      placed.set(q.p, [(x / total) * (it.width ?? 0), (q.w / total) * (it.width ?? 0)]);
      x += q.w;
    }
  }
  const eol = line.some((it) => it.hasEOL);
  const done = pieces.map((p, i): T => {
    const [dx, w] = placed.get(p)!;
    const tr = [...p.it.transform!];
    tr[4] += dx;
    return { ...p.it, str: plain(p.str), transform: tr, width: w, rtl: p.rtl, hasEOL: eol && i === pieces.length - 1 };
  });
  return done.length ? done : line;
}
