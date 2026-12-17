// Collapsed clades across trees: GUI collapse, export, import on a tree with partly other tips, conflicts, the statistics of the
// data centre, carrying clades into derived trees, project round trip, layouts, and the exchange with the R package.
import { chromium } from "playwright-core";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import assert from "node:assert/strict";
import { openGroups, openTreeFile } from "./gui.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const exe = ["chromium_headless_shell-1217", "chromium_headless_shell-1208"]
  .map((p) => join(homedir(), ".cache/ms-playwright", p, "chrome-headless-shell-linux64/chrome-headless-shell"))
  .find(existsSync);
const browser = await chromium.launch({ executablePath: process.env.CHROME || exe, args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
const ctx = await browser.newContext({ viewport: { width: 1400, height: 950 }, locale: "zh-CN", acceptDownloads: true });
const page = await ctx.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));
page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
await page.goto(`${pathToFileURL(join(root, "index.html")).href}?legacyFixture`);
await page.waitForFunction(() => window.taijitree?.tree);
const dir = mkdtempSync(join(tmpdir(), "clades-e2e-"));

const A = "((A1:1,A2:1,A3:1,A4:1,A5:1):1,((s1:1,s2:1):1,(s3:1,s4:1):1):1);";
const B = "(((A2:1,F1:1):1,(A3:1,F2:1):1,A4:1):1,(x1:1,x2:1):1,(s2:1,(s1:1,y1:1):1):1);";

async function openTree(name, text) {
  await openTreeFile(page, { name, mimeType: "text/plain", buffer: Buffer.from(text) });
  await page.waitForFunction((n) => window.taijitree.source.name === n, name);
}
const nodeOf = (...labels) => page.evaluate((labels) => {
  const t = window.taijitree.tree;
  const at = labels.map((l) => [...Array(t.n).keys()].find((v) => t.labelText.slice(t.labelOff[v], t.labelOff[v + 1]) === l));
  const lo = Math.min(...at);
  const hi = Math.max(...at);
  let u = t.parent[lo];
  while (!(t.tipLo[u] <= lo && hi < t.tipLo[u] + t.tipCount[u])) u = t.parent[u];
  return u;
}, labels);
const clades = () => page.evaluate(() => {
  const a = window.taijitree;
  const t = a.tree;
  const lab = (v) => t.labelText.slice(t.labelOff[v], t.labelOff[v + 1]);
  return a.clades().map((e) => ({ id: e.id, state: e.state, parent: e.parent, tips: Array.from({ length: t.tipCount[e.node] }, (_, i) => lab(t.tipLo[e.node] + i)).sort() }));
});
const collapsedCount = () => page.evaluate(() => window.taijitree.collapsed.reduce((s, c) => s + c, 0));
const topology = () => page.evaluate(() => {
  const t = window.taijitree.tree;
  return JSON.stringify([Array.from(t.parent), Array.from(t.branch)]);
});

async function exportAs(format) {
  if (await page.isHidden("#exportList")) await page.click("#exportMenu");
  if (await page.isHidden("#exportCladesFormat")) {
    assert.equal((await page.textContent("#exportClades")).includes("注释信息"), true);
    await page.click("#exportClades");
    assert.equal(await page.textContent("#exportCladesSub .submenu-title"), "折叠簇信息");
    assert.equal(await page.locator("#exportCladesSub input[type=checkbox]").count(), 0, "导出面板不列出可选列");
  }
  await page.selectOption("#exportCladesFormat", format);
  const [download] = await Promise.all([page.waitForEvent("download"), page.click("#exportCladesRun")]);
  const path = join(dir, download.suggestedFilename());
  await download.saveAs(path);
  if (!(await page.isHidden("#exportList"))) await page.click("#exportMenu");
  return path;
}
const importFile = async (name, content) => {
  await page.setInputFiles("#cladeImportFile", { name, mimeType: "text/plain", buffer: Buffer.from(content) });
  await page.waitForFunction(() => !document.getElementById("cladeDlg").hidden);
};
const report = () => page.$$eval("#cladeReport li", (l) => l.map((x) => x.textContent));
const R = (code) => execFileSync("timeout", ["300", "Rscript", "-e", `suppressMessages(devtools::load_all("${join(root, "..")}", quiet = TRUE)); ${code}`], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 1 << 26 });

