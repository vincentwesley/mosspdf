// Placeholder: the Phase 1 builder replaces this with the real tool (see docs/V3-PLAN.md). It keeps the route, search row and build working.
import { h } from "../ui/dom";
import type { ToolDef } from "./types";

export const convert: ToolDef = {
  id: "convert", title: "Convert PDF to…", heading: "Convert a PDF", group: "Convert",
  blurb: "Word, Excel, PowerPoint, Markdown, text or images.",
  lede: "Turn a PDF into Word, Excel, PowerPoint, Markdown, text or pictures.",
  next: [],
  accepts: "pdf",
  options: () => h("p", { class: "field__hint", text: "Being rebuilt. Use the other tools for now." }),
};
