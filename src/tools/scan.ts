// Scan to PDF: photos of paper pages -> find each page's edges -> straighten -> clean up -> one PDF. All on the device.
// The maths is in core/scan.ts; this file is the corner editor and the run.
import type { LoadedFile } from "../core/store";
import { cleanUp, convex, findPage, fromFrac, luminance, pageSize, toFrac, warp, WHOLE, type CleanUp, type Pt, type Quad } from "../core/scan";
import type { ImageInput, ImagesToPdfOptions } from "../ops/images";
import { PdfError, type OpResult } from "../ops/types";
import { announce, h } from "../ui/dom";
import { cameraButton } from "../ui/camera";
import { radioGroup } from "../ui/fields";
import type { Ctx, ToolDef } from "./types";

const EDIT_LONG = 900; // preview picture the corners are dragged on
const FIND_LONG = 256; // picture the edges are found in
const RESULT_LONG = 360; // straightened preview
const SOURCE_LONG = 4000; // full picture read for the PDF (caps memory on 50 MP phones)
const OUT_LONG = 2480; // long side of a saved page: about 210 dpi on A4
const CORNER = ["Top-left", "Top-right", "Bottom-right", "Bottom-left"] as const;

interface Page {
  f: LoadedFile;
  card: HTMLElement;
  stage: HTMLElement;
  canvas: HTMLCanvasElement;
  poly: SVGPolygonElement;
  handles: HTMLButtonElement[];
  result: HTMLCanvasElement;
  msg: HTMLElement;
  found: Quad | null;
  /** Corners as fractions of the upright picture. */
  quad: Quad;
  /** Quarter turns clockwise applied to the straightened page. */
  turn: number;
  /** Preview pixels (EDIT_LONG), kept for the live result. */
  px?: ImageData;
  ready: boolean;
  raf: number;
}

/** Corners after `turn` quarter turns clockwise: the new top-left is the old bottom-left. */
const turned = (q: Quad, turn: number): Quad => [0, 1, 2, 3].map((i) => q[(i + 4 - (turn % 4)) % 4]) as Quad;
const pct = (v: number) => `${Math.round(v * 100)}%`;
const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

async function bitmap(f: LoadedFile, long: number): Promise<ImageBitmap> {
  const k = Math.min(1, long / Math.max(f.width!, f.height!));
  return createImageBitmap(f.blob!, { imageOrientation: "from-image", resizeWidth: Math.max(1, Math.round(f.width! * k)), resizeHeight: Math.max(1, Math.round(f.height! * k)), resizeQuality: "high" });
}

function pixels(bmp: ImageBitmap): ImageData {
  const c = document.createElement("canvas");
  c.width = bmp.width;
  c.height = bmp.height;
  const g = c.getContext("2d", { willReadFrequently: true })!;
  g.drawImage(bmp, 0, 0);
  const d = g.getImageData(0, 0, c.width, c.height);
  c.width = c.height = 0;
  return d;
}

const toBlob = (c: HTMLCanvasElement, type: string, q?: number) =>
  new Promise<Blob>((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new PdfError("unsupported", "This browser could not prepare a page. Try a smaller photo, or close other tabs."))), type, q));

const SVGNS = "http://www.w3.org/2000/svg";

const ui = (ctx: Ctx) => ctx.local(() => {
  const u = {
    snap: h("p", { class: "scn-snap" }, cameraButton("scan-camera", "hs-btn hs-btn--secondary hs-btn--sm")),
    clean: radioGroup({ name: "scanclean", legend: "Clean up", value: "grey", testid: (v) => `scan-clean-${v}`, onChange: () => { pages.forEach((p) => draw(ctx, p)); ctx.refresh(); }, options: [
      ["grey", "Grey, light evened out", "Best for most documents: shadows fade, text stays."],
      ["bw", "Black and white", "Smallest file. Good for printed text, not for photos."],
      ["colour", "Colour", "Keeps colours; only brightens the page."],
    ] }),
    size: radioGroup({ name: "scansize", legend: "Page size", value: "a4", testid: (v) => `scan-size-${v}`, options: [["a4", "A4"], ["letter", "US Letter"], ["fit", "Same shape as the page found"]] }),
    list: h("ol", { class: "scn-pages", attrs: { "data-testid": "scan-pages" } }),
    box: h("div", { class: "stampopts scn" }),
  };
  const pages = new Map<number, Page>();
  return Object.assign(u, { pages });
});

