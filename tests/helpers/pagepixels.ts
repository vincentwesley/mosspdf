// Draws a page with pdf.js in Node (its own canvas package), as the app does in the browser.
import { createCanvas } from "@napi-rs/canvas";
import * as pdfjs from "pdfjs-dist/legacy/build/pdf.mjs";
import { join } from "node:path";
import { luminance } from "../../src/core/scan";
import { layoutText, type PageWord, type TextItem } from "../../src/core/textpos";

const dir = join(import.meta.dirname, "../../node_modules/pdfjs-dist");
export interface Drawn { grey: Uint8Array; w: number; h: number; words: PageWord[] }
/** `tilt` in degrees and `noise` (0 to 1) make a poor scan of it. */
export async function drawPage(bytes: Uint8Array, no = 1, dpi = 150, tilt = 0, noise = 0): Promise<Drawn> {
  const task = pdfjs.getDocument({ data: new Uint8Array(bytes), verbosity: 0, standardFontDataUrl: `${dir}/standard_fonts/`, disableFontFace: true, useSystemFonts: false });
  try {
    const page = await (await task.promise).getPage(no);
    const at1 = page.getViewport({ scale: 1 }), vp = page.getViewport({ scale: dpi / 72 });
    const w = Math.round(vp.width), h = Math.round(vp.height), c = createCanvas(w, h), g = c.getContext("2d");
    await page.render({ canvas: c as never, canvasContext: g as never, viewport: vp }).promise;
    let out = g;
    if (tilt || noise) {
      out = createCanvas(w, h).getContext("2d");
      out.fillStyle = "#f3f2ee"; out.fillRect(0, 0, w, h);
      out.translate(w / 2, h / 2); out.rotate((tilt * Math.PI) / 180); out.globalAlpha = 0.85; out.drawImage(c, -w / 2, -h / 2);
    }
    const px = out.getImageData(0, 0, w, h).data;
    let seed = 7;
    if (noise) for (let i = 0; i < px.length; i += 4) { seed = (seed * 1103515245 + 12345) & 0x7fffffff; const d = ((seed >> 8) % 41 - 20) * noise; px[i] += d; px[i + 1] += d; px[i + 2] += d; }
    const items = ((await page.getTextContent()).items as unknown as TextItem[]).filter((it) => "str" in it);
    return { grey: luminance(px, w, h), w, h, words: layoutText(items, at1.transform, at1.width, at1.height).words };
  } finally { await task.destroy(); }
}
