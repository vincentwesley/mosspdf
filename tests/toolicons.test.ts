// Each tool on the home page has a drawing of its own: a missing one falls back to a stack of pages, and four tools once shared it.
import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { CATALOG } from "../src/tools";

test("every tool on the home page has its own icon", () => {
  const rows = [...readFileSync("src/ui/icondata.ts", "utf8").matchAll(/^ {2}"([\w-]+)": "([^"]+)"/gm)].map((m) => [m[1], m[2]] as const);
  const icon = new Map(rows);
  const seen = new Map<string, string>();
  for (const { id } of CATALOG.flatMap((g) => g.tools)) {
    const d = icon.get(id);
    expect(d, `${id} has a drawing`).toBeTruthy();
    expect(seen.get(d!), `${id} shares its drawing`).toBeUndefined();
    seen.set(d!, id);
  }
});