function setQuad(ctx: Ctx, p: Page, q: Quad): void {
  p.quad = q.map((c) => ({ x: clamp01(c.x), y: clamp01(c.y) })) as Quad;
  place(ctx, p);
}

function place(ctx: Ctx, p: Page): void {
  p.handles.forEach((b, i) => {
    const c = p.quad[i];
    b.style.left = `${c.x * 100}%`;
    b.style.top = `${c.y * 100}%`;
    b.setAttribute("aria-label", `${CORNER[i]} corner, ${pct(c.x)} across, ${pct(c.y)} down`);
  });
  p.poly.setAttribute("points", p.quad.map((c) => `${c.x * 1000},${c.y * 1000}`).join(" "));
  const ok = valid(p);
  p.stage.classList.toggle("scn-stage--bad", !ok);
  p.msg.textContent = !ok
    ? "These corners cross over. Move them so they outline the page."
    : p.found
      ? "Found the page. Drag a corner if it's off, or tap it and then tap its place."
      : "Couldn't find the page's edges. Drag the four corners to the page's corners.";
  cancelAnimationFrame(p.raf);
  p.raf = requestAnimationFrame(() => draw(ctx, p));
}

function valid(p: Page): boolean {
  const w = p.f.width!, hh = p.f.height!;
  return convex(fromFrac(p.quad, w, hh));
}

/** Straightened, cleaned preview of one page. */
function draw(ctx: Ctx, p: Page): void {
  const px = p.px;
  if (!px || !valid(p)) {
    p.result.width = p.result.height = 0;
    return;
  }
  const q = turned(fromFrac(p.quad, px.width, px.height), p.turn);
  const { w, h: hh } = pageSize(q, RESULT_LONG);
  const out = warp(px.data, px.width, px.height, q, w, hh);
  cleanUp(out, w, hh, ui(ctx).clean.value() as CleanUp);
  p.result.width = w;
  p.result.height = hh;
  p.result.getContext("2d")!.putImageData(new ImageData(out, w, hh), 0, 0);
}

