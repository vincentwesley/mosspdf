// Shared workspace for every tool: heading, dropzone, file list, warnings, options, page grid, output settings,
// action bar (progress, cancel, status), results and downloads, and the job runner. A tool module only supplies a ToolDef.
import { prefs, store, errorMessage, toIn, isPdfFile, type LoadedFile } from "../core/store";
import { opsRpc } from "../core/engines";
import type { CallOptions } from "../core/rpc";
import { PdfError, type OpResult } from "../ops/types";
import type { Ctx, GridOpts, ToolDef } from "../tools/types";
import { nextTools, toolById } from "../tools";
import * as bench from "../core/bench";
import { clearOpts, loadOpts, remembers, saveOpts } from "../core/optmemory";
import { restoreKeyed, snapKeyed } from "../core/optsnap";
import { pushRecent } from "../core/recent";
import { memoryWarning } from "../core/memguard";
import { announce, fmtSize, h } from "./dom";
import { toast } from "./toast";
import { dropzone, setChooser, setFilesHandler } from "./dropzone";
import { pickFiles } from "./pickfiles";
import { fileList } from "./filelist";
import { newItem, pageGrid } from "./pagegrid";
import { canShareResult, saveResult, saveZip, shareResult } from "./download";
import { canSaveBack, writeBack } from "../core/saveback";
import type { FileHandle } from "../core/handles";
import { toolBox } from "./toolicons";
import { icon } from "./icons";
import { benchBar, benchId } from "./benchbar";
import { previewFor, type Preview } from "./preview";
import { sampleButton } from "./samples";
import { tray } from "./tray";

setChooser(pickFiles); // Choose files on Chromium keeps a file handle (D44)

const DROP_TITLE = { pdf: "Drop a PDF here", pdfs: "Drop PDFs here", images: "Drop images here", "pdf-pair": "Drop the two PDFs here" } as const;
const CHOOSE = { pdf: "Choose a PDF", pdfs: "Choose PDF files", images: "Choose images", "pdf-pair": "Choose two PDFs" } as const;
const ACCEPT = {
  pdf: ".pdf,application/pdf",
  images: "image/jpeg,image/png,image/webp,image/heic,image/heif,.jpg,.jpeg,.png,.webp,.heic,.heif",
} as const;
const TAKES = { pdf: "Takes one PDF.", pdfs: "Takes one or more PDFs.", images: "Takes pictures (JPG, PNG, WebP; HEIC in Safari).", "pdf-pair": "Takes two PDFs: the original and the changed one." } as const;
/** What the drop area says a tool takes: batch tools do several PDFs in one go, and only Merge needs two. */
const takes = (tool: ToolDef): string => (tool.id === "merge" ? "Takes two or more PDFs." : tool.batch && tool.accepts === "pdf" ? "Takes one PDF, or several at once." : TAKES[tool.accepts]);
const stem = (name: string) => name.replace(/\.[^.]+$/, "");

/** Tool title last opened, and whether the next open follows a "Use in another tool" hand-off (then carried files are expected). */
let lastTool = "";
let handoff = false;
/** The next tool gets a file from this one on purpose: no "carried over" note. */
export const handOver = () => { handoff = true; };

