// The form facts of a loaded PDF (fields, XFA, signed), read once per file in the ops worker. Shared by Fill and Sign.
import type { LoadedFile } from "../core/store";
import type { FormInfo } from "../ops/forms";
import type { Ctx } from "../tools/types";

const cache = new WeakMap<LoadedFile, { rev: number; p: Promise<FormInfo> }>();

export function formInfo(ctx: Ctx, f: LoadedFile): Promise<FormInfo> {
  const rev = f.rev ?? 0; // new bytes (a tool result swapped in) mean new fields
  let e = cache.get(f);
  if (e?.rev !== rev) {
    const p = ctx.call<FormInfo>("readForm", { file: ctx.input(f) });
    e = { rev, p };
    cache.set(f, e);
    p.catch(() => { if (cache.get(f) === e) cache.delete(f); });
  }
  return e.p;
}

export const SIGNED_WARNING = "This PDF is digitally signed. Changing it will make the existing digital signature invalid.";
