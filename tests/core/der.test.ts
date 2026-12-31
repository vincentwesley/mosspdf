import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { children, content, octets, oid, read, text, time } from "../../src/core/der";

const hex = (s: string) => new Uint8Array(s.match(/../g)!.map((x) => parseInt(x, 16)));

describe("DER reader (D46)", () => {
  it("reads OIDs, strings, times and long lengths", () => {
    expect(oid(read(hex("06092a864886f70d010702")))).toBe("1.2.840.113549.1.7.2");
    expect(text(read(hex("0c03416461")))).toBe("Ada");
    expect(time(read(hex("170d3236303230333034303530365a")))?.toISOString()).toBe("2026-02-03T04:05:06.000Z");
    const long = new Uint8Array([0x04, 0x81, 0x80, ...new Uint8Array(128).fill(7)]); // length byte 0x80 after 0x81 is not indefinite
    expect(content(read(long)).length).toBe(128);
    const seq = new Uint8Array([0x30, 0x81, 0x83, 0x04, 0x81, 0x80, ...new Uint8Array(128)]);
    expect(children(read(seq))).toHaveLength(1);
  });
  it("reads BER indefinite lengths and constructed octet strings", () => {
    const n = read(hex("2480040261620401630000"));
    expect(new TextDecoder().decode(octets(n))).toBe("abc");
  });
  it("never reads past the buffer, whatever the bytes", () => {
    fc.assert(fc.property(fc.uint8Array({ maxLength: 64 }), (b) => {
      try {
        const n = read(b);
        expect(n.end).toBeLessThanOrEqual(b.length);
        if (n.constructed) for (const c of children(n)) expect(c.end).toBeLessThanOrEqual(n.end);
      } catch (e) { expect((e as Error).name).toBe("Error"); }
    }), { numRuns: 3000 });
  });
});
