// Picking or dropping a whole folder: every PDF in it and in the folders inside it, with its path. Nothing is read yet, only listed.

const paths = new WeakMap<File, string>();
/** Where a file was, from the chosen folder on. */
export const pathOf = (f: File): string => paths.get(f) ?? (f.webkitRelativePath || f.name);

const MAX = 20_000; // files looked at
type DirHandle = { name: string; values(): AsyncIterable<{ kind: "file" | "directory"; name: string; getFile?(): Promise<File> } & Partial<DirHandle>> };
type Picker = (o: { id: string; mode: "read" }) => Promise<DirHandle>;

const hidden = (name: string) => name.startsWith(".") || name.startsWith("~$") || name === "__MACOSX";

async function walkHandle(dir: DirHandle, at: string, out: File[], seen: { n: number }): Promise<void> {
  for await (const e of dir.values()) {
    if (seen.n >= MAX) return;
    if (hidden(e.name)) continue;
    const path = `${at}/${e.name}`;
    if (e.kind === "directory") await walkHandle(e as DirHandle, path, out, seen);
    else {
      seen.n++;
      if (!/\.pdf$/i.test(e.name)) continue;
      try { const f = await e.getFile!(); paths.set(f, path); out.push(f); } catch { /* gone or not allowed: the others still count */ }
    }
  }
}

/** Folders dropped on the page. The entries have to be taken during the drop itself; reading them can wait. */
export async function readEntries(entries: readonly FileSystemEntry[]): Promise<File[]> {
  const out: File[] = [], seen = { n: 0 };
  const walk = async (e: FileSystemEntry): Promise<void> => {
    if (seen.n >= MAX || hidden(e.name)) return;
    if (e.isFile) {
      seen.n++;
      if (!/\.pdf$/i.test(e.name)) return;
      await new Promise<void>((done) => (e as FileSystemFileEntry).file((f) => { paths.set(f, e.fullPath.replace(/^\//, "")); out.push(f); done(); }, () => done()));
      return;
    }
    const r = (e as FileSystemDirectoryEntry).createReader();
    for (;;) { // a folder comes in parts of a hundred
      const part = await new Promise<FileSystemEntry[]>((done) => r.readEntries(done, () => done([])));
      if (!part.length) return;
      for (const x of part) await walk(x);
    }
  };
  for (const e of entries) await walk(e);
  return out;
}

export const canPickFolder = (): boolean => "showDirectoryPicker" in window || ("webkitdirectory" in HTMLInputElement.prototype && matchMedia("(pointer: fine)").matches);

/** Asks for a folder. Chrome and Edge have a dialog that says "view files"; elsewhere it is the plain file field, whose dialog may say "upload". */
export function pickFolder(input: HTMLInputElement, take: (files: File[]) => void, busy: () => void): void {
  const pick = (window as unknown as { showDirectoryPicker?: Picker }).showDirectoryPicker;
  if (!pick || navigator.webdriver) { input.click(); return; }
  pick({ id: "find", mode: "read" }).then(async (dir) => {
    busy();
    const out: File[] = [];
    await walkHandle(dir, dir.name, out, { n: 0 });
    take(out);
  }, (e: unknown) => { if (!(e instanceof DOMException && e.name === "AbortError")) input.click(); });
}

export const pdfsOf = (files: readonly File[]): File[] => files.filter((f) => (/\.pdf$/i.test(f.name) || f.type === "application/pdf") && !pathOf(f).split("/").some(hidden));
