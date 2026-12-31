// Read and annotate (BIG-ROADMAP v3.2): open a PDF to read it on the device. Find words, jump through the contents list, highlight,
// underline or strike through text by dragging over it, pin notes and draw with a pen; Save writes them as real PDF annotations
// (src/ops/annotate.ts) that other PDF apps list and edit. Text positions come from pdf.js through core/textpos.ts (as in Redact), so a
// highlight follows the words, not the pointer. Keyboard path: search, then "Highlight this match" / "Highlight all"; notes by page number.
import type { PDFDocumentProxy } from "pdfjs-dist/build/pdf.mjs";
import { store, type LoadedFile } from "../core/store";
import { findText } from "../core/detect";
import { takeJump, type Jump } from "../core/jump";
import { layoutText, rangeRects, type PageText, type Rect, type TextItem } from "../core/textpos";
import { dragRange, excerpt, lineRuns, passageRects, simplify, type Pt } from "../core/annot";
import type { AnnotItem } from "../ops/annotate";
import type { OpResult } from "../ops/types";
import { announce, h, plural } from "../ui/dom";
import { checkField, numberField, radioGroup, textField } from "../ui/fields";
import { formInfo, SIGNED_WARNING } from "../ui/formstate";
import { pageView, rectToFractions, type Slot } from "../ui/pageview";
import type { Ctx, ToolDef } from "./types";

type Mode = "read" | "highlight" | "note" | "draw";
type Style = "highlight" | "underline" | "strike";
type Colour = "yellow" | "green" | "pink" | "blue";
const COLOURS: Record<Colour, { label: string; fill: string; ink: string }> = {
  yellow: { label: "Yellow", fill: "#ffd84d", ink: "#b07d00" },
  green: { label: "Green", fill: "#8fe3a8", ink: "#1f8a4c" },
  pink: { label: "Pink", fill: "#ffa3cf", ink: "#c2255c" },
  blue: { label: "Blue", fill: "#9ccdff", ink: "#1c64c8" },
};
const PENS: Record<string, number> = { thin: 1.5, medium: 3, thick: 6 }; // pt
const STYLE_NAME: Record<Style, string> = { highlight: "Highlight", underline: "Underline", strike: "Strike-through" };
const HELP: Record<Mode, string> = {
  read: "Scroll to read. Pick Highlight, Note or Draw above the pages to mark them up.",
  highlight: "Drag across words on a page to mark them. On a phone, switch back to Read to scroll.",
  note: "Click or tap a page where the note should go, then type it in Your notes.",
  draw: "Draw on a page with the mouse, a pen or a finger. On a phone, switch back to Read to scroll.",
};
const UNDO_MAX = 50;
const SVG = "http://www.w3.org/2000/svg";

interface Mark {
  id: number;
  kind: Style | "note" | "ink";
  page: number; // 0-based
  colour: Colour;
  note: string;
  text?: string; // the marked words (highlight, underline, strike)
  rects?: Rect[]; // line boxes (highlight, underline, strike)
  at?: Pt; // top-left of the note icon
  strokes?: Pt[][]; // ink, fractions of the page
  width?: number; // ink, pt
}
interface Hit { page: number; start: number; end: number; rects: Rect[] }
interface Old { page: number; kind: string; text: string; r: Rect }
interface OutlineNode { title: string; dest: unknown; items: OutlineNode[] }

let nextId = 1;
const clone = (m: Mark): Mark => ({ ...m, rects: m.rects?.map((r) => ({ ...r })), at: m.at && [m.at[0], m.at[1]], strokes: m.strokes?.map((s) => s.map((p) => [p[0], p[1]] as Pt)) });
const OLD_KINDS: Record<string, string> = { Text: "Note", FreeText: "Text box", Highlight: "Highlight", Underline: "Underline", StrikeOut: "Strike-through", Squiggly: "Squiggle", Ink: "Drawing", Square: "Box", Circle: "Circle", Line: "Line", Polygon: "Shape", PolyLine: "Line", Stamp: "Stamp", Caret: "Insert mark" };

