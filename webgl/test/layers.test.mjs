import { test } from "node:test";
import assert from "node:assert/strict";
import { parseNewick, idOf } from "../src/model.js";
import { layoutY, FULL_HEIGHT } from "../src/layout.js";
import { createScene } from "../src/scene.js";
import { getConfig, applyConfig, resolveLayers } from "../src/config.js";
import { generateR } from "../src/rcode.js";
import { addLayer, canMove, defaultLayers, layerById, legacyLayers, makeLayer, moveLayer, removeLayer, setVisible, treeLayer, treeIndex, belowTree } from "../src/layers.js";
import { App } from "../src/app.js";
import { hl, lb } from "./layerkit.mjs";

const NEWICK = "(((a:1,b:1)x:1,(c:1,d:1)y:1)z:1,(e:1,f:1)w:1,g:2);";
const byLabel = (tree, label) => {
  for (let v = 0; v < tree.N; v++) if (tree.labelText.slice(tree.labelOff[v], tree.labelOff[v + 1]) === label) return v;
  return -1;
};
const types = (layers) => layers.map((l) => l.type);

function fakeApp(source = { kind: "newick", name: "t.nwk", newick: NEWICK }) {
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

test("同一类型可添加多个独立图层，参数互不影响，id 唯一", () => {
  let layers = defaultLayers();
  const a = makeLayer("tip_points", { size: 1 });
  const b = makeLayer("tip_points", { size: 2, shape: 17 });
  layers = addLayer(addLayer(layers, a), b);
  assert.equal(new Set(layers.map((l) => l.id)).size, layers.length);
  assert.deepEqual(layers.filter((l) => l.type === "tip_points").map((l) => l.params.size), [1, 2]);
  assert.equal(layerById(layers, a.id).params.shape, 16);
});

test("重排、隐藏、删除只改变模型顺序；树图层不可删除、不可隐藏", () => {
  const [tree, labels] = defaultLayers();
  const p = makeLayer("tip_points");
  const q = makeLayer("node_points");
  let layers = [tree, labels, p, q];
  layers = moveLayer(layers, q.id, -1);
  assert.deepEqual(layers.map((l) => l.id), [tree.id, labels.id, q.id, p.id]);
  layers = moveLayer(layers, q.id, -1);
  assert.equal(canMove(layers, q.id, -1), false, "非高亮图层不能移到树图层下方");
  assert.deepEqual(layers.map((l) => l.id), [tree.id, q.id, labels.id, p.id]);
  assert.equal(setVisible(layers, tree.id, false)[0].visible, true);
  assert.equal(removeLayer(layers, tree.id), layers);
  assert.deepEqual(removeLayer(layers, labels.id).map((l) => l.id), [tree.id, q.id, p.id]);
  assert.equal(setVisible(layers, p.id, false).find((l) => l.id === p.id).visible, false);
});

test("高亮可移到树图层下方（对应 R 的 to_bottom），其余图层不行", () => {
  const h = hl(5);
  let layers = addLayer([treeLayer()], h);
  assert.equal(belowTree(layers, h), false);
  layers = moveLayer(layers, h.id, -1);
  assert.equal(belowTree(layers, h), true);
  assert.equal(treeIndex(layers), 1);
  assert.equal(addLayer(layers, makeLayer("tip_labels"), 0)[0].type, "highlight", "新图层不会插入树图层之下");
});

test("R 代码严格按图层顺序生成，同类型多实例各自成句，隐藏图层不生成", () => {
  const app = fakeApp({ kind: "widget", expr: "x$tree" });
  const below = hl(app.tree.n + 1, { alpha: 0.2 });
  const above = hl(app.tree.n + 2);
  const a = makeLayer("tip_points", { size: 1 });
  const b = makeLayer("tip_points", { size: 3, color: "red" });
  const lab = makeLayer("tip_labels", { fontsize: 6 });
  const hidden = makeLayer("node_points", {}, { visible: false });
  app.layers = [below, treeLayer(), b, above, lab, hidden, a];
  const { code } = generateR(getConfig(app));
  const calls = [...code.matchAll(/\n  (add_\w+)\(([^\n]*?)\)(?: \|>)?(?=\n|$)/g)].map((m) => m[1] + "(" + m[2] + ")");
  assert.deepEqual(
    calls.map((c) => c.replace(/\(.*$/, "")),
    ["add_rectangular_tree", "add_highlight", "add_tip_points", "add_highlight", "add_tip_labels", "add_tip_points"]
  );
  assert.match(calls[1], /to_bottom = TRUE/);
  assert.match(calls[1], new RegExp(`node = ${idOf(app.tree, app.tree.n + 1)}`));
  assert.match(calls[2], /size = 3, color = "red"/);
  assert.match(calls[5], /size = 1/);
  assert.doesNotMatch(code, /add_node_points/);
});

test("树图层下方的多个高亮以 to_bottom 逆序写出，R 端最终叠放与模型一致", () => {
  const app = fakeApp({ kind: "widget", expr: "x$tree" });
  const lower = hl(app.tree.n + 1);
  const upper = hl(app.tree.n + 2);
  app.layers = [lower, upper, treeLayer()];
  const { code } = generateR(getConfig(app));
  const nodes = [...code.matchAll(/add_highlight\(node = (\d+), to_bottom = TRUE\)/g)].map((m) => Number(m[1]));
  const id = (v) => idOf(app.tree, v);
  assert.deepEqual(nodes, [id(app.tree.n + 2), id(app.tree.n + 1)], "后写出的 to_bottom 位于最底");
});

test("tip_point_lines 继承其下方最近的可见 tip_labels", () => {
  const app = fakeApp({ kind: "widget", expr: "x$tree" });
  const lab = makeLayer("tip_labels", { color: "red" });
  const lines = makeLayer("tip_point_lines");
  app.layers = [treeLayer(), lab, lines];
  assert.doesNotMatch(generateR(getConfig(app)).code, /add_tip_point_lines\(.*color/);
  app.layers = [treeLayer(), lines, lab];
  assert.match(generateR(getConfig(app)).code, /add_tip_point_lines\(\)/);
  app.layers = [treeLayer(), { ...lab, visible: false }, makeLayer("tip_point_lines", { inherit: false, color: "blue" })];
  assert.match(generateR(getConfig(app)).code, /add_tip_point_lines\(color = "blue"\)/);
});

test("配置往返保留图层 id、顺序、可见性与参数，节点按 tip 标签定位", () => {
  const app = fakeApp();
  const { tree } = app;
  const layers = [
    hl(byLabel(tree, "x"), { alpha: 0.3 }),
    treeLayer(),
    makeLayer("tip_points", { size: 2 }),
    lb([byLabel(tree, "y")], "Y"),
    makeLayer("tip_points", { size: 4 }, { visible: false }),
    hl(byLabel(tree, "w")),
    makeLayer("tip_labels"),
  ];
  app.layers = layers;
  const cfg = JSON.parse(JSON.stringify(getConfig(app)));
  assert.equal(cfg.version, 5);
  assert.deepEqual(cfg.layers.map((l) => l.id), layers.map((l) => l.id));
  assert.deepEqual(cfg.layers.map((l) => l.visible), [true, undefined, true, true, false, true, true]);
  const other = fakeApp({ ...app.source });
  applyConfig(other, cfg);
  assert.deepEqual(other.layers.map((l) => [l.id, l.type, l.visible]), layers.map((l) => [l.id, l.type, l.visible]));
  assert.deepEqual(JSON.parse(JSON.stringify(getConfig(other))), cfg);
});

test("旧版配置（annotations + styles）转为图层并保留原有绘制顺序", () => {
  const app = fakeApp();
  const { tree } = app;
  const old = {
    version: 3,
    source: { ...app.source },
    layout: "rectangular",
    collapse: { nodes: [], shape: "max", height: { rel: 1 } },
    annotations: [
      { type: "highlight", node: ["a", "b"], alpha: 0.4, toBottom: true },
      { type: "highlight", node: ["c", "d"] },
      { type: "clade_label", nodes: [["e", "f"]], label: "W" },
    ],
    styles: {
      tipLabels: { on: true, fontsize: 5 },
      tipPoints: { on: true, size: 2 },
      nodePoints: { on: false },
      rootEdge: { on: true, rootedge: 0.1 },
    },
  };
  const layers = resolveLayers(tree, old.source, old);
  assert.deepEqual(types(layers), ["highlight", "tree", "highlight", "tip_points", "tip_labels", "root_edge", "clade_label"]);
  assert.equal(layers[0].params.alpha, 0.4);
  assert.equal("toBottom" in layers[0].params, false);
  assert.equal(layers.find((l) => l.type === "tip_labels").params.fontsize, 5);
  applyConfig(app, old);
  assert.equal(getConfig(app).version, 5);
  assert.deepEqual(types(app.layers), types(layers));
  assert.deepEqual(types(legacyLayers([], {})), ["tree"]);
});

test("找不到节点的图层被丢弃，其余图层与顺序不变", () => {
  const app = fakeApp();
  const cfg = JSON.parse(JSON.stringify({ ...getConfig(app), layers: [{ id: "tree", type: "tree" }, { id: "L90", type: "highlight", visible: true, params: { node: ["nope", "nope2"] } }, { id: "L91", type: "tip_labels", visible: true, params: {} }] }));
  const layers = resolveLayers(app.tree, app.source, cfg);
  assert.deepEqual(types(layers), ["tree", "tip_labels"]);
});

test("图层计划按图层顺序交替列出 GL 与 Canvas 操作，隐藏图层不进入计划", () => {
  const app = Object.create(App.prototype);
  const t = parseNewick(NEWICK);
  const h = hl(t.n + 1);
  const pts = makeLayer("tip_points");
  const labels = makeLayer("tip_labels");
  const edge = makeLayer("root_edge", { rootedge: 0.1 });
  const off = makeLayer("node_labels", {}, { visible: false });
  app.built = new Map([[h.id, { draws: [] }]]);
  app.layers = [treeLayer(), edge, pts, labels, h, off];
  const plan = app.layerPlan().map((o) => `${o.r}:${o.kind ?? o.layer.type}`);
  assert.deepEqual(plan, ["gl:tree", "2d:root_edge", "gl:marks", "2d:tip_labels", "gl:anno", "2d:tree"]);
});
