// 2D geometry for the DXF reader: affine transforms, the DXF object coordinate system (OCS), and curves flattened to points.

/** 2D affine map: x' = a x + c y + e, y' = b x + d y + f. */
export type Mat = [number, number, number, number, number, number];
export const IDENTITY: Mat = [1, 0, 0, 1, 0, 0];

export const mul = (m: Mat, n: Mat): Mat => [
  m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1],
  m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3],
  m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5],
];
export const translate = (x: number, y: number): Mat => [1, 0, 0, 1, x, y];
export const rotate = (r: number): Mat => [Math.cos(r), Math.sin(r), -Math.sin(r), Math.cos(r), 0, 0];
export const scale = (sx: number, sy: number): Mat => [sx, 0, 0, sy, 0, 0];
export const apply = (m: Mat, x: number, y: number): [number, number] => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];

/** Applies `m` to a flat x, y list in place. */
export function applyAll(m: Mat, pts: number[]): number[] {
  for (let i = 0; i < pts.length; i += 2) {
    const x = pts[i], y = pts[i + 1];
    pts[i] = m[0] * x + m[2] * y + m[4];
    pts[i + 1] = m[1] * x + m[3] * y + m[5];
  }
  return pts;
}

/**
 * OCS to world, projected onto the world XY plane (the drawing is printed as a plan, looking down).
 * Uses the DXF "arbitrary axis algorithm": the OCS x axis is (0,1,0)×N or (0,0,1)×N depending on how close N is to the z axis.
 * `elev` is the OCS z of the entity (code 38 or 30), which shifts it when N is tilted.
 */
export function ocsMatrix(nx: number, ny: number, nz: number, elev = 0): Mat {
  const len = Math.hypot(nx, ny, nz);
  if (!len || (Math.abs(nx) < 1e-12 && Math.abs(ny) < 1e-12 && nz > 0)) return IDENTITY; // the usual case: plain XY
  nx /= len; ny /= len; nz /= len;
  let ax: number, ay: number, az: number;
  if (Math.abs(nx) < 1 / 64 && Math.abs(ny) < 1 / 64) { ax = nz; ay = 0; az = -nx; } // (0,1,0) × N
  else { ax = -ny; ay = nx; az = 0; } // (0,0,1) × N
  const al = Math.hypot(ax, ay, az);
  ax /= al; ay /= al; az /= al;
  const bx = ny * az - nz * ay, by = nz * ax - nx * az; // N × Ax (z component not needed for the plan)
  return [ax, ay, bx, by, nx * elev, ny * elev];
}

/** Angle step (radians) that keeps a flattened circle within 1/2000 of its radius: about 100 segments a turn. */
const STEP = 2 * Math.acos(1 - 0.0005);
const segs = (sweep: number) => Math.max(2, Math.min(720, Math.ceil(Math.abs(sweep) / STEP)));

/** Points on an arc from a0 to a1 (radians, counter-clockwise; a1 < a0 wraps). */
export function arcPoints(cx: number, cy: number, r: number, a0: number, a1: number, full = false): number[] {
  let sweep = full ? Math.PI * 2 : a1 - a0;
  if (!full) { while (sweep <= 0) sweep += Math.PI * 2; while (sweep > Math.PI * 2) sweep -= Math.PI * 2; }
  const n = segs(sweep), out: number[] = [];
  for (let i = 0; i <= n; i++) {
    if (full && i === n) break; // closed path: no repeated first point
    const a = a0 + (sweep * i) / n;
    out.push(cx + r * Math.cos(a), cy + r * Math.sin(a));
  }
  return out;
}

/**
 * Points between two polyline vertices joined by a bulge (tan of a quarter of the arc's angle; positive = counter-clockwise).
 * Returns the points after the start vertex, up to and including the end vertex.
 */
