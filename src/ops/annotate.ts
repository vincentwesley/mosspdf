// Read and annotate: saves highlights, underlines, strike-throughs, notes and pen drawings as real PDF annotations (ISO 32000 12.5),
// so other PDF apps list, show, edit and delete them like their own. Every annotation carries an appearance stream (/AP /N), so it looks the
// same everywhere, including apps that don't draw annotations themselves. Positions come in as fractions of the page as the viewer shows it
// (after /Rotate and CropBox) from its top left, like edit.ts and sign.ts, and go through toUser, so rotated and cropped pages need no special case.
// Nothing on the page itself changes: the notes stay notes until someone flattens them.
import { PDFDocument, PDFHexString, PDFName, PDFString, type PDFDict } from "@cantoo/pdf-lib";
import { safeName } from "./assemble";
import { prepare } from "./common";
import { applyCredit } from "./metadata";
import { checkAbort } from "./open";
import { hex, toUser, view } from "./stamp";
import { PdfError, type Engines, type InFile, type OpOptions, type OpResult } from "./types";

type Box = { x: number; y: number; w: number; h: number }; // top-left corner and size, fractions of the shown page
type Pt = [number, number];
export type AnnotItem =
  | { kind: "highlight" | "underline" | "strike"; page: number; rects: Box[]; color: string; note?: string }
  | { kind: "note"; page: number; x: number; y: number; color: string; note: string } // x, y = top-left of the note icon
  | { kind: "ink"; page: number; strokes: Pt[][]; color: string; width: number; note?: string }; // width in pt
export interface AnnotInput { items: AnnotItem[]; /** Fixed time for tests; otherwise now. */ date?: string }

export const ANNOT_LIMITS = { items: 2000, rects: 400, strokes: 200, points: 4000, totalPoints: 200_000, note: 5000 };
const ICON = 20; // pt, the note icon's side as displayed
const SUBTYPE = { highlight: "Highlight", underline: "Underline", strike: "StrikeOut", note: "Text", ink: "Ink" } as const;

const f = (n: number) => (Math.abs(n) < 1e-9 ? "0" : n.toFixed(3).replace(/\.?0+$/, ""));
/** PDF date string (7.9.4) in UTC: D:YYYYMMDDHHmmSSZ. */
export const pdfDate = (d: Date) => `D:${d.toISOString().replace(/[-:T]/g, "").slice(0, 14)}Z`;

