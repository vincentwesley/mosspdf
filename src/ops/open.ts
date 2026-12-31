// Opening and inspecting a PDF: error classification, repair fallback and qpdf JSON reading.
import { PDFArray, PDFDocument, PDFName, PDFStream } from "@cantoo/pdf-lib";
import { PdfError, type Bytes, type Engines, type InFile, type Inspection } from "./types";

/* eslint-disable @typescript-eslint/no-explicit-any -- qpdf JSON v2 is untyped */
type J = any;

export interface Opened {
  bytes: Bytes; // possibly repaired
  info: Inspection;
}

export function checkAbort(signal?: AbortSignal) {
  if (signal?.aborted) throw new PdfError("cancelled", "Cancelled. Nothing was changed.");
}

const hasHeader = (b: Bytes) => new TextDecoder("latin1").decode(b.subarray(0, 1024)).includes("%PDF-");

/** Some programs write a header without a readable version ("%PDF-1. "). Viewers don't mind; pdf-lib refuses the file. Same length, so nothing moves. */
function readableHeader(b: Bytes): Bytes {
  const head = new TextDecoder("latin1").decode(b.subarray(0, 1024));
  const at = head.indexOf("%PDF-") + 5;
  if (/^\d+\.\d+/.test(head.slice(at)) || !/^[^\r\n]{3}/.test(head.slice(at))) return b;
  const out = b.slice();
  out.set([0x31, 0x2e, 0x37], at); // 1.7
  return out;
}

function pwArgs(f: InFile) {
  return f.password ? [`--password=${f.password}`] : [];
}

/** Maps qpdf stderr to the error a non-technical user can act on. */
export function classify(stderr: string, f: InFile): PdfError {
  if (/invalid password/i.test(stderr)) {
    return f.password
      ? new PdfError("wrong-password", `That password doesn't open "${f.name}". Check it and try again.`, f.name)
      : new PdfError("encrypted", `"${f.name}" is locked with a password. Enter the password to open it.`, f.name);
  }
  if (/memory|alloc|enlarge/i.test(stderr)) return new PdfError("too-large", `"${f.name}" is too big to handle on this device. Close other tabs, or use a smaller file, and try again.`, f.name);
  if (/unsupported|not supported/i.test(stderr)) return new PdfError("unsupported", `"${f.name}" uses a feature MossPDF can't handle yet. Try another PDF, or re-save this one from its original program.`, f.name);
  return new PdfError("corrupt", `"${f.name}" looks damaged and couldn't be repaired. Download it again, or re-save it from the original program.`, f.name);
}

async function tryInspect(bytes: Bytes, f: InFile, e: Engines) {
  const r = await e.qpdf(["--json=2", "--json-key=qpdf", "--json-key=pages", "--json-key=encrypt", ...pwArgs(f), "/f.pdf"], { "/f.pdf": bytes });
  if (r.code >= 2 && !r.stdout.startsWith("{")) return { err: r.stderr };
  try {
    return { json: JSON.parse(r.stdout) as J, noSize: /MediaBox is undefined/i.test(r.stderr), repeats: /appears more than once in the pages tree/i.test(r.stderr), warned: r.code === 3 && /damaged|reconstruct/i.test(r.stderr) };
  } catch {
    return { err: r.stderr || "unreadable" };
  }
}

/** pdf-lib is lenient where this qpdf build can't rebuild a broken xref: load + save writes a fresh one. */
async function repair(bytes: Bytes, f: InFile): Promise<Bytes> {
  try {
    const doc = await PDFDocument.load(bytes, { updateMetadata: false, throwOnInvalidObject: false });
    // A cut-off stream leaves a non-stream in /Contents; drop it so the page is simply blank.
    for (const page of doc.getPages()) {
      const c = page.node.get(PDFName.of("Contents"));
      const items = (c instanceof PDFArray ? c.asArray() : c ? [c] : []).filter((x) => doc.context.lookup(x) instanceof PDFStream);
      page.node.set(PDFName.of("Contents"), doc.context.obj(items));
    }
    return await doc.save({ useObjectStreams: false });
  } catch {
    throw classify("damaged", f);
  }
}

const LETTER = [0, 0, 612, 792];

