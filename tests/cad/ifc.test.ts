import { readFileSync } from "node:fs";
import { beforeAll, describe, expect, it } from "vitest";
import { IfcAPI } from "web-ifc";
import { chain, featureEdges, footprint, layerOf, unitFactors } from "../../src/cad/ifc/plan";
import { checkIfcBytes, IfcReadError, openIfc, storeyPlan, type IfcModel } from "../../src/cad/ifc/read";
import { ifcPages, type IfcOptions } from "../../src/cad/ifc/pages";
import { summaryLines, summaryPages, type SummaryData } from "../../src/cad/ifc/summary";
import { drawingsToPdf, visibleBounds } from "../../src/cad/pdf/write";

const SAMPLE = new Uint8Array(readFileSync(new URL("../fixtures/cad/sample-house.ifc", import.meta.url)));

describe("plan geometry", () => {
  it("joins segments into a closed ring and an open chain", () => {
    const square = [0, 0, 1, 0, 1, 1, 1, 0, 1, 1, 0, 1, 0, 0, 0, 1]; // edges in mixed directions
    const line = [5, 0, 6, 0, 7, 0, 6, 0];
    const { rings, open } = chain([...square, ...line]);
    expect(rings).toHaveLength(1);
    expect(rings[0]).toHaveLength(8);
    expect(open).toEqual([[5, 0, 6, 0, 7, 0]]);
  });

  it("draws a box from above as one rectangle", () => {
    // Unit cube: 8 corners, 12 triangles.
    const p = [0, 0, 0, 1, 0, 0, 1, 0, 1, 0, 0, 1, 0, 1, 0, 1, 1, 0, 1, 1, 1, 0, 1, 1];
    const t = [0, 1, 2, 0, 2, 3, 4, 6, 5, 4, 7, 6, 0, 4, 5, 0, 5, 1, 1, 5, 6, 1, 6, 2, 2, 6, 7, 2, 7, 3, 3, 7, 4, 3, 4, 0];
    const segs = featureEdges(p, t);
    expect(segs.length / 4).toBe(4); // top and bottom rims coincide; vertical edges vanish
    const { rings } = chain(segs);
    expect(rings).toHaveLength(1);
    const fp = footprint(p, t)!;
    expect(fp.area).toBeCloseTo(1);
    expect(fp.x).toBeCloseTo(0.5);
    expect(fp.y).toBeCloseTo(-0.5);
  });

  it("puts IFC classes on plain layers", () => {
    expect(layerOf("IFCWALLSTANDARDCASE")).toBe("Walls");
    expect(layerOf("IFCSTAIRFLIGHT")).toBe("Stairs and ramps");
    expect(layerOf("IFCFURNITURE")).toBe("Furniture and fittings");
    expect(layerOf("IFCFLOWTERMINAL")).toBe("Services");
    expect(layerOf("IFCSOMETHINGNEW")).toBe("Other");
  });

  it("reads length and area units", () => {
    expect(unitFactors([{ type: "LENGTHUNIT", prefix: "MILLI", name: "METRE" }, { type: "AREAUNIT", name: "SQUARE_METRE" }])).toMatchObject({ length: 0.001, area: 1, lengthName: "millimetres", assumed: false });
    expect(unitFactors([{ type: "LENGTHUNIT", name: "FOOT", factor: 0.3048 }])).toMatchObject({ length: 0.3048, area: 0.3048 ** 2, lengthName: "foot" });
    expect(unitFactors([])).toMatchObject({ length: 1, assumed: true });
  });
});

