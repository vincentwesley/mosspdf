// Lays a neutral 2D drawing (src/cad/dxf/types.ts) out on a paper sheet at a scale, and writes it as a vector PDF.
// A small PDF writer of its own (paths, fills and Helvetica text) instead of pdf-lib, so the CAD chunk stays small and pdf-lib
// stays in the ops worker. Pure apart from CompressionStream: runs in the CAD worker and in the unit tests.
import type { Bounds, Drawing, Prim, TextPrim } from "../dxf/types";
import { CAP, widthOf, winAnsi } from "./helv";

export interface Sheet { id: string; label: string; /** Portrait, in mm. */ w: number; h: number }
export const SHEETS: Sheet[] = [
  { id: "a4", label: "A4", w: 210, h: 297 },
  { id: "a3", label: "A3", w: 297, h: 420 },
  { id: "a2", label: "A2", w: 420, h: 594 },
  { id: "a1", label: "A1", w: 594, h: 841 },
  { id: "a0", label: "A0", w: 841, h: 1189 },
  { id: "letter", label: "Letter", w: 215.9, h: 279.4 },
  { id: "tabloid", label: "Tabloid (ANSI B)", w: 279.4, h: 431.8 },
  { id: "ansi-c", label: "ANSI C", w: 431.8, h: 558.8 },
  { id: "ansi-d", label: "ANSI D", w: 558.8, h: 863.6 },
  { id: "ansi-e", label: "ANSI E", w: 863.6, h: 1117.6 },
];
/** The usual drawing scales (1:N). 0 means "fit to the sheet". */
export const SCALES = [1, 2, 5, 10, 20, 25, 50, 75, 100, 125, 200, 250, 500, 1000, 1250, 2000, 2500, 5000];
/** Paper margin on every side, and the height of the title line under the drawing, in mm. */
export const MARGIN = 10, TITLE_H = 6;

export interface PdfOptions {
  sheet: string;
  orient: "auto" | "portrait" | "landscape";
  /** 1:N; 0 = scale to fit the sheet. */
  scale: number;
  /** Layers to draw. Default: every layer that is not off, frozen or set not to print. */
  layers?: string[];
  /** Everything in black (fills in grey), like a monochrome plot style. Otherwise colours as drawn, with white and pale yellow shown as black. */
  mono: boolean;
  /** Text for the title line under the drawing (usually the file name); empty = no title line. */
  title: string;
  /** Name MossPDF as the PDF's producer (the "Credit MossPDF" setting). */
  producer: boolean;
  /** Leave the scale out of the title line (a page of text, such as a summary, has no drawing scale). */
  noScale?: boolean;
}

export interface Placement {
  sheet: Sheet;
  /** Page size in mm, after orientation. */
  pageW: number; pageH: number;
  landscape: boolean;
  /** The drawing scale 1:N (for "fit", the scale it worked out to, not rounded). */
  n: number;
  fitted: boolean;
  /** Visible extent, in drawing units. */
  bounds: Bounds;
  /** Points per drawing unit, and the page position (pt) of bounds.minX / minY. */
  k: number; ox: number; oy: number;
}
export type Layout = ({ ok: true } & Placement) | { ok: false; message: string };

/** The layers drawn by default: those not turned off, frozen or set not to print. */
export const defaultLayers = (d: Drawing) => d.layers.filter((l) => !l.off && !l.noPlot).map((l) => l.name);

/** Extent of the primitives on the given layers, text boxes included. */
export function visibleBounds(d: Drawing, layers: Set<string>): Bounds | null {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  const add = (pts: number[]) => {
    for (let i = 0; i < pts.length; i += 2) {
      const x = pts[i], y = pts[i + 1];
      if (x < minX) minX = x; if (x > maxX) maxX = x;
      if (y < minY) minY = y; if (y > maxY) maxY = y;
    }
  };
  for (const p of d.prims) {
    if (!layers.has(p.layer)) continue;
    if (p.k === "path") add(p.pts);
    else if (p.k === "fill") p.rings.forEach(add);
    else add(textCorners(p));
  }
  return minX <= maxX ? { minX, minY, maxX, maxY } : null;
}

const MM_PT = 72 / 25.4;
/** "420 mm" or "1.21 m". */
export const dim = (mm: number) => (mm < 1000 ? `${Math.round(mm)} mm` : `${(mm / 1000).toFixed(2)} m`);
/** "1:100", or "about 1:137" for a fitted scale. */
export const scaleLabel = (n: number, fitted: boolean) => {
  if (!fitted) return `1:${n}`;
  const r = n >= 10 ? Math.round(n) : Number(n.toPrecision(2));
  return r >= 1 ? `about 1:${r}` : `about ${Number((1 / r).toPrecision(2))}:1`;
};

