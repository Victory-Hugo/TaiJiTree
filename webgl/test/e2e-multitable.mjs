// Independent data sources per aesthetic: three tables read by different layers and by two settings of one layer,
// switching sources, editing and removing a table in use, node matching (tips, internal nodes, missing and duplicate
// keys), project round trip, undo / redo, languages, SVG export and the generated R code.
import { chromium } from "playwright-core";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { homedir, tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import assert from "node:assert/strict";
import { installHelpers } from "./layerhelp.mjs";
import { generate } from "../tools/trees.mjs";
import { openGroups, mapColor } from "./gui.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const exe = [
  "chromium_headless_shell-1217/chrome-headless-shell-linux64/chrome-headless-shell",
  "chromium_headless_shell-1208/chrome-headless-shell-linux64/chrome-headless-shell",
]
  .map((p) => join(homedir(), ".cache/ms-playwright", p))
  .find(existsSync);
const browser = await chromium.launch({
  executablePath: process.env.CHROME || exe,
  args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"],
});
const page = await browser.newPage({ viewport: { width: 1300, height: 900 }, locale: "zh-CN", acceptDownloads: true });
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));
page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
await page.goto(pathToFileURL(join(root, "index.html")).href + "?legacyFixture");
await page.waitForFunction(() => window.taijitree?.tree);
await installHelpers(page);
await page.evaluate(() => window.taijitreeGui.applyUi({ lang: "zh-CN" }));
const frames = () => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));

const N = 300;
await page.evaluate((t) => window.taijitree.load(t), generate("random", N, 7));
const tree = await page.evaluate(() => {
  const a = window.taijitree;
  const labels = [];
  for (let i = 0; i < a.tree.n; i++) labels.push(a.tree.labelText.slice(a.tree.labelOff[i], a.tree.labelOff[i + 1]));
  return { labels, n: a.tree.n, N: a.tree.N, attrs: !!a.meta };
});
assert.equal(tree.attrs, false, "Newick 树没有自带数据");

// A: tips by label; B: tips by label, a column named like one of A; C: every node by node number except multiples of 7
// (tips and internal nodes); D: a duplicated key.
const dir = mkdtempSync(join(tmpdir(), "tt-multi-"));
const write = (name, lines) => (writeFileSync(join(dir, name), lines.join("\n")), join(dir, name));
const files = {
  A: write("alpha.csv", ["label,group,score", ...tree.labels.map((l, i) => `${l},${["g1", "g2", "g3"][i % 3]},${i}`)]),
  B: write("beta.csv", ["label,host,group", ...tree.labels.map((l, i) => `${l},${["h1", "h2"][i % 2]},${["q1", "q2", "q3", "q4"][i % 4]}`)]),
  C: write("gamma.csv", ["node,note", ...Array.from({ length: tree.N }, (_, v) => v + 1).filter((id) => id % 7).map((id) => `${id},n${id}`)]),
  D: write("delta.csv", ["label,dup", `${tree.labels[0]},a`, `${tree.labels[0]},b`, ...tree.labels.slice(1).map((l) => `${l},c`)]),
};
const ids = {};
for (const [key, path] of Object.entries(files)) {
  const before = await page.evaluate(() => [...window.taijitree.extraData.keys()]);
  await page.setInputFiles("#dvImportFile", path);
  await page.waitForFunction((n) => window.taijitree.extraData.size > n, before.length);
  ids[key] = await page.evaluate((b) => [...window.taijitree.extraData.keys()].find((k) => !b.includes(k)), before);
}

// ---- The data panel: no switch, every table shows its own join report ----
await page.click("#toggleData");
await page.click("#dvTabExtra");
await frames();
assert.equal(await page.locator("#dvJoin").count(), 0, "已删除“用于树着色与标注”开关");
assert.match(await page.textContent("#metaReport"), /重复键/, "重复键的表报告连接失败");
await page.evaluate((id) => window.taijitreeViewer.open(id), ids.A);
await frames();
assert.match(await page.textContent("#metaReport"), /匹配 300\/300 个末端节点（100\.0%）/);
await page.evaluate((id) => window.taijitreeViewer.open(id), ids.C);
await frames();
assert.equal(await page.inputValue("#metaTreeBy"), "node", "节点编号表推荐按节点编号连接");
await page.click("#dvClose");