describe("bytes check", () => {
  const bytes = (s: string) => new TextEncoder().encode(s);
  it("turns away what is not a text IFC, with a sentence", () => {
    expect(() => checkIfcBytes(new Uint8Array())).toThrow(IfcReadError);
    expect(() => checkIfcBytes(bytes("PK\u0003\u0004rest"))).toThrow(/ifczip/);
    expect(() => checkIfcBytes(bytes("<?xml version='1.0'?><ifcXML/>"))).toThrow(/XML/);
    expect(() => checkIfcBytes(bytes("0\nSECTION\n2\nHEADER"))).toThrow(/doesn't look like an IFC/);
    expect(() => checkIfcBytes(SAMPLE)).not.toThrow();
  });
});

describe("sample house", () => {
  let api: IfcAPI, m: IfcModel;
  beforeAll(async () => {
    api = new IfcAPI();
    await api.Init(undefined, true);
    api.SetLogLevel(6);
    m = openIfc(api, SAMPLE);
  });

  it("reads storeys, rooms and units", () => {
    expect(m.schema).toBe("IFC4");
    expect(m.project).toBe("Sample house");
    expect(m.units).toMatchObject({ length: 0.001, lengthName: "millimetres" });
    expect(m.storeys.map((s) => [s.name, Number(s.elev.toFixed(3))])).toEqual([["Ground floor", 0], ["First floor", 3]]);
    expect(m.counts.IfcWall).toBe(10);
    expect(m.counts.IfcDoor).toBeGreaterThan(0);
    const living = m.rooms.find((r) => r.long === "Living room")!;
    expect(living.measured).toBe(false);
    expect(living.area).toBeGreaterThan(5);
  });

  it("cuts the ground floor: walls filled, furniture below the cut, room names", () => {
    const d = storeyPlan(m, m.storeys[0], 1.2);
    const names = d.layers.map((l) => l.name);
    expect(names).toEqual(expect.arrayContaining(["Walls", "Columns", "Doors", "Windows", "Furniture and fittings", "Stairs and ramps", "Slabs and roofs", "Room names"]));
    const wallFill = d.prims.filter((p) => p.k === "fill" && p.layer === "Walls");
    expect(wallFill.length).toBe(5);
    const below = d.prims.filter((p) => p.k === "path" && p.layer === "Furniture and fittings");
    expect(below.length).toBeGreaterThan(0);
    expect(below.every((p) => p.color === 0x737373)).toBe(true);
    const b = visibleBounds(d, new Set(names.filter((n) => n !== "Room names")))!;
    expect(b.maxX - b.minX).toBeGreaterThan(8.9); // 9 m wide house
    expect(b.maxY - b.minY).toBeGreaterThan(6.9);
  });

  it("cuts the same outline as web-ifc's whole-model section, at every cut height", () => {
    // storeyPlan cuts each element's own mesh (fast on big models); it must draw what GetSection, which re-meshes the whole
    // model, finds. At 1.2 m a stair step's bottom face lies on the plane: touching is not a cut.
    const ids = new Set(m.elems.map((e) => e.id));
    const run = (pts: number[], closed: boolean) => {
      let L = 0;
      const n = pts.length / 2;
      for (let i = 1; i < n + (closed ? 1 : 0); i++) L += Math.hypot(pts[(i % n) * 2] - pts[(i - 1) * 2], pts[(i % n) * 2 + 1] - pts[(i - 1) * 2 + 1]);
      return L;
    };
    for (const s of m.storeys) for (const cut of [0.2, 0.45, 1, 1.2, 2.1]) {
      const y = s.elev + cut;
      let want = 0;
      for (const x of m.api.GetSection(m.modelID, { point: [m.ox, y, m.oz], normal: [0, 1, 0] })) {
        if (!ids.has(x.expressID)) continue;
        for (let k = 0; k + 5 < x.lines.length; k += 6) want += Math.hypot(x.lines[k + 3] - x.lines[k], x.lines[k + 5] - x.lines[k + 2]);
      }
      const got = storeyPlan(m, s, cut).prims.reduce((a, p) => a + (p.k === "path" && p.color === 0 ? run(p.pts, p.closed) : 0), 0);
      expect(got, `${s.name} at ${cut} m`).toBeCloseTo(want, 3);
    }
  });

  it("first floor has no ground floor furniture", () => {
    const d = storeyPlan(m, m.storeys[1], 1.2);
    expect(d.layers.map((l) => l.name)).not.toContain("Furniture and fittings");
  });

  it("writes every storey on its own page at one scale, then the summary", async () => {
    const o: IfcOptions = { sheet: "a3", orient: "auto", scale: 100, mono: false, title: "sample-house.ifc", producer: true, cut: 1.2, storeys: [0, 1], summary: true, file: "sample-house.ifc" };
    const r = ifcPages(m, o, (i, cut) => storeyPlan(m, m.storeys[i], cut));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.pages).toHaveLength(3);
    expect(r.pages[1].o.title).toBe("sample-house.ifc  \u00b7  First floor +3.00 m");
    expect(r.pages[2].o).toMatchObject({ noScale: true, scale: 1, title: "sample-house.ifc  \u00b7  Summary" });
    const label = r.pages[0].d.prims.find((p) => p.k === "text")!;
    expect(label.h).toBeCloseTo(0.25); // 2.5 mm on paper at 1:100
    const out = await drawingsToPdf(r.pages, o);
    const text = new TextDecoder("latin1").decode(out.bytes);
    expect(text).toContain("/Count 3");
    expect(out.placements.map((p) => p.n)).toEqual([100, 100, 1]);
    expect(out.placements[0].ox).toBe(out.placements[1].ox);
    expect(out.placements[2].landscape).toBe(out.placements[0].landscape);
    expect(out.warnings).toEqual([]); // nothing the PDF font can't print
  });

  it("explains what it can't print", () => {
    const base: IfcOptions = { sheet: "a4", orient: "auto", scale: 0, mono: false, title: "", producer: false, cut: 1.2, storeys: [], summary: false, file: "x.ifc" };
    const plan = (i: number, cut: number) => storeyPlan(m, m.storeys[i], cut);
    expect(ifcPages(m, base, plan)).toEqual({ ok: false, message: "Pick at least one storey, or the summary." });
    expect(ifcPages(m, { ...base, storeys: [0], layers: [] }, plan)).toMatchObject({ ok: false });
    const tiny = ifcPages(m, { ...base, storeys: [0], scale: 10 }, plan);
    expect(tiny.ok).toBe(false);
    const sum = ifcPages(m, { ...base, summary: true }, plan);
    expect(sum.ok && sum.pages.length).toBe(1);
  });
});

