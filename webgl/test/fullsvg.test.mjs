import test from "node:test";
import assert from "node:assert/strict";
import { labelOf } from "../src/model.js";
import { LAYOUTS } from "../src/scene.js";
import { View } from "../src/view.js";
import { collectFullTree, collectVector, fullTreeView, svgBlob, svgChunks, toSVG, writeSvgFile, FULL_MAX_PX } from "../src/vector.js";
import { loadFont } from "../src/pdffont.js";
import { drawAxis } from "../src/theme.js";
import { makeApp, shownTips, annoDrawsOf, annoTextsOf } from "./fullapp.mjs";

const font = await loadFont();

const count = (ir, t, f) => ir.items.filter((it) => it.t === t).reduce((s, it) => s + f(it), 0);
const tipTexts = (ir, app) => {
  const names = new Set(shownTips(app).map((t) => labelOf(app.tree, t)));
  return ir.items.filter((it) => it.t === "text" && names.has(it.text));
};

for (const layout of LAYOUTS) {
  test(`完整树导出保留全部分支、折叠楔形、点与标签：${layout}`, () => {
    const app = makeApp(layout, 300);
    const before = { view: { ...app.view }, collapsed: app.collapsed.slice(), layers: JSON.stringify(app.layers) };
    const ir = collectFullTree(app, font, "all");
    assert.deepEqual({ ...app.view }, before.view);
    assert.deepEqual(app.collapsed, before.collapsed);
    assert.equal(JSON.stringify(app.layers), before.layers);

    const shown = shownTips(app);
    assert.ok(shown.length < app.tree.n, "存在折叠 Clade");
    const annoSegments = annoDrawsOf(app).filter((d) => d.lines).reduce((s, d) => s + d.verts.length / 4, 0);
    const wedges = app.scene.wedgeNodes.length;
    assert.equal(count(ir, "lines", (it) => it.c.length / 4), app.geom.seg.length / 4 + annoSegments + wedges * 3);
    const openWedges = app.scene.wedgeNodes.filter((v) => !app.coveredWedges.has(v)).length;
    const annoTris = annoDrawsOf(app).filter((d) => !d.lines).reduce((s, d) => s + d.verts.length / 6, 0);
    assert.equal(count(ir, "fill", (it) => it.polys.length), openWedges + annoTris);
    assert.equal(count(ir, "marks", (it) => it.xy.length / 2), shown.length);
    const labels = tipTexts(ir, app);
    assert.equal(labels.length, shown.length);
    assert.deepEqual(new Set(labels.map((it) => it.text)), new Set(shown.map((t) => labelOf(app.tree, t))));
    assert.deepEqual(ir.labels, { policy: "all", shown: shown.length, drawn: shown.length, step: 1 });
    assert.equal(annoTextsOf(app).length, layout === "ape" ? 0 : 1);
    for (const a of annoTextsOf(app)) assert.ok(ir.items.some((it) => it.t === "text" && it.text === a.label));

    const inside = (x, y) => x >= 0 && y >= 0 && x <= ir.width && y <= ir.height;
    for (const it of ir.items) {
      if (it.t === "lines") for (let i = 0; i < it.c.length; i += 2) assert.ok(inside(it.c[i], it.c[i + 1]));
      else if (it.t === "marks") for (let i = 0; i < it.xy.length; i += 2) assert.ok(inside(it.xy[i], it.xy[i + 1]));
      else if (it.t === "text") assert.ok(inside(it.x, it.y));
      else for (const p of it.polys) for (let i = 0; i < p.length; i += 2) assert.ok(inside(p[i], p[i + 1]));
    }

    const svg = toSVG(ir);
    const zoomed = makeApp(layout, 300);
    zoomed.view.zoomAt(100, 100, 37, 37);
    zoomed.view.pan(-420, 260);
    assert.equal(toSVG(collectFullTree(zoomed, font, "all")), svg, "导出与屏幕视图的平移和等比缩放无关");
    const current = collectVector(zoomed, font);
    assert.ok(count(current, "lines", (it) => it.c.length / 4) < app.geom.seg.length / 4, "当前视图导出仍按屏幕裁剪");
  });
}

