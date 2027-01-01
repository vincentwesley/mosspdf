// Build-time static pages for search engines and first-timers: /tools/<id>/, /help/, sitemap.xml, robots.txt (used by vite.config.ts, tested in tests/seo.test.ts).
// Plain HTML, no JS: only the theme-init script and one ld+json data block. Every page passes the same strict CSP as the app.
import { CATALOG, TOOLS, toolById, type ToolMeta } from "./src/tools/index";
import { resolveAlias } from "./src/tools/aliases";

export const ORIGIN = "https://mosspdf.pages.dev";
const PRIVATE = "Runs in your browser; files never leave your device.";
const ISSUES = "https://github.com/vincentwesley/mosspdf/issues";

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** Schema.org data shared by the home page and every tool page. */
export const ldJson = (name: string, url: string, description: string) =>
  JSON.stringify({
    "@context": "https://schema.org", "@type": "SoftwareApplication", name, url, description,
    applicationCategory: "BusinessApplication", operatingSystem: "Any (web browser)",
    offers: { "@type": "Offer", price: "0", priceCurrency: "USD" },
    publisher: { "@type": "Organization", name: "Vin's Atelier", url: "https://vwesley.dev" },
  }).replace(/</g, "\\u003c");

interface Page { title: string; description: string; path: string; body: string; ld?: string }

function shell(css: string[], p: Page): string {
  const url = ORIGIN + p.path;
  return `<!doctype html>
<html lang="en" data-theme="dark">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(p.title)}</title>
<meta name="description" content="${esc(p.description)}">
<meta name="author" content="Vin, Vin's Atelier">
<meta name="theme-color" content="#11150e">
<link rel="canonical" href="${url}">
<meta property="og:type" content="website">
<meta property="og:site_name" content="MossPDF">
<meta property="og:title" content="${esc(p.title)}">
<meta property="og:description" content="${esc(p.description)}">
<meta property="og:url" content="${url}">
<meta property="og:image" content="${ORIGIN}/social-card.jpg">
<meta property="og:image:type" content="image/jpeg">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta property="og:image:alt" content="MossPDF's home page: 'PDF tools that stay on your device', a box to drop PDFs into, and the popular tools.">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:image" content="${ORIGIN}/social-card.jpg">
<meta name="twitter:title" content="${esc(p.title)}">
<meta name="twitter:description" content="${esc(p.description)}">
<link rel="icon" href="/icons/icon.svg" type="image/svg+xml">
${css.map((c) => `<link rel="stylesheet" href="${c}">`).join("\n")}
<script src="/theme-init.js"></script>
${p.ld ? `<script type="application/ld+json">${p.ld}</script>\n` : ""}</head>
<body>
<a class="hs-skip" href="#main">Skip to content</a>
<header class="top sp__top"><a class="wordmark" href="/" aria-label="MossPDF, home">MossPDF</a></header>
<main id="main" class="sp">
${p.body}
</main>
<footer class="sp sp--foot"><nav aria-label="Footer"><a href="/">All tools</a> <a href="/help/">Help</a> <a href="/#/privacy">Privacy</a> <a href="/#/terms">Terms</a> <a href="/licences.txt">Licences</a></nav>
<p>Copyright 2026 Vin's Atelier. Designed and built by Vin.</p></footer>
</body>
</html>
`;
}

/** Things people look for by name that live inside another tool. Each gets its own page; `open` is the app route it leads to. */
export const FEATURES: { id: string; title: string; blurb: string; how: string; open: string; next: string[]; needs?: string }[] = [
  { id: "bates-numbers", title: "Bates numbers", blurb: "Number the pages of one or many PDFs in one run: ABC000001 and on.", open: "page-numbers?do=bates", next: ["page-numbers", "merge", "redact"],
    how: "Put the files in order, then pick a prefix, the number of digits and where the number goes. The count carries on from file to file, and an index lists which numbers each file got." },
  { id: "translate-pdf", title: "Translate a PDF", blurb: "Get a PDF's text in another language, as Word or text.", open: "convert?to=translate", next: ["convert", "ocr", "doc-to-pdf"],
    how: "Pick the two languages, then Word or plain text. It is machine translation, so check anything important.",
    needs: "This needs desktop Chrome or Edge: it uses the translator built into them, on your own device. The first time you use a pair of languages, the browser downloads that language pack." },
];

