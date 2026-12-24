import { chromium } from "playwright-core";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { homedir, tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import assert from "node:assert/strict";

import { openTreeFile } from "./gui.mjs";
// Tree + map: site table import and counts, positions in each projection, links from tips to sites, export and project.
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const exe = ["chromium_headless_shell-1217/chrome-headless-shell-linux64/chrome-headless-shell", "chromium_headless_shell-1208/chrome-headless-shell-linux64/chrome-headless-shell"].map((p) => join(homedir(), ".cache/ms-playwright", p)).find(existsSync);
const dir = mkdtempSync(join(tmpdir(), "tt-map-"));
const browser = await chromium.launch({ executablePath: process.env.CHROME || exe, args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
const page = await browser.newPage({ viewport: { width: 1500, height: 900 }, locale: "zh-CN", acceptDownloads: true });
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));
page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
await page.goto(pathToFileURL(join(root, "index.html")).href + "?legacyFixture");
await page.waitForFunction(() => window.taijitree?.tree);

writeFileSync(join(dir, "tree.nwk"), "((S001:1,S002:1):1,((S003:1,S004:1):1,((S005:1,S006:1):1,(S007:1,S008:1):1):1):1);");
// Beijing, Chengdu (two samples), Nairobi, Lima, a site in the Gulf of Guinea; S009 repeats S001, row 10 lacks a longitude,
// row 11 is out of range, Site02 appears again with other coordinates, row 13 has no category.
const raw = [
  "sample_id,site_id,longitude,latitude,haplogroup",
  "S001,Site01,116.4,39.9,A",
  "S002,Site01,116.4,39.9,B",
  "S003,Site02,104.1,30.7,A",
  "S004,Site02,104.1,30.7,A",
  "S005,Site03,36.8,-1.3,C",
  "S006,Site04,-77.0,-12.0,B",
  "S007,Site05,0,0,A",
  "S001,Site03,36.8,-1.3,C",
  "S009,Site04,-77.0,-12.0,C",
  "S010,Site06,,10,A",
  "S011,Site06,200,10,A",
  "S012,Site02,105,31,B",
  "S008,Site03,36.8,-1.3,",
].join("\n");
writeFileSync(join(dir, "samples.csv"), raw + "\n");
writeFileSync(join(dir, "relations.csv"), "sample_id,site_id\nS001,Site01\nS002,Site01\nS003,Site02\nS004,Site02\nS005,Site03\nS006,Site04\nS007,Site05\nS008,Site03\nS999,Site01\n");

await openTreeFile(page, join(dir, "tree.nwk"));
await page.waitForFunction(() => window.taijitree.tree?.n === 8);
await page.click("#figAddMenu");
await page.click("#figAddMap");
await page.waitForFunction(() => window.taijitreeGui.figure.count === 2 && window.taijitreeGui.figure.panels[1].type === "map");
assert.ok(await page.evaluate(() => !document.getElementById("mapData").hidden && document.querySelector(".map-active") && getComputedStyle(document.getElementById("gh-layout").closest(".group")).display === "none"), "地图为当前画板时侧栏显示地图设置、隐藏树设置");

// A new map opens with the simulated points; bubbles and pies load from the example list.
await page.waitForFunction(() => window.taijitreeGui.figure.panels[1].app.layerData().result?.sites.length === 24);
const ex = async (key) => {
  if (await page.evaluate(() => document.getElementById("gb-mapHelp").hidden)) await page.click("#gh-mapHelp");
  await page.selectOption("#mapExample", key);
  await page.click("#mapExampleLoad");
  return page.evaluate(() => {
    const m = window.taijitreeGui.figure.panels[1].app;
    return { glyph: m.layer().type, sites: m.layerData().result.sites.length, n: m.layerData().result.sites.reduce((a, s) => a + s.n, 0), cats: m.layerData().result.categories, name: window.taijitreeGui.hub.get(m.layer().source.dataset).name };
  });
};
// Tables come into the figure once through the data centre; a map or the links then choose the dataset.
const datasetOf = (name) => page.evaluate((name) => window.taijitreeGui.hub.list().find((d) => d.fileName === name)?.id ?? null, name);
async function importData(name) {
  await page.setInputFiles("#dvImportFile", join(dir, name));
  await page.waitForFunction((name) => window.taijitreeGui.hub.list().some((d) => d.fileName === name), name);
  return datasetOf(name);
}
async function mapData(name) {
  const id = (await datasetOf(name)) ?? (await importData(name));
  await page.selectOption("#mapDataset", id);
  await page.waitForFunction((id) => window.taijitreeGui.figure.panels[1].app.layer()?.source?.dataset === id, id);
  return id;
}
assert.deepEqual(await page.evaluate(() => window.taijitreeGui.figure.panels[1].app.layer().type), "point", "默认载入散点示例");
const bub = await ex("bubbles");
const pie = await ex("pies");
const extdata = (f) => readFileSync(join(root, "../inst/extdata", f), "utf8").trim().split("\n").length - 1;
assert.deepEqual([bub.glyph, bub.sites, bub.n, bub.name], ["bubble", 24, extdata("map_bubbles.csv"), "map_bubbles.csv"]);
assert.deepEqual([pie.glyph, pie.sites, pie.n, pie.cats.length], ["pie", 24, extdata("map_pies.csv"), 5]);
await page.click("#codeToggle");
await page.waitForFunction(() => document.getElementById("codeText").textContent.includes('system.file("extdata", "map_pies.csv"'));
await page.click("#codeToggle");

// Online base map (tiles answered here, not fetched from OpenStreetMap): Mercator, attribution, tiles in the exports.
const { deflateSync } = await import("node:zlib");
const tilePng = (() => {
  const crc = (b) => { let c = ~0; for (const x of b) { c ^= x; for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1)); } return ~c >>> 0; };
  const chunk = (type, data) => { const t = Buffer.from(type); const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const c = Buffer.alloc(4); c.writeUInt32BE(crc(Buffer.concat([t, data]))); return Buffer.concat([len, t, data, c]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(256, 0); ihdr.writeUInt32BE(256, 4); ihdr[8] = 8; ihdr[9] = 2;
  const raw = Buffer.alloc(256 * (1 + 256 * 3)); for (let y = 0; y < 256; y++) for (let x = 0; x < 256; x++) raw.set([170, 211, 223], y * 769 + 1 + x * 3);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
})();
let tileHits = 0;
await page.route("https://tile.openstreetmap.org/**", (route) => (tileHits++, route.fulfill({ status: 200, contentType: "image/png", headers: { "access-control-allow-origin": "*" }, body: tilePng })));
page.once("dialog", d => d.accept());
await page.selectOption("#mapBasemap", "osm");
const osm = await page.evaluate(async () => {
  const m = window.taijitreeGui.figure.panels[1].app;
  const failed = (await m.tilesReady()) + (await m.tilesReady(m.canvas.width / m.view.w));
  m.renderNow();
  const d = m.canvas.getContext("2d").getImageData(5, Math.round(m.canvas.height / 2), 1, 1).data;
  return { projection: m.projection, disabled: document.getElementById("mapProjection").disabled, failed, px: Array.from(d).slice(0, 3) };
});
assert.deepEqual(osm, { projection: "mercator", disabled: true, failed: 0, px: [170, 211, 223] }, "OSM 底图：墨卡托、瓦片已绘制");
assert.ok(tileHits > 0);
async function exportOne(button, name) {
  await page.click("#exportMenu");
  const [dl] = await Promise.all([page.waitForEvent("download"), page.click(button)]);
  const path = join(dir, name);
  await dl.saveAs(path);
  return path;
}
const osmSvg = readFileSync(await exportOne("#exportSvg", "osm.svg"), "utf8");
assert.ok(osmSvg.includes('<image x="') && osmSvg.includes("data:image/png;base64,") && osmSvg.includes("OpenStreetMap contributors"), "SVG 中底图为图片并保留署名");
const osmPdf = await exportOne("#exportPdf", "osm.pdf");
assert.ok(readFileSync(osmPdf).includes("/Subtype /Image"), "PDF 中底图为图片");
assert.ok(execFileSync("pdftotext", [osmPdf, "-"], { encoding: "utf8" }).includes("OpenStreetMap contributors"));
execFileSync("pdftoppm", ["-png", "-r", "96", "-singlefile", osmPdf, join(dir, "osm-pdf")]);
await page.selectOption("#mapBasemap", "offline");
assert.equal(await page.evaluate(() => document.getElementById("mapProjection").disabled), false);

// Central parallel: the latitude sits at the vertical centre of the panel.
await page.selectOption("#mapProjection", "mercator");
await page.fill("#mapParallel", "30");
await page.dispatchEvent("#mapParallel", "change");
const cp = await page.evaluate(() => {
  const m = window.taijitreeGui.figure.panels[1].app;
  return m.screen(0, 30)[1] - m.view.h / 2;
});
assert.ok(Math.abs(cp) < 1e-6, `北纬 30° 位于画板垂直中心 ${cp}`);
await page.fill("#mapParallel", "");
await page.dispatchEvent("#mapParallel", "change");
await page.selectOption("#mapProjection", "natural_earth");

// Each example loaded as a layer of its own; the pie layer keeps the rest of this test to one layer.
assert.deepEqual(await page.evaluate(() => window.taijitreeGui.figure.panels[1].app.layers.map((l) => l.type)), ["pie", "bubble", "point"], "示例各为一个图层");
await page.evaluate(() => {
  const m = window.taijitreeGui.figure.panels[1].app;
  for (const l of m.layers.slice(1)) m.removeLayer(l.id);
});
await mapData("samples.csv");
const res = await page.evaluate(() => {
  const m = window.taijitreeGui.figure.panels[1].app;
  return { spec: m.layer().source.spec, glyph: m.layer().type, issues: m.layerData().result.issues, sites: m.layerData().result.sites.map((s) => ({ id: s.id, lon: s.lon, lat: s.lat, n: s.n, counts: Object.fromEntries(s.counts) })), report: document.getElementById("mapReport").textContent };
});
assert.deepEqual([res.spec.mode, res.spec.site, res.spec.lon, res.spec.lat, res.spec.sample, res.spec.category], ["raw", "site_id", "longitude", "latitude", "sample_id", "haplogroup"], "按列名猜出各列");
assert.equal(res.glyph, "pie", "有多个分类时默认饼图");
// Independent count from the raw rows, applying the documented rules.
const rows = raw.split("\n").slice(1).map((l) => l.split(","));
const seen = new Set();
const expect = new Map();
rows.forEach(([sid, site, lon, lat, cat]) => {
  const x = Number(lon), y = Number(lat);
  if (!site || lon === "" || lat === "" || !Number.isFinite(x) || !Number.isFinite(y) || Math.abs(x) > 180 || Math.abs(y) > 90) return;
  if (seen.has(sid)) return;
  seen.add(sid);
  if (!expect.has(site)) expect.set(site, { id: site, lon: x, lat: y, n: 0, counts: {} });
  const e = expect.get(site);
  e.n++;
  const c = cat || "NA";
  e.counts[c] = (e.counts[c] ?? 0) + 1;
});
assert.deepEqual(res.sites, [...expect.values()], "地点样本数与分类频数与原始数据一致");
assert.deepEqual(res.issues.duplicateSample, [8]);
assert.deepEqual(res.issues.badCoord, [10]);
assert.deepEqual(res.issues.outOfRange, [11]);
assert.deepEqual(res.issues.coordConflict, ["Site02"]);
assert.deepEqual(res.issues.missingCategory, [13]);
assert.ok(res.report.includes("8") && res.report.includes("Site02"), res.report);

// Positions: the base map and the sites share one projection; inland sites lie on land, the Gulf of Guinea site on sea.
async function landCheck(tag) {
  const r = await page.evaluate(() => {
    const m = window.taijitreeGui.figure.panels[1].app;
    const saved = m.layers;
    m.layers = m.layers.map((l) => ({ ...l, visible: false }));
    m.renderNow();
    const ctx = m.canvas.getContext("2d");
    const dpr = m.canvas.width / m.view.w;
    const px = (i) => {
      const [x, y] = m.anchor(i);
      return Array.from(ctx.getImageData(Math.round(x * dpr), Math.round(y * dpr), 1, 1).data).slice(0, 3);
    };
    const inside = (i) => {
      const [x, y] = m.anchor(i);
      return x >= 0 && y >= 0 && x < m.view.w && y < m.view.h;
    };
    const out = m.sites.map((s, i) => ({ id: s.id, rgb: px(i) })).filter((_, i) => inside(i));
    m.layers = saved;
    m.renderNow();
    return out;
  });
  const land = [230, 230, 230];
  for (const s of r) {
    // A coastal site may fall on the coastline (the grey land border).
    const ok = s.id === "Site05" ? s.rgb.every((c) => c >= 252) : s.rgb.every((c) => c >= 160 && c <= land[0] + 3) && Math.max(...s.rgb) - Math.min(...s.rgb) <= 3;
    assert.ok(ok, `${tag}: ${s.id} 位于${s.id === "Site05" ? "海洋" : "陆地"} ${s.rgb}`);
  }
}
await landCheck("Natural Earth");
const fitted = await page.evaluate(() => {
  const m = window.taijitreeGui.figure.panels[1].app;
  return { kind: m.extent.kind, inside: m.sites.every((_, i) => {
    const [x, y] = m.anchor(i);
    return x > 0 && y > 0 && x < m.view.w && y < m.view.h;
  }) };
});
assert.deepEqual(fitted, { kind: "sites", inside: true }, "默认适配采样点，全部地点在视图内");
for (const proj of ["equal_earth", "equirectangular", "mercator"]) {
  await page.selectOption("#mapProjection", proj);
  await page.waitForTimeout(50);
  await landCheck(proj);
}
// Anchors against the projection formulas written out here.
const anchors = await page.evaluate(() => {
  const m = window.taijitreeGui.figure.panels[1].app;
  return { view: m.view, a: m.sites.map((_, i) => m.anchor(i)), sites: m.sites.map((s) => [s.lon, s.lat]) };
});
const merc = (lon, lat) => [(lon * Math.PI) / 180, Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360))];
anchors.sites.forEach(([lon, lat], i) => {
  const [x, y] = merc(lon, lat);
  const v = anchors.view;
  assert.ok(Math.abs((x - v.cx) * v.s + v.w / 2 - anchors.a[i][0]) < 1e-6 && Math.abs(v.h / 2 - (y - v.cy) * v.s - anchors.a[i][1]) < 1e-6, "墨卡托位置");
});
await page.selectOption("#mapExtent", "country");
await page.selectOption("#mapCountry", "CHN");
await page.waitForTimeout(50);
const inView = await page.evaluate(() => {
  const m = window.taijitreeGui.figure.panels[1].app;
  return m.sites.map((s, i) => {
    const [x, y] = m.anchor(i);
    return [s.id, x >= 0 && x <= m.view.w && y >= 0 && y <= m.view.h];
  });
});
assert.deepEqual(inView.filter(([, v]) => v).map(([id]) => id), ["Site01", "Site02"], "国家范围只显示中国的地点");
await landCheck("中国");
// Central meridian: sites on both sides of the 180th meridian centre the map on the Pacific, land is cut at the new edge.
await page.selectOption("#mapExtent", "world");
await page.selectOption("#mapProjection", "natural_earth");
await page.check("#mapGraticule");
const pacific = await page.evaluate(() => {
  const m = window.taijitreeGui.figure.panels[1].app;
  m.setCentralMeridian(160);
  const lon0 = m.projected.lon0;
  const texts = [];
  const stub = new Proxy({}, { get: (_, k) => (k === "fillText" ? (t) => texts.push(t) : () => {}), set: () => true });
  m.drawGraticule(stub);
  m.setCentralMeridian("auto");
  return { lon0, auto: m.projected.lon0, texts };
});
assert.equal(pacific.lon0, 160);
assert.equal(pacific.auto, 0, "采样点未跨越 180° 经线时自动中央经线为 0");
for (const s of ["160°E", "100°E", "30°N", "30°S"]) assert.ok(pacific.texts.includes(s), `经纬度标签 ${s}: ${pacific.texts.join(" ")}`);
await page.uncheck("#mapGraticule");
await landCheck("中央经线自动");
await page.selectOption("#mapExtent", "sites");

