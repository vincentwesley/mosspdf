import fc from "fast-check";
import { expect, test } from "vitest";
import { scanContent, splice, type Op } from "../../src/core/content";

const bytes = (s: string) => Uint8Array.from(s, (c) => c.charCodeAt(0) & 255);
const text = (b: Uint8Array) => String.fromCharCode(...b);
const ops = (s: string) => { const out: Op[] = []; scanContent(bytes(s), (o) => { out.push(o); }); return out; };

test("operators, their operands and where they stand", () => {
  const s = "q 1 0 0 1 72.5 -.5 cm\nBT /F1#20x 12 Tf[(a\\)b)-250<4142 4>]TJ ET % (not text) Tj\nQ";
  const o = ops(s);
  expect(o.map((x) => x.op)).toEqual(["q", "cm", "BT", "Tf", "TJ", "ET", "Q"]);
  expect(o[1].args.map((a) => (a.t === "num" ? a.v : NaN))).toEqual([1, 0, 0, 1, 72.5, -0.5]);
  expect(o[3].args[0]).toMatchObject({ t: "name", v: "F1 x" });
  const arr = o[4].args[0];
  expect(arr.t === "arr" && arr.v.map((a) => (a.t === "str" ? text(a.v) : a.t === "num" ? a.v : ""))).toEqual(["a)b", -250, "AB@"]);
  expect(s.slice(o[4].s, o[4].e)).toBe("[(a\\)b)-250<4142 4>]TJ");
});

test("strings: nested brackets, escapes, octal, a line that goes on", () => {
  const o = ops("(a(b)c\\(\\051\\1012\\n\\\r\nx\r\ny) Tj")[0].args[0];
  expect(o.t === "str" && text(o.v)).toBe("a(b)c()A2\nx\ny");
});

test("an inline picture whose bytes hold EI is one step", () => {
  expect(ops("BI /W 2 /H 2 ID \x00\xff EI\x02 (\x80 Tj\nEI Q (x) Tj").map((o) => o.op)).toEqual(["BI", "Q", "Tj"]);
});

test("dictionaries with ActualText keep the place of each key", () => {
  const s = "/Span<</MCID 3/ActualText(old)>>BDC";
  const d = ops(s)[0].args[1];
  if (d.t !== "dict") throw new Error("no dictionary");
  expect(s.slice(d.v[2].s, d.v[3].e)).toBe("/ActualText(old)");
});

test("swapping ranges leaves every other byte alone", () => {
  expect(text(splice(bytes("aa BB cc DD ee"), [{ s: 3, e: 5, by: "1" }, { s: 9, e: 11, by: "" }]))).toBe("aa 1 cc  ee");
});

test("any bytes at all: it ends, in order, and never reads past the end", () => {
  const bits = fc.array(fc.constantFrom("(", ")", "<", ">", "<<", ">>", "[", "]", "BI", "ID", "EI", "q", "BT", " ", "\n", "\\", "/", "%", "1.5", "-", "Tj", "\x00", "\xff"), { maxLength: 80 });
  fc.assert(fc.property(fc.oneof(fc.uint8Array({ maxLength: 300 }), bits.map((x) => bytes(x.join("")))), (b) => {
    let at = 0;
    scanContent(b, (o) => { expect(o.s).toBeGreaterThanOrEqual(at); expect(o.e).toBeGreaterThan(o.s); expect(o.e).toBeLessThanOrEqual(b.length); at = o.e; });
  }), { numRuns: 1500 });
});

test("nesting and size have a limit", () => {
  expect(() => ops("[".repeat(100) + " Tj")).toThrow("nested");
});
