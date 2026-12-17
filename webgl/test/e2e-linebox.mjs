// Peripheral tip connect line and peripheral boxplot: GUI adding, import (long table, raw values, precomputed five-number summaries), mapping and parameters, track sharing and conflicts,
// all layouts, zoom and collapse, SVG / PDF export, config round trip, and layer-by-layer agreement after rerunning the generated R code in R.
import { chromium } from "playwright-core";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import assert from "node:assert/strict";
import { openGroups, addLayer, selectLayer, useData } from "./gui.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const repo = join(root, "..");
const shots = join(root, "screenshots");
mkdirSync(shots, { recursive: true });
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
const page = await browser.newPage({ viewport: { width: 1360, height: 900 }, locale: "zh-CN", acceptDownloads: true });
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));
page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
await page.goto((pathToFileURL(join(root, "index.html")).href + "?legacyFixture"));
await page.waitForFunction(() => window.taijitree?.layers?.some((l) => l.type === "extra_point"), null, { timeout: 60000 });
const dir = mkdtempSync(join(tmpdir(), "tt-linebox-"));
const frames = () => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
const code = () => page.evaluate(() => document.getElementById("codeBody").textContent);

// Keep the demo tree and its joined data; drop the demo's outer layers so tracks start from 1.
await page.evaluate(() => {
  const a = window.taijitree;
  for (const l of a.layers.filter((l) => l.type.startsWith("extra_") || l.type === "node_pie")) a.removeLayer(l.id);
  a.setLayout("circular");
});
await frames();
const names = await page.evaluate(() => {
  const t = window.taijitree.tree;
  return Array.from({ length: t.n }, (_, v) => t.labelText.slice(t.labelOff[v], t.labelOff[v + 1]));
});
const state = () =>
  page.evaluate(() => {
    const a = window.taijitree;
    return a.layers
      .filter((l) => l.type === "extra_line" || l.type === "extra_boxplot" || l.type === "extra_point" || l.type === "extra_heatmap")
      .map((l) => {
        const b = a.built.get(l.id);
        const segs = (b?.draws ?? []).filter((d) => !d.grid && d.lines).reduce((n, d) => n + d.verts.length / 4, 0);
        return { id: l.id, type: l.type, error: b?.error?.code ?? null, track: b?.track ?? null, limits: b?.limits ?? null, segs, paths: b?.paths?.length ?? 0, boxes: b?.fill?.cells.length ?? 0, outliers: b?.group?.count ?? 0, warnings: (b?.warnings ?? []).map((w) => w.code) };
      });
  });
const of = (s, id) => s.find((x) => x.id === id);

// 1. Line: by default the first numeric column of the first table (the tree has no data of its own); change line type, missing value handling and closing.
await openGroups(page, "layers");
const line = await addLayer(page, "extra_line");
await page.waitForSelector("#grp-extraLine:not([hidden])");
let s = await state();
assert.equal(of(s, line).error, null, JSON.stringify(s));
assert.equal(of(s, line).track, 1);
assert.ok(of(s, line).segs > 100, "the line is drawn");
const value = await page.evaluate((x) => window.taijitree.layers.find((l) => l.id === x).params.value, line);
assert.match(await code(), new RegExp(`add_extra_tip_connect_line\\(value = ${value}, data = extra_data\\w*, by = "node"\\)`));
await page.check("#extraLine-closed");
await frames();
const closedSegs = of(await state(), line).segs;
assert.ok(closedSegs > of(s, line).segs, "closing adds the arc back to the first tip");
assert.match(await code(), /closed = TRUE/);
await page.selectOption("#extraLine-linetype", "dashed");
await frames();
s = await state();
assert.equal(of(s, line).segs, 0);
assert.ok(of(s, line).paths >= 1, "dashed lines are stroked on the canvas");
assert.match(await code(), /linetype = "dashed"/);
await page.selectOption("#extraLine-linetype", "solid");
await page.evaluate(() => window.taijitree.setLayout("fan"));
await frames();
s = await state();
assert.ok(of(s, line).warnings.includes("notClosed"));
assert.match(await page.evaluate(() => document.getElementById("extraLine-status").textContent), /首尾闭合只用于环形与径向布局/);
await page.evaluate(() => window.taijitree.setLayout("circular"));
await frames();