/** Help sections for the newer tools: `for` lists the tool pages that link to it. */
const GUIDES: { id: string; title: string; for: string[]; text: string[] }[] = [
  { id: "read", title: "Read and annotate", for: ["read"], text: [
    "Open a PDF, then drag over words to highlight, underline or strike them through. Notes and pen drawings work the same way, and a list shows every one you added.",
    "What you add is saved as real PDF annotations, so other PDF apps show them and can remove them. To fix them into the page for good, use Flatten PDF afterwards.",
    "Keyboard: search for a word, then press Mark this match or Mark all.",
  ] },
  { id: "edit-text", title: "Edit PDF", for: ["edit"], text: [
    "Open a PDF and click a line of text to type over it. The page shows the changed line as you type. It keeps its place, size and colour, and the file's own font when that font has the letters; if not, a similar one is used and MossPDF says so.",
    "Lines don't wrap: each one is changed by itself, and the lines under it stay where they are. Choose what stays in place, the start, the middle, the end or both ends, if the line should grow another way.",
    "Words in a scan are part of a picture and can't be changed. Cover them with White-out and add your own on top. To take private details out of a file for good, use Redact, which also looks in the places you can't see.",
  ] },
  { id: "scan", title: "Scan to PDF", for: ["scan"], text: [
    "On a phone, press Take a photo; on a computer, add photos you already have. MossPDF finds the edges of the paper. If it got a corner wrong, drag it, or select it and use the arrow keys.",
    "Grey suits most pages. Black and white is sharpest for plain text, and Colour keeps photos and stamps.",
    "The words in a scan are still a picture. Run OCR next if you want to search or copy them.",
  ] },
  { id: "doc-to-pdf", title: "Document to PDF", for: ["doc-to-pdf"], text: [
    "Works with Word files (.docx), web pages (.html), Markdown, plain text and EPUB books without copy protection. Headings become bookmarks and links stay clickable.",
    "The layout is a clean one of its own: text boxes, columns, headers and footers and exact fonts from Word are not kept. An old .doc file has to be saved as .docx first.",
    "Pictures come only from inside the file. One that would have to be fetched from a website is left out, and the summary says how many were.",
  ] },
  { id: "same-file", title: "Save back to the same file", for: [], text: [
    "In Chrome, Edge and Opera, when one PDF goes in and one comes out, the result has a Save to button with the file's own name next to Download. The browser asks you first.",
    "The message after saving has an Undo that puts the old version back. It goes away with the message, so keep a copy of anything important.",
    "Firefox and Safari don't allow this, so there you only see Download.",
  ] },
  { id: "find", title: "Search many PDFs", for: ["find"], text: [
    "Choose a folder, or drop one on the page, and type the words. MossPDF reads every PDF in it and in the folders inside it, on your own device, and lists each place with its page. Click a place to open the file there.",
    "You can start typing while it is still reading. Capital letters don't matter, and a phrase is found even when it runs over the end of a line. Save the list gives you a table for Excel or any spreadsheet.",
    "Pages that are pictures have no words to find: run OCR on them first. Files with a password are listed, not searched. Nothing is kept: close the tab and the words are gone.",
  ] },
  { id: "bates", title: "Bates numbers", for: ["bates-numbers", "page-numbers"], text: [
    "Bates numbers give every page across a set of files its own number, such as ABC000001, so anyone can point to one page. Lawyers and auditors use them.",
    "Open Page numbers and headers and pick Bates numbers. Add all the files first and put them in order: the count carries on from one to the next. MossPDF works out every number before it stamps, and if one file fails nothing is saved, so there are no gaps.",
    "With two or more files you also get an index as a spreadsheet file, and you can name each file by its numbers.",
  ] },
  { id: "signatures", title: "Check signatures", for: ["verify"], text: [
    "Add a signed PDF to see each digital signature, whose certificate made it, and whether the file changed afterwards. If it did, you can save the version that was signed.",
    "\u201cValid\u201d means the file and the signature match. It does not mean the person is who the certificate says: anyone can make a certificate with any name, and MossPDF has no list of trusted ones and never goes online to ask. For that, open the file in an app like Adobe Acrobat.",
    "A drawing of a signature is not a digital one, so it won't be listed here.",
  ] },
  { id: "translate", title: "Translate a PDF", for: ["translate-pdf"], text: [
    "In desktop Chrome or Edge, open Convert PDF to\u2026 and pick Translated. You get the text as a Word or text file; pictures and tables are not carried over.",
    "The translating happens in the browser's own translator on your device. The first time you use a pair of languages, the browser downloads that language pack; your text is not sent anywhere.",
    "In other browsers the choice isn't there.",
  ] },
];
const guideFor = (id: string) => GUIDES.find((g) => g.for.includes(id));
const helpLink = (id: string) => { const g = guideFor(id); return g ? `<a href="/help/#${g.id}">how ${esc(g.title)} works</a>` : `the <a href="/help/">help page</a>`; };

