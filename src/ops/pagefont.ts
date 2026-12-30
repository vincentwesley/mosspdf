// What a font inside a PDF can say: which letter each code stands for, how wide it is, and which codes can be drawn. Read only.
// A font that can't answer says why, and its text is left alone.
import { PDFArray, PDFDict, PDFName, PDFNumber, PDFRawStream, StandardFontEmbedder, StandardFonts, decodePDFRawStream, type PDFObject } from "@cantoo/pdf-lib";

const N = (s: string) => PDFName.of(s);
const std = (f: StandardFonts) => StandardFontEmbedder.for(f as unknown as Parameters<typeof StandardFontEmbedder.for>[0]);
export interface Style { serif: boolean; mono: boolean; bold: boolean; italic: boolean }
export interface PFont {
  /** Order of first use in the walk of the page. */
  id: number;
  /** Bytes per code. */
  size: 1 | 2;
  /** The letters a code stands for; undefined when the file doesn't say. */
  uni: (code: number) => string | undefined;
  /** Advance in thousandths of the font size. */
  width: (code: number) => number;
  /** Letters -> code, for every code this font is known to draw apart from the ones seen on a page (empty for a cut-down font). */
  whole: Map<string, number>;
  /** Plain name, without the subset prefix. */
  name: string;
  style: Style;
  /** Why text in this font can't be changed. */
  why?: string;
}

const WIN = new TextDecoder("windows-1252"), MAC = new TextDecoder("macintosh");
/** StandardEncoding above ASCII (ISO 32000 D.2), by code. */
const STD: Record<number, string> = Object.fromEntries([..."¡¢£⁄¥ƒ§¤'“«‹›ﬁﬂ"].map((c, i) => [0xa1 + i, c]).concat([[0xb1, "–"], [0xb2, "†"], [0xb3, "‡"], [0xb4, "·"], [0xb6, "¶"], [0xb7, "•"], [0xb8, "‚"], [0xb9, "„"], [0xba, "”"], [0xbb, "»"], [0xbc, "…"], [0xbd, "‰"], [0xbf, "¿"], [0xd0, "—"], [0xe1, "Æ"], [0xe3, "ª"], [0xe8, "Ł"], [0xe9, "Ø"], [0xea, "Œ"], [0xeb, "º"], [0xf1, "æ"], [0xf5, "ı"], [0xf8, "ł"], [0xf9, "ø"], [0xfa, "œ"], [0xfb, "ß"]] as [number, string][]));

const LIG: Record<string, string> = { ff: "ff", fi: "fi", fl: "fl", ffi: "ffi", ffl: "ffl", nbspace: "\u00a0", nonbreakingspace: "\u00a0", sfthyphen: "-", softhyphen: "-", Euro: "€", quotesingle: "'", dotlessi: "ı", ij: "ĳ", IJ: "Ĳ" };
const ACCENT: Record<string, string> = { grave: "\u0300", acute: "\u0301", circumflex: "\u0302", tilde: "\u0303", macron: "\u0304", breve: "\u0306", dotaccent: "\u0307", dieresis: "\u0308", ring: "\u030a", hungarumlaut: "\u030b", caron: "\u030c", commaaccent: "\u0327", cedilla: "\u0327", ogonek: "\u0328" };
let names: Map<string, string> | undefined;
/** Glyph name -> letters (the part of Adobe's list that everyday fonts use). */
function named(name: string): string | undefined {
  if (!names) {
    names = new Map(Object.entries(LIG));
    const e = std(StandardFonts.Helvetica).encoding;
    for (const cp of e.supportedCodePoints) names.set(e.encodeUnicodeCodePoint(cp).name, String.fromCodePoint(cp));
  }
  const hit = names.get(name);
  if (hit) return hit;
  let m = /^uni((?:[0-9A-F]{4})+)$/.exec(name);
  if (m) return m[1].match(/.{4}/g)!.map((x) => String.fromCharCode(parseInt(x, 16))).join("");
  m = /^u([0-9A-F]{4,6})$/.exec(name);
  if (m && parseInt(m[1], 16) <= 0x10ffff) return String.fromCodePoint(parseInt(m[1], 16));
  m = /^([A-Za-z])([a-z]+)$/.exec(name);
  if (m && ACCENT[m[2]]) { const c = (m[1] + ACCENT[m[2]]).normalize("NFC"); if (c.length === 1) return c; }
  return /[._]/.test(name.slice(1)) ? name.split(".")[0].split("_").map((x) => named(x) ?? "\ufffd").join("").replace(/.*\ufffd.*/, "") || undefined : undefined;
}

