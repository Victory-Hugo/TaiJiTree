import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { parseNewick } from "../src/model.js";
import { layoutY } from "../src/layout.js";
import { createScene } from "../src/scene.js";
import { HIGHLIGHT_DEFAULTS, BALANCE_DEFAULTS, LABEL_DEFAULTS, highlightPolygon, cladeLabelGeometry, balancePolygons, resolveVisible } from "../src/annotations.js";
import { hl, lb, stack, geometryOf } from "./layerkit.mjs";
import { getConfig, applyConfig } from "../src/config.js";
import { defaultLayers } from "../src/layers.js";
import { generateR } from "../src/rcode.js";
import { FULL_HEIGHT } from "../src/layout.js";

const data = join(dirname(fileURLToPath(import.meta.url)), "..", "data");
const POLAR = ["fan", "circular", "inward_circular", "radial"];

function toWorld(layout, rmax) {
  if (layout === "rectangular" || layout === "slanted") return (x, y) => [x, y - 1];
  if (layout === "dendrogram") return (x, y) => [x - 1, rmax - y];
  return (x, y) => [x, -y];
}

function close(actual, expected, what) {
  assert.equal(actual.length, expected.length, `${what} length`);
  for (let i = 0; i < expected.length; i++) assert.ok(Math.abs(actual[i] - expected[i]) < 1e-4, `${what}[${i}] ${actual[i]} vs ${expected[i]}`);
}

const points = (xs, ys, world, k = xs.length) => {
  const out = [];
  for (let i = 0; i < k; i++) out.push(...world(xs[i], ys[i]));
  return out;
};

function corners(outline) {
  const k = outline.length / 4;
  return [0, k - 1, k, 2 * k - 1].flatMap((i) => [outline[i * 2], outline[i * 2 + 1]]);
}

const flipped = (layout) => layout !== "rectangular" && layout !== "slanted";

function canon(flat) {
  const pts = [];
  for (let i = 0; i < flat.length; i += 2) pts.push([flat[i], flat[i + 1]]);
  let area = 0;
  for (let i = 0; i < pts.length; i++) {
    const [x0, y0] = pts[i];
    const [x1, y1] = pts[(i + 1) % pts.length];
    area += x0 * y1 - x1 * y0;
  }
  if (area < 0) pts.reverse();
  let k = 0;
  pts.forEach((p, i) => {
    if (p[0] < pts[k][0] - 1e-9 || (Math.abs(p[0] - pts[k][0]) <= 1e-9 && p[1] < pts[k][1])) k = i;
  });
  return pts.slice(k).concat(pts.slice(0, k)).flat();
}

function ring({ x, y }, world) {
  const out = [];
  for (let i = 0; i < x.length; i++) out.push(...world(x[i], y[i]));
  return canon(out);
}

