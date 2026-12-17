import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { App } from "../src/app.js";
import { treeFromPreorder, labelOf } from "../src/model.js";
import { layoutY } from "../src/layout.js";
import { createScene } from "../src/scene.js";
import { makeLayer, treeLayer } from "../src/layers.js";
import { View } from "../src/view.js";
import { metaFromPayload } from "../src/meta.js";
import { restoreExtraData } from "../src/config.js";
import { buildExtra, planTracks, ridgePlacement } from "../src/extra.js";
import { violinDensity, violinQuantiles } from "../src/violin.js";
import { ridgeShade } from "../src/ridge.js";

globalThis.window ??= globalThis;
const { decodePayload, decodeExtraData, decodeLayers } = await import("../src/widget.js");
const fixture = JSON.parse(readFileSync(new URL("./fixtures/ridge.json", import.meta.url)));

function appOf(c) {
  const tree = treeFromPreorder(decodePayload(c.payload));
  const collapsed = new Uint8Array(tree.N);
  const ids = new Set(c.collapse);
  for (let v = 0; v < tree.N; v++) if (ids.has(tree.nodeId[v])) collapsed[v] = 1;
  const lay = layoutY(tree, collapsed);
  const scene = createScene(c.layout, tree, lay, undefined, c.open_angle);
  const view = new View();
  view.resize(1000, 800);
  const app = Object.create(App.prototype);
  Object.assign(app, { tree, lay, collapsed, scene, view, layout: c.layout, built: new Map(), legends: [], legend: { titles: {} }, extraData: new Map(), layers: [] });
  app.meta = metaFromPayload(tree, c.meta);
  restoreExtraData(app, decodeExtraData(c.extra_data));
  app.layers = decodeLayers(tree, c.layers).map((l) => (l.type === "tree" ? treeLayer() : makeLayer(l.type, l.params, { id: l.id })));
  return app;
}

