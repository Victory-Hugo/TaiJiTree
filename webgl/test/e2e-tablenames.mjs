// Display names of data tables: table extension removed (CSV, TSV, XLSX, no extension), duplicates numbered automatically; internal ids, file names, R code and exported files are unaffected.
import { chromium } from "playwright-core";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import assert from "node:assert/strict";
import { selectLayer, useData } from "./gui.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const exe = ["chromium_headless_shell-1217/chrome-headless-shell-linux64/chrome-headless-shell", "chromium_headless_shell-1208/chrome-headless-shell-linux64/chrome-headless-shell"].map((p) => join(homedir(), ".cache/ms-playwright", p)).find(existsSync);
const browser = await chromium.launch({ executablePath: process.env.CHROME || exe, args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
const page = await browser.newPage({ viewport: { width: 1360, height: 900 }, locale: "zh-CN", acceptDownloads: true });
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));
page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
await page.goto((pathToFileURL(join(root, "index.html")).href + "?legacyFixture"));
await page.waitForFunction(() => window.taijitree?.layers?.some((l) => l.type === "extra_point"), null, { timeout: 60000 });
const dir = mkdtempSync(join(tmpdir(), "tt-names-"));
const frames = () => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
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
const labels = menuNames;

// Example data and tables built into the program: the same pie data under different source names.
await page.evaluate(() => {
  const a = window.taijitree;
  const src = a.extraData.get("node_compositions").table;
  const copy = () => ({ ...src, columns: src.columns.map((c) => ({ ...c, values: c.values.slice() })) });
  const add = (id, name, format, sheet = null) => a.extraData.set(id, { id, name, file: format ? name : null, format, sheet, table: copy() });
  add("t1", "a.csv", "csv");
  add("t2", "a.tsv", "tsv");
  add("t3", "plain", null);
  add("t4", "book.xlsx", "xlsx", "Sheet1");
  add("t5", "UPPER.CSV", "csv");
});
await page.click("#toggleData");
await page.click("#dvTabExtra");
await frames();
assert.deepEqual(await labels(), ["Tip metadata", "Compositional data", "Replicate measurements", "Node compositions", "a", "a (2)", "plain", "book", "UPPER"]);

// The layer data source selector uses the same display names.
const pie = await page.evaluate(() => window.taijitree.layers.find((l) => l.type === "node_pie").id);
await page.click("#dvClose");
await selectLayer(page, pie);
await frames();
const optionTexts = () => page.locator("#nodePie-data option").allTextContents();
let opts = await optionTexts();
for (const name of ["a", "a (2)", "plain", "book", "UPPER", "Node compositions"]) assert.ok(opts.includes(name), `${name} in ${opts}`);
assert.ok(!opts.some((o) => /\.(csv|tsv|xlsx)/i.test(o)), opts.join("|"));
// Layer list summary
await page.evaluate((id) => window.taijitree.setLayerParams(id, { data: "t2", dataBy: "node", treeBy: "node", format: "wide", columns: ["human", "bird", "pig", "bat"] }), pie);
await frames();
assert.match(await page.locator(`#layerList li[data-id="${pie}"]`).textContent(), /human, bird, pig, bat/);

// Internal id, file name, format and data are unchanged.
const raw = await page.evaluate(() => [...window.taijitree.extraData.values()].map((d) => [d.id, d.name, d.file, d.format, d.table.nrow]));
assert.deepEqual(raw.slice(4).map((r) => r.slice(0, 4)), [["t1", "a.csv", "a.csv", "csv"], ["t2", "a.tsv", "a.tsv", "tsv"], ["t3", "plain", null, null], ["t4", "book.xlsx", "book.xlsx", "xlsx"], ["t5", "UPPER.CSV", "UPPER.CSV", "csv"]]);

