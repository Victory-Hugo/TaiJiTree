import test from "node:test";
import assert from "node:assert/strict";
import { GeoError } from "../src/geoerror.js";
import { handlers } from "../src/geohandlers.js";
import { createGeoRuntime } from "../src/georuntime.js";
import { GEO_LIMITS, GeoHub } from "../src/geosource.js";
import { projectVector, drawVector } from "../src/geovector.js";
import { vectorColors, rasterRequestStyle, cssColor } from "../src/geostyle.js";
import { GEO_TYPES, PROJECTIONS, normalizeMapLayer, VECTOR_STYLE, RASTER_STYLE } from "../src/map.js";
import { readShapefile } from "../src/geoshp.js";
import { generateFigureR } from "../src/rcode.js";
import { readFigureScript } from "../src/rimport.js";
import { captureFigure, decodeJson, encodeJson, validateProject } from "../src/project.js";
import { FIGURE_VERSION, FIGURE_BASE_VERSION } from "../src/figure.js";
import { parseNewick } from "../src/model.js";
import { importedMeta } from "../src/treeimport.js";
import { layoutY, FULL_HEIGHT } from "../src/layout.js";
import { defaultLayers } from "../src/layers.js";
import { file, shpFiles, shpParts, zip, bytes } from "./geo-helpers.mjs";

const code = (c) => (e) => e instanceof GeoError && e.code === c;
const RAD = Math.PI / 180;
const ab = (b) => b.buffer.slice(b.byteOffset, b.byteOffset + b.length);
const hubOf = () => new GeoHub({ runtime: createGeoRuntime({ worker: false, handlers }) });

// A drawing context that records the paths.
function recorder() {
  const log = { fills: [], strokes: [], path: [] };
  const ctx = {
    beginPath: () => (log.path = []),
    moveTo: (x, y) => log.path.push(["M", x, y]),
    lineTo: (x, y) => log.path.push(["L", x, y]),
    closePath: () => log.path.push(["Z"]),
    fill() { log.fills.push({ color: this.fillStyle, path: log.path.slice() }); },
    stroke() { log.strokes.push({ color: this.strokeStyle, width: this.lineWidth, path: log.path.slice() }); },
  };
  return { ctx, log };
}
const rings = (path) => { const out = []; for (const s of path) { if (s[0] === "M") out.push([]); if (s[0] !== "Z") out.at(-1).push([s[1], s[2]]); } return out; };
const VIEW = { w: 1000, h: 500, cx: 0, cy: 0, s: 1000 / (2 * Math.PI) };

test("矢量投影：要素跨越地图边缘时按边缘切开，日期变更线两侧各成一块", () => {
  const dl = readShapefile(shpParts("dateline"));
  const at0 = projectVector(dl, "equirectangular", 0);
  const xs = (pv, f) => { const out = []; for (let k = 0; k < pv.rings.feat.length; k++) if (pv.rings.feat[k] === f) { const r = Array.from(pv.rings.xy.subarray(2 * pv.rings.start[k], 2 * pv.rings.start[k + 1])).filter((_, i) => i % 2 === 0); out.push([Math.min(...r), Math.max(...r)]); } return out; };
  const f2 = xs(at0, 1).map(([a, b]) => [a / RAD, b / RAD]).sort((a, b) => a[0] - b[0]);
  assert.equal(f2.length, 2, "175°–185° 的面在中央经线 0° 时分成东西两块");
  assert.ok(Math.abs(f2[0][0] + 180) < 1e-9 && Math.abs(f2[0][1] + 175) < 1e-9);
  assert.ok(Math.abs(f2[1][0] - 175) < 1e-9 && Math.abs(f2[1][1] - 180) < 1e-9);
  const at180 = projectVector(dl, "equirectangular", 180);
  const f2b = xs(at180, 1);
  assert.equal(f2b.length, 1, "中央经线 180° 时它在图中间，不切开");
  assert.ok(Math.abs(f2b[0][0] / RAD + 5) < 1e-9 && Math.abs(f2b[0][1] / RAD - 5) < 1e-9);
  // Feature 0 is split in two at ±180; with central meridian 180° the parts join into one continuous area.
  const f1 = xs(at180, 0).map(([a, b]) => [a / RAD, b / RAD]).sort((a, b) => a[0] - b[0]);
  assert.deepEqual(f1.map(([a, b]) => [Math.round(a), Math.round(b)]), [[-10, 0], [0, 10]]);
  for (const name of Object.keys(PROJECTIONS)) {
    const pv = projectVector(dl, name, 0);
    assert.ok(pv.rings.xy.every(Number.isFinite), name);
  }
});

