import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { App } from "../src/app.js";
import { treeFromPreorder, parseNewick } from "../src/model.js";
import { layoutY } from "../src/layout.js";
import { createScene } from "../src/scene.js";
import { makeLayer, treeLayer } from "../src/layers.js";
import { View } from "../src/view.js";
import { metaFromPayload } from "../src/meta.js";
import { restoreExtraData } from "../src/config.js";
import { buildExtra, boxStats } from "../src/extra.js";

globalThis.window ??= globalThis;
const { decodePayload, decodeExtraData, decodeLayers } = await import("../src/widget.js");

const fixture = JSON.parse(readFileSync(new URL("./fixtures/linebox.json", import.meta.url)));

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
const hex = (u) => `#${[0, 1, 2, 3].map((k) => Math.round(u[k] * 255).toString(16).padStart(2, "0")).join("").toUpperCase()}`;
const hexb = (b) => `#${[0, 1, 2, 3].map((k) => b[k].toString(16).padStart(2, "0")).join("").toUpperCase()}`;
const fix = (v) => (Math.round(v * 1e4) / 1e4 + 0).toFixed(4);
const key = (x0, y0, x1, y1) => {
  const a = [x0, y0].map(fix).join(",");
  const b = [x1, y1].map(fix).join(",");
  return a < b ? `${a}|${b}` : `${b}|${a}`;
};
// Segments of Studio line draws in R coordinates, keyed with their colour.
function studioSegments(c, draws) {
  const out = [];
  for (const d of draws) {
    for (let i = 0; i + 3 < d.verts.length; i += 4) {
      const [x0, y0] = toR(c, d.verts[i], d.verts[i + 1]);
      const [x1, y1] = toR(c, d.verts[i + 2], d.verts[i + 3]);
      if (Math.hypot(x1 - x0, y1 - y0) < 1e-9) continue;
      out.push(`${key(x0, y0, x1, y1)}@${hex(d.color).slice(0, 7)}`);
    }
  }
  return out.sort();
}
const rSegments = (rows) => rows.filter((s) => Math.hypot(s.x1 - s.x0, s.y1 - s.y0) >= 1e-9).map((s) => `${key(s.x0, s.y0, s.x1, s.y1)}@${s.colour.slice(0, 7)}`).sort();

// Segment lists equal up to 1e-3 per coordinate (Studio positions are float32) and with the same colour.
function sameSegments(mine, want, msg) {
  assert.equal(mine.length, want.length, `${msg}: count`);
  const parse = (k) => {
    const [xy, col] = k.split("@");
    return { p: xy.split(/[|,]/).map(Number), col };
  };
  const left = want.map(parse);
  for (const k of mine) {
    const a = parse(k);
    const j = left.findIndex((b) => b.col === a.col && b.p.every((v, i) => Math.abs(v - a.p[i]) <= 1e-3));
    assert.ok(j >= 0, `${msg}: ${k} not in R`);
    left.splice(j, 1);
  }
}

// Rows of numbers and a trailing colour, equal up to 1e-3 per number.
function sameRows(mine, want, msg) {
  assert.equal(mine.length, want.length, `${msg}: count`);
  const parse = (r) => {
    const parts = r.split(",");
    return { n: parts.slice(0, -1).map(Number), col: parts.at(-1) };
  };
  const left = want.map(parse);
  for (const r of mine) {
    const a = parse(r);
    const j = left.findIndex((b) => b.col === a.col && b.n.every((v, i) => Math.abs(v - a.n[i]) <= 1e-3));
    assert.ok(j >= 0, `${msg}: ${r} not in R`);
    left.splice(j, 1);
  }
}

