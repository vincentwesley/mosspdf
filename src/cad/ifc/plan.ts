// Pure geometry helpers for IFC floor plans: no web-ifc here, so the unit tests run them on plain arrays.
// Plan coordinates are web-ifc's model frame seen from above: x stays x, and y is minus z (web-ifc's frame is Y up).
import type { Layer } from "../dxf/types";

/** Joins 2D segments (x1, y1, x2, y2 per segment) into polylines. Closed loops come back as rings, the rest as open chains.
 * Ends nearer than `weld` are the same point. Where more than two segments meet, the walk just takes the next unused one. */
export function chain(segs: ArrayLike<number>, weld = 1e-4): { rings: number[][]; open: number[][] } {
  const key = (x: number, y: number) => `${Math.round(x / weld)},${Math.round(y / weld)}`;
  const n = Math.floor(segs.length / 4);
  const ends = new Map<string, number[]>();
  const keys: [string, string][] = [];
  const used = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const a = key(segs[4 * i], segs[4 * i + 1]), b = key(segs[4 * i + 2], segs[4 * i + 3]);
    keys.push([a, b]);
    if (a === b) { used[i] = 1; continue; } // too short to draw
    for (const k of [a, b]) { const l = ends.get(k); if (l) l.push(i); else ends.set(k, [i]); }
  }
  const next = (k: string) => ends.get(k)?.find((j) => !used[j]);
  // Walks on from key `at`, handing each new point to `push`, and returns the key it stopped on.
  const walk = (at: string, push: (x: number, y: number) => void) => {
    for (let j = next(at); j !== undefined; j = next(at)) {
      used[j] = 1;
      const [a] = keys[j];
      const far = a === at ? 2 : 0;
      push(segs[4 * j + far], segs[4 * j + far + 1]);
      at = keys[j][far ? 1 : 0];
    }
    return at;
  };
  const rings: number[][] = [], open: number[][] = [];
  for (let i = 0; i < n; i++) {
    if (used[i]) continue;
    used[i] = 1;
    const pts = [segs[4 * i], segs[4 * i + 1], segs[4 * i + 2], segs[4 * i + 3]];
    const [start, end] = keys[i];
    const stop = walk(end, (x, y) => pts.push(x, y));
    if (stop === start) { pts.length -= 2; rings.push(pts); continue; } // the last point repeats the first
    const head: number[] = [];
    walk(start, (x, y) => head.unshift(x, y));
    open.push(head.concat(pts));
  }
  return { rings, open };
}

/** The edges worth drawing of a triangle mesh seen from above, as 2D segments in plan: edges with one triangle (a mesh's border)
 * and edges where the surface folds by more than `minDeg`. Edges that point straight up shrink to a dot and are dropped, and an edge
 * seen twice (a box's top and bottom rims, say) is kept once. `positions` is x, y, z per vertex, already placed in the model frame. */
