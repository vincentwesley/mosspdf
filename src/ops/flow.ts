// Document to PDF (D43): lays out a block model (core/flow.ts) on A4 or Letter pages with real, selectable text.
// Headings become bookmarks, web and mail links stay clickable, pictures keep their shape. Text is Helvetica (bold, italic) and
// Courier when every character is WinAnsi, otherwise Noto Sans (ufont.ts); characters the font lacks are shown as "?" and counted.
import { PDFArray, PDFDocument, PDFName, PDFString, StandardFonts, rgb, type PDFFont, type PDFImage, type PDFPage } from "@cantoo/pdf-lib";
import { FLOW_LIMITS, safeHref, type Block, type FlowInput, type Run } from "../core/flow";
import { WIN_ANSI } from "../core/winansi";
import { CREATOR } from "./assemble";
import { applyCredit } from "./metadata";
import { checkAbort } from "./open";
import { writeOutlineItems, type BookmarkItem } from "./outline";
import { pickFont } from "./ufont";
import { PdfError, type OpOptions, type OpResult, type Warning } from "./types";

export interface FlowOptions { size?: "a4" | "letter"; fontSize?: number; name?: string }

const PAGES = { a4: [595.28, 841.89], letter: [612, 792] } as const;
const MARGIN = 56;
const INK = rgb(0.1, 0.1, 0.1), MUTED = rgb(0.38, 0.38, 0.38), LINK = rgb(0.05, 0.3, 0.65), RULE = rgb(0.75, 0.75, 0.75), CODE_BG = rgb(0.95, 0.95, 0.95);
const H_SIZE = { 1: 1.8, 2: 1.45, 3: 1.2, 4: 1.05 } as const;

interface Fonts { r: PDFFont; b: PDFFont; i: PDFFont; bi: PDFFont; mono: PDFFont }
interface Piece { text: string; font: PDFFont; size: number; w: number; space: boolean; href?: string; color: ReturnType<typeof rgb> }

/** A URI as a PDF literal string: only printable ASCII (the rest percent-encoded) with ( ) \\ escaped, so the text can't end the string. */
export const asciiEscape = (u: string) => [...new TextEncoder().encode(u)].map((b) => (b < 0x21 || b > 0x7e ? `%${b.toString(16).toUpperCase().padStart(2, "0")}` : String.fromCharCode(b))).join("").replace(/[()\\]/g, (c) => `\\${c}`);

const isBlock = (b: unknown): b is Block => !!b && typeof b === "object" && typeof (b as Block).t === "string";
const runsOk = (r: unknown): r is Run[] => Array.isArray(r) && r.every((x) => x && typeof x.text === "string");

/** The input arrives from the page: check its shape and sizes before laying anything out. */
function check(input: FlowInput): void {
  if (!input || !Array.isArray(input.blocks) || !Array.isArray(input.images)) throw new PdfError("unsupported", "The document couldn't be read. Try another file.");
  if (!input.blocks.length) throw new PdfError("empty", "This file has no text or pictures to put in a PDF.");
  if (input.blocks.length > FLOW_LIMITS.blocks) throw new PdfError("too-large", "This document is too long to convert here. Split it into smaller files and try again.");
  if (input.images.length > FLOW_LIMITS.images || input.images.reduce((n, im) => n + (im?.bytes?.length ?? 0), 0) > FLOW_LIMITS.imageBytes)
    throw new PdfError("too-large", "This document has too many or too large pictures to convert here.");
  let chars = 0;
  for (const b of input.blocks) {
    if (!isBlock(b)) throw new PdfError("unsupported", "The document couldn't be read. Try another file.");
    if (["h", "p", "li", "quote"].includes(b.t) || "runs" in b) { if (!runsOk((b as { runs?: unknown }).runs)) throw new PdfError("unsupported", "The document couldn't be read. Try another file."); chars += (b as { runs: Run[] }).runs.reduce((n, r) => n + r.text.length, 0); }
    if (b.t === "pre") chars += String(b.text ?? "").length;
    if (b.t === "table") {
      if (!Array.isArray(b.rows) || b.rows.length > FLOW_LIMITS.tableRows || b.rows.some((row) => !Array.isArray(row) || row.length > FLOW_LIMITS.tableCols || !row.every(runsOk)))
        throw new PdfError("too-large", "A table in this document is too big to convert here.");
      for (const row of b.rows) for (const c of row) chars += c.reduce((n, r) => n + r.text.length, 0);
    }
  }
  if (chars > FLOW_LIMITS.chars) throw new PdfError("too-large", "This document is too long to convert here. Split it into smaller files and try again.");
}

