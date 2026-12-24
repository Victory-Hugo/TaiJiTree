// Sample colours with the collapsed clades: export with the branch colour and tip data, import on a fresh tree restoring the
// colours of every tip, the composition of multi-colour fills and fixed fills; expanding, undo and redo, the project, the
// two-column format, the checks of the file and both languages.
import { chromium } from "playwright-core";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import assert from "node:assert/strict";

import { openTreeFile } from "./gui.mjs";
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
const dir = mkdtempSync(join(tmpdir(), "clade-colors-e2e-"));
const R = (code) => execFileSync("timeout", ["300", "Rscript", "-e", `suppressMessages(devtools::load_all("${join(root, "..")}", quiet = TRUE)); ${code}`], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 1 << 26 });

const TREE = "(((t1:1,t2:1):1,(t3:1,t4:1):1):1,((t5:1,t6:1):1,(t7:1,t8:1):1):1,((t9:1,t10:1):1,(t11:1,t12:1):1):1);";
const PALETTE = { 藏族: "#E64B35", 彝族: "#4DBBD5", 汉族: "#00A087" };
const ETH = { t1: "藏族", t2: "藏族", t3: "彝族", t4: "汉族", t5: "汉族", t6: "汉族", t7: "汉族", t8: "彝族", t9: "藏族", t10: "彝族", t11: "汉族", t12: "藏族" };
const CODE = Object.fromEntries(Object.keys(ETH).map((t, i) => [t, String(i + 1).padStart(3, "0")]));

