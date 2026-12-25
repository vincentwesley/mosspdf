// The v3 home catalogue stays compact on phones: two columns of titles per group, short page, drop zone first, 48px targets, hidden tools not listed.
import { test, expect, checkA11y, expectNoOverflow, loadApp, setTheme, type Theme } from "./fixtures";

const WIDTHS = [320, 375, 768, 1280];

for (const theme of ["dark", "light"] as Theme[]) {
  test(`A-E2E-10 home is compact on small screens (${theme})`, async ({ page }) => {
    test.skip(test.info().project.name !== "chromium", "layout is engine-independent; Chromium is enough");
    test.setTimeout(150_000); // four full loads (each waits for the seal) plus axe: well past the default when the machine is busy
    for (const w of WIDTHS) {
      await page.setViewportSize({ width: w, height: 800 });
      await loadApp(page);
      await setTheme(page, theme);
      await expectNoOverflow(page);

      const links = page.locator(".cat__link");
      const boxes = await links.evaluateAll((els) => els.map((e) => { const r = e.getBoundingClientRect(); return { x: Math.round(r.x), y: Math.round(r.y + scrollY), w: r.width, h: r.height }; }));
      expect(boxes.length).toBeGreaterThanOrEqual(25); // ~26 visible tools (hidden workflow steps are not listed)
      if (w <= 640) {
        const firstGroup = await page.locator(".cat__group").first().locator(".cat__link").evaluateAll((els) => new Set(els.map((e) => Math.round(e.getBoundingClientRect().x))).size);
        expect(firstGroup, `two title columns in a group at ${w}px`).toBe(2);
        const height = await page.evaluate(() => document.documentElement.scrollHeight);
        expect(height, `home height at ${w}px`).toBeLessThan(3700); // v2 was ~5,000px; 3600 until Check signatures added a row (D46)
      }
      for (const b of boxes) expect(b.h, "list item tap height").toBeGreaterThanOrEqual(48);

      // drop zone first, then the tools
      const dz = await page.locator(".dz").first().boundingBox();
      expect(dz!.y).toBeLessThan(boxes[0].y);

      if (w === 320 || w === 375) await checkA11y(page, `home ${theme} ${w}px`);
    }
  });
}
