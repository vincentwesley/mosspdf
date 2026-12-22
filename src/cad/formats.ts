// Where each CAD or BIM format stands in MossPDF. One list, so the CAD & BIM page table, the drop result and the tests agree.
import { withArticle, type CadInfo, type CadKind } from "./detect";

export const CAD_FORMATS: { kind: CadKind; name: string; files: string; status: string; section: string }[] = [
  { kind: "dxf", name: "DXF drawings", files: ".dxf", status: "DXF to PDF turns a drawing into a scaled PDF on this device.", section: "cad-dxf" },
  { kind: "ifc", name: "IFC building models", files: ".ifc", status: "IFC to PDF prints a floor plan of each storey and a summary of the rooms, on this device.", section: "cad-ifc" },
  { kind: "revit", name: "Revit models", files: ".rvt, .rfa", status: "Can't be opened on your device. Export a PDF, DXF or IFC from Revit first.", section: "cad-revit" },
  { kind: "dwg", name: "AutoCAD drawings", files: ".dwg", status: "Can't be opened on your device yet. Save it as DXF, or print it to PDF, first.", section: "cad-dwg" },
  { kind: "step", name: "STEP models", files: ".step, .stp", status: "Not planned yet.", section: "cad-other" },
  { kind: "stl", name: "STL meshes", files: ".stl", status: "Not planned yet.", section: "cad-other" },
];
export const ACCEPT = ".dxf,.dwg,.rvt,.rfa,.rte,.rft,.ifc,.step,.stp,.stl";

/** What to tell someone who dropped `name` here. `open`: the converter that can open it (a text DXF, or an IFC model). */
export function verdict(name: string, info: CadInfo | null): { text: string; section?: string; open?: "dxf" | "ifc" } {
  if (!info) return { text: `"${name}" is not a CAD or BIM file MossPDF knows.` };
  const fmt = CAD_FORMATS.find((f) => f.kind === info.kind)!;
  const what = `"${name}" is ${withArticle(info.label)}${info.detail ? ` (${info.detail})` : ""}.`;
  if (info.kind === "dxf" && info.binary) return { text: `${what} DXF to PDF reads text DXF files only. In your CAD app, save it again as a text (ASCII) DXF.`, section: fmt.section };
  return { text: `${what} ${fmt.status}`, section: fmt.section, open: info.kind === "dxf" || info.kind === "ifc" ? info.kind : undefined };
}

