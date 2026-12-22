import { readFileSync } from "node:fs";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { readDxf } from "../../src/cad/dxf/parse";
import { DxfError } from "../../src/cad/dxf/types";

// Both samples are made by scripts/cad/make-sample-dxf.py (ezdxf); no real drawings.
const plan = readFileSync("tests/fixtures/cad/sample-plan.dxf");
const r12 = readFileSync("tests/fixtures/cad/sample-r12.dxf");

describe("sample drawings", () => {
  it("reads the sample flat plan with its layers, blocks, dimensions and hatches", () => {
    const d = readDxf(plan);
    expect(d.version).toBe("AC1032");
    expect(d.unit).toEqual({ mm: 1, name: "millimetres", assumed: false });
    expect(d.counts).toMatchObject({ LWPOLYLINE: 3, INSERT: 3, DIMENSION: 2, HATCH: 3, TEXT: 2, MTEXT: 1 });
    const layers = Object.fromEntries(d.layers.map((l) => [l.name, l]));
    expect(layers["A-WALL"]).toMatchObject({ count: 3, lw: 0.5, off: false, noPlot: false });
    expect(layers["A-DOOR"].count).toBe(9); // three inserts of a three-line block
    expect(layers["A-GRID"].noPlot).toBe(true);
    expect(layers["A-OLD"].off).toBe(true);
    expect(layers.Defpoints.noPlot).toBe(true);
    // Same extent ezdxf's bbox gives for the non-text geometry (dimension lines reach a little further left).
    expect(d.bounds!.minY).toBeCloseTo(-1000);
    expect(d.bounds!.maxY).toBeCloseTo(8000);
    expect(d.bounds!.maxX).toBeGreaterThanOrEqual(9000);
    const words = d.prims.flatMap((p) => (p.k === "text" ? [p.s] : []));
    expect(words).toEqual(expect.arrayContaining(["LIVING", "BED\nROOM 1", "Ø600 TABLE", "9000", "7000"]));
    expect(d.warnings).toHaveLength(2); // the ANSI31 hatch is shaded; the paper-space line is left out
  });

  it("reads an R12 file in the Windows-1252 code page", () => {
    const d = readDxf(r12);
    expect(d.version).toBe("AC1009");
    expect(d.counts).toMatchObject({ POLYLINE: 1, ARC: 1, TEXT: 1 });
    expect(d.prims.find((p) => p.k === "text")).toMatchObject({ s: "Café" });
    expect(d.prims.find((p) => p.k === "path" && p.closed)).toMatchObject({ pts: [0, 0, 4, 0, 4, 3, 0, 3] });
  });
});

describe("damaged and hostile files", () => {
  const onlyDxfErrors = (b: Uint8Array) => {
    try { readDxf(b); } catch (e) { if (!(e instanceof DxfError)) throw e; }
  };

  it("random bytes and text only ever give a DxfError", () => {
    fc.assert(fc.property(fc.uint8Array({ maxLength: 2000 }), (b) => onlyDxfErrors(b)), { numRuns: 300 });
    fc.assert(fc.property(fc.string({ maxLength: 2000 }), (s) => onlyDxfErrors(new TextEncoder().encode(`0\nSECTION\n${s}`))), { numRuns: 300 });
  });

  it("a real file with lines cut, swapped or replaced still reads or gives a DxfError", () => {
    const lines = plan.toString("utf8").split("\n");
    const edit = fc.record({
      at: fc.nat({ max: lines.length - 1 }),
      len: fc.integer({ min: 1, max: 40 }),
      kind: fc.constantFrom("cut", "junk", "number", "dup"),
      junk: fc.oneof(fc.string({ maxLength: 12 }), fc.constantFrom("-1", "1e400", "NaN", "999999999", "INSERT", "SEQEND", "0")),
    });
    fc.assert(fc.property(fc.array(edit, { minLength: 1, maxLength: 6 }), (edits) => {
      const l = lines.slice();
      for (const e of edits) {
        if (e.kind === "cut") l.splice(e.at, e.len);
        else if (e.kind === "dup") l.splice(e.at, 0, ...l.slice(e.at, e.at + e.len));
        else if (e.at < l.length) l[e.at] = e.kind === "number" ? String(Number(l[e.at]) * -7 || 1e300) : e.junk;
      }
      onlyDxfErrors(new TextEncoder().encode(l.join("\n")));
    }), { numRuns: 200 });
  });
});