for (const [name, c] of Object.entries(fixture)) {
  test(`外围折线与箱线图与 R 一致：${name}`, () => {
    const app = appOf(c);
    const built = buildExtra(app);
    const extras = app.layers.filter((l) => l.type.startsWith("extra_"));
    assert.equal(extras.length, c.extra.length);
    for (const tr of c.tracks) assert.ok(tr.r1 > tr.r0);
    extras.forEach((layer, i) => {
      const ref = c.extra[i];
      const b = built.get(layer.id);
      assert.ok(!b.error, `${layer.type}: ${JSON.stringify(b.error)}`);
      assert.equal(b.track, ref.track, `${layer.type} track`);
      const tr = c.tracks.find((t) => t.track === ref.track);
      assert.deepEqual(b.limits.map((x) => +x.toFixed(9)), tr.limits.map((x) => +x.toFixed(9)), `${layer.type} limits`);
      if (layer.type === "extra_line") {
        const mine = studioSegments(c, b.draws.filter((d) => !d.grid));
        const want = rSegments(ref.segments);
        if (process.env.LB_DEBUG) {
          const a = new Set(mine);
          const z = new Set(want);
          console.log(name, i, mine.length, want.length, "only studio", mine.filter((x) => !z.has(x)).slice(0, 6), "only R", want.filter((x) => !a.has(x)).slice(0, 6));
        }
        sameSegments(mine, want, `${name} line ${i} segments`);
        return;
      }
      // Boxes: bounds and colours.
      const f = b.fill;
      const n = f.cells.length;
      assert.equal(n, ref.boxes.node.length, "box count");
      const mineBoxes = [];
      let o = 0;
      for (let k = 0; k < n; k++) {
        const q = f.cells[k];
        const xs = [];
        const ys = [];
        for (let v = o; v < o + q * 6; v++) {
          const [x, y] = toR(c, f.pos[v * 2], f.pos[v * 2 + 1]);
          xs.push(x);
          ys.push(y);
        }
        const fill = hexb(f.rgba.subarray(o * 4, o * 4 + 4));
        o += q * 6;
        if (c.layout === "circular" || c.layout === "fan" || c.layout === "radial") {
          const r = xs.map((x, j) => Math.hypot(x, ys[j]));
          mineBoxes.push(`${Math.min(...r).toFixed(5)},${Math.max(...r).toFixed(5)},${fill}`);
        } else mineBoxes.push(`${Math.min(...xs).toFixed(5)},${Math.max(...xs).toFixed(5)},${Math.min(...ys).toFixed(5)},${Math.max(...ys).toFixed(5)},${fill}`);
      }
      const B = ref.boxes;
      const refBoxes = B.node.map((_, k) => (B.r0 ? `${B.r0[k].toFixed(5)},${B.r1[k].toFixed(5)},${B.fill[k]}` : `${B.xmin[k].toFixed(5)},${B.xmax[k].toFixed(5)},${B.ymin[k].toFixed(5)},${B.ymax[k].toFixed(5)},${B.fill[k]}`));
      sameRows(mineBoxes, refBoxes, `${name} boxes ${i}`);
      // Whiskers and caps below the box, outline and median above it (median twice as wide).
      const under = b.draws.filter((d) => !d.grid);
      const widths = b.over.map((d) => d.width);
      const median = b.over.filter((d) => d.width === Math.max(...widths));
      sameSegments(studioSegments(c, median), rSegments(ref.median), `${name} median ${i}`);
      sameSegments(studioSegments(c, under), [...rSegments(ref.staple), ...rSegments(ref.whisker)], `${name} whiskers ${i}`);
      // Outliers: positions and line colour.
      const g = b.group;
      const mineOut = [];
      for (let k = 0; k < (g?.count ?? 0); k++) {
        const [x, y] = toR(c, g.pos[k * 2], g.pos[k * 2 + 1]);
        mineOut.push(`${x.toFixed(4)},${y.toFixed(4)},${hexb(g.rgba.subarray(k * 4, k * 4 + 4)).slice(0, 7)}`);
      }
      const R = ref.outliers ?? { x: [], y: [], colour: [] };
      const xs = [].concat(R.x ?? []);
      const ys = [].concat(R.y ?? []);
      const cs = [].concat(R.colour ?? []);
      sameRows(mineOut, xs.map((x, k) => `${x.toFixed(4)},${ys[k].toFixed(4)},${cs[k].slice(0, 7)}`), `${name} outliers ${i}`);
    });
  });
}