/**
 * Mistakes in the page list that viewers shrug off but that stop later steps: a page count that is wrong (some readers then open nothing),
 * a page with no size at all (viewers assume US Letter) and a visible area with nothing in it (viewers show the whole page).
 * Returns the corrected objects, or null when there is nothing to correct.
 */
function pageListFixes(j: J, noSize: boolean): J | null {
  const objs: J = j.qpdf[1];
  const isRef = (v: J): v is string => typeof v === "string" && /^\d+ \d+ R$/.test(v);
  const get = (v: J): J => (isRef(v) ? objs[`obj:${v}`]?.value : v);
  const fixed: Record<string, J> = {};
  const set = (ref: string, key: string, value: J) => {
    const d = (fixed[`obj:${ref}`] ??= { value: { ...get(ref) } }).value;
    if (value === undefined) delete d[key];
    else d[key] = value;
  };
  const box = (v: J): number[] | null => {
    const a = (get(v) as J[] | undefined)?.map?.(get);
    if (!Array.isArray(a) || a.length !== 4 || a.some((n) => typeof n !== "number")) return null;
    return [Math.min(a[0], a[2]), Math.min(a[1], a[3]), Math.max(a[0], a[2]), Math.max(a[1], a[3])];
  };
  const seen = new Set<string>();
  // Walked by hand rather than from qpdf's page list: the counts live on the nodes in between.
  const walk = (ref: J, media: number[] | null, crop: number[] | null, depth: number): number => {
    const d = get(ref);
    if (!isRef(ref) || seen.has(ref) || depth > 64 || !d || typeof d !== "object") throw new Error("odd page list");
    seen.add(ref);
    media = "/MediaBox" in d ? box(d["/MediaBox"]) : media;
    const cropHere = "/CropBox" in d ? box(d["/CropBox"]) : crop;
    const kids = get(d["/Kids"]);
    if (Array.isArray(kids)) {
      const n = kids.reduce((sum: number, k: J) => sum + walk(k, media, cropHere, depth + 1), 0);
      if (get(d["/Count"]) !== n) set(ref, "/Count", n);
      return n;
    }
    const m = media && media[2] > media[0] && media[3] > media[1] ? media : LETTER;
    // qpdf fills a missing size in what it reports, not in the file: `noSize` says it did.
    if (m !== media || (noSize && String(m) === String(LETTER))) set(ref, "/MediaBox", LETTER);
    const c = cropHere;
    if (c && !(Math.min(c[2], m[2]) > Math.max(c[0], m[0]) && Math.min(c[3], m[3]) > Math.max(c[1], m[1]))) set(ref, "/CropBox", m);
    return 1;
  };
  try {
    walk(get(objs.trailer.value["/Root"])["/Pages"], null, null, 0);
  } catch {
    return null; // qpdf already read this list its own way: leave it alone
  }
  return Object.keys(fixed).length ? fixed : null;
}

async function fixPageList(bytes: Bytes, json: J, noSize: boolean, f: InFile, e: Engines): Promise<Bytes | null> {
  const fixes = pageListFixes(json, noSize);
  if (!fixes) return null;
  const update = { version: 2, qpdf: [{ jsonversion: 2, pushedinheritedpageresources: false, calledgetallpages: false, maxobjectid: json.qpdf[0].maxobjectid }, fixes] };
  const r = await e.qpdf([...pwArgs(f), "--update-from-json=/u.json", "/f.pdf", "/out.pdf"], { "/f.pdf": bytes, "/u.json": new TextEncoder().encode(JSON.stringify(update)) }, ["/out.pdf"]);
  return r.code !== 2 && r.files["/out.pdf"]?.length ? r.files["/out.pdf"] : null;
}

