// IFC to PDF (#/ifc-to-pdf): floor plans of a building model, one storey a page, plus a summary. Like DXF to PDF it is its own page
// in the CAD & BIM section. This chunk, the IFC worker and web-ifc load only when the page boots on #/ifc-to-pdf (core/engines.ts).
import type { IfcLayoutInfo, IfcOptions, ModelInfo } from "../workers/ifc.worker";
import type { RpcClient } from "../core/rpc";
import { prefs } from "../core/store";
import { PdfError, type OpResult } from "../ops/types";
import { announce, fmtSize, h, plural } from "../ui/dom";
import { canShareResult, saveResult, shareResult } from "../ui/download";
import { dropzone, setFilesHandler } from "../ui/dropzone";
import { checkField, radioGroup, selectField } from "../ui/fields";
import { previewFor, type Preview } from "../ui/preview";
import { toast } from "../ui/toast";
import { takeCad } from "./handoff";
import { levelLabel } from "./ifc/plan";
import { SCALES, SHEETS, dim, scaleLabel } from "./pdf/write";

/** What this page draws and leaves out, shown on the page so nobody has to find out by trying. */
export const IFC_SUPPORT = {
  yes: ["IFC2x3, IFC4 and IFC4.3 models from Revit, ArchiCAD, Vectorworks, BlenderBIM and other BIM apps", "A floor plan of each storey, cut at the height you choose: walls, columns and slabs cut through are filled, doors and windows in outline", "What lies below the cut, such as furniture, stairs and the slab edge, in thin grey lines", "Room names and areas (from the file's own quantities, or measured from the room's shape and marked so)", "A summary page: storeys and their levels, what the model holds and every room with its area"],
  no: ["Hidden lines: everything below the cut is drawn, even what a wall above it would hide", "Door swings, hatching patterns, dimensions and tags: the plan shows the model's shapes, not its drawing symbols", "Sections, elevations and 3D views", "Compressed IFCZIP and ifcXML files: unzip or export plain IFC first", "Characters outside Western European text, which print as ?"],
};
const CUTS: [string, string][] = [["0.9", "0.9 m"], ["1", "1.0 m"], ["1.2", "1.2 m (usual)"], ["1.5", "1.5 m"], ["1.8", "1.8 m"]];

