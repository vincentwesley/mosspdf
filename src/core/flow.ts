// Document to PDF (roadmap v4.0 stage 1), the pure parts: the block model the layout op draws, a small Markdown reader,
// and the EPUB package files (container.xml, the OPF) read without a DOM so Node can test them.
// The HTML itself is read by the browser's DOMParser on the main thread (tools/doc-to-pdf.ts): it never runs scripts or loads anything.

export interface Run {
  text: string;
  b?: boolean;
  i?: boolean;
  code?: boolean;
  /** http(s) or mailto only (checked again by the op). */
  href?: string;
}
export type Block =
  | { t: "h"; level: 1 | 2 | 3 | 4; runs: Run[] }
  | { t: "p"; runs: Run[] }
  | { t: "li"; depth: number; mark: string; runs: Run[] }
  | { t: "quote"; runs: Run[] }
  | { t: "pre"; text: string }
  | { t: "hr" }
  | { t: "img"; id: number; alt: string }
  | { t: "table"; rows: Run[][][] }
  | { t: "break" };

export interface FlowImage { format: "png" | "jpeg"; bytes: Uint8Array; width: number; height: number }
export interface FlowInput { title: string; blocks: Block[]; images: FlowImage[] }

export const FLOW_LIMITS = { blocks: 60_000, chars: 3_000_000, images: 300, imageBytes: 60 * 1024 * 1024, tableRows: 2000, tableCols: 12 };

/** The link targets a PDF may carry: web and mail only. */
export function safeHref(href: string | null | undefined): string | undefined {
  const s = href?.trim();
  if (!s || s.length > 2000) return undefined;
  return /^(https?:\/\/[^\s]+|mailto:[^\s]+)$/i.test(s) ? s : undefined;
}

const ESC: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" };
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ESC[c]);

