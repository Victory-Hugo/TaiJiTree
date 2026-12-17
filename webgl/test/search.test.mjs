import { test } from "node:test";
import assert from "node:assert/strict";
import { parseNewick, labelOf } from "../src/model.js";
import { layoutY } from "../src/layout.js";
import { createScene, LAYOUTS } from "../src/scene.js";
import { View } from "../src/view.js";
import { searchTips, searchTexts, exactCount, ancestorsToExpand, focusView, MIN_TIP_PX } from "../src/search.js";
import { generate } from "../tools/trees.mjs";

const names = (tree, hits) => Array.from(hits, (t) => labelOf(tree, t));

test("搜索：精确、前缀、部分依次排列，忽略大小写与首尾空白", () => {
  const tree = parseNewick("((Abc,xAbcx),(ABC,abcd),(zzz,Q_1),(Q_1,q_10));");
  const hits = searchTips(tree, "  abc ");
  assert.deepEqual(names(tree, hits), ["Abc", "ABC", "abcd", "xAbcx"]);
  assert.equal(exactCount(tree, hits, " abc "), 2);
  assert.deepEqual(names(tree, searchTips(tree, "q_1")), ["Q_1", "Q_1", "q_10"]);
});

test("搜索：重复 ID 各自保留，无结果与空查询返回空", () => {
  const tree = parseNewick("((a,a),(b,c));");
  const hits = searchTips(tree, "a");
  assert.equal(hits.length, 2);
  assert.notEqual(hits[0], hits[1]);
  assert.equal(searchTips(tree, "nope").length, 0);
  assert.equal(searchTips(tree, "   ").length, 0);
});

test("搜索仅匹配 tip，不匹配内部节点标签，且不改动树", () => {
  const tree = parseNewick("((a,b)clade1,(c,d)clade2);");
  const before = [Array.from(tree.parent), Array.from(tree.branch), tree.labelText];
  assert.equal(searchTips(tree, "clade").length, 0);
  assert.deepEqual([Array.from(tree.parent), Array.from(tree.branch), tree.labelText], before);
});

test("搜索：10 万 tips 单次查询在 200 ms 内", () => {
  const tree = parseNewick(generate("random", 100000, 3));
  searchTips(tree, "t1");
  const t0 = performance.now();
  const hits = searchTips(tree, "t999");
  const ms = performance.now() - t0;
  assert.ok(hits.length > 0);
  assert.ok(ms < 200, `${ms.toFixed(1)} ms`);
});

test("祖先折叠：只返回需要展开的折叠祖先", () => {
  const tree = parseNewick("(((a,b),(c,d)),(e,f));");
  const collapsed = new Uint8Array(tree.N);
  const a = searchTips(tree, "a")[0];
  assert.deepEqual(ancestorsToExpand(tree, collapsed, a), []);
  let u = tree.parent[a];
  const chain = [];
  while (u >= 0) {
    if (u !== tree.root) chain.push(u);
    u = tree.parent[u];
  }
  for (const c of chain) collapsed[c] = 1;
  assert.deepEqual(new Set(ancestorsToExpand(tree, collapsed, a)), new Set(chain));
});

const W = 900;
const H = 640;
const screenOf = (scene, view, v) => {
  const [x, y] = scene.point(v);
  return [(x - view.cx) * view.sx + view.w / 2, view.screenY(y)];
};

