import test from "node:test";
import assert from "node:assert/strict";
import GeoTIFF from "geotiff";
import { GeoError } from "../src/geoerror.js";
import { RASTER_LIMITS, RasterEngine } from "../src/georaster.js";
import { PROJECTIONS } from "../src/map.js";
import { toWebMercator } from "../src/geoproj.js";
import { DEFAULT_CONTINUOUS, rampColors } from "../src/colormap.js";
import { bytes } from "./geo-helpers.mjs";

const RAD = Math.PI / 180;
const code = (c) => (e) => e instanceof GeoError && e.code === c;
const blobOf = (name) => new Blob([bytes(name)]);
async function open(name, opts = {}, limits) {
  const engine = new RasterEngine(blobOf(name), limits);
  const meta = await engine.open(opts);
  return { engine, meta };
}
const lut = new Uint8ClampedArray(256 * 4);
rampColors(DEFAULT_CONTINUOUS, 256).forEach((c, i) => lut.set(c, i * 4));
const style = (over = {}) => ({ mode: "continuous", bands: [0], range: null, lut, classes: null, other: [127, 127, 127, 255], opacity: 1, resample: "nearest", nodata: null, ...over });
// 600 x 300 pixels over lon 100..130, lat 20..35 in the equirectangular projection (central meridian 115): one source
// cell (0.5°) is 10 x 10 pixels.
const FRAME = { view: { w: 600, h: 300, cx: 0, cy: 27.5 * RAD, s: 600 / (30 * RAD) }, projection: "equirectangular", lon0: 115, scale: 1 };
const px = (r, i, j) => Array.from(r.rgba.subarray((j * r.width + i) * 4, (j * r.width + i) * 4 + 4));
const lutAt = (v, lo, hi) => { const q = Math.round(Math.min(1, Math.max(0, (v - lo) / (hi - lo))) * 255) * 4; return [lut[q], lut[q + 1], lut[q + 2], 255]; };
// Raw cell values from the file itself (geotiff.js), independent of the engine.
async function raw(name, sample = 0) {
  const buf = bytes(name);
  const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length);
  const t = await GeoTIFF.fromSource({ fileSize: ab.byteLength, fetch: async (s) => s.map((x) => ab.slice(x.offset, x.offset + x.length)) });
  const im = await t.getImage();
  const r = await im.readRasters({ samples: [sample], interleave: false });
  return { v: r[0], w: im.getWidth(), h: im.getHeight() };
}

test("GeoTIFF 元数据：结构、压缩、数据类型、NoData、坐标系与范围", async () => {
  const dem = (await open("dem.tif")).meta;
  assert.deepEqual([dem.width, dem.height, dem.bands, dem.dtype, dem.nodata, dem.structure, dem.compression, dem.tiled, dem.crs.kind, dem.crs.epsg], [60, 30, 1, "float32", -9999, "tiled", "Deflate", true, "geographic", 4326]);
  assert.deepEqual(dem.tileSize, [16, 16]);
  assert.deepEqual(dem.extent, [100, 20, 130, 35]);
  assert.deepEqual(dem.lonLat, [100, 20, 130, 35]);
  const strip = (await open("dem_strip.tif")).meta;
  assert.deepEqual([strip.structure, strip.compression], ["striped", "LZW"]);
  const cog = (await open("cog.tif")).meta;
  assert.deepEqual([cog.structure, cog.overviews.length, cog.width], ["cog", 3, 1024]);
  assert.equal((await open("dem_bigtiff.tif")).meta.bigtiff, true);
  const rgb = (await open("rgb.tif")).meta;
  assert.deepEqual([rgb.bands, rgb.dtype, rgb.suggest.mode], [3, "uint8", "rgb"]);
  assert.equal((await open("multiband.tif")).meta.bands, 5);
  const cls = await open("class.tif");
  assert.equal(cls.meta.nodata, 255);
  assert.equal(cls.meta.suggest.mode, "categorical", "少量整数值的单波段按分类显示");
  assert.deepEqual(cls.engine.stats.bands[0].classes, [10, 20, 30]);
  const merc = (await open("dem_3857.tif")).meta;
  assert.deepEqual([merc.crs.kind, merc.crs.epsg], ["mercator", 3857]);
  assert.ok(Math.abs(merc.lonLat[0] - 100) < 1e-6 && Math.abs(merc.lonLat[3] - 35) < 1e-3, String(merc.lonLat));
  const utm = (await open("dem_utm.tif")).meta;
  assert.equal(utm.crs.kind, "unsupported");
  assert.equal(utm.crs.epsg, 32650);
  const none = await open("nogeo.tif");
  assert.equal(none.meta.crs.kind, "none");
  assert.equal(none.engine.stats, undefined, "没有坐标系时不估计统计，也不能绘制");
});

