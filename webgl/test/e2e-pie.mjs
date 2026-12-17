// Node pies (add_node_pie): GUI adding and import (wide table, long table, MRCA), preview, format detection and match rate, 8 layouts,
// circular shape under non-uniform scaling, mm and data units, hit testing, collapse, colours (named palette), SVG / PDF export, config round trip,
// and sector-by-sector agreement of node, category, proportion and colour after rerunning the generated R code in R.
import { chromium } from "playwright-core";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import assert from "node:assert/strict";
import { openGroups, addLayer, selectLayer } from "./gui.mjs";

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
const dir = mkdtempSync(join(tmpdir(), "tt-pie-"));
const frames = () => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
const code = () => page.evaluate(() => document.getElementById("codeBody").textContent);
// Tables are imported in the data panel; the layer then picks one as its data source.
async function useData(path) {
  const before = await page.evaluate(() => [...window.taijitree.extraData.keys()]);
  await page.setInputFiles("#dvImportFile", path);
  await page.waitForFunction((n) => window.taijitree.extraData.size > n, before.length);
  const id = await page.evaluate((b) => [...window.taijitree.extraData.keys()].find((k) => !b.includes(k)), before);
  await page.selectOption("#nodePie-data", id);
  return id;
}
const status = () => page.evaluate(() => document.getElementById("nodePie-status").textContent);

// Keep the figure to the tree and the pies: hide the demo's outer layers.
await page.evaluate(() => {
  const a = window.taijitree;
  for (const l of a.layers) if (l.type.startsWith("extra_")) a.setLayerVisible(l.id, false);
  a.setLayout("rectangular");
});
await frames();

const tree = await page.evaluate(() => {
  const a = window.taijitree;
  const t = a.tree;
  const label = (v) => t.labelText.slice(t.labelOff[v], t.labelOff[v + 1]);
  const inner = [];
  for (let v = t.n; v < t.N; v++) inner.push({ v, id: v + 1, tips: t.tipCount[v] });
  return { n: t.n, N: t.N, tips: Array.from({ length: t.n }, (_, v) => label(v)), inner };
});

const pieState = (id) =>
  page.evaluate((x) => {
    const a = window.taijitree;
    const b = a.built.get(x);
    return { error: b?.error?.code ?? null, slices: b?.pies?.count ?? 0, pies: b?.pies?.pieNode.length ?? 0, stats: b?.stats ?? null, categories: b?.rec?.categories ?? null, params: a.layers.find((l) => l.id === x).params };
  }, id);

// Pixels of a pie colour (the palette below has no grey) on the composited view.
const pixels = () =>
  page.evaluate(async () => {
    const a = window.taijitree;
    a.renderNow(true);
    const c = a.canvas;
    const g = document.createElement("canvas");
    g.width = c.width;
    g.height = c.height;
    const ctx = g.getContext("2d");
    ctx.drawImage(a.canvas, 0, 0);
    ctx.drawImage(a.overlay, 0, 0);
    return { w: g.width, h: g.height, data: Array.from(ctx.getImageData(0, 0, g.width, g.height).data) };
  });
const isPie = (d, i) => Math.max(d[i], d[i + 1], d[i + 2]) - Math.min(d[i], d[i + 1], d[i + 2]) > 80;
const countPie = async () => {
  const { data } = await pixels();
  let n = 0;
  for (let i = 0; i < data.length; i += 4) if (isPie(data, i)) n++;
  return n;
};

