// Changes the words already on a page (docs/EDIT-TEXT-PLAN.md). One line at a time: its letters are taken out of the content stream and the new ones
// put in their place, in the file's own font where it has every letter, otherwise in the closest standard font. Nothing else on the page is
// rewritten, and the result is read again before it is handed over: if anything but the changed line moved, nothing is saved.
import { PDFDict, PDFDocument, PDFName, PDFRawStream, PDFRef, PDFArray, PDFStream, type PDFObject, type PDFPage } from "@cantoo/pdf-lib";
import { splice, TooMuch } from "../core/content";
import { safeName } from "./assemble";
import { loadPdf, prepare } from "./common";
import { applyCredit } from "./metadata";
import { checkAbort } from "./open";
import { standardFor, type PFont, type Style } from "./pagefont";
import { boxOf, walkPage, type Glyph, type Layer, type Line, type Show, type Walk } from "./pagelines";
import { view } from "./stamp";
import { WIN_ANSI } from "../core/winansi";
import { checkCovered, pickFont } from "./ufont";
import { PdfError, type Engines, type InFile, type OpOptions, type OpResult } from "./types";

/** Which end of a line stays where it is. "both": the spaces give or take, as in a justified paragraph. */
export type Keep = "start" | "middle" | "end" | "both";
/** A line as the tool shows it. */
export interface TextLine {
  text: string;
  /** User space box [x0, y0, x1, y1]. */
  box: [number, number, number, number];
  pt: number;
  font: string;
  style: Style;
  /** The end that should stay where it is, judged by what the lines around it share. */
  keep: Keep;
  /** Letters its font can draw. */
  chars: string;
  /** Why it can't be changed. */
  why?: string;
}
export interface TextEdit { page: number; line: number; /** What the line said when it was picked: a guard against a wrong index. */ was: string; text: string; keep?: Keep }
export interface PageText { lines: TextLine[]; /** The page on its own, for quick previews. */ single: Uint8Array; /** Per font, in order of first use: the codes it is known to draw. */ seen: number[][]; /** Hidden letters over a scan. */ hidden: number }

const N = (s: string) => PDFName.of(s);
const SPACE = 0.26; // em, where the file has no space to measure
const SQUEEZE = 0.95;

const walk = (page: PDFPage, name: string, cache?: Map<PDFDict, PFont>): Walk => {
  try { return walkPage(page, cache); } catch (e) {
    if (e instanceof TooMuch) throw new PdfError("unsupported", "This page has too many drawing steps for its text to be changed.", name);
    throw e;
  }
};

/** Codes drawn anywhere in the file, per font. A cut-down font has just these letters. Stops after `ms`: fewer letters are offered then, never wrong ones. */
function seenCodes(doc: PDFDocument, w: Walk, skip: number, ms: number): number[][] {
  const sets = w.fonts.map(() => new Set<number>());
  for (const s of w.shows) for (const g of s.glyphs) sets[s.st.font!.id].add(g.code);
  const until = performance.now() + ms;
  const key = (f: PFont) => f.uni; // one reading per font dictionary: shared between pages through the cache
  const cache = (w as Walk & { cache?: Map<PDFDict, PFont> }).cache;
  if (cache) for (const [i, p] of doc.getPages().entries()) {
    if (i === skip) continue;
    if (performance.now() > until) break;
    let o: Walk;
    try { o = walkPage(p, cache); } catch { continue; }
    const to = o.fonts.map((f) => w.fonts.find((x) => key(x) === key(f))?.id ?? -1);
    for (const s of o.shows) { const t = to[s.st.font!.id]; if (t >= 0) for (const g of s.glyphs) sets[t].add(g.code); }
  }
  return sets.map((s) => [...s]);
}

/** Letters -> code for one line: its own codes first, then the rest of the file's, then a whole font's. */
function drawable(l: Line, seen: number[]): Map<string, number> {
  const m = new Map<string, number>();
  const put = (c: number) => { const s = l.font.uni(c)?.replace(/\u00a0/g, " ").replace(/[\u2010\u2011\u00ad]/g, "-"); if (s && !m.has(s)) m.set(s, c); };
  l.glyphs.forEach((g) => put(g.code));
  seen.forEach(put);
  l.font.whole.forEach((c, s) => { if (!m.has(s)) m.set(s, c); });
  return m;
}

