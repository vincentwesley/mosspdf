// Document to PDF (roadmap v4.0, D43): a Word (.docx) file, an HTML page, a Markdown or text file, or an EPUB book -> a PDF with real text.
// The file is read here with the browser's own parser (DOMParser runs no scripts and loads nothing); pictures come only from the
// file itself (inside the EPUB, or data: URLs in an HTML page). The block model (core/flow.ts) is laid out by ops/flow.ts.
import { unzipSync } from "fflate";
import { FLOW_LIMITS, joinPath, mdToHtml, opfPath, readOpf, tidyRuns, type Block, type FlowImage, type FlowInput, type Run } from "../core/flow";
import type { FlowOptions } from "../ops/flow";
import { inertDocument } from "../core/tt";
import { PdfError, type OpResult } from "../ops/types";
import { setFilesHandler } from "../ui/dropzone";
import { h, plural } from "../ui/dom";
import { radioGroup } from "../ui/fields";
import type { Ctx, ToolDef } from "./types";

const ACCEPT = ".docx,.html,.htm,.xhtml,.md,.markdown,.txt,.epub,text/html,text/markdown,text/plain,application/epub+zip,application/vnd.openxmlformats-officedocument.wordprocessingml.document";
const MAX_FILE = 200 * 1024 * 1024;
const MAX_UNZIPPED = 400 * 1024 * 1024;
const SKIP = new Set(["script", "style", "noscript", "template", "head", "title", "meta", "link", "iframe", "object", "embed", "button", "select", "input", "textarea", "form", "canvas", "audio", "video", "math"]);
const CONTAINERS = new Set(["html", "body", "div", "section", "article", "main", "header", "footer", "aside", "nav", "figure", "details", "summary", "center", "dl", "address", "fieldset", "hgroup"]);
const BLOCKISH = new Set(["p", "h1", "h2", "h3", "h4", "h5", "h6", "ul", "ol", "li", "blockquote", "pre", "hr", "table", "figcaption", "dt", "dd", ...CONTAINERS]);

interface Doc { title: string; input: FlowInput; chapters: number; words: number; skippedPictures: number; name: string }
type Picture = (src: string) => Promise<number | null>;

