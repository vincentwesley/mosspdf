// The bench bar: the working file(s) with what happened to them. Thumb, name, pages and size (before to after when changed), a History list,
// Undo, "Save these steps as a workflow" when every step can chain, and remove. Updates itself; empty when there are no files.
import { store, type LoadedFile } from "../core/store";
import * as bench from "../core/bench";
import { renderThumb } from "../core/render";
import { MAX_FLOWS, loadFlows, saveFlows, type Flow } from "../tools/wf-store";
import { toolById } from "../tools";
import { announce, fmtSize, h, plural } from "./dom";
import { icon } from "./icons";
import { saveResult } from "./download";
import { toast } from "./toast";

bench.bind({
  current: (id) => { const f = store.files.find((x) => String(x.id) === id); return f && { bytes: f.bytes, name: f.name }; },
  apply: (id, bytes, name) => { const f = store.files.find((x) => String(x.id) === id); if (f) void store.replace(f, bytes, name); },
});

// Ctrl/Cmd+Z (palette.ts): undo the newest working file that has a step to undo.
addEventListener("mosspdf:undo", () => {
  if (store.busy) return;
  const f = [...store.files].reverse().find((x) => bench.canUndo(String(x.id)));
  if (f && bench.undo(String(f.id))) announce("Last step undone.");
});

export const benchId = (f: LoadedFile): string => String(f.id);
const stem = (n: string) => n.replace(/\.[^.]+$/, "");
const title = (by: string) => (by === bench.ORIGINAL ? "Original" : (toolById(by)?.title ?? by));

/** Saves the steps as a workflow. Uses the workflow module's own list when it exports `addSaved`, so its in-memory list stays in step with storage. */
async function saveFlow(flow: Flow): Promise<boolean> {
  const m = (await import("../tools/wf-custom")) as unknown as { addSaved?: (f: Flow) => boolean };
  if (m.addSaved) return m.addSaved(flow);
  const flows = loadFlows();
  return flows.length < MAX_FLOWS && saveFlows([...flows, flow]);
}

