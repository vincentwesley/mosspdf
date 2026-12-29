// Document to PDF (roadmap v4.0, D43): a Word (.docx) file, an HTML page, a Markdown or text file, or an EPUB book -> a PDF with real text.
// The file is read here with the browser's own parser (DOMParser runs no scripts and loads nothing); pictures come only from the
// file itself (inside the EPUB, or data: URLs in an HTML page). The block model (core/flow.ts) is laid out by ops/flow.ts.
import { unzipSync } from "fflate";
import { BR, FLOW_LIMITS, decodeText, joinPath, mdToHtml, opfPath, readOpf, tidyRuns, type Block, type FlowImage, type FlowInput, type Run } from "../core/flow";
import { bullet, numbering, numeral, type NumLevel, type NumList } from "../core/wordnum";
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
const SKIP = new Set(["script", "style", "noscript", "template", "head", "title", "meta", "link", "iframe", "object", "embed", "button", "select", "input", "textarea", "canvas", "audio", "video", "math"]);
const CONTAINERS = new Set(["html", "body", "div", "section", "article", "main", "header", "footer", "aside", "nav", "figure", "details", "summary", "center", "dl", "address", "fieldset", "hgroup", "form"]);
const BLOCKISH = new Set(["p", "h1", "h2", "h3", "h4", "h5", "h6", "ul", "ol", "li", "blockquote", "pre", "hr", "table", "figcaption", "dt", "dd", ...CONTAINERS]);

interface Doc { title: string; input: FlowInput; chapters: number; words: number; skippedPictures: number; name: string; note?: string }
type Picture = (src: string) => Promise<number | null>;

const CUT: Run[] = [{ text: "[The rest of this table is too big to include.]", i: true }];