/** Reads one parsed page into blocks. `pic` turns an image source into an index in the images list (null = left out). */
async function readDom(root: Element, pic: Picture, blocks: Block[]): Promise<void> {
  let runs: Run[] = [];
  let flat = 0; // inside a heading, list item text or table cell: blocks read as text, pictures as their alt text
  const flush = (as: "p" | "quote" = "p") => { const r = tidyRuns(runs); runs = []; if (r.length) blocks.push({ t: as, runs: r }); };
  const tag = (n: Element) => n.localName.toLowerCase();

  async function inline(n: Node, style: Omit<Run, "text">): Promise<void> {
    if (n.nodeType === 3) { runs.push({ ...style, text: n.nodeValue ?? "" }); return; }
    if (n.nodeType !== 1) return;
    const el = n as Element, t = tag(el);
    if (SKIP.has(t)) return;
    if (t === "br") { runs.push({ ...style, text: " " }); return; }
    if ((t === "img" || t === "image") && flat) { const alt = el.getAttribute("alt")?.trim(); if (alt) runs.push({ text: ` [${alt}] `, i: true }); return; }
    if (t === "img" || t === "image") { const src = el.getAttribute("src") ?? el.getAttribute("href") ?? el.getAttributeNS("http://www.w3.org/1999/xlink", "href"); await picture(src, el.getAttribute("alt") ?? ""); return; }
    if (BLOCKISH.has(t) && !flat) { await block(el); return; }
    if (BLOCKISH.has(t)) runs.push({ text: " " });
    const s = { ...style };
    if (t === "b" || t === "strong" || t === "th") s.b = true;
    if (t === "i" || t === "em" || t === "cite" || t === "dfn" || t === "var") s.i = true;
    if (t === "code" || t === "kbd" || t === "samp" || t === "tt") s.code = true;
    if (t === "a") { const href = el.getAttribute("href"); if (href) s.href = href; }
    for (const c of [...el.childNodes]) await inline(c, s);
  }

  async function picture(src: string | null, alt: string) {
    const id = src ? await pic(src) : null;
    if (id === null) { if (alt.trim()) runs.push({ text: ` [${alt.trim()}] `, i: true }); return; }
    flush();
    blocks.push({ t: "img", id, alt });
  }

  const runsOf = async (nodes: Iterable<Node>, style: Omit<Run, "text"> = {}): Promise<Run[]> => {
    const keep = runs;
    runs = [];
    flat++;
    try { for (const c of [...nodes]) await inline(c, style); } finally { flat--; }
    const r = tidyRuns(runs);
    runs = keep;
    return r;
  };

  async function list(el: Element, depth: number) {
    const ordered = tag(el) === "ol";
    let n = Number(el.getAttribute("start")) || 1;
    for (const li of [...el.children]) {
      if (tag(li) !== "li") { await block(li); continue; }
      // the item's own text, then any nested lists under it
      const own: Node[] = [], nested: Element[] = [];
      for (const c of [...li.childNodes]) {
        if (c.nodeType === 1 && ["ul", "ol"].includes(tag(c as Element))) nested.push(c as Element);
        else own.push(c);
      }
      const r = await runsOf(own);
      blocks.push({ t: "li", depth, mark: ordered ? `${n}.` : depth % 2 ? "\u2013" : "\u2022", runs: r.length ? r : [{ text: " " }] });
      n++;
      for (const sub of nested) await list(sub, depth + 1);
    }
  }

  async function block(el: Element): Promise<void> {
    const t = tag(el);
    if (SKIP.has(t)) return;
    flush();
    if (/^h[1-6]$/.test(t)) { const r = await runsOf(el.childNodes); if (r.length) blocks.push({ t: "h", level: Math.min(4, +t[1]) as 1 | 2 | 3 | 4, runs: r }); return; }
    if (t === "ul" || t === "ol") return list(el, 0);
    if (t === "pre") { blocks.push({ t: "pre", text: (el.textContent ?? "").replace(/\n$/, "") }); return; }
    if (t === "hr") { blocks.push({ t: "hr" }); return; }
    if (t === "blockquote") {
      const start = blocks.length;
      for (const c of [...el.childNodes]) await inline(c, {});
      flush();
      for (let i = start; i < blocks.length; i++) { const b = blocks[i]; if (b.t === "p") blocks[i] = { t: "quote", runs: b.runs }; }
      return;
    }
    if (t === "table") {
      const rows: Run[][][] = [];
      for (const tr of el.querySelectorAll("tr")) {
        if (tr.closest("table") !== el || rows.length >= FLOW_LIMITS.tableRows) continue;
        const cells = [...tr.children].filter((c) => ["td", "th"].includes(tag(c))).slice(0, FLOW_LIMITS.tableCols);
        rows.push(await Promise.all(cells.map((c) => runsOf(c.childNodes, tag(c) === "th" ? { b: true } : {}))));
      }
      if (rows.length) blocks.push({ t: "table", rows });
      return;
    }
    if (t === "dt") { const r = await runsOf(el.childNodes, { b: true }); if (r.length) blocks.push({ t: "p", runs: r }); return; }
    if (t === "dd") { const r = await runsOf(el.childNodes); if (r.length) blocks.push({ t: "li", depth: 0, mark: "", runs: r }); return; }
    for (const c of [...el.childNodes]) await inline(c, {});
    flush();
  }

  await block(root);
}

