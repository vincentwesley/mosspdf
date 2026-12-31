// Home: no file -> headline, one drop zone, popular tools as cards, recent tools, the grouped tool list. With files it becomes the workbench: bench bar, tools suggested for the file, the list with unfit tools dimmed.
import { isPdfFile, store, type LoadedFile } from "../core/store";
import { cadKindByName } from "../cad/ext";
import { handCad } from "../cad/handoff";
import { getRecent } from "../core/recent";
import { CATALOG, TOOLS, type ToolMeta } from "../tools";
import type { ToolDef } from "../tools/types";
import { h } from "./dom";
import { dropzone, setFilesHandler } from "./dropzone";
import { toolBox } from "./toolicons";

export interface HomeDeps {
  /** Tool modules (loaded before the seal): lets the list dim tools that cannot take the loaded files. */
  defs?: Map<string, ToolDef>;
  /** The working-file bar (ui/benchbar, shipped with the tool chunk). */
  benchBar?: () => HTMLElement;
  /** Makes the sample letter (ui/samples, shipped with the tool chunk). */
  sample?: () => void;
}

// First page without text = probably a scan. Checked once per file, off the render path.
const scanned = new Map<number, boolean>();
async function checkScanned(f: LoadedFile): Promise<void> {
  if (scanned.has(f.id)) return;
  scanned.set(f.id, false);
  try {
    const page = await (await store.doc(f)).getPage(1);
    scanned.set(f.id, (await page.getTextContent()).items.length === 0);
  } catch { /* unreadable: no suggestion */ }
}

interface Sug { href: string; id: string; why: string }
/** The six tools most people come for: big cards on the empty home, above the list of the others. */
const POPULAR = ["merge", "compress", "split", "convert", "sign", "edit"];
/** Tools worth offering for the loaded files, most relevant first (max 5). */
export function suggestFor(files: LoadedFile[]): Sug[] {
  const out: Sug[] = [];
  const add = (id: string, why: string, q = "") => { if (!out.some((s) => s.id === id)) out.push({ id, href: `#/${id}${q}`, why }); };
  const pdfs = files.filter((f) => f.kind === "pdf");
  if (!pdfs.length) { if (files.length) add("images-to-pdf", "Turn your pictures into one PDF"); return out; }
  if (pdfs.length > 1) add("merge", `${pdfs.length} PDFs added`);
  const f = pdfs[0];
  if (f.status === "locked") add("password", "This file needs a password", "?do=remove");
  const i = f.info;
  if (i?.hasForms) add("fill", "It has form fields");
  if (scanned.get(f.id)) add("ocr", "It looks scanned, with no text to select");
  if (i && i.pageCount > 10) { add("pages", `${i.pageCount} pages`); add("split", "Cut it into parts"); }
  if (f.size > 5 * 1024 * 1024) add("compress", "It is a big file");
  add("sign", "Add your signature");
  add("convert", "Save as Word, Excel, text or images");
  return out.slice(0, 5);
}

/** Why a tool cannot take the loaded files, or "" when it can. */
function whyNot(d: ToolDef | undefined, files: LoadedFile[]): string {
  if (!d || !files.length || d.noFiles) return "";
  const pdfs = files.filter((f) => f.kind === "pdf" && f.status !== "error");
  const imgs = files.filter((f) => f.kind === "image");
  if (d.accepts === "images") return imgs.length ? "" : "Needs pictures";
  if (!pdfs.length) return "Needs a PDF";
  if (d.accepts === "pdf-pair" && pdfs.length !== 2) return "Needs two PDFs";
  if (d.id !== "password" && pdfs.every((f) => f.status === "locked")) return "Remove the password first";
  return "";
}

