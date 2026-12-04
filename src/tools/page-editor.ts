// Pages: one page-grid editor (reorder, turn, delete, keep only some, insert blank pages, find blank pages) from one PDF or several.
import { renderThumb } from "../core/render";
import { store } from "../core/store";
import { inkRatio, isBlank, type Sensitivity } from "../ops/blank";
import { announce, h, plural } from "../ui/dom";
import { radioGroup } from "../ui/fields";
import { insertAfterSelected } from "../ui/gridlogic";
import { blankAfter } from "../ui/pagegrid";
import { assemble, base, pdfLossWarnings } from "./pagehelp";
import { presetOf } from "./aliases";
import { part } from "./parts";
import type { Ctx, ToolDef } from "./types";

export const DO = ["rotate", "extract", "blank", "find-blank"] as const;
const SCAN_WIDTH = 160;

const ui = (ctx: Ctx) => part(ctx, "pages", () => {
  const preset = presetOf(ctx.params, "do", DO, "");
  const btn = (text: string, testid: string, fn: () => void) => h("button", { class: "hs-btn hs-btn--secondary pg-bar__btn", type: "button", text, attrs: { "data-testid": testid }, on: { click: fn } });
  const save = radioGroup({ name: "pg-save", legend: "Save", value: preset === "extract" ? "selected" : "all", testid: (v) => `pg-save-${v}`, onChange: () => ctx.refresh(), options: [["all", "Every page, as arranged"], ["selected", "Only the selected pages"]] });
  const level = radioGroup({ name: "blank", legend: "How empty counts as blank", value: "normal", testid: (v) => `blank-${v}`, onChange: () => select(ctx), options: [["strict", "Strict"], ["normal", "Normal"], ["loose", "Loose"]] });
  const status = h("p", { class: "field__hint", attrs: { "data-testid": "blank-status", "aria-live": "polite" } });
  const tools = h("div", { class: "pg-bar", attrs: { role: "toolbar", "aria-label": "Page edits" } },
    btn("Keep only selected", "pg-keep", () => keepOnly(ctx)),
    btn("Insert blank page", "pg-insert-blank", () => insertBlank(ctx)),
    btn("Find blank pages", "pg-find-blank", () => void scan(ctx)));
  return {
    preset, save, level, status, root: h("div", { class: "pgedit" }, save.el, tools, level.el, status,
      h("p", { class: "field__hint", text: "Select pages with a click while Select is on, Ctrl or Shift click, or Ctrl+A. R turns the selected pages right, Shift+R left, Delete removes them." })),
    /** Ink share per page of each scanned file, by file id. */
    ratios: new Map<number, number[]>(), scanning: false, ran: "",
  };
});

const chosen = (ctx: Ctx) => (ui(ctx).save.value() === "selected" ? ctx.items.filter((p) => p.selected) : ctx.items);
const edited = (ctx: Ctx, items: typeof ctx.items) => { ctx.items = items; ctx.dirty = true; ctx.syncGrid(); ctx.refresh(); };

function keepOnly(ctx: Ctx) {
  const n = ctx.items.filter((p) => p.selected).length;
  if (!n) return void announce("Select the pages to keep first.");
  edited(ctx, ctx.items.filter((p) => p.selected));
  announce(`Kept ${plural(n, "page")}.`);
}

function insertBlank(ctx: Ctx) {
  const any = ctx.items.some((p) => p.selected);
  edited(ctx, insertAfterSelected(ctx.items, (p) => p.selected, blankAfter));
  announce(any ? "Blank pages added after the selected pages." : "A blank page was added at the end.");
}

/** Marks the blank-looking pages of the scanned files as selected, so Delete takes them out. */
function select(ctx: Ctx) {
  const u = ui(ctx);
  const s = u.level.value() as Sensitivity;
  let n = 0;
  for (const p of ctx.items) {
    p.selected = !p.blank && isBlank(u.ratios.get(p.file.id)?.[p.page - 1] ?? 1, s);
    if (p.selected) n++;
  }
  ctx.syncGrid();
  if (u.ratios.size) u.status.textContent = n ? `${plural(n, "blank page")} selected. Delete them, or keep only the rest.` : "No blank pages found. Try a looser setting.";
  ctx.refresh();
}

async function scan(ctx: Ctx) {
  const u = ui(ctx);
  if (u.scanning) return;
  u.scanning = true;
  try {
    const canvas = h("canvas", { attrs: { "aria-hidden": "true" } });
    for (const f of new Set(ctx.items.map((p) => p.file))) {
      if (u.ratios.has(f.id)) continue;
      const doc = await store.doc(f);
      const ratios: number[] = [];
      for (let i = 1; i <= f.info!.pageCount; i++) {
        u.status.textContent = `Checking page ${i} of ${f.info!.pageCount}`;
        await renderThumb(doc, i, 0, canvas, SCAN_WIDTH).done;
        ratios.push(inkRatio(canvas.getContext("2d", { willReadFrequently: true })!.getImageData(0, 0, canvas.width, canvas.height).data));
      }
      u.ratios.set(f.id, ratios);
    }
    select(ctx);
  } catch { u.status.textContent = "This PDF could not be checked."; } finally { u.scanning = false; }
}

export const pages: ToolDef = {
  id: "pages", title: "Pages", heading: "Edit pages", group: "Pages and files",
  blurb: "Reorder, rotate, extract, add or remove pages.",
  lede: "Reorder, rotate, extract, add or remove pages.",
  next: ["compress", "password", "page-numbers", "watermark", "sign"],
  accepts: "pdfs", grid: true,
  options: (ctx) => ui(ctx).root,
  sync(ctx) {
    const u = ui(ctx);
    u.root.hidden = !ctx.items.length;
    const key = ctx.files.map((f) => f.id).join();
    if (u.preset === "find-blank" && ctx.items.length && key !== u.ran) { u.ran = key; void scan(ctx); }
  },
  warnings: pdfLossWarnings,
  ready: (ctx) => chosen(ctx).some((p) => !p.blank),
  whyDisabled: (ctx) => (!ctx.items.length ? "Add a PDF first." : "Select at least one page, or save every page."),
  primaryLabel: () => "Save pages",
  summary: (ctx) => `${plural(chosen(ctx).length, "page")} saved.`,
  run: (ctx) => assemble(ctx, chosen(ctx), `${base(ctx.file!.name)}-pages.pdf`),
};