export function bulgePoints(x0: number, y0: number, x1: number, y1: number, bulge: number): number[] {
  if (!bulge || !isFinite(bulge) || (x0 === x1 && y0 === y1)) return [x1, y1];
  const theta = 4 * Math.atan(bulge);
  const d = Math.hypot(x1 - x0, y1 - y0);
  const r = d / (2 * Math.sin(Math.abs(theta) / 2));
  const mx = (x0 + x1) / 2, my = (y0 + y1) / 2;
  const h = Math.sqrt(Math.max(0, r * r - (d / 2) ** 2)) * (Math.abs(theta) > Math.PI ? -1 : 1);
  const ux = -(y1 - y0) / d, uy = (x1 - x0) / d; // left normal
  const s = Math.sign(bulge);
  const cx = mx + s * ux * h, cy = my + s * uy * h;
  const a0 = Math.atan2(y0 - cy, x0 - cx);
  const n = segs(theta), out: number[] = [];
  for (let i = 1; i < n; i++) {
    const a = a0 + (theta * i) / n;
    out.push(cx + r * Math.cos(a), cy + r * Math.sin(a));
  }
  out.push(x1, y1);
  return out;
}

/** Ellipse from its centre, major-axis end (relative), minor/major ratio and start/end parameters (radians). */
export function ellipsePoints(cx: number, cy: number, mx: number, my: number, ratio: number, t0: number, t1: number): { pts: number[]; closed: boolean } {
  let sweep = t1 - t0;
  const full = Math.abs(Math.abs(sweep) - Math.PI * 2) < 1e-9 || (t0 === 0 && t1 === 0);
  if (full) sweep = Math.PI * 2;
  else { while (sweep <= 0) sweep += Math.PI * 2; }
  const n = segs(sweep), out: number[] = [];
  const vx = -my * ratio, vy = mx * ratio; // minor axis
  for (let i = 0; i <= n; i++) {
    if (full && i === n) break;
    const t = t0 + (sweep * i) / n;
    const c = Math.cos(t), s = Math.sin(t);
    out.push(cx + mx * c + vx * s, cy + my * c + vy * s);
  }
  return { pts: out, closed: full };
}

/**
 * Points on a NURBS curve (de Boor), sampled evenly in parameter. `ctrl` is flat x, y; `weights` may be empty (all 1).
 * Falls back to the control polygon when the knots don't fit the degree and point count.
 */
export function splinePoints(degree: number, knots: number[], ctrl: number[], weights: number[]): number[] {
  const n = ctrl.length / 2;
  const p = Math.max(1, Math.min(degree | 0, n - 1));
  if (n < 2) return ctrl.slice();
  if (knots.length !== n + p + 1 || knots.some((k, i) => i && k < knots[i - 1])) return ctrl.slice();
  const w = weights.length === n ? weights : new Array<number>(n).fill(1);
  const lo = knots[p], hi = knots[n];
  if (!(hi > lo)) return ctrl.slice();
  const samples = Math.min(2000, Math.max(16, n * 16));
  const out: number[] = [];
  const px = new Array<number>(p + 1), py = new Array<number>(p + 1), pw = new Array<number>(p + 1);
  for (let si = 0; si <= samples; si++) {
    const t = si === samples ? hi : lo + ((hi - lo) * si) / samples;
    let k = p;
    while (k < n - 1 && t >= knots[k + 1]) k++;
    for (let j = 0; j <= p; j++) { const i = k - p + j; pw[j] = w[i]; px[j] = ctrl[2 * i] * w[i]; py[j] = ctrl[2 * i + 1] * w[i]; }
    for (let r = 1; r <= p; r++) {
      for (let j = p; j >= r; j--) {
        const i = k - p + j, den = knots[i + p - r + 1] - knots[i];
        const a = den ? (t - knots[i]) / den : 0;
        px[j] = (1 - a) * px[j - 1] + a * px[j];
        py[j] = (1 - a) * py[j - 1] + a * py[j];
        pw[j] = (1 - a) * pw[j - 1] + a * pw[j];
      }
    }
    out.push(px[p] / pw[p], py[p] / pw[p]);
  }
  return out;
}
