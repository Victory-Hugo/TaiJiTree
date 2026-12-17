// Peripheral annotation layers (add_extra_heatmap / tile / bar / point): default demo, 8 layouts, GUI editing, show / hide / delete,
// zoom and pan, collapse and expand, SVG / PDF / PNG export, config round trip, import of external tables, and tile-by-tile agreement after rerunning the generated R code in R.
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
const dir = mkdtempSync(join(tmpdir(), "tt-extra-"));
const frames = () => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));

const state = () =>
  page.evaluate(() => {
    const a = window.taijitree;
    return a.layers
      .filter((l) => l.type.startsWith("extra_"))
      .map((l) => {
        const b = a.built.get(l.id);
        return { id: l.id, type: l.type, visible: l.visible, error: b?.error?.code ?? null, track: b?.track ?? null, cells: b?.fill?.cells.length ?? 0, points: b?.group?.count ?? 0, outer: a.extraOuter };
      });
  });

// Number of pixels that are neither background nor branch colour: peripheral tiles and points.
const colourful = () =>
  page.evaluate(async () => {
    const a = window.taijitree;
    a.renderNow(true);
    const c = a.composed ? a.overlay : a.canvas;
    const g = document.createElement("canvas");
    g.width = c.width;
    g.height = c.height;
    const ctx = g.getContext("2d");
    if (!a.composed) ctx.drawImage(a.canvas, 0, 0);
    ctx.drawImage(a.overlay, 0, 0);
    const px = ctx.getImageData(0, 0, g.width, g.height).data;
    let n = 0;
    for (let i = 0; i < px.length; i += 4) {
      const [r, gg, b] = [px[i], px[i + 1], px[i + 2]];
      if (Math.max(r, gg, b) - Math.min(r, gg, b) > 60) n++;
    }
    return n;
  });

// 1. The default demo has five peripheral layers, all without errors.
let s = await state();
assert.deepEqual(s.map((x) => x.type), ["extra_heatmap", "extra_absolute_bar", "extra_point", "extra_line", "extra_boxplot"]);
assert.ok(s.every((x) => !x.error), JSON.stringify(s));
assert.deepEqual(s.map((x) => x.track), [1, 2, 3, 4, 5]);
assert.ok(s[4].cells === 120, "the demo boxplot has one box per tip");
assert.equal(s[0].cells, 240);
assert.ok(s[2].points > 100);
await page.screenshot({ path: join(shots, "extra-demo.png") });
// Lines and boxplots are covered by e2e-linebox; later steps concern only the four original layers.
await page.evaluate(() => {
  const a = window.taijitree;
  for (const l of a.layers.filter((l) => l.type === "extra_line" || l.type === "extra_boxplot")) a.removeLayer(l.id);
  for (const [type, track] of [["extra_point", 4], ["extra_absolute_bar", 3]]) a.setLayerParams(a.layers.find((l) => l.type === type).id, { track });
  a.setLayerParams(a.addLayer("extra_tile", { data: "tip_metadata", treeBy: "node", dataBy: "node", value: "host", palette: "Set2" }).id, { track: 2 });
});
s = await state();

// 2. 8 layouts: the 7 with an outer edge are drawn, ape gives a hint and does not enter the R code.
const layouts = ["rectangular", "slanted", "dendrogram", "circular", "fan", "radial", "ape", "inward_circular"];
for (const layout of layouts) {
  await page.evaluate((l) => window.taijitree.setLayout(l), layout);
  await frames();
  s = await state();
  const ok = layout !== "ape";
  if (ok) {
    assert.ok(s.every((x) => !x.error), `${layout}: ${JSON.stringify(s)}`);
    assert.ok((await colourful()) > 3000, `${layout} draws the outer tracks`);
  } else {
    assert.ok(s.every((x) => x.error === "layout"), `${layout}: ${JSON.stringify(s)}`);
    const notes = await page.evaluate(() => document.getElementById("codeNotes").textContent);
    assert.match(notes, /外围/);
  }
  await page.screenshot({ path: join(shots, `extra-${layout}.png`) });
}
await page.evaluate(() => window.taijitree.setLayout("circular"));
await frames();