const toPng = async (blob: Blob): Promise<FlowImage | null> => {
  try {
    const bmp = await createImageBitmap(blob);
    try {
      const k = Math.min(1, 2400 / Math.max(bmp.width, bmp.height));
      const c = document.createElement("canvas");
      c.width = Math.max(1, Math.round(bmp.width * k));
      c.height = Math.max(1, Math.round(bmp.height * k));
      c.getContext("2d")!.drawImage(bmp, 0, 0, c.width, c.height);
      const out = await new Promise<Blob | null>((r) => c.toBlob(r, "image/png"));
      const w = c.width, hh = c.height;
      c.width = c.height = 0;
      return out ? { format: "png", bytes: new Uint8Array(await out.arrayBuffer()), width: w, height: hh } : null;
    } finally { bmp.close(); }
  } catch { return null; }
};

/** JPEG and PNG go in as they are; GIF, WebP and BMP are redrawn as PNG. SVG is left out (it could reach outside the file). */
async function image(bytes: Uint8Array, type: string): Promise<FlowImage | null> {
  const head = bytes.subarray(0, 4);
  const png = head[0] === 0x89 && head[1] === 0x50, jpeg = head[0] === 0xff && head[1] === 0xd8;
  if (/svg/i.test(type) || (!png && !jpeg && !/gif|webp|bmp/i.test(type))) return null;
  if (png || jpeg) {
    try {
      const bmp = await createImageBitmap(new Blob([bytes as BlobPart]));
      const r: FlowImage = { format: png ? "png" : "jpeg", bytes, width: bmp.width, height: bmp.height };
      bmp.close();
      // a CMYK or progressive oddity that the PDF library can't embed shows up later as a skipped picture
      return r;
    } catch { return null; }
  }
  return toPng(new Blob([bytes as BlobPart], { type }));
}

function parse(text: string, xml: boolean): Document {
  if (xml) {
    const d = inertDocument(text, "application/xhtml+xml");
    if (!d.getElementsByTagName("parsererror").length) return d;
  }
  return inertDocument(text, "text/html");
}

const words = (blocks: Block[]) => blocks.reduce((n, b) => {
  const runs = "runs" in b ? b.runs : b.t === "table" ? b.rows.flat(2) : [];
  return n + runs.reduce((m, r) => m + (r.text.match(/\S+/g)?.length ?? 0), 0) + (b.t === "pre" ? (b.text.match(/\S+/g)?.length ?? 0) : 0);
}, 0);

async function readHtml(text: string, name: string, xml = false): Promise<Doc> {
  const images: FlowImage[] = [];
  let skipped = 0;
  const d = parse(text, xml);
  const pic: Picture = async (src) => {
    const m = /^data:(image\/[a-z0-9.+-]+);base64,([a-z0-9+/=\s]+)$/i.exec(src.trim());
    if (!m || images.length >= FLOW_LIMITS.images) { skipped++; return null; }
    try {
      const im = await image(Uint8Array.from(atob(m[2].replace(/\s+/g, "")), (c) => c.charCodeAt(0)), m[1]);
      if (!im) { skipped++; return null; }
      return images.push(im) - 1;
    } catch { skipped++; return null; }
  };
  const blocks: Block[] = [];
  await readDom(d.body ?? d.documentElement, pic, blocks);
  const title = (d.querySelector("title")?.textContent ?? "").trim() || firstHeading(blocks) || name.replace(/\.[^.]+$/, "");
  return { title, input: { title, blocks, images }, chapters: 1, words: words(blocks), skippedPictures: skipped, name };
}

const firstHeading = (blocks: Block[]) => { const b = blocks.find((x) => x.t === "h"); return b && "runs" in b ? b.runs.map((r) => r.text).join("").trim() : ""; };

function unzipCapped(bytes: Uint8Array, what: string): Record<string, Uint8Array> {
  let total = 0;
  try {
    return unzipSync(bytes, { filter: (f) => { total += f.originalSize; if (total > MAX_UNZIPPED || f.originalSize > MAX_FILE) throw new PdfError("too-large", `This ${what} is too big to open here.`); return true; } });
  } catch (e) {
    if (e instanceof PdfError) throw e;
    throw new PdfError("unsupported", `This ${what === "book" ? "EPUB" : "Word file"} couldn't be opened. It may be damaged, or not ${what === "book" ? "an EPUB" : "a .docx file"}.`);
  }
}

