import { test } from "node:test";
import assert from "node:assert/strict";
import { parseNewick } from "../src/model.js";
import { layoutY, FULL_HEIGHT } from "../src/layout.js";
import { createScene, LAYOUTS } from "../src/scene.js";
import { defaultParams, defaultLayers, makeLayer, treeLayer, layerById } from "../src/layers.js";
import { pointGroup, pointPx, labelPx, labelLayout } from "../src/styles.js";
import { getConfig, applyConfig } from "../src/config.js";
import { generateR } from "../src/rcode.js";

const NEWICK = "(((a:1,b:1)x:1,(c:1,d:1)y:1)z:1,(e:1,f:1)w:1,g:2);";
const byLabel = (tree, label) => {
  for (let v = 0; v < tree.N; v++) if (tree.labelText.slice(tree.labelOff[v], tree.labelOff[v + 1]) === label) return v;
  return -1;
};

for (const layout of LAYOUTS) {
  test(`点图层含可见 tip 与可见内部节点（折叠 Clade 的 MRCA 保留），坐标取自 scene：${layout}`, () => {
    const tree = parseNewick(NEWICK);
    const collapsed = new Uint8Array(tree.N);
    collapsed[byLabel(tree, "x")] = 1;
    const lay = layoutY(tree, collapsed);
    const scene = createScene(layout, tree, lay);
    const st = defaultParams("tip_points");
    const tips = pointGroup(scene, tree, lay, st, false);
    const nodes = pointGroup(scene, tree, lay, st, true);
    assert.equal(tips.count, 5);
    assert.equal(nodes.count, tree.N - tree.n);
    const x = byLabel(tree, "x");
    const xi = [...Array(nodes.count).keys()].find((i) => nodes.pos[i * 2] === scene.coords.x[x] && nodes.pos[i * 2 + 1] === scene.coords.y[x]);
    assert.ok(xi >= 0);
    const g = byLabel(tree, "g");
    const gi = [...Array(tips.count).keys()].find((i) => tips.pos[i * 2] === scene.coords.x[g] && tips.pos[i * 2 + 1] === scene.coords.y[g]);
    assert.ok(gi >= 0);
    assert.deepEqual(Array.from(tips.rgba.subarray(0, 4)), [0, 0, 0, 255]);
  });
}

test("映射颜色按节点取色，未知形状回退为实心圆", () => {
  const tree = parseNewick(NEWICK);
  const lay = layoutY(tree, new Uint8Array(tree.N));
  const scene = createScene("rectangular", tree, lay);
  const rgba = new Uint8Array(tree.N * 4);
  for (let v = 0; v < tree.N; v++) rgba.set([v, 2 * v, 3, 255], v * 4);
  const g = pointGroup(scene, tree, lay, { ...defaultParams("tip_points"), mapped: true, rgba, shape: 21 }, false);
  assert.equal(g.shape, 16);
  for (let i = 0; i < g.count; i++) {
    const v = [...Array(tree.n).keys()].find((t) => scene.coords.y[t] === g.pos[i * 2 + 1]);
    assert.deepEqual(Array.from(g.rgba.subarray(i * 4, i * 4 + 4)), [v, 2 * v, 3, 255]);
  }
});

test("自动尺寸随 tip 间距缩小且不超过参考值，数值按 pt 换算为像素；标签在间距不足时按 2 的幂稀疏显示且互不重叠", () => {
  const st = defaultParams("tip_points");
  const ref = 2 * (72.27 / 25.4) * (96 / 72);
  assert.ok(Math.abs(pointPx(st, 100) - ref) < 1e-9);
  assert.equal(pointPx(st, 5), 4);
  assert.equal(pointPx(st, 0.1), 1.5);
  assert.ok(Math.abs(pointPx({ ...st, size: 3 }, 1) - 3 * (72.27 / 25.4) * (96 / 72)) < 1e-9);
  const auto = defaultParams("tip_labels");
  assert.ok(Math.abs(labelPx(auto) - 7 * (96 / 72)) < 1e-9);
  assert.ok(Math.abs(labelPx(auto, 50) - 7 * (96 / 72)) < 1e-9);
  assert.equal(labelPx(auto, 8), 7);
  assert.equal(labelPx(auto, 3), 6);
  assert.ok(Math.abs(labelPx({ fontsize: 9 }, 3) - 12) < 1e-9);
  const lref = 7 * (96 / 72);
  assert.deepEqual(labelLayout(auto, 6), { size: 6, step: 1 });
  assert.deepEqual(labelLayout(auto, 20), { size: lref, step: 1 });
  assert.deepEqual(labelLayout(auto, 5.9), { size: lref, step: 2 });
  assert.deepEqual(labelLayout(auto, 1), { size: lref, step: 16 });
  assert.deepEqual(labelLayout(auto, (lref + 1) / 32), { size: lref, step: 32 });
  assert.equal(labelLayout(auto, (lref + 1) / 32 - 1e-6), null);
  assert.deepEqual(labelLayout({ ...auto, fontsize: 9 }, 10), { size: 12, step: 1 });
  assert.deepEqual(labelLayout({ ...auto, fontsize: 9 }, 3), { size: 12, step: 4 });
  for (let sp = 0.33; sp < 30; sp *= 1.07) {
    const l = labelLayout(auto, sp);
    if (l) assert.ok(sp * l.step >= l.size, `间距 ${sp} 时标签不重叠`);
  }
});