// 1. Add the layer: a hint appears when no data are selected; import a wide-table CSV (with one unmatched row), format detection, preview and match rate are automatic.
await openGroups(page, "layers");
const pie = await addLayer(page, "node_pie");
await page.waitForSelector("#grp-nodePie:not([hidden])");
assert.match(await status(), /请导入或选择数据表/);
const chosen = tree.inner.filter((x) => x.tips >= 2).slice(0, 40);
const wideCsv = ["node,A,B,C", ...chosen.map((x, i) => `${x.id},${(i % 5) + 1},${(i * 3) % 4},${i % 2 ? 2 : 0}`), "99999,1,1,1"].join("\n");
writeFileSync(join(dir, "pie_wide.csv"), wideCsv);
await useData(join(dir, "pie_wide.csv"));
await page.waitForFunction((x) => window.taijitree.layers.find((l) => l.id === x).params.data != null, pie);
await frames();
let st = await pieState(pie);
assert.equal(st.error, null, JSON.stringify(st));
assert.deepEqual(st.params.columns, ["A", "B", "C"]);
assert.equal(st.params.treeBy, "node");
assert.equal(st.params.dataBy, "node");
assert.equal(st.pies, chosen.length);
assert.match(await status(), new RegExp(`匹配 ${chosen.length} / ${chosen.length + 1} 行`));
assert.match(await status(), /宽表，3 个类别/);
assert.match(await status(), /1 行未匹配到节点，未绘制：99999/);
assert.equal(await page.locator("#settings table").count(), 0, "the settings panel holds no data table");
assert.equal(await page.locator("#nodePie-preview").count(), 0);
await page.click("#nodePie-view");
await frames();
assert.equal(await page.evaluate(() => window.taijitreeViewer.state().id), await page.evaluate((x) => window.taijitree.layers.find((l) => l.id === x).params.data, pie));
assert.equal(await page.locator("#dvPickerName").textContent(), "pie_wide");
assert.equal((await page.textContent("#dvInfo")).includes(`${chosen.length + 1} 行`), true, "the viewer shows every row, not a 5-row preview");
await page.click("#dvClose");
await page.waitForFunction(() => document.getElementById("dataViewer").getBoundingClientRect().width === 0);
assert.match(await code(), /extra_data_?\d* <- readr::read_csv\("pie_wide.csv", show_col_types = FALSE\)/);
assert.match(await code(), /add_node_pie\(data = extra_data_?\d*, by = "node", columns = c\("A", "B", "C"\)\)/);

// Palette with strong colours so pie pixels are easy to tell from the tree.
await page.selectOption("#nodePie-palette", "metro");
await page.evaluate((x) => window.taijitree.setLayerParams(x, { borderColor: null, size: 6 }), pie);
await frames();

// 2. Drawing in each layout.
const layouts = ["rectangular", "slanted", "dendrogram", "circular", "fan", "radial", "ape", "inward_circular"];
for (const layout of layouts) {
  await page.evaluate((l) => window.taijitree.setLayout(l), layout);
  await frames();
  st = await pieState(pie);
  assert.equal(st.error, null, layout);
  assert.equal(st.pies, chosen.length, layout);
  assert.ok((await countPie()) > 2000, `${layout} draws the pies`);
  await page.screenshot({ path: join(shots, `pie-${layout}.png`) });
}

