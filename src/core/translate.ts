// Translate (D48): Chrome's built-in Translator API, on the device. Pure helpers: the languages, splitting long text, the text file.

/** Languages Chrome's Translator lists (developer.chrome.com/docs/ai/translator-api, Dec 2026). Pairs are checked with availability(). */
export const TRANSLATE_LANGS = ["ar", "bg", "bn", "cs", "da", "de", "el", "en", "es", "fi", "fr", "he", "hi", "hr", "hu", "id", "it", "ja", "kn", "ko", "lt", "mr", "nl", "no", "pl", "pt", "ro", "ru", "sk", "sl", "sv", "ta", "te", "th", "tr", "uk", "vi", "zh", "zh-Hant"] as const;

/** "fr" -> "French" (English names, so the list sorts the same for everyone); falls back to the code. */
export function langName(code: string): string {
  if (code === "zh") return "Chinese (Simplified)";
  if (code === "zh-Hant") return "Chinese (Traditional)";
  try { return new Intl.DisplayNames(["en"], { type: "language" }).of(code) ?? code; } catch { return code; }
}

/**
 * Splits text into pieces of at most `max` characters, at sentence ends where it can, else at spaces, else hard.
 * Joined with " " (or "" for scripts without spaces) they give back the text.
 */
export function splitText(text: string, max = 1500): string[] {
  const t = text.trim();
  if (t.length <= max) return t ? [t] : [];
  const out: string[] = [];
  let rest = t;
  while (rest.length > max) {
    const win = rest.slice(0, max + 1);
    let cut = Math.max(...[". ", "! ", "? ", "。", "！", "？", "; "].map((m) => { const i = win.lastIndexOf(m); return i > max / 3 ? i + m.length : -1; }));
    if (cut < 0) { const sp = win.lastIndexOf(" "); cut = sp > max / 3 ? sp + 1 : max; }
    out.push(rest.slice(0, cut).trim());
    rest = rest.slice(cut).trim();
  }
  if (rest) out.push(rest);
  return out.filter(Boolean);
}

/** Joins translated pieces back: no space between pieces of Chinese, Japanese or Thai text. */
export const joinPieces = (pieces: string[], target: string) => pieces.join(/^(zh|ja|th)/.test(target) ? "" : " ");

/** The text file: a heading per page, paragraphs separated by a blank line. */
export function translatedText(title: string, from: string, to: string, pages: string[][]): string {
  const head = `${title}: translated from ${langName(from)} to ${langName(to)} by Chrome's built-in translator, on this device. Machine translation: check anything important.`;
  return [head, "", ...pages.flatMap((ps, i) => [`--- Page ${i + 1} ---`, ...ps.flatMap((p) => [p, ""])])].join("\r\n");
}
