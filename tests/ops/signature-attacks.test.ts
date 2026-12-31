// Files made to fool a signature checker (the published attacks on PDF signatures, and a few of our own). None may come back as
// "valid": either the trick is named, or what is shown comes from the part that really was signed.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { checkSignatures } from "../../src/ops/signatures";
import { details, sigReportText, summaryLine } from "../../src/core/sigreport";
import { plain } from "../../src/core/sigcheck";

const load = (n: string) => Buffer.from(readFileSync(resolve("tests/fixtures/signatures", n)));
const latin = (s: string) => Buffer.from(s, "latin1");
const check = (b: Buffer) => checkSignatures({ name: "x.pdf", bytes: new Uint8Array(b) });
/** The parts of the RSA fixture: signed bytes before and after the /Contents string, that string, and its dictionary's object number. */
const parts = () => {
  const pdf = load("signed-rsa.pdf"), s = pdf.toString("latin1");
  const [b, c, d] = /\/ByteRange \[0 (\d+) (\d+) (\d+)\]/.exec(s)!.slice(1).map(Number);
  const before = s.slice(0, b), num = Number([...before.matchAll(/\n(\d+) 0 obj/g)].at(-1)![1]);
  return { pdf, s, b, c, d, hex: s.slice(b, c), num };
};