test("矩形布局导出的标签位置与支长成比例", () => {
  const app = makeApp("rectangular", 200, { collapse: false, annotate: false });
  const ir = collectFullTree(app, font, "all");
  const byName = new Map(tipTexts(ir, app).map((it) => [it.text, it]));
  const { tree } = app;
  const k = fullTreeView(app, "all").view.sx;
  const ref = byName.get(labelOf(tree, 0));
  for (let t = 1; t < tree.n; t++) {
    const it = byName.get(labelOf(tree, t));
    assert.ok(Math.abs(it.x - ref.x - (tree.x[t] - tree.x[0]) * k) < 1e-6);
  }
  const ys = [...byName.values()].map((it) => it.y).sort((a, b) => a - b);
  for (let i = 1; i < ys.length; i++) assert.ok(ys[i] - ys[i - 1] >= 10 - 1e-6, "相邻标签不重叠");
});

test("标签策略：自动按间距抽稀并报告，全部不抽稀，关闭不绘制", () => {
  const app = makeApp("rectangular", 10000, { collapse: false, annotate: false });
  const auto = fullTreeView(app, "auto");
  const all = fullTreeView(app, "all");
  const off = fullTreeView(app, "off");
  assert.ok(auto.view.h <= FULL_MAX_PX + 40);
  assert.ok(auto.labels.step > 1 && auto.labels.drawn === Math.ceil(10000 / auto.labels.step) && auto.labels.shown === 10000);
  assert.deepEqual(all.labels, { policy: "all", shown: 10000, drawn: 10000, step: 1 });
  assert.deepEqual(off.labels, { policy: "off", shown: 0, drawn: 0, step: 0 });
  assert.equal(off.view.h, auto.view.h);
  assert.equal(tipTexts(collectFullTree(app, font, "off"), app).length, 0);
  assert.equal(tipTexts(collectFullTree(app, font, "auto"), app).length, auto.labels.drawn);
  app.layers = app.layers.map((l) => (l.type === "tip_labels" ? { ...l, visible: false } : l));
  assert.deepEqual(fullTreeView(app, "all").labels, { policy: "all", shown: 0, drawn: 0, step: 0 });
});

function bigIR() {
  const items = [{ t: "lines", c: Float64Array.from({ length: 200000 }, (_, i) => i * 0.37), color: [10, 20, 30, 0.5], width: 1 }];
  for (let i = 0; i < 30000; i++) items.push({ t: "text", x: i, y: i / 3, angle: i % 2 ? 0.5 : 0, size: 9, text: `智人 Homo <A&B> “é” α 𝔸 ${i}`, anchor: 0, dy: 3, fill: [0, 0, 0, 1] });
  items.push({ t: "marks", shape: 1, px: 5, xy: [1, 2, 3, 4, 5, 6], colors: [1, 2, 3, 1, 1, 2, 3, 1, 9, 9, 9, 0.5] });
  return { width: 900, height: 700, items };
}

test("分块写出：多字节字符跨块边界后与整体字符串逐字节一致，consume 逐项释放", async () => {
  const whole = toSVG(bigIR());
  const chunks = [...svgChunks(bigIR())];
  assert.ok(chunks.length > 10 && chunks.every((c) => c.length < 70000));
  assert.equal(chunks.join(""), whole);
  const ir = bigIR();
  const blob = svgBlob(ir, { consume: true });
  assert.ok(ir.items.every((it) => it === null));
  const bytes = new Uint8Array(await blob.arrayBuffer());
  assert.ok(bytes.length > 2 * (1 << 20), "跨越多个 1 MB 字节块");
  assert.deepEqual(bytes, new TextEncoder().encode(whole));
  assert.equal(blob.type, "image/svg+xml");

  const parts = [];
  let closed = false;
  await writeSvgFile(bigIR(), { write: async (b) => parts.push(b.slice()), close: async () => (closed = true), abort: async () => assert.fail("abort") });
  assert.ok(closed);
  assert.deepEqual(new Uint8Array(await new Blob(parts).arrayBuffer()), bytes);
});

