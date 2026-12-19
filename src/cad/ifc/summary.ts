// The summary pages that follow the floor plans: the project, its storeys, what the model holds and the rooms with their areas.
// Pure: lines of text in, text-only drawings out (in millimetres on the sheet), so the PDF writer prints them like any drawing.
import type { Drawing, Prim } from "../dxf/types";
import { areaLabel, friendlyClass, levelLabel } from "./plan";

export interface SummaryRoom { storey: string; name: string; area?: number; measured: boolean }
export interface SummaryData {
  file: string;
  project: string;
  schema: string;
  unitName: string;
  storeys: { name: string; elev: number }[];
  /** Elements with geometry, by IFC class name. */
  counts: Record<string, number>;
  rooms: SummaryRoom[];
}

/** One printed line: a heading, a label with an optional value on the right, or a blank line. */
export interface Line { kind: "title" | "head" | "row" | "note" | "gap"; a?: string; b?: string }


export function summaryLines(s: SummaryData): Line[] {
  const out: Line[] = [{ kind: "title", a: s.project || s.file }];
  out.push({ kind: "row", a: "File", b: s.file }, { kind: "row", a: "IFC version", b: s.schema }, { kind: "row", a: "Units", b: s.unitName }, { kind: "gap" });

  out.push({ kind: "head", a: "Storeys" });
  if (!s.storeys.length) out.push({ kind: "note", a: "The file names no storeys." });
  for (const st of s.storeys) out.push({ kind: "row", a: st.name, b: levelLabel(st.elev) });
  out.push({ kind: "gap" });

  // Classes that share a plain name (IfcWall and IfcWallStandardCase are both "Walls") are added up.
  const byName = new Map<string, number>();
  for (const [t, n] of Object.entries(s.counts)) byName.set(friendlyClass(t), (byName.get(friendlyClass(t)) ?? 0) + n);
  out.push({ kind: "head", a: "What the model holds" });
  if (!byName.size) out.push({ kind: "note", a: "No building elements with a shape." });
  for (const [name, n] of [...byName].sort((x, y) => y[1] - x[1] || x[0].localeCompare(y[0]))) out.push({ kind: "row", a: name, b: String(n) });
  out.push({ kind: "gap" });

  out.push({ kind: "head", a: "Rooms" });
  if (!s.rooms.length) out.push({ kind: "note", a: "The file has no rooms (IfcSpace)." });
  let total = 0, measured = false, storey: string | undefined;
  for (const r of s.rooms) {
    if (r.storey !== storey && s.storeys.length > 1) out.push({ kind: "row", a: (storey = r.storey) });
    if (r.area !== undefined) total += r.area;
    measured ||= r.measured && r.area !== undefined;
    out.push({ kind: "row", a: `${s.storeys.length > 1 ? "   " : ""}${r.name || "Unnamed room"}`, b: r.area === undefined ? "no area" : `${areaLabel(r.area)}${r.measured ? " *" : ""}` });
  }
  if (s.rooms.length) out.push({ kind: "row", a: "Total", b: areaLabel(total) });
  if (measured) out.push({ kind: "gap" }, { kind: "note", a: "* Measured from the room's shape in the model: the file gives no area for it." });
  return out;
}

// Cap heights and line spacing in mm on the sheet.
const STYLE: Record<Line["kind"], { cap: number; lh: number }> = { title: { cap: 5, lh: 11 }, head: { cap: 3.4, lh: 8 }, row: { cap: 2.4, lh: 5 }, note: { cap: 2.2, lh: 5 }, gap: { cap: 0, lh: 3 } };
const MAX_CHARS = 70;
const clip = (s: string) => (s.length > MAX_CHARS ? `${s.slice(0, MAX_CHARS - 1)}…` : s);

/** The lines laid out on pages `w` × `h` mm (the print area), top to bottom; a heading never ends a page. */
export function summaryPages(lines: Line[], w: number, h: number): Drawing[] {
  const valueX = Math.min(w, 150);
  const pages: Prim[][] = [];
  let prims: Prim[] = [], y = h;
  const text = (x: number, s: string, cap: number, ha: 0 | 2): Prim => ({ k: "text", layer: "Summary", color: 0, lw: 0, x, y, h: cap, rot: 0, s: clip(s), ha, va: 3, wf: 1, wrap: 0 });
  for (const l of lines) {
    const st = STYLE[l.kind];
    const keep = l.kind === "head" ? st.lh + STYLE.row.lh : st.lh; // a heading needs room for its first row
    if (y - keep < 0 && prims.length) { pages.push(prims); prims = []; y = h; }
    if (l.kind === "gap") { if (y !== h) y -= st.lh; continue; }
    if (l.a) prims.push(text(0, l.a, st.cap, 0));
    if (l.b) prims.push(text(valueX, l.b, st.cap, 2));
    y -= st.lh;
  }
  if (prims.length) pages.push(prims);
  return pages.map((p) => ({ prims: p, layers: [{ name: "Summary", color: 0, off: false, noPlot: false, count: p.length }], unit: { mm: 1, name: "millimetres", assumed: false }, bounds: { minX: 0, minY: 0, maxX: w, maxY: h }, warnings: [], counts: {} }));
}
