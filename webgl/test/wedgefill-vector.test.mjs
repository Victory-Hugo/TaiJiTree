import test from "node:test";
import assert from "node:assert/strict";
import { LAYOUTS } from "../src/scene.js";
import { collectVector, collectFullTree } from "../src/vector.js";
import { loadFont } from "../src/pdffont.js";
import { makeApp } from "./fullapp.mjs";

const font = await loadFont();
const COLORS = [[230, 0, 0], [0, 0, 230], [0, 160, 0]];
const area = (p) => {
  let a = 0;
  for (let i = 0; i < p.length; i += 2) a += p[i] * p[(i + 3) % p.length] - p[(i + 2) % p.length] * p[i + 1];
  return Math.abs(a) / 2;
};

// Colours the tips of the collapsed clade in the given proportions and returns the clade's node.
function paintTips(app, shares) {
  const v = app.scene.wedgeNodes[0];
  const { tipLo, tipCount, N } = app.tree;
  const rgba = new Uint8Array(N * 4).fill(0);
  for (let u = 0; u < N; u++) rgba.set([0, 0, 0, 255], u * 4);
  const n = tipCount[v];
  let at = 0;
  shares.forEach((share, k) => {
    const end = k === shares.length - 1 ? n : at + Math.round(share * n);
    for (let i = at; i < end; i++) rgba.set([...COLORS[k], 255], (tipLo[v] + i) * 4);
    at = end;
  });
  app.branchColor = { rgba };
  app.paint = app.effectiveBranchColor();
  app.inherited.clear();
  app.wedgeRev++;
  return v;
}

const sharesIn = (ir, wedge) => {
  const byColor = new Map();
  for (const it of ir.items) {
    if (it.t !== "fill") continue;
    const key = it.color.slice(0, 3).join(",");
    if (!COLORS.some((c) => c.join(",") === key)) continue;
    byColor.set(key, (byColor.get(key) ?? 0) + it.polys.reduce((s, p) => s + area(p), 0));
  }
  const total = [...byColor.values()].reduce((s, x) => s + x, 0);
  return COLORS.map((c) => (byColor.get(c.join(",")) ?? 0) / total);
};

for (const layout of LAYOUTS) {
  test(`SVG / PDF 图元中折叠色块按 tip 数量分配面积：${layout}`, () => {
    const app = makeApp(layout, 300, { annotate: false });
    const v = app.scene.wedgeNodes[0];
    const n = app.tree.tipCount[v];
    const counts = [Math.ceil(n / 2), Math.floor(n / 2) - Math.floor(n / 4), Math.floor(n / 4)];
    const shares = counts.map((c) => c / n);
    paintTips(app, shares);
    const want = app.wedgePiecesOf(v);
    assert.equal(want.colors.length, counts.filter((c) => c > 0).length);
    for (const ir of [collectVector(app, font), collectFullTree(app, font, "all")]) {
      const got = sharesIn(ir);
      counts.forEach((c, k) => assert.ok(Math.abs(got[k] - c / n) < 1e-6, `${layout} 颜色 ${k}: ${got[k]} ≠ ${c / n}`));
      const alphas = new Set(ir.items.filter((it) => it.t === "fill" && COLORS.some((c) => c.join(",") === it.color.slice(0, 3).join(","))).map((it) => it.color[3]));
      assert.deepEqual([...alphas], [0.8], "折叠填充透明度");
    }
  });
}

test("固定颜色的折叠填充覆盖继承色，清除后恢复", () => {
  const app = makeApp("rectangular", 300, { annotate: false });
  const v = paintTips(app, [0.5, 0.5, 0]);
  assert.equal(app.wedgeFillMode(v), "auto");
  assert.deepEqual(app.wedgePiecesOf(v).counts.length, 2);
  app.wedgeStyles = new Map([[v, { fill: "#112233" }]]);
  app.wedgeRev++;
  assert.equal(app.wedgeFillMode(v), "fixed");
  assert.equal(app.wedgePiecesOf(v), null);
  const ir = collectVector(app, font);
  assert.ok(ir.items.some((it) => it.t === "fill" && it.color.slice(0, 3).join(",") === "17,34,51"));
  assert.ok(!ir.items.some((it) => it.t === "fill" && it.color.slice(0, 3).join(",") === COLORS[0].join(",")));
  app.wedgeStyles = new Map();
  app.wedgeRev++;
  assert.equal(app.wedgeFillMode(v), "auto");
  assert.equal(app.wedgePiecesOf(v).counts.length, 2);
});