export function featureEdges(positions: ArrayLike<number>, indices: ArrayLike<number>, minDeg = 35, weld = 1e-5): number[] {
  const vk = (i: number) => `${Math.round(positions[3 * i] / weld)},${Math.round(positions[3 * i + 1] / weld)},${Math.round(positions[3 * i + 2] / weld)}`;
  const keyOf = new Map<number, string>();
  const vkey = (i: number) => { let k = keyOf.get(i); if (k === undefined) keyOf.set(i, (k = vk(i))); return k; };
  const cos = Math.cos((minDeg * Math.PI) / 180);
  // edge key -> [vertex a, vertex b, first normal x, y, z, times seen, fold seen]
  const edges = new Map<string, [number, number, number, number, number, number, boolean]>();
  for (let t = 0; t + 2 < indices.length; t += 3) {
    const a = indices[t], b = indices[t + 1], c = indices[t + 2];
    const ux = positions[3 * b] - positions[3 * a], uy = positions[3 * b + 1] - positions[3 * a + 1], uz = positions[3 * b + 2] - positions[3 * a + 2];
    const vx = positions[3 * c] - positions[3 * a], vy = positions[3 * c + 1] - positions[3 * a + 1], vz = positions[3 * c + 2] - positions[3 * a + 2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const len = Math.hypot(nx, ny, nz);
    if (!(len > 0)) continue; // degenerate
    nx /= len; ny /= len; nz /= len;
    for (const [p, q] of [[a, b], [b, c], [c, a]]) {
      const kp = vkey(p), kq = vkey(q);
      if (kp === kq) continue;
      const k = kp < kq ? `${kp}|${kq}` : `${kq}|${kp}`;
      const e = edges.get(k);
      if (!e) { edges.set(k, [p, q, nx, ny, nz, 1, false]); continue; }
      e[5]++;
      // Normals compared without sign: meshes from IFC files don't always wind their triangles the same way.
      if (Math.abs(e[2] * nx + e[3] * ny + e[4] * nz) < cos) e[6] = true;
    }
  }
  const out: number[] = [];
  const seen = new Set<string>();
  const pk = (x: number, y: number) => `${Math.round(x * 1e4)},${Math.round(y * 1e4)}`;
  for (const [p, q, , , , times, fold] of edges.values()) {
    if (times > 1 && !fold) continue;
    const x1 = positions[3 * p], y1 = -positions[3 * p + 2], x2 = positions[3 * q], y2 = -positions[3 * q + 2];
    if (Math.hypot(x2 - x1, y2 - y1) < 1e-4) continue; // vertical: a dot from above
    const k1 = pk(x1, y1), k2 = pk(x2, y2);
    const k = k1 < k2 ? `${k1}|${k2}` : `${k2}|${k1}`;
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(x1, y1, x2, y2);
  }
  return out;
}

/** Floor area of a room's solid seen from above: the triangles that face down, in square model units, with their centre in plan.
 * Null when nothing faces down. */
export function footprint(positions: ArrayLike<number>, indices: ArrayLike<number>): { area: number; x: number; y: number } | null {
  let area = 0, cx = 0, cy = 0;
  for (let t = 0; t + 2 < indices.length; t += 3) {
    const a = indices[t], b = indices[t + 1], c = indices[t + 2];
    const ax = positions[3 * a], az = positions[3 * a + 2], bx = positions[3 * b], bz = positions[3 * b + 2], cx3 = positions[3 * c], cz = positions[3 * c + 2];
    const ux = bx - ax, uy = positions[3 * b + 1] - positions[3 * a + 1], uz = bz - az;
    const vx = cx3 - ax, vy = positions[3 * c + 1] - positions[3 * a + 1], vz = cz - az;
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const len = Math.hypot(nx, ny, nz);
    if (!(len > 0) || ny / len > -0.7) continue; // not facing down
    const A = Math.abs(ux * vz - uz * vx) / 2; // projected area
    area += A;
    cx += (A * (ax + bx + cx3)) / 3;
    cy += (A * -(az + bz + cz)) / 3;
  }
  return area > 0 ? { area, x: cx / area, y: cy / area } : null;
}

/** Which layer of the plan an IFC class goes on, by its name in any case (IfcWallStandardCase). */
export function layerOf(type: string): string {
  const t = type.toUpperCase().replace(/^IFC/, "");
  if (/^(WALL|CURTAINWALL)/.test(t)) return "Walls";
  if (/^COLUMN/.test(t)) return "Columns";
  if (/^(SLAB|ROOF|COVERING)/.test(t)) return "Slabs and roofs";
  if (/^DOOR/.test(t)) return "Doors";
  if (/^WINDOW/.test(t)) return "Windows";
  if (/^(STAIR|RAMP|RAILING)/.test(t)) return "Stairs and ramps";
  if (/^(FURNITURE|FURNISHING|SYSTEMFURNITURE|SANITARYTERMINAL|ELECTRICAPPLIANCE)/.test(t)) return "Furniture and fittings";
  if (/^(BEAM|MEMBER|PLATE|FOOTING|PILE|BUILDINGELEMENTPROXY|REINFORC|TENDON)/.test(t)) return "Structure";
  if (/^(FLOW|DISTRIBUTION|PIPE|DUCT|CABLE|ENERGY|AIRTERMINAL|LIGHTFIXTURE|OUTLET|SWITCHING)/.test(t)) return "Services";
  return "Other";
}
/** Layers in the order the page lists them. */
export const LAYER_ORDER = ["Walls", "Columns", "Slabs and roofs", "Doors", "Windows", "Stairs and ramps", "Furniture and fittings", "Structure", "Services", "Other", "Room names"];
/** Cut through these and the cut is filled in, as plans show walls; doors, windows and the rest are drawn in outline. */
/** The plan layers that have something on them, in drawing order, with how many each holds. */
export const layersFrom = (counts: Map<string, number>): Layer[] =>
  LAYER_ORDER.filter((n) => counts.has(n)).map((name) => ({ name, color: 0, off: false, noPlot: false, count: counts.get(name)! }));
export const SOLID_LAYERS = new Set(["Walls", "Columns", "Slabs and roofs", "Structure", "Stairs and ramps"]);

/** A plain plural name for an IFC class ("Walls" for IfcWallStandardCase), for the summary; classes it doesn't know keep their IFC name. */
export const friendlyClass = (type: string) => {
  const t = type.toUpperCase().replace(/^IFC/, "");
  const known: Record<string, string> = { WALL: "Walls", WALLSTANDARDCASE: "Walls", CURTAINWALL: "Curtain walls", COLUMN: "Columns", SLAB: "Slabs", ROOF: "Roofs", COVERING: "Coverings", DOOR: "Doors", WINDOW: "Windows", STAIR: "Stairs", STAIRFLIGHT: "Stair flights", RAMP: "Ramps", RAMPFLIGHT: "Ramp flights", RAILING: "Railings", BEAM: "Beams", MEMBER: "Members", PLATE: "Plates", FOOTING: "Footings", PILE: "Piles", FURNITURE: "Furniture", FURNISHINGELEMENT: "Furniture", SANITARYTERMINAL: "Sanitary fittings", BUILDINGELEMENTPROXY: "Other building elements" };
  return known[t] ?? `Ifc${t.charAt(0)}${t.slice(1).toLowerCase()}`;
};

/** Area in square metres, as a label: "12.5 m²". */
export const areaLabel = (m2: number) => `${m2 >= 100 ? Math.round(m2) : m2.toFixed(1)} m\u00b2`;
/** Height above zero in metres, signed: "+3.00 m". */
export const levelLabel = (m: number) => `${m < -0.0005 ? "-" : "+"}${Math.abs(m).toFixed(2)} m`;

/** Metres per length unit, and square metres per area unit, from the plain values of an IfcUnitAssignment (see read.ts). */
export interface UnitInfo { type: string; name?: string; prefix?: string; factor?: number }
const PREFIX: Record<string, number> = { EXA: 1e18, PETA: 1e15, TERA: 1e12, GIGA: 1e9, MEGA: 1e6, KILO: 1e3, HECTO: 1e2, DECA: 10, DECI: 0.1, CENTI: 0.01, MILLI: 1e-3, MICRO: 1e-6, NANO: 1e-9 };
export function unitFactors(units: UnitInfo[]): { length: number; area: number; lengthName: string; assumed: boolean } {
  const pick = (type: string, power: number): number | undefined => {
    const u = units.find((x) => x.type === type);
    if (!u) return undefined;
    if (u.factor !== undefined) return u.factor; // a conversion-based unit (foot, inch), already in SI
    const p = u.prefix ? PREFIX[u.prefix] ?? 1 : 1;
    return p ** power;
  };
  const length = pick("LENGTHUNIT", 1);
  const area = pick("AREAUNIT", 2) ?? (length ?? 1) ** 2;
  const l = units.find((x) => x.type === "LENGTHUNIT");
  const lengthName = !l ? "metres" : l.factor !== undefined ? (l.name ?? "custom units").toLowerCase() : `${(l.prefix ?? "").toLowerCase()}metres`;
  return { length: length ?? 1, area, lengthName, assumed: length === undefined };
}