// Long and wide tables give the same counts as the raw samples.
const sites = res.sites;
writeFileSync(join(dir, "long.tsv"), ["site\tlon\tlat\thaplogroup\tn", ...sites.flatMap((s) => Object.entries(s.counts).map(([c, k]) => `${s.id}\t${s.lon}\t${s.lat}\t${c}\t${k}`))].join("\n") + "\n");
const cats = ["A", "B", "C", "NA"];
writeFileSync(join(dir, "wide.csv"), ["site,lon,lat," + cats.join(","), ...sites.map((s) => `${s.id},${s.lon},${s.lat},${cats.map((c) => s.counts[c] ?? 0).join(",")}`)].join("\n") + "\n");
for (const f of ["long.tsv", "wide.csv"]) {
  await mapData(f);
  const r = await page.evaluate(() => {
    const m = window.taijitreeGui.figure.panels[1].app;
    return { mode: m.layer().source.spec.mode, sites: m.layerData().result.sites.map((s) => ({ id: s.id, n: s.n, counts: Object.fromEntries([...s.counts].filter(([, k]) => k > 0)) })) };
  });
  assert.equal(r.mode, f.startsWith("long") ? "long" : "wide");
  assert.deepEqual(r.sites, sites.map((s) => ({ id: s.id, n: s.n, counts: s.counts })), `${f} 统计与原始样本一致`);
}
await mapData("samples.csv");
assert.equal(await page.evaluate(() => window.taijitreeGui.hub.list().filter((d) => d.fileName === "samples.csv").length), 1, "选回已导入的数据集，不重复导入");

