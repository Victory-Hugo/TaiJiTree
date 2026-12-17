import test from "node:test";
import assert from "node:assert/strict";
import { CHINA, COUNTRIES, PROJECTIONS, normalizeExtent, SYMBOL_DEFAULTS, buildSites, categoryColors, normalizeSymbols, symbolFills, symbolSizes, countryBox, extentBox, guessMapColumns, issueCount, projectedBox, checkBox, WORLD } from "../src/map.js";
import { readDelimited } from "../src/table.js";

test("离线底图：Natural Earth 110m 国家边界", () => {
  assert.equal(COUNTRIES.length, 176);
  // Taiwan is part of China: no country of its own, a saved "TWN" extent is China's.
  assert.ok(!COUNTRIES.some((c) => c.iso === "TWN" || /taiwan/i.test(c.name)));
  assert.deepEqual(normalizeExtent({ kind: "country", value: "TWN" }), { kind: "country", value: "CHN" });
  assert.deepEqual(normalizeExtent({ kind: "country", value: "FRA" }), { kind: "country", value: "FRA" });
  const chn = COUNTRIES.find((c) => c.iso === "CHN");
  assert.equal(chn.continent, "Asia");
  const b = countryBox("CHN");
  // China's box comes from the China layer: down to the southern end of the ten-dash line.
  assert.ok(b[0] > 73 && b[0] < 74 && b[2] > 134 && b[2] < 136 && b[1] > 3 && b[1] < 4 && b[3] > 53 && b[3] < 54, String(b));
  const fra = countryBox("FRA");
  assert.ok(fra[0] > -10 && fra[2] < 15, "法国范围不含海外领地");
});

test("离线底图：中国图层（全国轮廓、34 个省级行政区、十段线、未定国界线）", async () => {
  const doc = (await import("../../inst/extdata/china_admin.json", { with: { type: "json" } })).default;
  assert.equal(doc.provinces.length, 34);
  assert.deepEqual(doc.provinces.filter((p) => ["710000", "810000", "820000"].includes(p.code)).map((p) => p.name), ["台湾省", "香港特别行政区", "澳门特别行政区"]);
  assert.equal(CHINA.tenDash.length, 10);
  assert.ok(CHINA.undetermined.length >= 1);
  const box = (list) => list.reduce((b, r) => {
    for (let i = 0; i < r.length; i += 2) b = [Math.min(b[0], r[i]), Math.min(b[1], r[i + 1]), Math.max(b[2], r[i]), Math.max(b[3], r[i + 1])];
    return b;
  }, [Infinity, Infinity, -Infinity, -Infinity]);
  const nation = box(CHINA.nation);
  assert.ok(nation[0] > 73 && nation[2] < 136 && nation[1] < 4 && nation[3] > 53, String(nation));
  const ten = box(CHINA.tenDash);
  assert.ok(ten[0] > 108 && ten[2] < 123 && ten[1] > 3 && ten[3] < 25, String(ten));
  // Taiwan lies inside the national outline.
  const tw = box(doc.provinces.find((p) => p.code === "710000").rings.map((r) => r.map((v) => v / doc.scale)));
  assert.ok(tw[0] > nation[0] && tw[2] < nation[2] && tw[0] > 119 && tw[2] < 125, String(tw));
});

test("投影公式：原点、对称与已知值", () => {
  for (const f of Object.values(PROJECTIONS)) assert.ok(f(0, 0).every((v) => Math.abs(v) < 1e-12));
  assert.deepEqual(PROJECTIONS.equirectangular(180, 90), [Math.PI, Math.PI / 2]);
  const [x, y] = PROJECTIONS.mercator(0, 45);
  assert.ok(Math.abs(y - Math.log(Math.tan((3 * Math.PI) / 8))) < 1e-12 && x === 0);
  const [nx, ny] = PROJECTIONS.natural_earth(180, 0);
  assert.ok(Math.abs(nx - Math.PI * 0.8707) < 1e-12 && ny === 0);
  const a = PROJECTIONS.natural_earth(30, 40);
  const b = PROJECTIONS.natural_earth(-30, -40);
  assert.ok(Math.abs(a[0] + b[0]) < 1e-12 && Math.abs(a[1] + b[1]) < 1e-12);
  const box = projectedBox(WORLD, "mercator");
  assert.ok(Math.abs(box[3] - PROJECTIONS.mercator(0, 85)[1]) < 1e-12, "墨卡托纬度截断在 ±85°");
});