test("连续栅格：每个像素落在它所在的单元并按色标着色，NoData 透明", async () => {
  const { engine, meta } = await open("dem.tif");
  const r = await engine.frame({ ...FRAME, style: style() });
  assert.deepEqual([r.width, r.height], [600, 300]);
  const { v } = await raw("dem.tif");
  const lo = engine.stats.bands[0].min;
  const hi = engine.stats.bands[0].max;
  let checked = 0;
  for (let j = 3; j < 300; j += 17) {
    for (let i = 3; i < 600; i += 13) {
      const cell = Math.floor(j / 10) * 60 + Math.floor(i / 10);
      const val = v[cell];
      const got = px(r, i, j);
      if (val === -9999 || Number.isNaN(val)) assert.equal(got[3], 0, `NoData (${i},${j})`);
      else assert.deepEqual(got, lutAt(val, lo, hi), `像素 (${i},${j})`);
      checked++;
    }
  }
  assert.ok(checked > 400);
  assert.equal(px(r, 45, 45)[3], 0, "dem[5, 5] 是 NA，透明");
  assert.equal(meta.nodata, -9999);
  const fixedRange = await engine.frame({ ...FRAME, style: style({ range: [0, 1] }) });
  assert.deepEqual(px(fixedRange, 15, 5), [lut[1020], lut[1021], lut[1022], 255], "数值范围之上的值取色标最大色");
  const half = await engine.frame({ ...FRAME, style: style({ opacity: 0.5 }) });
  assert.ok(Math.abs(px(half, 15, 5)[3] - 127.5) <= 1, "透明度乘到 alpha 上");
});

test("NoData 覆盖：用户给定的值替换文件声明的值", async () => {
  const { engine } = await open("dem.tif");
  const { v } = await raw("dem.tif");
  const target = v[0];
  const r = await engine.frame({ ...FRAME, style: style({ nodata: target }) });
  assert.equal(px(r, 3, 3)[3], 0, "该值现在是缺失值");
  assert.equal(px(r, 45, 45)[3], 255, "替换而不是追加：文件的 -9999 现在是普通数值");
  assert.equal(px(r, 150, 5)[3], 255, "其他值照常绘制");
});