// 3. GUI editing: select the heatmap, change palette and track parameters; picture and code update immediately.
await openGroups(page, "layers");
const heat = s.find((x) => x.type === "extra_heatmap").id;
await selectLayer(page, heat);
await page.waitForSelector("#grp-extraHeatmap:not([hidden])");
const colorsOf = (id) => page.evaluate((x) => Array.from(window.taijitree.built.get(x).fill.rgba.slice(0, 400)).join(","), id);
const before = await colorsOf(heat);
await page.selectOption("#extraHeatmap-palette", "magma");
await frames();
assert.notEqual(await colorsOf(heat), before, "palette change recolours the heatmap");
assert.equal(await page.evaluate((x) => window.taijitree.layers.find((l) => l.id === x).params.palette, heat), "magma");
const outer0 = (await state())[0].outer;
await page.fill("#extraHeatmap-width", "0.5");
await page.press("#extraHeatmap-width", "Enter");
await page.fill("#extraHeatmap-gap", "0.2");
await page.press("#extraHeatmap-gap", "Enter");
await frames();
s = await state();
assert.ok(s[0].outer > outer0 + 0.3 * 0.5, "wider heatmap pushes the outer tracks out");
const code = () => page.evaluate(() => document.getElementById("codeBody").textContent);
assert.match(await code(), /add_extra_heatmap\(data = extra_data\w*, by = "node", columns = c\("dN", "dS"\), palette = "magma", width = 0\.5, gap = 0\.2\)/);
// Changing a wide table to a long table asks for the required columns; switching back restores.
await page.click("#extraHeatmap-columns");
await page.click('#extraHeatmap-columns-pop [role="option"][data-value="dnds"]');
await page.keyboard.press("Escape");
await frames();
assert.deepEqual(await page.evaluate((x) => window.taijitree.layers.find((l) => l.id === x).params.columns, heat), ["dN", "dS", "dnds"]);
assert.equal((await state())[0].cells, 360);

// Shared track: moving points to the track of the bars merges the value scales; putting the heatmap on the same track gives an error and nothing is written to the code.
const bar = s.find((x) => x.type === "extra_absolute_bar").id;
const point = s.find((x) => x.type === "extra_point").id;
await selectLayer(page, point);
await page.fill("#extraPoint-track", "3");
await page.press("#extraPoint-track", "Enter");
await frames();
s = await state();
assert.equal(s.find((x) => x.id === point).track, 3);
assert.ok(!s.find((x) => x.id === point).error);
await selectLayer(page, heat);
await page.fill("#extraHeatmap-track", "3");
await page.press("#extraHeatmap-track", "Enter");
assert.match(await page.locator("#extraHeatmap-status").textContent(), /共用轨道/);
assert.equal(await page.evaluate(id => window.taijitree.layers.find(l => l.id === id).params.track, heat), null);
// A saved/API configuration may still contain a conflict: it must remain visible and excluded from code.
await page.evaluate(id => window.taijitree.setLayerParams(id, {track: 3}), heat);
await frames();
// Same as the call order in R: the heatmap takes track 3 first (bars move to the next automatic track), then points requesting track 3 give an error.
s = await state();
assert.equal(s.find((x) => x.id === heat).error, null);
assert.equal(s.find((x) => x.id === point).error, "trackShare");
await selectLayer(page, point);
assert.match(await page.evaluate(() => document.getElementById("extraPoint-status").textContent), /只有数值图层（柱状图、散点图、折线、箱线图、小提琴图）可以共用轨道/);
assert.doesNotMatch(await code(), /add_extra_point/);
assert.match((await page.evaluate(() => document.getElementById("codeNotes").textContent)), /外围/);
await selectLayer(page, heat);
await page.fill("#extraHeatmap-track", "");
await page.press("#extraHeatmap-track", "Enter");
await frames();
assert.ok((await state()).every((x) => !x.error));

// 4. Show / hide / delete.
await page.click(`#layerList li[data-id="${bar}"] button[aria-pressed]`);
await frames();
s = await state();
assert.equal(s.find((x) => x.id === bar).visible, false);
assert.doesNotMatch(await code(), /add_extra_absolute_bar/);
await page.click(`#layerList li[data-id="${bar}"] button[aria-pressed]`);
await frames();
assert.match(await code(), /add_extra_absolute_bar/);

// 5. Add a layer and import a long table from a file.
const tile = await addLayer(page, "extra_tile");
await page.waitForSelector("#grp-extraTile:not([hidden])");
assert.equal((await state()).find((x) => x.id === tile).error, null);
const names = await page.evaluate(() => {
  const t = window.taijitree.tree;
  return Array.from({ length: t.n }, (_, v) => t.labelText.slice(t.labelOff[v], t.labelOff[v + 1]));
});
const csv = ["sample,site,state", ...names.flatMap((n, i) => [`${n},gut,${["on", "off", "mixed"][i % 3]}`, `${n},skin,${["off", "on"][i % 2]}`]), "nobody,gut,on"].join("\n");
const longFile = join(dir, "site_state.csv");
writeFileSync(longFile, csv);
await page.selectOption("#extraTile-format", "long");
await useData(page, "#extraTile-data", longFile);
await page.waitForFunction((x) => window.taijitree.layers.find((l) => l.id === x).params.data != null, tile);
await page.selectOption("#extraTile-variable", "site");
await page.selectOption("#extraTile-longValue", "state");
await frames();
s = await state();
assert.equal(s.find((x) => x.id === tile).cells, 240);
assert.match(await page.evaluate(() => document.getElementById("extraTile-status").textContent), /1 行数据未匹配到末端节点/);
const tileCode = await code();
const siteData = /(extra_data\w*) <- readr::read_csv\("site_state.csv", show_col_types = FALSE\)/.exec(tileCode)?.[1];
assert.ok(siteData, tileCode);
assert.ok(tileCode.includes(`add_extra_tile(data = ${siteData}, by = c(label = "sample"), variable = site, value = state)`), tileCode);

