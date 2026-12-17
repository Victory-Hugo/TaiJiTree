import { test } from "node:test";
import assert from "node:assert/strict";
import { parseNewick, reorderTree, rerootTree, extractSubtree, labelOf, treeFromPreorder } from "../src/model.js";
import { parseTree } from "../src/treeimport.js";
import { treeToText, exactLength, droppedAttributes, quoteLabel, TREE_EXPORT_FORMATS } from "../src/treeexport.js";
import { generate } from "../tools/trees.mjs";

// Nested representation independent of node numbering and sibling order: the clades as sorted strings with lengths.
function canon(tree, length = (v) => (Number.isFinite(tree.length64[v]) ? tree.length64[v] : null)) {
  const text = (v) => {
    const l = v === tree.root ? tree.rootEdge : length(v);
    const suffix = l == null ? "" : `:${l}`;
    if (v < tree.n) return `${JSON.stringify(labelOf(tree, v))}${suffix}`;
    const kids = [];
    for (let c = tree.firstChild[v]; c >= 0; c = tree.nextSibling[c]) kids.push(text(c));
    return `(${kids.sort().join(",")})${JSON.stringify(labelOf(tree, v))}${suffix}`;
  };
  return text(tree.root);
}
// Node has no DOM parser; the phyloXML written here is a strict, flat subset that this reader covers.
function parsePhyloxml(text) {
  const parent = [], branch = [], label = [], stack = [];
  const re = /<clade>|<\/clade>|<name>([^<]*)<\/name>|<branch_length>([^<]*)<\/branch_length>/g;
  const unescape = (s) => s.replaceAll("&quot;", '"').replaceAll("&gt;", ">").replaceAll("&lt;", "<").replaceAll("&amp;", "&");
  for (const m of text.matchAll(re)) {
    if (m[0] === "<clade>") {
      parent.push(stack.length ? stack.at(-1) : -1);
      branch.push(null);
      label.push("");
      stack.push(parent.length - 1);
    } else if (m[0] === "</clade>") stack.pop();
    else if (m[1] !== undefined) label[stack.at(-1)] = unescape(m[1]);
    else branch[stack.at(-1)] = Number(m[2]);
  }
  const tree = treeFromPreorder({ parent, branch, label });
  tree.rootEdge = Number.isFinite(branch[0]) && branch[0] > 0 ? branch[0] : null;
  return tree;
}
const roundTrip = (tree, format, opts) => {
  const text = treeToText(tree, format, opts);
  return format === "phyloxml" ? parsePhyloxml(text) : parseTree(text, { format }).tree;
};
const exact = (tree) => ({ length: exactLength(tree) });

const SOURCE = "((a:1.123456789012345,'b c':2,'x''y':0.1)n1:0.5,(e:1e-10,f)95:2,(g,h:0.3):1)root:0.7;";

test("every format reads back to the same topology, names and lengths", () => {
  const tree = parseNewick(SOURCE);
  for (const format of TREE_EXPORT_FORMATS) {
    const back = roundTrip(tree, format, exact(tree));
    assert.equal(back.n, tree.n, format);
    assert.equal(back.N, tree.N, format);
    assert.equal(canon(back), canon(tree), format);
    assert.equal(back.rootEdge, tree.rootEdge, format);
  }
});

test("original lengths keep all digits; labels with spaces and quotes are not altered", () => {
  const tree = parseNewick(SOURCE);
  const text = treeToText(tree, "newick", exact(tree));
  assert.ok(text.includes(":1.123456789012345"));
  assert.ok(text.includes("'b c'") && text.includes("'x''y'"));
  assert.ok(treeToText(tree, "phyloxml", exact(tree)).includes("<name>b c</name>"));
  assert.ok(treeToText(tree, "nexus", exact(tree)).includes("'x''y'"));
});

test("branches without a length stay without one", () => {
  const tree = parseNewick("((a,b),(c:1,d));");
  const text = treeToText(tree, "newick", exact(tree));
  assert.equal(text, "((a,b),(c:1,d));\n");
  const xml = treeToText(tree, "phyloxml", exact(tree));
  assert.equal((xml.match(/<branch_length>/g) ?? []).length, 1);
});

test("single-precision lengths are written with the shortest text that reads back", () => {
  const tree = parseNewick("(a:0.1,b:2.5,c:1234.5678);");
  const text = treeToText(tree, "newick", { length: (v) => tree.branch[v], single: true });
  const back = parseNewick(text);
  assert.equal(text, "(a:0.1,b:2.5,c:1234.5677);\n");
  for (let v = 0; v < tree.n; v++) assert.equal(Math.fround(back.length64[v]), tree.branch[v]);
});

test("display order and rotations do not change the exported tree", () => {
  const tree = parseNewick("(((a,b),c),((d,e),(f,g)));");
  const base = treeToText(tree, "newick", exact(tree));
  const ladder = reorderTree(tree, "right").tree;
  assert.equal(treeToText(ladder, "newick", exact(ladder)), base);
  tree.rot = new Int32Array(tree.N).fill(1);
  const rotatedTree = reorderTree(tree, "left").tree;
  assert.equal(treeToText(rotatedTree, "newick", exact(rotatedTree)), base);
});

