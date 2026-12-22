// CAD & BIM page (#/cad): honest format table, file recognition, export help; home and PDF tools send CAD files there.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { test, expect, checkA11y, downloadAndCheck, expectNoOverflow, loadApp, qpdfCheck, setTheme, waitForSeal, type Theme } from "./fixtures";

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

// ---- DXF to PDF (#/dxf-to-pdf): loads only on its own route, reads on the device, writes a scaled PDF ----
const plan = { name: "sample-plan.dxf", mimeType: "application/dxf", buffer: readFileSync(resolve("tests/fixtures/cad", "sample-plan.dxf")) };
const binaryDxf = { name: "binary.dxf", mimeType: "application/dxf", buffer: Buffer.concat([Buffer.from("AutoCAD Binary DXF\r\n\x1a\0", "latin1"), Buffer.alloc(64)]) };
const notDxf = { name: "notes.dxf", mimeType: "application/dxf", buffer: Buffer.from("These are meeting notes, not a drawing.\n") };

for (const theme of ["dark", "light"] as Theme[]) {
  test(`DXF to PDF turns the sample plan into a scaled PDF and passes axe (${theme})`, async ({ page }) => {
    await loadApp(page, "/#/dxf-to-pdf");
    await setTheme(page, theme);
    await expect(page.getByTestId("view-heading")).toHaveText("DXF to PDF");
    await page.getByTestId("file-input").setInputFiles(plan);
    await expect(page.getByTestId("dxf-summary")).toContainText("sample-plan.dxf");
    await expect(page.getByTestId("dxf-fit")).toContainText("Fits on A3 landscape");
    await checkA11y(page, `dxf to pdf ${theme}`);
    const { path, bytes, name } = await downloadAndCheck(page, async () => {
      await page.getByTestId("dxf-make").click();
      await expect(page.getByTestId("dxf-results")).toBeVisible();
      await page.getByTestId("dxf-download").click();
    });
    expect(name).toBe("sample-plan.pdf");
    expect(bytes.subarray(0, 5).toString()).toBe("%PDF-");
    expect(qpdfCheck(path).ok).toBe(true);
    await expect(page.getByTestId("preview")).toBeVisible();
  });
}

test("DXF to PDF: a fixed scale that doesn't fit says why, and the support note lists what isn't drawn", async ({ page }) => {
  await loadApp(page, "/#/dxf-to-pdf");
  await page.getByTestId("file-input").setInputFiles(plan);
  await expect(page.getByTestId("dxf-fit")).toContainText("Fits on");
  await page.getByTestId("dxf-sheet").selectOption("a4");
  await page.getByTestId("dxf-scale").selectOption("20");
  await expect(page.getByTestId("dxf-fit")).toContainText("At 1:20 the drawing is");
  await expect(page.getByTestId("dxf-make")).toBeDisabled();
  await page.getByTestId("dxf-scale").selectOption("100");
  await expect(page.getByTestId("dxf-fit")).toContainText("at 1:100");
  await expect(page.getByTestId("dxf-make")).toBeEnabled();
  await page.getByTestId("dxf-support").locator("summary").click();
  await expect(page.getByTestId("dxf-support")).toContainText("Paper space layouts");
});

test("DXF to PDF: binary and non-DXF files get a plain error", async ({ page }) => {
  await loadApp(page, "/#/dxf-to-pdf");
  await page.getByTestId("file-input").setInputFiles(binaryDxf);
  await expect(page.getByTestId("dxf-error")).toContainText(/binary/i);
  await page.getByTestId("file-input").setInputFiles(notDxf);
  await expect(page.getByTestId("dxf-error")).not.toBeEmpty();
  await expect(page.getByTestId("dxf-make")).toBeDisabled();
});

test("DXF to PDF fits a 375px phone", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 800 });
  await loadApp(page, "/#/dxf-to-pdf");
  await page.getByTestId("file-input").setInputFiles(plan);
  await expect(page.getByTestId("dxf-fit")).toContainText("Fits on");
  await expectNoOverflow(page);
  await checkA11y(page, "dxf to pdf phone");
});

test("the PDF tools don't load DXF to PDF; from home it loads with one reload", async ({ page }) => {
  const cad: string[] = [];
  page.on("request", (r) => { if (/cad\.worker|dxf-page/.test(r.url())) cad.push(r.url()); });
  await loadApp(page);
  expect(cad).toEqual([]);
  await page.goto("/#/dxf-to-pdf"); // a hash change: the page is sealed, so it offers to load
  await expect(page.getByTestId("dxf-load")).toBeVisible();
  await Promise.all([page.waitForEvent("load"), page.getByTestId("dxf-load").click()]);
  await waitForSeal(page);
  await expect(page.getByTestId("dxf-make")).toBeAttached();
  expect(cad.length).toBeGreaterThan(0);
});

