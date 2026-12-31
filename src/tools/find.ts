// Search many PDFs (D56): choose files or a whole folder, and the words of every page are read here, one file at a time, then searched as you type.
// Only the words are kept (in memory, until the tab closes or Clear all); a file is opened again from the disk when a result is picked, in Read.
import { openDoc } from "../core/render";
import { store } from "../core/store";
import { KEEP, findCsv, searchAll, type Entry, type Found, type Match } from "../core/findall";
import { setJump } from "../core/jump";
import { layoutText, type TextItem } from "../core/textpos";
import { PdfError } from "../ops/types";
import { setFilesHandler, setFolderDrop } from "../ui/dropzone";
import { announce, h, plural } from "../ui/dom";
import { checkField, textField } from "../ui/fields";
import { canPickFolder, pathOf, pdfsOf, pickFolder, readEntries } from "../ui/folder";
import { handOver } from "../ui/workspace";
import type { Ctx, ToolDef } from "./types";

const FEW = 3; // places shown per file before "Show all"
const FILES = 50; // files shown before "Show more"
const MAX_TEXT = 120e6; // letters kept, about 40,000 full pages
const MAX_FILE = 800 * 1024 * 1024; // bytes
const pause = () => new Promise<void>((r) => { setTimeout(r); });

/** Kept while the tab is open, so that going to a result and back doesn't read the folder again. */
const lib = { entries: [] as Entry[], reading: false, stop: false, full: false, letters: 0, q: "", whole: false, opened: undefined as number | undefined };
let shown: { progress(): void; read(): void } | undefined; // the view that is open

async function readEntry(e: Entry): Promise<void> {
  if (e.file.size > MAX_FILE) { e.status = "error"; e.error = "too big to read here"; return; }
  let bytes: Uint8Array;
  try { bytes = new Uint8Array(await e.file.arrayBuffer()); } catch { e.status = "error"; e.error = "moved, changed or not allowed"; return; }
  let doc: Awaited<ReturnType<typeof openDoc>>;
  try { doc = await openDoc(bytes); } catch (x) {
    const locked = (x as { name?: string }).name === "PasswordException";
    e.status = locked ? "locked" : "error";
    if (!locked) e.error = "damaged or not a PDF";
    return;
  }
  try {
    for (let i = e.pages.length; i < doc.numPages; i++) {
      if (lib.stop) return; // goes on from this page
      let text = "";
      try {
        const page = await doc.getPage(i + 1), vp = page.getViewport({ scale: 1 }), tc = await page.getTextContent();
        text = layoutText((tc.items as unknown as TextItem[]).filter((it) => "str" in it), vp.transform, vp.width, vp.height).text;
        page.cleanup();
      } catch { /* one bad page: the others still count */ }
      if (!lib.entries.includes(e)) return; // cleared meanwhile
      if (!text.trim()) e.blank++;
      e.pages.push(text);
      lib.letters += text.length;
      if (i % 20 === 19) shown?.progress();
    }
    e.status = "done";
  } finally { await doc.loadingTask.destroy(); }
}

async function readAll(): Promise<void> {
  if (lib.reading) return;
  lib.reading = true; lib.stop = false;
  shown?.progress();
  for (let e; !lib.stop && (e = lib.entries.find((x) => x.status === "wait"));) {
    if (lib.letters > MAX_TEXT) { lib.full = true; break; }
    await readEntry(e);
    shown?.read();
  }
  lib.reading = false;
  shown?.read();
}

