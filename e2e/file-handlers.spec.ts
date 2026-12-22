// Files opened from the operating system: manifest declares file_handlers + launch_handler; the page consumes window.launchQueue.
import { resolve } from "node:path";
import { readFileSync } from "node:fs";
import { test, expect, loadApp } from "./fixtures";

test("manifest declares file_handlers for PDFs and pictures and a launch_handler", async ({ request }) => {
  const m = await (await request.get("/manifest.webmanifest")).json();
  expect(m.file_handlers?.[0]?.action).toBe("/");
  expect(Object.keys(m.file_handlers[0].accept)).toEqual(expect.arrayContaining(["application/pdf", "image/png", "image/jpeg"]));
  expect(m.launch_handler?.client_mode).toBe("focus-existing");
});

test("a launchQueue consumer loads the opened PDF into the home workbench", async ({ page }) => {
  test.skip(test.info().project.name !== "chromium", "launchQueue is a Chromium API");
  const bytes = [...readFileSync(resolve("tests/corpus/generated/plain-3p.pdf"))];
  // Fake launchQueue before the app runs; it hands one file to the consumer main.ts registers.
  await page.addInitScript((b) => {
    Object.defineProperty(window, "launchQueue", { configurable: true, value: {
      setConsumer(cb: (p: unknown) => void) {
        setTimeout(() => cb({ files: [{ getFile: async () => new File([new Uint8Array(b)], "from-os.pdf", { type: "application/pdf" }) }] }), 50);
      },
    } });
  }, bytes);
  await loadApp(page, "/#/merge"); // launched while another view is open: lands on home
  await expect(page).toHaveURL(/#\/$/);
  await expect(page.getByTestId("bench-name")).toHaveText("from-os.pdf");
});
