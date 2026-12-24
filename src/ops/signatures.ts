// Check signatures (D46): finds every digital signature in a PDF, checks what each one covers and whether the file changed after it.
// Reads the file as it is (no repair, no rewrite): a signature covers exact bytes, so even a harmless re-save would break it.
import { PDFArray, PDFDict, PDFDocument, PDFHexString, PDFName, PDFNumber, PDFRef, PDFString } from "@cantoo/pdf-lib";
import { checkCms, type CmsCheck, type Person } from "../core/sigcheck";
import { checkAbort } from "./open";
import { PdfError, type InFile, type OpOptions } from "./types";

type SigState = "intact" | "changed" | "broken" | "unknown";
export interface SigReport extends Omit<CmsCheck, "signer" | "issuer"> {
  field: string;
  kind: "signature" | "timestamp";
  /** A certifying (DocMDP) signature, with what it still allows: 1 no changes, 2 forms and signing, 3 also comments. */
  certifies?: 1 | 2 | 3;
  signer?: Person;
  issuer?: Person;
  reason?: string;
  location?: string;
  contact?: string;
  /** /M from the signature dictionary, used when the signature itself carries no signing time. */
  claimedTime?: Date | null;
  /** The file is exactly what was signed (allowing trailing whitespace). */
  coversAll: boolean;
  /** Byte length of the file as signed: bytes.subarray(0, revisionEnd) is that version. */
  revisionEnd: number;
  /** A later signature covers more of the file. */
  laterSigned: boolean;
  /** The certificate wasn't valid at the signing time the signature states. */
  certOutOfDate?: boolean;
  state: SigState;
}
export interface SigCheckResult { signatures: SigReport[]; emptyFields: number; size: number }

const MAX_CMS = 4 * 1024 * 1024;
const ws = (b: number) => b === 0x20 || b === 0x0a || b === 0x0d || b === 0x09 || b === 0x0c || b === 0x00;

function str(d: PDFDict, key: string): string | undefined {
  const v = d.lookup(PDFName.of(key));
  // eslint-disable-next-line no-control-regex
  return v instanceof PDFString || v instanceof PDFHexString ? v.decodeText().replace(/[\u0000-\u001f\u007f-\u009f]/g, " ").trim().slice(0, 300) || undefined : undefined;
}
function date(d: PDFDict): Date | null {
  const v = d.lookup(PDFName.of("M"));
  try { return v instanceof PDFString || v instanceof PDFHexString ? v.decodeDate() : null; } catch { return null; }
}
const name = (d: PDFDict, key: string) => { const v = d.lookup(PDFName.of(key)); return v instanceof PDFName ? v.decodeText() : ""; };

/** Full field name: the /T of the field and its parents, joined with dots. */
function fieldName(f: PDFDict): string {
  const parts: string[] = [];
  for (let d: PDFDict | undefined = f, i = 0; d && i < 20; i++) {
    const t = str(d, "T");
    if (t) parts.unshift(t);
    const p: unknown = d.lookup(PDFName.of("Parent"));
    d = p instanceof PDFDict ? p : undefined;
  }
  return parts.join(".") || "Signature";
}

/** [start, length, start, length] that leaves out exactly the /Contents hex string, inside the file. */
function goodRange(r: number[], bytes: Uint8Array): boolean {
  if (r.length !== 4 || !r.every((n) => Number.isInteger(n) && n >= 0)) return false;
  const [a, b, c, d] = r;
  if (a !== 0 || b <= 0 || c < b || c + d > bytes.length) return false;
  return bytes[b] === 0x3c && bytes[c - 1] === 0x3e; // < ... >
}

