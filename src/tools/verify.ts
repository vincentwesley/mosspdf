// Check signatures (D46): who signed a PDF and whether it changed afterwards, checked on the device. Report and signed versions to save.
import { errorMessage } from "../core/store";
import { details, headline, sigReportText, summaryLine, TRUST_NOTE } from "../core/sigreport";
import type { SigCheckResult, SigReport } from "../ops/signatures";
import { h } from "../ui/dom";
import { saveResult } from "../ui/download";
import type { Ctx, ToolDef } from "./types";

interface State { key: string; status: "idle" | "checking" | "done" | "error"; report?: SigCheckResult; error?: string }
const LOOK = { intact: "pass", changed: "warn", unknown: "warn", broken: "fail" } as const;
const stem = (n: string) => n.replace(/\.pdf$/i, "");

const ui = (ctx: Ctx) => ctx.local(() => {
  const out = h("div", { class: "scan", attrs: { "data-testid": "sig-result" } });
  return { s: { key: "", status: "idle" } as State, out, box: h("div", { class: "scanbox" }, out) };
});

function row(ctx: Ctx, s: SigReport, i: number) {
  const f = ctx.file;
  const asSigned = s.state === "changed" && f && s.revisionEnd > 0 && s.revisionEnd < f.bytes.length;
  return h("li", { class: `scan__item a11y a11y--${LOOK[s.state]}`, attrs: { "data-testid": "sig-item", "data-state": s.state } },
    h("p", { class: "scan__what" }, h("strong", { text: headline(s) }), h("span", { class: "scan__where", text: ` · ${s.field}` })),
    ...details(s).lead.map((d) => h("p", { text: d })),
    h("ul", { class: "sig__meta", attrs: { role: "list" } }, ...details(s).meta.map((d) => h("li", { text: d }))),
    asSigned && h("p", {}, h("button", { class: "hs-btn hs-btn--secondary", type: "button", text: "Save the signed version", attrs: { "data-testid": "sig-save-signed" },
      on: { click: () => void saveResult({ bytes: f.bytes.slice(0, s.revisionEnd), name: `${stem(f.name)}-as-signed-${i + 1}.pdf`, warnings: [] }) } })));
}

function draw(ctx: Ctx) {
  const { s, out } = ui(ctx);
  const kids: Node[] = [];
  if (s.status === "checking") kids.push(h("p", { class: "hs-banner hs-banner--info", text: "Checking…", attrs: { role: "status" } }));
  if (s.status === "error") kids.push(h("p", { class: "hs-banner hs-banner--danger", text: s.error ?? "", attrs: { role: "alert" } }));
  const r = s.report;
  if (r) {
    const bad = r.signatures.some((x) => x.state === "broken");
    kids.push(h("p", { class: `hs-banner ${bad ? "hs-banner--danger" : "hs-banner--info"}`, text: summaryLine(r), attrs: { role: "status", "data-testid": "sig-summary" } }));
    if (r.signatures.length) kids.push(h("ol", { class: "scan__list", attrs: { role: "list" } }, ...r.signatures.map((x, i) => row(ctx, x, i))));
  }
  kids.push(h("p", { class: "field__hint", text: TRUST_NOTE, attrs: { "data-testid": "sig-trust" } }));
  out.replaceChildren(...kids);
}

export const verify: ToolDef = {
  id: "verify", title: "Check signatures", heading: "Check the signatures in a PDF", group: "Fill and sign",
  blurb: "See who signed and if it changed.",
  lede: "Shows each digital signature in a PDF, who it says signed, and whether the file changed after they signed. Checked on your device.",
  how: "Add a signed PDF. If it changed after signing, you can save the version that was signed.",
  accepts: "pdf",
  next: [],
  options(ctx) { draw(ctx); return ui(ctx).box; },
  sync(ctx) {
    const u = ui(ctx);
    const f = ctx.file;
    u.box.hidden = !f;
    const key = f ? `${f.id}:${f.rev ?? 0}` : "";
    if (key === u.s.key) return;
    Object.assign(u.s, { key, status: f ? "checking" : "idle", report: undefined, error: undefined });
    draw(ctx);
    if (!f) return;
    void ctx.call<SigCheckResult>("checkSignatures", { file: ctx.input(f) })
      .then((r) => { if (u.s.key === key) Object.assign(u.s, { status: "done", report: r }); })
      .catch((e) => { if (u.s.key === key) Object.assign(u.s, { status: "error", error: errorMessage(e) }); })
      .finally(() => { if (u.s.key === key) draw(ctx); ctx.refresh(); });
  },
  ready: (ctx) => !!ui(ctx).s.report?.signatures.length,
  whyDisabled: (ctx) => {
    const s = ui(ctx).s;
    return !ctx.file ? "Add a signed PDF first." : s.status === "error" ? "The check could not run on this file." : s.report ? "There are no signatures to report on." : "Wait for the check to finish.";
  },
  primaryLabel: () => "Save report",
  summary: () => "The report is a plain text file.",
  async run(ctx) {
    const f = ctx.file!;
    return [{ bytes: new TextEncoder().encode(sigReportText(f.name, ui(ctx).s.report!)), name: `${stem(f.name)}-signatures.txt`, warnings: [] }];
  },
};
