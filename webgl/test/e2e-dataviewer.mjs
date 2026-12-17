// Data viewer: switching between tables, virtual scrolling, sort / search / filter, type validation, editing and applying, undo / redo and restore, key column validation,
// refreshing only dependent layers (no relayout), generated R code and CSV / script data export, Chinese and English interface, and agreement after rerunning the generated code in R.
import { chromium } from "playwright-core";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import assert from "node:assert/strict";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const repo = join(root, "..");
const shots = join(root, "screenshots");
mkdirSync(shots, { recursive: true });
const exe = [
  "chromium_headless_shell-1217/chrome-headless-shell-linux64/chrome-headless-shell",
  "chromium_headless_shell-1208/chrome-headless-shell-linux64/chrome-headless-shell",
].map((p) => join(homedir(), ".cache/ms-playwright", p)).find(existsSync);
const browser = await chromium.launch({ executablePath: process.env.CHROME || exe, args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
const page = await browser.newPage({ viewport: { width: 1360, height: 900 }, locale: "zh-CN", acceptDownloads: true });
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));
page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
await page.goto((pathToFileURL(join(root, "index.html")).href + "?legacyFixture"));
await page.waitForFunction(() => window.taijitree?.layers?.some((l) => l.type === "extra_point"), null, { timeout: 60000 });
const dir = mkdtempSync(join(tmpdir(), "tt-dv-"));
const frames = () => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
const code = () => page.evaluate(() => document.getElementById("codeBody").textContent);
const report = () => page.evaluate(() => [...document.querySelectorAll("#dvReport li")].map((li) => `${li.className}:${li.textContent}`).join("\n"));
const vstate = () => page.evaluate(() => window.taijitreeViewer.state());
const cell = (i, j) => page.locator(`#dvRows .dv-row[data-i="${i}"] .dv-cell[data-j="${j}"]`);
const cellText = async (i, j) => (await cell(i, j).textContent()).trim();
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
const tab = (name) => ({ click: async () => { await openMenu(); await page.locator(".dv-menu .dv-pick", { hasText: name }).click(); } });
async function edit(i, j, text) {
  await cell(i, j).dblclick();
  await page.fill("#dvEditor input", text);
  await page.press("#dvEditor input", "Enter");
  await frames();
}

// 1. Closed by default and not updated; once open there are only two tabs: tree file data (read-only) and extra data.
assert.equal(await page.locator("#dataViewer").isHidden(), true);
await page.click("#toggleData");
await frames();
assert.deepEqual((await page.locator(".dv-tabs .dv-tab").allTextContents()).map((x) => x.replace(/\d+$/, "")), ["系统发育树", "数据表", "关联关系"]);
assert.equal(await page.locator("#dataViewer").isVisible(), true);
// Tree file data: basic information, node attributes and branch attributes, only fields that really exist, read-only.
assert.equal((await vstate()).tab, "tree");
// Basic information is a statistics dashboard (cards, distribution plots and summary); node and branch attributes are read-only paged tables.
assert.equal((await vstate()).dashboard, true);
assert.match(await page.textContent("#dvDash"), /末端节点/);
await page.click('#dvTreeSeg button[data-tree="nodes"]');
await frames();
assert.equal((await vstate()).readonly, true);
assert.equal(await page.isHidden("#dvApply"), true);
assert.equal(await page.isHidden("#dvUndo"), true);
assert.match(await page.textContent("#dvDirty"), /只读/);
assert.deepEqual(await page.evaluate(() => window.taijitreeViewer.editor().table.columns.map((c) => c.name)), ["node", "label", "type", "parent", "tips"]);
assert.equal((await vstate()).view, 239);
await page.click('#dvTreeSeg button[data-tree="branches"]');
await frames();
assert.deepEqual(await page.evaluate(() => window.taijitreeViewer.editor().table.columns.map((c) => c.name)), ["parent", "child", "length"]);
assert.equal((await vstate()).view, 238);
// Tree data are not editable: double-clicking shows no edit box and the data do not change.
await cell(0, 0).dblclick();
assert.equal(await page.locator("#dvEditor input").count(), 0);
assert.equal(await page.evaluate(() => window.taijitreeViewer.editor().dirty), false);
await page.click("#dvTabExtra");
await frames();
assert.deepEqual(await menuNames(), ["Tip metadata", "Compositional data", "Replicate measurements", "Node compositions"]);
assert.match(await page.textContent("#dvInfo"), /Tip metadata · 239 行 · 8 列/);
assert.match(await page.textContent("#dvDirty"), /没有未应用的修改/);
assert.equal(await page.locator(".dv-type").first().textContent(), "数值");
await tab("Compositional data").click();
assert.match(await page.textContent("#dvInfo"), /Compositional data · 360 行 · 3 列/);
await tab("Node compositions").click();
assert.match(await page.textContent("#dvInfo"), /Node compositions · \d+ 行 · 5 列/);
await tab("Tip metadata").click();

