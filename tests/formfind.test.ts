// Finding the places to fill in on a printed form, on pages drawn by pdf.js: clean ones, a tilted noisy scan, and pages with nothing to fill in.
import { beforeAll, describe, expect, it } from "vitest";
import { findPlaces, forSigning, namePlaces } from "../src/core/formfind";
import { samplePdf } from "../src/ops";
import { corpus } from "./helpers/env";
import { printedForm, PRINTED } from "./helpers/formpages";
import type { Drawn, drawPage as Draw } from "./helpers/pagepixels";

let drawPage: typeof Draw | undefined; // pdf.js's canvas package is an optional dependency
try { ({ drawPage } = await import("./helpers/pagepixels")); } catch { /* not on this machine */ }
const DPI = 150;
const look = (d: Drawn) => { const places = findPlaces(d.grey, d.w, d.h, DPI); return { places, names: namePlaces(places, d.words, d.h / d.w) }; };

describe.skipIf(!drawPage)("findPlaces", { timeout: 30_000 }, () => {
  let form: Uint8Array;
  beforeAll(async () => { form = await printedForm(); });

  it("finds every line, table cell, letter box and tick box of a printed form, with its name", async () => {
    const { places, names } = look(await drawPage!(form));
    expect(names).toEqual(PRINTED);
    const kind = (n: string) => places[names.indexOf(n)];
    expect(kind("Member number")).toMatchObject({ kind: "text", cells: 8 });
    expect(["Monthly", "Yearly", "Student"].map((n) => kind(n).kind)).toEqual(["checkbox", "checkbox", "checkbox"]);
    expect(kind("Remarks").kind).toBe("multiline");
    // the first line runs from x 95 to 258 pt and sits at y 720 on an 842 pt page
    const name = kind("Name");
    expect(name.x * 595).toBeGreaterThan(90);
    expect((1 - name.y - name.h) * 842).toBeGreaterThan(715);
    expect((1 - name.y - name.h) * 842).toBeLessThan(721);
  });
  it("finds the same places on a tilted, noisy scan of it", async () => {
    const clean = look(await drawPage!(form)).places, scan = look(await drawPage!(form, 1, DPI, 0.8, 1)).places;
    expect(scan.map((p) => [p.kind, p.cells])).toEqual(clean.map((p) => [p.kind, p.cells]));
    for (const [i, p] of scan.entries()) { expect(Math.abs(p.x - clean[i].x)).toBeLessThan(0.02); expect(Math.abs(p.y - clean[i].y)).toBeLessThan(0.02); }
  });
  it("finds the sample form's places, and names a place on each page once", async () => {
    const d = await drawPage!(await samplePdf("blank")), used = new Set<string>(), places = findPlaces(d.grey, d.w, d.h, DPI);
    expect(namePlaces(places, d.words, d.h / d.w, used)).toEqual(["Full name", "Email", "Date of birth", "Home branch", "Send me the monthly newsletter", "Signature", "Date"]);
    expect(namePlaces(places, d.words, d.h / d.w, used)[0]).toBe("Full name 2");
  });
  it("finds nothing on letters, statements, tables and photos, scanned or not", async () => {
    const letter = await samplePdf("letter");
    for (const [bytes, no, tilt, noise] of [[letter, 1, 0, 0], [letter, 2, 0, 0], [letter, 3, 0, 0], [letter, 2, 1, 1], [corpus("compare-v1").bytes, 1, 0, 0], [corpus("redact-sample").bytes, 1, 0, 0], [corpus("scan-1p").bytes, 1, 0, 0]] as const)
      expect(look(await drawPage!(bytes, no, DPI, tilt, noise)).names).toEqual([]);
  });
});

it("a place to sign is left to Sign", () => {
  expect(["Signature of applicant", "Sign here", "Initials"].every(forSigning)).toBe(true);
  expect(["Design", "Assigned desk", "Date"].some(forSigning)).toBe(false);
});
