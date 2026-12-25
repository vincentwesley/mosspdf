import type { NumberPosition, PageNumberOptions } from "../ops/stamp";
import { presetOf } from "./aliases";
import { PdfError, type OpResult } from "../ops/types";
import { affixError, BATES_MAX_DIGITS, batesCsv, batesFormat, batesRanges, batesText, rangeName, safeName, span, type BatesOpts, type BatesRange } from "../core/bates";
import { store, type LoadedFile } from "../core/store";
import { h } from "../ui/dom";
import { badChars, ZH_HINT, zhWouldHelp } from "../core/winansi";
import { checkField, cjkNote, numberField, radioGroup, textField } from "../ui/fields";
import { pdfLossWarnings } from "./pagehelp";
import { pageChoice } from "./pagesel";
import type { Ctx, ToolDef } from "./types";

const POSITIONS: [NumberPosition, string][] = [
  ["top-left", "Top left"], ["top-center", "Top middle"], ["top-right", "Top right"],
  ["bottom-left", "Bottom left"], ["bottom-center", "Bottom middle"], ["bottom-right", "Bottom right"],
];
const FORMATS: [string, (total: number) => string][] = [
  ["{n}", () => "1"], ["Page {n}", () => "Page 1"], ["Page {n} of {total}", (t) => `Page 1 of ${t}`], ["{n} / {total}", (t) => `1 / ${t}`],
];

/** Six-way picker drawn as a little page: one native radio per spot, so arrow keys and screen readers work. */
function positionPicker(onChange: () => void) {
  const el = h("fieldset", { class: "radios pos" }, h("legend", { text: "Where on the page" }));
  const grid = h("div", { class: "pos__page", attrs: { "data-testid": "position" } });
  const radios = POSITIONS.map(([v, label]) => {
    const r = h("input", { type: "radio", class: "pos__radio", attrs: { name: "position", value: v, "data-testid": `pos-${v}` } });
    r.checked = v === "bottom-center";
    r.addEventListener("change", onChange);
    const cell = h("label", { class: `pos__cell pos__cell--${v}` }, r, h("span", { class: "sr-only", text: label }), h("span", { class: "pos__dot", attrs: { "aria-hidden": "true" } }));
    return [r, cell] as const;
  });
  grid.append(...radios.map(([, c]) => c));
  el.append(grid);
  return {
    el,
    value: () => (radios.find(([r]) => r.checked)?.[0].value ?? "bottom-center") as NumberPosition,
    set: (v: NumberPosition) => radios.forEach(([r]) => { r.checked = r.value === v; }),
  };
}

/** The last Bates run, for the index and the result line. */
interface BatesRun { b: BatesOpts; ranges: BatesRange[]; names: string[]; saved: string[] }

