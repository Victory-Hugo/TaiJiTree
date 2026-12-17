import { chromium } from "playwright-core";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { homedir, tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import assert from "node:assert/strict";
import { zip } from "./geo-helpers.mjs";

import { openTreeFile } from "./gui.mjs";
// Geographic layers (shapefiles, GeoTIFFs) in the map panel: import, style, order and visibility, exports that agree with
// the preview, project round trip with the data file chosen again, R code, files with problems, the central meridian.
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const exe = ["chromium_headless_shell-1217/chrome-headless-shell-linux64/chrome-headless-shell", "chromium_headless_shell-1208/chrome-headless-shell-linux64/chrome-headless-shell"].map((p) => join(homedir(), ".cache/ms-playwright", p)).find(existsSync);
const fx = join(root, "test/fixtures/geo");
const dir = mkdtempSync(join(tmpdir(), "tt-geo-"));
const browser = await chromium.launch({ executablePath: process.env.CHROME || exe, args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
const page = await browser.newPage({ viewport: { width: 1500, height: 900 }, locale: "zh-CN", acceptDownloads: true, deviceScaleFactor: 1 });
const errors = [];
const uploads = [];
page.on("pageerror", (e) => errors.push(String(e)));
page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
// Nothing a user opens may leave the page: every request other than the page's own files is recorded.
page.on("request", (r) => {
  const u = r.url();
  if (!u.startsWith("file:") && !u.startsWith("blob:") && !u.startsWith("data:")) uploads.push(`${r.method()} ${u}`);
  if (r.method() !== "GET" && r.method() !== "HEAD") uploads.push(`${r.method()} ${u}`);
});
await page.goto(pathToFileURL(join(root, "index.html")).href + "?legacyFixture");
await page.waitForFunction(() => window.taijitree?.tree);
const ev = (f, arg) => page.evaluate(f, arg);
const map = "window.taijitreeGui.figure.panels[1].app";

writeFileSync(join(dir, "tree.nwk"), "((S1:1,S2:1):1,(S3:1,S4:1):1);");
await openTreeFile(page, join(dir, "tree.nwk"));
await page.waitForFunction(() => window.taijitree.tree?.n === 4);
await page.click("#figAddMenu");
await page.click("#figAddMap");
await page.waitForFunction(() => window.taijitreeGui.figure.panels[1]?.app.layers.length === 1);
await ev(() => {
  const m = window.taijitreeGui.figure.panels[1].app;
  for (const l of [...m.layers]) m.removeLayer(l.id);
  m.setProjection("equirectangular");
  m.setExtent({ kind: "custom", value: [95, 15, 135, 55] });
});
await page.waitForFunction(() => window.taijitreeGui.figure.panels[1].app.layers.length === 0);
const layers = () => ev(() => window.taijitreeGui.figure.panels[1].app.layers.map((l) => ({ id: l.id, type: l.type, visible: l.visible, source: l.geo?.source })));
const gui = (f, arg) => ev(f, arg);

async function addGeo(type, files, { expectLayers } = {}) {
  const [fc] = await Promise.all([page.waitForEvent("filechooser"), page.selectOption("#mapLayerAdd", type)]);
  await fc.setFiles(files);
  await page.waitForFunction(() => document.getElementById("mapGeoBusy").hidden);
  if (expectLayers != null) await page.waitForFunction((n) => window.taijitreeGui.figure.panels[1].app.layers.length === n, expectLayers, { timeout: 10000 });
}
const waitFrame = () => page.waitForFunction(() => {
  const m = window.taijitreeGui.figure.panels[1].app;
  m.renderNow();
  return m.layers.filter((l) => l.type === "raster" && l.visible).every((l) => { const s = m.rasters.get(l.id); return s && s.key && s.key === s.want && !s.job; });
}, null, { timeout: 15000 });
// Preview pixel at a longitude/latitude of the map panel.
const preview = (lon, lat) => ev(([lon, lat]) => {
  const m = window.taijitreeGui.figure.panels[1].app;
  m.renderNow();
  const [x, y] = m.screen(lon, lat);
  const dpr = m.canvas.width / m.size.w;
  return Array.from(m.canvas.getContext("2d").getImageData(Math.round(x * dpr), Math.round(y * dpr), 1, 1).data);
}, [lon, lat]);
const where = (lon, lat) => ev(([lon, lat]) => {
  const f = window.taijitreeGui.figure;
  const m = f.panels[1].app;
  const [x, y] = m.screen(lon, lat);
  return { x: x + f.rects[1].x, y: y + f.rects[1].y };
}, [lon, lat]);
const near = (a, b, tol, msg) => assert.ok(a.slice(0, 3).every((v, k) => Math.abs(v - b[k]) <= tol), `${msg}: ${a} vs ${b}`);

// ---- A: a shapefile in a ZIP, its style, hole and background ----
const zipPath = join(dir, "regions.zip");
writeFileSync(zipPath, zip(["shp", "shx", "dbf", "prj", "cpg"].map((e) => ({ name: `polys.${e}`, data: readFileSync(join(fx, `polys.${e}`)) }))));
await addGeo("vector", [zipPath], { expectLayers: 1 });
assert.deepEqual((await layers()).map((l) => l.type), ["vector"]);
assert.equal(await page.isVisible("#mapGeoData"), true, "数据源分组出现");
assert.equal(await page.isVisible("#mapData"), false, "散点的数据与符号分组对矢量图层隐藏");
assert.equal(await page.isVisible("#mapSymbol"), false);
assert.match(await page.textContent("#mapGeoInfo"), /regions\.zip[\s\S]*760/);
assert.match(await page.textContent("#mapGeoInfo"), /面|polygon/);
await ev(() => {
  const set = (id, v) => { const el = document.getElementById(id); el.value = v; el.dispatchEvent(new Event("change")); };
  set("mapGeoColor", "#ff0000");
  set("mapGeoBorder", "#000000");
  set("mapGeoLinewidth", "0.3");
});
await ev(() => window.taijitreeGui.figure.panels[1].app.fit());
await page.waitForTimeout(200);
near(await preview(102, 47), [255, 0, 0], 2, "多边形实心处为填充色");
near(await preview(110, 40), [255, 255, 255], 40, "孔洞处露出底图而不是填充色");
assert.ok((await preview(110, 40))[0] > 200 && (await preview(110, 40))[1] > 200, "孔洞不是红色");
near(await preview(131, 22), [255, 0, 0], 2, "多部件要素的另一部分");

// Legends of a layer coloured by an attribute are drawn (colour keys with the layer's opacity).
await ev(() => {
  const set = (id, v) => { const el = document.getElementById(id); el.value = v; el.dispatchEvent(new Event("change")); };
  set("mapGeoColorBy", "category");
});
await page.waitForFunction(() => document.getElementById("mapGeoField").value === "name");
const catLegend = await ev(() => {
  const m = window.taijitreeGui.figure.panels[1].app;
  m.renderNow();
  return { legends: m.legends().map((g) => [g.kind, g.items.length, g.items[0].rgba.length, g.title]), box: !!m.legendBox };
});
assert.deepEqual(catLegend.legends, [["discrete", 3, 4, "name"]], "分类着色的矢量图层有分类图例");
assert.ok(catLegend.box, "图例被绘制");
await ev(() => {
  const set = (id, v) => { const el = document.getElementById(id); el.value = v; el.dispatchEvent(new Event("change")); };
  set("mapGeoColorBy", "none");
});
await page.waitForTimeout(100);
near(await preview(102, 47), [255, 0, 0], 2, "取消按属性着色后回到单一填充色");

// ---- B: a GeoTIFF above it; NoData is transparent; order and visibility ----
await addGeo("raster", [join(fx, "dem.tif")], { expectLayers: 2 });
await waitFrame();
const demColor = await preview(115, 32.5);
assert.ok(demColor[3] === 255 && !(demColor[0] === 255 && demColor[1] === 0), `栅格盖在矢量之上 ${demColor}`);
near(await preview(102.25, 32.75), [255, 0, 0], 2, "NoData 单元透明，露出下面的矢量");
assert.match(await page.textContent("#mapGeoInfo"), /60 × 30/);
assert.equal(await ev(() => window.taijitreeGui.figure.panels[1].app.legends().map((g) => g.kind).join()), "continuous", "连续栅格有色标图例");
const ids = (await layers()).map((l) => l.id);
await ev((id) => window.taijitreeGui.figure.panels[1].app.moveLayer(id, 1), ids[0]);
await waitFrame();
near(await preview(110.1, 32.2), [255, 0, 0], 2, "栅格移到矢量之下后，重叠处是矢量填充");
await ev((id) => window.taijitreeGui.figure.panels[1].app.moveLayer(id, -1), ids[0]);
await waitFrame();
assert.deepEqual(await preview(115, 32.5), demColor, "移回之上，恢复栅格");
await ev((id) => window.taijitreeGui.figure.panels[1].app.updateLayer(id, { visible: false }), ids[0]);
near(await preview(115, 32.5), [255, 0, 0], 2, "隐藏栅格后露出矢量");
assert.equal(await ev(() => window.taijitreeGui.figure.panels[1].app.legends().length), 0, "隐藏的图层没有图例");
await ev((id) => window.taijitreeGui.figure.panels[1].app.updateLayer(id, { visible: true }), ids[0]);
await waitFrame();
// Style: transparency, palette and range.
await ev(() => {
  const set = (id, v) => { const el = document.getElementById(id); el.value = v; el.dispatchEvent(new Event("change")); };
  set("mapGeoRAlpha", "0.5");
});
await waitFrame();
const half = await preview(115, 32.5);
assert.ok(half[0] > demColor[0] || half[1] > demColor[1] || half[2] > demColor[2] || half[0] !== demColor[0], `半透明时与白色底图混合 ${half}`);
await ev(() => {
  const set = (id, v) => { const el = document.getElementById(id); el.value = v; el.dispatchEvent(new Event("change")); };
  set("mapGeoRAlpha", "1");
  set("mapGeoMin", "0");
  set("mapGeoMax", "100");
});
await waitFrame();
assert.deepEqual(await ev(() => window.taijitreeGui.figure.panels[1].app.legends().map((g) => [g.lo, g.hi])), [[0, 100]], "手动数值范围进入图例");
await ev(() => {
  const el = document.getElementById("mapGeoMin"); el.value = ""; el.dispatchEvent(new Event("change"));
  const el2 = document.getElementById("mapGeoMax"); el2.value = ""; el2.dispatchEvent(new Event("change"));
});
await waitFrame();

// A classified raster has a class legend whose keys are drawn.
await addGeo("raster", [join(fx, "class.tif")], { expectLayers: 3 });
await waitFrame();
const classLegend = await ev(() => {
  const m = window.taijitreeGui.figure.panels[1].app;
  m.renderNow();
  return { legends: m.legends().filter((g) => g.kind === "discrete").map((g) => [g.items.map((i) => i.label).join(","), g.items[0].rgba.length]), box: !!m.legendBox };
});
assert.deepEqual(classLegend.legends, [["10,20,30", 4]], "类别栅格的类别图例");
assert.ok(classLegend.box);
await ev(() => { const m = window.taijitreeGui.figure.panels[1].app; const src = m.layers[0].geo.source; m.removeLayer(m.layers[0].id); window.taijitreeGui.geo.remove(src); });
await waitFrame();

// ---- C: exports agree with the preview (PNG, SVG, PDF) ----
async function exportFile(button, name) {
  if (await page.isHidden("#exportList")) await page.click("#exportMenu");
  const [d] = await Promise.all([page.waitForEvent("download"), page.click(button)]);
  const path = join(dir, name);
  await d.saveAs(path);
  return path;
}
const probes = [[115, 32.5], [102.25, 32.75], [102, 47], [131, 22], [110, 40], [125, 27], [108.3, 29.4]];
const expected = [];
for (const [lon, lat] of probes) expected.push({ lon, lat, rgb: await preview(lon, lat), at: await where(lon, lat) });
const svgPath = await exportFile("#exportSvg", "geo.svg");
const svg = readFileSync(svgPath, "utf8");
assert.match(svg, /<image /, "栅格以图像嵌入 SVG");
assert.ok(/fill="rgb\(255,0,0\)"|fill="#ff0000"|fill="#FF0000"/i.test(svg), "矢量多边形在 SVG 中保持矢量路径与填充色");
assert.ok(/<path [^>]*fill="#ff0000"[^>]* d="M[^"]*Z M[^"]*Z/i.test(svg), "矢量要素是带孔洞的真实路径（外环与孔洞在同一路径内），不是整体位图");
assert.equal((svg.match(/<image /g) ?? []).length, 1, "只有栅格图层是图像");
execFileSync("rsvg-convert", ["-o", join(dir, "geo.svg.png"), "-z", "1", svgPath]);
const pdfPath = await exportFile("#exportPdf", "geo.pdf");
const pdfBytes = readFileSync(pdfPath).toString("latin1");
assert.match(pdfBytes, /\/SMask/, "PDF 中栅格的透明区域用软遮罩保留");
assert.match(pdfBytes, /\/Subtype \/Image/);
execFileSync("pdftoppm", ["-r", "96", "-singlefile", pdfPath, join(dir, "geo.pdf")]);
const readPpm = (path) => {
  const b = readFileSync(path);
  const [, w, h] = b.toString("latin1", 0, 30).split(/\s+/).map(Number);
  const off = b.indexOf("\n255\n") + 5;
  return { w, h, at: (x, y) => [0, 1, 2].map((k) => b[off + (Math.round(y) * w + Math.round(x)) * 3 + k]) };
};
execFileSync("pdftoppm", ["-r", "96", "-singlefile", pdfPath, join(dir, "geo.pdf.raw")]);
const pdfImg = readPpm(join(dir, "geo.pdf.raw.ppm"));
const pngPath = await exportFile("#exportPng", "geo.png");
// Decode the PNGs in the page (canvas), the SVG rendering too.
async function decode(path, scale) {
  const data = readFileSync(path).toString("base64");
  return page.evaluate(async ([b64, pts, scale]) => {
    const img = new Image();
    img.src = `data:image/png;base64,${b64}`;
    await img.decode();
    const c = document.createElement("canvas");
    c.width = img.width;
    c.height = img.height;
    const g = c.getContext("2d");
    g.drawImage(img, 0, 0);
    return { w: img.width, h: img.height, px: pts.map((p) => Array.from(g.getImageData(Math.round(p.x * scale), Math.round(p.y * scale), 1, 1).data)) };
  }, [data, expected.map((e) => e.at), scale]);
}
const dpr = 2;
const png = await decode(pngPath, dpr);
const svgPng = await decode(join(dir, "geo.svg.png"), 1);
assert.ok(png.w > 1000, `PNG 为 ${dpr} 倍分辨率 ${png.w}`);
expected.forEach((e, k) => {
  near(png.px[k], e.rgb, 14, `PNG ${e.lon},${e.lat}`);
  near(svgPng.px[k], e.rgb, 14, `SVG ${e.lon},${e.lat}`);
  near(pdfImg.at(e.at.x, e.at.y), e.rgb, 14, `PDF ${e.lon},${e.lat}`);
});

// ---- D: the project keeps layers and the file identity, not the data ----
const projectState = () => ev(() => {
  const m = window.taijitreeGui.figure.panels[1].app;
  return { layers: m.layers, geo: window.taijitreeGui.geo.state() };
});
const saved = await projectState();
const [dl] = await Promise.all([page.waitForEvent("download"), ev(() => window.taijitreeGui.exportProject())]);
const projPath = join(dir, "geo.taijitree.gz");
await dl.saveAs(projPath);
assert.ok(readFileSync(projPath).length < 20000, `项目文件很小，没有嵌入地理数据 (${readFileSync(projPath).length} 字节)`);
await ev(() => window.taijitreeGui.figure.removePanel());
await ev(() => window.taijitreeGui.geo.restore([]));
await page.setInputFiles("#projectFile", projPath);
await page.waitForFunction(() => !document.getElementById("projectDlg").hidden || window.taijitreeGui.figure.count === 2, null, { timeout: 10000 });
if (await page.evaluate(() => !document.getElementById("projectDlg").hidden)) await page.click("#projectDlgDiscard");
await page.waitForFunction(() => window.taijitreeGui.figure.count === 2);
const reopened = await projectState();
assert.deepEqual(reopened.layers, saved.layers, "打开项目恢复图层顺序、可见性与样式");
assert.deepEqual(reopened.geo, saved.geo, "数据源记录（文件名、大小、标识、坐标系、范围）原样恢复");
assert.deepEqual(await ev(() => window.taijitreeGui.geo.list().map((s) => s.status)), ["missing", "missing"], "原始文件不可访问时，数据标识为缺失而图层保留");
assert.equal((await layers()).length, 2, "不会静默删除图层");
await page.click('#mapLayerList li:nth-child(1) .layer-name');
assert.equal(await page.isVisible("#mapGeoBind"), true, "提示重新选择文件");
assert.match(await page.textContent("#mapGeoNote"), /dem\.tif|未载入|not loaded/);
// An export with missing data stops instead of leaving the layers out.
await ev(() => window.taijitreeGui.figure.panels[1].app.fit());
await page.click("#exportMenu");
await page.click("#exportSvg");
await page.waitForFunction(() => !document.getElementById("error").hidden);
assert.match(await page.textContent("#errorText"), /dem|polys/, "导出报告缺失数据的图层");
await page.click("#errorClose").catch(() => {});
// A different file is refused; the right one binds and draws.
const bindTo = async (idx, files) => {
  await page.click(`#mapLayerList li:nth-child(${idx}) .layer-name`);
  const [fc] = await Promise.all([page.waitForEvent("filechooser"), page.click("#mapGeoBind")]);
  await fc.setFiles(files);
  await page.waitForTimeout(400);
};
await bindTo(1, [join(fx, "dem_strip.tif")]);
assert.match(await page.textContent("#mapGeoError"), /不一致|not the one recorded/, "标识不同的文件不能绑定");
assert.equal(await ev(() => window.taijitreeGui.geo.list().find((s) => s.kind === "raster").status), "missing");
await bindTo(1, [join(fx, "dem.tif")]);
await bindTo(2, ["shp", "shx", "dbf", "prj", "cpg"].map((e) => join(fx, `polys.${e}`)));
assert.deepEqual(await ev(() => window.taijitreeGui.geo.list().map((s) => s.status)), ["ready", "ready"]);
await waitFrame();
await ev(() => window.taijitreeGui.figure.panels[1].app.fit());
await page.waitForTimeout(200);
near(await preview(102, 47), [255, 0, 0], 2, "重新绑定后恢复绘制");
assert.deepEqual(await preview(115, 32.5), demColor, "栅格颜色与保存前一致");

// ---- E: R code ----
if ((await page.getAttribute("#codePanel", "data-open")) !== "true") await page.click("#codeToggle");
await page.waitForFunction(() => /add_map_raster_layer/.test(document.getElementById("codeText")?.textContent ?? ""), null, { timeout: 8000 });
const text = await page.textContent("#codeText");
assert.match(text, /add_map_vector_layer\(polys_file, panel = "map1"/, "矢量图层的 R 代码");
assert.match(text, /add_map_raster_layer\(dem_file, panel = "map1"/);
assert.match(text, /polys_file <- "polys\.shp"/, "路径是需用户设置的占位，没有虚构目录");
assert.match(text, /dem_file <- "dem\.tif"/);
assert.match(await page.textContent("#codeNotes"), /数据文件|data files/, "提示用户提供原始数据文件");
async function applyCodeText(t) {
  const done = ev((c) => window.taijitreeGui.applyCode(c), t);
  await page.waitForFunction(() => !document.getElementById("projectDlg").hidden, null, { timeout: 5000 }).catch(() => {});
  if (await page.evaluate(() => !document.getElementById("projectDlg").hidden)) await page.click("#projectDlgDiscard");
  return done;
}
// Reading the code back keeps the layers, in order, bound to the data already loaded.
const before = await layers();
await applyCodeText(text);
await page.waitForTimeout(500);
const after = await layers();
assert.deepEqual(after.map((l) => [l.type, l.visible]), before.map((l) => [l.type, l.visible]), "代码读回后图层顺序一致");
assert.deepEqual(await ev(() => window.taijitreeGui.geo.list().filter((s) => s.status === "ready").length), 2, "同名文件沿用已读入的数据");
await waitFrame();
near(await preview(102, 47), [255, 0, 0], 2, "读回代码后仍正确绘制");
// R code written elsewhere names files that are not loaded: the layers appear with missing data.
const rcode = text.replace('"polys.shp"', '"/data/other/rivers.shp"').replaceAll("polys_file", "rivers_file");
await applyCodeText(rcode);
await page.waitForTimeout(500);
const miss = await ev(() => window.taijitreeGui.geo.list().map((s) => [s.name, s.status, s.path]));
assert.ok(miss.some(([n, st, p]) => n === "rivers" && st === "missing" && p === "/data/other/rivers.shp"), JSON.stringify(miss));
await applyCodeText(text);
await page.waitForTimeout(400);

// ---- F: files with problems; other layers keep working ----
await ev(() => window.taijitreeGui.figure.setActive(1));
await page.waitForTimeout(200);
const nLayers = (await layers()).length;
const attempt = async (type, files) => {
  const [fc] = await Promise.all([page.waitForEvent("filechooser"), page.selectOption("#mapLayerAdd", type)]);
  await fc.setFiles(files);
  await page.waitForFunction(() => document.getElementById("mapGeoBusy").hidden);
  return page.textContent("#mapGeoError");
};
writeFileSync(join(dir, "notes.shp"), "this is not a shapefile at all, only text");
assert.match(await attempt("vector", [join(dir, "notes.shp")]), /不是|invalid|not/i, "扩展名是 .shp 但内容不是");
writeFileSync(join(dir, "fake.tif"), "II*\0 not really a tiff");
assert.match(await attempt("raster", [join(dir, "fake.tif")]), /不是有效|Not a valid|无法|Could not/i);
writeFileSync(join(dir, "evil.zip"), zip([{ name: "../../evil.shp", data: readFileSync(join(fx, "polys.shp")) }]));
assert.match(await attempt("vector", [join(dir, "evil.zip")]), /不安全|unsafe/);
writeFileSync(join(dir, "bomb.zip"), zip([{ name: "x.shp", data: Buffer.alloc(4 * 2 ** 20), declared: 50 }]));
assert.match(await attempt("vector", [join(dir, "bomb.zip")]), /解压|unpacks/);
assert.match(await attempt("vector", [join(fx, "polys.dbf")]), /\.shp/, "缺 .shp 组件");
assert.match(await attempt("raster", [join(fx, "polys.shp")]), /不是|not/i, "在栅格入口选了矢量文件");
assert.match(await attempt("vector", [join(fx, "polys_utm.shp"), join(fx, "polys_utm.dbf"), join(fx, "polys_utm.prj")]), /Local|terra|投影/, "不支持的坐标系提示使用 Local 版");
assert.match(await attempt("raster", [join(fx, "dem_utm.tif")]), /Local|terra|投影/);
assert.equal((await layers()).length, nLayers, "失败不增加图层，也不影响已有图层");
near(await preview(102, 47), [255, 0, 0], 2, "其他图层仍然正常");

// ---- G: a file without a coordinate system is read as EPSG:4326, which the user can change ----
await addGeo("vector", ["shp", "shx", "dbf"].map((e) => join(fx, `polys_noprj.${e}`)), { expectLayers: nLayers + 1 });
assert.equal(await page.isVisible("#mapGeoCrsRow"), true, "显示坐标系选项");
const noPrj = () => ev(() => { const s = window.taijitreeGui.geo.list().at(-1); return { status: s.status, assumed: s.assumedCrs, extent: s.extent }; });
const assumed = await noPrj();
assert.deepEqual([assumed.status, assumed.assumed], ["ready", "EPSG:4326"], "默认按经纬度读取");
assert.equal(await page.inputValue("#mapGeoCrs"), "EPSG:4326");
await page.selectOption("#mapGeoCrs", "EPSG:3857");
await page.waitForFunction(() => window.taijitreeGui.geo.list().at(-1).assumedCrs === "EPSG:3857");
assert.notDeepEqual((await noPrj()).extent, assumed.extent, "改用其他坐标系后重新换算");
await page.selectOption("#mapGeoCrs", "EPSG:4326");
await page.waitForFunction(() => window.taijitreeGui.geo.list().at(-1).assumedCrs === "EPSG:4326");
assert.deepEqual((await noPrj()).extent, assumed.extent);
await ev(() => { const m = window.taijitreeGui.figure.panels[1].app; m.removeLayer(m.layers[0].id); });

// ---- H: central meridian, projections and the date line ----
await ev(() => {
  const m = window.taijitreeGui.figure.panels[1].app;
  for (const l of [...m.layers]) m.removeLayer(l.id);
});
await addGeo("vector", ["shp", "shx", "dbf", "prj"].map((e) => join(fx, `dateline.${e}`)), { expectLayers: 1 });
await ev(() => {
  const m = window.taijitreeGui.figure.panels[1].app;
  const el = (id, v) => { const e = document.getElementById(id); e.value = v; e.dispatchEvent(new Event("change")); };
  el("mapGeoColor", "#00aa00");
  el("mapGeoBorder", "#00aa00");
  m.setExtent({ kind: "world", value: null });
  m.setProjection("equirectangular");
});
for (const lon0 of [0, 180]) {
  await ev((v) => { const m = window.taijitreeGui.figure.panels[1].app; m.setCentralMeridian(v); m.fit(); m.renderNow(); }, lon0);
  for (const [lon, lat] of [[177, 0], [-177, 0], [182, 25], [-178, -5]]) {
    const p = await preview(lon, lat);
    assert.ok(p[1] > 120 && p[0] < 60, `中央经线 ${lon0}°：${lon}°,${lat}° 被绘制（${p}）`);
  }
  const gap = await preview(150, 0);
  assert.ok(gap[0] > 200 && gap[1] > 200, `中央经线 ${lon0}°：其余位置不着色（${gap}）`);
}
for (const projection of ["natural_earth", "equal_earth", "mercator"]) {
  await ev((p) => { const m = window.taijitreeGui.figure.panels[1].app; m.setProjection(p); m.setCentralMeridian(180); m.fit(); m.renderNow(); }, projection);
  const p = await preview(179, 0);
  assert.ok(p[1] > 120 && p[0] < 60, `${projection}：日期变更线附近被绘制（${p}）`);
}

assert.deepEqual(uploads, [], "没有任何数据离开页面（没有网络请求）");
assert.deepEqual(errors, [], "页面没有错误");
await browser.close();
console.log("e2e-geo: ok", dir);