export async function checkSignatures(file: InFile, o: Pick<OpOptions, "signal"> = {}): Promise<SigCheckResult> {
  const bytes = file.bytes;
  let doc: PDFDocument;
  try {
    doc = await PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false, throwOnInvalidObject: false });
  } catch {
    throw new PdfError("corrupt", "This PDF couldn't be read, so its signatures can't be checked.", file.name);
  }
  if (doc.isEncrypted) throw new PdfError("unsupported", "MossPDF can't check signatures in a password-protected PDF yet. Open it in a PDF reader that shows signatures.", file.name);

  const sigs = new Map<PDFDict, string>(); // signature dictionary -> field name
  let emptyFields = 0;
  const all = doc.context.enumerateIndirectObjects();
  for (const [, obj] of all) {
    if (!(obj instanceof PDFDict) || name(obj, "FT") !== "Sig") continue;
    const v = obj.lookup(PDFName.of("V"));
    if (v instanceof PDFDict) sigs.set(v, fieldName(obj));
    else if (!(obj.get(PDFName.of("Kids")))) emptyFields++;
  }
  // Signature dictionaries no field points to (some document timestamps, odd writers).
  for (const [, obj] of all) if (obj instanceof PDFDict && !sigs.has(obj) && obj.get(PDFName.of("ByteRange")) && obj.get(PDFName.of("Contents")) && ["Sig", "DocTimeStamp"].includes(name(obj, "Type"))) sigs.set(obj, "Signature");

  const out: SigReport[] = [];
  for (const [d, field] of sigs) {
    checkAbort(o.signal);
    const sub = name(d, "SubFilter");
    const kind = sub === "ETSI.RFC3161" || name(d, "Type") === "DocTimeStamp" ? "timestamp" : "signature";
    const meta = { field, kind, reason: str(d, "Reason"), location: str(d, "Location"), contact: str(d, "ContactInfo"), claimedTime: date(d) } as const;
    let certifies: SigReport["certifies"];
    const refs = d.lookup(PDFName.of("Reference"));
    if (refs instanceof PDFArray) for (const x of refs.asArray()) {
      const r = x instanceof PDFRef ? doc.context.lookup(x) : x;
      if (r instanceof PDFDict && name(r, "TransformMethod") === "DocMDP") {
        const tp = r.lookup(PDFName.of("TransformParams"));
        const p = tp instanceof PDFDict ? tp.lookup(PDFName.of("P")) : undefined;
        const n = p instanceof PDFNumber ? p.asNumber() : 2;
        certifies = n === 1 || n === 3 ? n : 2;
      }
    }
    const br = d.lookup(PDFName.of("ByteRange"));
    const range = br instanceof PDFArray ? br.asArray().map((x) => (x instanceof PDFNumber ? x.asNumber() : NaN)) : [];
    const contents = d.lookup(PDFName.of("Contents"));
    const cms = contents instanceof PDFHexString || contents instanceof PDFString ? contents.asBytes() : undefined;
    const base = { ...meta, certifies, laterSigned: false, timestamp: false, digestOk: null, signatureOk: null } as const;
    if (!goodRange(range, bytes) || !cms?.length || cms.length > MAX_CMS) {
      out.push({ ...base, coversAll: false, revisionEnd: 0, state: "broken", problem: !cms?.length ? "The signature is empty." : "The part of the file this signature covers is marked wrongly, so it can't be trusted." });
      continue;
    }
    const [, b, c, len] = range;
    const end = c + len;
    const data = new Uint8Array(b + len);
    data.set(bytes.subarray(0, b));
    data.set(bytes.subarray(c, end), b);
    const r = await checkCms(cms, data, sub);
    let tail = true;
    for (let i = end; i < bytes.length && tail; i++) tail = ws(bytes[i]);
    const when = r.signingTime ?? meta.claimedTime;
    const certOutOfDate = !!when && ((!!r.certFrom && when < r.certFrom) || (!!r.certTo && when > r.certTo));
    const state: SigState = r.digestOk === false || r.signatureOk === false ? "broken" : r.digestOk === null || r.signatureOk === null ? "unknown" : tail ? "intact" : "changed";
    out.push({ ...base, ...r, coversAll: tail, revisionEnd: end, certOutOfDate, state,
      problem: r.problem ?? (r.digestOk === false ? "The signed part of the file has changed since it was signed." : r.signatureOk === false ? "The signature doesn't match the signer's key." : undefined) });
  }
  out.sort((x, y) => x.revisionEnd - y.revisionEnd);
  for (const s of out) s.laterSigned = out.some((t) => t !== s && t.revisionEnd > s.revisionEnd && t.state !== "broken");
  return { signatures: out, emptyFields, size: bytes.length };
}
