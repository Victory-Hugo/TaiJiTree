import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { parseNewick, refreshDepths, branchLengthsFor } from "../src/model.js";
import { layoutY } from "../src/layout.js";
import { createScene } from "../src/scene.js";
import { intervalTicks, scaleGridGeometry, scaleGridPositions, scaleGridSides, scaleGridDefaultSide, SCALE_GRID_LAYOUTS, drawScaleGrid } from "../src/scalegrid.js";
import { makeLayer, defaultParams } from "../src/layers.js";
import { generateR } from "../src/rcode.js";
import { makeView } from "./helpers.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const data = join(here, "..", "data");
const cases = JSON.parse(readFileSync(join(here, "fixtures", "scalegrid.json"), "utf8"));
const near = (a, b, msg, tol = 1e-6) => assert.ok(Math.abs(a - b) <= tol * Math.max(1, Math.abs(b)), `${msg}: ${a} 对 ${b}`);

function setup(c) {
  const tree = parseNewick(readFileSync(join(data, `ref-${c.tree}.nwk`), "utf8"));
  const loaded = Float32Array.from(tree.branch);
  if (c.branch.mode !== "tree") refreshDepths(tree, branchLengthsFor(tree, loaded, c.branch.mode, c.branch.value ?? null, null));
  const lay = layoutY(tree, new Uint8Array(tree.N));
  const scene = createScene(c.layout, tree, lay, undefined, c.openAngle);
  return { tree, lay, scene };
}

const label = (c) => `${c.tree} ${c.layout}${c.openAngle !== 15 ? ` open=${c.openAngle}` : ""} ${c.extent}${c.position ? " 手动刻度" : ""}${c.branch.mode !== "tree" ? ` ${c.branch.mode}` : ""}${c.labelPosition ? ` ${c.labelPosition}` : ""}`;

for (const c of cases) {
  test(`参考网格几何与 R 的 scale_grid_geometry() 一致：${label(c)}`, () => {
    const app = setup(c);
    const st = { ...defaultParams("scale_grid"), extent: c.extent, position: c.position, labelPosition: c.labelPosition };
    const g = scaleGridGeometry(app, st);
    assert.equal(g.side, c.side);
    const polar = !["rectangular", "slanted", "dendrogram"].includes(c.layout);
    if (polar) {
      assert.equal(g.lines.length, 0);
      assert.equal(g.paths.length, c.paths.length);
      g.paths.forEach((p, i) => {
        const r = c.paths[i];
        assert.equal(p.length / 2, r.n, "折线点数");
        // Studio's y points down, R's y points up.
        near(p[0], r.first[0], "首点 x");
        near(p[1], -r.first[1], "首点 y");
        const m = ((r.n + 1) >> 1) - 1;
        near(p[2 * m], r.mid[0], "中点 x");
        near(p[2 * m + 1], -r.mid[1], "中点 y");
        near(p[p.length - 2], r.last[0], "末点 x");
        near(p[p.length - 1], -r.last[1], "末点 y");
        for (let k = 0; k < p.length; k += 2) near(Math.hypot(p[k], p[k + 1]), r.radius, "半径");
      });
      g.labels.forEach((l, i) => {
        near(l.x, c.labels[i].x, "标签 x");
        near(l.y, -c.labels[i].y, "标签 y");
        assert.equal(l.text, c.labels[i].text);
      });
    } else {
      assert.equal(g.paths.length, 0);
      assert.equal(g.lines.length, c.lines.length);
      const depth = c.depth;
      near(app.tree.maxX[app.tree.root], depth, "树深度");
      // R's tip rows start at 1, Studio's at 0; the R distance axis of dendrogram is depth - distance.
      const row = (v) => v - 1;
      g.lines.forEach((l, i) => {
        const r = c.lines[i];
        if (c.layout === "dendrogram") {
          near(l[0], row(r[0]), "线起点（沿 tip 轴）");
          near(l[2], row(r[2]), "线终点（沿 tip 轴）");
          near(l[1], depth - r[1], "距离");
          near(l[3], depth - r[3], "距离");
        } else {
          near(l[0], r[0], "距离");
          near(l[2], r[2], "距离");
          near(l[1], row(r[1]), "线起点（沿 tip 轴）");
          near(l[3], row(r[3]), "线终点（沿 tip 轴）");
        }
      });
      g.labels.forEach((l, i) => {
        const r = c.labels[i];
        if (c.layout === "dendrogram") {
          near(l.x, row(r.x), "标签（沿 tip 轴）");
          near(l.y, depth - r.y, "标签距离");
        } else {
          near(l.x, r.x, "标签距离");
          near(l.y, row(r.y), "标签（沿 tip 轴）");
        }
        assert.equal(l.text, r.text);
      });
    }
    assert.equal(g.labels.length, c.labels.length);
  });
}