const state = () =>
  page.evaluate(() => {
    const a = window.taijitree;
    const layer = (type) => a.layers.find((l) => l.type === type);
    const rgbaAt = (rgba, v) => (rgba ? Array.from(rgba.subarray(v * 4, v * 4 + 4)).join(",") : null);
    const tp = layer("tip_points");
    const tl = layer("tip_labels");
    const tx = layer("annotation_text");
    return {
      branch: a.branchSpec ? { data: a.branchSpec.data, field: a.branchSpec.field } : null,
      branchTips: a.branchColor?.rgba ? Array.from({ length: a.tree.n }, (_, v) => rgbaAt(a.branchColor.rgba, v)) : null,
      points: tp?.params.colorBy ?? null,
      pointTips: tp?.params.rgba ? Array.from({ length: a.tree.n }, (_, v) => rgbaAt(tp.params.rgba, v)) : null,
      labels: tl?.params.colorBy ?? null,
      labelTips: tl?.params.rgba ? Array.from({ length: a.tree.n }, (_, v) => rgbaAt(tl.params.rgba, v)) : null,
      text: tx ? { data: tx.params.data, field: tx.params.field, colorBy: tx.params.colorBy } : null,
      textRgba: tx?.params.rgba ? Array.from({ length: a.tree.N }, (_, v) => rgbaAt(tx.params.rgba, v)) : null,
      texts: tx ? Array.from(a.built.get(tx.id)?.targets?.nodes ?? [], (v, i) => [v, a.built.get(tx.id).targets.labels[i]]) : null,
      legends: a.legends.filter((l) => !l.hidden).map((l) => l.title),
    };
  });
// Colours of the tips follow the categories of `values`: one colour per category, different categories differ.
const followsCategories = (colors, values, msg) => {
  const byCat = new Map();
  values.forEach((c, i) => (byCat.get(c) ?? byCat.set(c, new Set()).get(c)).add(colors[i]));
  for (const [c, set] of byCat) assert.equal(set.size, 1, `${msg}：类别 ${c} 只有一种颜色`);
  const distinct = new Set([...byCat.values()].map((s) => [...s][0]));
  assert.equal(distinct.size, byCat.size, `${msg}：不同类别颜色不同`);
};
const catA = tree.labels.map((_, i) => ["g1", "g2", "g3"][i % 3]);
const hostB = tree.labels.map((_, i) => ["h1", "h2"][i % 2]);
const groupB = tree.labels.map((_, i) => ["q1", "q2", "q3", "q4"][i % 4]);

// ---- 1. Three layers read three tables; 2. one layer's text and text colour read different tables; 3. one table drives several aesthetics ----
await openGroups(page, "branches");
await page.selectOption("#branchMode", "field");
await frames();
assert.equal(await page.inputValue("#branchData"), ids.A, "没有树自带数据时默认第一张表（界面中可见）");
assert.equal(await page.isVisible("#branchBy"), true);
assert.deepEqual(await page.$$eval("#branchBy option", (o) => o.map((x) => x.value)), ["", "group", "score"]);
await mapColor(page, "branch", ids.A, "group");
await page.evaluate(() => window.taijitree.selectLayer(window.tt.style("tipPoints", { on: true })));
await frames();
await mapColor(page, "tipPoints", ids.B, "host");
await page.evaluate(() => window.taijitree.selectLayer(window.tt.layer("tipLabels").id));
await frames();
await mapColor(page, "tipLabels", ids.A, "score");
await page.evaluate(() => window.taijitree.addLayer("annotation_text", { scope: "all", source: "text", text: "x" }));
await frames();
await page.selectOption("#annotationText-source", "field");
await frames();
assert.equal(await page.inputValue("#annotationText-data"), ids.A, "文字来源改为数据列时默认第一张表");
await page.selectOption("#annotationText-data", ids.C);
await page.selectOption("#annotationText-field", "note");
await mapColor(page, "annotationText", ids.A, "group");
await frames();
let s = await state();
assert.deepEqual([s.branch.data, s.branch.field], [ids.A, "group"]);
assert.deepEqual([s.points.data, s.points.field], [ids.B, "host"]);
assert.deepEqual([s.labels.data, s.labels.field], [ids.A, "score"]);
assert.deepEqual([s.text.data, s.text.field, s.text.colorBy.data, s.text.colorBy.field], [ids.C, "note", ids.A, "group"]);
followsCategories(s.branchTips, catA, "分支颜色（表 A.group）");
followsCategories(s.pointTips, hostB, "tip 点颜色（表 B.host）");
assert.ok(new Set(s.labelTips).size > 10, "tip 标签颜色（表 A.score 连续）");
// Text from C: every node whose number C lists (tips and internal nodes), nothing for the missing ones.
const textOf = new Map(s.texts);
for (let v = 0; v < tree.N; v++) {
  const id = v + 1;
  assert.equal(textOf.get(v) ?? null, id % 7 ? `n${id}` : null, `节点 ${id} 的文字`);
}
// The text colour comes from A, which has tips only: internal nodes get the missing colour, never a tip's colour.
followsCategories(s.textRgba.slice(0, tree.n), catA, "文字颜色（表 A.group）");
const na = new Set(s.textRgba.slice(tree.n));
assert.equal(na.size, 1, "内部节点不继承 tip 的数据");
assert.ok(!s.textRgba.slice(0, tree.n).includes([...na][0]), "内部节点为缺失值颜色");
assert.ok(s.legends.includes("group") && s.legends.includes("host") && s.legends.includes("score"), "各映射的图例");

