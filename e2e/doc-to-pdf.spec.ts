// Document to PDF: Markdown, an HTML page (with a data: picture, a link, a table and a script that must not run) and an EPUB
// built in the test -> PDFs with real text, links and bookmarks. The fixture fails the test on any request after the seal.
import { zipSync, strToU8 } from "fflate";
import * as pdfjs from "pdfjs-dist/legacy/build/pdf.mjs";
import { test, expect, checkA11y, downloadAndCheck, loadApp } from "./fixtures";

const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAFklEQVR4nGP8z8DAwMDAxMDAwMDAAAANHQEDasKb6QAAAABJRU5ErkJggg==";

async function read(bytes: Buffer) {
  const task = pdfjs.getDocument({ data: new Uint8Array(bytes), verbosity: 0 });
  const doc = await task.promise;
  try {
    let text = "";
    const links: string[] = [];
    for (let i = 1; i <= doc.numPages; i++) {
      const p = await doc.getPage(i);
      text += (await p.getTextContent()).items.map((t) => ("str" in t ? t.str : "")).join(" ") + "\n";
      for (const a of await p.getAnnotations()) if (a.subtype === "Link") links.push(a.url);
    }
    type O = { title: string; items: O[] };
    const flat = (l: O[]): string[] => l.flatMap((o) => [o.title, ...flat(o.items)]);
    return { pages: doc.numPages, text: text.replace(/[ \t]+/g, " "), links, outline: flat(((await doc.getOutline()) ?? []) as O[]), images: (await (await doc.getPage(1)).getOperatorList()).fnArray.filter((f) => f === pdfjs.OPS.paintImageXObject).length };
  } finally { await task.destroy(); }
}

