import "./core/netlog"; // start observing requests as early as possible
import "./style.css";
import "./credits/credits.js";
import { cadRpc, dxfPage, ifcPage, ifcRpc } from "./core/engines";
import { applyTheme, nextTheme, type Theme } from "./theme";
import { bootAndSeal, registerEngine, seal } from "./core/seal";
import { netlog } from "./core/netlog";
import { badgeShort, badgeText, VERSION } from "./ui/privacy";
import { store as files } from "./core/store";
import { homeView } from "./ui/home";
import { toolById } from "./tools";
import { resolveAlias } from "./tools/aliases";
import type { ToolDef } from "./tools/types";
import { live, MOD } from "./ui/dom";
import { initGlobalIntake } from "./ui/dropzone";
import { initInstall } from "./ui/install";
import { routeOf } from "./core/ocrlangs";
import { rememberHandle, type FileHandle } from "./core/handles";

const KEY = "theme";
const store = {
  get: (): Theme => {
    try {
      return localStorage.getItem(KEY) === "light" ? "light" : "dark";
    } catch {
      return "dark";
    }
  },
  set: (t: Theme) => {
    try {
      localStorage.setItem(KEY, t);
    } catch {
      /* storage blocked: theme just won't persist */
    }
  },
};

const btn = document.querySelector<HTMLButtonElement>("#theme")!;
function sync(t: Theme): void {
  applyTheme(t);
  btn.setAttribute("aria-pressed", String(t === "light"));
}
sync(store.get());
btn.addEventListener("click", () => {
  const t = nextTheme(store.get());
  store.set(t);
  sync(t);
});

// ---- header menu (native popover) ----
const menu = document.querySelector<HTMLElement>("#menu")!;
menu.addEventListener("click", (e) => { if ((e.target as HTMLElement).closest("button, a")) menu.hidePopover?.(); });

// ---- seal badge + privacy dialog ----
document.querySelector<HTMLElement>("#app-version")!.textContent = VERSION;
document.body.append(live);
const badge = document.querySelector<HTMLButtonElement>("#seal-badge")!;
const paintBadge = () => {
  document.querySelector("#seal-text")!.textContent = badgeShort();
  document.querySelector("#seal-sr")!.textContent = badgeText();
  badge.dataset.state = seal.status;
};
seal.subscribe(paintBadge);
netlog.subscribe(paintBadge);

/** Plain pages (no tool): privacy, terms, the CAD & BIM page and the DXF and IFC to PDF loaders. They ship in the extras chunk below. */
const PAGES = ["privacy", "terms", "cad", "dxf-to-pdf", "ifc-to-pdf"];

// ---- dialogs, pages and the command palette: one lazy chunk, imported before the seal (an engine entry below) ----
type Overlay = { dialog: HTMLDialogElement; open: (opener: HTMLElement) => void };
let privacy: Overlay, settings: Overlay, palette: { open(opener?: HTMLElement): void };
let pages: { privacyPage: typeof import("./ui/privacy-ui").privacyPage; termsPage: typeof import("./ui/privacy-ui").termsPage; cadPage: typeof import("./ui/cad-hub").cadPage; converterLoader: typeof import("./ui/cad-hub").converterLoader } | undefined;
const searchBtn = document.querySelector<HTMLButtonElement>("#palette-btn")!;
searchBtn.querySelector("kbd")!.textContent = `${MOD} K`;
const extrasReady = Promise.all([import("./ui/privacy-ui"), import("./ui/settings"), import("./ui/palette"), import("./ui/cad-hub"), import("./brand/logo-resize")]).then(([p, s, k, c]) => {
  privacy = p.privacyDialog(); settings = s.settingsDialog();
  document.body.append(privacy.dialog, settings.dialog);
  pages = { privacyPage: p.privacyPage, termsPage: p.termsPage, cadPage: c.cadPage, converterLoader: c.converterLoader };
  if (PAGES.includes(routeOf(location.hash))) render(); // opened by link before the chunk landed
  palette = k.initPalette({ switchTheme: () => btn.click(), openPrivacy: (o) => privacy.open(o), openSettings: (o) => settings.open(o) });
});
const whenReady = (f: () => void) => void extrasReady.then(f); // a click before the chunk lands waits for it
badge.addEventListener("click", () => whenReady(() => privacy.open(badge)));
addEventListener("mosspdf:open-settings", () => whenReady(() => settings.open((document.activeElement as HTMLElement | null) ?? document.body))); // e.g. the CJK hint inside a tool
document.querySelector<HTMLElement>("#menu-settings")!.addEventListener("click", () => whenReady(() => settings.open(document.querySelector<HTMLElement>("#menu-btn")!))); // the menu item hides with its popover, so focus returns to the ⋯ button
searchBtn.addEventListener("click", () => whenReady(() => palette.open(searchBtn)));

