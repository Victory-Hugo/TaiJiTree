import test from "node:test";
import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";
import { treeLayer } from "../src/layers.js";
import { parseNewick, randomNewick, rerootTree } from "../src/model.js";
import { computeMappings } from "../src/mapping.js";
import { hexRgba, discreteColors } from "../src/colormap.js";

const NA = "#7F7F7F";

function appFor(tree, values, spec = {}) {
  const str = values.map((v) => v ?? null);
  const meta = { columns: new Map([["g", { kind: "cat", str: Array.from({ length: tree.N }, (_, v) => (v < tree.n ? str[v] : null)) }]]) };
  return { tree, meta, branchSpec: { field: "g", dominant: true, ...spec }, layers: [treeLayer()] };
}

// Reference implementation that traverses the descendant tips of every internal node.
function reference(tree, values, levels) {
  const out = new Array(tree.N).fill(null);
  for (let v = tree.n; v < tree.N; v++) {
    const counts = new Map();
    for (let t = tree.tipLo[v]; t < tree.tipLo[v] + tree.tipCount[v]; t++) if (levels.includes(values[t])) counts.set(values[t], (counts.get(values[t]) ?? 0) + 1);
    let best = null;
    for (const l of levels) if (counts.has(l) && (best == null || counts.get(l) > counts.get(best))) best = l;
    out[v] = best;
  }
  return out;
}

const hexOf = (rgba, v) => "#" + [0, 1, 2].map((k) => rgba[v * 4 + k].toString(16).padStart(2, "0")).join("").toUpperCase();

function check(tree, values, spec) {
  const app = appFor(tree, values, spec);
  const { colors } = computeMappings(app);
  const levels = [...new Set(values.filter((v) => v != null))].sort(new Intl.Collator("en").compare);
  const palette = discreteColors(spec?.palette ?? null, levels.length).map((c) => "#" + c.slice(0, 3).map((x) => x.toString(16).padStart(2, "0")).join("").toUpperCase());
  const want = reference(tree, values, levels);
  for (let v = tree.n; v < tree.N; v++) {
    const expect = want[v] == null ? (spec?.naColor ?? NA).toUpperCase() : palette[levels.indexOf(want[v])];
    assert.equal(hexOf(colors.branch, v), expect, `node ${v}`);
  }
  return colors.branch;
}

test("内部枝取后代末端的最多颜色，与逐子树参考实现一致", () => {
  for (const seed of [1, 2, 3]) {
    const tree = parseNewick(randomNewick(300, seed));
    const pool = ["b", "a", "c", "d", null];
    const values = Array.from({ length: tree.n }, (_, i) => pool[(i * 7 + seed * 3 + (i % 5 === 0 ? 1 : 0)) % pool.length]);
    check(tree, values, null);
    check(tree, values, { palette: "okabeito", naColor: "#112233" });
  }
});

test("单色、比例相同与全缺失", () => {
  const tree = parseNewick("((a,b),(c,d),(e,f));");
  const [first, second] = discreteColors(null, 2);
  const single = computeMappings(appFor(tree, ["x", "x", "x", "x", "x", "x"])).colors.branch;
  const one = discreteColors(null, 1)[0];
  for (let v = tree.n; v < tree.N; v++) assert.deepEqual([...single.slice(v * 4, v * 4 + 4)], one);
  // The root and (a,b) have equal counts of A and B: the earlier palette colour A wins; (c,d) is dominated by B.
  const tie = computeMappings(appFor(tree, ["A", "B", "B", "B", "A", "A"])).colors.branch;
  const at = (rgba, v) => [...rgba.slice(v * 4, v * 4 + 4)];
  assert.deepEqual(at(tie, tree.root), first);
  assert.deepEqual(at(tie, tree.parent[0]), first);
  assert.deepEqual(at(tie, tree.parent[2]), second);
  const none = appFor(tree, [null, null, null, null, null, null], { naColor: "#00FF00" });
  const empty = computeMappings(none).colors.branch;
  for (let v = tree.n; v < tree.N; v++) assert.deepEqual(at(empty, v), hexRgba("#00FF00"));
});

test("关闭开关恢复原映射；数值字段忽略主色", () => {
  const tree = parseNewick("((a,b),(c,d));");
  const app = appFor(tree, ["A", "A", "B", "B"]);
  const on = computeMappings(app).colors.branch;
  app.branchSpec = { field: "g" };
  const off = computeMappings(app).colors.branch;
  assert.notDeepEqual([...on], [...off]);
  const num = { tree, meta: { columns: new Map([["g", { kind: "num", num: Float64Array.from([1, 2, 3, 4, 5, 6, 7]) }]]) }, branchSpec: { field: "g", dominant: true }, layers: [treeLayer()] };
  const a = computeMappings(num).colors.branch;
  num.branchSpec = { field: "g" };
  assert.deepEqual([...a], [...computeMappings(num).colors.branch]);
});

test("重新定根后重新计算，节点颜色与参考一致", () => {
  const tree = parseNewick(randomNewick(200, 5));
  const target = tree.n + 5;
  const rooted = rerootTree(tree, Float32Array.from(tree.branch), target).tree;
  const values = Array.from({ length: rooted.n }, (_, i) => ["a", "b", "c"][i % 3]);
  check(rooted, values, null);
});

test("1 万与 10 万 tips 的计算耗时", () => {
  for (const n of [10000, 100000]) {
    const tree = parseNewick(randomNewick(n, 11));
    const values = Array.from({ length: tree.n }, (_, i) => ["a", "b", "c", "d", "e", "f"][(i * 31) % 6]);
    const app = appFor(tree, values);
    const t0 = performance.now();
    computeMappings(app);
    const first = performance.now() - t0;
    const t1 = performance.now();
    computeMappings(app);
    const again = performance.now() - t1;
    console.log(`dominant ${n} tips: first ${first.toFixed(1)} ms, again ${again.toFixed(1)} ms`);
    assert.ok(first < 2000);
  }
});
