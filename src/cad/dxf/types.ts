// The neutral drawing a DXF file is read into: flat 2D primitives in world units, layers resolved, blocks expanded.
// The PDF writer only ever sees this, so another reader (IFC plans, say) can feed the same writer later.

export interface Layer {
  name: string;
  /** 0xRRGGBB. */
  color: number;
  /** Off in the file (negative colour number) or frozen: hidden by default, but the person can turn it on. */
  off: boolean;
  /** Never printed in a CAD app ("Defpoints", or the layer's plot flag is off). Hidden by default. */
  noPlot: boolean;
  /** Line weight in mm, or undefined for the drawing default. */
  lw?: number;
  /** How many primitives sit on this layer (layers with none are not listed). */
  count: number;
}

interface PrimBase {
  layer: string;
  /** 0xRRGGBB, already resolved from BYLAYER / BYBLOCK. */
  color: number;
  /** Line weight in mm, already resolved. */
  lw: number;
}
/** An open or closed run of straight segments; curves are already flattened. `pts` is x0, y0, x1, y1... */
export interface PathPrim extends PrimBase { k: "path"; pts: number[]; closed: boolean }
/** Solid filled area made of one or more rings (even-odd). */
export interface FillPrim extends PrimBase {
  k: "fill";
  rings: number[][];
  /** Set for patterned or gradient hatches, which are shown as light shading instead of their pattern. */
  pattern?: string;
}
export interface TextPrim extends PrimBase {
  k: "text";
  x: number; y: number;
  /** Cap height in world units. */
  h: number;
  /** Radians, counter-clockwise from the x axis. */
  rot: number;
  /** Lines separated by "\n". */
  s: string;
  /** 0 left, 1 centre, 2 right. */
  ha: 0 | 1 | 2;
  /** 0 baseline, 1 bottom, 2 middle, 3 top. */
  va: 0 | 1 | 2 | 3;
  /** Width factor (1 = normal). */
  wf: number;
  /** MTEXT box width in world units, for wrapping; 0 = no wrapping. */
  wrap: number;
}
export type Prim = PathPrim | FillPrim | TextPrim;

export interface Bounds { minX: number; minY: number; maxX: number; maxY: number }

export interface Drawing {
  prims: Prim[];
  /** In file order, only layers that have something on them. */
  layers: Layer[];
  /** Millimetres per drawing unit, and where that came from. */
  unit: { mm: number; name: string; assumed: boolean };
  /** Extent of every primitive, all layers. Null when there is nothing to draw. */
  bounds: Bounds | null;
  /** AutoCAD version code from the header, e.g. "AC1032". */
  version?: string;
  /** Plain sentences about what was left out or approximated. Empty when everything was read. */
  warnings: string[];
  /** Entity counts by type, as read (before blocks are expanded): for the summary and tests. */
  counts: Record<string, number>;
}

export type DxfErrorCode = "not-dxf" | "binary" | "empty" | "too-big" | "damaged";
export class DxfError extends Error {
  constructor(public code: DxfErrorCode, message: string) {
    super(message);
    this.name = "DxfError";
  }
}