test("箱线统计与 ggplot2::stat_boxplot 一致：分位数 type 7、须端为 IQR 内最远数据、离群点", () => {
  const y = [1, 2, 3, 4, 5, 6, 7, 8, 30];
  const { stats, outliers } = boxStats(y, 1.5);
  assert.deepEqual(stats, [1, 3, 5, 7, 8]);
  assert.deepEqual(outliers, [30]);
  // ggplot2: StatBoxplot$compute_group(data.frame(y = c(2, 4, 4, 5), x = 1)) gives 3.5 / 3.5 / 4 / 4.25 / 5 and outlier 2.
  const even = boxStats([2, 4, 4, 5], 1.5);
  assert.deepEqual(even.stats, [3.5, 3.5, 4, 4.25, 5]);
  assert.deepEqual(even.outliers, [2]);
  assert.deepEqual(boxStats([3], 1.5).stats, [3, 3, 3, 3, 3]);
  // coef = 0: whiskers collapse onto the hinges and the rest are outliers.
  const zero = boxStats([1, 2, 3, 4, 5], 0);
  assert.deepEqual(zero.stats, [2, 2, 3, 4, 4]);
  assert.deepEqual(zero.outliers, [1, 5]);
});

// ---- Data rules (errors consistent with R) ----

const NEWICK = "((a:1,b:1):1,(c:1,(d:1,e:1):1):1);";
function tinyApp(layout, layers, tables) {
  const tree = parseNewick(NEWICK);
  const collapsed = new Uint8Array(tree.N);
  const lay = layoutY(tree, collapsed);
  const scene = createScene(layout, tree, lay, undefined, 15);
  const view = new View();
  view.resize(600, 400);
  const app = Object.create(App.prototype);
  Object.assign(app, { tree, lay, collapsed, scene, view, layout, built: new Map(), legends: [], legend: { titles: {} }, extraData: new Map(), layers: [treeLayer(), ...layers] });
  for (const [id, cols] of Object.entries(tables)) {
    const columns = Object.entries(cols).map(([name, values]) => ({ name, type: values.some((x) => typeof x === "string") ? "chr" : "num", values }));
    app.extraData.set(id, { id, name: `${id}.csv`, table: { columns, nrow: columns[0].values.length } });
  }
  return app;
}
const errorOf = (layout, params, table) => {
  const layer = makeLayer(params.type, { data: "t", treeBy: "label", dataBy: "label", ...params.p });
  const app = tinyApp(layout, [layer], { t: table });
  return buildExtra(app).get(layer.id).error?.code ?? null;
};

test("折线与箱线图的错误与警告：重复、缺失、顺序、映射", () => {
  assert.equal(errorOf("rectangular", { type: "extra_line", p: { value: "v" } }, { label: ["a", "a"], v: [1, 2] }), "lineDup");
  assert.equal(errorOf("rectangular", { type: "extra_line", p: { value: "v", colorField: "v" } }, { label: ["a", "b"], v: [1, 2] }), "lineContinuous");
  assert.equal(errorOf("rectangular", { type: "extra_line", p: { value: "v", group: "g", colorField: "k" } }, { label: ["a", "b"], v: [1, 2], g: ["x", "x"], k: ["p", "q"] }), "colorPerGroup");
  assert.equal(errorOf("rectangular", { type: "extra_boxplot", p: { value: "v", stats: { ymin: "v" } } }, { label: ["a"], v: [1] }), "boxBoth");
  assert.equal(errorOf("rectangular", { type: "extra_boxplot", p: {} }, { label: ["a"], v: [1] }), "boxNeed");
  const stats = { ymin: "lo", lower: "q1", middle: "m", upper: "q3", ymax: "hi" };
  assert.equal(errorOf("rectangular", { type: "extra_boxplot", p: { stats } }, { label: ["a"], lo: [1], q1: [0], m: [2], q3: [3], hi: [4] }), "statsOrder");
  assert.equal(errorOf("rectangular", { type: "extra_boxplot", p: { stats } }, { label: ["a", "a"], lo: [0, 0], q1: [1, 1], m: [2, 2], q3: [3, 3], hi: [4, 4] }), "statsDup");
  assert.equal(errorOf("rectangular", { type: "extra_boxplot", p: { stats } }, { label: ["a"], lo: [null], q1: [1], m: [2], q3: [3], hi: [4] }), "statsMissing");
  assert.equal(errorOf("rectangular", { type: "extra_boxplot", p: { value: "v", fillField: "g" } }, { label: ["a", "a"], v: [1, 2], g: ["x", "y"] }), "perTip");
  assert.equal(errorOf("rectangular", { type: "extra_boxplot", p: { value: "v", fillField: "g", colorField: "v" } }, { label: ["a"], v: [1], g: ["x"] }), "boxColor");
  // Precomputed stats never invent outliers.
  const layer = makeLayer("extra_boxplot", { data: "t", treeBy: "label", dataBy: "label", stats });
  const app = tinyApp("rectangular", [layer], { t: { label: ["a", "b"], lo: [0, 0], q1: [1, 1], m: [2, 2], q3: [3, 3], hi: [40, 4] } });
  assert.equal(buildExtra(app).get(layer.id).group.count, 0);
});

