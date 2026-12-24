// Check signatures (D46): finds every digital signature in a PDF, checks what each one covers and whether the file changed after it.
// Reads the file as it is (no repair, no rewrite): a signature covers exact bytes, so even a harmless re-save would break it.
import { PDFArray, PDFDict, PDFDocument, PDFHexString, PDFName, PDFNumber, PDFRef, PDFString } from "@cantoo/pdf-lib";
import { checkCms, plain, type CmsCheck, type Person } from "../core/sigcheck";
import { sameBytes } from "../core/der";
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
export interface SigCheckResult {
  signatures: SigReport[];
  emptyFields: number;
  size: number;
  /** Signatures past MAX_SIGS, not checked. */
  unchecked?: number;
}

const MAX_CMS = 4 * 1024 * 1024;
/** Each signature hashes the file once, so a file made to hold thousands of them must not keep the device busy. */
const MAX_SIGS = 100;
const ws = (b: number) => b === 0x20 || b === 0x0a || b === 0x0d || b === 0x09 || b === 0x0c || b === 0x00;

function str(d: PDFDict, key: string): string | undefined {
  const v = d.lookup(PDFName.of(key));
  return v instanceof PDFString || v instanceof PDFHexString ? plain(v.decodeText()).slice(0, 300) || undefined : undefined;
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

/**
 * [start, length, start, length] that leaves out exactly this signature's own /Contents hex string, inside the file.
 * What lies in the gap is the one part of the file nobody signed, so it must be nothing but that string: with only its ends
 * checked, whole objects could hide in it and the file would still count as unchanged ("signature wrapping").
 */
function goodRange(r: number[], bytes: Uint8Array, cms: Uint8Array): boolean {
  if (r.length !== 4 || !r.every((n) => Number.isInteger(n) && n >= 0)) return false;
  const [a, b, c, d] = r;
  if (a !== 0 || b <= 0 || c < b + 2 || c + d > bytes.length) return false;
  if (bytes[b] !== 0x3c || bytes[c - 1] !== 0x3e) return false; // < ... >
  let n = 0, hi = -1;
  for (let i = b + 1; i < c - 1; i++) {
    const x = bytes[i];
    const v = x >= 0x30 && x <= 0x39 ? x - 0x30 : x >= 0x41 && x <= 0x46 ? x - 0x37 : x >= 0x61 && x <= 0x66 ? x - 0x57 : -1;
    if (v < 0) { if (ws(x)) continue; return false; }
    if (hi < 0) hi = v;
    else { if (cms[n++] !== hi * 16 + v) return false; hi = -1; }
  }
  if (hi >= 0 && cms[n++] !== hi * 16) return false; // an odd last digit stands for digit + 0
  return n === cms.length;
}

const load = (bytes: Uint8Array) => PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false, throwOnInvalidObject: false });
interface Found { dict: PDFDict; field: string }

/** Every signature dictionary in the document with its field's name, and how many signature fields are still empty. */
function collect(doc: PDFDocument): { sigs: Found[]; emptyFields: number } {
  const sigs = new Map<PDFDict, string>();
  let emptyFields = 0;
  const seen = new Set<PDFDict>();
  const field = (f: PDFDict) => {
    if (seen.has(f) || name(f, "FT") !== "Sig") return;
    seen.add(f);
    const v = f.lookup(PDFName.of("V"));
    if (v instanceof PDFDict) sigs.set(v, fieldName(f));
    else if (!f.get(PDFName.of("Kids"))) emptyFields++;
  };
  const all = doc.context.enumerateIndirectObjects();
  for (const [, obj] of all) if (obj instanceof PDFDict) field(obj);
  // Fields written straight into the form's list, not as objects of their own.
  const form = doc.catalog.lookup(PDFName.of("AcroForm"));
  const top = form instanceof PDFDict ? form.lookup(PDFName.of("Fields")) : undefined;
  const walk = (list: PDFArray, depth: number) => {
    if (depth > 20 || seen.size > 20_000) return;
    for (const x of list.asArray()) {
      if (!(x instanceof PDFDict)) continue; // the others were seen above
      field(x);
      const kids = x.lookup(PDFName.of("Kids"));
      if (kids instanceof PDFArray) walk(kids, depth + 1);
    }
  };
  if (top instanceof PDFArray) walk(top, 0);
  // Signature dictionaries no field points to (some document timestamps, odd writers).
  for (const [, obj] of all) if (obj instanceof PDFDict && !sigs.has(obj) && obj.get(PDFName.of("ByteRange")) && obj.get(PDFName.of("Contents")) && ["Sig", "DocTimeStamp"].includes(name(obj, "Type"))) sigs.set(obj, "Signature");
  return { sigs: [...sigs].map(([dict, f]) => ({ dict, field: f })), emptyFields };
}

