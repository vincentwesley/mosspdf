import { describe, expect, it } from "vitest";
import { cadKindByName, cadSkipNote, dwgRelease, sniffCad, withArticle } from "../../src/cad/detect";
import { CAD_FORMATS, verdict } from "../../src/cad/formats";

const bytes = (s: string) => new TextEncoder().encode(s);
const OLE = new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0, 0, 0, 0]);

describe("cadKindByName", () => {
  it.each([
    ["plan.dxf", "dxf"], ["PLAN.DXF", "dxf"], ["site.dwg", "dwg"], ["house.rvt", "revit"], ["door.rfa", "revit"], ["model.ifc", "ifc"],
    ["model.ifczip", "ifc"], ["part.step", "step"], ["part.stp", "step"], ["print.stl", "stl"],
  ])("%s is %s", (name, kind) => expect(cadKindByName(name)).toBe(kind));
  it.each(["a.pdf", "photo.jpg", "notes.txt", "dxf", "plan.dxf.pdf", ""])("%s is not CAD", (name) => expect(cadKindByName(name)).toBeNull());
});

describe("sniffCad", () => {
  it("reads the DWG version code", () => {
    expect(sniffCad("site.dwg", bytes("AC1032\0\0\0\0"))).toMatchObject({ kind: "dwg", detail: "AutoCAD 2018 format" });
    expect(sniffCad("site.dwg", bytes("AC1015..."))).toMatchObject({ kind: "dwg", detail: "AutoCAD 2000 format" });
    expect(sniffCad("site.dwg", bytes("AC1099..."))).toMatchObject({ kind: "dwg", detail: "version code AC1099" });
  });
  it("trusts the bytes over the name: a DWG renamed to .dxf is still a DWG", () => {
    expect(sniffCad("plan.dxf", bytes("AC1027"))?.kind).toBe("dwg");
  });
  it("recognises text and binary DXF", () => {
    expect(sniffCad("plan.dxf", bytes("  0\nSECTION\n  2\nHEADER\n"))).toEqual({ kind: "dxf", label: "DXF drawing" });
    expect(sniffCad("plan.dxf", bytes("999\r\nmade by hand\r\n  0\r\nSECTION\r\n"))?.kind).toBe("dxf");
    expect(sniffCad("plan.dxf", bytes("AutoCAD Binary DXF\r\n\x1a\x00..."))).toMatchObject({ kind: "dxf", binary: true });
  });
  it("tells IFC from STEP by the schema line, and reads the schema", () => {
    const ifc = "ISO-10303-21;\nHEADER;\nFILE_DESCRIPTION(('ViewDefinition [ReferenceView]'),'2;1');\nFILE_SCHEMA(('IFC4'));\nENDSEC;\n";
    expect(sniffCad("model.ifc", bytes(ifc))).toMatchObject({ kind: "ifc", detail: "schema IFC4" });
    expect(sniffCad("model.txt", bytes(ifc))?.kind).toBe("ifc");
    expect(sniffCad("part.step", bytes("ISO-10303-21;\nHEADER;\nFILE_SCHEMA(('AUTOMOTIVE_DESIGN'));\n"))?.kind).toBe("step");
  });
  it("recognises Revit by name plus the compound-file signature, with the family label", () => {
    expect(sniffCad("house.rvt", OLE)).toEqual({ kind: "revit", label: "Revit model" });
    expect(sniffCad("door.rfa", OLE)).toEqual({ kind: "revit", label: "Revit family" });
    expect(sniffCad("report.doc", OLE)).toBeNull(); // the same container holds old Office files
  });
  it("says STL is text or binary", () => {
    expect(sniffCad("a.stl", bytes("solid cube\n"))?.detail).toBe("text STL");
    expect(sniffCad("a.stl", new Uint8Array(84))?.detail).toBe("binary STL");
  });
  it("keeps the name's claim when the bytes don't fit, and flags it", () => {
    expect(sniffCad("plan.dxf", bytes("%PDF-1.7"))).toMatchObject({ kind: "dxf", detail: "the contents don't look like this format" });
  });
  it("returns null for anything else", () => {
    expect(sniffCad("a.pdf", bytes("%PDF-1.7"))).toBeNull();
    expect(sniffCad("x.bin", new Uint8Array(0))).toBeNull();
  });
});

describe("words", () => {
  it("uses the right article", () => {
    expect(withArticle("IFC model")).toBe("an IFC model");
    expect(withArticle("STL mesh")).toBe("an STL mesh");
    expect(withArticle("DXF drawing")).toBe("a DXF drawing");
    expect(withArticle("Revit model")).toBe("a Revit model");
  });
  it("cadSkipNote names one file or counts several", () => {
    expect(cadSkipNote(["house.rvt"])).toBe('"house.rvt" is a Revit model, not a PDF, and was skipped.');
    expect(cadSkipNote(["m.ifc"])).toBe('"m.ifc" is an IFC model, not a PDF, and was skipped.');
    expect(cadSkipNote(["a.dxf", "b.dwg"])).toBe("2 files are CAD or BIM files, not PDFs, and were skipped.");
    expect(cadSkipNote([])).toBe("");
  });
  it("knows the DWG releases", () => {
    expect(dwgRelease("AC1018")).toBe("2004");
    expect(dwgRelease("nope")).toBeUndefined();
  });
});

describe("verdict", () => {
  it("covers every kind with a section and a status", () => {
    for (const f of CAD_FORMATS) {
      const v = verdict(`x${f.files.split(",")[0]}`, { kind: f.kind, label: "thing" });
      expect(v.section).toBe(f.section);
      expect(v.text).toContain(f.status);
    }
  });
  it("is honest about Revit and binary DXF", () => {
    expect(verdict("house.rvt", { kind: "revit", label: "Revit model" }).text).toMatch(/Can't be opened on your device/);
    expect(verdict("p.dxf", { kind: "dxf", label: "DXF drawing", binary: true, detail: "binary DXF" }).text).toMatch(/text \(ASCII\) DXF/);
    expect(verdict("x.zip", null)).toEqual({ text: '"x.zip" is not a CAD or BIM file MossPDF knows.' });
  });
  it("offers the converter for DXF and IFC only", () => {
    expect(verdict("p.dxf", { kind: "dxf", label: "DXF drawing" }).open).toBe("dxf");
    expect(verdict("m.ifc", { kind: "ifc", label: "IFC model" }).open).toBe("ifc");
    expect(verdict("p.dxf", { kind: "dxf", label: "DXF drawing", binary: true }).open).toBeUndefined();
    expect(verdict("house.rvt", { kind: "revit", label: "Revit model" }).open).toBeUndefined();
  });
});