test("线要素在地图边缘切开，点按中央经线换算", () => {
  const ln = { geometry: "line", n: 1, xy: Float64Array.of(170, 0, 190, 10), partStart: Uint32Array.of(0, 2), featPart: Uint32Array.of(0, 1), featBox: Float64Array.of(170, 0, 190, 10) };
  const pv = projectVector(ln, "equirectangular", 0);
  assert.equal(pv.rings.feat.length, 2);
  const a = Array.from(pv.rings.xy.subarray(0, 4)).map((v) => v / RAD);
  assert.ok(Math.abs(a[2] - 180) < 1e-9 && Math.abs(a[3] - 5) < 1e-9, "在边缘处插入交点");
  const b = Array.from(pv.rings.xy.subarray(2 * pv.rings.start[1], 2 * pv.rings.start[2])).map((v) => v / RAD);
  assert.ok(Math.abs(b[0] + 180) < 1e-9 && Math.abs(b[1] - 5) < 1e-9);
  const pts = readShapefile(shpParts("points"));
  const p = projectVector(pts, "equirectangular", 170);
  assert.ok(Math.abs(p.rings.xy[6] / RAD - 9.5) < 1e-9, "179.5°E 在中央经线 170° 的图中偏东 9.5°");
});

test("矢量绘制：孔洞随外环成路径、按颜色分组、视口外与小于容差的要素不画", () => {
  const polys = readShapefile(shpParts("polys"));
  const pv = projectVector(polys, "equirectangular", 0);
  const { ctx, log } = recorder();
  drawVector(ctx, pv, VIEW, { fill: "rgba(1,2,3,1)", border: "#123456", lineWidth: 1, shape: "circle", radius: 3 }, null, 0.35);
  assert.equal(log.fills.length, 1, "同一颜色一次填充");
  const rs = rings(log.fills[0].path);
  assert.equal(rs.length, 6, "三个要素共六个环（含两个孔洞）");
  assert.equal(log.strokes.length, 1);
  assert.equal(log.strokes[0].color, "#123456");
  const byColor = recorder();
  drawVector(byColor.ctx, pv, VIEW, { fill: "x", border: "#000", lineWidth: 0 }, ["red", "blue", "red"], 0.35);
  assert.deepEqual(byColor.log.fills.map((f) => f.color).sort(), ["blue", "red"]);
  assert.equal(byColor.log.strokes.length, 0, "线宽 0 不描边");
  const hidden = recorder();
  drawVector(hidden.ctx, pv, VIEW, { fill: "x", border: "#000", lineWidth: 1 }, [null, "blue", null], 0.35);
  assert.equal(hidden.log.fills.length, 1);
  assert.equal(rings(hidden.log.fills[0].path).length, 1, "颜色为 null 的要素不画");
  const away = recorder();
  drawVector(away.ctx, pv, { ...VIEW, cx: 3, cy: 1.2, s: 4000 }, { fill: "x", border: "#000", lineWidth: 1 }, null, 0.35);
  assert.equal(away.log.fills.length, 0, "视口外的要素不画");
  const tiny = recorder();
  drawVector(tiny.ctx, pv, { ...VIEW, s: 1 }, { fill: "x", border: "#000", lineWidth: 1 }, null, 20);
  assert.equal(tiny.log.fills.length, 0, "小于容差的要素不画");
  const fine = recorder();
  drawVector(fine.ctx, pv, { ...VIEW, s: 1 }, { fill: "x", border: "#000", lineWidth: 1 }, null, 0.01);
  assert.equal(rings(fine.log.fills[0].path).length, 6, "导出用的细容差保留全部要素");
});

test("矢量绘制：顶点按像素容差合并，原始数据不变；点画成形状", () => {
  const n = 2000;
  const xy = new Float64Array(2 * (n + 1));
  for (let i = 0; i <= n; i++) { const a = (2 * Math.PI * i) / n; xy[2 * i] = 10 * Math.cos(a); xy[2 * i + 1] = 10 * Math.sin(a); }
  const data = { geometry: "polygon", n: 1, xy, partStart: Uint32Array.of(0, n + 1), featPart: Uint32Array.of(0, 1), featBox: Float64Array.of(-10, -10, 10, 10) };
  const before = Float64Array.from(xy);
  const pv = projectVector(data, "equirectangular", 0);
  const coarse = recorder();
  drawVector(coarse.ctx, pv, { ...VIEW, s: 2000 }, { fill: "x", border: "#000", lineWidth: 1 }, null, 6);
  const fine = recorder();
  drawVector(fine.ctx, pv, { ...VIEW, s: 2000 }, { fill: "x", border: "#000", lineWidth: 1 }, null, 0.001);
  assert.ok(coarse.log.fills[0].path.length < fine.log.fills[0].path.length / 4, "粗容差顶点少得多");
  assert.equal(fine.log.fills[0].path.length, n + 2, "细容差保留每个顶点（该环末点与首点有浮点误差，补一段闭合线）");
  assert.deepEqual(Array.from(xy), Array.from(before), "原始数据不变");
  const ptsData = readShapefile(shpParts("points"));
  const p = projectVector(ptsData, "equirectangular", 0);
  const sq = recorder();
  drawVector(sq.ctx, p, VIEW, { fill: "x", border: "#000", lineWidth: 1, shape: "square", radius: 4 }, null, 0.35);
  assert.equal(rings(sq.log.fills[0].path).length, 4, "四个点各一个正方形");
  assert.ok(rings(sq.log.fills[0].path).every((r) => r.length === 5), "四个顶点再回到起点");
  const ci = recorder();
  drawVector(ci.ctx, p, VIEW, { fill: "x", border: "#000", lineWidth: 1, shape: "circle", radius: 4 }, null, 0.35);
  assert.ok(rings(ci.log.fills[0].path).every((r) => r.length >= 6 && r.length <= 49), "圆点是多边形近似，边数随半径");
});