test("地图范围：世界、洲、国家与自定义", () => {
  assert.deepEqual(extentBox({ kind: "world" }), WORLD);
  assert.deepEqual(extentBox({ kind: "continent", value: "Africa" }), [-20, -37, 55, 38]);
  assert.deepEqual(extentBox({ kind: "custom", value: [100, 20, 120, 40] }), [100, 20, 120, 40]);
  assert.deepEqual(extentBox({ kind: "custom", value: [120, 20, 100, 40] }), WORLD);
  assert.equal(checkBox([-181, 0, 10, 10]), false);
});

test("原始样本：同一地点的多个样本、重复样本只计一次、缺失与越界行被报告", () => {
  const t = readDelimited("s,site,lon,lat,g\nS1,P,10,20,A\nS2,P,10,20,B\nS2,P,10,20,B\nS3,Q,,20,A\nS4,Q,190,20,A\nS5,R,1,2,\nS6,P,11,20,A\n,Q,5,5,A\n", "csv");
  const r = buildSites(t, { mode: "raw", site: "site", lon: "lon", lat: "lat", sample: "s", category: "g" });
  assert.deepEqual(r.sites.map((s) => [s.id, s.n, Object.fromEntries(s.counts), s.rows]), [["P", 3, { A: 2, B: 1 }, [1, 2, 7]], ["R", 1, { NA: 1 }, [6]], ["Q", 1, { A: 1 }, [8]]]);
  assert.deepEqual(r.issues.duplicateSample, [3]);
  assert.deepEqual(r.issues.badCoord, [4]);
  assert.deepEqual(r.issues.outOfRange, [5]);
  assert.deepEqual(r.issues.missingCategory, [6]);
  assert.deepEqual(r.issues.coordConflict, ["P"]);
  assert.deepEqual(r.categories, ["A", "B", "NA"]);
});

test("已统计的长表与宽表", () => {
  const long = readDelimited("site\tx\ty\tg\tn\nP\t1\t2\tA\t3\nP\t1\t2\tB\t1\nP\t1\t2\tA\t9\nQ\t3\t4\tA\t-1\nQ\t3\t4\tB\t2\n", "tsv");
  const r = buildSites(long, { mode: "long", site: "site", lon: "x", lat: "y", category: "g", count: "n" });
  assert.deepEqual(r.sites.map((s) => [s.id, s.n, Object.fromEntries(s.counts)]), [["P", 13, { A: 12, B: 1 }], ["Q", 2, { B: 2 }]]);
  assert.deepEqual(r.issues.summed, [3]);
  assert.deepEqual(r.issues.badCount, [4]);
  assert.equal(issueCount(r.issues), 1, "求和的行不算问题");
  const wide = readDelimited("site,x,y,A,B,size\nP,1,2,3,1,10\nQ,3,4,0,2,20\nP,1,2,5,5,1\n", "csv");
  const w = buildSites(wide, { mode: "wide", site: "site", lon: "x", lat: "y", categories: ["A", "B"], value: "size", valueStat: "max" });
  assert.deepEqual(w.sites.map((s) => [s.id, s.n, Object.fromEntries(s.counts), s.value]), [["P", 14, { A: 8, B: 6 }, 10], ["Q", 2, { A: 0, B: 2 }, 20]]);
  assert.deepEqual(w.issues.summed, [3]);
  assert.equal(buildSites(wide, { mode: "wide", site: "site", lon: "x", lat: "y", categories: ["A", "B"], value: "size" }).sites[0].value, 5.5, "默认平均值");
  assert.deepEqual(buildSites(wide, { mode: "wide", site: "nope", lon: "x", lat: "y", categories: [] }).issues.missingColumns, ["nope"]);
  const g = guessMapColumns(readDelimited("sample_id,site_id,longitude,latitude,haplogroup\nS,P,1,2,A\n", "csv"));
  assert.deepEqual([g.site, g.lon, g.lat, g.sample, g.category], ["site_id", "longitude", "latitude", "sample_id", "haplogroup"]);
});