function makePage(ctx: Ctx, f: LoadedFile): Page {
  const canvas = h("canvas", { class: "scn-photo", attrs: { "aria-hidden": "true" } });
  const svg = document.createElementNS(SVGNS, "svg");
  svg.setAttribute("viewBox", "0 0 1000 1000");
  svg.setAttribute("preserveAspectRatio", "none");
  svg.setAttribute("class", "scn-outline");
  svg.setAttribute("aria-hidden", "true");
  const poly = document.createElementNS(SVGNS, "polygon");
  svg.append(poly);
  const stage = h("div", { class: "scn-stage", attrs: { "data-testid": "scan-stage" } }, canvas, svg);
  const result = h("canvas", { class: "scn-result", attrs: { role: "img", "aria-label": `Straightened ${f.name}`, "data-testid": "scan-result" } });
  const msg = h("p", { class: "scn-msg", attrs: { role: "status", "data-testid": "scan-msg" }, text: "Looking for the page…" });
  const p: Page = { f, card: null as unknown as HTMLElement, stage, canvas, poly, handles: [], result, msg, found: null, quad: WHOLE, turn: 0, ready: false, raf: 0 };
  p.handles = CORNER.map((name, i) => {
    const b = h("button", { class: "scn-handle", type: "button", attrs: { "data-testid": `scan-corner-${i}`, "aria-label": `${name} corner` } });
    b.addEventListener("pointerdown", (e) => {
      e.preventDefault();
      try { b.setPointerCapture(e.pointerId); } catch { /* pointer already gone */ }
      b.focus();
      const move = (ev: PointerEvent) => {
        if (ev.pointerId !== e.pointerId) return;
        if (e.pointerType === "mouse" && ev.buttons === 0) { up(ev); return; } // the button was let go without a pointerup reaching us
        const r = stage.getBoundingClientRect();
        const q = p.quad.slice() as Quad;
        q[i] = { x: clamp01((ev.clientX - r.left) / r.width), y: clamp01((ev.clientY - r.top) / r.height) };
        const was = valid(p);
        setQuad(ctx, p, q);
        if (valid(p) !== was) ctx.refresh(); // Save follows the corners while they move
      };
      // Listen on the window, not the handle: Firefox can end a drag on a captured <button> without telling the
      // button, which left the capture (and every later click on the page) stuck on the handle.
      const up = (ev: PointerEvent) => {
        if (ev.pointerId !== e.pointerId) return;
        removeEventListener("pointermove", move);
        removeEventListener("pointerup", up);
        removeEventListener("pointercancel", up);
        try { if (b.hasPointerCapture(e.pointerId)) b.releasePointerCapture(e.pointerId); } catch { /* already released */ }
        ctx.refresh();
      };
      addEventListener("pointermove", move);
      addEventListener("pointerup", up);
      addEventListener("pointercancel", up);
    });
    b.addEventListener("keydown", (e) => {
      const step = e.shiftKey ? 0.05 : 0.005;
      const d: Record<string, Pt> = { ArrowLeft: { x: -step, y: 0 }, ArrowRight: { x: step, y: 0 }, ArrowUp: { x: 0, y: -step }, ArrowDown: { x: 0, y: step } };
      const m = d[e.key];
      if (!m) return;
      e.preventDefault();
      const q = p.quad.slice() as Quad;
      q[i] = { x: q[i].x + m.x, y: q[i].y + m.y };
      setQuad(ctx, p, q);
      ctx.refresh();
    });
    stage.append(b);
    return b;
  });
  // The same without dragging (WCAG 2.5.7): tap a corner, then tap the photo where it should go.
  const held = () => p.handles.indexOf(document.activeElement as HTMLButtonElement);
  stage.addEventListener("mousedown", (e) => { if (held() >= 0 && !(e.target as Element).closest(".scn-handle")) e.preventDefault(); }); // the corner keeps focus
  stage.addEventListener("click", (e) => {
    const i = held();
    if (i < 0 || (e.target as Element).closest(".scn-handle")) return;
    const r = stage.getBoundingClientRect(), q = p.quad.slice() as Quad;
    q[i] = { x: clamp01((e.clientX - r.left) / r.width), y: clamp01((e.clientY - r.top) / r.height) };
    setQuad(ctx, p, q);
    ctx.refresh();
  });
  const useFound = h("button", { class: "hs-btn hs-btn--ghost hs-btn--sm", type: "button", text: "Use the edges found", attrs: { "data-testid": "scan-found" }, on: { click: () => { if (p.found) { setQuad(ctx, p, p.found); ctx.refresh(); announce("Corners moved to the edges found."); } } } });
  const whole = h("button", { class: "hs-btn hs-btn--ghost hs-btn--sm", type: "button", text: "Use the whole photo", attrs: { "data-testid": "scan-whole" }, on: { click: () => { setQuad(ctx, p, WHOLE); ctx.refresh(); announce("Corners moved to the photo's corners."); } } });
  const turn = h("button", { class: "hs-btn hs-btn--ghost hs-btn--sm", type: "button", text: "Turn page", attrs: { "data-testid": "scan-turn" }, on: { click: () => { p.turn = (p.turn + 1) % 4; draw(ctx, p); announce(`Page turned ${p.turn * 90} degrees.`); } } });
  useFound.disabled = true;
  p.card = h("li", { class: "scn-page", attrs: { "data-testid": "scan-page" } },
    h("h3", { class: "scn-name", text: f.name }),
    h("div", { class: "scn-row" }, stage, h("figure", { class: "scn-fig" }, result, h("figcaption", { text: "Saved page" }))),
    msg,
    h("p", { class: "scn-acts" }, useFound, whole, turn));
  place(ctx, p);
  void (async () => {
    try {
      const [edit, small] = await Promise.all([bitmap(f, EDIT_LONG), bitmap(f, FIND_LONG)]);
      canvas.width = edit.width;
      canvas.height = edit.height;
      canvas.getContext("2d")!.drawImage(edit, 0, 0);
      p.px = canvas.getContext("2d", { willReadFrequently: true })!.getImageData(0, 0, edit.width, edit.height);
      stage.style.aspectRatio = `${edit.width} / ${edit.height}`;
      stage.style.setProperty("--ar", String(edit.width / edit.height));
      const sp = pixels(small);
      const found = findPage(luminance(sp.data, sp.width, sp.height), sp.width, sp.height);
      edit.close();
      small.close();
      p.found = found && toFrac(found, sp.width, sp.height);
      useFound.disabled = !p.found;
      p.ready = true;
      setQuad(ctx, p, p.found ?? WHOLE);
    } catch {
      p.msg.textContent = "This photo couldn't be opened. Remove it and add it again.";
    }
    ctx.refresh();
  })();
  return p;
}

