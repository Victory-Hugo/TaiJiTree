import { chromium, firefox } from "playwright-core";
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";
import { openGroups } from "./gui.mjs";

const dir = process.env.DOWNLOADS || mkdtempSync(join(tmpdir(), "studio-"));
const ff = process.env.BROWSER === "firefox";
const shell = ["1217", "1208"].map(n => join(homedir(), ".cache/ms-playwright/chromium_headless_shell-" + n, "chrome-headless-shell-linux64/chrome-headless-shell")).find(existsSync);
const browser = ff ? await firefox.launch({ firefoxUserPrefs: { "webgl.force-enabled": true } }) :
  await chromium.launch({ executablePath: process.env.CHROME || shell, args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
const url = new URL("../index.html", import.meta.url).href;
const context = await browser.newContext({ viewport: { width: 1440, height: 960 }, acceptDownloads: true, locale: "en-US" });
const unexpected = [];
context.on("request", r => { if (/^https?:/.test(r.url())) unexpected.push(new URL(r.url()).origin); });
context.on("page", p => p.on("pageerror", e => unexpected.push(e.message)));
const page = await context.newPage();
async function save(p, selector, file) {
  const [dl] = await Promise.all([p.waitForEvent("download"), p.click(selector)]);
  await dl.saveAs(join(dir, file));
}
async function replace(p, input, file) {
  await p.setInputFiles(input, file);
  await p.click("#projectDlgDiscard");
}
try {
  await page.goto(url);
  await page.waitForFunction(() => window.taijitree?.tree?.n === 500);
  console.log(browser.version(), await page.evaluate(() => [window.taijitree.renderer.info(), performance.now()]));
  await page.click('[data-page="mit"]');
  assert.match(await page.innerText("#icp article"), /Permission is hereby granted/);
  await page.click("#icp dialog > button");
  await page.click('[data-page="third"]');
  assert.match(await page.innerText("#icp article"), /Natural Earth/);
  await page.click("#icp dialog > button");
  await save(page, "#codeZip", "default.zip");
  const list = execFileSync("unzip", ["-Z1", join(dir, "default.zip")], { encoding: "utf8" }).trim().split("\n");
  assert.equal(list.filter(f => f.endsWith(".csv")).length, 4);
  await save(page, "#codeDownload", "standalone.R");
  assert.match(readFileSync(join(dir, "standalone.R"), "utf8"), /^library\(taijitree\)[\s\S]*save_plot\("showcase.pdf"\)/);
  await page.click('[data-page="help"]');
  const life = page.locator('a[href="?example=life"]');
  await save(page, 'a[href="?example=life"] + button', "life-inputs.zip");
  const [result] = await Promise.all([context.waitForEvent("page"), life.click()]);
  await result.waitForFunction(() => window.taijitree?.tree?.n === 1500);
  await result.reload();
  await result.waitForFunction(() => window.taijitree?.tree?.n === 1500);
  await save(result, "#codeZip", "life.zip");
  await result.close();
  assert.equal(await page.evaluate(() => window.taijitree.tree.n), 500);
  await page.click("#icp dialog > button");
  await context.setOffline(true);
  await page.click('button[data-lang="zh-CN"]');
  assert.equal(await page.innerText('[data-page="examples"]'), "示例");
  await page.click('button[data-lang="en"]');
  const file = (name, text) => ({ name, mimeType: "text/plain", buffer: Buffer.from(text) });
  await replace(page, "#file", file("bad.nwk", "((A,B);"));
  await page.waitForSelector("#error:not([hidden])");
  assert.equal(await page.evaluate(() => window.taijitree.tree.n), 500);
  await replace(page, "#file", file("树 (a's).nwk", "((A:1,B:2)95:1,C:3);"));
  await page.waitForFunction(() => window.taijitree.tree.n === 3);
  await page.setInputFiles("#dvImportFile", file("empty.csv", "label,group\n"));
  await page.waitForSelector("#error:not([hidden])");
  await page.setInputFiles("#dvImportFile", file("field.csv", "label,group\nA,East\nB,West\nC,East\n"));
  await page.waitForFunction(() => window.taijitree.extraData.size === 1);
  await openGroups(page, "branches");
  await page.selectOption("#branchMode", "field");
  await page.selectOption("#branchData", await page.locator("#branchData option", { hasText: "field" }).getAttribute("value"));
  await page.selectOption("#branchBy", "group");
  await page.click('#layoutMode [data-value="circular"]');
  await page.waitForFunction(() => window.taijitree.layout === "circular" && window.taijitree.branchSpec?.field === "group");
  await page.click("#exportMenu");
  await save(page, "#exportSvg", "small.svg");
  await page.click("#exportMenu");
  await save(page, "#exportProject", "small.taijitree.gz");
  await page.click('#layoutMode [data-value="rectangular"]');
  await replace(page, "#projectFile", join(dir, "small.taijitree.gz"));
  await page.waitForFunction(() => window.taijitree.layout === "circular" && window.taijitree.branchSpec?.field === "group");
  await save(page, "#codeZip", "small.zip");
  assert.deepEqual(unexpected, []);
  assert.deepEqual(await context.cookies(), []);
  console.log("PASS", dir);
} finally {
  await browser.close();
}