// ---- Tree A: clades get IDs that survive expanding and renaming ----
await openTree("a.nwk", A);
const topoA = await topology();
const c1 = await nodeOf("A1", "A5");
const c2 = await nodeOf("s1", "s2");
await page.evaluate(([x, y]) => {
  window.taijitree.toggleCollapse(x);
  window.taijitree.toggleCollapse(y);
}, [c1, c2]);
assert.deepEqual((await clades()).map((c) => c.id), ["Clade_1", "Clade_2"]);
await page.evaluate((v) => window.taijitree.toggleCollapse(v), c1);
assert.deepEqual((await clades()).map((c) => c.id), ["Clade_2"], "展开后不再列出");
await page.evaluate((v) => window.taijitree.toggleCollapse(v), c1);
assert.deepEqual((await clades()).map((c) => c.id), ["Clade_1", "Clade_2"], "重新折叠保持原 ID");
assert.equal(await topology(), topoA, "折叠不改变拓扑与分支长度");

// Renaming in the clade list: a duplicate is refused, another name is taken.
await openGroups(page, "wedges");
await page.waitForSelector("#wedgeList .wedge-item");
await page.click("#wedgeList .wedge-item .layer-name");
await page.waitForSelector("#wedgeList input.clade-id");
await page.fill("#wedgeList input.clade-id", "Clade_2");
await page.press("#wedgeList input.clade-id", "Tab");
assert.deepEqual((await clades()).map((c) => c.id), ["Clade_1", "Clade_2"], "重复 ID 被拒绝");
assert.ok(await page.isVisible("#wedgeList .clade-rename .dv-hint"));
await page.fill("#wedgeList input.clade-id", "Lineage A");
await page.press("#wedgeList input.clade-id", "Tab");
await page.waitForFunction(() => window.taijitree.clades()[0].id === "Lineage A");
assert.equal(await page.evaluate((v) => window.taijitree.cladeIdOf(v), c1), "Lineage A");
assert.equal(await page.evaluate(() => { window.taijitree.undo(); return window.taijitree.clades()[0].id; }), "Clade_1", "重命名可撤销");
await page.evaluate(() => window.taijitree.redo());

// ---- Export: every format; each tip once, in tree order, text as it is ----
// The export always writes the branch colour of the tips; the two columns every version reads come first.
const twoColumns = (path, sep = "\t") => readFileSync(path, "utf8").split("\n").map((l) => l.split(sep).slice(0, 2).join(sep)).join("\n");
const tsv = await exportAs("tsv");
assert.ok(readFileSync(tsv, "utf8").startsWith("tip_label\tclade_id\tcolor_hex\n"), "默认导出样本分支颜色");
assert.equal(twoColumns(tsv), ["tip_label\tclade_id", "A1\tLineage A", "A2\tLineage A", "A3\tLineage A", "A4\tLineage A", "A5\tLineage A", "s1\tClade_2", "s2\tClade_2", "s3\t", "s4\t", ""].join("\n"));
const csv = await exportAs("csv");
assert.ok(twoColumns(csv, ",").startsWith("tip_label,clade_id\nA1,Lineage A\n"));
const txt = await exportAs("txt");
const xlsx = await exportAs("xlsx");
assert.ok(readFileSync(xlsx).subarray(0, 2).toString() === "PK");
const fromR = JSON.parse(R(`cat(jsonlite::toJSON(lapply(c("${tsv}", "${csv}", "${txt}", "${xlsx}"), function(f) read_clade_map(f)$clade_id)), "\\n"); `).trim());
for (const ids of fromR) assert.deepEqual(ids, ["Lineage A", "Lineage A", "Lineage A", "Lineage A", "Lineage A", "Clade_2", "Clade_2", "", ""], "R 读取 Studio 的每种格式");
const sheets = JSON.parse(R(`cat(jsonlite::toJSON(readxl::excel_sheets("${xlsx}")), "\\n"); `).trim());
assert.deepEqual(sheets, ["Tip Mapping", "Clade Summary", "Pivot Table"]);
assert.deepEqual(JSON.parse(R(`d <- as.data.frame(readxl::read_excel("${xlsx}", sheet = "Clade Summary")); cat(jsonlite::toJSON(list(d$clade_id, d$n_tips, d$state)), "\\n"); `).trim()), [["Lineage A", "Clade_2"], [5, 2], ["collapsed", "collapsed"]]);

