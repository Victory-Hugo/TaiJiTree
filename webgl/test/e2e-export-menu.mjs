import { chromium } from "playwright-core";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import assert from "node:assert/strict";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const exe = ["chromium_headless_shell-1217", "chromium_headless_shell-1208"]
  .map((p) => join(homedir(), ".cache/ms-playwright", p, "chrome-headless-shell-linux64/chrome-headless-shell"))
  .find(existsSync);
const browser = await chromium.launch({ executablePath: process.env.CHROME || exe, args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
const errors = [];
const SUBS = ["exportFullSub", "exportTreeSub", "exportCladesSub"];

const inView = (page, sel) =>
  page.evaluate((s) => {
    const r = document.querySelector(s).getBoundingClientRect();
    return r.left >= -0.5 && r.top >= -0.5 && r.right <= innerWidth + 0.5 && r.bottom <= innerHeight + 0.5;
  }, sel);
const visible = (page) => page.evaluate((ids) => ids.filter((i) => !document.getElementById(i).hidden), SUBS);

for (const [w, h, lang] of [[1300, 800, "zh-CN"], [1300, 800, "en"], [760, 700, "en"], [420, 1000, "zh-CN"]]) {
  const tag = `${w}x${h}/${lang}`;
  const page = await browser.newPage({ viewport: { width: w, height: h }, locale: lang });
  page.on("pageerror", (e) => errors.push(String(e)));
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  await page.goto(pathToFileURL(join(root, "index.html")).href + "?legacyFixture");
  await page.waitForFunction(() => window.taijitree?.tree);

  await page.click("#exportMenu");
  assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll("#exportList [role=menuitem]")].map((e) => e.id)), ["exportPng", "exportSvg", "exportPdf", "exportSvgFull", "exportPdfFull", "exportTree", "exportClades", "exportProject"]);
  assert.equal(await page.locator("#exportList select:visible, #exportList label:visible").count(), 0, `${tag}: the first level holds no options`);
  assert.deepEqual(await visible(page), [], `${tag}: no second-level menu before a type is chosen`);

  await page.click("#exportSvgFull");
  assert.deepEqual(await visible(page), ["exportFullSub"]);
  assert.ok(await inView(page, "#exportFullSub"), `${tag}: the second-level menu stays inside the window`);
  assert.equal(await page.getAttribute("#exportSvgFull", "aria-expanded"), "true");
  assert.deepEqual(await page.$$eval("#exportFullSub select", (s) => s.map((x) => x.id)), ["exportLabels", "exportShape"]);
  assert.equal(await page.isVisible("#exportSvgFullRun"), true);
  assert.equal(await page.isVisible("#exportPdfFullRun"), false, `${tag}: only the SVG action shows for the SVG entry`);
  await page.selectOption("#exportLabels", "off");
  assert.deepEqual(await visible(page), ["exportFullSub"], `${tag}: choosing a value keeps the menu open`);

  await page.click("#exportPdfFull");
  assert.equal(await page.isVisible("#exportPdfFullRun"), true);
  assert.equal(await page.isVisible("#exportSvgFullRun"), false);
  assert.equal(await page.inputValue("#exportLabels"), "off", `${tag}: SVG and PDF share the full-tree settings`);
  assert.equal(await page.getAttribute("#exportSvgFull", "aria-expanded"), "false");

  await page.click("#exportTree");
  assert.deepEqual(await visible(page), ["exportTreeSub"], `${tag}: one second-level menu at a time`);
  assert.ok(await inView(page, "#exportTreeSub"));
  assert.deepEqual(await page.$$eval("#exportTreeSub select", (s) => s.map((x) => x.id)), ["exportTreeFormat", "exportTreeScope"]);
  assert.notEqual((await page.textContent("#exportTreeNote")).trim(), "");

  await page.keyboard.press("Escape");
  assert.deepEqual(await visible(page), [], `${tag}: Escape closes the second level first`);
  assert.equal(await page.isVisible("#exportList"), true);
  assert.equal(await page.evaluate(() => document.activeElement.id), "exportTree");

  await page.click("#exportPdfFull");
  await page.mouse.click(w / 2, h - 4);
  assert.equal(await page.isVisible("#exportList"), false, `${tag}: a click outside closes everything`);
  assert.deepEqual(await visible(page), []);

  await page.click("#exportMenu");
  await page.focus("#exportSvgFull");
  await page.keyboard.press("ArrowRight");
  assert.deepEqual(await visible(page), ["exportFullSub"]);
  assert.equal(await page.evaluate(() => document.activeElement.tagName), "SELECT", `${tag}: the keyboard enters the second level`);
  await page.keyboard.press("Escape");
  await page.click("#exportPng", { trial: true });
  await page.click("#exportPdf");
  assert.equal(await page.isVisible("#exportList"), false, `${tag}: a direct export closes the menu`);

  await page.click("#exportMenu");
  await page.click("#exportPdfFull");
  await page.click("#exportPdfFullRun");
  await page.waitForSelector("#pdfDlg", { state: "visible" });
  assert.equal(await page.isVisible("#exportList"), false, `${tag}: the PDF action opens the dialog and closes the menus`);
  await page.close();
}
assert.deepEqual(errors, []);
await browser.close();
console.log("export menu ok");