export function ifcPage(rpc: RpcClient): { el: HTMLElement; destroy: () => void } {
  let file: File | undefined, info: ModelInfo | undefined, result: OpResult | undefined, prev: Preview | undefined;
  let job: AbortController | undefined, seq = 0;

  const status = h("p", { class: "job__status", attrs: { role: "status", "data-testid": "ifc-status" } });
  const errBox = h("p", { class: "job__status job__status--err", attrs: { role: "alert", "data-testid": "ifc-error" } });
  const prog = h("progress", { class: "hs-progress", attrs: { max: 100, value: 0, "aria-label": "Progress" }, hidden: true });
  const primary = h("button", { class: "hs-btn", type: "button", text: "Make PDF", attrs: { "data-testid": "ifc-make" } });
  const cancel = h("button", { class: "hs-btn hs-btn--secondary", type: "button", text: "Cancel", hidden: true, attrs: { "data-testid": "ifc-cancel" } });
  const clearBtn = h("button", { class: "hs-btn hs-btn--ghost", type: "button", text: "Clear", attrs: { "data-testid": "ifc-clear" } });
  const bar = h("div", { class: "actionbar" }, h("div", { class: "actionbar__in" }, prog, status, errBox, h("div", { class: "actionbar__btns" }, primary, cancel, clearBtn)));

  const summary = h("div", { class: "dxf__file", hidden: true, attrs: { "data-testid": "ifc-summary" } });
  const warns = h("div", { class: "warns", attrs: { "data-testid": "ifc-warnings" } });

  const sheet = selectField({ id: "ifc-sheet", label: "Sheet size", options: SHEETS.map((s) => [s.id, `${s.label} (${dim(s.w)} × ${dim(s.h)})`]), value: "a3", testid: "ifc-sheet", onInput: () => refresh() });
  const orient = radioGroup({ name: "ifc-orient", legend: "Orientation", value: "auto", options: [["auto", "Match the building"], ["landscape", "Landscape"], ["portrait", "Portrait"]], testid: (v) => `ifc-orient-${v}`, onChange: () => refresh() });
  const scale = selectField({ id: "ifc-scale", label: "Scale", hint: "Every storey prints at the same scale. A fixed scale such as 1:100 prints true to scale at actual size.", options: [["0", "Fit to sheet"], ...SCALES.map((n): [string, string] => [String(n), `1:${n}`])], value: "0", testid: "ifc-scale", onInput: () => refresh() });
  const cut = selectField({ id: "ifc-cut", label: "Cut height", hint: "How far above each floor the plan is cut. Below it, things are drawn in grey.", options: CUTS, value: "1.2", testid: "ifc-cut", onInput: () => refresh() });
  const colours = radioGroup({ name: "ifc-colours", legend: "Colours", value: "colour", options: [["colour", "Grey below the cut"], ["mono", "All black"]], testid: (v) => `ifc-colours-${v}`, onChange: () => refresh() });
  const withSummary = checkField({ id: "ifc-sum", label: "Add a summary page: storeys, elements and room areas", checked: true, testid: "ifc-summary-page", onChange: () => refresh() });
  const titleLine = checkField({ id: "ifc-title", label: "Print the file name, storey and scale under each plan", checked: true, testid: "ifc-title", onChange: () => refresh() });
  const fit = h("p", { class: "dxf__fit", attrs: { role: "status", "data-testid": "ifc-fit" } });

  const storeyList = h("div", { class: "dxf__layers" });
  const storeySet = h("fieldset", { class: "dxf__layerset" }, h("legend", { text: "Storeys" }), storeyList);
  const layerList = h("div", { class: "dxf__layers" });
  const layerSet = h("fieldset", { class: "dxf__layerset" }, h("legend", { text: "What to draw" }), layerList);
  const boxes = (el: HTMLElement) => [...el.querySelectorAll<HTMLInputElement>("input[type=checkbox]")];

  const opts = h("section", { class: "opts hs-card dxf__opts", hidden: true, attrs: { "aria-label": "Options" } },
    h("fieldset", { class: "opts__set" }, storeySet, sheet.el, orient.el, scale.el, cut.el, colours.el, withSummary.el, titleLine.el, layerSet), fit);
  const resultBox = h("section", { class: "results hs-card", hidden: true, attrs: { "data-testid": "ifc-results", "aria-labelledby": "ifc-res-h" } });

  const options = (): IfcOptions => ({
    sheet: sheet.input.value,
    orient: orient.value() as IfcOptions["orient"],
    scale: Number(scale.input.value),
    layers: boxes(layerList).filter((b) => b.checked).map((b) => b.value),
    mono: colours.value() === "mono",
    title: titleLine.input.checked && file ? file.name : "",
    producer: prefs.producerCredit,
    cut: Number(cut.input.value),
    storeys: boxes(storeyList).filter((b) => b.checked).map((b) => Number(b.value)),
    summary: withSummary.input.checked,
    file: file?.name ?? "",
  });

  let fitOk = false;
  const update = () => {
    const busy = !!job;
    primary.disabled = busy || !info || !fitOk;
    cancel.hidden = !busy;
    clearBtn.hidden = busy || !file;
    prog.hidden = !busy;
    opts.hidden = !info;
    resultBox.hidden = !result;
  };

  // The options changed: the old PDF no longer matches them, and the layout line says whether the plans still fit.
  async function refresh() {
    dropResult();
    if (!info) { fit.textContent = ""; fitOk = false; return update(); }
    const my = ++seq;
    const L = await rpc.call<IfcLayoutInfo>("layout", options()).catch((e: unknown) => ({ ok: false as const, message: e instanceof Error ? e.message : "MossPDF could not lay out this model." }));
    if (my !== seq) return;
    fitOk = L.ok;
    fit.className = `dxf__fit hs-banner ${L.ok ? "hs-banner--ok" : "hs-banner--warn"}`;
    fit.textContent = L.ok ? `${plural(L.pages, "page")} on ${L.sheet} ${L.landscape ? "landscape" : "portrait"} (${dim(L.pageW)} × ${dim(L.pageH)})${options().storeys.length ? `, plans at ${scaleLabel(L.n, L.fitted)}` : ""}.` : L.message;
    update();
  }

  function dropResult() {
    prev?.dispose(); prev = undefined; result = undefined;
    resultBox.replaceChildren();
  }

  const fileLine = (d: ModelInfo, f: File) =>
    `${f.name} · ${fmtSize(f.size)} · ${d.schema} · ${d.project ? `“${d.project}” · ` : ""}${plural(d.storeys.length, "storey")}, ${plural(d.elements, "element")}, ${plural(d.rooms, "room")} · units ${d.unitName}`;

  const listBoxes = (el: HTMLElement, prefix: string, items: { value: string; label: string; note: string }[]) =>
    el.replaceChildren(...items.map((it, i) => {
      const c = checkField({ id: `${prefix}-${i}`, label: it.label, checked: true, onChange: () => refresh() });
      c.input.value = it.value;
      c.el.append(h("span", { class: "dxf__layernote", text: it.note }));
      return c.el;
    }));

  async function load(f: File) {
    if (job) return toast("MossPDF is still working on the model. Wait for it to finish, or press Cancel.");
    dropResult();
    file = f; info = undefined; errBox.textContent = ""; warns.replaceChildren(); summary.hidden = true;
    status.textContent = `Reading ${f.name}…`; prog.value = 0;
    job = new AbortController(); update();
    try {
      const bytes = new Uint8Array(await f.arrayBuffer());
      const d = await rpc.call<ModelInfo>("read", { bytes }, { transfer: [bytes.buffer], signal: job.signal, onProgress: (done, total) => { prog.value = total ? Math.round((done / total) * 100) : 0; } });
      info = d;
      summary.replaceChildren(h("p", { class: "dxf__fileline", text: fileLine(d, f) }));
      summary.hidden = false;
      warns.replaceChildren(...d.warnings.map((w) => h("p", { class: "hs-banner hs-banner--warn", text: w })));
      listBoxes(storeyList, "ifc-storey", d.storeys.map((s, i) => ({ value: String(i), label: s.name || `Storey ${i + 1}`, note: levelLabel(s.elev) })));
      listBoxes(layerList, "ifc-layer", d.layers.map((l) => ({ value: l.name, label: l.name, note: l.name === "Room names" ? plural(l.count, "room") : plural(l.count, "element") })));
      layerSet.hidden = !layerList.childElementCount;
      status.textContent = "";
      announce(`Read ${f.name}. ${plural(d.storeys.length, "storey")}.`);
    } catch (e) {
      file = undefined;
      status.textContent = "";
      errBox.textContent = e instanceof PdfError && e.code === "cancelled" ? "" : messageOf(e);
    } finally {
      job = undefined;
      await refresh();
    }
  }

  async function make() {
    if (!info || !file || job) return;
    errBox.textContent = ""; status.textContent = "Making the PDF…"; prog.value = 0;
    job = new AbortController(); update();
    try {
      const r = await rpc.call<{ bytes: Uint8Array; warnings: string[] }>("pdf", options(), { signal: job.signal, onProgress: (done, total) => { prog.value = total ? Math.round((done / total) * 100) : 0; } });
      result = { name: `${file.name.replace(/\.ifc$/i, "") || "model"}.pdf`, bytes: r.bytes, warnings: r.warnings.map((message) => ({ code: "cad", message })) };
      status.textContent = "";
      showResult();
      announce("Done. Your PDF is ready to download.");
    } catch (e) {
      status.textContent = "";
      if (!(e instanceof PdfError && e.code === "cancelled")) errBox.textContent = messageOf(e);
      else announce("Cancelled.");
    } finally {
      job = undefined; update();
      if (result) resultBox.querySelector<HTMLElement>("h2")?.focus();
    }
  }

  function showResult() {
    const r = result!;
    prev = previewFor(r);
    resultBox.replaceChildren(
      h("h2", { id: "ifc-res-h", text: "Done. Your PDF is ready.", attrs: { tabindex: -1 } }),
      ...r.warnings.map((w) => h("p", { class: "hs-banner hs-banner--warn", text: w.message })),
      prev,
      h("ul", { class: "outs", attrs: { role: "list" } }, h("li", { class: "out" },
        h("span", { class: "out__name", text: r.name }),
        h("span", { class: "out__size", text: fmtSize(r.bytes.length) }),
        h("button", { class: "hs-btn out__dl", type: "button", text: "Download", attrs: { "aria-label": `Download ${r.name}`, "data-testid": "ifc-download" }, on: { click: () => void saveResult(r) } }),
        canShareResult(r) && h("button", { class: "hs-btn hs-btn--secondary out__share", type: "button", text: "Share", attrs: { "aria-label": `Share ${r.name}` }, on: { click: () => void shareResult(r).catch(() => toast("Could not open the share sheet. Download the file instead.")) } }))),
      h("p", { class: "tip" }, "Need to merge it with other sheets, number the pages or sign it? Download it, then ", h("a", { href: "#/", text: "open the PDF tools" }), "."));
  }

  primary.addEventListener("click", () => void make());
  cancel.addEventListener("click", () => job?.abort());
  clearBtn.addEventListener("click", () => {
    file = undefined; info = undefined; dropResult();
    summary.hidden = true; warns.replaceChildren(); storeyList.replaceChildren(); layerList.replaceChildren(); errBox.textContent = ""; status.textContent = "";
    void refresh();
    announce("Cleared.");
  });

  const intake = (files: File[]) => {
    const f = files.find((x) => /\.ifc$/i.test(x.name)) ?? files[0];
    if (!f) return;
    if (files.length > 1) toast(`IFC to PDF takes one model at a time. Using ${f.name}.`);
    void load(f);
  };
  setFilesHandler(intake);

  const list = (items: string[]) => h("ul", {}, ...items.map((t) => h("li", { text: t })));
  const el = h("div", { class: "view dxf" },
    h("h1", { text: "IFC to PDF", attrs: { tabindex: -1, "data-testid": "view-heading" } }),
    h("p", { class: "cad__lede", text: "Turn an IFC building model into floor plans, one storey a page at the same scale, with a summary of its rooms and areas. The model is read on this device; nothing is uploaded." }),
    dropzone({ compact: true, title: "Drop an IFC model", hint: "Plain .ifc files (IFC2x3, IFC4, IFC4.3). One model at a time.", label: "Choose an IFC file", accept: ".ifc" }),
    summary, warns, opts, resultBox, bar,
    h("details", { class: "dxf__support", attrs: { "data-testid": "ifc-support" } },
      h("summary", { text: "What IFC to PDF can and can't draw yet" }),
      h("h2", { class: "dxf__subh", text: "Drawn" }), list(IFC_SUPPORT.yes),
      h("h2", { class: "dxf__subh", text: "Not drawn yet" }), list(IFC_SUPPORT.no),
      h("p", {}, "Have a Revit file? ", h("a", { href: "#/cad", text: "See how to export it as IFC" }), ".")));

  const handed = takeCad().filter((f) => /\.ifc$/i.test(f.name));
  if (handed.length) intake(handed);
  update();
  return { el, destroy: () => { job?.abort(); prev?.dispose(); setFilesHandler(() => undefined); } };
}

/** The worker's own sentence for files it can't read (kept by the RPC), or a plain fallback. */
const messageOf = (e: unknown) => (e instanceof PdfError ? e.message : "Something went wrong while making the PDF. Try again, or try another model.");