test("分类栅格：类别值原样保留（最近邻），类别色与未知类别、NoData 透明", async () => {
  const { engine } = await open("class.tif");
  const { v } = await raw("class.tif");
  const classes = [[10, 255, 0, 0, 255], [20, 0, 255, 0, 255], [30, 0, 0, 255, 255]];
  const r = await engine.frame({ ...FRAME, style: style({ mode: "categorical", classes }) });
  for (let j = 2; j < 300; j += 7) {
    for (let i = 2; i < 600; i += 11) {
      const val = v[Math.floor(j / 10) * 60 + Math.floor(i / 10)];
      const got = px(r, i, j);
      if (val === 255) assert.equal(got[3], 0);
      else assert.deepEqual(got.slice(0, 3), classes.find((c) => c[0] === val).slice(1, 4), `(${i},${j}) 类 ${val}`);
    }
  }
  const unknown = await engine.frame({ ...FRAME, style: style({ mode: "categorical", classes: classes.slice(0, 2) }) });
  const cellOf30 = v.findIndex((x) => x === 30);
  const [ci, cj] = [cellOf30 % 60, Math.floor(cellOf30 / 60)];
  assert.deepEqual(px(unknown, ci * 10 + 5, cj * 10 + 5), [127, 127, 127, 255], "没有颜色的类别用灰色");
  // Downscaling by 1/8 yields only the original class values, never averages such as 15 or 25.
  const small = await engine.frame({ view: { w: 75, h: 38, cx: 0, cy: 27.5 * RAD, s: 75 / (30 * RAD) }, projection: "equirectangular", lon0: 115, scale: 1, style: style({ mode: "categorical", classes }) });
  const seen = new Set();
  for (let k = 0; k < small.rgba.length; k += 4) if (small.rgba[k + 3]) seen.add(`${small.rgba[k]},${small.rgba[k + 1]},${small.rgba[k + 2]}`);
  assert.ok([...seen].every((c) => ["255,0,0", "0,255,0", "0,0,255"].includes(c)), [...seen].join(" | "));
});

test("RGB 栅格与多波段：显示波段的选择", async () => {
  const rgb = await open("rgb.tif");
  const r = await rgb.engine.frame({ ...FRAME, style: style({ mode: "rgb", bands: [0, 1, 2] }) });
  const R = (await raw("rgb.tif", 0)).v, G = (await raw("rgb.tif", 1)).v, B = (await raw("rgb.tif", 2)).v;
  const cell = Math.floor(100 / 10) * 60 + Math.floor(250 / 10);
  assert.deepEqual(px(r, 250, 100), [R[cell], G[cell], B[cell], 255]);
  const swapped = await rgb.engine.frame({ ...FRAME, style: style({ mode: "rgb", bands: [2, 1, 0] }) });
  assert.deepEqual(px(swapped, 250, 100), [B[cell], G[cell], R[cell], 255], "波段顺序可调");
  const multi = await open("multiband.tif");
  const b3 = (await raw("multiband.tif", 2)).v;
  const v3 = await multi.engine.frame({ ...FRAME, style: style({ bands: [2], range: [0, 100] }) });
  assert.deepEqual(px(v3, 250, 100), lutAt(b3[cell], 0, 100), "第 3 波段");
  const b1 = await multi.engine.frame({ ...FRAME, style: style({ bands: [0], range: [0, 100] }) });
  assert.notDeepEqual(px(b1, 250, 100), px(v3, 250, 100));
});

test("Web Mercator 栅格：按真实经纬度定位，不是把图片拉伸到范围", async () => {
  const { engine, meta } = await open("dem_3857.tif");
  const { v } = await raw("dem_3857.tif");
  const r = await engine.frame({ ...FRAME, style: style({ range: [1, 1800] }) });
  for (const [lon, lat] of [[103, 22], [115, 27.5], [127, 33], [101, 34], [128, 21]]) {
    const [mx, my] = toWebMercator(lon, lat);
    const cx = Math.floor(((mx - meta.extent[0]) / (meta.extent[2] - meta.extent[0])) * 60);
    const cy = Math.floor(((meta.extent[3] - my) / (meta.extent[3] - meta.extent[1])) * 30);
    const [x, y] = PROJECTIONS.equirectangular(lon - 115, lat);
    const i = Math.floor((x - FRAME.view.cx) * FRAME.view.s + 300);
    const j = Math.floor(150 - (y - FRAME.view.cy) * FRAME.view.s);
    assert.deepEqual(px(r, i, j), lutAt(v[cy * 60 + cx], 1, 1800), `(${lon}, ${lat})`);
  }
});