const hexs = (h: string) => { const x = h.replace(/\s/g, ""); let o = ""; for (let i = 0; i + 3 < x.length; i += 4) o += String.fromCharCode(parseInt(x.slice(i, i + 4), 16)); return x.length === 2 ? String.fromCharCode(parseInt(x, 16)) : o; };
/** ToUnicode: code -> letters. Undefined when it isn't usable. */
export function toUnicode(text: string): Map<number, string> {
  const out = new Map<number, string>();
  const put = (c: number, s: string) => { if (out.size < 70_000 && s && s.charCodeAt(0) > 8 && !/[\ufffd\ue000-\uf8ff]/.test(s)) out.set(c, s); };
  for (const m of text.matchAll(/beginbfchar([\s\S]*?)endbfchar/g)) for (const p of m[1].matchAll(/<([0-9A-Fa-f\s]+)>\s*<([0-9A-Fa-f\s]*)>/g)) put(parseInt(p[1].replace(/\s/g, ""), 16), hexs(p[2]));
  for (const m of text.matchAll(/beginbfrange([\s\S]*?)endbfrange/g)) for (const p of m[1].matchAll(/<([0-9A-Fa-f\s]+)>\s*<([0-9A-Fa-f\s]+)>\s*(?:<([0-9A-Fa-f\s]*)>|\[([^\]]*)\])/g)) {
    const a = parseInt(p[1].replace(/\s/g, ""), 16), b = Math.min(parseInt(p[2].replace(/\s/g, ""), 16), a + 65_535);
    if (p[4] !== undefined) [...p[4].matchAll(/<([0-9A-Fa-f\s]*)>/g)].forEach((x, k) => { if (a + k <= b) put(a + k, hexs(x[1])); });
    else { const s = hexs(p[3]); if (s) for (let c = a; c <= b; c++) put(c, s.slice(0, -1) + String.fromCharCode(s.charCodeAt(s.length - 1) + c - a)); }
  }
  return out;
}

export const streamText = (o: PDFObject | undefined): string | undefined => {
  if (!(o instanceof PDFRawStream)) return undefined;
  try { return new TextDecoder("latin1").decode(decodePDFRawStream(o).decode()); } catch { return undefined; }
};
const num = (o: PDFObject | undefined, d = 0) => (o instanceof PDFNumber ? o.asNumber() : d);

function styleOf(name: string, flags: number): Style {
  const n = name.toLowerCase();
  const sans = /sans|arial|helvet|gothic|calibri|verdana|roboto|inter/.test(n);
  return {
    mono: !!(flags & 1) || /mono|courier|consol|typewriter|^cmtt/.test(n),
    serif: !sans && (!!(flags & 2) || /times|serif|roman|georgia|garamond|cambria|minion|palatino|bookman|^cm(r|b|ti|sl)|^sfr|^lmroman/.test(n)),
    bold: !!(flags & 0x40000) || /bold|black|heavy|demi|^cmbx/.test(n),
    italic: !!(flags & 64) || /ital|obli|slant|^cmti|^cmsl/.test(n),
  };
}

