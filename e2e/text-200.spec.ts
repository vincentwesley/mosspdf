// A phone's text at 200% (Android's largest: 32px instead of 16) on a 360px screen. Before the fix the menu button sat past
// the edge and a tool page's title and words ran off beside its icon. Nothing may run past the edge of the screen now.
// large-text.spec.ts covers 150%; text-spacing.spec.ts reading-help spacing.
import { test, expect, expectNoOverflow, loadApp } from "./fixtures";
import type { Page } from "@playwright/test";

test.skip(({ browserName }) => browserName !== "chromium", "the text size is set with a Chrome switch");
const ROUTES = ["/", "/#/merge", "/#/compress", "/#/ocr", "/#/password", "/#/redact", "/#/sign", "/#/privacy"];

const offScreen = (page: Page) =>
  page.evaluate(() => {
    const edge = document.documentElement.getBoundingClientRect().width + 1;
    const clipped = (el: Element) => {
      for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) if (getComputedStyle(p).overflowX !== "visible") return true;
      return false;
    };
    return [...document.querySelectorAll("body *")]
      .filter((e) => e.checkVisibility() && getComputedStyle(e).position !== "fixed" && e.getBoundingClientRect().width > 1 && e.getBoundingClientRect().right > edge && !clipped(e))
      .map((e) => `${e.tagName}.${typeof e.className === "string" ? e.className : ""}: ${(e.textContent ?? "").trim().slice(0, 40)}`);
  });

test.use({ viewport: { width: 360, height: 780 }, launchOptions: { args: ["--blink-settings=defaultFontSize=32"] } });

for (const route of ROUTES)
  test(`${route} stays on the screen`, async ({ page }) => {
    await loadApp(page, route);
    expect(await page.evaluate(() => getComputedStyle(document.documentElement).fontSize)).toBe("32px");
    await expectNoOverflow(page);
    expect(await offScreen(page)).toEqual([]);
  });
