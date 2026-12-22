// CAD worker: reads DXF drawings and writes them as PDFs (src/cad). Created before the seal, only when the page boots on
// #/dxf-to-pdf, so the PDF tools never load it. The last drawing read stays here, so changing an option does not read the file again.
import { readDxf } from "../cad/dxf/parse";
import { DxfError, type Drawing } from "../cad/dxf/types";
import { drawingToPdf, layout, type PdfOptions } from "../cad/pdf/write";
import { serve, Transfer } from "../core/rpc";
import { PdfError, type PdfErrorCode } from "../ops/types";

/** What the page needs to show a drawing and its options; the shapes themselves stay in the worker. */
export interface DrawingInfo {
  layers: Drawing["layers"];
  unit: Drawing["unit"];
  version?: string;
  warnings: string[];
  shapes: number;
}
export type LayoutInfo = { ok: true; pageW: number; pageH: number; n: number; fitted: boolean; landscape: boolean; sheet: string } | { ok: false; message: string };

const CODE: Record<DxfError["code"], PdfErrorCode> = { "not-dxf": "unsupported", binary: "unsupported", empty: "empty", "too-big": "too-large", damaged: "corrupt" };
let drawing: Drawing | undefined;
const need = () => { if (!drawing) throw new PdfError("empty", "Add a DXF drawing first."); return drawing; };

serve({
  init: () => true,
  read: ({ bytes }: { bytes: Uint8Array }): DrawingInfo => {
    drawing = undefined;
    try {
      drawing = readDxf(bytes);
    } catch (e) {
      if (e instanceof DxfError) throw new PdfError(CODE[e.code], e.message);
      throw new PdfError("corrupt", "MossPDF could not read this drawing. It may be damaged, or use a part of DXF MossPDF doesn't know.");
    }
    return { layers: drawing.layers, unit: drawing.unit, version: drawing.version, warnings: drawing.warnings, shapes: drawing.prims.length };
  },
  layout: (o: PdfOptions): LayoutInfo => {
    const L = layout(need(), o);
    return L.ok ? { ok: true, pageW: L.pageW, pageH: L.pageH, n: L.n, fitted: L.fitted, landscape: L.landscape, sheet: L.sheet.label } : L;
  },
  pdf: async (o: PdfOptions, ctx) => {
    const d = need();
    const L = layout(d, o);
    if (!L.ok) throw new PdfError("unsupported", L.message);
    const r = await drawingToPdf(d, o, { signal: ctx.signal, progress: ctx.progress });
    return new Transfer({ bytes: r.bytes, warnings: r.warnings }, [r.bytes.buffer]);
  },
});