test("D-E2E-1 Markdown, HTML and EPUB become PDFs with text, links, tables, pictures and bookmarks", async ({ page }) => {
  await loadApp(page, "/#/doc-to-pdf");
  await expect(page.getByTestId("primary-action")).toBeDisabled();
  await expect(page.getByTestId("primary-why")).toHaveText("Choose a file, or paste some text.");

  // HTML page: the script must not run, the picture comes from a data: URL, the outside picture is left out
  await page.evaluate(() => { (window as unknown as { pwned?: boolean }).pwned = false; });
  const html = `<!doctype html><html><head><title>Field notes</title><script>window.pwned = true</script></head><body>
    <h1>Field notes</h1><p>Hello <b>bold</b> and <a href="https://example.com/notes">a link</a> and <a href="javascript:alert(1)">no</a>.</p>
    <img src="data:image/png;base64,${PNG}" alt="dot"><img src="https://evil.example/x.png" alt="far away">
    <ul><li>one<ul><li>inner</li></ul></li><li><p>two</p></li></ul>
    <table><tr><th>Name</th><th>Age</th></tr><tr><td><p>Ana</p></td><td>31</td></tr></table>
    <h2>Second part</h2><pre>code  stays</pre><img src=x onerror="window.pwned=true"></body></html>`;
  await page.getByTestId("dtp-input").setInputFiles({ name: "notes.html", mimeType: "text/html", buffer: Buffer.from(html) });
  await expect(page.getByTestId("dtp-summary")).toContainText("Field notes:");
  await expect(page.getByTestId("dtp-summary")).toContainText("1 picture.");
  await expect(page.getByTestId("dtp-summary")).toContainText("2 pictures can't be included");
  await expect(page.getByTestId("primary-action")).toBeEnabled();
  await checkA11y(page, "doc-to-pdf");
  await page.getByTestId("primary-action").click();
  let dl = await downloadAndCheck(page, () => page.getByTestId("result-download").click());
  expect(dl.name).toBe("notes.pdf");
  let r = await read(dl.bytes);
  expect(r.text).toContain("Field notes");
  expect(r.text).toContain("bold");
  expect(r.text).toContain("inner");
  expect(r.text).toContain("Ana");
  expect(r.text).toContain("code stays");
  expect(r.links).toEqual(["https://example.com/notes"]);
  expect(r.outline).toEqual(["Field notes", "Second part"]);
  expect(r.images).toBe(1);
  expect(await page.evaluate(() => (window as unknown as { pwned?: boolean }).pwned)).toBe(false);

  // EPUB: chapters in spine order, each on a new page, the picture from inside the book
  const opf = `<?xml version="1.0"?><package xmlns="http://www.idpf.org/2007/opf" version="3.0"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>The Small Book</dc:title></metadata>
    <manifest><item id="c1" href="text/one.xhtml" media-type="application/xhtml+xml"/><item id="c2" href="text/two.xhtml" media-type="application/xhtml+xml"/><item id="p" href="img/dot.png" media-type="image/png"/></manifest>
    <spine><itemref idref="c1"/><itemref idref="c2"/></spine></package>`;
  const ch = (t: string, body: string) => `<?xml version="1.0" encoding="utf-8"?><html xmlns="http://www.w3.org/1999/xhtml"><head><title>${t}</title></head><body><h1>${t}</h1>${body}</body></html>`;
  const epub = zipSync({
    mimetype: strToU8("application/epub+zip"),
    "META-INF/container.xml": strToU8('<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/book.opf" media-type="application/oebps-package+xml"/></rootfiles></container>'),
    "OEBPS/book.opf": strToU8(opf),
    "OEBPS/text/one.xhtml": strToU8(ch("Chapter One", '<p>It was a <em>quiet</em> morning.</p><p><img src="../img/dot.png" alt="a dot"/></p>')),
    "OEBPS/text/two.xhtml": strToU8(ch("Chapter Two", "<p>The end.</p>")),
    "OEBPS/img/dot.png": Buffer.from(PNG, "base64"),
  });
  // the chooser stays open after a result: the next file replaces the first
  await page.getByTestId("dtp-input").setInputFiles({ name: "small.epub", mimeType: "application/epub+zip", buffer: Buffer.from(epub) });
  await expect(page.getByTestId("dtp-summary")).toHaveText("The Small Book: 2 chapters, 11 words, 1 picture.");
  await page.getByTestId("dtp-size-letter").check();
  await page.getByTestId("primary-action").click();
  dl = await downloadAndCheck(page, () => page.getByTestId("result-download").click());
  expect(dl.name).toBe("small.pdf");
  r = await read(dl.bytes);
  expect(r.pages).toBe(2);
  expect(r.outline).toEqual(["Chapter One", "Chapter Two"]);
  expect(r.text.indexOf("quiet")).toBeLessThan(r.text.indexOf("The end."));
  expect(r.images).toBe(1);

  // pasted Markdown
  await page.getByText("Or paste Markdown or text").click();
  await page.getByTestId("dtp-paste").fill("# Shopping\n\n- [x] milk\n- [ ] bread\n\nSee <https://example.org>.");
  await expect(page.getByTestId("dtp-summary")).toContainText("Shopping:");
  await page.getByTestId("primary-action").click();
  dl = await downloadAndCheck(page, () => page.getByTestId("result-download").click());
  r = await read(dl.bytes);
  expect(r.text).toContain("milk");
  expect(r.links).toEqual(["https://example.org/"]);

  // not a document
  await page.getByTestId("dtp-input").setInputFiles({ name: "broken.epub", mimeType: "application/epub+zip", buffer: Buffer.from("PK\u0003\u0004 not really") });
  await expect(page.getByTestId("dtp-error")).toHaveText("This EPUB couldn't be opened. It may be damaged, or not an EPUB.");
  await expect(page.getByTestId("primary-action")).toBeDisabled();
});

