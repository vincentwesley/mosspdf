// Edit PDF: change the words that are there (ui/textlines.ts, D55), and add text, white-out boxes, highlights, rectangles and lines to the pages
// (sign.ts machinery: page viewer, click to place, drag to move, drag the corner or +/- to resize, arrows nudge, Delete removes; D27).
import type { EditInput, EditItem } from "../ops/edit";
import type { Keep, PageText, TextEdit } from "../ops/retext";
import type { OpResult } from "../ops/types";
import type { Rect } from "../core/textpos";
import { badChars, WIN_ANSI, ZH_HINT, zhWouldHelp } from "../core/winansi";
import { announce, h } from "../ui/dom";
import { clamp, place, resizeHandle, wireBox } from "../ui/boxlayer";
import { checkField, cjkNote, numberField, radioGroup, textField } from "../ui/fields";
import { formInfo, SIGNED_WARNING } from "../ui/formstate";
import { pageView, type Slot } from "../ui/pageview";
import { toPng } from "../ui/sigmaker";
import { textLines, type Change } from "../ui/textlines";
import { baselineRatio } from "./sign";
import type { Ctx, ToolDef } from "./types";

type Kind = "change" | "text" | "image" | "whiteout" | "highlight" | "rect" | "line";
const NAMES: Record<Kind, string> = { change: "Change text", text: "Text", image: "Picture", whiteout: "White-out", highlight: "Highlight", rect: "Rectangle", line: "Line" };
const COLOURS: Record<string, string> = { black: "#000000", blue: "#1a3a8a", red: "#c62828", white: "#ffffff" };
/** Default box size (fractions of the page) for each shape. A line lower than FLAT is level; taller, it runs corner to corner. */
const SIZES: Record<string, [number, number]> = { whiteout: [0.3, 0.04], highlight: [0.3, 0.025], rect: [0.25, 0.1], line: [0.3, 0.01] };
const FLAT = 0.012;
const LARGE = 60 * 1024 * 1024; // bytes: lines of such a file are only read when asked for
const PIC_TYPES = ["image/jpeg", "image/png", "image/webp"];
const PIC_MAX = 15 * 1024 * 1024; // bytes
const PIC_SIDE = 2400; // px, longest side kept
const UNDO_MAX = 50;
/** A picked picture: a canvas for the preview (CSP-safe, like sign) and the bytes to embed. */
interface Pic { canvas: HTMLCanvasElement; bytes: Uint8Array; jpeg: boolean }
const SVG = "http://www.w3.org/2000/svg";

interface Item {
  id: number;
  kind: Kind;
  page: number; // 0-based
  r: Rect; // top-left and size as fractions of the shown page (text: only x and y count)
  size: number; // text: pt
  text?: string;
  /** change: which line, what it said, and which end stays. */
  line?: { n: number; was: string; keep: Keep };
  bold?: boolean;
  pic?: Pic;
  color: string;
  stroke: number; // pt (rectangle, line)
  flip: boolean; // line: runs bottom-left to top-right
  pw: number; ph: number; // that page's shown size in pt
}

let nextId = 1;
const CHANGE_HELP = "Click a line on the page to change its words. It keeps its place, size and colour.";
const asEdit = (it: Item): TextEdit => ({ page: it.page, line: it.line!.n, was: it.line!.was, text: it.text!, keep: it.line!.keep });