function allText(blocks: Block[]): string[] {
  const out: string[] = [];
  for (const b of blocks) {
    if ("runs" in b) for (const r of b.runs) out.push(r.text);
    if (b.t === "li") out.push(b.mark);
    if (b.t === "pre") out.push(b.text);
    if (b.t === "table") for (const row of b.rows) for (const c of row) for (const r of c) out.push(r.text);
  }
  return out;
}

/** Call with the engines created (they load the Noto Sans bytes that `pickFont` uses). */
export async function flowToPdf(input: FlowInput, opts: FlowOptions, o: OpOptions): Promise<OpResult> {
  check(input);
  const [W, H] = PAGES[opts.size === "letter" ? "letter" : "a4"];
  const base = Math.min(16, Math.max(8, Number(opts.fontSize) || 11));
  const doc = await PDFDocument.create({ updateMetadata: false });
  const texts = allText(input.blocks);
  const main = await pickFont(doc, texts);
  const standard = main.name === "Helvetica";
  const f: Fonts = standard
    ? { r: main, b: await doc.embedFont(StandardFonts.HelveticaBold), i: await doc.embedFont(StandardFonts.HelveticaOblique), bi: await doc.embedFont(StandardFonts.HelveticaBoldOblique), mono: await doc.embedFont(StandardFonts.Courier) }
    : { r: main, b: main, i: main, bi: main, mono: main };
  const known = standard ? null : new Set(main.getCharacterSet());
  let missing = 0;
  const fix = (s: string) => s.replace(/[^\n]/gu, (c) => {
    if (c === "\t") return "    ";
    if (standard ? WIN_ANSI.test(c) : known!.has(c.codePointAt(0)!)) return c;
    if (/[\u200b-\u200d\ufeff\u00ad]/.test(c)) return "";
    missing++;
    return "?";
  });

  const CW = W - 2 * MARGIN;
  const BOTTOM = H - MARGIN;
  let page: PDFPage = doc.addPage([W, H]);
  let y = MARGIN; // distance from the top
  let fresh = true; // nothing drawn on this page yet
  const outline: BookmarkItem[] = [];
  const links: { page: PDFPage; x: number; y: number; w: number; h: number; href: string }[] = [];
  const images = new Map<number, PDFImage>();
  const warnings: Warning[] = [];
  let badPictures = 0;

  const newPage = () => { page = doc.addPage([W, H]); y = MARGIN; fresh = true; };
  const room = (h: number) => { if (y + h > BOTTOM && !fresh) newPage(); };
  const fontOf = (r: Run) => (r.code ? f.mono : r.b && r.i ? f.bi : r.b ? f.b : r.i ? f.i : f.r);

  /** Words and spaces, each measured; a word wider than the line is cut into pieces that fit. */
  function pieces(runs: Run[], size: number, width: number, bold = false): Piece[] {
    const out: Piece[] = [];
    for (const r of runs) {
      const font = fontOf(bold ? { ...r, b: true } : r);
      const sz = r.code ? size * 0.9 : size;
      const href = safeHref(r.href);
      for (const part of fix(r.text).split(/( +)/)) {
        if (!part) continue;
        const space = part.startsWith(" ");
        let w = font.widthOfTextAtSize(part, sz);
        if (!space && w > width) {
          let cur = "";
          for (const ch of part) {
            if (cur && font.widthOfTextAtSize(cur + ch, sz) > width) { out.push({ text: cur, font, size: sz, w: font.widthOfTextAtSize(cur, sz), space: false, href, color: href ? LINK : INK }); cur = ""; }
            cur += ch;
          }
          if (cur) { w = font.widthOfTextAtSize(cur, sz); out.push({ text: cur, font, size: sz, w, space: false, href, color: href ? LINK : INK }); }
          continue;
        }
        out.push({ text: part, font, size: sz, w, space, href, color: href ? LINK : INK });
      }
    }
    return out;
  }

  function lines(ps: Piece[], width: number): Piece[][] {
    const out: Piece[][] = [];
    let line: Piece[] = [], lw = 0;
    for (const p of ps) {
      if (p.space && !line.length) continue;
      if (!p.space && lw + p.w > width && line.length) {
        while (line.length && line.at(-1)!.space) line.pop();
        out.push(line);
        line = []; lw = 0;
      }
      line.push(p); lw += p.w;
    }
    while (line.length && line.at(-1)!.space) line.pop();
    if (line.length) out.push(line);
    return out;
  }

  /** Draws one line whose top is at `y`; returns its height. */
  function drawLine(line: Piece[], x: number, lh: number, size: number): void {
    const baseY = H - y - size * 1.05;
    let cx = x;
    for (const p of line) {
      if (!p.space) page.drawText(p.text, { x: cx, y: baseY, size: p.size, font: p.font, color: p.color });
      if (p.href) {
        const last = links.at(-1);
        if (last && last.page === page && last.href === p.href && Math.abs(last.y - (H - y - lh)) < 0.5 && Math.abs(last.x + last.w - cx) < 0.5) last.w += p.w;
        else if (!p.space) links.push({ page, x: cx, y: H - y - lh, w: p.w, h: lh, href: p.href });
      }
      cx += p.w;
    }
  }

  function text(runs: Run[], o2: { size: number; x?: number; width?: number; bold?: boolean; before?: number; after?: number; mark?: string; bar?: boolean; keep?: number }) {
    const x = MARGIN + (o2.x ?? 0);
    const width = o2.width ?? CW - (o2.x ?? 0);
    const lh = o2.size * 1.42;
    const ls = lines(pieces(runs, o2.size, width, o2.bold), width);
    if (!ls.length && !o2.mark) return;
    if (!fresh) y += o2.before ?? 0;
    room(lh * Math.min(ls.length || 1, o2.keep ?? 1));
    ls.forEach((line, n) => {
      room(lh);
      if (n === 0 && o2.mark) page.drawText(fix(o2.mark), { x: x - f.r.widthOfTextAtSize(fix(o2.mark), o2.size) - 5, y: H - y - o2.size * 1.05, size: o2.size, font: f.r, color: MUTED });
      if (o2.bar) page.drawRectangle({ x: x - 12, y: H - y - lh, width: 3, height: lh, color: RULE });
      drawLine(line, x, lh, o2.size);
      y += lh; fresh = false;
    });
    y += o2.after ?? 0;
  }

  for (const [n, b] of input.blocks.entries()) {
    if (n % 200 === 0) { checkAbort(o.signal); o.onProgress?.(n, input.blocks.length); }
    switch (b.t) {
      case "h": {
        const level = ([1, 2, 3, 4].includes(b.level) ? b.level : 4) as 1 | 2 | 3 | 4;
        const size = base * H_SIZE[level];
        text(b.runs, { size, bold: true, before: size * 0.9, after: size * 0.35, keep: 3 });
        const title = b.runs.map((r) => r.text).join("").replace(/\s+/g, " ").trim().slice(0, 300);
        if (level <= 2 && title) outline.push({ title, level: level - 1, page: doc.getPageCount() });
        break;
      }
      case "p": text(b.runs, { size: base, after: base * 0.6 }); break;
      case "li": {
        const indent = 20 * (Math.min(6, Math.max(0, b.depth | 0)) + 1);
        text(b.runs, { size: base, x: indent, mark: String(b.mark ?? "\u2022").slice(0, 12), after: base * 0.25 });
        break;
      }
      case "quote": text(b.runs.map((r) => ({ ...r, i: true })), { size: base, x: 16, bar: true, after: base * 0.6 }); break;
      case "pre": {
        const size = base * 0.82;
        const lh = size * 1.35;
        const width = CW - 12;
        if (!fresh) y += base * 0.2;
        const src = fix(String(b.text)).split("\n");
        for (const raw of src) {
          // wrap code by characters
          let rest = raw;
          do {
            let cut = rest.length;
            while (cut > 1 && f.mono.widthOfTextAtSize(rest.slice(0, cut), size) > width) cut = Math.floor(cut * 0.9);
            const part = rest.slice(0, cut);
            rest = rest.slice(cut);
            room(lh);
            page.drawRectangle({ x: MARGIN, y: H - y - lh, width: CW, height: lh, color: CODE_BG });
            if (part) page.drawText(part, { x: MARGIN + 6, y: H - y - size * 1.05, size, font: f.mono, color: INK });
            y += lh; fresh = false;
          } while (rest);
        }
        y += base * 0.7;
        break;
      }
      case "hr": room(base); if (!fresh) { y += base * 0.5; page.drawLine({ start: { x: MARGIN, y: H - y }, end: { x: W - MARGIN, y: H - y }, thickness: 0.8, color: RULE }); y += base * 0.8; } break;
      case "break": if (!fresh) newPage(); break;
      case "img": {
        const im = input.images[b.id];
        if (!im) break;
        let emb = images.get(b.id);
        try {
          emb ??= im.format === "png" ? await doc.embedPng(im.bytes) : await doc.embedJpg(im.bytes);
        } catch { badPictures++; break; }
        images.set(b.id, emb);
        // at most the column width, and no taller than most of a page; small pictures keep their size (1 px = 0.75 pt)
        const s = Math.min(1, CW / (emb.width * 0.75), (H - 2 * MARGIN) * 0.85 / (emb.height * 0.75));
        const w = emb.width * 0.75 * s, h = emb.height * 0.75 * s;
        if (!fresh) y += base * 0.3;
        room(h);
        page.drawImage(emb, { x: MARGIN + (CW - w) / 2, y: H - y - h, width: w, height: h });
        y += h + base * 0.8; fresh = false;
        break;
      }
      case "table": {
        const cols = Math.max(1, ...b.rows.map((r) => r.length));
        const cw = CW / cols;
        const size = base * 0.85;
        const lh = size * 1.35;
        if (!fresh) y += base * 0.3;
        b.rows.forEach((row) => {
          const cells = Array.from({ length: cols }, (_, c) => lines(pieces(row[c] ?? [], size, cw - 8), cw - 8));
          const rowH = Math.min(BOTTOM - MARGIN - 4, Math.max(1, ...cells.map((c) => c.length)) * lh + 6);
          room(rowH);
          const top = y;
          cells.forEach((ls, c) => {
            page.drawRectangle({ x: MARGIN + c * cw, y: H - top - rowH, width: cw, height: rowH, borderColor: RULE, borderWidth: 0.6 });
            y = top + 3;
            for (const line of ls) { if (y + lh > top + rowH) break; drawLine(line, MARGIN + c * cw + 4, lh, size); y += lh; }
          });
          y = top + rowH; fresh = false;
        });
        y += base * 0.8;
        break;
      }
    }
  }

  for (const l of links) {
    const annot = doc.context.obj({
      Type: "Annot", Subtype: "Link", Rect: [l.x, l.y, l.x + l.w, l.y + l.h], Border: [0, 0, 0], F: 4,
      A: { Type: "Action", S: "URI", URI: PDFString.of(asciiEscape(l.href)) },
    });
    const ref = doc.context.register(annot);
    const existing = l.page.node.lookup(PDFName.of("Annots"));
    if (existing instanceof PDFArray) existing.push(ref);
    else l.page.node.set(PDFName.of("Annots"), doc.context.obj([ref]));
  }
  if (outline.length) writeOutlineItems(doc, outline.slice(0, 2000));
  const title = fix(String(input.title ?? "")).trim().slice(0, 300);
  if (title) doc.setTitle(title, { showInWindowTitleBar: true });
  if (o.producerCredit) { applyCredit(doc); doc.setCreator(CREATOR); }
  if (missing) warnings.push({ code: "missing-characters", message: `${missing} ${missing === 1 ? "character" : "characters"} couldn't be shown with the fonts here and appear as "?".` });
  if (badPictures) warnings.push({ code: "pictures-skipped", message: `${badPictures} ${badPictures === 1 ? "picture was" : "pictures were"} left out because ${badPictures === 1 ? "it" : "they"} couldn't be read.` });
  o.onProgress?.(input.blocks.length, input.blocks.length);
  const name = ([...String(opts.name ?? "document").replace(/\.[^.]+$/, "")].map((c) => (c < " " || '\\/:*?"<>|'.includes(c) ? "_" : c)).join("").slice(0, 120) || "document") + ".pdf";
  return { bytes: await doc.save({ useObjectStreams: false }), name, warnings };
}