// Grouped line: import a long table, group and colour by metric, and share a track with scatter points.
const longCsv = ["label,metric,v", ...names.flatMap((n, i) => [`${n},gc,${(0.3 + ((i * 37) % 30) / 100).toFixed(2)}`, ...(i % 11 === 3 ? [] : [`${n},at,${(0.2 + ((i * 17) % 25) / 100).toFixed(2)}`])])].join("\n");
writeFileSync(join(dir, "metrics.csv"), longCsv);
const line2 = await addLayer(page, "extra_line");
await page.waitForSelector("#grp-extraLine:not([hidden])");
await useData(page, "#extraLine-data", join(dir, "metrics.csv"));
await page.waitForFunction((x) => window.taijitree.layers.find((l) => l.id === x).params.data != null, line2);
await page.selectOption("#extraLine-value", "v");
await page.selectOption("#extraLine-group", "metric");
await page.selectOption("#extraLine-colorField-mode", "field");
await page.selectOption("#extraLine-colorField", "metric");
await page.selectOption("#extraLine-palette", "metro");
await frames();
s = await state();
assert.equal(of(s, line2).error, null, JSON.stringify(of(s, line2)));
assert.equal(of(s, line2).track, 2);
assert.match(await code(), /add_extra_tip_connect_line\(value = v, data = extra_data\w*, by = "label", group = metric, color = metric, palette = "metro"\)/);
const legend = await page.evaluate(() => window.taijitree.legends.filter((l) => l.extra).map((l) => [l.title, l.items?.map((i) => i.label)]));
assert.deepEqual(legend.find((l) => l[0] === "metric"), ["metric", ["at", "gc"]]);
const point = await addLayer(page, "extra_point");
await page.fill("#extraPoint-track", "2");
await page.press("#extraPoint-track", "Enter");
await frames();
s = await state();
assert.equal(of(s, point).error, null);
assert.deepEqual(of(s, point).limits, of(s, line2).limits, "line and points share one value scale");

// 2. Boxplot: raw long table, fill by group with line colour following the fill; outliers.
const rawCsv = ["label,y,grp", ...names.flatMap((n, i) => Array.from({ length: 6 }, (_, k) => `${n},${(Math.sin(i * 7 + k * 3) * 2 + (k === 5 && i % 9 === 0 ? 9 : 0)).toFixed(3)},${i % 3 ? "A" : "B"}`))].join("\n");
writeFileSync(join(dir, "raw.csv"), rawCsv);
const box = await addLayer(page, "extra_boxplot");
await page.waitForSelector("#grp-extraBoxplot:not([hidden])");
await useData(page, "#extraBoxplot-data", join(dir, "raw.csv"));
await page.waitForFunction((x) => window.taijitree.layers.find((l) => l.id === x).params.data != null, box);
await page.selectOption("#extraBoxplot-value", "y");
await page.selectOption("#extraBoxplot-fillField-mode", "field");
await page.selectOption("#extraBoxplot-fillField", "grp");
await page.check("#extraBoxplot-linked");
await page.fill("#extraBoxplot-alpha", "0.4");
await page.press("#extraBoxplot-alpha", "Enter");
await frames();
s = await state();
assert.equal(of(s, box).error, null, JSON.stringify(of(s, box)));
assert.equal(of(s, box).boxes, names.length);
assert.ok(of(s, box).outliers >= 10, `outliers drawn (${of(s, box).outliers})`);
assert.match(await code(), /add_extra_boxplot\(value = y, data = extra_data\w*, by = "label", fill = grp, color = grp, alpha = 0\.4\)/);
await page.screenshot({ path: join(shots, "linebox-circular.png") });

// Precomputed five numbers: switch data and mode, mapping guessed from column names; outliers come only from the outliers column.
const fiveCsv = ["label,lo,q1,med,q3,hi,out", ...names.map((n, i) => `${n},-2,-1,${((i % 7) / 10).toFixed(1)},1,2,${i === 0 ? "3.5;-3" : ""}`)].join("\n");
writeFileSync(join(dir, "five.csv"), fiveCsv);
const box2 = await addLayer(page, "extra_boxplot");
await useData(page, "#extraBoxplot-data", join(dir, "five.csv"));
await page.waitForFunction((x) => window.taijitree.layers.find((l) => l.id === x).params.data != null, box2);
await page.selectOption("#extraBoxplot-mode", "stats");
await frames();
let st = await page.evaluate((x) => window.taijitree.layers.find((l) => l.id === x).params.stats, box2);
assert.deepEqual(st, { ymin: "lo", lower: "q1", middle: "med", upper: "q3", ymax: "hi" });
s = await state();
assert.equal(of(s, box2).error, null, JSON.stringify(of(s, box2)));
assert.equal(of(s, box2).outliers, 0, "no outliers are invented");
await page.selectOption("#extraBoxplot-stats-outliers", "out");
await frames();
assert.equal(of(await state(), box2).outliers, 2);
assert.match(await code(), /add_extra_boxplot\(data = extra_data\w*, by = "label", stats = c\(ymin = "lo", lower = "q1", middle = "med", upper = "q3", ymax = "hi", outliers = "out"\)\)/);
// Five numbers in the wrong order give an error and no code.
await page.selectOption("#extraBoxplot-stats-lower", "hi");
await frames();
assert.equal(of(await state(), box2).error, "statsOrder");
assert.doesNotMatch(await code(), /outliers = "out"/);
await page.selectOption("#extraBoxplot-stats-lower", "q1");
await frames();
assert.equal(of(await state(), box2).error, null);

