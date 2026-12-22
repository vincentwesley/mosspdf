// Builds small DXF files for tests. Every drawing in the DXF tests is made here or by scripts/cad/make-sample-dxf.py.
export type Pair = [number, string | number];

/** One entity: `E("LINE", [8, "WALLS"], [10, 0], ...)`. */
export const E = (type: string, ...pairs: Pair[]): Pair[] => [[0, type], ...pairs];

export interface Spec {
  /** Header variables: name → pairs, e.g. { $INSUNITS: [[70, 4]] }. */
  header?: Record<string, Pair[]>;
  /** Layer table entries, each the pairs after "0 LAYER". */
  layers?: Pair[][];
  blocks?: { name: string; base?: [number, number]; flags?: number; ents: Pair[] }[];
  entities?: Pair[];
}

export function dxf(spec: Spec): string {
  const out: Pair[] = [];
  if (spec.header) {
    out.push([0, "SECTION"], [2, "HEADER"]);
    for (const [name, pairs] of Object.entries(spec.header)) out.push([9, name], ...pairs);
    out.push([0, "ENDSEC"]);
  }
  if (spec.layers) {
    out.push([0, "SECTION"], [2, "TABLES"], [0, "TABLE"], [2, "LAYER"], [70, spec.layers.length]);
    for (const l of spec.layers) out.push([0, "LAYER"], ...l);
    out.push([0, "ENDTAB"], [0, "ENDSEC"]);
  }
  if (spec.blocks) {
    out.push([0, "SECTION"], [2, "BLOCKS"]);
    for (const b of spec.blocks) {
      out.push([0, "BLOCK"], [8, "0"], [2, b.name], [70, b.flags ?? 0], [10, b.base?.[0] ?? 0], [20, b.base?.[1] ?? 0], [30, 0], [3, b.name], ...b.ents, [0, "ENDBLK"]);
    }
    out.push([0, "ENDSEC"]);
  }
  out.push([0, "SECTION"], [2, "ENTITIES"], ...(spec.entities ?? []), [0, "ENDSEC"], [0, "EOF"]);
  return out.map(([c, v]) => `${String(c).padStart(3)}\n${v}`).join("\n") + "\n";
}

export const bytes = (s: string) => new TextEncoder().encode(s);
