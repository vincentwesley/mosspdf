// Merged tools (convert, password): one ToolDef that offers a choice of parts, each part keeping its own options, checks and run.
// ctx.local holds one object per view, so every part keeps its state as an entry of one map (`part(ctx, key, init)`).
import { h } from "../ui/dom";
import { radioGroup } from "../ui/fields";
import { presetOf } from "./aliases";
import type { Ctx, ToolDef } from "./types";

export type Part = Required<Pick<ToolDef, "options" | "run" | "primaryLabel">> & Pick<ToolDef, "sync" | "warnings" | "ready" | "whyDisabled" | "onError"> & {
  /** The preset value (`?to=docx`) and the radio value. */
  key: string;
  /** Card title and a short line under it. */
  label: string;
  about: string;
};

/** This part's state for the view: `init` runs once per key. */
export function part<T>(ctx: Ctx, key: string, init: () => T): T {
  const m = ctx.local(() => new Map<string, unknown>());
  if (!m.has(key)) m.set(key, init());
  return m.get(key) as T;
}

/** Choice cards plus the options of the chosen part. Only the chosen part's controls are in the page, so test ids and ids never repeat. */
const chooser = (ctx: Ctx, o: { id: string; legend: string; param: string; parts: Part[] }) => part(ctx, `chooser-${o.id}`, () => {
  const radios = radioGroup({
    name: o.id, legend: o.legend, value: presetOf(ctx.params, o.param, o.parts.map((p) => p.key), o.parts[0].key), testid: (v) => `${o.id}-${v}`, onChange: () => ctx.refresh(),
    options: o.parts.map((p) => [p.key, p.label, p.about]),
  });
  const host = h("div", { class: "part" });
  const built = new Map<string, HTMLElement>();
  let shown = "";
  const cur = () => o.parts.find((p) => p.key === radios.value()) ?? o.parts[0];
  const show = () => {
    const p = cur();
    if (p.key === shown) return;
    shown = p.key;
    if (!built.has(p.key)) built.set(p.key, p.options(ctx));
    host.replaceChildren(built.get(p.key)!);
  };
  show();
  return { el: h("div", { class: "parts" }, radios.el, host), cur, show };
});

/** The ToolDef hooks that hand over to the chosen part. Spread into the tool: `{ id, title, ..., ...delegate(...) }`. */
export function delegate(o: { id: string; legend: string; param: string; parts: Part[]; idle: string; absent?: Record<string, string> }): Pick<ToolDef, "options" | "sync" | "warnings" | "ready" | "whyDisabled" | "primaryLabel" | "run" | "onError"> {
  const c = (ctx: Ctx) => chooser(ctx, o);
  /** A link that asks for a part this browser can't offer says why (`absent`), instead of quietly opening another one. */
  const missing = (ctx: Ctx): string[] => { const asked = ctx.params.get(o.param) ?? ""; return o.absent && Object.hasOwn(o.absent, asked) && !o.parts.some((p) => p.key === asked) ? [o.absent[asked]] : []; };
  return {
    options: (ctx) => c(ctx).el,
    sync(ctx) { c(ctx).show(); c(ctx).cur().sync?.(ctx); },
    warnings: (ctx) => [...missing(ctx), ...(c(ctx).cur().warnings?.(ctx) ?? [])],
    ready: (ctx) => c(ctx).cur().ready?.(ctx) ?? ctx.files.length > 0,
    whyDisabled: (ctx) => c(ctx).cur().whyDisabled?.(ctx) ?? o.idle,
    primaryLabel: (ctx) => c(ctx).cur().primaryLabel(ctx),
    run: (ctx) => c(ctx).cur().run(ctx),
    onError: (ctx, e) => c(ctx).cur().onError?.(ctx, e) ?? false,
  };
}
