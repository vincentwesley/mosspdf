// Every spec imports { test, expect } from here. The extended context fails a test on: console.error, page error, unhandled rejection,
// CSP violation, any cross-origin request (A-NET-2), and any request after `mosspdf:sealed` (A-NET-1, measured per docs/spikes/csp.md:
// context.route + serviceWorkers "block"; page.on('request') is unreliable in Chromium).
import { test as base, expect, type BrowserContext, type Locator, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { qpdfBin } from "../scripts/qpdf-bin.mjs";

export { expect };
export type Theme = "dark" | "light";

type State = { sealed: WeakSet<Page>; issues: string[] };
const states = new WeakMap<BrowserContext, State>();
type Win = Record<string, unknown> & { __phReport: (k: string, m: string) => void };

export const test = base.extend<{ allowedErrors: RegExp[] }>({
  /** Console/page error messages matching these are ignored (use sparingly, per test). */
  allowedErrors: [[], { option: true }],
  context: async ({ context, baseURL, allowedErrors }, use) => {
    const state: State = { sealed: new WeakSet(), issues: [] };
    states.set(context, state);
    const issue = (m: string) => {
      if (!allowedErrors.some((re) => re.test(m))) state.issues.push(m);
    };
    const origin = new URL(baseURL!).origin;

    await context.exposeBinding("__phReport", ({ page }, kind: string, msg: string) => {
      if (kind === "sealed") state.sealed.add(page);
      else if (kind === "doc-start") state.sealed.delete(page); // every new document (also ones a service worker answers) starts unsealed
      else issue(`${kind}: ${msg}`);
    });
    await context.addInitScript(() => {
      const w = window as unknown as Win;
      if (window.top === window) w.__phReport("doc-start", "");
      document.addEventListener("securitypolicyviolation", (e) => w.__phReport("csp-violation", `${e.violatedDirective} ${e.blockedURI} @${e.sourceFile}:${e.lineNumber}:${e.columnNumber} sample=${JSON.stringify(e.sample)} sealed=${(w as unknown as {__phSealed?: boolean}).__phSealed ?? false} t=${Math.round(performance.now())}`), true);
      window.addEventListener("unhandledrejection", (e) => w.__phReport("unhandled-rejection", String(e.reason)));
      window.addEventListener("mosspdf:sealed", () => {
        w.__phSealed = true;
        w.__phReport("sealed", "");
      });
    });
    context.on("console", (m) => m.type() === "error" && issue(`console.error: ${m.text()}`));
    context.on("weberror", (e) => issue(`pageerror: ${e.error().message}`));

    await context.route("**/*", async (route) => {
      const req = route.request();
      const url = req.url();
      let page: Page | undefined;
      try {
        page = req.frame().page();
      } catch {
        /* worker request: no frame */
      }
      const leavingApp = req.isNavigationRequest() && page && req.frame() === page.mainFrame();
      if (leavingApp) state.sealed.delete(page!); // a new document is unsealed until it fires the event again (hash navigation keeps the seal)
      else {
        if (new URL(url).origin !== origin) issue(`cross-origin request: ${url}`);
        const sealed = page ? state.sealed.has(page) : context.pages().some((p) => state.sealed.has(p));
        // the service worker's own fetches (precache, network-first navigation) are not page traffic; ops/pdf.js workers still are
        if (sealed && !req.serviceWorker()) issue(`request after seal: ${req.method()} ${url}`);
      }
      await route.continue();
    });

    await use(context);
    expect(state.issues, "console/page errors, CSP violations, cross-origin or post-seal requests").toEqual([]);
  },
});

/** On a small screen the page tools keep their options in a closed sheet (D51). A person opens Options before using one and closes it to reach the page under it, so a click on either does too. */
base.beforeEach(({ page }) => {
  const proto = Object.getPrototypeOf(page.locator("body")) as Record<string, ((...a: unknown[]) => Promise<unknown>) & { sheet?: true }>;
  for (const m of ["click", "check", "uncheck", "setChecked", "tap", "selectOption"]) {
    const own = proto[m];
    if (own.sheet) continue;
    proto[m] = Object.assign(async function (this: Locator, ...a: unknown[]) {
      const move = async (): Promise<boolean> => {
        const moved = await this.evaluate((e) => {
          const b = document.querySelector<HTMLElement>("[data-testid=desk-options]");
          const wrong = e.closest(".is-sheet") ? e.closest(".sg-layout") && !e.closest(".sg-side") : e.closest(".is-desk .sg-side");
          return !!wrong && !!b?.offsetParent && (b.click(), true);
        }).catch(() => false); // a wrong or missing element is the action's own error to report
        if (moved) await this.page().waitForTimeout(250); // it slides
        return moved;
      };
      await move();
      if ((this.page().viewportSize()?.width ?? 0) >= 1024) return own.apply(this, a);
      // The options move into the sheet once the file has opened, which can be between the look above and the action.
      const k = m === "selectOption" || m === "setChecked" ? 1 : 0;
      const quick = [...a]; quick[k] = { timeout: 2500, ...(a[k] as object | undefined) };
      try { return await own.apply(this, quick); } catch (e) { if (await move()) return own.apply(this, a); if (!/Timeout/.test(String(e))) throw e; return own.apply(this, a); }
    }, { sheet: true as const });
  }
});

/** Resolves once the page has fired `mosspdf:sealed` (and the fixture has recorded it). Requests from then on fail the test. */
export async function waitForSeal(page: Page, timeout = 45_000): Promise<void> {
  await page.waitForFunction(() => (window as unknown as Win).__phSealed === true, undefined, { timeout });
  await expect.poll(() => states.get(page.context())!.sealed.has(page), { timeout }).toBe(true);
}

/** Opens an app route and waits for the seal: every flow test starts here, so the fixture polices all traffic after it. */
export async function loadApp(page: Page, route = "/"): Promise<void> {
  await page.goto(route);
  await waitForSeal(page);
}

/** No horizontal overflow at the current viewport.
 *  Measured against the layout width of <html>, not clientWidth: Playwright's iPhone WebKit on a display-scaled Windows machine reports
 *  clientWidth 312 while the page lays out at 390 (a bare page gives scrollWidth 391 too), so clientWidth is not comparable there. 1px tolerance for that rounding. */
export async function expectNoOverflow(page: Page): Promise<void> {
  const { sw, w } = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, w: document.documentElement.getBoundingClientRect().width }));
  expect(sw, `scrollWidth ${sw} > layout width ${w}`).toBeLessThanOrEqual(Math.ceil(w) + 1);
}