// ---- Tree B with partly other tips: the final acceptance flow ----
await openTree("b.nwk", B);
assert.equal((await clades()).length, 0);
const topoB = await topology();
await openGroups(page, "collapse");
await importFile("a.clades.tsv", readFileSync(tsv, "utf8"));
assert.deepEqual(await page.$eval("#cladeTipCol", (s) => s.value), "0");
assert.deepEqual(await page.$eval("#cladeIdCol", (s) => s.value), "1");
assert.equal(await page.$$eval("#cladePreview tbody tr", (r) => r.length), 6);
let lines = await report();
assert.ok(lines[0].includes("9") && lines[0].includes("7"), lines[0]);
assert.ok(lines[1].includes("匹配 5") && lines[1].includes("未匹配 2"), lines[1]);
assert.ok(lines[2].includes("2 个簇") , lines[2]);
assert.equal(await page.isVisible("#cladeUnmatched"), true);
assert.deepEqual((await page.textContent("#cladeUnmatchedList")).split("\n").sort(), ["A1", "A5"]);
await page.click("#cladeConfirm");
await page.waitForFunction(() => document.getElementById("cladeDlg").hidden);
let got = await clades();
assert.deepEqual(got.map((c) => c.id), ["Lineage A", "Clade_2"], "保留原 Clade ID");
assert.deepEqual(got[0].tips, ["A2", "A3", "A4", "F1", "F2"], "折叠 B 树中 MRCA 的全部后代");
assert.deepEqual(got[1].tips, ["s1", "s2", "y1"]);
assert.equal(await topology(), topoB, "导入不改变拓扑与分支长度");
// Statistics and export from the new tree.
const tsvB = await exportAs("tsv");
assert.equal(twoColumns(tsvB), ["tip_label\tclade_id", "A2\tLineage A", "F1\tLineage A", "A3\tLineage A", "F2\tLineage A", "A4\tLineage A", "x1\t", "x2\t", "s2\tClade_2", "s1\tClade_2", "y1\tClade_2", ""].join("\n"));

// Same file once more: nothing new.
await importFile("a.clades.tsv", readFileSync(tsv, "utf8"));
await page.click("#cladeConfirm");
await page.waitForFunction(() => document.getElementById("cladeDlg").hidden);
assert.deepEqual((await clades()).map((c) => c.id), ["Lineage A", "Clade_2"], "重复导入不产生新对象");
assert.equal(await collapsedCount(), 2);

// A conflict: nothing is applied and the button stays off.
const before = await clades();
await importFile("bad.tsv", "sample\tname\tgroup\nx1\tq\tP\nA2\tq\tP\nF1\tq\tQ\nx2\tq\tQ\n");
await page.selectOption("#cladeTipCol", "0");
await page.selectOption("#cladeIdCol", "2");
lines = await report();
assert.ok(lines.some((l) => l.includes("同一 MRCA") && l.includes("P") && l.includes("Q")), lines.join("|"));
assert.equal(await page.$eval("#cladeConfirm", (b) => b.disabled), true);
assert.equal(await page.isVisible("#cladeForce"), true, "可强制的冲突显示强制导入");
await page.check("#cladeForce");
lines = await report();
assert.ok(lines.some((l) => l.includes("P_merged") && l.includes("P") && l.includes("Q")), lines.join("|"));
assert.equal(await page.$eval("#cladeConfirm", (b) => b.disabled), false);
await page.click("#cladeConfirm");
await page.waitForFunction(() => document.getElementById("cladeDlg").hidden);
assert.ok((await clades()).some((c) => c.id === "P_merged"), "强制导入合并为 P_merged");
await page.evaluate(() => window.taijitree.undo());
assert.deepEqual(await clades(), before, "强制导入可撤销");
await importFile("bad.tsv", "sample\tname\tgroup\nx1\tq\tP\nA2\tq\tP\nF1\tq\tQ\nx2\tq\tQ\n");
await page.selectOption("#cladeTipCol", "0");
await page.selectOption("#cladeIdCol", "2");
assert.equal(await page.isChecked("#cladeForce"), false, "重新导入时强制导入默认关闭");
await page.click("#cladeCancel");
assert.deepEqual(await clades(), before, "冲突不部分应用");
// Skipped groups and any column names.
await importFile("groups.csv", "group,other,tip\nOne,z,F1\nOne,z,nope\nNone,z,zz\nNew,z,x1\nNew,z,x2\n");
await page.selectOption("#cladeTipCol", "2");
await page.selectOption("#cladeIdCol", "0");
lines = await report();
assert.ok(lines.some((l) => l.includes("One") && l.includes("F1")), lines.join("|"));
assert.ok(lines.some((l) => l.includes("None")), lines.join("|"));
await page.click("#cladeConfirm");
await page.waitForFunction(() => document.getElementById("cladeDlg").hidden);
assert.deepEqual((await clades()).map((c) => c.id).sort(), ["Clade_2", "Lineage A", "New"]);
assert.equal(await page.evaluate(() => { window.taijitree.undo(); return window.taijitree.clades().length; }), 2, "导入可撤销");
await page.evaluate(() => window.taijitree.redo());
assert.equal((await clades()).length, 3);

