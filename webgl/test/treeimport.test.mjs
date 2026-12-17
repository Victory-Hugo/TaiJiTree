import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { parseNewick, labelOf } from "../src/model.js";
import { parseTree, detectTreeFormat, importedMeta } from "../src/treeimport.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "../..");
const extdata = join(root, "inst/extdata");
for (const [key, count] of [["codeml", 15], ["life", 1500], ["bacteria", 1200], ["virus", 1610]]) {
  test(`${key}: published example topology, names and lengths match direct Newick parsing`, () => {
    const text = readFileSync(join(extdata, `${key}_tree.nwk`), "utf8");
    const imported = parseTree(text, { name: `${key}_tree.nwk` }).tree;
    const baseline = parseNewick(text);
    assert.equal(imported.n, count);
    assert.deepEqual(Array.from(imported.parent), Array.from(baseline.parent));
    assert.deepEqual(Array.from(imported.branch), Array.from(baseline.branch));
    assert.deepEqual(Array.from({ length: imported.n }, (_, i) => labelOf(imported, i)), Array.from({ length: baseline.n }, (_, i) => labelOf(baseline, i)));
    assert.ok(Array.from({ length: imported.n }, (_, i) => labelOf(imported, i)).every(s => !s.endsWith("'")));
  });
}

test("NEXUS translation and tree selection preserve topology, lengths and translated labels", () => {
  const text = `#NEXUS\nBegin trees;\nTranslate 1 'alpha A', 2 beta, 3 gamma;\nTree first = [&R]((1:0.1,2:0.2)91:0.3,3:0.4);\nTree second = [&R](1:0.5,(2:0.6,3:0.7):0.8);\nEnd;`;
  const first = parseTree(text).tree;
  const second = parseTree(text, { treeIndex: 1 }).tree;
  assert.deepEqual(Array.from({ length: 3 }, (_, i) => labelOf(first, i)), ["alpha A", "beta", "gamma"]);
  assert.ok(first.attributes.support.includes(91));
  assert.ok(Array.from(first.branch).some(x => Math.abs(x - 0.3) < 1e-6));
  assert.notDeepEqual(Array.from(first.parent), Array.from(second.parent));
  assert.throws(() => parseTree(text, { treeIndex: 2 }), /index/);
});

test("NHX and BEAST annotations survive parsing with branch lengths", () => {
  const text = "(a[&&NHX:S=human:B=99]:0.1,b:0.2)[&height=4.5,height_95%_HPD={4,5}]:0.3;";
  const tree = parseTree(text).tree;
  assert.equal(tree.attributes.S[0], "human");
  assert.equal(tree.attributes.B[0], 99);
  assert.equal(tree.attributes.height[tree.root], 4.5);
  assert.deepEqual(tree.attributes["height_95%_HPD"][tree.root], [4, 5]);
  assert.equal(importedMeta(tree).columns.get("B").num[0], 99);
  assert.ok(Math.abs(tree.rootEdge - 0.3) < 1e-6);
});

test("PHYLIP trees and jplace keep ancillary placement fields", () => {
  const phy = parseTree(readFileSync(join(root, "webgl/test/fixtures/phylip-trees.phy"), "utf8"), { name: "phylip-trees.phy" }).tree;
  assert.equal(phy.n, 2);
  const jplace = JSON.stringify({ tree: "(a:1{1},b:2{2});", placements: [{ p: [[1, -1, 0.5, 0, 0]], n: [["a", 1]] }], fields: ["edge_num", "likelihood", "like_weight_ratio", "distal_length", "pendant_length"] });
  const placed = parseTree(jplace, { name: "one.jplace" }).tree;
  assert.equal(placed.attributes.jplace_edge[0], 1);
  assert.equal(placed.importExtra.placements.length, 1);
});

test("Nextstrain and Taijitree JSON retain structured node metadata", () => {
  const root = { name: "root", node_attrs: { div: 0, country: { value: "A" } }, children: [
    { name: "a", node_attrs: { div: 0.1, country: { value: "B", confidence: { B: 0.9 } } } },
    { name: "b", node_attrs: { div: 0.2 } },
  ] };
  const tree = parseTree(JSON.stringify({ tree: root, meta: {} })).tree;
  assert.equal(tree.attributes.country[0], "B");
  assert.equal(tree.attributes.country_details[0].confidence.B, 0.9);
  assert.throws(() => parseTree(JSON.stringify({ taijitree_version: 1, parent: [-1, 3], branch: [null, 1], label: ["r", "a"] })), /parent/);
  assert.throws(() => parseTree(JSON.stringify({ taijitree_version: 2, parent: [-1, 0], branch: [null, 1], label: ["r", "a"] })), /version/);
  assert.throws(() => parseTree(JSON.stringify({ taijitree_version: 1, parent: [-1, 0], branch: [null, 1], label: ["r", "a"], attributes: { x: [1] } })), /attribute array/);
});

test("invalid and ambiguous files fail without fabricating a tree", () => {
  assert.throws(() => parseTree("(a:bad,b:1);"), /branch length/);
  assert.throws(() => parseTree("(a,b);(c,d);"), /Multiple trees/);
  assert.throws(() => detectTreeFormat("{\"unknown\":1}"), /Unknown JSON/);
  assert.throws(() => detectTreeFormat("analysis summary", "run.iqtree"), /requires R/);
});

const source = join(extdata, "virus_tree.nwk");
test("source fixtures are installed for offline import", () => assert.ok(existsSync(source)));
