import { test, expect, waitForSeal, toggleTheme, openSettings, loadApp } from "./fixtures";

// Keys the app may write: theme, palette, logo form (+ its first-visits hint counter). Opt-in prefs get added here when they exist.
const ALLOWED_KEYS = ["theme", "palette", "logo-form", "logo-hint", "mosspdf.workflows", "mosspdf.saved-sigs", "mosspdf:recent", "mosspdf:producerCredit", "mosspdf.text-lang"];
const allowed = (k: string) => ALLOWED_KEYS.includes(k) || /^mosspdf\.opts\.[a-z0-9-]+$/.test(k);

test("A-NET-5: no cookies, localStorage keys only from the allowlist", async ({ page, context }) => {
  await loadApp(page, "/#/compress"); // recent tools
  await toggleTheme(page); // exercise the writers
  await (await openSettings(page)).getByTestId("producer-credit").uncheck();
  await page.keyboard.press("Escape");
  await page.getByTestId("file-input").setInputFiles("tests/corpus/generated/plain-3p.pdf");
  await expect(page.locator('[data-testid="file-row"][data-status="ready"]')).toHaveCount(1);
  await page.getByTestId("primary-action").click(); // remembered options
  await expect(page.getByTestId("result-row").first()).toBeVisible({ timeout: 60_000 });
  await page.locator('input[name="logo-form"][value="long"]').check({ force: true }).catch(() => {});
  expect(await context.cookies()).toEqual([]);
  expect(await page.evaluate(() => document.cookie)).toBe("");
  const keys = await page.evaluate(() => Object.keys(localStorage));
  expect(keys.filter((k) => !allowed(k))).toEqual([]);
  expect(keys.some((k) => k.startsWith("mosspdf.opts."))).toBe(true);
});

test("A-NET-2: a full load makes no cross-origin request (enforced by the fixture)", async ({ page, baseURL }) => {
  const origins = new Set<string>();
  page.on("request", (r) => r.url().startsWith("http") && origins.add(new URL(r.url()).origin));
  await page.goto("/");
  await page.waitForLoadState("networkidle");
  expect([...origins]).toEqual([new URL(baseURL!).origin]);
});

test("A-NET-1: the page seals itself, and the fixture then fails any request (flows are in tools.spec.ts)", async ({ page }) => {
  await page.goto("/");
  await waitForSeal(page);
  await expect(page.locator("html")).toHaveAttribute("data-sealed", "true");
  await page.waitForTimeout(1000); // nothing may leave while idle either
});
