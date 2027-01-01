import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { TOOLS } from "../src/tools/index";
import { resolveAlias } from "../src/tools/aliases";
import { CATALOG } from "../src/tools/index";
import { FEATURES, homeStatic, LEGACY, seoFiles } from "../seo";

const ALL = [...TOOLS, ...LEGACY];
const files = seoFiles(["/assets/index-x.css"]);
const pages = Object.entries(files).filter(([k]) => k.endsWith("index.html"));

const helpIds = [...files["help/index.html"].matchAll(/<h3 id="([a-z-]+)">/g)].map((m) => m[1]);

describe("seo pages", () => {
  it("every tool has a page, plus help", () => {
    for (const t of ALL) expect(files[`tools/${t.id}/index.html`], t.id).toBeTruthy();
    expect(files["help/index.html"]).toBeTruthy();
    for (const f of FEATURES) expect(files[`tools/${f.id}/index.html`], f.id).toBeTruthy();
    expect(pages.length).toBe(ALL.length + FEATURES.length + 1);
  });
  it("titles are unique", () => {
    const titles = pages.map(([, h]) => /<title>(.*?)<\/title>/.exec(h)![1]);
    expect(new Set(titles).size).toBe(titles.length);
  });
  it("no script except theme-init and ld+json", () => {
    for (const [k, h] of pages) {
      const tags = h.match(/<script[^>]*>/g) ?? [];
      for (const s of tags) expect(s === '<script src="/theme-init.js">' || s === '<script type="application/ld+json">', `${k}: ${s}`).toBe(true);
    }
  });
  it("internal links resolve; open button goes to the app route", () => {
    const known = new Set(["/", "/help/", "/licences.txt", "/#/privacy", "/#/terms", ...ALL.map((t) => `/tools/${t.id}/`), ...ALL.map((t) => `/#/${resolveAlias(t.id)}`), ...FEATURES.flatMap((f) => [`/tools/${f.id}/`, `/#/${f.open}`]), ...helpIds.map((i) => `/help/#${i}`)]);
    for (const [k, h] of pages) for (const m of h.matchAll(/href="(\/[^"]*)"/g)) if (!/^\/(assets|icons)\//.test(m[1]) && m[1] !== "/sitemap.xml") expect(known.has(m[1]), `${k} -> ${m[1]}`).toBe(true);
    expect(files["tools/merge/index.html"]).toContain('href="/#/merge">Open Merge<');
  });
  it("each newer tool has a help section, its page links straight to it, and the help page's own list matches", () => {
    expect(helpIds).toEqual(["read", "edit-text", "scan", "doc-to-pdf", "same-file", "find", "bates", "signatures", "translate"]);
    expect(new Set([...files["help/index.html"].matchAll(/<li><a href="#([a-z-]+)">/g)].map((m) => m[1]))).toEqual(new Set(helpIds));
    for (const [tool, id] of [["read", "read"], ["edit", "edit-text"], ["scan", "scan"], ["doc-to-pdf", "doc-to-pdf"], ["find", "find"], ["page-numbers", "bates"], ["bates-numbers", "bates"], ["verify", "signatures"], ["translate-pdf", "translate"]])
      expect(files[`tools/${tool}/index.html`], tool).toContain(`href="/help/#${id}"`);
    expect(files["tools/merge/index.html"]).toContain('href="/help/">help page<');
  });
  it("old tool pages open the merged tool with its preset", () => {
    expect(files["tools/pdf-to-word/index.html"]).toContain('href="/#/convert?to=docx">Open PDF to Word<');
    expect(files["tools/rotate/index.html"]).toContain('href="/#/pages?do=rotate">');
    expect(files["tools/protect/index.html"]).toContain('href="/#/password?do=add">');
  });
  it("no-script home links every visible tool page", () => {
    const html = homeStatic();
    for (const g of CATALOG) for (const t of g.tools) expect(html, t.id).toContain(`href="/tools/${t.id}/"`);
    expect(html).not.toContain("/tools/rotate/");
    expect(html).toContain("<h1>");
  });
  it("a wrong address gets a page of its own: a way home, real tools, no script but the theme's, never in search results", () => {
    const lost = files["404.html"];
    expect(lost).toContain("<h1>Page not found</h1>");
    expect(lost).toContain('href="/">See all tools<');
    expect(lost).toContain('content="noindex"');
    expect(lost).not.toContain("canonical");
    expect(lost.match(/<script[^>]*>/g)).toEqual(['<script src="/theme-init.js">']);
    const tools = [...lost.matchAll(/<li><a href="(\/tools\/[^"]+)">/g)].map((m) => m[1]);
    expect(tools).toHaveLength(4);
    for (const t of tools) expect(files[`${t.slice(1)}index.html`], t).toBeTruthy();
    expect(files["sitemap.xml"]).not.toContain("404");
  });
  it("sitemap lists every page; robots links it", () => {
    for (const [k] of pages) expect(files["sitemap.xml"]).toContain(`https://mosspdf.pages.dev/${k.replace("index.html", "")}</loc>`);
    expect(files["robots.txt"]).toContain("Sitemap: https://mosspdf.pages.dev/sitemap.xml");
  });
});

// LinkedIn, Slack and other sites draw a card from these tags when MossPDF's address is shared (Inbox 672): a wide picture at an
// absolute https address on the live site, its size, and a description that isn't the title again.
describe("link cards", () => {
  const card = readFileSync("public/social-card.jpg");
  const jpegSize = (b: Buffer) => {
    for (let i = 2; i < b.length; ) {
      const len = b.readUInt16BE(i + 2);
      if (b[i + 1] >= 0xc0 && b[i + 1] <= 0xc2) return { h: b.readUInt16BE(i + 5), w: b.readUInt16BE(i + 7) };
      i += 2 + len;
    }
    return null;
  };
  const tag = (h: string, p: string) => new RegExp(`<meta (?:property|name)="${p}" content="([^"]*)">`).exec(h)?.[1];
  it("the picture is 1200 x 630 and small", () => {
    expect(jpegSize(card)).toEqual({ w: 1200, h: 630 });
    expect(card.length).toBeLessThan(150_000);
  });
  it("the home page and every tool page point at it, with its size and a large card", () => {
    const home = readFileSync("index.html", "utf8");
    for (const [k, h] of [["index.html", home] as const, ...pages]) {
      expect(tag(h, "og:image"), k).toBe("https://mosspdf.pages.dev/social-card.jpg");
      expect(tag(h, "og:image:width"), k).toBe("1200");
      expect(tag(h, "og:image:height"), k).toBe("630");
      expect(tag(h, "og:image:alt")?.length, k).toBeGreaterThan(20);
      expect(tag(h, "twitter:card"), k).toBe("summary_large_image");
    }
    expect(tag(home, "og:description")).not.toBe(tag(home, "og:title"));
    expect(tag(home, "og:description")?.startsWith("MossPDF:")).toBe(false);
  });
});
