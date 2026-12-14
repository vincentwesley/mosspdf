// Page sorting (v3.1 B): pointer drag with ghost and gap, multi-select drag, Esc, keyboard, Move to..., toolbar extras, file list.
import { resolve } from "node:path";
import type { Page } from "@playwright/test";
import { test, expect, loadApp } from "./fixtures";

const corpus = (n: string) => resolve("tests/corpus/generated", `${n}.pdf`);
const cards = (page: Page) => page.getByTestId("page-card");
/** "plain-3p.pdf, p. 2" -> "p2" style tags, in grid order. */
const order = (page: Page) => cards(page).locator(".pg__src").allTextContents().then((t) => t.map((s) => (s.startsWith("plain") ? "p" : "m") + s.slice(-1)));
const START = ["p1", "p2", "p3", "m1", "m2", "m3"];

async function addFiles(page: Page, route: string) {
  await page.addInitScript(() => {
    (window as unknown as { __csp: string[] }).__csp = [];
    document.addEventListener("securitypolicyviolation", (e) => (window as unknown as { __csp: string[] }).__csp.push(e.violatedDirective));
  });
  await loadApp(page, route);
  await page.getByTestId("file-input").setInputFiles([corpus("plain-3p"), corpus("mixed-sizes")]);
  await expect(page.locator('[data-testid="file-row"][data-status="ready"]')).toHaveCount(2);
}
async function openGrid(page: Page) {
  await page.setViewportSize({ width: 1280, height: 1500 }); // every card on screen
  await addFiles(page, "/#/merge");
  await page.getByTestId("edit-pages").click();
  await expect(cards(page)).toHaveCount(6);
  await page.evaluate(() => scrollTo(0, 0));
}
const centre = async (loc: ReturnType<Page["locator"]>) => { const b = (await loc.boundingBox())!; return { x: b.x + b.width / 2, y: b.y + b.height / 2, b }; };

/** Press on `grip`, move over `target`'s left edge in steps; the caller releases (or cancels). */
async function dragTo(page: Page, grip: ReturnType<Page["locator"]>, target: ReturnType<Page["locator"]>) {
  const g = await centre(grip);
  const t = (await target.boundingBox())!;
  await page.mouse.move(g.x, g.y);
  await page.mouse.down();
  await page.mouse.move(t.x + 20, t.y + 30, { steps: 25 });
  await page.mouse.move(t.x + 30, t.y + 40, { steps: 10 });
}
const csp = (page: Page) => page.evaluate(() => (window as unknown as { __csp: string[] }).__csp);