test("a DXF dropped on the CAD & BIM page opens in DXF to PDF", async ({ page }) => {
  await loadApp(page, "/#/cad");
  await page.getByTestId("file-input").setInputFiles(plan);
  await expect(page.getByTestId("cad-result")).toContainText('"sample-plan.dxf" is');
  await page.getByTestId("cad-open-dxf").click();
  await expect(page.getByTestId("view-heading")).toHaveText("DXF to PDF");
  await expect(page.getByTestId("dxf-summary")).toContainText("sample-plan.dxf");
});

// ---- IFC to PDF (#/ifc-to-pdf): web-ifc in its own worker, loaded only on its own route ----
const house = { name: "sample-house.ifc", mimeType: "application/x-step", buffer: readFileSync(resolve("tests/fixtures/cad", "sample-house.ifc")) };
const notIfc = { name: "notes.ifc", mimeType: "application/x-step", buffer: Buffer.from("These are meeting notes, not a model.\n") };
const zipped = { name: "house.ifc", mimeType: "application/x-step", buffer: Buffer.concat([Buffer.from("PK\x03\x04", "latin1"), Buffer.alloc(64)]) };

for (const theme of ["dark", "light"] as Theme[]) {
  test(`IFC to PDF turns the sample house into plans and a summary and passes axe (${theme})`, async ({ page }) => {
    await loadApp(page, "/#/ifc-to-pdf");
    await setTheme(page, theme);
    await expect(page.getByTestId("view-heading")).toHaveText("IFC to PDF");
    await page.getByTestId("file-input").setInputFiles(house);
    await expect(page.getByTestId("ifc-summary")).toContainText("sample-house.ifc");
    await expect(page.getByTestId("ifc-summary")).toContainText("2 storeys");
    await expect(page.getByTestId("ifc-fit")).toContainText(/\d+ pages? on A\d/);
    await checkA11y(page, `ifc to pdf ${theme}`);
    const { path, bytes, name } = await downloadAndCheck(page, async () => {
      await page.getByTestId("ifc-make").click();
      await expect(page.getByTestId("ifc-results")).toBeVisible();
      await page.getByTestId("ifc-download").click();
    });
    expect(name).toBe("sample-house.pdf");
    expect(bytes.subarray(0, 5).toString()).toBe("%PDF-");
    expect(qpdfCheck(path).ok).toBe(true);
    await expect(page.getByTestId("preview")).toBeVisible();
  });
}

test("IFC to PDF: zipped and non-IFC files get a plain error", async ({ page }) => {
  await loadApp(page, "/#/ifc-to-pdf");
  await page.getByTestId("file-input").setInputFiles(zipped);
  await expect(page.getByTestId("ifc-error")).toContainText(/unzip/i);
  await page.getByTestId("file-input").setInputFiles(notIfc);
  await expect(page.getByTestId("ifc-error")).toContainText("doesn't look like an IFC model");
  await expect(page.getByTestId("ifc-make")).toBeDisabled();
});

test("IFC to PDF fits a 375px phone", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 800 });
  await loadApp(page, "/#/ifc-to-pdf");
  await page.getByTestId("file-input").setInputFiles(house);
  await expect(page.getByTestId("ifc-fit")).toContainText(/pages? on/);
  await expectNoOverflow(page);
  await checkA11y(page, "ifc to pdf phone");
});

test("the PDF tools and DXF to PDF don't load web-ifc; from home it loads with one reload", async ({ page }) => {
  const ifc: string[] = [];
  page.on("request", (r) => { if (/web-ifc|ifc\.worker|ifc-page/.test(r.url())) ifc.push(r.url()); });
  await loadApp(page);
  await page.goto("/#/dxf-to-pdf");
  expect(ifc).toEqual([]);
  await page.goto("/#/ifc-to-pdf");
  await expect(page.getByTestId("ifc-load")).toBeVisible();
  await Promise.all([page.waitForEvent("load"), page.getByTestId("ifc-load").click()]);
  await waitForSeal(page);
  await expect(page.getByTestId("ifc-make")).toBeAttached();
  expect(ifc.length).toBeGreaterThan(0);
});

test("an IFC dropped on the CAD & BIM page offers IFC to PDF, which loads with one reload", async ({ page }) => {
  await loadApp(page, "/#/cad");
  await page.getByTestId("file-input").setInputFiles(house);
  await expect(page.getByTestId("cad-result")).toContainText('"sample-house.ifc" is');
  await expect(page.getByTestId("cad-result")).toContainText("Add the model again once it opens.");
  await Promise.all([page.waitForEvent("load"), page.getByTestId("cad-open-ifc").click()]);
  await waitForSeal(page);
  await expect(page.getByTestId("view-heading")).toHaveText("IFC to PDF");
  await page.getByTestId("file-input").setInputFiles(house);
  await expect(page.getByTestId("ifc-summary")).toContainText("sample-house.ifc");
});