test("D-E2E-2 a Word file keeps its headings, lists, links, tables, pictures and page breaks", async ({ page }) => {
  const w = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
  const p = (text: string, ppr = "", rpr = "") => `<w:p>${ppr ? `<w:pPr>${ppr}</w:pPr>` : ""}<w:r>${rpr ? `<w:rPr>${rpr}</w:rPr>` : ""}<w:t xml:space="preserve">${text}</w:t></w:r></w:p>`;
  const li = (text: string, numId: number, ilvl = 0) => p(text, `<w:numPr><w:ilvl w:val="${ilvl}"/><w:numId w:val="${numId}"/></w:numPr>`);
  const body = [
    p("Quarterly plan", '<w:pStyle w:val="Title"/>'),
    p("Goals", '<w:pStyle w:val="Heading1"/>'),
    `<w:p><w:r><w:t xml:space="preserve">Ship the </w:t></w:r><w:r><w:rPr><w:b/></w:rPr><w:t>reader</w:t></w:r><w:r><w:t xml:space="preserve"> and read the </w:t></w:r><w:hyperlink r:id="rLink"><w:r><w:t>roadmap</w:t></w:r></w:hyperlink><w:r><w:rPr><w:b w:val="0"/></w:rPr><w:t>.</w:t></w:r></w:p>`,
    li("First step", 1), li("Second step", 1), li("A detail", 1, 1),
    li("Bullet point", 2),
    `<w:tbl><w:tr><w:tc><w:p><w:r><w:t>Owner</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>Due</w:t></w:r></w:p></w:tc></w:tr><w:tr><w:tc><w:p><w:r><w:t>Ana</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>Friday</w:t></w:r></w:p></w:tc></w:tr></w:tbl>`,
    `<w:p><w:r><w:drawing><wp:inline xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"><a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:graphicData><pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:blipFill><a:blip r:embed="rPic"/></pic:blipFill></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>`,
    `<w:p><w:r><w:br w:type="page"/></w:r></w:p>`,
    p("Risks", '<w:pStyle w:val="Heading1"/>'),
    p("Keep it small.", '<w:pStyle w:val="Quote"/>'),
  ].join("");
  const docx = zipSync({
    "[Content_Types].xml": strToU8('<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>'),
    "word/document.xml": strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document ${w}><w:body>${body}</w:body></w:document>`),
    "word/_rels/document.xml.rels": strToU8('<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rLink" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="https://example.com/roadmap" TargetMode="External"/><Relationship Id="rPic" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/image1.png"/></Relationships>'),
    "word/styles.xml": strToU8(`<?xml version="1.0"?><w:styles ${w}><w:style w:type="paragraph" w:styleId="Title"><w:name w:val="Title"/></w:style><w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/></w:style><w:style w:type="paragraph" w:styleId="Quote"><w:name w:val="Quote"/></w:style></w:styles>`),
    "word/numbering.xml": strToU8(`<?xml version="1.0"?><w:numbering ${w}><w:abstractNum w:abstractNumId="10"><w:lvl w:ilvl="0"><w:numFmt w:val="decimal"/></w:lvl><w:lvl w:ilvl="1"><w:numFmt w:val="lowerLetter"/></w:lvl></w:abstractNum><w:abstractNum w:abstractNumId="20"><w:lvl w:ilvl="0"><w:numFmt w:val="bullet"/></w:lvl></w:abstractNum><w:num w:numId="1"><w:abstractNumId w:val="10"/></w:num><w:num w:numId="2"><w:abstractNumId w:val="20"/></w:num></w:numbering>`),
    "word/media/image1.png": Buffer.from(PNG, "base64"),
  });
  await loadApp(page, "/#/doc-to-pdf");
  await page.getByTestId("dtp-input").setInputFiles({ name: "plan.docx", mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", buffer: Buffer.from(docx) });
  await expect(page.getByTestId("dtp-summary")).toHaveText(/^Quarterly plan: \d+ words, 1 picture\.$/);
  await page.getByTestId("primary-action").click();
  const dl = await downloadAndCheck(page, () => page.getByTestId("result-download").click());
  expect(dl.name).toBe("plan.pdf");
  const r = await read(dl.bytes);
  expect(r.pages).toBe(2);
  expect(r.outline).toEqual(["Quarterly plan", "Goals", "Risks"]);
  expect(r.links).toEqual(["https://example.com/roadmap"]);
  for (const t of ["1.", "First step", "2.", "a.", "A detail", "Bullet point", "Owner", "Friday"]) expect(r.text).toContain(t);
  expect(r.images).toBe(1);
  expect(r.text.indexOf("Risks")).toBeGreaterThan(r.text.indexOf("Friday"));

  await page.getByTestId("dtp-input").setInputFiles({ name: "old.doc", mimeType: "application/msword", buffer: Buffer.from([0xd0, 0xcf, 0x11, 0xe0]) });
  await expect(page.getByTestId("dtp-error")).toHaveText("Old Word files (.doc) aren't supported. Open it in Word or LibreOffice and save it as .docx first.");
});
