// LRU of rendered thumbnails (ImageBitmaps), capped by bytes. Scrolling back to a page draws from here instantly.
import { budgetBytes } from "./memguard";

interface Bmp { width: number; height: number; close(): void }

export class BitmapLru<T extends Bmp = ImageBitmap> {
  private m = new Map<string, T>(); // insertion order = recency (oldest first)
  bytes = 0;
  constructor(readonly cap: number) {}
  get size() { return this.m.size; }
  get(k: string): T | undefined {
    const v = this.m.get(k);
    if (v) { this.m.delete(k); this.m.set(k, v); }
    return v;
  }
  put(k: string, v: T): void {
    this.drop(k);
    if (v.width * v.height * 4 > this.cap) { v.close(); return; } // never fits
    this.m.set(k, v);
    this.bytes += v.width * v.height * 4;
    for (const [ok] of this.m) { if (this.bytes <= this.cap) break; this.drop(ok); }
  }
  drop(k: string): void {
    const v = this.m.get(k);
    if (!v) return;
    this.m.delete(k);
    this.bytes -= v.width * v.height * 4;
    v.close();
  }
  dropWhere(pred: (k: string) => boolean): void { for (const k of [...this.m.keys()]) if (pred(k)) this.drop(k); }
}

// ponytail: an eighth of the tab's memory budget, at most 192 MB; tune from docs/PERF.md numbers if phones struggle.
export const thumbs = new BitmapLru(Math.min(192 * 1024 * 1024, budgetBytes() / 8));

export const thumbKey = (fileId: string | number, rev: number | undefined, page: number, rotate: number, size: string) => `${fileId}.${rev ?? 0}|${page}|${rotate}|${size}`;

/** Forget every bitmap of `fileId` that was rendered for another revision. */
export function pruneFile(fileId: string | number, rev: number | undefined): void {
  const mine = `${fileId}.`, cur = `${fileId}.${rev ?? 0}|`;
  thumbs.dropWhere((k) => k.startsWith(mine) && !k.startsWith(cur));
}