export const scan: ToolDef = {
  id: "scan", title: "Scan to PDF", heading: "Scan paper pages to a PDF", group: "Convert",
  blurb: "Turn photos of pages into a clean PDF.",
  lede: "Take or add photos of paper pages. MossPDF finds each page's edges, straightens it, evens out the light and saves one PDF. The photos never leave this device.",
  how: "Add photos, check the corners, then save one PDF with a page for each photo.",
  dropTitle: "Drop photos of pages here",
  next: ["ocr", "compress", "pages", "password", "sign"],
  accepts: "images",
  dropActions: () => cameraButton("dz-camera"),
  options(ctx) {
    const u = ui(ctx);
    u.box.append(u.snap, u.list, u.clean.el, u.size.el);
    return u.box;
  },
  sync(ctx) {
    const u = ui(ctx);
    const ids = new Set(ctx.files.map((f) => f.id));
    for (const [id, p] of u.pages) if (!ids.has(id)) { cancelAnimationFrame(p.raf); p.card.remove(); u.pages.delete(id); }
    ctx.files.forEach((f) => { if (!u.pages.has(f.id)) u.pages.set(f.id, makePage(ctx, f)); });
    const order = ctx.files.map((f) => u.pages.get(f.id)!.card);
    if (order.some((c, i) => u.list.children[i] !== c)) u.list.replaceChildren(...order);
    u.list.hidden = !ctx.files.length;
    u.clean.el.hidden = u.size.el.hidden = !ctx.files.length;
  },
  ready: (ctx) => {
    const u = ui(ctx);
    return ctx.files.length > 0 && ctx.files.every((f) => { const p = u.pages.get(f.id); return !!p?.ready && valid(p); });
  },
  whyDisabled(ctx) {
    const u = ui(ctx);
    if (!ctx.files.length) return "Add or take at least one photo.";
    const bad = ctx.files.findIndex((f) => { const p = u.pages.get(f.id); return p?.ready && !valid(p); });
    return bad >= 0 ? `Page ${bad + 1}'s corners cross over. Move them so they outline the page.` : "Reading the photos…";
  },
  primaryLabel(ctx) { const n = ctx.files.length; return n > 1 ? `Save ${n} pages as PDF` : "Save as PDF"; },
  async run(ctx) {
    const u = ui(ctx);
    const mode = u.clean.value() as CleanUp;
    const images: ImageInput[] = [];
    for (const [i, f] of ctx.files.entries()) {
      ctx.note(`Straightening page ${i + 1} of ${ctx.files.length}`);
      const p = u.pages.get(f.id)!;
      const bmp = await bitmap(f, SOURCE_LONG);
      let px: ImageData;
      try { px = pixels(bmp); } finally { bmp.close(); }
      const q = turned(fromFrac(p.quad, px.width, px.height), p.turn);
      const { w, h: hh } = pageSize(q, OUT_LONG);
      const out = warp(px.data, px.width, px.height, q, w, hh);
      cleanUp(out, w, hh, mode);
      const c = document.createElement("canvas");
      c.width = w;
      c.height = hh;
      c.getContext("2d")!.putImageData(new ImageData(out, w, hh), 0, 0);
      const png = mode === "bw";
      const blob = await toBlob(c, png ? "image/png" : "image/jpeg", 0.82);
      c.width = c.height = 0;
      images.push({ name: f.name, format: png ? "png" : "jpeg", bytes: new Uint8Array(await blob.arrayBuffer()), width: w, height: hh });
    }
    const size = u.size.value() as ImagesToPdfOptions["size"];
    // "fit": a page as tall as A4 (11.69 in) on its long side
    const long = Math.max(...images.map((im) => Math.max(im.width, im.height)));
    const options: ImagesToPdfOptions = { size, margin: 0, dpi: Math.min(2400, Math.max(1, long / 11.69)) };
    const res = await ctx.call<OpResult>("imagesToPdf", { images, options, o: { producerCredit: ctx.producerCredit } });
    const base = (ctx.files[0]?.name ?? "scan").replace(/\.[^.]+$/, "");
    return [{ ...res, name: `${base}-scan.pdf` }];
  },
  destroy(ctx) {
    ui(ctx).pages.forEach((p) => cancelAnimationFrame(p.raf));
  },
};
