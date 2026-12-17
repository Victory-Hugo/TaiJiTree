import test from "node:test";
import assert from "node:assert/strict";
import { idOf } from "../src/model.js";
import { parseTree, importedMeta } from "../src/treeimport.js";
import { classifyValue, formatNumber, knownParameter, nodeInfo, nodeInfoText } from "../src/nodeinfo.js";

const BEAST = `#NEXUS
Begin trees;
Tree t = [&R] ((A[&rate=0.5,flag=true]:1.0,B[&rate=0.25,note="two words, one comma"]:2.0)[&posterior=0.98,height=1.5,height_95%_HPD={1.2,1.9},height_set={a,b,c},region=EU]:0.5,C[&rate=0.1]:3.0)[&height=3.25,height_95%_HPD={3.0,3.6}];
End;`;

function load(text) {
  const { tree } = parseTree(text);
  return { tree, meta: importedMeta(tree) };
}
const find = (rows, name) => rows.find((r) => (r.name ?? r.nameKey) === name);
const metaRow = (info, name) => Object.values(info.meta).flat().find((r) => r.name === name);

test("BEAST annotations are kept in full and typed per value", () => {
  const { tree, meta } = load(BEAST);
  const inner = tree.n; // first internal node in preorder is the root; its first child is next
  const root = tree.root;
  const mid = tree.firstChild[root];
  const info = nodeInfo(tree, meta, mid);
  assert.equal(metaRow(info, "posterior").type, "numeric");
  assert.equal(metaRow(info, "posterior").copy, "0.98");
  const hpd = metaRow(info, "height_95%_HPD");
  assert.equal(hpd.type, "range");
  assert.deepEqual([hpd.lo, hpd.hi], ["1.2", "1.9"]);
  assert.deepEqual(hpd.known, { base: "height", suffix: "95_hpd" });
  assert.equal(metaRow(info, "height_set").type, "set");
  assert.equal(metaRow(info, "height_set").items, 3);
  assert.equal(metaRow(info, "region").type, "string");
  assert.ok(inner >= 0);
  const rootInfo = nodeInfo(tree, meta, root);
  assert.equal(metaRow(rootInfo, "height").copy, "3.25");
  assert.equal(metaRow(rootInfo, "height_95%_HPD").hi, "3.6");
});

test("attributes absent at a node are listed as missing, never filled in", () => {
  const { tree, meta } = load(BEAST);
  const info = nodeInfo(tree, meta, 0);
  assert.ok(info.missing.some((r) => r.name === "posterior"));
  assert.equal(metaRow(info, "posterior"), undefined);
  assert.equal(metaRow(info, "flag").type, "boolean");
  assert.equal(metaRow(info, "flag").text, "true");
  const quoted = nodeInfo(tree, meta, 1);
  assert.equal(metaRow(quoted, "note").text, "two words, one comma");
});

test("original Newick comments stay available as a string attribute", () => {
  const { tree, meta } = load(BEAST);
  const info = nodeInfo(tree, meta, 0);
  const raw = metaRow(info, "newick_comments");
  assert.equal(raw.type, "set");
  assert.ok(raw.copy.includes("rate=0.5"));
});

test("NHX attributes and numeric support labels", () => {
  const { tree, meta } = load("((a:0.1,b:0.2)90:0.3[&&NHX:S=human:B=99:T=true],c:0.4);");
  const mid = tree.firstChild[tree.root];
  const info = nodeInfo(tree, meta, mid);
  assert.equal(find(info.basic, "node.support").copy, "90");
  assert.equal(metaRow(info, "S").type, "string");
  assert.equal(metaRow(info, "B").type, "numeric");
  assert.equal(metaRow(info, "T").type, "boolean");
  assert.equal(metaRow(info, "support"), undefined);
});

test("basic, topology and branch rows are exact and flagged by origin", () => {
  const { tree, meta } = load("((a:1,b:2)x:0.5,(c:3,(d:1,e:1):1):0.25)r;");
  const root = tree.root;
  const info = nodeInfo(tree, meta, root);
  assert.equal(find(info.topology, "node.parent").valueKey, "node.rootNode");
  assert.equal(find(info.topology, "node.children").copy, "2");
  assert.equal(find(info.topology, "node.tips").copy, "5");
  assert.equal(find(info.topology, "node.internalBelow").copy, "3");
  assert.equal(find(info.topology, "node.depth").copy, "0");
  assert.equal(find(info.branch, "node.branchLength").type, "missing");
  assert.equal(find(info.branch, "node.rootDistance").copy, "0");
  const e = 4; // tip e
  const einfo = nodeInfo(tree, meta, e);
  assert.equal(find(einfo.topology, "node.depth").copy, "3");
  assert.equal(find(einfo.topology, "node.children").copy, "0");
  assert.equal(find(einfo.branch, "node.branchLength").copy, "1");
  assert.equal(find(einfo.branch, "node.rootDistance").copy, "2.25");
  assert.equal(find(einfo.branch, "node.branchLength").origin, "file");
  assert.equal(find(einfo.branch, "node.rootDistance").origin, "derived");
  assert.equal(find(einfo.basic, "node.label").copy, "e");
  const mid = tree.firstChild[root];
  assert.equal(find(nodeInfo(tree, meta, mid).basic, "node.label").copy, "x");
});

