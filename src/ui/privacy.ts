import { netlog, type NetEntry } from "../core/netlog";
import { seal } from "../core/seal";
import { h } from "./dom";
import { dlg } from "./dialog";

export const VERSION = __APP_VERSION__;

export function badgeText(): string {
  if (seal.status === "sealed") {
    const after = netlog.after();
    const n = after.filter((e) => !e.blocked).length;
    const b = after.length - n;
    return `Sealed · ${n} ${n === 1 ? "request" : "requests"}${b ? ` · ${b} blocked` : ""}`;
  }
  return seal.status === "failed" ? "Not sealed" : "Getting ready…";
}

/** The visible seal label: calm and short. The full text (badgeText) stays as the accessible name. */
export function badgeShort(): string {
  if (seal.status === "sealed") {
    const n = netlog.after().filter((e) => !e.blocked).length;
    return n ? `${n} ${n === 1 ? "request" : "requests"}` : "Private";
  }
  return seal.status === "failed" ? "Not sealed" : "Getting ready…";
}

const short = (u: string) => { try { const x = new URL(u); return x.origin === location.origin ? x.pathname : x.href; } catch { return u; } };

/** The how-to-check steps, shared by the dialog and the privacy page. */
export function howToCheck(): HTMLElement {
  return h("ol", { class: "steps" },
    h("li", { text: "Open your browser's developer tools (F12) and choose the Network tab. Reload, then add a file and run a tool. Nothing new appears." }),
    h("li", { text: "Turn on airplane mode, or go offline in the Network tab, and keep working. The tools still run." }),
    h("li", { text: "Look at the page's response headers. The Content-Security-Policy only allows this site, and after loading the page locks itself down further." }));
}

export function privacyDialog(): { dialog: HTMLDialogElement; open: (opener: HTMLElement) => void } {
  const rows = h("tbody");
  const summary = h("p", { class: "pv__sum", attrs: { "data-testid": "seal-summary", role: "status" } });
  const table = h("div", { class: "pv__tablewrap", attrs: { tabindex: 0, role: "region", "aria-label": "Requests since page load" } },
    h("table", { class: "pv__table", attrs: { "data-testid": "request-log" } },
      h("thead", {}, h("tr", {}, ...["Request", "Result"].map((t) => h("th", { text: t, attrs: { scope: "col" } })))), rows));
  let opener: HTMLElement | null = null;

  const render = () => {
    const sealed = seal.status === "sealed";
    const after = netlog.after();
    summary.textContent = sealed
      ? `This page has made ${after.filter((e) => !e.blocked).length} requests since it loaded.${after.some((e) => e.blocked) ? ` The browser blocked ${after.filter((e) => e.blocked).length} more.` : ""}`
      : seal.status === "failed" ? `The page could not seal itself (${seal.error}). The site's own security policy still only allows this site.` : "Getting ready. Loading the PDF engines, then the page locks down.";
    const all = netlog.all();
    rows.replaceChildren(...(all.length ? all : [{ url: "", blocked: false, t: 0 } as NetEntry]).map((e) => {
      if (!e.url) return h("tr", {}, h("td", { text: "No requests recorded yet.", attrs: { colspan: 2 } }));
      const phase = netlog.sealPerf !== null && e.t >= netlog.sealPerf ? "after seal" : "before seal";
      return h("tr", { class: phase === "after seal" ? "is-after" : "" },
        h("td", {}, h("span", { class: "mono", text: short(e.url) }), h("small", { class: "pv__when", text: `${phase}, ${(e.t / 1000).toFixed(1)}s` })),
        h("td", { text: e.blocked ? `blocked (${e.directive})` : "ok" }));
    }));
  };

  const dialog = dlg("Your files stay here", "pv-h", "privacy-dialog", "pv",
    h("p", { class: "pv__lead", text: "Nothing you open is uploaded." }),
    summary,
    h("p", { class: "pv__sum pv__sum--quiet", text: "MossPDF loads its engines first, then seals the page: the browser blocks every request after that. There are no accounts, cookies or analytics." }),
    h("details", { class: "pv__more", attrs: { open: true } }, h("summary", { text: "Request log" }), table,
      h("p", { class: "pv__note", text: "Engines you chose (OCR, the optional Chinese, Japanese, Korean text font) load before the seal and show here as before seal." })),
    h("details", { class: "pv__more" }, h("summary", { text: "Check it yourself" }), howToCheck()),
    h("p", { class: "pv__foot" }, h("a", { href: "#/privacy", text: "Privacy page", on: { click: () => { dialog.close(); } } }), " · ", h("a", { href: "#/terms", text: "Terms", on: { click: () => { dialog.close(); } } }), ` · Version ${VERSION}`));

  dialog.addEventListener("close", () => { unsub(); opener?.focus(); });
  let unsub = () => undefined as void;
  return {
    dialog,
    open(o) {
      opener = o;
      render();
      unsub = netlog.subscribe(render);
      const u2 = seal.subscribe(render);
      const prev = unsub;
      unsub = () => { prev(); u2(); };
      dialog.showModal();
      dialog.querySelector<HTMLElement>("#pv-h")?.focus();
    },
  };
}