export async function annotate(file: InFile, input: AnnotInput, o: OpOptions, e: Engines): Promise<OpResult> {
  const items = input.items;
  if (!items.length) throw new PdfError("unsupported", "Nothing is marked yet. Highlight some text, add a note or draw on a page, then save.", file.name);
  const bad = (m: string) => new PdfError("unsupported", m, file.name);
  if (items.length > ANNOT_LIMITS.items) throw bad(`That is more than ${ANNOT_LIMITS.items} notes in one go. Save, then add the rest to the saved copy.`);
  const p = await prepare(file, o, e);
  const doc = await PDFDocument.load(p.bytes, { updateMetadata: false });
  const pages = doc.getPages();
  const ctx = doc.context;
  const date = PDFString.of(input.date && /^D:\d{14}Z$/.test(input.date) ? input.date : pdfDate(new Date()));
  let points = 0;
  const multiply = ctx.register(ctx.obj({ Type: "ExtGState", BM: PDFName.of("Multiply"), ca: 1, CA: 1 }));
  const stamp = Date.now().toString(36);
  const inRange = (n: number) => Number.isFinite(n) && n >= -0.01 && n <= 1.01;

  for (const [k, it] of items.entries()) {
    if (k % 50 === 0) checkAbort(o.signal);
    if (!Number.isInteger(it.page) || it.page < 0 || it.page >= pages.length)
      throw bad(`A note points at a page that doesn't exist in "${file.name}", which has ${pages.length} page${pages.length === 1 ? "" : "s"}.`);
    const note = it.note?.trim() ?? "";
    if (note.length > ANNOT_LIMITS.note) throw bad(`A note is longer than ${ANNOT_LIMITS.note} characters. Shorten it and try again.`);
    const [r, g, b] = hex(it.color);
    const page = pages[it.page];
    const v = view(page);
    if (!(v.w > 0 && v.h > 0)) throw bad(`Page ${it.page + 1} has no size, so nothing can be placed on it.`);
    // fractions of the shown page (top-left origin) -> user space
    const U = (x: number, y: number): Pt => toUser(v, x * v.w, (1 - y) * v.h);
    let pts: Pt[]; // every point the appearance touches, for /Rect
    let ap: string;
    let pad = 1;
    let res: PDFDict | undefined;
    const extra: Record<string, unknown> = {};

    if (it.kind === "highlight" || it.kind === "underline" || it.kind === "strike") {
      if (!it.rects.length || it.rects.length > ANNOT_LIMITS.rects) throw bad("A marked passage has no lines, or too many. Mark a shorter passage.");
      const quads = it.rects.map((q) => {
        if (![q.x, q.y, q.x + q.w, q.y + q.h].every(inRange) || !(q.w > 0 && q.h > 0)) throw bad("A marked passage has a size that can't be used.");
        // QuadPoints order used by Acrobat and pdf.js: upper left, upper right, lower left, lower right (of the text as read)
        return [U(q.x, q.y), U(q.x + q.w, q.y), U(q.x, q.y + q.h), U(q.x + q.w, q.y + q.h)];
      });
      pts = quads.flat();
      extra.QuadPoints = pts.flat().map((n) => Number(f(n)));
      if (it.kind === "highlight") {
        res = ctx.obj({ ExtGState: { GS: multiply } });
        ap = `/GS gs ${r} ${g} ${b} rg ` + quads.map(([ul, ur, ll, lr]) => `${f(ul[0])} ${f(ul[1])} m ${f(ur[0])} ${f(ur[1])} l ${f(lr[0])} ${f(lr[1])} l ${f(ll[0])} ${f(ll[1])} l h`).join(" ") + " f";
      } else {
        ap = `${r} ${g} ${b} RG 1 J ` + quads.map(([ul, ur, ll, lr]) => {
          const hgt = Math.hypot(ll[0] - ul[0], ll[1] - ul[1]);
          const t = it.kind === "underline" ? 0.14 : 0.52; // share of the way up from the bottom edge
          const a: Pt = [ll[0] + (ul[0] - ll[0]) * t, ll[1] + (ul[1] - ll[1]) * t], z: Pt = [lr[0] + (ur[0] - lr[0]) * t, lr[1] + (ur[1] - lr[1]) * t];
          return `${f(Math.max(0.6, hgt * 0.07))} w ${f(a[0])} ${f(a[1])} m ${f(z[0])} ${f(z[1])} l S`;
        }).join(" ");
      }
    } else if (it.kind === "note") {
      if (!inRange(it.x) || !inRange(it.y)) throw bad("A note sits outside its page.");
      if (!note) throw bad("A note is empty. Type something in it, or remove it.");
      // the icon's square as displayed, clamped onto the page
      const w = ICON / v.w, hh = ICON / v.h;
      const x = Math.min(Math.max(it.x, 0), 1 - w), y = Math.min(Math.max(it.y, 0), 1 - hh);
      const c = [U(x, y), U(x + w, y), U(x, y + hh), U(x + w, y + hh)];
      pts = c;
      pad = 0;
      // drawn in displayed units (u right, v up from the icon's bottom left) under one matrix, so it reads upright on a turned page
      const [ox, oy] = c[2], [ux, uy] = c[3], [tx, ty] = c[0];
      const cm = `${f((ux - ox) / ICON)} ${f((uy - oy) / ICON)} ${f((tx - ox) / ICON)} ${f((ty - oy) / ICON)} ${f(ox)} ${f(oy)} cm`;
      ap = `q ${cm} ${r} ${g} ${b} rg 0.13 0.13 0.13 RG 1.2 w 1 1 18 18 re B 0.13 0.13 0.13 rg 4 13 12 1.6 re f 4 9.2 12 1.6 re f 4 5.4 8 1.6 re f Q`;
      extra.Name = PDFName.of("Comment");
      extra.Open = false;
    } else {
      const ink = it as Extract<AnnotItem, { kind: "ink" }>;
      if (!ink.strokes.length || ink.strokes.length > ANNOT_LIMITS.strokes) throw bad("A drawing has no lines, or too many. Draw less in one go.");
      if (!(ink.width > 0 && ink.width <= 24)) throw bad("The pen width must be between 0 and 24.");
      points += ink.strokes.reduce((n, st) => n + st.length, 0);
      if (points > ANNOT_LIMITS.totalPoints) throw bad("The drawings have too many points to save in one go. Save part of them, then add the rest to the saved copy.");
      const lines = ink.strokes.map((s) => {
        if (!s.length || s.length > ANNOT_LIMITS.points || !s.every((q) => inRange(q[0]) && inRange(q[1]))) throw bad("A drawn line can't be used. Draw it again.");
        return s.map((q) => U(q[0], q[1]));
      });
      pts = lines.flat();
      pad = ink.width / 2 + 1;
      extra.InkList = lines.map((l) => l.flat().map((n) => Number(f(n))));
      extra.BS = { W: ink.width, S: PDFName.of("S") };
      ap = `${r} ${g} ${b} RG ${f(ink.width)} w 1 J 1 j ` + lines.map((l) => (l.length === 1 ? [l[0], l[0]] : l).map((q, i) => `${f(q[0])} ${f(q[1])} ${i ? "l" : "m"}`).join(" ") + " S").join(" ");
    }

    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity; // a loop, not Math.min(...): a long drawing has too many points to spread
    for (const [x, y] of pts) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
    const rect = [x0 - pad, y0 - pad, x1 + pad, y1 + pad].map((n) => Number(f(n)));
    const form = ctx.register(ctx.stream(ap, { Type: "XObject", Subtype: "Form", FormType: 1, BBox: rect, ...(res ? { Resources: res } : {}) }));
    const dict = ctx.obj({
      Type: "Annot", Subtype: SUBTYPE[it.kind], Rect: rect, F: 4, C: [r, g, b].map(Number), P: page.ref, AP: { N: form },
      ...extra,
    });
    dict.set(PDFName.of("M"), date);
    dict.set(PDFName.of("NM"), PDFString.of(`mosspdf-${stamp}-${k + 1}`));
    if (note) dict.set(PDFName.of("Contents"), PDFHexString.fromText(note));
    page.node.addAnnot(ctx.register(dict));
  }
  if (o.producerCredit) applyCredit(doc);
  return { bytes: await doc.save({ useObjectStreams: false }), name: `${safeName(file.name, "document").slice(0, -4)}-notes.pdf`, warnings: p.warnings };
}