test("矢量着色：分类（按字母序，空值为 NA）与数值，图例与颜色一一对应", () => {
  const polys = readShapefile(shpParts("polys"));
  const st = { ...VECTOR_STYLE, colorBy: "category", field: "name", alpha: 0.5 };
  const c = vectorColors(polys, st, "name");
  assert.equal(c.colors.length, 3);
  assert.equal(c.legend.kind, "discrete");
  assert.deepEqual(c.legend.items.map((i) => i.label), ["Alpha", "岛屿群", "中国北部"].sort((a, b) => new Intl.Collator("en").compare(a, b)));
  assert.ok(c.colors.every((x) => /,0\.5\)$/.test(x)), "透明度乘到颜色上");
  const v = vectorColors(polys, { ...VECTOR_STYLE, colorBy: "value", field: "value" }, "value");
  assert.deepEqual([v.legend.lo, v.legend.hi], [1.5, 20]);
  assert.equal(v.colors[2], cssColor(VECTOR_STYLE.naColor, 1), "缺失值用缺失色");
  assert.equal(vectorColors(polys, { ...VECTOR_STYLE, colorBy: "category", field: "nope" }, "x").missingField, "nope");
  assert.equal(vectorColors(polys, VECTOR_STYLE, "x").colors, null);
  const na = { columns: [{ name: "g", values: ["b", "", "a", null] }], n: 4 };
  const cats = vectorColors(na, { ...VECTOR_STYLE, colorBy: "category", field: "g" }, "g");
  assert.deepEqual(cats.legend.items.map((i) => i.label), ["a", "b", "NA"], "NA 排在最后");
  const named = vectorColors(polys, { ...VECTOR_STYLE, colorBy: "category", field: "name", palette: { Alpha: "#112233" } }, "name");
  assert.equal(named.legend.items.find((i) => i.label === "Alpha").color.toUpperCase(), "#112233", "按类别值指定颜色");
});

test("栅格请求样式：按文件建议决定显示方式，缺失波段与色标", () => {
  const cont = { meta: { bands: 1, suggest: { mode: "continuous", bands: [0] } }, stats: { bands: [{ min: 0, max: 10 }] } };
  const a = rasterRequestStyle(cont, RASTER_STYLE, "dem");
  assert.equal(a.style.mode, "continuous");
  assert.equal(a.legend.kind, "continuous");
  assert.deepEqual([a.legend.lo, a.legend.hi], [0, 10]);
  assert.equal(a.style.lut.length, 1024);
  assert.equal(rasterRequestStyle(cont, { ...RASTER_STYLE, range: [2, 4] }, "x").legend.lo, 2, "用户范围优先");
  assert.equal(rasterRequestStyle(cont, { ...RASTER_STYLE, resample: "auto" }, "x").style.resample, "bilinear");
  const rgb = rasterRequestStyle({ meta: { bands: 3, suggest: { mode: "rgb", bands: [0, 1, 2] } }, stats: { bands: [{}, {}, {}] } }, RASTER_STYLE, "x");
  assert.deepEqual([rgb.style.mode, rgb.style.bands], ["rgb", [0, 1, 2]]);
  const few = rasterRequestStyle({ meta: { bands: 1, suggest: { mode: "continuous", bands: [0] } }, stats: { bands: [{}] } }, { ...RASTER_STYLE, mode: "rgb" }, "x");
  assert.equal(few.style.mode, "continuous", "波段不足 3 个时不能按 RGB 显示");
  assert.equal(few.issues[0].code, "rgbBands");
  const missing = rasterRequestStyle(cont, { ...RASTER_STYLE, bands: [4] }, "x");
  assert.equal(missing.issues[0].code, "bandMissing");
  assert.deepEqual(missing.style.bands, [0]);
  const cat = { meta: { bands: 1, suggest: { mode: "categorical", bands: [0] } }, stats: { bands: [{ classes: [10, 20, 30] }] } };
  const c = rasterRequestStyle(cat, RASTER_STYLE, "land");
  assert.deepEqual(c.style.classes.map((x) => x[0]), [10, 20, 30]);
  assert.equal(c.style.resample, "nearest", "分类始终最近邻");
  assert.equal(c.legend.items.length, 3);
  const level = rasterRequestStyle(cat, { ...RASTER_STYLE, palette: { 20: "#FF0000" } }, "land");
  assert.deepEqual(level.style.classes.find((x) => x[0] === 20).slice(1, 4), [255, 0, 0]);
  const embedded = rasterRequestStyle({ ...cat, stats: { bands: [{ classes: [1, 2] }], colorMap: [[1, 9, 8, 7, 255], [2, 1, 2, 3, 255]] } }, RASTER_STYLE, "x");
  assert.deepEqual(embedded.style.classes[0].slice(1, 4), [9, 8, 7], "文件内嵌色表");
});

