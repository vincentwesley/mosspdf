// CAD & BIM page (#/cad): what MossPDF can and can't do with drawings and building models, and how to export from Revit and AutoCAD.
// Kept apart from the PDF tools: not on the tool list, one quiet link from home, found in the palette. Ships in the small pages chunk;
// the converters themselves load only on their own routes.
import { cadKindByName, sniffCad } from "../cad/detect";
import { ACCEPT, CAD_FORMATS, verdict } from "../cad/formats";
import { takeCad } from "../cad/handoff";
import { store } from "../core/store";
import { announce, h } from "./dom";
import { dropzone, setFilesHandler } from "./dropzone";

const step = (...parts: (string | Node)[]) => h("li", {}, ...parts);
const menu = (t: string) => h("strong", { text: t });

export function cadPage(navigate: (hash: string) => void = (x) => { location.hash = x; }): { el: HTMLElement; destroy: () => void } {
  const result = h("div", { class: "cad__result", attrs: { role: "status", "data-testid": "cad-result" } });
  const jump = (id: string) => {
    const t = document.getElementById(id);
    t?.scrollIntoView({ block: "start", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
    t?.focus({ preventScroll: true });
  };

  const check = async (files: File[]) => {
    const cad = files.filter((f) => cadKindByName(f.name) || !/\.(pdf|jpe?g|png|webp|heic|heif)$/i.test(f.name));
    const rest = files.filter((f) => !cad.includes(f));
    if (rest.length) {
      // PDFs and pictures belong to the PDF tools: keep them and go home, where they are listed.
      await store.add(rest, "any");
      if (!cad.length) { announce(`Added ${rest.length === 1 ? rest[0].name : `${rest.length} files`}.`); navigate("#/"); return; }
    }
    const lines = await Promise.all(cad.map(async (f) => ({ f, v: verdict(f.name, sniffCad(f.name, new Uint8Array(await f.slice(0, 4096).arrayBuffer()))) })));
    result.replaceChildren(...lines.map(({ v }) => h("p", { class: "hs-banner hs-banner--info cad__verdict" }, v.text,
      ...(v.section ? [" ", h("button", { class: "home__link cad__jump", type: "button", text: "Show what to do", on: { click: () => jump(v.section!) } })] : []))),
    ...(rest.length ? [h("p", { class: "hs-banner hs-banner--ok", text: `Also added ${rest.length === 1 ? rest[0].name : `${rest.length} files`} to your PDF files on the home page.` })] : []));
  };
  setFilesHandler((files) => void check(files));
  const handed = takeCad(); // dropped on home
  if (handed.length) void check(handed);

  const sec = (id: string, title: string, ...body: (Node | null)[]) => h("section", { class: "cad__sec", attrs: { "aria-labelledby": id } },
    h("h2", { id, text: title, attrs: { tabindex: -1 } }), ...body);

  const table = h("table", { class: "cad__table", attrs: { "data-testid": "cad-formats" } },
    h("caption", { class: "sr-only", text: "File formats and what MossPDF can do with them" }),
    h("thead", {}, h("tr", {}, h("th", { text: "Format", attrs: { scope: "col" } }), h("th", { text: "Files", attrs: { scope: "col" } }), h("th", { text: "In MossPDF", attrs: { scope: "col" } }))),
    h("tbody", {}, ...CAD_FORMATS.map((f) => h("tr", {}, h("th", { text: f.name, attrs: { scope: "row" } }), h("td", { class: "cad__ext", text: f.files }), h("td", { text: f.status })))));

  const el = h("div", { class: "view prose cad" },
    h("h1", { text: "CAD & BIM", attrs: { tabindex: -1, "data-testid": "view-heading" } }),
    h("p", { class: "cad__lede", text: "Drawings and building models, handled the MossPDF way: on this device, with no upload, no cloud service and no account. Where a format can't be opened that way, this page says so and shows how to export it." }),
    dropzone({ compact: true, title: "Drop a drawing or model to check it", hint: "It is read on this device. Nothing is uploaded.", label: "Choose a file", accept: ACCEPT }),
    result,
    table,
    sec("cad-dxf", "DXF drawings (.dxf)",
      h("p", { text: "DXF is AutoCAD's open drawing format, and almost every CAD app can save it. DXF to PDF is being built: it will read the drawing on this device and lay it out on a sheet at a scale you choose, with the layers you pick." })),
    sec("cad-revit", "Revit models (.rvt, .rfa)",
      h("p", { text: "Revit files use a closed Autodesk format. The only ways to read one are Autodesk's own cloud service or a paid toolkit, so either your model would leave this device or MossPDF would stop being free. MossPDF won't fake it. Export from Revit instead, which takes a minute." }),
      h("h3", { text: "To make a PDF" }),
      h("ol", {}, step("Open the project in Revit."), step("Choose ", menu("File > Export > PDF"), " (Revit 2022 and newer). In older versions, print to a PDF printer."),
        step("Pick the sheets or views, then save."), step("Bring the PDF to MossPDF to merge, number, compress or sign it.")),
      h("h3", { text: "To make a DXF drawing" }),
      h("ol", {}, step("Open a plan, section or sheet."), step("Choose ", menu("File > Export > CAD Formats > DXF"), "."), step("Pick the views or sheets to export, then save.")),
      h("h3", { text: "To make an IFC model" }),
      h("ol", {}, step("Choose ", menu("File > Export > IFC"), "."), step("Pick an IFC version (IFC 4 Reference View or IFC 2x3 Coordination View 2.0 are common), then save."))),
    sec("cad-dwg", "AutoCAD drawings (.dwg)",
      h("p", { text: "DWG is closed too. The free library that reads it is under a licence MossPDF can't use, and the official toolkit is paid. Until that changes:" }),
      h("ul", {},
        step("In AutoCAD or another CAD app, choose ", menu("Save As"), " and pick a DXF type, such as AutoCAD 2018 DXF."),
        step("With only Autodesk's free DWG TrueView, choose ", menu("Plot"), " and the DWG To PDF printer to make a PDF."))),
    sec("cad-ifc", "IFC building models (.ifc)",
      h("p", { text: "IFC is the open BIM format that Revit, ArchiCAD and most BIM apps export. Turning it into floor plans on this device is planned after DXF." })),
    sec("cad-other", "STEP and STL",
      h("p", { text: "These hold 3D parts and meshes, mostly for engineering and 3D printing. They are not planned yet: DXF and IFC come first." })),
    h("p", { class: "cad__tm", text: "Revit, AutoCAD and DWG TrueView are trademarks of Autodesk, Inc. MossPDF is not affiliated with or endorsed by Autodesk." }));

  return { el, destroy: () => undefined };
}