test("参考网格读取当前活动分支长度：切换分支长度后刻度随之重新生成", () => {
  const tree = parseNewick("((a:1,b:2):3,(c:4,d:5):6);");
  const loaded = Float32Array.from(tree.branch);
  const lay = layoutY(tree, new Uint8Array(tree.N));
  const scene = createScene("rectangular", tree, lay);
  const st = defaultParams("scale_grid");
  const depth0 = tree.maxX[tree.root];
  const tree0 = scaleGridGeometry({ scene, tree, lay }, st).lines.map((l) => l[0]);
  assert.ok(Math.max(...tree0) <= depth0 && Math.max(...tree0) > depth0 / 2);
  refreshDepths(tree, branchLengthsFor(tree, loaded, "none", null, null));
  const none = scaleGridGeometry({ scene, tree, lay }, st).lines.map((l) => l[0]);
  assert.deepEqual(none, [0, 0.5, 1, 1.5, 2].slice(0, none.length));
  assert.ok(Math.max(...none) <= 2);
  refreshDepths(tree, Float32Array.from(loaded, (b) => b * 100));
  const scaled = scaleGridGeometry({ scene, tree, lay }, st).lines.map((l) => l[0]);
  assert.ok(Math.max(...scaled) > depth0 * 50 && Math.max(...scaled) <= depth0 * 100);
});

test("自动刻度位于 [0, 树深度]，手动刻度去重排序并原样保留", () => {
  for (const depth of [0.37, 1, 7.2, 1234]) {
    const at = scaleGridPositions(depth, null);
    assert.ok(at.length >= 2 && at.every((b) => b >= 0 && b <= depth));
  }
  assert.deepEqual(scaleGridPositions(10, [3, 1, 3, 12, NaN]), [1, 3, 12]);
});

test("自动分段刻度：间隔整数倍、与手动刻度合并去重排序、边界输入", () => {
  assert.deepEqual(intervalTicks(0, 3500, 1000), [0, 1000, 2000, 3000]);
  assert.deepEqual(intervalTicks(-2500, 1500, 1000), [-2000, -1000, 0, 1000]);
  assert.deepEqual(intervalTicks(0, 0.35, 0.1), [0, 0.1, 0.2, 0.3]);
  assert.deepEqual(intervalTicks(10, 12, 100), []);
  assert.equal(Object.is(intervalTicks(-1, 1, 1)[1], -0), false);
  for (const bad of [0, -5, NaN, Infinity, null, undefined]) assert.deepEqual(intervalTicks(0, 10, bad), [], String(bad));
  assert.equal(intervalTicks(0, 1000, 1), null);
  assert.deepEqual(scaleGridPositions(35000, [20000, 10000, 5000.5, NaN], null, 10000), [0, 5000.5, 10000, 20000, 30000]);
  assert.deepEqual(scaleGridPositions(35000, null, null, 100000), [0]);
  assert.deepEqual(scaleGridPositions(35000, null, null, 1e-9), []);
  const reversed = { toValue: (d) => 35000 - d, toDepth: (v) => 35000 - v };
  assert.deepEqual(scaleGridPositions(35000, null, reversed, 10000), [0, 10000, 20000, 30000]);
  assert.deepEqual(scaleGridPositions(10, null, null, null).length > 1, true);
});