describe("summary", () => {
  const data: SummaryData = {
    file: "x.ifc", project: "House", schema: "IFC4", unitName: "millimetres",
    storeys: [{ name: "Ground", elev: 0 }, { name: "Basement", elev: -2.8 }],
    counts: { IfcWall: 3, IfcWallStandardCase: 2, IfcDoor: 1 },
    rooms: [{ storey: "Ground", name: "Kitchen", area: 10, measured: false }, { storey: "Ground", name: "Hall", area: 2.25, measured: true }],
  };
  it("adds up classes, lists rooms with a total and marks measured areas", () => {
    const lines = summaryLines(data);
    const rows = lines.filter((l) => l.kind === "row").map((l) => [l.a?.trim(), l.b]);
    expect(rows).toContainEqual(["Walls", "5"]);
    expect(rows).toContainEqual(["Basement", "-2.80 m"]);
    expect(rows).toContainEqual(["Hall", "2.3 m\u00b2 *"]);
    expect(rows).toContainEqual(["Total", "12.3 m\u00b2"]);
    expect(lines.at(-1)).toMatchObject({ kind: "note" });
  });
  it("breaks pages without leaving a heading at the bottom", () => {
    const many: SummaryData = { ...data, rooms: Array.from({ length: 120 }, (_, i) => ({ storey: "Ground", name: `Room ${i}`, area: 1, measured: false })) };
    const pages = summaryPages(summaryLines(many), 190, 260);
    expect(pages.length).toBeGreaterThan(1);
    for (const d of pages) for (const p of d.prims) if (p.k === "text") { expect(p.y).toBeGreaterThan(0); expect(p.y).toBeLessThanOrEqual(260); }
    const texts = pages.map((d) => d.prims.filter((p) => p.k === "text").map((p) => (p as { s: string }).s));
    for (const t of texts.slice(0, -1)) expect(["Storeys", "What the model holds", "Rooms"]).not.toContain(t.at(-1));
  });
});
