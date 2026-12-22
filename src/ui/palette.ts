// Command palette (Ctrl/Cmd+K or "/") and the shortcuts list ("?"). Native <dialog>; the search box is an ARIA 1.2 combobox over a listbox.
// Global keys also dispatch two window events for the workbench to answer (workspace/benchbar listen with addEventListener):
//   "mosspdf:save"  (Ctrl/Cmd+S, even in a text field; the browser's own save-page is suppressed): download the current result, if any.
//   "mosspdf:undo"  (Ctrl/Cmd+Z when focus is not in a text field): undo the last step of the working file.
// Esc outside any dialog or field, when nothing handled it (event not default-prevented), goes back to home from a tool.
import { store } from "../core/store";
import { scoreTool } from "../core/toolsearch";
import { CATALOG } from "../tools";
import { h, MOD } from "./dom";
import { dlg } from "./dialog";
import { toolBox } from "./toolicons";
import { toast } from "./toast";

interface Cmd { id: string; label: string; hint: string; blurb: string; run: () => void }
export interface PaletteActions { switchTheme(): void; openPrivacy(opener: HTMLElement): void; openSettings(opener: HTMLElement): void }


const typing = (t: EventTarget | null) => t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));

export function initPalette(act: PaletteActions): { open(opener?: HTMLElement): void } {
  let opener: HTMLElement | null = null;
  let skipRefocus = false;
  let shown: Cmd[] = [];
  let active = 0;

  const go = (id: string) => () => { skipRefocus = true; location.hash = `#/${id}`; };
  const toolCmds = () => CATALOG.flatMap((g) => g.tools.map((t): Cmd => ({ id: `tool-${t.id}`, label: t.title, hint: g.name, blurb: `${t.blurb} ${g.name} ${t.aka?.join(" ") ?? ""}`, run: go(t.id) })));
  const cmds: Cmd[] = [
    { id: "cmd-theme", label: "Switch theme", hint: "Command", blurb: "dark light appearance", run: () => act.switchTheme() },
    { id: "cmd-privacy", label: "Privacy log", hint: "Command", blurb: "requests seal network", run: () => { skipRefocus = true; act.openPrivacy(opener ?? document.body); } },
    { id: "cmd-settings", label: "Settings", hint: "Command", blurb: "chinese japanese korean cjk producer remembered options", run: () => { skipRefocus = true; act.openSettings(opener ?? document.body); } },
    { id: "cmd-cad", label: "CAD & BIM", hint: "Page", blurb: "cad bim dxf dwg autocad revit rvt rfa ifc step stl drawing model architecture", run: go("cad") },
    { id: "cmd-dxf", label: "DXF to PDF", hint: "Page", blurb: "dxf cad drawing autocad plan sheet scale layers convert", run: go("dxf-to-pdf") },
    { id: "cmd-ifc", label: "IFC to PDF", hint: "Page", blurb: "ifc bim building model revit archicad floor plan storey rooms areas convert", run: go("ifc-to-pdf") },
    { id: "cmd-help", label: "Help", hint: "Command", blurb: "faq questions offline limits browsers", run: () => { location.href = "/help/"; } },
    { id: "cmd-clear", label: "Clear all files", hint: "Command", blurb: "remove delete files", run: () => {
      const snap = store.files.slice();
      store.clear();
      if (snap.length) toast(snap.length === 1 ? `Cleared ${snap[0].name}.` : `Cleared ${snap.length} files.`, { label: "Undo", run: () => store.restore(snap) });
    } },
  ];
  const all = () => [...toolCmds(), ...cmds];

  const list = h("ul", { class: "pal__list", id: "pal-list", attrs: { role: "listbox", "aria-label": "Tools and commands", "data-testid": "palette-list" } });
  const none = h("p", { class: "pal__none", text: "Nothing matches. Try a different word, like merge or compress.", hidden: true, attrs: { role: "status", "data-testid": "palette-none" } });
  const input = h("input", { class: "hs-input", id: "pal-q", type: "text", attrs: { role: "combobox", "aria-label": "Search tools and commands", "aria-controls": "pal-list", "aria-expanded": "true", "aria-autocomplete": "list", autocomplete: "off", spellcheck: "false", "data-testid": "palette-input" } });
  const keysNote = h("p", { class: "pal__keys", attrs: { "aria-hidden": "true" } }, h("kbd", { text: "↑" }), h("kbd", { text: "↓" }), " move ", h("kbd", { text: "Enter" }), " open ", h("kbd", { text: "Esc" }), " close");
  const dialog = dlg("Search tools", "pal-h", "palette", "pal", input, list, none, keysNote);

  const mark = () => {
    [...list.children].forEach((li, i) => li.setAttribute("aria-selected", String(i === active)));
    const cur = list.children[active] as HTMLElement | undefined;
    if (cur) { input.setAttribute("aria-activedescendant", cur.id); cur.scrollIntoView({ block: "nearest" }); } else input.removeAttribute("aria-activedescendant");
  };
  const render = () => {
    const q = input.value;
    shown = q.trim()
      ? all().map((c) => ({ c, s: scoreTool({ title: c.label, blurb: c.blurb, group: c.hint as never }, q) })).filter((x) => x.s).sort((a, b) => b.s - a.s).map((x) => x.c)
      : all();
    active = 0;
    list.replaceChildren(...shown.map((c, i) => h("li", { class: "pal__opt", id: `pal-o-${i}`, attrs: { role: "option", "data-testid": "palette-option", "data-id": c.id }, on: { click: () => pick(c) } },
      c.id.startsWith("tool-") ? toolBox(c.id.slice(5)) : h("span", { class: "ibox ibox--blank" }), h("span", { class: "pal__label", text: c.label }), h("span", { class: "pal__hint", text: c.hint }))));
    list.hidden = !shown.length;
    input.setAttribute("aria-expanded", String(!list.hidden));
    none.hidden = !!shown.length;
    mark();
  };
  const pick = (c: Cmd) => { dialog.close(); c.run(); };

  input.addEventListener("input", render);
  input.addEventListener("keydown", (e) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (shown.length) { active = (active + (e.key === "ArrowDown" ? 1 : shown.length - 1)) % shown.length; mark(); }
    } else if (e.key === "Enter" && shown[active]) { e.preventDefault(); pick(shown[active]); }
  });
  dialog.addEventListener("close", () => { if (!skipRefocus && opener?.isConnected) opener.focus(); skipRefocus = false; });

  // ---- shortcuts list ----
  const rows: [string[], string][] = [
    [[MOD, "K"], "Search tools and commands"], [["/"], "Search tools and commands"], [["?"], "Show this list"], [["Esc"], "Close a preview or dialog, or go back home"],
    [[MOD, "S"], "Download the current result"], [[MOD, "Z"], "Undo the last step"], [[MOD, "A"], "Select every page (page grids)"],
    [["R"], "Turn the selected or focused page right; Shift+R turns left (page grids)"], [["Space"], "Preview the focused page (page grids)"],
    [["↑", "↓"], "Move through search results"], [["Enter"], "Open the chosen result"],
    [["Alt", "← →"], "Move the focused page (page grids)"], [["Delete"], "Remove the focused page (page grids)"], [["Enter"], "Select the focused page"],
  ];
  const keys = h("dl", { class: "keys", attrs: { "data-testid": "shortcut-list" } }, ...rows.flatMap(([k, d]) => [
    h("dt", {}, ...k.flatMap((x, i) => [i ? " + " : "", h("kbd", { text: x })])), h("dd", { text: d })]));
  const help = dlg("Keyboard shortcuts", "kbd-h", "shortcuts", "kbdlg", keys);
  help.addEventListener("close", () => { if (opener?.isConnected) opener.focus(); });
  document.body.append(dialog, help);

  const open = (from?: HTMLElement) => {
    opener = from ?? (document.activeElement as HTMLElement | null);
    input.value = "";
    render();
    dialog.showModal();
    input.focus();
  };
  const dialogOpen = () => !!document.querySelector("dialog[open]");
  /** Esc goes home only from the page itself (body, the view heading or the main area), never from a control, selection mode or an open overlay. */
  const atRest = () => {
    const a = document.activeElement;
    return (!a || a === document.body || a.id === "app" || a.matches("h1")) && !document.querySelector("[data-testid=pg-select-mode][aria-pressed=true]");
  };
  addEventListener("keydown", (e) => {
    const mod = (e.ctrlKey || e.metaKey) && !e.altKey;
    const k = e.key.toLowerCase();
    if (mod && k === "k") {
      e.preventDefault();
      if (dialog.open) dialog.close();
      else if (!dialogOpen()) open();
    } else if (k === "/" && !mod && !typing(e.target) && !dialogOpen()) {
      e.preventDefault();
      open();
    } else if (e.key === "?" && !mod && !typing(e.target) && !dialogOpen()) {
      e.preventDefault();
      opener = document.activeElement as HTMLElement | null;
      help.showModal();
      help.querySelector<HTMLElement>("#kbd-h")?.focus();
    } else if (mod && k === "s" && !e.shiftKey) {
      e.preventDefault();
      if (!dialogOpen()) dispatchEvent(new CustomEvent("mosspdf:save"));
    } else if (mod && k === "z" && !e.shiftKey && !e.defaultPrevented && !typing(e.target) && !dialogOpen()) {
      e.preventDefault();
      dispatchEvent(new CustomEvent("mosspdf:undo"));
    } else if (e.key === "Escape" && !e.defaultPrevented && !typing(e.target) && !dialogOpen() && !document.querySelector(":popover-open") && atRest() && location.hash.length > 2) {
      location.hash = "#/";
    }
  });
  return { open };
}