/** Raised text after a number or bracket is a power: 10<sup>6</sup> must not read as 106. */
const raised = (before: string, t: string) => (/[\d)]$/.test(before) && /^[-+\u2212\u2013]?\d+$/.test(t) ? `^${t}` : t.trim().replace(/^\d+$/, (d) => (/^[123]+$/.test(d) ? d.replace(/./g, (c) => "\u00b9\u00b2\u00b3"[+c - 1]) : `^${d}`)));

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
    if (t === "br") { runs.push({ ...style, text: BR }); return; }
    if (t === "sup") { runs.push({ ...style, text: raised(runs.at(-1)?.text ?? "", el.textContent ?? "") }); return; }
    if ((t === "img" || t === "image") && flat) { const alt = el.getAttribute("alt")?.trim(); if (alt) runs.push({ text: ` [${alt}] `, i: true }); return; }
    if (t === "img" || t === "image") { const src = el.getAttribute("src") ?? el.getAttribute("href") ?? el.getAttributeNS("http://www.w3.org/1999/xlink", "href"); await picture(src, el.getAttribute("alt") ?? ""); return; }
    if (BLOCKISH.has(t) && !flat) { await block(el); return; }
    const apart = BLOCKISH.has(t) || t === "td" || t === "th"; // a table inside a cell reads as text
    if (apart) runs.push({ text: BLOCKISH.has(t) && runs.some((r) => r.text.trim()) ? BR : " " });
    const s = { ...style };
    if (t === "b" || t === "strong" || t === "th") s.b = true;
    if (t === "i" || t === "em" || t === "cite" || t === "dfn" || t === "var") s.i = true;
    if (t === "code" || t === "kbd" || t === "samp" || t === "tt") s.code = true;
    if (t === "a") { const href = el.getAttribute("href"); if (href) s.href = href; }
    for (const c of [...el.childNodes]) await inline(c, s);
    if (apart) runs.push({ text: " " });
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
    const start = parseInt(el.getAttribute("start") ?? ""), kind = { a: "lowerLetter", A: "upperLetter", i: "lowerRoman", I: "upperRoman" }[el.getAttribute("type") ?? ""] ?? "decimal";
    let n = Number.isNaN(start) ? 1 : start;
    for (const li of [...el.children]) {
      if (tag(li) !== "li") { await block(li); continue; }
      // the item's own text, then any nested lists under it
      const own: Node[] = [], nested: Element[] = [];
      for (const c of [...li.childNodes]) {
        if (c.nodeType === 1 && ["ul", "ol"].includes(tag(c as Element))) nested.push(c as Element);
        else own.push(c);
      }
      const r = await runsOf(own), value = parseInt(li.getAttribute("value") ?? "");
      if (!Number.isNaN(value)) n = value;
      blocks.push({ t: "li", depth, mark: ordered ? `${numeral(n, kind)}.` : bullet(depth), runs: r.length ? r : [{ text: " " }] });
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
      const taken = new Map<number, number>(); // column -> rows below still covered by a cell with a rowspan
      let cut = false;
      for (const c of el.children) if (tag(c) === "caption") { const cap = await runsOf(c.childNodes, { b: true }); if (cap.length) blocks.push({ t: "p", runs: cap }); }
      for (const tr of el.querySelectorAll("tr")) {
        if (tr.closest("table") !== el) continue;
        if (rows.length >= FLOW_LIMITS.tableRows) { cut = true; break; }
        const row: Run[][] = [];
        const covered = () => { while (taken.get(row.length)) { taken.set(row.length, taken.get(row.length)! - 1); row.push([]); } };
        for (const c of tr.children) {
          if (!["td", "th"].includes(tag(c))) continue;
          covered();
          const span = Math.min(FLOW_LIMITS.tableCols, Math.max(1, parseInt(c.getAttribute("colspan") ?? "") || 1)), down = Math.min(FLOW_LIMITS.tableRows, parseInt(c.getAttribute("rowspan") ?? "") || 1) - 1;
          const r = await runsOf(c.childNodes, tag(c) === "th" ? { b: true } : {});
          for (let i = 0; i < span; i++) { if (down > 0) taken.set(row.length, down); row.push(i ? [] : r); }
        }
        covered();
        cut ||= row.slice(FLOW_LIMITS.tableCols).some((c) => c.length);
        if (row.length) rows.push(row.slice(0, FLOW_LIMITS.tableCols));
      }
      if (rows.length) blocks.push({ t: "table", rows: narrow(rows) });
      if (cut) blocks.push({ t: "p", runs: CUT });
      return;
    }
    if (t === "dt") { const r = await runsOf(el.childNodes, { b: true }); if (r.length) blocks.push({ t: "p", runs: r }); return; }
    if (t === "dd") { const r = await runsOf(el.childNodes); if (r.length) blocks.push({ t: "li", depth: 0, mark: "", runs: r }); return; }
    for (const c of [...el.childNodes]) await inline(c, {});
    flush();
  }

  await block(root);
}