/** axe (wcag2a/2aa/21aa/22aa); fails on any violation with a readable summary. `exclude`: selectors to skip (only for a reported bug). */
/** Runs one of a page card's More-menu actions (page-move-earlier, page-move-later, page-move-to, page-rotate-left, page-preview-btn). */
export async function pageAction(card: Locator, testid: string): Promise<void> {
  await card.getByTestId("page-more").click();
  const menu = card.page().getByTestId("page-menu");
  await expect(menu).toBeVisible();
  await menu.getByTestId(testid).click();
  await expect(menu).toBeHidden();
}

/**
 * Waits until the page has stopped changing for half a second (at most 5 s). Page pictures are still being drawn for a
 * moment after files are added; axe reads every pixel box at that point, and on a busy machine Firefox's page process now
 * and then died doing both at once ("Page crashed" in 3 of 10 CI runs, always on the page with the most pictures).
 */
async function settled(page: Page): Promise<void> {
  await page.evaluate(
    () =>
      new Promise<void>((done) => {
        const end = (): void => {
          clearTimeout(quiet);
          clearTimeout(limit);
          seen.disconnect();
          done();
        };
        let quiet = setTimeout(end, 500);
        const limit = setTimeout(end, 5000);
        const seen = new MutationObserver(() => {
          clearTimeout(quiet);
          quiet = setTimeout(end, 500);
        });
        seen.observe(document.documentElement, { subtree: true, childList: true, attributes: true, characterData: true });
      }),
  );
}

