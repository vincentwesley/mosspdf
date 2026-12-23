// Chromium's file picker for "Choose files" (D44): unlike <input type=file> it gives a handle,
// so a PDF can later be saved back to the same file. Loaded on demand from the dropzone.
import { rememberHandle, type FileHandle } from "../core/handles";

type OpenPicker = (o: { multiple: boolean; types: { description: string; accept: Record<string, string[]> }[] }) => Promise<FileHandle[]>;
const IMG = [".png", ".jpg", ".jpeg", ".webp", ".heic", ".heif"];

/** Only the usual PDF (and image) lists use the picker; any other list falls back to the plain input. */
export function pickFiles(accept = ".pdf,application/pdf,image/*", take: (files: File[]) => void, fallback: () => void): void {
  const pick = (window as unknown as { showOpenFilePicker?: OpenPicker }).showOpenFilePicker;
  const types = accept === ".pdf,application/pdf" ? [{ description: "PDF", accept: { "application/pdf": [".pdf"] } }]
    : accept === ".pdf,application/pdf,image/*" ? [{ description: "PDFs and images", accept: { "application/pdf": [".pdf"], "image/*": IMG } }] : null;
  if (!pick || !types) { fallback(); return; }
  pick({ multiple: true, types }).then(async (hs) => {
    const files = await Promise.all(hs.map(async (hd) => { const f = await hd.getFile(); rememberHandle(f, hd); return f; }));
    if (files.length) take(files);
  }, (e: unknown) => { if (!(e instanceof DOMException && e.name === "AbortError")) fallback(); });
}
