import { PDFDocument, StandardFonts, degrees } from "@cantoo/pdf-lib";
import * as pdfjs from "pdfjs-dist/legacy/build/pdf.mjs";
import { describe, expect, it } from "vitest";
import { toLines, toParas, type DocxItem } from "../../src/core/docx";
import { pageText } from "../../src/core/pagetext";
import { wordsFromItems } from "../../src/core/pagewords";
import { textTurn, upright } from "../../src/core/turn";
import { detectGrid, parseCell } from "../../src/core/xlsx";

const ROWS = [["Item", "Qty", "Price"], ["Lamp", "2", "49.90"], ["Desk chair", "1", "189.00"], ["Shelf", "4", "25.50"]];
/** A 400 x 300 sheet as the reader sees it, written into the file turned: the way printers and scanners store landscape pages. */
async function sheet(turn: 0 | 90 | 180 | 270, rotate: number) {
  const d = await PDFDocument.create();
  const side = turn % 180 !== 0;
  const page = d.addPage(side ? [300, 400] : [400, 300]);
  const font = await d.embedFont(StandardFonts.Helvetica);
  const put = (s: string, x: number, y: number) => {
    const [px, py] = turn === 90 ? [300 - y, x] : turn === 180 ? [400 - x, 300 - y] : turn === 270 ? [y, 400 - x] : [x, y];
    page.drawText(s, { x: px, y: py, size: 12, font, rotate: degrees(turn) });
  };
  put("Order for the office", 40, 260);
  ROWS.forEach((r, i) => r.forEach((c, j) => put(c, 40 + j * 110, 220 - i * 24)));
  page.setRotation(degrees(rotate));
  const doc = await pdfjs.getDocument({ data: await d.save(), verbosity: 0 }).promise;
  const p = await doc.getPage(1);
  const items = (await p.getTextContent()).items.filter((t) => "str" in t) as unknown as (DocxItem & { transform: number[]; width: number; height: number })[];
  await doc.loadingTask.destroy();
  return items;
}

describe("pages whose text runs sideways in the file (Inbox 610)", () => {
  it.each([[90, 90], [270, 270], [180, 180], [90, 0]] as const)("text at %i degrees, page shown at %i: read like the upright one", async (turn, rotate) => {
    const flat = await sheet(0, 0), t = await sheet(turn, rotate);
    expect(textTurn(t)).toBe(turn);
    expect(detectGrid(t)).toEqual(detectGrid(flat));
    expect(detectGrid(t).slice(-4)).toEqual(ROWS);
    const paras = (its: DocxItem[]) => toParas(toLines(its), false).map((p) => p.runs.map((r) => r.text).join("").replace(/\s+/g, " "));
    expect(paras(t)).toEqual(paras(flat));
    expect(pageText(t)).toBe(pageText(flat));
  });
  it("Compare's boxes lie on the words in the file, not across them", async () => {
    const w = wordsFromItems(await sheet(90, 90)).find((x) => x.text === "Order")!;
    const [x0, y0, x1, y1] = w.rects[0];
    expect([x0, y0]).toEqual([expect.closeTo(300 - 260 - 0.85 * 12, 0), expect.closeTo(40, 0)]);
    expect(y1 - y0).toBeGreaterThan(1.8 * (x1 - x0)); // it runs up the page
  });
  it("a few turned words don't turn the page, and an empty page follows its own turn", async () => {
    const items = [{ str: "arXiv:2401", transform: [0, 9, -9, 0, 20, 100] }, { str: "A longer line of upright text", transform: [9, 0, 0, 9, 60, 100] }];
    expect(textTurn(items)).toBe(0);
    expect(upright(items)).toBe(items);
    expect([textTurn([], 90), textTurn([], -90), textTurn([], 360), textTurn([{ str: " ", transform: [0, 1, -1, 0, 0, 0] }], 0)]).toEqual([90, 270, 0, 0]);
  });
});

it("card, account and parcel numbers stay whole in Excel", () => {
  expect(parseCell("4111111111111111")).toBe("4111111111111111");
  expect(parseCell("12345678901234567890")).toBe("12345678901234567890");
  expect(parseCell("123456789012345")).toMatchObject({ n: 123456789012345 });
  expect(parseCell("0.000000000000012")).toMatchObject({ n: 1.2e-14 });
});
