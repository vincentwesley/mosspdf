// IFC worker: reads IFC building models with web-ifc and writes floor plans and a summary as one PDF (src/cad/ifc). Created before
// the seal, only when the page boots on #/ifc-to-pdf, so neither the PDF tools nor DXF to PDF ever load web-ifc. The model stays open
// here, so changing an option does not read the file again.
//
// This worker's CSP has connect-src 'none', so web-ifc can't fetch its own wasm. The page fetches it before the seal and posts the
// bytes; `fetch` below hands them to web-ifc's loader and refuses everything else.
import { IfcAPI, LogLevel } from "web-ifc";
import type { Drawing, Layer } from "../cad/dxf/types";
import { ifcPages, type IfcOptions } from "../cad/ifc/pages";
import { layersFrom } from "../cad/ifc/plan";
import { closeIfc, IfcReadError, openIfc, storeyPlan, type IfcModel } from "../cad/ifc/read";
import { drawingsToPdf } from "../cad/pdf/write";
import { serve, Transfer } from "../core/rpc";
import { PdfError, type PdfErrorCode } from "../ops/types";

/** What the page needs to show a model and its options; the geometry stays in the worker. */
export interface ModelInfo {
  schema: string;
  project: string;
  unitName: string;
  storeys: { name: string; elev: number }[];
  /** Plan layers with something on them, and how many elements (or room labels) each holds. */
  layers: Layer[];
  elements: number;
  rooms: number;
  warnings: string[];
}
export type { IfcOptions };
export type IfcLayoutInfo = { ok: true; pages: number; pageW: number; pageH: number; n: number; fitted: boolean; landscape: boolean; sheet: string } | { ok: false; message: string };

let wasm: Uint8Array | undefined;
const shimmed: typeof fetch = (input) => {
  const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  if (wasm && /\.wasm(?:[?#]|$)/.test(url)) return Promise.resolve(new Response(wasm as Uint8Array<ArrayBuffer>, { headers: { "Content-Type": "application/wasm" } }));
  return Promise.reject(new TypeError("This worker does not fetch."));
};
self.fetch = shimmed;

let ready: Promise<IfcAPI> | undefined;
let model: IfcModel | undefined;
const plans = new Map<string, Drawing>();
const CODE: Record<IfcReadError["code"], PdfErrorCode> = { "not-ifc": "unsupported", zip: "unsupported", empty: "empty", "too-big": "too-large", damaged: "corrupt" };

const need = () => { if (!model) throw new PdfError("empty", "Add an IFC model first."); return model; };
const planOf = (m: IfcModel, i: number, cut: number) => {
  const key = `${i}:${cut}`;
  let d = plans.get(key);
  if (!d) plans.set(key, (d = storeyPlan(m, m.storeys[i], cut)));
  return d;
};
const pagesFor = (m: IfcModel, o: IfcOptions) => ifcPages(m, o, (i, cut) => planOf(m, i, cut));

function infoOf(m: IfcModel): ModelInfo {
  const counts = new Map<string, number>();
  for (const e of m.elems) counts.set(e.layer, (counts.get(e.layer) ?? 0) + 1);
  if (m.rooms.length) counts.set("Room names", m.rooms.length);
  return {
    schema: m.schema, project: m.project, unitName: m.units.lengthName,
    storeys: m.storeys.map((s) => ({ name: s.name, elev: s.elev })),
    layers: layersFrom(counts),
    elements: m.elems.length, rooms: m.rooms.length, warnings: m.warnings,
  };
}

serve({
  // Returns once this script runs (before the page seals); web-ifc starts compiling now so the first model reads sooner.
  init: ({ wasm: bytes }: { wasm: Uint8Array }) => {
    wasm = bytes;
    ready = (async () => {
      const a = new IfcAPI();
      await a.Init(undefined, true).finally(() => { wasm = undefined; }); // one thread: the multithreaded build needs a cross-origin isolated page and its own worker
      a.SetLogLevel(LogLevel.LOG_LEVEL_OFF);
      return a;
    })();
    ready.catch(() => undefined); // reported on the first read
    return true;
  },
  read: async ({ bytes }: { bytes: Uint8Array }, ctx): Promise<ModelInfo> => {
    if (model) closeIfc(model);
    model = undefined; plans.clear();
    const a = await (ready ?? Promise.reject(new Error("not started"))).catch(() => { throw new PdfError("corrupt", "The IFC reader could not start in this browser. Reload the page to try again."); });
    try {
      model = openIfc(a, bytes, ctx.progress);
    } catch (e) {
      if (e instanceof IfcReadError) throw new PdfError(CODE[e.code], e.message);
      throw new PdfError("corrupt", "MossPDF could not read this model. It may be damaged, or use a part of IFC MossPDF doesn't know.");
    }
    return infoOf(model);
  },
  layout: (o: IfcOptions): IfcLayoutInfo => {
    const r = pagesFor(need(), o);
    if (!r.ok) return r;
    const L = r.sheet;
    return { ok: true, pages: r.pages.length, pageW: L.pageW, pageH: L.pageH, n: L.n, fitted: L.fitted, landscape: L.landscape, sheet: L.sheet.label };
  },
  pdf: async (o: IfcOptions, ctx) => {
    const m = need();
    const r = pagesFor(m, o);
    if (!r.ok) throw new PdfError("unsupported", r.message);
    const out = await drawingsToPdf(r.pages, { title: o.title || m.project || o.file, producer: o.producer }, { signal: ctx.signal, progress: ctx.progress });
    return new Transfer({ bytes: out.bytes, warnings: out.warnings }, [out.bytes.buffer]);
  },
});
