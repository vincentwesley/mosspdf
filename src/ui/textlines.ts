// Edit PDF, "Change text": the lines of each page as spots to press, a small editor under the picked line, and the page drawn from the changed
// file itself while you type (ops/retext.ts). The edits live with the tool's other items, so Undo, Redo and the list cover them.
import type { PDFDocumentProxy } from "pdfjs-dist/build/pdf.mjs";
import type { Drawn, Keep, PageText, TextEdit, TextLine } from "../ops/retext";
import { badChars, ZH_HINT, zhWouldHelp } from "../core/winansi";
import { openDoc } from "../core/render";
import { h } from "./dom";
import { longField, selectField } from "./fields";
import { rectToFractions, type Slot } from "./pageview";

export type Change = TextEdit & { keep: Keep };
interface Deps {
  /** Reads one page's lines (ops worker). */
  read(page: number): Promise<PageText>;
  /** Draws the edits onto the page's own copy (ops worker). */
  draw(single: Uint8Array, edits: TextEdit[], seen: number[][]): Promise<Drawn & { bytes: Uint8Array }>;
  /** Shows `doc`'s only page in place of the page itself, or the page again. */
  show(page: number, doc: PDFDocumentProxy | undefined): Promise<void>;
  get(page: number): TextEdit[];
  /** `c.text` equal to what was there takes the change away. */
  set(c: Change): void;
  /** Gets a page ready before it is scrolled to, so that Tab and the arrow keys find its lines. */
  ready(page: number): void;
  /** A page was read: how many lines, how many hidden letters. */
  onRead(page: number, lines: number, hidden: number): void;
}
interface PageState { data?: PageText; busy?: Promise<void>; layer: HTMLElement; drawn: string; job: number; note?: Drawn; doc?: PDFDocumentProxy; error?: string }

const KEEP: [Keep, string][] = [["start", "Start of the line"], ["middle", "Middle"], ["end", "End of the line"], ["both", "Both ends (justified)"]];
const AHEAD = 3; // pages read without waiting for a scroll or the keyboard
const font = (l: TextLine) => (l.style.mono ? "monospace" : l.style.serif ? "serif" : "sans-serif");