test("图层规范化：矢量与栅格的取值范围、非法值回到默认", () => {
  assert.deepEqual(GEO_TYPES, ["vector", "raster"]);
  const v = normalizeMapLayer({ type: "vector", geo: { source: "geo1" }, style: { color: "red", alpha: 7, linewidth: -1, size: 0, shape: "star", colorBy: "category", field: null, palette: 3 } }, "layer5");
  assert.equal(v.id, "layer5");
  assert.deepEqual([v.style.color, v.style.alpha, v.style.linewidth, v.style.size, v.style.shape, v.style.colorBy, v.style.palette], [VECTOR_STYLE.color, 1, 0, 0.1, "circle", "none", null]);
  assert.equal(v.symbol, undefined);
  const r = normalizeMapLayer({ type: "raster", geo: { source: "geo2" }, style: { mode: "rgb", bands: [1, 2], range: [5, 1], alpha: -3, resample: "cubic", nodata: "abc" } });
  assert.deepEqual([r.style.mode, r.style.bands, r.style.range, r.style.alpha, r.style.resample, r.style.nodata], ["rgb", null, null, 0, "auto", null]);
  assert.deepEqual(normalizeMapLayer({ type: "raster", style: { bands: [1, 2, 3], range: [0, 9], nodata: "-5" } }).style.bands, [1, 2, 3]);
  assert.equal(normalizeMapLayer({ type: "raster", style: { nodata: "-5" } }).style.nodata, -5);
  assert.equal(normalizeMapLayer({ type: "vector" }).geo.source, null);
  assert.equal(normalizeMapLayer({ type: "point" }).type, "point", "原有图层不受影响");
});

test("数据源：导入 ZIP 与 GeoTIFF，元数据、状态与不上传的承诺（只用本地 Blob）", async () => {
  const hub = hubOf();
  const entries = ["shp", "shx", "dbf", "prj", "cpg"].map((e) => ({ name: `polys.${e}`, data: bytes(`polys.${e}`) }));
  const vid = await hub.importFiles([file("regions.zip", zip(entries))]);
  const v = hub.get(vid);
  assert.deepEqual([v.kind, v.status, v.format, v.crs.kind, v.summary.geometry, v.summary.n, v.fingerprint], ["vector", "ready", "zip", "geographic", "polygon", 3, "760-842d3a47"]);
  assert.deepEqual(v.extent, [-10, -10, 145, 50]);
  assert.deepEqual(v.summary.fields.map((f) => f.name), ["id", "name", "value"]);
  const rid = await hub.importFiles([file("dem.tif", bytes("dem.tif"))]);
  const r = hub.get(rid);
  assert.deepEqual([r.kind, r.status, r.summary.bands, r.summary.dtype, r.summary.structure, r.extent], ["raster", "ready", 1, "float32", "tiled", [100, 20, 130, 35]]);
  assert.equal(r.fingerprint.split("-")[0], String(bytes("dem.tif").length));
  assert.notEqual(vid, rid);
  const state = JSON.parse(JSON.stringify(hub.state()));
  assert.equal(state.length, 2);
  assert.ok(state.every((s) => !("data" in s) && !("file" in s) && !("raw" in s) && !("fileObjs" in s)), "项目只记录元数据，不含数据与文件句柄");
  assert.ok(JSON.stringify(state).length < 2000, "元数据很小");
  hub.remove(vid);
  assert.equal(hub.has(vid), false);
});

test("数据源：不能识别的文件、混合类型、不支持的坐标系、缺坐标系默认按经纬度并可更换", async () => {
  const hub = hubOf();
  await assert.rejects(hub.importFiles([file("notes.txt", "hello")]), code("notGeo"));
  await assert.rejects(hub.importFiles([]), code("noFiles"));
  await assert.rejects(hub.importFiles([file("dem.tif", bytes("dem.tif")), ...shpFiles("polys")]), code("mixedKinds"));
  await assert.rejects(hub.importFiles([file("a.tif", bytes("dem.tif")), file("b.tif", bytes("rgb.tif"))]), code("severalRasters"));
  await assert.rejects(hub.importFiles(shpFiles("polys_utm")), code("crsUnsupported"));
  await assert.rejects(hub.importFiles([file("dem_utm.tif", bytes("dem_utm.tif"))]), code("crsUnsupported"));
  assert.equal(hub.list().length, 0, "失败时不添加数据源");
  const id = await hub.importFiles(shpFiles("polys_noprj"));
  assert.equal(hub.get(id).status, "ready", "没有坐标系：默认按 WGS 84 经纬度处理");
  assert.equal(hub.get(id).assumedCrs, "EPSG:4326");
  assert.deepEqual(hub.get(id).extent, [-10, -10, 145, 50]);
  await hub.assumeCrs(id, "EPSG:3857");
  assert.equal(hub.get(id).assumedCrs, "EPSG:3857", "默认值可更换");
  assert.ok(Math.abs(hub.get(id).extent[2] - 145 / 111319.49) < 1e-3, "按 Web Mercator 米换算成经纬度");
  await hub.assumeCrs(id, "EPSG:4326");
  assert.deepEqual(hub.get(id).extent, [-10, -10, 145, 50], "可换回");
  const rid = await hub.importFiles([file("nogeo.tif", bytes("nogeo.tif"))]);
  assert.equal(hub.get(rid).status, "ready");
  assert.equal(hub.get(rid).assumedCrs, "EPSG:4326");
  await hub.assumeCrs(rid, "EPSG:3857");
  assert.equal(hub.get(rid).assumedCrs, "EPSG:3857");
});

