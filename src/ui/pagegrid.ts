// Page grid: lazy thumbnails, rotate/delete/select, reorder by drag handle, buttons or Alt+Arrow keys.
import { store, type LoadedFile } from "../core/store";
import { renderThumb } from "../core/render";
import { announce, h } from "./dom";
import { icon, type IconName } from "./icons";
import { history, rangeBetween, shiftSelected, shownSize } from "./gridlogic";
import { sortable } from "./sortable";
import { openViewer, type ViewPage } from "./viewer";
import { moveTo } from "./dropmath";
import { dlg } from "./dialog";
import { pruneFile, thumbKey, thumbs } from "../core/thumbcache";

/** Thumbnail sizes: grid minimum width (`--thumb`) and the width the page is rendered at, in CSS px. Remembered in localStorage `mosspdf.thumb`. */
const SIZES = { S: { min: "8rem", px: 140 }, M: { min: "11rem", px: 220 }, L: { min: "16rem", px: 320 } } as const;
type SizeKey = keyof typeof SIZES;
const loadSize = (): SizeKey => { try { const v = localStorage.getItem("mosspdf.thumb"); if (v === "S" || v === "M" || v === "L") return v; } catch { /* storage blocked */ } return "M"; };
const idle = (fn: () => void): (() => void) => {
  if ("requestIdleCallback" in window) { const id = requestIdleCallback(fn, { timeout: 1500 }); return () => cancelIdleCallback(id); }
  const id = setTimeout(fn, 120);
  return () => clearTimeout(id);
};

/** `blank`: a new empty page (size in points as shown, before `rotate`) that sits next to `file`'s page `page`; it has no page of its own. */
export interface PageItem { id: number; file: LoadedFile; page: number; rotate: number; selected: boolean; blank?: { w: number; h: number } }
interface Card { li: HTMLLIElement; canvas: HTMLCanvasElement; skel: HTMLElement; key: string; cancel?: () => void; label: HTMLElement; thumb: HTMLElement; src: HTMLElement; badge: HTMLElement; check: HTMLInputElement }
interface Snap { order: PageItem[]; rot: number[] }

let uid = 1;
export const newItem = (file: LoadedFile, page: number): PageItem => ({ id: uid++, file, page, rotate: 0, selected: false });

/** Width and height in points as the card shows the page (turns applied). */
export function itemSize(item: PageItem): { w: number; h: number } | undefined {
  if (item.blank) return shownSize(item.blank, 0, item.rotate);
  const sz = item.file.info?.pageSizes[item.page - 1];
  return sz && shownSize(sz, sz.rotate, item.rotate);
}
/** An empty page for after `prev`, as big as `prev` looks. */
export const blankAfter = (prev: PageItem): PageItem => ({ ...newItem(prev.file, prev.page), blank: itemSize(prev) ?? { w: 595, h: 842 } });
const keyOf = (i: PageItem) => `${i.file.id}.${i.file.rev ?? 0}:${i.page}:${i.rotate}:${i.blank ? 1 : 0}`;

