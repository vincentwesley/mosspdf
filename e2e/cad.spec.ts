// CAD & BIM page (#/cad): honest format table, file recognition, export help; home and PDF tools send CAD files there.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { test, expect, checkA11y, expectNoOverflow, loadApp, setTheme, type Theme } from "./fixtures";

const OLE = Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, ...new Array(56).fill(0)]);
const rvt = { name: "house.rvt", mimeType: "application/octet-stream", buffer: OLE };
const dwg = { name: "site.dwg", mimeType: "application/octet-stream", buffer: Buffer.from("AC1032\0\0\0\0\0\0") };
const pdf = { name: "plain-3p.pdf", mimeType: "application/pdf", buffer: readFileSync(resolve("tests/corpus/generated", "plain-3p.pdf")) };

for (const theme of ["dark", "light"] as Theme[]) {
  test(`CAD & BIM page lists every format honestly and passes axe (${theme})`, async ({ page }) => {
    await loadApp(page, "/#/cad");
    await setTheme(page, theme);
    await expect(page.getByTestId("view-heading")).toHaveText("CAD & BIM");
    await expect(page.getByTestId("cad-formats").locator("tbody tr")).toHaveCount(6);
    await expect(page.getByTestId("cad-formats")).toContainText("Revit models");
    await expect(page.locator("#cad-revit")).toBeVisible();
    await expect(page.getByText("not affiliated with or endorsed by Autodesk")).toBeVisible();
    await checkA11y(page, `cad page ${theme}`);
  });
}

test("CAD & BIM page fits a 375px phone", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 800 });
  await loadApp(page, "/#/cad");
  await expect(page.getByTestId("view-heading")).toHaveText("CAD & BIM");
  await expectNoOverflow(page);
  await checkA11y(page, "cad page phone");
});

test("a Revit file chosen on the page is recognised, and Show what to do jumps to the export steps", async ({ page }) => {
  await loadApp(page, "/#/cad");
  await page.getByTestId("file-input").setInputFiles(rvt);
  const result = page.getByTestId("cad-result");
  await expect(result).toContainText('"house.rvt" is a Revit model.');
  await expect(result).toContainText("Can't be opened on your device");
  await result.getByRole("button", { name: "Show what to do" }).click();
  await expect(page.locator("#cad-revit")).toBeFocused();
  await expect(page.getByText("File > Export > IFC")).toBeVisible();
});

test("a DWG is recognised with its AutoCAD release", async ({ page }) => {
  await loadApp(page, "/#/cad");
  await page.getByTestId("file-input").setInputFiles(dwg);
  await expect(page.getByTestId("cad-result")).toContainText('"site.dwg" is a DWG drawing (AutoCAD 2018 format).');
});

test("home: the quiet CAD & BIM link, and a dropped Revit file goes to the CAD & BIM page while a PDF stays", async ({ page }) => {
  await loadApp(page);
  await expect(page.getByTestId("home-cad")).toHaveAttribute("href", "#/cad");
  await page.getByTestId("file-input").setInputFiles([rvt, pdf]);
  await expect(page).toHaveURL(/#\/cad$/);
  await expect(page.getByTestId("cad-result")).toContainText('"house.rvt" is a Revit model.');
  await page.goto("/#/");
  await expect(page.getByTestId("view-heading")).toHaveText("Your file");
});

test("a PDF tool skips a DWG with a plain note and a link to CAD & BIM", async ({ page }) => {
  await loadApp(page, "/#/compress");
  await page.getByTestId("file-input").setInputFiles(dwg);
  await expect(page.getByTestId("notice")).toContainText('"site.dwg" is a DWG drawing, not a PDF, and was skipped.');
  await page.getByTestId("notice-link").click();
  await expect(page.getByTestId("view-heading")).toHaveText("CAD & BIM");
});

test("the palette finds CAD & BIM by format names", async ({ page }) => {
  await loadApp(page);
  await page.getByTestId("palette-open").click();
  await page.getByTestId("palette-input").fill("revit");
  await expect(page.getByTestId("palette-option").first()).toContainText("CAD & BIM");
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("view-heading")).toHaveText("CAD & BIM");
});