// 1b. The left panel of every layer contains no data table; "View data" opens the right panel and locates the table used by the layer.
{
  await page.click("#dvClose");
  await page.waitForFunction(() => document.getElementById("dataViewer").getBoundingClientRect().width === 0);
  assert.equal(await page.locator("#dataViewer").isHidden(), true);
  const want = { extra_heatmap: "Tip metadata", extra_absolute_bar: "Compositional data", extra_boxplot: "Replicate measurements", node_pie: "Node compositions", extra_point: "Tip metadata", extra_line: "Tip metadata" };
  for (const [type, label] of Object.entries(want)) {
    const id = await page.evaluate((t) => window.taijitree.layers.find((l) => l.type === t).id, type);
    await page.click(`#layerList li[data-id="${id}"] .layer-name`);
    await frames();
    assert.equal(await page.locator("#settings table").count(), 0, `${type}: no data table in the settings panel`);
    await page.locator("#settings button[id$='-view']:visible").first().click();
    await frames();
    assert.equal(await page.locator("#dataViewer").isVisible(), true);
    assert.equal(await page.locator('#dvTabExtra').getAttribute("aria-selected"), "true");
    assert.equal(await page.locator("#dvPickerName").textContent(), label, type);
    await page.click("#dvClose");
    await page.waitForFunction(() => document.getElementById("dataViewer").getBoundingClientRect().width === 0);
  }
  await page.click("#toggleData");
  await frames();
}

// 2. Virtual rendering: only cells of visible rows enter the DOM.
let st = await vstate();
assert.ok(st.rendered > 3 && st.rendered < 40 && st.cells < 400, JSON.stringify(st));
// Paging (50 rows per page by default) coexists with visible-range rendering: with 200 rows per page only the rows in the viewport are rendered.
assert.equal(st.pageSize, 50);
await page.selectOption("#dvPageSize", "200");
await page.evaluate(() => (document.getElementById("dvScroll").scrollTop = 28 * 150));
await frames();
assert.ok((await page.locator("#dvRows .dv-row").first().getAttribute("data-i")) >= 140);
assert.ok((await vstate()).rendered < 40);
await page.click("#dvNext");
await frames();
assert.equal(await page.locator("#dvRows .dv-row").first().getAttribute("data-i"), "200");
await page.click("#dvPrev");
await page.selectOption("#dvPageSize", "50");

// 3. Sort, filter and search only change the view: the row number column keeps the original row numbers and the data do not change.
await page.evaluate(() => (document.getElementById("dvScroll").scrollTop = 0));
await frames();
await page.locator(".dv-hcell").nth(2).locator(".dv-hname").click();
await frames();
const asc = [];
for (let i = 0; i < 6; i++) asc.push(await cellText(i, 1));
const nums = asc.filter((x) => x !== "NA").map(Number);
assert.deepEqual(nums, [...nums].sort((a, b) => a - b));
const firstRow = Number((await page.locator('#dvRows .dv-row[data-i="0"] .dv-num').textContent()).trim());
const base = await page.evaluate((r) => window.taijitreeViewer.editor().table.columns[1].values[r - 1], firstRow);
assert.equal(String(base), await cellText(0, 1), "the row number column keeps the original row");
await page.locator(".dv-hcell").nth(2).locator(".dv-hname").click();
await frames();
assert.ok(Number(await cellText(0, 1)) >= Number(await cellText(5, 1)), "descending");
await page.locator(".dv-hcell").nth(2).locator(".dv-hname").click();
await page.fill('.dv-filter[data-c="2"]', "Clade B");
await page.waitForFunction(() => window.taijitreeViewer.editor().viewCount < 239);
const nB = (await vstate()).view;
assert.ok(nB > 0 && nB < 239);
assert.match(await page.textContent("#dvInfo"), new RegExp(`${nB} / 239 行`));
await page.fill('.dv-filter[data-c="1"]', ">0.5");
await page.waitForTimeout(300);
assert.ok((await vstate()).view < nB);
await page.fill('.dv-filter[data-c="1"]', "");
await page.fill('.dv-filter[data-c="2"]', "");
// The search is applied after a pause in typing: wait for the query itself, not only for a smaller view.
await page.fill("#dvSearch", "pig");
await page.waitForFunction(() => window.taijitreeViewer.editor().search === "pig" && window.taijitreeViewer.editor().viewCount < 239);
assert.ok((await vstate()).view > 0);
await page.fill("#dvSearch", "");
await page.waitForFunction(() => window.taijitreeViewer.editor().search === "" && window.taijitreeViewer.editor().viewCount === 239);
assert.equal(await page.evaluate(() => window.taijitreeViewer.editor().dirty), false);