test("Web Mercator 矢量转换为经纬度", async () => {
  const hub = hubOf();
  const id = await hub.importFiles(shpFiles("polys_3857"));
  const geo = shpParts("polys");
  const lonlat = readShapefile(geo);
  const m = hub.get(id).data;
  for (let i = 0; i < m.xy.length; i++) assert.ok(Math.abs(m.xy[i] - lonlat.xy[i]) < 1e-6, `顶点 ${i}`);
  assert.ok(hub.get(id).extent.every((v, i) => Math.abs(v - [-10, -10, 145, 50][i]) < 1e-6));
});

test("项目恢复：缺失的数据源保留图层并报告缺失，重新绑定后校验标识", async () => {
  const hub = hubOf();
  const id = await hub.importFiles(shpFiles("polys"));
  const saved = JSON.parse(JSON.stringify(hub.state()));
  const other = hubOf();
  other.restore(saved);
  const s = other.get(id);
  assert.equal(s.status, "missing", "没有文件时数据缺失，记录仍在");
  assert.deepEqual(other.unavailable([id]), [id]);
  await assert.rejects(other.bind(id, shpFiles("points")), code("fingerprintMismatch"));
  assert.equal(other.get(id).status, "missing", "不一致的文件不绑定");
  await assert.rejects(other.bind(id, [file("dem.tif", bytes("dem.tif"))]), code("wrongKind"));
  await other.bind(id, shpFiles("polys"));
  assert.equal(other.get(id).status, "ready");
  assert.equal(other.get(id).data.n, 3);
  assert.deepEqual(other.unavailable([id]), []);
  // Reopening the same project in one session keeps the data already read when the files are identical.
  const data = hub.get(id).data;
  hub.restore(saved);
  assert.equal(hub.get(id).data, data, "标识相同的数据源保留数据");
  hub.restore([{ ...saved[0], fingerprint: "1-00000000" }]);
  assert.equal(hub.get(id).status, "missing", "标识不同的记录替换为缺失的数据源");
  const rid = await hub.importFiles([file("dem.tif", bytes("dem.tif"))]);
  const rs = JSON.parse(JSON.stringify(hub.state())).find((x) => x.id === rid);
  const fresh = hubOf();
  fresh.restore([rs]);
  await assert.rejects(fresh.bind(rid, [file("dem.tif", bytes("dem_strip.tif"))]), code("fingerprintMismatch"));
  await fresh.bind(rid, [file("dem.tif", bytes("dem.tif"))]);
  assert.equal(fresh.get(rid).status, "ready");
  assert.equal(fresh.get(rid).summary.bands, 1);
});

test("R 代码读入的图层：已有同名文件的数据源保留数据，否则成为缺失的数据源", async () => {
  const hub = hubOf();
  const id = await hub.importFiles(shpFiles("polys"));
  assert.equal(hub.adopt({ kind: "vector", name: "polys", files: ["polys.shp"], path: "/data/polys.shp", format: "shp" }), id, "同名文件复用已读入的数据");
  const other = hub.adopt({ kind: "vector", name: "rivers", files: ["rivers.shp"], path: "rivers.shp", format: "shp" });
  assert.notEqual(other, id);
  assert.equal(hub.get(other).status, "missing");
  assert.equal(hub.get(other).path, "rivers.shp");
  assert.equal(hub.adopt({ kind: "raster", name: "polys", files: ["polys.tif"], path: "polys.tif", format: "tif" }) !== id, true, "类型不同不复用");
});

test("编码重读：属性编码可由用户重新指定", async () => {
  const hub = hubOf();
  const id = await hub.importFiles(shpFiles("polys_gbk"));
  assert.equal(hub.get(id).summary.encoding, "gbk");
  assert.deepEqual(hub.get(id).warnings.map((w) => w.code), ["dbfEncodingGuessed"]);
  await hub.reread(id, { encoding: "gbk" });
  assert.deepEqual(hub.get(id).warnings, []);
  assert.equal(hub.get(id).data.columns[1].values[0], "中国北部");
  assert.equal(hub.get(id).encoding, "gbk");
});

// ---- Project and R code ----