// ---- Data centre: full sets, hidden tips included ----
const seg = () => page.locator('#dvTreeSeg button[data-tree="clades"]');
await openTree("c.nwk", "(((a:1,b:1):1,(c:1,(d:1,e:1):1):1):1,((f:1,g:1):1,h:2):1);");
await page.evaluate(() => window.taijitreeViewer.open("tree:info"));
assert.equal(await seg().isHidden(), true, "没有折叠时不显示栏目");
const dataFile = join(dir, "traits.tsv");
writeFileSync(dataFile, "tip_label\tSex\tAge\na\tF\t30\nb\tM\t40\nc\tF\tNA\nd\tNA\t50\ne\tF\t60\nf\tM\tNA\ng\tNA\tNA\nh\tF\t99\n");
await page.setInputFiles("#dvImportFile", dataFile);
await page.waitForFunction(() => window.taijitree.extraData.size > 0);
await page.evaluate(() => window.taijitree.applyCladeMap({ tips: ["a", "c", "d", "e", "f", "g"], ids: ["outer", "outer", "inner", "inner", "other", "other"] }));
await page.evaluate(() => window.taijitreeViewer.open("tree:info"));
assert.equal(await seg().isVisible(), true);
await seg().click();
await page.waitForFunction(() => window.taijitreeViewer.state()?.id === "tree:clades");
let table = await page.evaluate(() => window.taijitreeViewer.cladeTable());
const col = (t, name, row) => t.rows[row][t.columns.indexOf(name)];
assert.deepEqual(table.rows.map((r) => r[0]), ["outer", "inner", "other", "(all)"]);
assert.equal(col(table, "n_tips", 0), 5, "隐藏的 tip 参与统计");
assert.equal(col(table, "state", 1), "nested");
assert.equal(col(table, "Sex[F].n", 0), 3);
assert.ok(Math.abs(col(table, "Sex[F].prop", 0) - 0.75) < 1e-12, "比例以非缺失为分母");
assert.equal(col(table, "Sex.missing", 0), 1);
assert.equal(col(table, "Age.mean", 0), 45);
assert.equal(col(table, "Age.n", 2), 0);
assert.equal(col(table, "Age.mean", 2), null, "全缺失不当作 0");
assert.equal(col(table, "n_tips", 3), 7, "跨 Clade 汇总每个 tip 只算一次");
assert.ok((await page.textContent("#dvCladeTable")).includes("嵌套折叠"));
// The pivot through its controls.
await page.click('#dvCladeMode button[data-mode="pivot"]');
await page.selectOption("#dvCladeCols", "Sex");
table = await page.evaluate(() => window.taijitreeViewer.cladeTable());
assert.deepEqual(table.columns, ["clade_id", "F", "M", "(missing)"]);
assert.deepEqual(table.rows[0], ["outer", 3, 1, 1]);
assert.deepEqual(table.rows.at(-1), ["(all)", 3, 2, 2]);
await page.selectOption("#dvCladeFun", "prop");
table = await page.evaluate(() => window.taijitreeViewer.cladeTable());
assert.ok(Math.abs(table.rows[0][1] - 0.75) < 1e-12);
await page.selectOption("#dvCladeFun", "mean");
assert.ok((await page.textContent("#dvCladeTable")).length > 0);
await page.selectOption("#dvCladeValues", "Age");
await page.selectOption("#dvCladeCols", "");
await page.selectOption("#dvCladeSort", "mean");
await page.check("#dvCladeDesc", { force: true });
table = await page.evaluate(() => window.taijitreeViewer.cladeTable());
assert.deepEqual(table.rows.map((r) => r[0]), ["inner", "outer", "other", "(all)"], "按统计值排序");
await page.click("#dvCladeAddFilter");
await page.selectOption("#dvCladeFilters .clade-filter select >> nth=0", "Sex");
await page.fill("#dvCladeFilters .clade-filter input", "F");
await page.press("#dvCladeFilters .clade-filter input", "Tab");
await page.waitForFunction(() => window.taijitreeViewer.cladeTable().rows.at(-1)[1] !== null);
table = await page.evaluate(() => window.taijitreeViewer.cladeTable());
assert.equal(table.rows.find((r) => r[0] === "outer")[1], 45, "筛选后 a, e 的均值");
// The workbook holds this table.
const book = await exportAs("xlsx");
assert.deepEqual(JSON.parse(R(`d <- as.data.frame(readxl::read_excel("${book}", sheet = "Pivot Table")); cat(jsonlite::toJSON(names(d)), "\\n"); `).trim()), ["clade_id", "mean"]);
// Number format and the export of the table itself.
await page.selectOption("#dvCladeFun", "prop");
await page.selectOption("#dvCladeValues", "");
await page.selectOption("#dvCladeCols", "Sex");
await page.selectOption("#dvCladeSort", "");
await page.click("#dvCladeFilters .clade-filter .icon-btn");
await page.selectOption("#dvCladeFormat", "percent");
await page.fill("#dvCladeDigits", "1");
await page.press("#dvCladeDigits", "Tab");
await page.waitForFunction(() => document.getElementById("dvCladeTable").textContent.includes("75.0%"));
const exportTable = async (kind) => {
  await page.selectOption("#dvCladeExportFormat", kind);
  const [d] = await Promise.all([page.waitForEvent("download"), page.click("#dvCladeExportRun")]);
  const path = join(dir, d.suggestedFilename());
  await d.saveAs(path);
  return path;
};
const shownTsv = readFileSync(await exportTable("tsv"), "utf8");
assert.ok(shownTsv.startsWith("clade_id\tF\tM\t(missing)\nouter\t75.0%\t25.0%\t\n"), shownTsv);
assert.ok(readFileSync(await exportTable("csv"), "utf8").includes("outer,75.0%,25.0%,"));
const shownBook = await exportTable("xlsx");
assert.deepEqual(JSON.parse(R(`d <- as.data.frame(readxl::read_excel("${shownBook}")); cat(jsonlite::toJSON(list(names(d), d$F[1])), "\\n"); `).trim()), [["clade_id", "F", "M", "(missing)"], [0.75]], "Excel 保留完整数值");
await page.selectOption("#dvCladeFormat", "auto");
await page.click('#dvCladeMode button[data-mode="summary"]');
assert.equal(await page.locator("#dvCladeVars .multi-select").count(), 1, "统计字段使用多选控件");
await page.click("#dvCladeVarPicker");
await page.click('[role=option][data-value="Age"]');
await page.keyboard.press("Escape");
await page.waitForFunction(() => !window.taijitreeViewer.cladeTable().columns.includes("Age.mean"));
assert.ok((await page.evaluate(() => window.taijitreeViewer.cladeTable().columns)).includes("Sex.missing"));
await page.click('#dvCladeMode button[data-mode="pivot"]');
await page.selectOption("#dvCladeCols", "");
await page.selectOption("#dvCladeFun", "mean");
await page.selectOption("#dvCladeValues", "Age");
// Live updates.
await page.evaluate(() => window.taijitree.renameClade(window.taijitree.clades()[0].node, "renamed"));
table = await page.evaluate(() => window.taijitreeViewer.cladeTable());
assert.ok(table.rows.some((r) => r[0] === "renamed"), "重命名后更新");
await page.evaluate(() => window.taijitree.expandAll());
assert.equal(await page.evaluate(() => window.taijitree.clades().length), 0);
await page.evaluate(() => { window.taijitreeViewer.refresh(); });
assert.equal(await seg().isHidden(), true, "全部展开后栏目隐藏");
assert.deepEqual(await page.evaluate(() => window.taijitreeViewer.state()?.dashboard), true);

