// In-memory file store. Nothing is persisted; "Clear all" drops every byte.
import type { PDFDocumentProxy } from "pdfjs-dist/build/pdf.mjs";
import { opsReady, opsRpc } from "./engines";
import { openDoc } from "./render";
import { PdfError, type Inspection, type InFile, type OpResult, type PageSpec, type SplitMode } from "../ops/types";
import type { CallOptions } from "./rpc";
import { cadKindByName, cadSkipNote } from "../cad/ext";
import { handleOf, type FileHandle } from "./handles";

export interface LoadedFile {
  /** Bumped whenever the bytes are swapped (replace); anything derived from the bytes keys on it. */
  rev?: number;
  id: number; name: string; size: number; password?: string;
  /** Chromium only: the file on disk it came from, for "Save to <name>" (core/handles.ts). */
  handle?: FileHandle;
  /** PDF bytes. Empty for images: they stay as the original `blob`. */
  bytes: Uint8Array;
  kind: "pdf" | "image";
  status: "loading" | "ready" | "locked" | "error";
  info?: Inspection; error?: string; doc?: Promise<PDFDocumentProxy>;
  /** Images only: the untouched original, its upright size (EXIF orientation applied) and a small preview. */
  blob?: Blob; width?: number; height?: number; thumb?: ImageBitmap;
}
/** What `store.add` keeps; anything else is skipped with a notice. */
export type Intake = "pdf" | "image" | "any";

const PDF_MAGIC = [0x25, 0x50, 0x44, 0x46]; // %PDF
const THUMB = 160;
export const isPdfFile = (f: File) => f.type === "application/pdf" || /\.pdf$/i.test(f.name);
const isImageFile = (f: File) => /^image\/(jpeg|png|webp|heic|heif)$/.test(f.type) || /\.(jpe?g|png|webp|heic|heif)$/i.test(f.name);
const isHeic = (f: File) => /^image\/hei[cf]$/.test(f.type) || /\.hei[cf]$/i.test(f.name);

/** Decodes an image upright (EXIF orientation applied) into its size and a small preview. Throws when the browser cannot read it. */
async function decodeImage(f: File): Promise<Pick<LoadedFile, "width" | "height" | "thumb">> {
  const full = await createImageBitmap(f, { imageOrientation: "from-image" });
  try {
    const k = Math.min(1, THUMB / Math.max(full.width, full.height));
    const thumb = await createImageBitmap(full, { resizeWidth: Math.max(1, Math.round(full.width * k)), resizeHeight: Math.max(1, Math.round(full.height * k)), resizeQuality: "medium" });
    return { width: full.width, height: full.height, thumb };
  } finally {
    full.close();
  }
}
let nextId = 1;
const subs = new Set<() => void>();
const notify = () => subs.forEach((f) => f());

export const store = {
  files: [] as LoadedFile[],
  busy: false,
  notice: "" as string, // short message about files that were skipped
  /** A link shown after the notice (CAD and BIM files point to the CAD & BIM page). */
  noticeLink: null as { href: string; text: string } | null,
  subscribe(f: () => void) { subs.add(f); return () => subs.delete(f); },
  setBusy(b: boolean) { store.busy = b; notify(); },

  async add(list: File[], intake: Intake = "pdf"): Promise<LoadedFile[]> {
    const skipped: string[] = [];
    const cad: string[] = [];
    const notes: string[] = [];
    const added: LoadedFile[] = [];
    for (const f of list) {
      if (intake !== "image" && isPdfFile(f)) {
        const lf: LoadedFile = { id: nextId++, kind: "pdf", name: f.name, size: f.size, bytes: new Uint8Array(await f.arrayBuffer()), status: "loading", handle: handleOf(f) };
        store.files.push(lf);
        added.push(lf);
      } else if (intake !== "pdf" && isImageFile(f)) {
        try {
          const lf: LoadedFile = { id: nextId++, kind: "image", name: f.name, size: f.size, bytes: new Uint8Array(0), blob: f, status: "ready", ...(await decodeImage(f)) };
          store.files.push(lf);
        } catch {
          notes.push(isHeic(f) ? `"${f.name}": this browser can't open HEIC pictures. Safari can, or convert them to JPG first.` : `"${f.name}" could not be read as an image.`);
        }
      } else if (cadKindByName(f.name)) cad.push(f.name);
      else skipped.push(f.name);
    }
    if (skipped.length) {
      const what = intake === "pdf" ? "a PDF" : intake === "image" ? "a JPG, PNG or WebP image" : "a PDF or an image";
      notes.unshift(`${skipped.length === 1 ? `"${skipped[0]}" is` : `${skipped.length} files are`} not ${what} and was skipped.${intake === "pdf" ? " To turn images into a PDF, use Images to PDF." : ""}`);
    }
    if (cad.length) notes.unshift(cadSkipNote(cad));
    store.notice = notes.join(" ");
    store.noticeLink = cad.length ? { href: "#/cad", text: "What MossPDF can do with CAD and BIM files" } : null;
    notify();
    await Promise.all(added.map((f) => store.check(f)));
    return added;
  },
  /** Swaps in new bytes (a tool result, or an undo) and re-reads the file. Keeps its id, so the bench history follows it. */
  async replace(f: LoadedFile, bytes: Uint8Array, name: string): Promise<void> {
    void f.doc?.then((d) => d.loadingTask.destroy()).catch(() => undefined);
    f.doc = undefined;
    f.bytes = bytes; f.name = name; f.size = bytes.length; f.info = undefined; f.rev = (f.rev ?? 0) + 1;
    await store.check(f);
  },
  /** Puts back files taken out with remove() (undo). */
  restore(files: LoadedFile[]) { store.files.splice(0, store.files.length, ...files); notify(); },

  /** (Re)inspects a file; sets locked when it needs a password. */
  async check(f: LoadedFile): Promise<void> {
    f.status = "loading";
    f.error = undefined;
    notify();
    try {
      if (!f.bytes.length) throw new PdfError("empty", "This file is empty. Choose a different file.", f.name);
      if (!PDF_MAGIC.every((b, i) => f.bytes[i] === b) && !new TextDecoder().decode(f.bytes.subarray(0, 1024)).includes("%PDF")) {
        throw new PdfError("not-pdf", "This is not a PDF file. Choose a PDF instead.", f.name);
      }
      await opsReady;
      f.info = await opsRpc.call<Inspection>("inspect", { file: toIn(f) });
      f.status = f.info.needsPassword ? "locked" : "ready";
      if (f.status === "locked" && f.password) f.error = "That password did not work.";
    } catch (e) {
      if (e instanceof PdfError && (e.code === "encrypted" || e.code === "wrong-password")) {
        f.status = "locked";
        f.error = e.code === "wrong-password" ? "That password did not work." : undefined;
      } else {
        f.status = "error";
        f.error = errorMessage(e);
      }
    }
    notify();
  },

  async unlock(f: LoadedFile, password: string): Promise<void> {
    f.password = password;
    f.doc = undefined;
    await store.check(f);
  },

  remove(id: number) {
    const i = store.files.findIndex((f) => f.id === id);
    if (i < 0) return;
    void store.files[i].doc?.then((d) => d.loadingTask.destroy()).catch(() => undefined);
    store.files[i].doc = undefined;
    store.files.splice(i, 1);
    notify();
  },
  clear() { [...store.files].forEach((f) => store.remove(f.id)); store.notice = ""; store.noticeLink = null; },
  move(id: number, to: number) {
    const i = store.files.findIndex((f) => f.id === id);
    if (i < 0 || to < 0 || to >= store.files.length) return;
    store.files.splice(to, 0, ...store.files.splice(i, 1));
    notify();
  },
  /** Applies a new order given as ids (from drag and drop). */
  reorder(ids: number[]) {
    store.files.sort((a, b) => ids.indexOf(a.id) - ids.indexOf(b.id));
    notify();
  },
  ready: (kind: LoadedFile["kind"] = "pdf") => store.files.filter((f) => f.kind === kind && f.status === "ready"),
  doc(f: LoadedFile): Promise<PDFDocumentProxy> { return (f.doc ??= openRead(f)); },
};

