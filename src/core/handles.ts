// "Save back to the same file" (BIG-ROADMAP v3.4, D44). Chromium hands us a file handle when a PDF is
// chosen with its file picker, dropped from the desktop or opened from the system (installed app).
// The handle stays in memory with the loaded file; nothing is written until the person presses the button.

export interface Writable { write(b: Blob): Promise<void>; close(): Promise<void> }
export interface FileHandle {
  kind?: string; name: string;
  getFile(): Promise<File>;
  createWritable(): Promise<Writable>;
  queryPermission?(o: { mode: "readwrite" }): Promise<PermissionState>;
  requestPermission?(o: { mode: "readwrite" }): Promise<PermissionState>;
}

const byFile = new WeakMap<File, FileHandle>();
export const rememberHandle = (f: File, hd: FileHandle) => { byFile.set(f, hd); };
export const handleOf = (f: File): FileHandle | undefined => byFile.get(f);