test("折线按 tip 顺序连接，缺失值断开或跳过；fan 不跨缺口闭合；值超出 limits 时断开", () => {
  const run = (layout, p, table) => {
    const layer = makeLayer("extra_line", { data: "t", treeBy: "label", dataBy: "label", value: "v", ...p });
    const app = tinyApp(layout, [layer], { t: table });
    const b = buildExtra(app).get(layer.id);
    const segs = b.draws.filter((d) => !d.grid).reduce((n, d) => n + d.verts.length / 4, 0);
    return { b, segs };
  };
  // Rows in reverse order still connect neighbouring tips: 4 tips with values -> 3 segments (rectangular).
  const t = { label: ["e", "d", "c", "b", "a"], v: [5, 4, null, 2, 1] };
  assert.equal(run("rectangular", {}, t).segs, 2);
  assert.equal(run("rectangular", { naAction: "connect" }, t).segs, 3);
  const full = { label: ["a", "b", "c", "d", "e"], v: [1, 2, 3, 4, 5] };
  const open = run("circular", {}, full).segs;
  const closed = run("circular", { closed: true }, full).segs;
  assert.ok(closed > open, "closing adds the arc back to the first tip");
  const fan = run("fan", { closed: true }, full);
  assert.equal(fan.segs, run("fan", {}, full).segs, "fan never closes across its opening");
  assert.ok(fan.b.warnings.some((w) => w.code === "notClosed"));
  const lim = run("rectangular", { limits: [0, 3.5] }, full);
  assert.equal(lim.segs, 2);
  assert.ok(lim.b.warnings.some((w) => w.code === "clippedLine"));
});

test("折线、箱线与散点共用数值轨道与刻度；与色块共用则报错", () => {
  const line = makeLayer("extra_line", { data: "t", treeBy: "label", dataBy: "label", value: "v", track: 1 });
  const point = makeLayer("extra_point", { data: "t", treeBy: "label", dataBy: "label", value: "w", track: 1 });
  const box = makeLayer("extra_boxplot", { data: "t", treeBy: "label", dataBy: "label", value: "w", track: 1 });
  const tile = makeLayer("extra_tile", { data: "t", treeBy: "label", dataBy: "label", value: "g", track: 1 });
  const table = { label: ["a", "b", "c", "d", "e"], v: [1, 2, 3, 4, 5], w: [-2, 0, 8, 1, 1], g: ["x", "y", "x", "y", "x"] };
  const app = tinyApp("circular", [line, point, box], { t: table });
  const b = buildExtra(app);
  for (const l of [line, point, box]) {
    assert.equal(b.get(l.id).error, undefined);
    assert.deepEqual(b.get(l.id).limits, [-2, 8]);
  }
  const app2 = tinyApp("circular", [line, tile], { t: table });
  assert.equal(buildExtra(app2).get(tile.id).error.code, "trackShare");
  const wide = makeLayer("extra_point", { data: "t", treeBy: "label", dataBy: "label", value: "w", track: 1, width: 0.5 });
  const app3 = tinyApp("circular", [makeLayer("extra_line", { data: "t", treeBy: "label", dataBy: "label", value: "v", track: 1, width: 0.2 }), wide], { t: table });
  assert.equal(buildExtra(app3).get(wide.id).error.code, "trackWidth");
});
