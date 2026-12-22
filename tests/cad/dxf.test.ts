import { describe, expect, it } from "vitest";
import { readDxf, MAX_BYTES } from "../../src/cad/dxf/parse";
import { DxfError, type FillPrim, type PathPrim, type Prim, type TextPrim } from "../../src/cad/dxf/types";
import { aciToRgb } from "../../src/cad/dxf/aci";
import { mtextPlain, plainText } from "../../src/cad/dxf/text";
import { E, bytes, dxf, type Spec } from "./dxf-build";

const read = (spec: Spec) => readDxf(bytes(dxf(spec)));
const paths = (prims: Prim[]) => prims.filter((p): p is PathPrim => p.k === "path");
const texts = (prims: Prim[]) => prims.filter((p): p is TextPrim => p.k === "text");
const fills = (prims: Prim[]) => prims.filter((p): p is FillPrim => p.k === "fill");
const close = (a: number, b: number, eps = 1e-6) => Math.abs(a - b) < eps;
const line = (layer = "0", ...extra: [number, number | string][]) =>
  E("LINE", [8, layer], [10, 0], [20, 0], [30, 0], [11, 10], [21, 5], [31, 0], ...extra);
const errCode = (f: () => unknown) => {
  try { f(); } catch (e) { return e instanceof DxfError ? e.code : `other: ${String(e)}`; }
  return "no error";
};

describe("readDxf errors", () => {
  it("names empty, binary, not-DXF and too-big files", () => {
    expect(errCode(() => readDxf(new Uint8Array()))).toBe("empty");
    expect(errCode(() => readDxf(bytes("  \n\n")))).toBe("empty");
    expect(errCode(() => readDxf(bytes("AutoCAD Binary DXF\r\n\x1a\x00rest")))).toBe("binary");
    expect(errCode(() => readDxf(bytes("%PDF-1.7\n1 0 obj")))).toBe("not-dxf");
    expect(errCode(() => readDxf(bytes("hello\nworld\n")))).toBe("not-dxf");
    const big = new Uint8Array(4);
    Object.defineProperty(big, "length", { value: MAX_BYTES + 1 });
    expect(errCode(() => readDxf(big))).toBe("too-big");
  });

  it("says damaged when the file breaks before any drawing data", () => {
    const s = "0\nSECTION\n2\nHEADER\n9\n$ACADVER\n1\nAC1032\nnot-a-code\nx\n";
    const e = (() => { try { readDxf(bytes(s)); } catch (err) { return err as DxfError; } })();
    expect(e?.code).toBe("damaged");
    expect(e?.message).toMatch(/line 9/);
  });

  it("reads what it can when the file is cut off after the drawing starts", () => {
    const s = dxf({ entities: line() }).replace(/\s+0\nENDSEC\n\s+0\nEOF\n$/, "") + "\n 10\n";
    const d = readDxf(bytes(s));
    expect(paths(d.prims)).toHaveLength(1);
    expect(d.warnings.join(" ")).toMatch(/cut off or damaged/);
  });

  it("only ever throws DxfError, even for nonsense with the right start", () => {
    const junk = ["0\nSECTION\n2\nENTITIES\n0\nINSERT\n2\n\n", "0\nSECTION\n2\nENTITIES\n0\nHATCH\n91\n99999999\n92\n2\n93\n5\n",
      "999\ncomment\n0\nSECTION\n2\nBLOCKS\n0\nBLOCK\n", "0\nSECTION\n2\nENTITIES\n0\nLWPOLYLINE\n42\n1e400\n10\nNaN\n"];
    for (const s of junk) expect(["no error", "damaged", "not-dxf", "empty"]).toContain(errCode(() => readDxf(bytes(s))));
  });
});

