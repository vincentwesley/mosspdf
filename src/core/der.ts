// A small, strict reader for DER (and the indefinite lengths some signing apps still write in CMS), for Check signatures (D46).
// Untrusted input: every length is checked against the buffer, nesting is capped, nothing is ever evaluated.

export interface Node {
  /** Class: 0 universal, 1 application, 2 context, 3 private. */
  cls: number;
  /** Tag number (low 5 bits form only; high-tag-number form is read too). */
  tag: number;
  constructed: boolean;
  /** Whole element (header + content) and its content, as offsets into `buf`. */
  start: number;
  cstart: number;
  end: number;
  buf: Uint8Array;
  /** BER indefinite length: content ends 2 bytes before `end` (the 00 00 marker). */
  indef?: boolean;
}

export class DerError extends Error {}
const MAX_DEPTH = 40;

/** Reads one element at `pos`, not past `limit`. */
export function read(buf: Uint8Array, pos = 0, limit = buf.length, depth = 0): Node {
  if (depth > MAX_DEPTH) throw new DerError("nested too deeply");
  if (pos + 2 > limit) throw new DerError("truncated header");
  const start = pos;
  const b0 = buf[pos++];
  const cls = b0 >> 6, constructed = (b0 & 0x20) !== 0;
  let tag = b0 & 0x1f;
  if (tag === 0x1f) {
    tag = 0;
    for (let i = 0; ; i++) {
      if (pos >= limit || i > 4) throw new DerError("bad tag");
      const b = buf[pos++];
      tag = tag * 128 + (b & 0x7f);
      if (!(b & 0x80)) break;
    }
  }
  if (pos >= limit) throw new DerError("truncated length");
  let len = buf[pos++];
  if (len === 0x80) {
    // Indefinite length (BER): only for constructed elements; content runs to an end-of-contents 00 00.
    if (!constructed) throw new DerError("indefinite primitive");
    const cstart = pos;
    let p = pos;
    for (;;) {
      if (p + 2 > limit) throw new DerError("no end of contents");
      if (buf[p] === 0 && buf[p + 1] === 0) return { cls, tag, constructed, start, cstart, end: p + 2, buf, indef: true };
      p = read(buf, p, limit, depth + 1).end;
    }
  }
  if (len & 0x80) {
    const n = len & 0x7f;
    if (n > 4 || pos + n > limit) throw new DerError("bad length");
    len = 0;
    for (let i = 0; i < n; i++) len = len * 256 + buf[pos++];
  }
  if (pos + len > limit) throw new DerError("element runs past its parent");
  return { cls, tag, constructed, start, cstart: pos, end: pos + len, buf };
}

/** Content end, leaving out a BER end-of-contents marker. */
const cend = (n: Node) => (n.indef ? n.end - 2 : n.end);

export function children(n: Node, depth = 0): Node[] {
  if (!n.constructed) throw new DerError("not constructed");
  const out: Node[] = [];
  for (let p = n.cstart, e = cend(n); p < e; ) {
    const c = read(n.buf, p, e, depth + 1);
    out.push(c);
    p = c.end;
  }
  return out;
}

export const content = (n: Node) => n.buf.subarray(n.cstart, cend(n));
export const whole = (n: Node) => n.buf.subarray(n.start, n.end);
export const is = (n: Node | undefined, cls: number, tag: number) => !!n && n.cls === cls && n.tag === tag;
/** Universal SEQUENCE / SET, context [k]. */
export const isSeq = (n?: Node) => is(n, 0, 16) && n!.constructed;
export const isSet = (n?: Node) => is(n, 0, 17) && n!.constructed;
export const isCtx = (n: Node | undefined, k: number) => is(n, 2, k);

export function expect(n: Node | undefined, ok: boolean, what: string): Node {
  if (!n || !ok) throw new DerError(`expected ${what}`);
  return n;
}

export function oid(n: Node): string {
  if (!is(n, 0, 6)) throw new DerError("expected an OID");
  const b = content(n);
  if (!b.length) throw new DerError("empty OID");
  const parts: number[] = [];
  let v = 0;
  for (let i = 0; i < b.length; i++) {
    v = v * 128 + (b[i] & 0x7f);
    if (!(b[i] & 0x80)) { parts.push(v); v = 0; }
  }
  const first = parts.shift() ?? 0;
  return [first < 80 ? Math.floor(first / 40) : 2, first < 80 ? first % 40 : first - 80, ...parts].join(".");
}

/** OCTET STRING content (a constructed BER octet string is joined). */
export function octets(n: Node, depth = 0): Uint8Array {
  if (!is(n, 0, 4)) throw new DerError("expected an OCTET STRING");
  if (!n.constructed) return content(n);
  if (depth > MAX_DEPTH) throw new DerError("nested too deeply");
  const parts = children(n).map((c) => octets(c, depth + 1));
  const out = new Uint8Array(parts.reduce((s, p) => s + p.length, 0));
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}

/** INTEGER as unsigned big-endian bytes (leading zero dropped). */
export function uint(n: Node): Uint8Array {
  if (!is(n, 0, 2)) throw new DerError("expected an INTEGER");
  const b = content(n);
  return b.length > 1 && b[0] === 0 ? b.subarray(1) : b;
}
export function small(n: Node): number {
  const b = uint(n);
  if (b.length > 4) throw new DerError("number too big");
  return b.reduce((v, x) => v * 256 + x, 0);
}

/** Text of a string element (UTF8, Printable, IA5, BMP, Teletex as Latin-1, Universal). */
export function text(n: Node): string {
  const b = content(n).subarray(0, 4000); // names and dates; a longer one is cut, never spread onto the stack whole
  switch (n.tag) {
    case 30: { let s = ""; for (let i = 0; i + 1 < b.length; i += 2) s += String.fromCharCode((b[i] << 8) | b[i + 1]); return s; }
    case 28: { let s = ""; for (let i = 0; i + 3 < b.length; i += 4) s += String.fromCodePoint(((b[i] << 24) | (b[i + 1] << 16) | (b[i + 2] << 8) | b[i + 3]) >>> 0 & 0x10ffff); return s; }
    case 12: return new TextDecoder("utf-8", { fatal: false }).decode(b);
    default: return String.fromCharCode(...b);
  }
}

/** UTCTime / GeneralizedTime as a Date (null when unreadable). */
export function time(n: Node): Date | null {
  const s = text(n);
  const m = n.tag === 23 ? /^(\d\d)(\d\d)(\d\d)(\d\d)(\d\d)(\d\d)?Z$/.exec(s) : n.tag === 24 ? /^(\d{4})(\d\d)(\d\d)(\d\d)(\d\d)(\d\d)?(?:\.\d+)?Z$/.exec(s) : null;
  if (!m) return null;
  const y = n.tag === 23 ? (Number(m[1]) < 50 ? 2000 : 1900) + Number(m[1]) : Number(m[1]);
  const d = new Date(Date.UTC(y, Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]), Number(m[6] ?? 0)));
  return Number.isNaN(d.getTime()) ? null : d;
}

export const sameBytes = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((x, i) => x === b[i]);