test("branches without a length are reported missing and counted in the root distance note", () => {
  const { tree, meta } = load("((a:1,b)x:2,c:3);");
  const b = 1;
  const info = nodeInfo(tree, meta, b);
  assert.equal(find(info.branch, "node.branchLength").type, "missing");
  const dist = find(info.branch, "node.rootDistance");
  assert.equal(dist.copy, "2");
  assert.equal(dist.note, "node.rootDistancePartial");
  assert.equal(dist.noteParams.n, 1);
});

test("a tree without annotations has no metadata groups", () => {
  const { tree, meta } = load("((a:1,b:2):1,c:3);");
  assert.equal(meta, null);
  const info = nodeInfo(tree, meta, 0);
  assert.equal(Object.values(info.meta).flat().length, 0);
  assert.equal(info.missing.length, 0);
});

test("value classification and number formatting", () => {
  assert.equal(formatNumber(0.123456789), "0.123457");
  assert.equal(formatNumber(12), "12");
  assert.equal(formatNumber(1e-9), "1e-9");
  assert.equal(classifyValue("x", [1, 2]).type, "set");
  assert.equal(classifyValue("x", [1, 2], true).type, "range");
  assert.equal(classifyValue("rate_range", [0.1, 0.2]).type, "range");
  assert.equal(classifyValue("x", [1, 2, 3]).type, "set");
  assert.equal(classifyValue("x", null).type, "missing");
  assert.equal(classifyValue("x", NaN).type, "missing");
  assert.equal(classifyValue("x", "FALSE").type, "boolean");
  assert.deepEqual(knownParameter("height_95%_HPD"), { base: "height", suffix: "95_hpd" });
  assert.deepEqual(knownParameter("posterior"), { base: "posterior", suffix: "" });
  assert.equal(knownParameter("region"), null);
});

test("original node ids stay paired with their attributes", () => {
  const json = JSON.stringify({ taijitree_version: 1, order: "preorder", parent: [-1, 0, 1, 1, 0], branch: [null, 1, 1, 1, 1], label: ["", "", "A", "B", "C"], id: [50, 40, 30, 20, 10], attributes: { k: [0, 3, 1, 2, 4] } });
  const { tree } = parseTree(json, { format: "taijitree" });
  const meta = importedMeta(tree);
  for (let v = 0; v < tree.N; v++) {
    const info = nodeInfo(tree, meta, v);
    assert.equal(info.id, idOf(tree, v));
    assert.equal(find(info.basic, "node.id").origin, "file");
    assert.equal(metaRow(info, "k").copy, String(tree.attributes.k[v]));
  }
  assert.deepEqual(Array.from({ length: tree.N }, (_, v) => idOf(tree, v)).sort((a, b) => a - b), [10, 20, 30, 40, 50]);
});

test("all properties can be copied as text", () => {
  const { tree, meta } = load(BEAST);
  const info = nodeInfo(tree, meta, tree.firstChild[tree.root]);
  const text = nodeInfoText(info, (r) => r.name ?? r.nameKey, (r) => r.valueKey ?? r.copy);
  assert.match(text, /height_95%_HPD\t1\.2, 1\.9/);
  assert.match(text, /posterior\t0\.98/);
  assert.ok(!text.includes("flag"));
});

test("selecting a node of a 200k-tip tree reads its properties quickly", () => {
  const n = 200000;
  let s = "t0:1";
  const parts = Array.from({ length: n }, (_, i) => `t${i}:1`);
  s = `(${parts.slice(0, n / 2).join(",")},(${parts.slice(n / 2).join(",")})[&height=2.5,height_95%_HPD={2,3}]:1);`;
  const { tree } = parseTree(s);
  const meta = importedMeta(tree);
  const v = tree.parent[n - 1];
  const t0 = performance.now();
  const info = nodeInfo(tree, meta, v);
  const dt = performance.now() - t0;
  assert.equal(metaRow(info, "height").copy, "2.5");
  assert.equal(find(info.topology, "node.tips").copy, String(n / 2));
  assert.ok(dt < 50, `took ${dt} ms`);
});