describe("units, layers, colours", () => {
  it("reads $INSUNITS and the version", () => {
    const d = read({ header: { $ACADVER: [[1, "AC1032"]], $INSUNITS: [[70, 6]] }, entities: line() });
    expect(d.unit).toEqual({ mm: 1000, name: "metres", assumed: false });
    expect(d.version).toBe("AC1032");
    expect(d.warnings).toEqual([]);
  });

  it("assumes millimetres (or inches for imperial files) and says so", () => {
    const mm = read({ entities: line() });
    expect(mm.unit).toEqual({ mm: 1, name: "millimetres", assumed: true });
    expect(mm.warnings[0]).toMatch(/millimetres are assumed/);
    const inch = read({ header: { $MEASUREMENT: [[70, 0]] }, entities: line() });
    expect(inch.unit.name).toBe("inches");
    expect(inch.unit.mm).toBe(25.4);
  });

  it("resolves BYLAYER, ACI and true colours, and line weights", () => {
    const d = read({
      header: { $LWDEFAULT: [[370, 18]] },
      layers: [[[2, "WALLS"], [70, 0], [62, 1], [370, 50]], [[2, "Glass"], [70, 0], [62, 5], [420, 0x336699]]],
      entities: [
        ...line("WALLS"), ...line("WALLS", [62, 3]), ...line("Glass"), ...line("WALLS", [420, 0x112233], [62, 1]),
        ...line("WALLS", [370, -3]), ...line("WALLS", [370, 70]),
      ],
    });
    const p = paths(d.prims);
    expect(p.map((x) => x.color)).toEqual([0xff0000, 0x00ff00, 0x336699, 0x112233, 0xff0000, 0xff0000]);
    expect(p.map((x) => x.lw)).toEqual([0.5, 0.5, 0.18, 0.5, 0.18, 0.7]);
  });

  it("lists only layers in use, in table order, with off, frozen and no-plot flags", () => {
    const d = read({
      layers: [
        [[2, "B"], [70, 0], [62, -2]],
        [[2, "Empty"], [70, 0], [62, 3]],
        [[2, "A"], [70, 1], [62, 4]],
        [[2, "Grid"], [70, 0], [62, 8], [290, 0]],
        [[2, "Defpoints"], [70, 0], [62, 7]],
      ],
      entities: [...line("A"), ...line("B"), ...line("B"), ...line("Grid"), ...line("Defpoints"), ...line("Loose")],
    });
    expect(d.layers.map((l) => [l.name, l.count, l.off, l.noPlot])).toEqual([
      ["B", 2, true, false], ["A", 1, true, false], ["Grid", 1, false, true], ["Defpoints", 1, false, true], ["Loose", 1, false, false],
    ]);
    expect(d.layers[0].color).toBe(aciToRgb(2));
  });

  it("maps AutoCAD colour numbers like AutoCAD does", () => {
    expect(aciToRgb(1)).toBe(0xff0000);
    expect(aciToRgb(7)).toBe(0xffffff);
    expect(aciToRgb(8)).toBe(0x414141);
    expect(aciToRgb(10)).toBe(0xff0000);
    expect(aciToRgb(30)).toBe(0xff7f00);
    expect(aciToRgb(250)).toBe(0x333333);
    expect(aciToRgb(999)).toBe(0xffffff);
  });
});

