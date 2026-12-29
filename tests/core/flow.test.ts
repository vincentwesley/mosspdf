import { describe, expect, it } from "vitest";
import { BR, decodeText, joinPath, mdInline, mdToHtml, opfPath, readOpf, safeHref, tidyRuns } from "../../src/core/flow";

describe("Markdown", () => {
  it("reads inline marks and escapes HTML", () => {
    expect(mdInline("**bold** and *it* and `a<b>` <script>")).toBe("<strong>bold</strong> and <em>it</em> and <code>a&lt;b&gt;</code> &lt;script&gt;");
    expect(mdInline("[site](https://example.com) [bad](javascript:alert(1))")).toBe('<a href="https://example.com">site</a> bad');
    expect(mdInline("snake_case_word stays")).toBe("snake_case_word stays");
    expect(mdInline("<https://a.b/c>")).toBe('<a href="https://a.b/c">https://a.b/c</a>');
  });

  it("reads blocks: headings, lists, code, quotes, rules, tables", () => {
    const html = mdToHtml([
      "# Title", "", "Some *text*", "over two lines.", "",
      "- one", "- two", "  - nested", "1. first", "",
      "```", "<b>code</b>", "```", "",
      "> quoted", "", "---", "",
      "| A | B |", "|---|---|", "| 1 | 2 |", "",
      "- [x] done", "- [ ] todo", "", "After the list.", "", "    indented code",
    ].join("\n"));
    expect(html).toContain("<h1>Title</h1>");
    expect(html).toContain("<p>Some <em>text</em> over two lines.</p>");
    expect(html).toContain("<ul><li>one</li><li>two<ul><li>nested</li></ul></li></ul><ol><li>first</li></ol>");
    expect(html).toContain("<pre>&lt;b&gt;code&lt;/b&gt;</pre>");
    expect(html).toContain("<blockquote><p>quoted</p></blockquote>");
    expect(html).toContain("<hr>");
    expect(html).toContain("<table><tr><th>A</th><th>B</th></tr><tr><td>1</td><td>2</td></tr></table>");
    expect(html).toContain("\u2611 done");
    expect(html).toContain("<pre>indented code</pre>");
    expect(mdToHtml("###### deep")).toBe("<h4>deep</h4>");
    expect(mdToHtml("<img src=x onerror=alert(1)>")).toBe("<p>&lt;img src=x onerror=alert(1)&gt;</p>");
  });
});

describe("EPUB package", () => {
  it("finds the OPF and reads the spine in order with paths joined", () => {
    expect(opfPath('<container><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>')).toBe("OEBPS/content.opf");
    expect(opfPath("<container/>")).toBeNull();
    const opf = `<package><metadata><dc:title>A &amp; B</dc:title></metadata><manifest>
      <item id="c2" href="text/ch%202.xhtml" media-type="application/xhtml+xml"/>
      <item id="c1" href="text/ch1.xhtml" media-type="application/xhtml+xml"/>
      <item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
      <item id="css" href="style.css" media-type="text/css"/>
      <item id="pic" href="img/a.png" media-type="image/png"/></manifest>
      <spine><itemref idref="c1"/><itemref idref="nav" linear="no"/><itemref idref="c2"/><itemref idref="css"/></spine></package>`;
    const p = readOpf(opf, "OEBPS/content.opf");
    expect(p.title).toBe("A & B");
    expect(p.spine).toEqual(["OEBPS/text/ch1.xhtml", "OEBPS/text/ch 2.xhtml"]);
    expect(p.media.get("OEBPS/img/a.png")).toBe("image/png");
  });

  it("joins paths and refuses ones that leave the archive", () => {
    expect(joinPath("OEBPS/text/ch1.xhtml", "../img/a.png")).toBe("OEBPS/img/a.png");
    expect(joinPath("OEBPS/text/ch1.xhtml", "b.png#x")).toBe("OEBPS/text/b.png");
    expect(joinPath("ch1.xhtml", "../../etc/passwd")).toBeNull();
    expect(joinPath("a/b.xhtml", "https://evil.example/x.png")).toBeNull();
    expect(joinPath("a/b.xhtml", "data:image/png;base64,AAA")).toBeNull();
    expect(joinPath("a/b.xhtml", "/root.png")).toBe("root.png");
  });
});

describe("helpers", () => {
  it("keeps only web and mail links", () => {
    expect(safeHref("https://x.y/z")).toBe("https://x.y/z");
    expect(safeHref("mailto:a@b.c")).toBe("mailto:a@b.c");
    expect(safeHref("javascript:alert(1)")).toBeUndefined();
    expect(safeHref("file:///etc")).toBeUndefined();
    expect(safeHref("#top")).toBeUndefined();
    expect(safeHref(null)).toBeUndefined();
  });

  it("collapses white space like HTML and merges runs that look the same", () => {
    expect(tidyRuns([{ text: "  Hello \n " }, { text: " world", b: true }, { text: "!", b: true }, { text: "   " }])).toEqual([{ text: "Hello " }, { text: "world!", b: true }]);
    expect(tidyRuns([{ text: " \n " }])).toEqual([]);
  });
});

