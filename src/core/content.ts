// Reads a page's content stream one operator at a time and says where each one sits, so an edit can swap a few bytes and leave the rest of the
// page exactly as it was. Pure. The stream is untrusted: size, nesting and operators are capped, and odd bytes are skipped, never fatal.

export type Tok =
  | { t: "num"; v: number; s: number; e: number }
  | { t: "name"; v: string; s: number; e: number }
  | { t: "str"; v: Uint8Array; s: number; e: number }
  | { t: "arr"; v: Tok[]; s: number; e: number }
  | { t: "dict"; v: Tok[]; s: number; e: number } // keys and values in turn
  | { t: "word"; v: string; s: number; e: number }; // true, false, null
export interface Op { op: string; args: Tok[]; /** From the first operand to the end of the operator. */ s: number; e: number }

export const MAX_BYTES = 40 * 1024 * 1024;
const MAX_OPS = 2_000_000, MAX_DEPTH = 32, MAX_ARGS = 512;
export class TooMuch extends Error {}

const WS = new Uint8Array(256), DELIM = new Uint8Array(256);
for (const c of [0, 9, 10, 12, 13, 32]) WS[c] = 1;
for (const c of "()<>[]{}/%") DELIM[c.charCodeAt(0)] = 1;
const isReg = (c: number) => c !== undefined && !WS[c] && !DELIM[c];
const hexv = (c: number) => (c >= 48 && c <= 57 ? c - 48 : c >= 65 && c <= 70 ? c - 55 : c >= 97 && c <= 102 ? c - 87 : -1);
const latin = (b: Uint8Array, s: number, e: number) => { let o = ""; for (let i = s; i < e; i++) o += String.fromCharCode(b[i]); return o; };

/** Calls `on` for every operator in `b`. `on` may return false to stop. An inline image is one operator, "BI". */
export function scanContent(b: Uint8Array, on: (op: Op) => boolean | void): void {
  if (b.length > MAX_BYTES) throw new TooMuch("content stream too large");
  const n = b.length;
  let i = 0, count = 0;
  const skip = () => {
    for (;;) {
      while (i < n && WS[b[i]]) i++;
      if (b[i] !== 37) return; // %
      while (i < n && b[i] !== 10 && b[i] !== 13) i++;
    }
  };
  const literal = (): Uint8Array => {
    const out: number[] = [];
    let depth = 1;
    i++;
    while (i < n) {
      const c = b[i++];
      if (c === 40) depth++;
      else if (c === 41 && --depth === 0) break;
      if (c === 13) { out.push(10); if (b[i] === 10) i++; continue; } // a line end in a string is one \n
      if (c !== 92) { out.push(c); continue; }
      if (i >= n) break;
      const d = b[i++];
      if (d >= 48 && d <= 55) {
        let v = d - 48;
        for (let k = 0; k < 2 && b[i] >= 48 && b[i] <= 55; k++) v = v * 8 + b[i++] - 48;
        out.push(v & 255);
      } else if (d === 13) { if (b[i] === 10) i++; } else if (d === 10) { /* line goes on */ } else out.push(({ 110: 10, 114: 13, 116: 9, 98: 8, 102: 12 } as Record<number, number>)[d] ?? d);
    }
    return Uint8Array.from(out);
  };
  const hexstr = (): Uint8Array => {
    const out: number[] = [];
    let hi = -1;
    i++;
    while (i < n && b[i] !== 62) {
      const v = hexv(b[i++]);
      if (v < 0) continue;
      if (hi < 0) hi = v; else { out.push(hi * 16 + v); hi = -1; }
    }
    if (i < n) i++;
    if (hi >= 0) out.push(hi * 16);
    return Uint8Array.from(out);
  };
  /** The next token, or undefined at the end or at a stray closing bracket (which is skipped). */
  const token = (depth: number): Tok | "close" | undefined => {
    skip();
    if (i >= n) return undefined;
    const s = i, c = b[i];
    if (c === 47) {
      i++;
      while (i < n && isReg(b[i])) i++;
      const raw = latin(b, s + 1, i);
      return { t: "name", v: raw.includes("#") ? raw.replace(/#([0-9A-Fa-f]{2})/g, (_, x: string) => String.fromCharCode(parseInt(x, 16))) : raw, s, e: i };
    }
    if (c === 40) return { t: "str", v: literal(), s, e: i };
    if (c === 60 && b[i + 1] !== 60) return { t: "str", v: hexstr(), s, e: i };
    if (c === 91 || c === 60) {
      if (depth >= MAX_DEPTH) throw new TooMuch("nested too deeply");
      const dict = c === 60;
      i += dict ? 2 : 1;
      const v: Tok[] = [];
      for (;;) {
        const k = token(depth + 1);
        if (k === undefined || k === "close") break;
        v.push(k);
      }
      return { t: dict ? "dict" : "arr", v, s, e: i };
    }
    if (c === 93 || c === 41 || c === 123 || c === 125) { i++; return "close"; }
    if (c === 62) { i += b[i + 1] === 62 ? 2 : 1; return "close"; }
    while (i < n && isReg(b[i])) i++;
    if ((c >= 48 && c <= 57) || c === 43 || c === 45 || c === 46) {
      const v = parseFloat(latin(b, s, i).replace(/^-+/, "-"));
      return { t: "num", v: Number.isFinite(v) ? v : 0, s, e: i };
    }
    return { t: "word", v: latin(b, s, i), s, e: i };
  };
  /** After ID: the picture's bytes end at an EI that stands alone and is followed by something that reads like page content. */
  const inlineEnd = () => {
    for (let k = i + 1; k < n; k++) {
      if (b[k] !== 69 || b[k + 1] !== 73 || !WS[b[k - 1]] || (k + 2 < n && !WS[b[k + 2]])) continue;
      let ok = true;
      for (let m = k + 2; m < Math.min(n, k + 14); m++) if (b[m] > 126 || (b[m] < 32 && !WS[b[m]])) { ok = false; break; }
      if (ok) return k + 2;
    }
    return n;
  };
  let args: Tok[] = [];
  while (i < n) {
    const k = token(0);
    if (k === undefined) break;
    if (k === "close") { args = []; continue; }
    if (k.t !== "word" || k.v === "true" || k.v === "false" || k.v === "null") { if (args.length < MAX_ARGS) args.push(k); continue; }
    if (++count > MAX_OPS) throw new TooMuch("too many operators");
    const s = args[0]?.s ?? k.s;
    if (k.v === "BI") {
      for (;;) {
        const d = token(0);
        if (d === undefined) break;
        if (d !== "close" && d.t === "word" && d.v === "ID") { i = inlineEnd(); break; }
      }
      if (on({ op: "BI", args: [], s, e: i }) === false) return;
    } else if (on({ op: k.v, args, s, e: i }) === false) return;
    args = [];
  }
}

/** `b` with some ranges swapped. The ranges must be in order and apart. */
export function splice(b: Uint8Array, cuts: { s: number; e: number; by: string }[]): Uint8Array {
  const enc = cuts.map((c) => Uint8Array.from(c.by, (x) => x.charCodeAt(0) & 255));
  const out = new Uint8Array(b.length + cuts.reduce((a, c, k) => a + enc[k].length - (c.e - c.s), 0));
  let from = 0, to = 0;
  cuts.forEach((c, k) => {
    out.set(b.subarray(from, c.s), to); to += c.s - from;
    out.set(enc[k], to); to += enc[k].length;
    from = c.e;
  });
  out.set(b.subarray(from), to);
  return out;
}
