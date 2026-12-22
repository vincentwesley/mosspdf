// Page viewer: open by click, next/prev keys, zoom keys, Esc returns focus, axe in both themes.
import { resolve } from "node:path";
import type { Page } from "@playwright/test";
import { test, expect, checkA11y, loadApp, setTheme, type Theme } from "./fixtures";

const corpus = (n: string) => resolve("tests/corpus/generated", `${n}.pdf`);
async function open(page: Page) {
  await loadApp(page, "/#/organize");
  await page.getByTestId("file-input").setInputFiles([corpus("plain-3p")]);
  await expect(page.getByTestId("page-card")).toHaveCount(3);
}

test("viewer: click opens, keys navigate and zoom, Esc returns focus", async ({ page }) => {
  await open(page);
  const thumb = page.getByTestId("page-card").nth(1).getByTestId("page-select");
  await thumb.click();
  await expect(page.getByTestId("viewer")).toBeVisible();
  await expect(page.getByTestId("viewer-count")).toHaveText("Page 2 of 3");
  await page.keyboard.press("ArrowRight");
  await expect(page.getByTestId("viewer-count")).toHaveText("Page 3 of 3");
  await expect(page.getByTestId("viewer-next")).toBeDisabled();
  await page.getByTestId("viewer-prev").click();
  await expect(page.getByTestId("viewer-count")).toHaveText("Page 2 of 3");
  await page.keyboard.press("Home");
  await expect(page.getByTestId("viewer-count")).toHaveText("Page 1 of 3");
  const z0 = await page.getByTestId("viewer-zoom").textContent();
  await page.keyboard.press("+");
  await expect(page.getByTestId("viewer-zoom")).not.toHaveText(z0!);
  await page.getByTestId("viewer-fit-width").click();
  await expect(page.getByTestId("viewer-zoom")).toHaveText("100%");
  await page.getByTestId("viewer-fit-page").click();
  await expect(page.getByTestId("viewer-strip").getByTestId("viewer-thumb")).toHaveCount(3);
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("viewer")).toHaveCount(0);
  await expect(thumb).toBeFocused();
});

for (const theme of ["dark", "light"] as Theme[]) {
  test(`viewer: axe (${theme})`, async ({ page }) => {
    await open(page);
    await setTheme(page, theme);
    await page.getByTestId("page-card").first().getByTestId("page-select").click();
    await expect(page.getByTestId("viewer")).toBeVisible();
    await checkA11y(page, `viewer ${theme}`);
  });
}