for (const name of ["random", "multifurcating"]) {
  const file = join(data, `annotations-${name}.json`);
  test(`高亮与分支标签几何与 R 一致：${name}`, { skip: !existsSync(file) }, () => {
    const tree = parseNewick(readFileSync(join(data, `ref-${name}.nwk`), "utf8"));
    const lay = layoutY(tree, new Uint8Array(tree.N));
    const rmax = tree.maxX[tree.root];
    const scenes = {};
    for (const rec of JSON.parse(readFileSync(file, "utf8"))) {
      const { layout } = rec;
      const scene = (scenes[layout] ??= createScene(layout, tree, lay, undefined, 15));
      const world = toWorld(layout, rmax);
      const v = rec.node - 1;
      const what = `${layout} node ${rec.node}`;
      const ape = layout === "ape";
      const poly = highlightPolygon(scene, tree, lay, { ...HIGHLIGHT_DEFAULTS, node: v, extend: 0.2, expand: ape ? 0.1 : 0 }, "max");
      const hl = rec.highlight;
      if (hl.xmin) {
        const [x0, y0] = world(hl.xmin[0], hl.ymin[0]);
        const [x1, y1] = world(hl.xmax[0], hl.ymax[0]);
        const [lx, hx, ly, hy] = [Math.min(x0, x1), Math.max(x0, x1), Math.min(y0, y1), Math.max(y0, y1)];
        close(poly.outline, [lx, ly, hx, ly, hx, hy, lx, hy], `${what} rect`);
      } else {
        const expected = ape ? ring(hl, world) : points(hl.x, hl.y, world, hl.x.length - 1);
        if (!ape && expected.length !== poly.outline.length) {
          assert.equal(Math.abs(expected.length - poly.outline.length), 4, `${what} arc count`);
          close(corners(poly.outline), corners(expected), `${what} corners`);
        } else close(ape ? canon(poly.outline) : poly.outline, expected, `${what} polygon`);
      }
      const enc = highlightPolygon(scene, tree, lay, { ...HIGHLIGHT_DEFAULTS, node: v, shape: "encircle" }, "max");
      close(canon(enc.outline), ring(rec.encircle, world), `${what} encircle`);

      if (rec.balance?.clade_root_node) {
        const polys = balancePolygons(scene, tree, lay, { ...BALANCE_DEFAULTS, node: v, extend: 0.2, expand: ape ? 0.1 : 0 }, "max");
        assert.equal(polys.length, 2, `${what} balance polygons`);
        const b = rec.balance;
        const kids = Array.isArray(b.clade_root_node) ? b.clade_root_node : [b.clade_root_node];
        polys.forEach((poly, i) => {
          const tag = `${what} balance child ${i}`;
          if (b.xmin) {
            const [x0, y0] = world(b.xmin[i], b.ymin[i]);
            const [x1, y1] = world(b.xmax[i], b.ymax[i]);
            const [lx, hx, ly, hy] = [Math.min(x0, x1), Math.max(x0, x1), Math.min(y0, y1), Math.max(y0, y1)];
            close(poly.outline, [lx, ly, hx, ly, hx, hy, lx, hy], `${tag} rect`);
            return;
          }
          const idx = b.group.map((g, k) => (g === b.group[0] ? k : -1)).filter((k) => k >= 0);
          const groups = [...new Set(b.group)];
          const sel = b.group.map((g, k) => (g === groups[i] ? k : -1)).filter((k) => k >= 0);
          void idx;
          const rs = { x: sel.map((k) => b.x[k]), y: sel.map((k) => b.y[k]) };
          const expected = ape ? ring(rs, world) : points(rs.x, rs.y, world, rs.x.length - 1);
          if (!ape && expected.length !== poly.outline.length) {
            assert.equal(Math.abs(expected.length - poly.outline.length), 4, `${tag} arc count`);
            close(corners(poly.outline), corners(expected), `${tag} corners`);
          } else close(ape ? canon(poly.outline) : poly.outline, expected, `${tag} polygon`);
        });
        void kids;
      }

      if (!rec.label?.bar) {
        assert.equal(cladeLabelGeometry(scene, tree, lay, { ...LABEL_DEFAULTS, nodes: [v], label: "x" }), null);
        continue;
      }
      const align = layout === "rectangular" || layout === "slanted";
      const g = cladeLabelGeometry(scene, tree, lay, { ...LABEL_DEFAULTS, nodes: [v], label: "x", barOffset: 0.3, labelOffset: 0.1, extend: 1, align, angle: "auto" });
      const { bar, text } = rec.label;
      if (POLAR.includes(layout)) {
        const pts = points(bar.x, bar.y, world);
        const seg = [];
        for (let i = 0; i + 3 < pts.length; i += 2) seg.push(pts[i], pts[i + 1], pts[i + 2], pts[i + 3]);
        close(g.seg, seg, `${what} bar`);
        assert.ok(Math.abs(g.text.angle - rec.label.angle) < 1e-3, `${what} angle`);
      } else {
        close(g.seg, [...world(bar.x[0], bar.y[0]), ...world(bar.xend[0], bar.yend[0])], `${what} bar`);
      }
      close([g.text.x, g.text.y], world(text.x[0], text.y[0]), `${what} text`);
    }
  });
}

const NEWICK = "(((a:1,b:1)x:1,(c:1,d:1)y:1)z:1,(e:1,f:1)w:1,g:2);";

function setup(layout = "rectangular") {
  const tree = parseNewick(NEWICK);
  const collapsed = new Uint8Array(tree.N);
  const lay = layoutY(tree, collapsed);
  return { tree, collapsed, lay, scene: createScene(layout, tree, lay) };
}

const byLabel = (tree, label) => {
  for (let v = 0; v < tree.N; v++) if (tree.labelText.slice(tree.labelOff[v], tree.labelOff[v + 1]) === label) return v;
  return -1;
};

