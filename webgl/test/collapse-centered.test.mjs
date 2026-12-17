import test from "node:test";
import assert from "node:assert/strict";
import { generate, treeTypes } from "../tools/trees.mjs";
import { parseNewick } from "../src/model.js";
import { layoutY } from "../src/layout.js";
import { wedgeTriangle, collapsedNodes } from "../src/geometry.js";
import { generateR } from "../src/rcode.js";
import { seeded } from "./helpers.mjs";

function collapseSet(tree, p, seed) {
  const rnd = seeded(seed);
  const collapsed = new Uint8Array(tree.N);
  for (let v = tree.n; v < tree.N; v++) if (v !== tree.root && tree.tipCount[v] > 2 && rnd() < p) collapsed[v] = 1;
  return collapsed;
}

for (const type of treeTypes) {
  test(`centred collapsed clades give isosceles wedges: ${type}`, () => {
    const tree = parseNewick(generate(type, 300, 5));
    const collapsed = collapseSet(tree, 0.1, 7);
    const lay = layoutY(tree, collapsed, { rel: 1 }, true);
    const view = { sx: Infinity, sy: Infinity };
    let seen = 0;
    for (const v of collapsedNodes(tree, lay)) {
      seen++;
      assert.equal(lay.y[v], Math.fround(lay.start[v] + (lay.alloc[v] - 1) / 2));
      for (const mode of ["max", "min"]) {
        const [, ay, , y0, , y1] = wedgeTriangle(tree, lay, v, view, mode);
        assert.ok(Math.abs(ay - (y0 + y1) / 2) < 1e-4);
      }
    }
    assert.ok(seen > 0);
  });

  test(`parents follow the centred clades and the default layout is unchanged: ${type}`, () => {
    const tree = parseNewick(generate(type, 300, 5));
    const collapsed = collapseSet(tree, 0.1, 7);
    const plain = layoutY(tree, collapsed, { rel: 1 }, false);
    const same = layoutY(tree, collapsed, { rel: 1 });
    assert.deepEqual(plain.y, same.y);
    const lay = layoutY(tree, collapsed, { rel: 1 }, true);
    for (let v = tree.n; v < tree.N; v++) {
      if (lay.hidden[v] || lay.collapsed[v]) continue;
      let sum = 0;
      let k = 0;
      for (let c = tree.firstChild[v]; c >= 0; c = tree.nextSibling[c]) {
        sum += lay.y[c];
        k++;
      }
      assert.ok(Math.abs(lay.y[v] - sum / k) < 1e-3);
    }
  });
}

test("isosceles collapse is written as collapse_isosceles", () => {
  const base = { source: { kind: "newick", name: null, newick: "((a:1,b:1):1,c:1);" }, layout: "rectangular", ladderize: false };
  const cfg = (layout, isosceles) => ({ ...base, layout, collapse: { nodes: [["a", "b"]], shape: "max", isosceles, height: { rel: 1 } } });
  assert.match(generateR(cfg("rectangular", true)).code, /collapse_isosceles = TRUE/);
  assert.doesNotMatch(generateR(cfg("rectangular", false)).code, /collapse_isosceles/);
  assert.deepEqual(generateR(cfg("ape", true)).notes.includes("isosceles"), true);
});
