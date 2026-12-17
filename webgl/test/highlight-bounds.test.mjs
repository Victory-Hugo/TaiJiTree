import test from "node:test";
import assert from "node:assert/strict";
import { generate } from "../tools/trees.mjs";
import { parseNewick } from "../src/model.js";
import { layoutY } from "../src/layout.js";
import { createScene } from "../src/scene.js";
import { highlightPolygon, HIGHLIGHT_DEFAULTS } from "../src/annotations.js";

// Allowed margin around the clade: half a row above and below, 2% of the depth range to the right.
const ROW_PAD = 0.5;
const eps = 1e-6;

function setup(n, collapsedNodes = [], name = "rectangular") {
  const tree = parseNewick(generate("balanced", n, 3));
  const collapsed = new Uint8Array(tree.N);
  for (const v of collapsedNodes(tree)) collapsed[v] = 1;
  const lay = layoutY(tree, collapsed);
  return { tree, lay, scene: createScene(name, tree, lay) };
}

const rectOf = (s, node) => highlightPolygon(s.scene, s.tree, s.lay, { ...HIGHLIGHT_DEFAULTS, node }, "max").rect;

// Row and depth range a visible clade occupies, collapsed clades counted by their allocated rows and deepest tip.
function occupied({ tree, lay }, v) {
  const r = { lo: Infinity, hi: -Infinity, depth: -Infinity };
  const take = (u) => {
    const wedge = u >= tree.n && lay.collapsed[u] === 1;
    r.lo = Math.min(r.lo, wedge ? lay.start[u] : lay.y[u]);
    r.hi = Math.max(r.hi, wedge ? lay.start[u] + lay.alloc[u] - 1 : lay.y[u]);
    r.depth = Math.max(r.depth, wedge ? tree.maxX[u] : tree.x[u]);
  };
  for (let t = tree.tipLo[v]; t < tree.tipLo[v] + tree.tipCount[v]; t++) if (!lay.hidden[t]) take(t);
  for (let u = v; u < tree.intEnd[v]; u++) if (!lay.hidden[u]) take(u);
  return r;
}

function assertTight(s, v) {
  const [x0, x1, y0, y1] = rectOf(s, v);
  const o = occupied(s, v);
  assert.ok(Math.abs(y0 - (o.lo - ROW_PAD)) < eps, `node ${v} top ${y0} vs ${o.lo - ROW_PAD}`);
  assert.ok(Math.abs(y1 - (o.hi + ROW_PAD)) < eps, `node ${v} bottom ${y1} vs ${o.hi + ROW_PAD}`);
  assert.ok(x1 >= o.depth - eps && x1 - o.depth <= 0.05 * (s.tree.maxX[s.tree.root] || 1) + eps, `node ${v} right ${x1} vs depth ${o.depth}`);
  assert.ok(x0 <= s.tree.x[v] + eps);
}

const internals = (s, lo, hi) => {
  const out = [];
  for (let v = s.tree.n; v < s.tree.N; v++) if (!s.lay.hidden[v] && !s.lay.collapsed[v] && s.tree.tipCount[v] >= lo && s.tree.tipCount[v] <= hi) out.push(v);
  return out;
};

test("small and large subtrees stay within half a row of their tips", () => {
  const s = setup(600, () => []);
  for (const v of [...internals(s, 2, 4).slice(0, 20), ...internals(s, 200, 600)]) assertTight(s, v);
});

test("subtree at the bottom edge does not extend beyond the last row", () => {
  const s = setup(300, () => []);
  const last = internals(s, 2, 300).filter((v) => s.tree.tipLo[v] + s.tree.tipCount[v] === s.tree.n);
  for (const v of last) assert.ok(rectOf(s, v)[3] <= s.tree.n - 1 + ROW_PAD + eps);
});

test("collapsed clades count by their rows, not by a fraction of the whole tree", () => {
  const cover = (tree) => {
    const taken = new Uint8Array(tree.N);
    const out = [];
    for (let v = tree.n; v < tree.N; v++) {
      if (tree.tipCount[v] < 5 || tree.tipCount[v] > 12) continue;
      let nested = false;
      for (let u = v; u >= 0; u = tree.parent[u]) nested ||= taken[u] === 1;
      if (!nested) (taken[v] = 1), out.push(v);
    }
    return out;
  };
  const s = setup(300, cover);
  const hl = internals(s, 1, 300);
  assert.ok(hl.length > 0);
  for (const v of hl) assertTight(s, v);
});

test("collapse then expand restores the original highlight", () => {
  const open = setup(200, () => []);
  const v = internals(open, 30, 60)[0];
  const child = open.tree.firstChild[v];
  const folded = setup(200, () => (child >= open.tree.n ? [child] : []));
  assertTight(folded, v);
  assert.deepEqual(rectOf(setup(200, () => []), v), rectOf(open, v));
});

test("several highlights have independent, non-overlapping bounds for disjoint clades", () => {
  const s = setup(300, () => []);
  const [a, b] = internals(s, 20, 40).filter((v, i, all) => all.every((u) => u === v || s.tree.tipLo[u] >= s.tree.tipLo[v] + s.tree.tipCount[v] || s.tree.tipLo[v] >= s.tree.tipLo[u] + s.tree.tipCount[u]));
  const ra = rectOf(s, a);
  const rb = rectOf(s, b);
  assert.ok(ra[3] <= rb[2] + eps || rb[3] <= ra[2] + eps);
  assertTight(s, a);
  assertTight(s, b);
});

test("depth end stops at the deepest tip in rectangular and dendrogram layouts, and extend / extendto / expand act on it", () => {
  for (const name of ["rectangular", "dendrogram"]) {
    const s = setup(300, () => [], name);
    const swap = s.scene.swap === true;
    const spec = (extra = {}) => highlightPolygon(s.scene, s.tree, s.lay, { ...HIGHLIGHT_DEFAULTS, node: internals(s, 20, 40)[0], ...extra }, "max").rect;
    const v = internals(s, 20, 40)[0];
    const deepest = occupied(s, v).depth;
    const end = (r) => (swap ? r[3] : r[1]);
    assert.ok(Math.abs(end(spec()) - deepest) < eps, `${name}: default end ${end(spec())} vs deepest ${deepest}`);
    if (!swap) {
      assert.ok(Math.abs(end(spec({ extend: 0.3 })) - (deepest + 0.3)) < eps);
      assert.ok(Math.abs(end(spec({ extendto: deepest + 2 })) - (deepest + 2)) < eps);
    }
    assert.ok(Math.abs(end(spec({ expand: 0.4 })) - (deepest + 0.4)) < eps);
  }
});
