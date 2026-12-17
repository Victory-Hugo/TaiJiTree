import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { parseNewick, labelOf, refreshDepths, branchLengthsFor } from "../src/model.js";

const data = join(dirname(fileURLToPath(import.meta.url)), "..", "data");
const file = join(data, "branchlength-none.json");

test("无分支长度（cladogram）与 R 的 set_cladogram_branch_length() 逐节点一致，且可还原", { skip: !existsSync(file) }, () => {
  const tree = parseNewick(readFileSync(join(data, "ref-random.nwk"), "utf8"));
  const loaded = Float32Array.from(tree.branch);
  const loadedX = Float32Array.from(tree.x);
  const ref = JSON.parse(readFileSync(file, "utf8"));
  refreshDepths(tree, branchLengthsFor(tree, loaded, "none", null, null));
  const byLabel = new Map();
  for (let t = 0; t < tree.n; t++) byLabel.set(labelOf(tree, t), t);
  ref.tips.forEach((label, i) => assert.equal(tree.x[byLabel.get(label)], ref.tipDepth[i], `tip ${label}`));
  const tipsOf = (v) => {
    const out = [];
    for (let t = tree.tipLo[v]; t < tree.tipLo[v] + tree.tipCount[v]; t++) out.push(labelOf(tree, t));
    return out.sort().join("|");
  };
  const mine = new Map();
  for (let v = tree.n; v < tree.N; v++) mine.set(tipsOf(v), tree.x[v]);
  for (const node of ref.internal) assert.equal(mine.get([].concat(node.tips).join("|")), node.depth, `内部节点 ${node.tips.length} tips`);
  assert.equal(tree.maxX[tree.root], ref.tipDepth[0]);
  refreshDepths(tree, branchLengthsFor(tree, loaded, "tree", null, null));
  assert.deepEqual(Array.from(tree.x), Array.from(loadedX), "切回按树文件后深度还原");
  refreshDepths(tree, branchLengthsFor(tree, loaded, "fixed", 2, null));
  for (let v = 0; v < tree.N; v++) assert.equal(tree.branch[v], v === tree.root ? 0 : 2);
});

test("根部分支长度（Newick 的 :len）被保留为 rootEdge，不影响布局", () => {
  const t = parseNewick("((a:1,b:1):1,c:2):0.5;");
  assert.equal(t.rootEdge, 0.5);
  assert.equal(t.x[t.root], 0);
  assert.equal(parseNewick("((a:1,b:1):1,c:2);").rootEdge, null);
});