export async function checkA11y(page: Page, name: string, exclude: string[] = []): Promise<void> {
  await page.waitForTimeout(800); // entrance animations
  await settled(page);
  const axe = new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"]);
  for (const sel of exclude) axe.exclude(sel); // optional 3rd param: CSS selectors to skip (use only for a reported bug)
  const { violations } = await axe.analyze();
  const summary = violations.map((v) => `[${v.impact}] ${v.id}: ${v.help}\n    ${v.nodes.map((n) => n.target.join(" ")).join("\n    ")}`);
  expect(summary, `axe violations on "${name}"`).toEqual([]);
}

/** Switches theme the way the app stores it (localStorage "theme" + data-theme on <html>). */
export async function setTheme(page: Page, theme: Theme): Promise<void> {
  await page.evaluate((t) => {
    localStorage.setItem("theme", t);
    document.documentElement.dataset.theme = t;
  }, theme);
  await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
}

/** Writes qa-output/screens/<project>-<theme>-<name>.png (project = Playwright project; theme read from the page). */
export async function shot(page: Page, name: string): Promise<string> {
  const theme = (await page.locator("html").getAttribute("data-theme")) ?? "dark";
  const dir = resolve("qa-output", "screens");
  mkdirSync(dir, { recursive: true });
  const path = join(dir, `${test.info().project.name}-${theme}-${name}.png`);
  // The sticky action bar and skip link would be stamped over a full-page capture: neutralise them for the shot (CSSOM, allowed by the CSP).
  await page.evaluate(() => document.querySelectorAll<HTMLElement>(".actionbar").forEach((e) => (e.style.position = "static")));
  await page.screenshot({ path, fullPage: true });
  await page.evaluate(() => document.querySelectorAll<HTMLElement>(".actionbar").forEach((e) => (e.style.position = "")));
  return path;
}

/** Runs `trigger` (the click that starts a download), saves the file to a fresh temp dir. */
export async function downloadAndCheck(page: Page, trigger: () => Promise<unknown>): Promise<{ path: string; bytes: Buffer; name: string }> {
  const [dl] = await Promise.all([page.waitForEvent("download"), trigger()]);
  const path = join(mkdtempSync(join(tmpdir(), "mosspdf-dl-")), dl.suggestedFilename());
  await dl.saveAs(path);
  return { path, bytes: readFileSync(path), name: dl.suggestedFilename() };
}

/** `qpdf --check`; ok only on exit 0 (warnings, exit 3, count as not ok). */
export function qpdfCheck(path: string): { ok: boolean; output: string } {
  const r = spawnSync(qpdfBin(), ["--check", path], { encoding: "utf8" });
  if (r.error) throw new Error(`qpdf not runnable (${r.error.message}); set QPDF_BIN`);
  return { ok: r.status === 0, output: r.stdout + r.stderr };
}

// ---- v3 shell helpers (stable signatures; other specs import these) ----
/** Opens the header ⋯ menu (popover) and returns it. Safe to call when already open. */
export async function openMenu(page: Page) {
  const menu = page.getByTestId("menu");
  if (!(await menu.isVisible())) await page.getByTestId("menu-open").click();
  await expect(menu).toBeVisible();
  return menu;
}

/** Clicks the theme toggle in the ⋯ menu (menu closes itself) and returns the new theme from <html data-theme>. */
export async function toggleTheme(page: Page): Promise<Theme> {
  const before = await page.locator("html").getAttribute("data-theme");
  await (await openMenu(page)).getByTestId("theme-toggle").click();
  const next: Theme = before === "light" ? "dark" : "light";
  await expect(page.locator("html")).toHaveAttribute("data-theme", next);
  return next;
}

/** Opens the Settings dialog through the ⋯ menu and returns the dialog locator. */
export async function openSettings(page: Page) {
  await (await openMenu(page)).getByTestId("settings-open").click();
  const d = page.getByTestId("settings-dialog");
  await expect(d).toBeVisible();
  return d;
}

/** Loads the built-in sample PDF from home ("Try a sample PDF") and waits until the bench bar shows it. Call on the home route after loadApp. */
export async function loadSample(page: Page): Promise<void> {
  await page.getByTestId("sample-pdf").click();
  await expect(page.getByTestId("bench-name")).toBeVisible();
}
