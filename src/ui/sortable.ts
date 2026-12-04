// Pointer-event drag reordering (mouse, touch, pen): a lifted ghost follows the pointer, the original stays as a dashed
// placeholder, the other items slide (CSS transforms, set through the CSSOM: the CSP forbids style attributes) to open the gap.
// The DOM order only changes through `onCommit`; Esc or a cancelled pointer leaves everything as it was.
// Buttons/keys are provided by callers (WCAG 2.5.7). `longPress`: on touch, holding this selector's element for 450 ms also starts a drag.
import { autoScrollSpeed, insertionIndex, previewPositions, reorder, type Rect } from "./dropmath";

export interface SortOpts {
  item: string; handle: string; longPress?: string;
  /** Items that travel with the dragged one (the selection); default just the item. */
  group?: (item: HTMLElement) => HTMLElement[];
  /** `order` is the whole list in its new order, `moved` the dragged items. */
  onCommit: (order: HTMLElement[], moved: HTMLElement[]) => void;
}
const reduced = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
const rectOf = (el: HTMLElement): Rect => ({ x: el.offsetLeft, y: el.offsetTop, w: el.offsetWidth, h: el.offsetHeight }); // layout box: ignores our transforms

function ghostOf(item: HTMLElement, n: number): HTMLElement {
  const g = item.cloneNode(true) as HTMLElement;
  for (const e of [g, ...g.querySelectorAll<HTMLElement>("*")]) for (const a of ["id", "data-testid", "data-page-id", "data-file-id", "data-focus"]) e.removeAttribute(a);
  const from = item.querySelectorAll("canvas"), to = g.querySelectorAll("canvas"); // cloned canvases are blank
  from.forEach((c, i) => { to[i].width = c.width; to[i].height = c.height; if (c.width) to[i].getContext("2d")?.drawImage(c, 0, 0); });
  const r = item.getBoundingClientRect();
  const box = document.createElement("div");
  box.className = `sort-ghost${n > 1 ? " sort-ghost--stack" : ""}`;
  box.setAttribute("aria-hidden", "true");
  box.setAttribute("inert", "");
  box.style.setProperty("width", `${r.width}px`);
  box.style.setProperty("height", `${r.height}px`);
  box.append(g);
  if (n > 1) { const c = document.createElement("span"); c.className = "sort-ghost__n"; c.textContent = `${n} pages`; box.append(c); }
  return box;
}