test("示例数据与 inst/extdata 中的文件相同（R 代码用 system.file 读取）", async () => {
  const { MAP_EXAMPLES } = await import("../src/mapexamples.js");
  const { readFileSync } = await import("node:fs");
  for (const ex of Object.values(MAP_EXAMPLES)) assert.equal(readFileSync(new URL(`../../inst/extdata/${ex.file}`, import.meta.url), "utf8"), ex.text, ex.file);
  const t = readDelimited(MAP_EXAMPLES.pies.text, "csv");
  const r = buildSites(t, MAP_EXAMPLES.pies.spec);
  assert.equal(r.sites.length, 24);
  assert.equal(r.sites.reduce((a, s) => a + s.n, 0), t.nrow);
  assert.equal(issueCount(r.issues), 0);
});

test("分类顺序稳定：因子水平优先，否则排序，NA 在最后；颜色按分类值匹配", () => {
  const a = readDelimited("site,x,y,g\nP,1,2,b\nP,1,2,\nQ,3,4,a\nR,5,6,C\n", "csv");
  const b = readDelimited("site,x,y,g\nR,5,6,C\nQ,3,4,a\nP,1,2,\nP,1,2,b\n", "csv");
  const spec = { mode: "raw", site: "site", lon: "x", lat: "y", category: "g" };
  assert.deepEqual(buildSites(a, spec).categories, ["a", "b", "C", "NA"]);
  assert.deepEqual(buildSites(b, spec).categories, ["a", "b", "C", "NA"], "行顺序不影响分类顺序");
  const f = { ...a, columns: a.columns.map((c) => (c.name === "g" ? { ...c, levels: ["C", "b", "a"] } : c)) };
  assert.deepEqual(buildSites(f, spec).categories, ["C", "b", "a", "NA"]);
  const cols = categoryColors(["a", "b", "NA"], { b: "#123456" }, "#AAAAAA");
  assert.equal(cols.get("b"), "#123456");
  assert.equal(cols.get("NA"), "#AAAAAA");
  assert.equal(categoryColors(["x", "y"], null).get("y"), "#D55E00", "默认调色板与 R 端相同");
});

test("饼图：扇区为真实频数，颜色可逐类修改；散点按主要分类或连续数值着色", () => {
  const t = readDelimited("s,site,x,y,g,v\n1,P,1,2,A,1\n2,P,1,2,B,3\n3,P,1,2,A,\n4,Q,3,4,B,-2\n5,R,5,6,C,0\n", "csv");
  const r = buildSites(t, { mode: "raw", site: "site", lon: "x", lat: "y", sample: "s", category: "g", value: "v" });
  const pie = normalizeSymbols({}).pie;
  const { fills, legend } = symbolFills(r.sites, { ...pie, palette: { A: "#FF0000" } }, "pie", r.categories, { title: "g" });
  assert.deepEqual(fills[0].slices.map((s) => [s[0], s[1], s[2]]), [["A", 2, "#FF0000"], ["B", 1, fills[0].slices[1][2]]]);
  assert.deepEqual(legend.items.map((i) => i.label), ["A", "B", "C"]);
  const pt = symbolFills(r.sites, { ...SYMBOL_DEFAULTS.point, colorBy: "category" }, "point", r.categories, {});
  assert.equal(pt.fills[0].color, categoryColors(r.categories, null).get("A"));
  const val = symbolFills(r.sites, { ...SYMBOL_DEFAULTS.point, colorBy: "value" }, "point", r.categories, {});
  assert.equal(val.legend.kind, "continuous");
  assert.deepEqual([val.legend.lo, val.legend.hi], [-2, 2]);
});

test("大小映射：面积与数值成正比，零、负与缺失不绘制并报告；散点线性映射", () => {
  const sites = [{ id: "a", n: 4, value: 4 }, { id: "b", n: 1, value: 1 }, { id: "c", n: 0, value: 0 }, { id: "d", n: 2, value: -1 }, { id: "e", n: 1, value: NaN }];
  const bubble = { ...SYMBOL_DEFAULTS.bubble, sizeBy: "value", maxSize: 10, minSize: 0 };
  const r = symbolSizes(sites, bubble, "bubble", {});
  assert.deepEqual(r.sizes, [10, 5, 0, 0, 0]);
  assert.deepEqual(r.skipped, { zero: ["c"], negative: ["d"], missing: ["e"] });
  assert.deepEqual(r.legend.breaks.map((b) => b.value), [1, 2, 4]);
  assert.equal(symbolSizes(sites, { ...bubble, minSize: 6 }, "bubble", {}).sizes[1], 6, "最小尺寸为下限");
  const p = symbolSizes(sites, { ...SYMBOL_DEFAULTS.point, sizeBy: "count", minSize: 1, maxSize: 5 }, "point", {});
  assert.deepEqual(p.sizes, [5, 2, 1, 3, 2]);
  assert.deepEqual(symbolSizes(sites, SYMBOL_DEFAULTS.point, "point", {}).sizes, [3, 3, 3, 3, 3]);
});