// 3. Circle preserved: after scaling a rectangular layout vertically alone (Shift + wheel), horizontal and vertical radii of the pies on screen are equal and equal 3 mm.
await page.evaluate(() => window.taijitree.setLayout("rectangular"));
await frames();
await page.mouse.move(700, 450);
await page.keyboard.down("Shift");
await page.mouse.wheel(0, -500);
await page.keyboard.up("Shift");
await page.waitForTimeout(400);
const radii = async () => {
  const at = await page.evaluate((x) => {
    const a = window.taijitree;
    const p = a.built.get(x).pies;
    const v = a.view;
    const dpr = a.pixelRatio();
    // A pie well inside the view whose neighbours are far apart.
    let best = null;
    for (let q = 0; q < p.pieNode.length; q++) {
      const s = p.pieFirst[q];
      const cx = (p.center[s * 2] - v.cx) * v.sx + v.w / 2;
      const cy = v.screenY(p.center[s * 2 + 1]);
      if (cx < 60 || cy < 60 || cx > v.w - 60 || cy > v.h - 60) continue;
      let gap = Infinity;
      for (let o = 0; o < p.pieNode.length; o++) {
        if (o === q) continue;
        const t = p.pieFirst[o];
        gap = Math.min(gap, Math.hypot((p.center[t * 2] - p.center[s * 2]) * v.sx, v.screenY(p.center[t * 2 + 1]) - cy));
      }
      if (!best || gap > best.gap) best = { cx, cy, gap };
    }
    const k = p.unit === "mm" ? 6 * (72.27 / 25.4) * (96 / 72) / 2 : 0;
    return { ...best, dpr, expect: k };
  }, pie);
  const { w, data } = await pixels();
  // Rays at 30° / 60° off the axes miss the node's own branch lines; an ellipse would make them differ.
  const bg = (i) => Math.min(data[i], data[i + 1], data[i + 2]) > 235;
  const run = (deg) => {
    const dx = Math.cos((deg * Math.PI) / 180);
    const dy = Math.sin((deg * Math.PI) / 180);
    let r = 0;
    for (let s = 1; s < 400; s++) {
      const x = Math.round((at.cx + (dx * s) / 4) * at.dpr);
      const y = Math.round((at.cy + (dy * s) / 4) * at.dpr);
      if (bg((y * w + x) * 4)) break;
      r = s / 4;
    }
    return r;
  };
  const mean = (xs) => xs.reduce((a, b) => a + b, 0) / xs.length;
  return { at, h: mean([30, 150, 210, 330].map(run)), v: mean([60, 120, 240, 300].map(run)) };

};
let rr = await radii();
assert.ok(rr.at.gap > 25, JSON.stringify(rr.at));
assert.ok(Math.abs(rr.h - rr.v) <= 1, `round after a vertical zoom: ${JSON.stringify(rr)}`);
assert.ok(Math.abs((rr.h + rr.v) / 2 - rr.at.expect) <= 1, `3 mm radius: ${JSON.stringify(rr)}`);
const mmRadius = rr.h;
// Polar layouts: same check on the circular view.
await page.evaluate(() => {
  window.taijitree.setLayout("circular");
  window.taijitree.fit();
});
await page.waitForTimeout(300);
const polar = await radii();
assert.ok(Math.abs(polar.h - polar.v) <= 1 && Math.abs((polar.h + polar.v) / 2 - polar.at.expect) <= 1, `round in the circular layout: ${JSON.stringify(polar)}`);
await page.evaluate(() => window.taijitree.setLayout("rectangular"));
await page.mouse.move(700, 450);
await page.keyboard.down("Shift");
await page.mouse.wheel(0, -500);
await page.keyboard.up("Shift");
await page.waitForTimeout(400);
await page.mouse.wheel(0, -400);
await page.waitForTimeout(400);
rr = await radii();
assert.ok(Math.abs(rr.h - mmRadius) <= 1, "mm pies keep their size when zooming");

// Data units: grows with zoom and still stays circular.
await page.selectOption("#nodePie-sizeUnit", "data");
await page.fill("#nodePie-size", "0.02");
await page.press("#nodePie-size", "Enter");
await frames();
const dataPx = () => page.evaluate((x) => {
  const a = window.taijitree;
  const p = a.built.get(x).pies;
  return [p.radius[0] * a.view.sx, a.view.sx];
}, pie);
const [d0, sx0] = await dataPx();
await page.mouse.move(700, 450);
await page.mouse.wheel(0, -800);
await page.waitForTimeout(400);
const [d1, sx1] = await dataPx();
assert.ok(d1 > d0 * 1.1 && Math.abs(d1 / d0 - sx1 / sx0) < 1e-9, `data-unit pies grow with the zoom (${d0} → ${d1})`);
assert.match(await code(), /size = 0\.02, size_unit = "data"/);
await page.selectOption("#nodePie-sizeUnit", "mm");
await page.fill("#nodePie-size", "6");
await page.press("#nodePie-size", "Enter");
await page.evaluate(() => window.taijitree.fit());
await page.waitForTimeout(300);

// 4. Hit testing: clicking a sector selects the node and the popup shows the sector information.
const target = await page.evaluate((x) => {
  const a = window.taijitree;
  const p = a.built.get(x).pies;
  const v = a.view;
  const s = p.pieFirst[0];
  return { node: p.pieNode[0], x: (p.center[0] - v.cx) * v.sx + v.w / 2, y: v.screenY(p.center[1]), r: p.radius[s] * 6 * 0 + 6 * (72.27 / 25.4) * (96 / 72) / 2 };
}, pie);
const stage = await page.locator("#stage canvas").first().boundingBox();
await page.mouse.click(stage.x + target.x + target.r * 0.5, stage.y + target.y - target.r * 0.5);
await page.waitForTimeout(200);
assert.equal(await page.evaluate(() => window.taijitree.selected), target.node);
assert.equal(await page.evaluate(() => window.taijitree.pieHit?.node), target.node);
assert.match(await page.evaluate(() => document.getElementById("propsList").textContent), /饼图扇区/);

