// Reads an IFC building model with web-ifc into what the floor plans need: storeys, every element's placed triangle mesh, and the
// rooms with their names and areas. Then cuts a storey into a plan: the neutral 2D drawing (src/cad/dxf/types.ts) the PDF writer takes.
// web-ifc does the IFC parsing and geometry; this file only asks it questions. The API instance is passed in, so the unit tests can
// hand it web-ifc's Node build.
import { IFCBUILDINGSTOREY, IFCCONVERSIONBASEDUNIT, IFCELEMENTQUANTITY, IFCOPENINGELEMENT, IFCPROJECT, IFCQUANTITYAREA, IFCRELDEFINESBYPROPERTIES, IFCSITE, IFCSPACE, type FlatMesh, type IfcAPI } from "web-ifc";
import type { Drawing, Prim } from "../dxf/types";
import { areaLabel, chain, featureEdges, footprint, layerOf, layersFrom, SOLID_LAYERS, unitFactors, type UnitInfo } from "./plan";

export interface Elem { id: number; type: string; layer: string; /** x, y, z per vertex, model frame, minus the model origin (see IfcModel.ox). */ pos: Float32Array; idx: Uint32Array; minY: number; maxY: number }
export interface Storey { id: number; name: string; /** Metres, in the model frame. */ elev: number }
export interface Room { id: number; name: string; long: string; /** Square metres: from the file's own quantities, else measured. */ area?: number; measured: boolean; x: number; y: number; minY: number; maxY: number }
export interface IfcModel {
  api: IfcAPI;
  modelID: number;
  schema: string;
  project: string;
  storeys: Storey[];
  elems: Elem[];
  rooms: Room[];
  /** Elements with geometry, by IFC class name (IfcWall), for the summary. */
  counts: Record<string, number>;
  units: ReturnType<typeof unitFactors>;
  /** Model origin taken off every coordinate, so large site coordinates keep their precision in 32-bit floats. */
  ox: number; oz: number;
  warnings: string[];
}

export class IfcReadError extends Error {
  constructor(public code: "not-ifc" | "empty" | "too-big" | "damaged" | "zip", message: string) { super(message); this.name = "IfcReadError"; }
}
/** Biggest file read (the plan's limit: memory in a phone's browser tab). */
export const MAX_BYTES = 200 * 1024 * 1024;

const txt = (v: unknown): string => {
  const x = (v as { value?: unknown } | null)?.value;
  return typeof x === "string" ? x.trim() : "";
};
const num = (v: unknown): number | undefined => {
  const o = v as { value?: unknown; _representationValue?: unknown; _internalValue?: unknown } | null;
  const x = o?.value ?? o?._representationValue ?? o?._internalValue;
  const n = typeof x === "number" ? x : typeof x === "string" ? Number(x) : NaN;
  return Number.isFinite(n) ? n : undefined;
};
const ids = (api: IfcAPI, modelID: number, type: number): number[] => {
  const v = api.GetLineIDsWithType(modelID, type);
  const out: number[] = [];
  for (let i = 0; i < v.size(); i++) out.push(v.get(i));
  return out;
};
const ref = (v: unknown) => (v as { value?: unknown } | null)?.value as number | undefined;

/** First check of the bytes, before web-ifc sees them: a plain sentence for files that are not text IFC. */
export function checkIfcBytes(bytes: Uint8Array): void {
  if (!bytes.length) throw new IfcReadError("empty", "This file is empty.");
  if (bytes.length > MAX_BYTES) throw new IfcReadError("too-big", `This model is ${Math.round(bytes.length / 1048576)} MB. IFC to PDF reads models up to ${MAX_BYTES / 1048576} MB, so it fits in a browser tab's memory.`);
  if (bytes[0] === 0x50 && bytes[1] === 0x4b) throw new IfcReadError("zip", "This is a zipped IFC (.ifczip). Unzip it first, then add the .ifc file inside.");
  const head = new TextDecoder("latin1").decode(bytes.subarray(0, 2048)).replace(/^\uFEFF/, "").trimStart();
  if (head.startsWith("<")) throw new IfcReadError("not-ifc", "This is IFC in XML form (ifcXML). IFC to PDF reads the usual text form: export the model again as .ifc.");
  if (!head.startsWith("ISO-10303-21")) throw new IfcReadError("not-ifc", "This doesn't look like an IFC model: it doesn't start like one. Export it again as an .ifc file.");
}