// ---- Nesting: the outer clade hides the inner one, expanding it restores the inner one ----
await page.evaluate(() => {
  const a = window.taijitree;
  a.applyCladeMap({ tips: ["a", "c", "d", "e"], ids: ["outer", "outer", "inner", "inner"] });
});
let nested = await clades();
assert.deepEqual(nested.map((c) => [c.id, c.state, c.parent]), [["outer", "collapsed", null], ["inner", "nested", "outer"]]);
assert.equal(await page.evaluate(() => window.taijitree.wedgeNodes.length), 1, "只绘制外层");
await page.evaluate((v) => window.taijitree.toggleCollapse(v), await nodeOf("a", "c"));
nested = await clades();
assert.deepEqual(nested.map((c) => [c.id, c.state]), [["inner", "collapsed"]], "展开外层不展开内层");
await page.evaluate((v) => window.taijitree.toggleCollapse(v), await nodeOf("a", "c"));
nested = await clades();
assert.deepEqual(nested.map((c) => c.id), ["outer", "inner"]);

// Every tip inside a collapsed clade, with outer layers whose data then has nothing to draw: the view stays usable.
await openTree("demo-all.nwk", "(((a:1,b:1):1,(c:1,d:1):1):1,((e:1,f:1):1,(g:1,h:1):1):1);");
const boxFile = join(dir, "values.tsv");
writeFileSync(boxFile, "tip_label\tgroup\tv\n" + "abcdefgh".split("").map((l, i) => `${l}\tg${i % 2}\t${i}`).join("\n") + "\n");
await page.setInputFiles("#dvImportFile", boxFile);
await page.waitForFunction(() => [...window.taijitree.extraData.values()].some((d) => d.name?.startsWith("values")));
await page.evaluate(() => {
  const a = window.taijitree;
  const id = [...a.extraData.values()].find((d) => d.name?.startsWith("values")).id;
  for (const type of ["extra_boxplot", "extra_violin"]) a.addLayer(type, { data: id, by: "tip_label", value: "v", fillField: "group" });
});
for (const pair of [["a", "d"], ["e", "h"]]) await page.evaluate((v) => window.taijitree.toggleCollapse(v), await nodeOf(...pair));
assert.equal(await page.evaluate(() => window.taijitree.wedgeNodes.length), 2);
await page.waitForTimeout(200);
assert.ok(await page.evaluate(() => {
  const a = window.taijitree;
  const t0 = a.frames;
  a.requestRender();
  return new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(Number.isFinite(a.view.sx) && a.frames > t0))));
}), "全部折叠后继续绘制");
await page.evaluate((v) => window.taijitree.toggleCollapse(v), await nodeOf("a", "d"));
await openTree("c.nwk", "(((a:1,b:1):1,(c:1,(d:1,e:1):1):1):1,((f:1,g:1):1,h:2):1);");
await page.evaluate(() => window.taijitree.applyCladeMap({ tips: ["a", "c", "d", "e"], ids: ["outer", "outer", "inner", "inner"] }));

