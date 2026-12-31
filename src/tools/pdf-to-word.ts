// PDF to Word: pdf.js reads the text on the main thread (as PDF to text does); paragraphs and headings are rebuilt and written as a minimal .docx.
import type { PDFPageProxy } from "pdfjs-dist/build/pdf.mjs";
import { buildDocx, placeImages, toLines, toParas, type DocxItem, type FontStyle, type PagePic, type Para } from "../core/docx";
import { store } from "../core/store";
import { mulMat, textTurn, UPRIGHT, type Turn } from "../core/turn";
import { PdfError, type OpResult } from "../ops/types";
import { h, plural } from "../ui/dom";
import { radioGroup } from "../ui/fields";
import { base } from "./pagehelp";
import { part, type Part } from "./parts";
import type { Ctx } from "./types";

// pdf.js operator codes (OPS in pdf.mjs; it is lazy-loaded so the values are copied here).
const SAVE = 10, RESTORE = 11, TRANSFORM = 12, IMG = 85, IMG_INLINE = 86, IMG_REPEAT = 88, FORM = 74, FORM_END = 75;
const MIN_PX = 32;
type Mat = number[];
interface RawImg { width: number; height: number; kind?: number; data?: Uint8ClampedArray | Uint8Array; bitmap?: ImageBitmap }

/** pdf.js image data to a PNG (canvas), turned as it lies on the page. RGB/RGBA/gray; null when the format is not one of those. */
async function toPng(img: RawImg, turn: number): Promise<Uint8Array | null> {
  const { width: w, height: hh } = img;
  let c = document.createElement("canvas");
  c.width = w; c.height = hh;
  const g = c.getContext("2d");
  if (!g) return null;
  if (img.bitmap) g.drawImage(img.bitmap, 0, 0);
  else if (img.data) {
    const rgba = new Uint8ClampedArray(w * hh * 4);
    const d = img.data;
    if (d.length === w * hh * 4) rgba.set(d);
    else if (d.length === w * hh * 3) for (let i = 0; i < w * hh; i++) { rgba[i * 4] = d[i * 3]; rgba[i * 4 + 1] = d[i * 3 + 1]; rgba[i * 4 + 2] = d[i * 3 + 2]; rgba[i * 4 + 3] = 255; }
    else if (d.length === w * hh) for (let i = 0; i < w * hh; i++) { rgba[i * 4] = rgba[i * 4 + 1] = rgba[i * 4 + 2] = d[i]; rgba[i * 4 + 3] = 255; }
    else return null;
    g.putImageData(new ImageData(rgba, w, hh), 0, 0);
  } else return null;
  if (turn) {
    const t = document.createElement("canvas"), side = turn % 180 !== 0;
    t.width = side ? hh : w; t.height = side ? w : hh;
    const tg = t.getContext("2d");
    if (!tg) return null;
    tg.translate(t.width / 2, t.height / 2);
    tg.rotate((-turn * Math.PI) / 180);
    tg.drawImage(c, -w / 2, -hh / 2);
    c = t;
  }
  const blob = await new Promise<Blob | null>((ok) => c.toBlob(ok, "image/png"));
  return blob ? new Uint8Array(await blob.arrayBuffer()) : null;
}

/** A picture by its pdf.js id. Large ones arrive after the page's drawing steps do, so wait for them (they used to be left out). */
const picture = (page: PDFPageProxy, id: string) => new Promise<RawImg | null>((done) => {
  const late = setTimeout(() => done(null), 20_000);
  const got = (v: unknown) => { clearTimeout(late); done(v as RawImg | null); };
  try { (id.startsWith("g_") ? page.commonObjs : page.objs).get(id, got); } catch { got(null); }
});

