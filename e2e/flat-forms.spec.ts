// A printed form with no fields of its own: Fill forms finds its lines and boxes, and the saved copy carries the answers.
import { PDFDocument } from "@cantoo/pdf-lib";
import type { Page } from "@playwright/test";
import { samplePdf } from "../src/ops/sample";
import { printedForm } from "../tests/helpers/formpages";
import { readPdf } from "../tests/helpers/qpdf";
import { checkA11y, downloadAndCheck, expect, expectNoOverflow, loadApp, test } from "./fixtures";

const hint = (page: Page) => page.getByTestId("fill-hint");
const list = (page: Page) => page.getByTestId("fields-list");
const open = async (page: Page, bytes: Uint8Array) => {
  await loadApp(page, "/#/fill");
  await page.locator('input[type="file"]').first().setInputFiles({ name: "club.pdf", mimeType: "application/pdf", buffer: Buffer.from(bytes) });
  await expect(hint(page)).toContainText("has no fields of its own", { timeout: 20_000 });
};
const save = async (page: Page) => { await page.getByTestId("primary-action").click(); return downloadAndCheck(page, () => page.getByTestId("result-download").first().click()); };

test("the places are found and named; answers typed on the page or in the list are saved, and the rest can be filled in later", async ({ page }) => {
  await open(page, await printedForm());
  await expect(hint(page)).toContainText("13 places to fill in. Add your signature with Sign.");
  await expect(page.locator(".vw__ctl")).toHaveCount(13);
  const wide = page.viewportSize()!.width > 640;
  const onPage = wide ? page.locator(".vw__ctl") : list(page).locator("input, textarea"); // a phone fills from the list, without the page
  await onPage.and(page.getByLabel("Name", { exact: true })).fill("Mira Sample");
  await expect(list(page).getByLabel("Name", { exact: true })).toHaveValue("Mira Sample");
  const number = onPage.and(page.getByLabel("Member number"));
  await number.fill("2026123199"); // eight boxes, eight digits
  if (wide) await expect(number).toHaveValue("20261231");
  await list(page).getByLabel("Yearly").check();
  await list(page).getByLabel("Remarks").fill("By post, please.");
  await checkA11y(page, "flat-form");
  const { bytes, name } = await save(page);
  expect(name).toBe("club-filled.pdf");
  const form = (await PDFDocument.load(bytes)).getForm();
  expect(form.getTextField("Name").getText()).toBe("Mira Sample");
  expect(form.getCheckBox("Yearly").isChecked()).toBe(true);
  expect(form.getCheckBox("Monthly").isChecked()).toBe(false);
  expect(form.getFields()).toHaveLength(13);
  // opened again, it is a form like any other
  await page.getByTestId("clear-all").first().click();
  await page.locator('input[type="file"]').first().setInputFiles({ name: "club-filled.pdf", mimeType: "application/pdf", buffer: Buffer.from(bytes) });
  await expect(list(page).getByLabel("Remarks")).toHaveValue("By post, please.");
  await expect(hint(page)).toBeHidden();
});

test("flattened: the answers are text on the page and no field is left; the way to Sign and Edit works", async ({ page }) => {
  await open(page, await samplePdf("blank"));
  await list(page).getByLabel("Full name").fill("Mira Sample");
  await page.getByTestId("fill-flatten").check();
  const { bytes } = await save(page);
  expect((await PDFDocument.load(bytes)).getForm().getFields()).toHaveLength(0);
  expect((await readPdf(bytes)).map((p) => p.text).join(" ")).toContain("Mira Sample");
  await page.getByText("Change options").click();
  await expect(page.getByTestId("fill-to-sign")).toBeVisible();
  await page.getByTestId("fill-to-edit").click();
  await expect(page).toHaveURL(/#\/edit$/);
});

test("saving with nothing typed says so", async ({ page }) => {
  await open(page, await printedForm());
  await page.getByTestId("primary-action").click();
  await expect(page.locator("main")).toContainText("Nothing is filled in yet");
});

test("on a phone the list carries every place and nothing sticks out", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 740 });
  await open(page, await printedForm());
  await expect(list(page).getByLabel("Member number")).toBeVisible();
  await list(page).getByLabel("Email").fill("mira@example.com");
  await expectNoOverflow(page);
  await checkA11y(page, "flat-form-phone");
  const { bytes } = await save(page);
  expect((await PDFDocument.load(bytes)).getForm().getTextField("Email").getText()).toBe("mira@example.com");
});