function treeProject() {
  const tree = parseNewick("(a:1,b:2);");
  const app = {
    tree, source: { kind: "newick", name: "t.nwk", newick: "(a:1,b:2);", ladderize: false, right: false }, branchLoaded: Float32Array.from(tree.branch), layout: "rectangular", openAngle: 15,
    lineWidth: "auto", wedgeMode: "max", wedgeStyle: {}, wedgeExplicit: {}, layers: defaultLayers(), branchLine: { linetype: "solid", lineend: "round" }, branchMode: { mode: "tree", value: null },
    theme: { preset: "void", bgcolor: "#FFFFFF", fgcolor: "#000000", fontsize: 7 }, themeExplicit: {}, figure: null, collapseHeight: FULL_HEIGHT, collapsed: new Uint8Array(tree.N), selected: -1,
    activeLayer: null, view: { cx: 1.5, cy: -2, sx: 30, sy: 30, w: 800, h: 600 }, legend: { position: "right", titles: {}, hidden: [], order: [], textSize: null, spacing: null },
    meta: importedMeta(tree), extraData: new Map(),
  };
  app.lay = layoutY(tree, app.collapsed, app.collapseHeight);
  return app;
}
const geoLayer = (id, type, source, style = {}) => normalizeMapLayer({ id, type, geo: { source }, style });
const mapApp = (layers) => ({ state: () => ({ extent: { kind: "sites", value: null }, projection: "natural_earth", centralMeridian: "auto", centralParallel: "auto", basemap: "offline", style: {}, legend: {}, layers, activeLayer: layers[0]?.id ?? null }) });
const spec = { figure: { arrange: "horizontal", split: 0.5, legend: "panels", mergeLegends: false }, active: 0, links: [] };

test("项目格式：含 GIS 图层的 Figure 为版本 6，其余仍为版本 5；校验数据源引用", async () => {
  const hub = hubOf();
  const vid = await hub.importFiles(shpFiles("polys"));
  const rid = await hub.importFiles([file("dem.tif", bytes("dem.tif"))]);
  const layers = [geoLayer("layer2", "raster", rid, { alpha: 0.5, bands: [1] }), geoLayer("layer1", "vector", vid, { colorBy: "category", field: "name" })];
  const panels = [{ id: "tree1", type: "tree", app: treeProject() }, { id: "map1", type: "map", app: mapApp(layers) }];
  const doc = decodeJson(encodeJson(captureFigure(panels, spec, {}, [], hub.state())));
  assert.deepEqual([doc.version, doc.minReader, FIGURE_VERSION], [6, 6, 6]);
  assert.equal(doc.geoSources.length, 2);
  const text = encodeJson(doc);
  assert.ok(!/"xy"|"rgba"|Float64Array/.test(text), "项目里没有几何或像素数据");
  const checked = validateProject(doc);
  assert.equal(checked.geoSources.length, 2);
  assert.deepEqual(checked.panels[1].project.map.layers.map((l) => [l.type, l.geo.source]), [["raster", rid], ["vector", vid]]);
  const plain = captureFigure([{ id: "tree1", type: "tree", app: treeProject() }, { id: "map1", type: "map", app: mapApp([]) }], spec, {}, [], []);
  assert.deepEqual([plain.version, plain.minReader, FIGURE_BASE_VERSION], [5, 5, 5], "没有 GIS 图层的项目保持版本 5，旧版仍可打开");
  assert.equal("geoSources" in plain, false);
  const dangling = decodeJson(encodeJson(doc));
  dangling.geoSources = dangling.geoSources.filter((g) => g.id !== vid);
  assert.throws(() => validateProject(dangling), (e) => e.code === "missingReference");
  const bad = decodeJson(encodeJson(doc));
  bad.geoSources[0] = { id: 5 };
  assert.throws(() => validateProject(bad), (e) => e.code === "badFigure");
  assert.throws(() => validateProject({ ...doc, version: 7, minReader: 7 }), (e) => e.code === "newerVersion");
});

test("旧项目（版本 5，没有 geoSources 与 GIS 图层）原样打开", () => {
  const v5 = decodeJson(encodeJson(captureFigure([{ id: "tree1", type: "tree", app: treeProject() }, { id: "map1", type: "map", app: mapApp([]) }], spec, {}, [], [])));
  const out = validateProject(v5);
  assert.equal(out.version, 5);
  assert.equal(out.geoSources, undefined);
});

function figureCode(layers, sources, extra = {}) {
  const cfgTree = { source: { kind: "newick", newick: "(a,b);", ladderize: false }, layout: "rectangular", collapse: { nodes: [], shape: "max", height: { rel: 1, rows: null } }, layers: [], openAngle: 15 };
  const config = { extent: { kind: "sites" }, projection: "natural_earth", basemap: "offline", centralMeridian: "auto", centralParallel: "auto", style: { land: "#e6e6e6", landBorder: "#a8a8a8", ocean: "#ffffff" }, legend: {}, layers: layers.map((l) => ({ ...l, src: sources[l.geo.source] })), ...extra };
  return generateFigureR({ figure: { arrange: "horizontal", split: 0.5 }, panels: [{ id: "tree1", type: "tree", config: cfgTree }, { id: "map1", type: "map", config }], links: [] });
}

