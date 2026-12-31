// The contract between a tool module (src/tools/<id>.ts) and the shared workspace (src/ui/workspace.ts).
import type { LoadedFile } from "../core/store";
import type { CallOptions } from "../core/rpc";
import type { InFile, OpResult, PdfError } from "../ops/types";
import type { PageItem } from "../ui/pagegrid";

/** Home groups in display order (sentence case labels; `ToolDef.group` and `ToolMeta.group` use the label). "Workflows" renders as its own row at the bottom. */
export const GROUPS = ["Pages and files", "Edit", "Convert", "Fill and sign", "Protect", "Fix and check", "Workflows"] as const;
export type GroupName = (typeof GROUPS)[number];
/** Stable ids for the groups (CSS hooks, anchors, `data-group`): the label's slug. */
export const GROUP_ID: Record<GroupName, string> = { "Pages and files": "pages", Convert: "convert", Edit: "edit", "Fill and sign": "fill", Protect: "protect", "Fix and check": "fix", Workflows: "workflows" };

/** What a tool takes in. pdf: one PDF (a new one replaces it); pdfs: any number, reorderable; images: JPG/PNG/WebP, reorderable; pdf-pair: exactly two PDFs, labelled Original / Changed. */
export type Accepts = "pdf" | "pdfs" | "images" | "pdf-pair";

export interface GridOpts {
  /** Cards get a select toggle (extract). */
  selectable?: boolean;
  /** Cards name their source file (merge). */
  showFile?: boolean;
  /** Start with the grid shown. Default true; merge starts closed and opens it with `ctx.setPagesOpen`. */
  open?: boolean;
}

/** Per-view state and helpers handed to every hook. One Ctx lives as long as one tool view. */
export interface Ctx {
  tool: ToolDef;
  /** Ready input files of this tool's kind, in list order. For accepts "pdf" at most the newest one. */
  readonly files: LoadedFile[];
  /** files[0]. */
  readonly file: LoadedFile | undefined;
  /** Page grid state (grid tools): order, rotation, selection. Empty for other tools. */
  items: PageItem[];
  /** The grid was edited by the user since the files last changed. */
  dirty: boolean;
  pagesOpen: boolean;
  setPagesOpen(open: boolean): void;
  /** Redraw the grid after changing `items` (extract selecting from text). */
  syncGrid(): void;
  /** Presets from the route query (`#/convert?to=docx` gives `params.get("to") === "docx"`). Read-only; empty when the route has no query. Untrusted text: match it against an allow-list. */
  readonly params: URLSearchParams;
  /** Output settings. */
  readonly producerCredit: boolean;
  /** Re-evaluate the action bar and `sync` after an option changed. Call it from your inputs' `input` events. */
  refresh(): void;
  /** Per-view tool state: `init` runs once, later calls return the same object. */
  local<T>(init: () => T): T;
  /** Progress and cancel options for the running job (valid inside `run`). */
  readonly o: CallOptions;
  /** Replaces the running job's status line ("Reading page 3 of 12"). */
  note(text: string): void;
  /** Calls an op in the ops worker with the job's abort signal and progress wired in. */
  call<T>(op: string, payload: unknown): Promise<T>;
  /** A loaded PDF in the form the ops expect. */
  input(f: LoadedFile): InFile;
  /** While a batch runs (`ToolDef.batch`, 2+ files): the whole list in order and the place of `file` in it. Undefined otherwise. */
  readonly batch?: { index: number; files: readonly LoadedFile[] };
}

export interface ToolDef {
  /** Route (`#/<id>`), test ids and file names use it. Final; never rename. */
  id: string;
  /** Tile text and navigation name. */
  title: string;
  /** Page heading when it differs from the title ("Merge PDFs" for "Merge"). */
  heading?: string;
  /** One line for the home tile. */
  blurb: string;
  group: GroupName;
  /** One sentence under the heading. */
  lede: string;
  /** One line of how it works, under the lede: add, choose, save. */
  how?: string;
  accepts: Accepts;
  /** accepts "pdf" only: several PDFs may be added and `run` is called once per file (ctx.file is the current one), results as a list and a .zip. */
  batch?: true;
  /** No input files: the tool is its own form (workflow builder). The dropzone and file list stay hidden. */
  noFiles?: true;
  /** Show the page grid (reorder, rotate, delete, optionally select). */
  grid?: boolean | GridOpts;
  /** More buttons in the dropzone beside "Choose files" (Scan: "Take a photo"). */
  dropActions?(): Node;
  /** Dropzone heading when the default for `accepts` does not fit. */
  dropTitle?: string;
  /** Builds the options panel once per view. Call `ctx.refresh()` when a value changes. */
  options?(ctx: Ctx): HTMLElement;
  /** Runs on every refresh: show/hide option parts, validate and set field errors. */
  sync?(ctx: Ctx): void;
  /** The grid items were rebuilt (files changed) or edited by the user. */
  onItems?(ctx: Ctx): void;
  /** Notes shown above the options for the current files, e.g. `pdfLossWarnings`. */
  warnings?(ctx: Ctx): string[];
  /** Whether the action may run. Default: merge-style minimum for `accepts` (1 file, or exactly 2 for pdf-pair). */
  ready?(ctx: Ctx): boolean;
  /** Short muted reason shown next to the primary button while it is disabled for want of input. */
  whyDisabled?(ctx: Ctx): string;
  /** Label of the main button. Default: the title. */
  primaryLabel?(ctx: Ctx): string;
  /** Replaces the "1 MB to 1 MB" line of the result card with this text; "" keeps the default line. */
  summary?(ctx: Ctx): string;
  /** Batch tools: true makes the first file that fails stop the whole batch with nothing saved (numbers that must run without gaps). */
  batchStrict?(ctx: Ctx): boolean;
  /** Batch tools: more results once every file is done (an index). Gets the results in file order. */
  afterBatch?(ctx: Ctx, results: OpResult[]): OpResult[];
  /** The .zip of several results is named <file>-<zipSuffix>.zip. Default: the id. */
  zipSuffix?: string;
  /** Tool ids offered as next steps after a single-PDF result. Default: DEFAULT_NEXT. Planned tools are skipped. */
  next?: string[];
  /** Does the work and returns the files to download. Throw `PdfError` for plain-language failures. Absent = planned: home shows "Coming soon", the route shows the intake only. */
  run?(ctx: Ctx): Promise<OpResult[]>;
  /** "Clear all" was pressed (tools with `noFiles` keep their own files). */
  onClear?(ctx: Ctx): void;
  /** The view is being torn down (route change): release observers and timers. */
  destroy?(ctx: Ctx): void;
  /** `run` threw a PdfError: return true when the tool shows it inline (a field error), so the status line stays quiet. */
  onError?(ctx: Ctx, e: PdfError): boolean;
}