/** Takes out columns with nothing in them (they come from cells that span several). */
function narrow(rows: Run[][][]): Run[][][] {
  const used = new Set<number>();
  for (const r of rows) r.forEach((c, i) => { if (c.length) used.add(i); });
  return used.size ? rows.map((r) => r.filter((_, i) => used.has(i))) : rows;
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

const firstHeading = (blocks: Block[]) => { const b = blocks.find((x) => x.t === "h"); return b && "runs" in b ? b.runs.map((r) => r.text).join("").replaceAll(BR, " ").trim() : ""; };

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
  const text = (p: string) => (files[p] ? decodeText(files[p]) : "");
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
const R = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const kids = (el: Element, local?: string) => [...el.children].filter((c) => !local || c.localName === local);
const kid = (el: Element | undefined, local: string) => (el ? [...el.children].find((c) => c.localName === local) : undefined);
const wattr = (el: Element | undefined, name: string) => el?.getAttributeNS(W, name) ?? null;
const wval = (el: Element | undefined) => wattr(el, "val");
const num = (el: Element | undefined) => (wval(el) === null ? undefined : parseInt(wval(el)!));
const on = (el: Element | undefined) => !!el && !/^(0|false|off|none)$/i.test(wval(el) ?? "1");
/** Wrappers that only mark a stretch of text: tracked insertions and moves, content controls, reading direction, custom tags. */
const WRAPS = new Set(["smartTag", "ins", "moveTo", "sdt", "sdtContent", "fldSimple", "customXml", "dir", "bdo", "oMathPara"]);
/** The children called `local`, also inside content controls and the like (a template's rows, cells and paragraphs often are). */
const inner = (el: Element, local: string): Element[] => [...el.children].flatMap((c) => (c.localName === local ? [c] : WRAPS.has(c.localName) ? inner(c, local) : []));

/** An equation as one line of text. */
function mathText(el: Element): string {
  const part = (n: string) => { const k = kid(el, n); return k ? mathText(k) : ""; };
  const group = (t: string) => (/^[\p{L}\p{N}.]*$/u.test(t) ? t : `(${t})`);
  switch (el.localName) {
    case "t": return el.textContent ?? "";
    case "f": return `${group(part("num"))}/${group(part("den"))}`;
    case "sSup": return `${part("e")}^${group(part("sup"))}`;
    case "sSub": return `${part("e")}_${group(part("sub"))}`;
    case "rad": return `${part("deg") ? `${part("deg")}-` : ""}root(${part("e")})`;
    case "d": return `(${kids(el, "e").map(mathText).join(", ")})`;
    default: return [...el.children].map(mathText).join("");
  }
}

interface Style { h?: number; title?: boolean; quote?: boolean; code?: boolean; num?: { id?: string; level?: number } }

/** Heading level, quote, code and list by style id, each style with what it takes from the one it is based on (names are English in the file, whatever the Word language). */
function readStyles(styles: Document | null): (id: string | null) => Style {
  const raw = new Map([...(styles?.getElementsByTagNameNS(W, "style") ?? [])].map((s) => [wattr(s, "styleId") ?? "", s]));
  const done = new Map<string, Style>();
  const get = (id: string | null, deep = 0): Style => {
    const st = id !== null && deep < 20 ? raw.get(id) : undefined;
    if (!st) return {};
    const had = done.get(id!);
    if (had) return had;
    const nm = (wval(kid(st, "name")) ?? "").toLowerCase(), pPr = kid(st, "pPr"), np = kid(pPr, "numPr");
    const lvl = num(kid(pPr, "outlineLvl")), hm = /^heading (\d)$/.exec(nm), base = get(wval(kid(st, "basedOn")), deep + 1);
    const s: Style = {
      h: hm ? +hm[1] : lvl !== undefined ? (lvl < 6 ? lvl + 1 : undefined) : base.h,
      title: nm === "title", quote: /quote/.test(nm) || base.quote, code: /code|source|preformatted|plain text/.test(nm) || base.code,
      num: np ? { id: wval(kid(np, "numId")) ?? base.num?.id, level: num(kid(np, "ilvl")) ?? base.num?.level } : base.num,
    };
    done.set(id!, s);
    return s;
  };
  return get;
}

/** The lists a document defines, and the level a paragraph style stands for ("listId/styleId" -> level). */
function readLists(doc: Document | null): { lists: Map<string, NumList>; byStyle: Map<string, number> } {
  const lists = new Map<string, NumList>(), byStyle = new Map<string, number>(), abs = new Map<string, Element>(), linked = new Map<string, Element>();
  const level = (l: Element): NumLevel => ({ fmt: wval(kid(l, "numFmt")) ?? "decimal", text: wval(kid(l, "lvlText")), start: num(kid(l, "start")) ?? 1, legal: on(kid(l, "isLgl")) });
  for (const a of doc?.getElementsByTagNameNS(W, "abstractNum") ?? []) {
    abs.set(wattr(a, "abstractNumId") ?? "", a);
    const link = wval(kid(a, "styleLink"));
    if (link) linked.set(link, a);
  }
  for (const n of doc?.getElementsByTagNameNS(W, "num") ?? []) {
    const id = wattr(n, "numId") ?? "", absId = wval(kid(n, "abstractNumId")) ?? "";
    const a = abs.get(absId), from = linked.get(wval(kid(a, "numStyleLink")) ?? "") ?? a;
    const levels = new Map<number, NumLevel>(), restart = new Map<number, number>();
    for (const l of from ? kids(from, "lvl") : []) {
      const at = +(wattr(l, "ilvl") ?? 0), style = wval(kid(l, "pStyle"));
      levels.set(at, level(l));
      if (style) byStyle.set(`${id}/${style}`, at);
    }
    for (const o of kids(n, "lvlOverride")) {
      const at = +(wattr(o, "ilvl") ?? 0), l = kid(o, "lvl"), start = num(kid(o, "startOverride"));
      if (l) levels.set(at, level(l));
      if (start !== undefined) restart.set(at, start);
    }
    lists.set(id, { abs: absId, levels, restart });
  }
  return { lists, byStyle };
}

/** Wingdings and Symbol characters that carry meaning in forms and lists; other symbol-font characters show as a bullet. */
const SYM: Record<string, string> = { a8: "\u2610", "6f": "\u2610", "71": "\u2610", fe: "\u2611", fd: "\u2612", fc: "\u2713", "52": "\u2611", fb: "\u2717", e0: "\u2192", a3: "\u2264", b3: "\u2265", b0: "\u00b0", b1: "\u00b1", d7: "\u00d7" };

/** Word (.docx): paragraphs, headings and quotes by style, numbers and bullets as Word counts them, bold / italic / code-font runs, links,
 * tables, text boxes, notes, pictures and page breaks. Layout (columns, colours, exact fonts, headers and footers) is not kept: the PDF uses the same clean layout as other documents. */
async function readDocx(files: Record<string, Uint8Array>, name: string): Promise<Doc> {
  // "Strict" files (Save as > Strict Open XML) use other names for the same things
  const strict = (s: string) => s.replaceAll("http://purl.oclc.org/ooxml/wordprocessingml/main", W).replaceAll("http://purl.oclc.org/ooxml/officeDocument/relationships", R);
  const xml = (p: string) => (files[p] ? inertDocument(strict(decodeText(files[p])), "application/xml") : null);
  const doc = xml("word/document.xml");
  const body = doc && [...doc.getElementsByTagNameNS(W, "body")][0];
  if (!body) throw new PdfError("unsupported", "This Word file couldn't be read: it has no document body.");
  type Rels = Map<string, { target: string; external: boolean }>;
  const relsOf = (p: string): Rels => new Map([...(xml(p)?.getElementsByTagName("Relationship") ?? [])].map((r) => [r.getAttribute("Id") ?? "", { target: r.getAttribute("Target") ?? "", external: r.getAttribute("TargetMode") === "External" }]));
  let rels = relsOf("word/_rels/document.xml.rels"); // links and pictures of the part being read
  const styleOf = readStyles(xml("word/styles.xml"));
  const { lists, byStyle } = readLists(xml("word/numbering.xml"));
  const count = numbering(lists);
  const images: FlowImage[] = [];
  const seen = new Map<string, number | null>();
  let skipped = 0;
  let blocks: Block[] = [];
  let title = "";
  const notes: { part: string; id: string }[] = [];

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

  /** Reads `els` as blocks of their own (a text box, a note, the paragraphs of a cell). */
  async function apart(els: Element[]): Promise<Block[]> {
    const keep = blocks;
    blocks = [];
    try { for (const e of els) await blockOf(e); return blocks; } finally { blocks = keep; }
  }

  /** The runs of one paragraph; pictures, text boxes and page breaks inside it come out as their own blocks after it. */
  async function paragraphRuns(p: Element, codeStyle: boolean): Promise<{ runs: Run[]; after: Block[] }> {
    const runs: Run[] = [], after: Block[] = [];
    /** A drawing: its pictures, and the text of its text boxes. */
    const drawing = async (x: Element) => {
      for (const e of [...x.children]) {
        if (e.localName === "txbxContent") after.push(...await apart([...e.children]));
        else if (e.localName === "AlternateContent") await drawing(kid(e, "Choice") ?? e);
        else {
          if (e.localName === "blip" || e.localName === "imagedata") {
            const id = await pic(e.getAttributeNS(R, "embed") ?? e.getAttributeNS(R, "id") ?? e.getAttributeNS(R, "link"));
            if (id !== null) after.push({ t: "img", id, alt: "" });
          }
          await drawing(e);
        }
      }
    };
    const piece = async (x: Element, style: Omit<Run, "text">, sup: boolean): Promise<void> => {
      const add = (text: string) => runs.push({ ...style, text });
      switch (x.localName) {
        case "t": add(sup ? raised(runs.at(-1)?.text ?? "", x.textContent ?? "") : x.textContent ?? ""); break;
        case "tab": case "ptab": add(" "); break;
        case "noBreakHyphen": add("-"); break;
        case "sym": add(SYM[(wattr(x, "char") ?? "").slice(-2).toLowerCase()] ?? "\u2022"); break;
        case "br": case "cr": if (wattr(x, "type") === "page") after.push({ t: "break" }); else add(BR); break;
        case "drawing": case "pict": case "object": await drawing(x); break;
        case "AlternateContent": for (const c of kid(x, "Choice")?.children ?? kid(x, "Fallback")?.children ?? []) await piece(c, style, sup); break;
        case "footnoteReference": case "endnoteReference":
          if (wattr(x, "customMarkFollows") === null) add(`[${notes.push({ part: x.localName.slice(0, -9), id: wattr(x, "id") ?? "" })}]`);
      }
    };
    const walk = async (el: Element, href?: string): Promise<void> => {
      for (const c of [...el.children]) {
        const t = c.localName;
        if (t === "hyperlink") {
          const rel = rels.get(c.getAttributeNS(R, "id") ?? "");
          await walk(c, rel?.external ? rel.target : undefined);
        } else if (t === "r") {
          const pr = kid(c, "rPr");
          if (on(kid(pr, "vanish")) || on(kid(pr, "webHidden"))) continue; // hidden text stays hidden
          const font = kid(pr, "rFonts");
          const style: Omit<Run, "text"> = { b: on(kid(pr, "b")) || undefined, i: on(kid(pr, "i")) || undefined, code: codeStyle || /courier|consolas|mono/i.test(wattr(font, "ascii") ?? "") || undefined, href };
          for (const x of [...c.children]) await piece(x, style, wval(kid(pr, "vertAlign")) === "superscript");
        } else if (t === "oMath") runs.push({ text: mathText(c) });
        else if (WRAPS.has(t)) await walk(c, href);
      }
    };
    await walk(p);
    return { runs: tidyRuns(runs), after };
  }

  async function blockOf(el: Element): Promise<void> {
    if (el.localName === "p") {
      const pr = kid(el, "pPr");
      const styleId = wval(kid(pr, "pStyle")), st = styleOf(styleId);
      const outline = num(kid(pr, "outlineLvl"));
      const level = st.title ? 1 : outline !== undefined ? (outline < 6 ? outline + 1 : undefined) : st.h;
      const { runs, after } = await paragraphRuns(el, !!st.code);
      // the list: from the paragraph itself, else from its style; list 0 means "none"
      const np = kid(pr, "numPr"), list = wval(kid(np, "numId")) ?? st.num?.id;
      if (runs.length) {
        const at = num(kid(np, "ilvl")) ?? byStyle.get(`${list}/${styleId}`) ?? st.num?.level ?? 0;
        const n = list && list !== "0" ? count(list, at) : null;
        if (level) {
          if (n && !n.bullet && n.mark) runs.unshift({ text: `${n.mark} ` });
          blocks.push({ t: "h", level: Math.min(4, Math.max(1, level)) as 1 | 2 | 3 | 4, runs });
          if (!title && (st.title || level === 1)) title = runs.map((r) => r.text).join("");
        } else if (n?.mark) blocks.push({ t: "li", depth: Math.min(6, at), mark: n.mark, runs });
        else if (st.code) blocks.push({ t: "pre", text: runs.map((r) => r.text).join("").replaceAll(BR, "\n") });
        else blocks.push({ t: st.quote ? "quote" : "p", runs });
      }
      blocks.push(...after);
      return;
    }
    if (el.localName === "tbl") {
      const rows: Run[][][] = [];
      const extra: Block[] = []; // pictures in the cells come after the table
      const all = inner(el, "tr");
      let cut = all.length > FLOW_LIMITS.tableRows;
      for (const tr of all.slice(0, FLOW_LIMITS.tableRows)) {
        const cells: Run[][] = Array.from({ length: Math.min(FLOW_LIMITS.tableCols, num(kid(kid(tr, "trPr"), "gridBefore")) ?? 0) }, () => []);
        for (const tc of inner(tr, "tc")) {
          const runs: Run[] = [];
          const add = (r: Run[], mark = "") => { if (!r.length) return; if (runs.length) runs.push({ text: BR }); if (mark) runs.push({ text: `${mark} ` }); runs.push(...r); };
          for (const b of await apart([...tc.children])) {
            if ("runs" in b) add(b.t === "h" ? b.runs.map((r) => ({ ...r, b: true })) : b.runs, b.t === "li" ? b.mark : "");
            else if (b.t === "pre") add([{ text: b.text.replaceAll("\n", BR), code: true }]);
            else if (b.t === "table") for (const r of b.rows) add(r.filter((c) => c.length).flatMap((c, i) => (i ? [{ text: " | " }, ...c] : c)));
            else if (b.t === "img") extra.push(b);
          }
          cells.push(tidyRuns(runs));
          for (let i = Math.min(FLOW_LIMITS.tableCols, num(kid(kid(tc, "tcPr"), "gridSpan")) ?? 1); i > 1; i--) cells.push([]);
        }
        cut ||= cells.slice(FLOW_LIMITS.tableCols).some((c) => c.length);
        rows.push(cells.slice(0, FLOW_LIMITS.tableCols));
      }
      if (rows.length) blocks.push({ t: "table", rows: narrow(rows) });
      if (cut) blocks.push({ t: "p", runs: CUT });
      blocks.push(...extra);
      return;
    }
    if (WRAPS.has(el.localName)) for (const c of [...el.children]) await blockOf(c);
  }

  for (const el of [...body.children]) await blockOf(el);
  if (notes.length) {
    const parts = new Map<string, Map<string, Element>>();
    blocks.push({ t: "hr" });
    for (let i = 0; i < notes.length; i++) {
      const { part, id } = notes[i];
      if (!parts.has(part)) parts.set(part, new Map([...(xml(`word/${part}s.xml`)?.getElementsByTagNameNS(W, part) ?? [])].map((n) => [wattr(n, "id") ?? "", n])));
      rels = relsOf(`word/_rels/${part}s.xml.rels`);
      const own = await apart([...(parts.get(part)!.get(id)?.children ?? [])]);
      const text = own.flatMap((b, n) => ("runs" in b ? (n ? [{ text: BR }, ...b.runs] : b.runs) : []));
      blocks.push({ t: "li", depth: 0, mark: `[${i + 1}]`, runs: text.length ? text : [{ text: " " }] }, ...own.filter((b) => b.t === "img" || b.t === "table"));
    }
  }
  const headed = Object.keys(files).some((p) => /^word\/(header|footer)\d*\.xml$/.test(p) && xml(p)?.getElementsByTagNameNS(W, "t").length);
  const core = xml("docProps/core.xml");
  const t = core ? [...core.getElementsByTagName("*")].find((e) => e.localName === "title")?.textContent?.trim() : "";
  const docTitle = t || title.replaceAll(BR, " ").trim() || name.replace(/\.[^.]+$/, "");
  return { title: docTitle, input: { title: docTitle, blocks, images }, chapters: 1, words: words(blocks), skippedPictures: skipped, name, note: headed ? "Its headers and footers aren't included." : undefined };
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
  const text = decodeText(bytes);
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
    u.summary.textContent = u.state.reading ? "Reading the file…" : d ? `${d.title}: ${d.chapters > 1 ? `${plural(d.chapters, "chapter")}, ` : ""}${plural(d.words, "word")}, ${plural(d.input.images.length, "picture")}.${d.skippedPictures ? ` ${plural(d.skippedPictures, "picture")} can't be included (linked from outside the file, or SVG).` : ""}${d.note ? ` ${d.note}` : ""}` : "";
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
