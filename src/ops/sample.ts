// The sample files behind "Try with a sample": a bank letter, the same letter changed, a form, the form without its fields and a damaged letter.
// Drawn here with pdf-lib, so nothing is downloaded. Every name, number and address is made up, and each page says so.
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from "@cantoo/pdf-lib";

export type SampleKind = "letter" | "changed" | "form" | "blank" | "damaged";

const INK = rgb(0.1, 0.13, 0.12), MUTED = rgb(0.38, 0.42, 0.4), MOSS = rgb(0.09, 0.36, 0.24), LINE = rgb(0.76, 0.8, 0.77), PALE = rgb(0.93, 0.96, 0.94), WHITE = rgb(1, 1, 1), CLAY = rgb(0.85, 0.5, 0.35);
const W = 595.28, H = 841.89, M = 56;

interface Pen { page: PDFPage; font: PDFFont; bold: PDFFont }
const text = (p: Pen, s: string, x: number, y: number, size = 11, o: { bold?: boolean; color?: typeof INK; right?: boolean } = {}) => {
  const font = o.bold ? p.bold : p.font;
  p.page.drawText(s, { x: o.right ? x - font.widthOfTextAtSize(s, size) : x, y, size, font, color: o.color ?? INK });
};
/** Wraps `s` to the page and returns the height of the next paragraph. */
const para = (p: Pen, s: string, y: number, size = 11): number => {
  let line = "";
  for (const w of s.split(" ")) {
    if (p.font.widthOfTextAtSize(`${line} ${w}`, size) > W - 2 * M) { text(p, line, M, y, size); y -= size * 1.5; line = w; } else line = line ? `${line} ${w}` : w;
  }
  text(p, line, M, y, size);
  return y - size * 2.5;
};
const rule = (p: Pen, x: number, y: number, w: number, color = LINE) => p.page.drawLine({ start: { x, y }, end: { x: x + w, y }, thickness: 0.75, color });

function sheet(doc: PDFDocument, font: PDFFont, bold: PDFFont, brand: string): Pen {
  const p = { page: doc.addPage([W, H]), font, bold };
  p.page.drawRectangle({ x: M, y: H - 66, width: 22, height: 22, color: MOSS }); // the page's edge stays white: Scan to PDF looks for it against the desk
  p.page.drawRectangle({ x: M + 14, y: H - 74, width: 16, height: 16, color: CLAY });
  text(p, brand, M + 42, H - 64, 20, { bold: true, color: MOSS });
  p.page.drawRectangle({ x: M, y: H - 88, width: W - 2 * M, height: 2, color: MOSS });
  text(p, "A sample from MossPDF. Everything on this page is made up.", M, 34, 8.5, { color: MUTED });
  text(p, `Page ${doc.getPageCount()}`, W - M, 34, 8.5, { color: MUTED, right: true });
  return p;
}

const ROWS: [string, string, number][] = [
  ["2 Nov", "Salary, Pretend Studio", 2400], ["4 Nov", "Rent", -950], ["7 Nov", "Groceries", -86.4], ["11 Nov", "Train card", -30],
  ["15 Nov", "Plant shop", -42.5], ["19 Nov", "Refund, umbrella", 18], ["23 Nov", "Water and power", -74.25], ["28 Nov", "Dinner with Alex", -51.8],
];
const START = 1310.55;
const money = (n: number) => n.toFixed(2).replace(/\B(?=(\d{3})+\.)/g, ",");