async function readEpub(files: Record<string, Uint8Array>, name: string): Promise<Doc> {
  const text = (p: string) => (files[p] ? new TextDecoder().decode(files[p]) : "");
  const opf = opfPath(text("META-INF/container.xml"));
  if (!opf || !files[opf]) throw new PdfError("unsupported", "This EPUB has no table of contents file, so its pages can't be put in order.");
  if (Object.keys(files).some((p) => /^META-INF\/(encryption|rights)\.xml$/.test(p)) && /EncryptedData/.test(text("META-INF/encryption.xml")) && !/obfuscation/i.test(text("META-INF/encryption.xml")))
    throw new PdfError("encrypted", "This book is protected (DRM), so it can't be converted. Only books without DRM can be.");
  const pkg = readOpf(text(opf), opf);
  if (!pkg.spine.length) throw new PdfError("unsupported", "This EPUB lists no chapters to read.");
  const images: FlowImage[] = [];
  const seen = new Map<string, number | null>();
  let skipped = 0;
  const blocks: Block[] = [];
  for (const [n, chapter] of pkg.spine.entries()) {
    if (!files[chapter]) continue;
    const pic: Picture = async (src) => {
      const p = joinPath(chapter, src);
      if (!p || !files[p]) { skipped++; return null; }
      if (seen.has(p)) return seen.get(p)!;
      const im = images.length < FLOW_LIMITS.images ? await image(files[p], pkg.media.get(p) ?? p) : null;
      const id = im ? images.push(im) - 1 : null;
      if (id === null) skipped++;
      seen.set(p, id);
      return id;
    };
    if (n && blocks.length) blocks.push({ t: "break" });
    const d = parse(text(chapter), true);
    await readDom(d.body ?? d.documentElement, pic, blocks);
  }
  if (blocks.at(-1)?.t === "break") blocks.pop();
  const title = pkg.title || firstHeading(blocks) || name.replace(/\.[^.]+$/, "");
  return { title, input: { title, blocks, images }, chapters: pkg.spine.length, words: words(blocks), skippedPictures: skipped, name };
}

const W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const kids = (el: Element, local?: string) => [...el.children].filter((c) => !local || c.localName === local);
const kid = (el: Element | undefined, local: string) => (el ? [...el.children].find((c) => c.localName === local) : undefined);
const wval = (el: Element | undefined) => el?.getAttributeNS(W, "val") ?? el?.getAttribute("w:val") ?? null;
const on = (el: Element | undefined) => !!el && !/^(0|false|off|none)$/i.test(wval(el) ?? "1");

/** Word (.docx): paragraphs, headings and quotes by style, lists by numbering, bold / italic / code-font runs, links, tables,
 * pictures and page breaks. Layout (columns, text boxes, colours, exact fonts) is not kept: the PDF uses the same clean layout as other documents. */
