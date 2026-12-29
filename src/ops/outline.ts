// Bookmarks (the /Outlines tree): read into a flat list with levels, write a fresh tree. Also used by Merge for one bookmark per file.
import { PDFArray, PDFDict, PDFDocument, PDFHexString, PDFName, PDFNumber, PDFRef, PDFString, type PDFObject } from "@cantoo/pdf-lib";
import { isSafeLink } from "../core/links";
import { prepare } from "./common";
import { applyCredit } from "./metadata";
import { PdfError, type Engines, type InFile, type OpOptions, type OpResult } from "./types";

export const MAX_LEVEL = 2;
/** A bookmark in reading order. `page` is 1-based, null when the destination is unknown. `level` 0 is top level. */
export interface BookmarkItem {
  title: string;
  page: number | null;
  level: number;
  /** What the file said about the place on the page: the fit name, then its numbers (["XYZ", 72, 640, null]). Only kept with the page it was read with. */
  view?: (string | number | null)[];
  /** A bookmark that opens a web address instead of a page. */
  uri?: string;
  /** Its own bookmarks are folded away. */
  closed?: boolean;
}
export interface OutlineInfo {
  items: BookmarkItem[];
  pageCount: number;
}

const MAX_ITEMS = 20000;
const N = PDFName.of;

const text = (o: PDFObject | undefined) => (o instanceof PDFString || o instanceof PDFHexString ? o.decodeText() : "");

/** Named destinations: /Names /Dests name tree, or the old /Dests dictionary, by name. Read once: a long manual has thousands of both names and bookmarks. */
function namedDests(doc: PDFDocument): (name: string) => PDFArray | undefined {
  const cat = doc.catalog;
  const asDest = (v: PDFObject | undefined): PDFArray | undefined => {
    const x = v && doc.context.lookup(v);
    if (x instanceof PDFArray) return x;
    return x instanceof PDFDict ? doc.context.lookupMaybe(x.get(N("D")), PDFArray) : undefined;
  };
  const old = cat.lookupMaybe(N("Dests"), PDFDict);
  let tree: Map<string, PDFObject> | undefined;
  const walk = (node: PDFDict | undefined, depth: number) => {
    if (!node || depth > 12) return;
    const names = node.lookupMaybe(N("Names"), PDFArray);
    if (names) for (let i = 0; i + 1 < names.size(); i += 2) { const k = text(names.lookup(i)); if (!tree!.has(k)) tree!.set(k, names.get(i + 1)); }
    const kids = node.lookupMaybe(N("Kids"), PDFArray);
    for (let i = 0; kids && i < kids.size(); i++) walk(kids.lookupMaybe(i, PDFDict), depth + 1);
  };
  return (name) => {
    const hit = old && asDest(old.get(N(name)));
    if (hit) return hit;
    if (!tree) { tree = new Map(); walk(cat.lookupMaybe(N("Names"), PDFDict)?.lookupMaybe(N("Dests"), PDFDict), 0); }
    return asDest(tree.get(name));
  };
}

const FITS = new Set(["XYZ", "Fit", "FitH", "FitV", "FitR", "FitB", "FitBH", "FitBV"]);
/** The part of a destination after its page, when it is well formed. */
function viewOf(d: PDFArray): BookmarkItem["view"] {
  const fit = d.size() > 1 ? d.lookup(1) : undefined;
  if (!(fit instanceof PDFName) || !FITS.has(fit.decodeText())) return undefined;
  const rest = Array.from({ length: Math.min(d.size() - 2, 4) }, (_, i) => { const n = d.lookup(i + 2); return n instanceof PDFNumber ? n.asNumber() : null; });
  if (fit.decodeText() === "XYZ" && rest.every((n) => n === null)) return undefined; // says nothing beyond the page
  return [fit.decodeText(), ...rest];
}

export function readOutlineItems(doc: PDFDocument): OutlineInfo {
  const pages = doc.getPages();
  const index = new Map<PDFRef, number>();
  pages.forEach((p, i) => index.set(p.ref, i));
  const items: BookmarkItem[] = [];
  const named = namedDests(doc);
  const target = (item: PDFDict): Pick<BookmarkItem, "page" | "view" | "uri"> => {
    let d: PDFObject | undefined = item.lookup(N("Dest"));
    if (!d) {
      const a = item.lookupMaybe(N("A"), PDFDict);
      if (a?.lookup(N("S")) === N("GoTo")) d = a.lookup(N("D"));
      else if (a?.lookup(N("S")) === N("URI")) { const uri = text(a.lookup(N("URI"))); return { page: null, ...(isSafeLink(uri) ? { uri } : {}) }; }
    }
    if (d instanceof PDFName) d = named(d.decodeText());
    else if (d instanceof PDFString || d instanceof PDFHexString) d = named(d.decodeText());
    const first = d instanceof PDFArray ? d.get(0) : undefined;
    if (first instanceof PDFRef) {
      const i = index.get(first);
      const view = viewOf(d as PDFArray);
      if (i !== undefined) return { page: i + 1, ...(view ? { view } : {}) };
    }
    return { page: null };
  };
  const num = (it: PDFDict) => { const n = it.lookup(N("Count")); return n instanceof PDFNumber ? n.asNumber() : undefined; };
  const seen = new Set<PDFDict>();
  const walk = (first: PDFDict | undefined, level: number) => {
    for (let it = first; it && !seen.has(it) && items.length < MAX_ITEMS; it = it.lookupMaybe(N("Next"), PDFDict)) {
      seen.add(it);
      items.push({ title: text(it.lookup(N("Title"))), ...target(it), level: Math.min(level, MAX_LEVEL), ...((num(it) ?? 0) < 0 ? { closed: true } : {}) });
      walk(it.lookupMaybe(N("First"), PDFDict), level + 1);
    }
  };
  walk(doc.catalog.lookupMaybe(N("Outlines"), PDFDict)?.lookupMaybe(N("First"), PDFDict), 0);
  return { items, pageCount: pages.length };
}

