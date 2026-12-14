import { store, type LoadedFile } from "../core/store";
import { announce, fmtSize, h, plural } from "./dom";
import { icon } from "./icons";
import { sortable } from "./sortable";
import { toast } from "./toast";

export function fileList(o: { reorder: boolean; /** Multi-file tools: shows "Add more" (a picker for this accept list) that hands the files to `onAdd`. */ add?: { accept: string; onAdd: (files: File[]) => void }; visible?: () => LoadedFile[]; label?: (f: LoadedFile, i: number) => string }): { el: HTMLElement; render: () => void } {
  const ul = h("ul", { class: "files", attrs: { role: "list", "data-testid": "file-list", "aria-label": "Your files" } });

  const iconBtn = (name: "up" | "down" | "close", label: string, fn: () => void, testid: string, disabled = false) =>
    h("button", { class: "pg__btn", type: "button", disabled, attrs: { "aria-label": label, title: label, "data-testid": testid }, on: { click: fn } }, icon(name));
  /** Pointer-drag handle only: keyboard users reorder with the up and down buttons or Alt+Arrow. */
  const grip = () => h("span", { class: "pg__btn files__grip", attrs: { "aria-hidden": "true", "data-testid": "file-grip" } }, icon("grip"));

  function row(f: LoadedFile, i: number, n: number): HTMLElement {
    const meta = f.kind === "image" ? `${f.width} × ${f.height} px · ${fmtSize(f.size)}` : f.status === "ready" && f.info ? `${plural(f.info.pageCount, "page")} · ${fmtSize(f.size)}` : f.status === "loading" ? "Reading…" : fmtSize(f.size);
    const li = h("li", { class: "file", attrs: { "data-testid": "file-row", "data-file-id": f.id, "data-status": f.status } },
      f.thumb ? thumbCanvas(f.thumb, f.name) : h("span", { class: "file__icon" }, icon(f.status === "locked" ? "lock" : f.status === "error" ? "alert" : "file")),
      h("div", { class: "file__main" },
        o.label && h("p", { class: "file__tag", text: o.label(f, i), attrs: { "data-testid": "file-label" } }),
        h("p", { class: "file__name", text: f.name }),
        h("p", { class: "file__meta", text: meta, attrs: { "data-testid": "file-meta" } }),
        f.status === "error" && f.error && h("p", { class: "file__err", text: f.error, attrs: { role: "alert" } }),
        f.status === "locked" && passwordForm(f)),
      h("div", { class: "file__acts" },
        o.reorder && grip(),
        o.reorder && iconBtn("up", `Move ${f.name} up`, () => shift(f, i, -1, n, "file-up"), "file-up", i === 0),
        o.reorder && iconBtn("down", `Move ${f.name} down`, () => shift(f, i, 1, n, "file-down"), "file-down", i === n - 1),
        iconBtn("close", `Remove ${f.name}`, () => { const snap = store.files.slice(); store.remove(f.id); announce(`${f.name} removed.`); toast(`Removed ${f.name}.`, { label: "Undo", run: () => store.restore(snap) }); }, "file-remove")));
    return li;
  }
  function shift(f: LoadedFile, i: number, d: -1 | 1, n: number, tid: string) {
    if (i + d < 0 || i + d >= n) return;
    store.move(f.id, i + d);
    announce(`${f.name} moved to position ${i + d + 1} of ${n}.`);
    focusRow(f.id, tid);
  }
  // Alt+Up/Down on a row's buttons moves the row
  ul.addEventListener("keydown", (e) => {
    if (!o.reorder || !e.altKey || (e.key !== "ArrowUp" && e.key !== "ArrowDown")) return;
    const li = (e.target as Element).closest<HTMLElement>(".file");
    const files = o.visible ? o.visible() : store.files;
    const f = files.find((x) => String(x.id) === li?.dataset.fileId);
    if (!f) return;
    e.preventDefault();
    const d = e.key === "ArrowUp" ? -1 : 1;
    shift(f, files.indexOf(f), d, files.length, d < 0 ? "file-up" : "file-down");
  });
  /** Previews are drawn to a canvas: images (blob: URLs) would be blocked by the sealed page. */
  const thumbCanvas = (b: ImageBitmap, name: string) => {
    const c = h("canvas", { class: "file__thumb", attrs: { width: b.width, height: b.height, role: "img", "aria-label": `Preview of ${name}` } });
    c.getContext("2d")?.drawImage(b, 0, 0);
    return c;
  };
  const focusRow = (id: number, tid: string) => queueMicrotask(() => {
    const b = ul.querySelector<HTMLButtonElement>(`[data-file-id="${id}"] [data-testid=${tid}]`);
    (b && !b.disabled ? b : ul.querySelector<HTMLElement>(`[data-file-id="${id}"] button`))?.focus();
  });

  function passwordForm(f: LoadedFile): HTMLElement {
    const id = `pw-${f.id}`;
    const input = h("input", { class: "hs-input", id, type: "password", attrs: { autocomplete: "off", "data-testid": "file-password", "aria-describedby": `${id}-d` } });
    const form = h("form", { class: "pw", on: { submit: (e) => { e.preventDefault(); void store.unlock(f, input.value); } } },
      h("label", { class: "pw__label", text: "This file is locked. Password", attrs: { for: id } }),
      h("div", { class: "pw__row" }, input, h("button", { class: "hs-btn", type: "submit", text: "Unlock", attrs: { "data-testid": "file-unlock" } })),
      h("p", { class: "file__hint", id: `${id}-d`, text: f.error ?? "The password is only used here, on this device." }));
    return form;
  }

  sortable(ul, {
    item: ".file", handle: ".files__grip",
    onCommit: (order, moved) => {
      store.reorder(order.map((li) => Number(li.dataset.fileId)));
      const name = store.files.find((f) => String(f.id) === moved[0].dataset.fileId)?.name ?? "File";
      announce(`${name} moved to position ${order.indexOf(moved[0]) + 1} of ${order.length}.`);
    },
  });

  function render() {
    const refocus = (document.activeElement as HTMLElement | null)?.dataset.testid === "file-password";
    const files = o.visible ? o.visible() : store.files;
    ul.replaceChildren(...files.map((f, i) => row(f, i, files.length)));
    fix.hidden = !files.some((f) => f.status === "error");
    sort.hidden = !o.reorder || files.length < 2;
    more.hidden = !o.add || !files.length;
    if (refocus) ul.querySelector<HTMLElement>("[data-testid=file-password]")?.focus();
  }
  const fix = h("button", { class: "hs-btn hs-btn--secondary", type: "button", text: "Remove files that can't be opened", hidden: true, attrs: { "data-testid": "remove-broken" },
    on: { click: () => {
      const snap = store.files.slice();
      const bad = (o.visible ? o.visible() : store.files).filter((f) => f.status === "error");
      bad.forEach((f) => store.remove(f.id));
      toast(`Removed ${bad.length === 1 ? bad[0].name : `${bad.length} files`}.`, { label: "Undo", run: () => store.restore(snap) });
    } } });
  const sort = h("button", { class: "hs-btn hs-btn--secondary", type: "button", text: "Sort A–Z", hidden: true, attrs: { "data-testid": "sort-files" },
    on: { click: () => {
      const ids = (o.visible ? o.visible() : store.files).slice().sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" })).map((f) => f.id);
      store.reorder(ids);
      announce("Files sorted A to Z.");
    } } });
  const pick = h("input", { type: "file", class: "sr-only", attrs: { multiple: true, accept: o.add?.accept, tabindex: -1, "aria-label": "Add more files", "data-testid": "add-more-input" } });
  pick.addEventListener("change", () => { const fs = [...(pick.files ?? [])]; pick.value = ""; if (fs.length) o.add?.onAdd(fs); });
  const more = h("button", { class: "hs-btn hs-btn--secondary", type: "button", text: "Add more", hidden: true, attrs: { "data-testid": "add-more" }, on: { click: () => pick.click() } });
  const el = h("div", { class: "filelist" }, ul, h("div", { class: "filelist__acts" }, more, sort, fix), pick);
  render();
  return { el, render };
}