export function toolPage(css: string[], t: ToolMeta, how?: string): { path: string; html: string } {
  const path = `/tools/${t.id}/`;
  const related = (t.next ?? []).map(toolById).filter((r): r is ToolMeta => !!r && r.id !== t.id);
  const title = `${t.title} — free, private PDF tool | MossPDF`;
  const description = `${t.blurb} ${PRIVATE}`;
  const body = `<h1>${esc(t.title)}</h1>
<p class="sp__lede">${esc(t.blurb)} ${PRIVATE}</p>
<p><a class="hs-btn hs-btn--primary sp__cta" href="/#/${resolveAlias(t.id)}">Open ${esc(t.title)}</a></p>
<h2>How it works</h2>
<ol>
<li>Open ${esc(t.title)} and add your files: drop them on the page or pick them from your device.</li>
<li>${esc(how ?? t.blurb)}</li>
<li>Download the result. Nothing is uploaded, and there are no accounts, ads or watermarks.</li>
</ol>
<p>Need a hand? See ${helpLink(t.id)}.</p>${related.length ? `
<h2>Often used next</h2>
<ul>
${related.map((r) => `<li><a href="/tools/${r.id}/">${esc(r.title)}</a>: ${esc(r.blurb)}</li>`).join("\n")}
</ul>` : ""}`;
  return { path, html: shell(css, { title, description, path, body, ld: ldJson(`${t.title} | MossPDF`, ORIGIN + path, description) }) };
}

export function featurePage(css: string[], f: (typeof FEATURES)[number]): { path: string; html: string } {
  const path = `/tools/${f.id}/`, description = `${f.blurb} ${PRIVATE}`;
  const body = `<h1>${esc(f.title)}</h1>
<p class="sp__lede">${esc(f.blurb)} ${PRIVATE}</p>
<p><a class="hs-btn hs-btn--primary sp__cta" href="/#/${f.open}">Open ${esc(f.title)}</a></p>${f.needs ? `
<p>${esc(f.needs)}</p>` : ""}
<h2>How it works</h2>
<ol>
<li>Open ${esc(f.title)} and add your files: drop them on the page or pick them from your device.</li>
<li>${esc(f.how)}</li>
<li>Download the result. Nothing is uploaded, and there are no accounts, ads or watermarks.</li>
</ol>
<p>Need a hand? See ${helpLink(f.id)}.</p>
<h2>Often used next</h2>
<ul>
${f.next.map(toolById).filter((r): r is ToolMeta => !!r).map((r) => `<li><a href="/tools/${r.id}/">${esc(r.title)}</a>: ${esc(r.blurb)}</li>`).join("\n")}
</ul>`;
  return { path, html: shell(css, { title: `${f.title} \u2014 free, private PDF tool | MossPDF`, description, path, body, ld: ldJson(`${f.title} | MossPDF`, ORIGIN + path, description) }) };
}

const FAQ: [string, string][] = [
  ["Are my files uploaded?", "No. MossPDF does every job inside your browser and seals the page against the network after it loads. To check, tap the seal badge at the top of the app: it shows the network requests the page has made, and none carry your files."],
  ["Does it work offline?", "Yes. Open MossPDF once, then install it from your browser (Install app, or Add to Home Screen on a phone). After that it opens and works with no connection."],
  ["What are the limits?", "There is no file count or size cap from us, but your device decides how much it can hold. Very big files (hundreds of megabytes) can run out of memory, especially on phones. MossPDF shows a memory warning before that happens. If it does, split the file first or close other tabs."],
  ["Why is something not supported?", "PDF/A conversion and certificate (digital ID) signing are not available. Both need heavy engines or a server. Adding Tamil text to a page is not supported either, because the PDF library cannot shape that script. OCR can still read Tamil, along with 16 other languages."],
  ["Which browsers work?", "Current Chrome, Edge, Firefox and Safari, on desktop and phones. Older browsers may miss features the tools need."],
  ["How do I report a problem?", `Open an issue on GitHub: ${ISSUES}. Please never attach private files. Describe the tool, what you did and what you saw.`],
  ["Licences and terms", "MossPDF is open source under the MIT licence. Terms and privacy notes are in the app; third-party licences are listed in licences.txt."],
];

export function helpPage(css: string[]): { path: string; html: string } {
  const path = "/help/";
  const body = `<h1>Help</h1>
<p class="sp__lede">Short answers for first-time visitors. ${PRIVATE}</p>
<p><a class="hs-btn hs-btn--primary sp__cta" href="/">Open MossPDF</a></p>
${FAQ.map(([q, a]) => `<h2>${esc(q)}</h2>\n<p>${esc(a).replace(ISSUES, `<a href="${ISSUES}" rel="noopener">${ISSUES}</a>`)}</p>`).join("\n")}
<h2>How the newer tools work</h2>
<ul>
${GUIDES.map((g) => `<li><a href="#${g.id}">${esc(g.title)}</a></li>`).join("\n")}
</ul>
${GUIDES.map((g) => `<h3 id="${g.id}">${esc(g.title)}</h3>\n${g.text.map((t) => `<p>${esc(t)}</p>`).join("\n")}`).join("\n")}
<p><a href="/#/privacy">Privacy</a> · <a href="/#/terms">Terms</a> · <a href="/licences.txt">Licences</a> · <a href="${ISSUES}" rel="noopener">GitHub issues</a></p>`;
  return { path, html: shell(css, { title: "Help — free, private PDF tools | MossPDF", description: `Answers about privacy, offline use, limits and browsers. ${PRIVATE}`, path, body }) };
}