for (const kind of LAYOUTS) {
  for (const n of [40, 5000]) {
    test(`定位：${kind} ${n} tips 把目标置于视口中央且不缩小`, () => {
      const tree = parseNewick(generate("random", n, 11));
      const lay = layoutY(tree, new Uint8Array(tree.N));
      const scene = createScene(kind, tree, lay, undefined, 15);
      const view = new View();
      view.resize(W, H);
      view.flip = !!scene.flipY;
      scene.fit(view);
      for (const v of [0, Math.floor(tree.n / 2), tree.n - 1]) {
        const to = focusView(scene, tree, lay, view, v);
        assert.ok(to.sx >= view.sx - 1e-12 && to.sy >= view.sy - 1e-12);
        const t = Object.assign(new View(), view, to);
        const [px, py] = screenOf(scene, t, v);
        assert.ok(Math.abs(px - W / 2) < 1e-3 && Math.abs(py - H / 2) < 1e-3, `${kind} tip ${v}: ${px},${py}`);
        if (kind !== "ape" && n > 100) {
          const nb = v === 0 ? 1 : v - 1;
          const [qx, qy] = screenOf(scene, t, nb);
          const d = scene.iso ? Math.hypot(qx - px, qy - py) : Math.abs(scene.swap ? qx - px : qy - py);
          assert.ok(d >= MIN_TIP_PX - 0.5, `${kind} 相邻 tip 间距 ${d}`);
        }
      }
    });
  }
}

test("定位：已足够放大时保持当前缩放，仅平移", () => {
  const tree = parseNewick(generate("random", 20, 2));
  const lay = layoutY(tree, new Uint8Array(tree.N));
  const scene = createScene("rectangular", tree, lay);
  const view = new View();
  view.resize(W, H);
  view.flip = true;
  scene.fit(view);
  const to = focusView(scene, tree, lay, view, 7);
  assert.equal(to.sx, view.sx);
  assert.equal(to.sy, view.sy);
});

test("定位：折叠节点内的 tip 展开后可见", () => {
  const tree = parseNewick("(((a,b),(c,d)),(e,f));");
  const collapsed = new Uint8Array(tree.N);
  const target = searchTips(tree, "c")[0];
  const outer = tree.parent[tree.parent[target]];
  collapsed[outer] = 1;
  assert.equal(layoutY(tree, collapsed).hidden[target], 1);
  for (const u of ancestorsToExpand(tree, collapsed, target)) collapsed[u] = 0;
  const lay = layoutY(tree, collapsed);
  assert.equal(lay.hidden[target], 0);
  const scene = createScene("circular", tree, lay);
  assert.ok(focusView(scene, tree, lay, Object.assign(new View(), { w: W, h: H }), target));
});

test("文字搜索：任意文字列表按精确、前缀、部分排序，空查询为空", () => {
  const texts = ["clade A", "Clade", "xclade", "other", "CLADE"];
  assert.deepEqual(Array.from(searchTexts(texts, " clade ")), [1, 4, 0, 2]);
  assert.equal(searchTexts(texts, "  ").length, 0);
  assert.equal(searchTexts([], "a").length, 0);
});

for (const kind of LAYOUTS) {
  test(`定位：${kind} 内部节点置于视口中央，按其 clade 附近的 tip 行距放大，不缩小`, () => {
    const tree = parseNewick(generate("random", 5000, 11));
    const lay = layoutY(tree, new Uint8Array(tree.N));
    const scene = createScene(kind, tree, lay, undefined, 15);
    const view = new View();
    view.resize(W, H);
    view.flip = !!scene.flipY;
    scene.fit(view);
    for (const v of [tree.n + 1, tree.n + Math.floor((tree.N - tree.n) / 2), tree.N - 1]) {
      const to = focusView(scene, tree, lay, view, v);
      assert.ok(to.sx >= view.sx - 1e-12 && to.sy >= view.sy - 1e-12);
      const t = Object.assign(new View(), view, to);
      const [px, py] = screenOf(scene, t, v);
      assert.ok(Math.abs(px - W / 2) < 1e-3 && Math.abs(py - H / 2) < 1e-3, `${kind} node ${v}: ${px},${py}`);
      if (kind !== "ape") {
        const r = tree.tipLo[v];
        const [ax, ay] = screenOf(scene, t, r);
        const [bx, by] = screenOf(scene, t, r === 0 ? 1 : r - 1);
        const d = scene.iso ? Math.hypot(bx - ax, by - ay) : Math.abs(scene.swap ? bx - ax : by - ay);
        assert.ok(d >= MIN_TIP_PX - 0.5, `${kind} 节点附近 tip 间距 ${d}`);
      }
    }
  });
}
