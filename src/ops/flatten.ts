// Flatten: the look (/AP /N) of every visible form field, and (optionally) of every other annotation, drawn into the page, then the field or annotation removed.
import { PDFArray, PDFDict, PDFDocument, PDFName, PDFNumber, PDFRef, type PDFObject, PDFStream, concatTransformationMatrix, drawObject, popGraphicsState, pushGraphicsState } from "@cantoo/pdf-lib";
import { loadPdf, prepare } from "./common";
import { applyCredit } from "./metadata";
import { PdfError, type Engines, type InFile, type OpOptions, type OpResult } from "./types";

export interface FlattenOptions { forms: boolean; annotations: boolean }

const SKIP = new Set(["Link", "Popup"]);
const HIDDEN = 2, NOVIEW = 32;
type Mx = [number, number, number, number, number, number];

const nums = (a: PDFArray | undefined, n: number): number[] | undefined => {
  if (!a || a.size() < n) return undefined;
  const v = Array.from({ length: n }, (_, i) => (a.lookup(i) as PDFNumber | undefined)?.asNumber?.());
  return v.every((x) => typeof x === "number" && Number.isFinite(x)) ? (v as number[]) : undefined;
};

/** PDF 32000 12.5.5: map the Matrix-transformed BBox onto /Rect. */
export function annotMatrix(bbox: number[], m: Mx, rect: number[]): Mx {
  const xs: number[] = [], ys: number[] = [];
  for (const [x, y] of [[bbox[0], bbox[1]], [bbox[2], bbox[1]], [bbox[0], bbox[3]], [bbox[2], bbox[3]]]) {
    xs.push(m[0] * x + m[2] * y + m[4]);
    ys.push(m[1] * x + m[3] * y + m[5]);
  }
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const [rx0, rx1, ry0, ry1] = [Math.min(rect[0], rect[2]), Math.max(rect[0], rect[2]), Math.min(rect[1], rect[3]), Math.max(rect[1], rect[3])];
  const sx = x1 - x0 ? (rx1 - rx0) / (x1 - x0) : 1;
  const sy = y1 - y0 ? (ry1 - ry0) / (y1 - y0) : 1;
  return [sx, 0, 0, sy, rx0 - x0 * sx, ry0 - y0 * sy];
}

/** The normal appearance stream of an annotation (follows /AS for state dictionaries), or undefined. */
function appearance(annot: PDFDict): PDFStream | undefined {
  const ap = annot.lookupMaybe(PDFName.of("AP"), PDFDict);
  let n = ap?.lookup(PDFName.of("N"));
  if (n instanceof PDFDict) n = n.lookup(annot.lookupMaybe(PDFName.of("AS"), PDFName) ?? PDFName.of("Off"));
  return n instanceof PDFStream ? n : undefined;
}

/** Draws every visible annotation (form answers, notes, stamps), or only the form's, into its page and removes it. Returns how many. */
export function bakeAnnotations(doc: PDFDocument, formsOnly = false): number {
  let baked = 0;
  for (const page of doc.getPages()) {
    const annots = page.node.Annots();
    if (!annots) continue;
    const keep: PDFObject[] = [];
    const gone = new Set<PDFObject>();
    for (const r of Array.from({ length: annots.size() }, (_, i) => annots.get(i))) {
      const a = doc.context.lookupMaybe(r, PDFDict);
      const sub = a?.lookupMaybe(PDFName.of("Subtype"), PDFName)?.decodeText();
      const flags = (a?.lookupMaybe(PDFName.of("F"), PDFNumber)?.asNumber() ?? 0) | 0;
      const stream = a && sub && !SKIP.has(sub) && !(flags & (HIDDEN | NOVIEW)) ? appearance(a) : undefined;
      const rect = a && nums(a.lookupMaybe(PDFName.of("Rect"), PDFArray), 4);
      const bbox = stream && nums(stream.dict.lookupMaybe(PDFName.of("BBox"), PDFArray), 4);
      if (formsOnly && sub !== "Widget") { keep.push(r); continue; }
      if (!a || !stream || !rect || !bbox) { if (!formsOnly) keep.push(r); continue; } // a hidden or empty field just goes
      const m = (nums(stream.dict.lookupMaybe(PDFName.of("Matrix"), PDFArray), 6) as Mx | undefined) ?? [1, 0, 0, 1, 0, 0];
      const tag = page.node.newXObject("Fl", doc.context.getObjectRef(stream) ?? doc.context.register(stream));
      page.pushOperators(pushGraphicsState(), concatTransformationMatrix(...annotMatrix(bbox, m, rect)), drawObject(tag), popGraphicsState());
      gone.add(r);
      baked++;
    }
    // Popups of baked annotations go with them; everything else stays (links keep working).
    const out = keep.filter((r) => {
      const a = doc.context.lookupMaybe(r as PDFRef, PDFDict);
      const parent = a?.get(PDFName.of("Parent"));
      return !(a?.lookupMaybe(PDFName.of("Subtype"), PDFName)?.decodeText() === "Popup" && parent instanceof PDFRef && gone.has(parent));
    });
    if (out.length) page.node.set(PDFName.of("Annots"), doc.context.obj(out));
    else page.node.delete(PDFName.of("Annots"));
  }
  return baked;
}

/**
 * The form as the reader sees it, as part of the pages. pdf-lib's own flatten draws hidden fields too, ignores a look that is stretched to its
 * field, and draws a page that stands in the file twice only once.
 */
export function flattenForm(doc: PDFDocument) {
  bakeAnnotations(doc, true);
  doc.catalog.delete(PDFName.of("AcroForm"));
}

/** Notes and marks a reader shows by itself, without a look in the file that could be drawn. */
const withoutLook = (doc: PDFDocument) => doc.getPages().some((p) => p.node.Annots()?.asArray().some((r) => {
  const a = doc.context.lookupMaybe(r as PDFRef, PDFDict);
  const sub = a?.lookupMaybe(PDFName.of("Subtype"), PDFName)?.decodeText();
  return !!a && !!sub && sub !== "Widget" && !SKIP.has(sub) && !appearance(a);
}));

export async function flatten(file: InFile, opts: FlattenOptions, o: OpOptions, e: Engines): Promise<OpResult> {
  const p = await prepare(file, o, e);
  const doc = await loadPdf(p.bytes);
  let fields = 0;
  if (opts.forms) {
    const form = doc.getForm();
    fields = form.getFields().length;
    if (fields) {
      try { form.updateFieldAppearances(); } catch { /* keep the appearances the file already has */ }
      flattenForm(doc);
    } else if (!opts.annotations) throw new PdfError("unsupported", `"${file.name}" has no form fields to flatten. Choose "Forms and annotations" to flatten notes too, or pick another file.`, file.name);
  }
  const notes = opts.annotations ? bakeAnnotations(doc) : 0;
  if (opts.annotations && withoutLook(doc)) {
    const message = `Some notes or highlights in "${file.name}" were saved without a picture of themselves, so they can't be made part of the page`;
    if (!fields && !notes) throw new PdfError("unsupported", `${message}. Open the file in the app that made them, save it again there, then try once more.`, file.name);
    p.warnings.push({ code: "notes-kept", message: `${message}. They're still notes.` });
  }
  if (opts.annotations && !fields && !notes) throw new PdfError("unsupported", `"${file.name}" has no form fields or notes to flatten, so there is nothing to do. Pick another file.`, file.name);
  if (o.producerCredit) applyCredit(doc);
  return { bytes: await doc.save({ useObjectStreams: false, updateFieldAppearances: false }), name: file.name, warnings: p.warnings };
}
