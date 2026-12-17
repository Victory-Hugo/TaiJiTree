import { chromium } from "playwright-core";
import { existsSync, mkdtempSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import assert from "node:assert/strict";
import { generate } from "../tools/trees.mjs";
import { openProps } from "./propshelp.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const exe = [
  "chromium_headless_shell-1217/chrome-headless-shell-linux64/chrome-headless-shell",
  "chromium_headless_shell-1208/chrome-headless-shell-linux64/chrome-headless-shell",
]
  .map((p) => join(homedir(), ".cache/ms-playwright", p))
  .find(existsSync);
const dir = mkdtempSync(join(tmpdir(), "tt-hl-"));
const browser = await chromium.launch({
  executablePath: process.env.CHROME || exe,
  args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"],
});
const page = await browser.newPage({ viewport: { width: 1300, height: 900 }, locale: "zh-CN", acceptDownloads: true });
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));
page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
await page.goto((pathToFileURL(join(root, "index.html")).href + "?legacyFixture"));
await page.waitForFunction(() => window.taijitree?.tree);
await openProps(page);
const frames = () => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
await page.evaluate((t) => window.taijitree.load(t), generate("balanced", 32, 3));
assert.equal(await page.locator("#ladderizeRight").count(), 0);
assert.equal(await page.locator("#propsHlParams").count(), 0);
const node = await page.evaluate(() => window.taijitree.tree.n + 1);
for (const layout of ["rectangular", "slanted", "dendrogram", "fan", "circular", "inward_circular", "radial", "ape"]) {
  await page.evaluate(({node, layout}) => {
    const a = window.taijitree;
    a.setLayout(layout); a.cancelMotion(); a.select(node);
    const [x,y] = a.scene.point(node);
    a.view.cx=x; a.view.cy=y; a.renderNow(true);
  }, {node, layout});
  await frames();
  const placement = await page.evaluate(() => {
    const a = window.taijitree, s = document.getElementById("stage").getBoundingClientRect(), p = document.getElementById("props").getBoundingClientRect();
    return {gap:p.left-(s.left+a.view.w/2), right:p.right, stageRight:s.right, top:p.top, bottom:p.bottom, stageBottom:s.bottom};
  });
  assert.ok(Math.abs(placement.gap - 14) <= 1, `${layout}: next to node on right`);
  assert.ok(placement.right <= placement.stageRight && placement.bottom <= placement.stageBottom);
  await page.evaluate(() => { const a=window.taijitree; a.view.zoomAt(a.view.w/2,a.view.h/2,1.2,1.2); a.view.pan(a.view.w/2-25, -a.view.h/2+25); a.renderNow(true); });
  await frames();
  const bounds = await page.evaluate(() => {
    const s=document.getElementById("stage").getBoundingClientRect(), p=document.getElementById("props").getBoundingClientRect();
    return p.left>=s.left && p.right<=s.right && p.top>=s.top && p.bottom<=s.bottom;
  });
  assert.ok(bounds, `${layout}: viewport boundary`);
}
for (const width of [360, 720]) {
  await page.setViewportSize({width,height:640});
  await page.evaluate(() => document.body.classList.add("panel-closed"));
  // The side panel and the R code panel are folded, as on a phone: the tree keeps the height of the window.
  if ((await page.getAttribute("#codePanel", "data-open")) === "true") await page.click("#codeToggle");
  await frames();
  await page.evaluate(() => {
    const a=window.taijitree; a.resize();
    const [x,y]=a.scene.point(a.selected); a.view.cx=x; a.view.cy=y; a.renderNow(true);
  });
  await frames();
  const narrow = await page.evaluate(() => {
    const a=window.taijitree, s=document.getElementById("stage").getBoundingClientRect(), p=document.getElementById("props").getBoundingClientRect();
    const x=s.left+a.view.w/2,y=s.top+a.view.h/2;
    return {s:s.toJSON(),p:p.toJSON(),x,y, ok:p.left>=s.left && p.right<=s.right && p.top>=s.top && p.bottom<=s.bottom && !(x>=p.left && x<=p.right && y>=p.top && y<=p.bottom)};
  });
  assert.ok(narrow.ok, `${width}: narrow popup avoids node ${JSON.stringify(narrow)}`);
}
await page.setViewportSize({width:1300,height:900});
await page.evaluate(() => document.body.classList.remove("panel-closed"));
if ((await page.getAttribute("#codePanel", "data-open")) !== "true") await page.click("#codeToggle");
await frames();
await page.evaluate(() => {const a=window.taijitree; a.setLayout("rectangular"); a.fit(); a.select(a.tree.n+1);});
await frames();
await page.click("#propsHighlight");
await frames();
assert.ok(await page.isVisible("#highlightMore-fill"));
await page.fill("#highlightMore-expand", "0.4"); await page.locator("#highlightMore-expand").dispatchEvent("change");
await page.fill("#highlightMore-extendto", "0"); await page.locator("#highlightMore-extendto").dispatchEvent("change");
await frames();
assert.match(await page.textContent("#codeText"), /expand = 0.4/);
assert.match(await page.textContent("#codeText"), /extendto = 0/);
const first = await page.evaluate(() => window.taijitree.activeLayer);
await page.evaluate(() => { const a=window.taijitree; a.addHighlight(a.tree.n+2); });
await page.fill("#highlightMore-expand", "0.8"); await page.locator("#highlightMore-expand").dispatchEvent("change");
assert.equal(await page.evaluate(id => window.taijitree.layers.find(l=>l.id===id).params.expand, first),0.4);
for (const lang of ["en", "zh-CN"]) {
  await page.click(`#lang button[data-lang="${lang}"]`);
  await page.click("#highlightMore-shape");
  assert.ok(await page.isVisible(".select-menu"));
  await page.screenshot({path:join(dir, `menu-${lang}.png`)});
  await page.keyboard.press("End"); await page.keyboard.press("Enter");
  assert.equal(await page.inputValue("#highlightMore-shape"), "encircle");
  await page.click("#highlightMore-shape"); await page.keyboard.press("Escape");
  assert.equal(await page.locator(".select-menu").count(),0);
  await page.screenshot({path:join(dir, `gui-${lang}.png`)});
}
await page.evaluate(() => { const a=window.taijitree; a.addLayer("annotation_text", {source:"values", scope:"nodes", nodes:[a.tree.n+1], values:["Imported"]}); });
await frames();
assert.equal(await page.inputValue("#annotationText-source"), "values");
await page.click("#annotationText-source");
// Imported values are kept but not offered as a choice.
assert.deepEqual(await page.locator(".select-menu button").allTextContents(), ["固定文字", "节点号", "节点标签（名称 / 编号）", "数据列", "节点注释"]);
await page.keyboard.press("Escape");
assert.equal(await page.evaluate(() => window.taijitree.layers.find(l=>l.id===window.taijitree.activeLayer).params.values[0]),"Imported");
assert.deepEqual(errors, []);
console.log(`GUI review passed: eight layouts, pan/zoom, layer independence, bilingual keyboard menus, imported text. Screenshots: ${dir}`);
await browser.close();