const ui = (ctx: Ctx) => ctx.local(() => {
  const input = h("input", { type: "file", class: "sr-only", attrs: { multiple: true, accept: ".pdf,application/pdf", tabindex: -1, "aria-hidden": "true", "data-testid": "fd-input" } });
  const dir = h("input", { type: "file", class: "sr-only", attrs: { webkitdirectory: "", tabindex: -1, "aria-hidden": "true", "data-testid": "fd-folder-input" } });
  const count = h("p", { class: "fd__count", attrs: { "data-testid": "fd-count" } });
  const prog = h("progress", { class: "hs-progress", attrs: { "aria-label": "Files read" } });
  const stop = h("button", { class: "hs-btn hs-btn--secondary hs-btn--sm", type: "button", attrs: { "data-testid": "fd-stop" }, on: { click: () => { if (lib.reading) { lib.stop = true; stop.disabled = true; } else void readAll(); } } });
  const problems = h("details", { class: "fd__probs", attrs: { "data-testid": "fd-problems" } });
  const said = h("p", { class: "fd__said", attrs: { "data-testid": "fd-said" } });
  const list = h("ul", { class: "fd__list", attrs: { role: "list", "data-testid": "fd-list" } });
  const more = h("button", { class: "hs-btn hs-btn--secondary", type: "button", text: "Show more files", hidden: true, attrs: { "data-testid": "fd-more" }, on: { click: () => { const was = list.children.length; files += FILES; draw(); (list.children[was]?.querySelector("button") as HTMLElement | null)?.focus(); } } });
  const q = textField({ id: "fd-q", label: "Words to find", testid: "fd-q", value: lib.q, onInput: () => { clearTimeout(typing); typing = setTimeout(() => void search(true), 200); } });
  q.input.type = "search"; q.input.setAttribute("enterkeyhint", "search");
  const whole = checkField({ id: "fd-whole", label: "Whole words only", testid: "fd-whole", checked: lib.whole, onChange: () => void search(true) });
  const folderBtn = h("button", { class: "hs-btn", type: "button", text: "Choose a folder", hidden: !canPickFolder(), attrs: { "data-testid": "fd-folder" }, on: { click: () => pickFolder(dir, add, () => { count.textContent = "Looking through the folder…"; }) } });
  const filesBtn = h("button", { class: `hs-btn${canPickFolder() ? " hs-btn--secondary" : ""}`, type: "button", text: "Choose files", attrs: { "data-testid": "fd-files" }, on: { click: () => input.click() } });
  const hint = h("p", { class: "dtp-hint", text: "Folders inside the folder count too. You can also drop files or a folder here. Your browser may call this an upload: nothing leaves your device." });
  const body = h("div", { class: "fd__body" }, h("div", { class: "fd__q" }, q.el, whole.el), said, list, more);
  const el = h("div", { class: "fd", attrs: { "data-output": "" } }, h("div", { class: "fd__pick" }, folderBtn, filesBtn, input, dir), hint, h("div", { class: "fd__state" }, count, stop), prog, problems, body);

  let typing: ReturnType<typeof setTimeout> | undefined, turn = 0, files = FILES, opening = false;
  let found: Found[] = [];
  const open = new Set<Entry>(); // files whose places are all shown

  function add(list: File[]): void {
    const pdfs = pdfsOf(list);
    const have = new Set(lib.entries.map((e) => `${e.path}|${e.file.size}|${e.file.lastModified}`));
    for (const f of pdfs) {
      const e: Entry = { file: f, path: pathOf(f), status: "wait", pages: [], blank: 0 };
      if (!have.has(`${e.path}|${f.size}|${f.lastModified}`)) lib.entries.push(e);
    }
    lib.entries.sort((a, b) => a.path.localeCompare(b.path, undefined, { numeric: true }));
    progress();
    ctx.refresh();
    if (!lib.entries.length) { count.textContent = "No PDFs were found there."; announce(count.textContent); return; }
    q.input.focus();
    void readAll();
  }
  for (const i of [input, dir]) i.addEventListener("change", () => { const fs = [...(i.files ?? [])]; i.value = ""; if (fs.length) add(fs); });
  setFilesHandler(add);
  setFolderDrop((entries) => { if (entries.length) { count.textContent = "Looking through the folder…"; void readEntries(entries).then(add); } });

  function progress(): void {
    const n = lib.entries.length, left = lib.entries.filter((e) => e.status === "wait"), done = n - left.length;
    const pages = lib.entries.reduce((a, e) => a + e.pages.length, 0);
    const now = lib.reading ? left[0] : undefined;
    count.textContent = !n ? "" : `${left.length ? `${done} of ${plural(n, "PDF")} read` : `${plural(n, "PDF")} read`}, ${plural(pages, "page")}.${now ? ` Now: ${now.path}` : ""}${lib.full ? " That is as much as fits in memory. Clear all and choose fewer." : ""}`;
    prog.max = Math.max(1, n); prog.value = done; prog.hidden = !lib.reading;
    stop.hidden = !left.length || lib.full; stop.disabled = false;
    stop.textContent = lib.reading ? "Stop" : "Go on reading";
    body.hidden = !n;
    folderBtn.textContent = n ? "Add a folder" : "Choose a folder"; filesBtn.textContent = n ? "Add files" : "Choose files";
    folderBtn.classList.toggle("hs-btn--secondary", n > 0); filesBtn.classList.toggle("hs-btn--secondary", n > 0 || canPickFolder());
    hint.hidden = n > 0;
    const locked = lib.entries.filter((e) => e.status === "locked"), bad = lib.entries.filter((e) => e.status === "error"), scans = lib.entries.filter((e) => e.blank);
    const k = locked.length + bad.length + scans.length;
    problems.hidden = !k;
    if (k) {
      const part = (title: string, es: Entry[], why: (e: Entry) => string) => (es.length ? [h("h3", { text: title }), h("ul", {}, ...es.slice(0, 200).map((e) => h("li", { text: `${e.path}${why(e)}` })))] : []);
      problems.replaceChildren(h("summary", { text: `${plural(k, "file")} not searched, or only in part` }),
        ...part("Needs a password. Open it with Password first, and add the unlocked copy.", locked, () => ""),
        ...part("Pages that are pictures. Run OCR on the file first to search them.", scans, (e) => `: ${plural(e.blank, "page")} of ${e.pages.length}`),
        ...part("Couldn't be read.", bad, (e) => `: ${e.error}`));
    }
  }

  async function search(typed = false): Promise<void> {
    lib.q = q.input.value; lib.whole = whole.input.checked;
    const mine = ++turn;
    if (typed) { files = FILES; open.clear(); }
    const r = lib.q.trim() ? await searchAll(lib.entries, lib.q, lib.whole, () => mine !== turn, pause) : [];
    if (!r || mine !== turn) return;
    found = r;
    draw();
    if (typed && lib.q.trim()) announce(said.textContent ?? "");
    ctx.refresh();
  }

  function draw(): void {
    const total = found.reduce((a, f) => a + f.count, 0), waiting = lib.entries.some((e) => e.status === "wait");
    said.textContent = !lib.q.trim() ? "" : `${total ? `${plural(total, "place")} in ${plural(found.length, "file")}.` : "Not found."}${waiting ? (lib.reading ? " Still reading." : " Not every file has been read.") : ""}`;
    const at = document.activeElement?.closest<HTMLElement>("[data-key]")?.dataset.key;
    list.replaceChildren(...found.slice(0, files).map((f) => {
      const id = lib.entries.indexOf(f.entry), all = open.has(f.entry), ms = all ? f.matches : f.matches.slice(0, FEW);
      const slash = f.entry.path.lastIndexOf("/");
      return h("li", { class: "fd__file", attrs: { "data-testid": "fd-file" } },
        h("h3", { class: "fd__name" }, slash > 0 && h("span", { class: "fd__dir", text: f.entry.path.slice(0, slash + 1) }), f.entry.path.slice(slash + 1), h("span", { class: "fd__n", text: ` ${plural(f.count, "place")}` })),
        h("ul", { attrs: { role: "list" } }, ...ms.map((m, k) => h("li", {}, h("button", { class: "fd__hit", type: "button", attrs: { "data-testid": "fd-hit", "data-key": `${id}.${k}` }, on: { click: () => void go(f.entry, m) } },
          h("span", { class: "fd__pg", text: `Page ${m.page + 1}` }), h("span", { class: "fd__txt" }, m.before, h("mark", { text: m.hit }), m.after))))),
        !all && f.matches.length > FEW && h("button", { class: "hs-btn hs-btn--ghost hs-btn--sm", type: "button", text: `Show ${f.count > KEEP ? `the first ${KEEP}` : `all ${f.count}`}`, attrs: { "data-testid": "fd-all", "data-key": `${id}.all` }, on: { click: () => { open.add(f.entry); draw(); list.querySelector<HTMLElement>(`[data-key="${id}.${FEW}"]`)?.focus(); } } }));
    }));
    more.hidden = found.length <= files;
    if (at) list.querySelector<HTMLElement>(`[data-key="${at}"]`)?.focus({ preventScroll: true }); // the list is drawn again while files are still being read
  }

  /** Opens the file in Read, at that place. */
  async function go(e: Entry, m: Match): Promise<void> {
    if (opening) return;
    opening = true;
    const old = store.files.find((f) => f.id === lib.opened);
    const [f] = await store.add([e.file]).catch(() => []);
    opening = false;
    if (!f) { said.textContent = `${e.path} has moved or changed since it was read. Add it again.`; announce(said.textContent); return; }
    if (old && !old.rev) store.remove(old.id); // the last one opened from here, untouched
    store.move(f.id, 0); // Read shows the first file
    lib.opened = f.id;
    setJump(f.id, { q: lib.q, whole: lib.whole, page: m.page, start: m.start });
    handOver();
    location.hash = "#/read";
  }

  let last = 0;
  shown = { progress, read() {
    progress();
    ctx.refresh();
    const now = performance.now(), done = !lib.reading;
    if (lib.q.trim() && (done || now - last > 1000)) { last = now; void search().then(() => { if (done && shown) announce(`All files read. ${said.textContent}`); }); }
  } };
  progress();
  if (lib.q.trim()) void search();
  if (!lib.entries.length) q.input.value = lib.q = "";
  return { el, found: () => found, clear() {
    const old = store.files.find((f) => f.id === lib.opened);
    if (old && !old.rev) store.remove(old.id);
    Object.assign(lib, { entries: [], full: false, letters: 0, q: "" }); found = []; turn++; q.input.value = ""; progress(); draw();
  } };
});