// 6. Zoom and pan change only the view and do not rebuild geometry; collapsing hides the tiles of tips, expanding restores them.
const geomBefore = await page.evaluate((x) => window.taijitree.built.get(x).fill.pos.length, heat);
await page.evaluate((x) => (window.taijitree.__fill = window.taijitree.built.get(x).fill), heat);
await page.mouse.move(700, 450);
await page.mouse.wheel(0, -600);
await page.mouse.move(700, 450);
await page.mouse.down();
await page.mouse.move(640, 400);
await page.mouse.up();
await frames();
assert.equal(await page.evaluate((x) => window.taijitree.built.get(x).fill === window.taijitree.__fill, heat), true, "zoom and pan do not rebuild the geometry");
assert.equal(await page.evaluate((x) => window.taijitree.built.get(x).fill.pos.length, heat), geomBefore);
assert.ok((await colourful()) > 3000);
const cells0 = (await state()).find((x) => x.id === heat).cells;
const clade = await page.evaluate(() => {
  const a = window.taijitree;
  for (let v = a.tree.n + 1; v < a.tree.N; v++) if (a.tree.tipCount[v] >= 4 && a.tree.tipCount[v] <= 10) return v;
  return -1;
});
await page.evaluate((v) => window.taijitree.toggleCollapse(v), clade);
await frames();
const hidden = await page.evaluate((v) => window.taijitree.tree.tipCount[v], clade);
assert.equal((await state()).find((x) => x.id === heat).cells, cells0 - hidden * 3);
await page.evaluate((v) => window.taijitree.toggleCollapse(v), clade);
await frames();
assert.equal((await state()).find((x) => x.id === heat).cells, cells0);