function fakeApp(source) {
  const tree = parseNewick(NEWICK);
  const app = {
    tree,
    source,
    layout: "rectangular",
    openAngle: 15,
    lineWidth: "auto",
    branchLine: { linetype: "solid", lineend: "round" },
    branchMode: { mode: "tree", value: null },
    theme: { preset: "void", bgcolor: "#FFFFFF", fgcolor: "#000000", fontsize: 7 },
    figure: null,
    applyBranchLine(style) {
      this.branchLine = { linetype: "solid", lineend: "round", ...style };
    },
    applyBranchMode(mode, value) {
      this.branchMode = { mode, value };
    },
    font: { family: "sans", size: "auto", color: null, bold: false, italic: false },
    applyFont(font) {
      this.font = { family: "sans", size: "auto", color: null, bold: false, italic: false, ...font };
    },
    applyTheme(theme) {
      this.theme = { preset: "void", bgcolor: "#FFFFFF", fgcolor: "#000000", fontsize: 7, ...theme };
    },
    applyPanel(panel) {
      this.figure = panel;
    },
    applyLineWidth(w) {
      this.lineWidth = w > 0 ? w : "auto";
    },
    wedgeMode: "max",
    layers: defaultLayers(),
    collapseHeight: FULL_HEIGHT,
    collapsed: new Uint8Array(tree.N),
    cladeColors: [],
    tipColors: [],
    wedgeStyles: new Map(),
    curvature: 0,
    rotations: () => [],
    setRotations() {},
    syncBranchColor() {},
    applyCollapse(mutate) {
      mutate();
      app.lay = layoutY(tree, app.collapsed, app.collapseHeight);
    },
  };
  app.lay = layoutY(tree, app.collapsed, app.collapseHeight);
  return app;
}

test("样式生成 R 代码：只写非默认参数，形状用名称，映射列不加引号", () => {
  const app = fakeApp({ kind: "widget", expr: "x$tree", data: "x$node_data" });
  let { code } = generateR(getConfig(app));
  assert.match(code, /show_all_tip = TRUE\) \|>\n  add_tip_labels\(\)\n$/);
  assert.doesNotMatch(code, /add_tip_points|add_node_points/);

  const labels = makeLayer("tip_labels", { fontsize: 5, align: true, color: "navy" });
  app.layers = [
    treeLayer(),
    makeLayer("tip_points", { size: 1.5, shape: 17, color: "grp", mapped: true, rgba: new Uint8Array(tree4(app)) }),
    makeLayer("node_points", { shape: 0 }),
    labels,
  ];
  ({ code } = generateR(getConfig(app)));
  assert.match(code, /add_extra_data\(x\$node_data\)/);
  assert.match(code, /add_tip_points\(size = 1.5, color = grp, shape = "triangle"\) \|>\n  add_node_points\(shape = "open_square"\) \|>\n  add_tip_labels\(fontsize = 5, color = "navy", align = TRUE\)\n$/);

  app.layers = app.layers.map((l) => (l === labels ? { ...l, visible: false } : l.type === "node_points" ? { ...l, params: { ...l.params, shape: 8 } } : l));
  ({ code } = generateR(getConfig(app)));
  assert.doesNotMatch(code, /add_tip_labels/);
  assert.match(code, /add_node_points\(shape = 8\)/);
});

const tree4 = (app) => app.tree.N * 4;

test("样式配置往返：映射颜色保留节点颜色，静态颜色覆盖映射", () => {
  const app = fakeApp({ kind: "widget", expr: "x$tree" });
  const rgba = new Uint8Array(app.tree.N * 4).fill(7);
  const points = makeLayer("tip_points", { color: "grp", mapped: true, rgba });
  app.layers = [...app.layers, points];
  const cfg = JSON.parse(JSON.stringify(getConfig(app)));
  assert.equal(cfg.layers.find((l) => l.id === points.id).params.rgba, undefined);
  applyConfig(app, cfg);
  assert.equal(layerById(app.layers, points.id).params.rgba, rgba);
  assert.deepEqual(getConfig(app), cfg);
  const recolored = { ...cfg, layers: cfg.layers.map((l) => (l.id === points.id ? { ...l, params: { ...l.params, color: "#FF0000", colorRgba: [255, 0, 0, 255], mapped: false } } : l)) };
  applyConfig(app, recolored);
  assert.equal(layerById(app.layers, points.id).params.rgba, null);
  assert.equal(layerById(app.layers, points.id).params.mapped, false);
});
