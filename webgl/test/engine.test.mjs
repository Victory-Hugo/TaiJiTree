import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { parseNewick, treeFromPreorder, labelOf, idOf } from "../src/model.js";
import { layoutY } from "../src/layout.js";
import { ID_MASK, buildGeometry, highlightState, collapsedNodes, wedgeTriangle, wedgeVertices, wedgeHit, lodMinLevel } from "../src/geometry.js";
import { buildPickIndex, pick } from "../src/picking.js";
import { types, build, makeView, ancestors, childrenOf, seeded } from "./helpers.mjs";

const data = join(dirname(fileURLToPath(import.meta.url)), "..", "data");

for (const type of types) {
  test(`拓扑一致性：${type}`, () => {
    const { tree } = build(type, 1500, 5);
    const { n, N, root, parent, firstChild, nextSibling, tipCount, tipLo, intEnd, x, branch } = tree;
    assert.equal(parent[root], -1);
    const seen = new Uint8Array(N);
    for (let v = 0; v < N; v++) {
      for (const c of childrenOf(tree, v)) {
        assert.equal(parent[c], v);
        assert.equal(seen[c], 0);
        seen[c] = 1;
      }
    }
    for (let v = 0; v < N; v++) assert.equal(seen[v], v === root ? 0 : 1);
    for (let v = n; v < N; v++) if (v !== root) assert.ok(parent[v] < v);
    for (let v = 0; v < n; v++) assert.equal(firstChild[v], -1);

    for (let v = 0; v < N; v++) {
      const tips = [];
      const stack = [v];
      let internals = 0;
      while (stack.length) {
        const u = stack.pop();
        if (u < n) tips.push(u);
        else internals++;
        stack.push(...childrenOf(tree, u));
      }
      assert.equal(tipCount[v], tips.length);
      tips.sort((a, b) => a - b);
      if (v >= n) {
        assert.equal(tipLo[v], tips[0]);
        assert.deepEqual(tips, Array.from({ length: tips.length }, (_, i) => tips[0] + i));
        assert.equal(intEnd[v] - v, internals);
      }
    }

    for (let v = 0; v < N; v += 7) {
      let sum = 0;
      for (let u = v; u !== root; u = parent[u]) sum += branch[u];
      assert.ok(Math.abs(sum - x[v]) < 1e-3 * Math.max(1, sum));
    }
  });
}

test("子树区间只包含子孙", () => {
  const { tree } = build("random", 800, 9);
  for (let v = tree.n; v < tree.N; v += 5) {
    const inside = new Set();
    for (let u = v; u < tree.intEnd[v]; u++) inside.add(u);
    for (let u = tree.n; u < tree.N; u++) {
      assert.equal(inside.has(u), u === v || ancestors(tree, u).includes(v));
    }
  }
});