/** Units, from the project's unit assignment. */
function readUnits(api: IfcAPI, modelID: number, projectId: number | undefined): UnitInfo[] {
  if (projectId === undefined) return [];
  const ua = ref(api.GetLine(modelID, projectId).UnitsInContext);
  if (ua === undefined) return [];
  const out: UnitInfo[] = [];
  const si = (u: Record<string, unknown>): UnitInfo => ({ type: txt(u.UnitType), name: txt(u.Name), prefix: txt(u.Prefix) || undefined });
  for (const r of (api.GetLine(modelID, ua).Units ?? []) as unknown[]) {
    const id = ref(r);
    if (id === undefined) continue;
    const u = api.GetLine(modelID, id);
    if (api.GetLineType(modelID, id) === IFCCONVERSIONBASEDUNIT) {
      const m = api.GetLine(modelID, ref(u.ConversionFactor)!);
      const value = num(m?.ValueComponent);
      const comp = ref(m?.UnitComponent);
      const base = comp !== undefined ? unitFactors([{ ...si(api.GetLine(modelID, comp)), type: txt(u.UnitType) }]) : undefined;
      if (value !== undefined) out.push({ type: txt(u.UnitType), name: txt(u.Name), factor: value * (txt(u.UnitType) === "AREAUNIT" ? base?.area ?? 1 : base?.length ?? 1) });
    } else out.push(si(u));
  }
  return out;
}

/** Room areas from the file's own quantities (NetFloorArea, else GrossFloorArea), in the file's area unit. */
function roomAreas(api: IfcAPI, modelID: number): Map<number, number> {
  const out = new Map<number, number>();
  const rank = new Map<number, number>();
  for (const rid of ids(api, modelID, IFCRELDEFINESBYPROPERTIES)) {
    const rel = api.GetLine(modelID, rid);
    const def = ref(rel.RelatingPropertyDefinition);
    if (def === undefined || api.GetLineType(modelID, def) !== IFCELEMENTQUANTITY) continue;
    let best: number | undefined, r = 0;
    for (const q of (api.GetLine(modelID, def).Quantities ?? []) as unknown[]) {
      const qid = ref(q);
      if (qid === undefined || api.GetLineType(modelID, qid) !== IFCQUANTITYAREA) continue;
      const line = api.GetLine(modelID, qid);
      const name = txt(line.Name), v = num(line.AreaValue);
      const score = name === "NetFloorArea" ? 2 : name === "GrossFloorArea" ? 1 : 0;
      if (v !== undefined && score > r) { best = v; r = score; }
    }
    if (best === undefined) continue;
    for (const o of (rel.RelatedObjects ?? []) as unknown[]) {
      const id = ref(o);
      if (id !== undefined && r > (rank.get(id) ?? 0)) { out.set(id, best); rank.set(id, r); }
    }
  }
  return out;
}

