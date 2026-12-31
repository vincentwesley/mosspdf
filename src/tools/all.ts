// The code of every tool, one chunk. Loaded by main.ts before the seal so nothing is fetched afterwards (D25).
import "../ui/icondata";
import { merge } from "./merge";
import { split } from "./split";
import { convert } from "./convert";
import { password } from "./password";
import { pages } from "./page-editor";
import { imagesToPdf } from "./images-to-pdf";
import { compress } from "./compress";
import { pageNumbers } from "./page-numbers";
import { watermark } from "./watermark";
import { metadata } from "./metadata";
import { safetyScan } from "./safety-scan";
import { repair } from "./repair";
import { fill } from "./fill";
import { createFormTool } from "./create-form";
import { sign } from "./sign";
import { ocr } from "./ocr";
import { redact } from "./redact";
import { photo } from "./photo";
import { compare } from "./compare";
import { wfEmail } from "./wf-email";
import { wfShare } from "./wf-share";
import { wfApply } from "./wf-apply";
import { a11yCheck } from "./a11y-check";
import { verify } from "./verify";
import { edit } from "./edit";
import { find } from "./find";
import { read } from "./read";
import { scan } from "./scan";
import { docToPdf } from "./doc-to-pdf";
import { rotate } from "./rotate";
import { crop } from "./crop";
import { nup } from "./nup";
import { addPages } from "./add-pages";
import { flatten } from "./flatten";
import { bookmarks } from "./bookmarks";
import { extractImagesTool } from "./extract-images";
import { registerSaved, registry, wfCustom } from "./wf-custom";
import type { ToolDef } from "./types";
export { trySample } from "../ui/samples";
export { workspace } from "../ui/workspace"; // tool-page shell: only needed once a tool opens, so it rides with the tools (D25)

export const DEFS: ToolDef[] = [convert, password, pages, wfEmail, wfShare, wfApply, wfCustom, merge, split, imagesToPdf, scan, docToPdf, compress, pageNumbers, watermark, metadata, safetyScan, repair, fill, createFormTool, sign, ocr, redact, photo, compare, a11yCheck, verify, edit, read, find, rotate, crop, nup, addPages, flatten, bookmarks, extractImagesTool];

DEFS.forEach((d) => registry.set(d.id, d));
/** The router reads this map; saved workflows join it. */
export const defs = registry;
/** Route ids of the workflows saved on this device. */
export const SAVED = registerSaved();