/** A web address is 7-bit in a PDF: anything else goes in percent-encoded. */
const asciiHex = (u: string) => PDFHexString.of([...new TextEncoder().encode([...u].map((c) => (c > "\x7e" ? encodeURIComponent(c) : c)).join(""))].map((b) => b.toString(16).padStart(2, "0")).join(""));
/** Plain ASCII without ( ) \ stays readable in the file; anything else is written as hex, because a stray bracket or backslash ("1) Setup") would end or change a plain string. */
const pdfTitle = (s: string) => (/^[\x20-\x7e]*$/.test(s) && !/[()\\]/.test(s) ? PDFString.of(s) : PDFHexString.fromText(s));

/** Replaces the outline with `items`. A level can be at most one deeper than the item before it. No items removes the outline. */
export function writeOutlineItems(doc: PDFDocument, items: BookmarkItem[]) {
  const cat = doc.catalog;
  const pages = doc.getPages();
  cat.delete(N("Outlines"));
  if (!items.length) {
    if (cat.lookup(N("PageMode")) === N("UseOutlines")) cat.delete(N("PageMode"));
    return;
  }
  const ctx = doc.context;
  const fixed: BookmarkItem[] = [];
  for (const it of items) fixed.push({ ...it, level: fixed.length ? Math.max(0, Math.min(it.level, 1 + fixed.at(-1)!.level)) : 0 });
  items = fixed;
  const dicts = items.map(() => ctx.obj({}) as PDFDict);
  const refs = dicts.map((d) => ctx.register(d));
  const rootDict = ctx.obj({ Type: "Outlines" }) as PDFDict;
  const root = ctx.register(rootDict);
  const kids: number[][] = items.map(() => []);
  const top: number[] = [];
  const stack: number[] = [];
  items.forEach((it, i) => {
    stack.length = it.level;
    const parent = stack.at(-1);
    (parent === undefined ? top : kids[parent]).push(i);
    stack.push(i);
  });
  /** How many bookmarks show below this one when it is open. */
  const total = (i: number): number => kids[i].reduce((s, k) => s + 1 + (items[k].closed ? 0 : total(k)), 0);
  const link = (list: number[], parent: PDFRef) =>
    list.forEach((i, k) => {
      const it = items[i];
      const d = dicts[i];
      d.set(N("Title"), pdfTitle(it.title));
      d.set(N("Parent"), parent);
      if (k > 0) d.set(N("Prev"), refs[list[k - 1]]);
      if (k < list.length - 1) d.set(N("Next"), refs[list[k + 1]]);
      if (kids[i].length) {
        d.set(N("First"), refs[kids[i][0]]);
        d.set(N("Last"), refs[kids[i].at(-1)!]);
        d.set(N("Count"), PDFNumber.of(it.closed ? -total(i) : total(i)));
        link(kids[i], refs[i]);
      }
      if (it.page !== null) {
        if (!Number.isInteger(it.page) || it.page < 1 || it.page > pages.length) throw new PdfError("unsupported", `The bookmark "${it.title}" points to page ${it.page}, but the file has ${pages.length} page${pages.length === 1 ? "" : "s"}. Change the page number and try again.`);
        d.set(N("Dest"), ctx.obj([pages[it.page - 1].ref, ...(it.view ? [N(String(it.view[0])), ...it.view.slice(1)] : [N("XYZ"), null, null, null])]));
      } else if (it.uri) d.set(N("A"), ctx.obj({ Type: "Action", S: "URI", URI: asciiHex(it.uri) }));
    });
  link(top, root);
  rootDict.set(N("First"), refs[top[0]]);
  rootDict.set(N("Last"), refs[top.at(-1)!]);
  rootDict.set(N("Count"), PDFNumber.of(top.reduce((s, i) => s + 1 + (items[i].closed ? 0 : total(i)), 0)));
  cat.set(N("Outlines"), root);
  cat.set(N("PageMode"), N("UseOutlines"));
}

export async function readOutline(file: InFile, o: Pick<OpOptions, "signal">, e: Engines): Promise<OutlineInfo> {
  const p = await prepare(file, o, e);
  return readOutlineItems(await PDFDocument.load(p.bytes, { updateMetadata: false }));
}

export async function setOutline(file: InFile, opts: { items: BookmarkItem[] }, o: OpOptions, e: Engines): Promise<OpResult> {
  const p = await prepare(file, o, e);
  const doc = await PDFDocument.load(p.bytes, { updateMetadata: false });
  const items = opts.items.map((it) => ({ ...it, title: it.title.trim().slice(0, 500) || "Untitled", level: Math.max(0, Math.floor(it.level) || 0) }));
  writeOutlineItems(doc, items);
  if (o.producerCredit) applyCredit(doc);
  return { bytes: await doc.save({ useObjectStreams: false }), name: file.name, warnings: p.warnings };
}
