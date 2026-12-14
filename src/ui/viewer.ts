// Full-screen page viewer: one big page, zoom (buttons, keys, Ctrl+wheel, pinch), pan, thumbnail strip, next/prev.
// Shared by the page grid, merge, results and the home bench. Imported statically (a lazy chunk cannot load after the seal).
import type { PDFDocumentProxy } from "pdfjs-dist/build/pdf.mjs";
import { renderThumb } from "../core/render";
import { thumbs } from "../core/thumbcache";
import { h } from "./dom";
import { icon, type IconName } from "./icons";

export interface ViewPage {
  doc: () => Promise<PDFDocumentProxy>;
  page: number; // 1-based page of that document
  rotate: number; // extra turn on top of the page's own, degrees
  label: string;
  size?: { w: number; h: number }; // as shown (turn applied), any unit; gives the shape before the first render
  blank?: boolean; // a new empty page: drawn white, nothing to render
  cacheKey?: (size: string) => string; // thumbcache key for a size tag ("S" | "M" | "L" from the grid, "V" is ours)
}
export interface ViewerOpts {
  pages: ViewPage[] | (() => ViewPage[]); // a function is re-read after rotate/delete
  start: number;
  opener?: HTMLElement | null; // gets focus back on close
  onRotate?: (index: number, delta: number) => void;
  onDelete?: (index: number) => void;
}

const MAX_PX = 16e6, STEP = 1.25, MIN_Z = 0.25, MAX_Z = 6, PAD = 16;
const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));
const px = (n: number) => `${n}px`;

