import { chromium } from "playwright-core";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { homedir, tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import assert from "node:assert/strict";

import { openTreeFile } from "./gui.mjs";
// Data centre and map mappings: one dataset read by a tree panel and a map panel with their own mappings, pie colours
// edited per category, shared colours, glyph settings kept per glyph, legends (panel and figure area), project and R
// code round trips, and the exports drawn as on screen.
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const exe = ["chromium_headless_shell-1217/chrome-headless-shell-linux64/chrome-headless-shell", "chromium_headless_shell-1208/chrome-headless-shell-linux64/chrome-headless-shell"].map((p) => join(homedir(), ".cache/ms-playwright", p)).find(existsSync);
const dir = mkdtempSync(join(tmpdir(), "tt-mapping-"));
const browser = await chromium.launch({ executablePath: process.env.CHROME || exe, args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
const page = await browser.newPage({ viewport: { width: 1500, height: 900 }, locale: "zh-CN", acceptDownloads: true });
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));
page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
await page.goto(pathToFileURL(join(root, "index.html")).href + "?legacyFixture");
await page.waitForFunction(() => window.taijitree?.tree);

writeFileSync(join(dir, "tree.nwk"), "((S1:1,S2:1):1,((S3:1,S4:1):1,((S5:1,S6:1):1,(S7:1,S8:1):1):1):1);");
// One row per sample: the tree joins it by sample_id, the map counts the haplogroups of each site.
writeFileSync(join(dir, "samples.csv"), ["sample_id,site_id,longitude,latitude,haplogroup,depth", "S1,Beijing,116.4,39.9,A,3", "S2,Beijing,116.4,39.9,B,5", "S3,Beijing,116.4,39.9,A,", "S4,Nairobi,36.8,-1.3,C,2", "S5,Nairobi,36.8,-1.3,C,4", "S6,Lima,-77,-12,B,1", "S7,Lima,-77,-12,A,1", "S8,Lima,-77,-12,B,7"].join("\n") + "\n");
await openTreeFile(page, join(dir, "tree.nwk"));
await page.waitForFunction(() => window.taijitree.tree?.n === 8);
await page.click("#figAddMenu");
await page.click("#figAddMap");
await page.waitForFunction(() => window.taijitreeGui.figure.panels[1]?.app.layerData().result);
const gui = "window.taijitreeGui";

// ---- Stage 1: one dataset, imported once, read by both panels ----
await page.setInputFiles("#dvImportFile", join(dir, "samples.csv"));
await page.waitForFunction(() => window.taijitreeGui.hub.list().some((d) => d.fileName === "samples.csv"));
const ds = await page.evaluate(() => window.taijitreeGui.hub.list().find((d) => d.fileName === "samples.csv").id);
await page.selectOption("#mapDataset", ds);
await page.waitForFunction((ds) => window.taijitreeGui.figure.panels[1].app.layer()?.source?.dataset === ds, ds);
const tree = await page.evaluate((ds) => {
  const g = window.taijitreeGui;
  const a = g.figure.panels[0].app;
  const local = [...a.extraData.values()].find((x) => x.hub === ds).id;
  a.joinTable(local, { treeBy: "label", dataBy: "sample_id", join: "left" });
  const layer = a.addLayer("tip_points", { size: 3 });
  a.setColorBy(layer.id, { data: local, field: "haplogroup" });
  return { local, layer: layer.id, legend: a.legends.find((l) => l.keys?.includes(layer.id))?.items.map((i) => [i.label, i.rgba.slice(0, 3).join()]) };
}, ds);
assert.equal(tree.local, ds, "树画板以数据集 id 引用同一张表");
assert.deepEqual(tree.legend.map((x) => x[0]), ["A", "B", "C"]);
const counts = await page.evaluate(() => window.taijitreeGui.figure.panels[1].app.sites.map((s) => [s.id, s.n, Object.fromEntries(s.counts)]));
assert.deepEqual(counts, [["Beijing", 3, { A: 2, B: 1 }], ["Nairobi", 2, { C: 2 }], ["Lima", 3, { B: 2, A: 1 }]], "饼图频数来自原始样本");
assert.equal(await page.evaluate(() => window.taijitreeGui.hub.list().filter((d) => d.fileName === "samples.csv").length), 1);
// Switching panels shows each panel's settings without touching the other's.
await page.evaluate(() => window.taijitreeGui.figure.setActive(0));
assert.equal(await page.evaluate(() => document.getElementById("mapData").hidden), true);
await page.evaluate(() => window.taijitreeGui.figure.setActive(1));
assert.equal(await page.evaluate(() => document.getElementById("mapData").hidden), false);
assert.equal(await page.evaluate(() => document.getElementById("figCurrent").textContent), "当前编辑：地图 2");

// ---- Stage 3: pie colours edited per category in the colour editor (a pie layer over the point layer) ----
const useLayer = (id) => page.click(`#mapLayerList li[data-id="${id}"] .layer-name`);
await page.selectOption("#mapLayerAdd", "pie");
await page.waitForFunction(() => window.taijitreeGui.figure.panels[1].app.layer()?.type === "pie");
assert.equal(await page.evaluate(() => window.taijitreeGui.figure.panels[1].app.activeLayer), "layer2");
await page.selectOption("#mapPalette", "__edit");
await page.waitForSelector(".pal-edit:not([hidden]) .pe-row");
const rows = await page.$$eval(".pal-edit .pe-row .pe-name", (els) => els.map((e) => e.textContent));
assert.deepEqual(rows.filter((r) => ["A", "B", "C"].includes(r)), ["A", "B", "C"], "编辑器按分类列出颜色");
const hexInput = (await page.$$(".pal-edit .pe-row .pe-hex"))[rows.indexOf("A")];
await hexInput.fill("#FF0000");
await page.waitForFunction(() => window.taijitreeGui.figure.panels[1].app.layer().symbol.palette?.A === "#FF0000");
await page.keyboard.press("Escape");
const pie = await page.evaluate(() => {
  const m = window.taijitreeGui.figure.panels[1].app;
  const mk = m.layerMarks("layer2");
  return { slices: mk.fills.map((f) => f.slices.map((s) => [s[0], s[2]])), legend: mk.legends[0].items.map((i) => [i.label, i.rgba.slice(0, 3).join()]) };
});
assert.deepEqual(pie.slices[0][0], ["A", "#FF0000"]);
assert.deepEqual(pie.legend[0], ["A", "255,0,0"], "图例与图形同步");
assert.notEqual(pie.legend[1][1], "255,0,0");
const treeAfter = await page.evaluate((layer) => window.taijitreeGui.figure.panels[0].app.legends.find((l) => l.keys?.includes(layer)).items.map((i) => [i.label, i.rgba.slice(0, 3).join()]), tree.layer);
assert.deepEqual(treeAfter, tree.legend, "修改地图配色不改变树画板");
// The slice is drawn in the new colour: a pixel just inside the top of the Nairobi pie (all C) and of Beijing (A first).
const px = await page.evaluate(() => {
  const m = window.taijitreeGui.figure.panels[1].app;
  m.renderNow();
  const ctx = m.canvas.getContext("2d");
  const dpr = m.canvas.width / m.size.w;
  m.updateLayer("layer1", { visible: false });
  m.renderNow();
  const mk = m.layerMarks("layer2");
  const i = mk.sites.findIndex((s) => s.id === "Beijing");
  const [x, y] = m.anchor(m.siteIndex("Beijing"));
  const r = mk.radii[i];
  const out = Array.from(ctx.getImageData(Math.round((x + r * 0.3) * dpr), Math.round((y - r * 0.6) * dpr), 1, 1).data).slice(0, 3);
  m.updateLayer("layer1", { visible: true });
  return out;
});
assert.ok(px[0] > 200 && px[1] < 90 && px[2] < 90, `北京饼图 A 扇区为红色 ${px}`);

// Layers keep their own settings: the point layer (below) colours by value while the pie keeps its colours.
await useLayer("layer1");
await page.selectOption("#mapColorBy", "value");
assert.equal(await page.evaluate(() => document.getElementById("mapValuePaletteRow").hidden), false);
await page.evaluate(() => document.getElementById("mapValue").value);
await page.selectOption("#mapValue", "depth");
await page.selectOption("#mapColorBy", "value");
await page.selectOption("#mapValueStat", "max");
const point = await page.evaluate(() => {
  const m = window.taijitreeGui.figure.panels[1].app;
  return { colorBy: m.layer().symbol.colorBy, values: m.layerData().result.sites.map((s) => s.value), legend: m.layerMarks("layer1").legends.map((l) => l.kind), paletteRow: document.getElementById("mapPaletteRow").hidden };
});
assert.deepEqual(point, { colorBy: "value", values: [5, 4, 7], legend: ["continuous"], paletteRow: true }, "散点按数值着色，只显示连续色板");
await useLayer("layer2");
assert.equal(await page.evaluate(() => window.taijitreeGui.figure.panels[1].app.layer().symbol.palette.A), "#FF0000", "饼图图层的配色保留");
assert.equal(await page.evaluate(() => document.getElementById("mapColorByRow").hidden), true, "饼图不显示颜色映射方式");
await useLayer("layer1");
assert.equal(await page.evaluate(() => window.taijitreeGui.figure.panels[1].app.layer().symbol.colorBy), "value", "散点图层的映射保留");
await page.selectOption("#mapLayerAdd", "bubble");
await page.waitForFunction(() => window.taijitreeGui.figure.panels[1].app.layer()?.type === "bubble");
await page.selectOption("#mapSizeBy", "value");
const bubble = await page.evaluate(() => {
  const m = window.taijitreeGui.figure.panels[1].app;
  const mk = m.layerMarks(m.activeLayer);
  return { sizes: mk.radii.map((r) => Math.round(r * 1000) / 1000), max: mk.radii.reduce((a, b) => Math.max(a, b), 0), legend: mk.legends.find((l) => l.kind === "size").items.map((i) => i.label) };
});
assert.ok(Math.abs(bubble.sizes[0] ** 2 / bubble.max ** 2 - 5 / 7) < 1e-3, "气泡面积与数值成正比");
assert.deepEqual(bubble.legend, ["2", "4", "7"]);
await useLayer("layer2");

// Shared colours: the map takes the tree mapping's colours; an edit on the map changes the tree mapping.
const shareValue = await page.evaluate(() => [...document.getElementById("mapShare").options].map((o) => o.value).find((v) => v));
await page.selectOption("#mapShare", shareValue);
const shared = await page.evaluate((layer) => {
  const g = window.taijitreeGui;
  const m = g.figure.panels[1].app;
  const t = g.figure.panels[0].app.legends.find((l) => l.keys?.includes(layer)).items.map((i) => [i.label, i.rgba.slice(0, 3).join()]);
  return { tree: t, map: m.layerMarks("layer2").legends[0].items.map((i) => [i.label, i.rgba.slice(0, 3).join()]) };
}, tree.layer);
assert.deepEqual(shared.map, shared.tree, "共享配色时地图与树颜色一致");
await page.evaluate(() => {
  const sel = document.getElementById("mapPalette");
  sel.value = "Set2";
  sel.dispatchEvent(new Event("change"));
});
await page.waitForTimeout(100);
const sharedAfter = await page.evaluate((layer) => {
  const g = window.taijitreeGui;
  return { spec: g.figure.panels[0].app.layers.find((l) => l.id === layer).params.colorBy.palette, map: g.figure.panels[1].app.layerMarks("layer2").legends[0].items.map((i) => i.rgba.slice(0, 3).join()), tree: g.figure.panels[0].app.legends.find((l) => l.keys?.includes(layer)).items.map((i) => i.rgba.slice(0, 3).join()) };
}, tree.layer);
assert.equal(sharedAfter.spec, "Set2", "共享时改色板作用于树的映射");
assert.deepEqual(sharedAfter.map, sharedAfter.tree);
await page.selectOption("#mapShare", "");
assert.equal(await page.evaluate(() => window.taijitreeGui.figure.panels[1].app.layer().symbol.palette.A), "#FF0000", "取消共享后恢复地图自己的配色");

// ---- Data centre: datasets, uses, rename, removal asks first ----
await page.click("#toggleData");
await page.click("#dvTabExtra");
await page.evaluate((ds) => window.taijitreeViewer.select(ds), ds);
const uses = await page.$$eval("#dvUses li", (els) => els.map((e) => e.textContent));
assert.ok(uses.some((u) => u.startsWith("树 1")) && uses.some((u) => u.startsWith("地图 2")), `使用情况列出两个画板：${uses.join(" | ")}`);
await page.evaluate(() => (document.getElementById("dvAdvanced").open = true));
await page.fill("#dvName", "采样表");
await page.dispatchEvent("#dvName", "change");
assert.equal(await page.evaluate((ds) => window.taijitreeGui.hub.label(ds), ds), "采样表");
assert.ok(await page.evaluate(() => [...document.getElementById("mapDataset").options].some((o) => o.textContent === "采样表")), "改名同步到地图数据选择");
await page.click("#dvPicker");
await page.click(`.dv-menu [data-remove="${ds}"]`);
await page.waitForSelector("#dataDlg:not([hidden])");
const dlg = await page.$$eval("#dataDlgList li", (els) => els.map((e) => e.textContent));
assert.ok(dlg.length >= 2, `移除前列出依赖：${dlg.join(" | ")}`);
await page.click("#dataDlgCancel");
assert.ok(await page.evaluate((ds) => window.taijitreeGui.hub.has(ds), ds), "取消后数据集保留");
await page.click("#dvTabLinks");
assert.ok(await page.$eval("#dvLinks", (e) => e.textContent.length > 0));
await page.click("#dvClose");

// ---- Links: the same dataset is the relation table (sample_id → site_id) ----
await page.selectOption("#figLinkData", ds);
await page.waitForFunction(() => window.taijitreeGui.figure.link?.match);
await page.selectOption("#figLinkFrom", "sample_id");
await page.selectOption("#figLinkTo", "site_id");
assert.equal(await page.evaluate(() => window.taijitreeGui.figure.link.match.from.length), 8);

// ---- Stage 4: legends ----
await page.click("#gh-mapLegend");
await page.selectOption("#mapLegendPos", "right");
await page.fill("#mapLegendText", "14");
await page.dispatchEvent("#mapLegendText", "change");
await page.fill("#mapLegendNcol", "2");
await page.dispatchEvent("#mapLegendNcol", "change");
const outside = await page.evaluate(() => {
  const m = window.taijitreeGui.figure.panels[1].app;
  m.renderNow();
  return { frame: m.view.w, panel: m.size.w, box: m.legendBox };
});
assert.ok(outside.frame < outside.panel - 20 && outside.box.x >= outside.frame, "图例在地图外侧，地图让出空间");
const titleInput = await page.$('#mapLegendList input[type=text][data-field="size"]');
await titleInput.fill("sample count");
await titleInput.dispatchEvent("change");
assert.equal(await page.evaluate(() => window.taijitreeGui.figure.panels[1].app.layerMarks("layer2").legends.find((l) => l.field === "size").title), "sample count");
// Drag the tree legend? The map legend moves by a share of the panel.
await page.selectOption("#mapLegendPos", "topleft");
const before = await page.evaluate(() => {
  const m = window.taijitreeGui.figure.panels[1].app;
  m.renderNow();
  return m.legendBox;
});
const r1 = await page.evaluate(() => window.taijitreeGui.figure.rects[1]);
const stage = await page.$eval("#stage", (e) => e.getBoundingClientRect().toJSON());
await page.mouse.move(stage.x + r1.x + before.x + 10, stage.y + r1.y + before.y + 10);
await page.mouse.down();
await page.mouse.move(stage.x + r1.x + before.x + 70, stage.y + r1.y + before.y + 50, { steps: 5 });
await page.mouse.up();
const after = await page.evaluate(() => {
  const m = window.taijitreeGui.figure.panels[1].app;
  m.renderNow();
  return { box: m.legendBox, rel: m.legend.relative };
});
assert.ok(Math.abs(after.box.x - before.x - 60) < 2 && Math.abs(after.box.y - before.y - 40) < 2, `拖动图例改变位置 ${JSON.stringify([before, after])}`);
assert.ok(after.rel && after.rel[0] > 0, "位置以画板比例保存");

// Figure legend area: the panels give up the room on the right; categorical legends of the same title and colours merge.
await page.selectOption("#mapShare", shareValue);
await page.selectOption("#figLegendArea", "right");
await page.check("#figLegendMerge");
const area = await page.evaluate(() => {
  const f = window.taijitreeGui.figure;
  const list = f.figureLegends();
  return { list: list.map((l) => [l.title, l.items?.map((i) => [i.label, i.rgba])]), right: f.rects[1].x + f.rects[1].w, W: document.getElementById("stage").clientWidth, titles: list.map((l) => l.title), external: f.panels[1].app.external && f.panels[0].app.legendExternal };
});
assert.ok(area.right < area.W - 40, "统一图例区域占用图的右侧");
assert.equal(area.titles.filter((x) => x === "haplogroup").length, 1, `相同分类的图例合并：${JSON.stringify(area.list)}`);
assert.ok(area.external);
await page.waitForTimeout(150);
await page.screenshot({ path: join(dir, "figure-legends.png") });

// ---- Stage 7.3: exports keep the legend sizes of the screen ----
async function exportFile(button, name) {
  await page.click("#exportMenu");
  const [dl] = await Promise.all([page.waitForEvent("download"), page.click(button)]);
  const path = join(dir, name);
  await dl.saveAs(path);
  return path;
}
await page.selectOption("#figLegendArea", "panels");
await page.selectOption("#mapLegendPos", "topright");
const svg = readFileSync(await exportFile("#exportSvg", "figure.svg"), "utf8");
const sizeOf = (label) => Number(new RegExp(`font-size="([\\d.]+)"[^>]*>${label}</text>`).exec(svg)?.[1] ?? NaN);
assert.ok(Math.abs(sizeOf("Lima") - 14 * 96 / 72) < 0.01 || Math.abs(sizeOf("A") - 14 * 96 / 72) < 0.01 || svg.includes(`font-size="${(14 * 96 / 72).toFixed(2)}"`) || svg.includes('font-size="18.67"') || svg.includes('font-size="18.6667"'), "SVG 图例文字为设置的 14 pt");
assert.ok(svg.includes(">sample count</text>"), "SVG 含图例标题");
const pdf = await exportFile("#exportPdf", "figure.pdf");
const pdfText = execFileSync("pdftotext", [pdf, "-"], { encoding: "utf8" });
for (const s of ["haplogroup", "S1", "A", "C"]) assert.ok(pdfText.includes(s), `PDF 含 ${s}`);
execFileSync("pdftoppm", ["-png", "-r", "96", "-singlefile", pdf, join(dir, "figure-pdf")]);
// The PDF at 96 dpi has the CSS pixels of the figure: the pies and the land are where they are on screen.
execFileSync("pdftoppm", ["-r", "96", "-singlefile", pdf, join(dir, "figure-ppm")]);
const ppm = readFileSync(join(dir, "figure-ppm.ppm"));
const head = ppm.toString("latin1", 0, 40).split(/\s+/);
const [pw, , ] = [Number(head[1]), Number(head[2])];
const offset = ppm.indexOf("\n255\n") + 5;
const pixel = (x, y) => [0, 1, 2].map((k) => ppm[offset + (Math.round(y) * pw + Math.round(x)) * 3 + k]);
const onScreen = await page.evaluate(() => {
  const f = window.taijitreeGui.figure;
  const m = f.panels[1].app;
  const i = m.sites.findIndex((s) => s.id === "Nairobi");
  const [x, y] = m.anchor(i);
  m.renderNow();
  const dpr = m.canvas.width / m.size.w;
  const at = (px, py) => Array.from(m.canvas.getContext("2d").getImageData(Math.round(px * dpr), Math.round(py * dpr), 1, 1).data).slice(0, 3);
  return { x: x + f.rects[1].x, y: y + f.rects[1].y, rgb: at(x, y), land: [x + f.rects[1].x + 5, y + f.rects[1].y + 45], landRgb: at(x + 5, y + 45) };
});
const close = (a, b) => a.every((v, k) => Math.abs(v - b[k]) <= 6);
assert.ok(close(pixel(onScreen.x, onScreen.y), onScreen.rgb), `PDF 中内罗毕饼图与屏幕同色同位 ${pixel(onScreen.x, onScreen.y)} / ${onScreen.rgb}`);
assert.ok(close(pixel(...onScreen.land), onScreen.landRgb), `PDF 中陆地与屏幕一致 ${pixel(...onScreen.land)} / ${onScreen.landRgb}`);
const png = await exportFile("#exportPng", "figure.png");
assert.ok(readFileSync(png).length > 10000);

// ---- Stage 7.1: project round trip ----
const state = () => page.evaluate(() => {
  const g = window.taijitreeGui;
  const f = g.figure;
  const m = f.panels[1].app;
  return { figure: f.figure, datasets: g.hub.list().map((d) => [d.id, d.label]), layers: m.layers, active: m.activeLayer, legend: m.legend, link: { dataset: f.link.dataset, from: f.link.fromCol, to: f.link.toCol }, treeLocal: [...f.panels[0].app.extraData.values()].map((x) => [x.id, x.hub]) };
});
const saved = await state();
const [dl] = await Promise.all([page.waitForEvent("download"), page.evaluate(() => window.taijitreeGui.exportProject())]);
await dl.saveAs(join(dir, "fig.taijitree.gz"));
await page.evaluate(() => window.taijitreeGui.figure.removePanel());
await page.setInputFiles("#projectFile", join(dir, "fig.taijitree.gz"));
await page.waitForFunction(() => !document.getElementById("projectDlg").hidden || window.taijitreeGui.figure.count === 2, null, { timeout: 10000 });
if (await page.evaluate(() => !document.getElementById("projectDlg").hidden)) await page.click("#projectDlgDiscard");
await page.waitForFunction(() => window.taijitreeGui.figure.count === 2 && window.taijitreeGui.figure.link?.match);
assert.deepEqual(await state(), saved, "项目恢复数据集、映射、配色、图例与连线");

// ---- Stage 7.2: R code round trip (Studio → R → Studio) ----
await page.evaluate(() => window.taijitreeGui.figure.setActive(1));
await page.selectOption("#mapShare", "");
const ownPalette = await page.evaluate(() => window.taijitreeGui.figure.panels[1].app.layer("layer2").symbol.palette);
await page.click("#codeToggle");
await page.waitForFunction(() => document.getElementById("codeText").textContent.includes("add_map_panel"));
const code = await page.evaluate(() => document.getElementById("codeText").textContent);
for (const s of ['samples <- readr::read_csv("samples.csv"', "add_map_panel(samples,", 'palette = c(A = "#FF0000"', "legend_text_size = 14", "legend_ncol = 2", 'legend_titles = list(size = "sample count")', "add_panel_links(samples,"]) assert.ok(code.includes(s), `代码含 ${s}\n${code}`);
assert.equal(code.match(/read_csv\("samples\.csv"/g).length, 1, "同一数据集只读取一次");
writeFileSync(join(dir, "fig.R"), code.replace(/^library\(taijitree\)$/m, `devtools::load_all(${JSON.stringify(join(root, ".."))}, quiet = TRUE)`).replace(/\n$/, ` |>\n  save_plot("from-studio.pdf")\n`));
execFileSync("Rscript", ["fig.R"], { cwd: dir, stdio: "ignore" });
const rText = execFileSync("pdftotext", [join(dir, "from-studio.pdf"), "-"], { encoding: "utf8" });
for (const s of ["haplogroup", "sample count", "S1"]) assert.ok(rText.includes(s), `R 绘制的 PDF 含 ${s}`);
execFileSync("pdftoppm", ["-png", "-r", "96", "-singlefile", join(dir, "from-studio.pdf"), join(dir, "from-studio")]);
// The same code applied in Studio rebuilds the figure.
await page.evaluate(() => {
  const g = window.taijitreeGui;
  g.figure.panels[1].app.setLayerSymbol("layer2", { palette: null });
  g.figure.setLegendArea({ legend: "bottom" });
});
await page.evaluate((code) => window.taijitreeGui.editCode(code), code);
await page.click("#codeApply");
await page.waitForFunction(() => !document.getElementById("projectDlg").hidden || window.taijitreeGui.figure.panels[1]?.app.layer?.("layer2")?.symbol.palette?.A === "#FF0000", null, { timeout: 10000 });
if (await page.evaluate(() => !document.getElementById("projectDlg").hidden)) await page.click("#projectDlgDiscard");
await page.waitForFunction(() => window.taijitreeGui.figure.panels[1]?.app.layer?.("layer2")?.symbol.palette?.A === "#FF0000" && window.taijitreeGui.figure.link?.match, null, { timeout: 15000 });
const back = await page.evaluate(() => {
  const f = window.taijitreeGui.figure;
  const m = f.panels[1].app;
  return { figure: f.figure.legend, layers: m.layers.map((l) => [l.id, l.type]), palette: m.layer("layer2").symbol.palette, legend: { pos: m.legend.position, text: m.legend.textSize, ncol: m.legend.ncol, titles: m.layer("layer2").legend.titles }, links: f.link.match.from.length, counts: m.layerData("layer2").result.sites.map((s) => s.n) };
});
assert.deepEqual(back, { figure: "panels", layers: [["layer3", "bubble"], ["layer2", "pie"], ["layer1", "point"]], palette: ownPalette, legend: { pos: "topright", text: 14, ncol: 2, titles: { size: "sample count" } }, links: 8, counts: [3, 2, 3] }, "R 代码导入后恢复同样的图");
// Unsupported R in a figure script is an error, never dropped.
await page.evaluate((code) => window.taijitreeGui.editCode(code.replace("add_map_panel(samples,", "add_map_panel(samples, shape_by = \"x\",")), code);
await page.click("#codeApply");
await page.waitForFunction(() => !document.getElementById("codeError").hidden && document.getElementById("codeError").textContent.includes("shape_by"));
await page.evaluate(() => window.taijitreeGui.cancelCode());

// ---- R → Studio: a figure built in R opens with its colours, statistics and legend ----
writeFileSync(join(dir, "r.R"), `
devtools::load_all(${JSON.stringify(join(root, ".."))}, quiet = TRUE)
samples <- utils::read.csv("samples.csv")
p <- taijitree(ape::read.tree("tree.nwk"), verbose = FALSE) |> add_rectangular_tree() |> add_tip_labels()
fig <- taijifigure(legend = "bottom", merge_legends = TRUE) |> add_tree_panel(p) |>
  add_map_panel(samples, longitude = "longitude", latitude = "latitude", site = "site_id", sample = "sample_id",
                category = "haplogroup", value = "depth", value_stat = "sum", glyph = "bubble", color_by = "category",
                size_by = "value", palette = c(B = "#00FF00"), min_size = 2, legend_position = "bottomleft") |>
  add_panel_links(samples, from = "tree1", from_id = "sample_id", to = "map1", to_id = "site_id")
export_studio_project(fig, "r.taijitree.gz")
save_plot(fig, "r.pdf")
`);
execFileSync("Rscript", ["r.R"], { cwd: dir, stdio: "ignore" });
await page.setInputFiles("#projectFile", join(dir, "r.taijitree.gz"));
await page.waitForFunction(() => !document.getElementById("projectDlg").hidden || window.taijitreeGui.figure.figure.legend === "bottom", null, { timeout: 10000 });
if (await page.evaluate(() => !document.getElementById("projectDlg").hidden)) await page.click("#projectDlgDiscard");
await page.waitForFunction(() => window.taijitreeGui.figure.figure.legend === "bottom" && window.taijitreeGui.figure.link?.match);
const fromR = await page.evaluate(() => {
  const g = window.taijitreeGui;
  const f = g.figure;
  const m = f.panels[1].app;
  return { datasets: g.hub.list().length, shared: f.link.dataset === m.layer().source.dataset, glyph: m.layer().type, sym: [m.layer().symbol.colorBy, m.layer().symbol.sizeBy, m.layer().symbol.minSize, m.layer().symbol.palette], values: m.layerData().result.sites.map((s) => s.value), legend: m.legend.position, merge: f.figure.mergeLegends };
});
assert.deepEqual(fromR, { datasets: 1, shared: true, glyph: "bubble", sym: ["category", "value", 2, { B: "#00FF00" }], values: [8, 6, 9], legend: "bottomleft", merge: true }, "R 构建的图在 Studio 中恢复");
execFileSync("pdftoppm", ["-png", "-r", "96", "-singlefile", join(dir, "r.pdf"), join(dir, "r-pdf")]);
await page.waitForTimeout(200);
await page.screenshot({ path: join(dir, "from-r.png") });

assert.deepEqual(errors, [], errors.join("\n"));
console.log("e2e-map-mapping: ok", dir);
await browser.close();