test("在四种地图投影下栅格落在正确的位置（含中央经线与日期变更线）", async () => {
  const { engine, meta } = await open("class.tif");
  const { v } = await raw("class.tif");
  const classes = [[10, 255, 0, 0, 255], [20, 0, 255, 0, 255], [30, 0, 0, 255, 255]];
  const colorOf = (val) => classes.find((c) => c[0] === val).slice(1, 4);
  for (const projection of Object.keys(PROJECTIONS)) {
    for (const lon0 of [0, 115, -170, 160]) {
      const f = PROJECTIONS[projection];
      const [x0, y0] = f(((115 - lon0 + 540) % 360) - 180, 27.5);
      const view = { w: 800, h: 500, cx: x0, cy: y0, s: 800 / (0.45 * Math.PI) };
      const r = await engine.frame({ view, projection, lon0, scale: 1, style: style({ mode: "categorical", classes }) });
      let tested = 0;
      for (let row = 2; row < 28; row += 3) {
        for (let col = 2; col < 58; col += 4) {
          const val = v[row * 60 + col];
          if (val === 255) continue;
          const lon = 100.25 + 0.5 * col;
          const lat = 34.75 - 0.5 * row;
          const rel = ((lon - lon0 + 540) % 360) - 180;
          const [x, y] = f(rel, lat);
          const i = Math.floor((x - view.cx) * view.s + view.w / 2);
          const j = Math.floor(view.h / 2 - (y - view.cy) * view.s);
          if (i < 0 || j < 0 || i >= view.w || j >= view.h) continue;
          assert.deepEqual(px(r, i, j).slice(0, 3), colorOf(val), `${projection} lon0=${lon0} (${lon}, ${lat})`);
          tested++;
        }
      }
      assert.ok(tested > 80, `${projection} lon0=${lon0}: ${tested} 个检验点`);
    }
  }
  assert.equal(meta.crs.kind, "geographic");
});

test("日期变更线：全球栅格在东西两侧接续，不留缝也不重复", async () => {
  const { engine } = await open("world.tif");
  const { v } = await raw("world.tif");
  const view = { w: 720, h: 360, cx: 0, cy: 0, s: 720 / (2 * Math.PI) };
  const r = await engine.frame({ view, projection: "equirectangular", lon0: 180, scale: 1, style: style({ range: [1, 180] }) });
  // Central meridian 180°: the left edge is 0°E, the middle 180°, the right edge 360° = 0°E.
  const at = (lon) => { const rel = ((lon - 180 + 540) % 360) - 180; return Math.floor(rel * RAD * view.s + 360); };
  for (const lon of [1, 90, 179, 181, 270, 359]) {
    const col = Math.floor((((lon + 180) % 360) - 0) / 2);
    const lonShown = ((lon + 180) % 360) - 180;
    const cell = Math.floor((lonShown + 180) / 2);
    const i = at(lon);
    assert.deepEqual(px(r, i, 180), lutAt(v[cell], 1, 180), `经度 ${lon}`);
    void col;
  }
  for (let i = 0; i < 720; i++) assert.equal(px(r, i, 180)[3], 255, `第 ${i} 列没有缝隙`);
});

test("概览与局部读取：缩小用概览，放大读原始分辨率；块缓存复用且受预算限制", async () => {
  const { engine } = await open("cog.tif");
  const world = { view: { w: 120, h: 60, cx: 0, cy: 27.5 * RAD, s: 120 / (30 * RAD) }, projection: "equirectangular", lon0: 115, scale: 1, style: style() };
  const a = await engine.frame(world);
  assert.ok(a.info.level >= 2, `缩小时用概览（level ${a.info.level}）`);
  assert.ok(a.info.chunksDecoded >= 1);
  const again = await engine.frame(world);
  assert.equal(again.info.chunksDecoded, 0, "同一视口不再解码");
  assert.ok(again.info.chunksCached >= 1);
  assert.deepEqual(Array.from(again.rgba), Array.from(a.rgba), "缓存给出相同像素");
  const zoom = { ...world, view: { w: 300, h: 150, cx: 0, cy: 27.5 * RAD, s: 300 / (1 * RAD) }, style: style() };
  const z = await engine.frame(zoom);
  assert.equal(z.info.level, 0, "放大到单元以下时读原始分辨率");
  assert.ok(z.info.window[2] - z.info.window[0] < 1024 / 4, "只读视口覆盖的那一小块窗口");
  const bytesBefore = engine.counters.bytesRead;
  await engine.frame(zoom);
  assert.equal(engine.counters.bytesRead, bytesBefore, "缓存命中时不再读文件");
  const tiny = new RasterEngine(blobOf("cog.tif"), { ...RASTER_LIMITS, cacheBytes: 1000 });
  await tiny.open();
  await tiny.frame(world);
  assert.ok(tiny.cache.bytes <= 1000, `缓存不超过预算：${tiny.cache.bytes}`);
  const info = await tiny.frame(world);
  assert.ok(info.info.chunksDecoded >= 1, "预算不足时重新解码而不是无限增长");
});

