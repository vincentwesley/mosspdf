// DXF to PDF (#/dxf-to-pdf). Its own page, not a PDF tool: it takes drawings, not PDFs, and lives in the CAD & BIM section.
// This chunk and the CAD worker load only when the page boots on #/cad or #/dxf-to-pdf (core/engines.ts), so the PDF tools never carry them.
import type { DrawingInfo, LayoutInfo } from "../workers/cad.worker";
import type { RpcClient } from "../core/rpc";
import { prefs } from "../core/store";
import { PdfError, type OpResult } from "../ops/types";
import { announce, fmtSize, h, plural } from "../ui/dom";
import { canShareResult, saveResult, shareResult } from "../ui/download";
import { dropzone, setFilesHandler } from "../ui/dropzone";
import { checkField, radioGroup, selectField } from "../ui/fields";
import { previewFor, type Preview } from "../ui/preview";
import { toast } from "../ui/toast";
import { dwgRelease } from "./detect";
import { takeCad } from "./handoff";
import { SCALES, SHEETS, dim, scaleLabel, type PdfOptions } from "./pdf/write";

/** What this page reads and leaves out, shown on the page so nobody has to find out by trying. */
export const DXF_SUPPORT = {
  yes: ["Lines, arcs, circles, ellipses, polylines (with curves), splines and points", "Text and multiline text, including rotated and aligned text", "Blocks, including nested and arrayed blocks", "Solid and patterned hatches (patterns shown as a light tint), solids and 3D faces seen from above", "Layers with their colours and line weights, from AutoCAD R12 to today's DXF"],
  no: ["Paper space layouts and viewports: only model space is drawn", "Linetypes: dashed and dotted lines are drawn solid", "Pictures, 3D solids, meshes and regions", "Multileaders, tables and other objects stored as proxies", "External references (xrefs): bind them in your CAD app first", "Binary DXF and DWG files", "Characters outside Western European text, which print as ?"],
};

