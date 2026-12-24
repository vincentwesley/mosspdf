// Trusted Types: the header sets `require-trusted-types-for 'script'` + `trusted-types mosspdf`.
// Two sinks use this one policy: worker and service-worker URLs (same-origin only), and DOMParser, which Document to PDF uses to read
// an HTML or EPUB file. DOMParser makes an inert document (no scripts run, nothing loads), and the policy's createHTML works only
// inside `inertDocument`, so no other code can turn text into HTML through it.
interface Policy { createScriptURL(u: string): string; createHTML(s: string): string }
interface TT { createPolicy(name: string, rules: Policy): Policy }
const tt = (globalThis as unknown as { trustedTypes?: TT }).trustedTypes;
let parsing = false;
const policy = tt?.createPolicy("mosspdf", {
  createScriptURL(u) {
    const url = new URL(u, location.href);
    if (url.origin !== location.origin) throw new TypeError("Only scripts from this site can be loaded.");
    return url.href;
  },
  createHTML(s) {
    if (!parsing) throw new TypeError("HTML is only read into an inert document here.");
    return s;
  },
});
export const scriptUrl = (u: string): string => (policy ? policy.createScriptURL(u) : u);

/** Parses untrusted HTML or XHTML into a document that runs no scripts and loads nothing (never attach its nodes to the page). */
export function inertDocument(text: string, type: DOMParserSupportedType): Document {
  // event handler attributes never run in such a document, but the browser still reports each one against the page's CSP:
  // rename them inside tags first (text and <pre> code are untouched, their < is escaped)
  const quiet = text.replace(/<[a-zA-Z][^>]*>/g, (tag) => tag.replace(/(\s)on([a-z]+\s*=)/gi, "$1data-off-$2"));
  parsing = true;
  try { return new DOMParser().parseFromString(policy ? policy.createHTML(quiet) : quiet, type); } finally { parsing = false; }
}
