import { chromium } from "playwright-core";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { homedir, tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import assert from "node:assert/strict";

import { openTreeFile } from "./gui.mjs";
// Map layers: several point, bubble and pie layers on one map, each with its own data and style; layer operations;
// one projection for all; links to the panel's sites whatever the layers; project round trip; exports in layer order
// without hidden layers; and tables with problems.
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const exe = ["chromium_headless_shell-1217/chrome-headless-shell-linux64/chrome-headless-shell", "chromium_headless_shell-1208/chrome-headless-shell-linux64/chrome-headless-shell"].map((p) => join(homedir(), ".cache/ms-playwright", p)).find(existsSync);
const dir = mkdtempSync(join(tmpdir(), "tt-layers-"));
const browser = await chromium.launch({ executablePath: process.env.CHROME || exe, args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
const page = await browser.newPage({ viewport: { width: 1500, height: 900 }, locale: "zh-CN", acceptDownloads: true, deviceScaleFactor: 1 });
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));
page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
await page.goto(pathToFileURL(join(root, "index.html")).href + "?legacyFixture");
await page.waitForFunction(() => window.taijitree?.tree);
const ev = (f, arg) => page.evaluate(f, arg);

writeFileSync(join(dir, "tree.nwk"), "((S1:1,S2:1):1,((S3:1,S4:1):1,((S5:1,S6:1):1,(S7:1,S8:1):1):1):1);");
// Samples (one row each) and a site table with a depth value; Madrid appears in both with the same coordinates.
writeFileSync(join(dir, "samples.csv"), ["sample_id,site_id,longitude,latitude,haplogroup", "S1,Beijing,116.4,39.9,A", "S2,Beijing,116.4,39.9,B", "S3,Delhi,77.2,28.6,A", "S4,Nairobi,36.8,-1.3,C", "S5,Nairobi,36.8,-1.3,C", "S6,Lima,-77,-12,B", "S7,Lima,-77,-12,A", "S8,Madrid,-3.7,40.4,B"].join("\n") + "\n");
writeFileSync(join(dir, "sites.csv"), ["site_id,longitude,latitude,depth,zone", "Madrid,-3.7,40.4,5,north", "Cairo,31.2,30,0,south", "Perth,115.9,-31.9,-2,south", "Oslo,10.8,59.9,,north", "Quito,-78.5,-0.2,8,south"].join("\n") + "\n");
// Problems: a missing coordinate, a site out of range, a pie with zero total, a column the layer will lose.
writeFileSync(join(dir, "bad.csv"), ["site,lon,lat,g,n", "A,10,10,x,0", "A,10,10,y,0", "B,,5,x,2", "C,400,5,x,1", "D,20,20,x,3", "D,20,20,y,1"].join("\n") + "\n");
await openTreeFile(page, join(dir, "tree.nwk"));
await page.waitForFunction(() => window.taijitree.tree?.n === 8);
await page.click("#figAddMenu");
await page.click("#figAddMap");
await page.waitForFunction(() => window.taijitreeGui.figure.panels[1]?.app.layers.length === 1);
const importData = async (name) => {
  await page.setInputFiles("#dvImportFile", join(dir, name));
  await page.waitForFunction((name) => window.taijitreeGui.hub.list().some((d) => d.fileName === name), name);
  return ev((name) => window.taijitreeGui.hub.list().find((d) => d.fileName === name).id, name);
};
const samples = await importData("samples.csv");
const sites = await importData("sites.csv");
const useLayer = (id) => page.click(`#mapLayerList li[data-id="${id}"] .layer-name`);
const layerIds = () => ev(() => window.taijitreeGui.figure.panels[1].app.layers.map((l) => l.id));

// ---- Scene A: one layer, as a single glyph was ----
assert.deepEqual(await ev(() => window.taijitreeGui.figure.panels[1].app.layers.map((l) => [l.id, l.type])), [["layer1", "point"]], "新地图载入一个散点示例图层");
await page.selectOption("#mapDataset", samples);
const one = await ev(() => {
  const m = window.taijitreeGui.figure.panels[1].app;
  return { sites: m.layerData().result.sites.length, legends: m.legends().length, keys: m.keys() };
});
assert.deepEqual(one, { sites: 5, legends: 0, keys: ["Beijing", "Delhi", "Nairobi", "Lima", "Madrid"] }, "单个散点图层与原功能一致");

// ---- Scene B: four layers at once, each with its own data and style ----
// layer1 (scatter A): samples coloured by haplogroup, triangles.
await page.selectOption("#mapColorBy", "category");
await page.selectOption("#mapShape", "triangle");
await page.fill("#mapLayerName", "Population");
await page.dispatchEvent("#mapLayerName", "change");
// layer2 (scatter B): the site table, fixed red squares.
await page.selectOption("#mapLayerAdd", "point");
await page.selectOption("#mapDataset", sites);
await page.selectOption("#mapShape", "square");
await ev(() => {
  const el = document.getElementById("mapColor");
  el.value = "#ff0000";
  el.dispatchEvent(new Event("change"));
});
// layer3 (bubble C): depth of the sites as area.
await page.selectOption("#mapLayerAdd", "bubble");
await page.selectOption("#mapValue", "depth");
await page.selectOption("#mapSizeBy", "value");
await page.fill("#mapLayerName", "Sample size");
await page.dispatchEvent("#mapLayerName", "change");
// layer4 (pie D): haplogroups of the samples.
await page.selectOption("#mapLayerAdd", "pie");
await page.selectOption("#mapDataset", samples);
await page.selectOption("#mapCategory", "haplogroup");
assert.deepEqual(await layerIds(), ["layer4", "layer3", "layer2", "layer1"], "新图层加在最上");
assert.deepEqual(await ev(() => window.taijitreeGui.figure.panels[1].app.layers.map((l) => l.name)), [null, "Sample size", null, "Population"], "名称只属于各自的图层");
const four = await ev(() => {
  const m = window.taijitreeGui.figure.panels[1].app;
  return m.layers.map((l) => {
    const mk = m.layerMarks(l.id);
    return { id: l.id, type: l.type, name: l.name, dataset: l.source.dataset, sites: mk.sites.length, legends: mk.legends.map((g) => g.field), shapes: [...new Set(mk.shapes)], color: l.symbol.color, skipped: mk.skipped };
  });
});
assert.deepEqual(four.map((l) => [l.id, l.type, l.sites]), [["layer4", "pie", 5], ["layer3", "bubble", 5], ["layer2", "point", 5], ["layer1", "point", 5]]);
assert.deepEqual(four[3].legends, ["color"], "散点 A 的分类图例");
assert.deepEqual(four[3].shapes, ["triangle"]);
assert.deepEqual([four[2].shapes, four[2].color], [["square"], "#FF0000"], "散点 B 的样式独立");
assert.deepEqual(four[1].legends, ["size"], "气泡的大小图例");
assert.deepEqual(four[1].skipped, { zero: ["Cairo"], negative: ["Perth"], missing: ["Oslo"] }, "无效的气泡数值被报告");
assert.deepEqual(four[0].legends, ["color", "size"], "饼图的分类与大小图例");
assert.deepEqual(await ev(() => window.taijitreeGui.figure.panels[1].app.legends().map((g) => `${g.layer}:${g.field}`)), ["layer4:color", "layer4:size", "layer3:size", "layer1:color"], "各图层图例同时存在，上层在前");
await page.evaluate(() => window.taijitreeGui.figure.panels[1].app.fit());
await page.waitForTimeout(200);
await page.screenshot({ path: join(dir, "four.png") });
assert.equal(await page.isVisible("#mapMappingNote"), false, "饼图没有跳过的地点");
await useLayer("layer3");
assert.match(await page.textContent("#mapMappingNote"), /Cairo[\s\S]*Perth[\s\S]*Oslo/, "侧栏列出被跳过的气泡");

// ---- Scene C: layer operations ----
const rowCount = () => ev(() => document.querySelectorAll("#mapLayerList li").length);
assert.equal(await rowCount(), 4);
assert.equal(await ev(() => document.querySelector('#mapLayerList li[aria-current="true"]').dataset.id), "layer3", "当前图层有标识");
// Hide and show keep the settings.
await page.click('#mapLayerList li[data-id="layer2"] button[aria-pressed]');
assert.equal(await ev(() => window.taijitreeGui.figure.panels[1].app.layer("layer2").visible), false);
assert.equal(await ev(() => window.taijitreeGui.figure.panels[1].app.layer("layer2").symbol.shape), "square", "隐藏不删除设置");
assert.ok(await ev(() => document.querySelector('#mapLayerList li[data-id="layer2"]').classList.contains("off")));
await page.click('#mapLayerList li[data-id="layer2"] button[aria-pressed]');
// Reorder: move the pie down one place, then back.
await ev(() => window.taijitreeGui.figure.panels[1].app.moveLayer("layer4", 1));
assert.deepEqual(await layerIds(), ["layer3", "layer4", "layer2", "layer1"], "下移");
await ev(() => window.taijitreeGui.figure.panels[1].app.moveLayer("layer4", -1));
assert.deepEqual(await layerIds(), ["layer4", "layer3", "layer2", "layer1"], "上移");
// Rename, add a duplicate type, remove only that layer.
await useLayer("layer4");
await page.fill("#mapLayerName", "Ancestry");
await page.dispatchEvent("#mapLayerName", "change");
assert.equal(await ev(() => document.querySelector('#mapLayerList li[data-id="layer4"] .layer-name').textContent), "Ancestry");
await page.selectOption("#mapLayerAdd", "pie");
assert.deepEqual(await layerIds(), ["layer5", "layer4", "layer3", "layer2", "layer1"], "可以有多个同类图层");
await page.click('#mapLayerList li[data-id="layer5"] button:last-child');
assert.deepEqual(await layerIds(), ["layer4", "layer3", "layer2", "layer1"], "删除只影响该图层");
assert.equal(await ev(() => window.taijitreeGui.figure.count), 2, "删除图层不删除画板");

// ---- Scene D: one projection for every layer ----
for (const proj of ["natural_earth", "mercator", "equal_earth"]) {
  await page.selectOption("#mapProjection", proj);
  const drift = await ev(() => {
    const m = window.taijitreeGui.figure.panels[1].app;
    m.zoomBy(m.view.w / 3, m.view.h / 3, 1.7);
    m.view.cx += 15 / m.view.s;
    let worst = 0;
    for (const l of m.layers) {
      for (const s of m.layerMarks(l.id).sites) {
        const a = m.anchor(m.sites.findIndex((x) => x.id === s.id && x.lon === s.lon && x.lat === s.lat));
        const [x, y] = m.screen(s.lon, s.lat);
        worst = Math.max(worst, Math.hypot(a[0] - x, a[1] - y));
      }
    }
    return worst;
  });
  assert.ok(drift < 1e-9, `${proj}: 各图层的地点与面板锚点重合`);
}
await page.selectOption("#mapProjection", "natural_earth");
await ev(() => window.taijitreeGui.figure.panels[1].app.fit());
// The top layer is picked where symbols overlap (Madrid: pie on top of the red square and the bubble).
const pick = await ev(() => {
  const m = window.taijitreeGui.figure.panels[1].app;
  const i = m.siteIndex("Madrid");
  const [x, y] = m.anchor(i);
  const hit = m.pick(x, y);
  const top = m.pickedLayer;
  m.updateLayer("layer4", { visible: false });
  m.pick(x, y);
  const next = m.pickedLayer;
  m.updateLayer("layer4", { visible: true });
  return { same: hit === i, top, next };
});
assert.deepEqual(pick, { same: true, top: "layer4", next: "layer3" }, "命中测试按图层顺序");

// ---- Scene E: links follow the panel's sites, not the layers ----
await page.selectOption("#figLinkData", samples);
await page.waitForFunction(() => window.taijitreeGui.figure.link?.match);
await page.selectOption("#figLinkFrom", "sample_id");
await page.selectOption("#figLinkTo", "site_id");
const links = () => ev(() => {
  const f = window.taijitreeGui.figure;
  const [T, M] = f.panels;
  const ends = Array.from(f.link.match.to, (i) => M.app.sites[i].id).sort();
  const want = Array.from(f.link.match.from, (v, k) => {
    const [mx, my] = M.app.anchor(f.link.match.to[k]);
    return [mx + f.rects[1].x, my + f.rects[1].y];
  });
  const got = f.cubics().cubics.map((c) => [c[6], c[7]]);
  return { n: f.link.match.from.length, ends, ok: want.every((w) => got.some((g) => Math.hypot(g[0] - w[0], g[1] - w[1]) < 0.01)), ambiguous: f.link.match.ambiguousTo };
});
const base = await links();
assert.equal(base.n, 8, "Madrid 在两个图层中坐标相同，只连一次");
assert.ok(base.ok);
for (const op of ["hide", "reorder", "remove"]) {
  await ev((op) => {
    const m = window.taijitreeGui.figure.panels[1].app;
    if (op === "hide") m.updateLayer("layer1", { visible: false });
    if (op === "reorder") m.moveLayer("layer1", -1);
    if (op === "remove") m.removeLayer("layer4");
  }, op);
  await page.waitForTimeout(100);
  const now = await links();
  assert.deepEqual([now.n, now.ends], [base.n, base.ends], `${op}: 连线对应关系不变`);
  assert.ok(now.ok, `${op}: 连线端点落在地点上`);
}
// A site id given two positions by two layers is reported and not linked.
writeFileSync(join(dir, "moved.csv"), "site_id,longitude,latitude\nLima,-70,-15\n");
const moved = await importData("moved.csv");
await ev((moved) => {
  const m = window.taijitreeGui.figure.panels[1].app;
  m.addLayer("point", { source: { dataset: moved, spec: { mode: "raw", site: "site_id", lon: "longitude", lat: "latitude" } } });
}, moved);
await page.waitForTimeout(100);
const amb = await links();
assert.deepEqual(amb.ambiguous, ["Lima"], "同一地点 ID 位置不一致时报告且不连线");
assert.equal(amb.n, 6);
assert.match(await page.textContent("#figLinkReport"), /Lima/);
await ev(() => {
  const m = window.taijitreeGui.figure.panels[1].app;
  m.removeLayer(m.layers[0].id);
  m.updateLayer("layer1", { visible: true });
});

// ---- Scene F: project round trip ----
const state = () => ev(() => {
  const m = window.taijitreeGui.figure.panels[1].app;
  return { layers: m.layers, active: m.activeLayer, legend: m.legend, legends: m.legends().map((g) => [g.layer, g.field, g.title]) };
});
const saved = await state();
const [dl] = await Promise.all([page.waitForEvent("download"), ev(() => window.taijitreeGui.exportProject())]);
await dl.saveAs(join(dir, "layers.taijitree.gz"));
await ev(() => window.taijitreeGui.figure.removePanel());
await page.setInputFiles("#projectFile", join(dir, "layers.taijitree.gz"));
await page.waitForFunction(() => !document.getElementById("projectDlg").hidden || window.taijitreeGui.figure.count === 2, null, { timeout: 10000 });
if (await page.evaluate(() => !document.getElementById("projectDlg").hidden)) await page.click("#projectDlgDiscard");
await page.waitForFunction(() => window.taijitreeGui.figure.count === 2 && window.taijitreeGui.figure.link?.match);
assert.deepEqual(await state(), saved, "项目恢复图层顺序、可见性、名称、映射、颜色与图例");

// ---- Scene G: exports keep the layer order, skip hidden layers and match the preview ----
await ev(() => window.taijitreeGui.figure.panels[1].app.updateLayer("layer2", { visible: false }));
async function exportFile(button, name) {
  if (await page.isHidden("#exportList")) await page.click("#exportMenu");
  const [d] = await Promise.all([page.waitForEvent("download"), page.click(button)]);
  const path = join(dir, name);
  await d.saveAs(path);
  return path;
}
const svg = readFileSync(await exportFile("#exportSvg", "layers.svg"), "utf8");
assert.ok(!/#ff0000|#FF0000|rgb\(255,0,0\)/i.test(svg.replace(/<text[^>]*>[^<]*<\/text>/g, "")), "隐藏的红色方块图层不在 SVG 中");
const pdf = await exportFile("#exportPdf", "layers.pdf");
execFileSync("pdftoppm", ["-r", "96", "-singlefile", pdf, join(dir, "layers")]);
const ppm = readFileSync(join(dir, "layers.ppm"));
const [, w] = ppm.toString("latin1", 0, 30).split(/\s+/).map(Number);
const off = ppm.indexOf("\n255\n") + 5;
const pixel = (x, y) => [0, 1, 2].map((k) => ppm[off + (Math.round(y) * w + Math.round(x)) * 3 + k]);
const probes = await ev(() => {
  const f = window.taijitreeGui.figure;
  const m = f.panels[1].app;
  m.renderNow();
  const dpr = m.canvas.width / m.size.w;
  const g = m.canvas.getContext("2d");
  // Inside the top symbol at the site, away from its outline and slice edges.
  const radius = (id) => {
    for (const l of m.layers) {
      if (!l.visible) continue;
      const mk = m.layerMarks(l.id);
      const i = mk?.sites.findIndex((s) => s.id === id) ?? -1;
      if (i >= 0 && mk.radii[i] > 0) return mk.radii[i];
    }
    return 4;
  };
  return ["Beijing", "Nairobi", "Madrid", "Quito"].map((id) => {
    const [x, y] = m.anchor(m.siteIndex(id));
    const r = radius(id);
    const off = [0.5 * r * Math.sin(0.3), -0.5 * r * Math.cos(0.3)];
    return { id, x: x + f.rects[1].x + off[0], y: y + f.rects[1].y + off[1], rgb: Array.from(g.getImageData(Math.round((x + off[0]) * dpr), Math.round((y + off[1]) * dpr), 1, 1).data).slice(0, 3) };
  });
});
for (const p of probes) {
  const got = pixel(p.x, p.y);
  assert.ok(got.every((v, k) => Math.abs(v - p.rgb[k]) <= 8), `PDF 中 ${p.id} 处的图层叠加与预览一致 ${got} / ${p.rgb}`);
}
const png = await exportFile("#exportPng", "layers.png");
assert.ok(readFileSync(png).length > 10000);
await ev(() => window.taijitreeGui.figure.panels[1].app.updateLayer("layer2", { visible: true }));

// ---- Scene H: tables with problems ----
const bad = await importData("bad.csv");
await page.selectOption("#mapLayerAdd", "pie");
await page.selectOption("#mapDataset", bad);
await page.selectOption("#mapMode", "long");
await page.selectOption("#mapSite", "site");
await page.selectOption("#mapLon", "lon");
await page.selectOption("#mapLat", "lat");
await page.selectOption("#mapCategory", "g");
await page.selectOption("#mapCount", "n");
const badState = await ev(() => {
  const m = window.taijitreeGui.figure.panels[1].app;
  const r = m.layerData().result;
  const mk = m.layerMarks(m.activeLayer);
  return { sites: r.sites.map((s) => [s.id, s.n]), issues: [r.issues.badCoord, r.issues.outOfRange], drawn: mk.radii.map((x) => x > 0), report: document.getElementById("mapReport").textContent, slices: mk.fills.map((f) => f.slices.map((s) => s[1])) };
});
assert.deepEqual(badState.sites, [["A", 0], ["D", 4]]);
assert.deepEqual(badState.issues, [[3], [4]], "缺失与越界坐标的行被报告");
assert.deepEqual(badState.drawn, [false, true], "总量为零的饼图不绘制");
assert.deepEqual(badState.slices[1], [3, 1], "饼图扇区为真实数量");
assert.match(badState.report, /3[\s\S]*4/);
// A mapped column the dataset no longer has: reported, nothing drawn, nothing else touched.
await ev(() => {
  const m = window.taijitreeGui.figure.panels[1].app;
  m.setLayerSpec(m.activeLayer, { category: "gone" });
});
const gone = await ev(() => {
  const m = window.taijitreeGui.figure.panels[1].app;
  return { sites: m.layerData().result.sites.length, report: document.getElementById("mapReport").textContent, others: m.layers.filter((l) => l.id !== m.activeLayer).map((l) => m.layerMarks(l.id)?.sites.length ?? 0) };
});
assert.equal(gone.sites, 0);
assert.match(gone.report, /gone/, "缺失的映射字段被报告");
assert.ok(gone.others.every((n) => n > 0), "其他图层不受影响");
// An empty layer (no dataset) draws nothing and breaks nothing.
await ev(() => {
  const m = window.taijitreeGui.figure.panels[1].app;
  m.addLayer("bubble", { source: null });
  m.renderNow();
});
assert.equal(await ev(() => window.taijitreeGui.figure.panels[1].app.layerMarks(window.taijitreeGui.figure.panels[1].app.activeLayer)), null);

assert.deepEqual(errors, [], errors.join("\n"));
console.log("e2e-map-layers: ok", dir);
await browser.close();