test("取消：已取消的请求不返回像素", async () => {
  const { engine } = await open("dem.tif");
  const ctrl = new AbortController();
  ctrl.abort();
  await assert.rejects(engine.frame({ ...FRAME, style: style() }, ctrl.signal), (e) => e.name === "AbortError");
  const ok = await engine.frame({ ...FRAME, style: style() });
  assert.ok(ok.rgba.length > 0, "取消之后引擎仍可用");
});

test("没有坐标系的栅格：未经指定不绘制，指定后才按该坐标系绘制", async () => {
  const none = await open("nogeo.tif");
  await assert.rejects(none.engine.frame({ ...FRAME, style: style() }), code("rasterCrs"));
  const assumed = await open("nogeo.tif", { assumeCrs: "EPSG:4326" });
  assert.equal(assumed.meta.crs.assumed, true);
  assert.equal(assumed.meta.crs.kind, "geographic");
  const merc = await open("nogeo.tif", { assumeCrs: "EPSG:3857" });
  assert.equal(merc.meta.crs.kind, "mercator");
  const utm = await open("dem_utm.tif");
  await assert.rejects(utm.engine.frame({ ...FRAME, style: style() }), code("rasterCrs"), "不支持的坐标系不绘制");
});

test("负向：畸形文件、文件头损坏、不支持的压缩、超限与形状不合理的影像", async () => {
  await assert.rejects(new RasterEngine(new Blob(["not a tiff file at all, just text"])).open(), code("rasterInvalid"));
  await assert.rejects(new RasterEngine(new Blob([])).open(), (e) => e instanceof GeoError || e instanceof Error);
  const truncated = bytes("dem.tif").subarray(0, 200);
  await assert.rejects(new RasterEngine(new Blob([truncated])).open(), (e) => e instanceof GeoError || e instanceof Error);
  // Set the Compression tag to a method that does not exist.
  const patched = Buffer.from(bytes("dem_strip.tif"));
  const ifd = patched.readUInt32LE(4);
  const n = patched.readUInt16LE(ifd);
  for (let k = 0; k < n; k++) {
    const e = ifd + 2 + 12 * k;
    if (patched.readUInt16LE(e) === 259) patched.writeUInt16LE(12345, e + 8);
  }
  await assert.rejects(new RasterEngine(new Blob([patched])).open(), code("rasterCompression"));
  // Above the plain TIFF limit; tiled files may reach the COG limit.
  await assert.rejects(new RasterEngine(blobOf("dem_strip.tif"), { ...RASTER_LIMITS, tiffBytes: 1000 }).open(), code("rasterTooLarge"));
  await new RasterEngine(blobOf("dem.tif"), { ...RASTER_LIMITS, tiffBytes: 1000 }).open();
  await assert.rejects(new RasterEngine(blobOf("dem.tif"), { ...RASTER_LIMITS, tiffBytes: 1000, cogBytes: 1500 }).open(), code("rasterTooLarge"));
  await assert.rejects(new RasterEngine(blobOf("dem.tif"), { ...RASTER_LIMITS, maxSide: 10 }).open(), code("rasterDimensions"));
  // An image with an oversized single strip is not decoded at once.
  await assert.rejects(new RasterEngine(blobOf("dem_strip.tif"), { ...RASTER_LIMITS, stripBytes: 1000 }).open(), code("rasterNotChunked"));
  await new RasterEngine(blobOf("dem.tif"), { ...RASTER_LIMITS, stripBytes: 1000 }).open();
  const { engine } = await open("dem.tif");
  await assert.rejects(engine.frame({ ...FRAME, projection: "orthographic", style: style() }), code("rasterProjection"));
});