export function privacyPage(): { el: HTMLElement; destroy: () => void } {
  return {
    destroy: () => undefined,
    el: h("div", { class: "view prose" },
      h("h1", { text: "Privacy", attrs: { tabindex: -1, "data-testid": "view-heading" } }),
      h("p", { text: "MossPDF is a set of PDF tools that run entirely in your browser. Your files are opened, changed and saved on your own device." }),
      h("h2", { text: "What MossPDF does not do" }),
      h("ul", {}, ...["Upload your files or send them anywhere.", "Use analytics, trackers or advertising.", "Set cookies or ask you to make an account.", "Make any network request after the page has loaded and sealed itself."].map((t) => h("li", { text: t }))),
      h("h2", { text: "What it stores" }),
      h("p", { text: "Your files stay in memory until you remove them or close the tab. Signatures and initials are never stored unless you tick Keep on this device while making one. Then the picture is saved only in this browser on this device, never uploaded, and you can forget it any time from the Sign tool. Your theme, logo size, recently used tools, the OCR languages you chose, which Chinese, Japanese, Korean text font is on, a small counter for the logo tip, the last options you used in each tool and your Settings choices are saved in this browser. The offline copy of the app is stored by your browser so MossPDF works without a connection." }),
      h("h2", { text: "Hosting" }),
      h("p", { text: "Cloudflare serves the app's files. Like any web host, it keeps standard request logs (such as IP address and browser type) when the page loads. Those logs never contain your files, because your files are never sent." }),
      h("h2", { text: "How to check" }),
      howToCheck(),
      h("p", {}, "The ", h("strong", { text: "Private" }), " badge at the top lists the requests this page made that the browser reports. The engine workers have no network access at all. The code is open source on ",
        h("a", { href: "https://github.com/vincentwesley/mosspdf", text: "GitHub", attrs: { target: "_blank", rel: "noopener" } }), "."),
      h("p", {}, h("a", { href: "#/terms", text: "Terms of use", attrs: { "data-testid": "terms-link" } }), ".")),
  };
}

export function termsPage(): { el: HTMLElement; destroy: () => void } {
  return {
    destroy: () => undefined,
    el: h("div", { class: "view prose" },
      h("h1", { text: "Terms", attrs: { tabindex: -1, "data-testid": "view-heading" } }),
      h("p", {}, "MossPDF is free and provided as is, without warranty of any kind. Check every result before you rely on it or share it, especially redactions, signatures and accessibility results. To the extent the law allows, the author is not liable for any loss from using this site. Open-source licences: ", h("a", { href: "/licences.txt", text: "licences.txt" }), ".")),
  };
}
