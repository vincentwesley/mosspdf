// "Recently used" tools on the home page: tool ids in localStorage, newest first. Storage may be blocked, so every access is guarded.
import { resolveAlias } from "../tools/aliases";
const KEY = "mosspdf:recent";
const MAX = 4;

export function getRecent(): string[] {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(KEY) ?? "[]");
    // Stored old ids (pdf-to-word, protect...) show as the merged tool they became.
    const ids = Array.isArray(v) ? v.filter((x): x is string => typeof x === "string").map((x) => resolveAlias(x).split("?")[0]) : [];
    return [...new Set(ids)].slice(0, MAX);
  } catch { return []; }
}

export function pushRecent(id: string): void {
  try { localStorage.setItem(KEY, JSON.stringify([id, ...getRecent().filter((x) => x !== id)].slice(0, MAX))); } catch { /* not remembered */ }
}