/** The pictures of a page with their upper edge and size in points, from the operator list, on the page as it reads (`turn`). Duplicates of one object are kept once. */
async function pagePics(page: PDFPageProxy, ops: { fnArray: number[]; argsArray: unknown[][] }, turn: Turn): Promise<PagePic[]> {
  const out: PagePic[] = [];
  const seen = new Set<string>();
  const stack: Mat[] = [];
  let ctm: Mat = [...UPRIGHT[turn]];
  for (let i = 0; i < ops.fnArray.length; i++) {
    const fn = ops.fnArray[i], a = ops.argsArray[i] as unknown[];
    if (fn === SAVE) stack.push(ctm);
    else if (fn === FORM) { stack.push(ctm); if (a[0]) ctm = mulMat(a[0] as Mat, ctm); } // a drawing used as one object, with its own place
    else if (fn === RESTORE || fn === FORM_END) ctm = stack.pop() ?? ctm;
    else if (fn === TRANSFORM) ctm = mulMat(a as Mat, ctm);
    else if (fn === IMG || fn === IMG_REPEAT || fn === IMG_INLINE) {
      const raw = fn === IMG_INLINE ? a[0] as RawImg : typeof a[0] === "string" ? await picture(page, a[0]) : null;
      if (!raw || raw.width < MIN_PX || raw.height < MIN_PX) continue;
      const key = typeof a[0] === "string" ? `${a[0]}@${ctm.join(",")}` : "";
      if (key && seen.has(key)) continue;
      if (key) seen.add(key);
      const [m0, m1, m2, m3, , f] = ctm;
      const lie = ((Math.round(Math.atan2(m1, m0) / (Math.PI / 2)) + 4) % 4) * 90, side = lie % 180 !== 0;
      const across = Math.hypot(m0, m1), up = Math.hypot(m2, m3), wPt = side ? up : across, hPt = side ? across : up;
      if (wPt < 8 || hPt < 8) continue;
      const bytes = await toPng(raw, lie);
      if (bytes) out.push({ bytes, ext: "png", top: f + Math.max(0, m3) + Math.max(0, m1), wPt, hPt });
    }
  }
  return out;
}

const ui = (ctx: Ctx) => part(ctx, "docx", () => {
  const scan = h("p", { class: "hs-banner hs-banner--warn", hidden: true, attrs: { role: "note", "data-testid": "ptw-scan" } });
  const mode = radioGroup({
    name: "ptw-mode", legend: "How to build the paragraphs", value: "flow", testid: (v) => `ptw-${v}`,
    options: [["flow", "Flowing text", "Lines of one paragraph are merged, so the text reflows in Word."], ["lines", "Line by line", "One paragraph per line, as the lines sit on the page."]],
  });
  const pics = radioGroup({
    name: "ptw-pics", legend: "Pictures", value: "pics", testid: (v) => `ptw-${v}`,
    options: [["pics", "Text and pictures", "Pictures are placed where they sit in the reading order."], ["text", "Text only", "Skip the pictures for a smaller file."]],
  });
  return { scan, mode, pics, root: h("div", { class: "ptw" }, mode.el, pics.el, h("p", { class: "field__hint", text: "Keeps text, headings, bold and italic, and pictures. Exact layout, columns and tables are not kept." }), scan) };
});

/** The "Word" part of Convert. */
export const pdfToWord: Part = {
  key: "docx", label: "Word", about: "An editable .docx with headings, bold, italic and pictures.",
  options: (ctx) => ui(ctx).root,
  primaryLabel: () => "Convert to Word",
  async run(ctx): Promise<OpResult[]> {
    const u = ui(ctx);
    const f = ctx.file!;
    const flow = u.mode.value() === "flow";
    const pics = u.pics.value() === "pics";
    const doc = await store.doc(f);
    const pages: Para[][] = [];
    for (let i = 1; i <= doc.numPages; i++) {
      if (ctx.o.signal?.aborted) throw new PdfError("cancelled", "Cancelled.");
      ctx.note(`Reading page ${i} of ${doc.numPages}`);
      ctx.o.onProgress?.(i - 1, doc.numPages);
      const page = await doc.getPage(i);
      const tc = await page.getTextContent();
      const ops = await page.getOperatorList(); // resolves the fonts and images
      const style: FontStyle = (id) => {
        try {
          if (!page.commonObjs.has(id)) return undefined;
          const f = page.commonObjs.get(id) as { name?: string; bold?: boolean; italic?: boolean; black?: boolean };
          const n = f.name ?? "";
          return { bold: !!(f.bold || f.black) || /bold|black|heavy/i.test(n), italic: !!f.italic || /italic|oblique/i.test(n) };
        } catch { return undefined; }
      };
      const items = tc.items.filter((it) => "str" in it) as unknown as DocxItem[];
      let paras = toParas(toLines(items, style), flow);
      const turn = textTurn(items, page.rotate), w = page.view[2] - page.view[0], hh = page.view[3] - page.view[1];
      if (pics) paras = placeImages(paras, await pagePics(page, ops as never, turn), turn % 180 ? hh : w);
      pages.push(paras);
      page.cleanup();
    }
    const empty = pages.filter((p) => !p.some((x) => x.runs.length)).length;
    u.scan.replaceChildren();
    u.scan.hidden = !empty;
    if (empty) u.scan.append(
      empty === pages.length ? "No text found. This PDF may be a scan. " : `${plural(empty, "page")} had no text; they may be scans. `,
      h("a", { href: "#/ocr", text: "Run OCR" }), " first to make the text readable.");
    ctx.note(`${plural(pages.length - empty, "page")} with text.`);
    return [{ bytes: buildDocx(pages), name: `${base(f.name)}.docx`, warnings: [] }];
  },
};