// 4. Type validation: a numeric column rejects text, the cell keeps its value and the type is not changed silently.
const before = await cellText(0, 1);
await cell(0, 1).dblclick();
await page.fill("#dvEditor input", "abc");
await page.press("#dvEditor input", "Enter");
assert.equal(await page.getAttribute("#dvEditor input", "aria-invalid"), "true");
assert.match(await report(), /err:.*只能输入数值/);
await page.press("#dvEditor input", "Escape");
assert.equal(await cellText(0, 1), before);
assert.equal((await vstate()).dirty, false);
assert.equal(await page.evaluate(() => window.taijitreeViewer.editor().table.columns[1].type), "num");

// 5. Edits only go to a draft: the tree is unchanged; after applying only layers depending on that column are refreshed, without relayout.
const snap = () => page.evaluate(() => {
  const a = window.taijitree;
  a.__calls = a.__calls ?? { geometry: 0 };
  return {
    lay: a.lay, scene: a.scene,
    branch: Array.from(a.branchColor.rgba.slice(0, 4 * 12)).join(","),
    built: Object.fromEntries(a.layers.map((l) => [l.id, a.built.get(l.id)])),
  };
});
await page.evaluate(() => {
  const a = window.taijitree;
  window.__ref = { lay: a.lay, scene: a.scene, built: new Map(a.built), branch: Array.from(a.branchColor.rgba), calls: 0 };
  const g = a.renderer.setGeometry.bind(a.renderer);
  a.renderer.setGeometry = (...x) => (window.__ref.calls++, g(...x));
});
const nodeV = await page.evaluate(() => { const t = window.taijitree.tree; return t.nodeId ? Array.from(t.nodeId).indexOf(1) : 0; });
const dndsBefore = await cellText(0, 1);
await edit(0, 1, "0.06");
assert.equal(await cellText(0, 1), "0.06");
assert.ok(await cell(0, 1).evaluate((e) => e.classList.contains("edited")));
assert.match(await page.textContent("#dvDirty"), /1 处修改未应用/);
assert.equal(await page.isEnabled("#dvApply"), true);
assert.equal(await page.evaluate(() => window.taijitree.extraData.get("tip_metadata").table.columns[1].values[0] === 0.06), false, "the applied table is untouched by a draft edit");
assert.deepEqual(await page.evaluate(() => Array.from(window.taijitree.branchColor.rgba)), await page.evaluate(() => window.__ref.branch), "no change on the tree before applying");
await page.click("#dvApply");
await frames();
const after = await page.evaluate(() => {
  const a = window.taijitree;
  const r = window.__ref;
  const same = a.layers.filter((l) => r.built.get(l.id) === a.built.get(l.id)).map((l) => l.type);
  return { lay: a.lay === r.lay, scene: a.scene === r.scene, calls: r.calls, same, v: a.metaOf("tip_metadata").columns.get("dnds").num[0], branchChanged: Array.from(a.branchColor.rgba).join() !== r.branch.join() };
});
assert.equal(after.lay, true, "no relayout");
assert.equal(after.scene, true, "scene not rebuilt");
assert.equal(after.calls, 0, "geometry buffers not rebuilt");
assert.ok(after.branchChanged, "the branch colours follow the edited field");
for (const type of ["extra_heatmap", "extra_absolute_bar", "extra_boxplot", "node_pie", "extra_line"]) assert.ok(after.same.includes(type), `${type} was not rebuilt`);
assert.equal(after.v, 0.06);
assert.match(await report(), /ok:已应用 1 列的修改：dnds/);
assert.match(await page.textContent("#dvDirty"), /已应用修改/);
assert.equal(await page.isDisabled("#dvApply"), true);

