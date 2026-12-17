// Node text layers are listed in a section of their own ("节点文字（n）"), out of the layer list; their rows keep the layer
// controls (show, select, move, remove) and the section shows a new or picked node text layer.
import { chromium } from "playwright-core";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import assert from "node:assert/strict";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const exe = ["1217", "1208"].map((v) => join(homedir(), `.cache/ms-playwright/chromium_headless_shell-${v}/chrome-headless-shell-linux64/chrome-headless-shell`)).find(existsSync);
const browser = await chromium.launch({ executablePath: process.env.CHROME || exe, args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
const page = await browser.newPage({ viewport: { width: 1400, height: 900 }, locale: "zh-CN" });
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));
page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
await page.goto(pathToFileURL(join(root, "index.html")).href + "?legacyFixture");
await page.waitForFunction(() => window.taijitree?.tree);
await page.click('#lang button[data-lang="zh-CN"]');
const frames = () => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r, 0)))));
const ids = (sel) => page.$$eval(`${sel} li[data-id]`, (l) => l.map((x) => x.dataset.id));
const textIds = () => page.evaluate(() => window.taijitree.layers.filter((l) => l.type === "annotation_text").map((l) => l.id).reverse());

await page.evaluate(() => {
  const a = window.taijitree;
  for (const l of [...a.layers]) if (l.type === "annotation_text") a.removeLayer(l.id);
});
await frames();
assert.equal(await page.isVisible("#grp-nodeTexts"), false, "没有节点文字时不显示该栏目");

// Added through the layer menu: the section appears, opens, and lists the layer; the layer list does not.
await page.selectOption("#layerAdd", "annotation_text");
await frames();
assert.equal(await page.isVisible("#grp-nodeTexts"), true);
assert.equal(await page.getAttribute("#gh-nodeTexts", "aria-expanded"), "true", "新增的节点文字所在栏目自动展开");
const nodes = await page.evaluate(() => {
  const a = window.taijitree;
  const t = a.tree;
  const out = [];
  for (let v = t.n; v < t.N && out.length < 3; v++) if (v !== t.root) out.push(v);
  for (const [i, v] of out.entries()) a.addLayer("annotation_text", { scope: "internal", source: "text", text: `T${i}`, node: v, nodes: [v] });
  a.addLayer("tip_points");
  return out;
});
await frames();
assert.match(await page.textContent("#nodeTextTitle"), /^节点文字（4）$/);
assert.deepEqual(await ids("#nodeTextList"), await textIds(), "按图层顺序列出全部节点文字");
const others = await page.evaluate(() => window.taijitree.layers.filter((l) => l.type !== "annotation_text").map((l) => l.id).reverse());
assert.deepEqual(await ids("#layerList"), others, "图层列表不含节点文字");