export function textLines(d: Deps) {
  const pages = new Map<Slot, PageState>();
  let on = false, dead = false;
  let open: { slot: Slot; i: number; el: HTMLElement; before?: TextEdit; sync: () => void } | undefined;
  let queue: Promise<void> = Promise.resolve();

  const said = (l: TextLine) => l.text.trim();
  const changeOf = (slot: Slot, i: number) => d.get(slot.index).find((c) => c.line === i);

  /** Reads a page once; pages are read one after the other. */
  function load(slot: Slot): Promise<void> {
    const p = pages.get(slot);
    if (!p || p.data) return Promise.resolve();
    return (p.busy ??= queue = queue.then(async () => {
      if (dead || !on || pages.get(slot) !== p) { p.busy = undefined; return; }
      try {
        const data = await d.read(slot.index);
        if (dead || pages.get(slot) !== p) return;
        p.data = data;
        spots(slot, p);
        d.onRead(slot.index, data.lines.length, data.hidden);
        if (slot.index < AHEAD) d.ready(slot.index + 1);
        await redraw(slot);
      } catch (e) { p.error = e instanceof Error ? e.message : "This page's text could not be read."; p.busy = undefined; d.onRead(slot.index, 0, 0); }
    }));
  }

  /** One button per line. The page is one tab stop; the arrow keys go from line to line. */
  function spots(slot: Slot, p: PageState): void {
    const vp = slot.vp!;
    p.layer.replaceChildren(...p.data!.lines.map((l, i) => {
      const b = h("button", { class: `tx__line${l.why ? " is-fixed" : ""}`, type: "button", attrs: { tabindex: i ? -1 : 0, "data-testid": "tx-line", "data-line": i }, on: { click: () => pick(slot, i) } });
      put(b, vp, l.box);
      return b;
    }));
    label(slot, p);
  }
  const put = (b: HTMLElement, vp: NonNullable<Slot["vp"]>, box: TextLine["box"]) => {
    const r = rectToFractions(vp, box);
    Object.assign(b.style, { left: `${r.left * 100}%`, top: `${r.top * 100}%`, width: `${r.width * 100}%`, height: `${r.height * 100}%` });
  };
  function label(slot: Slot, p: PageState): void {
    [...p.layer.children].forEach((b, i) => {
      const l = p.data?.lines[i];
      if (!l) return;
      const c = changeOf(slot, i);
      b.classList.toggle("is-changed", !!c);
      b.setAttribute("aria-label", c ? `Changed to: ${c.text || "nothing"}. It said: ${said(l)}` : `${l.why ? "Can't be changed" : "Change"}: ${said(l).includes("\ufffd") ? "text in the file's own codes" : said(l)}`);
    });
  }

  const edits = (slot: Slot): TextEdit[] => d.get(slot.index).map((c) => ({ ...c }));
  /** Draws the page with its changes. Only the newest request counts. */
  async function redraw(slot: Slot): Promise<void> {
    const p = pages.get(slot);
    if (!p?.data) return;
    const list = edits(slot), key = JSON.stringify(list);
    if (key === p.drawn) return;
    p.drawn = key;
    const job = ++p.job;
    label(slot, p);
    let next: PDFDocumentProxy | undefined;
    p.error = undefined;
    try {
      if (list.length) {
        const r = await d.draw(p.data.single, list.map((e) => ({ ...e, page: 0 })), p.data.seen);
        if (job !== p.job || dead) return;
        p.note = r;
        next = await openDoc(r.bytes);
      } else p.note = undefined;
      if (job !== p.job || dead) { void next?.loadingTask.destroy(); return; }
      const old = p.doc;
      p.doc = next;
      await d.show(slot.index, next);
      const at = new Map(p.note?.boxes);
      p.data.lines.forEach((l, i) => put(p.layer.children[i] as HTMLElement, slot.vp!, at.get(i) ?? l.box));
      void old?.loadingTask.destroy();
    } catch (e) { if (job === p.job) p.error = e instanceof Error ? e.message : "This change could not be drawn."; }
    if (job === p.job && open?.slot === slot) open.sync();
  }

  function close(focus = true): void {
    if (!open) return;
    const { slot, i, el } = open;
    open = undefined;
    el.remove();
    const b = pages.get(slot)?.layer.children[i] as HTMLElement | undefined;
    b?.classList.remove("is-open");
    if (focus) b?.focus({ preventScroll: true });
  }

  function pick(slot: Slot, i: number): void {
    const p = pages.get(slot), l = p?.data?.lines[i];
    if (!p || !l) return;
    const again = open?.slot === slot && open.i === i;
    close(false);
    if (again) return;
    const b = p.layer.children[i] as HTMLElement;
    [...p.layer.children].forEach((x) => { (x as HTMLElement).tabIndex = x === b ? 0 : -1; });
    b.classList.add("is-open");
    const done = h("button", { class: "hs-btn hs-btn--sm", type: "button", text: "Done", attrs: { "data-testid": "tx-done" }, on: { click: () => close() } });
    const box = h("div", { class: "tx-ed", attrs: { role: "group", "aria-label": "Change this line", "data-testid": "tx-editor" } });
    const before = changeOf(slot, i);
    let sync = () => { /* nothing to say */ }, start = () => done.focus({ preventScroll: true });
    if (l.why) {
      box.append(h("p", { class: "field__msg", attrs: { "data-testid": "tx-why" }, text: `${l.why} Cover it with White-out and add your own text on top.` }), h("div", { class: "tx-ed__row" }, done));
    } else {
      const grow = () => { f.input.style.height = "auto"; f.input.style.height = `${f.input.scrollHeight + 4}px`; };
      const typed = () => {
        grow();
        const text = f.input.value.replace(/\s+/g, " ");
        const own = new Set(l.chars), bad = badChars([...text].filter((c) => !own.has(c)).join(""));
        f.setMessage(bad.length ? `MossPDF has no letters for ${bad.map((c) => `"${c}"`).join(" ")}.${zhWouldHelp(bad) ? ZH_HINT : ""}` : "", bad.length > 0);
        if (bad.length) return;
        d.set({ page: slot.index, line: i, was: l.text, text: text.trim(), keep: k.input.value as Keep });
        clearTimeout(timer);
        timer = setTimeout(() => void redraw(slot), 180);
      };
      let timer: ReturnType<typeof setTimeout> | undefined;
      const f = longField({ id: "tx-text", label: "Change this line", testid: "tx-text", msgTestId: "tx-msg", reserve: true, value: before?.text ?? said(l), onInput: () => typed() });
      f.input.style.fontFamily = font(l);
      if (l.style.bold) f.input.style.fontWeight = "700";
      if (l.style.italic) f.input.style.fontStyle = "italic";
      const k = selectField({ id: "tx-keep", label: "What stays in place", testid: "tx-keep", options: KEEP, value: before?.keep ?? l.keep });
      k.input.addEventListener("change", typed);
      const back = h("button", { class: "hs-btn hs-btn--secondary hs-btn--sm", type: "button", text: "Put back", attrs: { "data-testid": "tx-back" }, on: { click: () => { f.input.value = said(l); k.input.value = l.keep; typed(); f.input.focus(); } } });
      f.input.addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.isComposing) { e.preventDefault(); close(); } });
      sync = () => {
        back.disabled = !changeOf(slot, i);
        const c = changeOf(slot, i), n = pages.get(slot)?.note, err = pages.get(slot)?.error;
        if (f.input.getAttribute("aria-invalid")) return;
        if (err) { f.setMessage(err, true); return; }
        if (!c) { f.setMessage(""); return; }
        if (!c.text) { f.setMessage("Nothing typed: the line goes."); return; }
        const own = new Set(l.chars), miss = [...new Set([...c.text])].filter((x) => x !== " " && !own.has(x));
        const say: string[] = [];
        if (n?.similar.some((t) => t.trim() === c.text)) say.push(`${miss.length ? `The file's font has no ${miss.slice(0, 6).map((x) => `"${x}"`).join(", ")}` : "The file's font can't write this"}, so this line uses a similar one.`);
        if (n?.tight.some((t) => t.trim() === c.text)) say.push("It runs into what is beside it. Make it shorter, or let another part stay in place.");
        f.setMessage(say.join(" "));
      };
      box.append(f.el, h("div", { class: "tx-ed__row" }, k.el, back, done));
      start = () => { grow(); f.input.focus({ preventScroll: true }); f.input.select(); };
    }
    box.addEventListener("keydown", (e) => {
      if (e.key !== "Escape") return;
      e.stopPropagation(); e.preventDefault();
      if (!l.why) { d.set(before ? { ...before, keep: before.keep ?? l.keep } : { page: slot.index, line: i, was: l.text, text: said(l), keep: l.keep }); void redraw(slot); }
      close();
    });
    // below the line, or above it near the foot of the page
    const r = rectToFractions(slot.vp!, l.box);
    const foot = r.top + r.height > 0.72;
    box.style.setProperty("--x", `${Math.min(r.left, 0.98) * 100}%`);
    if (foot) box.style.bottom = `calc(${(1 - r.top) * 100}% + 6px)`; else box.style.top = `calc(${(r.top + r.height) * 100}% + 6px)`;
    slot.overlay.append(box);
    open = { slot, i, el: box, before, sync };
    sync();
    start(); // in the same tap, or an iPhone keeps its keyboard down
    box.scrollIntoView({ block: "nearest", behavior: "auto" });
  }

  function keys(slot: Slot, e: KeyboardEvent): void {
    const all = [...pages.get(slot)!.layer.children] as HTMLElement[];
    const at = all.indexOf(e.target as HTMLElement);
    const to = e.key === "ArrowDown" || e.key === "ArrowRight" ? at + 1 : e.key === "ArrowUp" || e.key === "ArrowLeft" ? at - 1 : e.key === "Home" ? 0 : e.key === "End" ? all.length - 1 : -1;
    if (at >= 0 && (to === all.length || to < 0) && e.key.startsWith("Arrow")) { // on to the next page, or back to the one before
      const near = [...pages].find(([s]) => s.index === slot.index + (to < 0 ? -1 : 1))?.[1].layer.children;
      const el = near?.[to < 0 ? near.length - 1 : 0] as HTMLElement | undefined;
      if (el) { e.preventDefault(); el.focus(); }
      return;
    }
    if (at < 0 || !all[to]) return;
    e.preventDefault();
    all[at].tabIndex = -1; all[to].tabIndex = 0;
    all[to].focus();
  }

  return {
    /** Call when a page's size is known. */
    add(slot: Slot): void {
      if (pages.has(slot)) return;
      const layer = h("div", { class: "tx", hidden: !on, attrs: { role: "group", "aria-label": `Lines of page ${slot.index + 1}. Arrow keys move between them.` } });
      const p: PageState = { layer, drawn: "[]", job: 0 };
      layer.addEventListener("keydown", (e) => keys(slot, e));
      layer.addEventListener("focusin", () => { d.ready(slot.index + 1); d.ready(slot.index + 2); });
      pages.set(slot, p);
      slot.overlay.prepend(layer);
      if (on) void load(slot);
    },
    /** Lines can be picked while the mode is on. */
    mode(yes: boolean): void {
      if (on === yes) return;
      on = yes;
      if (!on) close(false);
      pages.forEach((p, slot) => { p.layer.hidden = !on; if (on) void load(slot); });
    },
    /** The changes were altered from outside (undo, redo, the list). */
    sync(): void {
      pages.forEach((p, slot) => { if (p.data) void redraw(slot); });
      if (open) { const { slot, i } = open; const c = changeOf(slot, i); const f = open.el.querySelector<HTMLTextAreaElement>("#tx-text"); if (f && document.activeElement !== f) f.value = c?.text ?? said(pages.get(slot)!.data!.lines[i]); open.sync(); }
    },
    /** Codes each page's fonts can draw, for saving. */
    seen: (): Record<number, number[][]> => Object.fromEntries([...pages].flatMap(([s, p]) => (p.data ? [[s.index, p.data.seen]] : []))),
    close: () => close(false),
    reset(): void { close(false); pages.forEach((p) => { p.job++; void p.doc?.loadingTask.destroy(); }); pages.clear(); queue = Promise.resolve(); },
    destroy(): void { dead = true; this.reset(); },
  };
}