const ui = (ctx: Ctx) => ctx.local(() => ({
  // "What to print": page numbers (as before) or Bates numbers that carry on across files (docs/bates-plan.md, D45).
  kind: radioGroup({
    name: "pn-kind", legend: "What to print", value: presetOf(ctx.params, "do", ["page", "bates"], "page"), testid: (v) => `kind-${v}`,
    options: [["page", "Page numbers or a header", "1, Page 1 of 3, or a line of your own text."], ["bates", "Bates numbers", "ABC000001 and on, counting on across several files."]],
    onChange: (v) => { const u = ui(ctx); if (v === "bates" && u.position.value() === "bottom-center") u.position.set("bottom-right"); ctx.refresh(); },
  }),
  position: positionPicker(() => ctx.refresh()),
  format: radioGroup({ name: "pn-format", legend: "Numbering style", value: "{n}", testid: (v) => `format-${v}`, options: FORMATS.map(([v, f]) => [v, f(0)]), onChange: (v) => { ui(ctx).text.input.value = v; ctx.refresh(); } }),
  text: textField({ id: "pn-text", label: "Custom text", value: "{n}", placeholder: "Page {n} of {total}", testid: "text-input", msgTestId: "text-msg", reserve: true, onInput: () => ctx.refresh() }),
  prefix: textField({ id: "pn-prefix", label: "Prefix", value: "", placeholder: "ABC", testid: "bates-prefix", msgTestId: "bates-prefix-msg", reserve: true, onInput: () => ctx.refresh() }),
  digits: numberField({ id: "pn-digits", label: "Digits", value: 6, min: 1, max: BATES_MAX_DIGITS, step: 1, testid: "bates-digits", onInput: () => ctx.refresh() }),
  suffix: textField({ id: "pn-suffix", label: "Suffix (optional)", value: "", placeholder: "-CONF", testid: "bates-suffix", msgTestId: "bates-suffix-msg", reserve: true, onInput: () => ctx.refresh() }),
  sample: h("p", { class: "bates__sample", attrs: { "data-testid": "bates-sample", "aria-live": "polite" } }),
  rename: checkField({ id: "pn-rename", label: "Name each file by its numbers", testid: "bates-rename", onChange: () => ctx.refresh() }),
  index: checkField({ id: "pn-index", label: "Add an index of the numbers (.csv)", checked: true, testid: "bates-index", onChange: () => ctx.refresh() }),
  margin: numberField({ id: "pn-margin", label: "Margin (mm)", value: 12.7, min: 0, max: 100, step: 0.1, decimal: true, testid: "margin-input", onInput: () => ctx.refresh() }),
  mirror: checkField({ id: "pn-mirror", label: "Mirror on even pages", testid: "mirror-check", onChange: () => ctx.refresh() }),
  start: numberField({ id: "pn-start", label: "Start counting at", value: 1, min: 0, step: 1, testid: "start-input", onInput: () => ctx.refresh() }),
  size: numberField({ id: "pn-size", label: "Text size (pt)", value: 12, min: 6, max: 48, step: 1, testid: "size-input", onInput: () => ctx.refresh() }),
  pages: pageChoice(ctx, "pn", true),
  last: null as BatesRun | null,
}));

const isBates = (ctx: Ctx) => ui(ctx).kind.value() === "bates";
/** PDFs in the list that aren't ready (locked, broken, still loading): Bates numbers count every file, so these hold the run. */
const notReady = () => store.files.filter((f) => f.kind === "pdf" && f.status !== "ready");

function batesOpts(ctx: Ctx): BatesOpts {
  const u = ui(ctx);
  return { prefix: u.prefix.input.value, suffix: u.suffix.input.value, digits: Number(u.digits.input.value), start: Number(u.start.input.value) };
}
/** Ranges for the whole list (the batch, or the files shown), in list order. Null when a file's page choice doesn't fit it. */
function rangesFor(ctx: Ctx, files: readonly LoadedFile[], start: number): BatesRange[] | null {
  const u = ui(ctx);
  const counts: number[] = [];
  for (const f of files) {
    const sel = u.pages.read(f.info?.pageCount);
    if (!sel) return null;
    counts.push(sel.pages.length);
  }
  return batesRanges(counts, start);
}

function plan(ctx: Ctx) {
  const u = ui(ctx);
  const bates = isBates(ctx);
  const sel = u.pages.read(ctx.file?.info?.pageCount);
  const start = Number(u.start.input.value);
  const size = Number(u.size.input.value);
  const startOk = Number.isInteger(start) && start >= 0 && u.start.input.value !== "";
  const sizeOk = size >= 6 && size <= 48;
  const b = batesOpts(ctx);
  const text = bates ? batesFormat(b) : u.text.input.value;
  const bad = badChars(bates ? b.prefix + b.suffix : text);
  const margin = Number(u.margin.input.value);
  const marginOk = u.margin.input.value !== "" && margin >= 0 && margin <= 100;
  const digitsOk = !bates || (Number.isInteger(b.digits) && b.digits >= 1 && b.digits <= BATES_MAX_DIGITS);
  const affixOk = !bates || (!affixError(b.prefix) && !affixError(b.suffix));
  const held = bates ? notReady() : [];
  return { bates, sel, start, size, startOk, sizeOk, text, bad, margin, marginOk, digitsOk, affixOk, held, b };
}

