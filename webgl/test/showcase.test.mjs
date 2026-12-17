import test from "node:test";
import assert from "node:assert/strict";
import { showcaseData, SHOWCASE_TIPS } from "../src/showcase.js";
import { parseNewick } from "../src/model.js";
import { tableFromText } from "../src/meta.js";

const KEYS = ["tips", "composition", "assay", "expression"];

test("默认展示树：500 个 tip，四张互不相同的外围图层数据表，且可复现", () => {
  const d = showcaseData();
  const tree = parseNewick(d.newick);
  assert.equal(tree.n, SHOWCASE_TIPS);
  const tables = KEYS.map((k) => tableFromText(d[k], `${k}.csv`));
  const names = tables.flatMap((t) => t.columns.map((c) => c.name));
  assert.equal(new Set(d.newick).size > 3, true);
  assert.ok(names.includes("lineage") && names.includes("node_class") && names.includes("expression"));
  assert.equal(tables[0].nrow, tree.N);
  assert.equal(tables[2].nrow, SHOWCASE_TIPS * 8);
  assert.equal(tables[3].nrow, SHOWCASE_TIPS * 24);
  assert.equal(new Set(tables.map((t) => d[KEYS[tables.indexOf(t)]])).size, 4);
  assert.equal(showcaseData().expression, d.expression);
  const lineage = tables[0].columns.find((c) => c.name === "lineage").values;
  assert.ok(new Set(lineage).size >= 5);
  const groups = new Map();
  for (let v = 0; v < tree.n; v++) groups.set(lineage[v], [...(groups.get(lineage[v]) || []), v]);
  for (const [name, tips] of groups) {
    assert.ok(name);
    const anc = (v) => { const a = new Set(); for (; v >= 0; v = tree.parent[v]) a.add(v); return a; };
    let mrca = anc(tips[0]);
    for (const v of tips.slice(1)) { const b = anc(v); mrca = new Set([...mrca].filter((x) => b.has(x))); }
    const top = [...mrca][0];
    const inside = new Set();
    const stack = [top];
    while (stack.length) { const u = stack.pop(); if (u < tree.n) inside.add(u); for (let c = tree.firstChild[u]; c >= 0; c = tree.nextSibling[c]) stack.push(c); }
    assert.equal(inside.size, tips.length, `${name} 为单系`);
  }
});