// Tree + map links: several tips to one site; the ends sit on the tips and on the sites.
await page.selectOption("#figLinkData", await importData("relations.csv"));
await page.waitForFunction(() => window.taijitreeGui.figure.link?.match);
const lk = await page.evaluate(() => {
  const f = window.taijitreeGui.figure;
  const [T, M] = f.panels;
  const t = T.app.tree;
  const name = (v) => t.labelText.slice(t.labelOff[v], t.labelOff[v + 1]);
  const want = Array.from(f.link.match.from, (v, k) => {
    const [x, y] = T.app.scene.point(v);
    const i = f.link.match.to[k];
    const [mx, my] = M.app.anchor(i);
    return { tip: name(v), site: M.app.sites[i].id, a: [T.app.view.screenX(x) + f.rects[0].x, T.app.view.screenY(y) + f.rects[0].y], b: [mx + f.rects[1].x, my + f.rects[1].y] };
  });
  return { want, got: f.cubics().cubics.map((c) => [c[0], c[1], c[6], c[7]]), unmatched: f.link.match.unmatchedFrom, from: f.link.fromCol, to: f.link.toCol };
});
assert.deepEqual([lk.from, lk.to], ["sample_id", "site_id"]);
assert.deepEqual(lk.unmatched, ["S999"], "树中不存在的样本被报告");
assert.equal(lk.want.length, 8);
assert.deepEqual(lk.want.filter((w) => w.site === "Site03").map((w) => w.tip).sort(), ["S005", "S008"], "多个 tip 连到同一地点");
for (const w of lk.want) assert.ok(lk.got.some((g) => Math.hypot(g[0] - w.a[0], g[1] - w.a[1]) < 0.01 && Math.hypot(g[2] - w.b[0], g[3] - w.b[1]) < 0.01), `连线 ${w.tip}–${w.site}`);
// Zoom and pan the map: the links follow the sites.
await page.evaluate(() => {
  const m = window.taijitreeGui.figure.panels[1].app;
  m.zoomBy(m.view.w / 2, m.view.h / 2, 1.5);
  m.view.cx += 20 / m.view.s;
  m.renderNow();
});
await page.waitForTimeout(80);
const moved = await page.evaluate(() => {
  const f = window.taijitreeGui.figure;
  const M = f.panels[1].app;
  const ends = f.cubics().cubics.map((c) => [c[6] - f.rects[1].x, c[7] - f.rects[1].y]);
  return ends.every(([x, y]) => M.sites.some((_, i) => Math.hypot(M.anchor(i)[0] - x, M.anchor(i)[1] - y) < 0.01));
});
assert.ok(moved, "缩放平移地图后连线仍落在地点上");
// Selecting a site highlights its links; a filter keeps the links of one site.
const hot = await page.evaluate(() => {
  const f = window.taijitreeGui.figure;
  const M = f.panels[1].app;
  M.zoomBy(0, 0, 1);
  M.fit();
  M.select(M.sites.findIndex((s) => s.id === "Site01"));
  const c = f.cubics();
  return c.cubics.length - c.hot;
});
assert.equal(hot, 2, "选中 Site01 高亮其两条连线");
await page.fill("#figLinkFilter", "C");
await page.dispatchEvent("#figLinkFilter", "change");
const filtered = await page.evaluate(() => window.taijitreeGui.figure.link.keep.count);
assert.equal(filtered, 3, "按分类 C 筛选：Site03 的两条与 Site04 的一条");
await page.fill("#figLinkFilter", "");
await page.dispatchEvent("#figLinkFilter", "change");
await page.evaluate(() => window.taijitreeGui.figure.panels[1].app.select(-1));
await page.waitForTimeout(100);
await page.screenshot({ path: join(dir, "tree-map.png") });

