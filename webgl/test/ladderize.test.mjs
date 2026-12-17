import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { parseNewick, reorderTree, labelOf, idOf } from "../src/model.js";

const file = join(dirname(fileURLToPath(import.meta.url)), "..", "data", "ladderize.json");
const tips = (tree) => Array.from({ length: tree.n }, (_, v) => labelOf(tree, v));

test("ladderize 的 tip 顺序与 ape::ladderize() 一致，可还原，节点编号随节点保留", { skip: !existsSync(file) }, () => {
  for (const ref of JSON.parse(readFileSync(file, "utf8"))) {
    const tree = parseNewick(ref.newick);
    assert.deepEqual(tips(tree), ref.original);
    const right = reorderTree(tree, "right");
    assert.deepEqual(tips(right.tree), ref.right, "right = TRUE");
    const left = reorderTree(tree, "left");
    assert.deepEqual(tips(left.tree), ref.left, "right = FALSE");
    const back = reorderTree(left.tree, "original");
    assert.deepEqual(tips(back.tree), ref.original, "还原为载入时的顺序");
    // Node numbers (for Newick the load-time index + 1) follow the nodes.
    for (let v = 0; v < tree.N; v++) assert.equal(idOf(left.tree, left.perm[v]), idOf(tree, v));
    // Topology and branch lengths are unchanged: tip count and root distance of every node are kept.
    for (let v = 0; v < tree.N; v++) {
      assert.equal(left.tree.tipCount[left.perm[v]], tree.tipCount[v]);
      assert.ok(Math.abs(left.tree.x[left.perm[v]] - tree.x[v]) < 1e-5);
    }
  }
});