const ui = (ctx: Ctx) => ctx.local(() => {
  const s = {
    fileId: undefined as number | undefined,
    signed: false,
    marks: [] as Mark[],
    texts: new Map<number, Promise<PageText>>(),
    done: [] as (PageText | undefined)[],
    scanned: 0,
    hits: [] as Hit[],
    at: -1,
    olds: [] as Old[],
    past: [] as Mark[][],
    future: [] as Mark[][],
    current: 0,
    mode: radioGroup({ name: "rdr-mode", legend: "What a click or drag on a page does", value: "read", testid: (v) => `rdr-mode-${v}`, onChange: () => setMode(), options: [["read", "Read"], ["highlight", "Highlight"], ["note", "Note"], ["draw", "Draw"]] }),
    style: radioGroup({ name: "rdr-style", legend: "Mark text as", value: "highlight", testid: (v) => `rdr-style-${v}`, onChange: () => ctx.refresh(), options: [["highlight", "Highlight"], ["underline", "Underline"], ["strike", "Strike-through"]] }),
    colour: radioGroup({ name: "rdr-colour", legend: "Colour", value: "yellow", testid: (v) => `rdr-colour-${v}`, onChange: () => ctx.refresh(), options: (Object.keys(COLOURS) as Colour[]).map((c) => [c, COLOURS[c].label]) }),
    pen: radioGroup({ name: "rdr-pen", legend: "Pen", value: "medium", testid: (v) => `rdr-pen-${v}`, options: [["thin", "Thin"], ["medium", "Medium"], ["thick", "Thick"]] }),
    help: h("p", { class: "sg-help", attrs: { "data-testid": "rdr-help" } }),
    q: textField({ id: "rdr-q", label: "Find in this PDF", testid: "rdr-q", hint: "Enter for the next match, Shift+Enter for the one before. Capital letters do not matter." }),
    whole: checkField({ id: "rdr-whole", label: "Whole words only", testid: "rdr-whole", onChange: () => search() }),
    prev: h("button", { class: "hs-btn hs-btn--secondary", type: "button", text: "Previous", attrs: { "data-testid": "rdr-prev" } }),
    next: h("button", { class: "hs-btn hs-btn--secondary", type: "button", text: "Next", attrs: { "data-testid": "rdr-next" } }),
    count: h("p", { class: "field__msg", attrs: { role: "status", "data-testid": "rdr-count" } }),
    markOne: h("button", { class: "hs-btn hs-btn--secondary", type: "button", text: "Mark this match", attrs: { "data-testid": "rdr-mark-one" } }),
    markAll: h("button", { class: "hs-btn hs-btn--secondary", type: "button", text: "Mark all matches", attrs: { "data-testid": "rdr-mark-all" } }),
    reading: h("p", { class: "sg-help", attrs: { role: "status", "data-testid": "rdr-reading" } }),
    outline: h("div", { class: "rdr-toc", attrs: { "data-testid": "rdr-toc" } }),
    tocBox: h("details", { class: "sg-fold rdr-tocbox", attrs: { "data-testid": "rdr-tocbox" } }),
    oldList: h("ul", { class: "sg-list rdr-olds", attrs: { role: "list", "data-testid": "rdr-olds" } }),
    oldBox: h("details", { class: "sg-fold", attrs: { "data-testid": "rdr-oldbox" } }),
    list: h("ul", { class: "sg-list", attrs: { role: "list", "data-testid": "rdr-list" } }),
    undoBtn: h("button", { class: "hs-btn hs-btn--secondary", type: "button", text: "Undo", attrs: { "data-testid": "rdr-undo" } }),
    redoBtn: h("button", { class: "hs-btn hs-btn--secondary", type: "button", text: "Redo", attrs: { "data-testid": "rdr-redo" } }),
    notePage: numberField({ id: "rdr-notepage", label: "Page number", value: 1, min: 1, step: 1, testid: "rdr-notepage" }),
    addNote: h("button", { class: "hs-btn hs-btn--secondary", type: "button", text: "Add a note", attrs: { "data-testid": "rdr-add-note" } }),
    pageNow: h("span", { class: "rdr-bar__page", attrs: { "data-testid": "rdr-page-now", "aria-live": "off" } }),
    goPage: numberField({ id: "rdr-go", label: "Page to go to", value: 1, min: 1, step: 1, testid: "rdr-go" }),
    go: h("button", { class: "hs-btn hs-btn--secondary", type: "button", text: "Go", attrs: { "aria-label": "Go to page", "data-testid": "rdr-go-btn" } }),
    hint: h("p", { class: "hs-banner hs-banner--info", attrs: { role: "status", "data-testid": "read-hint" } }),
    pv: pageView({ onSlot: (slot) => paintSlot(slot) }),
    root: h("div", { class: "sign rdr", attrs: { "data-mode": "read" } }),
  };
  const sec = (title: string, ...kids: (HTMLElement | null)[]) => h("section", { class: "sg-step" }, h("h3", { text: title }), ...kids.filter((k): k is HTMLElement => !!k));
  s.tocBox.append(h("summary", { text: "Contents" }), s.outline);
  s.oldBox.append(h("summary", { text: "Notes already in this PDF" }), s.oldList);
  const bar = h("div", { class: "rdr-bar", attrs: { "data-testid": "rdr-bar" } }, s.mode.el,
    h("div", { class: "rdr-bar__nav" }, s.pageNow, h("div", { class: "sg-where" }, s.goPage.el, s.go)));
  s.root.append(
    s.hint,
    h("div", { class: "sg-layout" },
      h("div", { class: "sg-side" },
        sec("Find", s.q.el, s.whole.el, h("div", { class: "sg-where" }, s.prev, s.next), s.count, h("div", { class: "sg-where" }, s.markOne, s.markAll)),
        sec("Marking", s.help, s.style.el, s.colour.el, s.pen.el),
        s.tocBox,
        h("section", { class: "sg-placed", attrs: { "aria-labelledby": "rdr-notes-h" } },
          h("h3", { id: "rdr-notes-h", text: "Your notes" }),
          h("p", { class: "sg-help", text: "They are saved as comments, so other PDF apps can show, edit and delete them. Nothing on the pages changes." }),
          h("div", { class: "sg-where" }, s.undoBtn, s.redoBtn),
          s.list,
          h("div", { class: "sg-where" }, s.notePage.el, s.addNote),
          s.reading,
          s.oldBox)),
      h("div", { class: "rdr-main" }, bar, s.pv.el)));

  // ---- modes ----
  const mode = () => s.mode.value() as Mode;
  function showMode() { s.root.dataset.mode = mode(); s.help.textContent = HELP[mode()]; }
  function setMode() { showMode(); ctx.refresh(); }

  // ---- history (snapshots, like Edit) ----
  let base: Mark[] = [];
  const snap = () => s.marks.map(clone);
  function changed() {
    s.past.push(base); if (s.past.length > UNDO_MAX) s.past.shift();
    s.future.length = 0;
    base = snap();
    after();
  }
  function after() { s.undoBtn.disabled = !s.past.length; s.redoBtn.disabled = !s.future.length; paintAll(); renderList(); ctx.refresh(); }
  function stepHistory(dir: -1 | 1) {
    const from = dir < 0 ? s.past : s.future, to = dir < 0 ? s.future : s.past;
    const target = from.pop();
    if (!target) { announce(dir < 0 ? "Nothing to undo." : "Nothing to redo."); return; }
    to.push(snap());
    s.marks = target.map(clone);
    base = snap();
    after();
    announce(`${dir < 0 ? "Undone" : "Redone"}. ${plural(s.marks.length, "note")}.`);
  }
  function reset() { s.past.length = s.future.length = 0; base = []; s.undoBtn.disabled = s.redoBtn.disabled = true; }
  s.undoBtn.addEventListener("click", () => stepHistory(-1));
  s.redoBtn.addEventListener("click", () => stepHistory(1));
  const keys = (e: KeyboardEvent) => {
    const t = e.target as HTMLElement | null;
    if (!s.root.isConnected || !(e.ctrlKey || e.metaKey) || e.altKey) return;
    if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
    const k = e.key.toLowerCase();
    if (k === "z") stepHistory(e.shiftKey ? 1 : -1);
    else if (k === "y") stepHistory(1);
    else return;
    e.preventDefault();
  };
  document.addEventListener("keydown", keys);
  const leave = (e: BeforeUnloadEvent) => { if (s.marks.length) e.preventDefault(); };
  addEventListener("beforeunload", leave);

  function add(m: Omit<Mark, "id">, say?: string): Mark {
    const mark = { ...m, id: nextId++ };
    s.marks.push(mark);
    changed();
    announce(say ?? `${label(mark)} added.`);
    return mark;
  }
  const colour = () => s.colour.value() as Colour;
  const label = (m: Mark) => `${m.kind === "note" ? "Note" : m.kind === "ink" ? "Drawing" : STYLE_NAME[m.kind]}, page ${m.page + 1}${m.text ? `: “${excerpt(m.text, 48)}”` : ""}`;

  // ---- page text: read once per page, shared by search and highlighting ----
  let measurer: CanvasRenderingContext2D | undefined;
  function textOf(i: number): Promise<PageText> {
    const f = ctx.file!;
    let p = s.texts.get(i);
    if (!p) {
      p = (async () => {
        const doc = await store.doc(f);
        const page = await doc.getPage(i + 1);
        const vp = page.getViewport({ scale: 1 });
        const tc = await page.getTextContent();
        const g = (measurer ??= document.createElement("canvas").getContext("2d")!);
        const measure = (it: TextItem) => {
          if (it.str.length > 400) return undefined;
          g.font = `100px ${tc.styles[it.fontName ?? ""]?.fontFamily ?? "sans-serif"}`;
          return Array.from({ length: it.str.length + 1 }, (_, n) => g.measureText(it.str.slice(0, n)).width);
        };
        const pt = layoutText((tc.items as unknown as TextItem[]).filter((it) => "str" in it), vp.transform, vp.width, vp.height, measure);
        const olds = (await page.getAnnotations()).flatMap((a): Old[] => {
          const kind = OLD_KINDS[a.subtype as string];
          if (!kind || !Array.isArray(a.rect)) return [];
          const fr = rectToFractions(vp, a.rect as [number, number, number, number]);
          return [{ page: i, kind, text: String(a.contentsObj?.str ?? "").trim(), r: { x: fr.left, y: fr.top, w: fr.width, h: fr.height } }];
        });
        if (s.fileId === f.id) { s.done[i] = pt; s.olds.push(...olds); }
        page.cleanup();
        return pt;
      })();
      s.texts.set(i, p);
    }
    return p;
  }
  async function scan(f: LoadedFile) {
    const n = f.info!.pageCount;
    for (let i = 0; i < n; i++) {
      if (s.fileId !== f.id) return;
      try { await textOf(i); } catch (e) { console.warn("page text failed", e); }
      if (s.fileId !== f.id) return;
      s.scanned = i + 1;
      s.reading.textContent = s.scanned < n ? `Reading the text: page ${s.scanned} of ${n}` : "";
      if (s.q.input.value.trim() && (i % 10 === 9 || s.scanned === n)) search(true);
    }
    renderOlds();
    if (!s.done.some((p) => p?.text.trim())) s.reading.textContent = "No text was found in this PDF, so it can't be searched or highlighted. If it is a scan, run OCR first. Notes and drawings still work.";
  }

  // ---- drawing the marks on the pages ----
  function paintAll() { s.pv.slots.forEach(paintSlot); }
  function paintSlot(slot: Slot) {
    slot.overlay.querySelectorAll(".rdr-mark, .rdr-note, .rdr-ink, .rdr-hit").forEach((e) => e.remove());
    for (const [k, hit] of s.hits.entries()) if (hit.page === slot.index) for (const r of hit.rects) {
      const el = h("div", { class: `rdr-hit${k === s.at ? " rdr-hit--now" : ""}`, attrs: { "aria-hidden": "true", "data-testid": "rdr-hit" } });
      box(el, r); slot.overlay.append(el);
    }
    const inks = s.marks.filter((m) => m.page === slot.index && m.kind === "ink");
    if (inks.length) slot.overlay.append(inkSvg(slot, inks));
    for (const m of s.marks) {
      if (m.page !== slot.index) continue;
      if (m.kind === "note") {
        const el = h("button", { class: "rdr-note", type: "button", attrs: { "aria-label": `${label(m)}${m.note ? `: ${excerpt(m.note, 60)}` : " (empty)"}. Opens it in Your notes.`, "data-testid": "rdr-note", "data-mark": m.id } });
        el.style.left = `${m.at![0] * 100}%`; el.style.top = `${m.at![1] * 100}%`;
        el.style.setProperty("--c", COLOURS[m.colour].fill);
        el.addEventListener("click", (e) => { e.stopPropagation(); focusRow(m); });
        slot.overlay.append(el);
      } else if (m.rects) for (const r of m.rects) {
        const el = h("div", { class: `rdr-mark rdr-mark--${m.kind}`, attrs: { "aria-hidden": "true", "data-testid": "rdr-mark", "data-mark": m.id } });
        el.style.setProperty("--c", m.kind === "highlight" ? COLOURS[m.colour].fill : COLOURS[m.colour].ink);
        box(el, r); slot.overlay.append(el);
      }
    }
  }
  function box(el: HTMLElement, r: Rect) { el.style.left = `${r.x * 100}%`; el.style.top = `${r.y * 100}%`; el.style.width = `${r.w * 100}%`; el.style.height = `${r.h * 100}%`; }
  const pageSize = (i: number): [number, number] => {
    const vp = s.pv.slots[i]?.vp;
    if (vp) return [vp.width, vp.height];
    const sz = ctx.file?.info?.pageSizes[i];
    return sz ? ((sz.rotate / 90) % 2 ? [sz.h, sz.w] : [sz.w, sz.h]) : [612, 792];
  };
  function inkSvg(slot: Slot, inks: Mark[]): SVGSVGElement {
    const [w, hh] = pageSize(slot.index);
    const svg = document.createElementNS(SVG, "svg");
    svg.setAttribute("class", "rdr-ink"); svg.setAttribute("viewBox", `0 0 ${w} ${hh}`); svg.setAttribute("preserveAspectRatio", "none"); svg.setAttribute("aria-hidden", "true");
    for (const m of inks) for (const st of m.strokes!) svg.append(polyline(st, w, hh, COLOURS[m.colour].ink, m.width!, m.id));
    return svg;
  }
  function polyline(st: Pt[], w: number, hh: number, colour: string, width: number, id?: number): SVGPolylineElement {
    const pl = document.createElementNS(SVG, "polyline");
    pl.setAttribute("points", (st.length === 1 ? [st[0], st[0]] : st).map((p) => `${(p[0] * w).toFixed(2)},${(p[1] * hh).toFixed(2)}`).join(" "));
    pl.setAttribute("fill", "none"); pl.setAttribute("stroke", colour); pl.setAttribute("stroke-width", String(width));
    pl.setAttribute("stroke-linecap", "round"); pl.setAttribute("stroke-linejoin", "round");
    if (id !== undefined) pl.dataset.mark = String(id);
    return pl;
  }

  // ---- pointer on a page: highlight (drag over words), note (click), draw (pen) ----
  function wire(slot: Slot) {
    const at = (e: PointerEvent): Pt => { const b = slot.overlay.getBoundingClientRect(); return [Math.min(1, Math.max(0, (e.clientX - b.left) / b.width)), Math.min(1, Math.max(0, (e.clientY - b.top) / b.height))]; };
    slot.overlay.addEventListener("pointerdown", (e) => {
      const m = mode();
      if (e.target !== slot.overlay && !(e.target as Element).closest?.(".rdr-ink, .rdr-mark, .rdr-hit")) return;
      if (m === "read" || (e.pointerType === "mouse" && e.button !== 0)) return;
      if (m === "note") return; // a click, handled below
      e.preventDefault();
      slot.overlay.setPointerCapture(e.pointerId);
      const start = at(e);
      if (m === "highlight") void dragHighlight(slot, start, at);
      else drawInk(slot, start, at);
    });
    slot.overlay.addEventListener("click", (e) => {
      if (mode() !== "note" || (e.target !== slot.overlay && !(e.target as Element).closest?.(".rdr-ink, .rdr-mark, .rdr-hit"))) return;
      const p = at(e as PointerEvent);
      void s.pv.ensure(slot.index).then(() => placeNote(slot.index, [p[0] - 0.012, p[1] - 0.012]));
    });
  }
  async function dragHighlight(slot: Slot, start: Pt, at: (e: PointerEvent) => Pt) {
    const ov = slot.overlay;
    let end = start;
    let pt: PageText | undefined;
    const ghosts: HTMLElement[] = [];
    const show = () => {
      ghosts.splice(0).forEach((g) => g.remove());
      if (!pt) return;
      const d = dragRange(pt, start, end);
      if (!d) return;
      for (const r of passageRects(pt, d.start, d.end)) {
        const g = h("div", { class: `rdr-mark rdr-mark--${s.style.value()} rdr-mark--ghost`, attrs: { "aria-hidden": "true" } });
        g.style.setProperty("--c", s.style.value() === "highlight" ? COLOURS[colour()].fill : COLOURS[colour()].ink);
        box(g, r); ov.append(g); ghosts.push(g);
      }
    };
    const move = (m: PointerEvent) => { end = at(m); show(); };
    const stop = (u: PointerEvent, ok: boolean) => {
      ov.removeEventListener("pointermove", move); ov.removeEventListener("pointerup", up); ov.removeEventListener("pointercancel", cancel);
      end = at(u);
      ghosts.splice(0).forEach((g) => g.remove());
      if (!ok) return;
      if (!pt) { pending = true; return; }
      finish();
    };
    let pending = false;
    const finish = () => {
      const d = pt && dragRange(pt, start, end);
      if (!d) { if (pt && !pt.text.trim()) announce("This page has no text to mark. Use Draw, or run OCR first."); return; }
      if (Math.hypot(end[0] - start[0], end[1] - start[1]) < 0.003) return; // a tap, not a drag
      const style = s.style.value() as Style;
      add({ kind: style, page: slot.index, colour: colour(), note: "", text: d.text, rects: passageRects(pt!, d.start, d.end) });
    };
    const up = (u: PointerEvent) => stop(u, true);
    const cancel = (u: PointerEvent) => stop(u, false);
    ov.addEventListener("pointermove", move); ov.addEventListener("pointerup", up); ov.addEventListener("pointercancel", cancel);
    try { pt = await textOf(slot.index); } catch { announce("The text on this page could not be read."); return; }
    show();
    if (pending) finish();
  }
  function drawInk(slot: Slot, start: Pt, at: (e: PointerEvent) => Pt) {
    const ov = slot.overlay;
    const [w, hh] = pageSize(slot.index);
    const width = PENS[s.pen.value()] ?? 3;
    const pts: Pt[] = [start];
    const svg = document.createElementNS(SVG, "svg");
    svg.setAttribute("class", "rdr-ink rdr-ink--ghost"); svg.setAttribute("viewBox", `0 0 ${w} ${hh}`); svg.setAttribute("preserveAspectRatio", "none"); svg.setAttribute("aria-hidden", "true");
    const pl = polyline(pts, w, hh, COLOURS[colour()].ink, width);
    svg.append(pl); ov.append(svg);
    const move = (m: PointerEvent) => {
      for (const ev of m.getCoalescedEvents?.() ?? [m]) pts.push(at(ev));
      pl.setAttribute("points", pts.map((p) => `${(p[0] * w).toFixed(2)},${(p[1] * hh).toFixed(2)}`).join(" "));
    };
    const stop = (ok: boolean) => {
      ov.removeEventListener("pointermove", move); ov.removeEventListener("pointerup", up); ov.removeEventListener("pointercancel", cancel);
      svg.remove();
      if (!ok) return;
      const line = simplify(pts, 0.4 / Math.max(w, hh)).slice(0, 4000);
      // one drawing per page: a new stroke joins the newest drawing on that page made in the last few seconds, so a word written in
      // several strokes is one comment in the list, not five
      const last = s.marks.at(-1);
      if (last && last.kind === "ink" && last.page === slot.index && last.colour === colour() && last.width === width && Date.now() - lastInk < 4000 && last.strokes!.length < 200) {
        last.strokes!.push(line);
        changed();
      } else add({ kind: "ink", page: slot.index, colour: colour(), note: "", strokes: [line], width });
      lastInk = Date.now();
    };
    const up = () => stop(true);
    const cancel = () => stop(false);
    ov.addEventListener("pointermove", move); ov.addEventListener("pointerup", up); ov.addEventListener("pointercancel", cancel);
  }
  let lastInk = 0;
  function placeNote(page: number, p: Pt) {
    const [w, hh] = pageSize(page);
    const m = add({ kind: "note", page, colour: colour(), note: "", at: [Math.min(Math.max(p[0], 0), 1 - 20 / w), Math.min(Math.max(p[1], 0), 1 - 20 / hh)] }, `Note added on page ${page + 1}. Type it in Your notes.`);
    focusRow(m);
  }
  function focusRow(m: Mark) {
    const ta = s.list.querySelector<HTMLTextAreaElement>(`textarea[data-mark="${m.id}"]`);
    ta?.scrollIntoView({ block: "nearest" });
    ta?.focus({ preventScroll: true });
  }
  s.addNote.addEventListener("click", () => {
    const i = Number(s.notePage.input.value) - 1;
    if (!s.pv.slots[i]) { s.notePage.setError("Type a page number that exists in this PDF."); return; }
    s.notePage.setError(null);
    const taken = s.marks.filter((m) => m.kind === "note" && m.page === i).length;
    void s.pv.ensure(i).then(() => { s.pv.slots[i].wrap.scrollIntoView({ block: "start" }); placeNote(i, [0.9, Math.min(0.9, 0.03 + taken * 0.05)]); });
  });

  // ---- the list of notes ----
  function renderList() {
    const marks = [...s.marks].sort((a, b) => a.page - b.page || a.id - b.id);
    const active = document.activeElement as HTMLElement | null;
    const keep = active?.dataset.mark && active.tagName === "TEXTAREA" ? active.dataset.mark : undefined;
    s.list.replaceChildren(...marks.map((m) => {
      const id = `rdr-c-${m.id}`;
      const ta = h("textarea", { class: "hs-input rdr-comment", id, attrs: { rows: m.kind === "note" ? 3 : 2, maxlength: 5000, "data-testid": "rdr-comment", "data-mark": m.id, placeholder: m.kind === "note" ? "Type your note" : "Add a comment (optional)" } });
      ta.value = m.note;
      ta.addEventListener("input", () => { m.note = ta.value; base = snap(); paintNote(m); ctx.refresh(); });
      const swatch = h("span", { class: `rdr-swatch rdr-swatch--${m.kind}`, attrs: { "aria-hidden": "true" } });
      swatch.style.setProperty("--c", m.kind === "highlight" || m.kind === "note" ? COLOURS[m.colour].fill : COLOURS[m.colour].ink);
      return h("li", { class: "rdr-row", attrs: { "data-testid": "rdr-row", "data-mark": m.id } },
        h("div", { class: "rdr-row__head" }, swatch, h("label", { class: "rdr-row__what", text: label(m), attrs: { for: id } })),
        ta,
        m.kind === "note" && !m.note.trim() ? h("p", { class: "field__msg", text: "Type something in this note, or remove it.", attrs: { "data-testid": "rdr-empty" } }) : null,
        h("div", { class: "rdr-row__acts" },
          h("button", { class: "hs-btn hs-btn--secondary", type: "button", text: "Show", attrs: { "aria-label": `Show ${label(m)} on the page`, "data-testid": "rdr-show" }, on: { click: () => show(m) } }),
          h("button", { class: "hs-btn hs-btn--secondary", type: "button", text: "Remove", attrs: { "aria-label": `Remove ${label(m)}`, "data-testid": "rdr-remove" }, on: { click: () => remove(m) } })));
    }));
    if (keep) s.list.querySelector<HTMLElement>(`textarea[data-mark="${keep}"]`)?.focus({ preventScroll: true });
  }
  function paintNote(m: Mark) {
    if (m.kind !== "note") return;
    const b = s.pv.slots[m.page]?.overlay.querySelector<HTMLElement>(`.rdr-note[data-mark="${m.id}"]`);
    b?.setAttribute("aria-label", `${label(m)}${m.note ? `: ${excerpt(m.note, 60)}` : " (empty)"}. Opens it in Your notes.`);
    const row = s.list.querySelector(`.rdr-row[data-mark="${m.id}"]`);
    const msg = row?.querySelector('[data-testid="rdr-empty"]');
    if (m.note.trim()) msg?.remove();
    else if (row && !msg) row.querySelector(".rdr-row__acts")?.before(h("p", { class: "field__msg", text: "Type something in this note, or remove it.", attrs: { "data-testid": "rdr-empty" } }));
  }
  function remove(m: Mark) {
    s.marks.splice(s.marks.indexOf(m), 1);
    changed();
    announce(`${label(m)} removed.`);
  }
  function show(m: Mark) {
    const slot = s.pv.slots[m.page];
    const y = m.rects?.[0]?.y ?? m.at?.[1] ?? m.strokes?.[0]?.[0]?.[1] ?? 0;
    scrollToSpot(slot, y);
    slot.overlay.querySelectorAll<Element>(`[data-mark="${m.id}"]`).forEach((el) => { el.classList.add("rdr-flash"); setTimeout(() => el.classList.remove("rdr-flash"), 1200); });
    if (m.kind === "note") slot.overlay.querySelector<HTMLElement>(`.rdr-note[data-mark="${m.id}"]`)?.focus({ preventScroll: true });
  }
  function scrollToSpot(slot: Slot, y: number) {
    const r = slot.wrap.getBoundingClientRect();
    const top = scrollY + r.top + y * r.height - innerHeight * 0.3;
    scrollTo({ top: Math.max(0, top), behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  }

  // ---- notes already in the file ----
  function renderOlds() {
    const olds = [...s.olds].sort((a, b) => a.page - b.page);
    s.oldBox.hidden = !olds.length;
    s.oldBox.querySelector("summary")!.textContent = `Notes already in this PDF (${olds.length})`;
    s.oldList.replaceChildren(...olds.slice(0, 500).map((o) => h("li", { class: "sg-row", attrs: { "data-testid": "rdr-old" } },
      h("span", { class: "sg-row__what", text: `${o.kind}, page ${o.page + 1}${o.text ? `: ${excerpt(o.text, 80)}` : ""}` }),
      h("button", { class: "hs-btn hs-btn--secondary", type: "button", text: "Show", attrs: { "aria-label": `Show the ${o.kind.toLowerCase()} on page ${o.page + 1}` }, on: { click: () => {
        const slot = s.pv.slots[o.page];
        scrollToSpot(slot, o.r.y);
        const el = h("div", { class: "rdr-old rdr-flash", attrs: { "aria-hidden": "true" } });
        box(el, o.r); slot.overlay.append(el);
        setTimeout(() => el.remove(), 1600);
      } } }))));
  }

  // ---- search ----
  function search(keepPlace = false) {
    const q = s.q.input.value;
    const was = s.hits[s.at];
    s.hits = [];
    if (q.trim()) s.done.forEach((pt, page) => { if (pt) for (const d of findText(pt.text, q, s.whole.input.checked)) s.hits.push({ page, start: d.start, end: d.end, rects: lineRuns(rangeRects(pt, d.start, d.end)) }); });
    s.at = keepPlace && was ? s.hits.findIndex((x) => x.page === was.page && x.start === was.start) : s.hits.length ? 0 : -1;
    if (!keepPlace && s.hits.length) { const near = s.hits.findIndex((x) => x.page >= s.current); s.at = near >= 0 ? near : 0; }
    status();
    paintAll();
    if (!keepPlace && s.at >= 0) reveal();
    ctx.refresh();
  }
  function status() {
    const n = ctx.file?.info?.pageCount ?? 0;
    const more = s.scanned < n ? ` Still reading: page ${s.scanned} of ${n}.` : "";
    s.count.textContent = !s.q.input.value.trim() ? "" : s.hits.length ? `Match ${s.at + 1} of ${s.hits.length}, page ${s.hits[s.at].page + 1}.${more}` : `No matches.${more}`;
    s.prev.disabled = s.next.disabled = s.hits.length < 2;
    s.markOne.disabled = s.at < 0;
    s.markAll.disabled = !s.hits.length;
    s.markAll.textContent = s.hits.length > 1 ? `Mark all ${s.hits.length} matches` : "Mark all matches";
  }
  function step(d: number) {
    if (!s.hits.length) { search(); return; }
    s.at = (s.at + d + s.hits.length) % s.hits.length;
    status(); paintAll(); reveal();
    announce(s.count.textContent ?? "");
  }
  function reveal() { const x = s.hits[s.at]; if (x) scrollToSpot(s.pv.slots[x.page], x.rects[0]?.y ?? 0); }
  function markHits(hits: Hit[]) {
    const style = s.style.value() as Style, c = colour();
    const fresh = hits.filter((x) => !s.marks.some((m) => m.kind === style && m.page === x.page && m.rects && m.rects[0] && Math.abs(m.rects[0].x - x.rects[0].x) < 1e-4 && Math.abs(m.rects[0].y - x.rects[0].y) < 1e-4));
    if (!fresh.length) { announce("Those words are already marked."); return; }
    for (const x of fresh) s.marks.push({ id: nextId++, kind: style, page: x.page, colour: c, note: "", text: s.done[x.page]!.text.slice(x.start, x.end), rects: x.rects.map((r) => ({ ...r })) });
    changed();
    announce(`${plural(fresh.length, "match", "matches")} marked as ${STYLE_NAME[style].toLowerCase()}.`);
  }
  let typing: ReturnType<typeof setTimeout> | undefined;
  s.q.input.addEventListener("input", () => { clearTimeout(typing); typing = setTimeout(() => search(), 250); });
  s.q.input.addEventListener("keydown", (e) => {
    if (e.key !== "Enter") return;
    e.preventDefault();
    clearTimeout(typing);
    if (!s.hits.length || s.count.textContent === "") search(); else step(e.shiftKey ? -1 : 1);
  });
  s.prev.addEventListener("click", () => step(-1));
  s.next.addEventListener("click", () => step(1));
  s.markOne.addEventListener("click", () => { const x = s.hits[s.at]; if (x) markHits([x]); });
  s.markAll.addEventListener("click", () => markHits(s.hits));

  // ---- contents ----
  async function loadOutline(doc: PDFDocumentProxy, fid: number) {
    const out = ((await doc.getOutline().catch(() => null)) ?? []) as unknown as OutlineNode[];
    if (s.fileId !== fid) return;
    s.tocBox.hidden = !out.length;
    s.tocBox.open = out.length > 0 && innerWidth >= 1024;
    let budget = 600;
    const tree = (nodes: OutlineNode[], depth: number): HTMLElement => h("ul", { class: "rdr-toc__list", attrs: { role: "list" } }, ...nodes.slice(0, Math.max(0, budget)).map((n) => {
      budget--;
      const b = h("button", { class: "rdr-toc__item", type: "button", text: n.title || "(no title)", attrs: { "data-testid": "rdr-toc-item" } });
      b.addEventListener("click", () => void jumpTo(doc, n.dest, fid));
      return h("li", {}, b, n.items?.length && depth < 5 && budget > 0 ? tree(n.items, depth + 1) : null);
    }));
    s.outline.replaceChildren(tree(out, 0));
  }
  async function jumpTo(doc: PDFDocumentProxy, dest: unknown, fid: number) {
    try {
      const d = typeof dest === "string" ? await doc.getDestination(dest) : dest;
      if (!Array.isArray(d) || d[0] == null || s.fileId !== fid) return;
      const i = typeof d[0] === "number" ? d[0] : await doc.getPageIndex(d[0] as Parameters<PDFDocumentProxy["getPageIndex"]>[0]);
      const slot = s.pv.slots[i];
      if (!slot) return;
      let y = 0;
      if ((d[1] as { name?: string } | undefined)?.name === "XYZ" && typeof d[3] === "number") {
        const vp = await s.pv.ensure(i);
        y = Math.min(1, Math.max(0, vp.convertToViewportPoint(0, d[3])[1] / vp.height));
      }
      scrollToSpot(slot, y);
      announce(`Page ${i + 1}.`);
    } catch (e) { console.warn("outline jump failed", e); }
  }

  // ---- which page is on screen ----
  const seen = new Map<number, number>();
  const io = new IntersectionObserver((entries) => {
    for (const e of entries) seen.set(Number((e.target as HTMLElement).dataset.page), e.intersectionRatio);
    let best = s.current, bestR = 0;
    seen.forEach((r, i) => { if (r > bestR) { bestR = r; best = i; } });
    if (best !== s.current || !s.pageNow.textContent) { s.current = best; s.pageNow.textContent = `Page ${best + 1} of ${s.pv.slots.length}`; }
  }, { threshold: [0, 0.25, 0.5, 0.75, 1] });
  s.go.addEventListener("click", () => {
    const i = Number(s.goPage.input.value) - 1;
    if (!s.pv.slots[i]) { s.goPage.setError("No such page."); return; }
    s.goPage.setError(null);
    scrollToSpot(s.pv.slots[i], 0);
  });
  s.goPage.input.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); s.go.click(); } });

  /** From Search many PDFs: the words already in the search box, and the place that was picked. Its page is read first, so a long file opens there at once. */
  async function goTo(f: LoadedFile, j: Jump) {
    s.q.input.value = j.q; s.whole.input.checked = j.whole;
    await textOf(j.page).catch(() => undefined);
    if (s.fileId !== f.id) return;
    s.current = j.page;
    search();
    const at = s.hits.findIndex((x) => x.page === j.page && x.start === j.start);
    if (at >= 0 && at !== s.at) { s.at = at; status(); paintAll(); reveal(); }
  }
  function load(f: LoadedFile | undefined) {
    const j = f && takeJump(f.id);
    s.fileId = f?.id;
    s.signed = false;
    s.marks = []; s.texts.clear(); s.done = []; s.scanned = 0; s.hits = []; s.at = -1; s.olds = []; s.current = 0;
    seen.clear(); io.disconnect();
    reset();
    s.count.textContent = s.reading.textContent = "";
    s.pv.setFile(f);
    s.pv.slots.forEach((slot) => { wire(slot); io.observe(slot.wrap); });
    s.pageNow.textContent = f ? `Page 1 of ${s.pv.slots.length}` : "";
    renderList(); renderOlds(); status();
    s.tocBox.hidden = true;
    if (f) {
      void store.doc(f).then((doc) => loadOutline(doc, f.id)).catch(() => undefined);
      void (j ? goTo(f, j) : Promise.resolve()).then(() => scan(f)).catch((e) => { console.warn("scan failed", e); s.reading.textContent = "The text of this PDF could not be read. Notes and drawings still work."; });
      formInfo(ctx, f).then((i) => { if (s.fileId === f.id && i.signed !== s.signed) { s.signed = i.signed; ctx.refresh(); } }, () => undefined);
    }
  }
  showMode();
  return Object.assign(s, { load, stop: () => { document.removeEventListener("keydown", keys); removeEventListener("beforeunload", leave); io.disconnect(); clearTimeout(typing); } });
});

