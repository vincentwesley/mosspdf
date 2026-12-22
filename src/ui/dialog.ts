// The one modal shell: <dialog> with a heading and one close button (icon + accessible name "Close").
// closedby="any" gives Esc and click-outside natively; browsers without it get a click-outside fallback (Esc is native everywhere).
import { h } from "./dom";
import { icon } from "./icons";

export function dlg(label: string, id: string, testid: string, cls: string, ...kids: (Node | string)[]): HTMLDialogElement {
  const d: HTMLDialogElement = h("dialog", { class: `hs-dialog dlg ${cls}`, attrs: { "aria-labelledby": id, "data-testid": testid, closedby: "any" } },
    h("div", { class: "dlg__head" },
      h("h2", { id, text: label, attrs: { tabindex: -1 } }),
      h("button", { class: "dlg__x dlg__close", type: "button", attrs: { "aria-label": "Close", "data-testid": `${testid}-close` }, on: { click: () => d.close() } }, icon("close"))),
    ...kids);
  if (!("closedBy" in (d as object))) {
    d.addEventListener("click", (e) => {
      if (e.target !== d) return;
      const r = d.getBoundingClientRect();
      if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) d.close();
    });
  }
  return d;
}