export function benchBar(opts: { only?: () => LoadedFile[] } = {}): HTMLElement {
  const el = h("section", { class: "bench", hidden: true, attrs: { "aria-label": "Your file", "data-testid": "bench" } });
  const thumbs = new Map<string, HTMLCanvasElement>(); // keyed by file id + bytes identity so a redraw keeps the picture
  const opened = new Set<string>(); // history lists the user opened stay open across redraws
  let saving = "";
  let seen = false;

  function thumb(f: LoadedFile): HTMLElement {
    if (f.thumb) {
      const c = h("canvas", { class: "bench__thumb", attrs: { width: f.thumb.width, height: f.thumb.height, role: "img", "aria-label": `Preview of ${f.name}` } });
      c.getContext("2d")?.drawImage(f.thumb, 0, 0);
      return c;
    }
    const key = `${f.id}:${f.size}:${f.name}`;
    let c = thumbs.get(key);
    if (!c) {
      c = h("canvas", { class: "bench__thumb", attrs: { role: "img", "aria-label": `Preview of page 1 of ${f.name}` } });
      thumbs.set(key, c);
      if (f.status === "ready") { const cv = c; void store.doc(f).then((d) => renderThumb(d, 1, 0, cv, 56).done).catch(() => cv.remove()); }
    }
    return c;
  }

  function row(f: LoadedFile): HTMLElement {
    const id = benchId(f);
    const orig = bench.originalSize(id);
    const size = orig !== undefined && orig !== f.size ? `${fmtSize(orig)} → ${fmtSize(f.size)}` : fmtSize(f.size);
    const meta = f.kind === "image" ? `${f.width} × ${f.height} px · ${size}` : f.status === "ready" && f.info ? `${plural(f.info.pageCount, "page")} · ${size}` : f.status === "loading" ? "Reading…" : size;
    const steps = bench.history(id);
    const outs = bench.outputs(id);
    const kids: (Node | false)[] = [
      h("div", { class: "bench__main" },
        thumb(f),
        h("div", { class: "bench__text" },
          h("p", { class: "bench__name", text: f.name, attrs: { "data-testid": "bench-name" } }),
          h("p", { class: "bench__meta", text: meta, attrs: { "data-testid": "bench-meta" } })),
        h("div", { class: "bench__acts" },
          bench.canUndo(id) && h("button", { class: "hs-btn hs-btn--secondary hs-btn--sm", type: "button", text: "Undo", disabled: store.busy, attrs: { "data-testid": "bench-undo" },
            on: { click: () => { if (bench.undo(id)) announce("Last step undone."); } } }),
          h("button", { class: "bench__x", type: "button", disabled: store.busy, attrs: { "aria-label": `Remove ${f.name}`, title: `Remove ${f.name}`, "data-testid": "bench-remove" },
            on: { click: () => { const snap = store.files.slice(); store.remove(f.id); announce(`${f.name} removed.`); toast(`Removed ${f.name}.`, { label: "Undo", run: () => store.restore(snap) }); } } }, icon("close")))),
    ];
    if (steps.length > 1 || bench.origin(id)) {
      const d = h("details", { class: "bench__hist", attrs: { "data-testid": "bench-history" } },
        h("summary", { text: `History (${plural(Math.max(0, steps.length - 1), "step")})` }),
        bench.origin(id) && h("p", { class: "bench__note", text: bench.origin(id) }),
        h("ol", { class: "bench__steps" }, ...steps.map((s) => h("li", {}, h("span", { class: "bench__by", text: title(s.by) }), h("span", { class: "bench__size", text: fmtSize(s.size) })))),
        bench.freed(id) && h("p", { class: "bench__note", text: bench.FREED_NOTE }));
      d.open = opened.has(id);
      d.addEventListener("toggle", () => { if (d.open) opened.add(id); else opened.delete(id); });
      kids.push(d);
    }
    if (bench.chainable(id)) {
      if (saving === id) {
        const input = h("input", { class: "hs-input", id: `bench-wf-${id}`, type: "text", attrs: { maxlength: 60, "aria-label": "Workflow name", "data-testid": "bench-wf-name" } });
        input.value = `${stem(f.name)} steps`;
        kids.push(h("form", { class: "bench__save", on: { submit: (e) => {
          e.preventDefault();
          const flow = bench.stepsAsFlow(id, input.value.trim() || "My steps");
          saving = "";
          if (!flow) return void toast("These steps can't be saved as a workflow (a name is needed, with 2 to 5 steps).");
          void saveFlow(flow).then((ok) => { toast(ok ? `Saved "${flow.name}". Find it under My workflows.` : "Could not save: you may have reached the limit of saved workflows."); render(); });
          render();
        } } }, input, h("button", { class: "hs-btn hs-btn--sm", type: "submit", text: "Save" }),
          h("button", { class: "hs-btn hs-btn--ghost hs-btn--sm", type: "button", text: "Cancel", on: { click: () => { saving = ""; render(); } } })));
      } else {
        kids.push(h("button", { class: "hs-btn hs-btn--ghost hs-btn--sm bench__wf", type: "button", text: "Save these steps as a workflow", attrs: { "data-testid": "bench-save-flow" }, on: { click: () => { saving = id; render(); queueMicrotask(() => el.querySelector<HTMLInputElement>("[data-testid=bench-wf-name]")?.select()); } } }));
      }
    }
    if (outs.length) {
      kids.push(h("div", { class: "bench__outs" }, h("p", { class: "bench__outh", text: "Outputs" }),
        h("ul", { class: "bench__outl", attrs: { role: "list" } }, ...outs.map((o) => h("li", {}, h("span", { class: "bench__by", text: o.name }), h("span", { class: "bench__size", text: fmtSize(o.bytes.length) }),
          h("button", { class: "hs-btn hs-btn--secondary hs-btn--sm", type: "button", text: "Download", attrs: { "aria-label": `Download ${o.name}`, "data-testid": "bench-output" }, on: { click: () => void saveResult(o) } }))))));
    }
    return h("div", { class: "bench__file", attrs: { "data-testid": "bench-row", "data-file-id": f.id } }, ...kids);
  }

  function render() {
    if (seen && !el.isConnected) { unsubs.forEach((u) => u()); return; }
    seen = seen || el.isConnected;
    const files = opts.only ? opts.only() : store.files;
    bench.prune(store.files.map(benchId));
    el.hidden = !files.length;
    const refocus = el.contains(document.activeElement) ? (document.activeElement as HTMLElement).dataset.testid : "";
    el.replaceChildren(...files.map(row));
    for (const k of [...thumbs.keys()]) if (!files.some((f) => k.startsWith(`${f.id}:`))) thumbs.delete(k);
    if (refocus) el.querySelector<HTMLElement>(`[data-testid=${refocus}]`)?.focus();
  }
  const unsubs = [store.subscribe(render), bench.onBenchChange(render)];
  render();
  return el;
}