// 5. Collapse: pies inside a collapsed branch are not drawn, expanding restores them.
const clade = await page.evaluate((x) => {
  const a = window.taijitree;
  const nodes = new Set(a.built.get(x).pies.pieNode);
  for (let v = a.tree.n + 1; v < a.tree.N; v++) {
    if (!nodes.has(v) || a.tree.tipCount[v] < 4) continue;
    let inside = 0;
    for (const u of nodes) {
      for (let w = a.tree.parent[u]; w >= 0; w = a.tree.parent[w]) if (w === v) { inside++; break; }
    }
    if (inside >= 1) return { v, inside };
  }
  return null;
}, pie);
assert.ok(clade, "a pie node with pie descendants");
await page.evaluate((v) => window.taijitree.toggleCollapse(v), clade.v);
await frames();
st = await pieState(pie);
assert.equal(st.pies, chosen.length - clade.inside);
assert.equal(st.stats.hidden, clade.inside);
await page.evaluate((v) => window.taijitree.toggleCollapse(v), clade.v);
await frames();
assert.equal((await pieState(pie)).pies, chosen.length);

// 6. Long table + label matching: recognised as a long table after import; changing colours per category gives a named palette that is written to the code.
const pie2 = await addLayer(page, "node_pie");
const labelled = tree.tips.slice(0, 6);
const longCsv = ["label,state,count", ...labelled.flatMap((t, i) => [`${t},alpha,${i + 1}`, `${t},beta,${6 - i}`]), ...labelled.slice(0, 2).map((t) => `${t},gamma,3`)].join("\n");
writeFileSync(join(dir, "pie_long.csv"), longCsv);
await useData(join(dir, "pie_long.csv"));
await page.waitForFunction((x) => window.taijitree.layers.find((l) => l.id === x).params.data != null, pie2);
await frames();
st = await pieState(pie2);
assert.equal(st.error, null, JSON.stringify(st));
assert.equal(st.params.treeBy, "label");
assert.equal(st.params.category, "state");
assert.equal(st.params.value, "count");
assert.deepEqual(st.categories, ["alpha", "beta", "gamma"]);
assert.match(await status(), /长表，3 个类别/);
await page.locator('#nodePie-colors input[data-cat="beta"]').evaluate((el) => {
  el.value = "#123456";
  el.dispatchEvent(new Event("input", { bubbles: true }));
});
await frames();
st = await pieState(pie2);
assert.equal(st.params.palette.beta, "#123456");
assert.match(await code(), /add_node_pie\(data = extra_data_?\d*, by = "label", category = "state", value = "count", palette = c\(alpha = "#[0-9A-F]{6}", beta = "#123456", gamma = "#[0-9A-F]{6}"\)\)/);
const legend = await page.evaluate(() => window.taijitree.legends.filter((l) => l.extra).map((l) => [l.title, l.items?.map((i) => i.label)]));
assert.deepEqual(legend.find((l) => l[0] === "state"), ["state", ["alpha", "beta", "gamma"]]);

// 7. MRCA: switch the tip list to MRCA matching.
const pie3 = await addLayer(page, "node_pie");
const mrcaCsv = ["tips,red,blue", `"${tree.tips[0]};${tree.tips[1]}",1,2`, `"${tree.tips[2]}|${tree.tips[3]}|${tree.tips[4]}",3,1`].join("\n");
writeFileSync(join(dir, "pie_mrca.csv"), mrcaCsv);
await useData(join(dir, "pie_mrca.csv"));
await page.waitForFunction((x) => window.taijitree.layers.find((l) => l.id === x).params.data != null, pie3);
await page.selectOption("#nodePie-treeBy", "mrca");
await frames();
st = await pieState(pie3);
assert.equal(st.error, null, JSON.stringify(st));
assert.deepEqual(st.params.tips, ["tips"]);
assert.deepEqual(st.params.columns, ["red", "blue"]);
assert.equal(st.pies, 2);
assert.match(await code(), /add_node_pie\(data = extra_data_?\d*, tips = "tips", columns = c\("red", "blue"\)\)/);
// Invalid data: negative numbers give an error and nothing is written to the code.
await page.evaluate((x) => {
  const a = window.taijitree;
  const id = a.layers.find((l) => l.id === x).params.data;
  a.extraData.get(id).table.columns[1].values[0] = -1;
  a.setLayerParams(x, { size: 5 });
}, pie3);
await frames();
assert.equal((await pieState(pie3)).error, "negative");
assert.match(await status(), /含负数/);
assert.match(await page.evaluate(() => document.getElementById("codeNotes").textContent), /节点饼图/);
await page.evaluate((x) => {
  const a = window.taijitree;
  const id = a.layers.find((l) => l.id === x).params.data;
  a.extraData.get(id).table.columns[1].values[0] = 1;
  a.setLayerParams(x, { size: 4 });
}, pie3);
await frames();
assert.equal((await pieState(pie3)).error, null);

