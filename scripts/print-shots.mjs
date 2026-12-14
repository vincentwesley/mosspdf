// Design review aid for cloud sessions that cannot download CI artifacts: prints chosen screenshots from
// qa-output/screens/ to the CI log as small JPEGs (base64 between markers). Uses only the Playwright Chromium already installed.
import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { chromium } from "@playwright/test";

const dir = resolve("qa-output/screens");
const want = (process.env.SHOTS ?? "").split(",").map((s) => s.trim()).filter(Boolean);
const files = readdirSync(dir).filter((f) => f.endsWith(".png") && (!want.length || want.some((w) => f.includes(w))));
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 640, height: 400 } });
for (const f of files) {
  const src = `data:image/png;base64,${readFileSync(resolve(dir, f)).toString("base64")}`;
  const wide = /-(768|1280)\.png$/.test(f);
  await page.setViewportSize({ width: wide ? 640 : 375, height: 400 });
  await page.setContent(`<style>body{margin:0}img{display:block;width:100%}</style><img src="${src}">`);
  await page.locator("img").evaluate((i) => i.decode());
  const jpg = await page.screenshot({ type: "jpeg", quality: 55, fullPage: true });
  console.log(`=====SHOT ${f} ${jpg.length}`);
  console.log(jpg.toString("base64").replace(/.{1,100}/g, "$&\n").trimEnd());
  console.log(`=====END ${f}`);
}
await browser.close();
