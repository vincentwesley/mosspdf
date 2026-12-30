// Search many PDFs (D56): the words of every page kept in memory, searched a slice at a time so typing stays smooth. No DOM.
import { findText } from "./detect";
import { buildCsv } from "./xlsx";

export interface Entry {
  file: File;
  /** "2024/invoices/March.pdf" when a folder was chosen, else the file's name. */
  path: string;
  status: "wait" | "done" | "locked" | "error";
  /** Text of each page read so far. */
  pages: string[];
  /** Pages with no words at all (a scan). */
  blank: number;
  error?: string;
}
/** A place where the words are: `before` + `hit` + `after` is one line of text around it. */
export interface Match { page: number; /** Where on the page: the same count of letters Read uses. */ start: number; before: string; hit: string; after: string }
export interface Found { entry: Entry; count: number; /** The first ones, in page order. */ matches: Match[] }

export const KEEP = 200; // matches kept per file; the count goes on
const line = (s: string) => s.replace(/-\n(?=\p{Ll})/gu, "").replace(/\s+/g, " ");

/** The words around [start, end), cut at a space. */
export function around(text: string, start: number, end: number, room = 60): Pick<Match, "before" | "hit" | "after"> {
  let before = line(text.slice(Math.max(0, start - room * 2), start)), after = line(text.slice(end, end + room * 2));
  if (before.length > room || start > room * 2) { const cut = before.slice(-room), at = cut.indexOf(" "); before = `…${at >= 0 && at < room / 2 ? cut.slice(at + 1) : cut}`; }
  if (after.length > room || end + room * 2 < text.length) { const cut = after.slice(0, room), at = cut.lastIndexOf(" "); after = `${at > room / 2 ? cut.slice(0, at) : cut}…`; }
  return { before: before.replace(/^ /, ""), hit: line(text.slice(start, end)), after: after.replace(/ $/, "") };
}

export function searchEntry(entry: Entry, q: string, whole: boolean): Found | null {
  let count = 0;
  const matches: Match[] = [];
  entry.pages.forEach((text, page) => {
    for (const d of findText(text, q, whole)) if (++count <= KEEP) matches.push({ page, start: d.start, ...around(text, d.start, d.end) });
  });
  return count ? { entry, count, matches } : null;
}

/** Searches the files in order, handing back the thread every few milliseconds. `stale()` true: a newer search took over. */
export async function searchAll(entries: readonly Entry[], q: string, whole: boolean, stale: () => boolean, pause: () => Promise<void>): Promise<Found[] | null> {
  const out: Found[] = [];
  let t = performance.now();
  for (const e of entries) {
    const f = searchEntry(e, q, whole);
    if (f) out.push(f);
    if (performance.now() - t > 12) { await pause(); if (stale()) return null; t = performance.now(); }
  }
  return out;
}

export const findCsv = (found: readonly Found[]): string => buildCsv([["File", "Page", "Text"], ...found.flatMap((f) => f.matches.map((m) => [f.entry.path, String(m.page + 1), `${m.before}${m.hit}${m.after}`]))]);
