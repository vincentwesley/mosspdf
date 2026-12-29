// Numbers in front of paragraphs, the way Word and web pages write them: "3.", "2.1", "(b)", "iv.". Pure, so Node can test it.

export function roman(n: number): string {
  const r: [number, string][] = [[1000, "M"], [900, "CM"], [500, "D"], [400, "CD"], [100, "C"], [90, "XC"], [50, "L"], [40, "XL"], [10, "X"], [9, "IX"], [5, "V"], [4, "IV"], [1, "I"]];
  if (n < 1 || n > 9999) return String(n);
  let out = "";
  for (const [v, s] of r) while (n >= v) { out += s; n -= v; }
  return out;
}

/** One number in a Word number format. After z, Word goes on with aa, bb, cc. */
export function numeral(n: number, fmt: string): string {
  const letter = (from: number) => (n < 1 || n > 780 ? String(n) : String.fromCharCode(from + ((n - 1) % 26)).repeat(Math.ceil(n / 26)));
  switch (fmt) {
    case "lowerLetter": return letter(97);
    case "upperLetter": return letter(65);
    case "lowerRoman": return roman(n).toLowerCase();
    case "upperRoman": return roman(n);
    case "decimalZero": return String(n).padStart(2, "0");
    case "none": return "";
    default: return String(n);
  }
}

/** `text` is Word's pattern ("%1.%2)"); null when the file has none. */
export interface NumLevel { fmt: string; text: string | null; start: number; legal?: boolean }
export interface NumList { abs: string; levels: Map<number, NumLevel>; restart: Map<number, number> }

export const bullet = (depth: number) => (depth % 2 ? "\u2013" : "\u2022");

/** Counts through a document: call it for each numbered paragraph, in order. Lists made from the same definition go on counting unless one restarts. */
export function numbering(lists: Map<string, NumList>): (list: string, level: number) => { mark: string; bullet: boolean } {
  const counts = new Map<string, number[]>();
  const begun = new Set<string>();
  return (id, level) => {
    const l = lists.get(id), lv = l?.levels.get(level);
    if (!l || !lv || lv.fmt === "bullet") return { mark: bullet(level), bullet: true };
    let c = counts.get(l.abs);
    if (!c) counts.set(l.abs, c = []);
    if (!begun.has(id)) { begun.add(id); for (const [at, n] of l.restart) { c.length = Math.min(c.length, at + 1); c[at] = n - 1; } }
    for (let i = 0; i < level; i++) c[i] ??= l.levels.get(i)?.start ?? 1; // a level that was skipped counts as begun
    c[level] = (c[level] ?? lv.start - 1) + 1;
    c.length = level + 1; // deeper levels start again
    const now = c;
    const mark = (lv.text ?? `%${level + 1}.`).replace(/%([1-9])/g, (_, d: string) => numeral(now[+d - 1] ?? 1, lv.legal ? "decimal" : l.levels.get(+d - 1)?.fmt ?? "decimal"));
    return { mark: mark.trim(), bullet: false };
  };
}
