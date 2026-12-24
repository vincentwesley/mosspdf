// Translate (D48): a Convert part that turns a PDF's text into another language with Chrome's built-in Translator API, on the device.
// Shown only where the browser has the API (desktop Chrome and Edge for now). MossPDF itself sends nothing; Chrome may download a
// language pack the first time a pair is used, which is the browser's own download, not the page's (the seal is unaffected).
import { buildDocx, toLines, toParas, type DocxItem, type Para } from "../core/docx";
import { store } from "../core/store";
import { joinPieces, langName, splitText, TRANSLATE_LANGS, translatedText } from "../core/translate";
import { PdfError, type OpResult } from "../ops/types";
import { h, plural } from "../ui/dom";
import { radioGroup, selectField } from "../ui/fields";
import { base } from "./pagehelp";
import { part, type Part } from "./parts";
import type { Ctx } from "./types";

interface Translator { translate(text: string, o?: { signal?: AbortSignal }): Promise<string>; destroy?(): void }
interface Monitor { addEventListener(type: "downloadprogress", f: (e: { loaded: number }) => void): void }
interface TranslatorApi {
  availability(o: { sourceLanguage: string; targetLanguage: string }): Promise<"unavailable" | "downloadable" | "downloading" | "available">;
  create(o: { sourceLanguage: string; targetLanguage: string; signal?: AbortSignal; monitor?: (m: Monitor) => void }): Promise<Translator>;
}
interface DetectorApi {
  availability(): Promise<string>;
  create(): Promise<{ detect(text: string): Promise<{ detectedLanguage: string; confidence: number }[]>; destroy?(): void }>;
}
const api = () => (globalThis as unknown as { Translator?: TranslatorApi }).Translator;
const detectorApi = () => (globalThis as unknown as { LanguageDetector?: DetectorApi }).LanguageDetector;
export const NO_TRANSLATE = "Translating uses the translator built into desktop Chrome and Edge, and this browser doesn't have one. Nothing was sent anywhere. Open MossPDF there, or pick another format.";
/** Whether this browser can translate at all (the part is left out of Convert otherwise). */
export const canTranslate = () => typeof api()?.create === "function";

const LANGS = TRANSLATE_LANGS.map((c) => [c, langName(c)] as [string, string]).sort((a, b) => a[1].localeCompare(b[1], "en"));
const guessTarget = () => {
  const l = (navigator.language || "en").toLowerCase();
  const hit = TRANSLATE_LANGS.find((c) => l === c.toLowerCase() || l.startsWith(`${c.toLowerCase()}-`));
  return hit && hit !== "en" ? hit : "en";
};

const ui = (ctx: Ctx) => part(ctx, "translate", () => {
  const from = selectField({ id: "tr-from", label: "From", options: LANGS, value: "en", testid: "tr-from", onInput: () => { s.fromTouched = true; ctx.refresh(); } });
  const to = selectField({ id: "tr-to", label: "To", options: LANGS, value: guessTarget() === "en" ? "es" : guessTarget(), testid: "tr-to", onInput: () => ctx.refresh() });
  const out = radioGroup({
    name: "tr-out", legend: "File type", value: "docx", testid: (v) => `tr-${v}`,
    options: [["docx", "Word (.docx)", "Paragraphs and headings, ready to edit."], ["txt", "Text (.txt)", "Plain text, a heading per page."]],
  });
  const note = h("p", { class: "field__hint", attrs: { "data-testid": "tr-note" } },
    "Chrome translates with its own built-in model, on this device; MossPDF sends nothing. The first time you use a pair of languages, Chrome may download that language pack itself. Machine translation: check anything important.");
  const detected = h("p", { class: "field__hint", hidden: true, attrs: { "data-testid": "tr-detected", "aria-live": "polite" } });
  const scan = h("p", { class: "hs-banner hs-banner--warn", hidden: true, attrs: { role: "note", "data-testid": "tr-scan" } });
  const s = { from, to, out, detected, scan, fromTouched: false, key: "", root: h("div", { class: "tr" }, h("div", { class: "bates__row" }, from.el, to.el), detected, out.el, note, scan) };
  return s;
});

async function pageParas(ctx: Ctx, i: number): Promise<Para[]> {
  const doc = await store.doc(ctx.file!);
  const page = await doc.getPage(i);
  const tc = await page.getTextContent();
  page.cleanup();
  return toParas(toLines(tc.items.filter((it) => "str" in it) as unknown as DocxItem[]), true).filter((p) => p.runs.some((r) => r.text.trim()));
}

/** Guesses the PDF's language from its first pages when Chrome's language detector is ready without a download. Never asks for one. */
async function detect(ctx: Ctx, key: string) {
  const d = detectorApi(), u = ui(ctx);
  if (!d || !ctx.file) return;
  try {
    if ((await d.availability()) !== "available") return;
    const doc = await store.doc(ctx.file);
    let sample = "";
    for (let i = 1; i <= Math.min(3, doc.numPages) && sample.length < 2000; i++) sample += (await pageParas(ctx, i)).map((p) => p.runs.map((r) => r.text).join("")).join(" ") + " ";
    if (sample.trim().length < 20) return;
    const det = await d.create();
    const [best] = await det.detect(sample.slice(0, 2000));
    det.destroy?.();
    const code = TRANSLATE_LANGS.find((c) => c === best?.detectedLanguage || best?.detectedLanguage?.startsWith(`${c}-`));
    if (!code || (best?.confidence ?? 0) < 0.5 || u.key !== key || u.fromTouched) return;
    u.from.input.value = code;
    u.detected.textContent = `Looks like ${langName(code)}.`;
    u.detected.hidden = false;
    ctx.refresh();
  } catch { /* no guess; the user picks */ }
}