// Track conflict: boxplot and heatmap sharing a track give an error.
const heat = await addLayer(page, "extra_heatmap");
await page.fill("#extraHeatmap-track", "2");
await page.press("#extraHeatmap-track", "Enter");
await frames();
assert.equal(of(await state(), heat).error, null);
assert.match(await page.locator("#extraHeatmap-status").textContent(), /共用轨道/);
assert.equal(await page.evaluate(id => window.taijitree.layers.find(l => l.id === id).params.track, heat), null);
await page.evaluate(id => window.taijitree.setLayerParams(id, {track: 2}), heat);
assert.equal(of(await state(), heat).error, "trackShare");
await page.evaluate((x) => window.taijitree.removeLayer(x), heat);
await frames();

// 3. Layouts: the 7 layouts with an outer edge are drawn, ape gives a hint.
for (const layout of ["rectangular", "slanted", "dendrogram", "circular", "fan", "radial", "ape", "inward_circular"]) {
  await page.evaluate((l) => window.taijitree.setLayout(l), layout);
  await frames();
  s = await state();
  const ok = layout !== "ape";
  for (const x of s) assert.equal(x.error, ok ? null : "layout", `${layout} ${x.type}`);
  if (ok) assert.equal(of(s, box).boxes, names.length, layout);
  await page.screenshot({ path: join(shots, `linebox-${layout}.png`) });
}
await page.evaluate(() => window.taijitree.setLayout("circular"));
await frames();

// 4. Zoom and pan do not rebuild; collapsing reduces boxes and line vertices, expanding restores them.
await page.evaluate((x) => (window.taijitree.__fill = window.taijitree.built.get(x).fill), box);
await page.mouse.move(700, 450);
await page.mouse.wheel(0, -500);
await page.mouse.down();
await page.mouse.move(650, 420);
await page.mouse.up();
await frames();
assert.equal(await page.evaluate((x) => window.taijitree.built.get(x).fill === window.taijitree.__fill, box), true);
const clade = await page.evaluate(() => {
  const a = window.taijitree;
  for (let v = a.tree.n + 1; v < a.tree.N; v++) if (a.tree.tipCount[v] >= 4 && a.tree.tipCount[v] <= 10) return v;
  return -1;
});
const before = await state();
await page.evaluate((v) => window.taijitree.toggleCollapse(v), clade);
await frames();
const hiddenTips = await page.evaluate((v) => window.taijitree.tree.tipCount[v], clade);
s = await state();
assert.equal(of(s, box).boxes, names.length - hiddenTips);
assert.ok(of(s, line).segs > 0 && !of(s, line).error && of(before, line).segs > 0);
await page.evaluate((v) => window.taijitree.toggleCollapse(v), clade);
await frames();
assert.equal(of(await state(), box).boxes, names.length);

