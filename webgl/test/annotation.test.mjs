import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { parseNewick, idOf } from "../src/model.js";
import { parseTree, importedMeta } from "../src/treeimport.js";
import { ANNOTATION_FORMAT, annotationNames, formatAnnotation, rAnnotationName } from "../src/annotation.js";
import { textTargets } from "../src/texts.js";

const fixtures = join(dirname(fileURLToPath(import.meta.url)), "../../tests/testthat/fixtures/annotation");
const read = (name) => readFileSync(join(fixtures, name), "utf8");
const json = (name) => JSON.parse(read(name));

function targets(tree, params, scope = "all") {
  const meta = importedMeta(tree);
  const lay = { hidden: new Uint8Array(tree.N) };
  const { nodes, labels } = textTargets(tree, lay, meta, { scope, source: "annotation", ...ANNOTATION_FORMAT, ...params });
  return Object.fromEntries(Array.from(nodes, (u, i) => [idOf(tree, u), labels[i]]));
}

test("formatAnnotation follows the value cases shared with the R package", () => {
  for (const c of json("values.json")) {
    assert.equal(formatAnnotation(c.value, c.options), c.expected, JSON.stringify(c));
  }
});

test("the node texts of the shared annotated tree match the R package", () => {
  const spec = json("texts.json");
  const tree = parseTree(read(spec.tree)).tree;
  for (const c of spec.cases) {
    assert.deepEqual(targets(tree, { annotation: c.annotation, ...c.options }), c.expected, c.annotation);
  }
});

test("acceptance scenarios: HPD, custom brackets and posterior", () => {
  const tree = parseNewick("(a:1,b:1)[&height_95%_HPD={123.45678,234.56789},posterior=0.98765];");
  const root = idOf(tree, tree.root);
  assert.deepEqual(targets(tree, { annotation: "height_95%_HPD" }), { [root]: "[123.46, 234.57]" });
  assert.deepEqual(targets(tree, { annotation: "height_95%_HPD", digits: 1, left: "(", right: ")" }), { [root]: "(123.5, 234.6)" });
  assert.deepEqual(targets(tree, { annotation: "posterior" }), { [root]: "0.99" });
});

test("annotations are attached to the node they follow, with the endpoints in file order", () => {
  const tree = parseNewick("((A[&r=1]:[&b=2]1,[&c=3]B:1)[&d={9,1}]:1,C:1)[&e=5];");
  const attr = tree.attributes;
  const at = (key) => Object.fromEntries(attr[key].map((v, u) => [u, v]).filter(([, v]) => v != null));
  assert.deepEqual(at("r"), { 0: 1 });
  assert.deepEqual(at("b"), { 0: 2 });
  assert.deepEqual(at("c"), { 1: 3 });
  assert.deepEqual(at("d"), { [tree.n + 1]: [9, 1] });
  assert.deepEqual(at("e"), { [tree.n]: 5 });
});

test("values of every kind are parsed without a field whitelist", () => {
  const tree = parseNewick(`(a:1[&n=-1.5e-3,s="x,y {z}",q='it',t=true,m=NA,empty={},mix={1,"b",2.5e2},odd=0x10,custom_(name)%=7],b:1);`);
  const a = (key) => tree.attributes[key][0];
  assert.equal(a("n"), -0.0015);
  assert.equal(a("s"), "x,y {z}");
  assert.equal(a("q"), "it");
  assert.equal(a("t"), "true");
  assert.equal(tree.attributes.m, undefined);
  assert.deepEqual(a("empty"), []);
  assert.deepEqual(a("mix"), [1, "b", 250]);
  assert.equal(a("odd"), "0x10");
  assert.equal(a("custom_(name)%"), 7);
  assert.equal(tree.attributes.n[1], null);
});

test("annotations survive NEXUS translation and tip order", () => {
  const text = "#NEXUS\nBegin trees;\nTranslate 1 alpha, 2 beta, 3 gamma;\nTree t = [&R]((1:1,2:1)[&height_95%_HPD={1.5,2.5}]:1,3:1)[&height_95%_HPD={3.5,4.5}];\nEnd;";
  const tree = parseTree(text).tree;
  assert.deepEqual(targets(tree, { annotation: "height_95%_HPD" }), { 4: "[3.50, 4.50]", 5: "[1.50, 2.50]" });
});

test("nodes without the annotation and trees without annotations are skipped safely", () => {
  const tree = parseTree(read("beast.nwk")).tree;
  const texts = targets(tree, { annotation: "posterior" });
  assert.deepEqual(Object.keys(texts).sort(), ["6", "7"]);
  assert.deepEqual(targets(tree, { annotation: "missing" }), {});
  const plain = parseTree(read("plain.nwk")).tree;
  assert.equal(importedMeta(plain), null);
  assert.deepEqual(annotationNames(importedMeta(tree)).sort(), ["flag", "height", "height_95%_HPD", "note", "posterior", "rate"]);
  assert.deepEqual(annotationNames(null), []);
});

test("scope limits the annotated nodes", () => {
  const tree = parseTree(read("beast.nwk")).tree;
  assert.deepEqual(targets(tree, { annotation: "rate" }, "internal"), {});
  assert.deepEqual(targets(tree, { annotation: "rate" }, "tips"), { 1: "0.50", 2: "0.00" });
});

test("rAnnotationName writes the column treeio gives an annotation", () => {
  assert.equal(rAnnotationName("height_95%_HPD"), "height_0.95_HPD");
  assert.equal(rAnnotationName("length_range(x)"), "length_range_x");
  assert.equal(rAnnotationName("posterior"), "posterior");
});