export const CUSTOM = "This text uses codes of the file's own, so MossPDF can't tell which letters they are.";
export function readFont(d: PDFDict, id: number): PFont {
  const kind = d.lookupMaybe(N("Subtype"), PDFName)?.decodeText() ?? "";
  const full = d.lookupMaybe(N("BaseFont"), PDFName)?.decodeText() ?? "";
  const name = full.replace(/^[A-Z]{6}\+/, "");
  const look = (o: PDFDict, k: string) => { try { return o.lookup(N(k)); } catch { return undefined; } };
  const cmap = streamText(look(d, "ToUnicode"));
  const tu = cmap === undefined ? undefined : toUnicode(cmap);
  const font = (o: Partial<PFont>): PFont => ({ id, size: 1, uni: () => undefined, width: () => 0, whole: new Map(), name, style: styleOf(name, 0), ...o });

  if (kind === "Type0") {
    const kids = look(d, "DescendantFonts");
    const cid = kids instanceof PDFArray ? kids.lookup(0) : undefined;
    if (!(cid instanceof PDFDict)) return font({ size: 2, why: CUSTOM });
    const enc = look(d, "Encoding");
    const desc = look(cid, "FontDescriptor");
    const style = styleOf(name, desc instanceof PDFDict ? num(look(desc, "Flags")) : 0);
    const dw = num(look(cid, "DW"), 1000);
    const w = new Map<number, number>();
    const W = look(cid, "W");
    if (W instanceof PDFArray) for (let i = 0; i < W.size() && w.size < 70_000;) {
      const a = num(W.lookup(i)), b = W.lookup(i + 1);
      if (b instanceof PDFArray) { for (let k = 0; k < b.size(); k++) w.set(a + k, num(b.lookup(k))); i += 2; }
      else { const v = num(W.lookup(i + 2)); for (let c = a; c <= Math.min(num(b), a + 65_535); c++) w.set(c, v); i += 3; }
    }
    const plain = enc instanceof PDFName && enc.decodeText() === "Identity-H";
    return font({ size: 2, style, uni: (c) => tu?.get(c), width: (c) => w.get(c) ?? dw, why: !plain ? "This text runs downwards or uses codes MossPDF can't write." : !tu?.size ? CUSTOM : undefined });
  }

  const desc = look(d, "FontDescriptor");
  const flags = desc instanceof PDFDict ? num(look(desc, "Flags")) : 0;
  const embedded = desc instanceof PDFDict && ["FontFile", "FontFile2", "FontFile3"].some((k) => desc.has(N(k)));
  const first = num(look(d, "FirstChar"));
  const ws = look(d, "Widths");
  const widths = ws instanceof PDFArray ? Array.from({ length: Math.min(ws.size(), 256) }, (_, i) => num(ws.lookup(i))) : undefined;
  const missing = desc instanceof PDFDict ? num(look(desc, "MissingWidth")) : 0;

  const enc = look(d, "Encoding");
  const base = enc instanceof PDFName ? enc.decodeText() : enc instanceof PDFDict ? (enc.lookupMaybe(N("BaseEncoding"), PDFName)?.decodeText() ?? "") : "";
  const symbolic = /^(symbol|zapfdingbats|wingdings|webdings)/i.test(name);
  const map = new Map<number, string>();
  // An embedded font with no named encoding has one of its own inside the font file, which isn't read here: only the names in Differences and ToUnicode count.
  const table = base === "WinAnsiEncoding" ? WIN : base === "MacRomanEncoding" ? MAC : undefined;
  if (!symbolic && (table || !embedded)) for (let c = 32; c < 256; c++) {
    const s = table ? table.decode(Uint8Array.of(c)) : c < 127 ? (c === 39 ? "’" : c === 96 ? "‘" : String.fromCharCode(c)) : STD[c];
    if (s && (c < 127 || c > 159 || s.charCodeAt(0) > 159)) map.set(c, s);
  }
  if (enc instanceof PDFDict) {
    const diff = look(enc, "Differences");
    let c = 0;
    if (diff instanceof PDFArray) for (let i = 0; i < diff.size(); i++) {
      const x = diff.lookup(i);
      if (x instanceof PDFNumber) c = x.asNumber();
      else if (x instanceof PDFName) { const s = named(x.decodeText()); if (s) map.set(c, s); else map.delete(c); c++; }
    }
  }
  tu?.forEach((s, c) => { if (c < 256) map.set(c, s); });

  const style = styleOf(name, flags);
  let width = (c: number) => widths?.[c - first] ?? missing;
  if (!widths) {
    const f = std(standardFor(style, name));
    width = (c) => { const s = map.get(c); try { return s ? f.widthOfTextAtSize(s, 1000) : 0; } catch { return 0; } };
  }
  if (kind === "Type3") { // widths are in the font's own units
    const fm = look(d, "FontMatrix"), k = Math.abs(fm instanceof PDFArray ? num(fm.lookup(0), 0.001) : 0.001) * 1000, w = width;
    width = (c) => w(c) * k;
  }
  const whole = new Map<string, number>();
  if (!embedded && !symbolic) for (const [c, s] of map) if (width(c) > 0 && !whole.has(s)) whole.set(s, c);
  return font({ style, uni: (c) => map.get(c), width, whole, why: kind === "Type3" ? "These letters are drawn as small pictures, not typed." : !map.size ? CUSTOM : undefined });
}

/** The standard font closest to a style. */
export function standardFor(s: Style, name = ""): StandardFonts {
  const F = StandardFonts, k = (s.bold ? 1 : 0) + (s.italic ? 2 : 0);
  if (s.mono) return [F.Courier, F.CourierBold, F.CourierOblique, F.CourierBoldOblique][k];
  if (s.serif && !/^(arial|helvet)/i.test(name)) return [F.TimesRoman, F.TimesRomanBold, F.TimesRomanItalic, F.TimesRomanBoldItalic][k];
  return [F.Helvetica, F.HelveticaBold, F.HelveticaOblique, F.HelveticaBoldOblique][k];
}
