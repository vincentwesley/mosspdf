// The light registry (src/tools/index.ts) must match the tool modules (read as text: they need a DOM to import).
import { readFileSync, readdirSync } from "node:fs";
import { expect, test } from "vitest";
import { CATALOG, TOOLS } from "../src/tools";
import { ALIASES } from "../src/tools/aliases";
import { GROUPS } from "../src/tools/types";

/** Tool ids whose module file has another name (pagehelp.ts is a helper file). */
/** Files in src/tools that are not tools: helpers, and the format modules behind Convert and Password. */
const HELPERS = ["index", "all", "types", "pagehelp", "pagesel", "parts", "wf-store", "aliases", "protect", "unprotect", "pdf-to-word", "pdf-to-excel", "pdf-to-ppt", "pdf-to-markdown", "pdf-to-text", "pdf-to-images", "translate"];
const FILE: Record<string, string> = { pages: "page-editor" };

test("every tool module has exactly one matching registry row", () => {
  const files = readdirSync("src/tools").map((f) => f.replace(/\.ts$/, "")).filter((f) => !HELPERS.includes(f));
  expect(TOOLS).toHaveLength(files.length);
  const all = readFileSync("src/tools/all.ts", "utf8");
  for (const t of TOOLS) {
    const file = FILE[t.id] ?? t.id;
    expect(all, t.id).toContain(`"./${file}"`);
    const src = readFileSync(`src/tools/${file}.ts`, "utf8");
    for (const v of [`id: "${t.id}", title: "${t.title}"`, `blurb: "${t.blurb}"`, `group: "${t.group}"`]) expect(src, t.id).toContain(v);
    expect(/^\s*next: (\[.*?\]),/m.exec(src)?.[1]).toBe(t.next ? JSON.stringify(t.next).replace(/","/g, '", "') : undefined);
  }
});

test("groups, hidden tools and aliases", () => {
  expect(GROUPS).toEqual(["Pages and files", "Convert", "Edit", "Fill and sign", "Protect", "Fix and check", "Workflows"]);
  for (const t of TOOLS) expect(GROUPS, t.id).toContain(t.group);
  expect(CATALOG.map((g) => g.name)).toEqual([...GROUPS]);
  expect(CATALOG.flatMap((g) => g.tools).some((t) => t.hidden)).toBe(false);
  for (const id of ["pages", "convert", "password"]) expect(TOOLS.find((t) => t.id === id) && !TOOLS.find((t) => t.id === id)!.hidden, id).toBe(true);
  // Every alias lands on a visible merged tool; the old ids are hidden rows or gone.
  for (const [old, to] of Object.entries(ALIASES)) {
    expect(TOOLS.find((t) => t.id === to.split("?")[0] && !t.hidden), old).toBeTruthy();
    expect(TOOLS.find((t) => t.id === old)?.hidden ?? true, old).toBe(true);
  }
});