// Export of the tree + map figure.
async function exportFile(button, name) {
  await page.click("#exportMenu");
  const [dl] = await Promise.all([page.waitForEvent("download"), page.click(button)]);
  const path = join(dir, name);
  await dl.saveAs(path);
  return path;
}
const svg = readFileSync(await exportFile("#exportSvg", "map.svg"), "utf8");
for (const s of [">A</text>", ">S001</text>", "C"]) assert.ok(svg.includes(s), `SVG 含 ${s}`);
const pdf = await exportFile("#exportPdf", "map.pdf");
const text = execFileSync("pdftotext", [pdf, "-"], { encoding: "utf8" });
for (const s of ["S001", "A", "B", "C"]) assert.ok(text.split(/\s+/).includes(s), `PDF 文字 ${s}`);
execFileSync("pdftoppm", ["-png", "-r", "96", "-singlefile", pdf, join(dir, "map-pdf")]);
await exportFile("#exportPng", "map.png");

// Code and project.
await page.click("#codeToggle");
await page.waitForFunction(() => document.getElementById("codeText").textContent.includes("add_map_panel"));
const code = await page.evaluate(() => document.getElementById("codeText").textContent);
for (const s of ['samples <- readr::read_csv("samples.csv"', 'add_map_panel(samples, id = "map1", longitude = "longitude", latitude = "latitude", site = "site_id", sample = "sample_id", category = "haplogroup", glyph = "pie")', 'add_panel_links(relations, from = "tree1", from_id = "sample_id", to = "map1", to_id = "site_id")']) assert.ok(code.includes(s), `代码含 ${s}\n${code}`);
await page.selectOption("#mapLayerAdd", "bubble");
const [dl] = await Promise.all([page.waitForEvent("download"), page.evaluate(() => window.taijitreeGui.exportProject())]);
await dl.saveAs(join(dir, "map.taijitree.gz"));
await page.evaluate(() => window.taijitreeGui.figure.removePanel());
await page.setInputFiles("#projectFile", join(dir, "map.taijitree.gz"));
await page.waitForFunction(() => !document.getElementById("projectDlg").hidden || window.taijitreeGui.figure.count === 2, null, { timeout: 10000 });
if (await page.evaluate(() => !document.getElementById("projectDlg").hidden)) await page.click("#projectDlgDiscard");
await page.waitForFunction(() => window.taijitreeGui.figure.count === 2 && window.taijitreeGui.figure.link?.match);
const back = await page.evaluate(() => {
  const f = window.taijitreeGui.figure;
  const m = f.panels[1].app;
  return { type: f.panels[1].type, glyph: m.layer().type, sites: m.layerData().result.sites.length, n: m.layerData().result.sites.map((s) => s.n), linked: f.link.match.from.length };
});
assert.deepEqual(back, { type: "map", glyph: "bubble", sites: 5, n: res.sites.map((s) => s.n), linked: 8 }, "项目恢复地图、数据、样式与连线");
// The same figure built in R opens in Studio with the same sites, counts and links.
writeFileSync(join(dir, "fig.R"), `
devtools::load_all(${JSON.stringify(join(root, ".."))}, quiet = TRUE)
samples <- utils::read.csv(${JSON.stringify(join(dir, "samples.csv"))}, na.strings = "")
rel <- utils::read.csv(${JSON.stringify(join(dir, "relations.csv"))})
p <- taijitree(ape::read.tree(${JSON.stringify(join(dir, "tree.nwk"))}), verbose = FALSE) |> add_rectangular_tree() |> add_tip_labels()
fig <- suppressWarnings(taijifigure() |> add_tree_panel(p) |>
  add_map_panel(samples, longitude = "longitude", latitude = "latitude", site = "site_id", sample = "sample_id",
                category = "haplogroup", glyph = "pie", extent = "Asia", projection = "mercator") |>
  add_panel_links(rel, from = "tree1", from_id = "sample_id", to = "map1", to_id = "site_id"))
export_studio_project(fig, ${JSON.stringify(join(dir, "r-map.taijitree.gz"))})
s <- fig$panels[[2]]$layers[[1]]$sites$sites
cat(jsonlite::toJSON(list(n = vapply(s, function(x) x$n, 0), linked = length(fig$links[[1]]$report$linked))))
`);
const rOut = JSON.parse(execFileSync("Rscript", [join(dir, "fig.R")], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim().split("\n").pop());
await page.setInputFiles("#projectFile", join(dir, "r-map.taijitree.gz"));
await page.waitForFunction(() => !document.getElementById("projectDlg").hidden || window.taijitreeGui.figure.panels[1]?.app.extent?.kind === "continent", null, { timeout: 10000 });
if (await page.evaluate(() => !document.getElementById("projectDlg").hidden)) await page.click("#projectDlgDiscard");
await page.waitForFunction(() => window.taijitreeGui.figure.panels[1]?.app.extent?.kind === "continent" && window.taijitreeGui.figure.link?.match);
const fromR = await page.evaluate(() => {
  const f = window.taijitreeGui.figure;
  const m = f.panels[1].app;
  return { n: m.layerData().result.sites.map((s) => s.n), linked: f.link.match.from.length, extent: m.extent, projection: m.projection, glyph: m.layer().type, expr: window.taijitreeGui.hub.get(m.layer().source.dataset).expr };
});
assert.deepEqual(fromR.n, rOut.n, "R 与 Studio 的地点样本数相同");
assert.equal(fromR.linked, rOut.linked[0], "R 与 Studio 连接数相同");
assert.deepEqual([fromR.extent, fromR.projection, fromR.glyph, fromR.expr], [{ kind: "continent", value: "Asia" }, "mercator", "pie", "samples"]);
await page.waitForTimeout(300);
await page.screenshot({ path: join(dir, "from-r.png") });
assert.deepEqual(errors, [], errors.join("\n"));
console.log("e2e-map: ok", dir);
await browser.close();
