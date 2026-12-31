import * as pdfjs from "pdfjs-dist/legacy/build/pdf.mjs";
import { describe, expect, it } from "vitest";
import { flowToPdf } from "../../src/ops";
import { asciiEscape } from "../../src/ops/flow";
import type { Block, FlowInput } from "../../src/core/flow";
import { opts } from "../helpers/env"; // loading it creates the engines, which hands the Noto Sans bytes to ufont.ts
import { qpdfCheck } from "../helpers/qpdf";

const PNG = Uint8Array.from(Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAFklEQVR4nGP8z8DAwMDAxMDAwMDAAAANHQEDasKb6QAAAABJRU5ErkJggg==", "base64"));

async function read(bytes: Uint8Array) {
  const task = pdfjs.getDocument({ data: new Uint8Array(bytes), verbosity: 0 });
  const doc = await task.promise;
  try {
    const pages: string[] = [];
    const links: string[] = [];
    for (let i = 1; i <= doc.numPages; i++) {
      const p = await doc.getPage(i);
      pages.push((await p.getTextContent()).items.map((t) => ("str" in t ? t.str : "")).join(" ").replace(/\s+/g, " "));
      for (const a of await p.getAnnotations()) if (a.subtype === "Link") links.push(a.url);
    }
    type O = { title: string; items: O[] };
    const flat = (l: O[]): string[] => l.flatMap((o) => [o.title, ...flat(o.items)]);
    const outline = flat(((await doc.getOutline()) ?? []) as O[]);
    const meta = await doc.getMetadata();
    return { pages, links, outline, title: (meta.info as { Title?: string }).Title, size: (await doc.getPage(1)).view };
  } finally { await task.destroy(); }
}

const input = (blocks: Block[], images: FlowInput["images"] = []): FlowInput => ({ title: "Test book", blocks, images });

describe("flowToPdf", () => {
  it("lays out headings, text, lists, code, quotes, tables, pictures and links, with bookmarks", async () => {
    const blocks: Block[] = [
      { t: "h", level: 1, runs: [{ text: "Chapter one" }] },
      { t: "p", runs: [{ text: "Plain and " }, { text: "bold", b: true }, { text: " and " }, { text: "a link", href: "https://example.com/x" }, { text: " and " }, { text: "bad", href: "javascript:alert(1)" }] },
      { t: "li", depth: 0, mark: "\u2022", runs: [{ text: "first item" }] },
      { t: "li", depth: 1, mark: "1.", runs: [{ text: "nested item" }] },
      { t: "pre", text: "const x = 1;\n" + "y".repeat(400) },
      { t: "quote", runs: [{ text: "A quote" }] },
      { t: "hr" },
      { t: "table", rows: [[[{ text: "Name", b: true }], [{ text: "Age", b: true }]], [[{ text: "Ana" }], [{ text: "31" }]]] },
      { t: "img", id: 0, alt: "dot" },
      { t: "break" },
      { t: "h", level: 2, runs: [{ text: "Chapter two" }] },
      ...Array.from({ length: 120 }, (_, i): Block => ({ t: "p", runs: [{ text: `Paragraph ${i} with enough words to wrap across the line at least once on an A4 page, or so we hope.` }] })),
    ];
    const res = await flowToPdf(input(blocks, [{ format: "png", bytes: PNG, width: 2, height: 2 }]), { size: "a4", name: "book.epub" }, opts());
    expect(res.name).toBe("book.pdf");
    expect(res.warnings).toEqual([]);
    await qpdfCheck(res.bytes);
    const r = await read(res.bytes);
    expect(r.pages.length).toBeGreaterThan(3);
    expect(r.pages[0]).toContain("Chapter one");
    expect(r.pages[0]).toContain("bold");
    expect(r.pages[0]).toContain("first item");
    expect(r.pages[0]).toContain("Ana");
    expect(r.pages[1]).toContain("Chapter two"); // the break started a new page
    expect(r.pages.join(" ")).toContain("Paragraph 119");
    expect(r.links).toEqual(["https://example.com/x"]);
    expect(r.outline).toEqual(["Chapter one", "Chapter two"]);
    expect(r.title).toBe("Test book");
    expect(Math.round(r.size[2])).toBe(595);
  });

  it("uses Noto Sans for text beyond WinAnsi, and marks what no font has", async () => {
    const res = await flowToPdf(input([{ t: "p", runs: [{ text: "Привет, Ελλάδα, Tiếng Việt \u2192 \u{1F600}" }] }]), { size: "letter" }, opts());
    const r = await read(res.bytes);
    expect(r.pages[0]).toContain("Привет");
    expect(r.pages[0]).toContain("Tiếng Việt");
    expect(res.warnings.map((w) => w.code)).toEqual(["missing-characters"]);
    expect(Math.round(r.size[2])).toBe(612);
  });

  it("keeps a link's text inside its PDF string", async () => {
    const evil = "https://a.example/x)>>/S/JavaScript/JS(app.alert(1)";
    const res = await flowToPdf(input([{ t: "p", runs: [{ text: "go", href: evil }, { text: " and " }, { text: "é", href: "https://a.example/é" }] }]), {}, opts());
    await qpdfCheck(res.bytes);
    const r = await read(res.bytes);
    expect(r.links).toEqual(["https://a.example/x)%3E%3E/S/JavaScript/JS(app.alert(1)", "https://a.example/%C3%A9"]); // still one URI link (pdf.js encodes the > signs)
    expect(asciiEscape("a(b)\\c")).toBe("a\\(b\\)\\\\c");
  });

  it("skips a picture it can't read and says so", async () => {
    const res = await flowToPdf(input([{ t: "p", runs: [{ text: "x" }] }, { t: "img", id: 0, alt: "" }], [{ format: "png", bytes: new Uint8Array([1, 2, 3]), width: 1, height: 1 }]), {}, opts());
    expect(res.warnings.map((w) => w.code)).toEqual(["pictures-skipped"]);
  });

  it("refuses empty, malformed and oversized input", async () => {
    await expect(flowToPdf(input([]), {}, opts())).rejects.toMatchObject({ code: "empty" });
    await expect(flowToPdf({ title: "", blocks: [{ t: "p" } as unknown as Block], images: [] }, {}, opts())).rejects.toMatchObject({ code: "unsupported" });
    await expect(flowToPdf(input([{ t: "table", rows: [Array.from({ length: 41 }, () => [])] }]), {}, opts())).rejects.toMatchObject({ code: "too-large" });
    await expect(flowToPdf(input([{ t: "pre", text: "x".repeat(3_000_001) }]), {}, opts())).rejects.toMatchObject({ code: "too-large" });
  });

  it("cuts a word longer than the line and wraps code by characters", async () => {
    const res = await flowToPdf(input([{ t: "p", runs: [{ text: "a".repeat(2000) }] }]), {}, opts());
    const r = await read(res.bytes);
    expect(r.pages.join("").replace(/\s/g, "").length).toBe(2000);
  });

  it("a table row taller than a page goes on over the next ones, and 14 columns all fit (Inbox 610)", async () => {
    const cell = Array.from({ length: 300 }, (_, i) => `row${i}`).join("\u2028");
    const r = await read((await flowToPdf(input([
      { t: "p", runs: [{ text: "before" }] },
      { t: "table", rows: [[[{ text: cell }], [{ text: "beside" }]], [[{ text: "next" }], []]] },
      { t: "table", rows: [Array.from({ length: 14 }, (_, i) => [{ text: `m${i}` }])] },
      { t: "p", runs: [{ text: "after" }] },
    ]), {}, opts())).bytes);
    const all = r.pages.join(" ");
    for (let i = 0; i < 300; i++) expect(all).toContain(`row${i} `);
    for (let i = 0; i < 14; i++) expect(all).toContain(`m${i}`);
    expect(all.indexOf("row299")).toBeLessThan(all.indexOf("next"));
    expect(r.pages[0]).toContain("beside");
  });
  it("ticks, minus signs and fancy spaces stay readable, and hanzi say how to get them", async () => {
    const res = await flowToPdf(input([{ t: "p", runs: [{ text: "\u2611 yes \u2610 no \u22125\u2009°C \u2264 3 \ufb01sh co\u2011op \u200bend\ufe0f" }] }]), {}, opts());
    expect(res.warnings).toEqual([]);
    expect((await read(res.bytes)).pages[0]).toContain("[x] yes [ ] no -5 °C <= 3 fish co-op end");
    expect((await flowToPdf(input([{ t: "p", runs: [{ text: "租约" }] }]), {}, opts())).warnings[0].message).toMatch(/2 characters.*Chinese, Japanese, Korean text/);
  });
  it("a long number pushes its text along", async () => {
    const res = await flowToPdf(input([{ t: "li", depth: 0, mark: "Schedule 12.3.4", runs: [{ text: "Payment" }] }]), {}, opts());
    expect((await read(res.bytes)).pages[0]).toContain("Schedule 12.3.4 Payment"); // a gap between them, so they don't touch
  });
});
