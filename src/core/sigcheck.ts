// Check signatures (D46): reads the CMS (PKCS#7) blob of a PDF signature and checks it against the signed bytes with WebCrypto.
// Pure apart from crypto.subtle (browser, worker and Node 24 all have it). Untrusted input throughout: DER is read strictly (core/der.ts),
// nothing from the file picks code to run, and anything not understood comes back as "can't check", never as "valid".
import { children, content, DerError, expect, is, isCtx, isSeq, isSet, octets, oid, read, sameBytes, small, text, time, uint, whole, type Node } from "./der";

/** Text from the file as plain words: no control characters, and none that turn the reading direction round or can't be seen, so a
 *  name can't show as another one. */
// eslint-disable-next-line no-control-regex
export const plain = (s: string) => s.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, " ").replace(/[\u00ad\u061c\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g, "").trim();

export interface Person { name: string; org?: string; email?: string; country?: string }
export interface CmsCheck {
  signer?: Person;
  issuer?: Person;
  selfSigned?: boolean;
  certFrom?: Date | null;
  certTo?: Date | null;
  signingTime?: Date | null;
  hash?: string; // "SHA-256"
  algorithm?: string; // "RSA", "RSA-PSS", "ECDSA P-256"
  /** The signed bytes give the digest the signer signed. null = couldn't tell. */
  digestOk: boolean | null;
  /** The signer's key really made this signature. null = couldn't tell. */
  signatureOk: boolean | null;
  /** An RFC 3161 timestamp token is attached (not checked). */
  timestamp: boolean;
  /** Plain-words reason when either check is false or null. */
  problem?: string;
}

const HASH: Record<string, string> = { "1.3.14.3.2.26": "SHA-1", "2.16.840.1.101.3.4.2.1": "SHA-256", "2.16.840.1.101.3.4.2.2": "SHA-384", "2.16.840.1.101.3.4.2.3": "SHA-512" };
const RSA_WITH: Record<string, string> = { "1.2.840.113549.1.1.5": "SHA-1", "1.2.840.113549.1.1.11": "SHA-256", "1.2.840.113549.1.1.12": "SHA-384", "1.2.840.113549.1.1.13": "SHA-512" };
const ECDSA_WITH: Record<string, string> = { "1.2.840.10045.4.1": "SHA-1", "1.2.840.10045.4.3.2": "SHA-256", "1.2.840.10045.4.3.3": "SHA-384", "1.2.840.10045.4.3.4": "SHA-512" };
const CURVE: Record<string, [string, number]> = { "1.2.840.10045.3.1.7": ["P-256", 32], "1.3.132.0.34": ["P-384", 48], "1.3.132.0.35": ["P-521", 66] };
const OID = {
  signedData: "1.2.840.113549.1.7.2", rsa: "1.2.840.113549.1.1.1", pss: "1.2.840.113549.1.1.10", ec: "1.2.840.10045.2.1",
  messageDigest: "1.2.840.113549.1.9.4", signingTime: "1.2.840.113549.1.9.5", tsToken: "1.2.840.113549.1.9.16.2.14", tstInfo: "1.2.840.113549.1.9.16.1.4",
  ski: "2.5.29.14", cn: "2.5.4.3", o: "2.5.4.10", c: "2.5.4.6", email: "1.2.840.113549.1.9.1",
};

const sha = async (alg: string, data: Uint8Array) => new Uint8Array(await crypto.subtle.digest(alg, data as BufferSource));

interface Cert { tbs: Node; serial: Uint8Array; issuer: Node; subject: Node; spki: Node; from: Date | null; to: Date | null; ski?: Uint8Array }

function cert(n: Node): Cert {
  const tbs = expect(children(n)[0], isSeq(children(n)[0]), "a certificate");
  const k = children(tbs);
  let i = isCtx(k[0], 0) ? 1 : 0; // explicit version
  const serial = uint(k[i++]);
  i++; // signature algorithm
  const issuer = expect(k[i++], true, "issuer");
  const validity = children(expect(k[i++], isSeq(k[i - 1]), "validity"));
  const subject = expect(k[i++], true, "subject");
  const spki = expect(k[i++], isSeq(k[i - 1]), "public key");
  let ski: Uint8Array | undefined;
  for (const x of k.slice(i)) {
    if (!isCtx(x, 3)) continue;
    for (const ext of children(children(x)[0] ?? x)) {
      const e = children(ext);
      if (e[0] && is(e[0], 0, 6) && oid(e[0]) === OID.ski) ski = octets(read(octets(e[e.length - 1])));
    }
  }
  return { tbs, serial, issuer, subject, spki, from: validity[0] ? time(validity[0]) : null, to: validity[1] ? time(validity[1]) : null, ski };
}

function person(name: Node): Person {
  const p: Person = { name: "" };
  for (const rdn of children(name)) for (const atv of children(rdn)) {
    const [t, v] = children(atv);
    if (!t || !v) continue;
    const id = oid(t), val = plain(text(v)).slice(0, 200);
    if (id === OID.cn && !p.name) p.name = val;
    else if (id === OID.o && !p.org) p.org = val;
    else if (id === OID.email && !p.email) p.email = val;
    else if (id === OID.c && !p.country) p.country = val;
  }
  if (!p.name) p.name = p.org ?? p.email ?? "Unnamed";
  return p;
}

/** ECDSA DER SEQUENCE { r, s } -> the fixed-width r || s WebCrypto wants. */
function rawEcdsa(sig: Uint8Array, size: number): Uint8Array {
  const [r, s] = children(read(sig)).map(uint);
  if (!r || !s || r.length > size || s.length > size) throw new DerError("bad ECDSA signature");
  const out = new Uint8Array(size * 2);
  out.set(r, size - r.length);
  out.set(s, size * 2 - s.length);
  return out;
}

interface Verify { algorithm: string; ok: boolean | null; problem?: string }
async function verifySig(c: Cert, sigAlg: Node, digestHash: string, signature: Uint8Array, data: Uint8Array): Promise<Verify> {
  const algId = oid(children(sigAlg)[0]);
  const keyAlg = children(c.spki)[0];
  const keyOid = oid(children(keyAlg)[0]);
  const spki = whole(c.spki) as BufferSource;
  try {
    if (keyOid === OID.rsa || keyOid === OID.pss) {
      if (algId === OID.pss) {
        let hash = "SHA-1", mgf = "SHA-1", salt = 20;
        const params = children(sigAlg)[1];
        if (params && isSeq(params)) for (const p of children(params)) {
          if (isCtx(p, 0)) hash = HASH[oid(children(children(p)[0])[0])] ?? "";
          if (isCtx(p, 1)) { const h = children(children(p)[0])[1]; mgf = h ? HASH[oid(children(h)[0])] ?? "?" : "SHA-1"; }
          if (isCtx(p, 2)) salt = small(children(p)[0]);
        }
        if (!hash) return { algorithm: "RSA-PSS", ok: null, problem: "It uses a hash MossPDF doesn't know." };
        // WebCrypto uses one hash for both steps. A signature made with two is not wrong, just not checkable here.
        if (mgf !== hash) return { algorithm: "RSA-PSS", ok: null, problem: "It uses a mix of hashes MossPDF can't check." };
        const key = await crypto.subtle.importKey("spki", spki, { name: "RSA-PSS", hash }, false, ["verify"]);
        return { algorithm: "RSA-PSS", ok: await crypto.subtle.verify({ name: "RSA-PSS", saltLength: salt }, key, signature as BufferSource, data as BufferSource) };
      }
      const hash = algId === OID.rsa ? digestHash : RSA_WITH[algId];
      if (!hash) return { algorithm: "RSA", ok: null, problem: "It uses a signing method MossPDF doesn't know." };
      const key = await crypto.subtle.importKey("spki", spki, { name: "RSASSA-PKCS1-v1_5", hash }, false, ["verify"]);
      return { algorithm: "RSA", ok: await crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, signature as BufferSource, data as BufferSource) };
    }
    if (keyOid === OID.ec) {
      const curve = CURVE[oid(children(keyAlg)[1])];
      const hash = algId === OID.ec ? digestHash : ECDSA_WITH[algId];
      if (!curve || !hash) return { algorithm: "ECDSA", ok: null, problem: "It uses a curve or hash MossPDF doesn't know." };
      const key = await crypto.subtle.importKey("spki", spki, { name: "ECDSA", namedCurve: curve[0] }, false, ["verify"]);
      return { algorithm: `ECDSA ${curve[0]}`, ok: await crypto.subtle.verify({ name: "ECDSA", hash }, key, rawEcdsa(signature, curve[1]) as BufferSource, data as BufferSource) };
    }
    return { algorithm: keyOid, ok: null, problem: "It uses a kind of key MossPDF can't check yet." };
  } catch {
    return { algorithm: keyOid === OID.ec ? "ECDSA" : "RSA", ok: null, problem: "The signer's key or the signature couldn't be read." };
  }
}

