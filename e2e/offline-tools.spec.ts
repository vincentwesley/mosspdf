// Inbox 280: the newer tools after one visit to the home page only, with the network off. Each tool opens as a fresh page.
// The fixture polices the seal on the way: any request the page itself makes after it fails the test.
import { resolve } from "node:path";
import type { Page } from "@playwright/test";
import { test, expect, downloadAndCheck, loadApp, waitForSeal } from "./fixtures";
import { readPdf } from "../tests/helpers/qpdf";

test.use({ serviceWorkers: "allow" });

const pdf = (n: string) => resolve("tests/corpus/generated", `${n}.pdf`);
/** Opens a tool as a fresh, still offline, page: the service worker answers everything. */
const go = async (page: Page, route: string) => { await page.evaluate((r) => { location.hash = r; }, route); await page.reload(); await waitForSeal(page); };
const save = async (page: Page) => { await page.getByTestId("primary-action").click(); return downloadAndCheck(page, () => page.getByTestId("result-download").first().click()); };

test("read, scan, document to PDF, Bates numbers, signatures and translate all work offline after one visit home", async ({ page, context, browserName }) => {
  test.skip(browserName === "firefox", "Firefox: context.setOffline is broken with service workers (docs/spikes/csp.md)");
  test.setTimeout(150_000);
  // A stand-in for Chrome's translator (real language packs can't download in a test browser), as in translate.spec.ts.
  await page.addInitScript(() => {
    Object.defineProperty(window, "Translator", { configurable: true, value: { availability: async () => "available", create: async () => ({ translate: async (t: string) => `<${t}>`, destroy: () => {} }) } });
  });
  await loadApp(page, "/");
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.reload(); // now controlled by the service worker
  await waitForSeal(page);
  await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
  await context.setOffline(true);
  await page.reload();
  await waitForSeal(page);

  await test.step("Read and annotate", async () => {
    await go(page, "/read");
    await page.getByTestId("file-input").setInputFiles(pdf("plain-3p"));
    await page.getByTestId("rdr-q").fill("page-marker");
    await expect(page.getByTestId("rdr-count")).toHaveText(/^Match 1 of 3/);
    await page.getByTestId("rdr-mark-all").click();
    expect((await save(page)).bytes.toString("latin1")).toMatch(/^%PDF/);
  });
  await test.step("Bates numbers", async () => {
    await go(page, "/page-numbers?do=bates");
    await page.getByTestId("file-input").setInputFiles(pdf("plain-3p"));
    await expect(page.getByTestId("kind-bates")).toBeChecked();
    expect((await readPdf((await save(page)).bytes))[2].text).toContain("000003");
  });
  await test.step("Check signatures", async () => {
    await go(page, "/verify");
    await page.getByTestId("file-input").setInputFiles(resolve("tests/fixtures/signatures/signed-rsa.pdf"));
    await expect(page.getByTestId("sig-summary")).toHaveText("1 signature, valid. The file hasn't changed since it was signed.");
  });
  await test.step("Translate", async () => {
    await go(page, "/convert?to=translate");
    await page.getByTestId("file-input").setInputFiles(pdf("plain-3p"));
    expect((await save(page)).name).toMatch(/\.docx$/);
  });
  await test.step("Document to PDF, with a script the standard fonts don't have", async () => {
    await go(page, "/doc-to-pdf");
    await page.getByTestId("dtp-input").setInputFiles({ name: "notes.md", mimeType: "text/markdown", buffer: Buffer.from("# Привет\n\nOffline text.") });
    const out = await save(page);
    expect((await readPdf(out.bytes))[0].text).toContain("Привет");
  });
  await test.step("Search many PDFs", async () => {
    await go(page, "/find");
    await page.getByTestId("fd-input").setInputFiles(pdf("plain-3p"));
    await page.getByTestId("fd-q").fill("page");
    await expect(page.getByTestId("fd-hit").first()).toBeVisible();
  });
  await test.step("Scan to PDF", async () => {
    await go(page, "/scan");
    const url = await page.evaluate(() => {
      const c = document.createElement("canvas"); c.width = 600; c.height = 800;
      const g = c.getContext("2d")!; g.fillStyle = "#333"; g.fillRect(0, 0, 600, 800); g.fillStyle = "#fff"; g.fillRect(80, 90, 440, 620);
      return c.toDataURL("image/png");
    });
    await page.getByTestId("file-input").setInputFiles({ name: "paper.png", mimeType: "image/png", buffer: Buffer.from(url.split(",")[1], "base64") });
    await expect(page.getByTestId("primary-action")).toHaveText("Save as PDF");
    expect((await save(page)).name).toMatch(/\.pdf$/);
  });
  await context.setOffline(false);
});