test("自动分段刻度：几何与手动刻度同一路径，R 代码写出 interval", () => {
  const tree = parseNewick("((a:1,b:2):3,(c:4,d:5):6);");
  const lay = layoutY(tree, new Uint8Array(tree.N));
  const scene = createScene("rectangular", tree, lay);
  const app = { scene, tree, lay, textStyle: (p) => ({ ...p, family: "sans", bold: false, italic: false }) };
  const xs = (extra) => scaleGridGeometry(app, { ...defaultParams("scale_grid"), ...extra }).lines.map((l) => l[0]);
  assert.deepEqual(xs({ interval: 2 }), [0, 2, 4, 6, 8, 10]);
  assert.deepEqual(xs({ interval: 4, position: [1, 4] }), [0, 1, 4, 8]);
  assert.deepEqual(xs({ interval: 2, position: [-3, 99] }), [-3, 0, 2, 4, 6, 8, 10, 99]);
  const custom = makeLayer("scale_grid", { interval: 1000, position: [10000, 20000] });
  const cfg = { source: { kind: "newick", newick: "(a:1,b:1);", ladderize: true, right: false }, layout: "rectangular", openAngle: 15, lineWidth: "auto", branchLine: {}, collapse: { nodes: [], shape: "max", height: { rel: 1 } }, theme: {}, layers: [custom, { id: "tree", type: "tree", visible: true, params: {} }] };
  assert.match(generateR(cfg).code, /add_scale_grid\(position = c\(10000, 20000\), interval = 1000\)/);
});

test("不支持的布局（ape）不绘制参考网格", () => {
  const tree = parseNewick("((a:1,b:2):3,(c:4,d:5):6);");
  const lay = layoutY(tree, new Uint8Array(tree.N));
  const scene = createScene("ape", tree, lay);
  assert.equal(SCALE_GRID_LAYOUTS.includes("ape"), false);
  assert.equal(scaleGridGeometry({ scene, tree, lay }, defaultParams("scale_grid")), null);
});

test("标签位置只接受当前布局支持的方向，其余回到默认方向", () => {
  assert.deepEqual(scaleGridSides("rectangular"), ["bottom", "top"]);
  assert.deepEqual(scaleGridSides("dendrogram"), ["left", "right"]);
  assert.equal(scaleGridSides("fan").length, 4);
  const tree = parseNewick("((a:1,b:2):3,(c:4,d:5):6);");
  const lay = layoutY(tree, new Uint8Array(tree.N));
  for (const layout of SCALE_GRID_LAYOUTS) {
    const scene = createScene(layout, tree, lay);
    const g = scaleGridGeometry({ scene, tree, lay }, { ...defaultParams("scale_grid"), labelPosition: layout === "rectangular" ? "left" : "diagonal" });
    assert.equal(g.side, scaleGridDefaultSide(layout));
  }
});

function recorder() {
  const calls = [];
  const ctx = new Proxy({}, {
    get: (t, k) => (k in t ? t[k] : (...a) => (calls.push([k, ...a]), k === "measureText" ? { width: 10 } : undefined)),
    set: (t, k, v) => ((t[k] = v), true),
  });
  return { ctx, calls };
}

