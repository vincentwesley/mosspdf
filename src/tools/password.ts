import { delegate } from "./parts";
import { protect } from "./protect";
import type { ToolDef } from "./types";
import { unprotect } from "./unprotect";

export const password: ToolDef = {
  id: "password", title: "Password", heading: "Add or remove a password", group: "Protect",
  blurb: "Add a password to a PDF, or remove one.",
  lede: "Lock a PDF with a password, or unlock one you have the password for.",
  next: ["compress", "pages", "sign", "page-numbers", "watermark"],
  accepts: "pdf", batch: true,
  ...delegate({ id: "pw-do", legend: "What to do", param: "do", idle: "Add a PDF first.", parts: [protect, unprotect] }),
};
