import type { OpResult } from "../ops/types";
import { h } from "../ui/dom";
import { radioGroup } from "../ui/fields";
import { base, pdfLossWarnings } from "./pagehelp";
import type { Ctx, ToolDef } from "./types";

const ui = (ctx: Ctx) => ctx.local(() => ({
  what: radioGroup({
    name: "flat", legend: "What to make part of the page", value: "forms", testid: (v) => `flat-${v}`, onChange: () => ctx.refresh(),
    options: [
      ["forms", "Forms", "Fill-in fields become plain text."],
      ["all", "Forms and annotations", "Also notes, highlights, stamps and drawings."],
    ],
  }),
}));

export const flatten: ToolDef = {
  id: "flatten", title: "Flatten PDF", heading: "Flatten a PDF", group: "Fill and sign",
  blurb: "Make form fields and notes part of the page.",
  lede: "Flatten makes form answers and notes part of the page, so they can no longer be edited. Your original is never changed.",
  how: "Add a PDF, then save a copy where form answers and notes are fixed in place.",
  accepts: "pdf", batch: true,
  next: ["compress", "password", "sign", "page-numbers", "watermark"],
  options: (ctx) => h("div", {}, ui(ctx).what.el),
  warnings: pdfLossWarnings,
  whyDisabled: () => "Add a PDF first.",
  primaryLabel: () => "Flatten PDF",
  async run(ctx) {
    const f = ctx.file!;
    const all = ui(ctx).what.value() === "all";
    const r = await ctx.call<OpResult>("flatten", { file: ctx.input(f), options: { forms: true, annotations: all }, o: { producerCredit: ctx.producerCredit } });
    return [{ ...r, name: `${base(f.name)}-flattened.pdf` }];
  },
};
