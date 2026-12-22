// The bench: versions of each working file, in memory only (never IndexedDB, localStorage or Cache). Each tool run that turns one PDF into one PDF
// commits its result as the file's current version; the original is always kept, so Undo can walk back. Pure (no DOM): the store is reached through bind().
import type { OpResult } from "../ops/types";
import { CHAIN, MAX_STEPS, MIN_STEPS, newId, parseFlow, type Flow, type Val } from "../tools/wf-store";
import { budgetBytes } from "./memguard";

type Opts = Record<string, Val>;
interface Ver { bytes: Uint8Array | null; name: string; size: number; by: string; at: number; opts: Opts }
interface Entry { vers: Ver[]; outputs: OpResult[]; freed: boolean; origin: string }
export interface Step { name: string; size: number; by: string; at: number }

export const ORIGINAL = "original";
export const FREED_NOTE = "Older steps freed to save memory.";
const MAX_OUTPUTS = 5;

const entries = new Map<string, Entry>();
const subs = new Set<() => void>();
const notify = () => subs.forEach((f) => f());
let limit = () => budgetBytes();
let io: { current(id: string): { bytes: Uint8Array; name: string } | undefined; apply(id: string, bytes: Uint8Array, name: string): void } | null = null;

/** Connects the bench to the file store (benchbar.ts does this at load; tests pass fakes). `apply` swaps the working file's bytes. */
export const bind = (b: NonNullable<typeof io>): void => { io = b; };
/** Memory ceiling for all held versions (bytes). Default: the device budget from memguard. */
export const setLimit = (bytes: number | null): void => { limit = bytes === null ? () => budgetBytes() : () => bytes; };
/** Forgets everything (tests; "Clear all"). */
export const reset = (): void => { entries.clear(); notify(); };
export const onBenchChange = (cb: () => void): (() => void) => { subs.add(cb); return () => { subs.delete(cb); }; };

const ver = (bytes: Uint8Array, name: string, by: string, opts: Opts = {}): Ver => ({ bytes, name, size: bytes.length, by, at: Date.now(), opts });
const held = (e: Entry) => e.vers.reduce((n, v) => n + (v.bytes?.length ?? 0), 0) + e.outputs.reduce((n, o) => n + o.bytes.length, 0);

/** Frees the oldest middle versions (never the original or the current one), then the oldest outputs, until all files fit the limit. */
function enforce(): void {
  const total = () => [...entries.values()].reduce((n, e) => n + held(e), 0);
  while (total() > limit()) {
    const e = [...entries.values()].find((x) => x.vers.some((v, i) => i > 0 && i < x.vers.length - 1 && v.bytes));
    if (e) { const v = e.vers.find((x, i) => i > 0 && i < e.vers.length - 1 && x.bytes)!; v.bytes = null; e.freed = true; continue; }
    const o = [...entries.values()].find((x) => x.outputs.length);
    if (!o) break;
    o.outputs.shift();
  }
}

/** The result becomes the current version of working file `fileId`. The first commit also records the file as it was (the original). */
export function commit(fileId: string, out: { bytes: Uint8Array; name: string }, by: string, opts: Opts = {}): void {
  let e = entries.get(fileId);
  if (!e) {
    const cur = io?.current(fileId);
    if (!cur) return;
    e = { vers: [ver(cur.bytes, cur.name, ORIGINAL)], outputs: [], freed: false, origin: "" };
    entries.set(fileId, e);
  }
  e.vers.push(ver(out.bytes, out.name, by, opts));
  io?.apply(fileId, out.bytes, out.name);
  enforce();
  notify();
}

/** Starts a working file that was made from other files (merge): the history says where it came from. */
export function startFrom(fileId: string, origin: string): void {
  const cur = io?.current(fileId);
  if (!cur || entries.has(fileId)) return;
  entries.set(fileId, { vers: [ver(cur.bytes, cur.name, ORIGINAL)], outputs: [], freed: false, origin });
}
export const origin = (fileId: string): string => entries.get(fileId)?.origin ?? "";

export const canUndo = (fileId: string): boolean => { const e = entries.get(fileId); return !!e && e.vers.length > 1 && !!e.vers[e.vers.length - 2].bytes; };
export function undo(fileId: string): boolean {
  const e = entries.get(fileId);
  if (!e || !canUndo(fileId)) return false;
  e.vers.pop();
  const v = e.vers[e.vers.length - 1];
  io?.apply(fileId, v.bytes!, v.name);
  notify();
  return true;
}

/** Oldest first, starting with the original. */
export const history = (fileId: string): Step[] => (entries.get(fileId)?.vers ?? []).map(({ name, size, by, at }) => ({ name, size, by, at }));
/** The size the file had before any step (for "before → after"). */
export const originalSize = (fileId: string): number | undefined => entries.get(fileId)?.vers[0].size;
export const freed = (fileId: string): boolean => !!entries.get(fileId)?.freed;

/** Non-PDF results of this file's tools: listed under the file, never replacing it. Newest last, capped. */
export function addOutputs(fileId: string, outs: OpResult[]): void {
  startFrom(fileId, "");
  const e = entries.get(fileId);
  if (!e) return;
  e.outputs.push(...outs);
  e.outputs.splice(0, Math.max(0, e.outputs.length - MAX_OUTPUTS));
  enforce();
  notify();
}
export const outputs = (fileId: string): OpResult[] => entries.get(fileId)?.outputs ?? [];

/** Drops files that left the store. */
export function prune(live: string[]): void {
  let changed = false;
  for (const id of [...entries.keys()]) if (!live.includes(id)) { entries.delete(id); changed = true; }
  if (changed) notify();
}

const steps = (fileId: string) => (entries.get(fileId)?.vers ?? []).filter((v) => v.by !== ORIGINAL);
/** Two or more steps, every one a workflow chain tool (one PDF in, one PDF out, options only). */
export const chainable = (fileId: string): boolean => { const s = steps(fileId); return s.length >= MIN_STEPS && s.length <= MAX_STEPS && s.every((v) => (CHAIN as readonly string[]).includes(v.by)); };

/** The steps so far as a Flow v2, ready for `saveFlows`. Null when not chainable or the flow would not validate. */
export function stepsAsFlow(fileId: string, name = "My steps"): Flow | null {
  if (!chainable(fileId)) return null;
  return parseFlow({ id: newId(), name, steps: steps(fileId).map((v) => ({ tool: v.by, vals: v.opts })) });
}