/** Inline Markdown: `code`, **bold**, *italic* / _italic_, [text](url), <https://autolinks>. Text is escaped first, so no HTML passes through. */
export function mdInline(src: string): string {
  const codes: string[] = [];
  let s = src.replace(/`([^`]+)`/g, (_, c: string) => `\ue000${codes.push(esc(c)) - 1}\ue001`);
  s = esc(s);
  s = s.replace(/\[([^\]]+)\]\(([^)\s]+)(?:\s+&quot;[^&]*&quot;)?\)/g, (_, t: string, u: string) => {
    const href = safeHref(u.replace(/&amp;/g, "&"));
    return href ? `<a href="${esc(href)}">${t}</a>` : t;
  });
  s = s.replace(/&lt;(https?:\/\/[^\s&]+)&gt;/g, (_, u: string) => `<a href="${u}">${u}</a>`);
  s = s.replace(/\*\*([^*]+)\*\*|__([^_]+)__/g, (_, a?: string, b?: string) => `<strong>${a ?? b}</strong>`);
  s = s.replace(/(^|[^*\w])\*([^*\s][^*]*?)\*(?!\w)|(^|[^_\w])_([^_\s][^_]*?)_(?!\w)/g, (_, p1?: string, a?: string, p3?: string, b?: string) => `${p1 ?? p3 ?? ""}<em>${a ?? b}</em>`);
  return s.replace(/\ue000(\d+)\ue001/g, (_, i: string) => `<code>${codes[+i]}</code>`);
}

/** A plain Markdown reader (CommonMark's common parts): headings, paragraphs, lists (nested by indent), quotes, code fences and
 * indented code, rules, pipe tables, images as their alt text. Output is HTML built only from escaped text. */
export function mdToHtml(md: string): string {
  const lines = md.replace(/\r\n?/g, "\n").split("\n");
  const out: string[] = [];
  let para: string[] = [];
  const flush = () => { if (para.length) out.push(`<p>${mdInline(para.join(" "))}</p>`); para = []; };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const fence = /^\s*(```|~~~)/.exec(line);
    if (fence) {
      flush();
      const body: string[] = [];
      for (i++; i < lines.length && !lines[i].trimStart().startsWith(fence[1]); i++) body.push(lines[i]);
      out.push(`<pre>${esc(body.join("\n"))}</pre>`);
      continue;
    }
    if (!line.trim()) { flush(); continue; }
    const h = /^(#{1,6})\s+(.*?)\s*#*\s*$/.exec(line);
    if (h) { flush(); const n = Math.min(h[1].length, 4); out.push(`<h${n}>${mdInline(h[2])}</h${n}>`); continue; }
    if (/^\s{0,3}([-*_])(\s*\1){2,}\s*$/.test(line)) { flush(); out.push("<hr>"); continue; }
    if (/^ {4,}\S/.test(line) && !para.length) {
      const body: string[] = [];
      for (; i < lines.length && (/^ {4}/.test(lines[i]) || !lines[i].trim()); i++) body.push(lines[i].slice(4));
      i--;
      while (body.length && !body.at(-1)!.trim()) body.pop();
      out.push(`<pre>${esc(body.join("\n"))}</pre>`);
      continue;
    }
    if (/^\s*>/.test(line)) {
      flush();
      const body: string[] = [];
      for (; i < lines.length && /^\s*>/.test(lines[i]); i++) body.push(lines[i].replace(/^\s*>\s?/, ""));
      i--;
      out.push(`<blockquote>${mdToHtml(body.join("\n"))}</blockquote>`);
      continue;
    }
    if (/^\s*\|.*\|\s*$/.test(line) && i + 1 < lines.length && /^\s*\|?[\s:|-]+\|?\s*$/.test(lines[i + 1]) && lines[i + 1].includes("-")) {
      flush();
      const cells = (l: string) => l.trim().replace(/^\||\|$/g, "").split("|").map((c) => mdInline(c.trim()));
      const head = cells(line);
      const rows: string[][] = [];
      for (i += 2; i < lines.length && /^\s*\|.*\|\s*$/.test(lines[i]); i++) rows.push(cells(lines[i]));
      i--;
      out.push(`<table><tr>${head.map((c) => `<th>${c}</th>`).join("")}</tr>${rows.map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join("")}</tr>`).join("")}</table>`);
      continue;
    }
    const li = /^(\s*)([-*+]|\d{1,9}[.)])\s+(.*)$/.exec(line);
    if (li) {
      flush();
      // a run of list lines (and their indented continuations) becomes nested lists by indent
      const items: { indent: number; ordered: boolean; text: string }[] = [];
      for (; i < lines.length; i++) {
        const m = /^(\s*)([-*+]|\d{1,9}[.)])\s+(.*)$/.exec(lines[i]);
        if (m) items.push({ indent: m[1].replace(/\t/g, "    ").length, ordered: /\d/.test(m[2]), text: m[3] });
        else if (lines[i].trim() && /^\s{2,}/.test(lines[i]) && items.length) items.at(-1)!.text += " " + lines[i].trim();
        else break;
      }
      i--;
      const stack: { indent: number; tag: string }[] = [];
      const html: string[] = [];
      for (const it of items) {
        const tag = it.ordered ? "ol" : "ul";
        while (stack.length && it.indent < stack.at(-1)!.indent) html.push(`</li></${stack.pop()!.tag}>`);
        if (stack.length && it.indent === stack.at(-1)!.indent && stack.at(-1)!.tag !== tag) html.push(`</li></${stack.pop()!.tag}>`); // a list of the other kind starts
        if (!stack.length || it.indent > stack.at(-1)!.indent) {
          stack.push({ indent: it.indent, tag });
          html.push(`<${tag}><li>`);
        } else html.push("</li><li>");
        const task = /^\[( |x|X)\]\s+(.*)$/.exec(it.text);
        html.push(task ? `${task[1] === " " ? "\u2610" : "\u2611"} ${mdInline(task[2])}` : mdInline(it.text));
      }
      while (stack.length) html.push(`</li></${stack.pop()!.tag}>`);
      out.push(html.join(""));
      continue;
    }
    const img = /^\s*!\[([^\]]*)\]\([^)]*\)\s*$/.exec(line);
    if (img) { flush(); if (img[1]) out.push(`<p><em>${esc(img[1])}</em></p>`); continue; }
    para.push(line.trim());
  }
  flush();
  return out.join("\n");
}

/** Joins a relative path onto the folder of `base` inside a zip ("OEBPS/text/ch1.xhtml" + "../img/a.png" -> "OEBPS/img/a.png").
 * Returns null for anything that leaves the archive or names another scheme. */
export function joinPath(base: string, rel: string): string | null {
  let r: string;
  try { r = decodeURIComponent(rel.split("#")[0].split("?")[0]); } catch { return null; }
  if (!r || /^[a-z][a-z0-9+.-]*:/i.test(r)) return null;
  const parts = r.startsWith("/") ? [] : base.split("/").slice(0, -1);
  for (const p of r.split("/")) {
    if (p === "" || p === ".") continue;
    if (p === "..") { if (!parts.length) return null; parts.pop(); } else parts.push(p);
  }
  return parts.join("/");
}

const attr = (tag: string, name: string) => new RegExp(`\\s${name}\\s*=\\s*("([^"]*)"|'([^']*)')`, "i").exec(tag)?.slice(2).find((x) => x !== undefined);
const unXml = (s: string) => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#(\d+);/g, (_, n: string) => String.fromCodePoint(+n)).replace(/&#x([0-9a-f]+);/gi, (_, n: string) => String.fromCodePoint(parseInt(n, 16))).replace(/&amp;/g, "&");

