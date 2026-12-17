import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { App } from "../src/app.js";
import { treeFromPreorder, idOf, parseNewick } from "../src/model.js";
import { layoutY } from "../src/layout.js";
import { createScene } from "../src/scene.js";
import { makeLayer, treeLayer } from "../src/layers.js";
import { View } from "../src/view.js";
import { restoreExtraData, getConfig } from "../src/config.js";
import { buildPie, pieRecords, pieFormat, pieHitAt, pieItems, pieRadiusPx } from "../src/pie.js";
import { generateR } from "../src/rcode.js";
import { sizePx } from "../src/extra.js";

globalThis.window ??= globalThis;
const { decodePayload, decodeExtraData, decodeLayers } = await import("../src/widget.js");

const fixture = JSON.parse(readFileSync(new URL("./fixtures/pie.json", import.meta.url)));
const TAU = 2 * Math.PI;

function appOf(c) {
  const tree = treeFromPreorder(decodePayload(c.payload));
  const collapsed = new Uint8Array(tree.N);
  const ids = new Set(c.collapse);
  for (let v = 0; v < tree.N; v++) if (ids.has(tree.nodeId[v])) collapsed[v] = 1;
  const lay = layoutY(tree, collapsed);
  const scene = createScene(c.layout, tree, lay, undefined, c.open_angle);
  const view = new View();
  view.resize(1000, 800);
  view.flip = !!scene.flipY;
  scene.fit(view);
  const app = Object.create(App.prototype);
  Object.assign(app, { tree, lay, collapsed, scene, view, layout: c.layout, built: new Map(), legends: [], legend: { titles: {} }, extraData: new Map(), layers: [] });
  restoreExtraData(app, decodeExtraData(c.extra_data));
  app.layers = decodeLayers(tree, c.layers).map((l) => (l.type === "tree" ? treeLayer() : makeLayer(l.type, l.params, { id: l.id })));
  return app;
}

// Studio world coordinates in R's frame: linear rows are 0-based, dendrogram depth runs down from the tree depth,
// polar layouts have y mirrored.
function toR(c, x, y) {
  if (c.layout === "rectangular" || c.layout === "slanted") return [x, y + 1];
  if (c.layout === "dendrogram") return [x + 1, c.depth - y];
  return [x, -y];
}