test("R 代码：GIS 图层生成 add_map_vector_layer()/add_map_raster_layer()，文件路径为需用户设置的变量，并能读回", () => {
  const sources = {
    geo1: { id: "geo1", kind: "vector", name: "regions", files: ["regions.shp", "regions.dbf"], path: null, assumedCrs: "EPSG:4326", encoding: "gbk", summary: { geometry: "polygon" } },
    geo2: { id: "geo2", kind: "raster", name: "elevation", files: ["elevation.tif"], path: null, assumedCrs: null },
  };
  const layers = [
    geoLayer("layer2", "raster", "geo2", { mode: "continuous", valuePalette: "viridis", alpha: 0.6, range: [0, 3000], nodata: -9999, bands: [2], resample: "bilinear" }),
    geoLayer("layer1", "vector", "geo1", { colorBy: "category", field: "name", palette: { A: "#FF0000" }, border: "#000000", linewidth: 0.5 }),
  ];
  layers[0].name = "dem";
  layers[0].visible = false;
  const { code: text, notes } = figureCode(layers, sources);
  assert.match(text, /regions_file <- "regions\.shp"/, "路径是占位，没有虚构目录");
  assert.match(text, /elevation_file <- "elevation\.tif"/);
  assert.ok(notes.includes("geoFiles"), "提示用户设置原始数据文件");
  assert.match(text, /add_map_panel\(id = "map1"\) \|>\n  add_map_vector_layer\(regions_file, panel = "map1", crs = "EPSG:4326", encoding = "gbk", color_by = "category", field = "name", palette = c\(A = "#FF0000"\), border_color = "#000000", linewidth = 0\.5\) \|>\n  add_map_raster_layer\(elevation_file, panel = "map1", name = "dem", visible = FALSE, mode = "continuous", bands = 2, range = c\(0, 3000\), palette = "viridis", alpha = 0\.6, resample = "bilinear", nodata = -9999\)/);
  const ctx = { datasets: [], exampleFiles: {}, exampleTable: () => null };
  const r = readFigureScript(text, ctx, () => ctx);
  const back = r.panels[1].map.layers;
  assert.deepEqual(back.map((l) => [l.id, l.type, l.name, l.visible]), [["layer2", "raster", "dem", false], ["layer1", "vector", null, true]], "图层顺序、名称与可见性读回");
  assert.equal(r.geoSources.length, 2);
  assert.deepEqual(r.geoSources.map((g) => [g.kind, g.path, g.files, g.assumedCrs, g.encoding]), [["vector", "regions.shp", ["regions.shp"], "EPSG:4326", "gbk"], ["raster", "elevation.tif", ["elevation.tif"], null, null]]);
  const rl = normalizeMapLayer(back[0]);
  assert.deepEqual([rl.style.mode, rl.style.bands, rl.style.range, rl.style.alpha, rl.style.nodata, rl.style.valuePalette, rl.style.resample], ["continuous", [2], [0, 3000], 0.6, -9999, "viridis", "bilinear"]);
  const vl = normalizeMapLayer(back[1]);
  assert.deepEqual([vl.style.colorBy, vl.style.field, vl.style.palette, vl.style.border, vl.style.linewidth], ["category", "name", { A: "#FF0000" }, "#000000", 0.5]);
  assert.equal(back[0].geo.source, r.geoSources[1].key);
  // The regenerated code keeps the same semantics.
  const again = figureCode(back.map((l) => normalizeMapLayer({ ...l, geo: { source: r.geoSources.find((g) => g.key === l.geo.source).key } })), Object.fromEntries(r.geoSources.map((g) => [g.key, { ...g, id: g.key }])));
  assert.equal(again.code.replace(/\n/g, " "), text.replace(/\n/g, " "), "读回后再生成，代码不变");
});

