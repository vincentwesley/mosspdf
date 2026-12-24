// Save back to the same file (D44): Chromium's file picker gives a handle; after a tool runs, "Save to <name>"
// writes the result over that file, with Undo. Faked handles here: the test reads what was "on disk".
import { resolve } from "node:path";
import { readFileSync } from "node:fs";
import type { Page } from "@playwright/test";
import { test, expect, loadApp } from "./fixtures";

type Disk = { bytes: number[]; writes: number; perm: string; asked: number };
const ORIGINAL = [...readFileSync(resolve("tests/corpus/generated/plain-3p.pdf"))];

/** A fake showOpenFilePicker that hands out one handle for "report.pdf"; a real visitor, not a test browser. */
async function fakePicker(page: Page, perm: "granted" | "denied" | "prompt-yes" | "prompt-no") {
  await page.addInitScript(([b, p]) => {
    Object.defineProperty(navigator, "webdriver", { get: () => false });
    const disk: Disk = { bytes: b as number[], writes: 0, perm: p as string, asked: 0 };
    (window as unknown as { __disk: Disk }).__disk = disk;
    const handle = {
      kind: "file", name: "report.pdf",
      getFile: async () => new File([new Uint8Array(disk.bytes)], "report.pdf", { type: "application/pdf" }),
      queryPermission: async () => (disk.perm === "granted" ? "granted" : "prompt"),
      requestPermission: async () => { disk.asked++; return disk.perm === "prompt-yes" || disk.perm === "granted" ? "granted" : "denied"; },
      createWritable: async () => {
        const parts: Uint8Array[] = [];
        return {
          write: async (blob: Blob) => { parts.push(new Uint8Array(await blob.arrayBuffer())); },
          close: async () => { disk.bytes = parts.flatMap((u) => [...u]); disk.writes++; },
        };
      },
    };
    Object.defineProperty(window, "showOpenFilePicker", { configurable: true, value: async () => [handle] });
  }, [ORIGINAL, perm] as const);
}
const disk = (page: Page) => page.evaluate(() => (window as unknown as { __disk: Disk }).__disk);

test.describe("save back to the same file", () => {
  test.skip(({ browserName }) => browserName !== "chromium", "showOpenFilePicker is a Chromium API");

  test("a PDF chosen with the picker can be saved over, and Undo puts it back", async ({ page }) => {
    await fakePicker(page, "prompt-yes");
    await loadApp(page, "/#/compress");
    await page.getByTestId("choose-files").click();
    await expect(page.getByTestId("file-row")).toHaveCount(1);
    await page.getByTestId("primary-action").click();
    const back = page.getByTestId("result-save-back");
    await expect(back).toHaveText("Save to report.pdf");
    await back.click();
    await expect(page.getByTestId("toasts")).toContainText("Saved to report.pdf.");
    const after = await disk(page);
    expect(after.asked).toBe(1); // the browser's own prompt asked once
    expect(after.writes).toBe(1);
    expect(Buffer.from(after.bytes).subarray(0, 5).toString()).toBe("%PDF-");
    expect(after.bytes).not.toEqual(ORIGINAL);

    await page.getByTestId("toasts").getByRole("button", { name: "Undo" }).click();
    await expect(page.getByTestId("toasts")).toContainText("report.pdf is back as it was.");
    const undone = await disk(page);
    expect(undone.writes).toBe(2);
    expect(undone.bytes).toEqual(ORIGINAL);
  });

  test("saying no to the browser's prompt leaves the file alone", async ({ page }) => {
    await fakePicker(page, "prompt-no");
    await loadApp(page, "/#/compress");
    await page.getByTestId("choose-files").click();
    await page.getByTestId("primary-action").click();
    await page.getByTestId("result-save-back").click();
    await expect(page.getByTestId("toasts")).toContainText("report.pdf wasn't changed. Use Download to save a copy instead.");
    const d = await disk(page);
    expect(d.writes).toBe(0);
    expect(d.bytes).toEqual(ORIGINAL);
  });

  test("no handle (plain file input), no button", async ({ page }) => {
    await loadApp(page, "/#/compress");
    await page.getByTestId("file-input").setInputFiles(resolve("tests/corpus/generated/plain-3p.pdf"));
    await page.getByTestId("primary-action").click();
    await expect(page.getByTestId("result-download")).toBeVisible();
    await expect(page.getByTestId("result-save-back")).toHaveCount(0);
  });
});