// ---- 4. Another source: the column list follows; a column the new source lacks is cleared, one it has is kept ----
await page.evaluate(() => window.taijitree.selectLayer(window.tt.layer("tipPoints").id));
await frames();
await page.selectOption("#tipPointsData", ids.A);
await frames();
s = await state();
assert.equal(s.points, null, "A 没有 host：清空数据列，不改用其他列");
assert.equal(s.pointTips, null, "清空后恢复固定颜色");
assert.deepEqual(await page.$$eval("#tipPointsBy option", (o) => o.map((x) => x.value)), ["", "group", "score"]);
assert.equal(await page.inputValue("#tipPointsBy"), "");
assert.match(await page.textContent("#tipPointsMapHint"), /请选择数据列/);
await page.selectOption("#tipPointsBy", "group");
await page.selectOption("#tipPointsData", ids.B);
await frames();
s = await state();
assert.deepEqual([s.points.data, s.points.field], [ids.B, "group"], "B 也有 group：保留同名列并改读 B");
followsCategories(s.pointTips, groupB, "tip 点颜色（表 B.group）");
assert.deepEqual(await page.$$eval("#tipPointsBy option", (o) => o.map((x) => x.value)), ["", "host", "group"]);
// A table whose key is duplicated cannot be joined: a clear hint, no column.
await page.selectOption("#tipPointsData", ids.D);
await frames();
assert.match(await page.textContent("#tipPointsMapHint"), /未能连接到树/);
await page.selectOption("#tipPointsData", ids.B);
await page.selectOption("#tipPointsBy", "host");
await frames();

