// Chrome's "Very large" text (24px instead of 16): rem sizes and rem media queries follow it. The home page must not get wider than a phone.
import { test, expect, expectNoOverflow, loadApp } from "./fixtures";

test.use({ viewport: { width: 390, height: 844 }, launchOptions: { args: ["--blink-settings=defaultFontSize=24"] } });
test.skip(({ browserName }) => browserName !== "chromium", "the text size is set with a Chrome switch");

test("home fits a phone with very large text", async ({ page }) => {
  await loadApp(page, "/");
  expect(await page.evaluate(() => getComputedStyle(document.documentElement).fontSize)).toBe("24px");
  await expectNoOverflow(page);
  const cut = await page.evaluate(() => [...document.querySelectorAll("main *, .creator *")]
    .filter((e) => [...e.childNodes].some((n) => n.nodeType === Node.TEXT_NODE && n.textContent!.trim()) && e.checkVisibility() && e.getBoundingClientRect().right > innerWidth + 1)
    .map((e) => e.textContent!.trim().slice(0, 40)));
  expect(cut).toEqual([]);
});