for (const layout of ["rectangular", "dendrogram", "circular", "ape"]) {
  test(`折叠簇的高亮覆盖其楔形：${layout}`, () => {
    const { tree, collapsed } = setup();
    const z = byLabel(tree, "z");
    collapsed[z] = 1;
    const lay = layoutY(tree, collapsed);
    const scene = createScene(layout, tree, lay);
    const wedge = Array.from(scene.wedgePolygon(z, "max"));
    for (const node of [z, byLabel(tree, "x"), byLabel(tree, "a")]) {
      assert.deepEqual(resolveVisible(tree, lay, node), { v: z, collapsed: true });
      const poly = highlightPolygon(scene, tree, lay, { ...HIGHLIGHT_DEFAULTS, node }, "max");
      assert.deepEqual(Array.from(poly.fill), wedge);
    }
    assert.equal(cladeLabelGeometry(scene, tree, lay, { ...LABEL_DEFAULTS, nodes: [z], label: "z" }), null);
    assert.equal(cladeLabelGeometry(scene, tree, lay, { ...LABEL_DEFAULTS, nodes: [byLabel(tree, "x")], label: "x" }), null);
  });
}

test("高亮图层顺序、边框与颜色", () => {
  const { tree, lay, scene } = setup();
  const x = byLabel(tree, "x");
  const list = [
    hl(x, { alpha: 0.25 }),
    hl(byLabel(tree, "w"), { border: "black", borderRgba: [0, 0, 0, 255] }),
    lb([x], "X"),
  ];
  const { draws, texts } = geometryOf(scene, tree, lay, list);
  assert.deepEqual(draws.map((d) => [d.owner, d.lines]), [[list[0].id, false], [list[1].id, false], [list[1].id, true], [list[2].id, true]]);
  assert.ok(Math.abs(draws[0].color[3] - 0.25) < 1e-9);
  assert.deepEqual(draws[0].color.slice(0, 3), [70 / 255, 130 / 255, 180 / 255]);
  assert.equal(texts.length, 1);
  assert.equal(texts[0].label, "X");
});