export const find: ToolDef = {
  id: "find", title: "Search many PDFs", heading: "Search many PDFs at once", group: "Pages and files",
  blurb: "Find a word across a whole folder.",
  lede: "Choose a folder or a few files, type a word or a phrase, and see every place it stands in, with the page. MossPDF reads the files on this device; none of them is changed or sent anywhere.",
  how: "Choose a folder, type the words, then click a place to open the PDF there.",
  accepts: "pdf", noFiles: true,
  next: [],
  options: (ctx) => ui(ctx).el,
  ready: (ctx) => ui(ctx).found().length > 0,
  whyDisabled: () => (!lib.entries.length ? "Choose a folder or some files first." : lib.q.trim() ? "Nothing was found yet." : "Type the words to find."),
  primaryLabel: () => "Save the list",
  summary: () => "A table of file, page and text, for Excel or any spreadsheet.",
  onClear: (ctx) => ui(ctx).clear(),
  destroy() { shown = undefined; setFolderDrop(undefined); },
  async run(ctx) {
    const found = ui(ctx).found();
    if (!found.length) throw new PdfError("unsupported", "Nothing to save yet.");
    return [{ bytes: new TextEncoder().encode(findCsv(found)), name: "search-results.csv", warnings: found.some((f) => f.count > KEEP) ? [{ code: "cut", message: `Only the first ${KEEP} places of each file are in the list.` }] : [] }];
  },
};