export async function openPdf(f: InFile, e: Engines, signal?: AbortSignal): Promise<Opened> {
  if (f.bytes.length === 0) throw new PdfError("empty", `"${f.name}" is empty (0 bytes). Choose the right file and try again.`, f.name);
  if (!hasHeader(f.bytes)) throw new PdfError("not-pdf", `"${f.name}" isn't a PDF, even though its name says so. Open the original file and save it as a PDF, then add it again.`, f.name);
  checkAbort(signal);
  const start = readableHeader(f.bytes);
  let bytes = start;
  let a = await tryInspect(bytes, f, e);
  let repaired = false;
  if ("err" in a && !/invalid password|memory|alloc/i.test(a.err!)) {
    bytes = await repair(start, f);
    repaired = true;
    a = await tryInspect(bytes, f, e);
  }
  if ("err" in a) throw classify(a.err!, f);
  if (a.repeats) {
    // One page object listed twice: what a tool puts on one would show on both. Written out again, qpdf gives each place a page of its own.
    const r = await e.qpdf([...pwArgs(f), "/f.pdf", "/out.pdf"], { "/f.pdf": bytes }, ["/out.pdf"]);
    const own = r.code !== 2 && r.files["/out.pdf"]?.length ? await tryInspect(r.files["/out.pdf"], f, e) : undefined;
    if (own && !("err" in own)) { bytes = r.files["/out.pdf"]; a = { ...own, warned: a.warned }; }
  }
  const fixed = await fixPageList(bytes, a.json, !!a.noSize, f, e);
  if (fixed) {
    const b = await tryInspect(fixed, f, e);
    if (!("err" in b)) return { bytes: fixed, info: { ...readInfo(b.json, repaired || !!a.warned), pagesFixed: true } };
  }
  return { bytes, info: readInfo(a.json, repaired || !!a.warned) };
}

export async function inspect(f: InFile, e: Engines): Promise<Inspection> {
  try {
    return (await openPdf(f, e)).info;
  } catch (err) {
    if (err instanceof PdfError && err.code === "encrypted") {
      return { pageCount: 0, encrypted: true, needsPassword: true, hasForms: false, hasXfa: false, hasSignatures: false, hasOutline: false, hasJavaScript: false, pageSizes: [], repaired: false };
    }
    throw err;
  }
}

function readInfo(j: J, repaired: boolean): Inspection {
  const objs: J = j.qpdf[1];
  const get = (ref: string): J => {
    const o = objs[`obj:${ref}`];
    return o?.value ?? o?.stream?.dict ?? {};
  };
  const root = get(objs.trailer.value["/Root"]);
  const acro = typeof root["/AcroForm"] === "string" ? get(root["/AcroForm"]) : (root["/AcroForm"] ?? {});
  let hasSignatures = false;
  let hasJavaScript = false;
  for (const k in objs) {
    const d = objs[k]?.value ?? objs[k]?.stream?.dict;
    if (!d || typeof d !== "object") continue;
    if (d["/FT"] === "/Sig") hasSignatures = true;
    if (d["/S"] === "/JavaScript" || d["/JS"] !== undefined) hasJavaScript = true;
  }
  const value = (v: J): J => (typeof v === "string" && /^\d+ \d+ R$/.test(v) ? objs[`obj:${v}`]?.value : v);
  const inherited = (page: J, key: string): J => {
    for (let d = page, i = 0; d && i < 64; i++) {
      if (d[key] !== undefined) return value(d[key]);
      d = d["/Parent"] ? get(d["/Parent"]) : undefined;
    }
    return undefined;
  };
  const pageSizes = (j.pages as J[]).map((p) => {
    const page = get(p.object);
    const box = (inherited(page, "/MediaBox") as J[] | undefined)?.map((v) => { const n = value(v); return typeof n === "number" ? n : 0; }) ?? [0, 0, 612, 792];
    const rot = Number(inherited(page, "/Rotate") ?? 0) || 0;
    return { w: Math.abs(box[2] - box[0]), h: Math.abs(box[3] - box[1]), rotate: ((rot % 360) + 360) % 360 };
  });
  const infoRef = objs.trailer.value["/Info"];
  const t = infoRef ? get(infoRef)["/Title"] : undefined;
  return {
    pageCount: pageSizes.length,
    encrypted: !!j.encrypt?.encrypted,
    needsPassword: false,
    hasForms: acro["/Fields"] !== undefined && (typeof acro["/Fields"] !== "object" || acro["/Fields"].length > 0),
    hasXfa: acro["/XFA"] !== undefined,
    hasSignatures,
    hasOutline: root["/Outlines"] !== undefined,
    hasJavaScript: hasJavaScript || (root["/OpenAction"] !== undefined && JSON.stringify(root["/OpenAction"]).includes("JavaScript")),
    pageSizes,
    title: typeof t === "string" && t.startsWith("u:") && t.length > 2 ? t.slice(2) : undefined,
    repaired,
  };
}