function fakeApp(source, layout = "rectangular") {
  const tree = parseNewick(NEWICK);
  const app = {
    tree,
    source,
    layout,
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

test("注释配置往返稳定，节点按 tip 标签定位", () => {
  const app = fakeApp({ kind: "newick", name: "t.nwk", newick: NEWICK });
  const { tree } = app;
  app.layers = stack([
    hl(byLabel(tree, "y"), { fill: "#FF0000", fillRgba: [255, 0, 0, 255] }),
    hl(byLabel(tree, "g")),
    lb([byLabel(tree, "w")], "W", { barOffset: 0.1, hjust: 0 }),
  ]);
  const refs = (layers) => layers.filter((l) => l.params?.node !== undefined || l.params?.nodes).map((l) => l.params.node ?? l.params.nodes);
  const cfg = getConfig(app);
  assert.deepEqual(refs(cfg.layers), [["c", "d"], ["g", "g"], [["e", "f"]]]);
  const copy = fakeApp({ ...app.source });
  applyConfig(copy, JSON.parse(JSON.stringify(cfg)));
  assert.deepEqual(refs(getConfig(copy).layers), refs(cfg.layers));
  assert.deepEqual(getConfig(copy), cfg);

  const { code, notes } = generateR(cfg);
  assert.match(code, /add_highlight\(node = ape::getMRCA\(tree, c\("c", "d"\)\), fill_color = "#FF0000"\)/);
  assert.match(code, /add_highlight\(node = which\(tree\$tip.label == "g"\)\)/);
  assert.match(code, /add_clade_label\(node = ape::getMRCA\(tree, c\("e", "f"\)\), label = "W", bar_offset = 0.1, hjust = 0\)/);
  assert.match(code, /show_all_tip = TRUE\) \|>\n  add_highlight/);
  assert.deepEqual(notes, []);
});

test("R 部件来源以节点号输出，无根布局与折叠簇的标签只提示不输出", () => {
  const app = fakeApp({ kind: "widget", expr: "x$tree" });
  const { tree } = app;
  const z = byLabel(tree, "z");
  app.layers = stack([
    hl(z, { shape: "encircle", border: "grey20", borderRgba: [51, 51, 51, 255], alpha: 0.3 }),
    lb([byLabel(tree, "a"), byLabel(tree, "d")], "A-D", { angle: "auto", color: "red", colorRgba: [255, 0, 0, 255] }),
  ], 1);
  let { code, notes } = generateR(getConfig(app));
  assert.match(code, new RegExp(`add_highlight\\(node = ${tree.nodeId ? tree.nodeId[z] : z + 1}, shape = "encircle", border_color = "grey20", alpha = 0.3, to_bottom = TRUE\\)`));
  assert.match(code, /add_clade_label\(begin = 1, end = 4, label = "A-D", color = "red", angle = "auto"\)/);
  assert.deepEqual(notes, []);

  app.collapsed[z] = 1;
  app.lay = layoutY(tree, app.collapsed);
  ({ code, notes } = generateR(getConfig(app)));
  assert.doesNotMatch(code, /add_clade_label/);
  assert.deepEqual(notes, ["label"]);

  app.collapsed[z] = 0;
  app.lay = layoutY(tree, app.collapsed);
  app.layout = "ape";
  ({ code, notes } = generateR(getConfig(app)));
  assert.match(code, /add_highlight/);
  assert.doesNotMatch(code, /add_clade_label/);
  assert.deepEqual(notes, ["label"]);
});

test("高亮覆盖折叠 Clade 时记录被覆盖的楔形；边框线宽默认 0.5 mm 并以 px 传给渲染器", () => {
  const tree = parseNewick("(((a:1,b:1)x:1,(c:1,d:1)y:1)z:1,(e:1,f:1)w:1,g:2);");
  const find = (label) => {
    for (let v = 0; v < tree.N; v++) if (tree.labelText.slice(tree.labelOff[v], tree.labelOff[v + 1]) === label) return v;
    return -1;
  };
  const x = find("x");
  const w = find("w");
  const collapsed = new Uint8Array(tree.N);
  collapsed[x] = 1;
  const lay = layoutY(tree, collapsed);
  const scene = createScene("rectangular", tree, lay);
  const list = [
    hl(x, { border: "black", borderRgba: [0, 0, 0, 255] }),
    hl(w, { alpha: 0, border: "black", borderRgba: [0, 0, 0, 255], linewidth: 1 }),
  ];
  const a = geometryOf(scene, tree, lay, list);
  assert.deepEqual([...a.covered], [x]);
  const lines = a.draws.filter((d) => d.lines);
  assert.ok(Math.abs(lines[0].width - 0.5 * (72.27 / 25.4) * (96 / 72)) < 1e-9);
  assert.ok(Math.abs(lines[1].width - 2 * lines[0].width) < 1e-9);
  const fills = a.draws.filter((d) => !d.lines);
  assert.equal(fills[1].color[3], 0, "不透明度 0 对应填充 alpha 0，边框 alpha 不受影响");
  assert.equal(lines[1].color[3], 1);
});

const inTriangle = (p, a, b, c) => {
  const side = (q, r, s) => (q[0] - s[0]) * (r[1] - s[1]) - (r[0] - s[0]) * (q[1] - s[1]);
  const d1 = side(p, a, b);
  const d2 = side(p, b, c);
  const d3 = side(p, c, a);
  return !((d1 < -1e-9 || d2 < -1e-9 || d3 < -1e-9) && (d1 > 1e-9 || d2 > 1e-9 || d3 > 1e-9));
};

function outsiders(scene, tree, lay, v, poly) {
  const hits = [];
  const c = scene.coords;
  const f = poly.fill;
  for (let t = 0; t < tree.N; t++) {
    if (lay.hidden[t]) continue;
    const member = t < tree.n ? t >= tree.tipLo[v] && t < tree.tipLo[v] + tree.tipCount[v] : t >= v && t < tree.intEnd[v];
    if (member) continue;
    const p = [c.x[t], c.y[t]];
    for (let i = 0; i < f.length; i += 6) {
      if (inTriangle(p, [f[i], f[i + 1]], [f[i + 2], f[i + 3]], [f[i + 4], f[i + 5]])) {
        hits.push(t);
        break;
      }
    }
  }
  return hits;
}

for (const [shape, n, folded] of [["random", 200, false], ["random", 200, true], ["balanced", 256, true], ["caterpillar", 120, false], ["random", 3000, false]]) {
  test(`高亮只覆盖目标 Clade 的节点：${shape} ${n} tips${folded ? "，含折叠" : ""}，全部布局`, async () => {
    const { generate } = await import("../tools/trees.mjs");
    const tree = parseNewick(generate(shape, n, 3));
    const collapsed = new Uint8Array(tree.N);
    if (folded) for (let v = tree.n + 1, k = 0; v < tree.N && k < 6; v += 7) if (tree.tipCount[v] >= 3 && tree.tipCount[v] < 30) (collapsed[v] = 1), k++;
    const lay = layoutY(tree, collapsed);
    const stride = Math.max(1, Math.floor((tree.N - tree.n) / 150));
    for (const layout of ["rectangular", "slanted", "dendrogram", "fan", "circular", "inward_circular", "radial", "ape"]) {
      const scene = createScene(layout, tree, lay);
      for (let v = tree.n; v < tree.N; v += stride) {
        if (v === tree.root || lay.hidden[v]) continue;
        const poly = highlightPolygon(scene, tree, lay, { ...HIGHLIGHT_DEFAULTS, node: v }, "max");
        if (!poly || lay.collapsed[v]) continue;
        if (layout === "ape" && tree.tipCount[v] > tree.n / 4) continue;
        const hits = outsiders(scene, tree, lay, v, poly);
        let ancestors = 0;
        for (let u = tree.parent[v]; u >= 0; u = tree.parent[u]) if (hits.includes(u)) ancestors++;
        const bad = layout === "ape" ? hits.filter((u) => { for (let a = v; a >= 0; a = tree.parent[a]) if (a === u) return false; return true; }) : hits;
        assert.deepEqual(bad, [], `${layout} 节点 ${v}（${tree.tipCount[v]} tips）高亮包含非后代节点`);
        assert.equal(layout === "ape" ? 0 : ancestors, 0);
      }
    }
  });
}

test("highlight absolute endpoints cannot reverse; expansion affects linear and polar bounds", () => {
  const tree = parseNewick("((A:1,B:2):3,(C:2,D:1):2);");
  const lay = layoutY(tree, new Uint8Array(tree.N));
  for (const name of ["rectangular", "slanted", "dendrogram", ...POLAR]) {
    const scene = createScene(name, tree, lay, undefined, 15);
    const spec = { ...HIGHLIGHT_DEFAULTS, node: 5 };
    const base = highlightPolygon(scene, tree, lay, spec, "max");
    const grown = highlightPolygon(scene, tree, lay, { ...spec, expand: 0.4 }, "max");
    const clipped = highlightPolygon(scene, tree, lay, { ...spec, extendto: -10 }, "max");
    if (base.rect) {
      close(grown.rect, base.rect.map((x, i) => x + (i % 2 ? 0.4 : -0.4)), name);
      assert.equal(clipped.rect[0], clipped.rect[1]);
    } else {
      const radii = (p) => Array.from({ length: p.outline.length / 2 }, (_, i) => Math.hypot(p.outline[2 * i], p.outline[2 * i + 1]));
      const r = radii(base), g = radii(grown), c = radii(clipped);
      assert.ok(Math.abs(Math.max(...g) - Math.max(...r) - 0.4) < 1e-6, name);
      assert.ok(Math.max(...c) - Math.min(...c) < 1e-6, name);
    }
  }
});

test("只画部分节点的点与标签图层：配置往返保持节点，R 代码优先用原 data 代码，否则按节点筛选", async () => {
  const { makeLayer } = await import("../src/layers.js");
  const app = fakeApp({ kind: "newick", name: "t.nwk", newick: NEWICK });
  const { tree } = app;
  const tips = [byLabel(tree, "a"), byLabel(tree, "c")];
  const inner = [byLabel(tree, "y")];
  app.layers = stack([
    makeLayer("tip_points", { size: "auto", shape: 16, nodes: tips }),
    makeLayer("node_labels", { fontsize: "auto", hjust: 1, nodes: inner, codeData: "filter_rows(dN > 0.001)" }),
  ]);
  const cfg = getConfig(app);
  const copy = fakeApp({ ...app.source });
  applyConfig(copy, JSON.parse(JSON.stringify(cfg)));
  assert.deepEqual(copy.layers.find((l) => l.type === "tip_points").params.nodes, tips);
  assert.deepEqual(copy.layers.find((l) => l.type === "node_labels").params.nodes, inner);
  assert.deepEqual(getConfig(copy), cfg);
  const { code } = generateR(cfg);
  assert.match(code, /add_tip_points\(data = filter_rows\(node %in% c\(which\(tree\$tip.label == "a"\), which\(tree\$tip.label == "c"\)\)\)\)/);
  assert.match(code, /add_node_labels\(data = filter_rows\(dN > 0.001\)\)/);
  app.layers = stack([makeLayer("tip_points", { size: "auto", shape: 16 })]);
  assert.doesNotMatch(generateR(getConfig(app)).code, /data =/);
});
