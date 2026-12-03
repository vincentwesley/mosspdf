// Every tool, in home order. Home, palette and routing use only this light list (D25); the code of each tool loads in `tools/all.ts`
// (one chunk), which main.ts preloads before the seal. Adding a tool: create src/tools/<id>.ts exporting a ToolDef, import it in all.ts,
// and add its row here (tests/tools-meta.test.ts checks the rows match).
import { routeOf } from "../core/ocrlangs";
import { resolveAlias } from "./aliases";
import { GROUPS, type GroupName, type ToolDef } from "./types";

/** One row of the light registry. `hidden`: routable and usable as a workflow step but not listed on home or in the palette. `aka`: extra search terms (old tool names, synonyms).
 *  `remember: false`: the tool opts out of last-used settings memory. */
export type ToolMeta = Pick<ToolDef, "id" | "title" | "blurb" | "group" | "next"> & { hidden?: true; aka?: string[]; remember?: false };

// Hidden rows with an old id (organize, extract, remove-blank, pdf-to-*, protect, unprotect) are legacy: their modules stay registered until the
// merged tools (pages, convert, password) absorb them. Users never reach them: src/tools/aliases.ts redirects their routes. Delete row + module together.
export const TOOLS: ToolMeta[] = [
  { id: "merge", title: "Merge", blurb: "Combine PDFs into one.", group: "Pages and files", aka: ["combine", "join", "append"], next: ["sign", "compress", "protect", "page-numbers", "watermark"] },
  { id: "split", title: "Split", blurb: "Cut a PDF into parts.", group: "Pages and files", aka: ["divide", "separate", "cut"] },
  { id: "pages", title: "Pages", blurb: "Reorder, rotate, extract, add or remove pages.", group: "Pages and files", aka: ["Organize pages", "Rotate PDF", "Extract pages", "Add blank pages", "Remove blank pages", "delete pages", "reorder", "turn", "insert"], next: ["compress", "password", "page-numbers", "watermark", "sign"] },
  { id: "nup", title: "Pages per sheet", blurb: "Put 2 or 4 pages on each sheet, or make a booklet.", group: "Pages and files", aka: ["booklet", "n-up", "handout"], next: ["compress", "protect"] },
  { id: "images-to-pdf", title: "Images to PDF", blurb: "Turn JPG, PNG or WebP pictures into one PDF.", group: "Convert", aka: ["jpg to pdf", "png to pdf", "photos to pdf"], next: ["sign", "compress", "protect", "page-numbers", "watermark"] },
  { id: "convert", title: "Convert PDF to…", blurb: "Word, Excel, PowerPoint, Markdown, text or images.", group: "Convert", aka: ["PDF to Word", "PDF to Excel", "PDF to PowerPoint", "PDF to Markdown", "PDF to text", "PDF to images", "docx", "xlsx", "pptx", "jpg", "png"], next: [] },
  { id: "extract-images", title: "Extract images", blurb: "Save the pictures inside a PDF.", group: "Convert", next: [] },
  { id: "edit", title: "Edit PDF", blurb: "Add text, highlights and shapes.", group: "Edit", aka: ["annotate", "highlight", "draw", "type on pdf"], next: ["sign", "compress", "protect"] },
  { id: "page-numbers", title: "Page numbers and headers", blurb: "Number pages, add a header or footer.", group: "Edit", aka: ["header", "footer", "bates", "numbering"], next: ["compress", "protect", "watermark", "sign"] },
  { id: "watermark", title: "Watermark", blurb: "Stamp text on every page.", group: "Edit", aka: ["stamp", "draft", "confidential"], next: ["compress", "protect", "sign"] },
  { id: "crop", title: "Crop PDF", blurb: "Trim the edges of pages.", group: "Edit", aka: ["trim", "margins"], next: ["compress", "redact", "page-numbers", "watermark", "protect"] },
  { id: "bookmarks", title: "Bookmarks", blurb: "Add, rename or remove the bookmarks list.", group: "Edit", aka: ["outline", "table of contents"], next: ["compress", "protect", "page-numbers", "organize", "watermark"] },
  { id: "metadata", title: "Metadata", blurb: "Edit title, author and details.", group: "Edit", aka: ["properties", "author", "title"], next: ["compress", "protect"] },
  { id: "fill", title: "Fill forms", blurb: "Fill in a PDF form.", group: "Fill and sign", aka: ["form", "fillable"], next: ["sign", "flatten", "compress", "protect"] },
  { id: "create-form", title: "Create form", blurb: "Add fields people can fill in.", group: "Fill and sign", aka: ["fillable form", "make form"], next: ["fill", "protect", "compress"] },
  { id: "sign", title: "Sign", blurb: "Add your signature.", group: "Fill and sign", aka: ["e-sign", "signature", "initial"], remember: false, next: ["flatten", "compress", "protect"] },
  { id: "flatten", title: "Flatten PDF", blurb: "Lock form fields and notes into the page.", group: "Fill and sign", aka: ["lock fields", "bake in"], next: ["compress", "protect", "sign", "page-numbers", "watermark"] },
  { id: "password", title: "Password", blurb: "Add a password to a PDF, or remove one.", group: "Protect", aka: ["Add password", "Remove password", "Protect", "Unlock", "Unprotect", "encrypt", "decrypt", "lock"], remember: false, next: [] },
  { id: "redact", title: "Redact", blurb: "Remove text, not just cover it.", group: "Protect", aka: ["black out", "censor", "hide text"], remember: false, next: ["compress", "protect", "watermark"] },
  { id: "photo", title: "Photo clean", blurb: "Strip location and details.", group: "Protect", aka: ["exif", "gps", "strip metadata"] },
  { id: "safety-scan", title: "Safety scan", blurb: "Check a PDF for risky parts.", group: "Protect", aka: ["virus", "malware", "javascript"], next: ["compress", "protect", "sign"] },
  { id: "compress", title: "Compress", blurb: "Make a PDF smaller.", group: "Fix and check", aka: ["shrink", "reduce size", "smaller"], next: ["protect", "sign", "watermark", "page-numbers", "organize"] },
  { id: "repair", title: "Repair", blurb: "Fix a damaged PDF.", group: "Fix and check", aka: ["fix", "corrupt", "recover"], next: ["compress", "organize", "ocr", "protect", "page-numbers"] },
  { id: "ocr", title: "OCR", blurb: "Make scans searchable.", group: "Fix and check", aka: ["scan", "searchable", "text recognition"], next: ["compress", "redact", "protect"] },
  { id: "compare", title: "Compare", blurb: "Spot what changed.", group: "Fix and check", aka: ["diff", "changes"], next: [] },
  { id: "a11y-check", title: "Accessibility check", blurb: "Basic check of screen-reader signals in a PDF.", group: "Fix and check", aka: ["accessible", "screen reader", "pdf/ua", "wcag"] },
  { id: "wf-email", title: "Small enough to email", blurb: "Shrink a PDF to fit an email.", group: "Workflows", next: ["protect", "sign"] },
  { id: "wf-share", title: "Clean copy to share", blurb: "Clean a PDF before you send it.", group: "Workflows", next: ["compress", "protect"] },
  { id: "wf-apply", title: "Job application pack", blurb: "Join your documents into one numbered PDF.", group: "Workflows", next: ["compress", "protect", "sign"] },
  { id: "wf-custom", title: "My workflows", blurb: "Chain your own steps and reuse them.", group: "Workflows" },
  // Workflow steps (hidden, routes alias to "pages").
  { id: "rotate", title: "Rotate PDF", blurb: "Turn pages the right way up.", group: "Pages and files", hidden: true, next: ["organize", "compress", "page-numbers", "watermark", "protect"] },
  { id: "add-pages", title: "Add blank pages", blurb: "Insert empty pages where you need them.", group: "Pages and files", hidden: true, next: ["organize", "page-numbers", "compress", "protect"] },
  // Legacy (hidden until merged into pages / convert / password).
  { id: "organize", title: "Organize pages", blurb: "Reorder, rotate, delete.", group: "Pages and files", hidden: true, next: ["compress", "protect", "page-numbers", "watermark", "sign"] },
  { id: "extract", title: "Extract pages", blurb: "Keep only the pages you pick.", group: "Pages and files", hidden: true, next: ["organize", "compress", "protect", "merge"] },
  { id: "remove-blank", title: "Remove blank pages", blurb: "Drop empty pages from a scan or export.", group: "Pages and files", hidden: true, next: ["organize", "compress", "ocr", "page-numbers", "protect"] },
  { id: "pdf-to-images", title: "PDF to images", blurb: "Save each page as a picture.", group: "Convert", hidden: true },
  { id: "pdf-to-text", title: "PDF to text", blurb: "Copy out all the text.", group: "Convert", hidden: true, next: [] },
  { id: "pdf-to-word", title: "PDF to Word", blurb: "Turn the text into an editable .docx.", group: "Convert", hidden: true, next: [] },
  { id: "pdf-to-ppt", title: "PDF to PowerPoint", blurb: "Each page becomes a slide.", group: "Convert", hidden: true, next: [] },
  { id: "pdf-to-markdown", title: "PDF to Markdown", blurb: "Text, headings and lists as Markdown.", group: "Convert", hidden: true, next: [] },
  { id: "pdf-to-excel", title: "PDF to Excel", blurb: "Pull tables out into a spreadsheet.", group: "Convert", hidden: true, next: [] },
  { id: "protect", title: "Add password", blurb: "Lock a PDF with a password.", group: "Protect", hidden: true, next: [] },
  { id: "unprotect", title: "Remove password", blurb: "Unlock a PDF you have the password for.", group: "Protect", hidden: true, next: ["compress", "organize", "sign", "page-numbers", "watermark"] },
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
