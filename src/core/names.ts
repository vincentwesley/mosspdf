/** The same names, each used once: a repeated name gets -2, -3. Case doesn't count (Windows and macOS would write one file over the other), and a number that is already someone's name is skipped. */
export function uniqueNames(names: string[]): string[] {
  const taken = new Set(names.map((n) => n.toLowerCase()));
  const used = new Set<string>();
  return names.map((name) => {
    let out = name;
    for (let n = 2; used.has(out.toLowerCase()) || (n > 2 && taken.has(out.toLowerCase())); n++) out = name.replace(/(\.[^.]*)?$/, `-${n}$1`);
    used.add(out.toLowerCase());
    return out;
  });
}