const badMsg = (bad: string[]) => `These characters cannot be used yet: ${bad.map((c) => `"${c}"`).join(" ")}. Use Latin, Greek or Cyrillic letters, digits and basic punctuation.${zhWouldHelp(bad) ? ZH_HINT : ""}`;

export const pageNumbers: ToolDef = {
  id: "page-numbers", title: "Page numbers and headers", heading: "Add page numbers or a header", group: "Edit",
  blurb: "Number pages, add a header or footer.",
  lede: "Print a number or a line of text on each page. Type {n} where the page number goes, {total} for the number of pages, {date} for today and {file} for the file name.",
  how: "Add a PDF, choose where the number goes, then save the numbered copy.",
  next: ["compress", "password", "watermark", "sign"],
  accepts: "pdf", batch: true,
  options(ctx) {
    const u = ui(ctx);
    if (isBates(ctx) && u.position.value() === "bottom-center") u.position.set("bottom-right"); // opened by a link (?do=bates): same start as the switch
    const bates = h("div", { class: "bates", attrs: { "data-testid": "bates-opts" } },
      h("div", { class: "bates__row" }, u.prefix.el, u.digits.el, u.suffix.el),
      u.sample,
      h("p", { class: "field__hint", text: "With several files, the numbers carry on from one file to the next, in the order of the file list. In a workflow, each file starts again." }),
      u.rename.el, u.index.el);
    return h("div", { class: "stampopts" }, u.kind.el, u.position.el, u.format.el, u.text.el, bates, u.start.el, u.size.el, u.margin.el, u.mirror.el, u.pages.el);
  },
  sync(ctx) {
    const u = ui(ctx);
    const p = plan(ctx);
    u.format.el.hidden = u.text.el.hidden = p.bates;
    const box = u.sample.parentElement;
    if (box) box.hidden = !p.bates;
    u.index.el.hidden = ctx.files.length < 2;
    const total = p.sel ? p.start + p.sel.pages.length - 1 : 0;
    FORMATS.forEach(([v, f]) => u.format.setLabel(v, f(total || 1)));
    if (p.bates) {
      const pe = affixError(p.b.prefix), se = affixError(p.b.suffix);
      const badP = badChars(p.b.prefix), badS = badChars(p.b.suffix);
      u.prefix.setMessage(pe || (badP.length ? badMsg(badP) : ""), !!pe || badP.length > 0);
      u.suffix.setMessage(se || (badS.length ? badMsg(badS) : ""), !!se || badS.length > 0);
      cjkNote(u.prefix, zhWouldHelp(badP));
      u.digits.setError(p.digitsOk ? null : `Use 1 to ${BATES_MAX_DIGITS}.`);
      const rs = p.startOk && p.digitsOk ? rangesFor(ctx, ctx.files, p.start) : null;
      const sp = rs && span(rs);
      u.sample.textContent = !p.startOk || !p.digitsOk ? "" : sp
        ? `${ctx.files.length > 1 ? `${ctx.files.length} files: ` : ""}${batesText(p.b, sp.first)} to ${batesText(p.b, sp.last)}`
        : `First page: ${batesText(p.b, p.start)}`;
    } else {
      u.text.setMessage(p.bad.length ? badMsg(p.bad) : p.text.trim() ? "" : "Type the text to print on each page.", p.bad.length > 0);
      cjkNote(u.text, zhWouldHelp(p.bad));
    }
    u.margin.setError(p.marginOk ? null : "Use 0 to 100 mm.");
    u.start.setError(p.startOk ? null : "Use a whole number, 0 or more.");
    u.size.setError(p.sizeOk ? null : "Use a size from 6 to 48.");
  },
  warnings: pdfLossWarnings,
  ready(ctx) {
    const p = plan(ctx);
    const fits = !p.bates || (p.startOk && !!rangesFor(ctx, ctx.files, p.start));
    return !!ctx.file && !!p.sel && fits && p.startOk && p.sizeOk && p.marginOk && p.digitsOk && p.affixOk && !!p.text.trim() && !p.bad.length && !p.held.length;
  },
  whyDisabled(ctx) {
    if (!ctx.file) return "Add a PDF first.";
    const p = plan(ctx);
    const locked = p.held.find((f) => f.status !== "loading");
    if (locked) return `Unlock or remove ${locked.name} first: Bates numbers count every file.`;
    if (p.held.length) return "Wait for every file to finish loading.";
    if (p.bates && p.sel && p.startOk && !rangesFor(ctx, ctx.files, p.start)) return "The pages you chose don't fit every file.";
    return p.bates && !p.affixOk ? "Check the prefix and suffix." : !p.text.trim() ? "Type the text to print on each page." : p.bad.length ? "Remove the characters that can't be used." : !p.sel ? "Choose which pages to number." : "Check the settings above.";
  },
  primaryLabel: (ctx) => (isBates(ctx) ? "Add Bates numbers" : "Add page numbers"),
  batchStrict: (ctx) => isBates(ctx),
  summary(ctx) {
    const r = ui(ctx).last;
    if (!isBates(ctx) || !r) return "";
    const sp = span(r.ranges);
    if (!sp) return "";
    const grew = String(sp.last).length > r.b.digits ? ` The last numbers need more than ${r.b.digits} digits, so they are longer.` : "";
    return `Numbered ${batesText(r.b, sp.first)} to ${batesText(r.b, sp.last)}${r.names.length > 1 ? ` across ${r.names.length} files` : ""}.${grew}`;
  },
  afterBatch(ctx, results) {
    const u = ui(ctx);
    const r = u.last;
    if (!isBates(ctx) || !r || !u.index.input.checked) return [];
    const rows = r.names.map((file, i) => {
      const x = r.ranges[i];
      return { file, saved: results[i]?.name ?? r.saved[i] ?? "", first: x.pages ? batesText(r.b, x.first) : "", last: x.pages ? batesText(r.b, x.last) : "", pages: x.pages };
    });
    return [{ bytes: new TextEncoder().encode(batesCsv(rows)), name: `${safeName(r.b.prefix || "bates")}-index.csv`, warnings: [] }];
  },
  async run(ctx) {
    const u = ui(ctx);
    const p = plan(ctx);
    const base = { position: u.position.value(), allowPlain: true, margin: (p.margin * 72) / 25.4, mirror: u.mirror.input.checked, fontSize: p.size };
    if (!p.bates) {
      u.last = null;
      const options: PageNumberOptions = { ...base, format: p.text, startAt: p.start, pages: p.sel!.all ? undefined : p.sel!.pages };
      return [await ctx.call<OpResult>("addPageNumbers", { file: ctx.input(ctx.file!), options, o: { producerCredit: ctx.producerCredit } })];
    }
    // Bates: this file counts on from the pages numbered in the files before it; {total} is the last number of the whole set.
    const files = ctx.batch?.files ?? [ctx.file!];
    const at = ctx.batch?.index ?? 0;
    if (at === 0 || !u.last) u.last = { b: p.b, ranges: [], names: files.map((f) => f.name), saved: [] };
    const ranges = rangesFor(ctx, files, p.start);
    const r = ranges?.[at];
    if (!ranges || !r || !p.sel) throw new PdfError("unsupported", `The pages you chose don't fit ${ctx.file!.name}. Change Pages and try again.`, ctx.file!.name);
    u.last.ranges = ranges;
    const lastNumber = span(ranges)?.last ?? p.start;
    const options: PageNumberOptions = { ...base, format: p.text, pad: p.b.digits, startAt: r.first, lastNumber, pages: p.sel.all ? undefined : p.sel.pages };
    const res = await ctx.call<OpResult>("addPageNumbers", { file: ctx.input(ctx.file!), options, o: { producerCredit: ctx.producerCredit } });
    const named = u.rename.input.checked ? rangeName(p.b, r) : null;
    if (named) res.name = named;
    u.last.saved[at] = res.name;
    return [res];
  },
};