// Every layout draws the clades from the same state.
for (const layout of ["rectangular", "slanted", "dendrogram", "ellipse", "roundrect", "circular", "fan", "radial", "inward_circular", "ape"]) {
  await page.evaluate((l) => window.taijitree.setLayout(l), layout);
  assert.equal(await page.evaluate(() => window.taijitree.wedgeNodes.length), 1, layout);
  assert.deepEqual((await clades()).map((c) => [c.id, c.state]), [["outer", "collapsed"], ["inner", "nested"]], layout);
}
await page.evaluate(() => window.taijitree.setLayout("rectangular"));

// ---- Project: all clades, nesting and IDs come back ----
if (await page.isHidden("#exportList")) await page.click("#exportMenu");
const [projectDl] = await Promise.all([page.waitForEvent("download"), page.click("#exportProject")]);
const projectPath = join(dir, "p.taijitree.gz");
await projectDl.saveAs(projectPath);
await openTree("other.nwk", "(a:1,(b:1,c:1):1);");
await page.setInputFiles("#projectFile", projectPath);
await page.waitForSelector("#projectDlg:not([hidden])");
await page.click("#projectDlgDiscard");
await page.waitForFunction(() => window.taijitree.tree?.n === 8);
assert.deepEqual((await clades()).map((c) => [c.id, c.state, c.parent]), [["outer", "collapsed", null], ["inner", "nested", "outer"]], "项目恢复全部嵌套状态");

