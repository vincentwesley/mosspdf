// Plain words for Check signatures (D46): one headline and the lines under it per signature, and the text report. Main thread, no pdf-lib.
import type { Person } from "./sigcheck";
import type { SigCheckResult, SigReport } from "../ops/signatures";

export const TRUST_NOTE = "MossPDF checks that each signature matches the file and the signer's key. It can't tell whether a certificate is trusted: that needs a list of trusted authorities and an online check, which apps like Acrobat do. Treat the signer's name as what their certificate says.";

const who = (p?: Person) => (p ? `${p.name}${p.org && p.org !== p.name ? ` (${p.org})` : ""}${p.email && p.email !== p.name ? `, ${p.email}` : ""}` : "");
const when = (d?: Date | null) => (d ? d.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }) : "");
const ALLOWS = { 1: "no changes", 2: "filling in forms and signing", 3: "filling in forms, signing and comments" } as const;

export function headline(s: SigReport): string {
  const what = s.kind === "timestamp" ? "Timestamp" : s.certifies ? "Certification" : "Signature";
  switch (s.state) {
    case "intact": return `${what} valid: unchanged since signed`;
    case "changed": return `${what} valid for an earlier version: the file changed after it`;
    case "broken": return `${what} not valid`;
    default: return `${what} couldn't be checked`;
  }
}

/** The lines under the headline: what it means (`lead`), then the facts (`meta`). */
export function details(s: SigReport): { lead: string[]; meta: string[] } {
  const lead: string[] = [], out: string[] = [];
  if (s.state === "intact") lead.push(s.kind === "timestamp" ? "The file is exactly as it was when this timestamp was added." : "The file is exactly as it was when this was signed, and the signature matches the signer's key.");
  if (s.state === "changed") {
    lead.push(`The part that was signed is unchanged, but more was added to the file afterwards${s.laterSigned ? " (another signature came later)" : ""}. Save the signed version to see the file as it was signed.`);
    if (s.certifies === 1) lead.push("This certification allowed no changes at all, so the later additions go against it.");
  }
  if (s.problem && (s.state === "broken" || s.state === "unknown")) lead.push(s.problem);
  if (s.signer) out.push(`Signed by ${who(s.signer)}${s.issuer && !s.selfSigned ? `, certificate from ${who(s.issuer)}` : ""}.`);
  if (s.selfSigned) out.push("The certificate is self-signed: anyone can make one with any name, so the name alone proves nothing.");
  const t = s.signingTime ?? s.claimedTime;
  if (t) out.push(`Signed on ${when(t)}${s.signingTime ? "" : " (the time the signing app wrote, not part of the signature)"}.`);
  if (s.certOutOfDate) out.push("The certificate wasn't valid at that time.");
  if (s.certifies) out.push(`It certifies the document and allows ${ALLOWS[s.certifies]} afterwards.`);
  if (s.reason) out.push(`Reason: ${s.reason}`);
  if (s.location) out.push(`Location: ${s.location}`);
  if (s.contact) out.push(`Contact: ${s.contact}`);
  if (s.hash || s.algorithm) out.push(`Method: ${[s.hash, s.algorithm].filter(Boolean).join(", ")}.`);
  if (s.hash === "SHA-1") out.push("SHA-1 is an old, weak hash: a match means less than it used to.");
  if (s.timestamp) out.push("A timestamp from a timestamp service is attached (MossPDF doesn't check it yet).");
  return { lead, meta: out };
}

export function summaryLine(r: SigCheckResult): string {
  const n = r.signatures.length;
  if (!n) return r.emptyFields ? `No signatures yet: ${r.emptyFields === 1 ? "1 signature field is" : `${r.emptyFields} signature fields are`} empty.` : "This PDF has no digital signatures.";
  const more = r.unchecked ? ` ${r.unchecked} more were not checked: a file with this many signatures is unusual.` : "";
  const bad = r.signatures.filter((s) => s.state === "broken").length;
  const changed = r.signatures.filter((s) => s.state === "changed").length;
  const unknown = r.signatures.filter((s) => s.state === "unknown").length;
  const head = n === 1 ? "1 signature" : `${n} signatures`;
  if (bad) return `${head}: ${bad} not valid.${more}`;
  if (unknown) return `${head}: ${unknown} couldn't be checked.${more}`;
  if (more) return `${head}, valid for the parts they signed.${more}`;
  const last = r.signatures[n - 1];
  if (last.state === "intact") return n === 1 ? "1 signature, valid. The file hasn't changed since it was signed." : `${head}, all valid. The file hasn't changed since the last one.`;
  return `${head}, valid for the parts they signed. The file changed after ${changed === n ? (n === 1 ? "it" : "the last one") : "the last one"}.`;
}

export function sigReportText(file: string, r: SigCheckResult): string {
  const lines = [`Signature check: ${file}`, `Checked on ${when(new Date())} by MossPDF, on this device.`, "", summaryLine(r), ""];
  r.signatures.forEach((s, i) => {
    lines.push(`${i + 1}. ${s.field}: ${headline(s)}`);
    const d = details(s);
    for (const x of [...d.lead, ...d.meta]) lines.push(`   ${x}`);
    lines.push("");
  });
  if (r.emptyFields && r.signatures.length) lines.push(`${r.emptyFields === 1 ? "1 signature field is" : `${r.emptyFields} signature fields are`} still empty.`, "");
  lines.push(TRUST_NOTE, "");
  return lines.join("\r\n");
}