// 8. Export: SVG / PDF / full-tree SVG contain pie colours (polygons).
await page.evaluate(() => window.taijitree.setLayout("circular"));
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
const set1 = ["#4DACD6", "#F6C54D", "#C02D45"];
const svg = readFileSync(await saved("#exportSvg"), "utf8");
for (const c of set1) assert.match(svg, new RegExp(c, "i"), `SVG has ${c}`);
assert.match(svg, /#123456/i);
const pdf = readFileSync(await saved("#exportPdf"));
assert.equal(pdf.subarray(0, 4).toString(), "%PDF");
const svgFull = readFileSync(await saved("#exportSvgFull"), "utf8");
for (const c of set1) assert.match(svgFull, new RegExp(c, "i"));

// 9. Config round trip: after restoring tables and layer parameters the geometry is unchanged.
const snap = () => page.evaluate(() => [...window.taijitree.built].filter(([, b]) => b.pies).map(([id, b]) => [id, b.pies.count, Array.from(b.pies.ang.slice(0, 20)).join(), Array.from(b.pies.rgba.slice(0, 40)).join()]));
const before = await snap();
const cfg = await page.evaluate(() => JSON.stringify(window.taijitree.exportConfig()));
await page.evaluate((c) => {
  const a = window.taijitree;
  // The tables of the layers come back from the saved configuration; the joined tip table is a file (it is not embedded).
  a.extraData = new Map([...a.extraData].filter(([id]) => id === a.joinedId));
  a.importConfig(JSON.parse(c));
}, cfg);
await frames();
assert.deepEqual(await snap(), before);

// 10. R code rerun in R: node, category, proportion and colour of every sector agree.
const rcode = await code();
writeFileSync(join(dir, "plot.R"), rcode);
// The demo tree and its associated table ship with the R package (system.file), no extra files are needed.
const studio = await page.evaluate(() => {
  const a = window.taijitree;
  const out = [];
  for (const l of a.layers) {
    if (l.type !== "node_pie" || !l.visible) continue;
    const b = a.built.get(l.id);
    const k = b.rec.categories.length;
    const rows = [];
    for (let q = 0; q < b.pies.pieNode.length; q++) {
      for (let s = b.pies.pieFirst[q]; s < b.pies.pieFirst[q + 1]; s++) {
        const c = b.pies.rgba.subarray(s * 4, s * 4 + 4);
        rows.push([b.pies.pieNode[q] + 1, b.rec.categories[b.pies.slot[s] % k], Math.round(b.rec.fractions[b.pies.slot[s]] * 1e6) / 1e6, `#${[c[0], c[1], c[2]].map((x) => x.toString(16).padStart(2, "0")).join("").toUpperCase()}`]);
      }
    }
    out.push(rows);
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
out <- lapply(Filter(function(l) l$type == "node_pie", p$layers), function(l) {
  i <- l$params$layer_index
  raw <- p$plot$layers[[i]]$data
  Map(function(n, c, f, h) list(n, c, round(f, 6), h), raw$.node, as.character(raw$.category), raw$.fraction, hex(b$data[[i]]$fill))
})
jsonlite::write_json(out, "${rOut}", auto_unbox = TRUE, digits = NA)
`], { stdio: ["ignore", "pipe", "pipe"], timeout: 600000 });
const rres = JSON.parse(readFileSync(rOut, "utf8"));
assert.equal(rres.length, studio.length);
rres.forEach((r, i) => assert.deepEqual(r, studio[i], `pie layer ${i + 1}`));

assert.deepEqual(errors, []);
await browser.close();
console.log(`节点饼图 e2e 通过：宽表 / 长表 / MRCA 导入、预览、格式识别与匹配率；8 种布局绘制；非等比缩放下横纵半径相差 ≤ 1 px 且为 3 mm；mm 与数据单位；点击命中扇区；折叠隐藏；命名色板；SVG / PDF / 完整树导出；配置往返；R 重跑逐扇区一致（${studio.flat().length} 个扇区）`);
