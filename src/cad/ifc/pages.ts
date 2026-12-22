// The pages of an IFC to PDF: one floor plan per chosen storey, all at one scale and lined up, then the summary pages.
// Pure apart from the plans it is handed (`planOf`, which the worker caches), so the unit tests can run it on web-ifc's Node build.
import type { Bounds, Drawing } from "../dxf/types";
import { layout, MARGIN, TITLE_H, visibleBounds, type PdfOptions, type PdfPage, type Placement } from "../pdf/write";
import { LAYER_ORDER, levelLabel } from "./plan";
import { sizeLabels, storeyOfRoom, type IfcModel } from "./read";
import { summaryLines, summaryPages } from "./summary";

export interface IfcOptions extends PdfOptions {
  /** Metres above each storey's floor where the plan is cut. */
  cut: number;
  /** Indexes into the model's storeys: one plan page each. */
  storeys: number[];
  /** Add the summary pages after the plans. */
  summary: boolean;
  /** The file name, for the summary (the title line may be off). */
  file: string;
}
type PlanOf = (storey: number, cut: number) => Drawing;
/** A 1 mm stand-in drawing, only to learn the page size the summary gets. */
const SIZER: Drawing = { prims: [], layers: [], unit: { mm: 1, name: "millimetres", assumed: false }, bounds: { minX: 0, minY: 0, maxX: 1, maxY: 1 }, warnings: [], counts: {} };

/** Cut height in metres, kept to a sane range (0.1 to 10 m). */
const cutOf = (o: IfcOptions) => (Number.isFinite(o.cut) ? Math.min(Math.max(o.cut, 0.1), 10) : 1.2);

/** The storeys to draw, and the extent they share so every plan comes out at the same scale and lined up. */
function planPages(m: IfcModel, o: IfcOptions, cut: number, planOf: PlanOf): { picked: number[]; extent: Bounds | null } {
  const picked = o.storeys.filter((i) => i >= 0 && i < m.storeys.length);
  const layers = new Set((o.layers ?? LAYER_ORDER).filter((l) => l !== "Room names")); // labels are sized after the scale is known
  let extent: Bounds | null = null;
  for (const i of picked) {
    const b = visibleBounds(planOf(i, cut), layers);
    if (b) extent = extent ? { minX: Math.min(extent.minX, b.minX), minY: Math.min(extent.minY, b.minY), maxX: Math.max(extent.maxX, b.maxX), maxY: Math.max(extent.maxY, b.maxY) } : b;
  }
  return { picked, extent };
}

/** Lays out every page; the first plan decides the scale, and the others share its extent, so they match. `sheet` is the plans'
 * placement, or the summary's page when there are no plans. */
export function ifcPages(m: IfcModel, o: IfcOptions, planOf: PlanOf): { ok: true; pages: PdfPage[]; sheet: Placement } | { ok: false; message: string } {
  const cut = cutOf(o);
  const { picked, extent } = planPages(m, o, cut, planOf);
  if (!picked.length && !o.summary) return { ok: false, message: "Pick at least one storey, or the summary." };
  const pages: PdfPage[] = [];
  let landscape = o.orient === "landscape";
  let sheet: Placement | undefined;
  if (picked.length) {
    if (!extent) return { ok: false, message: "Every layer with something on it is turned off. Turn at least one on." };
    const L = layout(planOf(picked[0], cut), o, extent);
    if (!L.ok) return L;
    landscape = L.landscape; sheet = L;
    for (const i of picked) {
      const d = planOf(i, cut), s = m.storeys[i];
      sizeLabels(d, L.n);
      pages.push({ d, o: { ...o, title: o.title && `${o.title}  \u00b7  ${s.name} ${levelLabel(s.elev)}` }, extent });
    }
  }
  if (o.summary) {
    const probe = layout(SIZER, { ...o, orient: landscape ? "landscape" : "portrait", scale: 0, title: o.title && "x" }, SIZER.bounds);
    if (!probe.ok) return probe;
    sheet ??= probe;
    const w = probe.pageW - 2 * MARGIN, h = probe.pageH - 2 * MARGIN - (o.title ? TITLE_H : 0);
    const rooms = m.rooms.map((r) => ({ r, s: storeyOfRoom(m, r) }))
      .sort((a, b) => (a.s?.elev ?? -Infinity) - (b.s?.elev ?? -Infinity) || a.r.name.localeCompare(b.r.name, undefined, { numeric: true }))
      .map(({ r, s }) => ({ storey: s?.name ?? "No storey", name: [r.name, r.long].filter((x, i, a) => x && a.indexOf(x) === i).join(" "), area: r.area, measured: r.measured }));
    const lines = summaryLines({ file: o.file, project: m.project, schema: m.schema, unitName: m.units.lengthName, storeys: m.storeys, counts: m.counts, rooms });
    for (const d of summaryPages(lines, w, h)) pages.push({ d, o: { ...o, layers: undefined, scale: 1, orient: landscape ? "landscape" : "portrait", noScale: true, title: o.title && `${o.title}  \u00b7  Summary` }, extent: d.bounds });
  }
  return { ok: true, pages, sheet: sheet! };
}
