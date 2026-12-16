// CAD & BIM page (#/cad): what MossPDF can and can't do with drawings and building models, and how to export from Revit and AutoCAD.
// Kept apart from the PDF tools: not on the tool list, one quiet link from home, found in the palette. Ships in the small pages chunk;
// the converters themselves load only on their own routes.
import { cadKindByName, sniffCad } from "../cad/detect";
import { ACCEPT, CAD_FORMATS, verdict } from "../cad/formats";
import { handCad, takeCad } from "../cad/handoff";
import { cadBooted, cadRpc } from "../core/engines";
import { seal } from "../core/seal";
import { store } from "../core/store";
import { announce, h } from "./dom";
import { dropzone, setFilesHandler } from "./dropzone";

/** Open DXF to PDF. Its code loads only on a fresh page load (nothing can be fetched once the page is sealed), so from a page that
 * didn't load it this reloads into #/dxf-to-pdf. `files` (DXF drawings) go along when no reload is needed. */
export function openDxf(navigate: (hash: string) => void, files: File[] = []): void {
  if (cadRpc) { if (files.length) handCad(files); navigate("#/dxf-to-pdf"); return; }
  location.hash = "#/dxf-to-pdf";
  location.reload();
}
const clearsNote = () => (store.files.length ? h("p", { class: "field__hint", text: "Files you added in this tab will be cleared.", attrs: { "data-testid": "dxf-load-clears" } }) : null);
const openBtn = (text: string, run: () => void, testid: string) => h("button", { class: "hs-btn", type: "button", text, attrs: { "data-testid": testid }, on: { click: run } });

/** #/dxf-to-pdf before its code is here: "loading" when this load fetches it, else a button that reloads into it. */
export function dxfLoader(): { el: HTMLElement; destroy: () => void } {
  const failed = seal.status === "failed";
  const body = cadBooted
    ? [h("p", { class: `hs-banner ${failed ? "hs-banner--warn" : "hs-banner--info"}`, text: failed ? "DXF to PDF could not load. Reload the page to try again." : "Loading DXF to PDF…", attrs: { role: "status", "data-testid": "dxf-loading" } })]
    : [h("p", { text: "DXF to PDF loads only when you open it, so the PDF tools stay fast. It stays on this device, like everything in MossPDF." }),
      openBtn("Load DXF to PDF", () => openDxf(() => undefined), "dxf-load"), clearsNote()];
  const el = h("div", { class: "view prose cad" },
    h("h1", { text: "DXF to PDF", attrs: { tabindex: -1, "data-testid": "view-heading" } }), ...body,
    h("p", {}, h("a", { href: "#/cad", text: "Back to CAD & BIM" })));
  return { el, destroy: () => undefined };
}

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
    const dxfs = lines.filter(({ v }) => v.dxf).map(({ f }) => f);
    result.replaceChildren(...lines.map(({ v }) => h("p", { class: "hs-banner hs-banner--info cad__verdict" }, v.text,
      ...(v.section && !v.dxf ? [" ", h("button", { class: "home__link cad__jump", type: "button", text: "Show what to do", on: { click: () => jump(v.section!) } })] : []))),
    ...(dxfs.length ? [h("div", { class: "cad__go" }, openBtn(cadRpc ? `Open ${dxfs.length === 1 ? dxfs[0].name : "the first drawing"} in DXF to PDF` : "Open DXF to PDF", () => openDxf(navigate, dxfs), "cad-open-dxf"),
      !cadRpc && h("p", { class: "field__hint", text: "DXF to PDF loads now. Add the drawing again once it opens." }), !cadRpc && clearsNote())] : []),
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
      h("p", { text: "DXF is AutoCAD's open drawing format, and almost every CAD app can save it. DXF to PDF reads the drawing on this device and lays it out on a sheet at the scale you choose, with the layers you pick." }),
      h("div", { class: "cad__go" }, openBtn("Open DXF to PDF", () => openDxf(navigate), "cad-dxf-open"), !cadRpc && clearsNote())),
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
