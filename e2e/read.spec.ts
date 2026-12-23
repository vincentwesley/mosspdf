// Read and annotate: find words, mark matches, drag a highlight over text, pin a note, draw, undo/redo, save as real PDF annotations.
// The fixture fails the test on any request after the seal.
import { resolve } from "node:path";
import * as pdfjs from "pdfjs-dist/legacy/build/pdf.mjs";
import type { Page } from "@playwright/test";
import { test, expect, checkA11y, downloadAndCheck, loadApp, qpdfCheck } from "./fixtures";

const overlay = (page: Page, i = 0) => page.getByTestId("pv-overlay").nth(i);
const load = async (page: Page, name: string) => {
  await loadApp(page, "/#/read");
  await page.getByTestId("file-input").setInputFiles(resolve(`tests/corpus/generated/${name}.pdf`));
  await expect(page.locator('[data-testid="file-row"][data-status="ready"]')).toHaveCount(1);
};
/** Picks a tool mode. A DOM click on the radio itself: a forced pointer click at its spot could land on whatever sits over it after the reader scrolls (seen in Firefox). */
async function mode(page: Page, v: string) {
  await page.getByTestId(`rdr-mode-${v}`).dispatchEvent("click");
  await expect(page.getByTestId(`rdr-mode-${v}`)).toBeChecked();
}
async function annots(bytes: Buffer) {
  const task = pdfjs.getDocument({ data: new Uint8Array(bytes), verbosity: 0 });
  const doc = await task.promise;
  try {
    const out: { page: number; subtype: string; contents: string }[] = [];
    for (let i = 1; i <= doc.numPages; i++) for (const a of await (await doc.getPage(i)).getAnnotations()) out.push({ page: i, subtype: a.subtype, contents: a.contentsObj?.str ?? "" });
    return out;
  } finally { await task.destroy(); }
}

test("R-E2E-1 find, mark all matches, drag a highlight, add a note, draw, undo and redo, save as annotations", async ({ page }) => {
  await load(page, "plain-3p");
  await expect(page.getByTestId("primary-action")).toBeDisabled();
  await expect(page.getByTestId("primary-why")).toHaveText("Mark something first: highlight text, add a note or draw.");
  await expect(page.getByTestId("rdr-page-now")).toHaveText("Page 1 of 3");

  // find
  await page.getByTestId("rdr-q").fill("page-marker");
  await expect(page.getByTestId("rdr-count")).toHaveText(/^Match 1 of 3, page 1\./);
  await page.getByTestId("rdr-q").press("Enter");
  await expect(page.getByTestId("rdr-count")).toHaveText(/^Match 2 of 3, page 2\./);
  await page.getByTestId("rdr-q").press("Shift+Enter");
  await expect(page.getByTestId("rdr-count")).toHaveText(/^Match 1 of 3/);
  await expect(page.getByTestId("rdr-hit").first()).toBeVisible();

  // drag across the first match in Highlight mode: the highlight follows the words
  await mode(page, "highlight");
  await overlay(page).getByTestId("rdr-hit").first().scrollIntoViewIfNeeded();
  const hit = (await overlay(page).getByTestId("rdr-hit").first().boundingBox())!;
  await page.mouse.move(hit.x + 2, hit.y + hit.height / 2);
  await page.mouse.down();
  await page.mouse.move(hit.x + hit.width / 2, hit.y + hit.height / 2, { steps: 4 });
  await page.mouse.move(hit.x + hit.width - 2, hit.y + hit.height / 2, { steps: 4 });
  await page.mouse.up();
  await expect(page.getByTestId("rdr-row")).toHaveCount(1);
  await expect(page.getByTestId("rdr-row").first()).toContainText("Highlight, page 1: “PAGE-MARKER");

  // mark the other matches as underlines
  await page.getByTestId("rdr-style-underline").check();
  await page.getByTestId("rdr-mark-all").click();
  await expect(page.getByTestId("rdr-row")).toHaveCount(4);

  // a note: the save button waits until it has text
  await mode(page, "note");
  await overlay(page, 1).click({ position: { x: 300, y: 300 } });
  await expect(page.getByTestId("rdr-note")).toHaveCount(1);
  await expect(page.getByTestId("rdr-comment").and(page.locator(":focus"))).toHaveCount(1);
  await expect(page.getByTestId("primary-action")).toBeDisabled();
  await expect(page.getByTestId("primary-why")).toHaveText("Type something in each note, or remove the empty ones.");
  await page.keyboard.type("Ask about page two");
  await expect(page.getByTestId("primary-action")).toBeEnabled();

  // draw on page 3
  await mode(page, "draw");
  await overlay(page, 2).scrollIntoViewIfNeeded();
  const b3 = (await overlay(page, 2).boundingBox())!;
  const cy = b3.y + Math.min(b3.height, 500) / 2 + 120;
  await page.mouse.move(b3.x + 100, cy);
  await page.mouse.down();
  for (const [dx, dy] of [[140, 60], [180, 20], [220, 70]]) await page.mouse.move(b3.x + dx, cy + dy, { steps: 5 });
  await page.mouse.up();
  await expect(page.getByTestId("rdr-row")).toHaveCount(6);

  // undo / redo / remove
  await page.getByTestId("rdr-undo").click();
  await expect(page.getByTestId("rdr-row")).toHaveCount(5);
  await page.getByTestId("rdr-redo").click();
  await expect(page.getByTestId("rdr-row")).toHaveCount(6);
  await page.getByTestId("rdr-row").filter({ hasText: "Underline, page 3" }).getByTestId("rdr-remove").click();
  await expect(page.getByTestId("rdr-row")).toHaveCount(5);
  await page.getByTestId("rdr-comment").first().fill("Main point");

  await expect(page.getByTestId("primary-action")).toHaveText("Save with 5 notes");
  await page.getByTestId("primary-action").click();
  const dl = await downloadAndCheck(page, () => page.getByTestId("result-download").click());
  expect(qpdfCheck(dl.path).ok).toBe(true);
  expect(dl.name).toBe("plain-3p-notes.pdf");
  const a = await annots(dl.bytes);
  expect(a.map((x) => `${x.page}:${x.subtype}`).sort()).toEqual(["1:Highlight", "2:Text", "2:Underline", "3:Ink", "1:Underline"].sort());
  expect(a.find((x) => x.subtype === "Highlight")!.contents).toBe("Main point");
  expect(a.find((x) => x.subtype === "Text")!.contents).toBe("Ask about page two");
});