async function readDocx(files: Record<string, Uint8Array>, name: string): Promise<Doc> {
  const xml = (p: string) => (files[p] ? inertDocument(new TextDecoder().decode(files[p]), "application/xml") : null);
  const doc = xml("word/document.xml");
  const body = doc && [...doc.getElementsByTagNameNS(W, "body")][0];
  if (!body) throw new PdfError("unsupported", "This Word file couldn't be read: it has no document body.");
  // relationships: links and pictures
  const rels = new Map<string, { target: string; external: boolean }>();
  const relDoc = xml("word/_rels/document.xml.rels");
  for (const r of relDoc ? [...relDoc.getElementsByTagName("Relationship")] : []) rels.set(r.getAttribute("Id") ?? "", { target: r.getAttribute("Target") ?? "", external: r.getAttribute("TargetMode") === "External" });
  // styles: heading level, quote, code by style id (names are English in the file, whatever the Word language)
  const kind = new Map<string, { h?: number; quote?: boolean; code?: boolean; title?: boolean }>();
  const styles = xml("word/styles.xml");
  for (const st of styles ? [...styles.getElementsByTagNameNS(W, "style")] : []) {
    const id = st.getAttributeNS(W, "styleId") ?? "";
    const nm = (wval(kid(st, "name")) ?? "").toLowerCase();
    const lvl = wval(kid(kid(st, "pPr"), "outlineLvl"));
    const hm = /^heading (\d)$/.exec(nm);
    kind.set(id, { h: hm ? +hm[1] : lvl !== null && +lvl < 6 ? +lvl + 1 : undefined, title: nm === "title", quote: /quote/.test(nm), code: /code|source|preformatted|plain text/.test(nm) });
  }
  // numbering: bullet or number per list and level
  const fmt = new Map<string, string>(); // "numId:ilvl" -> numFmt
  const numbering = xml("word/numbering.xml");
  if (numbering) {
    const abs = new Map<string, Element>();
    for (const a of numbering.getElementsByTagNameNS(W, "abstractNum")) abs.set(a.getAttributeNS(W, "abstractNumId") ?? "", a);
    for (const n of numbering.getElementsByTagNameNS(W, "num")) {
      const a = abs.get(wval(kid(n, "abstractNumId")) ?? "");
      for (const l of a ? kids(a, "lvl") : []) fmt.set(`${n.getAttributeNS(W, "numId")}:${l.getAttributeNS(W, "ilvl")}`, wval(kid(l, "numFmt")) ?? "bullet");
    }
  }
  const counters = new Map<string, number>();
  const images: FlowImage[] = [];
  const seen = new Map<string, number | null>();
  let skipped = 0;
  const blocks: Block[] = [];
  let title = "";

  async function pic(rid: string | null): Promise<number | null> {
    const rel = rid ? rels.get(rid) : undefined;
    const p = rel && !rel.external ? joinPath("word/document.xml", rel.target) : null;
    if (!p || !files[p]) { skipped++; return null; }
    if (seen.has(p)) return seen.get(p)!;
    const im = images.length < FLOW_LIMITS.images ? await image(files[p], p) : null;
    const id = im ? images.push(im) - 1 : null;
    if (id === null) skipped++;
    seen.set(p, id);
    return id;
  }

  /** The runs of one paragraph; pictures and page breaks inside it come out as their own blocks after it. */
  async function paragraphRuns(p: Element, codeStyle: boolean): Promise<{ runs: Run[]; after: Block[] }> {
    const runs: Run[] = [], after: Block[] = [];
    const walk = async (el: Element, href?: string): Promise<void> => {
      for (const c of [...el.children]) {
        const t = c.localName;
        if (t === "hyperlink") {
          const rel = rels.get(c.getAttribute("r:id") ?? c.getAttributeNS("http://schemas.openxmlformats.org/officeDocument/2006/relationships", "id") ?? "");
          await walk(c, rel?.external ? rel.target : undefined);
        } else if (t === "r") {
          const pr = kid(c, "rPr");
          const font = kid(pr, "rFonts");
          const style: Omit<Run, "text"> = { b: on(kid(pr, "b")) || undefined, i: on(kid(pr, "i")) || undefined, code: codeStyle || /courier|consolas|mono/i.test(font?.getAttributeNS(W, "ascii") ?? "") || undefined, href };
          for (const x of [...c.children]) {
            const xt = x.localName;
            if (xt === "t") runs.push({ ...style, text: x.textContent ?? "" });
            else if (xt === "tab") runs.push({ ...style, text: " " });
            else if (xt === "br" || xt === "cr") { if (x.getAttributeNS(W, "type") === "page") after.push({ t: "break" }); else runs.push({ ...style, text: " " }); }
            else if (xt === "drawing" || xt === "pict") {
              for (const blip of [...x.getElementsByTagName("*")].filter((e) => e.localName === "blip" || e.localName === "imagedata")) {
                const id = await pic(blip.getAttribute("r:embed") ?? blip.getAttribute("r:id") ?? blip.getAttributeNS("http://schemas.openxmlformats.org/officeDocument/2006/relationships", "embed"));
                if (id !== null) after.push({ t: "img", id, alt: "" });
              }
            }
          }
        } else if (t === "smartTag" || t === "ins" || t === "sdt" || t === "sdtContent" || t === "fldSimple") await walk(c, href);
      }
    };
    await walk(p);
    return { runs: tidyRuns(runs), after };
  }

  async function blockOf(el: Element): Promise<void> {
    if (el.localName === "p") {
      const pr = kid(el, "pPr");
      const st = kind.get(wval(kid(pr, "pStyle")) ?? "") ?? {};
      const outline = wval(kid(pr, "outlineLvl"));
      const level = st.title ? 1 : st.h ?? (outline !== null && +outline < 6 ? +outline + 1 : undefined);
      const { runs, after } = await paragraphRuns(el, !!st.code);
      const num = kid(pr, "numPr");
      if (runs.length) {
        if (level) {
          blocks.push({ t: "h", level: Math.min(4, Math.max(1, level)) as 1 | 2 | 3 | 4, runs });
          if (!title && (st.title || level === 1)) title = runs.map((r) => r.text).join("");
        } else if (num) {
          const ilvl = Number(wval(kid(num, "ilvl")) ?? 0) || 0, id = wval(kid(num, "numId")) ?? "";
          const f = fmt.get(`${id}:${ilvl}`) ?? "bullet";
          for (const k of [...counters.keys()]) if (k.startsWith(`${id}:`) && +k.split(":")[1] > ilvl) counters.delete(k); // a deeper list starts again
          const n = (counters.get(`${id}:${ilvl}`) ?? 0) + 1;
          counters.set(`${id}:${ilvl}`, n);
          const mark = f === "bullet" || f === "none" ? (ilvl % 2 ? "\u2013" : "\u2022") : f === "lowerLetter" ? `${String.fromCharCode(96 + ((n - 1) % 26) + 1)}.` : f === "upperLetter" ? `${String.fromCharCode(64 + ((n - 1) % 26) + 1)}.` : f === "lowerRoman" ? `${roman(n).toLowerCase()}.` : f === "upperRoman" ? `${roman(n)}.` : `${n}.`;
          blocks.push({ t: "li", depth: Math.min(6, ilvl), mark, runs });
        } else if (st.code) blocks.push({ t: "pre", text: runs.map((r) => r.text).join("") });
        else blocks.push({ t: st.quote ? "quote" : "p", runs });
      }
      blocks.push(...after);
      return;
    }
    if (el.localName === "tbl") {
      const rows: Run[][][] = [];
      for (const tr of kids(el, "tr").slice(0, FLOW_LIMITS.tableRows)) {
        const cells: Run[][] = [];
        for (const tc of kids(tr, "tc").slice(0, FLOW_LIMITS.tableCols)) {
          const runs: Run[] = [];
          for (const p of kids(tc, "p")) { const r = await paragraphRuns(p, false); if (runs.length && r.runs.length) runs.push({ text: " " }); runs.push(...r.runs); }
          cells.push(tidyRuns(runs));
        }
        rows.push(cells);
      }
      if (rows.length) blocks.push({ t: "table", rows });
      return;
    }
    if (el.localName === "sdt" || el.localName === "sdtContent") for (const c of [...el.children]) await blockOf(c);
  }

  for (const el of [...body.children]) await blockOf(el);
  const core = xml("docProps/core.xml");
  const t = core ? [...core.getElementsByTagName("*")].find((e) => e.localName === "title")?.textContent?.trim() : "";
  const docTitle = t || title.trim() || name.replace(/\.[^.]+$/, "");
  return { title: docTitle, input: { title: docTitle, blocks, images }, chapters: 1, words: words(blocks), skippedPictures: skipped, name };
}

