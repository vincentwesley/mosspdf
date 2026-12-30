// Printed forms with no fields of their own, as people meet them: Word underscores, dot leaders, tables, letter boxes and tick boxes.
import { PDFDocument, StandardFonts, rgb } from "@cantoo/pdf-lib";

const K = rgb(0, 0, 0);
export async function printedForm(): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.TimesRoman);
  const p = doc.addPage([595, 842]);
  const t = (s: string, x: number, y: number, size = 11) => p.drawText(s, { x, y, size, font });
  const line = (x0: number, y0: number, x1: number, y1: number, thickness = 0.75, color = K) => p.drawLine({ start: { x: x0, y: y0 }, end: { x: x1, y: y1 }, thickness, color });
  t("Membership form", 60, 780, 18);
  t("Please write clearly. This paragraph runs across the page like any other text, so nothing in it is a place to fill in.", 60, 755, 10);
  t("Name: ______________________________", 60, 720);
  t("Phone ........................................", 60, 690);
  t("Email", 330, 690); line(365, 688, 535, 688, 0.5, rgb(0.7, 0.7, 0.7)); // a pale rule
  // a table with labels at the left and at the top of the cells
  for (const y of [660, 632, 590]) line(60, y, 535, y);
  for (const x of [60, 300, 535]) line(x, 660, x, 590);
  t("Company:", 66, 642); t("Position:", 306, 642); t("Street", 64, 620, 8); t("City", 304, 620, 8);
  // one box for each digit
  t("Member number", 60, 563);
  for (let i = 0; i < 8; i++) p.drawRectangle({ x: 160 + i * 18, y: 555, width: 18, height: 20, borderWidth: 0.75, borderColor: K });
  // tick boxes, drawn and as squares in a row
  t("Plan", 60, 525);
  ["Monthly", "Yearly", "Student"].forEach((s, i) => { p.drawRectangle({ x: 110 + i * 100, y: 523, width: 10, height: 10, borderWidth: 0.8, borderColor: K }); t(s, 126 + i * 100, 524); });
  // a big box for remarks
  t("Remarks", 60, 495);
  p.drawRectangle({ x: 60, y: 390, width: 475, height: 98, borderWidth: 1, borderColor: K });
  line(60, 340, 260, 340); t("Signature of applicant", 60, 326, 9);
  line(330, 340, 480, 340); t("Date", 330, 326, 9);
  return doc.save();
}
/** What a reader should find on it, by name. */
export const PRINTED = ["Name", "Phone", "Email", "Company", "Position", "Street", "City", "Member number", "Monthly", "Yearly", "Student", "Remarks", "Signature of applicant", "Date"];
