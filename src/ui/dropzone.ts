import { btn, h } from "./dom";
import { rememberHandle, type FileHandle } from "../core/handles";

export type FilesHandler = (files: File[]) => void;
let handler: FilesHandler = () => undefined;
/** The current view decides what dropped or pasted files do. */
export const setFilesHandler = (f: FilesHandler) => { handler = f; };
type Chooser = (accept: string | undefined, take: FilesHandler, fallback: () => void) => void;
let chooser: Chooser | undefined;
/** The tools chunk (loaded before the seal) brings the file-handle picker (ui/pickfiles.ts). */
export const setChooser = (c: Chooser) => { chooser = c; };
/** A tool that takes whole folders (Search many PDFs) sets this while it is open; the entries have to be asked for during the drop. */
let folders: ((entries: FileSystemEntry[]) => void) | undefined;
export const setFolderDrop = (f: typeof folders) => { folders = f; };
/** Hands files to the current view as if they were dropped (the camera buttons). */
export const intakeFiles: FilesHandler = (files) => handler(files);

const hasFiles = (e: DragEvent) => [...(e.dataTransfer?.types ?? [])].includes("Files");

export function initGlobalIntake(): void {
  addEventListener("dragover", (e) => { if (hasFiles(e)) e.preventDefault(); });
  addEventListener("drop", (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    document.body.classList.remove("is-dropping");
    const entries = folders ? [...(e.dataTransfer?.items ?? [])].map((i) => i.webkitGetAsEntry()).filter((x): x is FileSystemEntry => !!x) : [];
    if (entries.length) { folders!(entries); return; }
    const files = [...(e.dataTransfer?.files ?? [])];
    if (!files.length) return;
    // Chromium: keep each dropped file's handle for "Save to <name>" (D44). It has to be asked during the event.
    const items = [...(e.dataTransfer?.items ?? [])] as (DataTransferItem & { getAsFileSystemHandle?(): Promise<FileHandle | null> })[];
    if (items.length !== files.length || !items[0].getAsFileSystemHandle) { handler(files); return; }
    void Promise.all(items.map((i) => i.getAsFileSystemHandle!().catch(() => null))).then((hs) => { hs.forEach((hd, i) => hd && rememberHandle(files[i], hd)); handler(files); });
  });
  addEventListener("dragenter", (e) => { if (hasFiles(e)) document.body.classList.add("is-dropping"); });
  addEventListener("dragleave", (e) => { if (!e.relatedTarget) document.body.classList.remove("is-dropping"); });
  addEventListener("paste", (e) => {
    const files = [...(e.clipboardData?.files ?? [])];
    if (files.length) { e.preventDefault(); handler(files); }
  });
}

/** `actions`: more buttons beside "Choose files" (a camera, a sample). */
export function dropzone(o: { compact?: boolean; title?: string; accept?: string; label?: string; hint?: string; extra?: Node; actions?: (Node | null | undefined)[] }): HTMLElement {
  const input = h("input", { type: "file", class: "sr-only", attrs: { multiple: true, accept: o.accept ?? ".pdf,application/pdf,image/*", "data-testid": "file-input", "aria-hidden": "true", tabindex: -1 } }); // aria-hidden: the visible "Choose files" button is the only control assistive tech announces
  input.addEventListener("change", () => {
    const files = [...(input.files ?? [])];
    input.value = "";
    if (files.length) handler(files);
  });
  return h("div", { class: `dz hs-card${o.compact ? " dz--compact" : ""}`, attrs: { "data-testid": "dropzone" } },
    o.compact ? null : h("span", { class: "dz__ico", attrs: { "aria-hidden": "true" } }),
    h("div", { class: "dz__text" },
      h("p", { class: "dz__title", text: o.title ?? "Drop PDFs or images here" }),
      h("p", { class: "dz__hint", text: o.hint ?? "They stay on this device." }),
      o.extra),
    input,
    h("div", { class: "dz__acts" }, btn(o.label ?? "Choose files", () => {
      // Chromium's own picker gives a file handle, for "Save to <name>" later (D44; ui/pickfiles.ts registers it with the tools).
      if (chooser && "showOpenFilePicker" in window && !navigator.webdriver) chooser(o.accept, handler, () => input.click());
      else input.click();
    }, { class: "hs-btn", attrs: { "data-testid": "choose-files" } }), ...(o.actions ?? [])));
}