function letter(doc: PDFDocument, font: PDFFont, bold: PDFFont, changed: boolean): void {
  const bank = () => sheet(doc, font, bold, "The Made-Up Bank");
  const p = bank();
  text(p, "1 December 2026", W - M, H - 118, 11, { right: true });
  ["Sam Example", "12 Made Up Street, #01-01", "Singapore 000000"].forEach((s, i) => text(p, s, M, H - 118 - i * 16));
  text(p, "Your savings account 000-00000-0", M, H - 200, 15, { bold: true });
  let y = para(p, "Dear Sam,", H - 232);
  y = para(p, "Thank you for saving with us. Your statement for November is on the next page, and page 3 shows how your savings grew this year.", y);
  y = para(p, `From ${changed ? "1 February" : "1 January"} 2027 the monthly fee for this account is $${changed ? "5.00" : "2.00"}. You pay no fee in a month where your balance stays above $1,000.`, y);
  if (changed) y = para(p, "You can also move to our Pocket account, which has no fee at all.", y);
  y = para(p, "Please check that these details are still right:", y);
  for (const [k, v] of [["Email", "sam@example.com"], ["Phone", "+65 6000 0000"], ["ID number", "S1234567D"]]) { text(p, k, M, y, 11, { color: MUTED }); text(p, v, M + 90, y); y -= 18; }
  y = para(p, "If something has changed, write to hello@example.com or visit any branch.", y - 12);
  text(p, "Yours sincerely,", M, y);
  text(p, "Robin Placeholder", M, y - 48, 11, { bold: true });
  text(p, "Customer care", M, y - 64, 11, { color: MUTED });

  const s = bank(), cols = [M, M + 62, 368, 452, W - M];
  text(s, "Statement, November 2026", M, H - 122, 15, { bold: true });
  y = H - 160;
  s.page.drawRectangle({ x: M - 6, y: y - 7, width: W - 2 * M + 12, height: 22, color: PALE });
  ["Date", "Details", "Out", "In", "Balance"].forEach((c, i) => text(s, c, cols[i], y, 10, { bold: true, right: i > 1 }));
  let bal = START;
  for (const [d, what, n] of ROWS) {
    y -= 24; bal += n;
    text(s, d, cols[0], y, 10);
    text(s, what, cols[1], y, 10);
    text(s, money(Math.abs(n)), cols[n < 0 ? 2 : 3], y, 10, { right: true });
    text(s, money(bal), cols[4], y, 10, { right: true });
    rule(s, M, y - 8, W - 2 * M);
  }
  text(s, "Balance on 30 November", M, y - 40, 11, { bold: true });
  text(s, `$${money(bal)}`, W - M, y - 40, 11, { bold: true, right: true });

  const g = bank(), bars = [180, 310, 390, 340, 560, 700, 690, 840, 980, START, bal], w = (W - 2 * M) / bars.length, base = H - 440;
  text(g, "Your savings in 2026", M, H - 122, 15, { bold: true });
  bars.forEach((v, i) => {
    g.page.drawRectangle({ x: M + i * w + 5, y: base, width: w - 10, height: v / 10, color: i === bars.length - 1 ? CLAY : MOSS });
    text(g, "JFMAMJJASON"[i], M + i * w + w / 2 - 3, base - 16, 10, { color: MUTED });
  });
  rule(g, M, base, W - 2 * M);
  para(g, "November was your best month so far. Nothing here is advice, and none of it is real.", base - 52);
}

type Row = [name: string, label: string, kind: "text" | "check" | "list", width: number];
const FIELDS: Row[] = [
  ["Full name", "Full name", "text", 330], ["Email", "Email", "text", 330], ["Date of birth", "Date of birth", "text", 150],
  ["Home branch", "Home branch", "list", 200], ["Newsletter", "Send me the monthly newsletter", "check", 16],
];

function form(doc: PDFDocument, font: PDFFont, bold: PDFFont, live: boolean): void {
  const p = sheet(doc, font, bold, "Pretend Public Library");
  text(p, "Library card application", M, H - 122, 17, { bold: true });
  para(p, "Fill in every line and sign at the bottom. Your card is ready the same day.", H - 148);
  let y = H - 220;
  for (const [name, label, kind, w] of FIELDS) {
    const check = kind === "check", box = { x: M, y, width: w, height: check ? 16 : 22, borderWidth: 1, borderColor: MUTED, backgroundColor: WHITE };
    text(p, label, check ? M + 26 : M, y + (check ? 4 : 30), 10.5, { color: MUTED });
    if (!live) { if (check) p.page.drawRectangle({ x: M, y, width: 16, height: 16, borderWidth: 1, borderColor: MUTED }); else rule(p, M, y, w, MUTED); }
    else if (check) doc.getForm().createCheckBox(name).addToPage(p.page, box);
    else {
      const f = kind === "list" ? doc.getForm().createDropdown(name) : doc.getForm().createTextField(name);
      if ("addOptions" in f) f.addOptions(["Hilltop", "Riverside", "Old Town"]);
      f.addToPage(p.page, box);
      f.setFontSize(11);
    }
    y -= 64;
  }
  for (const [s, x, w] of [["Signature", M, 260], ["Date", M + 300, 140]] as const) {
    rule(p, x, y - 40, w, INK);
    text(p, s, x, y - 56, 10.5, { color: MUTED });
  }
}

export async function samplePdf(kind: SampleKind): Promise<Uint8Array> {
  const doc = await PDFDocument.create({ updateMetadata: false });
  const font = await doc.embedFont(StandardFonts.Helvetica), bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const isForm = kind === "form" || kind === "blank";
  if (isForm) form(doc, font, bold, kind === "form"); else letter(doc, font, bold, kind === "changed");
  doc.setTitle(isForm ? "Library card application (sample)" : "Bank letter (sample)");
  doc.setAuthor(isForm ? "Pretend Public Library" : "Robin Placeholder"); // for Metadata and Clean copy to find
  const bytes = await doc.save({ useObjectStreams: false });
  // Damaged: the file no longer says where its index is, so a reader has to look for the pages itself.
  if (kind === "damaged") for (let i = new TextDecoder("latin1").decode(bytes).lastIndexOf("startxref") + 10; bytes[i] >= 48 && bytes[i] <= 57; i++) bytes[i] = 57;
  return bytes;
}
