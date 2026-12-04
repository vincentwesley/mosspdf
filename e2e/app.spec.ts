import { test, expect, checkA11y, setTheme, toggleTheme, openSettings, openMenu } from "./fixtures";

test("dark by default, toggles to light", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await toggleTheme(page);
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  await expect(page.getByText("Made by")).toBeAttached();
});

for (const theme of ["dark", "light"] as const) {
  test(`A-E2E-3: axe clean with the menu open (${theme})`, async ({ page }) => {
    await page.goto("/");
    await setTheme(page, theme);
    await openMenu(page);
    await checkA11y(page, `menu ${theme}`);
  });
  test(`A-E2E-3: axe clean with Settings open (${theme})`, async ({ page }) => {
    await page.goto("/");
    await setTheme(page, theme);
    await openSettings(page);
    await checkA11y(page, `settings ${theme}`);
  });
}

for (const theme of ["dark", "light"] as const) {
  test(`A-E2E-3: axe clean (${theme})`, async ({ page }) => {
    await page.goto("/");
    await setTheme(page, theme);
    await checkA11y(page, `home ${theme}`);
  });
}