const rangeOf = (d: PDFDict) => {
  const br = d.lookup(PDFName.of("ByteRange"));
  return br instanceof PDFArray ? br.asArray().map((x) => (x instanceof PDFNumber ? x.asNumber() : NaN)) : [];
};
const contentsOf = (d: PDFDict) => {
  const v = d.lookup(PDFName.of("Contents"));
  if (v instanceof PDFHexString) return PDFHexString.of(v.asString().replace(/[\s\0]+/g, "")).asBytes(); // line breaks are allowed inside
  return v instanceof PDFString ? v.asBytes() : undefined;
};

/** What the signature says about itself. */
function metaOf({ dict: d, field }: Found) {
  const sub = name(d, "SubFilter");
  const kind: SigReport["kind"] = sub === "ETSI.RFC3161" || name(d, "Type") === "DocTimeStamp" ? "timestamp" : "signature";
  let certifies: SigReport["certifies"];
  const refs = d.lookup(PDFName.of("Reference"));
  if (refs instanceof PDFArray) for (const x of refs.asArray()) {
    const r = x instanceof PDFRef ? d.context.lookup(x) : x;
    if (r instanceof PDFDict && name(r, "TransformMethod") === "DocMDP") {
      const tp = r.lookup(PDFName.of("TransformParams"));
      const p = tp instanceof PDFDict ? tp.lookup(PDFName.of("P")) : undefined;
      const n = p instanceof PDFNumber ? p.asNumber() : 2;
      certifies = n === 1 || n === 3 ? n : 2;
    }
  }
  return { sub, meta: { field, kind, reason: str(d, "Reason"), location: str(d, "Location"), contact: str(d, "ContactInfo"), claimedTime: date(d), certifies } };
}

export async function checkSignatures(file: InFile, o: Pick<OpOptions, "signal"> = {}): Promise<SigCheckResult> {
  const bytes = file.bytes;
  let doc: PDFDocument;
  try {
    doc = await load(bytes);
  } catch {
    throw new PdfError("corrupt", "This PDF couldn't be read, so its signatures can't be checked.", file.name);
  }
  if (doc.isEncrypted) throw new PdfError("unsupported", "MossPDF can't check signatures in a password-protected PDF yet. Open it in a PDF reader that shows signatures.", file.name);
  const { sigs, emptyFields } = collect(doc);

  // The same signature as the signed version of the file has it: an object added later may give it another reason, date or name.
  const versions = new Map<number, Found[]>();
  const asSigned = async (end: number, range: number[], cms: Uint8Array): Promise<Found | undefined> => {
    let found = versions.get(end);
    if (!found) {
      try { found = collect(await load(bytes.subarray(0, end))).sigs; } catch { found = []; }
      versions.set(end, found);
    }
    return found.find(({ dict }) => { const r = rangeOf(dict), c = contentsOf(dict); return !!c && r.length === 4 && r.every((n, i) => n === range[i]) && sameBytes(c, cms); });
  };

  const out: SigReport[] = [];
  for (const f of sigs.slice(0, MAX_SIGS)) {
    checkAbort(o.signal);
    let { sub, meta } = metaOf(f);
    const range = rangeOf(f.dict), cms = contentsOf(f.dict);
    const base = { laterSigned: false, timestamp: false, digestOk: null, signatureOk: null } as const;
    const bad = (problem: string) => out.push({ ...meta, ...base, coversAll: false, revisionEnd: 0, state: "broken", problem });
    if (!cms?.length) { bad("The signature is empty."); continue; }
    if (cms.length > MAX_CMS || !goodRange(range, bytes, cms)) { bad("The part of the file this signature covers is marked wrongly, so it can't be trusted."); continue; }
    const [, b, c, len] = range;
    const end = c + len;
    let tail = true;
    for (let i = end; i < bytes.length && tail; i++) tail = ws(bytes[i]);
    if (!tail) {
      const was = await asSigned(end, range, cms);
      if (!was) { bad("This signature was put in after the part of the file it covers, so it can't be trusted."); continue; }
      ({ sub, meta } = metaOf(was));
    }
    const data = new Uint8Array(b + len);
    data.set(bytes.subarray(0, b));
    data.set(bytes.subarray(c, end), b);
    const r = await checkCms(cms, data, sub);
    const when = r.signingTime ?? meta.claimedTime;
    const certOutOfDate = !!when && ((!!r.certFrom && when < r.certFrom) || (!!r.certTo && when > r.certTo));
    const state: SigState = r.digestOk === false || r.signatureOk === false ? "broken" : r.digestOk === null || r.signatureOk === null ? "unknown" : tail ? "intact" : "changed";
    out.push({ ...meta, ...base, ...r, coversAll: tail, revisionEnd: end, certOutOfDate, state,
      problem: r.problem ?? (r.digestOk === false ? "The signed part of the file has changed since it was signed." : r.signatureOk === false ? "The signature doesn't match the signer's key." : undefined) });
  }
  out.sort((x, y) => x.revisionEnd - y.revisionEnd);
  for (const s of out) s.laterSigned = out.some((t) => t !== s && t.revisionEnd > s.revisionEnd && t.state !== "broken");
  return { signatures: out, emptyFields, size: bytes.length, ...(sigs.length > MAX_SIGS ? { unchecked: sigs.length - MAX_SIGS } : {}) };
}