const hexa = (rgba) => `#${[0, 1, 2, 3].map((k) => rgba[k].toString(16).padStart(2, "0")).join("")}`.toUpperCase();
const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg}: ${a} vs ${b}`);

for (const [name, c] of Object.entries(fixture)) {
  test(`节点饼图与 R 一致：${name}`, () => {
    const app = appOf(c);
    const pies = app.layers.filter((l) => l.type === "node_pie");
    assert.equal(pies.length, c.pies.length);
    pies.forEach((layer, i) => {
      const ref = c.pies[i];
      const b = buildPie(app, layer);
      assert.ok(!b.error, JSON.stringify(b.error));
      assert.deepEqual(b.rec.categories, ref.categories);
      assert.deepEqual(b.colors.map((x) => hexa([...x.slice(0, 3), 255])), ref.colors.map((h) => h.slice(0, 7) + "FF"));
      assert.equal(b.pies.unit, ref.unit);
      assert.equal(b.pies.axis, ref.axis);
      const s = ref.slices;
      assert.equal(b.pies.count, s.node.length, "slice count");
      const k = b.rec.categories.length;
      for (let j = 0; j < s.node.length; j++) {
        const v = b.pies.pieNode.findIndex((u, q) => b.pies.pieFirst[q] <= j && j < b.pies.pieFirst[q + 1]);
        assert.equal(idOf(app.tree, b.pies.pieNode[v]), s.node[j], `node ${j}`);
        assert.equal(b.rec.categories[b.pies.slot[j] % k], s.category[j], `category ${j}`);
        near(b.pies.ang[j * 2], s.start[j], 1e-5, `start ${j}`);
        near(b.pies.ang[j * 2 + 1], s.end[j], 1e-5, `end ${j}`);
        near(b.pies.radius[j], s.r[j], 1e-6, `radius ${j}`);
        const [x, y] = toR(c, b.pies.center[j * 2], b.pies.center[j * 2 + 1]);
        near(x, s.x[j], 1e-4, `x ${j}`);
        near(y, s.y[j], 1e-4, `y ${j}`);
        assert.equal(hexa(b.pies.rgba.subarray(j * 4, j * 4 + 4)), s.fill[j], `fill ${j}`);
      }
      // Fractions of each pie sum to one.
      for (let q = 0; q < b.pies.pieNode.length; q++) {
        let sum = 0;
        for (let j = b.pies.pieFirst[q]; j < b.pies.pieFirst[q + 1]; j++) sum += (b.pies.ang[j * 2] - b.pies.ang[j * 2 + 1]) / TAU;
        near(sum, 1, 1e-6, `pie ${q} total`);
      }
    });
  });
}

// ---- Data rules (consistent with the validation of add_node_pie() in R) ----

const NEWICK = "((a:1,b:1)AB:1,(c:1,(d:1,e:1)DE:1)CDE:1)root;";
function tinyApp(layout = "rectangular") {
  const tree = parseNewick(NEWICK);
  const collapsed = new Uint8Array(tree.N);
  const lay = layoutY(tree, collapsed);
  const scene = createScene(layout, tree, lay, undefined, 15);
  const view = new View();
  view.resize(600, 400);
  view.flip = !!scene.flipY;
  scene.fit(view);
  const app = Object.create(App.prototype);
  Object.assign(app, { tree, lay, collapsed, scene, view, layout, built: new Map(), legends: [], legend: { titles: {} }, extraData: new Map(), layers: [] });
  return app;
}
const table = (cols) => {
  const columns = Object.entries(cols).map(([name, values]) => ({ name, type: values.some((x) => typeof x === "string") ? "chr" : "num", values }));
  return { columns, nrow: columns[0].values.length };
};
function withData(app, cols) {
  app.extraData.set("t1", { id: "t1", name: "pie.csv", file: "pie.csv", format: "csv", table: table(cols) });
  return "t1";
}
const errorCode = (f) => {
  try {
    f();
  } catch (e) {
    return e.code;
  }
  return null;
};

test("格式识别：仅数值列为宽表，一个分类列加一个数值列为长表，其余报错", () => {
  const t = (cols) => table(cols);
  assert.deepEqual(pieFormat(t({ node: [6, 7], A: [1, 2], B: [3, 4] }), { treeBy: "node", dataBy: "node" }), { format: "wide", columns: ["A", "B"] });
  assert.deepEqual(pieFormat(t({ node: [6, 6], k: ["x", "y"], n: [1, 2] }), { treeBy: "node", dataBy: "node" }), { format: "long", category: "k", value: "n" });
  assert.equal(errorCode(() => pieFormat(t({ node: [6], k: ["x"], j: ["y"], n: [1] }), { treeBy: "node", dataBy: "node" })), "formatAmbiguous");
  assert.equal(errorCode(() => pieFormat(t({ node: [6], k: ["x"], n: [1], m: [2] }), { treeBy: "node", dataBy: "node" })), "formatAmbiguous");
  assert.equal(errorCode(() => pieFormat(t({ node: [6], A: [1] }), { treeBy: "node", dataBy: "node", columns: ["A"], category: "A", value: "A" })), "mixedFormat");
  // size_by and the MRCA columns are not categories.
  assert.deepEqual(pieFormat(t({ tips: ["a,b"], A: [1], B: [2], w: [3] }), { treeBy: "mrca", tips: ["tips"], sizeBy: "w" }), { format: "wide", columns: ["A", "B"] });
});

test("节点匹配：节点号、唯一标签、MRCA；按键而非行序；未匹配行报告", () => {
  const app = tinyApp();
  const id = (lab) => idOf(app.tree, [...Array(app.tree.N).keys()].find((v) => app.tree.labelText.slice(app.tree.labelOff[v], app.tree.labelOff[v + 1]) === lab));
  const t1 = withData(app, { key: ["CDE", "AB", "zzz"], A: [1, 3, 1], B: [3, 1, 1] });
  const rec = pieRecords(app, { data: t1, treeBy: "label", dataBy: "key", columns: ["A", "B"] });
  assert.deepEqual([...rec.nodes].map((v) => idOf(app.tree, v)), [id("CDE"), id("AB")]);
  assert.deepEqual([...rec.fractions], [0.25, 0.75, 0.75, 0.25]);
  assert.equal(rec.unmatched.count, 1);
  assert.deepEqual(rec.unmatched.examples, ["zzz"]);
  const t2 = withData(app, { tips: ["d;e", "a, c", "a|ghost"], A: [1, 1, 1] });
  const m = pieRecords(app, { data: t2, treeBy: "mrca", tips: ["tips"], columns: ["A"] });
  assert.deepEqual([...m.nodes].map((v) => idOf(app.tree, v)), [id("DE"), id("root")]);
  const t3 = withData(app, { x: ["a", "d"], y: ["b", "c"], A: [2, 5] });
  const m2 = pieRecords(app, { data: t3, treeBy: "mrca", tips: ["x", "y"], columns: ["A"] });
  assert.deepEqual([...m2.nodes].map((v) => idOf(app.tree, v)), [id("AB"), id("CDE")]);
  const t4 = withData(app, { tips: ["a"], A: [1] });
  assert.equal(errorCode(() => pieRecords(app, { data: t4, treeBy: "mrca", tips: ["tips"], columns: ["A"] })), "tipsShort");
  const t5 = withData(app, { node: [99], A: [1] });
  assert.equal(errorCode(() => pieRecords(app, { data: t5, treeBy: "node", dataBy: "node", columns: ["A"] })), "noMatch");
});

test("数值校验：负数、缺失、零总和、重复节点 / 类别、非数值、尺寸列", () => {
  const app = tinyApp();
  const run = (cols, p) => errorCode(() => pieRecords(app, { data: withData(app, cols), treeBy: "label", dataBy: "key", ...p }));
  assert.equal(run({ key: ["AB"], A: [-1], B: [2] }, { columns: ["A", "B"] }), "negative");
  assert.equal(run({ key: ["AB"], A: [null], B: [2] }, { columns: ["A", "B"] }), "missingValue");
  assert.equal(run({ key: ["AB"], A: [0], B: [0] }, { columns: ["A", "B"] }), "zeroSum");
  assert.equal(run({ key: ["AB", "AB"], A: [1, 2], B: [2, 2] }, { columns: ["A", "B"] }), "wideDup");
  assert.equal(run({ key: ["AB", "AB"], k: ["x", "x"], n: [1, 2] }, { category: "k", value: "n" }), "cellDup");
  assert.equal(run({ key: ["AB"], k: [null], n: [1] }, { category: "k", value: "n" }), "categoryNA");
  assert.equal(run({ key: ["AB"], A: ["x"] }, { columns: ["A"] }), "notNumeric");
  assert.equal(run({ key: ["AB", "AB"], k: ["x", "y"], n: [1, 2], w: [1, 2] }, { category: "k", value: "n", sizeBy: "w" }), "sizeVaries");
  // A category without a row counts as zero in long data.
  const rec = pieRecords(app, { data: withData(app, { key: ["AB", "AB", "CDE"], k: ["x", "y", "y"], n: [1, 3, 2] }), treeBy: "label", dataBy: "key", category: "k", value: "n" });
  assert.deepEqual([...rec.fractions], [0.25, 0.75, 0, 1]);
  // Labels shared by two nodes cannot be matched.
  const dupApp = tinyApp();
  const tree = parseNewick("((a:1,b:1)X:1,(c:1,d:1)X:1)r;");
  Object.assign(dupApp, { tree, lay: layoutY(tree, new Uint8Array(tree.N)) });
  dupApp.scene = createScene("rectangular", tree, dupApp.lay);
  assert.equal(errorCode(() => pieRecords(dupApp, { data: withData(dupApp, { key: ["X"], A: [1] }), treeBy: "label", dataBy: "key", columns: ["A"] })), "labelDup");
});

test("饼图保持圆形：mm 固定像素与数据单位在非等比缩放下均以单一半径绘制", () => {
  for (const layout of ["rectangular", "circular", "dendrogram"]) {
    const app = tinyApp(layout);
    const data = withData(app, { key: ["AB", "CDE"], A: [1, 1], B: [1, 3] });
    for (const unit of ["mm", "data"]) {
      const layer = makeLayer("node_pie", { data, treeBy: "label", dataBy: "key", columns: ["A", "B"], size: unit === "mm" ? 6 : 0.4, sizeUnit: unit });
      app.layers = [treeLayer(), layer];
      const b = buildPie(app, layer);
      app.built.set(layer.id, b);
      app.view.sx = 123;
      app.view.sy = 7;
      const k = pieRadiusPx(b.pies, app.view);
      if (unit === "mm") near(k, sizePx(1), 1e-9, "mm scale");
      else near(k, layout === "dendrogram" ? app.view.sy : app.view.sx, 1e-9, "data scale");
      // Exported polygons: every arc point lies at the same distance from the centre.
      const items = pieItems(b.pies, app.view, (x) => (x - app.view.cx) * app.view.sx + app.view.w / 2, (y) => app.view.screenY(y), () => true);
      for (const it of items.filter((x) => x.t === "fill")) {
        for (const poly of it.polys) {
          const n = poly.length / 2;
          const cx = poly[poly.length - 2];
          const cy = poly[poly.length - 1];
          const rs = [];
          for (let i = 0; i < n - 1; i++) rs.push(Math.hypot(poly[i * 2] - cx, poly[i * 2 + 1] - cy));
          const r = b.pies.radius[0] * k;
          for (const d of rs) near(d, r, 1e-6 * Math.max(1, r), `${layout}/${unit} radius`);
        }
      }
    }
  }
});

test("命中检测返回节点与扇区；折叠隐藏的节点不绘制", () => {
  const app = tinyApp("rectangular");
  const data = withData(app, { key: ["AB", "DE"], A: [1, 0], B: [3, 2] });
  const layer = makeLayer("node_pie", { data, treeBy: "label", dataBy: "key", columns: ["A", "B"], size: 20, startAngle: 90 });
  app.layers = [treeLayer(), layer];
  app.built.set(layer.id, buildPie(app, layer));
  const b = app.built.get(layer.id);
  const q = 0;
  const s0 = b.pies.pieFirst[q];
  const cx = (b.pies.center[0] - app.view.cx) * app.view.sx + app.view.w / 2;
  const cy = app.view.screenY(b.pies.center[1]);
  const r = b.pies.radius[s0] * pieRadiusPx(b.pies, app.view);
  // Slice A (25%) runs clockwise from the top: a point up and slightly right lies in it, up-left lies in B.
  const inA = pieHitAt(app, cx + r * 0.3, cy - r * 0.6);
  const inB = pieHitAt(app, cx - r * 0.3, cy - r * 0.6);
  assert.equal(inA.category, "A");
  assert.equal(inB.category, "B");
  near(inA.fraction, 0.25, 1e-12, "fraction");
  assert.equal(pieHitAt(app, cx + r * 3, cy), null);
  // Collapse the clade holding DE: its pie disappears, AB stays.
  const cde = [...Array(app.tree.N).keys()].find((v) => app.tree.labelText.slice(app.tree.labelOff[v], app.tree.labelOff[v + 1]) === "CDE");
  app.collapsed[cde] = 1;
  app.lay = layoutY(app.tree, app.collapsed);
  app.scene = createScene("rectangular", app.tree, app.lay);
  const c = buildPie(app, layer);
  assert.equal(c.pies.pieNode.length, 1);
  assert.equal(c.stats.hidden, 1);
});

test("配置往返与 R 代码：表嵌入、连接键、列、命名色板与尺寸", () => {
  const app = tinyApp("circular");
  const data = withData(app, { tips: ["a,b", "d;e"], state: ["x", "y"], n: [2, 3] });
  const layer = makeLayer("node_pie", { data, treeBy: "mrca", tips: ["tips"], category: "state", value: "n", size: 0.3, sizeUnit: "data", palette: { x: "#FF0000", y: "#0000FF" }, startAngle: 0, borderColor: null, alpha: 0.5, legend: false });
  app.layers = [treeLayer(), layer];
  app.built.set(layer.id, buildPie(app, layer));
  Object.assign(app, { source: { kind: "newick", name: "t.nwk", newick: NEWICK }, collapseHeight: { rel: 1 }, wedgeStyle: null, wedgeExplicit: {}, branchLine: { linetype: "solid", lineend: "round" }, openAngle: 15, lineWidth: "auto", theme: {}, themeExplicit: {}, branchMode: { mode: "tree" } });
  const cfg = getConfig(app);
  assert.ok(cfg.extraData?.[data], "table embedded");
  const { code } = generateR(cfg);
  assert.match(code, /add_node_pie\(data = extra_data, tips = "tips", category = "state", value = "n", size = 0\.3, size_unit = "data", palette = c\(x = "#FF0000", y = "#0000FF"\), start_angle = 0, border_color = NA, alpha = 0\.5, legend = FALSE\)/);
  assert.match(code, /extra_data <- readr::read_csv\("pie\.csv", show_col_types = FALSE\)/);
});