/** Where the drawing goes on the sheet, or a plain sentence on why it can't go there. `extent` replaces the drawing's own visible
 * extent: pages that share one (the storeys of a building) come out at the same scale, lined up. */
export function layout(d: Drawing, o: PdfOptions, extent?: Bounds | null): Layout {
  const sheet = SHEETS.find((s) => s.id === o.sheet) ?? SHEETS[1];
  const b = extent ?? visibleBounds(d, new Set(o.layers ?? defaultLayers(d)));
  if (!b) return { ok: false, message: d.prims.length ? "Every layer with something on it is turned off. Turn at least one on." : "This drawing has nothing MossPDF can draw in its model space." };
  // A single point or a straight line along one axis still gets a sheet: treat it as at least a millimetre each way.
  const wmm = Math.max((b.maxX - b.minX) * d.unit.mm, 1), hmm = Math.max((b.maxY - b.minY) * d.unit.mm, 1);
  const landscape = o.orient === "landscape" || (o.orient === "auto" && wmm > hmm);
  const pageW = landscape ? sheet.h : sheet.w, pageH = landscape ? sheet.w : sheet.h;
  const title = o.title ? TITLE_H : 0;
  const aw = pageW - 2 * MARGIN, ah = pageH - 2 * MARGIN - title;
  const fitted = !(o.scale > 0);
  const n = fitted ? Math.max(wmm / aw, hmm / ah) : o.scale;
  if (!fitted && (wmm / n > aw + 1e-6 || hmm / n > ah + 1e-6)) {
    const fitsAt = SCALES.find((s) => s > n && wmm / s <= aw && hmm / s <= ah);
    const bigger = SHEETS.filter((s) => s.w * s.h > sheet.w * sheet.h).find((s) => {
      const [a, c] = landscape ? [s.h, s.w] : [s.w, s.h];
      return wmm / n <= a - 2 * MARGIN && hmm / n <= c - 2 * MARGIN - title;
    });
    const tries = [fitsAt && `1:${fitsAt}`, bigger && `a bigger sheet such as ${bigger.label}`].filter(Boolean);
    return { ok: false, message: `At 1:${n} the drawing is ${dim(wmm / n)} by ${dim(hmm / n)}, bigger than ${sheet.label} ${landscape ? "landscape" : "portrait"} leaves room for. ${tries.length ? `Try ${tries.join(", or ")}, or Fit to sheet.` : "Try Fit to sheet."}` };
  }
  const k = (d.unit.mm / n) * MM_PT;
  // Centred in the area above the title line.
  const ox = (MARGIN + (aw - ((b.maxX - b.minX) * d.unit.mm) / n) / 2) * MM_PT;
  const oy = (MARGIN + title + (ah - ((b.maxY - b.minY) * d.unit.mm) / n) / 2) * MM_PT;
  return { ok: true, sheet, pageW, pageH, landscape, n, fitted, bounds: b, k, ox, oy };
}

// ---- content stream ----

