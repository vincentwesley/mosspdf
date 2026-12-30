// "Try with a sample": made-up files for people who want to see a tool work before they trust it with their own. Drawn on the device
// (ops/sample.ts and a canvas here), so the page stays sealed and nothing is downloaded.
import { tagged } from "../core/exif";
import { opsReady, opsRpc } from "../core/engines";
import { openDoc, renderThumb } from "../core/render";
import type { SampleKind } from "../ops/sample";
import type { ImageInput, OpResult } from "../ops";
import type { ToolDef } from "../tools/types";
import { announce, btn } from "./dom";
import { intakeFiles } from "./dropzone";
import { toast } from "./toast";

type Kind = SampleKind | "photo" | "scan";
const NAME: Record<Kind, string> = {
  letter: "Sample letter.pdf", changed: "Sample letter, changed.pdf", form: "Sample form.pdf", blank: "Sample blank form.pdf",
  damaged: "Sample damaged letter.pdf", scan: "Sample scan.pdf", photo: "Sample photo of a page.jpg",
};
/** What shows a tool at its best; every other tool gets the letter. Check signatures has none: a signed sample would need a certificate. */
const FOR: Record<string, Kind[]> = {
  merge: ["letter", "blank"], "wf-apply": ["letter", "blank"], compare: ["letter", "changed"], fill: ["form"], flatten: ["form"], "create-form": ["blank"], sign: ["blank"],
  repair: ["damaged"], ocr: ["scan"], "extract-images": ["scan"], photo: ["photo"], scan: ["photo"], "images-to-pdf": ["photo"], verify: [],
};
const kinds = (tool: string) => FOR[tool] ?? ["letter"];

const pdf = async (kind: SampleKind) => { await opsReady; return opsRpc.call<Uint8Array>("samplePdf", { kind }); };

/** The letter's first page, lying a little askew: flat on a scanner, or photographed on a desk. */
async function picture(photo: boolean): Promise<{ bytes: Uint8Array; width: number; height: number }> {
  const doc = await openDoc(await pdf("letter"));
  const page = document.createElement("canvas"), out = document.createElement("canvas");
  await renderThumb(doc, 1, 0, page, 1240 / Math.min(window.devicePixelRatio || 1, 2)).done;
  void doc.loadingTask.destroy();
  const w = (out.width = photo ? 1500 : 1240), h = (out.height = photo ? 2000 : 1754), g = out.getContext("2d")!;
  g.fillStyle = photo ? "#6b5644" : "#f4f3ef";
  g.fillRect(0, 0, w, h);
  g.translate(w / 2, h / 2);
  g.rotate(((photo ? -4 : 1.3) * Math.PI) / 180);
  if (photo) { g.shadowColor = "rgba(0,0,0,.45)"; g.shadowBlur = 40; g.shadowOffsetY = 14; }
  g.drawImage(page, -620, -877, 1240, 1754);
  g.resetTransform();
  g.shadowColor = "transparent";
  const light = g.createLinearGradient(0, 0, w, h); // daylight from one corner, or a scanner's grey edge
  light.addColorStop(0, "rgba(0,0,0,0)");
  light.addColorStop(1, `rgba(30,24,10,${photo ? 0.28 : 0.07})`);
  g.fillStyle = light;
  g.fillRect(0, 0, w, h);
  const blob = await new Promise<Blob>((ok, no) => out.toBlob((b) => (b ? ok(b) : no(new Error("no picture"))), "image/jpeg", 0.82));
  page.width = out.width = 0;
  return { bytes: new Uint8Array(await blob.arrayBuffer()), width: w, height: h };
}

async function make(kind: Kind): Promise<File> {
  let bytes: Uint8Array;
  if (kind === "photo") bytes = tagged((await picture(true)).bytes);
  else if (kind === "scan") {
    const image: ImageInput = { name: NAME.scan, format: "jpeg", ...(await picture(false)) };
    bytes = (await opsRpc.call<OpResult>("imagesToPdf", { images: [image], options: { size: "a4", margin: 0 }, o: { producerCredit: false } })).bytes;
  } else bytes = await pdf(kind);
  return new File([bytes as Uint8Array<ArrayBuffer>], NAME[kind], { type: kind === "photo" ? "image/jpeg" : "application/pdf" });
}

/** Makes the samples for `tool` and hands them to the view as if they had been dropped, unless the visitor has moved on by then. */
export async function trySample(tool: string): Promise<void> {
  const from = location.hash;
  try {
    const files = await Promise.all(kinds(tool).map(make));
    if (location.hash !== from) return;
    intakeFiles(files);
    announce(files.length > 1 ? "Loaded two samples." : "Loaded a sample.");
  } catch { toast("The sample couldn't be made in this browser. Your own files still work."); }
}

export function sampleButton(tool: ToolDef): HTMLElement | null {
  if (tool.noFiles || !tool.run || !kinds(tool.id).length) return null;
  const b: HTMLButtonElement = btn("Try with a sample", () => { b.disabled = true; void trySample(tool.id).finally(() => { b.disabled = false; }); }, { class: "hs-btn hs-btn--secondary", attrs: { "data-testid": "dz-sample" } }) as HTMLButtonElement;
  return b;
}
