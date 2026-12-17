import { test } from "node:test";
import assert from "node:assert/strict";
import { parseNewick, reorderTree } from "../src/model.js";
import { treeStats, treeTables } from "../src/treedata.js";

const names = (t) => t.table.columns.map((c) => c.name);
const byKey = (tables, key) => tables.find((t) => t.key === key);

test("tree file data shows only fields that exist in the file", () => {
  const withAll = treeTables(parseNewick("((a:1,b:2)90:1,(c:1,d:1)80:1,e:3);"), null, { name: "x.nwk" });
  assert.deepEqual(withAll.map((t) => t.key), ["info", "nodes", "branches"]);
  assert.deepEqual(names(byKey(withAll, "nodes")), ["node", "label", "type", "parent", "tips"]);
  assert.deepEqual(names(byKey(withAll, "branches")), ["parent", "child", "length"]);
  const info = Object.fromEntries(byKey(withAll, "info").table.columns[0].values.map((k, i) => [k, byKey(withAll, "info").table.columns[1].values[i]]));
  assert.equal(info.Source, "x.nwk");
  assert.equal(info.Tips, "5");
  assert.equal(info["Internal nodes"], "3");

  // no labels, no branch lengths: those columns and info rows do not exist
  const bare = treeTables(parseNewick("((,),(,),);"), null, null);
  assert.deepEqual(names(byKey(bare, "nodes")), ["node", "type", "parent", "tips"]);
  assert.deepEqual(names(byKey(bare, "branches")), ["parent", "child"]);
  const rows = byKey(bare, "info").table.columns[0].values;
  assert.ok(!rows.includes("Source") && !rows.includes("Total branch length") && !rows.includes("Internal node labels"));
});

test("node attributes from R (support, intervals) join the node table; the tables are cached and read-only data", () => {
  const tree = parseNewick("((a:1,b:2):1,c:3);");
  const N = tree.N;
  const meta = { columns: new Map([["support", { kind: "num", num: Float64Array.from({ length: N }, (_, i) => (i === 3 ? 0.9 : NaN)) }], ["host", { kind: "cat", str: Array.from({ length: N }, () => "h") }], ["height", { kind: "range", lo: new Float64Array(N).fill(1), hi: new Float64Array(N).fill(2) }]]) };
  const t = treeTables(tree, meta, null);
  assert.deepEqual(names(byKey(t, "nodes")), ["node", "label", "type", "parent", "tips", "support", "host", "height (low)", "height (high)"]);
  const support = byKey(t, "nodes").table.columns.find((c) => c.name === "support").values;
  assert.equal(support.filter((x) => x != null).length, 1);
  assert.equal(treeTables(tree, meta, null), t, "cached per tree");
  assert.match(byKey(t, "info").table.columns[1].values.join("|"), /support, host, height/);
});

test("tree statistics use the loaded lengths and leave out branches without a length", () => {
  const tree = parseNewick("((a:1,b:2):0.5,(c,d:3):1,e:0);");
  const s = treeStats(tree);
  assert.deepEqual([s.tips, s.internal, s.branches, s.present, s.poly, s.maxKids], [5, 3, 7, 6, 1, 3]);
  assert.deepEqual([s.lengths.min, s.lengths.median, s.lengths.max, s.lengths.sum, s.lengths.zero], [0, 1, 3, 7.5, 1]);
  assert.equal(s.lengths.hist.counts.reduce((a, b) => a + b, 0), 6, "every present length falls in one bin");
  const len = byKey(treeTables(tree, null, null), "branches").table.columns[2].values;
  assert.equal(len.filter((x) => x == null).length, 1, "the missing length stays missing, not 1");
  // Reordering keeps which lengths are missing; display modes pass the loaded lengths separately.
  const { tree: lad } = reorderTree(tree, "left");
  assert.equal(treeStats(lad).present, 6);
  const loaded = Float32Array.from(tree.branch);
  tree.branch.fill(1);
  assert.equal(treeStats(tree, loaded).lengths.max, 3);
  // No lengths at all: no statistics, never invented ones; a single repeated length gives one bin.
  assert.equal(treeStats(parseNewick("((a,b),c);")).lengths, null);
  assert.deepEqual(treeStats(parseNewick("((a:2,b:2):2,c:2);")).lengths.hist.counts, [4]);
});
