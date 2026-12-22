// Reads and writes the controls of a tool's options panel by name, so a saved setting survives a panel that gains, loses or reorders controls.
// Key of a control: the `name` of a radio group (value = the checked radio's value), else the element's `data-key`, else its `id`.
// Controls with no key, password and file inputs, and buttons are skipped (passwords are never kept). Used by workflows (tools/wf-custom.ts);
// last-used settings memory builds on the same two functions.
import { MAX_VAL, type Val } from "../tools/wf-store";

export type Snap = Record<string, Val>;
type Ctl = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;
const SKIP = /^(password|file|button|submit|reset|image)$/;

/** Every readable control under `root`, in DOM order. */
/** Password fields are skipped by their autocomplete hint too: passwordField's Show button flips `type` to "text", so the type alone is not enough. */
const isSecret = (c: Ctl): boolean => c instanceof HTMLInputElement && (SKIP.test(c.type) || /password/.test(c.autocomplete) || c.dataset.secret !== undefined);
export const ctls = (root: HTMLElement): Ctl[] => [...root.querySelectorAll<Ctl>("input,select,textarea")].filter((c) => !isSecret(c));
const isTick = (c: Ctl): c is HTMLInputElement => c instanceof HTMLInputElement && (c.type === "checkbox" || c.type === "radio");
const isRadio = (c: Ctl): c is HTMLInputElement => isTick(c) && c.type === "radio";
const keyOf = (c: Ctl): string => (isRadio(c) ? c.name : c.dataset.key || c.id);

export function snapKeyed(root: HTMLElement): Snap {
  const out: Snap = {};
  for (const c of ctls(root)) {
    const k = keyOf(c);
    if (!k) continue;
    if (isRadio(c)) { if (c.checked) out[k] = c.value.slice(0, MAX_VAL); }
    else out[k] = isTick(c) ? c.checked : c.value.slice(0, MAX_VAL);
  }
  return out;
}

/** Applies `vals` (fires `change` / `input` like a user would). Returns the keys that could not be applied: no such control, wrong kind of value, or no radio with that value. */
export function restoreKeyed(root: HTMLElement, vals: Snap): string[] {
  const cs = ctls(root);
  const missed: string[] = [];
  for (const [k, v] of Object.entries(vals)) {
    const group = cs.filter((c) => keyOf(c) === k);
    if (!group.length) { missed.push(k); continue; }
    const c0 = group[0];
    if (isRadio(c0)) {
      const r = typeof v === "string" ? group.find((c): c is HTMLInputElement => isRadio(c) && c.value === v) : undefined;
      if (!r) missed.push(k);
      else if (!r.checked) { r.checked = true; r.dispatchEvent(new Event("change", { bubbles: true })); }
    } else if (isTick(c0)) {
      if (typeof v !== "boolean") missed.push(k);
      else if (c0.checked !== v) { c0.checked = v; c0.dispatchEvent(new Event("change", { bubbles: true })); }
    } else if (typeof v !== "string") missed.push(k);
    else if (c0.value !== v) { c0.value = v; c0.dispatchEvent(new Event("input", { bubbles: true })); }
  }
  return missed;
}