/** The "Translated" part of Convert (only where Chrome's Translator API exists). */
export const pdfTranslate: Part = {
  key: "translate", label: "Translated", about: "The text in another language (Word or text), translated by Chrome on this device.",
  options: (ctx) => ui(ctx).root,
  sync(ctx) {
    const u = ui(ctx);
    const key = ctx.file ? `${ctx.file.id}:${ctx.file.rev ?? 0}` : "";
    if (key !== u.key) { u.key = key; u.fromTouched = false; u.detected.hidden = true; if (key) void detect(ctx, key); }
    u.to.setError(u.from.input.value === u.to.input.value ? "Pick a different language to translate to." : null);
  },
  ready: (ctx) => !!ctx.file && ui(ctx).from.input.value !== ui(ctx).to.input.value,
  whyDisabled: (ctx) => (!ctx.file ? "Add a PDF first." : "Pick two different languages."),
  primaryLabel: (ctx) => `Translate to ${langName(ui(ctx).to.input.value)}`,
  async run(ctx): Promise<OpResult[]> {
    const u = ui(ctx);
    const T = api();
    const f = ctx.file!;
    const sourceLanguage = u.from.input.value, targetLanguage = u.to.input.value;
    if (!T) throw new PdfError("unsupported", "This browser has no built-in translator. Use desktop Chrome or Edge.");
    const pair = `${langName(sourceLanguage)} to ${langName(targetLanguage)}`;
    // create() first, while the click still counts as the user's: Chrome only downloads a language pack then.
    let tr: Translator;
    try {
      const avail = await T.availability({ sourceLanguage, targetLanguage });
      if (avail === "unavailable") throw new PdfError("unsupported", `Chrome can't translate ${pair} on this device. Try another pair, or check that Chrome is up to date.`);
      if (avail !== "available") ctx.note(`Chrome is getting the ${pair} language pack…`);
      tr = await T.create({
        sourceLanguage, targetLanguage, signal: ctx.o.signal,
        monitor: (m) => m.addEventListener("downloadprogress", (e) => ctx.note(`Chrome is getting the ${pair} language pack… ${Math.round(Math.min(1, e.loaded) * 100)}%`)),
      });
    } catch (e) {
      if (e instanceof PdfError) throw e;
      if (ctx.o.signal?.aborted) throw new PdfError("cancelled", "Cancelled.");
      const n = (e as { name?: string })?.name;
      throw new PdfError("unsupported", n === "NotAllowedError" ? "Chrome wants a click before it downloads a language pack. Press Translate again." : `Chrome couldn't start translating ${pair}. It may still be downloading the language pack, or be out of space; try again in a moment.`);
    }
    try {
      const doc = await store.doc(f);
      const pages: Para[][] = [];
      let done = 0;
      for (let i = 1; i <= doc.numPages; i++) {
        if (ctx.o.signal?.aborted) throw new PdfError("cancelled", "Cancelled.");
        ctx.note(`Translating page ${i} of ${doc.numPages}`);
        ctx.o.onProgress?.(i - 1, doc.numPages);
        const paras = await pageParas(ctx, i);
        for (const p of paras) {
          const pieces: string[] = [];
          for (const piece of splitText(p.runs.map((r) => r.text).join(""))) pieces.push(await tr.translate(piece, { signal: ctx.o.signal }));
          p.runs = [{ text: joinPieces(pieces, targetLanguage), bold: false, italic: false }];
          done++;
        }
        pages.push(paras);
      }
      const empty = pages.filter((p) => !p.length).length;
      u.scan.replaceChildren();
      u.scan.hidden = !empty;
      if (empty) u.scan.append(
        empty === pages.length ? "No text found. This PDF may be a scan. " : `${plural(empty, "page")} had no text; they may be scans. `,
        h("a", { href: "#/ocr", text: "Run OCR" }), " first to make the text readable.");
      if (!done) throw new PdfError("unsupported", "There's no text to translate. If this is a scan, run OCR first.");
      ctx.note(`${plural(done, "paragraph")} translated.`);
      const name = `${base(f.name)}-${targetLanguage}`;
      if (u.out.value() === "txt") return [{ bytes: new TextEncoder().encode(translatedText(f.name, sourceLanguage, targetLanguage, pages.map((ps) => ps.map((p) => p.runs[0].text)))), name: `${name}.txt`, warnings: [] }];
      return [{ bytes: buildDocx(pages), name: `${name}.docx`, warnings: [] }];
    } catch (e) {
      if (ctx.o.signal?.aborted) throw new PdfError("cancelled", "Cancelled.");
      if (e instanceof PdfError) throw e;
      throw new PdfError("unsupported", `Chrome stopped translating (${(e as { name?: string })?.name ?? "error"}). A very long paragraph or a busy computer can cause this; try again.`);
    } finally {
      tr.destroy?.();
    }
  },
};