describe("Markdown as people write it (Inbox 610)", () => {
  it("numbers go on over blank lines, code and a restart", () => {
    expect(mdToHtml("1. a\n\n2. b\n\n   more\n\n```\nx\n```\n\n3. c")).toBe('<ol><li>a</li><li>b<br>more</li></ol>\n<pre>x</pre>\n<ol start="3"><li>c</li></ol>');
    expect(mdToHtml("- a\nstill a\n- b\n\nafter")).toBe("<ul><li>a still a</li><li>b</li></ul>\n<p>after</p>");
    expect(mdToHtml("It was in\n1995. Then")).toBe("<p>It was in 1995. Then</p>");
  });
  it("escapes, pictures in a line, links by name, line ends and nested marks", () => {
    expect(mdInline("5 \\* 3 \\_x\\_ `a\\*b`")).toBe("5 * 3 _x_ <code>a\\*b</code>");
    expect(mdInline("***both*** **a *b* c** ``a`b``")).toBe("<strong><em>both</em></strong> <strong>a <em>b</em> c</strong> <code>a`b</code>");
    expect(mdInline('[![Build](x.svg)](https://ci.example) [w](https://en.wikipedia.org/wiki/A_(b) "t")')).toBe('<a href="https://ci.example"><em>Build</em></a> <a href="https://en.wikipedia.org/wiki/A_(b)">w</a>');
    expect(mdToHtml("See [the docs][d], [D] and [none].\n\n[d]: https://example.com/a?b=1&c=2 \"Docs\"")).toBe('<p>See <a href="https://example.com/a?b=1&amp;c=2">the docs</a>, <a href="https://example.com/a?b=1&amp;c=2">D</a> and [none].</p>');
    expect(mdToHtml("Rose  \nLily\\\nFern")).toBe("<p>Rose<br> Lily<br> Fern</p>");
    expect(mdInline("[x](javascript:alert(1)) [y][z]", new Map([["z", 'https://a.b/"onx=']]))).toBe('x <a href="https://a.b/&quot;onx=">y</a>');
  });
  it("underlined headings, settings at the top, comments, wide fences and loose tables", () => {
    expect(mdToHtml("---\ntitle: x\n---\nTop\n===\n\nSub\n---\n<!-- a\nb -->\nend")).toBe("<h1>Top</h1>\n<h2>Sub</h2>\n<p>end</p>");
    expect(mdToHtml("````\n```\nin\n```\n````\nout")).toBe("<pre>```\nin\n```</pre>\n<p>out</p>");
    expect(mdToHtml("a | b\n--|:-:\n1 \\| 2 | 3")).toBe("<table><tr><th>a</th><th>b</th></tr><tr><td>1 | 2</td><td>3</td></tr></table>");
  });
  it("odd input finishes quickly", () => {
    const t = performance.now();
    for (const s of ["*".repeat(20_000), "`".repeat(20_000), "[".repeat(20_000), "**a ".repeat(5000), "- ".repeat(5000), "> ".repeat(2000), "|".repeat(20_000) + "\n" + "-|".repeat(5000)]) mdToHtml(s);
    expect(performance.now() - t).toBeLessThan(5000);
  });
});

describe("text in the encodings files really have", () => {
  const enc = (s: string, e: BufferEncoding) => new Uint8Array(Buffer.from(s, e));
  it("by byte order mark, by name, by what fits", () => {
    expect(decodeText(enc("\ufeffStraße", "utf8"))).toBe("Straße");
    expect(decodeText(enc("\ufeffStraße", "utf16le"))).toBe("Straße");
    expect(decodeText(enc("No mark here", "utf16le"))).toBe("No mark here");
    expect(decodeText(enc("Café £5", "latin1"))).toBe("Café £5");
    expect(decodeText(enc("Café £5", "utf8"))).toBe("Café £5");
    expect(decodeText(enc('<?xml version="1.0" encoding="iso-8859-1"?><p>é</p>', "latin1"))).toContain("<p>é</p>");
    expect(decodeText(new Uint8Array([...enc("<meta charset=gbk><p>", "latin1"), 0xc4, 0xe3, 0xba, 0xc3]))).toContain("你好");
    expect(decodeText(enc('<meta charset="no-such-set">é', "utf8"))).toContain("é");
    expect(decodeText(new Uint8Array())).toBe("");
  });
});

describe("line breaks and books", () => {
  it("a break stays inside its paragraph, spaces around it go", () => {
    expect(tidyRuns([{ text: " a " }, { text: `${BR} b`, b: true }, { text: ` ${BR}` }])).toEqual([{ text: "a" }, { text: `${BR}b`, b: true }]);
  });
  it("a package file that names its parts with a prefix still lists its chapters", () => {
    const opf = '<opf:package xmlns:opf="x"><opf:manifest><opf:item id="a" href="a%20b.xhtml" media-type="application/xhtml+xml"/></opf:manifest><opf:spine><opf:itemref idref="a"/></opf:spine><dc:title>A &#99999999; B</dc:title></opf:package>';
    expect(readOpf(opf, "OEBPS/x.opf")).toMatchObject({ spine: ["OEBPS/a b.xhtml"], title: "A  B" });
    expect(opfPath('<c:container><c:rootfile full-path="x.opf"/></c:container>')).toBe("x.opf");
  });
});