/** The package document's path, from META-INF/container.xml. */
export function opfPath(containerXml: string): string | null {
  const tag = /<rootfile\b[^>]*>/i.exec(containerXml)?.[0];
  const p = tag && attr(tag, "full-path");
  return p ? unXml(p) : null;
}

export interface EpubPackage { title: string; spine: string[]; media: Map<string, string> }

/** Reading order (spine) as archive paths, the book's title, and each manifest file's media type. */
export function readOpf(opfXml: string, opf: string): EpubPackage {
  const items = new Map<string, { href: string; type: string }>();
  for (const m of opfXml.matchAll(/<item\b[^>]*>/gi)) {
    const id = attr(m[0], "id"), href = attr(m[0], "href"), type = attr(m[0], "media-type") ?? "";
    if (id && href) items.set(id, { href: unXml(href), type });
  }
  const media = new Map<string, string>();
  for (const it of items.values()) { const p = joinPath(opf, it.href); if (p) media.set(p, it.type); }
  const spine: string[] = [];
  for (const m of opfXml.matchAll(/<itemref\b[^>]*>/gi)) {
    if (/linear\s*=\s*["']no["']/i.test(m[0])) continue;
    const it = items.get(attr(m[0], "idref") ?? "");
    const p = it && /x?html|xml/i.test(it.type) ? joinPath(opf, it.href) : null;
    if (p && !spine.includes(p)) spine.push(p);
  }
  const t = /<dc:title\b[^>]*>([\s\S]*?)<\/dc:title>/i.exec(opfXml)?.[1];
  return { title: t ? unXml(t.replace(/<[^>]+>/g, "")).trim() : "", spine, media };
}

/** Collapses white space the way HTML shows it, keeping one space between runs. */
export function tidyRuns(runs: Run[]): Run[] {
  const out: Run[] = [];
  for (const r of runs) {
    const text = r.text.replace(/[\s\u00a0]+/g, (m) => (m.includes("\u00a0") && !/[^\u00a0]/.test(m) ? m : " "));
    if (!text) continue;
    const prev = out.at(-1);
    if (prev && prev.b === r.b && prev.i === r.i && prev.code === r.code && prev.href === r.href) prev.text += text;
    else out.push({ ...r, text });
  }
  if (out.length) { out[0].text = out[0].text.replace(/^ +/, ""); out[out.length - 1].text = out[out.length - 1].text.replace(/ +$/, ""); }
  for (let i = 1; i < out.length; i++) if (out[i - 1].text.endsWith(" ") && out[i].text.startsWith(" ")) out[i].text = out[i].text.slice(1);
  return out.filter((r) => r.text);
}