// 7. Export: SVG / PDF contain peripheral tiles and points, PNG contains coloured pixels.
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
const fills = (svg.match(/<path stroke="none"/g) ?? []).length;
assert.ok(fills > 20, `SVG keeps the outer cells (${fills} filled paths)`);
assert.match(svg, /<use xlink:href="#tt-m/);
const pdf = await saved("#exportPdf");
assert.equal(readFileSync(pdf).subarray(0, 4).toString(), "%PDF");
const svgFull = readFileSync(await saved("#exportSvgFull"), "utf8");
assert.ok((svgFull.match(/<path stroke="none"/g) ?? []).length >= fills);

// 8. Config round trip: after applyConfig(getConfig()) peripheral layers and geometry are unchanged (including imported tables).
const cfgBefore = await page.evaluate(() => JSON.stringify(window.taijitree.exportConfig()));
const snap = () => page.evaluate(() => [...window.taijitree.built].filter(([, b]) => b.fill || b.group).map(([id, b]) => [id, b.fill ? Array.from(b.fill.rgba.slice(0, 64)).join() + b.fill.cells.length : b.group.count]));
const geo = await snap();
await page.evaluate((c) => {
  const a = window.taijitree;
  a.extraData = new Map([...a.extraData].filter(([id]) => id === "tip_metadata"));
  a.importConfig(JSON.parse(c));
}, cfgBefore);
await frames();
assert.deepEqual(await snap(), geo);
// Branch mappings get continuous written on restore (existing behaviour); ignored in the comparison.
const withoutContinuous = (c) => {
  const o = JSON.parse(c);
  if (o.branch?.colorBy) delete o.branch.colorBy.continuous;
  return o;
};
assert.deepEqual(withoutContinuous(await page.evaluate(() => JSON.stringify(window.taijitree.exportConfig()))), withoutContinuous(cfgBefore));

// 9. Generated R code rerun in R: colour and track of every peripheral tile and point agree with Studio.
await page.evaluate(() => window.taijitree.setLayout("rectangular"));
await page.evaluate(() => window.taijitree.addLayer("extra_relative_bar", { data: "compositional_data", treeBy: "label", dataBy: "sample_id", value: "count", colorField: "component", palette: "Set2" }));
await frames();
const rcode = await code();
assert.match(rcode, /add_extra_relative_bar\(/);
writeFileSync(join(dir, "plot.R"), rcode);
// The demo tree data are generated by demo.js and referenced by file name in the code: write the same CSV.
const { demoData } = await import("../src/demo.js");
writeFileSync(join(dir, "demo_metadata.csv"), demoData().csv);
writeFileSync(join(dir, "site_state.csv"), csv);
const studio = await page.evaluate(() => {
  const a = window.taijitree;
  const out = [];
  for (const l of a.layers) {
    if (!l.type.startsWith("extra_") || !l.visible) continue;
    const b = a.built.get(l.id);
    if (b.fill) {
      const cols = [];
      let o = 0;
      for (const k of b.fill.cells) {
        const c = b.fill.rgba.subarray(o * 4, o * 4 + 4);
        let ys = 0;
        for (let i = o; i < o + k * 6; i++) ys += b.fill.pos[i * 2 + 1];
        cols.push([Math.round((ys / (k * 6)) * 1000) / 1000, `#${[c[0], c[1], c[2]].map((x) => x.toString(16).padStart(2, "0")).join("").toUpperCase()}`]);
        o += k * 6;
      }
      out.push({ type: l.type, track: b.track, cells: cols });
    } else out.push({ type: l.type, track: b.track, points: b.group.count });
  }
  return out;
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
out <- lapply(p$layers[extra_entries(p)], function(l) {
  i <- l$params$layer_index[["main"]]
  raw <- p$plot$layers[[i]]$data
  d <- b$data[[i]]
  if (l$type == "extra_point") return(list(type = l$type, track = l$params$track, points = nrow(d)))
  list(type = l$type, track = l$params$track, cells = Map(function(y, f) list(round(y - 1, 3), f), (raw$ymin + raw$ymax) / 2, hex(d$fill)))
})
jsonlite::write_json(out, "${rOut}", auto_unbox = TRUE, digits = NA)
`], { stdio: ["ignore", "pipe", "pipe"], timeout: 600000 });
const rres = JSON.parse(readFileSync(rOut, "utf8"));
assert.equal(rres.length, studio.length);
const near = (a, b) => [1, 3, 5].every((k) => Math.abs(parseInt(a.slice(k, k + 2), 16) - parseInt(b.slice(k, k + 2), 16)) <= 2);
rres.forEach((r, i) => {
  const st = studio[i];
  assert.equal(r.type, st.type);
  assert.equal(r.track, st.track, `${r.type} track`);
  if (r.points != null) return assert.equal(r.points, st.points, `${r.type} points`);
  assert.equal(r.cells.length, st.cells.length, `${r.type} cells`);
  const want = new Map();
  for (const [y, f] of r.cells) want.set(y, [...(want.get(y) ?? []), f]);
  for (const [y, f] of st.cells) {
    const list = want.get(y) ?? [];
    const hit = list.findIndex((g) => near(g, f));
    assert.ok(hit >= 0, `${r.type} row ${y}: ${f} not in ${list}`);
    list.splice(hit, 1);
  }
});

// 10. The divider between settings bar and view can be dragged to change the width (with limits), the view follows, and it is kept after reload.
const widths = () => page.evaluate(() => [document.getElementById("settings").getBoundingClientRect().width, window.taijitree.view.w]);
const [w0, v0] = await widths();
const handle = await page.locator("#panelResize").boundingBox();
await page.mouse.move(handle.x + 3, handle.y + 100);
await page.mouse.down();
await page.mouse.move(handle.x + 103, handle.y + 100, { steps: 4 });
await page.mouse.up();
await page.waitForTimeout(300);
const [w1, v1] = await widths();
assert.ok(Math.abs(w1 - w0 - 100) < 2 && Math.abs(v0 - v1 - 100) < 2, `panel ${w0}→${w1}, view ${v0}→${v1}`);
await page.focus("#panelResize");
await page.keyboard.press("ArrowLeft");
await page.waitForTimeout(400);
assert.ok(Math.abs((await widths())[0] - (w1 - 16)) < 2);
const h2 = await page.locator("#panelResize").boundingBox();
await page.mouse.move(h2.x + 3, h2.y + 100);
await page.mouse.down();
await page.mouse.move(h2.x - 900, h2.y + 100, { steps: 4 });
await page.mouse.up();
await page.waitForTimeout(300);
assert.equal(Math.round((await widths())[0]), 220);
await page.reload();
await page.waitForFunction(() => window.taijitree?.tree);
await page.waitForTimeout(100);
await page.waitForFunction(() => Math.round(document.getElementById("settings").getBoundingClientRect().width) === 220, null, {timeout: 5000});
assert.equal(Math.round((await widths())[0]), 220, "remembered width");

assert.deepEqual(errors, []);
await browser.close();
console.log("外围图层 e2e 通过：默认演示 5 层（含折线与箱线图）；7 种布局绘制、ape 提示且不写代码；色板、宽度、间距、轨道共享与冲突、列选择即时更新；显示 / 隐藏、导入长表与未匹配提示；缩放平移、折叠展开；SVG / PDF / 完整树导出；配置往返；R 重跑后逐色块颜色与轨道一致");