// ---- R code and configuration: one add_extra_data() per table read, columns renamed as R renames them ----
const cfg = await page.evaluate(() => window.taijitree.exportConfig());
assert.deepEqual(cfg.joins.map((j) => j.id), [ids.A, ids.B, ids.C], "只连接被引用的表");
assert.deepEqual(cfg.joins[1].fields, { group: "group.extra" });
const { generateR } = await import(pathToFileURL(join(root, "src/rcode.js")).href);
let r = generateR(cfg).code;
assert.match(r, /add_extra_data\("alpha.csv", by = "label"\) \|>\n {2}add_extra_data\("beta.csv", by = "label"\) \|>\n {2}add_extra_data\("gamma.csv", by = "node"\) \|>/);
assert.match(r, /add_tip_points\(color = host\)/);
assert.match(r, /add_annotation_text\(label = note, data = all_rows\(\)|add_annotation_text\(label = note/);
assert.doesNotMatch(r, /delta\.csv/);

// ---- 5. Editing a table refreshes what reads it and leaves the others alone ----
const before = await state();
const touched = await page.evaluate((id) => {
  const a = window.taijitree;
  const ds = a.extraData.get(id);
  const host = ds.table.columns.find((c) => c.name === "host");
  const table = { ...ds.table, columns: ds.table.columns.map((c) => (c === host ? { ...c, values: c.values.map((x, i) => (i < 10 ? "h3" : x)) } : c)), edited: true };
  const rebuilt = [];
  const orig = a.refreshLayers.bind(a);
  a.refreshLayers = (ids) => (rebuilt.push(ids ? [...ids] : "all"), orig(ids));
  const res = a.applyTableEdit(id, table, ["host"]);
  a.refreshLayers = orig;
  const kinds = rebuilt.flat().map((x) => (x === "all" ? x : a.layers.find((l) => l.id === x)?.type));
  return { ok: res.ok, kinds };
}, ids.B);
assert.equal(touched.ok, true);
assert.ok(!touched.kinds.includes("all"), "不重建全部图层");
assert.deepEqual([...new Set(touched.kinds)], ["tip_points"], "只重建读取该表的图层");
s = await state();
const hostEdited = hostB.map((h, i) => (i < 10 ? "h3" : h));
followsCategories(s.pointTips, hostEdited, "编辑后 tip 点颜色");
assert.deepEqual(s.branchTips, before.branchTips, "其他表的分支颜色不变");
assert.deepEqual(s.textRgba, before.textRgba, "其他表的文字颜色不变");

// ---- 8. Project: save and open again, every reference keeps its table ----
await page.click("#exportMenu");
const [download] = await Promise.all([page.waitForEvent("download"), page.click("#exportProject")]);
const projectFile = join(dir, "multi.taijitree.gz");
await download.saveAs(projectFile);
const doc = JSON.parse(gunzipSync(readFileSync(projectFile)).toString("utf8"));
assert.equal(doc.version, 2);
assert.equal(doc.metaSource, undefined);
const saved = await state();
await page.evaluate(() => window.taijitree.loadRandom(50, 3));
await page.click("#importMenu");
await page.click("#importProject");
await page.setInputFiles("#projectFile", projectFile);
await page.waitForSelector("#projectDlg:not([hidden])");
await page.click("#projectDlgDiscard");
await page.waitForFunction((N) => window.taijitree.tree.N === N, tree.N);
await frames();
const reopened = await state();
for (const k of ["branch", "points", "labels", "text", "branchTips", "pointTips", "labelTips", "textRgba"]) assert.deepEqual(reopened[k], saved[k], `项目往返一致：${k}`);
assert.deepEqual(new Map(reopened.texts), new Map(saved.texts));

// ---- 9. Undo / redo of a tree edit and the English interface ----
await page.evaluate(() => {
  const a = window.taijitree;
  let v = a.tree.n;
  while (v === a.tree.root || a.tree.tipCount[v] < 3) v++;
  a.rerootAt(v);
});
await frames();
const rerooted = await state();
followsCategories(rerooted.pointTips, await page.evaluate(() => {
  const a = window.taijitree;
  const host = new Map();
  const ds = a.extraData.get([...a.extraData.keys()][1]);
  const lab = ds.table.columns[0].values;
  ds.table.columns[1].values.forEach((h, i) => host.set(lab[i], h));
  return Array.from({ length: a.tree.n }, (_, v) => host.get(a.tree.labelText.slice(a.tree.labelOff[v], a.tree.labelOff[v + 1])));
}), "重新定根后按标签重新匹配");
await page.evaluate(() => window.taijitree.undo());
await frames();
assert.deepEqual((await state()).pointTips, reopened.pointTips, "撤销后恢复");
await page.evaluate(() => window.taijitree.redo());
await frames();
assert.deepEqual((await state()).pointTips, rerooted.pointTips, "重做后一致");
await page.evaluate(() => window.taijitree.undo());
await page.evaluate(() => window.taijitree.selectLayer(window.tt.layer("tipPoints").id));
await page.evaluate(() => window.taijitreeGui.applyUi({ lang: "en" }));
await frames();
assert.equal((await page.textContent("#tipPointsDataRow span")).trim(), "Data source");
assert.equal((await page.textContent("#tipPointsByRow span")).trim(), "Data column");
assert.equal(await page.$eval("#tipPointsMode", (e) => e.selectedOptions[0].textContent), "Data column");
await page.evaluate(() => window.taijitreeGui.applyUi({ lang: "zh-CN" }));
await frames();
assert.equal((await page.textContent("#tipPointsDataRow span")).trim(), "数据来源");

// ---- SVG export: the mapped colours of both tables are drawn ----
await page.evaluate(() => window.taijitree.fit());
await page.click("#exportMenu");
const [svgDownload] = await Promise.all([page.waitForEvent("download"), page.click("#exportSvg")]);
const svgFile = join(dir, "multi.svg");
await svgDownload.saveAs(svgFile);
const svg = readFileSync(svgFile, "utf8").toLowerCase();
const hex = (rgba) => "#" + rgba.split(",").slice(0, 3).map((x) => Number(x).toString(16).padStart(2, "0")).join("");
const final = await state();
for (const c of new Set([...final.pointTips, ...final.branchTips].map(hex))) assert.ok(svg.includes(c), `SVG 含映射颜色 ${c}`);

// ---- 6. Removing a table in use: no crash, the reference stays visibly broken, no other table takes over ----
await page.evaluate((id) => window.taijitree.removeTable(id), ids.B);
await frames();
s = await state();
assert.deepEqual([s.points.data, s.points.field], [ids.B, "host"], "引用保留原数据表");
assert.equal(s.pointTips, null, "已删除的表不再着色");
followsCategories(s.branchTips, catA, "其他表的映射不受影响");
assert.equal(await page.isVisible("#tipPointsMapHint"), true);
assert.match(await page.textContent("#tipPointsMapHint"), /已删除/);
assert.equal(await page.$eval("#tipPointsData", (e) => e.selectedOptions[0].textContent), "（已删除的数据表）");
const after = await page.evaluate(() => window.taijitree.exportConfig());
const gone = generateR(after);
assert.ok(gone.notes.includes("mapping"), "R 代码提示不可用的映射");
assert.doesNotMatch(gone.code, /beta\.csv/);
assert.match(gone.code, /add_tip_points\(\)/);
// The reference can be pointed at another table.
await page.selectOption("#tipPointsData", ids.A);
await page.selectOption("#tipPointsBy", "group");
await frames();
s = await state();
assert.deepEqual([s.points.data, s.points.field], [ids.A, "group"]);
followsCategories(s.pointTips, catA, "重新指定数据来源");

assert.deepEqual(errors, []);
await browser.close();
console.log("e2e-multitable ok");