test("绘制：线型、线宽、透明度与标签", () => {
  const tree = parseNewick("((a:1,b:2):3,(c:4,d:5):6);");
  const lay = layoutY(tree, new Uint8Array(tree.N));
  const scene = createScene("rectangular", tree, lay);
  const app = { scene, tree, lay, textStyle: (p) => ({ ...p, family: "sans", bold: false, italic: false }) };
  const v = makeView(400, 300, 30, 30, 4, 1.5);
  const layer = makeLayer("scale_grid", { position: [2, 4], linewidth: 1, alpha: 0.5 });
  const { ctx, calls } = recorder();
  drawScaleGrid(app, ctx, v, layer);
  assert.equal(calls.filter((c) => c[0] === "stroke").length, 2);
  assert.equal(calls.filter((c) => c[0] === "fillText").length, 2);
  assert.equal(ctx.strokeStyle, "rgba(204,204,204,0.5)");
  const off = recorder();
  drawScaleGrid(app, off.ctx, v, makeLayer("scale_grid", { position: [2], labels: false, linetype: "blank" }));
  assert.equal(off.calls.filter((c) => c[0] === "stroke" || c[0] === "fillText").length, 0);
});

test("R 代码：默认设置写出 add_scale_grid()，非默认设置全部写出，网格在树上方时加 to_bottom = FALSE", () => {
  const layersOf = (grid, above = false) => {
    const tree = { id: "tree", type: "tree", visible: true, params: {} };
    return above ? [tree, grid] : [grid, tree];
  };
  const cfg = (layers, layout = "rectangular") => ({
    source: { kind: "newick", newick: "(a:1,b:1);", ladderize: true, right: false },
    layout, openAngle: 15, lineWidth: "auto", branchLine: {}, collapse: { nodes: [], shape: "max", height: { rel: 1 } }, theme: {}, layers,
  });
  const plain = makeLayer("scale_grid");
  assert.match(generateR(cfg(layersOf(plain))).code, /\|>\n  add_scale_grid\(\)/);
  assert.match(generateR(cfg(layersOf(plain, true))).code, /add_scale_grid\(to_bottom = FALSE\)/);
  const custom = makeLayer("scale_grid", { position: [0.5, 1], labels: false, extent: "panel", color: "#FF0000", linewidth: 1, linetype: "dotted", alpha: 0.3, labelPosition: "top", fontsize: 8, labelColor: "#000000" });
  const code = generateR(cfg(layersOf(custom))).code;
  assert.match(code, /add_scale_grid\(position = c\(0\.5, 1\), labels = FALSE, extent = "panel", color = "#FF0000", linewidth = 1, linetype = "dotted", alpha = 0\.3, label_position = "top", fontsize = 8, label_color = "#000000"\)/);
  const circ = generateR(cfg(layersOf(makeLayer("scale_grid", { labelPosition: "top" })), "circular")).code;
  assert.doesNotMatch(circ, /label_position/);
  const apeOut = generateR(cfg(layersOf(plain), "ape"));
  assert.doesNotMatch(apeOut.code, /add_scale_grid/);
  assert.ok(apeOut.notes.includes("scaleGrid"));
});

function offsetSetup(collapseIds = [], layout = "rectangular") {
  const tree = parseNewick("(((a:1,b:1):1,(c:1,d:1):1):1,((e:1,f:1):1,(g:1,h:1):1):1);");
  const collapsed = new Uint8Array(tree.N);
  for (const id of collapseIds) collapsed[id] = 1;
  const lay = layoutY(tree, collapsed);
  const scene = createScene(layout, tree, lay);
  return { scene, tree, lay, textStyle: (p) => ({ ...p, family: "sans", bold: false, italic: false }) };
}

const textCalls = (app, params) => {
  const { ctx, calls } = recorder();
  drawScaleGrid(app, ctx, makeView(400, 300, 30, 30, 1.5, 3.5), makeLayer("scale_grid", { position: [1, 2], ...params }));
  return calls.filter((c) => c[0] === "fillText");
};

