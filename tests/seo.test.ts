import { describe, expect, it } from "vitest";
import { TOOLS } from "../src/tools/index";
import { resolveAlias } from "../src/tools/aliases";
import { CATALOG } from "../src/tools/index";
import { homeStatic, LEGACY, seoFiles } from "../seo";

const ALL = [...TOOLS, ...LEGACY];
const files = seoFiles(["/assets/index-x.css"]);
const pages = Object.entries(files).filter(([k]) => k.endsWith("index.html"));

describe("seo pages", () => {
  it("every tool has a page, plus help", () => {
    for (const t of ALL) expect(files[`tools/${t.id}/index.html`], t.id).toBeTruthy();
    expect(files["help/index.html"]).toBeTruthy();
    expect(pages.length).toBe(ALL.length + 1);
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
    const known = new Set(["/", "/help/", "/licences.txt", "/#/privacy", "/#/terms", ...ALL.map((t) => `/tools/${t.id}/`), ...ALL.map((t) => `/#/${resolveAlias(t.id)}`)]);
    for (const [k, h] of pages) for (const m of h.matchAll(/href="(\/[^"]*)"/g)) if (!/^\/(assets|icons)\//.test(m[1]) && m[1] !== "/sitemap.xml") expect(known.has(m[1]), `${k} -> ${m[1]}`).toBe(true);
    expect(files["tools/merge/index.html"]).toContain('href="/#/merge">Open Merge<');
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
  it("sitemap lists every page; robots links it", () => {
    for (const [k] of pages) expect(files["sitemap.xml"]).toContain(`https://mosspdf.pages.dev/${k.replace("index.html", "")}</loc>`);
    expect(files["robots.txt"]).toContain("Sitemap: https://mosspdf.pages.dev/sitemap.xml");
  });
});
