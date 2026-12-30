// Walks a page's content the way a viewer does and gathers its text into lines that can be changed: letters of one font, size and colour that
// stand on one baseline without a wide gap. Follows form XObjects. Keeps, for every letter, the operator it came from.
import { PDFArray, PDFDict, PDFName, PDFNumber, PDFRawStream, PDFStream, decodePDFRawStream, type PDFObject, type PDFPage } from "@cantoo/pdf-lib";
import { scanContent, type Tok } from "../core/content";
import { CUSTOM, readFont, type PFont } from "./pagefont";

const N = (s: string) => PDFName.of(s);
export type Mat = [number, number, number, number, number, number];
/** `a` first, then `b`. */
export const mul = (a: Mat, b: Mat): Mat => [
  a[0] * b[0] + a[1] * b[2], a[0] * b[1] + a[1] * b[3], a[2] * b[0] + a[3] * b[2], a[2] * b[1] + a[3] * b[3],
  a[4] * b[0] + a[5] * b[2] + b[4], a[4] * b[1] + a[5] * b[3] + b[5],
];

/** One content stream: the page's own, or a form XObject drawn on it. */
export interface Layer { bytes: Uint8Array; res?: PDFDict; /** How it is drawn: the parent layer and the range and name of its Do. */ from?: { layer: Layer; s: number; e: number; name: string }; stream?: PDFRawStream }
/** Text state at a show operator. */
export interface TState { font?: PFont; fontKey: string; size: number; tc: number; tw: number; tz: number; tl: number; rise: number; mode: number }
/** A show operator (Tj, TJ, ' or "). Distances run along the line in text space, after horizontal scaling. */
export interface Show { layer: Layer; s: number; e: number; op: string; st: TState; /** text space -> user space at the start */ m: Mat; glyphs: Glyph[]; /** where the pen ends */ end: number; /** operands of " */ quote?: [number, number] }
export interface Glyph { show: Show; code: number; text: string; /** from the start of its operator */ x: number; adv: number }
export interface Line {
  glyphs: Glyph[];
  /** Per glyph: its place along the line, from the first one, in text space units. */
  at: number[];
  font: PFont;
  text: string;
  /** Per character of `text`: the glyph it belongs to, or -1 for a space the file doesn't have (only a gap). */
  of: number[];
  /** Corners as a user space box. */
  box: [number, number, number, number];
  origin: [number, number];
  /** Font size as it shows, in points. */
  pt: number;
  /** Direction the letters run, as a unit vector in user space. */
  dir: [number, number];
  why?: string;
  /** Key and value of an ActualText that repeats this text for copying: goes when the text changes. */
  marks: { layer: Layer; s: number; e: number }[];
}

const num = (t: Tok | undefined) => (t?.t === "num" ? t.v : 0);
const LIMIT = 300_000; // letters on one page
const DEEP = 6;

