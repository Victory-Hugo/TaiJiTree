import { test } from "node:test";
import assert from "node:assert/strict";
import { parseNewick, labelOf, randomNewick, cladeTipLabels } from "../src/model.js";
import { layoutY } from "../src/layout.js";
import { buildGeometry, highlightState, collapsedNodes } from "../src/geometry.js";
import { buildPickIndex } from "../src/picking.js";

test("解析小树并给出 ape 约定的节点编号", () => {
  const t = parseNewick("((a:1,b:2):3,c:4);");
  assert.equal(t.n, 3);
  assert.equal(t.N, 5);
  assert.equal(t.root, 3);
  assert.deepEqual([0, 1, 2].map((v) => labelOf(t, v)), ["a", "b", "c"]);
  assert.deepEqual(Array.from(t.parent), [4, 4, 3, -1, 3]);
  assert.deepEqual(Array.from(t.x), [4, 5, 4, 0, 3]);
  assert.deepEqual(Array.from(t.tipCount), [1, 1, 1, 3, 2]);
});

test("缺失分支长度按 1 处理，引号标签可解析", () => {
  const t = parseNewick("('x y',b);");
  assert.equal(labelOf(t, 0), "x y");
  assert.equal(t.branch[0], 1);
});

test("折叠默认保留原行数，height 压缩后行数减少，被隐藏节点不参与几何", () => {
  const tree = parseNewick("((a:1,b:1)x:1,(c:1,d:1)y:1);");
  const collapsed = new Uint8Array(tree.N);
  const full = layoutY(tree, collapsed);
  assert.equal(full.rows, 4);
  collapsed[tree.n + 1] = 1;
  const kept = layoutY(tree, collapsed);
  assert.equal(kept.rows, 4);
  for (let v = 0; v < tree.N; v++) if (!kept.hidden[v]) assert.equal(kept.y[v], full.y[v]);
  const lay = layoutY(tree, collapsed, { rel: 0 });
  assert.equal(lay.rows, 3);
  assert.equal(lay.hidden[0], 1);
  assert.equal(lay.hidden[1], 1);
  assert.equal(lay.hidden[2], 0);
  const geom = buildGeometry(tree, lay);
  assert.deepEqual(Array.from(collapsedNodes(tree, lay)), [tree.n + 1]);
  assert.ok(geom.count < buildGeometry(tree, full).count);
});

test("高亮包含根路径与子树", () => {
  const tree = parseNewick("((a:1,b:1)x:1,(c:1,d:1)y:1);");
  const lay = layoutY(tree, new Uint8Array(tree.N));
  const hl = highlightState(tree, lay, tree.n + 1);
  assert.deepEqual(hl.ranges, [0, 2, tree.n + 1, tree.n + 2]);
  assert.equal(hl.path.length, 8);
});

test("10 万 tips 线性规模下完成解析、布局与几何构建", () => {
  const text = randomNewick(100000, 3);
  const tree = parseNewick(text);
  assert.equal(tree.n, 100000);
  const lay = layoutY(tree, new Uint8Array(tree.N));
  const geom = buildGeometry(tree, lay);
  assert.equal(geom.count, tree.N - 1 + (tree.N - tree.n));
  const index = buildPickIndex(tree, lay);
  assert.equal(index.ids.length, tree.N);
});

test("cladeTipLabels 返回节点下的全部 tip，按先序且每行一个", () => {
  const tree = parseNewick("((a:1,b:1)x:1,(c:1,(d:1,e:1):1):1,f:1);");
  const below = (v) => {
    const out = [];
    const walk = (u) => {
      if (u < tree.n) out.push(labelOf(tree, u));
      for (let c = tree.firstChild[u]; c >= 0; c = tree.nextSibling[c]) walk(c);
    };
    walk(v);
    return out;
  };
  for (let v = 0; v < tree.N; v++) assert.deepEqual(cladeTipLabels(tree, v), below(v), `node ${v}`);
  assert.deepEqual(cladeTipLabels(tree, tree.root), ["a", "b", "c", "d", "e", "f"]);
});