/** Opens the model and gathers everything the plans need. The model stays open in web-ifc until `closeIfc`. */
export function openIfc(api: IfcAPI, bytes: Uint8Array, progress?: (done: number, total: number) => void): IfcModel {
  checkIfcBytes(bytes);
  let modelID: number;
  try {
    modelID = api.OpenModel(bytes, { COORDINATE_TO_ORIGIN: false });
  } catch {
    throw new IfcReadError("damaged", "MossPDF could not read this model. It may be damaged, or cut short.");
  }
  if (modelID < 0) throw new IfcReadError("damaged", "MossPDF could not read this model. It may be damaged, or cut short.");
  const warnings: string[] = [];
  const schema = api.GetModelSchema(modelID) ?? "";
  const projectId = ids(api, modelID, IFCPROJECT)[0];
  const project = projectId !== undefined ? txt(api.GetLine(modelID, projectId).LongName) || txt(api.GetLine(modelID, projectId).Name) : "";
  const units = unitFactors(readUnits(api, modelID, projectId));
  if (units.assumed) warnings.push("The model doesn't say what length unit it uses. MossPDF read it as metres.");

  const elems: Elem[] = [];
  const rooms: Room[] = [];
  const counts: Record<string, number> = {};
  const skip = new Set([IFCOPENINGELEMENT, IFCSITE]);
  let ox: number | undefined, oz = 0;
  const roomMeshes = new Map<number, { pos: Float32Array; idx: Uint32Array; minY: number; maxY: number }>();
  let pieces = 0, lineOnly = 0;
  // One element's pieces, placed and joined into one mesh.
  const collect = (mesh: FlatMesh) => {
    const pos: number[] = [], idx: number[] = [];
    let minY = Infinity, maxY = -Infinity;
    const g = mesh.geometries;
    for (let p = 0; p < g.size(); p++) {
      const pg = g.get(p);
      if (pg.geomType !== undefined && pg.geomType !== 0) { lineOnly++; continue; } // lines and points (grids, annotations)
      const m = pg.flatTransformation;
      if (ox === undefined) { ox = Math.round(m[12]); oz = Math.round(m[14]); }
      const geo = api.GetGeometry(modelID, pg.geometryExpressID);
      const v = api.GetVertexArray(geo.GetVertexData(), geo.GetVertexDataSize());
      const ix = api.GetIndexArray(geo.GetIndexData(), geo.GetIndexDataSize());
      const base = pos.length / 3;
      for (let k = 0; k + 5 < v.length; k += 6) {
        const x = v[k], y = v[k + 1], z = v[k + 2];
        const wy = m[1] * x + m[5] * y + m[9] * z + m[13];
        pos.push(m[0] * x + m[4] * y + m[8] * z + m[12] - ox, wy, m[2] * x + m[6] * y + m[10] * z + m[14] - oz);
        if (wy < minY) minY = wy;
        if (wy > maxY) maxY = wy;
      }
      for (let k = 0; k < ix.length; k++) idx.push(ix[k] + base);
      geo.delete();
      pieces++;
    }
    return idx.length ? { pos: new Float32Array(pos), idx: new Uint32Array(idx), minY, maxY } : null;
  };
  api.StreamAllMeshes(modelID, (mesh, i, total) => {
    progress?.(i, total);
    const typeCode = api.GetLineType(modelID, mesh.expressID);
    if (skip.has(typeCode)) return;
    const got = collect(mesh);
    if (!got) return;
    const type = api.GetNameFromTypeCode(typeCode) ?? "IfcProduct";
    counts[type] = (counts[type] ?? 0) + 1;
    elems.push({ id: mesh.expressID, type, layer: layerOf(type), ...got });
  });
  // Spaces are left out of the stream above (web-ifc treats them as not drawn), so they are asked for by id.
  const spaceIds = ids(api, modelID, IFCSPACE);
  if (spaceIds.length) api.StreamMeshes(modelID, spaceIds, (mesh) => { const got = collect(mesh); if (got) roomMeshes.set(mesh.expressID, got); });
  if (!elems.length) throw new IfcReadError("empty", pieces || lineOnly ? "This model has no solid building elements to draw: only lines or spaces." : "This model has no building elements with a shape MossPDF can draw.");

  const areas = roomAreas(api, modelID);
  for (const [id, m] of roomMeshes) {
    const line = api.GetLine(modelID, id);
    const fp = footprint(m.pos, m.idx);
    if (!fp) continue;
    const a = areas.get(id);
    rooms.push({ id, name: txt(line.Name), long: txt(line.LongName), area: a !== undefined ? a * units.area : fp.area, measured: a === undefined, x: fp.x, y: fp.y, minY: m.minY, maxY: m.maxY });
  }

  const storeys: Storey[] = ids(api, modelID, IFCBUILDINGSTOREY).map((id) => {
    const line = api.GetLine(modelID, id);
    const pl = ref(line.ObjectPlacement);
    let elev: number | undefined;
    if (pl !== undefined) {
      try { elev = api.GetWorldTransformMatrix(modelID, pl)[14] * units.length; } catch { /* no usable placement: use Elevation */ }
    }
    elev ??= (num(line.Elevation) ?? 0) * units.length;
    return { id, name: txt(line.LongName) || txt(line.Name) || "Storey", elev };
  }).sort((a, b) => a.elev - b.elev);
  if (!storeys.length) {
    warnings.push("The model has no storeys, so MossPDF drew one plan, cut just above its lowest floor.");
    storeys.push({ id: 0, name: "Whole model", elev: Math.min(...elems.map((e) => e.minY)) });
  }
  return { api, modelID, schema, project, storeys, elems, rooms, counts, units, ox: ox ?? 0, oz, warnings };
}

export function closeIfc(m: IfcModel): void {
  try { m.api.CloseModel(m.modelID); } catch { /* already closed */ }
}

