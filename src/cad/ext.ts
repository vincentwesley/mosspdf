// File names of CAD and BIM formats: the small part of the CAD code that the file store and home need (boot bundle).
// The byte sniffing lives in ./detect, which only the CAD & BIM page loads.

export type CadKind = "dxf" | "dwg" | "revit" | "ifc" | "step" | "stl";

export const EXT: Record<string, CadKind> = {
  dxf: "dxf", dwg: "dwg", rvt: "revit", rfa: "revit", rte: "revit", rft: "revit",
  ifc: "ifc", ifczip: "ifc", step: "step", stp: "step", stl: "stl",
};
export const LABEL: Record<CadKind, string> = {
  dxf: "DXF drawing", dwg: "DWG drawing", revit: "Revit model", ifc: "IFC model", step: "STEP model", stl: "STL mesh",
};
export const REVIT_LABEL: Record<string, string> = { rfa: "Revit family", rte: "Revit template", rft: "Revit family template" };

/** "a DXF drawing", "an IFC model", "an STL mesh". */
export const withArticle = (label: string) => `${/^(IFC|STL|[AEIOU])/.test(label) ? "an" : "a"} ${label}`;

export const extOf = (name: string) => /\.([a-z0-9]+)$/i.exec(name)?.[1]?.toLowerCase() ?? "";

/** The kind a file name points to, or null for anything else (a PDF, a picture, an unknown file). */
export function cadKindByName(name: string): CadKind | null {
  return EXT[extOf(name)] ?? null;
}

/** One plain sentence for the file store's notice when CAD or BIM files are dropped on a PDF tool (the notice adds a CAD & BIM link). */
export function cadSkipNote(names: string[]): string {
  if (!names.length) return "";
  const kinds = names.map((n) => cadKindByName(n));
  if (names.length === 1) {
    const k = kinds[0];
    const what = k ? (k === "revit" && REVIT_LABEL[extOf(names[0])] ? REVIT_LABEL[extOf(names[0])] : LABEL[k]) : "CAD file";
    return `"${names[0]}" is ${withArticle(what)}, not a PDF, and was skipped.`;
  }
  return `${names.length} files are CAD or BIM files, not PDFs, and were skipped.`;
}