export function dxfPage(rpc: RpcClient): { el: HTMLElement; destroy: () => void } {
  let file: File | undefined, info: DrawingInfo | undefined, result: OpResult | undefined, prev: Preview | undefined;
  let job: AbortController | undefined, seq = 0;

  const status = h("p", { class: "job__status", attrs: { role: "status", "data-testid": "dxf-status" } });
  const errBox = h("p", { class: "job__status job__status--err", attrs: { role: "alert", "data-testid": "dxf-error" } });
  const prog = h("progress", { class: "hs-progress", attrs: { max: 100, value: 0, "aria-label": "Progress" }, hidden: true });
  const primary = h("button", { class: "hs-btn", type: "button", text: "Make PDF", attrs: { "data-testid": "dxf-make" } });
  const cancel = h("button", { class: "hs-btn hs-btn--secondary", type: "button", text: "Cancel", hidden: true, attrs: { "data-testid": "dxf-cancel" } });
  const clearBtn = h("button", { class: "hs-btn hs-btn--ghost", type: "button", text: "Clear", attrs: { "data-testid": "dxf-clear" } });
  const bar = h("div", { class: "actionbar" }, h("div", { class: "actionbar__in" }, prog, status, errBox, h("div", { class: "actionbar__btns" }, primary, cancel, clearBtn)));

  const summary = h("div", { class: "dxf__file", hidden: true, attrs: { "data-testid": "dxf-summary" } });
  const warns = h("div", { class: "warns", attrs: { "data-testid": "dxf-warnings" } });

  const sheet = selectField({ id: "dxf-sheet", label: "Sheet size", options: SHEETS.map((s) => [s.id, `${s.label} (${dim(s.w)} × ${dim(s.h)})`]), value: "a3", testid: "dxf-sheet", onInput: () => refresh() });
  const orient = radioGroup({ name: "dxf-orient", legend: "Orientation", value: "auto", options: [["auto", "Match the drawing"], ["landscape", "Landscape"], ["portrait", "Portrait"]], testid: (v) => `dxf-orient-${v}`, onChange: () => refresh() });
  const scale = selectField({ id: "dxf-scale", label: "Scale", hint: "A fixed scale such as 1:100 prints true to scale at actual size.", options: [["0", "Fit to sheet"], ...SCALES.map((n): [string, string] => [String(n), `1:${n}`])], value: "0", testid: "dxf-scale", onInput: () => refresh() });
  const colours = radioGroup({ name: "dxf-colours", legend: "Colours", value: "colour", options: [["colour", "As drawn"], ["mono", "Black and white"]], testid: (v) => `dxf-colours-${v}`, onChange: () => refresh() });
  const titleLine = checkField({ id: "dxf-title", label: "Print the file name and scale under the drawing", checked: true, testid: "dxf-title", onChange: () => refresh() });
  const fit = h("p", { class: "dxf__fit", attrs: { role: "status", "data-testid": "dxf-fit" } });

  const layerList = h("div", { class: "dxf__layers" });
  const layerAll = h("button", { class: "hs-btn hs-btn--ghost hs-btn--sm", type: "button", text: "All", attrs: { "data-testid": "dxf-layers-all" } });
  const layerPrint = h("button", { class: "hs-btn hs-btn--ghost hs-btn--sm", type: "button", text: "Only printing layers", attrs: { "data-testid": "dxf-layers-print" } });
  const layerSet = h("fieldset", { class: "dxf__layerset" }, h("legend", { text: "Layers" }), h("div", { class: "dxf__layerbtns" }, layerAll, layerPrint), layerList);
  const layerBoxes = () => [...layerList.querySelectorAll<HTMLInputElement>("input[type=checkbox]")];
  const pickLayers = (f: (b: HTMLInputElement) => boolean) => { layerBoxes().forEach((b) => { b.checked = f(b); }); refresh(); };
  layerAll.addEventListener("click", () => pickLayers(() => true));
  layerPrint.addEventListener("click", () => pickLayers((b) => b.dataset.print === "1"));

  const opts = h("section", { class: "opts hs-card dxf__opts", hidden: true, attrs: { "aria-label": "Options" } },
    h("fieldset", { class: "opts__set" }, sheet.el, orient.el, scale.el, colours.el, titleLine.el, layerSet), fit);
  const resultBox = h("section", { class: "results hs-card", hidden: true, attrs: { "data-testid": "dxf-results", "aria-labelledby": "dxf-res-h" } });

  const options = (): PdfOptions => ({
    sheet: sheet.input.value,
    orient: orient.value() as PdfOptions["orient"],
    scale: Number(scale.input.value),
    layers: layerBoxes().filter((b) => b.checked).map((b) => b.value),
    mono: colours.value() === "mono",
    title: titleLine.input.checked && file ? file.name : "",
    producer: prefs.producerCredit,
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

  // The options changed: the old PDF no longer matches them, and the layout line says whether the drawing still fits.
  async function refresh() {
    dropResult();
    if (!info) { fit.textContent = ""; fitOk = false; return update(); }
    const my = ++seq;
    const L = await rpc.call<LayoutInfo>("layout", options()).catch((e: unknown) => ({ ok: false as const, message: e instanceof Error ? e.message : "MossPDF could not lay out this drawing." }));
    if (my !== seq) return;
    fitOk = L.ok;
    fit.className = `dxf__fit hs-banner ${L.ok ? "hs-banner--ok" : "hs-banner--warn"}`;
    fit.textContent = L.ok ? `Fits on ${L.sheet} ${L.landscape ? "landscape" : "portrait"} (${dim(L.pageW)} × ${dim(L.pageH)}) at ${scaleLabel(L.n, L.fitted)}.` : L.message;
    update();
  }

  function dropResult() {
    prev?.dispose(); prev = undefined; result = undefined;
    resultBox.replaceChildren();
  }

  const fileLine = (d: DrawingInfo, f: File) => {
    const unit = d.unit.assumed ? `units not set in the file, read as ${d.unit.name}` : `units ${d.unit.name}`;
    const used = d.layers.filter((l) => l.count > 0).length;
    return `${f.name} · ${fmtSize(f.size)}${d.version ? ` · ${dwgRelease(d.version) ? `AutoCAD ${dwgRelease(d.version)} format` : d.version}` : ""} · ${unit} · ${plural(d.shapes, "shape")} on ${plural(used, "layer")}`;
  };

  async function load(f: File) {
    if (job) return toast("MossPDF is still working on the drawing. Wait for it to finish, or press Cancel.");
    dropResult();
    file = f; info = undefined; errBox.textContent = ""; warns.replaceChildren(); summary.hidden = true;
    status.textContent = `Reading ${f.name}…`;
    job = new AbortController(); update();
    try {
      const bytes = new Uint8Array(await f.arrayBuffer());
      const d = await rpc.call<DrawingInfo>("read", { bytes }, { transfer: [bytes.buffer], signal: job.signal });
      info = d;
      summary.replaceChildren(h("p", { class: "dxf__fileline", text: fileLine(d, f) }));
      summary.hidden = false;
      warns.replaceChildren(...d.warnings.map((w) => h("p", { class: "hs-banner hs-banner--warn", text: w })));
      layerList.replaceChildren(...d.layers.filter((l) => l.count > 0).map((l, i) => {
        const prints = !l.off && !l.noPlot;
        const c = checkField({ id: `dxf-layer-${i}`, label: l.name, checked: prints, onChange: () => refresh() });
        c.input.value = l.name; c.input.dataset.print = prints ? "1" : "0";
        const swatch = h("span", { class: "dxf__swatch", attrs: { "aria-hidden": "true" } });
        swatch.style.setProperty("--c", `#${(l.color ?? 0).toString(16).padStart(6, "0")}`);
        const note = [plural(l.count, "shape"), l.off && "off in the file", l.noPlot && "set not to print"].filter(Boolean).join(", ");
        c.el.querySelector("label")!.prepend(swatch);
        c.el.append(h("span", { class: "dxf__layernote", text: note }));
        return c.el;
      }));
      layerSet.hidden = !layerList.childElementCount;
      status.textContent = "";
      announce(`Read ${f.name}. ${plural(d.shapes, "shape")}.`);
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
      result = { name: `${file.name.replace(/\.dxf$/i, "") || "drawing"}.pdf`, bytes: r.bytes, warnings: r.warnings.map((message) => ({ code: "cad", message })) };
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
      h("h2", { id: "dxf-res-h", text: "Done. Your PDF is ready.", attrs: { tabindex: -1 } }),
      ...r.warnings.map((w) => h("p", { class: "hs-banner hs-banner--warn", text: w.message })),
      prev,
      h("ul", { class: "outs", attrs: { role: "list" } }, h("li", { class: "out" },
        h("span", { class: "out__name", text: r.name }),
        h("span", { class: "out__size", text: fmtSize(r.bytes.length) }),
        h("button", { class: "hs-btn out__dl", type: "button", text: "Download", attrs: { "aria-label": `Download ${r.name}`, "data-testid": "dxf-download" }, on: { click: () => void saveResult(r) } }),
        canShareResult(r) && h("button", { class: "hs-btn hs-btn--secondary out__share", type: "button", text: "Share", attrs: { "aria-label": `Share ${r.name}` }, on: { click: () => void shareResult(r).catch(() => toast("Could not open the share sheet. Download the file instead.")) } }))),
      h("p", { class: "tip" }, "Need to merge it with other sheets, number the pages or sign it? Download it, then ", h("a", { href: "#/", text: "open the PDF tools" }), "."));
  }

  primary.addEventListener("click", () => void make());
  cancel.addEventListener("click", () => job?.abort());
  clearBtn.addEventListener("click", () => {
    file = undefined; info = undefined; dropResult();
    summary.hidden = true; warns.replaceChildren(); layerList.replaceChildren(); errBox.textContent = ""; status.textContent = "";
    void refresh();
    announce("Cleared.");
  });

  const intake = (files: File[]) => {
    const f = files.find((x) => /\.dxf$/i.test(x.name)) ?? files[0];
    if (!f) return;
    if (files.length > 1) toast(`DXF to PDF takes one drawing at a time. Using ${f.name}.`);
    void load(f);
  };
  setFilesHandler(intake);

  const list = (items: string[]) => h("ul", {}, ...items.map((t) => h("li", { text: t })));
  const el = h("div", { class: "view dxf" },
    h("h1", { text: "DXF to PDF", attrs: { tabindex: -1, "data-testid": "view-heading" } }),
    h("p", { class: "cad__lede", text: "Turn a DXF drawing into a PDF sheet at the scale you choose, with the layers you pick. The drawing is read on this device; nothing is uploaded." }),
    dropzone({ compact: true, title: "Drop a DXF drawing", hint: "Text (ASCII) DXF from AutoCAD R12 to today. One drawing at a time.", label: "Choose a DXF file", accept: ".dxf" }),
    summary, warns, opts, resultBox, bar,
    h("details", { class: "dxf__support", attrs: { "data-testid": "dxf-support" } },
      h("summary", { text: "What DXF to PDF can and can't draw yet" }),
      h("h2", { class: "dxf__subh", text: "Drawn" }), list(DXF_SUPPORT.yes),
      h("h2", { class: "dxf__subh", text: "Not drawn yet" }), list(DXF_SUPPORT.no),
      h("p", {}, "Have a DWG or Revit file? ", h("a", { href: "#/cad", text: "See how to export it" }), ".")));

  const handed = takeCad().filter((f) => /\.dxf$/i.test(f.name)); // a DXF dropped on the CAD & BIM page
  if (handed.length) intake(handed);
  update();
  return { el, destroy: () => { job?.abort(); prev?.dispose(); setFilesHandler(() => undefined); } }; // a drop on the next page must not reach this one
}

/** The worker's own sentence for files it can't read (DxfError text, kept by the RPC), or a plain fallback. */
const messageOf = (e: unknown) => (e instanceof PdfError ? e.message : "Something went wrong while making the PDF. Try again, or try another drawing.");