// ---- router ----
const app = document.querySelector<HTMLElement>("#app")!;
let current: { destroy: () => void } | null = null;
initGlobalIntake();
initInstall(menu);

// D25: tool code is one chunk, imported before the seal (an engine entry) so nothing loads afterwards.
let defs: Map<string, ToolDef> | undefined;
let workspace: typeof import("./tools/all").workspace;
let benchBar: (() => HTMLElement) | undefined;
let trySample: typeof import("./tools/all").trySample;
const toolsReady = Promise.all([import("./tools/all"), import("./ui/benchbar")]).then(([m, b]) => {
  defs = m.defs;
  workspace = m.workspace;
  benchBar = b.benchBar;
  trySample = m.trySample;
  const r = routeOf(location.hash); // saved workflows were not known when home or their own route first drew
  if ((m.SAVED.length && (!r || m.SAVED.includes(r))) || (!r && files.files.length)) render(); // home also redraws when files arrived first: the bench bar ships with the tools
});
registerEngine({ name: "tools", load: () => Promise.all([toolsReady, extrasReady]).then(() => undefined), first: true });

function resolve(): { el: HTMLElement; destroy: () => void } {
  const route = routeOf(location.hash);
  const view = (v: string, r: { el: HTMLElement; destroy: () => void }) => { document.body.dataset.view = v; return r; }; // the credits card shows on home only (shell.css)
  if (pages && route === "privacy") return view("page", pages.privacyPage());
  if (pages && route === "terms") return view("page", pages.termsPage());
  if (pages && route === "cad") return view("page", pages.cadPage((h) => { location.hash = h; }));
  if (route === "dxf-to-pdf" && cadRpc && dxfPage) return view("page", dxfPage(cadRpc));
  if (pages && route === "dxf-to-pdf") return view("page", pages.converterLoader("dxf"));
  if (route === "ifc-to-pdf" && ifcRpc && ifcPage) return view("page", ifcPage(ifcRpc));
  if (pages && route === "ifc-to-pdf") return view("page", pages.converterLoader("ifc"));
  const tool = defs?.get(route);
  if (tool) return view("tool", workspace(tool));
  return view("home", homeView((h) => { location.hash = h; }, { get defs() { return defs; }, get benchBar() { return benchBar; }, sample: () => void toolsReady.then(() => trySample("home")) })); // getters: the tool chunk may land after home first draws
}

let first = true;
function render(): void {
  // Old tool links (#/pdf-to-word, #/protect) become the merged tool plus preset, replacing the history entry.
  const raw = location.hash.replace(/^#\/?/, "");
  const to = raw ? resolveAlias(raw) : raw;
  if (to !== raw) history.replaceState(null, "", `#/${to}`);
  if (!defs && toolById(routeOf(location.hash))) { void toolsReady.then(render, () => { location.hash = "#/"; }); return; } // on failure the tool code is missing: show home (the seal badge reports the failure)
  const swap = () => {
    current?.destroy();
    const v = resolve();
    current = v;
    app.replaceChildren(v.el);
    const h1 = app.querySelector<HTMLElement>("h1");
    document.title = h1 && location.hash.length > 2 ? `${h1.textContent} · MossPDF` : "MossPDF";
    if (!first) { scrollTo(0, 0); h1?.focus({ preventScroll: true }); }
    first = false;
  };
  if ("startViewTransition" in document && !matchMedia("(prefers-reduced-motion: reduce)").matches && !first) {
    // A newer navigation skips the running transition; its promises then reject with AbortError, which is harmless.
    const vt = (document as Document & { startViewTransition(f: () => void): { ready: Promise<void>; finished: Promise<void>; updateCallbackDone: Promise<void> } }).startViewTransition(swap);
    for (const p of [vt.ready, vt.finished, vt.updateCallbackDone]) p.catch(() => undefined);
  } else swap();
}
addEventListener("hashchange", render);
addEventListener("mosspdf:cad-ready", () => { if (["dxf-to-pdf", "ifc-to-pdf"].includes(routeOf(location.hash))) render(); }); // a converter landed after its loader drew

// Files opened from the operating system (manifest file_handlers): load them, then show the home workbench.
interface LaunchParams { files?: FileHandle[] }
const lq = (window as unknown as { launchQueue?: { setConsumer(f: (p: LaunchParams) => void): void } }).launchQueue;
lq?.setConsumer((p) => {
  void Promise.all((p.files ?? []).map(async (hd) => { const f = await hd.getFile(); rememberHandle(f, hd); return f; })).then((list) => {
    if (!list.length) return;
    void files.add(list, "any");
    if (location.hash.length > 2) location.hash = "#/";
  }).catch(() => undefined);
});
render();

void bootAndSeal();
