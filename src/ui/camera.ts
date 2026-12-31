import { btn, h } from "./dom";
import { intakeFiles } from "./dropzone";

/** A "Take a photo" button: on phones it opens the back camera, elsewhere the file picker. The photos go to the current view like dropped files. */
export function cameraButton(testid: string, cls = "hs-btn hs-btn--secondary"): DocumentFragment {
  const input = h("input", { type: "file", class: "sr-only", attrs: { accept: "image/*", capture: "environment", tabindex: -1, "aria-hidden": "true", "data-testid": `${testid}-input` } });
  input.addEventListener("change", () => {
    const files = [...(input.files ?? [])];
    input.value = "";
    if (files.length) intakeFiles(files);
  });
  const f = document.createDocumentFragment();
  f.append(btn("Take a photo", () => input.click(), { class: cls, attrs: { "data-testid": testid } }), input);
  return f;
}
