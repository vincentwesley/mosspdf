// Writes the signed test PDFs in tests/fixtures/signatures/ (committed, so tests need no OpenSSL). Run again only to change them:
//   node scripts/make-signed.mjs            all of them, with new keys
//   node scripts/make-signed.mjs <name>...  only these (for example signed-pss-mixed.pdf)
// Needs the OpenSSL CLI. Keys and certificates are made up, created in a temporary folder and deleted afterwards; only the
// public certificates end up inside the PDFs. Names are made up (see tests/fixtures/signatures/README.md).
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { PDFArray, PDFDocument, PDFHexString, PDFName, PDFNumber, PDFString, StandardFonts } from "@cantoo/pdf-lib";

const out = fileURLToPath(new URL("../tests/fixtures/signatures/", import.meta.url));
const tmp = mkdtempSync(join(tmpdir(), "mosspdf-sig-"));
const ssl = (...args) => execFileSync("openssl", args, { stdio: ["ignore", "pipe", "pipe"] });
const PLACEHOLDER = 8192; // bytes of room for the CMS blob (hex doubles it)
const BR = [1111111111, 2222222222, 3333333333];
const when = new Date("2026-02-03T04:05:06Z");

function makeCert(name, kind, file = name) {
  const key = join(tmp, `${file}.key`), crt = join(tmp, `${file}.crt`);
  const keyArgs = kind === "ec" ? ["-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:P-256"] : ["-newkey", "rsa:2048"];
  ssl("req", "-x509", ...keyArgs, "-nodes", "-keyout", key, "-out", crt, "-days", "3650", "-utf8", "-subj", `/CN=${name} (made up)/O=MossPDF test corpus/C=SG`, "-sha256");
  return { key, crt };
}

async function blank(title) {
  const doc = await PDFDocument.create({ updateMetadata: false });
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const page = doc.addPage([595.28, 841.89]);
  page.drawText("A signed test page (made up).", { x: 50, y: 760, size: 18, font });
  doc.setTitle(title);
  doc.setProducer("MossPDF test corpus");
  doc.setCreationDate(when);
  doc.setModificationDate(when);
  return doc;
}

/** Adds an empty signature field + /Sig dictionary with placeholders to `doc`. */
function addSigField(doc, fieldName, { reason, subFilter = "adbe.pkcs7.detached" }) {
  const ctx = doc.context;
  const page = doc.getPage(0);
  const byteRange = PDFArray.withContext(ctx);
  [0, ...BR].forEach((n) => byteRange.push(PDFNumber.of(n)));
  const sig = ctx.register(ctx.obj({
    Type: "Sig", Filter: "Adobe.PPKLite", SubFilter: subFilter, ByteRange: byteRange,
    Contents: PDFHexString.of("0".repeat(PLACEHOLDER * 2)), Reason: PDFString.of(reason), Location: PDFString.of("Singapore"), M: PDFString.fromDate(when),
  }));
  const widget = ctx.register(ctx.obj({ Type: "Annot", Subtype: "Widget", FT: "Sig", T: PDFString.of(fieldName), V: sig, Rect: [0, 0, 0, 0], F: 132, P: page.ref }));
  const annots = page.node.Annots() ?? (page.node.set(PDFName.of("Annots"), ctx.obj([])), page.node.Annots());
  annots.push(widget);
  const form = doc.catalog.getOrCreateAcroForm();
  form.dict.set(PDFName.of("SigFlags"), PDFNumber.of(3));
  form.addField(widget);
}

