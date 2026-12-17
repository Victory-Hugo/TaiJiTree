import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { parseNewick } from "../src/model.js";
import { layoutY } from "../src/layout.js";
import { createScene } from "../src/scene.js";
import { scaleBarGeometry, niceScaleLength, scaleBarUnavailable, drawScaleBar } from "../src/scalebar.js";
import { makeLayer } from "../src/layers.js";
import { generateR } from "../src/rcode.js";
import { App } from "../src/app.js";
import { makeView } from "./helpers.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const cases = JSON.parse(readFileSync(join(here, "fixtures", "scalebar.json"), "utf8"));
const near = (a, b, msg) => assert.ok(Math.abs(a - b) <= 1e-5 * Math.max(1, Math.abs(b)), `${msg}: ${a} 对 ${b}`);

function setup(c) {
  const tree = parseNewick(readFileSync(join(here, "..", "data", `ref-${c.tree}.nwk`), "utf8"));
  const lay = layoutY(tree, new Uint8Array(tree.N));
  const scene = createScene(c.layout, tree, lay, undefined, 15);
  return { tree, lay, scene, branchMode: { mode: "tree" } };
}

// Studio's world coordinates against R's plot coordinates: rows start at 0 (R: 1); the dendrogram's depth runs down
// (R: up); polar scenes have y down.
function toR(c, app, [x, y]) {
  const depth = app.tree.maxX[app.tree.root];
  if (c.layout === "dendrogram") return [x + 1, depth - y];
  if (["rectangular", "slanted"].includes(c.layout)) return [x, y + 1];
  return [x, -y];
}

for (const c of cases) {
  test(`比例尺几何与 R 的 scale_bar_geometry() 一致：${c.tree} ${c.layout} ${c.position} ${c.length}`, () => {
    const app = setup(c);
    const g = scaleBarGeometry(app, { length: c.length, position: c.position, unit: c.unit });
    near(g.length, c.barLength, "长度");
    assert.equal(g.segs.length, 3);
    // Segments are compared as unordered point pairs (a flipped y axis reverses the direction of a tick).
    const key = (a, b) => [a, b].sort((p, q) => p[0] - q[0] || p[1] - q[1]).flat();
    g.segs.forEach((s, i) => {
      const got = key(toR(c, app, [s[0], s[1]]), toR(c, app, [s[2], s[3]]));
      const r = c.segments[i];
      const want = key([r[0], r[1]], [r[2], r[3]]);
      got.forEach((v, k) => near(v, want[k], `线段 ${i} 坐标 ${k}`));
    });
    const [lx, ly] = toR(c, app, [g.label.x, g.label.y]);
    near(lx, c.label.x, "标签 x");
    near(ly, c.label.y, "标签 y");
    assert.equal(g.label.text, c.label.text);
    assert.equal(g.label.hjust, c.label.hjust);
    assert.equal(g.label.vjust, c.label.vjust);
  });
}

test("自动长度：不超过树深 1/5 的 1、2、5 × 10^k", () => {
  assert.equal(niceScaleLength(1), 0.2);
  assert.equal(niceScaleLength(2.5), 0.5);
  assert.equal(niceScaleLength(10), 2);
  assert.equal(niceScaleLength(0.07), 0.01);
  assert.equal(niceScaleLength(3000), 500);
  for (const d of [0.013, 0.4, 7, 123, 98765]) assert.ok(niceScaleLength(d) <= d / 5 + 1e-12 && niceScaleLength(d) > d / 10 - 1e-12);
});

test("长度是分支长度：每像素对应的分支长度与树的坐标一致，缩放后仍成立", () => {
  const tree = parseNewick("((a:1,b:2):3,(c:4,d:5):6);");
  const lay = layoutY(tree, new Uint8Array(tree.N));
  const scene = createScene("rectangular", tree, lay);
  const app = { scene, tree, lay, branchMode: { mode: "tree" } };
  const g = scaleBarGeometry(app, { length: 2, position: "bottom_left" });
  const [ax, , bx] = g.segs[0];
  assert.equal(bx - ax, 2);
  for (const sx of [10, 40, 200]) {
    const v = makeView(400, 300, sx, sx, 5, 2);
    const px = (bx - ax) * v.sx;
    assert.equal(px, 2 * sx, "屏幕长度 = 长度 × 每单位像素");
  }
});

