import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { refreshDepths } from "../src/model.js";
import { parseTree, importedMeta } from "../src/treeimport.js";
import { layoutY } from "../src/layout.js";
import { createScene } from "../src/scene.js";
import { nodeRangeDraws, RANGE_LAYOUTS, rangeUnavailable } from "../src/ranges.js";
import { labelOf } from "../src/model.js";

const here = dirname(fileURLToPath(import.meta.url));
const nex = readFileSync(join(here, "..", "data", "ref-timetree.nex"), "utf8");
const cases = JSON.parse(readFileSync(join(here, "fixtures", "range.json"), "utf8"));
const near = (a, b, msg, tol = 1e-4) => assert.ok(Math.abs(a - b) <= tol * Math.max(1, Math.abs(b)), `${msg}: ${a} 对 ${b}`);

function setup(layout) {
  const { tree } = parseTree(nex);
  const meta = importedMeta(tree);
  const lay = layoutY(tree, new Uint8Array(tree.N));
  const scene = createScene(layout, tree, lay);
  return { tree, meta, lay, scene };
}

const tipKey = (tree, v) => {
  const labels = [];
  const lo = v < tree.n ? v : tree.tipLo[v];
  const hi = v < tree.n ? v + 1 : lo + tree.tipCount[v];
  for (let t = lo; t < hi; t++) labels.push(labelOf(tree, t));
  return labels.sort().join("|");
};

const layer = (extra = {}) => ({ params: { range: "height_0.95_HPD", center: "auto", mapped: false, colorRgba: [0, 114, 178, 255], alpha: 0.5, ...extra } });

for (const c of cases) {
  test(`节点区间端点与 R 的 add_node_range() 一致：${c.layout}`, () => {
    const { tree, meta, lay, scene } = setup(c.layout);
    const draws = nodeRangeDraws(scene, tree, lay, meta, layer(), 1, { mode: "tree", value: null });
    assert.equal(draws.length, 1);
    const verts = draws[0].verts;
    const targets = [];
    for (let v = 0; v < tree.N; v++) if (Number.isFinite(meta.columns.get("height_0.95_HPD").lo[v])) targets.push(v);
    assert.equal(verts.length / 4, targets.length);
    assert.equal(c.segments.length, targets.length);
    const byKey = new Map(c.segments.map((s) => [s.key, s]));
    targets.forEach((v, i) => {
      const r = byKey.get(tipKey(tree, v));
      assert.ok(r, `R 中缺少节点 ${tipKey(tree, v)}`);
      const [x0, y0, x1, y1] = verts.subarray(i * 4, i * 4 + 4);
      if (c.layout === "dendrogram") {
        // Studio's dendrogram world coordinates put distance on y; R puts the root on top (y = depth - distance).
        near(y0, c.depth - r.y, "起点距离");
        near(y1, c.depth - r.yend, "终点距离");
      } else if (["rectangular", "slanted"].includes(c.layout)) {
        near(x0, r.x, "起点距离");
        near(x1, r.xend, "终点距离");
      } else {
        // Studio's y points down, R's y points up.
        near(x0, r.x, "起点 x");
        near(y0, -r.y, "起点 y");
        near(x1, r.xend, "终点 x");
        near(y1, -r.yend, "终点 y");
      }
    });
  });
}

test("节点区间只沿距离轴投影：以锚定值为中心的偏移等于 center - lower/upper", () => {
  for (const layout of RANGE_LAYOUTS) {
    const { tree, meta, lay, scene } = setup(layout);
    const col = meta.columns.get("height_0.95_HPD");
    const draws = nodeRangeDraws(scene, tree, lay, meta, layer({ center: "height_median" }), 1, null);
    const median = meta.columns.get("height_median").num;
    let i = 0;
    for (let v = 0; v < tree.N; v++) {
      if (!Number.isFinite(col.lo[v])) continue;
      const [x0, y0, x1, y1] = draws[0].verts.subarray(i * 4, i * 4 + 4);
      i++;
      const dist = (x, y) => {
        if (layout === "dendrogram") return y;
        if (["rectangular", "slanted"].includes(layout)) return x;
        const rho = Math.hypot(x, y);
        return layout === "inward_circular" ? scene.rin - rho : rho;
      };
      const from = tree.x[v] + median[v] - col.lo[v];
      const to = tree.x[v] + median[v] - col.hi[v];
      // The radius is never below 0: the part beyond the root is clipped at the centre.
      const clip = (d) => (["rectangular", "slanted", "dendrogram"].includes(layout) ? d : layout === "inward_circular" ? Math.min(d, scene.rin) : Math.max(d, 0));
      near(dist(x0, y0), clip(from), `${layout} 起点`);
      near(dist(x1, y1), clip(to), `${layout} 终点`);
      if (!["rectangular", "slanted", "dendrogram"].includes(layout)) {
        const phi = scene.coords.phi[v];
        if (Math.hypot(x0, y0) > 1e-6) near(Math.atan2(Math.sin(phi), Math.cos(phi)), Math.atan2(y0, x0), `${layout} 起点方向`);
      }
    }
  }
});

test("无根布局与非原始分支长度不绘制节点区间", () => {
  const { tree, meta, lay, scene } = setup("ape");
  assert.deepEqual(nodeRangeDraws(scene, tree, lay, meta, layer(), 1, null), []);
  assert.equal(rangeUnavailable("ape", null), "range.layoutHint");
  assert.equal(rangeUnavailable("circular", { mode: "none" }), "range.branchHint");
  assert.equal(rangeUnavailable("circular", { mode: "tree" }), null);
  const rect = setup("rectangular");
  assert.deepEqual(nodeRangeDraws(rect.scene, rect.tree, rect.lay, rect.meta, layer(), 1, { mode: "fixed", value: 1 }), []);
});
