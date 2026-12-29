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

export const FLOW_LIMITS = { blocks: 60_000, chars: 3_000_000, images: 300, imageBytes: 60 * 1024 * 1024, tableRows: 20_000, tableCols: 40 };

/** A line break inside a paragraph (Shift+Enter in Word, <br> on a page). */
export const BR = "\u2028";

/** Text of a file somebody saved: by its byte order mark, else by the character set it names in its first lines, else UTF-8, else the
 * old Western European set that Notepad and old pages use. */
export function decodeText(b: Uint8Array): string {
  if (b[0] === 0xff && b[1] === 0xfe) return new TextDecoder("utf-16le").decode(b);
  if (b[0] === 0xfe && b[1] === 0xff) return new TextDecoder("utf-16be").decode(b);
  const head = b.subarray(0, 2048);
  const zeros = [0, 0];
  head.forEach((x, i) => { if (!x) zeros[i & 1]++; });
  if (zeros[0] + zeros[1] > head.length / 4) return new TextDecoder(zeros[1] > zeros[0] ? "utf-16le" : "utf-16be").decode(b);
  const start = new TextDecoder("latin1").decode(head);
  const named = (/^\s*<\?xml[^>]*\sencoding\s*=\s*["']([\w.:-]+)/i.exec(start) ?? /<meta\b[^>]*\bcharset\s*=\s*["']?\s*([\w.:-]+)/i.exec(start))?.[1];
  if (named && !/^utf-?(8|16)/i.test(named)) try { return new TextDecoder(named).decode(b); } catch { /* a name browsers don't know */ }
  try { return new TextDecoder("utf-8", { fatal: true }).decode(b); } catch { return new TextDecoder(named ? "utf-8" : "windows-1252").decode(b); }
}

/** The link targets a PDF may carry: web and mail only. */
export function safeHref(href: string | null | undefined): string | undefined {
  const s = href?.trim();
  if (!s || s.length > 2000) return undefined;
  return /^(https?:\/\/[^\s]+|mailto:[^\s]+)$/i.test(s) ? s : undefined;
}

const ESC: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" };
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ESC[c]);

/** Inline Markdown: `code`, **bold**, *italic* / _italic_, [text](url), ![alt](picture), <https://autolinks>, \\* escapes. Text is escaped first, so no HTML passes through. */
export function mdInline(src: string, refs?: Map<string, string>): string {
  const kept: string[] = [];
  const keep = (html: string) => `\ue000${kept.push(html) - 1}\ue001`;
  let s = src.replace(/[\ue000\ue001]/g, "").replace(/\\([!-/:-@[-`{-~])|(`+)(?!`)([\s\S]*?[^`])\2(?!`)/g, (_, c?: string, _t?: string, code?: string) => keep(c ? esc(c) : `<code>${esc(code!.trim() || code!)}</code>`));
  s = esc(s).replace(/&lt;br\s*\/?&gt;/gi, "<br>");
  s = s.replace(/!\[([^\]]*)\](\([^)]*\)|\[[^\]]*\])/g, (_, alt: string) => (alt ? `<em>${alt}</em>` : ""));
  const link = (t: string, u: string) => { const href = safeHref(u.replace(/\ue000(\d+)\ue001/g, (_, i: string) => kept[+i])); return href ? `<a href="${keep(esc(href))}">${t}</a>` : t; };
  s = s.replace(/\[([^\]]+)\]\(((?:[^()\s]|\([^()\s]*\))+)(?:\s+(?:&quot;.*?&quot;|'[^']*'))?\)/g, (_, t: string, u: string) => link(t, unXml(u)));
  if (refs?.size) s = s.replace(/\[([^\]]+)\](?:\[([^\]]*)\])?/g, (all, t: string, id?: string) => { const u = refs.get((id || t).toLowerCase()); return u ? link(t, u) : all; });
  s = s.replace(/&lt;(https?:\/\/[^\s&]+)&gt;/g, (_, u: string) => { const k = keep(u); return `<a href="${k}">${k}</a>`; });
  s = s.replace(/\*\*\*(?=\S)([^*]*[^*\s])\*\*\*/g, "<strong><em>$1</em></strong>");
  s = s.replace(/\*\*(?=\S)((?:[^*]|\*(?!\*))*?\S)\*\*(?!\*)|(?<!\w)__(?=\S)(.*?\S)__(?!\w)/g, (_, a?: string, b?: string) => `<strong>${a ?? b}</strong>`);
  s = s.replace(/(^|[^*\w])\*([^*\s][^*]*?)\*(?!\w)|(^|[^_\w])_([^_\s][^_]*?)_(?!\w)/g, (_, p1?: string, a?: string, p3?: string, b?: string) => `${p1 ?? p3 ?? ""}<em>${a ?? b}</em>`);
  for (let i = 0; i < 2; i++) s = s.replace(/\ue000(\d+)\ue001/g, (_, n: string) => kept[+n]);
  return s;
}

const LI = /^(\s*)([-*+]|\d{1,9}[.)])\s+(.*)$/;
const HR = /^\s{0,3}([-*_])(\s*\1){2,}\s*$/;
const FENCE = /^\s*(`{3,}(?=[^`]*$)|~{3,})/;
const DELIM = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/;
const DEF = /^ {0,3}\[([^\]^][^\]]*)\]:\s+<?([^\s>]+)>?(?:\s+["'(].*["')])?\s*$/;

/** A plain Markdown reader (CommonMark's common parts): headings, paragraphs, lists (nested by indent), quotes, code fences and
 * indented code, rules, pipe tables, images as their alt text. Output is HTML built only from escaped text. */
export function mdToHtml(md: string, refs = new Map<string, string>(), depth = 0): string {
  const lines = md.replace(/^\ufeff/, "").replace(/\r\n?/g, "\n").replace(/^---\n[\w-]+:[\s\S]*?\n(---|\.\.\.)[ \t]*(\n|$)/, "") // settings at the top (front matter) aren't text
    .split("\n").map((l) => l.replace(/^[ \t]*\t/, (t) => t.replace(/ {0,3}\t/g, "    ")));
  for (const l of lines) { const d = DEF.exec(l); if (d && !refs.has(d[1].toLowerCase())) refs.set(d[1].toLowerCase(), d[2]); }
  const inl = (s: string) => mdInline(s, refs);
  const out: string[] = [];
  let para: string[] = [];
  const text = () => para.join(" ").replace(/<br>$/, "");
  const flush = () => { if (para.length) out.push(`<p>${inl(text())}</p>`); para = []; };
  const soft = (l: string) => l.trim().replace(/\\$/, "") + (/( {2}|\\)$/.test(l) ? "<br>" : ""); // two spaces or a backslash at the end: a new line
  const tableAt = (i: number) => lines[i].includes("|") && i + 1 < lines.length && lines[i + 1].includes("|") && DELIM.test(lines[i + 1]);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const fence = FENCE.exec(line);
    if (fence) {
      flush();
      const body: string[] = [], pad = line.length - line.trimStart().length;
      const end = (l: string) => { const t = l.trim(); return t.length >= fence[1].length && [...t].every((c) => c === fence[1][0]); };
      for (i++; i < lines.length && !end(lines[i]); i++) body.push(lines[i].slice(Math.min(pad, lines[i].length - lines[i].trimStart().length)));
      out.push(`<pre>${esc(body.join("\n"))}</pre>`);
      continue;
    }
    if (/^\s*<!--/.test(line)) { flush(); while (i < lines.length && !lines[i].includes("-->")) i++; continue; }
    if (!line.trim()) { flush(); continue; }
    if (DEF.test(line) && !para.length) continue;
    const h = /^\s{0,3}(#{1,6})\s+(.*?)(\s+#+)?\s*$/.exec(line);
    if (h) { flush(); const n = Math.min(h[1].length, 4); out.push(`<h${n}>${inl(h[2])}</h${n}>`); continue; }
    const under = para.length && /^\s{0,3}(=+|-+)\s*$/.exec(line);
    if (under) { const n = under[1][0] === "=" ? 1 : 2; out.push(`<h${n}>${inl(text())}</h${n}>`); para = []; continue; }
    if (HR.test(line)) { flush(); out.push("<hr>"); continue; }
    if (/^ {4,}\S/.test(line) && !para.length) {
      const body: string[] = [];
      for (; i < lines.length && (/^ {4}/.test(lines[i]) || !lines[i].trim()); i++) body.push(lines[i].slice(4));
      i--;
      while (body.length && !body.at(-1)!.trim()) body.pop();
      out.push(`<pre>${esc(body.join("\n"))}</pre>`);
      continue;
    }
    if (depth < 20 && /^\s*>/.test(line)) {
      flush();
      const body: string[] = [];
      for (; i < lines.length && /^\s*>/.test(lines[i]); i++) body.push(lines[i].replace(/^\s*>\s?/, ""));
      i--;
      out.push(`<blockquote>${mdToHtml(body.join("\n"), refs, depth + 1)}</blockquote>`);
      continue;
    }
    if (tableAt(i)) {
      flush();
      const cells = (l: string) => l.trim().replace(/^\||(?<!\\)\|$/g, "").split(/(?<!\\)\|/).map((c) => inl(c.trim().replace(/\\\|/g, "|")));
      const head = cells(line);
      const rows: string[][] = [];
      for (i += 2; i < lines.length && lines[i].includes("|"); i++) rows.push(cells(lines[i]));
      i--;
      out.push(`<table><tr>${head.map((c) => `<th>${c}</th>`).join("")}</tr>${rows.map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join("")}</tr>`).join("")}</table>`);
      continue;
    }
    const li = LI.exec(line);
    if (li && !(para.length && /\d/.test(li[2]) && parseInt(li[2]) !== 1)) { // "…in\n1995. Then" goes on with its paragraph
      flush();
      // a run of list lines (with blank lines between them and their continuations) becomes nested lists by indent
      const items: { indent: number; start: number; text: string }[] = [];
      let gap = false;
      for (; i < lines.length; i++) {
        const l = lines[i];
        if (!l.trim()) { gap = true; continue; }
        const m = HR.test(l) || FENCE.test(l) ? null : LI.exec(l);
        if (m) items.push({ indent: m[1].length, start: /\d/.test(m[2]) ? parseInt(m[2]) : -1, text: soft(m[3]) });
        else if (HR.test(l) || FENCE.test(l) || tableAt(i) || /^\s*(#{1,6}\s|>|<!--)/.test(l) || (gap && !/^\s{2,}/.test(l))) break;
        else items.at(-1)!.text += (gap ? "<br>" : " ") + soft(l);
        gap = false;
      }
      i--;
      const stack: { indent: number; tag: string }[] = [];
      const html: string[] = [];
      for (const it of items) {
        const tag = it.start >= 0 ? "ol" : "ul";
        while (stack.length > 1 && it.indent < stack.at(-1)!.indent) html.push(`</li></${stack.pop()!.tag}>`);
        if (stack.length && it.indent <= stack.at(-1)!.indent && stack.at(-1)!.tag !== tag) html.push(`</li></${stack.pop()!.tag}>`); // a list of the other kind starts
        if (!stack.length || it.indent > stack.at(-1)!.indent) {
          stack.push({ indent: it.indent, tag });
          html.push(`<${tag}${it.start > 1 || it.start === 0 ? ` start="${it.start}"` : ""}><li>`);
        } else html.push("</li><li>");
        const task = /^\[( |x|X)\]\s+(.*)$/.exec(it.text);
        html.push(task ? `${task[1] === " " ? "\u2610" : "\u2611"} ${inl(task[2].replace(/<br>$/, ""))}` : inl(it.text.replace(/<br>$/, "")));
      }
      while (stack.length) html.push(`</li></${stack.pop()!.tag}>`);
      out.push(html.join(""));
      continue;
    }
    para.push(soft(line));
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
const chr = (n: number) => (n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : "");
const unXml = (s: string) => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#(\d+);/g, (_, n: string) => chr(+n)).replace(/&#x([0-9a-f]+);/gi, (_, n: string) => chr(parseInt(n, 16))).replace(/&amp;/g, "&");

/** The package document's path, from META-INF/container.xml. */
export function opfPath(containerXml: string): string | null {
  const tag = /<(?:\w+:)?rootfile\b[^>]*>/i.exec(containerXml)?.[0];
  const p = tag && attr(tag, "full-path");
  return p ? unXml(p) : null;
}

export interface EpubPackage { title: string; spine: string[]; media: Map<string, string> }

/** Reading order (spine) as archive paths, the book's title, and each manifest file's media type. */
export function readOpf(opfXml: string, opf: string): EpubPackage {
  const items = new Map<string, { href: string; type: string }>();
  for (const m of opfXml.matchAll(/<(?:\w+:)?item\b[^>]*>/gi)) {
    const id = attr(m[0], "id"), href = attr(m[0], "href"), type = attr(m[0], "media-type") ?? "";
    if (id && href) items.set(id, { href: unXml(href), type });
  }
  const media = new Map<string, string>();
  for (const it of items.values()) { const p = joinPath(opf, it.href); if (p) media.set(p, it.type); }
  const spine: string[] = [];
  for (const m of opfXml.matchAll(/<(?:\w+:)?itemref\b[^>]*>/gi)) {
    if (/linear\s*=\s*["']no["']/i.test(m[0])) continue;
    const it = items.get(attr(m[0], "idref") ?? "");
    const p = it && /x?html|xml/i.test(it.type) ? joinPath(opf, it.href) : null;
    if (p && !spine.includes(p)) spine.push(p);
  }
  const t = /<dc:title\b[^>]*>([\s\S]*?)<\/dc:title>/i.exec(opfXml)?.[1];
  return { title: t ? unXml(t.replace(/<[^>]+>/g, "")).trim() : "", spine, media };
}

/** Collapses white space the way HTML shows it, keeping one space between runs and the line breaks (BR) inside a paragraph. */
export function tidyRuns(runs: Run[]): Run[] {
  const out: Run[] = [];
  for (const r of runs) {
    const text = r.text.replace(/[^\S\u2028]+/g, (m) => (m.includes("\u00a0") && !/[^\u00a0]/.test(m) ? m : " ")).replace(/ *\u2028 */g, BR);
    if (!text) continue;
    const prev = out.at(-1);
    if (prev && prev.b === r.b && prev.i === r.i && prev.code === r.code && prev.href === r.href) prev.text += text;
    else out.push({ ...r, text });
  }
  for (let i = 1; i < out.length; i++) {
    if (/[ \u2028]$/.test(out[i - 1].text) && out[i].text.startsWith(" ")) out[i].text = out[i].text.slice(1);
    if (out[i].text.startsWith(BR)) out[i - 1].text = out[i - 1].text.replace(/ $/, "");
  }
  while (out.length && !(out[0].text = out[0].text.replace(/^[ \u2028]+/, ""))) out.shift();
  while (out.length && !(out[out.length - 1].text = out[out.length - 1].text.replace(/[ \u2028]+$/, ""))) out.pop();
  return out.filter((r) => r.text);
}
