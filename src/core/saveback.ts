// Writing a result back over the file it came from (D44). Loaded only with a tool's workspace, not at boot.
import type { FileHandle } from "./handles";

/** A handle that can be written back to: a file whose name ends in .pdf. */
export const canSaveBack = (hd: FileHandle | undefined): hd is FileHandle =>
  !!hd && (hd.kind ?? "file") === "file" && /\.pdf$/i.test(hd.name) && typeof hd.createWritable === "function";

/**
 * Write `bytes` over the file. Asks the browser for write access first (its own prompt names the file).
 * Returns the file's previous contents so the caller can offer Undo, or null when the person said no.
 */
export async function writeBack(hd: FileHandle, bytes: Uint8Array): Promise<Uint8Array | null> {
  const mode = { mode: "readwrite" as const };
  if (hd.queryPermission && (await hd.queryPermission(mode)) !== "granted" && hd.requestPermission && (await hd.requestPermission(mode)) !== "granted") return null;
  const before = new Uint8Array(await (await hd.getFile()).arrayBuffer());
  const w = await hd.createWritable();
  await w.write(new Blob([bytes as BlobPart], { type: "application/pdf" }));
  await w.close();
  return before;
}