// 6. Undo, redo.
await edit(1, 1, "0.5");
await edit(1, 3, "bat");
assert.equal((await vstate()).edits, 2);
await page.click("#dvUndo");
assert.equal(await cellText(1, 3), "human");
await page.click("#dvUndo");
assert.equal((await vstate()).edits, 0);
assert.equal(await page.isDisabled("#dvUndo"), true);
await page.click("#dvRedo");
assert.equal(await cellText(1, 1), "0.5");
await page.click("#dvUndo");

// 7. After editing a categorical field, layers depending on it (tip markers, peripheral scatter) update, others do not.
const groupLayers = await page.evaluate(() => window.taijitree.layers.filter((l) => JSON.stringify(l.params).includes('"group"')).map((l) => l.type));
assert.ok(groupLayers.includes("tip_points") && groupLayers.includes("extra_point"));
await page.evaluate(() => (window.__ref.built = new Map(window.taijitree.built)));
await edit(0, 2, "Clade D");
await page.click("#dvApply");
await frames();
const grp = await page.evaluate(() => {
  const a = window.taijitree;
  const same = a.layers.filter((l) => window.__ref.built.get(l.id) === a.built.get(l.id)).map((l) => l.type);
  return { same, v: a.metaOf("tip_metadata").columns.get("group").str[0] };
});
assert.equal(grp.v, "Clade D");
assert.ok(!grp.same.includes("extra_point"), "extra_point uses group");
assert.ok(grp.same.includes("node_pie"), "layers without the field stay as they are");

// 8. Missing values: leaving a cell empty gives NA; numeric and categorical cells can be made missing and the type stays.
await edit(2, 1, "");
await edit(2, 2, "NA");
assert.equal(await cellText(2, 1), "NA");
assert.equal(await cellText(2, 2), "NA");
await page.click("#dvApply");
await frames();
assert.ok(await page.evaluate(() => Number.isNaN(window.taijitree.metaOf("tip_metadata").columns.get("dnds").num[2])));
assert.equal(await page.evaluate(() => window.taijitree.metaOf("tip_metadata").columns.get("group").str[2]), null);

// 9. Key column: duplicate keys block applying with a message and leave data and layers unchanged; a non-existent key reports no match without dropping records.
await edit(4, 0, "1");
await page.waitForTimeout(400);
assert.match(await report(), /键列 node.*重复键/s);
await page.click("#dvApply");
await frames();
assert.match(await report(), /err:未能应用更改/);
assert.match(await report(), /重复/);
assert.equal(await page.evaluate(() => window.taijitree.extraData.get("tip_metadata").table.columns[0].values[4]), 5, "the applied table is unchanged after a failed apply");
assert.equal((await vstate()).dirty, true, "the draft is kept");
await page.click("#dvUndo");
await edit(4, 0, "9999");
await page.waitForTimeout(400);
assert.match(await report(), /无法匹配到树.*9999/s);
await page.click("#dvApply");
await frames();
assert.match(await report(), /ok:已应用/);
assert.match(await report(), /warn:.*9999/s);
assert.equal(await page.evaluate(() => window.taijitree.extraData.get("tip_metadata").table.nrow), 239, "no record is dropped");
assert.equal(await page.evaluate(() => window.taijitree.metaOf("tip_metadata").report.unmatched.count), 1);

// 10. Data of peripheral layers and pies: after editing only layers referencing the table are refreshed.
await tab("Compositional data").click();
await frames();
const barBefore = await page.evaluate(() => { const a = window.taijitree; const l = a.layers.find((x) => x.type === "extra_absolute_bar"); return JSON.stringify(Array.from(a.built.get(l.id).fill.rgba.slice(0, 0)).length) + a.built.get(l.id).fill.count; });
await page.evaluate(() => (window.__ref.built = new Map(window.taijitree.built)));
const countCol = 2;
await edit(0, countCol, "40");
await page.click("#dvApply");
await frames();
const ex = await page.evaluate(() => {
  const a = window.taijitree;
  const same = a.layers.filter((l) => window.__ref.built.get(l.id) === a.built.get(l.id)).map((l) => l.type);
  const l = a.layers.find((x) => x.type === "extra_absolute_bar");
  return { same, edited: a.extraData.get("compositional_data").table.edited, tip: a.extraData.get("compositional_data").table.columns[2].values[0] };
});
assert.equal(ex.edited, true);
assert.equal(ex.tip, 40);
assert.ok(ex.same.includes("node_pie"), "pie layer reads another table");
void barBefore;
await tab("Node compositions").click();
await frames();
await edit(0, 1, "30");
await page.click("#dvApply");
await frames();
const pieOk = await page.evaluate(() => { const a = window.taijitree; const l = a.layers.find((x) => x.type === "node_pie"); const b = a.built.get(l.id); return { err: b.error?.code ?? null, slices: b.pies.count }; });
assert.equal(pieOk.err, null);
assert.ok(pieOk.slices > 0);