// The generated R code still reads by the real file name.
const codeFor = async (id, extra = {}) => {
  await page.evaluate(([l, d, e]) => window.taijitree.setLayerParams(l, { data: d, dataBy: "node", treeBy: "node", format: "wide", columns: ["human", "bird", "pig", "bat"], ...e }), [pie, id, extra]);
  await frames();
  await page.waitForTimeout(300);
  return page.evaluate(() => document.getElementById("codeBody").textContent);
};
// The code reads by the real file name (the display name has no extension); only tables without a file source are written as data.frame().
assert.match(await codeFor("t1"), /extra_data\w* <- readr::read_csv\("a.csv", show_col_types = FALSE\)/);
assert.match(await codeFor("t2"), /extra_data\w* <- readr::read_tsv\("a.tsv", show_col_types = FALSE\)/);
assert.match(await codeFor("t4"), /extra_data\w* <- readxl::read_excel\("book.xlsx", sheet = "Sheet1"\)/);
assert.match(await codeFor("t5"), /extra_data\w* <- readr::read_csv\("UPPER.CSV", show_col_types = FALSE\)/);
assert.match(await codeFor("t3"), /extra_data\w* <- data.frame\(/);
// File names of edited exports: all distinct, extension .csv, and consistent with the R code and the zip.
await page.click("#toggleData");
await frames();
for (const [label, value] of [["a", "7"], ["a (2)", "8"]]) {
  await openMenu();
  await page.locator(".dv-menu .dv-pick", { hasText: new RegExp(`^${label.replace(/[()]/g, "\\$&")}`) }).first().click();
  await frames();
  await page.locator('#dvRows .dv-row[data-i="0"] .dv-cell[data-j="1"]').dblclick();
  await page.fill("#dvEditor input", value);
  await page.press("#dvEditor input", "Enter");
  await page.click("#dvApply");
  await frames();
}
const files = await page.evaluate(() => [...window.taijitree.editedFiles()]);
const edited = files.filter(([id]) => ["t1", "t2"].includes(id)).map(([, f]) => f);
assert.deepEqual(edited, ["a_edited.csv", "a_2_edited.csv"]);
const names = await page.evaluate(() => window.taijitree.dataTables().map((x) => [x.id, x.name, x.label, x.fileName]));
assert.deepEqual(names.find((x) => x[0] === "t2"), ["t2", "a.tsv", "a (2)", "a.tsv"]);
await openMenu();
await page.locator(".dv-menu .dv-pick", { hasText: /^a \(2\)/ }).click();
let [dl] = await Promise.all([page.waitForEvent("download"), page.click("#dvCsv")]);
assert.equal(dl.suggestedFilename(), "a_2_edited.csv");
// Reference both edited inputs in the plot.
await page.evaluate(pie => {
  const a = window.taijitree;
  a.setLayerParams(pie, { data: "t1" });
  a.addLayer("node_pie", { ...a.layers.find(l => l.id === pie).params, data: "t2" });
}, pie);
[dl] = await Promise.all([page.waitForEvent("download"), page.click("#dvZip")]);
const zip = join(dir, "b.zip");
await dl.saveAs(zip);
const list = execFileSync("python3", ["-c", "import zipfile,sys; print('\\n'.join(zipfile.ZipFile(sys.argv[1]).namelist()))", zip]).toString().trim().split("\n");
assert.ok(list.includes("a_edited.csv") && list.includes("a_2_edited.csv"), list.join());
assert.equal(new Set(list).size, list.length);
// Saving / restoring the config keeps names and file names.
await page.evaluate((id) => window.taijitree.setLayerParams(id, { data: "t2" }), pie);
await frames();
const cfg = await page.evaluate(() => window.taijitree.exportConfig().extraData);
assert.equal(cfg.t2.name, "a.tsv");
assert.equal(cfg.t2.file, "a.tsv");
assert.equal(cfg.t2.editedFile, "a_2_edited.csv");
assert.equal(cfg.t2.format, "tsv");
await page.click("#dvClose");

// User import: TSV and CSV with the same stem, display names are numbered automatically.
await selectLayer(page, pie);
const head = "node,human,bird,pig,bat\n";
const rows = await page.evaluate(() => window.taijitree.extraData.get("node_compositions").table.columns[0].values.slice(0, 4));
writeFileSync(join(dir, "owners.tsv"), head.replaceAll(",", "\t") + rows.map((n) => `${n}\t1\t2\t3\t4`).join("\n") + "\n");
writeFileSync(join(dir, "owners.csv"), head + rows.map((n) => `${n},4,3,2,1`).join("\n") + "\n");
await useData(page, "#nodePie-data", join(dir, "owners.tsv"));
await useData(page, "#nodePie-data", join(dir, "owners.csv"));
await frames();
opts = await optionTexts();
assert.ok(opts.includes("owners") && opts.includes("owners (2)"), opts.join("|"));
await page.click("#toggleData");
await page.click("#dvTabExtra");
await frames();
assert.ok((await labels()).includes("owners") && (await labels()).includes("owners (2)"));
assert.equal(await page.evaluate(() => [...window.taijitree.extraData.values()].filter((d) => /^owners/.test(d.name)).map((d) => d.format).join()), "tsv,csv");

// Names in the English interface agree.
await page.click('button[data-lang="en"]');
await frames();
assert.ok((await labels()).includes("a (2)"));
assert.ok((await optionTexts()).includes("a (2)"));
assert.deepEqual(errors, []);
await browser.close();
console.log("数据表名称 e2e 通过：示例数据、导入的 CSV / TSV、XLSX、无扩展名、大小写扩展名与同名数据表；查看器、数据源选择器、图层摘要一致；内部标识与文件名不变；导出文件名唯一且与 zip 一致；配置往返保留名称");