test("分支长度模式不是“来自树”时比例尺不可用，不绘制", () => {
  const tree = parseNewick("((a:1,b:2):3,(c:4,d:5):6);");
  const lay = layoutY(tree, new Uint8Array(tree.N));
  const scene = createScene("rectangular", tree, lay);
  for (const mode of ["none", "fixed"]) {
    const app = { scene, tree, lay, branchMode: { mode } };
    assert.equal(scaleBarUnavailable(app), "bar.notNative");
    assert.equal(scaleBarGeometry(app, { length: "auto" }), null);
  }
});

function recorder() {
  const calls = [];
  const ctx = new Proxy({}, { get: (t, k) => (k in t ? t[k] : (...a) => (calls.push([k, ...a]), k === "measureText" ? { width: 10 } : undefined)), set: (t, k, v) => ((t[k] = v), true) });
  return { ctx, calls };
}

test("绘制：线、刻度与文字；线宽 0 时只有文字；颜色与字体来自图层与全局样式", () => {
  const tree = parseNewick("((a:1,b:2):3,(c:4,d:5):6);");
  const lay = layoutY(tree, new Uint8Array(tree.N));
  const scene = createScene("rectangular", tree, lay);
  const app = Object.assign(Object.create(App.prototype), { scene, tree, lay, branchMode: { mode: "tree" }, font: { family: "serif", size: 9, color: null, bold: true, italic: false } });
  const v = makeView(400, 300, 30, 30, 4, 1.5);
  const layer = makeLayer("scale_bar", { color: "#CC0000", colorRgba: [204, 0, 0, 255], unit: "u" });
  const { ctx, calls } = recorder();
  drawScaleBar(app, ctx, v, layer);
  assert.equal(calls.filter((c) => c[0] === "moveTo").length, 3);
  assert.equal(calls.filter((c) => c[0] === "fillText").length, 1);
  assert.equal(ctx.strokeStyle, "rgba(204,0,0,1)");
  assert.equal(ctx.font, `bold ${9 * (96 / 72)}px serif`);
  assert.match(calls.find((c) => c[0] === "fillText")[1], /^[\d.]+ u$/);
  const none = recorder();
  drawScaleBar(app, none.ctx, v, makeLayer("scale_bar", { linewidth: 0 }));
  assert.equal(none.calls.filter((c) => c[0] === "stroke").length, 0);
  assert.equal(none.calls.filter((c) => c[0] === "fillText").length, 1);
});

test("R 代码：只写与默认不同的设置；分支长度模式不是“来自树”时不写入并提示", () => {
  const base = (layers, over = {}) => ({
    version: 4, source: { kind: "newick", name: null, newick: "(a:1,b:2);", ladderize: true, right: false },
    layout: "rectangular", collapse: { nodes: [], shape: "max", height: { rel: 1 } },
    layers: [{ id: "tree", type: "tree" }, ...layers], ...over,
  });
  assert.match(generateR(base([makeLayer("scale_bar")])).code, /add_scale_bar\(\)/);
  const r = generateR(base([makeLayer("scale_bar", { length: 0.2, position: "top_right", unit: "s/s", linewidth: 1, fontsize: 8, family: "mono", bold: true, color: "#112233", colorRgba: [17, 34, 51, 255] })]));
  assert.match(r.code, /add_scale_bar\(length = 0\.2, position = "top_right", unit = "s\/s", color = "#112233", linewidth = 1, fontsize = 8, font_family = "mono", bold = TRUE\)/);
  const off = generateR(base([makeLayer("scale_bar")], { branchLength: { mode: "none", value: null } }));
  assert.doesNotMatch(off.code, /add_scale_bar/);
  assert.ok(off.notes.includes("scaleBar"));
});