test("R 代码：默认样式不写出多余参数；与散点图层混合时底层是散点则仍由 add_map_panel() 带数据", () => {
  const sources = { geo1: { id: "geo1", kind: "vector", name: "a b", files: ["a b.shp"], path: "C:/data/a b.shp" } };
  const { code: text } = figureCode([geoLayer("layer1", "vector", "geo1")], sources);
  assert.match(text, /a_b_file <- "C:\/data\/a b\.shp"/, "来自 R 代码的路径原样保留");
  assert.match(text, /add_map_vector_layer\(a_b_file, panel = "map1"\)/, "全是默认值时只有文件与画板");
  assert.throws(() => readFigureScript('t <- ape::read.tree(text = "(a,b);")\np <- taijitree(t) |> add_rectangular_tree()\ntaijifigure() |> add_tree_panel(p) |> add_map_vector_layer("x.shp")', { datasets: [], exampleFiles: {}, exampleTable: () => null }, () => ({ datasets: [] })), (e) => e.code === "noMapPanel");
  const ctx = { datasets: [], exampleFiles: {}, exampleTable: () => null };
  const base = 't <- ape::read.tree(text = "(a,b);")\np <- taijitree(t) |> add_rectangular_tree()\ntaijifigure() |> add_tree_panel(p, id = "tree1") |> add_map_panel(id = "map1") |> ';
  assert.throws(() => readFigureScript(base + 'add_map_vector_layer("x.shp", opacity = 1)', ctx, () => ctx), (e) => ["unknownArgument", "unsupportedArgument"].includes(e.code), "不认识的参数报错");
  assert.throws(() => readFigureScript(base + 'add_map_vector_layer("x.shp", color_by = "category")', ctx, () => ctx), (e) => e.code === "badArgument", "按属性着色必须给字段");
  assert.throws(() => readFigureScript(base + 'add_map_raster_layer("x.tif", mode = "heat")', ctx, () => ctx), (e) => e.code === "badArgument");
  const two = readFigureScript(base + 'add_map_vector_layer("x.shp") |> add_map_vector_layer("x.shp", color = "#FF0000")', ctx, () => ctx);
  assert.equal(two.geoSources.length, 1, "同一文件只有一个数据源");
  assert.equal(two.panels[1].map.layers.length, 2);
});

test("运行模式：web 与 local 共用读取与绘制，只有保护性上限不同", async () => {
  const web = new GeoHub({ runtime: createGeoRuntime({ worker: false, handlers }), mode: "web" });
  const local = new GeoHub({ runtime: createGeoRuntime({ worker: false, handlers }), mode: "local" });
  assert.deepEqual([web.mode, local.mode], ["web", "local"]);
  assert.equal(new GeoHub({ runtime: null, mode: "other" }).mode, "web", "未知模式按 web 处理");
  assert.deepEqual(GEO_LIMITS.web, {}, "web 使用读取器的默认保护上限");
  assert.ok(GEO_LIMITS.local.vector.zipBytes > 2 ** 28 && GEO_LIMITS.local.vector.features > 1_000_000);
  assert.equal(GEO_LIMITS.local.raster.cogBytes, Infinity);
  // The same file yields the same data in both modes.
  const a = await web.importFiles(shpFiles("polys"));
  const b = await local.importFiles(shpFiles("polys"));
  assert.deepEqual(Array.from(web.get(a).data.xy), Array.from(local.get(b).data.xy));
  assert.equal(web.get(a).fingerprint, local.get(b).fingerprint);
  // Limits apply per mode: lowering the web feature limit to 2 leaves local unchanged.
  const tight = new GeoHub({ runtime: createGeoRuntime({ worker: false, handlers }), mode: "web", limits: { vector: { features: 2 } } });
  await assert.rejects(tight.importFiles(shpFiles("polys")), code("tooManyFeatures"));
  const small = new GeoHub({ runtime: createGeoRuntime({ worker: false, handlers }), mode: "web", limits: { raster: { tiffBytes: 1000 } } });
  await assert.rejects(small.importFiles([file("dem_strip.tif", bytes("dem_strip.tif"))]), code("rasterTooLarge"));
  await small.importFiles([file("dem.tif", bytes("dem.tif"))]);
});

test("嵌入数据：R 随图发送的文件成为数据源，保留原文件的标识，缩减副本被标注", async () => {
  const hub = hubOf();
  const entries = ["shp", "shx", "dbf", "prj", "cpg"];
  const embedded = { files: entries.map((e) => ({ name: `polys.${e}`, data: bytes(`polys.${e}`).toString("base64") })), derived: null };
  const rec = { id: "geo7", kind: "vector", name: "polys", files: ["polys.shp"], size: 760, fingerprint: "760-842d3a47", format: "shp", path: "/data/polys.shp", embedded };
  hub.restore([rec]);
  assert.equal(hub.get("geo7").status, "missing");
  await hub.importEmbedded(rec);
  const s = hub.get("geo7");
  assert.deepEqual([s.status, s.path, s.fingerprint, s.summary.n, s.derived], ["ready", "/data/polys.shp", "760-842d3a47", 3, null]);
  assert.equal(s.warnings.some((w) => w.code === "derived"), false);
  assert.ok(!("embedded" in JSON.parse(JSON.stringify(hub.state()))[0]), "项目里不保存嵌入的数据");
  const copy = { ...rec, id: "geo8", fingerprint: "999-deadbeef", embedded: { ...embedded, derived: { kind: "simplified", tolerance: 0.5 } } };
  hub.restore([copy]);
  await hub.importEmbedded(copy);
  const d = hub.get("geo8");
  assert.equal(d.derived.kind, "simplified");
  assert.ok(d.warnings.some((w) => w.code === "derived" && w.tolerance === 0.5));
  assert.equal(d.fingerprint, "999-deadbeef", "记录的仍是原文件的标识：之后可以绑定原文件");
  await assert.rejects(hub.bind("geo8", shpFiles("points")), code("fingerprintMismatch"));
});
