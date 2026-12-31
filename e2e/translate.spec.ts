// Translate (D48): Convert's "Translated" part, with a stand-in for Chrome's Translator API (real language packs can't download in tests).
import { resolve } from "node:path";
import { unzipSync } from "fflate";
import type { Page } from "@playwright/test";
import { test, expect, checkA11y, downloadAndCheck, loadApp } from "./fixtures";

const corpus = (n: string) => resolve("tests/corpus/generated", `${n}.pdf`);

async function fakeTranslator(page: Page) {
  await page.addInitScript(() => {
    const calls: string[] = [];
    Object.defineProperty(window, "__trCalls", { value: calls });
    Object.defineProperty(window, "Translator", { configurable: true, value: {
      availability: async () => "downloadable",
      create: async (o: { targetLanguage: string; monitor?: (m: { addEventListener: (t: string, f: (e: { loaded: number }) => void) => void }) => void }) => {
        o.monitor?.({ addEventListener: (_t, f) => f({ loaded: 1 }) });
        return { translate: async (t: string) => { calls.push(t); return `[${o.targetLanguage}] ${t.toUpperCase()}`; }, destroy() {} };
      },
    } });
    Object.defineProperty(window, "LanguageDetector", { configurable: true, value: {
      availability: async () => "available",
      create: async () => ({ detect: async () => [{ detectedLanguage: "en", confidence: 0.95 }] }),
    } });
  });
}

test.describe("Translate", () => {
  test("translates every paragraph, as Word and as text", async ({ page }) => {
    await fakeTranslator(page);
    await loadApp(page, "/#/convert?to=translate");
    await page.getByTestId("file-input").setInputFiles([corpus("plain-3p")]);
    await expect(page.getByTestId("tr-detected")).toHaveText("Looks like English.");
    await page.getByTestId("tr-to").selectOption("fr");
    await expect(page.getByTestId("primary-action")).toHaveText("Translate to French");
    await page.getByTestId("tr-note").waitFor(); // waitFor before axe (#43)
    await checkA11y(page, "translate");
    await page.getByTestId("primary-action").click();
    const docx = await downloadAndCheck(page, () => page.getByTestId("result-download").click());
    expect(docx.name).toBe("plain-3p-fr.docx");
    const xml = new TextDecoder().decode(unzipSync(new Uint8Array(docx.bytes))["word/document.xml"]);
    expect(xml).toContain("[fr] PAGE-MARKER P1");
    expect(xml).toContain("[fr] PAGE-MARKER P3");

    await page.getByTestId("opts-change").click(); // options fold after a result
    await page.getByTestId("tr-txt").check();
    await page.getByTestId("primary-action").click();
    const txt = await downloadAndCheck(page, () => page.getByTestId("result-download").click());
    expect(txt.name).toBe("plain-3p-fr.txt");
    const text = txt.bytes.toString("utf8");
    expect(text).toContain("translated from English to French");
    expect(text).toContain("--- Page 2 ---\r\n[fr] PAGE-MARKER P2");
  });

  test("same language twice can't run", async ({ page }) => {
    await fakeTranslator(page);
    await loadApp(page, "/#/convert?to=translate");
    await page.getByTestId("file-input").setInputFiles([corpus("plain-3p")]);
    await page.getByTestId("tr-to").selectOption("en");
    await expect(page.getByTestId("primary-action")).toBeDisabled();
  });

  test("browsers without the API don't offer it", async ({ page }) => {
    await page.addInitScript(() => { Object.defineProperty(window, "Translator", { configurable: true, value: undefined }); });
    await loadApp(page, "/#/convert");
    await expect(page.getByTestId("cv-to-docx")).toBeAttached();
    await expect(page.getByTestId("cv-to-translate")).toHaveCount(0);
    await expect(page.getByTestId("warnings")).toBeEmpty();
    // a link straight to it (from its own page or the help) says why it isn't there, before any file is added
    await page.goto("/#/convert?to=translate");
    await page.getByTestId("warnings").getByText(/desktop Chrome and Edge.*Nothing was sent anywhere/).waitFor(); // waitFor before axe (#43)
    await expect(page.getByTestId("cv-to-docx")).toBeChecked();
    await checkA11y(page, "convert without a translator");
  });
});