// Row controls: select, hide, move, remove.
const row = (id) => page.locator(`#nodeTextList li[data-id="${id}"]`);
let list = await textIds();
await row(list[1]).locator(".layer-name").click();
await frames();
assert.equal(await page.evaluate(() => window.taijitree.activeLayer), list[1]);
assert.equal(await row(list[1]).getAttribute("aria-current"), "true");
// The editor opens under the clicked row, as for collapsed clades; the separate section below stays hidden.
const inline = (id) => row(id).locator(":scope > .wedge-edit");
assert.equal(await inline(list[1]).isVisible(), true, "点击节点文字在其下方展开编辑");
assert.equal(await inline(list[1]).locator("#annotationText-text").count(), 1);
assert.equal(await page.isVisible("#grp-annotationText"), false, "下方的参数栏目不再显示");
assert.equal(await page.isVisible("#props"), false, "点击行不打开节点信息窗口");
const target = await page.evaluate((id) => window.taijitree.layers.find((l) => l.id === id).params.node, list[1]);
await row(list[1]).locator('button[aria-label="定位并选中"]').click();
await frames();
assert.equal(await page.evaluate(() => window.taijitree.selected), target, "定位按钮选中该节点");
assert.equal(await inline(list[1]).isVisible(), true, "定位后编辑仍展开");
await inline(list[1]).locator("#annotationText-text").fill("Edited");
await inline(list[1]).locator("#annotationText-text").press("Enter");
await frames();
assert.equal(await page.evaluate((id) => window.taijitree.layers.find((l) => l.id === id).params.text, list[1]), "Edited", "原位编辑生效");
assert.equal(await row(list[1]).locator(".layer-name").textContent(), "Edited");
assert.equal(await inline(list[1]).isVisible(), true, "编辑后仍展开");
// clicking the open row folds it; clicking it again opens it
await row(list[1]).locator(".layer-name").click();
await frames();
assert.equal(await inline(list[1]).isVisible(), false, "再次点击收起");
assert.equal(await page.isVisible("#grp-annotationText"), false);
await row(list[1]).locator(".layer-name").click();
await frames();
assert.equal(await inline(list[1]).isVisible(), true);
// another row takes the editor
await row(list[2]).locator(".layer-name").click();
await frames();
assert.equal(await inline(list[2]).isVisible(), true);
assert.equal(await inline(list[1]).isVisible(), false);
assert.equal(await inline(list[2]).locator("#annotationText-text").inputValue(), await page.evaluate((id) => window.taijitree.layers.find((l) => l.id === id).params.text, list[2]), "表单显示该行的内容");
// choosing another kind of layer puts the form back in its place
const tipPoints = await page.evaluate(() => window.taijitree.layers.find((l) => l.type === "tip_points").id);
await page.locator(`#layerList li[data-id="${tipPoints}"] .layer-name`).click();
await frames();
assert.equal(await page.locator("#grp-annotationText #annotationText-text").count(), 1, "表单回到原栏目");
assert.equal(await page.isVisible("#grp-annotationText"), false);
await row(list[1]).locator(".layer-name").click();
await frames();
assert.equal(await inline(list[1]).isVisible(), true, "切换图层后再点开仍原位编辑");
await row(list[1]).locator('button[aria-label="显示 / 隐藏图层"]').click();
await frames();
assert.equal(await page.evaluate((id) => window.taijitree.layers.find((l) => l.id === id).visible, list[1]), false, "隐藏");
assert.match(await row(list[1]).locator(".layer-row").getAttribute("class"), /\boff\b/);
const order = await page.evaluate(() => window.taijitree.layers.map((l) => l.id));
await row(list[2]).locator('button[aria-label="上移（绘制在更上层）"]').click();
await frames();
assert.notDeepEqual(await page.evaluate(() => window.taijitree.layers.map((l) => l.id)), order, "上移改变图层顺序");
assert.deepEqual(await ids("#nodeTextList"), await textIds(), "栏目顺序跟随图层顺序");
list = await textIds();
await row(list[0]).locator('button[aria-label="删除图层"]').click();
await frames();
assert.equal(await page.evaluate((id) => window.taijitree.layers.some((l) => l.id === id), list[0]), false, "删除");
assert.match(await page.textContent("#nodeTextTitle"), /（3）/);

// Collapsing the section by hand keeps it closed while the same layer stays current.
await page.click("#gh-nodeTexts");
await frames();
assert.equal(await page.isVisible("#nodeTextList"), false);
await page.evaluate(() => window.taijitree.requestRender());
await frames();
assert.equal(await page.getAttribute("#gh-nodeTexts", "aria-expanded"), "false");

// English, collapsed clade wording in Chinese.
await page.click('#lang button[data-lang="en"]');
await frames();
assert.match(await page.textContent("#nodeTextTitle"), /^Node text \(3\)$/);
await page.click('#lang button[data-lang="zh-CN"]');
await page.evaluate((v) => window.taijitree.toggleCollapse(v), nodes[0]);
await frames();
assert.match(await page.textContent("#wedgeTitle"), /^折叠簇（1）$/);

for (const l of await textIds()) await page.evaluate((id) => window.taijitree.removeLayer(id), l);
await frames();
assert.equal(await page.isVisible("#grp-nodeTexts"), false, "删除全部后栏目隐藏");
assert.deepEqual(errors, [], errors.join("\n"));
await browser.close();
console.log("e2e-node-texts ok");