/** The viewer opens the file as it was given. Where the ops had to mend it and the viewer can't cope, it opens the mended copy. */
async function openRead(f: LoadedFile): Promise<PDFDocumentProxy> {
  const mended = f.info?.repaired || f.info?.pagesFixed;
  try {
    const d = await openDoc(f.bytes, f.password);
    if (!mended || d.numPages === f.info!.pageCount) return d;
    await d.loadingTask.destroy();
  } catch (e) {
    if (!mended) throw e;
  }
  return openDoc(await opsRpc.call<Uint8Array>("mended", { file: toIn(f) }), f.password);
}

export const toIn = (f: LoadedFile): InFile => ({ name: f.name, bytes: f.bytes, password: f.password });

export const prefs = {
  get producerCredit(): boolean {
    try { return localStorage.getItem("mosspdf:producerCredit") !== "false"; } catch { return true; }
  },
  set producerCredit(v: boolean) {
    try { localStorage.setItem("mosspdf:producerCredit", String(v)); } catch { /* not remembered */ }
  },
};

// Typed ops calls (run in the ops worker; the result buffers are transferred back).
const base = (extra: CallOptions) => ({ ...extra });
export const ops = {
  merge: (files: LoadedFile[], o: CallOptions, bookmarks = false) => opsRpc.call<OpResult>("merge", { files: files.map(toIn), bookmarks, o: { producerCredit: prefs.producerCredit } }, base(o)),
  assemble: (files: LoadedFile[], pages: PageSpec[], name: string, o: CallOptions) =>
    opsRpc.call<OpResult>("assemble", { files: files.map(toIn), pages, name, o: { producerCredit: prefs.producerCredit } }, base(o)),
  split: (file: LoadedFile, mode: SplitMode, o: CallOptions) => opsRpc.call<OpResult[]>("split", { file: toIn(file), mode, o: { producerCredit: prefs.producerCredit } }, base(o)),
};

/** Plain message for any failure: what happened, then what to do (each PdfError message carries both). */
export function errorMessage(e: unknown): string {
  if (e instanceof PdfError) {
    const who = e.fileName && !e.message.includes(e.fileName) ? `"${e.fileName}": ` : "";
    // Fallback next step for one-sentence messages (e.g. from the worker or password flow) that don't say what to do.
    const next: Record<string, string> = {
      "not-pdf": "Choose a PDF instead.", empty: "Choose a different file.", corrupt: "Open it in another app, save a fresh copy, then add it again.",
      encrypted: "Enter its password to open it.", "wrong-password": "Check the password and try again.", "too-large": "Try a smaller file, or split it first.", cancelled: "Nothing was changed.",
    };
    const oneSentence = !/[.!?]\s+\S/.test(e.message.trim());
    return `${who}${e.message}${oneSentence && next[e.code] ? ` ${next[e.code]}` : ""}`;
  }
  return "Something went wrong with this file. Your files are still here. Try again, or remove the file and add it again.";
}