// 5. Export: SVG / PDF / full-tree SVG contain line and box colours.
await page.evaluate(() => window.taijitree.fit());
await frames();
const saved = async (button) => {
  await page.click("#exportMenu");
  if (button === "#exportSvgFull") {
    await page.click(button);
    button = "#exportSvgFullRun";
  }
  const [dl] = await Promise.all([page.waitForEvent("download"), page.click(button)]);
  const file = join(dir, dl.suggestedFilename());
  await dl.saveAs(file);
  return file;
};
const svg = readFileSync(await saved("#exportSvg"), "utf8");
assert.match(svg, /#4682b4|#4682B4/, "line colour in the SVG");
assert.match(svg, /#4d4d4d|#4D4D4D/, "box line colour in the SVG");
assert.equal(readFileSync(await saved("#exportPdf")).subarray(0, 4).toString(), "%PDF");
const full = readFileSync(await saved("#exportSvgFull"), "utf8");
assert.match(full, /#4682b4|#4682B4/);

// 6. Config round trip.
const snap = () => page.evaluate(() => [...window.taijitree.built].filter(([, b]) => b.track).map(([id, b]) => [id, b.track, (b.draws ?? []).reduce((n, d) => n + d.verts.length, 0), b.fill?.cells.length ?? 0, b.group?.count ?? 0]));
const geo = await snap();
const cfg = await page.evaluate(() => JSON.stringify(window.taijitree.exportConfig()));
await page.evaluate((c) => {
  const a = window.taijitree;
  a.extraData = new Map([...a.extraData].filter(([id]) => id === "tip_metadata"));
  a.importConfig(JSON.parse(c));
}, cfg);
await frames();
assert.deepEqual(await snap(), geo);

// 7. R code rerun in R: track, number of segments, boxes, outliers and box colours of every line and boxplot layer agree.
await page.evaluate(() => window.taijitree.setLayout("rectangular"));
await frames();
writeFileSync(join(dir, "plot.R"), await code());
const { demoData } = await import("../src/demo.js");
writeFileSync(join(dir, "demo_metadata.csv"), demoData().csv);
const studio = await page.evaluate(() => {
  const a = window.taijitree;
  return a.layers.filter((l) => (l.type === "extra_line" || l.type === "extra_boxplot") && l.visible).map((l) => {
    const b = a.built.get(l.id);
    const hex = (r, o) => `#${[r[o], r[o + 1], r[o + 2]].map((x) => x.toString(16).padStart(2, "0")).join("").toUpperCase()}`;
    if (l.type === "extra_line") return { type: l.type, track: b.track, segs: b.draws.filter((d) => !d.grid).reduce((n, d) => n + d.verts.length / 4, 0) };
    const fills = [];
    let o = 0;
    for (const k of b.fill.cells) {
      fills.push(hex(b.fill.rgba, o * 4));
      o += k * 6;
    }
    return { type: l.type, track: b.track, boxes: b.fill.cells.length, outliers: b.group?.count ?? 0, fills: fills.sort() };
  });
});
const rOut = join(dir, "r.json");
execFileSync("Rscript", ["-e", `
suppressMessages(devtools::load_all("${repo}", quiet = TRUE))
setwd("${dir}")
src <- readLines("plot.R")
src <- src[src != "library(taijitree)"]
p <- suppressWarnings(eval(parse(text = paste(src, collapse = "\\n"))))
b <- ggplot2::ggplot_build(p$plot)
hex <- function(v) { m <- grDevices::col2rgb(v); sprintf("#%02X%02X%02X", m[1, ], m[2, ], m[3, ]) }
out <- lapply(Filter(function(l) l$type %in% c("extra_line", "extra_boxplot"), p$layers), function(l) {
  li <- l$params$layer_index
  raw <- p$plot$layers[[li[["main"]]]]$data
  if (l$type == "extra_line") return(list(type = l$type, track = l$params$track, segs = nrow(raw) - length(unique(raw$.path))))
  o <- if ("outlier" %in% names(li)) nrow(p$plot$layers[[li[["outlier"]]]]$data) else 0L
  list(type = l$type, track = l$params$track, boxes = nrow(raw), outliers = o, fills = sort(hex(b$data[[li[["main"]]]]$fill)))
})
jsonlite::write_json(out, "${rOut}", auto_unbox = TRUE, digits = NA)
`], { stdio: ["ignore", "pipe", "pipe"], timeout: 600000 });
const rres = JSON.parse(readFileSync(rOut, "utf8"));
assert.equal(rres.length, studio.length);
rres.forEach((r, i) => {
  if (Array.isArray(r.fills) || typeof r.fills === "string") r.fills = [].concat(r.fills);
  assert.deepEqual(r, studio[i], `layer ${i + 1}`);
});

assert.deepEqual(errors, []);
await browser.close();
console.log(`外围折线与箱线图 e2e 通过：折线添加、闭合、线型、fan 不闭合提示、分组着色与图例、与散点共用刻度；箱线图原始 / 预计算、离群点、顺序错误提示、轨道冲突；8 种布局；缩放不重建、折叠；SVG / PDF / 完整树导出；配置往返；R 重跑逐图层一致（${studio.length} 层）`);
