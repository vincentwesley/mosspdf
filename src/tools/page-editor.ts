// Placeholder: the Phase 1 builder replaces this with the real tool (see docs/V3-PLAN.md). It keeps the route, search row and build working.
import { h } from "../ui/dom";
import type { ToolDef } from "./types";

export const pages: ToolDef = {
  id: "pages", title: "Pages", heading: "Edit pages", group: "Pages and files",
  blurb: "Reorder, rotate, extract, add or remove pages.",
  lede: "Reorder, rotate, extract, add or remove pages.",
  next: ["compress", "password", "page-numbers", "watermark", "sign"],
  accepts: "pdf",
  options: () => h("p", { class: "field__hint", text: "Being rebuilt. Use the other tools for now." }),
};