function keepOf(l: Line, all: Line[], v: ReturnType<typeof view>): Keep {
  if (Math.abs(l.dir[1]) > 0.01) return "start";
  const near = (a: number, b: number) => Math.abs(a - b) < 1;
  // words in bold are part of their sentence: the whole of it is what lines up with the others
  const sx = Math.hypot(l.glyphs[0].show.m[0], l.glyphs[0].show.m[1]);
  const [before, after] = around(l, all, v, sx, l.at[l.at.length - 1] + l.glyphs[l.glyphs.length - 1].adv, new Set([l]));
  const row = [l, ...before, ...after], x0 = Math.min(...row.map((r) => r.box[0])), x1 = Math.max(...row.map((r) => r.box[2]));
  let left = 0, right = 0, centre = 0;
  for (const o of all) {
    if (o === l || Math.abs(o.origin[1] - l.origin[1]) < 2) continue;
    if (near(o.box[0], x0)) left++;
    if (near(o.box[2], x1)) right++;
    if (near(o.box[0] + o.box[2], x0 + x1)) centre++;
  }
  if (left && right && l.text.trim().split(" ").length > 4) return "both";
  if (right > left) return "end"; // a column of amounts
  if (centre > left) return "middle";
  return !left && Math.abs((x0 + x1) / 2 - (v.x0 + v.x1) / 2) < 2 ? "middle" : "start";
}

/** The lines of one page that can be picked. */
export async function textPage(file: InFile, page: number, o: OpOptions, e: Engines): Promise<PageText> {
  const p = await prepare(file, o, e);
  const doc = await loadPdf(p.bytes);
  const pg = doc.getPages()[page];
  if (!pg) throw new PdfError("unsupported", `Page ${page + 1} doesn't exist in "${file.name}".`, file.name);
  const cache = new Map<PDFDict, PFont>();
  const w = Object.assign(walk(pg, file.name, cache), { cache });
  checkAbort(o.signal);
  const seen = seenCodes(doc, w, page, 600);
  const v = view(pg);
  const lines = w.lines.map((l): TextLine => ({
    text: l.text, box: l.box, pt: l.pt, font: l.font.name, style: l.font.style, keep: keepOf(l, w.lines, v),
    chars: l.why ? "" : [...drawable(l, seen[l.font.id]).keys()].join(""), why: l.why,
  }));
  const one = await PDFDocument.create();
  one.addPage((await one.copyPages(doc, [page]))[0]);
  return { lines, single: await one.save({ useObjectStreams: false }), seen, hidden: w.hidden };
}

type Item = { x: number; adv: number; hex: string; tz: number; font?: string; /** hex digits per letter, when not the line's own font */ wide?: number; space?: boolean };
const hex = (code: number, size: number) => code.toString(16).padStart(size * 2, "0");
const n = (v: number) => String(Math.round(v * 1e4) / 1e4);