describe("geometry", () => {
  it("reads a line in world units and its bounds", () => {
    const d = read({ entities: line() });
    expect(paths(d.prims)[0].pts).toEqual([0, 0, 10, 5]);
    expect(d.bounds).toEqual({ minX: 0, minY: 0, maxX: 10, maxY: 5 });
    expect(d.counts).toEqual({ LINE: 1 });
  });

  it("flattens circles and arcs onto their radius", () => {
    const d = read({ entities: [
      ...E("CIRCLE", [10, 5], [20, 5], [40, 2]),
      ...E("ARC", [10, 0], [20, 0], [40, 10], [50, 0], [51, 90]),
    ] });
    const [c, a] = paths(d.prims);
    expect(c.closed).toBe(true);
    expect(c.pts.length / 2).toBeGreaterThanOrEqual(64);
    for (let i = 0; i < c.pts.length; i += 2) expect(close(Math.hypot(c.pts[i] - 5, c.pts[i + 1] - 5), 2)).toBe(true);
    expect(a.closed).toBe(false);
    expect(close(a.pts[0], 10) && close(a.pts[1], 0)).toBe(true);
    expect(close(a.pts.at(-2)!, 0) && close(a.pts.at(-1)!, 10)).toBe(true);
  });

  it("follows the arc's extrusion (OCS): a -Z arc is mirrored", () => {
    const d = read({ entities: E("ARC", [10, 5], [20, 0], [40, 1], [50, 0], [51, 90], [210, 0], [220, 0], [230, -1]) });
    const a = paths(d.prims)[0];
    expect(close(a.pts[0], -6) && close(a.pts[1], 0)).toBe(true);
    expect(close(a.pts.at(-2)!, -5) && close(a.pts.at(-1)!, 1)).toBe(true);
  });

  it("turns polyline bulges into arcs and keeps the closing segment", () => {
    // A 10 × 10 square whose last side (0,10) → (0,0) bulges out to the left into a half circle.
    const d = read({ entities: E("LWPOLYLINE", [90, 4], [70, 1],
      [10, 0], [20, 0], [10, 10], [20, 0], [10, 10], [20, 10], [10, 0], [20, 10], [42, 1]) });
    const p = paths(d.prims)[0];
    expect(p.closed).toBe(true);
    expect(d.bounds!.minX).toBeCloseTo(-5, 2);
    expect(d.bounds!.maxY).toBeCloseTo(10);
    for (let i = 0; i < p.pts.length; i += 2) if (p.pts[i] < -1e-9) expect(Math.hypot(p.pts[i], p.pts[i + 1] - 5)).toBeCloseTo(5);
  });

  it("closes a two-vertex bulged polyline (a polyline circle)", () => {
    const d = read({ entities: E("LWPOLYLINE", [90, 2], [70, 1], [10, -3], [20, 0], [42, 1], [10, 3], [20, 0], [42, 1]) });
    const p = paths(d.prims)[0];
    expect(p.closed).toBe(true);
    for (let i = 0; i < p.pts.length; i += 2) expect(Math.hypot(p.pts[i], p.pts[i + 1])).toBeCloseTo(3);
    expect(d.bounds!.minY).toBeCloseTo(-3, 2);
    expect(d.bounds!.maxY).toBeCloseTo(3, 2);
  });

  it("reads old POLYLINE / VERTEX records and leaves out 3D meshes", () => {
    const d = read({ entities: [
      ...E("POLYLINE", [8, "P"], [66, 1], [70, 1]),
      ...E("VERTEX", [8, "P"], [10, 0], [20, 0]), ...E("VERTEX", [8, "P"], [10, 4], [20, 0]), ...E("VERTEX", [8, "P"], [10, 4], [20, 3]),
      ...E("SEQEND"),
      ...E("POLYLINE", [66, 1], [70, 16]), ...E("VERTEX", [10, 0], [20, 0]), ...E("SEQEND"),
      ...line(),
    ] });
    const p = paths(d.prims);
    expect(p).toHaveLength(2);
    expect(p[0].pts).toEqual([0, 0, 4, 0, 4, 3]);
    expect(p[0].closed).toBe(true);
    expect(d.warnings.join(" ")).toMatch(/1 3D mesh\b/);
  });

  it("draws ellipses and splines through their end points", () => {
    const d = read({ entities: [
      ...E("ELLIPSE", [10, 0], [20, 0], [11, 4], [21, 0], [40, 0.5], [41, 0], [42, Math.PI * 2]),
      ...E("SPLINE", [70, 8], [71, 3], [72, 8], [73, 4],
        [40, 0], [40, 0], [40, 0], [40, 0], [40, 1], [40, 1], [40, 1], [40, 1],
        [10, 0], [20, 0], [10, 1], [20, 2], [10, 3], [20, 2], [10, 4], [20, 0]),
      ...E("SPLINE", [70, 8], [71, 3], [74, 3], [11, 0], [21, 0], [11, 5], [21, 5], [11, 10], [21, 0]),
    ] });
    const [el, sp, fit] = paths(d.prims);
    expect(el.closed).toBe(true);
    expect(d.bounds!.minX).toBeCloseTo(-4);
    for (let i = 0; i < el.pts.length; i += 2) expect((el.pts[i] / 4) ** 2 + (el.pts[i + 1] / 2) ** 2).toBeCloseTo(1);
    expect(sp.pts.slice(0, 2)).toEqual([0, 0]);
    expect(sp.pts.at(-2)).toBeCloseTo(4);
    expect(sp.pts.at(-1)).toBeCloseTo(0);
    expect(Math.max(...sp.pts.filter((_, i) => i % 2))).toBeCloseTo(1.5);
    expect(fit.pts).toEqual([0, 0, 5, 5, 10, 0]);
  });

  it("fills SOLIDs in DXF corner order and outlines 3D faces", () => {
    const d = read({ entities: [
      ...E("SOLID", [10, 0], [20, 0], [11, 1], [21, 0], [12, 0], [22, 1], [13, 1], [23, 1]),
      ...E("3DFACE", [10, 0], [20, 0], [11, 1], [21, 0], [12, 1], [22, 1], [13, 1], [23, 1]),
    ] });
    expect(fills(d.prims)[0].rings[0]).toEqual([0, 0, 1, 0, 1, 1, 0, 1]);
    expect(paths(d.prims)[0]).toMatchObject({ pts: [0, 0, 1, 0, 1, 1], closed: true });
  });
});