function roman(n: number): string {
  const r: [number, string][] = [[1000, "M"], [900, "CM"], [500, "D"], [400, "CD"], [100, "C"], [90, "XC"], [50, "L"], [40, "XL"], [10, "X"], [9, "IX"], [5, "V"], [4, "IV"], [1, "I"]];
  let out = "";
  for (const [v, s] of r) while (n >= v) { out += s; n -= v; }
  return out || "0";
}

async function readFile(f: File): Promise<Doc> {
  if (f.size > MAX_FILE) throw new PdfError("too-large", "This file is too big to convert here (200 MB at most).");
  const bytes = new Uint8Array(await f.arrayBuffer());
  const ext = /\.([a-z0-9]+)$/i.exec(f.name)?.[1]?.toLowerCase() ?? "";
  if (bytes[0] === 0x50 && bytes[1] === 0x4b || ["epub", "docx"].includes(ext)) {
    const word = ext === "docx" || /wordprocessingml/.test(f.type);
    const files = unzipCapped(bytes, word ? "document" : "book");
    if (files["word/document.xml"]) return readDocx(files, f.name);
    if (word) throw new PdfError("unsupported", "This Word file couldn't be opened. It may be damaged, or not a .docx file (old .doc files aren't supported; save it as .docx first).");
    return readEpub(files, f.name);
  }
  if (ext === "doc") throw new PdfError("unsupported", "Old Word files (.doc) aren't supported. Open it in Word or LibreOffice and save it as .docx first.");
  const text = new TextDecoder().decode(bytes);
  if (["md", "markdown", "txt"].includes(ext) || /markdown|text\/plain/.test(f.type)) return readHtml(`<body>${ext === "txt" ? plainToHtml(text) : mdToHtml(text)}</body>`, f.name);
  if (["html", "htm", "xhtml"].includes(ext) || /html/.test(f.type) || /^\s*</.test(text)) return readHtml(text, f.name, ext === "xhtml");
  throw new PdfError("unsupported", `"${f.name}" isn't a Word (.docx), HTML, Markdown, text or EPUB file.`);
}