/** A show operator written again with some letters gone, moved or added. The pen ends where it did, so nothing after it moves. */
function writeShow(s: Show, items: Item[]): string {
  const { st } = s;
  let out = s.op === "'" ? "T* " : s.quote ? `${n(s.quote[0])} Tw ${n(s.quote[1])} Tc T* ` : "";
  let arr = "", pen = 0, tz = st.tz, font: string | undefined;
  const flush = () => { if (arr) out += `[${arr}] TJ `; arr = ""; };
  const to = (x: number) => { const d = x - pen; if (Math.abs(d) > 1e-4 * st.size) arr += ` ${n((-d * 1000) / (st.size * tz))} `; };
  for (const it of items) {
    if (it.tz !== tz) { flush(); tz = it.tz; out += `${n(tz * 100)} Tz `; }
    if (it.font !== font) { flush(); font = it.font; out += `/${font ?? pdfName(st.fontKey)} ${n(st.size)} Tf `; }
    to(it.x);
    arr = arr.endsWith(">") ? `${arr.slice(0, -1)}${it.hex}>` : `${arr}<${it.hex}>`;
    pen = it.x + it.adv;
  }
  flush();
  if (font !== undefined) out += `/${pdfName(st.fontKey)} ${n(st.size)} Tf `;
  if (tz !== st.tz) { tz = st.tz; out += `${n(tz * 100)} Tz `; }
  to(s.end);
  flush();
  return out.trim();
}
const pdfName = (s: string) => s.replace(/[^!-~]|[#/()<>[\]{}%]/g, (c) => `#${c.charCodeAt(0).toString(16).padStart(2, "0")}`);

/** What the new words become: each letter's code, or a gap where the file has no space of its own. Undefined: a letter is missing. */
function encode(text: string, map: Map<string, number>): (number | "gap")[] | undefined {
  const out: (number | "gap")[] = [];
  for (let i = 0; i < text.length;) {
    let k = Math.min(3, text.length - i);
    while (k && !map.has(text.slice(i, i + k))) k--;
    if (k) { out.push(map.get(text.slice(i, i + k))!); i += k; } else if (text[i] === " ") { out.push("gap"); i++; } else return undefined;
  }
  return out;
}

/** Everything the new line needs: letters with their places, in the units of `Line.at`. */
interface Plan { line: Line; items: Item[]; /** new length */ len: number; similar: boolean }

export interface Drawn { /** new words that use a similar font */ similar: string[]; /** new words that run into something */ tight: string[]; /** where lines are now, for those that changed or moved */ boxes: [line: number, box: [number, number, number, number]][] }
/** Changes lines of one page. */
export async function retextPage(doc: PDFDocument, page: PDFPage, edits: TextEdit[], seen: number[][] | undefined, name: string): Promise<Drawn> {
  const w = walk(page, name);
  const similar: string[] = [], tight: string[] = [];
  const v = view(page);
  const plans = new Map<Line, Plan>();
  const shift = new Map<Glyph, number>(); // letters that move along with a changed line before or after them
  const res = new Map<Layer, Res>();
  const resOf = (l: Layer) => res.get(l) ?? res.set(l, new Res(doc, l)).get(l)!;
  const lenOf = (l: Line) => l.at[l.at.length - 1] + l.glyphs[l.glyphs.length - 1].adv;

  for (const ed of edits) {
    const line = w.lines[ed.line];
    if (!line || line.text !== ed.was || line.why) throw new PdfError("unsupported", "The text on this page isn't what it was when you picked it. Open the file again.", name);
    const typed = ed.text.replace(/[\s\u00a0]+/g, " ").trim();
    if (typed === line.text.trim() || plans.has(line)) continue;
    // a space at either end holds this line apart from words in another font: it stays
    const text = typed && /^\s*/.exec(line.text)![0] + typed + /\s*$/.exec(line.text)![0];
    // Bold made by drawing the same words twice, a hair apart: both change.
    const twins = w.lines.filter((l) => l !== line && !l.why && l.text === line.text && l.font === line.font && Math.hypot(l.origin[0] - line.origin[0], l.origin[1] - line.origin[1]) < 0.2 * line.pt);
    const sx = Math.hypot(line.glyphs[0].show.m[0], line.glyphs[0].show.m[1]);
    const em = line.pt / sx, old = lenOf(line);
    let items = place(line, text, drawable(line, seen?.[line.font.id] ?? []), em);
    const isSimilar = !items;
    items ??= await similarFont(doc, resOf(line.glyphs[0].show.layer), line, text);
    let len = items.length ? items[items.length - 1].x + items[items.length - 1].adv : 0;

    // Words of another font or colour in the same sentence move along; anything further off marks how far the line may go.
    const keep = ed.keep ?? "start";
    const [before, after, room] = around(line, w.lines, v, sx, old, new Set([line, ...twins]));
    if (keep === "both") [items, len] = settle(items, len, old, em);
    const grow = len - old;
    const over = keep === "start" || keep === "both" ? grow - room.after : keep === "end" ? grow - room.before : Math.max(grow / 2 - room.after, grow / 2 - room.before);
    if (over > 0.02 * em && items.length) {
      const k = Math.max(SQUEEZE, (len - over) / len);
      items = items.map((i) => ({ ...i, x: i.x * k, adv: i.adv * k, tz: i.tz * k }));
      if (len * k - (len - over) > 0.05 * em) tight.push(text);
      len *= k;
    }
    const d = len - old, start = keep === "start" || keep === "both" ? 0 : keep === "end" ? -d : -d / 2;
    items = items.map((i) => ({ ...i, x: i.x + start }));
    if (isSimilar) similar.push(text);
    for (const l of [line, ...twins]) plans.set(l, { line: l, items, len, similar: isSimilar });
    // An emptied line takes its gap along only when words follow it.
    for (const l of after) for (const g of l.glyphs) shift.set(g, (shift.get(g) ?? 0) + start + d);
    for (const l of before) for (const g of l.glyphs) shift.set(g, (shift.get(g) ?? 0) + start);
  }
  if (!plans.size) return { similar, tight, boxes: [] };

  // Write each touched operator again.
  const planOf = new Map<Glyph, Plan>();
  const cuts = new Map<Layer, { s: number; e: number; by: string }[]>();
  const cutsOf = (l: Layer) => cuts.get(l) ?? cuts.set(l, []).get(l)!;
  for (const p of plans.values()) {
    p.line.glyphs.forEach((g) => planOf.set(g, p));
    for (const m of new Set(p.line.marks)) { const c = cutsOf(m.layer); if (!c.some((x) => x.s === m.s)) c.push({ s: m.s, e: m.e, by: "" }); }
  }
  const kept = new Map<string, number>(); // the letters that stay, and where: compared with the page read again
  const at = (g: Glyph, dx = 0) => { const { m, st } = g.show, x = g.x + dx; return [m[0] * x + m[2] * st.rise + m[4], m[1] * x + m[3] * st.rise + m[5]]; };
  const spot = (t: string, p: number[]) => `${t}@${Math.round(p[0] * 5)},${Math.round(p[1] * 5)}`;
  let stay = 0;
  for (const s of w.shows) {
    const touched = s.glyphs.some((g) => planOf.has(g) || shift.has(g));
    for (const g of s.glyphs) if (!planOf.has(g)) { const k = spot(g.text, at(g, shift.get(g) ?? 0)); kept.set(k, (kept.get(k) ?? 0) + 1); stay++; }
    if (!touched) continue;
    const items: Item[] = [];
    for (const g of s.glyphs) {
      const p = planOf.get(g);
      if (!p) items.push({ x: g.x + (shift.get(g) ?? 0), adv: g.adv, hex: hex(g.code, s.st.font!.size), tz: s.st.tz });
      else if (g === p.line.glyphs[0]) { const dx = g.x + (shift.get(g) ?? 0); items.push(...p.items.map((i) => ({ ...i, x: i.x + dx }))); }
    }
    cutsOf(s.layer).push({ s: s.s, e: s.e, by: writeShow(s, items) });
  }

  // Put the streams back, the innermost first: a drawing used elsewhere too gets a copy of its own.
  const depth = (l: Layer): number => (l.from ? 1 + depth(l.from.layer) : 0);
  for (let k = 8; k > 0; k--) for (const l of [...cuts.keys()].filter((x) => depth(x) === k)) {
    const { layer, s, e } = l.from!;
    const dict = l.stream!.dict.clone(doc.context);
    for (const key of ["Filter", "DecodeParms", "Length", "PieceInfo"]) dict.delete(N(key));
    dict.set(N("Resources"), resOf(l).dict);
    const flat = doc.context.flateStream(rewrite(l.bytes, cuts.get(l)!));
    flat.dict.entries().forEach(([a, b]) => dict.set(a, b));
    const ref = doc.context.register(PDFRawStream.of(dict, flat.getContents()));
    cutsOf(layer).push({ s, e, by: `/${resOf(layer).add("XObject", ref)} Do` });
  }
  if (res.has(w.layer)) page.node.set(N("Resources"), res.get(w.layer)!.dict);
  page.node.set(N("Contents"), doc.context.register(doc.context.flateStream(rewrite(w.layer.bytes, cuts.get(w.layer)!))));
  for (const key of ["PieceInfo", "Thumb"]) page.node.delete(N(key)); // private copies of the page's old content

  // Read it again (with the new fonts written out).
  await doc.flush();
  const now = walk(page, name);
  let same = 0, all = 0;
  const added = [...plans.values()].reduce((a, p) => a + p.items.reduce((b, i) => b + i.hex.length / (i.wide ?? 2 * p.line.font.size), 0), 0);
  for (const s of now.shows) for (const g of s.glyphs) {
    all++;
    const p = at(g);
    // rounding can fall either side of a step
    const k = [0, 1, -1, 1000, -1000].map((d) => spot(g.text, [p[0] + (Math.abs(d) < 10 ? d * 0.05 : 0), p[1] + (Math.abs(d) > 10 ? Math.sign(d) * 0.05 : 0)])).find((x) => kept.get(x));
    if (k) { kept.set(k, kept.get(k)! - 1); same++; }
  }
  if (same < stay || all !== stay + added) throw new PdfError("unsupported", "MossPDF couldn't change this text without touching something else on the page, so nothing was saved.", name);
  const boxes = w.lines.flatMap((l, i): Drawn["boxes"] => {
    const p = plans.get(l), dx = shift.get(l.glyphs[0]) ?? 0;
    if (!p) return dx ? [[i, boxOf(l, dx, lenOf(l) + dx)]] : [];
    const first = p.items[0], last = p.items[p.items.length - 1];
    return first ? [[i, boxOf(l, first.x + dx, last.x + last.adv + dx)]] : [];
  });
  return { similar, tight, boxes };
}

const rewrite = (b: Uint8Array, c: { s: number; e: number; by: string }[]) => splice(b, c.sort((x, y) => x.s - y.s).map((x) => ({ ...x, by: ` ${x.by} ` }))); // the space: "TJ/F1" is two words, "Tf12" is not

/** The new words in the line's own font. What is the same at the start and the end keeps its letters and their exact spacing. */
function place(l: Line, text: string, map: Map<string, number>, em: number): Item[] | undefined {
  const { st } = l.glyphs[0].show, f = l.font, old = l.text;
  const adv = (c: number) => ((f.width(c) / 1000) * st.size + st.tc + (f.size === 1 && c === 32 ? st.tw : 0)) * st.tz;
  // common start and end, cut back to whole letters of the file (one code can stand for "ffi")
  let a = 0;
  while (a < old.length && a < text.length && old[a] === text[a]) a++;
  while (a > 0 && a < old.length && l.of[a] >= 0 && l.of[a] === l.of[a - 1]) a--;
  let b = 0;
  while (b < old.length - a && b < text.length - a && old[old.length - 1 - b] === text[text.length - 1 - b]) b++;
  while (b > 0 && b < old.length && l.of[old.length - b] >= 0 && l.of[old.length - b] === l.of[old.length - b - 1]) b--;
  const codes = encode(text.slice(a, text.length - b), map);
  if (!codes) return undefined;
  const items: Item[] = [];
  const old1 = (i: number, dx: number) => items.push({ x: l.at[i] + dx, adv: l.glyphs[i].adv, hex: hex(l.glyphs[i].code, f.size), tz: st.tz, space: l.glyphs[i].text === " " });
  const gaps = l.of.flatMap((g, i) => (g === -1 ? [l.at[l.of[i + 1]] - l.at[l.of[i - 1]] - l.glyphs[l.of[i - 1]].adv] : [])).sort((x, y) => x - y);
  const gap = gaps.length ? gaps[gaps.length >> 1] : SPACE * em;
  const endOf = (i: number) => l.at[i] + l.glyphs[i].adv;
  const startAt = (c: number) => (c >= l.of.length ? endOf(l.glyphs.length - 1) : l.of[c] >= 0 ? l.at[l.of[c]] : endOf(l.of[c - 1])); // where the character at `c` begins
  const first = l.of.slice(0, a).filter((g) => g >= 0), last = l.of.slice(old.length - b).filter((g) => g >= 0);
  [...new Set(first)].forEach((i) => old1(i, 0));
  let x = startAt(a);
  // spaces the file drew wider or narrower than its font says (a justified line) set the pace for new ones
  const spaces = l.glyphs.flatMap((g, i) => (g.text === " " && i + 1 < l.glyphs.length ? [l.at[i + 1] - l.at[i]] : [])).sort((p, q) => p - q);
  const wide = spaces.length ? spaces[spaces.length >> 1] : 0;
  for (const c of codes) {
    if (c === "gap") { x += gap; continue; }
    items.push({ x, adv: adv(c), hex: hex(c, f.size), tz: st.tz, space: f.uni(c) === " " });
    x += f.uni(c) === " " && wide ? wide : adv(c);
  }
  const dx = x - startAt(old.length - b);
  [...new Set(last)].forEach((i) => old1(i, dx));
  return items;
}

/** Makes a justified line end where it did by changing its spaces, as far as that still looks like a line of text. */
function settle(items: Item[], len: number, old: number, em: number): [Item[], number] {
  const before: number[] = []; // spaces to the left of each letter
  let k = 0;
  items.forEach((it, i) => {
    const p = items[i - 1];
    if (p && (p.space || it.x - p.x - p.adv > 0.15 * em)) k++;
    before.push(k);
  });
  if (!k) return [items, len];
  const each = Math.max(-0.1 * em, Math.min(0.25 * em, (old - len) / k));
  return [items.map((it, i) => ({ ...it, x: it.x + each * before[i] })), len + each * k];
}

/** The whole line in a standard font of the same kind, about as wide as the file's own (or Noto Sans for letters beyond those). */
async function similarFont(doc: PDFDocument, res: Res, l: Line, text: string): Promise<Item[]> {
  const { st } = l.glyphs[0].show;
  const latin = [...text].every((c) => WIN_ANSI.test(c));
  const font = latin ? await doc.embedFont(standardFor(l.font.style, l.font.name)) : await pickFont(doc, [text]);
  checkCovered(font, text, "The new text");
  const one = !/^</.test(font.encodeText("a").toString()) || font.encodeText("a").toString().length <= 4;
  const width = (s: string) => [...s].reduce((a, c) => a + font.widthOfTextAtSize(c, st.size) + st.tc + (one && c === " " ? st.tw : 0), 0) * st.tz;
  let k = 1;
  if (latin && [...l.text].every((c) => WIN_ANSI.test(c)) && l.text.length > 3) k = Math.min(1.12, Math.max(0.82, (l.at[l.at.length - 1] + l.glyphs[l.glyphs.length - 1].adv) / width(l.text)));
  return [{ x: 0, adv: width(text) * k, hex: font.encodeText(text).asString(), tz: st.tz * k, font: res.add("Font", font.ref), wide: one ? 2 : 4 }];
}

/** Lines that read on from this one (same baseline, no wide gap) on each side, and how far the line may grow, both in its own units. */
function around(l: Line, all: Line[], v: ReturnType<typeof view>, sx: number, len: number, skip: Set<Line>): [Line[], Line[], { before: number; after: number }] {
  const [ux, uy] = l.dir, em = l.pt / sx;
  const row = all.filter((o) => !skip.has(o) && Math.abs(o.dir[0] - ux) + Math.abs(o.dir[1] - uy) < 0.01 && Math.abs((o.origin[0] - l.origin[0]) * uy - (o.origin[1] - l.origin[1]) * ux) < 0.5 * l.pt)
    .map((o) => {
      const osx = Math.hypot(o.glyphs[0].show.m[0], o.glyphs[0].show.m[1]);
      const a = ((o.origin[0] - l.origin[0]) * ux + (o.origin[1] - l.origin[1]) * uy) / sx;
      return { o, a, b: a + ((o.at[o.at.length - 1] + o.glyphs[o.glyphs.length - 1].adv) * osx) / sx, osx };
    }).sort((p, q) => p.a - q.a);
  const joins = (gap: number) => gap > -0.45 * em && gap < 0.6 * em;
  const after: Line[] = [], before: Line[] = [];
  let hi = len, lo = 0;
  // a line in another scale can't be moved by the same number: it only sets the limit
  for (const r of row.filter((q) => q.a >= len - 0.45 * em)) { if (joins(r.a - hi) && Math.abs(r.osx - sx) < 1e-3 * sx && r.o.glyphs.every((g) => g.show.st.size > 0)) { after.push(r.o); hi = r.b; } else break; }
  for (const r of row.filter((q) => q.b <= 0.45 * em).reverse()) { if (joins(lo - r.b) && Math.abs(r.osx - sx) < 1e-3 * sx && r.o.glyphs.every((g) => g.show.st.size > 0)) { before.push(r.o); lo = r.a; } else break; }
  const nextUp = row.find((q) => q.a >= hi - 0.01 && !after.includes(q.o)), nextDown = [...row].reverse().find((q) => q.b <= lo + 0.01 && !before.includes(q.o));
  // to the edge of the shown page, less a small margin
  const reach = (sign: 1 | -1) => {
    const p = [l.origin[0] + ux * (sign > 0 ? hi : lo) * sx, l.origin[1] + uy * (sign > 0 ? hi : lo) * sx];
    const t = [[ux * sign, v.x0, v.x1, p[0]], [uy * sign, v.y0, v.y1, p[1]]].flatMap(([d, a, b, q]) => (Math.abs(d) < 1e-6 ? [] : [((d > 0 ? b : a) - q) / d]));
    return Math.max(0, Math.min(...t) / sx - 0.5 * em);
  };
  return [before, after, { after: Math.min(reach(1), nextUp ? nextUp.a - hi - 0.25 * em : Infinity), before: Math.min(reach(-1), nextDown ? lo - nextDown.b - 0.25 * em : Infinity) }];
}

/** A layer's resources, copied once so that other pages that share them don't change. */
class Res {
  readonly dict: PDFDict;
  constructor(private doc: PDFDocument, l: Layer) { this.dict = l.res ? l.res.clone(doc.context) : doc.context.obj({}); }
  #own = new Set<string>();
  add(kind: "Font" | "XObject", ref: PDFRef): string {
    let d = this.dict.lookupMaybe(N(kind), PDFDict);
    if (!d || !this.#own.has(kind)) { d = d ? d.clone(this.doc.context) : this.doc.context.obj({}); this.dict.set(N(kind), d); this.#own.add(kind); }
    for (const [k, o] of d.entries()) if (o === ref) return k.decodeText();
    let i = 1;
    while (d.has(N(`MP${i}`))) i++;
    d.set(N(`MP${i}`), ref);
    return `MP${i}`;
  }
}

/** Drops every object nothing points to any more, so the old words leave the file. */
export function sweep(doc: PDFDocument): void {
  const { context: c } = doc, live = new Set<PDFRef>(), todo: PDFObject[] = Object.values(c.trailerInfo).filter((x): x is PDFObject => !!x);
  while (todo.length) {
    const o = todo.pop()!;
    if (o instanceof PDFRef) { if (!live.has(o)) { live.add(o); const t = c.lookup(o); if (t) todo.push(t); } }
    else if (o instanceof PDFDict) todo.push(...o.values());
    else if (o instanceof PDFArray) for (const x of o.asArray()) todo.push(x);
    else if (o instanceof PDFStream) todo.push(...o.dict.values());
  }
  for (const [ref] of c.enumerateIndirectObjects()) if (!live.has(ref)) c.delete(ref);
}

/** One page's edits on its own copy (`PageText.single`), as a PDF to draw. */
export async function retextPreview(single: Uint8Array, edits: TextEdit[], seen: number[][]): Promise<Drawn & { bytes: Uint8Array }> {
  const doc = await loadPdf(single);
  const r = await retextPage(doc, doc.getPages()[0], edits, seen, "this page");
  return { bytes: await doc.save({ useObjectStreams: false }), ...r };
}

/** Every edit, in the whole file. `seen` holds what `textPage` said about each page. */
export async function retext(file: InFile, edits: TextEdit[], seen: Record<number, number[][]>, o: OpOptions, e: Engines): Promise<OpResult> {
  const p = await prepare(file, o, e);
  const doc = await loadPdf(p.bytes);
  const pages = doc.getPages();
  for (const page of [...new Set(edits.map((x) => x.page))]) {
    checkAbort(o.signal);
    if (!pages[page]) throw new PdfError("unsupported", `Page ${page + 1} doesn't exist in "${file.name}".`, file.name);
    await retextPage(doc, pages[page], edits.filter((x) => x.page === page), seen[page], file.name);
  }
  await doc.flush();
  sweep(doc);
  if (o.producerCredit) applyCredit(doc);
  return { bytes: await doc.save({ useObjectStreams: false }), name: `${safeName(file.name, "document").slice(0, -4)}-edited.pdf`, warnings: p.warnings };
}