const ui = (ctx: Ctx) => ctx.local(() => {
  const s = {
    fileId: undefined as number | undefined,
    chosen: false, // what to do was picked by hand for this file
    signed: false,
    items: [] as Item[],
    els: new Map<number, HTMLElement>(),
    kind: radioGroup({ name: "ed-kind", legend: "What to do", value: "change", testid: (v) => `ed-kind-${v}`, onChange: () => { s.chosen = true; ctx.refresh(); }, options: (Object.keys(NAMES) as Kind[]).map((k) => [k, k === "text" ? "Add text" : NAMES[k]]) }),
    text: textField({ id: "ed-text", label: "Text to add", testid: "ed-text", msgTestId: "ed-text-msg", reserve: true, onInput: () => ctx.refresh() }),
    size: numberField({ id: "ed-size", label: "Text size", value: 14, min: 6, max: 200, step: 1, testid: "ed-size" }),
    bold: checkField({ id: "ed-bold", label: "Bold", testid: "ed-bold", onChange: () => ctx.refresh() }),
    boldHint: h("p", { class: "field__msg", attrs: { "data-testid": "ed-bold-hint" } }),
    pic: undefined as Pic | undefined,
    picFile: h("input", { class: "hs-input", id: "ed-pic", type: "file", attrs: { accept: PIC_TYPES.join(","), "data-testid": "ed-pic" } }),
    picMsg: h("p", { class: "field__msg", attrs: { role: "status", "data-testid": "ed-pic-msg" } }),
    colour: radioGroup({ name: "ed-colour", legend: "Colour", value: "black", testid: (v) => `ed-colour-${v}`, options: [["black", "Black"], ["blue", "Dark blue"], ["red", "Red"], ["white", "White"]] }),
    undoBtn: h("button", { class: "hs-btn hs-btn--secondary", type: "button", text: "Undo", attrs: { "data-testid": "ed-undo" } }),
    redoBtn: h("button", { class: "hs-btn hs-btn--secondary", type: "button", text: "Redo", attrs: { "data-testid": "ed-redo" } }),
    past: [] as Item[][],
    future: [] as Item[][],
    stroke: radioGroup({ name: "ed-stroke", legend: "Line width", value: "2", testid: (v) => `ed-stroke-${v}`, options: [["1", "Thin"], ["2", "Medium"], ["4", "Thick"]] }),
    pageNo: numberField({ id: "ed-pageno", label: "Page number", value: 1, min: 1, step: 1, testid: "ed-pageno", onInput: () => ctx.refresh() }),
    place: h("button", { class: "hs-btn hs-btn--secondary", type: "button", text: "Place on page", attrs: { "data-testid": "ed-place" } }),
    msg: h("p", { class: "field__msg", attrs: { role: "status", "data-testid": "ed-msg" } }),
    list: h("ul", { class: "sg-list", attrs: { role: "list", "data-testid": "ed-list" } }),
    hint: h("p", { class: "hs-banner hs-banner--info", attrs: { role: "status", "data-testid": "edit-hint" } }),
    cover: h("p", { class: "hs-banner hs-banner--info", attrs: { role: "note", "data-testid": "ed-cover" } }, "White-out only covers what is under it. The words are still in the file and can be copied. To remove them for good, use ", h("a", { href: "#/redact", text: "Redact" }), "."),
    pv: pageView({ onSlot: (slot): void => { paint(slot); s.lines.add(slot); } }),
    lines: textLines({
      read: (page) => ctx.call<PageText>("textPage", { file: ctx.input(ctx.file!), page }),
      draw: (single, edits, seen) => ctx.call("retextPreview", { single, edits, seen }),
      show: (page, doc): Promise<void> => s.pv.swap(page, doc),
      get: (page): TextEdit[] => s.items.filter((it) => it.kind === "change" && it.page === page).map(asEdit),
      set: setChange,
      ready: (page): void => { if (s.pv.slots[page]) void s.pv.ensure(page).catch(() => undefined); },
      onRead,
    }),
    changeHelp: h("p", { class: "sg-help", attrs: { role: "status", "data-testid": "ed-change-help" } }),
    root: h("div", { class: "sign ed" }),
    placeStep: undefined as HTMLElement | undefined,
  };
  const step = (n: number, title: string, ...kids: HTMLElement[]) => h("section", { class: "sg-step" }, h("h3", { text: `${n}. ${title}` }), ...kids);
  const picField = h("div", { class: "field" }, h("label", { text: "Picture (JPG, PNG or WebP)", attrs: { for: "ed-pic" } }), s.picFile, s.picMsg);
  const placed = h("section", { class: "sg-placed", attrs: { "aria-labelledby": "ed-placed-h" } }, h("h3", { id: "ed-placed-h", text: "Changes" }),
    h("div", { class: "sg-where" }, s.undoBtn, s.redoBtn), s.list);
  s.root.append(
    s.hint,
    h("div", { class: "sg-layout" },
      h("div", { class: "sg-side" },
        step(1, "Choose what to do", s.kind.el, s.changeHelp, s.text.el, s.size.el, s.bold.el, s.boldHint, picField, s.colour.el, s.stroke.el, s.cover),
        s.placeStep = step(2, "Place it",
          h("p", { class: "sg-help", text: "Click or tap a page to place it there. Drag to move, drag the corner or press + and - to resize, arrow keys nudge (Shift for bigger steps), Delete removes." }),
          h("div", { class: "sg-where" }, s.pageNo.el, s.place), s.msg),
        placed),
      s.pv.el));
  let base: Item[] = [], last = 0;
  s.picFile.addEventListener("change", () => void pickPic());
  s.undoBtn.addEventListener("click", () => stepHistory(-1));
  s.redoBtn.addEventListener("click", () => stepHistory(1));
  const keys = (e: KeyboardEvent) => {
    const t = e.target as HTMLElement | null;
    if (!s.root.isConnected || s.root.hidden || !(e.ctrlKey || e.metaKey) || e.altKey) return;
    if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
    const k = e.key.toLowerCase();
    if (k === "z") stepHistory(e.shiftKey ? 1 : -1);
    else if (k === "y") stepHistory(1);
    else return;
    e.preventDefault();
  };
  document.addEventListener("keydown", keys);
  return Object.assign(s, { add, renderList, begin, reset, updateUndo, stop: () => { document.removeEventListener("keydown", keys); s.lines.destroy(); } });

  // ---- changed lines: items like the others, with no box of their own on the page ----

  function setChange(c: Change): void {
    const i = s.items.findIndex((it) => it.kind === "change" && it.page === c.page && it.line!.n === c.line);
    if (c.text === c.was.trim()) { if (i < 0) return; s.items.splice(i, 1); } else {
      const it: Item = { id: nextId++, kind: "change", page: c.page, r: { x: 0, y: 0, w: 0, h: 0 }, size: 0, text: c.text, line: { n: c.line, was: c.was, keep: c.keep }, color: "", stroke: 0, flip: false, pw: 1, ph: 1 };
      if (i < 0) s.items.push(it); else s.items[i] = it;
    }
    changed();
    renderList();
    ctx.refresh();
  }
  /** A page's lines are known. A scan has none: adding is all that is left, so that is offered unless something was picked by hand. */
  function onRead(page: number, lines: number, hidden: number): void {
    const p = `Page ${page + 1}`;
    s.changeHelp.textContent = lines ? CHANGE_HELP : hidden ? `${p} is a picture with hidden search text, so its words can't be changed. Cover them with White-out and add your own.` : `${p} has no text to change. It may be a picture: cover words with White-out and add your own.`;
    if (!lines && !page && !s.chosen && !s.items.length && s.kind.value() === "change") { s.kind.set("text"); ctx.refresh(); }
  }

  // ---- undo / redo: snapshots of the items array. `base` is the state after the last change, so the first change of a gesture can push it. ----

  function snap(): Item[] { return s.items.map((it) => ({ ...it, r: { ...it.r } })); }
  /** Call after every change. A new gesture (more than 0.6 s since the last drag or keypress) or `force` saves the state before it. */
  function changed(force = false): void {
    const now = Date.now();
    if (force || now - last > 600) { s.past.push(base); if (s.past.length > UNDO_MAX) s.past.shift(); s.future.length = 0; }
    base = snap(); last = force ? 0 : now;
    updateUndo();
  }
  function updateUndo(): void { s.undoBtn.disabled = !s.past.length; s.redoBtn.disabled = !s.future.length; }
  function reset(): void { s.past.length = s.future.length = 0; base = []; last = 0; updateUndo(); }
  function stepHistory(dir: -1 | 1): void {
    const from = dir < 0 ? s.past : s.future, to = dir < 0 ? s.future : s.past;
    const target = from.pop();
    if (!target) { announce(dir < 0 ? "Nothing to undo." : "Nothing to redo."); return; }
    to.push(snap());
    s.els.forEach((el) => el.remove());
    s.els.clear();
    s.items.splice(0, s.items.length, ...target.map((it) => ({ ...it, r: { ...it.r } })));
    s.pv.slots.forEach(paint);
    s.lines.sync();
    base = snap(); last = 0;
    renderList(); updateUndo();
    announce(`${dir < 0 ? "Undone" : "Redone"}. ${s.items.length} change${s.items.length === 1 ? "" : "s"}.`);
    ctx.refresh();
  }

  /** Reads the chosen picture: type and size checked, shrunk to PIC_SIDE, kept as a canvas plus JPEG or PNG bytes. */
  async function pickPic(): Promise<void> {
    const f = s.picFile.files?.[0];
    s.pic = undefined; s.picMsg.textContent = "";
    if (f) {
      if (!PIC_TYPES.includes(f.type)) s.picMsg.textContent = "That file is not a JPG, PNG or WebP picture.";
      else if (f.size > PIC_MAX) s.picMsg.textContent = "That picture is over 15 MB. Use a smaller one.";
      else {
        try {
          const bmp = await createImageBitmap(f);
          const k = Math.min(1, PIC_SIDE / Math.max(bmp.width, bmp.height));
          const canvas = Object.assign(document.createElement("canvas"), { width: Math.max(1, Math.round(bmp.width * k)), height: Math.max(1, Math.round(bmp.height * k)) });
          canvas.getContext("2d")!.drawImage(bmp, 0, 0, canvas.width, canvas.height);
          bmp.close();
          const jpeg = f.type === "image/jpeg";
          const bytes = jpeg ? new Uint8Array(await (await new Promise<Blob>((ok, no) => canvas.toBlob((b) => (b ? ok(b) : no(new Error("encode"))), "image/jpeg", 0.92))).arrayBuffer()) : await toPng(canvas);
          s.pic = { canvas, bytes, jpeg };
          s.picMsg.textContent = "Picture ready. Click a page to place it.";
        } catch { s.picMsg.textContent = "That file couldn't be read as a picture."; }
      }
    }
    ctx.refresh();
  }

  function label(it: Item) { return it.kind === "change" ? `${it.text ? `"${it.line!.was.trim()}" is now "${it.text}"` : `"${it.line!.was.trim()}" removed`}, page ${it.page + 1}` : `${NAMES[it.kind]}${it.text ? `: ${it.text}` : ""}, page ${it.page + 1}`; }
  function describe(it: Item) { return `${NAMES[it.kind]} on page ${it.page + 1}. Arrow keys move it, plus and minus resize it, Delete removes it.`; }

  function layout(it: Item, el: HTMLElement): void {
    if (it.kind === "text") {
      el.style.left = `${it.r.x * 100}%`; el.style.top = `${it.r.y * 100}%`;
      el.style.fontSize = `${(it.size / it.pw) * 100}cqw`;
      return;
    }
    place(el, it.r);
    if (it.kind === "rect") el.style.borderWidth = `${(it.stroke / it.pw) * 100}cqw`;
    if (it.kind === "line") {
      const ln = el.querySelector("line")!;
      const flat = it.r.h < FLAT;
      ln.setAttribute("y1", flat ? "50" : it.flip ? "100" : "0");
      ln.setAttribute("y2", flat ? "50" : it.flip ? "0" : "100");
      ln.style.strokeWidth = `${(it.stroke / it.pw) * 100}cqw`;
    }
  }

  function paint(slot: Slot): void {
    for (const it of s.items) if (it.kind !== "change" && it.page === slot.index && !s.els.has(it.id) && slot.vp) mount(it, slot);
  }
  function mount(it: Item, slot: Slot): void {
    const el = h("div", { class: `sg-item ed-${it.kind}`, attrs: { tabindex: 0, role: "group", "aria-label": describe(it), "data-testid": "sg-item", "data-kind": it.kind } });
    if (it.kind === "text") { el.append(h("span", { class: "sg-item__text", text: it.text })); el.style.color = it.color; if (it.bold) el.style.fontWeight = "700"; if (it.color === "#ffffff") el.classList.add("ed-white"); }
    if (it.kind === "rect") el.style.borderColor = it.color;
    if (it.kind === "image") {
      const c = Object.assign(document.createElement("canvas"), { width: it.pic!.canvas.width, height: it.pic!.canvas.height, className: "sg-item__img" });
      c.getContext("2d")!.drawImage(it.pic!.canvas, 0, 0);
      c.setAttribute("aria-hidden", "true");
      el.append(c);
    }
    if (it.kind === "line") {
      const svg = document.createElementNS(SVG, "svg");
      svg.setAttribute("viewBox", "0 0 100 100"); svg.setAttribute("preserveAspectRatio", "none"); svg.setAttribute("aria-hidden", "true"); svg.setAttribute("class", "ed-line__svg");
      const ln = document.createElementNS(SVG, "line");
      ln.setAttribute("x1", "0"); ln.setAttribute("x2", "100"); ln.setAttribute("vector-effect", "non-scaling-stroke");
      ln.style.stroke = it.color;
      svg.append(ln);
      el.append(svg);
    }
    s.els.set(it.id, el);
    slot.overlay.append(el);
    layout(it, el);
    const overlay = slot.overlay;
    if (it.kind === "text") textBehaviour(it, el, overlay);
    else {
      const ratio = it.kind === "image" ? (it.pic!.canvas.width / it.pic!.canvas.height) * (it.ph / it.pw) : undefined;
      resizeHandle(el, it.r, overlay, () => { layout(it, el); changed(); }, ratio);
      wireBox(el, it.r, overlay, { onChange: () => { layout(it, el); changed(); }, onDelete: () => remove(it), ratio });
    }
  }

  /** Text: drag to move, drag the corner or +/- to change the size (a box would not scale the letters). */
  function textBehaviour(it: Item, el: HTMLElement, overlay: HTMLElement): void {
    const handle = h("span", { class: "sg-item__handle", attrs: { "aria-hidden": "true" } });
    el.append(handle);
    const apply = () => {
      it.size = clamp(it.size, 4, 200);
      changed();
      layout(it, el);
      const [w, hh] = [el.offsetWidth / overlay.clientWidth, el.offsetHeight / overlay.clientHeight];
      it.r.x = clamp(it.r.x, 0, 1 - w); it.r.y = clamp(it.r.y, 0, 1 - hh);
      layout(it, el);
    };
    el.addEventListener("pointerdown", (e) => {
      if (e.button !== 0 && e.pointerType === "mouse") return;
      e.preventDefault(); e.stopPropagation();
      el.focus();
      el.setPointerCapture(e.pointerId);
      const size = e.target === handle;
      const b = overlay.getBoundingClientRect();
      const start = { x: e.clientX, y: e.clientY, fx: it.r.x, fy: it.r.y, size: it.size, w: el.offsetWidth };
      const move = (m: PointerEvent) => {
        const dx = (m.clientX - start.x) / b.width, dy = (m.clientY - start.y) / b.height;
        if (size) it.size = (start.size * (start.w + dx * b.width)) / start.w; else { it.r.x = start.fx + dx; it.r.y = start.fy + dy; }
        apply();
      };
      const up = () => { el.removeEventListener("pointermove", move); el.removeEventListener("pointerup", up); el.removeEventListener("pointercancel", up); };
      el.addEventListener("pointermove", move); el.addEventListener("pointerup", up); el.addEventListener("pointercancel", up);
    });
    el.addEventListener("keydown", (e) => {
      const step = e.shiftKey ? 10 : 1;
      const b = overlay.getBoundingClientRect();
      if (e.key === "Delete" || e.key === "Backspace") { e.preventDefault(); remove(it); return; }
      if (e.key === "ArrowLeft") it.r.x -= step / b.width;
      else if (e.key === "ArrowRight") it.r.x += step / b.width;
      else if (e.key === "ArrowUp") it.r.y -= step / b.height;
      else if (e.key === "ArrowDown") it.r.y += step / b.height;
      else if (e.key === "+" || e.key === "=") it.size *= 1.08;
      else if (e.key === "-") it.size /= 1.08;
      else return;
      e.preventDefault();
      apply();
    });
  }

  function remove(it: Item): void {
    const i = s.items.indexOf(it);
    if (i < 0) return;
    s.items.splice(i, 1);
    s.els.get(it.id)?.remove();
    s.els.delete(it.id);
    changed(true);
    renderList();
    if (it.kind === "change") s.lines.sync();
    announce(it.kind === "change" ? "The line is back as it was." : `${NAMES[it.kind]} removed.`);
    (s.placeStep!.hidden ? s.list.querySelector<HTMLElement>("button") ?? s.kind.el.querySelector<HTMLElement>(":checked") : s.place)?.focus();
    ctx.refresh();
  }

  function renderList(): void {
    s.list.replaceChildren(...s.items.map((it, k) => h("li", { class: "sg-row", attrs: { "data-testid": "ed-row" } },
      h("span", { class: "sg-row__what", text: label(it) }),
      it.kind === "line" && h("button", { class: "hs-btn hs-btn--secondary", type: "button", text: "Flip", attrs: { "aria-label": `Flip line ${k + 1} (page ${it.page + 1})` }, on: { click: () => { it.flip = !it.flip; changed(true); const el = s.els.get(it.id); if (el) layout(it, el); } } }),
      h("button", { class: "hs-btn hs-btn--secondary", type: "button", text: it.kind === "change" ? "Put back" : "Remove", attrs: { "aria-label": it.kind === "change" ? `Put back "${it.line!.was.trim()}" (page ${it.page + 1})` : `Remove ${NAMES[it.kind].toLowerCase()} ${k + 1} (page ${it.page + 1})`, "data-testid": "ed-row-remove" }, on: { click: () => remove(it) } }))));
  }

  /** Puts the chosen thing on `slot` at (cx, cy), fractions of the page. Says why when it can't. */
  function add(slot: Slot, cx: number, cy: number): void {
    const vp = slot.vp;
    s.msg.textContent = "";
    if (!vp) return;
    const kind = s.kind.value() as Kind;
    if (kind === "change") { s.lines.close(); return; }
    const it: Item = { id: nextId++, kind, page: slot.index, r: { x: 0, y: 0, w: 0, h: 0 }, size: 14, color: COLOURS[s.colour.value()], stroke: Number(s.stroke.value()), flip: false, pw: vp.width, ph: vp.height };
    if (kind === "text") {
      const text = s.text.input.value.trim();
      if (!text) { s.msg.textContent = "Type the text to add first."; return; }
      const bad = badChars(text);
      if (bad.length) { s.msg.textContent = "That text has characters that can't be used yet. Use Latin, Greek or Cyrillic letters, digits and basic punctuation." + (zhWouldHelp(bad) ? ZH_HINT : ""); return; }
      it.size = clamp(Number(s.size.input.value) || 14, 6, 200);
      it.text = text;
      it.bold = s.bold.input.checked && [...text].every((c) => WIN_ANSI.test(c));
      it.r = { x: clamp(cx, 0, 0.95), y: clamp(cy - (it.size * 0.6) / vp.height, 0, 0.97), w: 0, h: 0 };
    } else if (kind === "image") {
      if (!s.pic) { s.msg.textContent = "Choose a picture first."; return; }
      it.pic = s.pic;
      const w = Math.min(0.3, 0.9 * (s.pic.canvas.width / s.pic.canvas.height) * (vp.height / vp.width)), hh = (w * vp.width * s.pic.canvas.height) / (s.pic.canvas.width * vp.height);
      it.r = { x: clamp(cx - w / 2, 0, 1 - w), y: clamp(cy - hh / 2, 0, 1 - hh), w, h: hh };
    } else {
      const [w, hh] = SIZES[kind];
      it.r = { x: clamp(cx - w / 2, 0, 1 - w), y: clamp(cy - hh / 2, 0, 1 - hh), w, h: hh };
    }
    s.items.push(it);
    mount(it, slot);
    const el = s.els.get(it.id)!;
    if (kind === "text") { it.r.x = clamp(it.r.x, 0, 1 - el.offsetWidth / slot.overlay.clientWidth); layout(it, el); }
    changed(true);
    renderList();
    announce(`${NAMES[kind]} added on page ${it.page + 1}.`);
    el.scrollIntoView({ block: "center", behavior: "auto" });
    el.focus({ preventScroll: true });
    ctx.refresh();
  }

  /** Click on a page overlay (not on an item) places the chosen thing there. */
  function begin(slot: Slot): void {
    slot.overlay.addEventListener("click", (e) => {
      if (e.target !== slot.overlay) return;
      const r = slot.overlay.getBoundingClientRect();
      const [cx, cy] = [(e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height];
      void s.pv.ensure(slot.index).then(() => add(slot, cx, cy));
    });
  }
});

export const edit: ToolDef = {
  id: "edit", title: "Edit PDF", heading: "Edit a PDF", group: "Edit",
  blurb: "Change the text, add more, highlight.",
  lede: "Click a line of text to change it, or add text, a highlight, a picture, a rectangle or a line of your own.",
  how: "Add a PDF, click a line to change it or a page to add something, then save the edited copy.",
  accepts: "pdf",
  next: ["sign", "compress", "password", "page-numbers"],
  options(ctx) {
    const u = ui(ctx);
    u.place.addEventListener("click", () => {
      const i = Number(u.pageNo.input.value) - 1;
      const slot = u.pv.slots[i];
      if (!slot) { u.msg.textContent = "Type a page number that exists in this PDF."; return; }
      void u.pv.ensure(i).then(() => { slot.wrap.scrollIntoView({ block: "center" }); u.add(slot, 0.5, 0.5); });
    });
    return u.root;
  },
  sync(ctx) {
    const u = ui(ctx);
    const f = ctx.file;
    if (f?.id !== u.fileId) {
      u.fileId = f?.id;
      u.signed = false;
      u.items.length = 0;
      u.els.clear();
      u.reset();
      u.lines.reset();
      u.chosen = false;
      u.changeHelp.textContent = CHANGE_HELP;
      if (f && f.bytes.length > LARGE && u.kind.value() === "change") u.kind.set("text");
      u.renderList();
      u.msg.textContent = "";
      u.pv.setFile(f);
      u.pv.slots.forEach((slot) => u.begin(slot));
      if (f) formInfo(ctx, f).then((i) => { if (u.fileId === f.id && i.signed !== u.signed) { u.signed = i.signed; ctx.refresh(); } }, () => undefined);
    }
    u.pageNo.input.max = String(f?.info?.pageCount ?? 1);
    u.hint.hidden = !!f;
    u.hint.textContent = "Add a PDF above to start.";
    const k = u.kind.value() as Kind;
    u.root.querySelectorAll<HTMLElement>(".sg-side, .vw").forEach((e) => (e.hidden = !f));
    u.lines.mode(!!f && k === "change");
    u.root.classList.toggle("is-change", k === "change");
    u.changeHelp.hidden = k !== "change";
    u.placeStep!.hidden = k === "change";
    u.text.el.hidden = u.size.el.hidden = u.bold.el.hidden = k !== "text";
    u.picFile.parentElement!.hidden = k !== "image";
    const noBold = [...u.text.input.value].some((c) => !WIN_ANSI.test(c));
    u.bold.input.disabled = noBold;
    u.boldHint.hidden = k !== "text" || !noBold;
    u.boldHint.textContent = noBold ? "Bold is only for Latin text. Greek, Cyrillic and Chinese use a font with no bold." : "";
    u.colour.el.hidden = k === "change" || k === "whiteout" || k === "highlight";
    u.stroke.el.hidden = k !== "rect" && k !== "line";
    u.cover.hidden = k !== "whiteout" && !u.items.some((it) => it.kind === "whiteout");
    const bad = badChars(u.text.input.value);
    u.text.setMessage(k === "text" && bad.length ? `These characters cannot be used yet: ${bad.map((c) => `"${c}"`).join(" ")}. Use Latin, Greek or Cyrillic letters, digits and basic punctuation.${zhWouldHelp(bad) ? ZH_HINT : ""}` : "", k === "text" && bad.length > 0);
    cjkNote(u.text, k === "text" && zhWouldHelp(bad));
  },
  warnings(ctx) { return ui(ctx).signed ? [SIGNED_WARNING] : []; },
  ready(ctx) { return !!ctx.file && ui(ctx).items.length > 0; },
  whyDisabled: (ctx) => (ctx.file ? "Change a line or add something first." : "Add a PDF first."),
  primaryLabel: () => "Save edited copy",
  destroy(ctx) { const u = ui(ctx); u.stop(); u.pv.destroy(); },
  async run(ctx) {
    const u = ui(ctx);
    const pics: Pic[] = [];
    const edits: TextEdit[] = u.items.filter((it) => it.kind === "change").map(asEdit);
    const o = { producerCredit: ctx.producerCredit };
    const words = edits.length ? await ctx.call<OpResult>("retext", { file: ctx.input(ctx.file!), edits, seen: u.lines.seen(), o }) : undefined;
    const items: EditItem[] = u.items.filter((it) => it.kind !== "change").map((it): EditItem => {
      const { x, y, w, h: hh } = it.r;
      if (it.kind === "image") { let i = pics.indexOf(it.pic!); if (i < 0) i = pics.push(it.pic!) - 1; return { kind: "image", page: it.page, image: i, x, y, w, h: hh }; }
      if (it.kind === "text") return { kind: "text", page: it.page, text: it.text!, size: it.size, color: it.color, bold: it.bold, x, y: y + (baselineRatio() * it.size) / it.ph };
      if (it.kind === "line") {
        const flat = hh < FLAT;
        return { kind: "line", page: it.page, color: it.color, stroke: it.stroke, x1: x, x2: x + w, y1: flat ? y + hh / 2 : it.flip ? y + hh : y, y2: flat ? y + hh / 2 : it.flip ? y : y + hh };
      }
      if (it.kind === "rect") return { kind: "rect", page: it.page, color: it.color, stroke: it.stroke, x, y, w, h: hh };
      return { kind: it.kind as "whiteout" | "highlight", page: it.page, x, y, w, h: hh };
    });
    if (words && !items.length) return [words];
    const file = words ? { name: ctx.file!.name, bytes: words.bytes } : ctx.input(ctx.file!); // what is added goes on top of the changed words
    const input: EditInput = { items, images: pics.map((p) => ({ bytes: p.bytes, jpeg: p.jpeg })) };
    const r = await ctx.call<OpResult>("editPages", { file, input, o });
    return [words ? { ...r, warnings: words.warnings } : r];
  },
};