describe("text", () => {
  it("cleans TEXT codes and uses the alignment point", () => {
    const d = read({ entities: [
      ...E("TEXT", [10, 1], [20, 1], [40, 2.5], [1, "%%c100 %%p0.5 45%%d"]),
      ...E("TEXT", [10, 0], [20, 0], [11, 50], [21, 10], [40, 3], [1, "Centre"], [72, 1], [50, 90]),
      ...E("TEXT", [10, 0], [20, 0], [40, 3], [1, "   "]),
    ] });
    const [a, b] = texts(d.prims);
    expect(texts(d.prims)).toHaveLength(2);
    expect(a).toMatchObject({ s: "Ø100 ±0.5 45°", x: 1, y: 1, h: 2.5, ha: 0, va: 0 });
    expect(b).toMatchObject({ s: "Centre", x: 50, y: 10, ha: 1, va: 0 });
    expect(b.rot).toBeCloseTo(Math.PI / 2);
  });

  it("strips MTEXT formatting and keeps line breaks", () => {
    expect(mtextPlain("{\\fArial|b1|i0;\\H2.5x;Room}\\PKitchen\\~1\\S1/2;")).toBe("Room\nKitchen 11/2");
    expect(mtextPlain("\\C1;Red \\Lunder\\l \\\\ \\{x\\}")).toBe("Red under \\ {x}");
    expect(mtextPlain("\\U+00E9t\\U+00E9")).toBe("été");
    expect(plainText("%%065%%%")).toBe("A%");
    const d = read({ entities: E("MTEXT", [10, 5], [20, 5], [40, 2], [41, 30], [71, 5], [3, "Living "], [1, "room\\PFloor 2"], [11, 0], [21, 1]) });
    const t = texts(d.prims)[0];
    expect(t).toMatchObject({ s: "Living room\nFloor 2", ha: 1, va: 2, wrap: 30 });
    expect(t.rot).toBeCloseTo(Math.PI / 2);
  });

  it("reads old code pages and new UTF-8 files", () => {
    const r12 = dxf({ header: { $ACADVER: [[1, "AC1009"]], $DWGCODEPAGE: [[3, "ANSI_1252"]] }, entities: E("TEXT", [40, 1], [1, "CafeX"]) });
    const latin = bytes(r12);
    latin[r12.indexOf("CafeX") + 4] = 0xe9;
    expect(texts(readDxf(latin).prims)[0].s).toBe("Cafeé");
    const jp = dxf({ header: { $ACADVER: [[1, "AC1015"]], $DWGCODEPAGE: [[3, "ANSI_932"]] }, entities: E("TEXT", [40, 1], [1, "XXXX"]) });
    const jb = bytes(jp);
    jb.set([0x93, 0xfa, 0x96, 0x7b], jp.indexOf("XXXX"));
    expect(texts(readDxf(jb).prims)[0].s).toBe("日本");
    const utf = read({ header: { $ACADVER: [[1, "AC1032"]] }, entities: E("TEXT", [40, 1], [1, "Café 日本"]) });
    expect(texts(utf.prims)[0].s).toBe("Café 日本");
  });
});

