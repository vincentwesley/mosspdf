// The engine wrapper catches a single output as qpdf writes it (one copy instead of three, docs/PERF.md). Same bytes either way.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { caughtOutputs } from "../src/engines/qpdf";
import { engines } from "./helpers/env";

const pdf = (n: string) => new Uint8Array(readFileSync(resolve("tests/corpus/generated", `${n}.pdf`)));
const rewrite = (b: Uint8Array, outputs: string[], extra: string[] = []) => engines.qpdf(["--static-id", ...extra, "/in.pdf", "/out.pdf"], { "/in.pdf": b }, outputs);

describe("qpdf output", () => {
  it.each(["plain-3p", "rotated", "forms", "links-annots"])("%s: caught output is the same as the file on the virtual disk", async (n) => {
    const b = pdf(n), before = caughtOutputs.count;
    const caught = (await rewrite(b, ["/out.pdf"])).files["/out.pdf"];
    expect(caughtOutputs.count).toBe(before + 1);
    const disk = (await rewrite(b, ["/out.pdf", "/none.pdf"])).files["/out.pdf"]; // two outputs asked for: read back from the disk
    expect(caughtOutputs.count).toBe(before + 1);
    expect(Buffer.from(caught).equals(Buffer.from(disk))).toBe(true);
    expect(caught.buffer.byteLength).toBe(caught.length); // nothing spare travels to the page
  });

  it("an output far bigger than its input still comes back whole", async () => {
    // 6 MB of zeros packed into a few KB, then written unpacked
    const { PDFDocument } = await import("@cantoo/pdf-lib");
    const doc = await PDFDocument.create();
    doc.addPage().node.addContentStream(doc.context.register(doc.context.flateStream(new Uint8Array(6_000_000).fill(32))));
    const b = await doc.save();
    expect(b.length).toBeLessThan(20_000);
    const args = ["--stream-data=uncompress"];
    const caught = (await rewrite(b, ["/out.pdf"], args)).files["/out.pdf"];
    const disk = (await rewrite(b, ["/out.pdf", "/none.pdf"], args)).files["/out.pdf"];
    expect(caught.length).toBeGreaterThan(6_000_000);
    expect(Buffer.from(caught).equals(Buffer.from(disk))).toBe(true);
  });

  it("no output written: nothing comes back", async () => {
    const r = await engines.qpdf(["/in.pdf", "/out.pdf"], { "/in.pdf": new Uint8Array([1, 2, 3]) }, ["/out.pdf"]);
    expect(r.code).toBe(2);
    expect(r.files["/out.pdf"]).toBeUndefined();
  });
});
