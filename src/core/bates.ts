// Bates numbers across several files (docs/bates-plan.md): the text on each page, the range each file gets, safe file names and the index CSV.
// Pure, so Node tests drive it. The stamping itself is ops/stamp.ts `addPageNumbers` with `pad` and `lastNumber`.

export interface BatesOpts {
  prefix: string;
  suffix: string;
  /** Zero-pad the number to this many digits (1 to 12). A longer number just grows. */
  digits: number;
  /** Number on the first page of the first file (0 or more). */
  start: number;
}
const BATES_MAX_AFFIX = 40;
export const BATES_MAX_DIGITS = 12;

export const batesText = (o: BatesOpts, n: number) => `${o.prefix}${String(n).padStart(o.digits, "0")}${o.suffix}`;

/** The format string for `addPageNumbers` (prefix + {n} + suffix). Braces in the prefix or suffix are refused by `affixError`, so nothing else is a token. */
export const batesFormat = (o: BatesOpts) => `${o.prefix}{n}${o.suffix}`;

/** Why a prefix or suffix can't be used, or "". */
export function affixError(s: string): string {
  if (s.length > BATES_MAX_AFFIX) return `Use ${BATES_MAX_AFFIX} characters or fewer.`;
  if (/[{}]/.test(s)) return "Leave out { and }.";
  return "";
}

export interface BatesRange {
  /** First and last number this file gets; when nothing is numbered in it, last = first - 1. */
  first: number;
  last: number;
  /** Pages numbered in this file. */
  pages: number;
}

/** Ranges for files numbered in list order, each with `counts[i]` numbered pages, counting on from `start`. */
export function batesRanges(counts: number[], start: number): BatesRange[] {
  let next = start;
  return counts.map((pages) => {
    const r = { first: next, last: next + pages - 1, pages };
    next += pages;
    return r;
  });
}

/** A file name without characters Windows, macOS or Linux refuse, no leading or trailing dots and spaces, at most 120 characters. */
export function safeName(s: string): string {
  // eslint-disable-next-line no-control-regex
  const out = s.replace(/[\\/:*?"<>|\u0000-\u001f\u007f]/g, "_").replace(/^[\s.]+|[\s.]+$/g, "").slice(0, 120);
  return out || "file";
}

/** "ABC000001-ABC000010.pdf" (one page: "ABC000007.pdf"); null when the file has no numbered page. */
export function rangeName(o: BatesOpts, r: BatesRange): string | null {
  if (r.pages < 1) return null;
  const a = batesText(o, r.first), b = batesText(o, r.last);
  return `${safeName(r.pages === 1 ? a : `${a}-${b}`)}.pdf`;
}

/** One CSV cell: quoted, quotes doubled, and a leading = + - @ tab or return defused with ' so a spreadsheet never runs it as a formula. */
export function csvCell(v: string | number): string {
  let s = String(v);
  if (typeof v === "string" && /^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return `"${s.replace(/"/g, '""')}"`;
}

export interface IndexRow { file: string; saved: string; first: string; last: string; pages: number }

/** The index: a UTF-8 CSV with a byte-order mark (so Excel reads accents right), CRLF line ends. */
export function batesCsv(rows: IndexRow[]): string {
  const head = ["File", "Saved as", "First number", "Last number", "Pages numbered"];
  const lines = [head, ...rows.map((r) => [r.file, r.saved, r.first, r.last, r.pages])].map((cells) => cells.map(csvCell).join(","));
  return `\uFEFF${lines.join("\r\n")}\r\n`;
}

/** First and last numbers actually printed over the set (files with no numbered page are skipped); null when nothing is numbered. */
export function span(ranges: BatesRange[]): { first: number; last: number } | null {
  const done = ranges.filter((r) => r.pages > 0);
  return done.length ? { first: done[0].first, last: done[done.length - 1].last } : null;
}