/** The same weld and gap closing GetSection uses (model frame, metres). */
const SECTION = { weld: 1e-5, closeGap: 1e-3 };
const CUT_LW = 0.5, THIN_LW = 0.25, BELOW_LW = 0.18, BELOW_COLOR = 0x737373;
/** Elements whose top is this far under the floor still count as on it (a slab's top is the floor). */
const FLOOR_TOL = 0.05;
/** A room's floor may sit this far under its storey's floor (a sunken room, a slab's thickness) and still be on that storey. */
const ROOM_TOL = 0.5;

/** The plan of one storey, cut `cut` metres above its floor: cut elements outlined (walls and other solid parts filled), what lies
 * below the cut in thin grey, and room names with areas. Room labels get their real size at print time (`sizeLabels`). */
export function storeyPlan(m: IfcModel, s: Storey, cut: number): Drawing {
  const y = s.elev + cut, floor = s.elev - FLOOR_TOL;
  const prims: Prim[] = [];
  const paths = (rings: number[][], open: number[][], layer: string, color: number, lw: number) => {
    for (const pts of rings) prims.push({ k: "path", layer, color, lw, pts, closed: true });
    for (const pts of open) prims.push({ k: "path", layer, color, lw, pts, closed: false });
  };
  const cutIds = new Set<number>();
  // Cut only the elements whose height range spans the plane, using the meshes already read (placed, and shifted by ox/oz).
  // web-ifc's GetSection would re-mesh the whole model for every storey: about 7 s a storey on a 60 MB model.
  for (const e of m.elems) {
    if (e.minY >= y - 1e-6 || e.maxY <= y + 1e-6) continue; // only touching the plane (a step's top or bottom face on it) is not a cut, as with GetSection
    const L = m.api.SectionMesh(e.pos, e.idx, { point: [0, y, 0], normal: [0, 1, 0] }, SECTION).lines;
    if (!L.length) continue;
    cutIds.add(e.id);
    const segs: number[] = [];
    for (let i = 0; i + 5 < L.length; i += 6) segs.push(L[i], -L[i + 2], L[i + 3], -L[i + 5]);
    const { rings, open } = chain(segs);
    const solid = SOLID_LAYERS.has(e.layer);
    if (solid && rings.length) prims.push({ k: "fill", layer: e.layer, color: 0, lw: 0, rings, pattern: "cut" });
    paths(rings, open, e.layer, 0, solid ? CUT_LW : THIN_LW);
  }
  for (const e of m.elems) {
    if (cutIds.has(e.id) || e.maxY > y + 1e-6 || e.maxY < floor) continue;
    const { open, rings } = chain(featureEdges(e.pos, e.idx));
    paths(rings, open, e.layer, BELOW_COLOR, BELOW_LW);
  }
  for (const r of m.rooms) {
    if (r.minY > y || r.minY < floor - ROOM_TOL) continue; // a room's floor must lie between just under this storey's floor and the cut
    const lines = [r.long || r.name, r.long && r.name && r.name !== r.long ? r.name : "", r.area !== undefined ? `${areaLabel(r.area)}${r.measured ? " (measured)" : ""}` : ""].filter(Boolean);
    if (!lines.length) continue;
    prims.push({ k: "text", layer: "Room names", color: 0, lw: 0, x: r.x, y: r.y, h: 1, rot: 0, s: lines.join("\n"), ha: 1, va: 2, wf: 1, wrap: 0 });
  }
  const counts = new Map<string, number>();
  for (const p of prims) counts.set(p.layer, (counts.get(p.layer) ?? 0) + 1);
  return { prims, layers: layersFrom(counts), unit: { mm: 1000, name: "metres", assumed: false }, bounds: null, warnings: [], counts: {} };
}

/** Sets every room label to `capMm` millimetres tall on paper at scale 1:n (labels are made before the scale is known). */
export function sizeLabels(d: Drawing, n: number, capMm = 2.5): void {
  for (const p of d.prims) if (p.k === "text") p.h = (capMm * n) / d.unit.mm;
}

/** The storey a room belongs to: the highest one whose floor is at most just above the room's floor (the rule `storeyPlan` uses). */
export function storeyOfRoom(m: IfcModel, r: Room): Storey | undefined {
  let best: Storey | undefined;
  for (const s of m.storeys) if (r.minY >= s.elev - FLOOR_TOL - ROOM_TOL) best = s;
  return best;
}