export const read: ToolDef = {
  id: "read", title: "Read and annotate", heading: "Read and annotate a PDF", group: "Edit",
  blurb: "Find words, highlight, add notes and draw.",
  lede: "Read a PDF here: search it, jump through its contents, highlight or underline text, pin notes and draw. Your marks are saved as comments that other PDF apps can show and edit.",
  how: "Add a PDF, mark it up, then save a copy with your notes.",
  accepts: "pdf",
  next: ["flatten", "compress", "password", "sign"],
  options(ctx) { return ui(ctx).root; },
  sync(ctx) {
    const u = ui(ctx);
    const f = ctx.file;
    if (f?.id !== u.fileId) u.load(f);
    const n = f?.info?.pageCount ?? 1;
    u.notePage.input.max = u.goPage.input.max = String(n);
    u.hint.hidden = !!f;
    u.hint.textContent = "Add a PDF above to start reading.";
    u.root.querySelectorAll<HTMLElement>(".sg-side, .rdr-main").forEach((e) => (e.hidden = !f));
    const m = u.mode.value() as Mode;
    u.style.el.hidden = m !== "highlight" && !u.q.input.value.trim();
    u.pen.el.hidden = m !== "draw";
  },
  warnings(ctx) { return ui(ctx).signed ? [SIGNED_WARNING] : []; },
  ready(ctx) { const u = ui(ctx); return !!ctx.file && u.marks.length > 0 && u.marks.every((m) => m.kind !== "note" || !!m.note.trim()); },
  whyDisabled: (ctx) => {
    const u = ui(ctx);
    if (!ctx.file) return "Add a PDF first.";
    if (!u.marks.length) return "Mark something first: highlight text, add a note or draw.";
    return "Type something in each note, or remove the empty ones.";
  },
  primaryLabel(ctx) { const n = ui(ctx).marks.length; return n ? `Save with ${plural(n, "note")}` : "Save with notes"; },
  summary(ctx) { return `${plural(ui(ctx).marks.length, "note")} saved as PDF comments.`; },
  destroy(ctx) { const u = ui(ctx); u.stop(); u.pv.destroy(); },
  async run(ctx) {
    const u = ui(ctx);
    const items = u.marks.map((m): AnnotItem => {
      const note = m.note.trim() || undefined;
      if (m.kind === "note") return { kind: "note", page: m.page, x: m.at![0], y: m.at![1], color: COLOURS[m.colour].fill, note: m.note };
      if (m.kind === "ink") return { kind: "ink", page: m.page, strokes: m.strokes!, color: COLOURS[m.colour].ink, width: m.width!, note };
      const rects = m.rects!.map((r) => { const x = Math.max(0, r.x), y = Math.max(0, r.y); return { x, y, w: Math.min(1, r.x + r.w) - x, h: Math.min(1, r.y + r.h) - y }; }).filter((r) => r.w > 0 && r.h > 0); // padding can poke past the edge
      return { kind: m.kind, page: m.page, rects, color: m.kind === "highlight" ? COLOURS[m.colour].fill : COLOURS[m.colour].ink, note };
    });
    const r = await ctx.call<OpResult>("annotate", { file: ctx.input(ctx.file!), input: { items }, o: { producerCredit: ctx.producerCredit } });
    return [r];
  },
};
