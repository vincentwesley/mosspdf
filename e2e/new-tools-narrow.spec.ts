// Inbox 296: the newer tools in use, at 320 px (WCAG 1.4.10 reflow), dark and light: nothing sticks out sideways, axe is clean in the
// states the a11y-tools sweep doesn't reach (marks made, corners shown, signatures listed).
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { Page } from "@playwright/test";
import { test, checkA11y, expectNoOverflow, loadApp, setTheme, type Theme } from "./fixtures";

test.skip(({ browserName, isMobile }) => browserName !== "chromium" || !!isMobile, "one engine is enough for reflow and axe; other engines run each tool's own spec");
test.use({ viewport: { width: 320, height: 720 } });

const pdf = (...n: string[]) => n.map((x) => resolve("tests/corpus/generated", `${x}.pdf`));
const files = (page: Page) => page.getByTestId("file-input");
const paper = (page: Page) => page.evaluate(() => {
  const c = document.createElement("canvas"); c.width = 600; c.height = 800;
  const g = c.getContext("2d")!; g.fillStyle = "#333"; g.fillRect(0, 0, 600, 800); g.fillStyle = "#fff"; g.fillRect(80, 90, 440, 620);
  return c.toDataURL("image/png").split(",")[1];
});

const STATES: { name: string; route: string; open: (page: Page) => Promise<void> }[] = [
  { name: "read with marks", route: "read", open: async (page) => {
    await files(page).setInputFiles(pdf("plain-3p"));
    await page.getByTestId("rdr-q").fill("page-marker");
    await page.getByTestId("rdr-mark-all").waitFor();
    await page.getByTestId("rdr-mark-all").click();
    await page.getByTestId("rdr-row").first().waitFor();
  } },
  { name: "scan with corners", route: "scan", open: async (page) => {
    await files(page).setInputFiles({ name: "paper.png", mimeType: "image/png", buffer: Buffer.from(await paper(page), "base64") });
    await page.getByRole("button", { name: /corner/i }).first().waitFor();
  } },
  { name: "document to PDF", route: "doc-to-pdf", open: async (page) => {
    await page.getByTestId("dtp-input").setInputFiles({ name: "a-very-long-file-name-that-has-no-spaces-in-it-at-all-2026-12-24.md", mimeType: "text/markdown", buffer: Buffer.from("# Notes\n\nSome **text**.\n") });
    await page.getByTestId("dtp-summary").waitFor();
  } },
  { name: "search many", route: "find", open: async (page) => {
    await page.getByTestId("fd-input").setInputFiles(["a-very-long-file-name-that-has-no-spaces-in-it-at-all-2026-12-24.pdf", "locked-with-an-equally-long-name-and-no-spaces-in-it.pdf"].map((name, i) => ({ name, mimeType: "application/pdf", buffer: readFileSync(pdf(i ? "encrypted-user-owner" : "plain-3p")[0]) })));
    await page.getByTestId("fd-q").fill("page");
    await page.getByTestId("fd-hit").first().waitFor();
    await page.getByTestId("fd-problems").locator("summary").click();
  } },
  { name: "Bates numbers", route: "page-numbers?do=bates", open: async (page) => {
    await files(page).setInputFiles(pdf("plain-3p", "rotated"));
    await page.getByTestId("bates-opts").waitFor();
  } },
  { name: "signatures", route: "verify", open: async (page) => {
    await files(page).setInputFiles(resolve("tests/fixtures/signatures/signed-then-edited.pdf"));
    await page.getByTestId("sig-item").waitFor();
  } },
  { name: "translate", route: "convert?to=translate", open: async (page) => {
    await files(page).setInputFiles(pdf("plain-3p"));
    await page.getByRole("button", { name: /^Translate to / }).waitFor();
  } },
];

for (const theme of ["dark", "light"] as Theme[]) for (const s of STATES) {
  test(`${s.name} at 320 px (${theme})`, async ({ page }) => {
    await page.addInitScript(() => { Object.defineProperty(window, "Translator", { configurable: true, value: { availability: async () => "available", create: async () => ({ translate: async (t: string) => t, destroy: () => {} }) } }); });
    await loadApp(page, `/#/${s.route}`);
    await setTheme(page, theme);
    await s.open(page);
    if (process.env.SHOTS) { await page.waitForTimeout(900); await page.screenshot({ path: `${process.env.SHOTS}/${s.name.replace(/ /g, "-")}-${theme}.png`, fullPage: true }); }
    await expectNoOverflow(page);
    await checkA11y(page, `${s.name} 320 ${theme}`);
  });
}
