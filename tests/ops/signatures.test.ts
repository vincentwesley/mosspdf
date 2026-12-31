import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { checkSignatures } from "../../src/ops/signatures";
import { checkCms } from "../../src/core/sigcheck";
import { corpus } from "../helpers/env";

const sig = (n: string) => ({ name: n, bytes: new Uint8Array(readFileSync(resolve("tests/fixtures/signatures", n))) });

describe("Check signatures (D46)", () => {
  it("RSA, ECDSA and RSA-PSS signatures over the whole file are intact", async () => {
    for (const [f, alg] of [["signed-rsa.pdf", "RSA"], ["signed-ec.pdf", "ECDSA P-256"], ["signed-pss.pdf", "RSA-PSS"]]) {
      const r = await checkSignatures(sig(f));
      expect(r.signatures).toHaveLength(1);
      const s = r.signatures[0];
      expect(s, f).toMatchObject({ state: "intact", digestOk: true, signatureOk: true, coversAll: true, hash: "SHA-256", algorithm: alg, field: "Signature1", location: "Singapore" });
      expect(s.signer?.name).toMatch(/\(made up\)$/);
      expect(s.signer?.org).toBe("MossPDF test corpus");
      expect(s.selfSigned).toBe(true);
      expect(s.signingTime).toBeInstanceOf(Date);
      expect(s.revisionEnd).toBe(r.size);
    }
  });
  it("a changed byte inside the signed part breaks it", async () => {
    const s = (await checkSignatures(sig("signed-tampered.pdf"))).signatures[0];
    expect(s).toMatchObject({ state: "broken", digestOk: false });
    expect(s.problem).toMatch(/changed since it was signed/);
  });
  it("changes added after signing: the signature still holds for the signed version, which can be cut out", async () => {
    const f = sig("signed-then-edited.pdf");
    const r = await checkSignatures(f);
    const s = r.signatures[0];
    expect(s).toMatchObject({ state: "changed", digestOk: true, signatureOk: true, coversAll: false, laterSigned: false });
    const orig = sig("signed-rsa.pdf");
    expect(s.revisionEnd).toBe(orig.bytes.length);
    expect(Buffer.from(f.bytes.subarray(0, s.revisionEnd)).equals(Buffer.from(orig.bytes))).toBe(true);
  });
  it("two signatures: the first is followed by a later signature, the second covers everything", async () => {
    const r = await checkSignatures(sig("signed-twice.pdf"));
    expect(r.signatures.map((s) => [s.field, s.state, s.laterSigned, s.algorithm])).toEqual([["Signature1", "changed", true, "RSA"], ["Signature2", "intact", false, "ECDSA P-256"]]);
  });
  it("a PDF with no signatures", async () => {
    const r = await checkSignatures(corpus("plain-3p"));
    expect(r.signatures).toEqual([]);
    expect(r.emptyFields).toBe(0);
  });
  it("garbage, truncated and wrong-shaped CMS never come back valid", async () => {
    const good = sig("signed-rsa.pdf").bytes;
    const blobs = [new Uint8Array(0), new Uint8Array([0x30, 0x84, 0xff, 0xff, 0xff, 0xff]), new Uint8Array([0x30, 0x80, 0x30, 0x80]), new Uint8Array(200).fill(0x30), good.subarray(1000, 1300)];
    for (const b of blobs) {
      const r = await checkCms(b, new Uint8Array([1, 2, 3]), "adbe.pkcs7.detached");
      expect(r.signatureOk === true && r.digestOk === true).toBe(false);
    }
    // deep nesting stops quickly
    const deep = new Uint8Array(4000);
    for (let i = 0; i < deep.length; i += 2) { deep[i] = 0x30; deep[i + 1] = 0x80; }
    expect((await checkCms(deep, new Uint8Array(1), "adbe.pkcs7.detached")).signatureOk).toBe(null);
  });
});
