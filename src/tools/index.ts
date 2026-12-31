// Every tool, in home order. Home, palette and routing use only this light list (D25); the code of each tool loads in `tools/all.ts`
// (one chunk), which main.ts preloads before the seal. Adding a tool: create src/tools/<id>.ts exporting a ToolDef, import it in all.ts,
// and add its row here (tests/tools-meta.test.ts checks the rows match).
import { routeOf } from "../core/ocrlangs";
import { resolveAlias } from "./aliases";
import { GROUPS, type GroupName, type ToolDef } from "./types";

/** One row of the light registry. `hidden`: routable and usable as a workflow step but not listed on home or in the palette. `aka`: extra search terms (old tool names, synonyms).
 *  `remember: false`: the tool opts out of last-used settings memory. */
export type ToolMeta = Pick<ToolDef, "id" | "title" | "blurb" | "group" | "next"> & { hidden?: true; aka?: string[]; remember?: false };

// The old ids (organize, extract, remove-blank, pdf-to-*, protect, unprotect) are gone: src/tools/aliases.ts sends their routes to pages, convert and password.
export const TOOLS: ToolMeta[] = [
  { id: "merge", title: "Merge", blurb: "Combine PDFs into one.", group: "Pages and files", aka: ["combine", "join", "append"], next: ["sign", "compress", "password", "page-numbers", "watermark"] },
  { id: "split", title: "Split", blurb: "Cut a PDF into parts.", group: "Pages and files", aka: ["divide", "separate", "cut"] },
  { id: "pages", title: "Pages", blurb: "Reorder, rotate, extract, add or remove pages.", group: "Pages and files", aka: ["Organize pages", "Rotate PDF", "Extract pages", "Add blank pages", "Remove blank pages", "delete pages", "reorder", "turn", "insert"], next: ["compress", "password", "page-numbers", "watermark", "sign"] },
  { id: "nup", title: "Pages per sheet", blurb: "Put 2 or 4 pages on each sheet, or make a booklet.", group: "Pages and files", aka: ["booklet", "n-up", "handout"], next: ["compress", "password", "watermark", "sign"] },
  { id: "find", title: "Search many PDFs", blurb: "Find a word across a whole folder.", group: "Pages and files", aka: ["search folder", "find in files", "search all", "grep"], remember: false, next: [] },
  { id: "images-to-pdf", title: "Images to PDF", blurb: "Turn JPG, PNG or WebP pictures into one PDF.", group: "Convert", aka: ["jpg to pdf", "png to pdf", "photos to pdf"], next: ["compress", "pages", "merge", "page-numbers", "password"] },
  { id: "scan", title: "Scan to PDF", blurb: "Turn photos of pages into a clean PDF.", group: "Convert", aka: ["phone scan", "document scanner", "camera"], next: ["ocr", "compress", "pages", "password", "sign"] },
  { id: "doc-to-pdf", title: "Document to PDF", blurb: "Word, web pages, ebooks or Markdown to PDF.", group: "Convert", aka: ["word to pdf", "docx to pdf", "html to pdf", "epub to pdf", "markdown to pdf"], next: ["compress", "page-numbers", "password", "sign"] },
  { id: "convert", title: "Convert PDF to…", blurb: "Word, Excel, PowerPoint, Markdown, text or images.", group: "Convert", aka: ["PDF to Word", "PDF to Excel", "PDF to PowerPoint", "PDF to Markdown", "PDF to text", "PDF to images", "docx", "xlsx", "pptx", "jpg", "png"], next: [] },
  { id: "extract-images", title: "Extract images", blurb: "Save the pictures inside a PDF.", group: "Convert", next: [] },
  { id: "edit", title: "Edit PDF", blurb: "Change the text, add more, highlight.", group: "Edit", aka: ["change text", "correct a typo", "annotate", "highlight", "draw", "type on pdf"], next: ["sign", "compress", "password", "page-numbers"] },
  { id: "read", title: "Read and annotate", blurb: "Find words, highlight, add notes and draw.", group: "Edit", aka: ["reader", "viewer", "comment", "sticky note", "underline", "search pdf"], next: ["flatten", "compress", "password", "sign"] },
  { id: "page-numbers", title: "Page numbers and headers", blurb: "Number pages, add a header or footer.", group: "Edit", aka: ["header", "footer", "bates", "numbering"], next: ["compress", "password", "watermark", "sign"] },
  { id: "watermark", title: "Watermark", blurb: "Stamp text on every page.", group: "Edit", aka: ["stamp", "draft", "confidential"], next: ["compress", "password", "sign", "page-numbers"] },
  { id: "crop", title: "Crop PDF", blurb: "Trim the edges of pages.", group: "Edit", aka: ["trim", "margins"], next: ["compress", "redact", "page-numbers", "watermark", "password"] },
  { id: "bookmarks", title: "Bookmarks", blurb: "Add, rename or remove the bookmarks list.", group: "Edit", aka: ["outline", "table of contents"], next: ["compress", "password", "page-numbers", "pages", "watermark"] },
  { id: "metadata", title: "Metadata", blurb: "Edit title, author and other details.", group: "Edit", aka: ["properties", "author", "title"], next: ["compress", "password", "page-numbers"] },
  { id: "fill", title: "Fill forms", blurb: "Fill in a PDF form.", group: "Fill and sign", aka: ["form", "fillable"], next: ["sign", "flatten", "compress", "password"] },
  { id: "create-form", title: "Create form", blurb: "Add fields people can fill in.", group: "Fill and sign", aka: ["fillable form", "make form"], next: ["fill", "password", "compress"] },
  { id: "sign", title: "Sign", blurb: "Add your signature.", group: "Fill and sign", aka: ["e-sign", "signature", "initial"], remember: false, next: ["flatten", "compress", "password"] },
  { id: "verify", title: "Check signatures", blurb: "See who signed and if it changed.", group: "Fill and sign", aka: ["verify signature", "digital signature", "certificate"], next: [] },
  { id: "flatten", title: "Flatten PDF", blurb: "Make form fields and notes part of the page.", group: "Fill and sign", aka: ["lock fields", "bake in"], next: ["compress", "password", "sign", "page-numbers", "watermark"] },
  { id: "password", title: "Password", blurb: "Add a password to a PDF, or remove one.", group: "Protect", aka: ["Add password", "Remove password", "Protect", "Unlock", "Unprotect", "encrypt", "decrypt", "lock"], remember: false, next: ["compress", "pages", "sign"] },
  { id: "redact", title: "Redact", blurb: "Remove text, not just cover it.", group: "Protect", aka: ["black out", "censor", "hide text"], remember: false, next: ["compress", "password", "watermark"] },
  { id: "photo", title: "Photo clean", blurb: "Strip location and details.", group: "Protect", aka: ["exif", "gps", "strip metadata"] },
  { id: "safety-scan", title: "Safety scan", blurb: "Check a PDF for risky parts.", group: "Protect", aka: ["virus", "malware", "javascript"], next: ["compress", "password", "sign"] },
  { id: "compress", title: "Compress", blurb: "Make a PDF smaller.", group: "Fix and check", aka: ["shrink", "reduce size", "smaller"], next: ["password", "sign", "watermark", "page-numbers", "pages"] },
  { id: "repair", title: "Repair", blurb: "Fix a damaged PDF.", group: "Fix and check", aka: ["fix", "corrupt", "recover"], next: ["compress", "pages", "ocr", "password", "page-numbers"] },
  { id: "ocr", title: "OCR", blurb: "Make scanned pages searchable.", group: "Fix and check", aka: ["scan", "searchable", "text recognition"], next: ["compress", "redact", "password"] },
  { id: "compare", title: "Compare", blurb: "Spot what changed.", group: "Fix and check", aka: ["diff", "changes"], next: ["compress", "password", "pages"] },
  { id: "a11y-check", title: "Accessibility check", blurb: "Basic check of screen-reader signals in a PDF.", group: "Fix and check", aka: ["accessible", "screen reader", "pdf/ua", "wcag"], next: [] },
  { id: "wf-email", title: "Small enough to email", blurb: "Shrink a PDF to fit an email.", group: "Workflows", next: ["password", "sign"] },
  { id: "wf-share", title: "Clean copy to share", blurb: "Clean a PDF before you send it.", group: "Workflows", next: ["compress", "password"] },
  { id: "wf-apply", title: "Job application pack", blurb: "Join your documents into one numbered PDF.", group: "Workflows", next: ["compress", "password", "sign"] },
  { id: "wf-custom", title: "My workflows", blurb: "Chain your own steps and reuse them.", group: "Workflows" },
  // Workflow steps (hidden, routes alias to "pages").
  { id: "rotate", title: "Rotate PDF", blurb: "Turn pages the right way up.", group: "Pages and files", hidden: true, next: ["pages", "compress", "page-numbers", "watermark", "password"] },
  { id: "add-pages", title: "Add blank pages", blurb: "Insert empty pages where you need them.", group: "Pages and files", hidden: true, next: ["pages", "page-numbers", "compress", "password"] },
];

export const toolById = (id: string): ToolMeta | undefined => TOOLS.find((t) => t.id === id);
/** Home map: every group that has a visible tool, in GROUPS order (Workflows last). Hidden tools are not listed. */
export const CATALOG: { name: GroupName; tools: ToolMeta[] }[] = GROUPS.map((name) => ({ name, tools: TOOLS.filter((t) => t.group === name && !t.hidden) })).filter((g) => g.tools.length);

const DEFAULT_NEXT = ["compress", "password", "page-numbers", "watermark", "pages"];
/** Tools to suggest after `tool` produced a PDF (its `next` list, else the default), never the tool itself. Old ids in `next` go through the aliases. */
export const nextTools = (tool: ToolMeta): ToolMeta[] => {
  const ids = (tool.next ?? DEFAULT_NEXT).map((id) => routeOf(resolveAlias(id)));
  return [...new Set(ids)].filter((id) => id !== tool.id).map(toolById).filter((t): t is ToolMeta => !!t).slice(0, 5);
};