const f2 = (v: number) => { const r = Math.round(v * 100) / 100; return r === 0 ? "0" : String(r); };
const f4 = (v: number) => { const r = Math.round(v * 10000) / 10000; return r === 0 ? "0" : String(r); };
type Rgb = [number, number, number];
const rgbOf = (c: number): Rgb => [(c >> 16) & 255, (c >> 8) & 255, c & 255];
const lum = ([r, g, b]: Rgb) => (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
/** Line and text colour on white paper. CAD's white (colour 7) and other very pale colours, made for a dark screen, print black. */
export function inkOf(c: number, mono: boolean): Rgb {
  if (mono) return [0, 0, 0];
  const rgb = rgbOf(c);
  return lum(rgb) > 0.8 ? [0, 0, 0] : rgb;
}
/** Fill colour: solid fills as their ink; pattern and gradient hatches as a light tint of it. */
export function fillOf(c: number, mono: boolean, pattern: boolean): Rgb {
  const ink = inkOf(c, mono);
  if (!pattern) return mono ? [0, 0, 0] : ink;
  return mono ? [217, 217, 217] : ink.map((v) => Math.round(v * 0.25 + 255 * 0.75)) as Rgb;
}
const col = ([r, g, b]: Rgb, op: string) => `${f4(r / 255)} ${f4(g / 255)} ${f4(b / 255)} ${op}`;

/** Collects content in ~1 MB strings and hands each to `flush` (the compressor). */
class Sink {
  parts: string[] = [];
  size = 0;
  constructor(private flush: (s: string) => Promise<void>) {}
  async put(s: string) {
    this.parts.push(s);
    this.size += s.length;
    if (this.size > 1 << 20) await this.drain();
  }
  async drain() {
    if (!this.parts.length) return;
    const s = this.parts.join("");
    this.parts = []; this.size = 0;
    await this.flush(s);
  }
}

/** PDF string bytes for WinAnsi codes: printable ASCII as is, the rest as octal escapes, so the content stays ASCII. */
const pdfStr = (codes: number[]) => codes.map((c) => (c === 40 || c === 41 || c === 92 ? "\\" + String.fromCharCode(c) : c < 32 || c > 126 ? "\\" + c.toString(8).padStart(3, "0") : String.fromCharCode(c))).join("");

/** Encodes text for Helvetica; characters it can't show become "?" and are counted. */
function encode(s: string, bad: Set<string>): number[] {
  const out: number[] = [];
  for (const ch of s) {
    const c = winAnsi(ch === "\t" ? " " : ch);
    if (c < 0) { bad.add(ch); out.push(63); } else out.push(c);
  }
  return out;
}

/** Greedy word wrap to `max` (1/1000 em). A single word longer than the line stays whole. */
function wrap(codes: number[], max: number): number[][] {
  if (widthOf(codes) <= max) return [codes];
  const words: number[][] = [];
  let w: number[] = [];
  for (const c of codes) { if (c === 32) { words.push(w); w = []; } else w.push(c); }
  words.push(w);
  const lines: number[][] = [];
  let line: number[] = [];
  for (const word of words) {
    const next = line.length ? [...line, 32, ...word] : word;
    if (line.length && widthOf(next) > max) { lines.push(line); line = word; } else line = next;
  }
  lines.push(line);
  return lines;
}

/** A text's lines as Helvetica codes, wrapped to an MTEXT box. Wrapping doesn't depend on the scale: width and height scale together. */
function textLines(t: TextPrim, bad: Set<string>): number[][] {
  const wf = t.wf > 0 ? t.wf : 1;
  const max = t.wrap > 0 && t.h > 0 ? (t.wrap * CAP) / (t.h * wf) : 0;
  return t.s.split("\n").flatMap((l) => { const c = encode(l, bad); return max > 0 ? wrap(c, max) : [c]; });
}
/** Where the first line's baseline sits relative to the insertion point, for `n` lines of cap height `cap` (any unit). */
const firstBaseline = (va: TextPrim["va"], n: number, cap: number) => {
  const lead = cap * 1.6, H = cap + (n - 1) * lead;
  return va === 3 ? -cap : va === 2 ? H / 2 - cap : (n - 1) * lead;
};

/** The corners of a text's box in drawing units, measured with Helvetica's real widths (the reader's own box is a rough guess). */
export function textCorners(t: TextPrim): number[] {
  const lines = textLines(t, new Set());
  const em = (t.h * 1000) / CAP, wf = t.wf > 0 ? t.wf : 1;
  const ws = lines.map((c) => (widthOf(c) / 1000) * em * wf);
  const w = Math.max(0, ...ws);
  const top = firstBaseline(t.va, lines.length, t.h) + t.h, bottom = top - t.h - (lines.length - 1) * t.h * 1.6 - 0.3 * t.h;
  const x0 = t.ha === 0 ? 0 : t.ha === 1 ? -w / 2 : -w;
  const c = Math.cos(t.rot), s = Math.sin(t.rot);
  const out: number[] = [];
  for (const [px, py] of [[x0, bottom], [x0 + w, bottom], [x0 + w, top], [x0, top]]) out.push(t.x + px * c - py * s, t.y + px * s + py * c);
  return out;
}

/** The text operators for one TEXT/MTEXT, in page points. Empty when it would be under a twentieth of a point tall. */
export function textOps(t: TextPrim, k: number, px: number, py: number, bad: Set<string>): string {
  const cap = t.h * k;
  if (!(cap > 0.05)) return "";
  const size = (cap * 1000) / CAP;
  const wf = t.wf > 0 ? t.wf : 1;
  const lines = textLines(t, bad);
  const lead = cap * 1.6, first = firstBaseline(t.va, lines.length, cap);
  const c = Math.cos(t.rot), s = Math.sin(t.rot);
  let out = "";
  lines.forEach((codes, i) => {
    if (!codes.length) return;
    const w = (widthOf(codes) / 1000) * size * wf;
    const dx = t.ha === 0 ? 0 : t.ha === 1 ? -w / 2 : -w, dy = first - i * lead;
    out += `BT /F1 ${f2(size)} Tf ${f4(c * wf)} ${f4(s * wf)} ${f4(-s)} ${f4(c)} ${f2(px + dx * c - dy * s)} ${f2(py + dx * s + dy * c)} Tm (${pdfStr(codes)}) Tj ET\n`;
  });
  return out;
}

/** A PDF text string: plain ASCII as a literal, anything else as UTF-16BE hex. */
const infoStr = (s: string) => (/^[\x20-\x7e]*$/.test(s)
  ? `(${s.replace(/[()\\]/g, (m) => "\\" + m)})`
  : `<FEFF${[...s].map((ch) => { const u = ch.codePointAt(0)!; if (u < 0x10000) return u.toString(16).padStart(4, "0"); const v = u - 0x10000; return ((0xd800 + (v >> 10)).toString(16) + (0xdc00 + (v & 1023)).toString(16)); }).join("").toUpperCase()}>`);

export const PRODUCER = "MossPDF by Vin's Atelier"; // the same credit the PDF tools write (src/ops/assemble.ts)

export interface PdfResult {
  bytes: Uint8Array;
  placement: Placement;
  /** Plain sentences about this PDF (characters Helvetica can't show). The drawing's own warnings are separate. */
  warnings: string[];
}
export interface WriteHooks { signal?: AbortSignal; progress?: (done: number, total: number) => void }

async function compressor(): Promise<{ write(s: string): Promise<void>; finish(): Promise<{ bytes: Uint8Array; flate: boolean }> }> {
  const enc = new TextEncoder();
  if (typeof CompressionStream === "undefined") {
    const chunks: Uint8Array[] = [];
    return { write: async (s) => void chunks.push(enc.encode(s)), finish: async () => ({ bytes: concat(chunks), flate: false }) };
  }
  const cs = new CompressionStream("deflate"); // zlib wrapper, which is what /FlateDecode expects
  const w = cs.writable.getWriter();
  const out = new Response(cs.readable).arrayBuffer();
  return {
    write: (s) => w.write(enc.encode(s)),
    finish: async () => { await w.close(); return { bytes: new Uint8Array(await out), flate: true }; },
  };
}
function concat(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}

/** One page to write: a drawing, its options, and the extent it shares with other pages (see `layout`). */
export interface PdfPage { d: Drawing; o: PdfOptions; extent?: Bounds | null }

/** The drawing as a one-page vector PDF. Throws an Error with a plain sentence when it doesn't fit (see `layout`). */
export async function drawingToPdf(d: Drawing, o: PdfOptions, hooks: WriteHooks = {}): Promise<PdfResult> {
  const r = await drawingsToPdf([{ d, o }], o, hooks);
  return { bytes: r.bytes, placement: r.placements[0], warnings: r.warnings };
}

/** Several drawings as one vector PDF, a page each. `info` gives the document's title and producer. */
export async function drawingsToPdf(pages: PdfPage[], info: Pick<PdfOptions, "title" | "producer">, hooks: WriteHooks = {}): Promise<{ bytes: Uint8Array; placements: Placement[]; warnings: string[] }> {
  const placed = pages.map((p) => {
    const L = layout(p.d, p.o, p.extent);
    if (!L.ok) throw new Error(L.message);
    return L;
  });
  const bad = new Set<string>();
  const total = pages.reduce((n, p) => n + p.d.prims.length * 3, 0);
  let done = 0;
  const tick = () => {
    if (++done % 20000) return;
    if (hooks.signal?.aborted) throw new DOMException("Cancelled.", "AbortError");
    hooks.progress?.(done, total);
  };
  const streams: { bytes: Uint8Array; flate: boolean }[] = [];
  for (let i = 0; i < pages.length; i++) streams.push(await pageContent(pages[i].d, pages[i].o, placed[i], bad, tick));

  // Objects: 1 catalog, 2 pages, 3 font, 4 info, then a page and its content stream for each page.
  const n = pages.length;
  const pageObj = (i: number) => 5 + 2 * i;
  const head = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    `<< /Type /Pages /Kids [${pages.map((_, i) => `${pageObj(i)} 0 R`).join(" ")}] /Count ${n} >>`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>",
    `<< ${info.title ? `/Title ${infoStr(info.title)} ` : ""}${info.producer ? `/Producer ${infoStr(PRODUCER)} ` : ""}>>`,
  ];
  const enc = new TextEncoder();
  const parts: Uint8Array[] = [];
  let at = 0;
  const offsets: number[] = [];
  const push = (b: Uint8Array | string) => { const u = typeof b === "string" ? enc.encode(b) : b; parts.push(u); at += u.length; };
  const obj = (body: string) => { offsets.push(at); push(`${offsets.length} 0 obj\n${body}\nendobj\n`); };
  push(new Uint8Array([...enc.encode("%PDF-1.7\n%"), 0xe2, 0xe3, 0xcf, 0xd3, 10])); // the binary comment marks the file as binary
  head.forEach(obj);
  placed.forEach((L, i) => {
    const { bytes: content, flate } = streams[i];
    obj(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${f2(L.pageW * MM_PT)} ${f2(L.pageH * MM_PT)}] /Resources << /Font << /F1 3 0 R >> >> /Contents ${pageObj(i) + 1} 0 R >>`);
    offsets.push(at);
    push(`${offsets.length} 0 obj\n<< /Length ${content.length}${flate ? " /Filter /FlateDecode" : ""} >>\nstream\n`);
    push(content);
    push("\nendstream\nendobj\n");
  });
  const xref = at;
  push(`xref\n0 ${offsets.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}`);
  push(`trailer\n<< /Size ${offsets.length + 1} /Root 1 0 R /Info 4 0 R >>\nstartxref\n${xref}\n%%EOF\n`);

  const warnings = bad.size ? [`Some characters can't be shown in this PDF's font yet and were printed as "?": ${[...bad].slice(0, 12).join(" ")}${bad.size > 12 ? " and more" : ""}.`] : [];
  return { bytes: concat(parts), placements: placed, warnings };
}

/** One page's content stream, compressed when the browser can. */
async function pageContent(d: Drawing, o: PdfOptions, L: Placement, bad: Set<string>, tick: () => void): Promise<{ bytes: Uint8Array; flate: boolean }> {
  const layers = new Set(o.layers ?? defaultLayers(d));
  const { k, ox, oy, bounds: b } = L;
  const X = (x: number) => f2(ox + (x - b.minX) * k), Y = (y: number) => f2(oy + (y - b.minY) * k);
  const z = await compressor();
  const sink = new Sink((s) => z.write(s));
  let stroke = "", fill = "", width = "";
  const setFill = (c: string) => (c === fill ? "" : (fill = c) + "\n");
  const ring = (pts: number[]) => {
    let s = `${X(pts[0])} ${Y(pts[1])} m`;
    for (let i = 2; i < pts.length; i += 2) s += ` ${X(pts[i])} ${Y(pts[i + 1])} l`;
    return s;
  };

  await sink.put("1 J 1 j\n");
  // Drawing order: fills at the back, then lines, then text, so hatches never hide the walls and labels stay readable.
  const pass = async (kind: Prim["k"], draw: (p: never) => string) => {
    for (const p of d.prims) {
      tick();
      if (p.k !== kind || !layers.has(p.layer)) continue;
      const s = draw(p as never);
      if (s) await sink.put(s);
    }
  };
  await pass("fill", (p: Extract<Prim, { k: "fill" }>) => {
    const rings = p.rings.filter((r) => r.length >= 6);
    return rings.length ? setFill(col(fillOf(p.color, o.mono, !!p.pattern), "rg")) + rings.map((r) => ring(r) + " h").join(" ") + " f*\n" : "";
  });
  await pass("path", (p: Extract<Prim, { k: "path" }>) => {
    if (p.pts.length < 2) return "";
    let s = "";
    const sc = col(inkOf(p.color, o.mono), "RG");
    if (sc !== stroke) s += (stroke = sc) + "\n";
    const lw = f2(Math.max(p.lw, 0) * MM_PT);
    if (lw !== width) s += `${(width = lw)} w\n`;
    // A lone point is a zero-length line: with round caps it prints as a dot.
    const pts = p.pts.length === 2 ? [p.pts[0], p.pts[1], p.pts[0], p.pts[1]] : p.pts;
    return s + ring(pts) + (p.closed ? " h S\n" : " S\n");
  });
  await pass("text", (p: TextPrim) => {
    const ops = textOps(p, k, ox + (p.x - b.minX) * k, oy + (p.y - b.minY) * k, bad);
    return ops && setFill(col(inkOf(p.color, o.mono), "rg")) + ops;
  });

  if (o.title) {
    const label = `${scaleLabel(L.n, L.fitted)} on ${L.sheet.label}${L.fitted ? "" : " (print at actual size)"}`;
    const codes = encode(o.noScale ? o.title : `${o.title}  \u00b7  ${label}`, bad);
    await sink.put(`${setFill("0.35 0.35 0.35 rg")}BT /F1 7 Tf 1 0 0 1 ${f2(MARGIN * MM_PT)} ${f2((MARGIN + 1.5) * MM_PT)} Tm (${pdfStr(codes)}) Tj ET\n`);
  }
  await sink.drain();
  return z.finish();
}