test.describe("sorting pages", () => {
  test.skip(({ browserName }) => browserName !== "chromium", "pointer drag is checked in Chromium; other engines use the move buttons");

  test("drag one page: ghost and gap while dragging, no CSP violations, lands first", async ({ page }) => {
    await openGrid(page);
    await dragTo(page, cards(page).nth(4).getByTestId("page-grip"), cards(page).first());
    await expect(page.locator(".sort-ghost")).toHaveCount(1);
    await expect(page.locator(".pg-grid.is-sorting")).toHaveCount(1);
    await expect(cards(page).nth(4)).toHaveClass(/is-dragging/);
    expect(await page.evaluate(() => [...document.querySelectorAll<HTMLElement>(".pg-grid > .pg")].filter((e) => e.style.transform).length)).toBeGreaterThan(1); // neighbours slid apart
    await page.mouse.up();
    await expect(page.locator(".sort-ghost")).toHaveCount(0);
    expect(await order(page)).toEqual(["m2", "p1", "p2", "p3", "m1", "m3"]);
    await expect(page.getByTestId("live")).toContainText("Page 5 moved to position 1 of 6");
    expect(await csp(page)).toEqual([]);
  });

  test("Esc cancels a drag and keeps the order", async ({ page }) => {
    await openGrid(page);
    await dragTo(page, cards(page).nth(4).getByTestId("page-grip"), cards(page).first());
    await page.keyboard.press("Escape");
    await page.mouse.up();
    await expect(page.locator(".sort-ghost")).toHaveCount(0);
    await expect(page.locator(".is-sorting")).toHaveCount(0);
    expect(await order(page)).toEqual(START);
    expect(page.url()).toContain("merge"); // Esc did not also leave the tool
  });

  test("multi-select drag moves every selected page with a count on the ghost", async ({ page }) => {
    await openGrid(page);
    await cards(page).nth(4).getByTestId("page-check").click();
    await cards(page).nth(5).getByTestId("page-check").click();
    await expect(page.getByTestId("pg-sel-count")).toHaveText("2 selected");
    await dragTo(page, cards(page).nth(4).getByTestId("page-grip"), cards(page).first());
    await expect(page.locator(".sort-ghost__n")).toHaveText("2 pages");
    await page.mouse.up();
    expect(await order(page)).toEqual(["m2", "m3", "p1", "p2", "p3", "m1"]);
    await expect(page.getByTestId("live")).toContainText("2 pages moved");
  });

  test("selection: Shift-range on checkboxes, Space toggles, Ctrl+A, Shift+Arrow extends", async ({ page }) => {
    await openGrid(page);
    await cards(page).nth(1).getByTestId("page-check").click();
    await cards(page).nth(3).getByTestId("page-check").click({ modifiers: ["Shift"] });
    await expect(page.getByTestId("pg-sel-count")).toHaveText("3 selected");
    await expect(cards(page).nth(2).getByTestId("page-check")).toBeChecked();
    await expect(cards(page).first().getByTestId("page-check")).toHaveAttribute("aria-label", "Select page 1");
    await cards(page).first().getByTestId("page-select").focus();
    await page.keyboard.press("Space");
    await expect(page.getByTestId("pg-sel-count")).toHaveText("4 selected");
    await page.keyboard.press("Space");
    await page.keyboard.press("Control+a");
    await expect(page.getByTestId("pg-sel-count")).toHaveText("6 selected");
    for (const c of await cards(page).all()) await c.getByTestId("page-check").click(); // everything off again
    await cards(page).nth(1).getByTestId("page-select").focus();
    await page.keyboard.press("Shift+ArrowRight");
    await page.keyboard.press("Shift+ArrowRight");
    await expect(page.getByTestId("pg-sel-count")).toHaveText("3 selected");
  });

  test("keyboard: Alt+Arrow moves the page and announces it", async ({ page }) => {
    await openGrid(page);
    await cards(page).first().getByTestId("page-select").focus();
    await page.keyboard.press("Alt+ArrowRight");
    expect(await order(page)).toEqual(["p2", "p1", "p3", "m1", "m2", "m3"]);
    await expect(page.getByTestId("live")).toContainText("Page 1 moved to position 2 of 6");
    await page.keyboard.press("Alt+ArrowLeft");
    expect(await order(page)).toEqual(START);
    await page.keyboard.press("Delete");
    await expect(cards(page)).toHaveCount(5);
  });

  test("Move to...: position, to start, to end", async ({ page }) => {
    await openGrid(page);
    await cards(page).first().getByTestId("page-move-to").click();
    await expect(page.getByTestId("move-to-dialog")).toBeVisible();
    await page.getByTestId("move-to-input").fill("3");
    await page.getByTestId("move-to-go").click();
    expect(await order(page)).toEqual(["p2", "p3", "p1", "m1", "m2", "m3"]);
    await expect(page.getByTestId("live")).toContainText("Page 1 moved to position 3 of 6");
    await cards(page).nth(2).getByTestId("page-move-to").click();
    await page.getByTestId("move-to-end").click();
    expect(await order(page)).toEqual(["p2", "p3", "m1", "m2", "m3", "p1"]);
    await cards(page).nth(5).getByTestId("page-move-to").click();
    await page.getByTestId("move-to-start").click();
    expect(await order(page)).toEqual(["p1", "p2", "p3", "m1", "m2", "m3"]);
    // a selection moves together from the toolbar
    await cards(page).nth(0).getByTestId("page-check").click();
    await cards(page).nth(1).getByTestId("page-check").click();
    await page.getByTestId("pg-sel-move-to").click();
    await page.getByTestId("move-to-input").fill("5");
    await page.getByTestId("move-to-go").click();
    expect(await order(page)).toEqual(["p3", "m1", "m2", "m3", "p1", "p2"]); // the first selected page lands at 5, the next follows it
    await expect(page.getByTestId("live")).toContainText("2 pages moved to positions 5 to 6 of 6");
  });

  test("duplicate, reverse and reset order all undo", async ({ page }) => {
    await openGrid(page);
    await page.getByTestId("pg-reverse").click();
    expect(await order(page)).toEqual([...START].reverse());
    await page.getByTestId("pg-undo").click();
    expect(await order(page)).toEqual(START);
    await cards(page).nth(1).getByTestId("page-move-later").click();
    await page.getByTestId("pg-reset").click();
    expect(await order(page)).toEqual(START);
    await page.getByTestId("pg-undo").click();
    expect(await order(page)).toEqual(["p1", "p3", "p2", "m1", "m2", "m3"]);
    await cards(page).first().getByTestId("page-check").click();
    await page.getByTestId("pg-sel-duplicate").click();
    await expect(cards(page)).toHaveCount(7);
    await page.getByTestId("pg-undo").click();
    await expect(cards(page)).toHaveCount(6);
  });

  test("file list: drag a file above the other, Alt+Arrow keys", async ({ page }) => {
    await addFiles(page, "/#/merge");
    const names = () => page.locator('[data-testid="file-row"] .file__name').allTextContents();
    const [a, b] = await names();
    const rows = page.getByTestId("file-row");
    // a list row counts as passed once the pointer is above its middle: aim at its top edge, whatever the row height
    const g = await centre(rows.nth(1).getByTestId("file-grip"));
    const t = (await rows.first().boundingBox())!;
    await page.mouse.move(g.x, g.y);
    await page.mouse.down();
    await page.mouse.move(t.x + 20, t.y + 6, { steps: 25 });
    await expect(page.locator(".sort-ghost")).toHaveCount(1);
    await page.mouse.up();
    expect(await names()).toEqual([b, a]);
    await expect(page.getByTestId("live")).toContainText(`${b} moved to position 1 of 2`);
    await rows.first().getByTestId("file-down").focus();
    await page.keyboard.press("Alt+ArrowDown");
    expect(await names()).toEqual([a, b]);
    await expect(page.getByTestId("live")).toContainText(`${b} moved to position 2 of 2`);
    expect(await csp(page)).toEqual([]);
  });
});