test("分块写出：写入失败时中止且不提交", async () => {
  const log = [];
  const writable = {
    write: async () => {
      log.push("write");
      if (log.length === 2) throw new Error("disk full");
    },
    close: async () => log.push("close"),
    abort: async () => log.push("abort"),
  };
  await assert.rejects(writeSvgFile(bigIR(), writable), /disk full/);
  assert.deepEqual(log, ["write", "write", "abort"]);
});

// Proportions of the tree on the fitted window view: tree extent along x and y in screen px.
function fitted(app) {
  const { scene, tree, lay } = app;
  const ref = new View();
  ref.resize(app.view.w, app.view.h);
  ref.flip = app.view.flip;
  scene.fit(ref);
  if (scene.iso) {
    const [x0, y0, x1, y1] = scene.geom.box;
    return [(x1 - x0) * ref.sx, (y1 - y0) * ref.sy];
  }
  const depth = tree.maxX[tree.root];
  return scene.swap ? [lay.rows * ref.sx, depth * ref.sy] : [depth * ref.sx, lay.rows * ref.sy];
}
const extent = (view) => [view.w - 2 * 20, view.h - 2 * 20];

for (const layout of LAYOUTS) {
  test(`默认导出保持适应窗口后的树形比例，与标签策略和 tip 数量无关：${layout}`, () => {
    for (const n of [150, 600, 3000]) {
      const app = makeApp(layout, n, { collapse: false, annotate: false });
      const [fx, fy] = fitted(app);
      for (const policy of ["auto", "all", "off"]) {
        const [ex, ey] = extent(fullTreeView(app, policy).view);
        assert.ok(Math.abs(ex / ey - fx / fy) < 1e-6 * (fx / fy), `${layout} n=${n} ${policy}：导出 ${(ex / ey).toFixed(4)} 屏幕 ${(fx / fy).toFixed(4)}`);
        assert.ok(ex >= fx - 1e-6 && ey >= fy - 1e-6, "不小于屏幕适应窗口的尺寸");
      }
    }
  });
}

test("按标签展开：深度轴固定 720 px，tip 方向随标签增长（旧行为作为可选策略）", () => {
  const app = makeApp("rectangular", 3000, { collapse: false, annotate: false });
  const { view } = fullTreeView(app, "all", "labels");
  assert.ok(Math.abs(view.w - 40 - 720) < 1e-6 && view.h > 3000 * 10);
  const layout = fullTreeView(app, "all").view;
  assert.ok((layout.w - 40) / (layout.h - 40) > 1 && (view.w - 40) / (view.h - 40) < 0.1, "旧策略狭长，默认策略与窗口同比例");
});

test("全部标签策略可扩展画布且保持比例与间距；自动策略封顶并保持比例", () => {
  const app = makeApp("rectangular", 20000, { collapse: false, annotate: false });
  const need = fullTreeView(app, "all");
  const [fx, fy] = fitted(app);
  const [ex, ey] = extent(need.view);
  assert.ok(Math.abs(ex / ey - fx / fy) < 1e-6 * (fx / fy));
  assert.ok(ey / app.lay.rows >= 10 - 1e-6, "标签间距不变");
  assert.equal(need.labels.drawn, 20000);
  const auto = fullTreeView(app, "auto");
  assert.ok(Math.max(auto.view.w, auto.view.h) <= FULL_MAX_PX + 40 + 1e-6);
  const [ax, ay] = extent(auto.view);
  assert.ok(Math.abs(ax / ay - fx / fy) < 1e-6 * (fx / fy));
  assert.ok(auto.labels.drawn < 20000);
});

test("枝长坐标轴主题只画刻度与刻度标签，不画内部列名 x 作为标题", () => {
  const app = makeApp("rectangular", 40, { collapse: false, annotate: false });
  for (const preset of ["tree2", "dendrogram"]) {
    app.theme = { ...app.theme, preset };
    const texts = [];
    const ctx = new Proxy({ fillText: (s) => texts.push(String(s)), measureText: () => ({ width: 10 }) }, {
      get: (o, k) => (k in o ? o[k] : () => {}),
      set: () => true,
    });
    drawAxis(app, ctx, app.view);
    assert.ok(texts.length >= 3, preset);
    assert.ok(!texts.includes("x"), preset);
    assert.ok(texts.every((s) => Number.isFinite(Number(s))), preset);
  }
});