// ---- Derived trees ----
await openGroups(page, "keep");
await page.fill("#keepIds", "a\nb\nc\nf\ng\nh");
await page.waitForFunction(() => !document.getElementById("keepConfirm").disabled);
assert.equal(await page.isChecked("#keepKeepCollapse"), true, "默认保留");
await page.click("#keepConfirm");
await page.waitForFunction(() => window.taijitree.tree.n === 6);
got = await clades();
assert.deepEqual(got.map((c) => [c.id, c.tips]), [["outer", ["a", "b", "c"]]], "按保留的 tip 重新定位，同时不留下无效对象");
assert.ok((await page.textContent("#keepInherit")).includes("inner"), "报告未继承的 Clade");
const code = async () => {
  await page.evaluate(() => window.taijitreeGui.renderCode?.());
  return page.evaluate(() => window.taijitree.exportConfig());
};
assert.equal((await code()).source.removal.keepCollapse, undefined);
await page.click('#viewTabs .view-tab button:has-text("原始")').catch(() => {});
// Off: nothing is carried.
await openTree("c2.nwk", "(((a:1,b:1):1,(c:1,(d:1,e:1):1):1):1,((f:1,g:1):1,h:2):1);");
await page.evaluate(() => window.taijitree.applyCladeMap({ tips: ["a", "b"], ids: ["kept", "kept"] }));
await page.fill("#keepIds", "a\nb\nc\nf\ng");
await page.waitForFunction(() => !document.getElementById("keepConfirm").disabled);
await page.uncheck("#keepKeepCollapse", { force: true });
await page.click("#keepConfirm");
await page.waitForFunction(() => window.taijitree.tree.n === 5);
assert.equal((await clades()).length, 0, "关闭后不继承");
assert.equal((await code()).source.removal.keepCollapse, false);
await page.check("#keepKeepCollapse", { force: true });
// Removing every tip of a clade, and all but one.
await openTree("c3.nwk", "(((a:1,b:1):1,(c:1,(d:1,e:1):1):1):1,((f:1,g:1):1,h:2):1);");
await page.evaluate(() => window.taijitree.applyCladeMap({ tips: ["a", "b", "f", "g", "d", "e"], ids: ["one", "one", "none", "none", "kept", "kept"] }));
await openGroups(page, "remove");
await page.fill("#removeIds", "a\nf\ng");
await page.waitForFunction(() => !document.getElementById("removeConfirm").disabled);
await page.click("#removeConfirm");
await page.waitForFunction(() => window.taijitree.tree.n === 5);
assert.deepEqual((await clades()).map((c) => c.id), ["kept"]);
assert.equal(await page.evaluate(() => window.taijitree.wedgeNodes.length), 1);

// ---- R writes, Studio reads; the two agree on the same inputs ----
const rFile = join(dir, "from-r.tsv");
R(`p <- taijitree(ape::read.tree(text = "${A}"), verbose = FALSE) |> adjust_collapse(tips = list(\`R clade\` = c("A1", "A5"))); write_clade_map(p, "${rFile}"); `);
await openTree("b2.nwk", B);
await importFile("from-r.tsv", readFileSync(rFile, "utf8"));
await page.click("#cladeConfirm");
await page.waitForFunction(() => document.getElementById("cladeDlg").hidden);
got = await clades();
assert.deepEqual(got.map((c) => [c.id, c.tips]), [["R clade", ["A2", "A3", "A4", "F1", "F2"]]], "R 导出，Studio 导入");
const inR = JSON.parse(R(`p <- taijitree(ape::read.tree(text = "${B}"), verbose = FALSE) |> adjust_collapse("${tsv}"); i <- clade_info(p); cat(jsonlite::toJSON(list(id = i$clade_id, tips = lapply(i$node, function(n) sort(ape::extract.clade(p$tree, n)$tip.label)))), "\\n"); `).trim());
assert.deepEqual(inR.id, ["Lineage A", "Clade_2"], "Studio 导出，R 导入");
assert.deepEqual(inR.tips[0], ["A2", "A3", "A4", "F1", "F2"]);
assert.deepEqual(inR.tips[1], ["s1", "s2", "y1"]);

