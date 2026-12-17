// Data import e2e: import CSV / XLSX through the file box, choose sheet, match column and join mode explicitly, check the match report,
// then run the generated code in R and compare the join result of add_extra_data() with the Studio fields node by node.
import { chromium } from "playwright-core";
import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import assert from "node:assert/strict";
import { openGroups, mapColor } from "./gui.mjs";


const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const repo = join(root, "..");
const fixtures = join(root, "test/fixtures/extra-data");
const exe = [
  "chromium_headless_shell-1217/chrome-headless-shell-linux64/chrome-headless-shell",
  "chromium_headless_shell-1208/chrome-headless-shell-linux64/chrome-headless-shell",
]
  .map((p) => join(homedir(), ".cache/ms-playwright", p))
  .find(existsSync);

const dir = mkdtempSync(join(tmpdir(), "tt-import-"));
for (const f of ["tree.nwk", "a.csv", "c.xlsx", "dup.csv"]) copyFileSync(join(fixtures, f), join(dir, f));
const newick = readFileSync(join(dir, "tree.nwk"), "utf8").trim();

const browser = await chromium.launch({
  executablePath: process.env.CHROME || exe,
  args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"],
});
const page = await browser.newPage({ viewport: { width: 1300, height: 900 }, locale: "zh-CN" });
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));
page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
await page.goto((pathToFileURL(join(root, "index.html")).href + "?legacyFixture"));
await page.waitForFunction(() => window.taijitree?.tree);
await openGroups(page, "branches");
await page.evaluate((t) => window.taijitree.load(t, { name: "tree.nwk" }), newick);
// Data are imported under "Extra data" in the right panel; the example data are cleared together with the example tree.
assert.equal(await page.evaluate(() => window.taijitree.extraData.size), 0);
await page.click("#toggleData");
await page.click("#dvTabExtra");
const frames = () => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
const report = async () => {
  await frames();
  return page.textContent("#metaReport");
};
const code = async () => {
  await frames();
  return page.textContent("#codeText");
};

// CSV: every table is joined to the tree by its recommended key (sample_id here); the report lists unmatched / empty keys / duplicate labels / internal nodes / renamed columns.
await page.setInputFiles("#dvImportFile", join(dir, "a.csv"));
await page.waitForFunction(() => window.taijitree.extraData.size === 1);
const idA = await page.evaluate(() => [...window.taijitree.extraData.keys()][0]);
let text = await report();
assert.equal(await page.inputValue("#metaDataBy"), "sample_id");
assert.equal(await page.inputValue("#metaTreeBy"), "label");
await page.click("#dvAdvanced summary");
assert.equal(await page.isVisible("#metaSheetRow"), false);
assert.match(text, /匹配 7\/29 个末端节点（24\.1%）/);
assert.match(text, /匹配率低于 60%/);
assert.match(text, /另有 1 个内部节点按标签匹配/);
assert.match(text, /2 行数据未匹配到树："ghost1", "ghost2"/);
assert.match(text, /1 行匹配列为空/);
assert.match(text, /1 个标签被多个末端节点共用/);
assert.match(text, /\.extra：label/);
assert.match(await page.textContent("#metaJoinHelp"), /左连接：保留全部树节点/);
assert.deepEqual(await page.$$eval("#metaJoin option", (os) => os.map((o) => o.textContent)), ["左连接 left（推荐）", "内连接 inner", "右连接 right", "全连接 full"]);
const options = await page.$$eval("#metaDataBy option", (os) => os.map((o) => o.textContent));
assert.ok(options.includes("value (数值)") && options.includes("flag (逻辑)") && options.includes("code (文本)"), options.join("|"));

await mapColor(page, "branch", idA, "value");
await page.selectOption("#metaJoin", "inner");
assert.match(await page.textContent("#metaJoinHelp"), /内连接：只为匹配的节点记录注释/);
assert.match(await code(), /add_extra_data\("a\.csv", tree_by = "label", data_by = "sample_id", join = "inner"\) \|>/);

// Switch to matching by the grp column: zero hits, but it can still be chosen explicitly.
await page.selectOption("#metaDataBy", "grp");
assert.match(await report(), /匹配 0\/29 个末端节点/);

// Duplicate keys: the join is refused as in R and the duplicate keys are reported; mappings of other tables are untouched.
await page.setInputFiles("#dvImportFile", join(dir, "dup.csv"));
await page.waitForFunction(() => window.taijitree.extraData.size === 2);
text = await report();
assert.match(text, /1 个重复键："t11"/);
assert.deepEqual(await page.evaluate(() => [window.taijitree.branchSpec.data, window.taijitree.branchSpec.field]), [idA, "value"]);

// XLSX: two sheets; when no match column is recognised a hint is shown and the advanced settings expand; switch to meta, choose taxon, colour by a field and generate code.
await page.setInputFiles("#dvImportFile", join(dir, "c.xlsx"));
await page.waitForFunction(() => window.taijitree.extraData.size === 3);
const idC = await page.evaluate(() => [...window.taijitree.extraData.keys()][2]);
await frames();
assert.equal(await page.isVisible("#metaSheetRow"), true);
assert.match(await report(), /未能自动识别匹配列/);
await page.selectOption("#metaSheet", "meta");
await page.waitForFunction(() => document.getElementById("metaDataBy").value === "taxon");
await page.selectOption("#metaDataBy", "taxon");
await frames();
assert.match(await report(), /匹配 4\/29 个末端节点/);
await mapColor(page, "branch", idC, "score");
const r = await code();
assert.match(r, /add_extra_data\("c\.xlsx", tree_by = "label", data_by = "taxon", sheet = "meta"\) \|>/);

// Run the generated code in R and compare the Studio fields node by node.
const studio = await page.evaluate((id) => {
  const m = window.taijitree.metaOf(id);
  return Object.fromEntries([...m.columns].map(([k, c]) => [k, c.kind === "num" ? Array.from(c.num, (x) => (Number.isNaN(x) ? null : x)) : c.str]));
}, idC);
const script = join(dir, "check.R");
writeFileSync(
  script,
  `suppressMessages(devtools::load_all("${repo}", quiet = TRUE))
setwd("${dir}")
tree <- ape::read.tree("tree.nwk")
${r.replace(/\n$/, "")} -> p
ld <- p$layout_data[order(p$layout_data$node), ]
cols <- c(${Object.keys(studio).map((k) => JSON.stringify(k)).join(", ")})
out <- lapply(stats::setNames(cols, cols), function(nm) { v <- ld[[nm]]; if (is.numeric(v)) { v[!is.finite(v)] <- NA; v } else as.character(v) })
cat(jsonlite::toJSON(out, na = "null", digits = NA))
`
);
const fromR = JSON.parse(execFileSync("Rscript", [script], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }));
for (const [k, values] of Object.entries(studio)) assert.deepEqual(values, fromR[k], k);

// Report in the English interface.
await page.click('#lang button[data-lang="en"]');
assert.match(await report(), /Matched 4\/29 tips \(13\.8%\)/);

assert.deepEqual(errors, [], errors.join("\n"));
await browser.close();
console.log("e2e-data-import ok");
