// Words of one page with where they sit, from pdf.js text items. Pure (items in, words out) so it runs in Node tests too.
// Rects are PDF user space [x0, y0, x1, y1]; the viewer converts them with the page viewport.
import { readingOrder } from "./bidi";
import { textTurn, turnBack, upright } from "./turn";

export type Rect = [number, number, number, number];
export interface Word { text: string; rects: Rect[] }
/** The part of a pdf.js TextItem used here. */
export interface TextItemLike { str: string; transform: number[]; width: number; height: number; hasEOL?: boolean; /** first character at the right end (set by readingOrder) */ rtl?: boolean }

interface Tok extends Word { eol: boolean }

/** Splits text items into words. Items that continue a word on the same line (kerning splits) are joined, and a word cut by a hyphen at
 *  the end of a line is joined with the next line's start ("exam-" + "ple" is "example"). A page whose text runs sideways is read upright, and its
 *  boxes go back where they lie; a few turned words on an upright page get an upright box (approximate). */
export function wordsFromItems(items: readonly TextItemLike[]): Word[] {
  const toks: Tok[] = [];
  let open: Tok | undefined; // the last word touched the end of its item: the next item may continue it
  let prevY = 0, prevH = 0, prevEnd = 0, prevRtl = false;
  const turn = textTurn(items);
  for (const it of readingOrder(upright(items, turn))) {
    const len = it.str.length;
    const h = it.height || Math.hypot(it.transform[2], it.transform[3]) || 10;
    const x = it.transform[4], y = it.transform[5];
    const lineBreak = !!prevH && Math.abs(y - prevY) > Math.max(h, prevH) * 0.5;
    if (lineBreak && toks.length) toks.at(-1)!.eol = true;
    let touchesEnd = false;
    for (const m of it.str.matchAll(/\S+/g)) {
      const s = m.index, e = s + m[0].length;
      const [a, b] = it.rtl ? [len - e, len - s] : [s, e];
      const r: Rect = [x + (it.width * a) / len, y - 0.2 * h, x + (it.width * b) / len, y + 0.85 * h];
      const gap = it.rtl && prevRtl ? prevEnd - r[2] : r[0] - prevEnd;
      if (s === 0 && open && !lineBreak && !!it.rtl === prevRtl && gap < h * 0.25 && gap > -h) {
        open.text += m[0];
        open.rects.push(r);
      } else toks.push({ text: m[0], rects: [r], eol: false });
      open = toks.at(-1);
      touchesEnd = e === len;
    }
    if (!touchesEnd) open = undefined;
    if (it.hasEOL && toks.length) toks.at(-1)!.eol = true;
    prevY = y; prevH = h; prevRtl = !!it.rtl; prevEnd = it.rtl ? x : x + it.width;
  }
  // hyphenated line breaks
  const words: Word[] = [];
  for (let i = 0; i < toks.length; i++) {
    const t = toks[i];
    const next = toks[i + 1];
    if (t.eol && next && /\p{L}-$/u.test(t.text) && /^\p{Ll}/u.test(next.text)) {
      toks[i + 1] = { text: t.text.slice(0, -1) + next.text, rects: [...t.rects, ...next.rects], eol: next.eol };
      continue;
    }
    words.push({ text: t.text, rects: t.rects });
  }
  return turn ? words.map((w) => ({ text: w.text, rects: w.rects.map((r) => turnBack(r, turn)) })) : words;
}

/** Joins rects that continue each other on one line into one box (a highlight per run of words, not per word). */
export function mergeRects(rects: readonly Rect[]): Rect[] {
  const out: Rect[] = [];
  for (const r of rects) {
    const p = out.at(-1);
    const h = r[3] - r[1];
    const overlap = p ? Math.min(p[3], r[3]) - Math.max(p[1], r[1]) : 0;
    if (p && overlap > h * 0.5 && r[0] - p[2] < h * 0.8 && r[2] >= p[0] - h * 0.8) {
      p[0] = Math.min(p[0], r[0]); p[1] = Math.min(p[1], r[1]); p[2] = Math.max(p[2], r[2]); p[3] = Math.max(p[3], r[3]);
    } else out.push([...r]);
  }
  return out;
}
