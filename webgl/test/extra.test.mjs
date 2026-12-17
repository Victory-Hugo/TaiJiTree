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
import { buildExtra, planTracks } from "../src/extra.js";
import { GG_PT } from "../src/styles.js";

// widget.js registers itself on window when imported.
globalThis.window ??= globalThis;
const { decodePayload, decodeExtraData, decodeLayers } = await import("../src/widget.js");

const fixture = JSON.parse(readFileSync(new URL("./fixtures/extra.json", import.meta.url)));
const TAU = 2 * Math.PI;
const PT_PX = 96 / 72;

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

const hex = (rgba) => `#${[0, 1, 2].map((k) => rgba[k].toString(16).padStart(2, "0")).join("")}`.toUpperCase();
const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg}: ${a} vs ${b}`);
const close = (a, b, tol = 2) => [0, 2, 4].every((k) => Math.abs(parseInt(a.slice(1 + k, 3 + k), 16) - parseInt(b.slice(1 + k, 3 + k), 16)) <= tol);

// Polar bounds as radius range, centre angle in [0, 2pi) and angular span, so the wrap at +-pi does not matter.
const polarKey = (r0, r1, t0, t1) => ({ r0, r1, c: ((((t0 + t1) / 2) % TAU) + TAU) % TAU, span: t1 - t0 });

// Studio cell bounds in R space: linear (x, row + 1), dendrogram (row + 1, D - depth), polar (radius, theta = -phi).
function cellBounds(app, f, o, k, kind, D) {
  const xs = [];
  const ys = [];
  for (let i = o; i < o + k * 6; i++) {
    xs.push(f.pos[i * 2]);
    ys.push(f.pos[i * 2 + 1]);
  }
  if (kind === "polar") {
    const r = xs.map((x, i) => Math.hypot(x, ys[i]));
    let th = xs.map((x, i) => Math.atan2(-ys[i], x));
    const ref = th[0];
    th = th.map((t) => ref + ((((t - ref + Math.PI) % TAU) + TAU) % TAU) - Math.PI);
    return polarKey(Math.min(...r), Math.max(...r), Math.min(...th), Math.max(...th));
  }
  if (kind === "dendrogram") return { xmin: Math.min(...xs) + 1, xmax: Math.max(...xs) + 1, ymin: D - Math.max(...ys), ymax: D - Math.min(...ys) };
  return { xmin: Math.min(...xs), xmax: Math.max(...xs), ymin: Math.min(...ys) + 1, ymax: Math.max(...ys) + 1 };
}

// The tip each Studio cell belongs to: its centre against the tips' slots.
function tipOfCell(app, b, kind) {
  const { tree, lay, scene } = app;
  const best = (t) => {
    let at = -1;
    let d = Infinity;
    for (let v = 0; v < tree.n; v++) {
      if (lay.hidden[v]) continue;
      const p = kind === "polar" ? -scene.coords.phi[v] : lay.y[v] + 1;
      let e = Math.abs(p - t);
      if (kind === "polar") e = Math.min(e, Math.abs(e - TAU));
      if (e < d) {
        d = e;
        at = v;
      }
    }
    return labelOf(tree, at);
  };
  if (kind === "polar") return best(b.c > Math.PI ? b.c - TAU : b.c);
  return best(kind === "dendrogram" ? (b.xmin + b.xmax) / 2 : (b.ymin + b.ymax) / 2);
}

for (const [name, c] of Object.entries(fixture)) {
  test(`外围图层与 R 一致：${name}`, () => {
    const app = appOf(c);
    const kind = c.layout === "dendrogram" ? "dendrogram" : ["circular", "fan", "radial"].includes(c.layout) ? "polar" : "linear";
    const plan = planTracks(app);
    const D = plan.depth;
    for (const t of c.tracks) {
      const s = plan.tracks.get(t.track);
      near(s.r0, t.r0, 1e-5, `track ${t.track} r0`);
      near(s.r1, t.r1, 1e-5, `track ${t.track} r1`);
      if (t.limits) assert.deepEqual(s.limits, t.limits, `track ${t.track} limits`);
    }
    const built = buildExtra(app);
    const extras = app.layers.filter((l) => l.type.startsWith("extra_"));
    c.extra.forEach((ref, i) => {
      const layer = extras[i];
      const b = built.get(layer.id);
      assert.equal(b.error, undefined, `${ref.type} ${JSON.stringify(b.error)}`);
      assert.equal(b.track, ref.track);
      if (ref.points) {
        const g = b.group;
        assert.equal(g.count, ref.points.x.length, `${ref.type} point count`);
        const want = new Map();
        ref.points.x.forEach((x, j) => want.set(`${ref.points.label[j]}|${j}`, j));
        const used = new Set();
        for (let j = 0; j < g.count; j++) {
          let x = g.pos[j * 2];
          let y = g.pos[j * 2 + 1];
          if (kind === "polar") y = -y;
          else if (kind === "dendrogram") [x, y] = [x + 1, D - y];
          else y += 1;
          const hit = ref.points.x.findIndex((rx, q) => !used.has(q) && Math.abs(rx - x) < 1e-4 && Math.abs(ref.points.y[q] - y) < 1e-4);
          assert.ok(hit >= 0, `${ref.type} point ${j} at ${x},${y}`);
          used.add(hit);
          assert.ok(close(hex(g.rgba.subarray(j * 4)), ref.points.colour[hit].slice(0, 7).toUpperCase()), `${ref.type} colour ${hex(g.rgba.subarray(j * 4))} vs ${ref.points.colour[hit]}`);
          const px = g.scale ? g.scale[j] * g.px : g.px;
          near(px / (GG_PT * PT_PX), ref.points.size[hit], 1e-4, `${ref.type} size`);
        }
        return;
      }
      const f = b.fill;
      assert.equal(f.cells.length, ref.cells.label.length, `${ref.type} cell count`);
      const keyOf = (label, bounds) => `${label}|${Object.values(bounds).map((v) => v.toFixed(6)).join(",")}`;
      const want = new Map();
      ref.cells.label.forEach((label, j) => {
        const bounds = kind === "polar" ? polarKey(ref.cells.r0[j], ref.cells.r1[j], ref.cells.t0[j], ref.cells.t1[j]) : { xmin: ref.cells.xmin[j], xmax: ref.cells.xmax[j], ymin: ref.cells.ymin[j], ymax: ref.cells.ymax[j] };
        want.set(keyOf(label, bounds), ref.cells.fill[j]);
      });
      let o = 0;
      for (let q = 0; q < f.cells.length; q++) {
        const k = f.cells[q];
        const bounds = cellBounds(app, f, o, k, kind, D);
        const label = tipOfCell(app, bounds, kind);
        // Polar angles are recomputed from float32 vertices, so compare with a tolerance of 1e-5.
        const match = [...want.keys()].find((key) => {
          const [l, nums] = key.split("|");
          if (l !== label) return false;
          const v = nums.split(",").map(Number);
          return Object.entries(bounds).every(([name, x], z) => {
            const d = Math.abs(x - v[z]);
            return d < 1e-4 || (name === "c" && Math.abs(d - TAU) < 1e-4);
          });
        });
        assert.ok(match, `${ref.type} cell ${label} ${JSON.stringify(bounds)}`);
        const color = hex(f.rgba.subarray(o * 4));
        assert.ok(close(color, want.get(match).slice(0, 7).toUpperCase()), `${ref.type} ${label} fill ${color} vs ${want.get(match)}`);
        want.delete(match);
        o += k * 6;
      }
      if (ref.axis) assert.deepEqual(b.guide?.ticks.map((t) => t.label) ?? [], [].concat(ref.axis), `${ref.type} axis labels`);
    });
  });
}

test("映射色标不跨越带颜色映射的外围点图层合并（与 R 的新色标一致）", async () => {
  const { computeMappings } = await import("../src/mapping.js");
  const c = fixture.rectangular;
  const app = appOf(c);
  const tip = makeLayer("tip_points", { colorBy: { field: "clade", palette: null, naColor: null }, mapped: true });
  const node = makeLayer("tip_labels", { colorBy: { field: "clade", palette: null, naColor: null }, mapped: true });
  const point = makeLayer("extra_point", { value: "height", colorField: "clade" });
  app.layers = [treeLayer(), tip, node];
  assert.equal(computeMappings(app, false).legends.length, 1);
  app.layers = [treeLayer(), tip, point, node];
  assert.equal(computeMappings(app, false).legends.length, 2);
});