function toR(c, x, y) {
  if (c.layout === "rectangular" || c.layout === "slanted") return [x, y + 1];
  if (c.layout === "dendrogram") return [x + 1, c.depth - y];
  return [x, -y];
}
const hexb = (b) => `#${[0, 1, 2, 3].map((k) => Math.round(b[k]).toString(16).padStart(2, "0")).join("").toUpperCase()}`;
const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg}: ${a} vs ${b}`);
const chan = (h) => [1, 3, 5, 7].map((i) => parseInt(h.slice(i, i + 2), 16));
const sameColor = (a, b, tol, msg) => chan(a).forEach((v, i) => near(v, chan(b)[i], tol, `${msg} channel ${i}`));
const arr = (v) => [].concat(v ?? []);

// Segments drawn by a built ridge layer (GL lines and dashed 2D paths), in R coordinates.
function segmentsOf(c, b) {
  const out = [];
  const add = (x0, y0, x1, y1) => {
    const a = toR(c, x0, y0);
    const z = toR(c, x1, y1);
    if (Math.hypot(z[0] - a[0], z[1] - a[1]) > 1e-4) out.push([...a, ...z]);
  };
  for (const d of b.over) for (let k = 0; k + 3 < d.verts.length; k += 4) add(d.verts[k], d.verts[k + 1], d.verts[k + 2], d.verts[k + 3]);
  for (const p of b.paths ?? []) for (let k = 0; k + 3 < p.pts.length; k += 2) add(p.pts[k], p.pts[k + 1], p.pts[k + 2], p.pts[k + 3]);
  return out;
}

for (const [name, c] of Object.entries(fixture)) {
  if (c.layout === "ape") continue;
  test(`外围山脊图与 R 一致：${name}`, () => {
    const app = appOf(c);
    const built = buildExtra(app);
    const extras = app.layers.filter((l) => l.type.startsWith("extra_"));
    assert.equal(extras.length, c.extra.length);
    extras.forEach((layer, i) => {
      const ref = c.extra[i];
      const b = built.get(layer.id);
      assert.ok(!b.error, JSON.stringify(b.error));
      const tr = c.tracks.find((t) => t.track === ref.track);
      assert.deepEqual(b.limits.map((x) => +x.toFixed(9)), tr.limits.map((x) => +x.toFixed(9)), `${name} limits ${i}`);
      const polys = b.fill.polys;
      const rings = Object.values(ref.rings);
      assert.equal(polys.length, rings.length, `${name} ${i} polygon count`);
      polys.forEach((pl, k) => {
        const xs = arr(rings[k].x);
        const ys = arr(rings[k].y);
        assert.equal(pl.ring.length / 2, xs.length, `${name} ${i} ring ${k} size`);
        for (let j = 0; j < xs.length; j++) {
          const [x, y] = toR(c, pl.ring[j * 2], pl.ring[j * 2 + 1]);
          near(x, xs[j], 2e-3, `${name} ${i} ring ${k} x`);
          near(y, ys[j], 2e-3, `${name} ${i} ring ${k} y`);
        }
        // Continuous palettes are interpolated slightly differently (as for violins); fixed and discrete colours match exactly.
        sameColor(hexb(pl.rgba), arr(ref.fill)[k], layer.params.fillField === "score" ? 4 : 1, `${name} ${i} shade ${k}`);
      });
      const mine = segmentsOf(c, b);
      const want = arr(ref.segments).filter((q) => Math.hypot(q.x1 - q.x0, q.y1 - q.y0) > 1e-4).map((q) => [q.x0, q.y0, q.x1, q.y1]);
      assert.equal(mine.length, want.length, `${name} ${i} segment count`);
      const left = want.slice();
      for (const m of mine) {
        const j = left.findIndex((w) => m.every((v, t) => Math.abs(v - w[t]) <= 2e-3) || (Math.abs(m[0] - w[2]) <= 2e-3 && Math.abs(m[1] - w[3]) <= 2e-3 && Math.abs(m[2] - w[0]) <= 2e-3 && Math.abs(m[3] - w[1]) <= 2e-3));
        assert.ok(j >= 0, `${name} ${i}: segment ${m} not in R`);
        left.splice(j, 1);
      }
    });
  });
}

test("密度曲线与 R 逐点一致（含采样点数、预计算、trim、带宽）", () => {
  const c = fixture.rectangular;
  const plan = planTracks(appOf(c));
  plan.entries.forEach((e, i) => {
    const want = c.extra[i].curves;
    let at = 0;
    for (const cv of e.rec.curves) {
      for (let j = 0; j < cv.y.length; j++, at++) {
        const r = want[at];
        near(cv.y[j], r.y, 1e-8, "curve y");
        near(cv.density[j], r.density, 1e-8, "curve density");
        near(cv.width[j], r.violinwidth, 1e-8, "curve width");
        assert.equal(cv.node + 1, r.node);
      }
    }
    assert.equal(at, want.length);
  });
  assert.equal(plan.entries[0].rec.curves[0].y.length, 64);
  assert.equal(plan.entries[2].rec.curves[0].y.length, 40);
});

test("ape 布局：独立面板按树序排列，与 R 相同；每个末端节点一条山脊", () => {
  const c = fixture.ape;
  const app = appOf(c);
  assert.equal(ridgePlacement(app.layout, { placement: "auto" }), "panel");
  const built = buildExtra(app);
  app.layers.filter((l) => l.type === "extra_ridge").forEach((layer, i) => {
    const b = built.get(layer.id);
    assert.ok(!b.error, JSON.stringify(b.error));
    const labels = b.texts.map((t) => t.label);
    // Drawn from the bottom up in both: R lists the tips by increasing position.
    assert.deepEqual(labels, arr(c.extra[i].node).map((v) => c.labels[v - 1]), "tip order");
    assert.deepEqual(labels.slice().reverse(), labels.slice().sort((a, b) => Number(a.slice(1)) - Number(b.slice(1))), "tree order from the top");
    const ys = b.texts.map((t) => t.at[1]);
    for (let k = 1; k < ys.length; k++) assert.ok(ys[k] < ys[k - 1], "world y decreases upwards");
    assert.equal(b.fill.polys.length, Object.values(c.extra[i].rings).length);
  });
  assert.ok(Array.isArray(built.outer) && built.outer[2] > app.scene.geom.box[2], "the panel widens the fitted box");
});

test("渐变明度插值与 R 的 extra_ridge_shade 相同；KDE 采样点数可变且 128 点默认不变", () => {
  assert.deepEqual(ridgeShade([70, 130, 180], 1), [70, 130, 180]);
  assert.deepEqual(ridgeShade([70, 130, 180], 0), [181, 205, 225]);
  assert.deepEqual(ridgeShade([0, 0, 0, 128], 0.5), [77, 77, 77, 128]);
  const y = [1, 2, 2.5, 3, 7];
  const d = violinDensity(y);
  assert.equal(d.y.length, 128);
  assert.deepEqual(violinDensity(y, { points: 128 }), d);
  const d9 = violinDensity(y, { points: 9 });
  assert.equal(d9.y.length, 9);
  near(d9.density[4], d.density[Math.round((127 * 4) / 8)], 0.05, "same curve at fewer points");
  const q = violinQuantiles(d.y, d.density, [0.5]);
  assert.ok(q[0] > 2 && q[0] < 4);
});
