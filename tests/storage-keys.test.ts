// Saved data must survive every update (Vin, 2026-12-14). These are the browser-storage keys people already have
// from earlier versions. A rename or removal drops their saved signatures, workflows or settings, so each key must
// still be read where it was read. To change one, read the old key, move its value to the new one, and update this list.
import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const KEPT: [key: string, file: string][] = [
  ["theme", "public/theme-init.js"],
  ["theme", "src/main.ts"],
  ["logo-form", "public/theme-init.js"],
  ["logo-form", "src/brand/logo-resize.ts"],
  ["logo-hint", "src/brand/logo-resize.ts"],
  ["mosspdf:recent", "src/core/recent.ts"],
  ["mosspdf:producerCredit", "src/core/store.ts"],
  ["mosspdf.saved-sigs", "src/ui/savedsigs.ts"],
  ["mosspdf.workflows", "src/tools/wf-store.ts"],
  ["mosspdf.ocr-langs", "src/core/ocrlangs.ts"],
  ["mosspdf.text-lang", "src/core/zhfont.ts"],
  ["mosspdf.text-zh", "src/core/zhfont.ts"], // v2 key, still moved to mosspdf.text-lang on first read
  ["mosspdf.opts.", "src/core/optmemory.ts"],
  ["mosspdf.thumb", "src/ui/pagegrid.ts"],
];

describe("saved data keys", () => {
  it.each(KEPT)("%s is still read in %s", (key, file) => {
    expect(readFileSync(resolve(file), "utf8")).toContain(`"${key}"`);
  });
  it("nothing wipes all of a visitor's storage", () => {
    const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(dir, e.name)) : /\.(ts|js)$/.test(e.name) ? [join(dir, e.name)] : []));
    const hits = [...files("src"), ...files("public")].filter((f) => /localStorage\.clear\(|indexedDB\.deleteDatabase\(/.test(readFileSync(f, "utf8")));
    expect(hits).toEqual([]);
  });
});