export function pageGrid(o: { items: () => PageItem[]; set: (p: PageItem[]) => void; selectable: boolean; showFile: boolean; onChange: () => void }) {
  const cards = new Map<number, Card>();
  const byLi = new WeakMap<Element, PageItem>();
  const bulk = !o.selectable; // merge and organize: toolbar with undo/redo and multi-select; extract keeps plain click-to-select
  const hist = history<Snap>(50);
  /** The last state sync() saw, and whether an action of this grid already put the step before it in the history. A change nobody here made (a tool editing `items`) is recorded and reported. */
  let last: Snap | undefined, recorded = false;
  const record = () => { hist.push(snap()); recorded = true; };
  const known = new Set<number>();
  let tags = new Map<string | number, number>(), anchor = -1, selectMode = false;
  const snap = (): Snap => ({ order: o.items().slice(), rot: o.items().map((i) => i.rotate) });
  let size = loadSize();
  const blit = (to: HTMLCanvasElement, from: CanvasImageSource & { width: number; height: number }) => {
    to.width = from.width; to.height = from.height;
    to.getContext("2d")?.drawImage(from, 0, 0);
  };
  const sizeBar = h("fieldset", { class: "pg-size", attrs: { "data-testid": "pg-size" } }, h("legend", { text: "Thumbnails" }),
    ...(Object.keys(SIZES) as SizeKey[]).map((k) => {
      const input = h("input", { type: "radio", attrs: { name: `pg-size-${uid++}`, value: k, "data-testid": `pg-size-${k}` } }) as HTMLInputElement;
      input.checked = k === size;
      input.addEventListener("change", () => {
        size = k;
        try { localStorage.setItem("mosspdf.thumb", k); } catch { /* storage blocked */ }
        applySize();
        for (const [id, c] of cards) { const it = o.items().find((x) => x.id === id); if (it && c.key) { c.key = ""; draw(it, c); } } // only cards on screen (offscreen ones have no key) redraw
      });
      return h("label", { attrs: { "aria-label": { S: "Small", M: "Medium", L: "Large" }[k] } }, input, h("span", { attrs: { "aria-hidden": "true" }, text: k }));
    }));
  const sel = () => o.items().filter((i) => i.selected);
  const ul = h("ul", { class: "pg-grid", attrs: { role: "list", "data-testid": "page-grid", "aria-label": "Pages" } });
  const applySize = () => { ul.style.setProperty("--thumb", SIZES[size].min); ul.dataset.size = size; }; // CSSOM: no style attribute under our CSP
  applySize();
  const io = new IntersectionObserver((entries) => {
    for (const e of entries) {
      const item = byLi.get(e.target);
      const c = item && cards.get(item.id);
      if (!c || !item) continue;
      if (e.isIntersecting) draw(item, c);
      else release(c);
    }
  }, { rootMargin: "100% 0px" }); // a screen ahead: on phones the grid can start more than 500px below the fold

  function draw(item: PageItem, c: Card) {
    const key = keyOf(item);
    if (c.key === key) return;
    c.cancel?.();
    c.key = key;
    if (item.blank) { // nothing to render: a white sheet of the right shape
      const s = itemSize(item)!;
      c.canvas.width = 220;
      c.canvas.height = Math.round(220 * s.h / s.w);
      const g = c.canvas.getContext("2d");
      if (g) { g.fillStyle = "#fff"; g.fillRect(0, 0, c.canvas.width, c.canvas.height); }
      c.li.classList.add("is-drawn");
      return;
    }
    pruneFile(item.file.id, item.file.rev);
    const ck = thumbKey(item.file.id, item.file.rev, item.page, item.rotate, size);
    const hit = thumbs.get(ck);
    if (hit) { blit(c.canvas, hit); c.li.classList.add("is-drawn"); return; }
    // quick first paint at a third of the width, then the sharp render off-screen and swapped in when idle
    let dead = false, stop: (() => void) | undefined;
    c.cancel = () => { dead = true; stop?.(); };
    const px = SIZES[size].px;
    store.doc(item.file).then((doc) => {
      if (dead) return;
      const r1 = renderThumb(doc, item.page, item.rotate, c.canvas, Math.round(px / 3));
      stop = r1.cancel;
      return r1.done.then(() => {
        if (dead) return;
        c.li.classList.add("is-drawn");
        stop = idle(() => {
          if (dead) return;
          const off = document.createElement("canvas");
          const r2 = renderThumb(doc, item.page, item.rotate, off, px);
          stop = r2.cancel;
          void r2.done.then(async () => {
            if (dead) return;
            blit(c.canvas, off);
            thumbs.put(ck, await createImageBitmap(off));
          }).catch((e) => console.warn("thumbnail failed", e));
        });
      });
    }).catch((e) => { console.warn("thumbnail failed", e); c.key = ""; });
  }
  function release(c: Card) { // free offscreen canvases
    c.cancel?.();
    c.key = "";
    c.li.classList.remove("is-drawn");
    c.canvas.width = c.canvas.height = 0;
  }

  const move = (id: number, to: number, focus = true) => {
    const items = o.items().slice();
    const from = items.findIndex((i) => i.id === id);
    if (from < 0 || to < 0 || to >= items.length) return;
    record();
    items.splice(to, 0, ...items.splice(from, 1));
    o.set(items);
    sync();
    announce(`Page ${from + 1} moved to position ${to + 1} of ${items.length}.`);
    if (focus) cards.get(id)?.li.querySelector<HTMLElement>("[data-focus]")?.focus();
    o.onChange();
  };
  const rotate = (item: PageItem, d: number) => {
    record();
    item.rotate = (item.rotate + d + 360) % 360;
    sync();
    o.onChange();
    announce(`Page rotated to ${item.rotate} degrees.`);
  };
  const remove = (item: PageItem) => {
    record();
    const items = o.items();
    const i = items.findIndex((x) => x.id === item.id);
    o.set(items.filter((x) => x.id !== item.id));
    sync();
    o.onChange();
    announce(`Page removed. ${o.items().length} pages left.`);
    const next = o.items()[Math.min(i, o.items().length - 1)];
    (next && cards.get(next.id)?.li.querySelector<HTMLElement>("[data-focus]"))?.focus();
  };

  // ---- large page viewer (click, Enter or the eye button; see ui/viewer.ts). Rotate and delete go through this grid's history. ----
  let viewer: { close: () => void } | undefined;
  const toView = (item: PageItem, i: number): ViewPage => ({
    doc: () => store.doc(item.file), page: item.page, rotate: item.rotate, label: `Page ${i + 1}`, size: itemSize(item), blank: !!item.blank,
    cacheKey: (s) => thumbKey(item.file.id, item.file.rev, item.page, item.rotate, s),
  });
  const openAt = (item: PageItem, opener: HTMLElement) => {
    viewer = openViewer({
      pages: () => o.items().map(toView), start: o.items().findIndex((x) => x.id === item.id), opener,
      onRotate: (i, d) => { const it = o.items()[i]; if (it) rotate(it, d); },
      onDelete: (i) => { const it = o.items()[i]; if (it) remove(it); },
    });
  };

  const action = (name: IconName, label: string, fn: () => void, testid: string, disabled = false) =>
    h("button", { class: "pg__btn", type: "button", disabled, attrs: { "aria-label": label, title: label, "data-testid": testid }, on: { click: fn } }, icon(name));

  function build(item: PageItem): Card {
    const canvas = h("canvas", { class: "pg__canvas", attrs: { "aria-hidden": "true" } });
    const skel = h("div", { class: "pg__skel", attrs: { "aria-hidden": "true" } },
      h("div", { class: "hs-skel" }, h("i"), h("i"), h("i")), h("span", { class: "pg__skelnum" }));
    const thumb = o.selectable || bulk
      ? h("button", { class: "pg__thumb", type: "button", attrs: { "data-focus": true, "data-testid": "page-select" } }, skel, canvas)
      : h("div", { class: "pg__thumb", attrs: { tabindex: 0, "data-focus": true, role: "group" } }, skel, canvas);
    const label = h("span", { class: "pg__label" });
    const src = h("span", { class: "pg__src" });
    const badge = h("span", { class: "pg__badge", attrs: { "aria-hidden": "true" } });
    const check = h("input", { type: "checkbox", attrs: { "data-testid": "page-check" } });
    check.addEventListener("click", (e) => pick(item, e.shiftKey)); // Shift extends from the last pick; sync() puts the box back in step
    const li = h("li", { class: "pg", attrs: { "data-testid": "page-card", "data-page-id": item.id } }, thumb, badge, h("span", { class: "pg__chk" }, check, h("span", { class: "pg__chk__box", attrs: { "aria-hidden": "true" } }, icon("check"))), h("div", { class: "pg__meta" }, label, src), h("div", { class: "pg__bar" }));
    byLi.set(li, item);
    (thumb as HTMLElement).addEventListener("click", (e: MouseEvent) => {
      if (!(selectMode || e.ctrlKey || e.metaKey || e.shiftKey)) openAt(item, thumb as HTMLElement);
      else if (o.selectable) { item.selected = !item.selected; sync(); o.onChange(); }
      else pick(item, e.shiftKey);
    });
    (thumb as HTMLElement).addEventListener("keyup", (e: KeyboardEvent) => { if (e.key === " ") e.preventDefault(); }); // a button would otherwise click (select) on key up
    (thumb as HTMLElement).addEventListener("keydown", (e: KeyboardEvent) => {
      const i = o.items().findIndex((x) => x.id === item.id);
      if (e.key === " " && !e.altKey && !e.ctrlKey && !e.metaKey) { e.preventDefault(); pick(item, e.shiftKey); return; }
      if (e.shiftKey && !e.altKey && /^Arrow(Left|Right|Up|Down)$/.test(e.key)) { e.preventDefault(); extend(i, i + (/Left|Up/.test(e.key) ? -1 : 1)); return; }
      if (e.key === "Enter" && !e.altKey) { e.preventDefault(); openAt(item, thumb as HTMLElement); return; }
      const group = bulk && item.selected && sel().length > 1; // a focused page inside the selection moves with it
      if (e.altKey && (e.key === "ArrowLeft" || e.key === "ArrowUp")) { e.preventDefault(); if (group) shift(-1); else move(item.id, i - 1); }
      else if (e.altKey && (e.key === "ArrowRight" || e.key === "ArrowDown")) { e.preventDefault(); if (group) shift(1); else move(item.id, i + 1); }
      else if (e.key === "Delete") { e.preventDefault(); if (group) removeSel(); else remove(item); }
    });
    io.observe(li);
    return { li, canvas, skel, key: "", label, thumb, src, badge, check };
  }

  // ---- selection and bulk actions (merge, organize) ----
  function pick(item: PageItem, range: boolean) {
    const items = o.items();
    const i = items.findIndex((x) => x.id === item.id);
    if (range && anchor >= 0 && anchor < items.length) for (const k of rangeBetween(anchor, i)) items[k].selected = true;
    else { item.selected = !item.selected; anchor = i; }
    sync();
    o.onChange(); // the action bar depends on the selection (Save pages with "only the selected pages")
    announce(`${sel().length} of ${items.length} pages selected.`);
  }
  function shift(dir: -1 | 1) {
    const next = shiftSelected(o.items(), (x) => x.selected, dir);
    if (next.every((x, i) => x === o.items()[i])) return;
    record();
    o.set(next);
    sync();
    announce(`${sel().length} pages moved ${dir < 0 ? "earlier" : "later"}.`);
    o.onChange();
  }
  /** The selected pages, or every page when none is selected. */
  function rotateSel(d: number) {
    const some = sel().length > 0;
    const list = some ? sel() : o.items();
    if (!list.length) return;
    record();
    for (const i of list) i.rotate = (i.rotate + d + 360) % 360;
    sync();
    announce(`${some ? list.length : "All"} pages rotated.`);
    o.onChange();
  }
  function removeSel() {
    const n = sel().length;
    if (!n) return;
    record();
    o.set(o.items().filter((x) => !x.selected));
    sync();
    announce(`${n} pages removed. ${o.items().length} pages left.`);
    o.onChange();
  }
  /** Shift+Arrow: the selection runs from the anchor to the page the focus moves to. */
  function extend(from: number, to: number) {
    const items = o.items();
    const j = Math.min(Math.max(to, 0), items.length - 1);
    if (anchor < 0 || anchor >= items.length || !sel().length) anchor = from;
    const [a, b] = [Math.min(anchor, j), Math.max(anchor, j)];
    items.forEach((x, k) => (x.selected = k >= a && k <= b));
    sync();
    o.onChange();
    cards.get(items[j].id)?.thumb.focus();
    announce(`${sel().length} of ${items.length} pages selected.`);
  }
  /** Puts `set` (kept in page order) so the first lands at 1-based `pos`. */
  function moveSet(set: PageItem[], pos: number) {
    const items = o.items();
    const idx = set.map((x) => items.indexOf(x)).filter((i) => i >= 0).sort((a, b) => a - b);
    if (!idx.length) return;
    const next = moveTo(items, idx, pos);
    if (next.every((x, i) => x === items[i])) return;
    record();
    o.set(next);
    sync();
    o.onChange();
    const at = next.indexOf(items[idx[0]]) + 1;
    announce(idx.length > 1 ? `${idx.length} pages moved to positions ${at} to ${at + idx.length - 1} of ${next.length}.` : `Page ${idx[0] + 1} moved to position ${at} of ${next.length}.`);
  }
  // "Move to…": a small dialog for phones and anyone who would rather not drag
  let mvDlg: HTMLDialogElement | undefined, mvSet: PageItem[] = [], mvFrom: HTMLElement | null = null;
  function openMove(set: PageItem[]) {
    mvSet = set;
    const n = o.items().length;
    if (!mvDlg) {
      const input = h("input", { class: "hs-input", id: "pg-mv-n", type: "number", attrs: { required: true, min: 1, inputmode: "numeric", "data-testid": "move-to-input" } });
      const go = (pos: number) => { mvDlg!.close(); moveSet(mvSet, pos); };
      const btn = (text: string, testid: string, fn: () => void) => h("button", { class: "hs-btn hs-btn--secondary", type: "button", text, attrs: { "data-testid": testid }, on: { click: fn } });
      mvDlg = dlg("Move pages", "pg-mv-h", "move-to-dialog", "pg-mv",
        h("form", { class: "pg-mv__form", on: { submit: (e) => { e.preventDefault(); go(input.valueAsNumber); } } },
          h("label", { attrs: { for: "pg-mv-n" } }),
          input,
          h("div", { class: "pg-mv__row" },
            h("button", { class: "hs-btn", type: "submit", text: "Move", attrs: { "data-testid": "move-to-go" } }),
            btn("To start", "move-to-start", () => go(1)),
            btn("To end", "move-to-end", () => go(o.items().length)))));
      mvDlg.addEventListener("close", () => mvFrom?.focus());
      document.body.append(mvDlg);
    }
    const first = o.items().findIndex((x) => x === set[0]);
    mvDlg.querySelector("h2")!.textContent = set.length > 1 ? `Move ${set.length} pages` : `Move page ${first + 1}`;
    mvDlg.querySelector("label")!.textContent = `Move to position (1 to ${n})`;
    const input = mvDlg.querySelector<HTMLInputElement>("input")!;
    input.max = String(n);
    input.value = String(first + 1);
    mvFrom = document.activeElement as HTMLElement | null;
    mvDlg.showModal();
    input.focus();
    input.select();
  }
  // "More" on a card: one shared menu (native popover: Esc and a click outside close it), placed under the button that opened it
  let menuItem: PageItem | undefined, menuFrom: HTMLButtonElement | undefined;
  const mitem = (name: IconName, text: string, testid: string, fn: (it: PageItem) => void) =>
    h("button", { class: "menu__item", type: "button", attrs: { role: "menuitem", tabindex: -1, "data-testid": testid }, on: { click: () => { const it = menuItem; pgMenu.hidePopover(); if (it) fn(it); } } }, icon(name), h("span", { text }));
  const indexOf = (it: PageItem) => o.items().findIndex((x) => x.id === it.id);
  const mView = mitem("eye", "View large", "page-preview-btn", (it) => { const i = indexOf(it); if (i >= 0) openAt(it, menuFrom ?? (cards.get(it.id)!.thumb as HTMLElement)); });
  const mLeft = mitem("rotateL", "Rotate left", "page-rotate-left", (it) => rotate(it, -90));
  const mTo = mitem("moveTo", "Move to…", "page-move-to", (it) => openMove(it.selected && sel().length > 1 ? sel() : [it]));
  const mUp = mitem("left", "Move earlier", "page-move-earlier", (it) => move(it.id, indexOf(it) - 1, false));
  const mDn = mitem("right", "Move later", "page-move-later", (it) => move(it.id, indexOf(it) + 1, false));
  const pgMenu = h("div", { class: "menu pg-menu", attrs: { popover: "auto", role: "menu", "aria-label": "Page actions", "data-testid": "page-menu" } }, mView, mLeft, mTo, mUp, mDn);
  const menuButtons = () => [...pgMenu.querySelectorAll<HTMLButtonElement>("button:not(:disabled)")];
  pgMenu.addEventListener("keydown", (e) => {
    const list = menuButtons(), i = list.indexOf(document.activeElement as HTMLButtonElement);
    const to = e.key === "ArrowDown" ? i + 1 : e.key === "ArrowUp" ? i - 1 : e.key === "Home" ? 0 : e.key === "End" ? list.length - 1 : null;
    if (to === null) { if (e.key === "Tab") pgMenu.hidePopover(); return; }
    e.preventDefault();
    list[(to + list.length) % list.length]?.focus();
  });
  pgMenu.addEventListener("toggle", (e) => {
    const open = (e as ToggleEvent).newState === "open";
    menuFrom?.setAttribute("aria-expanded", String(open));
    if (open) return;
    // closed by Esc, a pick or a click elsewhere: the focus goes back to the card unless it already moved on (the viewer, a dialog)
    const back = menuFrom, it = menuItem;
    menuItem = undefined;
    queueMicrotask(() => {
      if (document.querySelector("dialog[open]")) return;
      const a = document.activeElement;
      if (a && a !== document.body && !pgMenu.contains(a)) return;
      (back?.isConnected ? back : it && cards.get(it.id)?.li.querySelector<HTMLElement>("[data-testid=page-more]"))?.focus();
    });
  });
  function openMenu(item: PageItem, from: HTMLButtonElement) {
    if (pgMenu.matches(":popover-open") && menuItem === item) { pgMenu.hidePopover(); return; }
    if (!pgMenu.isConnected) document.body.append(pgMenu);
    const i = indexOf(item), n = o.items().length;
    mUp.disabled = i <= 0;
    mDn.disabled = i >= n - 1;
    mTo.disabled = n < 2;
    mView.setAttribute("aria-label", `View page ${i + 1} large`);
    menuItem = item; menuFrom = from;
    pgMenu.showPopover();
    const r = from.getBoundingClientRect(), mw = pgMenu.offsetWidth, mh = pgMenu.offsetHeight;
    const left = Math.max(8, Math.min(r.right - mw, innerWidth - mw - 8));
    const top = r.bottom + 4 + mh > innerHeight - 8 ? Math.max(8, r.top - mh - 4) : r.bottom + 4;
    pgMenu.style.setProperty("left", `${left}px`); // CSSOM: no style attribute under our CSP
    pgMenu.style.setProperty("top", `${top}px`);
    menuButtons()[0]?.focus();
  }
  const duplicate = () => {
    if (!sel().length) return;
    record();
    const copy = (x: PageItem): PageItem => { const c = { ...x, id: uid++, selected: false }; known.add(c.id); return c; }; // known: a copy is not a new file
    o.set(o.items().flatMap((x) => (x.selected ? [x, copy(x)] : [x])));
    sync();
    o.onChange();
    announce(`${sel().length} pages duplicated.`);
  };
  const reverse = () => { record(); o.set(o.items().slice().reverse()); sync(); o.onChange(); announce("Page order reversed."); };
  const resetOrder = () => {
    const fi = (x: PageItem) => store.files.findIndex((f) => f.id === x.file.id);
    record();
    o.set(o.items().slice().sort((a, b) => fi(a) - fi(b) || a.page - b.page)); // stable: a blank page stays after the page it came with
    sync();
    o.onChange();
    announce("Original order restored.");
  };
  function step(dir: -1 | 1) {
    const to = dir < 0 ? hist.undo(snap()) : hist.redo(snap());
    if (!to) { announce(dir < 0 ? "Nothing to undo." : "Nothing to redo."); return; }
    to.order.forEach((it, i) => (it.rotate = to.rot[i]));
    recorded = true;
    o.set(to.order);
    sync();
    announce(`${dir < 0 ? "Undone" : "Redone"}. ${to.order.length} pages.`);
    o.onChange();
  }
  const tbtn = (text: string, fn: () => void, testid: string) =>
    h("button", { class: "hs-btn hs-btn--secondary pg-bar__btn", type: "button", text, attrs: { "data-testid": testid }, on: { click: fn } });
  const tb = bulk ? {
    undo: tbtn("Undo", () => step(-1), "pg-undo"), redo: tbtn("Redo", () => step(1), "pg-redo"),
    mode: tbtn("Select", () => { selectMode = !selectMode; sync(); }, "pg-select-mode"),
    rl: tbtn("Rotate left", () => rotateSel(-90), "pg-sel-rotate-left"), rr: tbtn("Rotate right", () => rotateSel(90), "pg-sel-rotate-right"),
    up: tbtn("Move earlier", () => shift(-1), "pg-sel-earlier"), dn: tbtn("Move later", () => shift(1), "pg-sel-later"),
    mv: tbtn("Move to…", () => openMove(sel()), "pg-sel-move-to"), dup: tbtn("Duplicate", duplicate, "pg-sel-duplicate"),
    del: tbtn("Delete", removeSel, "pg-sel-delete"),
    rev: tbtn("Reverse order", reverse, "pg-reverse"), reset: tbtn("Reset order", resetOrder, "pg-reset"),
    clear: tbtn("Clear selection", () => { o.items().forEach((i) => (i.selected = false)); sync(); announce("Selection cleared."); }, "pg-sel-clear"),
    count: h("span", { class: "pg-bar__count", attrs: { "data-testid": "pg-sel-count", "aria-live": "polite" } }),
  } : null;
  const grp = (...b: HTMLElement[]) => h("div", { class: "pg-bar__grp" }, ...b);
  // the bar holds what works on every page; the moves, copy and delete appear in a second bar (sticky while scrolling) once pages are selected
  const selbar = tb && h("div", { class: "pg-selbar", hidden: true, attrs: { role: "toolbar", "aria-label": "Selected pages", "data-testid": "pg-selbar" } },
    tb.count, grp(tb.up, tb.dn, tb.mv), grp(tb.dup, tb.del), tb.clear);
  const wrap = h("div", { class: "pg-wrap" },
    h("div", { class: "pg-bar", attrs: { ...(tb ? { role: "toolbar", "aria-label": "Page tools" } : {}) } }, ...(tb ? [grp(tb.undo, tb.redo), grp(tb.mode, tb.rl, tb.rr), grp(tb.rev, tb.reset)] : []), sizeBar),
    ...(selbar ? [selbar] : []), ul);
  const keys = (e: KeyboardEvent) => {
    const t = e.target as HTMLElement | null;
    if (!wrap.isConnected || wrap.closest("[hidden]") || e.altKey || t?.closest("dialog.viewer")) return;
    if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
    const k = e.key.toLowerCase();
    if (e.ctrlKey || e.metaKey) {
      if (k === "z") { if (!e.shiftKey && !hist.canUndo) return; step(e.shiftKey ? 1 : -1); } // nothing of ours to undo: the bench's undo answers
      else if (k === "y") step(1);
      else if (k === "a") { o.items().forEach((i) => (i.selected = true)); sync(); announce(`All ${o.items().length} pages selected.`); }
      else return;
    } else if (k === "r") { // R turns the selected pages right, Shift+R left; with none selected, the focused page
      const focused = o.items().find((i) => i.id === Number((t?.closest("[data-page-id]") as HTMLElement | null)?.dataset.pageId));
      if (!sel().length && !focused) return;
      if (!sel().length && focused) { record(); focused.rotate = (focused.rotate + (e.shiftKey ? 270 : 90)) % 360; sync(); o.onChange(); announce(`Page rotated to ${focused.rotate} degrees.`); }
      else rotateSel(e.shiftKey ? -90 : 90);
    } else return;
    e.preventDefault();
  };
  if (bulk) document.addEventListener("keydown", keys);

  function sync() {
    const items = o.items();
    const fresh = items.some((i) => !i.blank && !known.has(i.id)); // the files changed: fresh items, so the old history no longer applies
    if (fresh) { tags = new Map(); anchor = -1; hist.clear(); }
    items.forEach((i) => known.add(i.id)); // ever seen, so an undo that brings a deleted page back is not a new file
    const many = new Set(items.map((i) => i.file.id)).size > 1;
    for (const i of items) if (!tags.has(i.file.id)) tags.set(i.file.id, tags.size);
    const live = new Set(items.map((i) => i.id));
    for (const [id, c] of cards) if (!live.has(id)) { c.cancel?.(); io.unobserve(c.li); c.li.remove(); cards.delete(id); }
    items.forEach((item, i) => {
      let c = cards.get(item.id);
      if (!c) {
        c = build(item);
        cards.set(item.id, c);
        const bar = c.li.querySelector(".pg__bar")!;
        // four on the card (drag, the turn people use most, delete, More); the rest live in the More menu, so each target stays 44px+
        const more = h("button", { class: "pg__btn pg__more", type: "button", attrs: { "aria-haspopup": "menu", "aria-expanded": "false", title: "More", "data-testid": "page-more" }, on: { click: (e) => openMenu(item, e.currentTarget as HTMLButtonElement) } }, icon("more"));
        bar.append(
          h("button", { class: "pg__btn pg__grip", type: "button", attrs: { "aria-label": "Drag to move page", title: "Drag to move page", "data-testid": "page-grip" } }, icon("grip")),
          action("rotateR", "Rotate right", () => rotate(item, 90), "page-rotate-right"),
          action("trash", "Delete page", () => remove(item), "page-delete"),
          more,
        );
      }
      if (ul.children[i] !== c.li) ul.insertBefore(c.li, ul.children[i] ?? null);
      c.label.textContent = `Page ${i + 1}`;
      const sz = itemSize(item);
      const [w, hh] = sz ? [sz.w, sz.h] : [3, 4];
      c.skel.style.setProperty("--ar", `${w} / ${hh}`);
      c.thumb.style.setProperty("--ar", `${w} / ${hh}`);
      c.skel.classList.toggle("pg__skel--wide", w / hh > 0.75);
      c.skel.lastElementChild!.textContent = String(i + 1);
      c.src.textContent = item.blank ? "new blank page" : o.showFile || many ? `${item.file.name}, p. ${item.page}` : item.page !== i + 1 ? `was ${item.page}` : "";
      const tag = tags.get(item.file.id)!;
      if (many) c.li.dataset.tag = String(tag % 3); else delete c.li.dataset.tag;
      c.badge.hidden = !many;
      c.badge.textContent = tag < 26 ? String.fromCharCode(65 + tag) : String(tag + 1);
      const t = c.thumb;
      const desc = `Page ${i + 1} of ${items.length}${item.blank ? ", a new blank page" : ""}${item.rotate ? `, rotated ${item.rotate} degrees` : ""}${o.selectable || bulk ? (item.selected ? ", selected" : ", not selected") : ""}${many ? `, from ${item.file.name}` : ""}. Space selects it. Alt plus arrow keys move it.`;
      t.setAttribute("aria-label", desc);
      if (o.selectable || bulk) t.setAttribute("aria-pressed", String(item.selected));
      c.li.classList.toggle("is-selected", item.selected);
      c.check.checked = item.selected;
      c.check.setAttribute("aria-label", `Select page ${i + 1}`);
      c.li.querySelector("[data-testid=page-more]")?.setAttribute("aria-label", `More for page ${i + 1}`);
      const k = keyOf(item);
      if (c.key && c.key !== k) draw(item, c);
    });
    if (tb) {
      const n = sel().length;
      tb.undo.disabled = !hist.canUndo; tb.redo.disabled = !hist.canRedo;
      tb.mode.setAttribute("aria-pressed", String(selectMode));
      for (const b of [tb.up, tb.dn, tb.mv, tb.dup, tb.del]) b.disabled = n === 0;
      for (const b of [tb.rev, tb.reset]) b.disabled = items.length < 2;
      for (const b of [tb.rl, tb.rr]) { b.disabled = items.length === 0; b.title = n ? "Turn the selected pages" : "Turn every page"; }
      tb.count.textContent = n ? `${n} selected` : "";
      if (selbar) selbar.hidden = n === 0;
    }
    const now = snap();
    const outside = !fresh && !recorded && !!last && (last.order.length !== now.order.length || last.order.some((x, k) => x.id !== now.order[k].id || last!.rot[k] !== now.rot[k]));
    if (outside) hist.push(last!);
    recorded = false;
    last = now;
    if (outside) o.onChange();
  }

  sortable(ul, {
    item: ".pg", handle: ".pg__grip", longPress: ".pg__thumb",
    group: (li) => { const it = byLi.get(li); return it?.selected && sel().length > 1 ? sel().flatMap((x) => cards.get(x.id)?.li ?? []) : [li]; },
    onCommit: (order, moved) => {
      const byId = new Map(o.items().map((i) => [i.id, i]));
      const next = order.map((li) => byId.get(Number(li.dataset.pageId))!).filter(Boolean);
      const first = byLi.get(moved[0])!;
      const from = o.items().indexOf(first);
      if (next.every((x, i) => x === o.items()[i])) return;
      record();
      o.set(next);
      sync();
      o.onChange();
      const at = next.indexOf(first) + 1;
      announce(moved.length > 1 ? `${moved.length} pages moved to positions ${at} to ${at + moved.length - 1} of ${next.length}.` : `Page ${from + 1} moved to position ${at} of ${next.length}.`);
    },
  });
  sync();
  return { el: wrap, sync, destroy: () => { if (pgMenu.matches(":popover-open")) pgMenu.hidePopover(); pgMenu.remove(); mvDlg?.close(); mvDlg?.remove(); viewer?.close(); io.disconnect(); document.removeEventListener("keydown", keys); cards.forEach((c) => c.cancel?.()); } };
}
