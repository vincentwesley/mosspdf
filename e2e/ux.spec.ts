// UX batch: result card, next steps, undo, home search and recent tools.
import { resolve } from "node:path";
import type { Page } from "@playwright/test";
import { test, expect, loadApp, openMenu } from "./fixtures";

const corpus = (n: string) => resolve("tests/corpus/generated", `${n}.pdf`);
const add = (page: Page, ...paths: string[]) => page.getByTestId("file-input").setInputFiles(paths);
const readyRows = (page: Page, n: number) => expect(page.locator('[data-testid="file-row"][data-status="ready"]')).toHaveCount(n);

test.describe("UX batch", () => {
  test("result card shows the size line and next steps carry the file into another tool", async ({ page }) => {
    await loadApp(page, "/#/page-numbers");
    await add(page, corpus("plain-3p"));
    await readyRows(page, 1);
    await page.getByTestId("primary-action").click();
    await expect(page.getByTestId("result-summary")).toContainText(/→/);
    await page.getByTestId("next-compress").click();
    await expect(page).toHaveURL(/#\/compress$/);
    await expect(page.getByTestId("file-row")).toHaveCount(1);
    await expect(page.getByTestId("file-row")).toContainText("plain-3p");
  });

  test("files left from another tool are flagged and can be cleared; a hand-off is not flagged", async ({ page }) => {
    await loadApp(page, "/#/compress");
    await add(page, corpus("plain-3p"));
    await readyRows(page, 1);
    await page.evaluate(() => { location.hash = "#/split"; });
    await expect(page.getByTestId("carry-over")).toContainText("1 file carried over from Compress");
    await page.getByTestId("carry-clear").click();
    await expect(page.getByTestId("file-row")).toHaveCount(0);
    await expect(page.getByTestId("carry-over")).toBeHidden();
    await page.getByTestId("toast-action").click();
    await readyRows(page, 1);
    await expect(page.getByTestId("carry-over")).toBeVisible();
    await add(page, corpus("mixed-sizes"));
    await expect(page.getByTestId("carry-over")).toBeHidden();
  });

  test("hand-off from a result card is not flagged as carried over", async ({ page }) => {
    await loadApp(page, "/#/page-numbers");
    await add(page, corpus("plain-3p"));
    await readyRows(page, 1);
    await page.getByTestId("primary-action").click();
    await page.getByTestId("next-compress").click();
    await expect(page.getByTestId("file-row")).toHaveCount(1);
    await expect(page.getByTestId("carry-over")).toBeHidden();
  });

  test("Clear all can be undone", async ({ page }) => {
    await loadApp(page, "/#/compress");
    await add(page, corpus("plain-3p"));
    await readyRows(page, 1);
    await page.getByTestId("clear-all").click();
    await expect(page.getByTestId("file-row")).toHaveCount(0);
    await page.getByTestId("toast-action").click();
    await readyRows(page, 1);
  });

  test("home has one search (the palette): recent tools show, the palette finds tools and old names", async ({ page }) => {
    await loadApp(page, "/#/compress");
    await loadApp(page, "/");
    await expect(page.getByTestId("recent-compress")).toBeVisible();
    await expect(page.getByTestId("find-tool")).toHaveCount(0);
    await page.getByTestId("palette-open").click();
    const q = page.getByTestId("palette-input");
    await expect(q).toHaveAttribute("aria-expanded", "true");
    await q.fill("pdf to word");
    await expect(page.getByTestId("palette-option").first()).toContainText("Convert");
    await q.fill("zzzz");
    await expect(page.getByTestId("palette-none")).toBeVisible();
    await page.keyboard.press("Escape");
  });

  test("tool views carry the slim sign-off but not the credits card; home has both", async ({ page }) => {
    await loadApp(page, "/");
    await expect(page.locator("body")).toHaveAttribute("data-view", "home");
    await expect(page.locator(".creator")).toBeVisible();
    await expect(page.locator(".studio-signoff")).toBeVisible();
    // the tool cards' styles once took the credits card too: its title beside it, its words cut off on phones
    const [head, body, text] = await Promise.all([".card__head", ".card__body", ".creator__text"].map(async (c) => (await page.locator(`.creator ${c}`).boundingBox())!));
    expect(body!.y).toBeGreaterThanOrEqual(head!.y + head!.height - 1);
    expect(text!.x + text!.width).toBeLessThanOrEqual(body!.x + body!.width);
    await page.evaluate(() => { location.hash = "#/merge"; });
    await expect(page.locator("body")).toHaveAttribute("data-view", "tool");
    await expect(page.locator(".creator")).toBeHidden();
    await expect(page.locator(".studio-signoff")).toBeVisible();
  });

  test("seal badge is short, with the full text as its accessible name", async ({ page }) => {
    await loadApp(page, "/");
    const b = page.getByTestId("seal-badge");
    await expect(b).toContainText("Private");
    await expect(b).toHaveAccessibleName(/^Sealed/);
  });

  test("dropping files on a tile opens that tool with them loaded", async ({ page }) => {
    await loadApp(page, "/");
    const drop = (type: string) => page.evaluate(async ([tid, type]) => {
      const dt = new DataTransfer();
      dt.items.add(new File([new TextEncoder().encode("%PDF-1.4\n")],"a.pdf", { type: "application/pdf" }));
      const el = document.querySelector(`[data-testid=${tid}]`)!;
      el.dispatchEvent(new DragEvent(type, { dataTransfer: dt, bubbles: true, cancelable: true }));
      return el.classList.contains("is-drop");
    }, ["pop-compress", type]);
    expect(await drop("dragenter")).toBe(true);
    await drop("drop");
    await expect(page).toHaveURL(/#\/compress$/);
  });

  test("install offer lands in the header menu on beforeinstallprompt and prompts once", async ({ page }) => {
    await loadApp(page, "/");
    await page.evaluate(() => {
      const e = new Event("beforeinstallprompt", { cancelable: true });
      (e as unknown as { prompt: () => Promise<void> }).prompt = async () => { (window as unknown as { __p: number }).__p = 1; };
      dispatchEvent(e);
    });
    await openMenu(page);
    await page.getByTestId("install-btn").click();
    expect(await page.evaluate(() => (window as unknown as { __p: number }).__p)).toBe(1);
    await expect(page.getByTestId("install-btn")).toHaveCount(0);
  });

  test("the drop area says how many PDFs a tool takes", async ({ page }) => {
    await loadApp(page, "/#/merge");
    const hint = page.locator(".dz__hint:visible");
    await expect(hint).toHaveText("Takes two or more PDFs.");
    for (const [id, says] of [["compress", "Takes one PDF, or several at once."], ["watermark", "Takes one PDF, or several at once."], ["pages", "Takes one or more PDFs."], ["split", "Takes one PDF."], ["compare", "Takes two PDFs: the original and the changed one."]]) {
      await page.evaluate((h) => { location.hash = h; }, `#/${id}`);
      await expect(hint, id).toHaveText(says!);
    }
  });
});

// Windows contrast themes replace every background and drop shadows: what is chosen, and what lies on a page, must still show.
test.describe("contrast themes", () => {
  test.use({ serviceWorkers: "block" });
  test.beforeEach(async ({ page, browserName }) => {
    test.skip(browserName === "webkit", "Safari has no contrast themes");
    await page.emulateMedia({ forcedColors: "active" });
  });
  const look = (page: Page, sel: string, pseudo?: string) => page.locator(sel).first().evaluate((el, ps) => {
    const s = getComputedStyle(el, ps ?? null);
    return [s.backgroundColor, s.borderTopColor, s.outlineStyle, s.outlineColor, s.visibility].join(" ");
  }, pseudo);

  test("a chosen option, page, tab and place look different from the rest", async ({ page }) => {
    await loadApp(page, "/#/compress");
    await add(page, corpus("plain-3p"));
    await readyRows(page, 1);
    expect(await look(page, ".radios--cards .radios__opt:has(:checked)")).not.toBe(await look(page, ".radios--cards .radios__opt:not(:has(:checked))"));
    const tick = await page.locator(".hs-check:checked").first().evaluate((el) => [getComputedStyle(el, "::before").backgroundColor, getComputedStyle(el).backgroundColor]);
    expect(tick[0]).not.toBe(tick[1]);

    await page.evaluate(() => { location.hash = "#/page-numbers"; });
    await expect(page.locator(".pos__dot").first()).toBeAttached();
    expect(await look(page, ".pos__cell:has(:checked) .pos__dot")).not.toBe(await look(page, ".pos__cell:not(:has(:checked)) .pos__dot"));

    await page.evaluate(() => { location.hash = "#/pages"; });
    await page.locator(".pg__chk").first().click();
    await expect(page.locator(".pg.is-selected")).toHaveCount(1);
    expect(await look(page, ".pg.is-selected")).not.toBe(await look(page, ".pg:not(.is-selected)"));
    expect(await look(page, ".pg__chk input:checked + .pg__chk__box")).not.toBe(await look(page, ".pg__chk input:not(:checked) + .pg__chk__box"));
    await expect(page.locator(".pg__chk input:not(:checked) + .pg__chk__box .ico").first()).toBeHidden();
    expect(await look(page, ".pg-size label:has(:checked)")).not.toBe(await look(page, ".pg-size label:not(:has(:checked))"));
  });

  test("what is put on a page keeps its own colours", async ({ page }) => {
    await loadApp(page, "/#/edit");
    await add(page, corpus("plain-3p"));
    await readyRows(page, 1);
    await page.getByTestId("ed-kind-text").check();
    await page.getByLabel("Text to add").fill("Hello there");
    await page.getByTestId("pv-overlay").first().click({ position: { x: 60, y: 160 } });
    await expect(page.locator(".sg-item__text").first()).toHaveCSS("color", "rgb(0, 0, 0)");
  });
});