test("R-E2E-2 contents list jumps to its page; notes already in the file are listed; keyboard note", async ({ page }) => {
  await load(page, "outline");
  await expect(page.getByTestId("rdr-toc-item")).toHaveCount(4);
  await page.getByTestId("rdr-tocbox").evaluate((d) => ((d as HTMLDetailsElement).open = true));
  await page.getByTestId("rdr-toc-item").nth(2).click();
  await expect(page.getByTestId("rdr-page-now")).toHaveText("Page 3 of 4");
  if (await page.getByTestId("rdr-go").isVisible()) { // phones jump with the contents list; the page field shows from 641 px
    await page.getByTestId("rdr-go").fill("1");
    await page.getByTestId("rdr-go").press("Enter");
    await expect(page.getByTestId("rdr-page-now")).toHaveText("Page 1 of 4");
  }

  await load(page, "links-annots");
  await expect(page.getByTestId("rdr-oldbox")).toBeVisible();
  await page.getByTestId("rdr-oldbox").evaluate((d) => ((d as HTMLDetailsElement).open = true));
  await expect(page.getByTestId("rdr-old")).toHaveCount(1);
  await expect(page.getByTestId("rdr-old")).toContainText("Note, page 1: Sample comment");
  await page.getByTestId("rdr-notepage").fill("2");
  await page.getByTestId("rdr-add-note").click();
  await page.getByTestId("rdr-row").filter({ hasText: /Note, page 2/ }).waitFor(); // waitFor, not expect(): that pairing crashes Firefox in the following axe run (#43)
  await page.keyboard.type("Typed by keyboard");
  await checkA11y(page, "read-tool");
  await page.getByTestId("primary-action").click();
  const dl = await downloadAndCheck(page, () => page.getByTestId("result-download").click());
  const a = await annots(dl.bytes);
  expect(a.filter((x) => x.subtype === "Text").map((x) => x.contents)).toEqual(["Sample comment", "Typed by keyboard"]);
});