// A project written by R brings its clades, nesting and IDs into Studio.
const rProject = join(dir, "from-r.taijitree.gz");
R(`p <- taijitree(ape::read.tree(text = "(((a:1,b:1):1,(c:1,(d:1,e:1):1):1):1,((f:1,g:1):1,h:2):1);"), verbose = FALSE) |>
  adjust_collapse(tips = list(outer = c("a", "c"), inner = c("d", "e"))) |> add_rectangular_tree();
  export_studio_project(p, "${rProject}"); `);
await page.setInputFiles("#projectFile", rProject);
await page.waitForSelector("#projectDlg:not([hidden])");
await page.click("#projectDlgDiscard");
await page.waitForFunction(() => window.taijitree.tree?.n === 8);
await page.waitForFunction(() => window.taijitree.clades().length === 2);
assert.deepEqual((await clades()).map((c) => [c.id, c.state, c.tips.length]), [["outer", "collapsed", 5], ["inner", "nested", 2]], "R 项目的嵌套与 ID");

// The R code of a tree with custom IDs and nesting gives the same clades in R.
await openTree("code.nwk", "(((a:1,b:1):1,(c:1,(d:1,e:1):1):1):1,((f:1,g:1):1,h:2):1);");
await page.evaluate(() => window.taijitree.applyCladeMap({ tips: ["a", "c", "d", "e", "f", "g"], ids: ["outer", "outer", "inner", "inner", "Lineage 2", "Lineage 2"] }));
const { generateR } = await import("../src/rcode.js");
const config = await page.evaluate(() => window.taijitree.exportConfig());
const script = generateR(config).code ?? generateR(config);
assert.ok(String(script).includes("adjust_collapse(tips = list("), String(script));
const scriptFile = join(dir, "code.R");
writeFileSync(scriptFile, String(script).replace(/library\(taijitree\)\n/, ""));
const fromCode = JSON.parse(R(`e <- new.env(); sys.source("${scriptFile}", envir = e); obj <- Filter(function(v) inherits(v, "taijitree"), as.list(e))[[1]]; i <- clade_info(obj); cat(jsonlite::toJSON(list(id = i$clade_id, state = i$state)), "\\n"); `).trim().split("\n").at(-1));
assert.deepEqual(fromCode.id, ["outer", "inner", "Lineage 2"]);
assert.deepEqual(fromCode.state, ["collapsed", "nested", "collapsed"]);

// The example figure with its outer layers: collapsing clades until no tip is left draws on in every linear and polar layout.
const demo = await ctx.newPage();
demo.on("pageerror", (e) => errors.push(String(e)));
await demo.goto(pathToFileURL(join(root, "index.html")).href);
await demo.waitForFunction(() => window.taijitree?.tree);
for (const layout of ["fan", "rectangular", "dendrogram", "circular"]) {
  const fits = await demo.evaluate(async (layout) => {
    const a = window.taijitree;
    const t = a.tree;
    a.expandAll();
    a.setLayout(layout);
    const cover = [];
    const walk = (v) => {
      if (v !== t.root && t.tipCount[v] <= 270) cover.push(v);
      else for (let c = t.firstChild[v]; c >= 0; c = t.nextSibling[c]) walk(c);
    };
    walk(t.root);
    for (const v of cover) a.toggleCollapse(v);
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    const b = a.scene.bounds?.() ?? null;
    return { wedges: a.wedgeNodes.length, cover: cover.length, sx: a.view.sx, sy: a.view.sy, b };
  }, layout);
  await demo.waitForTimeout(600);
  assert.equal(fits.wedges, fits.cover, layout);
  assert.ok(Number.isFinite(fits.sx) && fits.sx > 0 && Number.isFinite(fits.sy) && fits.sy > 0, layout);
  assert.equal(await demo.evaluate(() => window.taijitree.extraOuter), 0, `${layout}: 没有 tip 时外围不占空间`);
  await demo.screenshot({ path: join(process.env.CLADE_SHOTS ?? dir, `all-${layout}.png`) });
}
await demo.close();

assert.deepEqual(errors, []);
await browser.close();
console.log("e2e-clades ok");
