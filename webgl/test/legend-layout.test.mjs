import test from "node:test";
import assert from "node:assert/strict";
import { layoutLegends } from "../src/legend.js";

const measure = (s, px) => [...s].length * px * 0.68;
const bounds = [22, 18, 982, 672];
const legends = [
  { kind: "discrete", title: "Long classification", items: Array.from({ length: 65 }, (_, i) => ({ label: `Lineage with long name ${i}`, rgba: [100, 120, 140, 255] })) },
  { kind: "continuous", title: "Rate", ramp: Array.from({ length: 10 }, () => [100, 120, 140, 255]), lo: 0, hi: 1 },
  { kind: "size", title: "Size", items: [{ label: "small", px: 4 }, { label: "large", px: 18 }] },
];

for (const position of ["right", "left", "top", "bottom"]) {
  test(`legend export extends beyond content without clipping: ${position}`, () => {
    const lay = layoutLegends(legends, { position }, 1000, 690, measure, true, bounds);
    const b = lay.box;
    if (position === "right") assert.ok(b.x > bounds[2]);
    if (position === "left") assert.ok(b.x + b.w < bounds[0]);
    if (position === "top") assert.ok(b.y + b.h < bounds[1]);
    if (position === "bottom") assert.ok(b.y > bounds[3]);
    assert.ok(lay.rects.length >= 65);
    for (const r of lay.rects) assert.ok(r.x >= b.x && r.y >= b.y && r.x + r.w <= b.x + b.w && r.y + r.h <= b.y + b.h);
    for (const t of lay.texts) {
      const width = measure(t.s, t.size);
      const x0 = t.anchor === "center" ? t.x - width / 2 : t.anchor === "right" ? t.x - width : t.x;
      assert.ok(x0 >= b.x - 1 && x0 + width <= b.x + b.w + 1, t.s);
      assert.ok(t.y >= b.y && t.y <= b.y + b.h);
    }
  });
}

test("manual normalized offset survives canvas resizing", () => {
  const opts = { position: "right", relative: [0.1, -0.05] };
  const a = layoutLegends(legends, opts, 1000, 690, measure, true, bounds).box;
  const base = layoutLegends(legends, { position: "right" }, 1000, 690, measure, true, bounds).box;
  assert.ok(Math.abs(a.x - base.x - 100) < 1e-9);
  assert.ok(Math.abs(a.y - base.y - 34.5) < 1e-9);
});

for (const position of ["right", "left", "top", "bottom"]) {
  test(`on-screen legend stays inside the canvas after a large offset: ${position}`, () => {
    for (const relative of [[-3, 2], [4, -4], [0.2, 0.1]]) {
      const lay = layoutLegends(legends.slice(1), { position, relative }, 800, 500, measure);
      const b = lay.box;
      assert.ok(b.x >= 0 && b.y >= 0 && b.x + b.w <= 800 + 1e-9 && b.y + b.h <= 500 + 1e-9);
      assert.ok(lay.clamp[0] !== 0 || lay.clamp[1] !== 0 || (relative[0] === 0.2));
    }
  });
}

test("oversized legend is cut to the canvas and scrolls within its overflow", () => {
  const at = (scroll) => layoutLegends(legends, { position: "right", scroll }, 400, 300, measure);
  const a = at([0, 0]);
  assert.ok(a.box.w <= 400 && a.box.h <= 300);
  assert.ok(a.overflow[0] > 0 || a.overflow[1] > 0);
  const far = at([1e9, 1e9]);
  const dx = a.texts[0].x - far.texts[0].x;
  const dy = a.texts[0].y - far.texts[0].y;
  assert.ok(Math.abs(dx - a.overflow[0]) < 1e-9 && Math.abs(dy - a.overflow[1]) < 1e-9);
});

test("export layout outside the figure is neither clamped nor cut", () => {
  const lay = layoutLegends(legends, { position: "right", scroll: [5, 5] }, 1000, 690, measure, true, bounds);
  assert.deepEqual(lay.overflow, [0, 0]);
  assert.ok(lay.box.x > bounds[2]);
});

for (const position of ["bottom", "top"]) {
  test(`上下图例不超出画布宽度：项目换行、标题按空格换行，保留全部项目与文字：${position}`, () => {
    const many = { kind: "discrete", title: "A rather long legend title for the groups", items: Array.from({ length: 9 }, (_, i) => ({ label: `Category number ${i + 1}`, rgba: [100, 120, 140, 255] })) };
    const rate = { kind: "continuous", title: "val", ramp: Array.from({ length: 10 }, () => [100, 120, 140, 255]), lo: 0, hi: 1 };
    for (const W of [190, 300, 450, 2000]) {
      const lay = layoutLegends([rate, many], { position }, W, 400, measure, true, [0, 0, W, 400]);
      const b = lay.box;
      assert.ok(b.w <= W + 1e-6, `W=${W} box=${b.w}`);
      for (const t of lay.texts) {
        const width = measure(t.s, t.size);
        const x0 = t.anchor === "center" ? t.x - width / 2 : t.anchor === "right" ? t.x - width : t.x;
        assert.ok(x0 >= -1e-6 && x0 + width <= W + 1e-6, `W=${W} "${t.s}"`);
      }
      const words = lay.texts.filter((t) => t.bold).map((t) => t.s).join(" ");
      assert.ok(words.includes("val"));
      assert.equal(words.replace("val", "").trim().split(/\s+/).join(" "), many.title);
      const labels = lay.texts.filter((t) => t.s.startsWith("Category number")).map((t) => t.s);
      assert.deepEqual(labels, many.items.map((it) => it.label));
    }
    const wide = layoutLegends([many], { position }, 2000, 400, measure, true, [0, 0, 2000, 400]);
    assert.equal(new Set(wide.rects.map((r) => r.y)).size, 1);
  });
}
