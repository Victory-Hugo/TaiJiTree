import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { App } from "../src/app.js";
import { treeFromPreorder } from "../src/model.js";
import { layoutY } from "../src/layout.js";
import { createScene } from "../src/scene.js";
import { makeLayer, treeLayer } from "../src/layers.js";
import { View } from "../src/view.js";
import { metaFromPayload } from "../src/meta.js";
import { restoreExtraData } from "../src/config.js";
import { buildExtra, planTracks } from "../src/extra.js";
import { violinBandwidth, violinDensity, violinQuantiles, violinWidths, saturate } from "../src/violin.js";

globalThis.window ??= globalThis;
const { decodePayload, decodeExtraData, decodeLayers } = await import("../src/widget.js");
const fixture = JSON.parse(readFileSync(new URL("./fixtures/violin.json", import.meta.url)));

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

for (const [name, c] of Object.entries(fixture)) {
  test(`外围小提琴图与 R 一致：${name}`, () => {
    const app = appOf(c);
    const built = buildExtra(app);
    const plan = planTracks(app);
    const extras = app.layers.filter((l) => l.type.startsWith("extra_"));
    assert.equal(extras.length, c.extra.length);
    extras.forEach((layer, i) => {
      const ref = c.extra[i];
      const b = built.get(layer.id);
      assert.ok(!b.error, JSON.stringify(b.error));
      const tr = c.tracks.find((t) => t.track === ref.track);
      assert.deepEqual(b.limits.map((x) => +x.toFixed(9)), tr.limits.map((x) => +x.toFixed(9)), `${name} limits ${i}`);
      const polys = b.fill.polys;
      const nodes = arr(ref.node);
      assert.equal(polys.length, nodes.length, `${name} ${i} violin count`);
      polys.forEach((pl, k) => {
        const rr = ref.rings[String(k + 1)] ?? ref.rings[k];
        const xs = arr(rr.x);
        const ys = arr(rr.y);
        assert.equal(pl.ring.length / 2, xs.length, `${name} ${i} ring size`);
        for (let j = 0; j < xs.length; j++) {
          const [x, y] = toR(c, pl.ring[j * 2], pl.ring[j * 2 + 1]);
          near(x, xs[j], 2e-3, `${name} ${i} ring x`);
          near(y, ys[j], 2e-3, `${name} ${i} ring y`);
        }
        const fill = arr(ref.fill)[k];
        sameColor(hexb(pl.rgba), fill, 4, `${name} ${i} fill`);
        assert.equal(Math.abs(pl.rgba[3] - chan(fill)[3]) <= 1, true, `${name} ${i} alpha`);
      });
      // Outline and quantile lines: segments equal up to 1e-3, outline closing the ring.
      const mine = [];
      for (const d of b.over) {
        for (let k = 0; k + 3 < d.verts.length; k += 4) {
          const [x0, y0] = toR(c, d.verts[k], d.verts[k + 1]);
          const [x1, y1] = toR(c, d.verts[k + 2], d.verts[k + 3]);
          if (Math.hypot(x1 - x0, y1 - y0) > 1e-4) mine.push([x0, y0, x1, y1]);
        }
      }
      const want = [];
      Object.values(ref.rings).forEach((rr) => {
        const xs = arr(rr.x);
        const ys = arr(rr.y);
        xs.forEach((_, j) => {
          const n = (j + 1) % xs.length;
          if (Math.hypot(xs[n] - xs[j], ys[n] - ys[j]) > 1e-4) want.push([xs[j], ys[j], xs[n], ys[n]]);
        });
      });
      for (const q of arr(ref.quantile)) if (Math.hypot(q.x1 - q.x0, q.y1 - q.y0) > 1e-4) want.push([q.x0, q.y0, q.x1, q.y1]);
      assert.equal(mine.length, want.length, `${name} ${i} segment count`);
      const left = want.slice();
      for (const m of mine) {
        const j = left.findIndex((w) => m.every((v, t) => Math.abs(v - w[t]) <= 2e-3) || (Math.abs(m[0] - w[2]) <= 2e-3 && Math.abs(m[1] - w[3]) <= 2e-3 && Math.abs(m[2] - w[0]) <= 2e-3 && Math.abs(m[3] - w[1]) <= 2e-3));
        assert.ok(j >= 0, `${name} ${i}: segment ${m} not in R`);
        left.splice(j, 1);
      }
    });
    // Density curves (R coordinates are identical to Studio's data space).
    if (c.layout !== "rectangular") return;
    const first = plan.entries[0].rec.curves;
    const want = c.extra[0].curves;
    let at = 0;
    for (const cv of first) {
      for (let j = 0; j < cv.y.length; j++, at++) {
        const r = want[at];
        near(cv.y[j], r.y, 1e-9, "curve y");
        near(cv.density[j], r.density, 1e-9, "curve density");
        near(cv.width[j], r.violinwidth, 1e-9, "curve width");
        assert.equal(cv.node + 1, r.node);
      }
    }
    assert.equal(at, want.length);
  });
}

test("分位线与 R 的 extra_violin_quantile_rows 一致", () => {
  const c = fixture.rectangular;
  const app = appOf(c);
  const plan = planTracks(app);
  const cvs = plan.entries[0].rec.curves;
  const probs = [0.25, 0.5, 0.75];
  const rows = c.extra[0].quantile_rows;
  let k = 0;
  for (const cv of cvs) {
    for (const q of violinQuantiles(cv.y, cv.density, probs)) near(q, rows[k++].y, 1e-9, `quantile of ${cv.node}`);
  }
  assert.equal(k, rows.length);
});

test("核密度：带宽、范围与面积归一", () => {
  const y = [1, 2, 2.5, 3, 7];
  near(violinBandwidth(y, "nrd0"), 0.9 * Math.min(2.4, 1 / 1.34) * 5 ** -0.2, 1e-12, "nrd0");
  assert.equal(violinBandwidth(y, 0.3), 0.3);
  assert.equal(violinBandwidth([4, 4, 4], "nrd0"), 0.9 * 4 * 3 ** -0.2);
  const d = violinDensity(y, { trim: true });
  assert.equal(d.y[0], 1);
  assert.equal(d.y.at(-1), 7);
  const wide = violinDensity(y, { trim: false, bw: 0.5 });
  near(wide.y[0], 1 - 1.5, 1e-12, "untrimmed lower end");
  let area = 0;
  for (let i = 1; i < wide.y.length; i++) area += ((wide.y[i] - wide.y[i - 1]) * (wide.density[i] + wide.density[i - 1])) / 2;
  near(area, 1, 5e-3, "integrates to one");
  const curves = [{ y: d.y, density: d.density, n: 5 }, { y: d.y, density: d.density.map((x) => x * 2), n: 10 }];
  violinWidths(curves, "area");
  near(Math.max(...curves[1].width), 1, 1e-12, "area max");
  violinWidths(curves, "count");
  near(Math.max(...curves[0].width), 0.25, 1e-12, "count scales by n");
  violinWidths(curves, "width");
  near(Math.max(...curves[0].width), 1, 1e-12, "width max");
  assert.deepEqual(saturate([0, 100, 255, 200], 0.5), [128, 178, 255, 200]);
  assert.deepEqual(saturate([10, 20, 30], 1), [10, 20, 30]);
});
