// Settings dialog (header menu, palette): the CJK text font, the Producer credit and clearing remembered tool settings.
import { prefs } from "../core/store";
import { cjkLang, LANG_NAME, LANGS, setCjkLang, type Lang } from "../core/zhfont";
import { h } from "./dom";
import { dlg } from "./dialog";
import { toast } from "./toast";

const OPTS_PREFIX = "mosspdf.opts.";

export function clearRemembered(): number {
  try {
    const keys = Object.keys(localStorage).filter((k) => k.startsWith(OPTS_PREFIX));
    keys.forEach((k) => localStorage.removeItem(k));
    return keys.length;
  } catch { return 0; }
}

export function settingsDialog(): { dialog: HTMLDialogElement; open: (opener: HTMLElement) => void } {
  let opener: HTMLElement | null = null;
  const zh = h("select", { class: "hs-select", id: "zh-toggle", attrs: { "aria-describedby": "zh-hint", "data-testid": "zh-toggle" } });
  for (const [v, t] of [["off", "Off"], ...LANGS.map((l) => [l, LANG_NAME[l]])]) zh.append(h("option", { attrs: { value: v } }, t));
  zh.value = cjkLang() ?? "off";
  zh.addEventListener("change", () => { setCjkLang(zh.value === "off" ? undefined : (zh.value as Lang)); location.reload(); });
  const credit = h("input", { class: "hs-check", id: "credit", type: "checkbox", attrs: { "data-testid": "producer-credit" } });
  credit.checked = prefs.producerCredit;
  credit.addEventListener("change", () => { prefs.producerCredit = credit.checked; });
  const dialog = dlg("Settings", "set-h", "settings-dialog", "set",
    h("div", { class: "set__row" },
      h("label", { class: "set__label", text: "Chinese, Japanese, Korean text", attrs: { for: "zh-toggle" } }), zh,
      h("p", { id: "zh-hint", class: "set__hint", text: "Adds 2 to 3 MB for fonts. Changing this reloads the page." })),
    h("div", { class: "set__row set__row--check" }, credit,
      h("label", { class: "set__label", text: "Mention MossPDF in file details", attrs: { for: "credit" } }),
      h("p", { class: "set__hint", text: "Sets the Producer field of files you save." })),
    h("div", { class: "set__row" },
      h("button", { class: "hs-btn hs-btn--secondary", type: "button", text: "Clear remembered settings", attrs: { "data-testid": "clear-remembered" }, on: { click: () => { const n = clearRemembered(); toast(n ? "Remembered settings cleared." : "Nothing was remembered."); } } }),
      h("p", { class: "set__hint", text: "Tools forget the options you used last. Your theme and recent tools stay." })));
  dialog.addEventListener("close", () => opener?.focus());
  return { dialog, open(o) { opener = o; credit.checked = prefs.producerCredit; dialog.showModal(); dialog.querySelector<HTMLElement>("#set-h")?.focus(); } };
}
