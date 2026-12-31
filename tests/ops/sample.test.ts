import { PDFDocument } from "@cantoo/pdf-lib";
import { describe, expect, it } from "vitest";
import { readExif, tagged } from "../../src/core/exif";
import { detect, ALL_DETECT } from "../../src/core/detect";
import { inspect, repair, samplePdf, type SampleKind } from "../../src/ops";
import { engines, opts } from "../helpers/env";
import { qpdfCheck, readPdf } from "../helpers/qpdf";

const pageTexts = async (b: Uint8Array) => (await readPdf(b)).map((p) => p.text);

const file = async (kind: SampleKind) => ({ name: `${kind}.pdf`, bytes: await samplePdf(kind) });

describe("the made-up samples", () => {
  it.each([["letter", 3], ["changed", 3], ["form", 1], ["blank", 1]] as const)("%s is a clean PDF, small, and says on every page that it is made up", async (kind, pages) => {
    const f = await file(kind);
    qpdfCheck(f.bytes);
    expect(f.bytes.length).toBeLessThan(30_000);
    const texts = await pageTexts(f.bytes);
    expect(texts).toHaveLength(pages);
    for (const t of texts) expect(t).toContain("Everything on this page is made up.");
  });

  it("the letter gives Redact something to find: an ID, a phone, emails and an address", async () => {
    const [first] = await pageTexts((await file("letter")).bytes);
    expect(new Set(detect(first, ALL_DETECT).map((h) => h.kind))).toEqual(new Set(["nric", "phone", "email", "address"])); // the postal code goes with its address
  });

  it("the changed letter differs in the fee, its date and one new paragraph", async () => {
    const [a, b] = [await pageTexts((await file("letter")).bytes), await pageTexts((await file("changed")).bytes)];
    expect(a[0]).toContain("$2.00"); expect(b[0]).toContain("$5.00"); expect(b[0]).toContain("Pocket account");
    expect(b.slice(1)).toEqual(a.slice(1));
  });

  it("the statement adds up", async () => {
    const page = (await pageTexts((await file("letter")).bytes))[1];
    expect(page).toContain("$2,493.60");
  });

  it("the form has five fields to fill in, the blank one none", async () => {
    const names = async (k: SampleKind) => (await PDFDocument.load(await samplePdf(k))).getForm().getFields().map((f) => f.getName());
    expect(await names("form")).toEqual(["Full name", "Email", "Date of birth", "Home branch", "Newsletter"]);
    expect(await names("blank")).toEqual([]);
  });

  it("the damaged letter is really damaged, and Repair brings all of it back", async () => {
    const f = await file("damaged");
    expect((await inspect(f, engines)).repaired).toBe(true);
    const r = await repair(f, opts(), engines);
    qpdfCheck(r.bytes);
    expect(await pageTexts(r.bytes)).toEqual(await pageTexts((await file("letter")).bytes));
  });

  it("the sample photo carries a camera, a date and a place", () => {
    expect(readExif(tagged(new Uint8Array([0xff, 0xd8, 0xff, 0xd9])))).toEqual({ hasExif: true, camera: "MossPDF sample camera", date: "2026-12-01 09:30:00", gps: true });
  });
});