// A new tree file; the tables of the figure stay, the branch colour mapping is cleared.
async function openTree(name) {
  await page.evaluate(() => (window.previousTree = window.taijitree.tree));
  await openTreeFile(page, { name, mimeType: "text/plain", buffer: Buffer.from(TREE) });
  await page.waitForFunction((n) => window.taijitree.source.name === n && window.taijitree.tree !== window.previousTree && window.taijitree.originalTree === window.taijitree.tree, name);
  await page.evaluate(() => window.taijitree.branchSpec && window.taijitree.setColorBy("branch", null));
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
// The branch colour drawn for each tip, by label.
const tipColors = () => page.evaluate(() => {
  const a = window.taijitree;
  const t = a.tree;
  const hex = a.tipBranchHex();
  return Object.fromEntries(Array.from({ length: t.n }, (_, v) => [t.labelText.slice(t.labelOff[v], t.labelOff[v + 1]), hex[v]]));
});
const clades = () => page.evaluate(() => window.taijitree.clades().map((e) => [e.id, e.state, e.tips]));
// The pieces of the fill of a clade as colour -> tip count, and its fill mode.
const fillOf = (v) => page.evaluate((v) => {
  const a = window.taijitree;
  const p = a.wedgePiecesOf(v);
  const hex = (c) => "#" + c.slice(0, 3).map((b) => b.toString(16).padStart(2, "0")).join("").toUpperCase();
  return { mode: a.wedgeFillMode(v), fixed: a.wedgeFixedFill(v), pieces: p ? Object.fromEntries(p.colors.map((c, i) => [hex(c), p.counts[i]])) : null };
}, v);
const report = () => page.$$eval("#cladeReport li", (l) => l.map((x) => x.textContent));
const importFile = async (name, content) => {
  await page.setInputFiles("#cladeImportFile", typeof content === "string" ? { name, mimeType: "text/plain", buffer: Buffer.from(content) } : name);
  await page.waitForFunction(() => !document.getElementById("cladeDlg").hidden);
};
const confirm = async () => {
  await page.click("#cladeConfirm");
  await page.waitForFunction(() => document.getElementById("cladeDlg").hidden);
};
async function openExport() {
  if (await page.isHidden("#exportList")) await page.click("#exportMenu");
  if (await page.isHidden("#exportCladesFormat")) await page.click("#exportClades");
}
async function exportAs(format) {
  await openExport();
  await page.selectOption("#exportCladesFormat", format);
  const [download] = await Promise.all([page.waitForEvent("download"), page.click("#exportCladesRun")]);
  const path = join(dir, `${format}-${download.suggestedFilename()}`);
  await download.saveAs(path);
  if (!(await page.isHidden("#exportList"))) await page.click("#exportMenu");
  return path;
}

// ---- A tree coloured by ethnicity, with a three-colour clade and a clade with a fixed fill ----
await openTree("eth.nwk");
const dataFile = join(dir, "samples.tsv");
writeFileSync(dataFile, ["tip_label\tethnicity\tcode", ...Object.keys(ETH).map((t) => `${t}\t${ETH[t]}\t${CODE[t]}`), ""].join("\n"));
await page.setInputFiles("#dvImportFile", dataFile);
await page.waitForFunction(() => window.taijitree.extraData.size > 0);
await page.evaluate((palette) => {
  const a = window.taijitree;
  a.setColorBy("branch", { data: [...a.extraData.keys()][0], field: "ethnicity", palette });
}, PALETTE);
const colored = await tipColors();
for (const [tip, eth] of Object.entries(ETH)) assert.equal(colored[tip], PALETTE[eth], `${tip} 按民族着色`);
const topo = await page.evaluate(() => JSON.stringify([Array.from(window.taijitree.tree.parent), Array.from(window.taijitree.tree.branch)]));
await page.evaluate(() => window.taijitree.applyCladeMap({ tips: ["t1", "t4", "t5", "t8"], ids: ["Mixed", "Mixed", "Solid", "Solid"] }));
const mixed = await nodeOf("t1", "t4");
const solid = await nodeOf("t5", "t8");
await page.evaluate((v) => window.taijitree.setWedgeColors(v, { fill: "#123456" }), solid);
const mixedFill = await fillOf(mixed);
assert.equal(mixedFill.mode, "auto");
assert.deepEqual(mixedFill.pieces, { "#E64B35": 2, "#4DBBD5": 1, "#00A087": 1 }, "一个折叠簇内三种颜色");
assert.deepEqual(await tipColors(), colored, "折叠不改变样本颜色");

// ---- Export: the branch colour of every tip is always written; metadata columns are not part of the clade export ----
await openExport();
assert.equal(await page.locator("#exportCladesSub input[type=checkbox]").count(), 0, "导出面板不列出可选列");
const files = {};
for (const f of ["tsv", "csv", "txt", "xlsx"]) files[f] = await exportAs(f);
const tsvLines = readFileSync(files.tsv, "utf8").replace(/\n$/, "").split("\n").map((l) => l.split("\t"));
assert.deepEqual(tsvLines[0], ["tip_label", "clade_id", "color_hex", "clade_fill"]);
assert.equal(tsvLines.length, 13, "每个末端节点一行");
for (const [tip, id, color, fill] of tsvLines.slice(1)) {
  assert.equal(color, PALETTE[ETH[tip]], `${tip} 颜色`);
  assert.equal(id, ["t1", "t2", "t3", "t4"].includes(tip) ? "Mixed" : ["t5", "t6", "t7", "t8"].includes(tip) ? "Solid" : "");
  assert.equal(fill, id === "Solid" ? "#123456" : "");
}
// The files read the same in R (all four formats), and the R package rebuilds the clades from the extended columns.
const fromR = JSON.parse(R(`out <- lapply(c("${files.tsv}", "${files.csv}", "${files.txt}", "${files.xlsx}"), function(f) {
  m <- read_clade_map(f); d <- if (grepl("xlsx$", f)) as.data.frame(readxl::read_excel(f, col_types = "text")) else utils::read.delim(f, sep = if (grepl("csv$", f)) "," else "\\t", colClasses = "character", check.names = FALSE, na.strings = character(0))
  list(ids = m$clade_id, color = d$color_hex) }); cat(jsonlite::toJSON(out), "\\n")`).trim().split("\n").at(-1));
for (const r of fromR) {
  assert.deepEqual(r.color, tsvLines.slice(1).map((l) => l[2]));
  assert.deepEqual(r.ids, tsvLines.slice(1).map((l) => l[1]));
}
const rClades = JSON.parse(R(`p <- taijitree(ape::read.tree(text = "${TREE}"), verbose = FALSE) |> adjust_collapse(map = "${files.tsv}"); i <- clade_info(p); cat(jsonlite::toJSON(list(i$clade_id, i$n_tips)), "\\n")`).trim().split("\n").at(-1));
assert.deepEqual(rClades, [["Mixed", "Solid"], [4, 4]], "R 读取扩展列不受影响");
const summary = JSON.parse(R(`d <- as.data.frame(readxl::read_excel("${files.xlsx}", sheet = "Clade Summary")); cat(jsonlite::toJSON(list(d$clade_id, d$fill_color)), "\\n")`).trim());
assert.deepEqual(summary[0], ["Mixed", "Solid"]);
assert.equal(summary[1][1], "#123456", "簇汇总表保存固定填充色");

// ---- Import on a tree without the colouring: every format restores colours, the fill composition and the fixed fill ----
for (const f of ["tsv", "csv", "txt", "xlsx"]) {
  await openTree(`fresh-${f}.nwk`);
  const plain = await tipColors();
  assert.equal(new Set(Object.values(plain)).size, 1, "新树只有默认颜色");
  await importFile(files[f]);
  assert.equal(await page.isVisible("#cladeColorsRow"), true);
  assert.equal(await page.isChecked("#cladeColors"), true, "默认恢复颜色");
  assert.ok((await report()).some((l) => l.includes("恢复 12 个末端节点的分支颜色")), (await report()).join("\n"));
  assert.ok((await report()).some((l) => l.includes("1 个簇使用文件中的固定填充色")));
  await confirm();
  assert.deepEqual(await clades(), [["Mixed", "collapsed", 4], ["Solid", "collapsed", 4]], f);
  assert.deepEqual(await tipColors(), colored, `${f}：每个样本的十六进制颜色`);
  assert.deepEqual((await fillOf(await nodeOf("t1", "t4"))).pieces, mixedFill.pieces, `${f}：多色填充比例`);
  assert.deepEqual(await fillOf(await nodeOf("t5", "t8")), { mode: "fixed", fixed: "#123456", pieces: null }, `${f}：固定填充色`);
  assert.equal(await page.evaluate(() => JSON.stringify([Array.from(window.taijitree.tree.parent), Array.from(window.taijitree.tree.branch)])), topo, "拓扑与分支长度不变");
}
await page.screenshot({ path: join(process.env.CLADE_SHOTS ?? dir, "restored.png") });

// Undo returns to the tree before the import, redo comes back to it; expanding keeps the colours of the tips.
await page.evaluate(() => window.taijitree.undo());
assert.deepEqual(await clades(), []);
assert.equal(new Set(Object.values(await tipColors())).size, 1, "撤销恢复导入前的颜色");
assert.equal((await fillOf(await nodeOf("t5", "t8"))).mode, "auto");
await page.evaluate(() => window.taijitree.redo());
assert.deepEqual(await clades(), [["Mixed", "collapsed", 4], ["Solid", "collapsed", 4]]);
assert.deepEqual(await tipColors(), colored, "重做恢复导入的颜色");
assert.deepEqual(await fillOf(await nodeOf("t5", "t8")), { mode: "fixed", fixed: "#123456", pieces: null });
const mixedNode = await nodeOf("t1", "t4");
await page.evaluate((v) => window.taijitree.toggleCollapse(v), mixedNode);
assert.deepEqual(await clades(), [["Solid", "collapsed", 4]]);
assert.deepEqual(await tipColors(), colored, "展开后末端分支颜色正确");
await page.evaluate((v) => window.taijitree.toggleCollapse(v), mixedNode);
assert.deepEqual((await fillOf(mixedNode)).pieces, mixedFill.pieces, "再次折叠后多色填充不变");

// ---- Project: colours and fills come back ----
if (await page.isHidden("#exportList")) await page.click("#exportMenu");
const [projectDl] = await Promise.all([page.waitForEvent("download"), page.click("#exportProject")]);
const projectPath = join(dir, "colors.taijitree.gz");
await projectDl.saveAs(projectPath);
if (!(await page.isHidden("#exportList"))) await page.click("#exportMenu");
await openTree("other.nwk");
await page.setInputFiles("#projectFile", projectPath);
await page.waitForSelector("#projectDlg:not([hidden])");
await page.click("#projectDlgDiscard");
await page.waitForFunction(() => window.taijitree.source.name === "fresh-xlsx.nwk" && window.taijitree.clades().length === 2);
assert.deepEqual(await tipColors(), colored, "项目恢复样本颜色");
assert.deepEqual((await fillOf(await nodeOf("t1", "t4"))).pieces, mixedFill.pieces);
assert.equal((await fillOf(await nodeOf("t5", "t8"))).fixed, "#123456");

// The R code of the restored colours draws the same tip colours in R.
const { generateR } = await import("../src/rcode.js");
const config = await page.evaluate(() => window.taijitree.exportConfig());
const script = String(generateR(config).code ?? generateR(config));
assert.ok(script.includes('adjust_clade_color(tips = list("t1", "t2", "t9", "t12"), color = "#E64B35")'), script);
const scriptFile = join(dir, "colors.R");
writeFileSync(scriptFile, script.replace(/library\(taijitree\)\n/, ""));
const rColors = JSON.parse(R(`obj <- source("${scriptFile}", local = new.env())$value; eff <- clade_color_values(obj)[node_ids_of(obj)]; n <- length(obj$tree$tip.label); cat(jsonlite::toJSON(as.list(stats::setNames(eff[seq_len(n)], obj$tree$tip.label)), auto_unbox = TRUE), "\\n")`).trim().split("\n").at(-1));
assert.deepEqual(rColors, colored, "R 代码重现每个样本的颜色");

// ---- The two-column format and an import without restoring keep the colours as they are ----
await openTree("legacy.nwk");
const plain = await tipColors();
await importFile("legacy.tsv", "tip_label\tclade_id\nt1\tMixed\nt4\tMixed\n");
assert.equal(await page.isHidden("#cladeColorsRow"), true, "两列文件不显示颜色选项");
assert.ok(!(await report()).some((l) => l.includes("分支颜色")));
await confirm();
assert.deepEqual(await clades(), [["Mixed", "collapsed", 4]]);
assert.deepEqual(await tipColors(), plain, "两列文件不改变配色");
await page.evaluate(() => window.taijitree.undo());
await importFile(files.tsv);
await page.uncheck("#cladeColors", { force: true });
assert.ok(!(await report()).some((l) => l.includes("分支颜色")));
await confirm();
assert.deepEqual(await tipColors(), plain, "取消恢复时不改变配色");
assert.equal((await fillOf(await nodeOf("t5", "t8"))).mode, "auto");

// ---- Checks of the file: bad and contradictory colours block the import; blank and repeated rows are reported ----
await openTree("checks.nwk");
await importFile("bad.tsv", "tip_label\tclade_id\tcolor_hex\nt1\tK\tred\nt2\tK\t#000000\nt3\t\t#111111\nt3\t\t#222222\nt5\tL\t\nzz\tL\t#333333\n");
let lines = await report();
assert.ok(lines.some((l) => l.includes("颜色 red 不是十六进制颜色")), lines.join("\n"));
assert.ok(lines.some((l) => l.includes("末端节点 t3 有多个颜色：#111111, #222222")), lines.join("\n"));
assert.equal(await page.$eval("#cladeConfirm", (b) => b.disabled), true, "严重冲突不能部分应用");
await page.uncheck("#cladeColors", { force: true });
assert.equal(await page.$eval("#cladeConfirm", (b) => b.disabled), false, "不恢复颜色时可按簇映射导入");
await page.click("#cladeCancel");
await importFile("blank.tsv", "tip_label\tclade_id\tcolor_hex\nt1\tK\t#E64B35\nt1\tK\t#e64b35\nt2\tK\t\nzz\tK\t#4DBBD5\n");
lines = await report();
assert.ok(lines.some((l) => l.includes("恢复 1 个末端节点的分支颜色；1 个未填写颜色，保持当前颜色；1 个不在树中")), lines.join("\n"));
assert.ok(lines.some((l) => l.includes("1 行重复")) || lines.some((l) => l.includes("重复")), lines.join("\n"));
const before = await tipColors();
await confirm();
const after = await tipColors();
assert.equal(after.t1, "#E64B35");
assert.equal(after.t2, before.t2, "未填写颜色的样本保持当前颜色");
await importFile("fill.tsv", "tip_label\tclade_id\tclade_fill\nt5\tL\tblue\nt8\tL\t#00FF00\n");
assert.ok((await report()).some((l) => l.includes("簇 L 的填充色 blue 不是十六进制颜色")));
await page.click("#cladeCancel");

// A column that the figure's data also has is compared with it.
await openTree("meta.nwk");
await page.setInputFiles("#dvImportFile", dataFile);
await page.waitForFunction(() => window.taijitree.extraData.size > 0 && window.taijitree.tableJoin([...window.taijitree.extraData.keys()].at(-1))?.meta);
await importFile("meta.tsv", "tip_label\tclade_id\tcolor_hex\tethnicity\nt1\tK\t#E64B35\t彝族\nt2\tK\t#E64B35\t藏族\n");
assert.ok((await report()).some((l) => l.includes("ethnicity：1 个末端节点的值与现有数据不同（如 t1: 彝族 ≠ 藏族）")), (await report()).join("\n"));

// ---- Both languages ----
assert.equal((await page.textContent("#cladeColorsRow")).trim(), "恢复文件中的样本颜色");
await page.click('#lang button[data-lang="en"]');
assert.equal((await page.textContent("#cladeColorsRow")).trim(), "Restore sample colors from the file");
assert.ok((await report()).some((l) => l.includes("ethnicity: 1 tips differ from the current data")));
assert.equal(await page.textContent('label:has(#cladeIdCol) span'), "Clade ID column");
await page.click('#lang button[data-lang="zh-CN"]');
assert.equal(await page.textContent('label:has(#cladeIdCol) span'), "簇 ID 列");
assert.equal(await page.textContent('label:has(#cladeTipCol) span'), "末端节点 ID 列");
await page.click("#cladeCancel");
await openExport();
assert.equal(await page.textContent("#exportCladesSub .submenu-title"), "折叠簇信息");

assert.deepEqual(errors, []);
await browser.close();
console.log("e2e-clade-colors ok");