export function openViewer(o: ViewerOpts): { close: () => void; refresh: () => void } {
  const list = () => (typeof o.pages === "function" ? o.pages() : o.pages);
  let at = clamp(o.start, 0, Math.max(0, list().length - 1));
  let z = 1; // multiple of the fit-width size
  let fit: "page" | "width" | null = "page";
  let asp = 1.414; // height / width of the page as shown
  let gen = 0, cancel: (() => void) | undefined, timer = 0;
  const stripCancels = new Set<() => void>();

  const canvas = h("canvas", { class: "viewer__canvas", attrs: { role: "img", "data-testid": "viewer-canvas" } });
  const stage = h("div", { class: "viewer__stage", attrs: { tabindex: 0, role: "region", "aria-label": "Page", "data-testid": "viewer-stage" } }, canvas);
  const count = h("span", { class: "viewer__count", attrs: { "data-testid": "viewer-count" } });
  const zoomText = h("span", { class: "viewer__zoom", attrs: { "data-testid": "viewer-zoom" } });
  const status = h("div", { class: "sr-only", attrs: { role: "status", "aria-live": "polite" } });
  const strip = h("ul", { class: "viewer__strip", attrs: { "data-testid": "viewer-strip", "aria-label": "Pages" } });
  const button = (name: IconName, label: string, testid: string, fn: () => void) =>
    h("button", { class: "viewer__btn", type: "button", attrs: { "aria-label": label, title: label, "data-testid": testid }, on: { click: fn } }, icon(name));
  const prev = button("left", "Previous page", "viewer-prev", () => go(at - 1));
  const next = button("right", "Next page", "viewer-next", () => go(at + 1));
  const bar = h("div", { class: "viewer__bar" }, count, prev, next,
    h("span", { class: "viewer__sep" }),
    button("minus", "Zoom out", "viewer-zoom-out", () => zoomBy(1 / STEP)), zoomText, button("plus", "Zoom in", "viewer-zoom-in", () => zoomBy(STEP)),
    button("fitW", "Fit width", "viewer-fit-width", () => applyFit("width")), button("fitP", "Fit page", "viewer-fit-page", () => applyFit("page")),
    h("span", { class: "viewer__sep" }),
    o.onRotate && button("rotateR", "Rotate page right", "viewer-rotate", () => { o.onRotate!(at, 90); refresh(); }),
    o.onDelete && button("trash", "Delete page", "viewer-delete", () => { o.onDelete!(at); refresh(); }),
    h("span", { class: "viewer__sep viewer__sep--grow" }),
    button("close", "Close", "viewer-close", () => dlg.close()));
  const dlg = h("dialog", { class: "viewer", attrs: { "aria-label": "Page viewer", "data-testid": "viewer" } }, bar, strip, stage, status);

  // ---- geometry: the canvas is laid out at its CSS size inside a scrolling stage; the bitmap is re-rendered to match ----
  const avail = () => ({ w: Math.max(100, stage.clientWidth - 2 * PAD), h: Math.max(100, stage.clientHeight - 2 * PAD) });
  const fitZoom = (m: "page" | "width") => (m === "width" ? 1 : Math.min(1, avail().h / (avail().w * asp)));
  function layout() {
    const w = avail().w * z;
    canvas.style.setProperty("width", px(w));
    canvas.style.setProperty("height", px(w * asp));
    zoomText.textContent = `${Math.round(z * 100)}%`;
  }
  function applyFit(m: "page" | "width") { fit = m; z = fitZoom(m); layout(); stage.scrollTo(0, 0); schedule(0); }
  function setZoom(nz: number, cx = stage.clientWidth / 2, cy = stage.clientHeight / 2) {
    nz = clamp(nz, MIN_Z, MAX_Z);
    if (nz === z) return;
    fit = null;
    const fx = (stage.scrollLeft + cx - canvas.offsetLeft) / canvas.offsetWidth, fy = (stage.scrollTop + cy - canvas.offsetTop) / canvas.offsetHeight;
    z = nz;
    layout();
    stage.scrollLeft = canvas.offsetLeft + fx * canvas.offsetWidth - cx;
    stage.scrollTop = canvas.offsetTop + fy * canvas.offsetHeight - cy;
    schedule(180);
  }
  const zoomBy = (f: number) => setZoom(z * f);

  // ---- rendering: debounced, the previous render cancelled, bitmap capped at MAX_PX; the old pixels stay until the new ones are ready ----
  const schedule = (ms: number) => { clearTimeout(timer); timer = window.setTimeout(render, ms); };
  const white = (w: number) => { canvas.width = w; canvas.height = Math.round(w * asp); const g = canvas.getContext("2d"); if (g) { g.fillStyle = "#fff"; g.fillRect(0, 0, canvas.width, canvas.height); } };
  async function render() {
    cancel?.();
    const my = ++gen, p = list()[at];
    if (!p) return;
    if (p.blank) { white(800); return; }
    const dpr = window.devicePixelRatio || 1;
    const wantPx = Math.min(avail().w * z * dpr, Math.sqrt(MAX_PX / asp));
    const off = document.createElement("canvas");
    try {
      const doc = await p.doc();
      if (my !== gen) return;
      const r = renderThumb(doc, p.page, p.rotate, off, wantPx / Math.min(dpr, 2));
      cancel = r.cancel;
      await r.done;
      if (my !== gen) return;
      canvas.width = off.width;
      canvas.height = off.height;
      canvas.getContext("2d")?.drawImage(off, 0, 0);
      const a = off.height / off.width;
      off.width = off.height = 0;
      if (Math.abs(a - asp) > 0.001) { asp = a; if (fit) z = fitZoom(fit); layout(); }
    } catch (e) { if (my === gen) console.warn("viewer render failed", e); }
  }

  // ---- pages ----
  const announce = () => { status.textContent = ""; setTimeout(() => (status.textContent = `Page ${at + 1} of ${list().length}`), 30); };
  function go(to: number) {
    const n = list().length;
    if (to < 0 || to >= n || to === at) return;
    at = to;
    show(true);
  }
  function show(say: boolean) {
    const pages = list(), p = pages[at];
    if (!p) { dlg.close(); return; }
    gen++; cancel?.();
    count.textContent = `Page ${at + 1} of ${pages.length}`;
    canvas.setAttribute("aria-label", `${p.label}${p.blank ? ", a new blank page" : ""}`);
    (prev as HTMLButtonElement).disabled = at === 0;
    (next as HTMLButtonElement).disabled = at === pages.length - 1;
    // a focused button that turns disabled drops focus to <body>, out of reach of the viewer's keys: move it to the other one, or the page
    const lost = [prev, next].find((b) => (b as HTMLButtonElement).disabled && document.activeElement === b);
    if (lost) { const other = (lost === prev ? next : prev) as HTMLButtonElement; (other.disabled ? stage : other).focus(); }
    if (p.size) asp = p.size.h / p.size.w;
    let hit: ImageBitmap | undefined;
    for (const s of ["V", "L", "M", "S"]) { const k = p.cacheKey?.(s); if (k && (hit = thumbs.get(k))) break; }
    if (hit) { asp = hit.height / hit.width; canvas.width = hit.width; canvas.height = hit.height; canvas.getContext("2d")?.drawImage(hit, 0, 0); }
    else white(40); // placeholder of the right shape
    if (fit) z = fitZoom(fit);
    layout();
    stage.scrollTo(0, 0);
    strip.querySelectorAll("button").forEach((b, i) => { if (i === at) b.setAttribute("aria-current", "true"); else b.removeAttribute("aria-current"); });
    strip.children[at]?.scrollIntoView({ block: "nearest", inline: "nearest", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
    if (say) announce();
    schedule(hit ? 60 : 0);
  }
  function refresh() {
    const n = list().length;
    if (!n) { dlg.close(); return; }
    at = clamp(at, 0, n - 1);
    buildStrip();
    show(true);
  }

  // ---- thumbnail strip: small renders drawn lazily, bitmaps cached under size tag "V" ----
  const io = new IntersectionObserver((es) => {
    for (const e of es) {
      if (!e.isIntersecting) continue;
      io.unobserve(e.target);
      const i = Number((e.target as HTMLElement).dataset.i), p = list()[i], c = e.target.querySelector("canvas");
      if (p && c) drawThumb(p, c);
    }
  }, { root: strip, rootMargin: "300px" });
  function drawThumb(p: ViewPage, c: HTMLCanvasElement) {
    if (p.blank) { c.width = 96; c.height = Math.round(96 * (p.size ? p.size.h / p.size.w : 1.414)); const g = c.getContext("2d"); if (g) { g.fillStyle = "#fff"; g.fillRect(0, 0, c.width, c.height); } return; }
    for (const s of ["V", "S", "M", "L"]) {
      const hit = p.cacheKey && thumbs.get(p.cacheKey(s));
      if (hit) { c.width = hit.width; c.height = hit.height; c.getContext("2d")?.drawImage(hit, 0, 0); return; }
    }
    let dead = false, stop = () => { dead = true; };
    stripCancels.add(() => stop());
    void p.doc().then((doc) => {
      if (dead) return;
      const r = renderThumb(doc, p.page, p.rotate, c, 96);
      stop = r.cancel;
      return r.done.then(async () => { const k = p.cacheKey?.("V"); if (!dead && k) thumbs.put(k, await createImageBitmap(c)); });
    }).catch(() => undefined);
  }
  function buildStrip() {
    stripCancels.forEach((f) => f());
    stripCancels.clear();
    io.disconnect();
    strip.replaceChildren(...list().map((p, i) => {
      const c = h("canvas", { class: "viewer__tc", attrs: { "aria-hidden": "true" } });
      c.width = 48; c.height = Math.round(48 * (p.size ? p.size.h / p.size.w : 1.414));
      const b = h("button", { class: "viewer__thumb", type: "button", attrs: { "aria-label": `Go to page ${i + 1}`, "data-testid": "viewer-thumb" }, on: { click: () => go(i) } }, c, h("span", { class: "viewer__num", text: String(i + 1), attrs: { "aria-hidden": "true" } }));
      const li = h("li", { attrs: { "data-i": i } }, b);
      io.observe(li);
      return li;
    }));
  }

  // ---- keys ----
  dlg.addEventListener("keydown", (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const tall = stage.scrollHeight > stage.clientHeight + 1 && e.target === stage;
    const k = e.key;
    if (k === "ArrowLeft" || k === "PageUp" || (k === "ArrowUp" && !tall)) go(at - 1);
    else if (k === "ArrowRight" || k === "PageDown" || (k === "ArrowDown" && !tall)) go(at + 1);
    else if (k === "Home") go(0);
    else if (k === "End") go(list().length - 1);
    else if (k === "+" || k === "=") zoomBy(STEP);
    else if (k === "-" || k === "_") zoomBy(1 / STEP);
    else if (k === "0") applyFit("page");
    else return;
    e.preventDefault();
  });

  // ---- pointer: Ctrl+wheel zoom, drag to pan, two-finger pinch, swipe when not zoomed ----
  stage.addEventListener("wheel", (e) => {
    if (!e.ctrlKey) return;
    e.preventDefault();
    const r = stage.getBoundingClientRect();
    setZoom(z * Math.exp(-e.deltaY * 0.0025), e.clientX - r.left, e.clientY - r.top);
  }, { passive: false });
  const ptrs = new Map<number, { x: number; y: number }>();
  let base: { x: number; y: number; l: number; t: number; wide: boolean; dist: number; z: number } | undefined;
  const dist = () => { const [a, b] = [...ptrs.values()]; return Math.hypot(a.x - b.x, a.y - b.y); };
  const rebase = () => {
    const [a] = [...ptrs.values()];
    base = a && { x: a.x, y: a.y, l: stage.scrollLeft, t: stage.scrollTop, wide: stage.scrollWidth > stage.clientWidth + 1, dist: ptrs.size > 1 ? dist() : 0, z };
  };
  stage.addEventListener("pointerdown", (e) => { stage.setPointerCapture(e.pointerId); ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY }); rebase(); });
  stage.addEventListener("pointermove", (e) => {
    if (!ptrs.has(e.pointerId) || !base) return;
    ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (ptrs.size >= 2) {
      const [a, b] = [...ptrs.values()], r = stage.getBoundingClientRect();
      if (base.dist) setZoom(base.z * (dist() / base.dist), (a.x + b.x) / 2 - r.left, (a.y + b.y) / 2 - r.top);
    } else if (stage.scrollWidth > stage.clientWidth + 1 || stage.scrollHeight > stage.clientHeight + 1) {
      stage.scrollLeft = base.l - (e.clientX - base.x);
      stage.scrollTop = base.t - (e.clientY - base.y);
    }
  });
  const lift = (e: PointerEvent) => {
    if (!ptrs.has(e.pointerId)) return;
    const dx = e.clientX - (base?.x ?? e.clientX), dy = e.clientY - (base?.y ?? e.clientY);
    const swipe = e.type === "pointerup" && ptrs.size === 1 && e.pointerType !== "mouse" && base && !base.wide && Math.abs(dx) > 60 && Math.abs(dx) > 2 * Math.abs(dy);
    ptrs.delete(e.pointerId);
    rebase();
    if (swipe) go(at + (dx < 0 ? 1 : -1));
  };
  stage.addEventListener("pointerup", lift);
  stage.addEventListener("pointercancel", lift);

  const ro = new ResizeObserver(() => { if (fit) z = fitZoom(fit); layout(); schedule(150); });
  dlg.addEventListener("close", () => {
    clearTimeout(timer); gen++; cancel?.(); io.disconnect(); ro.disconnect();
    stripCancels.forEach((f) => f());
    dlg.remove();
    if (o.opener?.isConnected) o.opener.focus();
  });
  document.body.append(dlg);
  buildStrip();
  dlg.showModal();
  ro.observe(stage);
  show(true);
  stage.focus();
  return { close: () => dlg.close(), refresh };
}
