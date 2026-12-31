// A printed form with no fields of its own: draws each page, looks for the lines and boxes to write on (core/formfind.ts), and hands them to
// Fill forms as if they were fields. The file isn't touched until it is saved.
import { findPlaces, forSigning, namePlaces } from "../core/formfind";
import { renderThumb } from "../core/render";
import { luminance } from "../core/scan";
import { store, type LoadedFile } from "../core/store";
import { layoutText, type TextItem } from "../core/textpos";
import type { FormField } from "../ops/forms";
import type { NewField } from "../ops/createform";
import { fractionsToPdf } from "./pageview";

export interface Blanks { fields: FormField[]; make: NewField[]; /** places to sign, left to Sign */ signs: number; /** pages not looked at */ skipped: number }
const DPI = 150, PAGES = 40, MOST = 400;

/** `going` turns false when the file is gone: the search stops. */
export async function findBlanks(f: LoadedFile, going: () => boolean, onPage: (page: number, of: number) => void): Promise<Blanks> {
  const doc = await store.doc(f), n = Math.min(doc.numPages, PAGES), used = new Set<string>();
  const out: Blanks = { fields: [], make: [], signs: 0, skipped: doc.numPages - n };
  const canvas = document.createElement("canvas");
  for (let i = 0; i < n && going() && out.fields.length < MOST; i++) {
    if (n > 1) onPage(i + 1, n);
    const page = await doc.getPage(i + 1), vp = page.getViewport({ scale: 1 });
    const long = Math.max(vp.width, vp.height), dpi = Math.min(DPI, (3000 / long) * 72); // a poster is looked at more coarsely
    await renderThumb(doc, i + 1, 0, canvas, ((vp.width / 72) * dpi) / Math.min(window.devicePixelRatio || 1, 2)).done;
    const { width: w, height: h } = canvas;
    const places = findPlaces(luminance(canvas.getContext("2d", { willReadFrequently: true })!.getImageData(0, 0, w, h).data, w, h), w, h, dpi);
    if (!places.length) continue;
    const items = ((await page.getTextContent()).items as unknown as TextItem[]).filter((it) => "str" in it);
    const names = namePlaces(places, layoutText(items, vp.transform, vp.width, vp.height).words, vp.height / vp.width, used);
    places.forEach((p, k) => {
      const name = names[k];
      if (forSigning(name)) { out.signs++; return; }
      const [ax, ay] = fractionsToPdf(vp, p.x, p.y), [bx, by] = fractionsToPdf(vp, p.x + p.w, p.y + p.h);
      const check = p.kind === "checkbox", multiline = p.kind === "multiline";
      out.fields.push({
        name, type: check ? "checkbox" : "text", value: check ? false : "", readOnly: false, required: false, multiline, maxLength: p.cells,
        widgets: [{ page: i, rect: [Math.min(ax, bx), Math.min(ay, by), Math.max(ax, bx), Math.max(ay, by)] }],
      });
      out.make.push({ kind: p.kind, name, page: i, x: p.x, y: p.y, w: p.w, h: p.h, size: multiline ? 11 : Math.max(6, Math.min(12, Math.floor(p.h * vp.height * 0.68))), cells: p.cells });
    });
    await new Promise((r) => setTimeout(r)); // let the page breathe between two
  }
  canvas.width = 0;
  return out;
}
