// Placeholder: the Phase 1 builder replaces this with the real tool (see docs/V3-PLAN.md). It keeps the route, search row and build working.
import { h } from "../ui/dom";
import type { ToolDef } from "./types";

export const password: ToolDef = {
  id: "password", title: "Password", heading: "Add or remove a password", group: "Protect",
  blurb: "Add a password to a PDF, or remove one.",
  lede: "Lock a PDF with a password, or unlock one you have the password for.",
  next: [],
  accepts: "pdf",
  options: () => h("p", { class: "field__hint", text: "Being rebuilt. Use the other tools for now." }),
};