/** Plain text: each blank-line-separated part is a paragraph; single line breaks stay as spaces. */
const plainToHtml = (t: string) => t.replace(/\r\n?/g, "\n").split(/\n\s*\n/).map((p) => `<p>${p.replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]!)}</p>`).join("");

const ui = (ctx: Ctx) => ctx.local(() => {
  const state: { doc: Doc | null; err: string; reading: boolean } = { doc: null, err: "", reading: false };
  const input = h("input", { type: "file", class: "sr-only", attrs: { accept: ACCEPT, tabindex: -1, "aria-hidden": "true", "data-testid": "dtp-input" } });
  const summary = h("p", { class: "dtp-sum", attrs: { role: "status", "data-testid": "dtp-summary" } });
  const err = h("p", { class: "field__msg field__msg--error", attrs: { role: "alert", "data-testid": "dtp-error" }, hidden: true });
  const paste = h("textarea", { class: "hs-input dtp-paste", attrs: { rows: 6, spellcheck: "false", placeholder: "# A heading\n\nSome text with **bold** and a [link](https://example.com).", "data-testid": "dtp-paste" } });
  const use = async (f: File) => {
    state.reading = true; state.err = ""; state.doc = null; ctx.refresh();
    try { state.doc = await readFile(f); } catch (e) { state.err = e instanceof PdfError ? e.message : "This file couldn't be read."; }
    state.reading = false; ctx.refresh();
  };
  input.addEventListener("change", () => { const f = input.files?.[0]; input.value = ""; if (f) void use(f); });
  // dropped or pasted files come here while this tool is open
  setFilesHandler((files) => { if (files[0]) void use(files[0]); });
  let timer = 0;
  paste.addEventListener("input", () => {
    clearTimeout(timer);
    timer = window.setTimeout(() => {
      if (!paste.value.trim()) { state.doc = null; ctx.refresh(); return; }
      void readHtml(`<body>${mdToHtml(paste.value)}</body>`, "pasted.md").then((d) => { state.doc = d; state.err = ""; ctx.refresh(); });
    }, 250);
  });
  const u = {
    state, input, summary, err, paste,
    size: radioGroup({ name: "dtpsize", legend: "Page size", value: "a4", testid: (v) => `dtp-size-${v}`, options: [["a4", "A4"], ["letter", "US Letter"]] }),
    text: radioGroup({ name: "dtptext", legend: "Text size", value: "11", testid: (v) => `dtp-text-${v}`, options: [["10", "Small"], ["11", "Normal"], ["13", "Large"]] }),
    el: h("div", { class: "stampopts dtp", attrs: { "data-output": "" } }, // the file chooser lives here, so the options stay open after a result
      h("div", { class: "dtp-pick" },
        h("button", { class: "hs-btn", type: "button", text: "Choose a file", attrs: { "data-testid": "dtp-choose" }, on: { click: () => input.click() } }), input,
        h("p", { class: "dtp-hint", text: "Word (.docx), HTML page (.html), Markdown (.md), text (.txt) or ebook (.epub, without DRM). You can also drop it here." })),
      summary, err,
      h("details", { class: "dtp-more" }, h("summary", { text: "Or paste Markdown or text" }), h("label", { class: "field" }, h("span", { class: "field__label", text: "Text to turn into a PDF" }), paste))),
  };
  u.el.append(u.size.el, u.text.el);
  return u;
});