test("标签偏移：默认 0，水平向右、垂直向上为正，单位 pt，只移动文字", () => {
  assert.equal(defaultParams("scale_grid").labelOffsetX, 0);
  assert.equal(defaultParams("scale_grid").labelOffsetY, 0);
  const cases = [{}, { labelOffsetX: 6 }, { labelOffsetX: -6 }, { labelOffsetY: 6 }, { labelOffsetY: -6 }, { labelOffsetX: 3, labelOffsetY: -9 }];
  for (const collapsed of [[], [9]]) {
    const app = offsetSetup(collapsed);
    const base = textCalls(app, {});
    for (const p of cases) {
      const moved = textCalls(app, p);
      const [dx, dy] = [(p.labelOffsetX ?? 0) * 96 / 72, (p.labelOffsetY ?? 0) * 96 / 72];
      moved.forEach((c, i) => {
        assert.equal(c[1], base[i][1]);
        near(c[2], base[i][2] + dx, "x");
        near(c[3], base[i][3] - dy, "y");
      });
    }
  }
});

test("标签偏移：线条与标签锚点几何不变，非法值按 0 处理，极端值有限", () => {
  const app = offsetSetup([9]);
  const st = { ...defaultParams("scale_grid"), position: [1, 2] };
  const before = JSON.stringify(scaleGridGeometry(app, st));
  const shifted = JSON.stringify(scaleGridGeometry(app, { ...st, labelOffsetX: 40, labelOffsetY: -40 }));
  assert.equal(before, shifted);
  const base = textCalls(app, {});
  for (const bad of [NaN, null, undefined, "x", Infinity]) {
    const calls = textCalls(app, { labelOffsetX: bad, labelOffsetY: bad });
    calls.forEach((c, i) => assert.deepEqual(c, base[i]));
  }
  for (const c of textCalls(app, { labelOffsetX: 1e6, labelOffsetY: -1e6 })) assert.ok(Number.isFinite(c[2]) && Number.isFinite(c[3]));
});

test("标签偏移：极坐标布局同样平移文字", () => {
  const app = offsetSetup([], "circular");
  const base = textCalls(app, {});
  textCalls(app, { labelOffsetX: 8, labelOffsetY: 4 }).forEach((c, i) => {
    near(c[2], base[i][2] + 8 * 96 / 72, "x");
    near(c[3], base[i][3] - 4 * 96 / 72, "y");
  });
});

test("折叠簇占用的行区间纳入网格范围，标签落在三角形之外", () => {
  const tree = parseNewick("(((a:1,b:1):1,(c:1,d:1):1):1,((e:1,f:1):1,(g:1,h:1):1):1);");
  const node = tree.N - 3;
  const collapsed = new Uint8Array(tree.N);
  collapsed[node] = 1;
  const lay = layoutY(tree, collapsed, { rel: 1 }, false);
  const scene = createScene("rectangular", tree, lay);
  const top = lay.start[node];
  const bottom = top + lay.alloc[node] - 1;
  assert.ok(bottom > lay.y[node], "折叠区间超出节点自身所在行");
  for (const side of ["bottom", "top"]) {
    const g = scaleGridGeometry({ scene, tree, lay }, { ...defaultParams("scale_grid"), position: [1], labelPosition: side });
    const [, y0, , y1] = g.lines[0];
    assert.ok(y1 >= bottom && y0 <= top, "网格覆盖折叠区间");
    assert.ok(g.labels[0].y < y0 || g.labels[0].y > y1, "标签在网格范围之外");
  }
});

test("R 代码：标签偏移仅在非 0 时写出 label_offset_x / label_offset_y", () => {
  const cfg = (st) => ({
    source: { kind: "newick", newick: "(a:1,b:1);", ladderize: true, right: false },
    layout: "rectangular", openAngle: 15, lineWidth: "auto", branchLine: {}, collapse: { nodes: [], shape: "max", height: { rel: 1 } }, theme: {},
    layers: [makeLayer("scale_grid", st), { id: "tree", type: "tree", visible: true, params: {} }],
  });
  assert.doesNotMatch(generateR(cfg({})).code, /label_offset/);
  assert.match(generateR(cfg({ labelOffsetX: -4, labelOffsetY: 2.5 })).code, /add_scale_grid\(label_offset_x = -4, label_offset_y = 2\.5\)/);
});