/** The MessageImprint of an RFC 3161 TSTInfo: [hash name, hashed bytes]. */
function imprint(tst: Uint8Array): [string, Uint8Array] {
  const k = children(read(tst));
  const mi = children(expect(k[2], isSeq(k[2]), "message imprint"));
  return [HASH[oid(children(mi[0])[0])] ?? "", octets(mi[1])];
}

/**
 * Checks one signature. `cms` is the /Contents blob (trailing zero padding is fine), `data` the bytes its /ByteRange covers,
 * `subFilter` the /SubFilter name (adbe.pkcs7.detached, ETSI.CAdES.detached, adbe.pkcs7.sha1, ETSI.RFC3161).
 */
export async function checkCms(cms: Uint8Array, data: Uint8Array, subFilter: string): Promise<CmsCheck> {
  const none: CmsCheck = { digestOk: null, signatureOk: null, timestamp: false };
  let sd: Node[];
  try {
    const ci = children(read(cms));
    if (!ci[0] || oid(ci[0]) !== OID.signedData || !isCtx(ci[1], 0)) return { ...none, problem: "The signature isn't in a form MossPDF can read (not CMS signed data)." };
    sd = children(expect(children(ci[1])[0], isSeq(children(ci[1])[0]), "signed data"));
  } catch {
    return { ...none, problem: "The signature data is damaged or in a form MossPDF can't read." };
  }
  try {
    const encap = children(sd[2]);
    const eContent = isCtx(encap[1], 0) ? octets(children(encap[1])[0]) : undefined;
    const certs: Cert[] = [];
    let at = 3;
    if (isCtx(sd[at], 0)) { for (const c of children(sd[at])) if (isSeq(c)) try { certs.push(cert(c)); } catch { /* skip an unreadable extra cert */ } at++; }
    if (isCtx(sd[at], 1)) at++; // CRLs
    const infos = children(expect(sd[at], isSet(sd[at]), "signer infos"));
    if (!infos.length) return { ...none, problem: "The signature has no signer." };
    if (infos.length > 1) return { ...none, problem: "It holds more than one signer, which a PDF signature may not, so it can't be trusted." };
    const si = children(infos[0]);
    let i = 1;
    const sid = si[i++];
    const hash = HASH[oid(children(si[i++])[0])];
    const attrs = isCtx(si[i], 0) ? si[i++] : undefined;
    const sigAlg = expect(si[i++], isSeq(si[i - 1]), "signature algorithm");
    const signature = octets(si[i++]);
    const unsigned = isCtx(si[i], 1) ? si[i] : undefined;
    const timestamp = !!unsigned && children(unsigned).some((a) => oid(children(a)[0]) === OID.tsToken);

    const c = isCtx(sid, 0)
      ? certs.find((x) => x.ski && sameBytes(x.ski, content(sid)))
      : (() => { const [iss, ser] = children(sid); return certs.find((x) => sameBytes(whole(x.issuer), whole(iss)) && sameBytes(x.serial, uint(ser))); })();
    const signerCert = c ?? (certs.length === 1 ? certs[0] : undefined);
    const who: Partial<CmsCheck> = signerCert ? {
      signer: person(signerCert.subject), issuer: person(signerCert.issuer), selfSigned: sameBytes(whole(signerCert.subject), whole(signerCert.issuer)),
      certFrom: signerCert.from, certTo: signerCert.to,
    } : {};
    if (!hash) return { ...none, ...who, timestamp, problem: "It uses a hash MossPDF doesn't know." };

    // What the signature is over: the signed attributes (as a SET), else the content itself.
    let signedContent = data;
    let contentOk = true;
    if (subFilter === "adbe.pkcs7.sha1") {
      if (!eContent) return { ...none, ...who, timestamp, hash, problem: "The signed digest is missing." };
      contentOk = sameBytes(eContent, await sha("SHA-1", data));
      signedContent = eContent;
    } else if (subFilter === "ETSI.RFC3161") {
      if (!eContent) return { ...none, ...who, timestamp, hash, problem: "The timestamp's details are missing." };
      const [h, mi] = imprint(eContent);
      if (!h) return { ...none, ...who, timestamp, hash, problem: "The timestamp uses a hash MossPDF doesn't know." };
      contentOk = sameBytes(mi, await sha(h, data));
      signedContent = eContent;
    } else if (eContent) {
      signedContent = eContent; // an attached signature over something else: the PDF bytes aren't what was signed
      contentOk = false;
    }
    let digestOk: boolean = contentOk;
    let toVerify = signedContent;
    let signingTime: Date | null = null;
    if (attrs) {
      let md: Uint8Array | undefined;
      for (const a of children(attrs)) {
        const [t, vals] = children(a);
        const id = oid(t), v = children(vals)[0];
        if (id === OID.messageDigest && v) md = octets(v);
        if (id === OID.signingTime && v) signingTime = time(v);
      }
      digestOk = contentOk && !!md && sameBytes(md, await sha(hash, signedContent));
      toVerify = new Uint8Array(whole(attrs));
      toVerify[0] = 0x31; // signed over as a SET OF, not as the [0] it is stored as
    }
    if (!signerCert) return { ...who, digestOk, signatureOk: null, timestamp, hash, signingTime, problem: "The signer's certificate isn't in the file, so the signature can't be checked." };
    const v = await verifySig(signerCert, sigAlg, hash, signature, toVerify);
    return { ...who, digestOk, signatureOk: v.ok, timestamp, hash, algorithm: v.algorithm, signingTime, problem: v.problem };
  } catch (e) {
    return { ...none, problem: e instanceof DerError ? "The signature data is damaged or in a form MossPDF can't read." : "The signature couldn't be checked." };
  }
}