export const docToPdf: ToolDef = {
  id: "doc-to-pdf", title: "Document to PDF", heading: "Turn a Word file, web page, ebook or Markdown into a PDF", group: "Convert",
  blurb: "Word, web pages, ebooks or Markdown to PDF.",
  lede: "Choose a Word document, an HTML page, a Markdown or text file, or an EPUB book. MossPDF lays it out as a PDF with real, searchable text, clickable links and a bookmark for each heading. It all happens on this device.",
  how: "Choose a file, pick a page and text size, then save the PDF.",
  accepts: "pdf", noFiles: true,
  next: ["compress", "page-numbers", "password", "sign"],
  options: (ctx) => ui(ctx).el,
  sync(ctx) {
    const u = ui(ctx);
    const d = u.state.doc;
    u.summary.textContent = u.state.reading ? "Reading the file…" : d ? `${d.title}: ${d.chapters > 1 ? `${plural(d.chapters, "chapter")}, ` : ""}${plural(d.words, "word")}, ${plural(d.input.images.length, "picture")}.${d.skippedPictures ? ` ${plural(d.skippedPictures, "picture")} can't be included (linked from outside the file, or SVG).` : ""}` : "";
    u.summary.hidden = !u.summary.textContent;
    u.err.textContent = u.state.err;
    u.err.hidden = !u.state.err;
  },
  ready: (ctx) => !!ui(ctx).state.doc,
  whyDisabled: (ctx) => (ui(ctx).state.reading ? "Reading the file…" : "Choose a file, or paste some text."),
  primaryLabel: () => "Make PDF",
  summary: (ctx) => { const d = ui(ctx).state.doc; return d ? `${d.title} as a PDF` : ""; },
  async run(ctx) {
    const u = ui(ctx);
    const d = u.state.doc;
    if (!d) throw new PdfError("unsupported", "Choose a file first.");
    const options: FlowOptions = { size: u.size.value() as FlowOptions["size"], fontSize: Number(u.text.value()), name: d.name };
    return [await ctx.call<OpResult>("flowToPdf", { input: d.input, options, o: { producerCredit: ctx.producerCredit } })];
  },
};
