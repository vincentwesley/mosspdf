import { describe, expect, it } from "vitest";
import { addPageNumbers } from "../../src/ops";
import { corpus, engines, opts } from "../helpers/env";
import { findText, qpdfCheck, readPdf } from "../helpers/qpdf";

const noMarker = (t: string) => t.replace(/PAGE-MARKER \S+/, "").trim();

describe("Bates numbers in addPageNumbers (D45)", () => {
  it("pads {n} and {total}, counts on from startAt, shows the set's last number", async () => {
    const r = await addPageNumbers(corpus("plain-3p"), { format: "ABC{n}-CONF of {total}", allowPlain: true, pad: 6, startAt: 41, lastNumber: 120, position: "bottom-right" }, opts(), engines);
    qpdfCheck(r.bytes);
    expect((await readPdf(r.bytes)).map((p) => noMarker(p.text))).toEqual(["ABC000041-CONF of 000120", "ABC000042-CONF of 000120", "ABC000043-CONF of 000120"]);
    const at = await findText(r.bytes, 0, "ABC000041-CONF of 000120");
    expect(at!.x).toBeGreaterThan(at!.w / 2);
  });
  it("a number longer than the digits just grows", async () => {
    const r = await addPageNumbers(corpus("plain-3p"), { format: "X{n}", allowPlain: true, pad: 2, startAt: 98, pages: [0, 1, 2] }, opts(), engines);
    expect((await readPdf(r.bytes)).map((p) => noMarker(p.text))).toEqual(["X98", "X99", "X100"]);
  });
  it("starts above a million (long productions)", async () => {
    const r = await addPageNumbers(corpus("plain-3p"), { format: "{n}", pad: 8, startAt: 2_500_000, pages: [0] }, opts(), engines);
    expect(noMarker((await readPdf(r.bytes))[0].text)).toBe("02500000");
  });
  it("refuses bad digits and a negative padded start", async () => {
    await expect(addPageNumbers(corpus("plain-3p"), { pad: 13 }, opts(), engines)).rejects.toThrow(/digits/);
    await expect(addPageNumbers(corpus("plain-3p"), { pad: 2.5 }, opts(), engines)).rejects.toThrow(/digits/);
    await expect(addPageNumbers(corpus("plain-3p"), { pad: 4, startAt: -1 }, opts(), engines)).rejects.toThrow(/0 or more/);
  });
  it("without pad, numbers are as before", async () => {
    const r = await addPageNumbers(corpus("plain-3p"), { startAt: 7, format: "{n}/{total}" }, opts(), engines);
    expect((await readPdf(r.bytes)).map((p) => noMarker(p.text))).toEqual(["7/9", "8/9", "9/9"]);
  });
});