test("a re-rooted tree has the same unrooted topology and the same pairwise distances", () => {
  const tree = parseNewick("((a:1,b:2):0.5,(c:3,(d:1,e:1):0.5):0.5);");
  const loaded = Float64Array.from(tree.branch);
  const target = tree.firstChild[tree.root];
  const out = rerootTree(tree, loaded, target, { branch: true, position: 0.5 });
  const back = roundTrip(out.tree, "newick", { length: (v) => out.loaded[v], single: true });
  assert.equal(back.n, tree.n);
  const dist = (t, length) => {
    const depth = new Float64Array(t.N);
    const order = [t.root];
    for (let i = 0; i < order.length; i++) for (let c = t.firstChild[order[i]]; c >= 0; c = t.nextSibling[c]) { depth[c] = depth[order[i]] + length(c); order.push(c); }
    const pairs = {};
    for (let i = 0; i < t.n; i++) for (let j = i + 1; j < t.n; j++) {
      const up = new Set();
      for (let u = i; u >= 0; u = t.parent[u]) up.add(u);
      let m = j;
      while (!up.has(m)) m = t.parent[m];
      pairs[[labelOf(t, i), labelOf(t, j)].sort().join("|")] = +(depth[i] + depth[j] - 2 * depth[m]).toFixed(6);
    }
    return pairs;
  };
  assert.deepEqual(dist(back, (v) => back.length64[v]), dist(tree, (v) => tree.length64[v]));
});

test("a subtree is exported on its own", () => {
  const tree = parseNewick("((a:1,b:2)x:0.5,(c:3,d:1)y:0.5)r;");
  const node = [...Array(tree.N).keys()].find((v) => v >= tree.n && labelOf(tree, v) === "y");
  const sub = extractSubtree(tree, Float64Array.from(tree.branch), node);
  assert.equal(treeToText(sub.tree, "newick", { length: (v) => sub.loaded[v], single: true }), "(c:3,d:1)y;\n");
});

test("annotations: phyloXML writes scalar properties, Newick and NEXUS report them as not written", () => {
  const tree = parseNewick("((a:1,b:2)90:0.5,(c:3,d:1)[&rate=0.5,site=\"x y\"]:0.5);");
  assert.deepEqual(droppedAttributes(tree, "newick").sort(), ["rate", "site"]);
  assert.deepEqual(droppedAttributes(tree, "nexus").sort(), ["rate", "site"]);
  assert.deepEqual(droppedAttributes(tree, "phyloxml"), []);
  const xml = treeToText(tree, "phyloxml", exact(tree));
  assert.ok(xml.includes('<property ref="taijitree:rate" datatype="xsd:double" applies_to="node">0.5</property>'));
  assert.ok(xml.includes('datatype="xsd:string" applies_to="node">x y</property>'));
  assert.ok(!xml.includes("taijitree:support"));
});

test("large trees keep their size and the exported text parses back to the same tree", () => {
  const nwk = generate("random", 20000, 7);
  const tree = parseNewick(nwk);
  for (const format of TREE_EXPORT_FORMATS) {
    const t0 = performance.now();
    const text = treeToText(tree, format, exact(tree));
    const ms = performance.now() - t0;
    assert.ok(ms < 5000, `${format} ${ms}`);
    const back = format === "phyloxml" ? parsePhyloxml(text) : parseTree(text, { format }).tree;
    assert.equal(back.n, tree.n);
    assert.equal(canon(back), canon(tree));
  }
});

test("quoting rules", () => {
  assert.equal(quoteLabel("a_b"), "a_b");
  assert.equal(quoteLabel("a b"), "'a b'");
  assert.equal(quoteLabel("a-b"), "a-b");
  assert.equal(quoteLabel("a-b", true), "'a-b'");
  assert.equal(quoteLabel("it's"), "'it''s'");
});

test("files written by R's taijiwrite_tree() are identical to Studio's", async () => {
  const { readFileSync } = await import("node:fs");
  const dir = new URL("./fixtures/treefiles/", import.meta.url);
  const tree = parseNewick("((a:1.5,b:2.25)n1:0.5,(c:1,d:1,e:0.75)95:2,(g:1,h:0.3):1)R:0.2;");
  const node = [...Array(tree.N).keys()].find((v) => v >= tree.n && labelOf(tree, v) === "95");
  const edited = rerootTree(tree, Float64Array.from(tree.branch), node, { branch: true, position: 0.25 });
  const ext = { newick: "nwk", nexus: "nex", phyloxml: "xml" };
  for (const format of TREE_EXPORT_FORMATS) {
    const original = readFileSync(new URL(`r-original.${ext[format]}`, dir), "utf8");
    const current = readFileSync(new URL(`r-current.${ext[format]}`, dir), "utf8");
    assert.equal(treeToText(tree, format, exact(tree)), original, `${format} original`);
    assert.equal(treeToText(edited.tree, format, { length: (v) => edited.loaded[v], single: true }), current, `${format} current`);
  }
});
