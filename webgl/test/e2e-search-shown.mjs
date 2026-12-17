// Search scope "shown text": node labels, annotation text from a table, clade labels and renamed tip labels are found
// and located (internal nodes centred, collapsed ancestors expanded); "tip labels" keeps the tip-only search.
import { chromium } from "playwright-core";
import { existsSync, mkdtempSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import assert from "node:assert/strict";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const exe = ["chromium_headless_shell-1217/chrome-headless-shell-linux64/chrome-headless-shell", "chromium_headless_shell-1208/chrome-headless-shell-linux64/chrome-headless-shell"]
  .map((p) => join(homedir(), ".cache/ms-playwright", p))
  .find(existsSync);
const browser = await chromium.launch({ executablePath: process.env.CHROME || exe, args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
const page = await browser.newPage({ viewport: { width: 1300, height: 900 }, locale: "zh-CN" });
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));
page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
await page.goto(pathToFileURL(join(root, "index.html")).href + "?legacyFixture");
await page.waitForFunction(() => window.taijitree?.tree);
await page.evaluate(() => window.taijitreeGui.applyUi({ lang: "zh-CN" }));
const settled = () => page.waitForFunction(() => !window.taijitree.ticking);
const input = page.locator("#searchInput");
const search = async (q) => {
  await input.fill(q);
  await page.waitForFunction((q) => window.taijitree.search.query === q, q);
};
const hits = () => page.evaluate(() => { const a = window.taijitree; return Array.from(a.search.hits, (v, i) => [v, a.search.texts?.[i] ?? null, a.search.kinds?.[i] ?? null]); });

// Internal nodes labelled "cladeA" ... ; a table of notes for some nodes by node number.
const newick = "((((a1:1,a2:1)cladeA:1,(b1:1,b2:1)cladeB:1)deep:1,(c1:1,c2:1)cladeC:1)inner:1,(d1:1,d2:1)cladeD:1);";
await page.evaluate((t) => window.taijitree.load(t), newick);
const ids = await page.evaluate(() => {
  const a = window.taijitree;
  const out = {};
  for (let v = 0; v < a.tree.N; v++) out[a.tree.labelText.slice(a.tree.labelOff[v], a.tree.labelOff[v + 1])] = v;
  return out;
});
const dir = mkdtempSync(join(tmpdir(), "tt-search-"));
writeFileSync(join(dir, "notes.csv"), ["node,note", `${ids.cladeB + 1},Outbreak 2021`, `${ids.c1 + 1},outbreak tip`].join("\n"));
await page.setInputFiles("#dvImportFile", join(dir, "notes.csv"));
await page.waitForFunction(() => window.taijitree.extraData.size === 1);

// Default scope: tip labels only; internal node labels are not found.
assert.equal(await page.inputValue("#searchScope"), "tips");
await search("clade");
assert.equal((await hits()).length, 0);
assert.equal(await page.locator("#searchCount").innerText(), "没有匹配的样本");

// Shown text without a node label layer: still nothing for the internal labels (they are not drawn).
await page.selectOption("#searchScope", "shown");
await page.waitForFunction(() => window.taijitree.searchScope === "shown");
assert.equal(await input.getAttribute("placeholder"), "搜索图中显示的文字");
assert.equal((await hits()).length, 0, "未显示的节点标签不参与搜索");
assert.equal(await page.locator("#searchCount").innerText(), "没有匹配的文字");

// With node labels, annotation text from the table and a clade label.
await page.evaluate((ids) => {
  const a = window.taijitree;
  a.addLayer("node_labels", {});
  a.addLayer("annotation_text", { scope: "all", source: "field", data: [...a.extraData.keys()][0], field: "note" });
  a.addCladeLabel(ids.cladeD, "Lineage D");
}, ids);
// The results follow the layers: the query still in the box is searched again among the new texts.
await page.waitForFunction(() => window.taijitree.search.hits.length === 4);
let h = await hits();
assert.deepEqual(h.map(([, t]) => t), ["cladeA", "cladeB", "cladeC", "cladeD"], "节点标签按文字匹配");
assert.ok(h.every(([v, , k]) => v >= 4 * 2 && k === "node_labels"));
await page.waitForSelector("#searchList:not([hidden]) [role=option]");
assert.match(await page.locator("#searchList [role=option]").first().innerText(), /cladeA[\s\S]*节点标签/);
await search("outbreak");
h = await hits();
assert.deepEqual(h.map(([v, t, k]) => [v, t, k]), [[ids.c1, "outbreak tip", "annotation_text"], [ids.cladeB, "Outbreak 2021", "annotation_text"]], "节点文字（数据表），前缀匹配优先");
await search("lineage d");
assert.deepEqual((await hits()).map(([v, , k]) => [v, k]), [[ids.cladeD, "clade_label"]]);
// Tip labels are part of the shown text too.
await search("a2");
assert.deepEqual((await hits()).map(([v, , k]) => [v, k]), [[ids.a2, "tip_labels"]]);

// Locating an internal node inside a collapsed clade expands it and centres the node.
await page.evaluate((v) => window.taijitree.toggleCollapse(v), ids.deep);
await settled();
await search("cladeB");
await input.press("Enter");
await settled();
const at = await page.evaluate(() => {
  const a = window.taijitree;
  const v = a.highlightNode();
  const [x, y] = a.scene.point(v);
  return { v, hidden: a.lay.hidden[v], px: (x - a.view.cx) * a.view.sx + a.view.w / 2, py: a.view.screenY(y), w: a.view.w, h: a.view.h };
});
assert.equal(at.v, ids.cladeB);
assert.equal(at.hidden, 0, "折叠的祖先已展开");
assert.ok(Math.abs(at.px - at.w / 2) < 2 && Math.abs(at.py - at.h / 2) < 2, `内部节点居中 ${at.px},${at.py}`);
assert.equal(await page.locator("#searchCount").innerText(), "第 1 / 1 个");

// Back to tip labels: the same query is searched again among the tips only.
await search("c");
assert.ok((await hits()).some(([v]) => v >= 8));
await page.selectOption("#searchScope", "tips");
await page.waitForFunction(() => window.taijitree.searchScope === "tips");
assert.ok((await hits()).every(([v]) => v < 8) && (await hits()).length === 2, "只搜索 tip");

// English interface.
await page.evaluate(() => window.taijitreeGui.applyUi({ lang: "en" }));
await page.selectOption("#searchScope", "shown");
assert.equal(await input.getAttribute("placeholder"), "Search the text shown in the figure");
assert.equal(await page.$eval("#searchScope", (e) => e.selectedOptions[0].textContent), "Shown text");

assert.deepEqual(errors, [], errors.join("\n"));
await browser.close();
console.log("e2e-search-shown ok");