export function contentBytes(o: PDFObject | undefined): Uint8Array {
  const list = o instanceof PDFArray ? Array.from({ length: o.size() }, (_, i) => o.lookup(i)) : [o];
  const parts: Uint8Array[] = [];
  for (const s of list) {
    if (!(s instanceof PDFStream)) continue;
    try { parts.push(s instanceof PDFRawStream ? decodePDFRawStream(s).decode() : s.getContents()); } catch { /* a stream that can't be read draws nothing */ }
  }
  if (parts.length === 1) return parts[0];
  const out = new Uint8Array(parts.reduce((a, p) => a + p.length + 1, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; out[at++] = 10; }
  return out;
}

export interface Walk { lines: Line[]; shows: Show[]; fonts: PFont[]; /** Hidden letters (a scan's search text). */ hidden: number; layer: Layer }

/** `fonts` shares font readings between pages (keyed by the font's dictionary). */
export function walkPage(page: PDFPage, cache = new Map<PDFDict, PFont>()): Walk {
  const top: Layer = { bytes: contentBytes(page.node.Contents()), res: page.node.Resources() };
  const fonts: PFont[] = [], byDict = new Map<PDFDict, PFont>(), shows: Show[] = [], lines: Line[] = [];
  let letters = 0, hidden = 0;
  let cur: Line | undefined, curColour = "", colour = "";

  const fontOf = (layer: Layer, key: string): PFont | undefined => {
    let d: PDFObject | undefined;
    try { d = layer.res?.lookupMaybe(N("Font"), PDFDict)?.lookup(N(key)); } catch { return undefined; }
    if (!(d instanceof PDFDict)) return undefined;
    let f = byDict.get(d);
    if (!f) {
      const known = cache.get(d) ?? readFont(d, 0);
      cache.set(d, known);
      f = { ...known, id: fonts.length };
      fonts.push(f); byDict.set(d, f);
    }
    return f;
  };

  const push = (g: Glyph, marks: Line["marks"], why: string | undefined) => {
    const { m, st } = g.show, font = st.font!;
    const sx = Math.hypot(m[0], m[1]) || 1e-9;
    const p: [number, number] = [m[0] * g.x + m[2] * st.rise + m[4], m[1] * g.x + m[3] * st.rise + m[5]];
    const dir: [number, number] = [m[0] / sx, m[1] / sx];
    const pt = Math.hypot(m[2], m[3]) * Math.abs(st.size);
    if (cur && cur.font === font && cur.glyphs[0].show.layer === g.show.layer && curColour === colour && cur.why === why) {
      const f = cur.glyphs[0].show;
      const same = Math.abs(cur.pt - pt) < 0.01 * pt && Math.abs(cur.dir[0] - dir[0]) + Math.abs(cur.dir[1] - dir[1]) < 0.01 && Math.abs(Math.hypot(f.m[0], f.m[1]) - sx) < 0.001 * sx && f.st.tz === st.tz && f.st.mode === st.mode;
      const dx = p[0] - cur.origin[0], dy = p[1] - cur.origin[1];
      const along = (dx * dir[0] + dy * dir[1]) / sx, off = Math.abs(dx * dir[1] - dy * dir[0]);
      const end = cur.at[cur.at.length - 1] + cur.glyphs[cur.glyphs.length - 1].adv, em = pt / sx;
      // a wide gap between two operators is another cell
      if (same && off < 0.08 * pt && along - end > -0.45 * em && along - end < (cur.glyphs[cur.glyphs.length - 1].show === g.show ? 0.95 : 0.6) * em) { cur.glyphs.push(g); cur.at.push(along); cur.marks.push(...marks.filter((k) => !cur!.marks.includes(k))); return; }
    }
    curColour = colour;
    cur = { glyphs: [g], at: [0], font, text: "", of: [], box: [0, 0, 0, 0], origin: p, pt, dir, why, marks: [...marks] };
    lines.push(cur);
  };

  const walk = (layer: Layer, ctm0: Mat, depth: number, reason?: string) => {
    let ctm = ctm0;
    let st: TState = { fontKey: "", size: 0, tc: 0, tw: 0, tz: 1, tl: 0, rise: 0, mode: 0 };
    let tm: Mat = [1, 0, 0, 1, 0, 0], tlm = tm;
    const stack: { ctm: Mat; st: TState; colour: string }[] = [];
    const marks: ({ layer: Layer; s: number; e: number } | "named" | undefined)[] = [];
    const next = (x: number, y: number) => { tlm = mul([1, 0, 0, 1, x, y], tlm); tm = tlm; };

    const show = (parts: Tok[], op: string, s: number, e: number, quote?: [number, number]) => {
      const f = st.font;
      const sh: Show = { layer, s, e, op, st, m: mul(tm, ctm), glyphs: [], end: 0, quote };
      let x = 0;
      if (f) for (const p of parts) {
        if (p.t === "num") { x -= (p.v / 1000) * st.size * st.tz; continue; }
        if (p.t !== "str") continue;
        for (let i = 0; i + f.size <= p.v.length; i += f.size) {
          const code = f.size === 2 ? p.v[i] * 256 + p.v[i + 1] : p.v[i];
          const adv = ((f.width(code) / 1000) * st.size + st.tc + (f.size === 1 && code === 32 ? st.tw : 0)) * st.tz;
          sh.glyphs.push({ show: sh, code, text: f.uni(code) ?? "\ufffd", x, adv });
          x += adv;
        }
      }
      sh.end = x;
      tm = mul([1, 0, 0, 1, x, 0], tm);
      letters += sh.glyphs.length;
      if (!sh.glyphs.length) return;
      shows.push(sh);
      if (st.mode === 3 || st.mode === 7) { hidden += sh.glyphs.length; cur = undefined; return; }
      const live = marks.filter((k) => k !== undefined);
      const why = reason ?? f!.why ?? (st.mode > 3 ? "This text is used as a cut-out shape." : !(st.size > 0) || !(st.tz > 0) ? "This text is drawn in an unusual way." : live.includes("named") ? "This text has a second copy for screen readers that MossPDF can't change." : undefined);
      for (const g of sh.glyphs) push(g, live.filter((k) => k !== "named"), why);
    };

    scanContent(layer.bytes, ({ op, args, s, e }) => {
      if (letters > LIMIT) return false;
      switch (op) {
        case "q": if (stack.length < 512) stack.push({ ctm, st, colour }); break;
        case "Q": { const t = stack.pop(); if (t) { ctm = t.ctm; st = t.st; colour = t.colour; } break; }
        case "cm": if (args.length >= 6) ctm = mul(args.slice(-6).map(num) as Mat, ctm); break;
        case "BT": tm = tlm = [1, 0, 0, 1, 0, 0]; break;
        case "Tf": { const k = args[0]?.t === "name" ? args[0].v : ""; st = { ...st, fontKey: k, font: fontOf(layer, k), size: num(args[1]) }; break; }
        case "Tc": st = { ...st, tc: num(args[0]) }; break;
        case "Tw": st = { ...st, tw: num(args[0]) }; break;
        case "Tz": st = { ...st, tz: num(args[0]) / 100 }; break;
        case "TL": st = { ...st, tl: num(args[0]) }; break;
        case "Ts": st = { ...st, rise: num(args[0]) }; break;
        case "Tr": st = { ...st, mode: num(args[0]) }; break;
        case "Td": next(num(args[0]), num(args[1])); break;
        case "TD": st = { ...st, tl: -num(args[1]) }; next(num(args[0]), num(args[1])); break;
        case "Tm": if (args.length >= 6) tm = tlm = args.slice(-6).map(num) as Mat; break;
        case "T*": next(0, -st.tl); break;
        case "Tj": show(args, op, s, e); break;
        case "TJ": show(args[0]?.t === "arr" ? args[0].v : [], op, s, e); break;
        case "'": next(0, -st.tl); show(args, op, s, e); break;
        case '"': st = { ...st, tw: num(args[0]), tc: num(args[1]) }; next(0, -st.tl); show(args.slice(2), op, s, e, [num(args[0]), num(args[1])]); break;
        case "g": case "rg": case "k": case "cs": case "sc": case "scn": case "G": case "RG": case "K": case "SCN":
          if (op === "g" || op === "rg" || op === "k" || op === "cs" || op === "sc" || op === "scn") colour = `${op}${args.map((a) => (a.t === "num" ? a.v : a.t === "name" ? a.v : "")).join(" ")}`;
          break;
        case "BDC": case "BMC": {
          const d = args[1];
          let mark: (typeof marks)[number];
          if (op === "BDC" && d?.t === "dict") {
            for (let i = 0; i + 1 < d.v.length; i += 2) { const k = d.v[i]; if (k.t === "name" && k.v === "ActualText") mark = { layer, s: k.s, e: d.v[i + 1].e }; }
          } else if (op === "BDC" && d?.t === "name") {
            try { if (layer.res?.lookupMaybe(N("Properties"), PDFDict)?.lookupMaybe(N(d.v), PDFDict)?.has(N("ActualText"))) mark = "named"; } catch { /* not there */ }
          }
          marks.push(mark);
          break;
        }
        case "EMC": marks.pop(); break;
        case "Do": {
          const k = args[0]?.t === "name" ? args[0].v : "";
          let x: PDFObject | undefined;
          try { x = layer.res?.lookupMaybe(N("XObject"), PDFDict)?.lookup(N(k)); } catch { break; }
          if (!(x instanceof PDFRawStream) || depth >= DEEP || x.dict.lookupMaybe(N("Subtype"), PDFName)?.decodeText() !== "Form") break;
          const mt = x.dict.lookup(N("Matrix"));
          const m = mt instanceof PDFArray && mt.size() === 6 ? (Array.from({ length: 6 }, (_, i) => { const v = mt.lookup(i); return v instanceof PDFNumber ? v.asNumber() : 0; }) as Mat) : ([1, 0, 0, 1, 0, 0] as Mat);
          const own = x.dict.lookup(N("Resources"));
          cur = undefined;
          walk({ bytes: contentBytes(x), res: own instanceof PDFDict ? own : layer.res, from: { layer, s, e, name: k }, stream: x }, mul(m, ctm), depth + 1, reason);
          cur = undefined;
          break;
        }
      }
    });
  };
  walk(top, [1, 0, 0, 1, 0, 0], 0);
  for (const l of lines) finish(l);
  return { lines: lines.filter((l) => l.text.trim()), shows, fonts, hidden, layer: top };
}

/** The line's words (a gap of a fifth of the size reads as a space) and its box. */
function finish(l: Line): void {
  const { m } = l.glyphs[0].show, em = l.pt / (Math.hypot(m[0], m[1]) || 1e-9);
  let end = 0;
  l.glyphs.forEach((g, i) => {
    if (i && l.at[i] - end > 0.18 * em && !/\s$/.test(l.text) && !/^\s/.test(g.text)) { l.text += " "; l.of.push(-1); }
    const t = g.text.replace(/\u00a0/g, " ");
    l.text += t;
    for (let k = 0; k < t.length; k++) l.of.push(i);
    end = l.at[i] + g.adv;
  });
  if (l.glyphs.filter((g) => g.text === "\ufffd").length * 3 > l.glyphs.length) l.why ??= CUSTOM; // a letter or two that can't be read may stay as they are
  if (SHAPED.test(l.text)) l.why ??= "This text runs from right to left or joins its letters, and MossPDF can't set those yet.";
  l.box = boxOf(l, 0, end);
}

/** Hebrew, Arabic and their neighbours, the scripts of India and South-East Asia, and Arabic's ready-joined forms. */
const SHAPED = /[\u0590-\u08ff\u0900-\u109f\u1780-\u17ff\ufb1d-\ufdff\ufe70-\ufefc]/;

/** The user space box of a stretch of the line, in the units of `Line.at`. */
export function boxOf(l: Line, from: number, to: number): Line["box"] {
  const sh = l.glyphs[0].show, sx = Math.hypot(sh.m[0], sh.m[1]) || 1e-9;
  const [ux, uy] = l.dir, up: [number, number] = [sh.m[2], sh.m[3]], k = Math.abs(sh.st.size);
  const xs: number[] = [], ys: number[] = [];
  for (const a of [from, to]) for (const v of [-0.24, 0.88]) { xs.push(l.origin[0] + ux * a * sx + up[0] * k * v); ys.push(l.origin[1] + uy * a * sx + up[1] * k * v); }
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
}
