import { ops } from "../core/store";
import { h } from "../ui/dom";
import { checkField } from "../ui/fields";
import { assemble, pdfLossWarnings } from "./pagehelp";
import type { Ctx, ToolDef } from "./types";

const ui = (ctx: Ctx) => ctx.local(() => ({
  bar: h("div", { class: "mergebar" }),
  marks: checkField({ id: "merge-marks", label: "Add a bookmark for each file", checked: true, testid: "merge-bookmarks" }),
  toggle: h("button", { class: "hs-btn hs-btn--secondary", type: "button", attrs: { "aria-expanded": "false", "data-testid": "edit-pages" }, on: { click: () => ctx.setPagesOpen(!ctx.pagesOpen) } }),
}));

export const merge: ToolDef = {
  id: "merge", title: "Merge", heading: "Merge PDFs", group: "Pages and files",
  blurb: "Combine PDFs into one.",
  lede: "Put your PDFs in the order you want, then combine them into one file.",
  how: "Add two or more PDFs, put them in order, then merge them into one file.",
  accepts: "pdfs", grid: { showFile: true, open: false },
  next: ["sign", "compress", "password", "page-numbers", "watermark"],
  options(ctx) {
    const { bar, toggle, marks } = ui(ctx);
    bar.append(toggle);
    return h("div", { class: "split" }, h("p", { class: "opts__hint", text: "Use the arrows or drag the handle to put the files in order." }), marks.el, bar);
  },
  sync(ctx) {
    const { bar, toggle, marks } = ui(ctx);
    marks.el.hidden = ctx.pagesOpen && ctx.dirty; // an edited page list is built by assemble, which writes no bookmarks
    bar.hidden = ctx.files.length < 2;
    toggle.textContent = ctx.pagesOpen ? "Hide pages" : "Edit pages";
    toggle.setAttribute("aria-expanded", String(ctx.pagesOpen));
  },
  warnings: pdfLossWarnings,
  ready: (ctx) => ctx.files.length >= 2,
  whyDisabled: (ctx) => (ctx.files.length ? "Add at least one more PDF." : "Add at least two PDFs."),
  primaryLabel: (ctx) => (ctx.files.length >= 2 ? `Merge ${ctx.files.length} PDFs` : "Merge PDFs"),
  run: (ctx) => (ctx.pagesOpen && ctx.dirty ? assemble(ctx, ctx.items, "merged.pdf") : ops.merge(ctx.files, ctx.o, ui(ctx).marks.input.checked).then((r) => [r])),
};
