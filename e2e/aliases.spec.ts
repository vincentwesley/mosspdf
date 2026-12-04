// v3 old links: #/pdf-to-word and friends resolve to the merged tool plus its preset, rewriting the hash without an extra history entry.
import { test, expect, loadApp } from "./fixtures";

const checked = (page: import("@playwright/test").Page, id: string) => expect(page.getByTestId(id)).toBeChecked();

test("#/pdf-to-word opens Convert with Word preselected", async ({ page }) => {
  await loadApp(page, "/#/pdf-to-word");
  await expect(page).toHaveURL(/#\/convert\?to=docx$/);
  await expect(page.getByTestId("view-heading")).toHaveText("Convert a PDF");
  await page.getByTestId("file-input").setInputFiles("tests/corpus/generated/plain-3p.pdf");
  await expect(page.locator('[data-testid="file-row"][data-status="ready"]')).toHaveCount(1);
  await checked(page, "cv-to-docx");
});

for (const [from, to, radio] of [
  ["pdf-to-excel", "convert?to=xlsx", "cv-to-xlsx"],
  ["pdf-to-ppt", "convert?to=pptx", "cv-to-pptx"],
  ["pdf-to-markdown", "convert?to=md", "cv-to-md"],
  ["pdf-to-text", "convert?to=txt", "cv-to-txt"],
  ["pdf-to-images", "convert?to=images", "cv-to-images"],
  ["protect", "password?do=add", "pw-do-add"],
  ["unprotect", "password?do=remove", "pw-do-remove"],
] as const) {
  test(`#/${from} resolves to #/${to}`, async ({ page }) => {
    await loadApp(page, `/#/${from}`);
    await expect(page).toHaveURL(new RegExp(`#/${to.replace("?", "\\?")}$`));
    await page.getByTestId("file-input").setInputFiles("tests/corpus/generated/plain-3p.pdf");
    await expect(page.locator('[data-testid="file-row"][data-status="ready"]')).toHaveCount(1);
    await checked(page, radio);
  });
}

for (const [from, to] of [["organize", "pages"], ["rotate", "pages?do=rotate"], ["extract", "pages?do=extract"], ["add-pages", "pages?do=blank"], ["remove-blank", "pages?do=find-blank"]] as const) {
  test(`#/${from} resolves to #/${to}`, async ({ page }) => {
    await loadApp(page, `/#/${from}`);
    await expect(page).toHaveURL(new RegExp(`#/${to.replace("?", "\\?")}$`));
    await expect(page.getByTestId("view-heading")).toBeVisible();
  });
}

test("an alias hash change replaces its history entry (Back goes to where you were, not to the old id)", async ({ page }) => {
  await loadApp(page, "/#/merge");
  const len = await page.evaluate(() => history.length);
  await page.evaluate(() => { location.hash = "#/pdf-to-word"; });
  await expect(page).toHaveURL(/#\/convert\?to=docx$/);
  expect(await page.evaluate(() => history.length)).toBe(len + 1); // the navigation itself, nothing extra
  await page.goBack();
  await expect(page).toHaveURL(/#\/merge$/);
});

test("a query on an alias is kept after the preset", async ({ page }) => {
  await loadApp(page, "/#/protect?x=1");
  await expect(page).toHaveURL(/#\/password\?do=add&x=1$/);
});

test("static /tools/pdf-to-word/ page: Open button targets the merged tool with its preset and works", async ({ page }) => {
  await page.goto("/tools/pdf-to-word/");
  const open = page.locator("a.sp__cta");
  await expect(open).toHaveAttribute("href", "/#/convert?to=docx");
  await open.click();
  await expect(page).toHaveURL(/#\/convert\?to=docx$/);
  await expect(page.getByTestId("view-heading")).toHaveText("Convert a PDF");
});