/** Old tool ids whose search-engine pages stay live (canonical stays theirs). Their Open button goes to the merged tool via resolveAlias. Skipped when the registry still has the row. */
const OLD: [string, string, string][] = [
  ["organize", "Organize pages", "Reorder, rotate, delete."], ["extract", "Extract pages", "Keep only the pages you pick."], ["remove-blank", "Remove blank pages", "Drop empty pages from a scan or export."],
  ["pdf-to-images", "PDF to images", "Save each page as a picture."], ["pdf-to-text", "PDF to text", "Copy out all the text."], ["pdf-to-word", "PDF to Word", "Turn the text into an editable .docx."],
  ["pdf-to-ppt", "PDF to PowerPoint", "Each page becomes a slide."], ["pdf-to-markdown", "PDF to Markdown", "Text, headings and lists as Markdown."], ["pdf-to-excel", "PDF to Excel", "Pull tables out into a spreadsheet."],
  ["protect", "Add password", "Lock a PDF with a password."], ["unprotect", "Remove password", "Unlock a PDF you have the password for."],
];
export const LEGACY: ToolMeta[] = OLD.filter(([id]) => !toolById(id)).map(([id, title, blurb]) => ({ id, title, blurb, group: id.startsWith("pdf-to") ? "Convert" : id.endsWith("protect") ? "Protect" : "Pages and files", hidden: true }));

/** The home page without scripts: headline and a link to every visible tool's page, grouped. The app replaces it when JS runs (vite.config.ts fills index.html). */
export function homeStatic(): string {
  return `<div class="view home home--static">
<h1>PDF tools that stay on your device.</h1>
<p>${PRIVATE} Turn on JavaScript to use the tools; these pages explain each one.</p>
${CATALOG.map((g) => `<section class="cat__group"><h2 class="cat__h">${esc(g.name)}</h2>
<ul class="cat__list">
${g.tools.map((t) => `<li class="cat__item"><a class="cat__link" href="/tools/${t.id}/"><span class="cat__title">${esc(t.title)}</span> <span class="cat__blurb">${esc(t.blurb)}</span></a></li>`).join("\n")}
</ul></section>`).join("\n")}
</div>`;
}

/** The page for an address the site doesn't have. Cloudflare Pages serves 404.html with status 404; without the file it answers every wrong address with the app's home and status 200. */
function lostPage(css: string[]): string {
  const common = ["merge", "split", "compress", "read"].map((id) => toolById(id)!);
  return shell(css, {
    title: "Page not found | MossPDF", path: "/", description: "This page doesn't exist. Every MossPDF tool is one tap away.",
    body: `<h1>Page not found</h1>
<p class="sp__lede">There is no page at this address. It may have a typo, or the page has moved.</p>
<p><a class="hs-btn sp__cta" href="/">See all tools</a></p>
<p>Or go straight to:</p>
<ul>${common.map((t) => `<li><a href="/tools/${t.id}/">${esc(t.title)}</a></li>`).join("")}</ul>`,
  }).replace("</title>", `</title>\n<meta name="robots" content="noindex">`).replace(/<link rel="canonical"[^>]*>\n/, "").replace(/<meta property="og:url"[^>]*>\n/, "");
}

/** Every generated page plus sitemap.xml and robots.txt, keyed by dist-relative file name. */
export function seoFiles(css: string[], hows: Record<string, string> = {}): Record<string, string> {
  const pages = [...[...TOOLS, ...LEGACY].map((t) => toolPage(css, t, hows[t.id])), ...FEATURES.map((f) => featurePage(css, f)), helpPage(css)];
  const out: Record<string, string> = {};
  for (const p of pages) out[`${p.path.slice(1)}index.html`] = p.html;
  out["404.html"] = lostPage(css);
  const urls = ["/", ...pages.map((p) => p.path)];
  out["sitemap.xml"] = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.map((u) => `<url><loc>${ORIGIN}${u}</loc></url>`).join("\n")}\n</urlset>\n`;
  out["robots.txt"] = `User-agent: *\nAllow: /\n\nSitemap: ${ORIGIN}/sitemap.xml\n`;
  return out;
}