test("各符号保留自己的设置；旧版统一样式迁移到全部符号", () => {
  const s = normalizeSymbols({ symbols: { pie: { colorBy: "value", sizeBy: "none", size: 7 }, bubble: { sizeBy: "none" } } });
  assert.equal(s.pie.colorBy, "category", "饼图只能按分类着色");
  assert.equal(s.pie.size, 7);
  assert.equal(s.bubble.sizeBy, "count", "气泡必须映射大小");
  const old = normalizeSymbols({ color: "#00FF00", alpha: 0.5, sizeBy: "none", maxSize: 12 });
  assert.equal(old.point.color, "#00FF00");
  assert.equal(old.pie.sizeBy, "none");
  assert.equal(old.bubble.maxSize, 12);
});

test("图层：规范化、旧版单一符号迁移为一个图层", async () => {
  const { normalizeMapLayer, migrateMapState } = await import("../src/map.js");
  const l = normalizeMapLayer({ type: "bubble", name: "  ", visible: false, source: { dataset: "t1", spec: { mode: "raw", valueStat: "bad" } }, symbol: { sizeBy: "none", shape: "square" }, legend: { hidden: ["size", "x"], titles: { size: "n", y: 1 } } }, "layer7");
  assert.deepEqual([l.id, l.type, l.name, l.visible, l.source.spec.valueStat, l.symbol.sizeBy, l.symbol.shape], ["layer7", "bubble", null, false, "mean", "count", "circle"], "气泡必须映射大小、只能为圆形");
  assert.deepEqual(l.legend, { hidden: ["size"], shown: [], titles: { size: "n" } });
  const old = { extent: { kind: "world" }, style: { glyph: "pie", land: "#111111", symbols: { pie: { palette: { A: "#FF0000" }, sizeBy: "none", size: 7 } } }, legend: { position: "right", hidden: ["size"], titles: { color: "hg" } }, source: { dataset: "t9", spec: { mode: "raw", category: "g" } } };
  const m = migrateMapState(old);
  assert.deepEqual(m.style, { land: "#111111" });
  assert.deepEqual(m.legend, { position: "right" });
  assert.equal(m.source, undefined);
  assert.equal(m.layers.length, 1);
  const ml = normalizeMapLayer(m.layers[0]);
  assert.deepEqual([ml.id, ml.type, ml.source.dataset, ml.symbol.palette, ml.symbol.size, ml.legend.titles.color, ml.legend.hidden[0]], ["layer1", "pie", "t9", { A: "#FF0000" }, 7, "hg", "size"], "旧项目保持原有绘制效果");
  assert.equal(migrateMapState({ style: {} }).layers.length, 0, "没有数据的旧地图迁移为无图层");
  assert.equal(migrateMapState(m), m, "已有图层的状态不变");
});

test("散点形状：面积与同尺寸圆相同；按分类映射形状", async () => {
  const { shapePoints, symbolShapes, SYMBOL_DEFAULTS } = await import("../src/map.js");
  const area = (p) => Math.abs(p.reduce((a, _, i) => (i % 2 ? a : a + p[i] * p[(i + 3) % p.length] - p[(i + 2) % p.length] * p[i + 1]), 0)) / 2;
  for (const shape of ["square", "diamond", "triangle", "triangle_down"]) assert.ok(Math.abs(area(shapePoints(shape, 0, 0, 2)) - Math.PI * 4) < 1e-9, shape);
  assert.equal(shapePoints("circle", 0, 0, 1), null);
  const sites = [{ counts: new Map([["a", 2], ["b", 1]]) }, { counts: new Map([["b", 3]]) }, { counts: new Map() }];
  const r = symbolShapes(sites, { ...SYMBOL_DEFAULTS.point, shapeBy: "category" }, "point", ["a", "b"], { title: "g" });
  assert.deepEqual(r.shapes, ["circle", "triangle", "circle"]);
  assert.deepEqual(r.legend.items.map((i) => [i.label, i.shape]), [["a", "circle"], ["b", "triangle"]]);
  assert.deepEqual(symbolShapes(sites, { ...SYMBOL_DEFAULTS.point, shape: "diamond" }, "point", ["a"], {}).shapes, ["diamond", "diamond", "diamond"]);
});

