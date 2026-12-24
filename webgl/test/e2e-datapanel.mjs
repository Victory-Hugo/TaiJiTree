// The two kinds of data in the data panel and their dynamic sources: no data, tree file only, extra data only, official examples and multi-table scenarios; data rules when the tree file is switched;
// same-name tables, changed match field, Chinese join options, save and restore; all layers (including node pies and peripheral annotations) use the same data.
import { chromium } from "playwright-core";
import { existsSync, mkdtempSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import assert from "node:assert/strict";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const exe = ["chromium_headless_shell-1217/chrome-headless-shell-linux64/chrome-headless-shell", "chromium_headless_shell-1208/chrome-headless-shell-linux64/chrome-headless-shell"].map((p) => join(homedir(), ".cache/ms-playwright", p)).find(existsSync);
const browser = await chromium.launch({ executablePath: process.env.CHROME || exe, args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
const page = await browser.newPage({ viewport: { width: 1360, height: 900 }, locale: "zh-CN" });
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));
page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
await page.goto((pathToFileURL(join(root, "index.html")).href + "?legacyFixture"));
page.on("dialog", d => /example|示例/.test(d.message()) ? d.accept() : d.dismiss());
await page.waitForFunction(() => window.taijitree?.layers?.some((l) => l.type === "extra_point"), null, { timeout: 60000 });
const dir = mkdtempSync(join(tmpdir(), "tt-panel-"));
const frames = () => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
const closed = () => page.waitForFunction(() => document.getElementById("dataViewer").getBoundingClientRect().width === 0);
const panelText = () => page.evaluate(() => document.getElementById("dataViewer").textContent);
const openMenu = async () => {
  if (!(await page.locator(".dv-menu").count())) await page.click("#dvPicker");
};
const closeMenu = async () => {
  if (await page.locator(".dv-menu").count()) await page.keyboard.press("Escape");
};
const menuNames = async () => {
  await openMenu();
  const names = await page.locator(".dv-menu .dv-name").allTextContents();
  await closeMenu();
  return names;
};
const chips = menuNames;
const newick = "((t1:1,t2:1)90:1,(t3:1,t4:1)80:1,t5:2);";
const other = "((u1:1,u2:1):1,(u3:1,u4:1):1,u5:2);";

// 1. Plain tree: no example data appear; tree file data are read-only, extra data are empty, only a hint and an import entry are shown.
await page.evaluate((t) => window.taijitree.load(t, { name: "plain.nwk" }), newick);
assert.equal(await page.evaluate(() => window.taijitree.extraData.size), 0);
await page.click("#toggleData");
await frames();
assert.doesNotMatch(await panelText(), /Tip metadata|Compositional|Replicate|Node compositions/);
await page.locator("#dvDash").waitFor({ state: "visible" });
assert.equal(await page.locator("#dvTabTree").getAttribute("aria-selected"), "true");
assert.equal(await page.isVisible("#dvDash"), true);
assert.match(await page.textContent("#dvDash"), /该系统发育树包含 5 个末端节点/);
await page.click('#dvTreeSeg button[data-tree="nodes"]');
await frames();
const nodeCols = await page.evaluate(() => window.taijitreeViewer.editor().table.columns.map((c) => c.name));
assert.deepEqual(nodeCols, ["node", "label", "type", "parent", "tips", "support"]);
assert.equal((await page.evaluate(() => window.taijitreeViewer.state())).view, 8);
await page.click("#dvTabExtra");
await frames();
assert.equal(await page.isVisible("#dvEmpty"), true);
assert.match(await page.textContent("#dvEmpty"), /还没有额外信息数据/);
assert.equal(await page.isVisible("label[for=dvImportFile]"), true);
assert.equal(await page.locator("#dvPicker").isDisabled(), true);
assert.equal(await page.isVisible("#dvDetail"), false);
assert.equal(await page.isVisible("#dvViewer"), false);
await page.click('#dvTabTree');

// 2. Extra data only: every imported table is joined to the tree by its recommended key (left join, all tree nodes kept).
const csv = (name, rows) => {
  const f = join(dir, name);
  writeFileSync(f, rows.join("\n") + "\n");
  return f;
};
const a = csv("a.csv", ["label,score,grp", "t1,1,x", "t2,2,y", "t3,3,x", "ghost,9,z"]);
await page.setInputFiles("#dvImportFile", a);
await page.waitForFunction(() => window.taijitree.extraData.has("t1"));
await frames();
assert.equal(await page.locator("#dvTabExtra").getAttribute("aria-selected"), "true");
assert.deepEqual(await chips(), ["a"]);
assert.equal(await page.locator("#dvJoin").count(), 0, "no switch choosing one table for the tree");
assert.match(await page.textContent("#metaReport"), /匹配 3\/5 个末端节点（60\.0%）/);
assert.match(await page.textContent("#metaReport"), /1 行数据未匹配到树："ghost"/);
// Left join: all tree nodes are present, topology unchanged, unmatched nodes are missing values.
const joined = await page.evaluate(() => {
  const a = window.taijitree;
  const c = a.metaOf("t1").columns.get("score");
  return { N: a.tree.N, n: a.tree.n, missing: Array.from(c.num).filter(Number.isNaN).length, rows: a.extraData.get("t1").table.nrow };
});
assert.deepEqual(joined, { N: 8, n: 5, missing: 5, rows: 4 }, "unmatched nodes are missing values; nothing is dropped from tree or table");
// Join options sit in the advanced settings; the Chinese interface has no English options such as left / inner.
assert.equal(await page.isVisible("#metaJoin"), false);
await page.click("#dvAdvanced summary");
assert.deepEqual(await page.$$eval("#metaJoin option", (os) => os.map((o) => o.textContent)), ["左连接 left（推荐）", "内连接 inner", "右连接 right", "全连接 full"]);
assert.match(await page.textContent("#metaJoinHelp"), /左连接：保留全部树节点/);
await page.selectOption("#metaJoin", "inner");
assert.match(await page.textContent("#metaJoinHelp"), /内连接：只为匹配的节点记录注释/);
assert.equal(await page.evaluate(() => window.taijitree.tree.N), 8);
await page.selectOption("#metaJoin", "left");
// Changing the match column: after switching to grp there are no matches and data are not dropped silently.
await page.selectOption("#metaDataBy", "grp");
await frames();
assert.match(await page.textContent("#metaReport"), /匹配 0\/5 个末端节点/);
assert.equal(await page.evaluate(() => window.taijitree.extraData.get("t1").table.nrow), 4);
await page.selectOption("#metaDataBy", "label");

// 3. Several tables and same-name tables: display names lose the extension and are numbered, internal ids differ; layers choose their data source.
const b = join(dir, "a.tsv");
writeFileSync(b, "label\tvalue\nt4\t10\nt5\t20\n");
await page.setInputFiles("#dvImportFile", b);
await page.waitForFunction(() => window.taijitree.extraData.size === 2);
assert.deepEqual(await chips(), ["a", "a (2)"]);
assert.deepEqual(await page.evaluate(() => ["t1", "t2"].map((id) => window.taijitree.tableJoin(id).opts.dataBy)), ["label", "label"], "each table keeps its own key");
assert.deepEqual(await page.evaluate(() => [...window.taijitree.extraData.keys()]), ["t1", "t2"]);
await page.click("#dvClose");
await closed();
await page.evaluate(() => window.taijitree.addLayer("extra_absolute_bar", { data: "t2", treeBy: "label", dataBy: "label", value: "value" }));
await page.evaluate(() => window.taijitree.addLayer("extra_heatmap", { data: "t1", treeBy: "label", dataBy: "label", columns: ["score"] }));
await frames();
const built = await page.evaluate(() => window.taijitree.layers.filter((l) => l.type.startsWith("extra_")).map((l) => [l.type, l.params.data, window.taijitree.built.get(l.id)?.error?.code ?? null]));
assert.deepEqual(built, [["extra_absolute_bar", "t2", null], ["extra_heatmap", "t1", null]]);
// A table referenced by several layers is read only once in the R code.
await page.evaluate(() => window.taijitree.addLayer("extra_point", { data: "t2", treeBy: "label", dataBy: "label", value: "value" }));
await frames();
await page.waitForTimeout(300);
const code = await page.textContent("#codeText");
assert.equal((code.match(/read_tsv/g) ?? []).length, 1);
assert.equal((code.match(/data = extra_data\b/g) ?? []).length, 2);

// 4. Save and restore: layers reference stable table ids; layers can still use the data after a config round trip.
const cfg = await page.evaluate(() => JSON.stringify(window.taijitree.exportConfig()));
assert.deepEqual(JSON.parse(cfg).joins, [], "no mapping reads a table through its join");
assert.deepEqual(Object.keys(JSON.parse(cfg).extraData), ["t2", "t1"]);
await page.evaluate((c) => {
  const x = window.taijitree;
  x.extraData = new Map([...x.extraData].filter(([id]) => id === "t1"));
  x.importConfig(JSON.parse(c));
}, cfg);
await frames();
assert.deepEqual(await page.evaluate(() => window.taijitree.layers.filter((l) => l.type.startsWith("extra_") && l.params.data).map((l) => [l.params.data, window.taijitree.built.get(l.id)?.error?.code ?? null])), [["t2", null], ["t1", null], ["t2", null]]);

// 5. Switching the tree file: example data are cleared with the example tree; user-imported tables are kept and joined to the new tree by their recommended key, layers depending on data are removed, and no mapping of the old tree remains.
await page.evaluate((t) => window.taijitree.load(t, { name: "other.nwk" }), other);
const after = await page.evaluate(() => ({ tables: [...window.taijitree.extraData.keys()], meta: !!window.taijitree.meta, data: window.taijitree.layers.filter((l) => l.params.data || l.type.startsWith("extra_")).length, tree: window.taijitree.tree.n }));
assert.deepEqual(after, { tables: ["t1", "t2"], meta: false, data: 0, tree: 5 });
await page.click("#toggleData");
await frames();
assert.deepEqual(await chips(), ["a", "a (2)"]);
// The same table on the new tree: labels do not match, a match rate of 0 is reported and data are not dropped silently.
await page.evaluate(() => window.taijitreeViewer.open("t1"));
await frames();
assert.match(await page.textContent("#metaReport"), /未能自动识别匹配列|匹配 0\//);
assert.equal(await page.evaluate(() => window.taijitree.extraData.get("t1").table.nrow), 4);
await page.click("#dvClose");
await closed();

// 6. Official example tree: example data appear only when loaded explicitly and are shown as actually loaded data (same mechanism as an imported table).
await page.click("#gh-demo");
await page.selectOption("#scientificExample", "life");
await page.click("#loadExample");
await page.waitForFunction(() => window.taijitree.extraData.has("life_metadata"));
await frames();
await page.click("#toggleData");
await page.click("#dvTabExtra");
await frames();
assert.deepEqual(await chips(), ["a", "a (2)", "Life metadata"]);
assert.deepEqual(await page.evaluate(() => window.taijitree.tableJoin("life_metadata").opts), { treeBy: "label", dataBy: "label", join: "left" });
assert.equal(await page.evaluate(() => window.taijitree.extraData.get("t1").example ?? null), null);
// Delete one table: the state of the join and of layers depending on it is explicit (the layer reports the missing table and is not drawn); other tables are unaffected.
await openMenu();
await page.locator('.dv-chip[data-id="life_metadata"] .dv-del').click();
// The table is in use, so deleting it asks first and lists what reads it.
await page.waitForSelector("#dataDlg:not([hidden])");
assert.match(await page.textContent("#dataDlgList"), /外围散点图/);
await page.click("#dataDlgRemove");
await frames();
assert.match(await page.textContent("#dvReport"), /已删除数据表“Life metadata”/);
assert.match(await page.textContent("#dvReport"), /外围散点图/);
const pointState = await page.evaluate(() => { const l = window.taijitree.layers.find((x) => x.type === "extra_point"); return window.taijitree.built.get(l.id)?.error?.code ?? null; });
assert.equal(pointState, "noData");
assert.equal(await page.evaluate(() => window.taijitree.extraData.has("life_metadata")), false);
await page.click('button[data-lang="en"]');
await frames();
assert.deepEqual(await page.$$eval("#metaJoin option", (os) => os.map((o) => o.textContent)), ["Left join (recommended)", "Inner join", "Right join", "Full join"]);
assert.deepEqual(errors, []);
await browser.close();
console.log("数据面板 e2e 通过：无数据 / 仅树文件 / 仅额外信息 / 官方示例 / 多表；左连接保留全部树节点；同名表编号；树切换规则；保存恢复；删除后的状态；中英文连接选项");