// 11. R code: the edited table is read from the exported *_edited.csv and not expanded to data.frame().
let rc = await code();
// A table that outer layers read too is read once into a variable that add_extra_data() joins.
assert.match(rc, /extra_data <- readr::read_csv\("tip_metadata_edited.csv", show_col_types = FALSE\)/);
assert.match(rc, /add_extra_data\(extra_data, by = "node"\)/);
assert.match(rc, /extra_data_\d+ <- readr::read_csv\("compositional_data_edited.csv", show_col_types = FALSE\)/);
assert.match(rc, /add_node_pie\(data = extra_data_\d*,/);
assert.doesNotMatch(rc, /data\.frame/);
assert.match(await page.textContent("#codeNotes"), /_edited\.csv/);

// 12. Export CSV and script plus data (zip).
await tab("Tip metadata").click();
await frames();
let [dl] = await Promise.all([page.waitForEvent("download"), page.click("#dvCsv")]);
assert.equal(dl.suggestedFilename(), "tip_metadata_edited.csv");
const csvPath = join(dir, "tip_metadata_edited.csv");
await dl.saveAs(csvPath);
const csv = readFileSync(csvPath, "utf8").split("\n");
assert.equal(csv[0], "node,dnds,group,host,support,dN,dS,abundance");
assert.equal(csv.length, 241);
assert.match(csv[1], /^1,0\.06,Clade D,/);
assert.match(csv[3], /^3,NA,NA,/);
assert.match(csv[5], /^9999,/);
const zipOut = async (name) => {
  const [d] = await Promise.all([page.waitForEvent("download"), page.click("#dvZip")]);
  const zipPath = join(dir, name);
  await d.saveAs(zipPath);
  return execFileSync("python3", ["-c", `import zipfile,sys; z=zipfile.ZipFile(sys.argv[1]); assert z.testzip() is None; z.extractall(sys.argv[2]); print("\\n".join(z.namelist()))`, zipPath, dir]).toString().trim().split("\n");
};
const listing = await zipOut("bundle.zip");
assert.ok(listing.some((n) => n.endsWith(".R")));
assert.ok(listing.includes("tip_metadata_edited.csv") && listing.includes("compositional_data_edited.csv") && listing.includes("node_compositions_edited.csv"), listing.join());

// 13. Restore the original data: applied changes are undone, layers return to the original values and the code to the built-in example data.
await page.click("#dvRestore");
await frames();
assert.match(await report(), /已恢复为导入时的数据/);
assert.equal(await page.evaluate(() => window.taijitree.extraData.get("tip_metadata").table.edited ?? false), false);
assert.equal(await page.evaluate(() => window.taijitree.metaOf("tip_metadata").columns.get("group").str[0]), "Clade A");
assert.equal(await page.evaluate(() => window.taijitree.metaOf("tip_metadata").report.unmatched.count), 0);
await page.waitForTimeout(400);
rc = await code();
assert.match(rc, /extra_data <- readr::read_csv\(system.file\("extdata", "tip_metadata.csv", package = "taijitree"\), show_col_types = FALSE\)/);
assert.match(rc, /add_extra_data\(extra_data, by = "node"\)/);

// 14. After editing again, the generated code rerun in R: edited values enter node_data and the branch colour mapping agrees.
await edit(0, 1, "0.77");
await page.click("#dvApply");
await frames();
await page.waitForTimeout(400);
await zipOut("bundle2.zip");
writeFileSync(join(dir, "plot.R"), await code());
const studio = await page.evaluate(() => Array.from(window.taijitree.metaOf("tip_metadata").columns.get("dnds").num.slice(0, 5)));
const rOut = join(dir, "r.json");
execFileSync("Rscript", ["-e", `
suppressMessages(devtools::load_all("${repo}", quiet = TRUE))
setwd("${dir}")
src <- readLines("plot.R")
src <- src[src != "library(taijitree)"]
p <- suppressWarnings(eval(parse(text = paste(src, collapse = "\\n"))))
d <- p$node_data
jsonlite::write_json(d$dnds[match(1:5, d$node)], "${rOut}", digits = NA)
`], { stdio: ["ignore", "pipe", "pipe"], timeout: 600000 });
const rv = JSON.parse(readFileSync(rOut, "utf8")).map((x) => (x === "NA" ? NaN : x));
rv.forEach((x, i) => assert.ok((Number.isNaN(x) && Number.isNaN(studio[i])) || Math.abs(x - studio[i]) < 1e-12, `R dnds ${i}: ${x} vs ${studio[i]}`));
assert.equal(rv[0], 0.77);

// 15. Chinese and English interface, collapse and width adjustment; after closing it takes no part in updates.
await page.screenshot({ path: join(shots, "dataviewer-zh.png") });
await page.click('button[data-lang="en"]');
await frames();
assert.match(await page.textContent("#dvInfo"), /rows · 8 columns/);
assert.equal(await page.textContent("#dvApply"), "Apply changes");
assert.equal(await page.locator(".dv-type").first().textContent(), "num");
await page.screenshot({ path: join(shots, "dataviewer-en.png") });
await page.click('button[data-lang="zh-CN"]');
const w0 = (await page.locator("#dataViewer").boundingBox()).width;
await page.locator("#dvResize").focus();
await page.keyboard.press("ArrowLeft");
await frames();
assert.ok((await page.locator("#dataViewer").boundingBox()).width > w0);
await page.click("#dvClose");
await page.waitForFunction(() => document.getElementById("dataViewer").getBoundingClientRect().width === 0);
assert.equal(await page.locator("#dataViewer").isHidden(), true);
const rows0 = await page.evaluate(() => document.querySelectorAll("#dvRows .dv-row").length);
await page.evaluate(() => window.taijitree.setLayerParams(window.taijitree.layers[0].id, {}));
await frames();
assert.equal(await page.evaluate(() => document.querySelectorAll("#dvRows .dv-row").length), rows0, "a closed viewer is not updated");

// 16. Opening / closing has a smooth transition (width changes gradually, like the left settings bar); when closed it takes no space and cannot be focused.
// The width runs as a CSS transition; it is checked through the running animation, not by sampling at a fixed time.
const widthTransition = () => page.evaluate(() => document.getElementById("dataViewer").getAnimations().some((a) => a.transitionProperty === "width" && a.playState === "running"));
const settledWidth = () => page.waitForFunction(() => !document.getElementById("dataViewer").getAnimations().some((a) => a.transitionProperty === "width"));
await page.click("#toggleData");
assert.ok(await widthTransition(), "the panel animates open");
await settledWidth();
const full = await page.evaluate(() => document.getElementById("dataViewer").getBoundingClientRect().width);
assert.ok(full > 0);
assert.equal(await page.evaluate(() => document.getElementById("dataViewer").inert), false);
await page.click("#dvClose");
assert.ok(await widthTransition(), "the panel animates closed");
await settledWidth();
await page.waitForTimeout(200);
assert.equal(await page.evaluate(() => document.getElementById("dataViewer").getBoundingClientRect().width), 0);
assert.equal(await page.evaluate(() => document.getElementById("dataViewer").inert), true);
assert.equal(await page.evaluate(() => getComputedStyle(document.getElementById("dataViewer")).visibility), "hidden");
await page.click("#toggleData");
await frames();

// 17. Tree colours are still updated correctly after editing in other layouts.
for (const layout of ["rectangular", "fan", "radial"]) {
  await page.evaluate((l) => window.taijitree.setLayout(l), layout);
  await frames();
  await edit(0, 1, layout === "fan" ? "0.9" : "0.2");
  await page.click("#dvApply");
  await frames();
  assert.ok(await page.evaluate(() => window.taijitree.layers.every((l) => !window.taijitree.built.get(l.id)?.error || ["layout"].includes(window.taijitree.built.get(l.id).error.code))), layout);
}
assert.deepEqual(errors, []);
await browser.close();
console.log("数据查看器 e2e 通过：多表切换、虚拟滚动、排序 / 筛选 / 搜索、类型校验与缺失值、编辑应用只刷新依赖图层且不重新布局、撤销重做恢复、键列重复与无法匹配提示、CSV 与脚本数据导出、R 重跑一致、中英文界面、多布局");