describe("PDFs made to fool Check signatures", () => {
  it("signature wrapping: objects hidden in the gap the signature leaves out", async () => {
    const { pdf, b, c, d, hex, num } = parts();
    // signed part 1, <signature>, [new objects nobody signed], signed part 2; a second dictionary whose /ByteRange skips the lot
    const gap = (c2: number, obj: number) => latin(`${hex} >>\nendobj\n${obj} 0 obj\n<< /Type /Sig /SubFilter /adbe.pkcs7.detached /ByteRange [0 ${b} ${String(c2).padStart(8, "0")} ${d}] /Contents ${hex} >>\nendobj\n901 0 obj\n<< /Type /Annot /FT /Sig /T (Signature1) /V ${obj} 0 R >>\nendobj\n902 0 obj\n<< /X <00>`);
    for (const obj of [900, num]) { // as a new object, and in place of the real one
      const n = gap(0, obj).length;
      const r = await check(Buffer.concat([pdf.subarray(0, b), gap(b + n, obj), pdf.subarray(c)]));
      expect(r.signatures.length).toBeGreaterThan(0);
      for (const s of r.signatures) expect(s.state).toBe("broken");
      expect(r.signatures.some((s) => /marked wrongly/.test(s.problem ?? ""))).toBe(true);
    }
  });
  it("a gap that isn't this signature's own string, or is marked a little too wide or too narrow", async () => {
    const { pdf, s, b, c, d } = parts();
    const at = s.indexOf("/ByteRange [0 ") + "/ByteRange [0 ".length, old = `${b} ${c} ${d}`;
    for (const [b2, c2, d2] of [[b, b, pdf.length - b], [b - 1, c, d], [b, c + 1, d - 1], [b, c - 2, d + 2], [0, c, d], [b, c, d + 1]]) {
      const f = Buffer.from(pdf);
      f.write(`${b2} ${c2} ${d2}]`.padEnd(old.length + 1, " "), at, "latin1");
      const [r] = (await check(f)).signatures;
      expect([r.state, r.coversAll], `${b2} ${c2} ${d2}`).toEqual(["broken", false]);
    }
  });
  it("a later update that gives the signature another reason, place and date: the signed ones are shown", async () => {
    const { pdf, b, c, d, hex, num } = parts();
    const fake = `\n${num} 0 obj\n<< /Type /Sig /Filter /Adobe.PPKLite /SubFilter /adbe.pkcs7.detached /ByteRange [0 ${b} ${c} ${d}] /Contents ${hex} /Reason (I agree to pay 9000 dollars) /Location (Nowhere) /M (D:19990101000000Z) >>\nendobj\n`;
    const r = await check(Buffer.concat([pdf, latin(fake)])), [s] = r.signatures;
    expect(s).toMatchObject({ state: "changed", coversAll: false, digestOk: true, signatureOk: true, reason: "I approve this test file", location: "Singapore" });
    expect(s.claimedTime?.getUTCFullYear()).toBe(2026);
    expect(sigReportText("x.pdf", r)).not.toContain("9000");
  });
  it("a signature copied into a dictionary that is not in its own signed part", async () => {
    const { pdf, b, c, d, hex } = parts();
    const s = (await check(Buffer.concat([pdf, latin(`\n950 0 obj\n<< /Type /Sig /SubFilter /adbe.pkcs7.detached /ByteRange [0 ${b} ${c} ${d}] /Contents ${hex} /Reason (Copied) >>\nendobj\n951 0 obj\n<< /FT /Sig /T (Boss) /V 950 0 R >>\nendobj\n`)]))).signatures;
    expect(s.map((x) => x.state)).toEqual(["changed", "changed"]);
    for (const x of s) expect([x.field, x.reason]).toEqual(["Signature1", "I approve this test file"]); // both speak for the real one
  });
  it("two signers in one signature, and two hashes in one PSS signature, are not called valid", async () => {
    const two = (await check(load("signed-two-signers.pdf"))).signatures[0];
    expect(two).toMatchObject({ state: "unknown", signatureOk: null });
    expect(two.problem).toMatch(/more than one signer/);
    // This one is a good signature that WebCrypto can't check: it must not be called wrong either.
    const mixed = (await check(load("signed-pss-mixed.pdf"))).signatures[0];
    expect(mixed).toMatchObject({ state: "unknown", digestOk: true, signatureOk: null, algorithm: "RSA-PSS" });
    expect(mixed.problem).toMatch(/mix of hashes/);
  });
  it("a signer's name can't turn the text round or hide letters", async () => {
    const s = (await check(load("signed-odd-name.pdf"))).signatures[0];
    expect(s.state).toBe("intact");
    expect(s.signer?.name).toBe("Adaretset Tester (made up)");
    expect(plain("a\u202Eb\u2066c\u200Bd\uFEFFe\u0007f\u2028g\u00ADh ")).toBe("abcde f gh");
  });
  it("a signature field written straight into the form's list is seen too", async () => {
    const r = await check(Buffer.concat([load("signed-rsa.pdf"), latin("\n9 0 obj\n<< /Fields [ 8 0 R << /FT /Sig /T (Inline) >> ] /SigFlags 3 >>\nendobj\n")]));
    expect(r.signatures.map((x) => [x.field, x.state])).toEqual([["Signature1", "changed"]]);
    expect(r.emptyFields).toBe(1);
  });
  it("thousands of signatures: a hundred are checked, the rest are counted, and it says so", async () => {
    const { pdf, b, c, d } = parts();
    const many = Array.from({ length: 1500 }, (_, i) => `\n${1000 + i} 0 obj\n<< /Type /Sig /SubFilter /adbe.pkcs7.detached /ByteRange [0 ${b} ${c} ${d}] /Contents <${(i + 1).toString(16).padStart(8, "0")}> >>\nendobj`).join("");
    const r = await check(Buffer.concat([pdf, latin(`${many}\n`)]));
    expect(r.signatures).toHaveLength(100);
    expect(r.unchecked).toBe(1401);
    expect(summaryLine(r)).toMatch(/1401 more were not checked/);
  });
  it("no doctored byte anywhere gives a valid verdict for the whole file", async () => {
    const { pdf, b, c } = parts();
    for (let i = 0; i < 60; i++) {
      const at = Math.floor((i / 60) * pdf.length), f = Buffer.from(pdf);
      if (at >= b && at < c) continue; // the signature's own string: its zero padding may change
      f[at] ^= 1;
      const r = await check(f).catch(() => null); // a file that can't be read any more is fine too
      for (const s of r?.signatures ?? []) expect(s.state, `byte ${at}`).not.toBe("intact");
    }
  });
  it("the page's words match: nothing reassuring for a broken one", async () => {
    const { pdf, b } = parts(), f = Buffer.from(pdf);
    f[b - 40] ^= 1;
    const r = await check(f);
    expect(JSON.stringify(r.signatures.map(details))).not.toMatch(/exactly as it was/);
  });
});
