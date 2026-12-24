import { describe, expect, it } from "vitest";
import { joinPath, mdInline, mdToHtml, opfPath, readOpf, safeHref, tidyRuns } from "../../src/core/flow";

describe("Markdown", () => {
  it("reads inline marks and escapes HTML", () => {
    expect(mdInline("**bold** and *it* and `a<b>` <script>")).toBe("<strong>bold</strong> and <em>it</em> and <code>a&lt;b&gt;</code> &lt;script&gt;");
    expect(mdInline("[site](https://example.com) [bad](javascript:alert(1))")).toBe('<a href="https://example.com">site</a> bad)');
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
      "- [x] done", "- [ ] todo", "", "    indented code",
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
