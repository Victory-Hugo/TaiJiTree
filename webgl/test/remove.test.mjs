import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parseNewick, labelOf, removeTips, removeClades, planRemoval, tipsOfClades } from "../src/model.js";

const cases = JSON.parse(readFileSync(new URL("./fixtures/remove.json", import.meta.url)));

const loadedOf = (t) => Float64Array.from(t.length64, (x) => (Number.isNaN(x) ? 1 : x));
const num = (x) => (Number.isNaN(x) ? "" : `:${Number(x.toPrecision(12))}`);

function canon(t, v = t.root) {
  const len = v === t.root ? "" : num(t.length64[v]);
  if (v < t.n) return `${labelOf(t, v)}${len}`;
  const kids = [];
  for (let c = t.firstChild[v]; c >= 0; c = t.nextSibling[c]) kids.push(canon(t, c));
  return `(${kids.join(",")})${labelOf(t, v)}${len}`;
}

const tipIndex = (tree, label) => [...Array(tree.n).keys()].find((v) => labelOf(tree, v) === label);

for (const c of cases) {
  test(`移除与 R 一致：${c.name} ${c.op}`, () => {
    const tree = parseNewick(c.input);
    const loaded = loadedOf(tree);
    let edited;
    if (c.node) edited = removeClades(tree, loaded, [].concat(c.node).map((x) => x - 1));
    else if (c.op === "remove_tip") edited = removeTips(tree, loaded, new Set([].concat(c.tips).map((l) => tipIndex(tree, l))));
    else {
      const nodes = c.tips.map((set) => {
        const ids = [].concat(set).map((l) => tipIndex(tree, l));
        let v = ids[0];
        const inside = (u) => ids.every((i) => i >= tree.tipLo[u] && i < tree.tipLo[u] + tree.tipCount[u]);
        while (!inside(v)) v = tree.parent[v];
        return v;
      });
      edited = removeClades(tree, loaded, nodes);
    }
    const want = parseNewick(c.expected);
    assert.equal(canon(edited.tree), canon(want));
    assert.deepEqual(Array.from(edited.from, (x) => x + 1), [].concat(c.from));
  });
}

test("移除的错误分支", () => {
  const t = parseNewick("((a:1,b:1)X:1,(c:1,d:1)Y:1)R;");
  const l = loadedOf(t);
  assert.throws(() => removeClades(t, l, [t.root]), { code: "removeRoot" });
  assert.throws(() => removeClades(t, l, [0]), { code: "removeTipNode" });
  assert.throws(() => removeClades(t, l, [99]), { code: "removeRange" });
  assert.throws(() => removeClades(t, l, []), { code: "removeNone" });
  assert.throws(() => removeTips(t, l, new Set([0, 1, 2])), { code: "removeAll" });
  assert.throws(() => removeTips(t, l, new Set([0, 1, 2, 3])), { code: "removeAll" });
  assert.throws(() => removeTips(t, l, new Set()), { code: "removeNone" });
  const plan = planRemoval(t, new Set([0, 2]));
  assert.equal(plan.remaining, 2);
  assert.equal(plan.merged, 2);
  assert.equal(tipsOfClades(t, [5, 5]).size, 2);
});