test("多图层的 R 代码：底层用 add_map_panel()，其余自下而上 add_map_layer()，并能读回", async () => {
  const { generateFigureR } = await import("../src/rcode.js");
  const { readFigureScript } = await import("../src/rimport.js");
  const { normalizeMapLayer } = await import("../src/map.js");
  const t = readDelimited("site,x,y,g,v\nP,1,2,a,3\nQ,5,6,b,4\n", "csv");
  const data = { id: "t1", name: "s.csv", file: "s.csv", format: "csv", table: t };
  const src = { dataset: "t1", spec: { mode: "raw", site: "site", lon: "x", lat: "y", category: "g", value: "v", valueStat: "mean" }, data };
  const layers = [
    { ...normalizeMapLayer({ id: "layer3", type: "point", name: "shapes", visible: false, source: src, symbol: { shapeBy: "category", color: "#FF0000" }, legend: { titles: { shape: "G" } } }), source: src },
    { ...normalizeMapLayer({ id: "layer2", type: "bubble", source: src, symbol: { sizeBy: "value" } }), source: src },
    { ...normalizeMapLayer({ id: "layer1", type: "pie", source: src, symbol: { palette: { a: "#00FF00" } } }), source: src },
  ];
  const tree = { source: { kind: "newick", newick: "(P,Q);", ladderize: false }, layout: "rectangular", collapse: { nodes: [], shape: "max", height: { rel: 1, rows: null } }, layers: [], openAngle: 15 };
  const config = { extent: { kind: "sites" }, projection: "natural_earth", basemap: "offline", centralMeridian: "auto", centralParallel: "auto", style: { land: "#e6e6e6", landBorder: "#a8a8a8", ocean: "#ffffff" }, legend: { position: "bottom" }, layers };
  const { code } = generateFigureR({ figure: { arrange: "horizontal", split: 0.5 }, panels: [{ id: "tree1", type: "tree", config: tree }, { id: "map1", type: "map", config }], links: [] });
  assert.match(code, /add_map_panel\(s, id = "map1", longitude = "x", latitude = "y", site = "site", category = "g", value = "v", glyph = "pie", palette = c\(a = "#00FF00"\), legend_position = "bottom"\)/);
  assert.match(code, /add_map_layer\(s, panel = "map1", .*glyph = "bubble", size_by = "value"\) \|>\n  add_map_layer\(s, panel = "map1", .*name = "shapes", visible = FALSE, shape_by = "category", color = "#FF0000", legend_titles = list\(shape = "G"\)\)/);
  assert.equal(code.match(/read_csv/g).length, 1, "同一数据集只读一次");
  const ctx = { datasets: [{ id: "t1", name: "s.csv", file: "s.csv", table: t }], exampleFiles: {}, exampleTable: () => null };
  const r = readFigureScript(code, ctx, () => ({ ...ctx, datasets: [] }));
  const back = r.panels[1].map.layers;
  assert.deepEqual(back.map((l) => [l.id, l.type, l.name, l.visible]), [["layer3", "point", "shapes", false], ["layer2", "bubble", null, true], ["layer1", "pie", null, true]], "图层顺序、名称与可见性读回");
  assert.deepEqual(normalizeMapLayer(back[0]).symbol.shapeBy, "category");
  assert.deepEqual(back[2].symbol.palette, { a: "#00FF00" });
  assert.deepEqual(back[0].legend.titles, { shape: "G" });
  assert.ok(back.every((l) => l.source.dataset === "t1"));
  assert.equal(r.panels[1].map.legend.position, "bottom");
  assert.throws(() => readFigureScript(code.replace('glyph = "bubble"', 'glyph = "bubble", opacity = 1'), ctx, () => ({ ...ctx, datasets: [] })), (e) => ["unknownArgument", "unsupportedArgument"].includes(e.code), "不支持的参数报错");
});
