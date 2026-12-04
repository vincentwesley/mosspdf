// A preview for any tool output: PDF pages, pictures, a text excerpt, or a one-line summary (docx, xlsx, pptx, zip, csv, json).
// Everything is drawn to a canvas or set as text: no blob: URLs, no innerHTML.
import type { OpResult } from "../ops/types";
import { openDoc, renderThumb } from "../core/render";
import { fmtSize, h, plural } from "./dom";
import { icon } from "./icons";

export type Preview = HTMLElement & { dispose(): void };
const ext = (name: string) => (name.split(".").pop() ?? "").toLowerCase();
const MAX_PAGES = 4, MAX_LINES = 40;

/** Number of entries in a zip, read from its end-of-central-directory record (no unzipping). */
export function zipCount(b: Uint8Array): number | undefined {
  for (let i = b.length - 22; i >= Math.max(0, b.length - 22 - 65535); i--) {
    if (b[i] === 0x50 && b[i + 1] === 0x4b && b[i + 2] === 0x05 && b[i + 3] === 0x06) return b[i + 10] | (b[i + 11] << 8);
  }
  return undefined;
}

function pdfThumbs(r: OpResult, max: number, into: HTMLElement, dead: () => boolean, onDispose: (f: () => void) => void): void {
  let doc: Awaited<ReturnType<typeof openDoc>> | undefined;
  const cancels: (() => void)[] = [];
  onDispose(() => { cancels.forEach((c) => c()); void doc?.loadingTask.destroy(); });
  openDoc(r.bytes).then((d) => {
    doc = d;
    if (dead()) return void d.loadingTask.destroy();
    const n = Math.min(d.numPages, max);
    const jobs = Array.from({ length: n }, (_, i) => {
      const canvas = h("canvas", { class: "preview__thumb", attrs: { role: "img", "aria-label": `Preview of page ${i + 1} of ${r.name}`, ...(into.childElementCount ? {} : { "data-testid": "result-thumb" }) } });
      into.append(canvas);
      const t = renderThumb(d, i + 1, 0, canvas, 96);
      cancels.push(t.cancel);
      return t.done.catch(() => canvas.remove());
    });
    if (max > 1 && d.numPages > n) into.append(h("span", { class: "preview__more", text: `+${d.numPages - n} more` }));
    return Promise.all(jobs);
  }).catch(() => into.replaceChildren());
}

function imageThumb(r: OpResult, into: HTMLElement, dead: () => boolean): void {
  const canvas = h("canvas", { class: "preview__thumb", attrs: { role: "img", "aria-label": `Preview of ${r.name}`, ...(into.childElementCount ? {} : { "data-testid": "result-thumb" }) } });
  into.append(canvas);
  createImageBitmap(new Blob([r.bytes as BlobPart])).then((b) => {
    if (dead()) return b.close();
    canvas.width = 192; canvas.height = Math.max(1, Math.round((b.height / b.width) * 192));
    canvas.getContext("2d")?.drawImage(b, 0, 0, canvas.width, canvas.height);
    b.close();
  }).catch(() => canvas.remove());
}

function summary(r: OpResult): HTMLElement {
  const e = ext(r.name);
  const bits = [fmtSize(r.bytes.length)];
  if (e === "zip") { const n = zipCount(r.bytes); if (n !== undefined) bits.push(plural(n, "file")); }
  if (e === "csv") bits.push(plural(new TextDecoder().decode(r.bytes).split("\n").filter(Boolean).length, "row"));
  return h("p", { class: "preview__row" }, icon("file"), h("span", { class: "preview__name", text: r.name }), h("span", { class: "preview__meta", text: bits.join(" · ") }));
}

/** One output, or several: PDFs and pictures show thumbnails, text shows its first lines, anything else a summary row. Call `dispose()` when the card goes away. */
export function previewFor(result: OpResult | OpResult[]): Preview {
  const list = Array.isArray(result) ? result : [result];
  let isDead = false;
  const disposers: (() => void)[] = [];
  const dead = () => isDead;
  const thumbs = h("div", { class: "preview__thumbs", attrs: { "data-testid": "preview" } });
  const el = h("div", { class: "preview" }, thumbs) as unknown as Preview;
  const pdfs = list.filter((r) => ext(r.name) === "pdf");
  for (const r of pdfs.slice(0, list.length > 1 ? 3 : 1)) {
    pdfThumbs(r, list.length === 1 ? MAX_PAGES : 1, thumbs, dead, (f) => disposers.push(f));
  }
  for (const r of list.filter((x) => /^(png|jpe?g|webp)$/.test(ext(x.name))).slice(0, 4)) imageThumb(r, thumbs, dead);
  for (const r of list.filter((x) => /^(txt|md)$/.test(ext(x.name))).slice(0, 1)) {
    const text = new TextDecoder().decode(r.bytes.subarray(0, 8000)).split("\n").slice(0, MAX_LINES).join("\n");
    el.append(h("pre", { class: "preview__text", text, attrs: { tabindex: 0, "aria-label": `Start of ${r.name}` } }));
  }
  const shown = list.filter((x) => !/^(pdf|png|jpe?g|webp|txt|md)$/.test(ext(x.name)));
  if (shown.length) el.append(...shown.slice(0, 5).map(summary));
  thumbs.hidden = !thumbs.childElementCount && !pdfs.length;
  el.dispose = () => { isDead = true; disposers.forEach((f) => f()); };
  return el;
}
