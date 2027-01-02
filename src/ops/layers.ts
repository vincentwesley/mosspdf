// Layers (optional content) across a page assembly. Which layers are switched off is written in the file's catalog, and a new file made from
// pages starts with an empty one: everything hidden would show. So each layer is marked in its source, the marks travel with the pages,
// and the new catalog is written from them.
import { PDFArray, PDFDict, PDFDocument, PDFHexString, PDFName, PDFRef, PDFString, type PDFObject } from "@cantoo/pdf-lib";

const N = PDFName.of;
const MARK = N("MossLayer");
/** The layer list as a reader shows it: a mark, a group of its own, or the words above a group. */
type Node = string | { words: string } | Node[];
export interface LayerState {
  off: string[];
  locked: string[];
  order: Node[];
  radio: string[][];
  /** Shown or hidden by what the reader does (view, print, export). */
  as: { event: string; category: string[]; layers: string[] }[];
}

const arr = (d: PDFDict | undefined, k: string) => d?.lookupMaybe(N(k), PDFArray)?.asArray() ?? [];

/** Marks every layer of `doc` with `id` and its number, and says how they are set. undefined: the file has none. */
export function markLayers(doc: PDFDocument, id: string): LayerState | undefined {
  const props = doc.catalog.lookupMaybe(N("OCProperties"), PDFDict);
  const d = props?.lookupMaybe(N("D"), PDFDict);
  const marks = new Map<PDFRef, string>();
  for (const r of arr(props, "OCGs")) {
    const g = r instanceof PDFRef && !marks.has(r) ? doc.context.lookup(r) : undefined;
    if (!(g instanceof PDFDict)) continue;
    marks.set(r as PDFRef, `${id}.${marks.size}`);
    g.set(MARK, PDFString.of(marks.get(r as PDFRef)!));
  }
  if (!marks.size) return undefined;
  const of = (list: PDFObject[]) => list.flatMap((r) => (r instanceof PDFRef && marks.has(r) ? [marks.get(r)!] : []));
  const nodes = (list: PDFObject[], depth = 0): Node[] => list.flatMap((r): Node[] => {
    const m = r instanceof PDFRef ? marks.get(r) : undefined;
    if (m) return [m];
    const v = doc.context.lookup(r);
    if (v instanceof PDFString || v instanceof PDFHexString) return [{ words: v.decodeText() }];
    return v instanceof PDFArray && depth < 16 ? [nodes(v.asArray(), depth + 1)] : [];
  });
  const on = new Set(of(arr(d, "ON")));
  const allOff = d?.lookupMaybe(N("BaseState"), PDFName)?.decodeText() === "OFF";
  return {
    off: [...new Set([...(allOff ? [...marks.values()].filter((m) => !on.has(m)) : []), ...of(arr(d, "OFF"))])],
    locked: of(arr(d, "Locked")),
    order: nodes(arr(d, "Order")),
    radio: arr(d, "RBGroups").flatMap((g) => { const v = doc.context.lookup(g); return v instanceof PDFArray ? [of(v.asArray())] : []; }),
    as: arr(d, "AS").flatMap((x) => {
      const u = doc.context.lookup(x);
      const event = u instanceof PDFDict ? u.lookupMaybe(N("Event"), PDFName)?.decodeText() : undefined;
      if (!(u instanceof PDFDict) || !event) return [];
      return [{ event, category: arr(u, "Category").flatMap((c) => (c instanceof PDFName ? [c.decodeText()] : [])), layers: of(arr(u, "OCGs")) }];
    }),
  };
}

/** Takes the marks out of a finished file and writes its layer settings from them. Layers that no page uses are left out. */
export function writeLayers(doc: PDFDocument, states: LayerState[]) {
  const refs = new Map<string, PDFRef[]>();
  for (const [ref, o] of doc.context.enumerateIndirectObjects()) {
    const m = o instanceof PDFDict ? o.get(MARK) : undefined;
    if (!(m instanceof PDFString)) continue;
    (o as PDFDict).delete(MARK);
    refs.set(m.decodeText(), [...(refs.get(m.decodeText()) ?? []), ref]);
  }
  if (!refs.size) return;
  const ctx = doc.context;
  const of = (marks: string[]) => marks.flatMap((m) => refs.get(m) ?? []);
  const list = (items: PDFObject[]) => { const a = PDFArray.withContext(ctx); for (const i of items) a.push(i); return a; };
  const tree = (nodes: Node[]): PDFArray => {
    const out: PDFObject[] = [];
    for (const n of nodes) {
      if (typeof n === "string") out.push(...of([n]));
      else if (!Array.isArray(n)) out.push(PDFHexString.fromText(n.words));
      else { const a = tree(n); if (a.asArray().some((x) => !(x instanceof PDFHexString))) out.push(a); }
    }
    return list(out);
  };
  const d = ctx.obj({}) as PDFDict;
  d.set(N("Order"), tree(states.flatMap((s) => s.order)));
  for (const [k, marks] of [["OFF", states.flatMap((s) => s.off)], ["Locked", states.flatMap((s) => s.locked)]] as const) { const r = of(marks); if (r.length) d.set(N(k), list(r)); }
  const radio = states.flatMap((s) => s.radio).map(of).filter((g) => g.length);
  if (radio.length) d.set(N("RBGroups"), list(radio.map(list)));
  const as = states.flatMap((s) => s.as).map((a) => ({ ...a, refs: of(a.layers) })).filter((a) => a.refs.length);
  if (as.length) d.set(N("AS"), list(as.map((a) => { const u = ctx.obj({ Event: a.event, Category: a.category }) as PDFDict; u.set(N("OCGs"), list(a.refs)); return u; })));
  const props = ctx.obj({}) as PDFDict;
  props.set(N("OCGs"), list([...refs.values()].flat()));
  props.set(N("D"), d);
  doc.catalog.set(N("OCProperties"), props);
}
