// Helvetica, the PDF standard font every viewer has: glyph widths for the WinAnsi codes 32-255, so text can be aligned and
// wrapped without embedding a font. Widths come from Adobe's Helvetica AFM metrics as shipped in @cantoo/pdf-lib's
// standard-fonts package (MIT; see THIRD_PARTY_NOTICES.md), copied here so this small chunk does not pull in pdf-lib.

/** Width in 1/1000 em of WinAnsi code 32 + i. */
const W = [278,278,355,556,556,889,667,191,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,278,278,584,584,584,556,1015,667,667,722,722,667,611,778,722,278,500,667,556,833,722,778,667,778,722,667,611,722,667,944,667,667,611,278,278,278,469,556,333,556,556,500,556,556,278,556,556,222,222,500,222,833,556,556,556,556,333,500,278,556,500,722,500,500,500,334,260,334,584,0,556,0,222,556,333,1000,556,556,333,1000,667,333,1000,0,611,0,0,222,222,333,333,350,556,1000,333,1000,500,333,944,0,500,500,278,333,556,556,556,556,260,556,333,737,370,556,584,333,737,333,400,584,333,333,333,556,537,278,333,333,365,556,834,834,834,611,667,667,667,667,667,667,1000,722,667,667,667,667,278,278,278,278,722,722,778,778,778,778,778,584,778,722,722,722,722,667,667,611,556,556,556,556,556,556,889,500,556,556,556,556,278,278,278,278,556,556,556,556,556,556,556,584,611,556,556,556,556,500,556,500];
/** Unicode code points of WinAnsi 0x80-0x9F (0 = unused code). */
const HIGH = [8364,0,8218,402,8222,8230,8224,8225,710,8240,352,8249,338,0,381,0,0,8216,8217,8220,8221,8226,8211,8212,732,8482,353,8250,339,0,382,376];
const FROM_UNI = new Map<number, number>(HIGH.flatMap((u, i) => (u ? [[u, 0x80 + i]] : [])));

/** Cap height of Helvetica in 1/1000 em: a DXF text height is a cap height. */
export const CAP = 718;

/** The WinAnsi code for a character, or -1 when Helvetica in WinAnsi can't show it. A no-break space counts as a space. */
export function winAnsi(ch: string): number {
  const u = ch.codePointAt(0)!;
  if (u >= 32 && u < 127) return u;
  if (u >= 0xa0 && u <= 0xff) return u;
  return FROM_UNI.get(u) ?? -1;
}

/** Width of a WinAnsi-encoded string in 1/1000 em. */
export const widthOf = (codes: number[]) => codes.reduce((n, c) => n + (W[c - 32] ?? 0), 0);
