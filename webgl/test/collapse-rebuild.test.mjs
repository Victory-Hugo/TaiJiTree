import test from "node:test";
import assert from "node:assert/strict";
import { generate, treeTypes } from "../tools/trees.mjs";
import { parseNewick } from "../src/model.js";
import { layoutY } from "../src/layout.js";
import { buildGeometry, buildRefGeometry, fillRows, HIDDEN_Y } from "../src/geometry.js";
import { layoutY as layoutRef } from "./support/layout-reference.mjs";
import { buildGeometry as geometryRef } from "./support/geometry-reference.mjs";
import { seeded } from "./helpers.mjs";

// Random collapse sets: every internal node is collapsed with probability p (nested collapses included).
function collapseSet(tree, p, seed) {
  const rnd = seeded(seed);
  const collapsed = new Uint8Array(tree.N);
  for (let v = tree.n; v < tree.N; v++) if (v !== tree.root && rnd() < p) collapsed[v] = 1;
  return collapsed;
}

const same = (a, b, what) => {
  assert.equal(a.length, b.length, `${what} length`);
  assert.ok(Buffer.from(a.buffer, a.byteOffset, a.byteLength).equals(Buffer.from(b.buffer, b.byteOffset, b.byteLength)), `${what} differs`);
};

for (const type of treeTypes) {
  for (const n of [40, 700]) {
    test(`layout and geometry match the reference: ${type} ${n}`, () => {
      const tree = parseNewick(generate(type, n, 3));
      for (const [p, seed] of [[0, 1], [0.02, 2], [0.15, 3], [0.6, 4]]) {
        const collapsed = collapseSet(tree, p, seed);
        for (const height of [{ rel: 1 }, { rows: 2 }, { rel: 0.3 }]) {
          const a = layoutY(tree, collapsed, height);
          const b = layoutRef(tree, collapsed, height);
          for (const k of ["y", "hidden", "collapsed", "start", "alloc"]) same(a[k], b[k], `layout ${k}`);
          assert.equal(a.rows, b.rows);
          for (const [slanted, curvature] of [[false, 0], [true, 0], [false, 0.5]]) {
            const g = buildGeometry(tree, a, slanted, curvature);
            const r = geometryRef(tree, b, slanted, curvature);
            for (const k of ["seg", "ids", "cellStart", "minY", "maxY"]) same(g[k], r[k], `geometry ${k}`);
            for (const k of ["seg", "ids", "lc", "cellStart", "minY", "maxY"]) same(g.ghost[k], r.ghost[k], `ghost ${k}`);
            assert.deepEqual([g.count, g.levels, g.bins, g.rows, g.maxX, g.ghost.count], [r.count, r.levels, r.bins, r.rows, r.maxX, r.ghost.count]);
          }
        }
      }
    });
  }
}

// The segments a reference geometry draws once its rows are filled from a layout: those without an end at HIDDEN_Y.
function decoded(g, withLc) {
  const out = [];
  const { cellStart, bins } = g;
  const cellOfSlot = new Int32Array(g.count);
  for (let c = 0; c < cellStart.length - 1; c++) for (let i = cellStart[c]; i < cellStart[c + 1]; i++) cellOfSlot[i] = c;
  for (let i = 0; i < g.count; i++) {
    const y0 = g.seg[i * 4 + 1];
    const y1 = g.seg[i * 4 + 3];
    if (y0 > HIDDEN_Y / 10 || y1 > HIDDEN_Y / 10) continue;
    out.push(`${g.ids[i * 2]}|${withLc ? g.lc[i * 2] : Math.floor(cellOfSlot[i] / bins)}|${g.seg[i * 4]}|${y0}|${g.seg[i * 4 + 2]}|${y1}`);
  }
  return out.sort();
}
const listed = (g, withLc) => {
  const out = [];
  const { cellStart, bins } = g;
  const cellOfSlot = new Int32Array(g.count);
  for (let c = 0; c < cellStart.length - 1; c++) for (let i = cellStart[c]; i < cellStart[c + 1]; i++) cellOfSlot[i] = c;
  for (let i = 0; i < g.count; i++) out.push(`${g.ids[i * 2]}|${withLc ? g.lc[i * 2] : Math.floor(cellOfSlot[i] / bins)}|${g.seg[i * 4]}|${g.seg[i * 4 + 1]}|${g.seg[i * 4 + 2]}|${g.seg[i * 4 + 3]}`);
  return out.sort();
};

for (const type of treeTypes) {
  test(`collapse-independent geometry draws the same segments: ${type}`, () => {
    const tree = parseNewick(generate(type, 500, 5));
    const lay0 = layoutY(tree, new Uint8Array(tree.N));
    const ref = buildRefGeometry(tree, lay0);
    assert.ok(ref.yref);
    for (const [p, seed] of [[0, 1], [0.03, 2], [0.2, 3], [0.7, 4], [0, 5]]) {
      const collapsed = collapseSet(tree, p, seed);
      const lay = layoutY(tree, collapsed);
      fillRows(ref, lay);
      const classic = buildGeometry(tree, lay);
      assert.deepEqual(decoded(ref, false), listed(classic, false), `segments p=${p}`);
      assert.deepEqual(decoded(ref.ghost, true), listed(classic.ghost, true), `ghosts p=${p}`);
      // The culling ranges of every cell cover exactly the rows of its drawn segments.
      const { cellStart, minY, maxY, seg } = ref;
      for (let c = 0; c < minY.length; c++) {
        let lo = Infinity;
        let hi = -Infinity;
        for (let i = cellStart[c]; i < cellStart[c + 1]; i++) {
          const a = seg[i * 4 + 1];
          const b = seg[i * 4 + 3];
          if (a > HIDDEN_Y / 10 || b > HIDDEN_Y / 10) continue;
          lo = Math.min(lo, a, b);
          hi = Math.max(hi, a, b);
        }
        assert.equal(minY[c], lo);
        assert.equal(maxY[c], hi);
      }
    }
  });
}
