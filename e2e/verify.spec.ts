// Check signatures (D46): signed fixtures in tests/fixtures/signatures (scripts/make-signed.mjs).
import { resolve } from "node:path";
import type { Page } from "@playwright/test";
import { test, expect, checkA11y, downloadAndCheck, expectNoOverflow, loadApp } from "./fixtures";

const sig = (n: string) => resolve("tests/fixtures/signatures", n);
const add = (page: Page, path: string) => page.getByTestId("file-input").setInputFiles([path]);

test.describe("Check signatures", () => {
  test("a valid signature: who signed, unchanged, report", async ({ page }) => {
    await loadApp(page, "/#/verify");
    await add(page, sig("signed-rsa.pdf"));
    await expect(page.getByTestId("sig-summary")).toHaveText("1 signature, valid. The file hasn't changed since it was signed.");
    const item = page.getByTestId("sig-item");
    await expect(item).toHaveAttribute("data-state", "intact");
    await expect(item).toContainText("Signed by Ada Tester (made up) (MossPDF test corpus)");
    await expect(item).toContainText("self-signed");
    await expect(item).toContainText("Reason: I approve this test file");
    await page.getByTestId("sig-trust").filter({ hasText: /can't tell whether a certificate is trusted/ }).waitFor(); // waitFor before axe (#43)
    await checkA11y(page, "verify intact");
    await expectNoOverflow(page);
    await page.getByTestId("primary-action").click();
    const dl = await downloadAndCheck(page, () => page.getByTestId("result-download").click());
    expect(dl.name).toBe("signed-rsa-signatures.txt");
    expect(dl.bytes.toString("utf8")).toContain("1. Signature1: Signature valid: unchanged since signed");
  });

  test("changed after signing: save the version that was signed", async ({ page }) => {
    await loadApp(page, "/#/verify");
    await add(page, sig("signed-then-edited.pdf"));
    await expect(page.getByTestId("sig-item")).toHaveAttribute("data-state", "changed");
    const dl = await downloadAndCheck(page, () => page.getByTestId("sig-save-signed").click());
    expect(dl.name).toBe("signed-then-edited-as-signed-1.pdf");
    expect(dl.bytes.length).toBe(17954); // exactly signed-rsa.pdf
  });

  test("tampered: not valid", async ({ page }) => {
    await loadApp(page, "/#/verify");
    await add(page, sig("signed-tampered.pdf"));
    await expect(page.getByTestId("sig-summary")).toHaveText("1 signature: 1 not valid.");
    await page.getByTestId("sig-item").filter({ hasText: /changed since it was signed/ }).waitFor(); // waitFor before axe (#43)
    await checkA11y(page, "verify broken");
  });

  test("no signatures: nothing to report", async ({ page }) => {
    await loadApp(page, "/#/verify");
    await add(page, resolve("tests/corpus/generated/plain-3p.pdf"));
    await expect(page.getByTestId("sig-summary")).toHaveText("This PDF has no digital signatures.");
    await expect(page.getByTestId("primary-action")).toBeDisabled();
  });

  test("two signatures in order", async ({ page }) => {
    await loadApp(page, "/#/verify");
    await add(page, sig("signed-twice.pdf"));
    await expect(page.getByTestId("sig-item")).toHaveCount(2);
    await expect(page.getByTestId("sig-item").nth(0)).toContainText("another signature came later");
    await expect(page.getByTestId("sig-item").nth(1)).toHaveAttribute("data-state", "intact");
  });

  test("one it can't vouch for says so, and never reads as valid", async ({ page }) => {
    await loadApp(page, "/#/verify");
    await add(page, sig("signed-two-signers.pdf"));
    await expect(page.getByTestId("sig-summary")).toHaveText("1 signature: 1 couldn't be checked.");
    await expect(page.getByTestId("sig-item")).toContainText("more than one signer");
    await expect(page.getByTestId("sig-item")).not.toContainText("exactly as it was");
  });
});