describe("blocks", () => {
  const door = { name: "DOOR", base: [1, 1] as [number, number], ents: [
    ...E("LINE", [8, "0"], [62, 0], [10, 1], [20, 1], [11, 2], [21, 1]),
    ...E("LINE", [8, "Fixed"], [10, 1], [20, 1], [11, 1], [21, 2]),
  ] };

  it("places blocks with base point, rotation, scale, layer 0 and BYBLOCK colour", () => {
    const d = read({ blocks: [door], entities: E("INSERT", [8, "Doors"], [62, 1], [2, "door"], [10, 10], [20, 0], [41, 2], [42, 2], [50, 90]) });
    const [a, b] = paths(d.prims);
    expect(a.layer).toBe("Doors");
    expect(a.color).toBe(0xff0000);
    expect(a.pts.map((x) => Math.round(x * 1e9) / 1e9)).toEqual([10, 0, 10, 2]);
    expect(b.layer).toBe("Fixed");
    expect(b.pts.map((x) => Math.round(x * 1e9) / 1e9)).toEqual([10, 0, 8, 0]);
  });

  it("repeats array inserts and expands nested blocks", () => {
    const d = read({
      blocks: [door, { name: "PAIR", ents: [...E("INSERT", [2, "DOOR"], [10, 0], [20, 0]), ...E("INSERT", [2, "DOOR"], [10, 5], [20, 0])] }],
      entities: E("INSERT", [2, "PAIR"], [70, 2], [71, 3], [44, 100], [45, 50]),
    });
    expect(paths(d.prims)).toHaveLength(2 * 2 * 6);
    expect(d.bounds!.maxX).toBeCloseTo(105 + 1);
    expect(d.bounds!.maxY).toBeCloseTo(100 + 1);
  });

  it("draws the first 10,000 copies of a huge array and keeps reading", () => {
    const d = read({ blocks: [door], entities: [...E("INSERT", [2, "DOOR"], [70, 500], [71, 500], [44, 10], [45, 10]), ...line("After")] });
    expect(paths(d.prims)).toHaveLength(10_000 * 2 + 1);
    expect(d.warnings.join(" ")).toMatch(/more than 10,000 copies/);
  });

  it("warns about missing, external and self-nesting blocks and still finishes", () => {
    const d = read({
      blocks: [
        { name: "LOOP", ents: [...line(), ...E("INSERT", [2, "LOOP"], [10, 1], [20, 0])] },
        { name: "XREF1", flags: 4, ents: [] },
      ],
      entities: [...E("INSERT", [2, "LOOP"]), ...E("INSERT", [2, "Gone"]), ...E("INSERT", [2, "XREF1"])],
    });
    expect(paths(d.prims)).toHaveLength(16);
    const w = d.warnings.join(" ");
    expect(w).toMatch(/nested more than 16 levels/);
    expect(w).toMatch(/not found in the file: Gone/);
    expect(w).toMatch(/xrefs.*XREF1/);
  });

  it("shows visible attributes and hides invisible ones", () => {
    const d = read({ blocks: [door], entities: [
      ...E("INSERT", [2, "DOOR"], [66, 1], [10, 0], [20, 0]),
      ...E("ATTRIB", [10, 3], [20, 4], [40, 1], [1, "D01"], [2, "NO"], [70, 0]),
      ...E("ATTRIB", [10, 3], [20, 4], [40, 1], [1, "secret"], [2, "HID"], [70, 1]),
      ...E("SEQEND"),
    ] });
    expect(texts(d.prims).map((t) => t.s)).toEqual(["D01"]);
  });

  it("draws dimensions from their stored block and says when there is none", () => {
    const d = read({
      blocks: [{ name: "*D1", ents: [...line(), ...E("MTEXT", [10, 5], [20, 6], [40, 1], [1, "11.18"])] }],
      entities: [...E("DIMENSION", [8, "Dims"], [2, "*D1"]), ...E("DIMENSION", [2, "*D9"])],
    });
    expect(paths(d.prims)[0].layer).toBe("Dims");
    expect(texts(d.prims)[0].s).toBe("11.18");
    expect(d.warnings.join(" ")).toMatch(/1 dimension has no stored graphics/);
  });
});