export function workspace(tool: ToolDef): { el: HTMLElement; destroy: () => void } {
  const prevTool = lastTool;
  lastTool = tool.title;
  const carried = handoff || !prevTool || prevTool === tool.title ? "" : store.files.map((f) => f.id).join();
  handoff = false;
  const kind: LoadedFile["kind"] = tool.accepts === "images" ? "image" : "pdf";
  const multi = tool.accepts !== "pdf";
  /** One PDF at a time (new replaces old) unless the tool is a batch tool. */
  const single = tool.accepts === "pdf" && !tool.batch;
  const gridOpts: GridOpts | null = tool.grid ? { open: true, ...(tool.grid === true ? {} : tool.grid) } : null;

  // ---- state ----
  let itemsKey = "";
  let results: OpResult[] = [];
  let abort: AbortController | null = null;
  let jobNote = "";
  let inBytes = 0;
  let primaryEnabled = false;
  let o: CallOptions = {};
  let local: unknown;
  let batchFile: LoadedFile | undefined;
  let batch: Ctx["batch"];
  let batchNote = "";
  let failed: string[] = [];
  /** Bench id of the working file the last result became (undo and "continue with" use it); "" when the result stands alone. */
  let adopted = "";
  /** True while a result is being swapped in as the working file: the file changes under the page grid, but the result card stays. */
  let adopting = false;
  /** How many steps the working file had when the result became it: fewer later means the result was undone elsewhere (the bench bar, Ctrl+Z). */
  let adoptedSteps = 0;
  let showProg = false; // progress appears only after 300 ms, so quick jobs do not flash it
  let progTimer: ReturnType<typeof setTimeout> | undefined, badgeTimer: ReturnType<typeof setTimeout> | undefined;
  const badge = (on: boolean) => { try { void (on ? navigator.setAppBadge?.(1) : navigator.clearAppBadge?.())?.catch(() => undefined); } catch { /* no badge here */ } };
  const ofKind = () => store.files.filter((f) => f.kind === kind);
  /** Single-PDF tools work on the newest file; the others on all of their kind. */
  const mine = () => (single ? ofKind().slice(-1) : ofKind());
  const ready = () => mine().filter((f) => f.status === "ready");

  const ctx: Ctx = {
    tool,
    get files() { return batchFile ? [batchFile] : ready(); },
    get file() { return batchFile ?? ready()[0]; },
    items: [],
    dirty: false,
    pagesOpen: gridOpts?.open ?? true,
    setPagesOpen(open) { ctx.pagesOpen = open; update(); },
    syncGrid() { grid?.sync(); },
    params: new URLSearchParams(location.hash.split("?")[1] ?? ""),
    get producerCredit() { return prefs.producerCredit; },
    refresh: () => update(),
    local: <T,>(init: () => T) => (local ??= init()) as T,
    get o() { return o; },
    note(text) { jobNote = text; status.textContent = text; },
    call: <T,>(op: string, payload: unknown) => opsRpc.call<T>(op, payload, { ...o }),
    input: toIn,
    get batch() { return batch; },
  };

  // ---- skeleton ----
  const h1 = h("h1", { text: tool.heading ?? tool.title, attrs: { tabindex: -1, "data-testid": "view-heading" } });
  const lede = h("p", { class: "view__lede", text: tool.lede });
  const head = h("header", { class: "view__head" }, toolBox(tool.id, true), h1, lede);
  const more = h("button", { class: "hs-btn hs-btn--secondary hs-btn--sm desk__more", type: "button", text: multi ? "Add more" : "Change PDF", attrs: { "data-testid": "desk-more" }, on: { click: () => (multi ? fl.el : dz).querySelector<HTMLElement>("[data-testid=add-more], [data-testid=choose-files]")!.click() } });
  const intake = (list: File[]) => {
    if (single) {
      // One PDF at a time: a new one replaces the current one, with an undo.
      const pick = list.find(isPdfFile);
      const olds = ofKind();
      if (!pick || !olds.length) return void store.add(list);
      const snapshot = store.files.slice();
      olds.forEach((f) => store.remove(f.id));
      void store.add([pick]).then((added) => toast(`Replaced ${olds.at(-1)!.name}.`, { label: "Undo", run: () => { added.forEach((f) => store.remove(f.id)); store.restore(snapshot); } }));
      return;
    }
    void store.add(list, kind).then(() => {
      if (tool.accepts !== "pdf-pair" || ofKind().length <= 2) return;
      store.notice = "MossPDF compares two PDFs at a time. Kept the two newest."; store.noticeLink = null;
      ofKind().slice(0, -2).forEach((f) => store.remove(f.id));
    });
  };
  setFilesHandler(intake);
  const dz = dropzone({ title: tool.dropTitle ?? DROP_TITLE[tool.accepts], accept: ACCEPT[kind === "image" ? "images" : "pdf"], label: CHOOSE[tool.accepts], hint: takes(tool), actions: [tool.dropActions?.(), sampleButton(tool)] });
  const soon = h("p", { class: "hs-banner hs-banner--info", text: "Coming soon. This tool is not built yet, so nothing here will run.", hidden: !!tool.run, attrs: { "data-testid": "coming-soon" } });
  const notice = h("p", { class: "hs-banner hs-banner--info", attrs: { role: "status", "data-testid": "notice" }, hidden: true });
  const fl = fileList({
    reorder: multi,
    add: tool.accepts === "pdfs" || tool.accepts === "images" ? { accept: ACCEPT[kind === "image" ? "images" : "pdf"], onAdd: intake } : undefined,
    visible: () => (single ? ofKind().slice(-1) : ofKind()),
    label: tool.accepts === "pdf-pair" ? (_f, i) => (i === 0 ? "Original" : "Changed") : undefined,
  });
  const tr = tray({ kind, single });
  const carryTxt = h("span", { attrs: { "data-testid": "carry-text" } });
  const carryBox = h("p", { class: "hs-banner hs-banner--info", hidden: true, attrs: { role: "status", "data-testid": "carry-over" } }, carryTxt,
    h("button", { class: "hs-btn hs-btn--ghost", type: "button", text: "Clear", attrs: { "data-testid": "carry-clear" }, on: { click: () => startOver() } }));
  const tip = h("p", { class: "tip", hidden: multi || !!tool.noFiles }, "Want to combine files? ", h("a", { href: "#/merge", text: "Use Merge", attrs: { "data-testid": "tip-merge" } }));
  const warnBox = h("div", { class: "warns", attrs: { "data-testid": "warnings" } });
  const optSet = h("fieldset", { class: "opts__set" });
  const memReset = h("button", { class: "hs-btn hs-btn--ghost hs-btn--sm", type: "button", text: "Reset", attrs: { "data-testid": "opts-reset" } });
  const memBar = h("p", { class: "opts__mem", hidden: true, attrs: { "data-testid": "opts-restored" } }, "Using your last settings.", memReset);
  let optsOpen = false; // after a result the options fold into one line; "Change options" opens them again
  const optChange = h("button", { class: "hs-btn hs-btn--secondary hs-btn--sm", type: "button", text: "Change options", attrs: { "data-testid": "opts-change" }, on: { click: () => { optsOpen = true; update(false); optSet.querySelector<HTMLElement>("input, select, textarea, button")?.focus(); } } });
  const optSum = h("p", { class: "opts__sum", hidden: true, attrs: { "data-testid": "opts-summary" } }, "Options used for this result. ", optChange);
  const optBox = h("section", { class: "opts hs-card", hidden: !tool.options, attrs: { "aria-label": "Options" } }, optSum, memBar, optSet);
  const bb = single && !tool.noFiles ? benchBar({ only: mine }) : null;
  const gridBox = h("section", { class: "gridbox", attrs: { "aria-label": "Pages" } });
  const resultBox = h("section", { class: "results hs-card", hidden: true, attrs: { "data-testid": "results", "aria-labelledby": "res-h" } });
  // One stable status region for progress and done; failures go to the separate alert so the status element never changes role.
  const status = h("p", { class: "job__status", attrs: { role: "status" } });
  const errBox = h("p", { class: "job__status job__status--err", attrs: { role: "alert", "data-testid": "job-error" } });
  const prog = h("progress", { class: "hs-progress", attrs: { max: 100, value: 0, "aria-label": "Progress" }, hidden: true });
  const why = h("p", { class: "tip", id: "primary-why", hidden: true, attrs: { "data-testid": "primary-why" } });
  const primary = h("button", { class: "hs-btn", type: "button", attrs: { "data-testid": "primary-action" } });
  const cancel = h("button", { class: "hs-btn hs-btn--secondary", type: "button", text: "Cancel", hidden: true, attrs: { "data-testid": "cancel-job" } });
  const clearAll = h("button", { class: "hs-btn hs-btn--ghost", type: "button", text: "Clear all", attrs: { "data-testid": "clear-all" } });
  // Memory guard: a plain warning before a big job, never a block.
  const memText = h("span", { attrs: { "data-testid": "mem-warning-text" } });
  const memOk = h("button", { class: "hs-btn hs-btn--secondary", type: "button", text: "Try anyway", attrs: { "data-testid": "mem-try-anyway" } });
  const memBox = h("p", { class: "hs-banner hs-banner--warn", hidden: true, attrs: { role: "alert", "data-testid": "mem-warning" } }, memText, " ", memOk);
  let memKey = ""; // the files the owner already said "try anyway" for
  // Desk: the page tools (their options hold a .sg-layout) give the screen to the page once a file is open: one slim bar on top, the options beside
  // the page (a sheet over its lower half on a small screen), and the lede, the tray and "last settings" in with the options.
  const optBtn = h("button", { class: "hs-btn hs-btn--secondary desk__opt", type: "button", text: "Options", attrs: { "aria-expanded": "false", "data-testid": "desk-options" }, on: { click: () => sheet(!el.classList.contains("is-sheet")) } });
  const bar = h("div", { class: "actionbar" }, h("div", { class: "actionbar__in" }, memBox, prog, status, errBox, why, h("div", { class: "actionbar__btns" }, primary, cancel, optBtn, clearAll)));

  const kbd = h("details", { class: "kbd", attrs: { "data-testid": "kbd-help" } },
    h("summary", { text: "Keyboard shortcuts" }),
    h("ul", {}, ...[
      "Tab moves between pages. Click or Enter opens the page large; arrows, + and − move and zoom there.",
      "Space selects or unselects the focused page. Shift plus an arrow key extends the selection.",
      "Alt plus an arrow key moves the focused page, or every selected page.",
      "Delete removes the focused page.",
      "Ctrl+A selects every page. R turns the selected or focused page right, Shift+R left.",
      "Ctrl+S saves the result, Ctrl+Z undoes the last step, / searches tools, Esc goes back home.",
    ].map((t) => h("li", { text: t }))));
  const grid = gridOpts ? pageGrid({
    items: () => ctx.items, set: (p) => { ctx.items = p; }, selectable: !!gridOpts.selectable, showFile: !!gridOpts.showFile,
    onChange: () => { ctx.dirty = true; if (!adopting) results = []; // adopting swaps the files under the grid, which it reports as an outside change
      tool.onItems?.(ctx); update(false); },
  }) : null;
  if (grid) gridBox.append(grid.el, kbd);
  if (tool.run) pushRecent(tool.id);
  if (tool.options) optSet.append(tool.options(ctx));
  const lay = optSet.querySelector<HTMLElement>(".sg-layout"), side = lay?.querySelector<HTMLElement>(".sg-side");
  const sheet = (open: boolean) => {
    el.classList.toggle("is-sheet", open); optBtn.setAttribute("aria-expanded", String(open));
    const at = document.activeElement as HTMLElement;
    if (!open && optBtn.offsetParent && side?.contains(at)) at.blur(); // a list drawn again gives the focus back to its field, which would open the sheet again; also puts a phone's keyboard away
  };
  let tapped = 0;
  if (lay && side) {
    for (const t of ["pointerdown", "change"]) lay.addEventListener(t, (e) => { if (!side.contains(e.target as Node)) { sheet(false); tapped = e.timeStamp; } }, true); // the page, or Read's modes above it
    side.addEventListener("focusin", () => sheet(true));
    new MutationObserver((ms) => { if (performance.now() - tapped < 1500 && ms.some((m) => (m.target as Element).matches("p.field__msg") && m.target.textContent)) sheet(true); }).observe(side, { childList: true, subtree: true }); // a tap on the page that asks for something ("Type the text to add first") shows it
    new ResizeObserver(() => el.style.setProperty("--act-h", `${bar.offsetHeight}px`)).observe(bar);
  }
  function desk(on: boolean) {
    if (!side || on === el.classList.contains("is-desk")) return;
    el.classList.toggle("is-desk", on);
    sheet(false);
    if (on) side.prepend(lede, ...(matchMedia("(min-width: 64rem)").matches ? [warnBox] : []), tr.el, memBar, ...(multi ? [fl.el] : []));
    else { head.append(lede); dz.after(tr.el); optSum.after(memBar); optBox.before(warnBox); if (multi) tip.before(fl.el); }
  }

  // ---- logic ----
  function syncItems() {
    if (!grid) return;
    const files = ready();
    const key = files.map((f) => `${f.id}.${f.rev ?? 0}:${f.info?.pageCount}`).join("|");
    if (key === itemsKey) return;
    itemsKey = key;
    ctx.dirty = false;
    ctx.items = files.flatMap((f) => Array.from({ length: f.info!.pageCount }, (_, i) => newItem(f, i + 1)));
    if (!adopting) results = [];
    grid.sync();
    tool.onItems?.(ctx);
  }

  function update(full = true) {
    const busy = store.busy;
    if (full) fl.render();
    memBox.hidden = true;
    tip.hidden = multi || !!tool.noFiles || ofKind().length < 2; // only when more than one PDF was added to a one-file tool
    notice.hidden = !store.notice;
    notice.replaceChildren(store.notice, ...(store.notice && store.noticeLink ? [" ", h("a", { href: store.noticeLink.href, text: `${store.noticeLink.text}.`, attrs: { "data-testid": "notice-link" } })] : []));
    const has = !!tool.noFiles || ofKind().length > 0;
    syncItems();
    warnBox.replaceChildren(...(tool.warnings?.(ctx) ?? []).map((t) => h("p", { class: "hs-banner hs-banner--warn", text: t, attrs: { role: "note" } })));
    tool.sync?.(ctx);
    if (tool.options) optBox.hidden = !has || [...optSet.children].every((c) => (c as HTMLElement).hidden); // no empty card while a tool hides all its options
    gridBox.hidden = !grid || !ctx.pagesOpen || ctx.items.length === 0;
    const done = results.length > 0 && !busy;
    const fold = done && !optsOpen && !optSet.querySelector("textarea[readonly], [data-output]"); // a tool that shows its output inside its options (text box, scan/compare/repair report) keeps them open
    if (!done) optsOpen = false;
    optBox.classList.toggle("opts--done", fold);
    optSum.hidden = !fold;
    primaryEnabled = !!tool.run && (tool.ready ? tool.ready(ctx) : tool.accepts === "pdf-pair" ? ctx.files.length === 2 : ctx.files.length > 0);
    primary.textContent = tool.run ? (tool.primaryLabel?.(ctx) ?? tool.title) + (done ? " again" : "") + (tool.batch && ctx.files.length > 1 ? ` (${ctx.files.length} files)` : "") : "Coming soon";
    primary.disabled = !primaryEnabled || busy;
    why.textContent = primaryEnabled || busy ? "" : (tool.whyDisabled?.(ctx) ?? "");
    why.hidden = !why.textContent;
    if (why.hidden) primary.removeAttribute("aria-describedby"); else primary.setAttribute("aria-describedby", "primary-why");
    // Files from another tool stay flagged until the user adds or removes any (the hand-off button is the intended carry-over).
    const n = ofKind().length;
    const stillCarried = !!carried && n > 0 && store.files.map((f) => f.id).join() === carried;
    carryBox.hidden = !stillCarried;
    if (stillCarried) carryTxt.textContent = `${n === 1 ? "1 file" : `${n} files`} carried over from ${prevTool}. `;
    cancel.hidden = !busy;
    clearAll.disabled = busy;
    prog.hidden = !(busy && showProg);
    status.textContent = busy ? jobNote : status.textContent;
    optSet.disabled = busy;
    dz.toggleAttribute("inert", busy);
    dz.hidden = !!tool.noFiles || ofKind().length > 0;
    fl.el.hidden = !!tool.noFiles || (single && ofKind().length > 0 && ofKind().every((f) => f.status === "ready")); // the bench bar shows a ready single file
    bar.hidden = !has;
    bar.classList.toggle("is-busy", busy);
    resultBox.hidden = results.length === 0;
    more.disabled = busy;
    desk(!fold && mine().some((f) => f.status === "ready" || (f.status === "loading" && el.classList.contains("is-desk")))); // loading: an undo re-reads the file, the page stays
  }

  async function run() {
    if (!tool.run || !primaryEnabled || store.busy) return;
    const key = ctx.files.map((f) => f.id).join();
    const mem = memoryWarning(tool.id, tool.batch ? Math.max(0, ...ctx.files.map((f) => f.size)) : ctx.files.reduce((n, f) => n + f.size, 0)); // batch runs one file at a time
    memBox.hidden = !mem || memKey === key;
    if (!memBox.hidden) { memText.textContent = mem; memOk.focus(); return; }
    results = [];
    failed = [];
    adopted = "";
    const ins = ctx.files.slice();
    const opts = tool.options ? snapKeyed(optSet) : {};
    resultBox.hidden = true;
    status.textContent = "";
    errBox.textContent = "";
    inBytes = ctx.files.reduce((n, f) => n + f.size, 0);
    abort = new AbortController();
    o = { signal: abort.signal, onProgress: (d, t) => { prog.max = t; prog.value = d; jobNote = `${batchNote}Working… ${d} of ${t}`; status.textContent = jobNote; } };
    jobNote = inBytes > 50 * 1024 * 1024 ? "Working… Large files can take a minute or more." : "Working…";
    prog.removeAttribute("value");
    store.setBusy(true);
    showProg = false;
    progTimer = setTimeout(() => { showProg = true; update(false); }, 300);
    badgeTimer = setTimeout(() => badge(true), 5000); // an app badge for long jobs only
    try {
      if (tool.batch && ctx.files.length > 1) {
        // Batch: the same options on every file in turn; ctx.file is the current one while its run is going.
        const list = ctx.files;
        for (const [i, f] of list.entries()) {
          if (o.signal?.aborted) throw new PdfError("cancelled", "Cancelled.");
          batchFile = f;
          batch = { index: i, files: list };
          batchNote = `File ${i + 1} of ${list.length}. `;
          jobNote = `${batchNote}Working…`;
          status.textContent = jobNote;
          prog.removeAttribute("value");
          try { results.push(...await tool.run(ctx)); } catch (e) {
            if (e instanceof PdfError && e.code === "cancelled") throw e;
            const m = errorMessage(e); // one bad file does not stop the others, unless the tool needs every one (Bates numbers)
            const named = m.includes(f.name) ? m : `"${f.name}": ${m}`;
            if (tool.batchStrict?.(ctx)) throw new PdfError("unsupported", `${named} Nothing was saved, because the numbers have to run on without gaps. Remove or repair that file and try again.`);
            failed.push(named);
          } finally { batchFile = undefined; batch = undefined; }
        }
        if (!results.length) throw new PdfError("unsupported", failed.join(" "));
        if (tool.afterBatch) results.push(...tool.afterBatch(ctx, results));
      } else results = await tool.run(ctx);
      status.textContent = "";
      if (tool.options && remember) saveOpts(tool.id, opts);
      await adopt(ins, opts);
      status.textContent = ""; // adopting ran update() while busy, which put the last progress line back
      announce(`Done. ${results.length === 1 ? "1 file" : `${results.length} files`} ready to download.`);
    } catch (e) {
      const cancelled = e instanceof PdfError && e.code === "cancelled";
      const inline = e instanceof PdfError && !cancelled && !!tool.onError?.(ctx, e);
      status.textContent = cancelled ? "Cancelled. Nothing was changed." : "";
      errBox.textContent = inline || cancelled ? "" : errorMessage(e);
      results = [];
    } finally {
      abort = null;
      o = {};
      clearTimeout(progTimer); clearTimeout(badgeTimer); showProg = false; badge(false);
      batchNote = "";
      adopting = false;
      store.setBusy(false);
      renderResults();
      update();
      if (results.length) resultBox.querySelector<HTMLElement>("h2")?.focus();
    }
  }

  /** Waits until the store has finished re-reading a file whose bytes were just swapped. */
  async function settled(f: LoadedFile) { for (let i = 0; i < 600 && f.status === "loading"; i++) await new Promise((r) => setTimeout(r, 20)); }

  /** Makes the result the working file (one PDF in, one PDF out: a new version; several in, one out: a new file), or lists non-PDF outputs under the file. */
  async function adopt(ins: LoadedFile[], opts: Record<string, string | boolean>) {
    const r = results[0];
    const pdf = (x: OpResult) => /\.pdf$/i.test(x.name);
    if (!r || ins.some((f) => f.kind !== "pdf")) return;
    adopting = true;
    if (ins.length === 1 && results.length === 1 && pdf(r)) {
      const f = ins[0], id = benchId(f);
      bench.commit(id, r, tool.id, opts);
      await settled(f);
      if (f.status === "locked" || f.status === "error") { bench.undo(id); await settled(f); return; } // e.g. a password was just added: keep the file usable, the result is still a download
      adopted = id;
      adoptedSteps = bench.history(id).length;
    } else if (ins.length === 1) {
      bench.addOutputs(benchId(ins[0]), results.filter((x) => !pdf(x)));
    } else if (tool.accepts === "pdfs" && !tool.batch && results.length === 1 && pdf(r)) {
      const snap = store.files.slice();
      ins.forEach((f) => store.remove(f.id));
      const [nf] = await store.add([new File([r.bytes as BlobPart], r.name, { type: "application/pdf" })]);
      if (nf?.status === "ready") {
        bench.startFrom(benchId(nf), `Made from ${ins.map((f) => f.name).join(", ")}.`);
        adopted = benchId(nf);
        toast(`${r.name} is now your working file.`, { label: "Undo", run: () => { store.remove(nf.id); store.restore(snap); results = []; renderResults(); update(); } });
      } else { if (nf) store.remove(nf.id); store.restore(snap); }
    }
  }

  let prev: Preview | undefined;
  function renderResults() {
    prev?.dispose(); prev = undefined;
    resultBox.replaceChildren();
    if (!results.length) return;
    const warns = results.flatMap((r) => r.warnings);
    const outBytes = results.reduce((n, r) => n + r.bytes.length, 0);
    const delta = inBytes ? Math.round(((inBytes - outBytes) / inBytes) * 100) : 0;
    // Only a saving is news; most tools add a little (fonts, a text layer), and "67% larger" on a 2 KB file reads like a fault.
    const change = delta > 0 ? `Saved ${delta}%.` : "";
    // A size change only means something PDF to PDF; "Saved 98%" on a .md or .docx would mislead (the file sizes are on the rows).
    const allPdf = results.every((r) => /\.pdf$/i.test(r.name));
    const single = results.length === 1 && /\.pdf$/i.test(results[0].name);
    const next = single ? nextTools(tool) : [];
    const zipName = `${stem(ctx.file?.name ?? "mosspdf")}-${tool.zipSuffix ?? tool.id}.zip`;
    const sum = tool.summary?.(ctx) ?? "";
    prev = previewFor(results);
    // Chromium, one PDF in and one PDF out, opened with a file handle: offer to write the result over the original (D44).
    const src = ctx.files.length === 1 ? ctx.files[0] : undefined;
    const backTo = single && src?.kind === "pdf" && canSaveBack(src.handle) ? src.handle : undefined;
    resultBox.append(
      h("div", { class: "res__head" }, h("span", { class: "res__ok" }, icon("check")),
        h("h2", { id: "res-h", text: results.length > 1 ? `Done. ${results.length} files are ready.` : "Done. Your file is ready.", attrs: { tabindex: -1 } })),
      ...(sum ? [h("p", { class: "res__sum", text: sum, attrs: { "data-testid": "result-summary" } })] : inBytes && allPdf ? [h("p", { class: "res__sum", text: `${fmtSize(inBytes)} → ${fmtSize(outBytes)}. ${change}`.trim(), attrs: { "data-testid": "result-summary" } })] : []),
      prev,
      h("ul", { class: "outs", attrs: { role: "list" } }, ...results.map((r) =>
        h("li", { class: "out", attrs: { "data-testid": "result-row" } },
          h("span", { class: "out__name", text: r.name }),
          h("span", { class: "out__size", text: fmtSize(r.bytes.length) }),
          h("button", { class: "hs-btn out__dl", type: "button", text: "Download", attrs: { "aria-label": `Download ${r.name}`, "data-testid": "result-download" }, on: { click: () => void saveResult(r) } }),
          backTo && h("button", { class: "hs-btn hs-btn--secondary out__back", type: "button", text: `Save to ${backTo.name}`, attrs: { "data-testid": "result-save-back", title: `Replace ${backTo.name} on this device with this result` }, on: { click: () => void saveBack(backTo, r) } }),
          canShareResult(r) && h("button", { class: "hs-btn hs-btn--secondary out__share", type: "button", text: "Share", attrs: { "aria-label": `Share ${r.name}`, "data-testid": "result-share" }, on: { click: () => void shareResult(r).catch(() => toast("Could not open the share sheet. Download the file instead.")) } })))),
      ...(results.length > 1 ? [h("div", { class: "outs__all" }, h("button", { class: "hs-btn hs-btn--secondary", type: "button", text: "Download all (.zip)", attrs: { "data-testid": "download-zip" }, on: { click: () => void saveZip(results, zipName) } }))] : []),
      ...failed.map((m) => h("p", { class: "hs-banner hs-banner--warn", text: `Skipped. ${m}`, attrs: { role: "note", "data-testid": "batch-failed" } })),
      ...warns.map((w) => h("p", { class: "hs-banner hs-banner--warn", text: w.message, attrs: { role: "note" } })),
      h("div", { class: "res__next" },
        ...(next.length ? [h("h3", { id: "next-h", text: "Continue with" }), h("ul", { class: "res__tools", attrs: { role: "list", "aria-labelledby": "next-h" } }, ...next.map((t) =>
          h("li", {}, h("button", { class: "hs-btn hs-btn--secondary", type: "button", attrs: { "data-testid": `next-${t.id}` }, on: { click: () => void useIn(results[0], t.id) } }, toolBox(t.id), t.title))))] : []),
        h("div", { class: "res__acts" },
          adopted && bench.canUndo(adopted) && h("button", { class: "hs-btn hs-btn--secondary", type: "button", text: "Undo", attrs: { "data-testid": "result-undo" }, on: { click: () => { if (bench.undo(adopted)) { results = []; adopted = ""; renderResults(); update(); announce("Last step undone."); } } } }),
          h("button", { class: "hs-btn hs-btn--ghost", type: "button", text: "Start over", attrs: { "data-testid": "start-over" }, on: { click: startOver } }))));
  }

  async function saveBack(hd: FileHandle, r: OpResult) {
    try {
      const before = await writeBack(hd, r.bytes);
      if (!before) { toast(`${hd.name} wasn't changed. Use Download to save a copy instead.`); return; }
      toast(`Saved to ${hd.name}.`, { label: "Undo", run: () => void writeBack(hd, before).then((b) => toast(b ? `${hd.name} is back as it was.` : `${hd.name} wasn't changed.`), () => toast(`Couldn't put ${hd.name} back. Your browser may have stopped allowing changes to it.`)) });
    } catch {
      toast(`Couldn't save to ${hd.name}. It may have moved or be open in another app. Use Download instead.`);
    }
  }

  /** Opens another tool on the result. When the result is already the working file, only the route changes (the file and its history stay); otherwise the result replaces the loaded files. The store is global, so it survives the route change. */
  async function useIn(r: OpResult, id: string) {
    handoff = true;
    if (!adopted) {
      store.clear();
      await store.add([new File([r.bytes as BlobPart], r.name, { type: "application/pdf" })]);
    }
    location.hash = `#/${id}`;
  }
  function startOver() {
    const snapshot = tool.onClear ? [] : store.files.slice();
    if (tool.onClear) tool.onClear(ctx); else store.clear(); // a file open in another tool isn't this list's to close
    results = []; status.textContent = ""; errBox.textContent = ""; itemsKey = ""; ctx.items = []; grid?.sync(); update();
    if (snapshot.length) toast(snapshot.length === 1 ? `Cleared ${snapshot[0].name}.` : `Cleared ${snapshot.length} files.`, { label: "Undo", run: () => store.restore(snapshot) });
  }
  primary.addEventListener("click", () => void run());
  memOk.addEventListener("click", () => { memKey = ctx.files.map((f) => f.id).join(); void run(); });
  cancel.addEventListener("click", () => abort?.abort());
  clearAll.addEventListener("click", startOver);
  const unsub = store.subscribe(() => update());
  // Undo from anywhere (bench bar, Ctrl+Z) takes the result card away with the step it showed.
  const unBench = bench.onBenchChange(() => {
    if (adopted && bench.history(adopted).length < adoptedSteps) { results = []; adopted = ""; renderResults(); update(); }
  });
  // Ctrl/Cmd+S: save what is on screen (the zip when there are several files).
  const onSave = () => { if (results.length === 1) void saveResult(results[0]); else if (results.length > 1) void saveZip(results, `${stem(ctx.file?.name ?? "mosspdf")}-${tool.zipSuffix ?? tool.id}.zip`); };
  addEventListener("mosspdf:save", onSave);

  const el = h("div", { class: "view tool" },
    ...(side ? [h("div", { class: "desk__top" }, head, bb, more)] : [head]),
    dz, tr.el, soon, notice, carryBox, side ? null : bb, fl.el, tip, warnBox, optBox, gridBox, resultBox, bar);
  el.addEventListener("keydown", (e) => { if (e.key === "Escape" && el.classList.contains("is-sheet") && optBtn.offsetParent) { e.preventDefault(); sheet(false); optBtn.focus(); } });
  // Last-used options come back unless the route carries a preset (#/convert?to=docx) or the tool opts out; Reset returns to the panel's own defaults.
  const remember = !!tool.options && remembers(tool.id, toolById(tool.id)?.remember);
  if (remember && !ctx.params.size) {
    const defaults = snapKeyed(optSet), saved = loadOpts(tool.id);
    if (saved) {
      restoreKeyed(optSet, saved);
      const now = snapKeyed(optSet);
      memBar.hidden = Object.keys(defaults).every((k) => defaults[k] === now[k]);
      memReset.addEventListener("click", () => { restoreKeyed(optSet, defaults); clearOpts(tool.id); memBar.hidden = true; h1.focus(); });
    }
  }
  update();
  return { el, destroy: () => { tr.destroy(); prev?.dispose(); unsub(); unBench(); removeEventListener("mosspdf:save", onSave); clearTimeout(progTimer); clearTimeout(badgeTimer); badge(false); grid?.destroy(); abort?.abort(); tool.destroy?.(ctx); } };
}
