import test from "node:test";
import assert from "node:assert/strict";
import { generate, treeTypes } from "../tools/trees.mjs";
import { parseNewick } from "../src/model.js";
import { layoutY } from "../src/layout.js";
import { createRadialScene } from "../src/radial.js";
import { createRadialScene as reference } from "./support/radial-reference.mjs";
import { seeded, makeView } from "./helpers.mjs";

const same = (a, b, what) => {
  assert.equal(a.length, b.length, `${what} length`);
  assert.ok(Buffer.from(a.buffer, a.byteOffset, a.byteLength).equals(Buffer.from(b.buffer, b.byteOffset, b.byteLength)), `${what} differs`);
};

for (const type of treeTypes) {
  test(`polar scene matches the reference: ${type}`, () => {
    const tree = parseNewick(generate(type, 600, 4));
    for (const kind of ["circular", "fan", "radial", "ape", "inward_circular"]) {
      for (const p of [0, 0.05, 0.4]) {
        const rnd = seeded(7);
        const collapsed = new Uint8Array(tree.N);
        for (let v = tree.n; v < tree.N; v++) if (v !== tree.root && rnd() < p) collapsed[v] = 1;
        const lay = layoutY(tree, collapsed);
        const a = createRadialScene(kind, tree, lay, 15, null, true);
        const b = reference(kind, tree, lay, 15, null);
        for (const k of ["seg", "ids", "cellStart", "minY", "maxY", "cellX0", "cellX1", "level"]) same(a.geom[k], b.geom[k], `${kind} ${k}`);
        for (const k of ["seg", "ids", "lc"]) same(a.geom.ghost[k], b.geom.ghost[k], `${kind} ghost ${k}`);
        for (const k of ["x", "y", "phi"]) same(a.coords[k], b.coords[k], `${kind} coords ${k}`);
        assert.equal(a.geom.count, b.geom.count);
        assert.equal(a.index, null);
        const view = makeView(800, 600, 40, 40, 0, 0);
        for (const [px, py] of [[400, 300], [200, 150], [650, 420], [10, 10]]) assert.equal(a.pick(view, px, py, 8), b.pick(view, px, py, 8));
        assert.deepEqual(a.tipsInView(view, 1e9), b.tipsInView(view, 1e9));
        same(a.index.ids, b.index.ids, `${kind} grid`);
      }
    }
  });
}