describe("hatches and what is left out", () => {
  it("fills solid hatches and shades patterned ones", () => {
    const boundary: [number, number][] = [[91, 1], [92, 2], [72, 0], [73, 1], [93, 4], [10, 0], [20, 0], [10, 4], [20, 0], [10, 4], [20, 4], [10, 0], [20, 4], [97, 0]];
    const d = read({ entities: [
      ...E("HATCH", [10, 0], [20, 0], [30, 0], [2, "SOLID"], [70, 1], [71, 0], ...boundary, [75, 0], [76, 1], [98, 0]),
      ...E("HATCH", [10, 0], [20, 0], [30, 0], [2, "ANSI31"], [70, 0], [71, 0], ...boundary, [75, 0], [76, 1], [52, 0], [41, 1], [77, 0], [78, 1]),
    ] });
    const [solid, pat] = fills(d.prims);
    expect(solid.rings).toEqual([[0, 0, 4, 0, 4, 4, 0, 4]]);
    expect(solid.pattern).toBeUndefined();
    expect(pat.pattern).toBe("ANSI31");
    expect(d.warnings.join(" ")).toMatch(/1 patterned or gradient hatch is shown as light shading/);
  });

  it("joins edge boundaries, clockwise arcs included", () => {
    // A 10 × 10 square with a quarter circle cut from the top right corner, drawn as edges; the arc runs clockwise.
    const d = read({ entities: E("HATCH", [2, "SOLID"], [70, 1], [91, 1], [92, 1], [93, 5],
      [72, 1], [10, 0], [20, 0], [11, 10], [21, 0],
      [72, 1], [10, 10], [20, 0], [11, 10], [21, 5],
      [72, 2], [10, 10], [20, 10], [40, 5], [50, 90], [51, 180], [73, 0],
      [72, 1], [10, 5], [20, 10], [11, 0], [21, 10],
      [72, 1], [10, 0], [20, 10], [11, 0], [21, 0],
      [97, 0]) });
    const ring = fills(d.prims)[0].rings[0];
    expect(ring.slice(0, 6)).toEqual([0, 0, 10, 0, 10, 5]);
    expect(ring.slice(-4)).toEqual([5, 10, 0, 10]);
    for (let i = 0; i < ring.length - 2; i += 2) {
      expect(Math.hypot(ring[i + 2] - ring[i], ring[i + 3] - ring[i + 1])).toBeLessThanOrEqual(10);
    }
    // Every arc point sits on the circle around (10, 10) and inside the square.
    const arc = [];
    for (let i = 0; i < ring.length; i += 2) if (ring[i] > 5.001 && ring[i + 1] > 5.001) arc.push([ring[i], ring[i + 1]]);
    expect(arc.length).toBeGreaterThan(5);
    for (const [x, y] of arc) expect(Math.hypot(x - 10, y - 10)).toBeCloseTo(5);
  });

  it("skips paper space and names what it can't draw", () => {
    const d = read({ entities: [...line(), ...line("0", [67, 1]), ...E("XLINE"), ...E("IMAGE"), ...E("IMAGE"), ...E("VIEWPORT"), ...E("WHATSIT")] });
    expect(paths(d.prims)).toHaveLength(1);
    const w = d.warnings.join(" ");
    expect(w).toMatch(/1 object on paper-space layouts was left out/);
    expect(w).toMatch(/Left out because MossPDF can't draw them yet: 1 construction line, 2 images, 1 other object\./);
  });
});