export function sortable(list: HTMLElement, o: SortOpts): void {
  let busy = false;
  list.addEventListener("touchmove", (e) => { if (busy) e.preventDefault(); }, { passive: false });
  const itemsOf = () => [...list.children].filter((c): c is HTMLElement => c instanceof HTMLElement && c.matches(o.item));

  function drag(src: HTMLElement, item: HTMLElement, grab: { x: number; y: number }, id: number, at0: { x: number; y: number }) {
    busy = true;
    const ac = new AbortController(), sig = { signal: ac.signal };
    try { src.setPointerCapture(id); } catch { /* pointer already gone */ }
    const els = itemsOf();
    const moved = (o.group?.(item) ?? [item]).filter((el) => els.includes(el));
    if (!moved.includes(item)) moved.push(item);
    const dIdx = els.flatMap((el, i) => (moved.includes(el) ? [i] : []));
    const ir = item.getBoundingClientRect();
    const ghost = ghostOf(item, moved.length);
    document.body.append(ghost);
    list.classList.add("is-sorting");
    moved.forEach((el) => el.classList.add("is-dragging"));
    let px = at0.x, py = at0.y, at = -1, raf = 0;
    const place = () => ghost.style.setProperty("transform", `translate(${px - (grab.x - ir.left)}px, ${py - (grab.y - ir.top)}px) rotate(2deg)`);
    const update = () => {
      const lr = list.getBoundingClientRect();
      const rects = els.map(rectOf);
      const k = insertionIndex(rects.slice(0, els.length - dIdx.length), px - lr.left - list.clientLeft, py - lr.top - list.clientTop);
      if (k === at) return;
      at = k;
      const pos = previewPositions(rects, dIdx, k);
      els.forEach((el, i) => {
        const dx = pos[i].x - rects[i].x, dy = pos[i].y - rects[i].y;
        if (dx || dy) el.style.setProperty("transform", `translate(${dx}px, ${dy}px)`); else el.style.removeProperty("transform");
      });
    };
    const tick = () => { // keeps scrolling while the pointer rests near an edge
      const v = autoScrollSpeed(py, innerHeight);
      if (v) { scrollBy({ top: v, behavior: "instant" }); update(); }
      raf = requestAnimationFrame(tick);
    };
    const finish = (commit: boolean) => {
      ac.abort();
      cancelAnimationFrame(raf);
      busy = false;
      try { src.releasePointerCapture(id); } catch { /* released already */ }
      const order = commit && at >= 0 ? reorder(els, dIdx, at) : els;
      list.classList.remove("is-sorting");
      els.forEach((el) => { el.style.removeProperty("transform"); el.classList.remove("is-dragging"); });
      if (commit && order.some((el, i) => el !== els[i])) o.onCommit(order, moved);
      const dest = itemsOf()[order.indexOf(moved[0])]?.getBoundingClientRect();
      if (!dest || reduced()) return ghost.remove();
      ghost.style.setProperty("transition", "transform 0.18s ease-out, opacity 0.18s");
      ghost.style.setProperty("transform", `translate(${dest.left}px, ${dest.top}px)`);
      ghost.style.setProperty("opacity", "0.6");
      setTimeout(() => ghost.remove(), 200);
    };
    document.addEventListener("pointermove", (m) => { if (m.pointerId !== id) return; px = m.clientX; py = m.clientY; place(); update(); }, sig);
    document.addEventListener("pointerup", (m) => { if (m.pointerId === id) finish(true); }, sig);
    document.addEventListener("pointercancel", (m) => { if (m.pointerId === id) finish(false); }, sig);
    window.addEventListener("keydown", (e) => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); finish(false); } }, { ...sig, capture: true });
    place();
    update();
    raf = requestAnimationFrame(tick);
  }

  /** Waits for the pointer to move (handle) or hold still (long press) before the drag starts. */
  function press(src: HTMLElement, item: HTMLElement, e: PointerEvent, hold: boolean) {
    const ac = new AbortController(), sig = { signal: ac.signal };
    const grab = { x: e.clientX, y: e.clientY };
    let now = { ...grab }, timer = 0;
    const stop = () => { ac.abort(); clearTimeout(timer); };
    const go = () => { stop(); if (hold) navigator.vibrate?.(15); drag(src, item, grab, e.pointerId, now); };
    document.addEventListener("pointermove", (m) => {
      if (m.pointerId !== e.pointerId) return;
      now = { x: m.clientX, y: m.clientY };
      const d = Math.hypot(now.x - grab.x, now.y - grab.y);
      if (d > (hold ? 10 : 4)) { if (hold) stop(); else go(); }
    }, sig);
    for (const t of ["pointerup", "pointercancel"]) document.addEventListener(t, stop, sig);
    if (hold) timer = window.setTimeout(go, 450);
  }

  list.addEventListener("pointerdown", (e) => {
    if (busy) return;
    const target = e.target as Element;
    const handle = target.closest<HTMLElement>(o.handle);
    const item = (handle ?? target).closest<HTMLElement>(o.item);
    if (!item || item.parentElement !== list) return;
    if (handle && (e.pointerType !== "mouse" || e.button === 0)) { e.preventDefault(); return press(handle, item, e, false); }
    const pressed = o.longPress && e.pointerType === "touch" ? target.closest<HTMLElement>(o.longPress) : null;
    if (pressed) press(pressed, item, e, true);
  });
}
