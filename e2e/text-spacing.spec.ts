// Reading-help spacing (WCAG 1.4.12: line 1.5, letters 0.12em, words 0.16em, the widths dyslexia and low-vision settings use)
// on the narrowest screen a page must work at (320px). Before the fix the home page's tool cards pushed it sideways.
import { test, expect, expectNoOverflow, loadApp } from "./fixtures";
import type { Page } from "@playwright/test";

test.skip(({ browserName }) => browserName !== "chromium", "one browser is enough for a layout check");
const ROUTES = ["/", "/#/merge", "/#/compress", "/#/ocr", "/#/password", "/#/redact", "/#/sign", "/#/privacy"];
const SPACING = `*:not(svg *){line-height:1.5!important;letter-spacing:.12em!important;word-spacing:.16em!important}p{margin-bottom:2em!important}`;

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

test.use({ viewport: { width: 320, height: 700 }, bypassCSP: true });

for (const route of ROUTES)
  test(`${route} stays on the screen`, async ({ page }) => {
    await loadApp(page, route);
    await page.addStyleTag({ content: SPACING });
    await expectNoOverflow(page);
    expect(await offScreen(page)).toEqual([]);
  });