export function homeView(navigate: (hash: string) => void, deps: HomeDeps = {}): { el: HTMLElement; destroy: () => void } {
  const intake = (files: File[]) => {
    const cad = files.filter((f) => cadKindByName(f.name));
    const rest = files.filter((f) => !cad.includes(f));
    if (rest.length) void store.add(rest, "any");
    if (cad.length) { handCad(cad); navigate("#/cad"); } // drawings and models go to the CAD & BIM page, which says what it can do with them
  };
  setFilesHandler(intake);

  // Dropping files on a tool link (card or list item) loads them and opens that tool.
  const droppable = (a: HTMLAnchorElement, t: ToolMeta) => {
    a.dataset.drop = `Drop to open in ${t.title}`;
    const has = (e: DragEvent) => [...(e.dataTransfer?.types ?? [])].includes("Files");
    const over = (e: DragEvent) => { if (has(e)) { e.preventDefault(); e.stopPropagation(); a.classList.add("is-drop"); } };
    a.addEventListener("dragenter", over);
    a.addEventListener("dragover", over);
    a.addEventListener("dragleave", (e) => { if (!a.contains(e.relatedTarget as Node | null)) a.classList.remove("is-drop"); });
    a.addEventListener("drop", (e) => {
      if (!has(e)) return;
      e.preventDefault(); e.stopPropagation();
      a.classList.remove("is-drop");
      document.body.classList.remove("is-dropping");
      const dropped = [...(e.dataTransfer?.files ?? [])];
      if (dropped.length) void store.add(dropped, dropped.some(isPdfFile) ? "pdf" : "any").then(() => navigate(`#/${t.id}`));
    });
    return a;
  };
  const item = (t: ToolMeta, files: LoadedFile[]) => {
    const why = whyNot(deps.defs?.get(t.id), files);
    const a = h("a", { class: `cat__link${why ? " is-dim" : ""}`, attrs: { href: `#/${t.id}`, "data-testid": `tile-${t.id}`, "aria-describedby": `cat-d-${t.id}` } },
      toolBox(t.id), h("span", { class: "cat__title", text: t.title }),
      h("span", { class: "cat__blurb", id: `cat-d-${t.id}`, text: why ? `${why}. ${t.blurb}` : t.blurb }), why ? h("span", { class: "cat__why", text: why, attrs: { "aria-hidden": "true" } }) : null);
    return h("li", { class: "cat__item" }, droppable(a, t));
  };
  /** A large tool card: icon, title and one line (the blurb, or why it is suggested). */
  const card = (t: ToolMeta, line: string, testid: string, href = `#/${t.id}`, top = false) =>
    h("li", {}, droppable(h("a", { class: `card${top ? " card--top" : ""}`, attrs: { href, "data-testid": testid } },
      toolBox(t.id, true), h("span", { class: "card__title", text: t.title }), h("span", { class: "card__line", text: line })), t));
  const cards = (id: string, title: string, items: Node[], testid?: string) => h("section", { class: "home__cards", attrs: { "aria-labelledby": id, ...(testid ? { "data-testid": testid } : {}) } },
    h("h2", { id, class: "home__h", text: title }), h("ul", { class: "cards", attrs: { role: "list" } }, ...items));

  /** The grouped list. `shown`: the tools that stand as cards right above it, left out so that none appears twice. */
  const catalogue = (files: LoadedFile[], shown: readonly string[] = []) => {
    const group = (g: (typeof CATALOG)[number], i: number) => h("section", { class: "cat__group", attrs: { "aria-labelledby": `g-${i}` } },
      h("h2", { id: `g-${i}`, class: "cat__h", text: g.name }), h("ul", { class: "cat__list", attrs: { role: "list" } }, ...g.tools.filter((t) => !shown.includes(t.id)).map((t) => item(t, files))));
    const main = CATALOG.filter((g) => g.name !== "Workflows");
    const wf = CATALOG.find((g) => g.name === "Workflows");
    return h("nav", { class: "cat", attrs: { "aria-labelledby": "all-h" } }, h("h2", { id: "all-h", class: "home__h", text: shown.length ? "More tools" : "All tools" }),
      h("div", { class: "cat__cols" }, ...[0, 2, 4].map((i) => h("div", { class: "cat__col" }, ...main.slice(i, i + 2).map((g) => group(g, CATALOG.indexOf(g)))))), // two groups to a column, on a wide screen
      wf ? h("div", { class: "cat__wf" }, group(wf, CATALOG.indexOf(wf))) : null,
      h("p", { class: "cat__more" }, "Working with drawings or building models? ", h("a", { href: "#/cad", text: "CAD & BIM", attrs: { "data-testid": "home-cad" } })));
  };

  const recent = getRecent().map((id) => TOOLS.find((t) => t.id === id)).filter((t): t is ToolMeta => !!t && !t.hidden);
  const recentRow = recent.length ? h("section", { class: "home__recent", attrs: { "aria-labelledby": "recent-h", "data-testid": "recent" } },
    h("h2", { id: "recent-h", class: "home__h", text: "Recently used" }),
    h("ul", { class: "home__recent-list", attrs: { role: "list" } }, ...recent.map((t) => h("li", {}, h("a", { class: "hs-btn hs-btn--secondary", attrs: { href: `#/${t.id}`, "data-testid": `recent-${t.id}` } }, toolBox(t.id), t.title))))) : null;

  const el = h("div", { class: "view home" });
  const paint = () => {
    const files = store.files;
    if (!files.length) {
      const sample = h("button", { class: "hs-btn hs-btn--secondary", type: "button", text: "Try a sample PDF", attrs: { "data-testid": "sample-pdf" }, on: { click: () => deps.sample?.() } });
      el.replaceChildren(
        h("header", { class: "home__hero" }, h("h1", { text: "PDF tools that stay on your device.", attrs: { tabindex: -1, "data-testid": "view-heading" } })),
        h("div", { class: "home__drop" }, dropzone({ hint: "PDFs or pictures. You can also paste a file.", actions: [sample] })),
        cards("pop-h", "Popular tools", POPULAR.map((id) => TOOLS.find((t) => t.id === id)).filter((t): t is ToolMeta => !!t).map((t) => card(t, t.blurb, `pop-${t.id}`)), "popular"),
        ...(recentRow ? [recentRow] : []), catalogue(files, POPULAR));
      return;
    }
    const sug = suggestFor(files);
    el.replaceChildren(
      h("header", { class: "home__hero home__hero--bench" }, h("h1", { text: files.length > 1 ? "Your files" : "Your file", attrs: { tabindex: -1, "data-testid": "view-heading" } })),
      ...(deps.benchBar ? [deps.benchBar()] : []),
      ...(sug.length ? [cards("sug-h", files.length > 1 ? "Suggested for these files" : "Suggested for this file",
        sug.map((s, i) => { const t = TOOLS.find((x) => x.id === s.id); return t ? card(t, s.why, `suggest-${s.id}`, s.href, i === 0) : null; }).filter((n): n is HTMLLIElement => !!n), "suggested")] : []),
      ...(recentRow ? [recentRow] : []), catalogue(files));
    for (const f of files) if (f.kind === "pdf" && f.status === "ready" && !scanned.has(f.id)) void checkScanned(f).then(() => { if (el.isConnected && scanned.get(f.id)) paint(); });
  };
  paint();
  // Repaint only when the set of files or their states change (not on every busy tick).
  const sig = () => store.files.map((f) => `${f.id}:${f.status}`).join(",");
  let last = sig();
  const unsub = store.subscribe(() => { const s = sig(); if (s !== last) { last = s; paint(); } });
  return { el, destroy: unsub };
}
