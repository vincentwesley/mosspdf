// Last-used options per tool, in localStorage (`mosspdf.opts.<toolId>`): the keyed snapshot of the options panel (core/optsnap.ts), saved after a successful run.
// Storage may be blocked or corrupted, so every access is guarded and every value is validated on the way back in. Passwords are never stored.
import type { Snap } from "./optsnap";

const PREFIX = "mosspdf.opts.";
/** Never remembered, whatever the tool says: they hold something private or must be set fresh each time. */
const NEVER = new Set(["sign", "redact", "fill", "create-form", "password", "protect", "unprotect", "safety-scan"]);
const KEY_OK = /^[A-Za-z0-9_-]{1,40}$/;
const SECRET = /pass|pwd|secret|(^|[-_])pw([-_]|$)/i;
const MAX_KEYS = 60, MAX_VAL = 200;

/** `remember` is the tool's meta flag (`remember: false` opts out). */
export const remembers = (toolId: string, remember?: boolean): boolean => remember !== false && !NEVER.has(toolId);

export function loadOpts(toolId: string): Snap | null {
  try {
    const raw = localStorage.getItem(PREFIX + toolId);
    if (!raw) return null;
    const x: unknown = JSON.parse(raw);
    if (!x || typeof x !== "object" || Array.isArray(x)) return null;
    const out: Snap = {};
    for (const [k, v] of Object.entries(x).slice(0, MAX_KEYS)) {
      if (KEY_OK.test(k) && !SECRET.test(k) && (typeof v === "boolean" || (typeof v === "string" && v.length <= MAX_VAL))) out[k] = v;
    }
    return Object.keys(out).length ? out : null;
  } catch { return null; }
}

export function saveOpts(toolId: string, snap: Snap): void {
  const vals = Object.fromEntries(Object.entries(snap).filter(([k]) => KEY_OK.test(k) && !SECRET.test(k)).slice(0, MAX_KEYS));
  try { localStorage.setItem(PREFIX + toolId, JSON.stringify(vals)); } catch { /* not remembered */ }
}

export function clearOpts(toolId: string): void {
  try { localStorage.removeItem(PREFIX + toolId); } catch { /* nothing to clear */ }
}