/** Fills the last placeholder in `bytes`: ByteRange, then the CMS signature from OpenSSL. */
function sign(bytes, { key, crt }, extra = []) {
  const s = Buffer.from(bytes).toString("latin1");
  const hexAt = s.lastIndexOf(`<${"0".repeat(PLACEHOLDER * 2)}>`);
  const brText = `[ 0 ${BR.join(" ")} ]`;
  const brAt = s.lastIndexOf(brText);
  if (hexAt < 0 || brAt < 0) throw new Error("placeholder not found");
  const a = hexAt, c = hexAt + PLACEHOLDER * 2 + 2;
  const filled = `[0 ${a} ${c} ${s.length - c}]`.padEnd(brText.length, " ");
  const buf = Buffer.from(s.slice(0, brAt) + filled + s.slice(brAt + brText.length), "latin1");
  const data = Buffer.concat([buf.subarray(0, a), buf.subarray(c)]);
  const dataFile = join(tmp, "data.bin"), sigFile = join(tmp, "sig.der");
  writeFileSync(dataFile, data);
  ssl("cms", "-sign", "-binary", "-in", dataFile, "-signer", crt, "-inkey", key, "-outform", "DER", "-out", sigFile, "-md", "sha256", ...extra);
  const hex = readFileSync(sigFile).toString("hex").padEnd(PLACEHOLDER * 2, "0");
  if (hex.length > PLACEHOLDER * 2) throw new Error("signature too big");
  buf.write(hex, a + 1, "latin1");
  return new Uint8Array(buf);
}

async function signedDoc(title, cert, reason, extra) {
  const doc = await blank(title);
  addSigField(doc, "Signature1", { reason });
  return sign(await doc.save({ useObjectStreams: false }), cert, extra);
}

async function addLater(bytes, change) {
  const doc = await PDFDocument.load(bytes, { forIncrementalUpdate: true, updateMetadata: false });
  await change(doc);
  return await doc.commit({ useObjectStreams: false });
}

mkdirSync(out, { recursive: true });
try {
  const rsa = makeCert("Ada Tester", "rsa");
  const ec = makeCert("Ben Example", "ec");
  const files = {};
  files["signed-rsa.pdf"] = await signedDoc("Signed test A", rsa, "I approve this test file");
  files["signed-ec.pdf"] = await signedDoc("Signed test A", ec, "Checked", []);
  files["signed-pss.pdf"] = await signedDoc("Signed test A", rsa, "Checked", ["-keyopt", "rsa_padding_mode:pss"]);
  // Same length change inside the signed bytes: the title's last letter.
  const t = Buffer.from(files["signed-rsa.pdf"]);
  const at = t.indexOf("(Signed test A)");
  t.write("B", at + "(Signed test ".length, "latin1");
  files["signed-tampered.pdf"] = new Uint8Array(t);
  files["signed-then-edited.pdf"] = await addLater(files["signed-rsa.pdf"], async (doc) => {
    const font = await doc.embedFont(StandardFonts.Helvetica);
    doc.getPage(0).drawText("Added after signing.", { x: 50, y: 700, size: 14, font });
  });
  const second = await addLater(files["signed-rsa.pdf"], (doc) => addSigField(doc, "Signature2", { reason: "Second approval" }));
  files["signed-twice.pdf"] = sign(second, ec);
  // Odd ones for the attack tests: two hashes in one PSS signature, two signers in one signature, a name with characters that
  // turn the reading direction round.
  files["signed-pss-mixed.pdf"] = await signedDoc("Signed test A", rsa, "Checked", ["-keyopt", "rsa_padding_mode:pss", "-keyopt", "rsa_mgf1_md:sha1"]);
  files["signed-two-signers.pdf"] = await signedDoc("Signed test A", rsa, "Checked", ["-signer", ec.crt, "-inkey", ec.key]);
  files["signed-odd-name.pdf"] = await signedDoc("Signed test A", makeCert("Ada\u202Eretset\u202C\u200B Tester", "rsa", "odd"), "Checked");
  const only = process.argv.slice(2);
  const write = Object.entries(files).filter(([name]) => !only.length || only.includes(name));
  for (const [name, bytes] of write) writeFileSync(join(out, name), bytes);
  console.log(`wrote ${write.length} files to ${out}`);
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
