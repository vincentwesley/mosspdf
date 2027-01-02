// Page assembly (merge, split, extract, reorder, rotate, delete) via qpdf `--empty --pages`, then a pdf-lib metadata pass. See D10.
import { PDFDocument } from "@cantoo/pdf-lib";
import { prepare } from "./common";
import { markLayers, writeLayers, type LayerState } from "./layers";
import { checkAbort, classify, openPdf, type Opened } from "./open";
import { readOutlineItems, writeOutlineItems, type BookmarkItem } from "./outline";
import { parseRanges } from "./ranges";
import { PdfError, type Bytes, type Engines, type InFile, type OpOptions, type OpResult, type PageSpec, type SplitMode, type Warning } from "./types";

// eslint-disable-next-line no-control-regex -- control characters are exactly what a file name must not have
const BAD_IN_NAMES = /[\\/:*?"<>|\x00-\x1f\x7f]+/g;
/** Invisible marks that change the reading direction can make a name look like another one. */
const TURNS = /[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g;
const MAX_TOTAL_BYTES = 700 * 1024 * 1024;
export const PRODUCER = "MossPDF by Vin's Atelier";
export const CREATOR = "MossPDF";

/** Cuts to `n` characters as a reader counts them, so an emoji or a Thai letter with its marks is never split. */
const cut = (s: string, n: number) => {
  if (s.length <= n) return s;
  const parts = "Segmenter" in Intl ? Array.from(new Intl.Segmenter().segment(s), (g) => g.segment) : [...s];
  return parts.slice(0, n).join("");
};

/** A file name from the input's name: only what Windows, macOS or Linux refuse is replaced, so names in any script stay readable. */
export function safeName(name: string, fallback: string): string {
  const base = cut(name.replace(/\.pdf$/i, "").replace(TURNS, "").replace(BAD_IN_NAMES, "_").trim(), 60).trim();
  return (base || fallback) + ".pdf";
}
const stem = (n: string) => safeName(n, "document").slice(0, -4);

/** Consecutive runs become ranges: [1,2,3,7] -> "1-3,7". */
function rangeArg(pages: number[]): string {
  const out: string[] = [];
  for (let i = 0; i < pages.length; ) {
    let j = i;
    while (pages[j + 1] === pages[j] + 1) j++;
    out.push(j > i ? `${pages[i]}-${pages[j]}` : `${pages[i]}`);
    i = j + 1;
  }
  return out.join(",");
}

interface Source extends Opened { layers?: LayerState }
/** A file whose pages go into a new one: its named links point at pages, and its layers are marked (ops/layers.ts). */
async function openSource(file: InFile, i: number, o: OpOptions, e: Engines): Promise<Source> {
  const opened = await openPdf(file, e, o.signal, true);
  if (!opened.info.hasLayers) return opened;
  let bytes = opened.bytes;
  if (opened.info.encrypted) {
    const r = await e.qpdf([...(file.password ? [`--password=${file.password}`] : []), "--decrypt", "/in.pdf", "/out.pdf"], { "/in.pdf": bytes }, ["/out.pdf"]);
    if (!r.files["/out.pdf"] || r.code === 2) throw classify(r.stderr, file);
    bytes = r.files["/out.pdf"];
  }
  const doc = await PDFDocument.load(bytes, { updateMetadata: false });
  const layers = markLayers(doc, String(i));
  return layers ? { ...opened, bytes: await doc.save({ useObjectStreams: false }), layers } : opened;
}

/** What only the finished file as a whole can hold. pdf-lib is the only engine here that writes it cleanly, so it is opened once for all of it. */
async function finish(bytes: Bytes, sources: Source[], o: OpOptions, blanks: { at: number; w: number; h: number }[] = []): Promise<Bytes> {
  const layers = sources.flatMap((s) => s.layers ?? []);
  if (!o.producerCredit && !blanks.length && !layers.length) return bytes;
  checkAbort(o.signal);
  const doc = await PDFDocument.load(bytes, { updateMetadata: false });
  for (const b of blanks) doc.insertPage(b.at, [b.w, b.h]); // ascending, so each index is final once the earlier ones are in
  if (layers.length) writeLayers(doc, layers);
  if (o.producerCredit) {
    doc.setProducer(PRODUCER);
    doc.setCreator(CREATOR);
  }
  return doc.save({ useObjectStreams: false });
}

async function openUsed(files: InFile[], used: Set<number>, o: OpOptions, e: Engines, step: { n: number; total: number }) {
  const opened: Source[] = [];
  for (const i of used) {
    opened[i] = await openSource(files[i], i, o, e);
    o.onProgress?.(++step.n, step.total);
  }
  return opened;
}

/** Real pages (for qpdf) and the blank pages with the place each takes in the finished file. */
export function splitBlanks(pages: PageSpec[]): { real: PageSpec[]; blanks: { at: number; w: number; h: number }[] } {
  const blanks = pages.flatMap((p, at) => (p.blank ? [{ at, ...p.blank }] : []));
  return { real: pages.filter((p) => !p.blank), blanks };
}

/** What the new file loses, per source used (`srcs`: one entry per run of pages). */
function partWarnings(files: InFile[], opened: Opened[], srcs: number[]): Warning[] {
  const warnings: Warning[] = [];
  for (const i of new Set(srcs)) {
    const { info } = opened[i];
    const n = `"${files[i].name}"`;
    if (info.repaired) warnings.push({ code: "repaired", message: `${n} was damaged and has been repaired. Some content may be missing, so check the result.` });
    if (info.hasOutline) warnings.push({ code: "outline-dropped", message: `The bookmarks in ${n} can't be kept, so the new file has none.` });
    if (info.hasSignatures) warnings.push({ code: "signature-invalidated", message: `${n} is digitally signed. Changing its pages makes the signature invalid.` });
  }
  if (srcs.filter((s) => opened[s].info.hasForms).length > 1) warnings.push({ code: "forms-renamed", message: "More than one source has form fields. Fields with the same name are renamed so they stay separate." });
  return warnings;
}

async function build(files: InFile[], opened: Source[], allPages: PageSpec[], name: string, o: OpOptions, e: Engines): Promise<OpResult> {
  const { real: pages, blanks } = splitBlanks(allPages);
  const segs: { src: number; pages: number[] }[] = [];
  for (const p of pages) {
    const last = segs.at(-1);
    if (last && last.src === p.source) last.pages.push(p.page + 1);
    else segs.push({ src: p.source, pages: [p.page + 1] });
  }
  const byAngle = new Map<number, number[]>();
  pages.forEach((p, i) => p.rotate && byAngle.set(p.rotate, [...(byAngle.get(p.rotate) ?? []), i + 1]));
  const inputs: Record<string, Bytes> = {};
  for (const s of segs) inputs[`/in${s.src}.pdf`] = opened[s.src].bytes;
  const args = [
    "--empty",
    "--pages",
    ...segs.flatMap((s) => [`/in${s.src}.pdf`, ...(files[s.src].password ? [`--password=${files[s.src].password}`] : []), rangeArg(s.pages)]),
    "--",
    ...[...byAngle].map(([a, idx]) => `--rotate=+${a}:${rangeArg(idx)}`),
    "/out.pdf",
  ];
  checkAbort(o.signal);
  const r = await e.qpdf(args, inputs, ["/out.pdf"]);
  const made = r.files["/out.pdf"];
  if (!made || r.code === 2) throw classify(r.stderr, files[segs[0].src]);

  const warnings = partWarnings(files, opened, segs.map((s) => s.src));
  // Metadata: --empty leaves no Info, so only the credit needs writing.
  return { bytes: await finish(made, [...new Set(segs.map((s) => opened[s.src]))], o, blanks), name, warnings };
}

/** Equal parts in one go: qpdf reads the file once and writes every part. (A run per part read the whole file each time: minutes for a long one.) */
async function splitEvery(file: InFile, op: Source, n: number, base: string, label: (g: number[]) => string, o: OpOptions, e: Engines): Promise<OpResult[]> {
  const count = op.info.pageCount;
  const pad = (p: number) => String(p).padStart(String(count).length, "0");
  const groups = Array.from({ length: Math.ceil(count / n) }, (_, i) => Array.from({ length: Math.min(n, count - i * n) }, (_, k) => i * n + k));
  const paths = groups.map((g) => `/out-${pad(g[0] + 1)}${n > 1 ? `-${pad(g.at(-1)! + 1)}` : ""}.pdf`);
  checkAbort(o.signal);
  const r = await e.qpdf([...(file.password ? [`--password=${file.password}`] : []), "--decrypt", `--split-pages=${n}`, "/in.pdf", "/out-%d.pdf"], { "/in.pdf": op.bytes }, paths);
  if (r.code === 2 || paths.some((p) => !r.files[p])) throw classify(r.stderr, file);
  const out: OpResult[] = [];
  for (const [i, g] of groups.entries()) {
    if (i % 25 === 0) checkAbort(o.signal);
    const made = r.files[paths[i]];
    delete r.files[paths[i]];
    const bytes = await finish(made, [op], o);
    out.push({ bytes, name: `${base}-${label(g)}.pdf`, warnings: partWarnings([file], [op], [0]) });
    o.onProgress?.(i + 1, groups.length);
  }
  return out;
}

function validate(files: InFile[], pages: PageSpec[]) {
  if (!files.length) throw new PdfError("unsupported", "There is no PDF to work on. Add a PDF and try again.");
  if (!pages.length || pages.every((p) => p.blank)) throw new PdfError("unsupported", "No pages are selected. Pick at least one page and try again.");
  if (files.reduce((s, f) => s + f.bytes.length, 0) > MAX_TOTAL_BYTES) throw new PdfError("too-large", "These files are too big to handle together on this device. Remove some files, or use smaller ones, and try again.");
}

function checkBounds(files: InFile[], opened: Opened[], pages: PageSpec[]) {
  for (const p of pages) {
    const n = opened[p.source]?.info.pageCount;
    if (n === undefined || p.page < 0 || p.page >= n) {
      const f = files[p.source];
      throw new PdfError("unsupported", `Page ${p.page + 1} doesn't exist in "${f?.name}"${n === undefined ? "." : `, which has ${n} page${n === 1 ? "" : "s"}.`} Pick a page that is in the file.`, f?.name);
    }
  }
}

export async function assemble(files: InFile[], pages: PageSpec[], name: string, o: OpOptions, e: Engines): Promise<OpResult> {
  validate(files, pages);
  const used = new Set(splitBlanks(pages).real.map((p) => p.source));
  const step = { n: 0, total: used.size + 1 };
  const opened = await openUsed(files, used, o, e, step);
  checkBounds(files, opened, splitBlanks(pages).real);
  const res = await build(files, opened, pages, safeName(name, "document"), o, e);
  o.onProgress?.(step.total, step.total);
  return res;
}

/** One top-level bookmark per file, with that file's own bookmarks nested under it (pages remapped). Encrypted or unreadable outlines keep the "dropped" warning. */
async function addFileBookmarks(res: OpResult, files: InFile[], opened: Opened[]) {
  const items: BookmarkItem[] = [];
  const lost: string[] = [];
  let offset = 0;
  for (const [i, f] of files.entries()) {
    const { info, bytes } = opened[i];
    items.push({ title: f.name.replace(/\.pdf$/i, ""), page: offset + 1, level: 0 });
    if (info.hasOutline) {
      try {
        if (info.encrypted) throw new Error("encrypted");
        const sub = readOutlineItems(await PDFDocument.load(bytes, { updateMetadata: false }));
        for (const it of sub.items) items.push({ ...it, page: it.page && it.page + offset, level: it.level + 1 });
      } catch {
        lost.push(f.name);
      }
    }
    offset += info.pageCount;
  }
  const doc = await PDFDocument.load(res.bytes, { updateMetadata: false });
  writeOutlineItems(doc, items);
  res.bytes = await doc.save({ useObjectStreams: false });
  res.warnings = res.warnings.filter((w) => w.code !== "outline-dropped");
  for (const n of lost) res.warnings.push({ code: "outline-dropped", message: `The bookmarks inside "${n}" can't be kept. The new file has one bookmark for the file itself.` });
}

export async function merge(files: InFile[], o: OpOptions, e: Engines, mo: { bookmarks?: boolean } = {}): Promise<OpResult> {
  if (!files.length) throw new PdfError("unsupported", "There is no PDF to work on. Add a PDF and try again.");
  const used = new Set(files.keys());
  const step = { n: 0, total: used.size + 1 };
  const opened = await openUsed(files, used, o, e, step);
  const pages = opened.flatMap((op, source) => Array.from({ length: op.info.pageCount }, (_, page): PageSpec => ({ source, page, rotate: 0 })));
  validate(files, pages);
  const res = await build(files, opened, pages, "merged.pdf", o, e);
  if (mo.bookmarks) await addFileBookmarks(res, files, opened);
  o.onProgress?.(step.total, step.total);
  return res;
}

/** A file name from a bookmark title: no path or reserved characters, at most 80 long, never empty. */
export const titleName = (t: string) => cut(t.replace(TURNS, "").replace(BAD_IN_NAMES, " ").replace(/\s+/g, " ").trim(), 80).replace(/[. ]+$/, "") || "Untitled";

/** Top-level bookmarks with a page become parts: from their page to the page before the next one (0-based). Names are unique, case-insensitive. */
export function bookmarkParts(items: BookmarkItem[], count: number): { name: string; pages: number[] }[] {
  const tops = items.filter((it) => it.level === 0 && it.page !== null && it.page >= 1 && it.page <= count).sort((a, b) => a.page! - b.page!);
  const used = new Set<string>();
  const parts: { name: string; pages: number[] }[] = [];
  const first = (tops[0]?.page ?? 1) - 1; // pages before the first bookmark (cover, contents) get their own part
  if (first > 0) { used.add("start"); parts.push({ name: "Start", pages: Array.from({ length: first }, (_, k) => k) }); }
  tops.forEach((it, i) => {
    const start = it.page! - 1;
    const end = (tops[i + 1]?.page ?? count + 1) - 1; // exclusive; two bookmarks on one page leave the first empty, so it is skipped
    if (end <= start) return;
    const base = titleName(it.title);
    let name = base;
    for (let n = 2; used.has(name.toLowerCase()); n++) name = `${base} ${n}`;
    used.add(name.toLowerCase());
    parts.push({ name, pages: Array.from({ length: end - start }, (_, k) => start + k) });
  });
  return parts;
}

export async function split(file: InFile, mode: SplitMode, o: OpOptions, e: Engines): Promise<OpResult[]> {
  validate([file], [{ source: 0, page: 0, rotate: 0 }]);
  const opened = [await openSource(file, 0, o, e)];
  const count = opened[0].info.pageCount;
  const base = stem(file.name);
  const spec = (idx: number[]) => idx.map((page): PageSpec => ({ source: 0, page, rotate: 0 }));
  const label = (g: number[]) => (g.length === 1 ? `page-${g[0] + 1}` : `pages-${g[0] + 1}-${g.at(-1)! + 1}`);
  const out: OpResult[] = [];

  if (mode.kind === "every") {
    if (!Number.isInteger(mode.n) || mode.n < 1) throw new PdfError("unsupported", "Enter how many pages each file should have (1 or more) and try again.");
    return splitEvery(file, opened[0], Math.min(mode.n, count), base, label, o, e);
  }
  if (mode.kind === "bookmarks") {
    const p = await prepare(file, o, e);
    const parts = bookmarkParts(readOutlineItems(await PDFDocument.load(p.bytes, { updateMetadata: false })).items, count);
    if (!parts.length) throw new PdfError("unsupported", `"${file.name}" has no bookmarks that point to a page, so there is nothing to split by. Choose a different way to split.`, file.name);
    for (const [i, g] of parts.entries()) {
      out.push(await build([file], opened, spec(g.pages), `${g.name}.pdf`, o, e));
      o.onProgress?.(i + 1, parts.length);
    }
    return out;
  }
  if (mode.kind === "ranges") {
    const groups = parseRanges(mode.ranges, count);
    for (const [i, g] of groups.entries()) {
      out.push(await build([file], opened, spec(g), `${base}-${label(g)}.pdf`, o, e));
      o.onProgress?.(i + 1, groups.length);
    }
    return out;
  }

  // Size mode: estimate pages per part from the average page size, then halve a part until it fits.
  // ponytail: average-size estimate + retry; exact bin packing only if parts often come out much smaller than the limit.
  if (!(mode.maxBytes > 0)) throw new PdfError("unsupported", "Enter a maximum file size above zero and try again.");
  let n = Math.max(1, Math.floor(mode.maxBytes / (file.bytes.length / count)));
  for (let i = 0; i < count; ) {
    const take = Math.min(n, count - i);
    const idx = Array.from({ length: take }, (_, k) => i + k);
    const part = await build([file], opened, spec(idx), `${base}-part-${out.length + 1}.pdf`, o, e);
    if (part.bytes.length > mode.maxBytes && take > 1) {
      n = Math.ceil(take / 2);
      continue;
    }
    if (part.bytes.length > mode.maxBytes) part.warnings.push({ code: "oversize", message: `Page ${i + 1} alone is larger than the size limit, so it's kept in its own file.` });
    out.push(part);
    i += take;
    o.onProgress?.(i, count);
  }
  return out;
}
