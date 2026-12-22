import { h } from "./dom";

interface InstallEvent extends Event { prompt(): Promise<unknown> }

/** Chromium only: adds "Install app" to the header menu when the browser offers it (no modal, no banner). iOS never fires the event. */
export function initInstall(menu: HTMLElement): void {
  try { if (matchMedia("(display-mode: standalone)").matches) return; } catch { /* still offer */ }
  addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault();
    const ev = e as InstallEvent;
    const item = h("button", { class: "menu__item", type: "button", text: "Install app", attrs: { "data-testid": "install-btn" }, on: { click: () => { menu.hidePopover?.(); void ev.prompt(); item.remove(); } } });
    menu.append(item);
  }, { once: true });
  addEventListener("appinstalled", () => document.querySelector("[data-testid=install-btn]")?.remove());
}