test("栅格外的视图：返回全透明，不读取任何块", async () => {
  const { engine } = await open("cog.tif");
  const away = { view: { w: 200, h: 100, cx: 0, cy: -60 * RAD, s: 200 / (20 * RAD) }, projection: "equirectangular", lon0: -80, scale: 1, style: style() };
  const r = await engine.frame(away);
  assert.equal(r.empty, true);
  assert.equal(r.info.chunksDecoded, 0);
  assert.ok(r.rgba.every((x) => x === 0));
});

test("输出像素数受上限限制，并如实报告实际比例", async () => {
  const { engine } = await open("dem.tif");
  const r = await engine.frame({ ...FRAME, maxPixels: 10000, style: style() });
  assert.ok(r.width * r.height <= 10000 * 1.05, `${r.width} x ${r.height}`);
  assert.ok(r.info.scale < 1);
});

test("统计估计：没有概览的大文件只抽样解码少数数据块，不整幅解码", async () => {
  const small = new RasterEngine(blobOf("tiles.tif"), { ...RASTER_LIMITS, statsPixels: 1000 });
  await small.open();
  assert.ok(small.stats.sampled, "按抽样估计");
  assert.ok(small.stats.sampled.chunks <= 16 && small.stats.sampled.chunks < small.stats.sampled.of, `只解码 ${small.stats.sampled.chunks} / ${small.stats.sampled.of} 块`);
  assert.equal(small.counters.chunksDecoded, small.stats.sampled.chunks);
  const full = (await open("tiles.tif")).engine.stats;
  assert.equal(full.sampled, null, "不超过上限的文件整幅读入估计");
  assert.equal(small.stats.sampled.chunks, 16, "超过上限的大文件抽样 4 × 4 块");
  const { min, max } = small.stats.bands[0];
  assert.ok(min >= 0 && max <= 999 && max - min > 500, `抽样的范围在真实范围之内 ${min}–${max}`);
  const cog = (await open("cog.tif")).engine.stats;
  assert.equal(cog.sampled, null);
  assert.equal(cog.level, 3, "有概览时用最粗的概览");
});

test("条带很薄的文件在大步长下只解码取样行，取到的值与完整解码一致", async () => {
  const rows = await open("class_rows.tif");
  assert.equal(rows.engine.levels[0].rows, 1, "每条带一行");
  const whole = await open("class.tif");
  const classes = [[10, 255, 0, 0, 255], [20, 0, 255, 0, 255], [30, 0, 0, 255, 255]];
  const coarse = { view: { w: 12, h: 6, cx: 0, cy: 27.5 * RAD, s: 12 / (30 * RAD) }, projection: "equirectangular", lon0: 115, scale: 1, style: style({ mode: "categorical", classes }) };
  const a = await rows.engine.frame(coarse);
  const b = await whole.engine.frame(coarse);
  assert.ok(a.info.stride >= 2, `步长 ${a.info.stride}`);
  assert.deepEqual(Array.from(a.rgba), Array.from(b.rgba), "与整块解码得到相同的类别");
  assert.ok(rows.engine.counters.bytesRead < bytes("class_rows.tif").length * 0.9 + 2000, "没有读完整个文件");
  const fine = { ...coarse, view: { ...coarse.view, w: 600, h: 300, s: 600 / (30 * RAD) } };
  assert.deepEqual(Array.from((await rows.engine.frame(fine)).rgba), Array.from((await whole.engine.frame(fine)).rgba), "步长为 1 时照常解码");
});