const refs = existsSync(data) ? readdirSync(data).filter((f) => /^ref-.*\.csv$/.test(f)) : [];
for (const csv of refs) {
  const name = csv.replace(/^ref-|\.csv$/g, "");
  test(`布局与 R tree_to_layout 一致：${name}`, () => {
    const tree = parseNewick(readFileSync(join(data, `ref-${name}.nwk`), "utf8"));
    const lay = layoutY(tree, new Uint8Array(tree.N));
    const rows = readFileSync(join(data, csv), "utf8").trim().split("\n").slice(1);
    assert.equal(rows.length, tree.N);
    for (const line of rows) {
      const f = line.split(",");
      const v = Number(f[0]) - 1;
      const p = Number(f[1]) - 1;
      assert.equal(p === v ? -1 : p, tree.parent[v]);
      assert.ok(Math.abs(Number(f[2]) - tree.x[v]) < 1e-4, `x ${v}`);
      assert.ok(Math.abs(Number(f[3]) - 1 - lay.y[v]) < 1e-3, `y ${v}`);
      if (f[4] === "TRUE") assert.equal(f[5].replace(/"/g, ""), labelOf(tree, v));
    }
  });
}

test("先序输入与 Newick 解析得到同一棵树", () => {
  const a = parseNewick("((a:1,b:2)x:3,(c:1,(d:1,e:1):2)y:4)r;");
  const b = treeFromPreorder({
    parent: [-1, 0, 1, 1, 0, 4, 4, 6, 6],
    branch: [0, 3, 1, 2, 4, 1, 2, 1, 1],
    label: ["r", "x", "a", "b", "y", "c", "", "d", "e"],
    id: [10, 11, 1, 2, 12, 3, 13, 4, 5],
  });
  assert.equal(b.n, a.n);
  assert.deepEqual(Array.from(b.parent), Array.from(a.parent));
  assert.deepEqual(Array.from(b.x), Array.from(a.x));
  assert.deepEqual(Array.from(b.tipCount), Array.from(a.tipCount));
  assert.deepEqual([0, 1, 2, 3, 4].map((v) => idOf(b, v)), [1, 2, 3, 4, 5]);
  assert.equal(idOf(b, b.root), 10);
  assert.throws(() => treeFromPreorder({ parent: [-1, 2, 0], branch: [0, 1, 1], label: ["", "", ""] }));
});

test("Newick 边界输入", () => {
  const sci = parseNewick("(a:1e-3,b:2.5E+1);\n");
  assert.ok(Math.abs(sci.x[0] - 0.001) < 1e-6 && sci.x[1] === 25);
  const noSemi = parseNewick("(a,b)");
  assert.equal(noSemi.n, 2);
  const spaced = parseNewick("( a:1 ,\n b:2 ) ;");
  assert.equal(labelOf(spaced, 0), "a");
  const single = parseNewick("a;");
  assert.equal(single.N, 1);
  const labelled = parseNewick("((a,b)90:1,c)root;");
  assert.equal(labelOf(labelled, labelled.n + 1), "90");
  assert.equal(labelOf(labelled, labelled.root), "root");
});

function brutePick(tree, lay, view, px, py, radius) {
  const w = view.toWorld(px, py);
  let best = -1;
  let bestD = radius * radius;
  for (let v = 0; v < tree.N; v++) {
    if (lay.hidden[v]) continue;
    const dx = (tree.x[v] - w.x) * view.sx;
    const dy = (lay.y[v] - w.y) * view.sy;
    const d = dx * dx + dy * dy;
    if (d < bestD) {
      bestD = d;
      best = v;
    }
  }
  return best;
}

test("节点选择与暴力最近邻一致（含折叠状态）", () => {
  const { tree, collapsed } = build("random", 3000, 11);
  const rnd = seeded(3);
  for (const rounds of [0, 1]) {
    if (rounds) for (let k = 0; k < 40; k++) collapsed[tree.n + Math.floor(rnd() * (tree.N - tree.n))] = 1;
    const lay = layoutY(tree, collapsed);
    const index = buildPickIndex(tree, lay);
    const view = makeView(1200, 800, 90, 0.4, 3, lay.rows / 2);
    for (let i = 0; i < 300; i++) {
      const px = rnd() * 1200;
      const py = rnd() * 800;
      assert.equal(pick(index, tree, lay, view, px, py, 12), brutePick(tree, lay, view, px, py, 12));
    }
  }
});

test("点击节点本身一定选中该节点", () => {
  const { tree, lay } = build("balanced", 1024, 2);
  const index = buildPickIndex(tree, lay);
  const view = makeView(1000, 800, 60, 0.7, 5, lay.rows / 2);
  let checked = 0;
  for (let v = 0; v < tree.N; v += 11) {
    const px = (tree.x[v] - view.cx) * view.sx + view.w / 2;
    const py = (lay.y[v] - view.cy) * view.sy + view.h / 2;
    if (px < 0 || py < 0 || px > view.w || py > view.h) continue;
    const got = pick(index, tree, lay, view, px, py, 0.5);
    assert.ok(got === v || (Math.abs(tree.x[got] - tree.x[v]) < 1e-6 && Math.abs(lay.y[got] - lay.y[v]) < 1e-6));
    checked++;
  }
  assert.ok(checked > 20);
});

function bruteHidden(tree, collapsed) {
  const out = new Uint8Array(tree.N);
  for (let v = 0; v < tree.N; v++) out[v] = ancestors(tree, v).some((u) => collapsed[u]) ? 1 : 0;
  return out;
}

const HEIGHTS = [{ rel: 1 }, { rel: 0.2 }, { rows: 3 }, { rel: 0 }];

for (const type of types) {
  test(`折叠与展开：${type}`, () => {
    const { tree, collapsed, lay: full } = build(type, 600, 4);
    const rnd = seeded(8);
    const picks = new Set();
    while (picks.size < 12) picks.add(tree.n + Math.floor(rnd() * (tree.N - tree.n)));
    for (const v of picks) collapsed[v] = 1;

    for (const height of HEIGHTS) {
      const lay = layoutY(tree, collapsed, height);
      assert.deepEqual(Array.from(lay.hidden), Array.from(bruteHidden(tree, collapsed)));

      const leaves = [];
      for (let v = 0; v < tree.N; v++) if (!lay.hidden[v] && (v < tree.n || collapsed[v])) leaves.push(v);
      let total = 0;
      for (const v of leaves) {
        const span =
          v < tree.n ? 0 : height.rows != null ? Math.max(0, height.rows) : Math.max(0, (tree.tipCount[v] - 1) * height.rel);
        assert.ok(Math.abs(lay.alloc[v] - (span + 1)) < 1e-9);
        total += lay.alloc[v];
        if (v >= tree.n) assert.ok(lay.y[v] >= lay.start[v] - 1e-4 && lay.y[v] <= lay.start[v] + span + 1e-4);
      }
      assert.ok(Math.abs(lay.rows - total) < 1e-6);

      const slots = leaves.map((v) => [lay.start[v], lay.start[v] + lay.alloc[v]]).sort((a, b) => a[0] - b[0]);
      let cursor = 0;
      for (const [lo, hi] of slots) {
        assert.ok(Math.abs(lo - cursor) < 1e-6, "占用行区间应首尾相接");
        cursor = hi;
      }

      if (height.rel === 1) {
        assert.equal(lay.rows, full.rows);
        for (let v = 0; v < tree.N; v++) if (!lay.hidden[v]) assert.ok(Math.abs(lay.y[v] - full.y[v]) < 1e-3, `节点 ${v}`);
      } else {
        assert.ok(lay.rows < full.rows);
      }

      const geom = buildGeometry(tree, lay);
      assert.deepEqual(Array.from(collapsedNodes(tree, lay)), [...picks].filter((v) => !lay.hidden[v]).sort((a, b) => a - b));
      for (let i = 0; i < geom.ids.length; i += 2) assert.equal(lay.hidden[geom.ids[i] & ID_MASK], 0);
    }

    for (const v of picks) collapsed[v] = 0;
    for (const height of HEIGHTS) {
      const back = layoutY(tree, collapsed, height);
      assert.equal(back.rows, full.rows);
      assert.deepEqual(Array.from(back.y), Array.from(full.y));
      assert.equal(back.hidden.reduce((s, h) => s + h, 0), 0);
    }
  });
}

test("几何统计：每个可见分支一条水平线", () => {
  for (const type of types) {
    const { tree, lay } = build(type, 700, 6);
    const geom = buildGeometry(tree, lay);
    let branching = 0;
    for (let v = tree.n; v < tree.N; v++) if (tree.tipCount[v] > 1) branching++;
    assert.equal(geom.count, tree.N - 1 + branching);
    assert.equal(geom.cellStart[geom.cellStart.length - 1], geom.count);
  }
});

test("高亮范围与暴力子树、祖先路径一致", () => {
  const { tree, lay } = build("polytomy", 900, 12);
  const rnd = seeded(2);
  for (let k = 0; k < 40; k++) {
    const v = Math.floor(rnd() * tree.N);
    const hl = highlightState(tree, lay, v);
    const [tLo, tHi, iLo, iHi] = hl.ranges;
    const sub = new Set([v]);
    const stack = [v];
    while (stack.length) for (const c of childrenOf(tree, stack.pop())) (sub.add(c), stack.push(c));
    for (let u = 0; u < tree.N; u++) {
      const inRange = u < tree.n ? u >= tLo && u < tHi : u >= iLo && u < iHi;
      assert.equal(inRange, sub.has(u), `节点 ${u} 相对 ${v}`);
    }
    assert.equal(hl.path.length / 8, ancestors(tree, v).length);
  }
});

test("极端不均衡树：深度 10 万仍可解析、布局与高亮", () => {
  const { tree, lay } = build("caterpillar", 100000, 1);
  let deepest = 0;
  for (let v = 1; v < tree.n; v++) if (tree.x[v] > tree.x[deepest]) deepest = v;
  const hl = highlightState(tree, lay, deepest);
  assert.ok(hl.path.length / 8 > 90000);
  assert.equal(lay.rows, 100000);
});

test("折叠楔形的形状与长度：顶点在 MRCA，底边在子树最远或最近 tip，高度覆盖原 tip 行范围", () => {
  const { tree, collapsed } = build("random", 400, 6);
  const v = tree.firstChild[tree.root];
  assert.ok(v >= tree.n);
  collapsed[v] = 1;
  const lay = layoutY(tree, collapsed);
  const view = makeView(1000, 800, 60, 1.5, 3, lay.rows / 2);
  const lo = tree.tipLo[v];
  const hi = lo + tree.tipCount[v] - 1;

  const max = wedgeTriangle(tree, lay, v, view, "max");
  assert.deepEqual(max.slice(0, 2), [tree.x[v], lay.y[v]]);
  assert.equal(max[2], tree.maxX[v]);
  assert.equal(max[4], tree.maxX[v]);
  assert.equal(Math.min(max[3], max[5]), lo);
  assert.equal(Math.max(max[3], max[5]), hi);

  const min = wedgeTriangle(tree, lay, v, view, "min");
  assert.equal(min[2], tree.minX[v]);
  assert.equal(min[4], tree.minX[v]);

  const mixed = wedgeTriangle(tree, lay, v, view, "mixed");
  assert.equal(mixed[2], tree.minX[v]);
  assert.equal(mixed[4], tree.maxX[v]);
  assert.ok(mixed[3] > mixed[5]);
  assert.ok(tree.maxX[v] > tree.minX[v]);
});

test("压缩高度后楔形底边范围等于该折叠节点的占用行", () => {
  const { tree, collapsed } = build("balanced", 256, 3);
  const v = tree.n + 1;
  collapsed[v] = 1;
  const lay = layoutY(tree, collapsed, { rel: 0.25 });
  const view = makeView(1000, 800, 60, 6, 3, lay.rows / 2);
  const t = wedgeTriangle(tree, lay, v, view, "max");
  assert.ok(Math.abs(Math.min(t[3], t[5]) - lay.start[v]) < 1e-6);
  assert.ok(Math.abs(Math.max(t[3], t[5]) - (lay.start[v] + (tree.tipCount[v] - 1) * 0.25)) < 1e-5);
  assert.ok(lay.y[v] >= Math.min(t[3], t[5]) && lay.y[v] <= Math.max(t[3], t[5]));
});

test("楔形顶点随视图生成，且与 LOD 对其父边的取舍一致", () => {
  const { tree, collapsed } = build("balanced", 256, 3);
  const big = tree.n + 1;
  const small = tree.n + 40;
  collapsed[big] = 1;
  const lay = layoutY(tree, collapsed);
  const nodes = collapsedNodes(tree, lay);
  const view = makeView(1000, 800, 50, 3, 4, lay.rows / 2);
  const w = wedgeVertices(tree, lay, nodes, view, 0, "max");
  assert.equal(w.count, 1);
  assert.equal(w.fill[0], tree.x[big]);
  assert.equal(w.fill[1], lay.y[big]);
  assert.equal(w.edge.length, 12);
  assert.deepEqual(Array.from(w.ids), [big]);

  collapsed[small] = 1;
  const lay2 = layoutY(tree, collapsed);
  const nodes2 = collapsedNodes(tree, lay2);
  const tiny = makeView(1000, 800, 50, 0.001, 4, lay2.rows / 2);
  const all = wedgeVertices(tree, lay2, nodes2, tiny, 0, "max").count;
  const lod = wedgeVertices(tree, lay2, nodes2, tiny, lodMinLevel(0.001, true), "max").count;
  assert.ok(lod <= all);
});

test("折叠楔形命中测试覆盖三角形内部", () => {
  const { tree, collapsed } = build("random", 400, 2);
  const v = tree.firstChild[tree.root];
  collapsed[v] = 1;
  const lay = layoutY(tree, collapsed);
  const nodes = collapsedNodes(tree, lay);
  const view = makeView(1000, 800, 60, 1.5, 3, lay.rows / 2);
  const t = wedgeTriangle(tree, lay, v, view, "max");
  const toPx = (wx, wy) => [(wx - view.cx) * view.sx + view.w / 2, (wy - view.cy) * view.sy + view.h / 2];
  const [ax, ay] = toPx(t[0], t[1]);
  const [bx] = toPx(t[2], t[3]);
  assert.equal(wedgeHit(tree, lay, nodes, view, ax + (bx - ax) * 0.8, ay, "max"), v);
  assert.equal(wedgeHit(tree, lay, nodes, view, ax + (bx - ax) * 0.8, ay + 4000, "max"), -1);
});

test("LOD 下被省略的子树以延伸线保留完整长度", () => {
  for (const type of types) {
    const { tree, lay } = build(type, 3000, 17);
    const geom = buildGeometry(tree, lay);
    const { ghost, levels, bins } = geom;
    const log2 = (v) => 31 - Math.clz32(v | 1);

    let want = 0;
    for (let v = tree.n; v < tree.N; v++) if (v !== tree.root && tree.tipCount[v] > 1 && tree.maxX[v] > tree.x[v]) want++;
    assert.equal(ghost.count, want);

    for (const m of [1, 3, 5, 8]) {
      let right = 0;
      const drawn = (cellStart, seg, ids, lc) => {
        for (let cell = m * bins; cell < levels * bins; cell++) {
          for (let i = cellStart[cell]; i < cellStart[cell + 1]; i++) {
            if (lc && lc[i * 2] >= m) continue;
            right = Math.max(right, seg[i * 4 + 2]);
          }
        }
      };
      drawn(geom.cellStart, geom.seg, geom.ids, null);
      drawn(ghost.cellStart, ghost.seg, ghost.ids, ghost.lc);
      const top = Math.max(...Array.from({ length: tree.N }, (_, v) => (log2(tree.tipCount[tree.parent[v] >= 0 ? tree.parent[v] : v]) >= m ? tree.maxX[v] : 0)));
      assert.ok(right >= Math.min(top, tree.maxX[tree.root]) - 1e-4, `${type} m=${m}: 绘制最右 ${right} < ${top}`);
    }
  }
});
