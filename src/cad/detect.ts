// Recognises CAD and BIM files by name and by their first bytes, so MossPDF can say what a file is and what to do with it.
// Pure: no DOM, no network. Loaded with the CAD & BIM page only; names alone are in ./ext (boot bundle).
import { EXT, LABEL, REVIT_LABEL, extOf, type CadKind } from "./ext";
export { cadKindByName, cadSkipNote, withArticle, type CadKind } from "./ext";

export interface CadInfo {
  kind: CadKind;
  /** Short name for people: "DXF drawing", "Revit model"... */
  label: string;
  /** Extra detail from the bytes, e.g. "AutoCAD 2018 format" or "binary DXF". */
  detail?: string;
  /** DXF only: true when the file is binary DXF, which the first DXF version can't read. */
  binary?: boolean;
}

/** DWG version codes (first 6 bytes) to the AutoCAD release that introduced the format. */
const DWG_RELEASES: Record<string, string> = {
  AC1009: "R11/R12", AC1012: "R13", AC1014: "R14", AC1015: "2000", AC1018: "2004", AC1021: "2007", AC1024: "2010", AC1027: "2013", AC1032: "2018",
};
export const dwgRelease = (code: string): string | undefined => DWG_RELEASES[code];

const OLE = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]; // Compound File (Revit, old Office files)
const BINARY_DXF = "AutoCAD Binary DXF\r\n\x1a\x00";

const ascii = (b: Uint8Array, n = b.length) => {
  let s = "";
  for (let i = 0; i < Math.min(n, b.length); i++) s += String.fromCharCode(b[i]);
  return s;
};

/**
 * What a file is, from its name and its first bytes (64 or more is plenty; the whole file works too).
 * The bytes win over the name when they clearly say something else (a .dxf that is really a DWG, say).
 * Returns null when neither the name nor the bytes look like a CAD or BIM file.
 */
export function sniffCad(name: string, head: Uint8Array): CadInfo | null {
  const ext = extOf(name);
  const byName = EXT[ext] ?? null;
  const text = ascii(head, 256);
  const make = (kind: CadKind, extra: Partial<CadInfo> = {}): CadInfo => ({ kind, label: kind === "revit" && REVIT_LABEL[ext] ? REVIT_LABEL[ext] : LABEL[kind], ...extra });

  const dwg = /^AC1\d{3}/.exec(text)?.[0];
  if (dwg) {
    const rel = dwgRelease(dwg);
    return make("dwg", { detail: rel ? `AutoCAD ${rel} format` : `version code ${dwg}` });
  }
  if (text.startsWith(BINARY_DXF)) return make("dxf", { binary: true, detail: "binary DXF" });
  if (/^\s*ISO-10303-21;/.test(text)) {
    // IFC and STEP share the same text container; the schema line tells them apart.
    if (/FILE_SCHEMA\s*\(\s*\(\s*'IFC/i.test(ascii(head, 4096)) || byName === "ifc") return make("ifc", schemaDetail(ascii(head, 4096)));
    return make("step");
  }
  if (OLE.every((v, i) => head[i] === v) && byName === "revit") return make("revit");
  if (byName === "dxf" && looksLikeAsciiDxf(text)) return make("dxf");
  if (byName === "stl") return make("stl", /^solid\s/i.test(text) ? { detail: "text STL" } : { detail: "binary STL" });
  if (byName === "dxf" || byName === "dwg" || byName === "revit" || byName === "ifc" || byName === "step") {
    // Right name, unexpected bytes: still say what the name claims, so the page can explain, and let the converter report the damage.
    return make(byName, { detail: "the contents don't look like this format" });
  }
  return null;
}

/** ASCII DXF starts with a group code line (usually "0") then SECTION, or 999 then a comment. */
function looksLikeAsciiDxf(text: string): boolean {
  const lines = text.replace(/^\uFEFF/, "").split(/\r?\n/).map((l) => l.trim());
  return (lines[0] === "0" && lines[1] === "SECTION") || lines[0] === "999";
}

function schemaDetail(text: string): Partial<CadInfo> {
  const m = /FILE_SCHEMA\s*\(\s*\(\s*'([A-Z0-9_]+)'/i.exec(text);
  return m ? { detail: `schema ${m[1].toUpperCase()}` } : {};
}
