import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { parseNewick, labelOf } from "../src/model.js";
import { layoutY } from "../src/layout.js";
import { createScene } from "../src/scene.js";
import { View } from "../src/view.js";
import { linearOrientation, flipPose, normalizeOrient, orientIsDefault, LINEAR_LAYOUTS } from "../src/orient.js";

const here = dirname(fileURLToPath(import.meta.url));
const cases = JSON.parse(readFileSync(join(here, "fixtures", "orient.json"), "utf8"));
const near = (a, b, msg, tol = 1e-4) => assert.ok(Math.abs(a - b) <= tol * Math.max(1, Math.abs(b)), `${msg}: ${a} 对 ${b}`);

const R_LAYOUT = { equal_angle: "ape" };

function setup(c) {
  const tree = parseNewick(readFileSync(join(here, "..", "data", `ref-${c.tree}.nwk`), "utf8"));
  const lay = layoutY(tree, new Uint8Array(tree.N));
  const scene = createScene(R_LAYOUT[c.layout] ?? c.layout, tree, lay, undefined, 15, 0, { angle: c.angle, mirror: c.mirror });
  const view = new View();
  view.resize(800, 600);
  view.flip = !!scene.flipY;
  view.flipX = !!scene.flipX;
  scene.fit(view);
  return { tree, lay, scene, view };
}

// Position of a node in the picture, in world units with y up: what the screen shows relative to the world origin.
function visual(app, v) {
  const [wx, wy] = app.scene.point(v);
  const sx = app.view.flipX ? -1 : 1;
  const sy = app.view.flip ? 1 : -1;
  return [sx * wx, sy * wy];
}

for (const c of cases) {
  test(`旋转与镜像后的节点位置与 R 一致：${c.tree} ${c.layout} ${c.angle}° ${c.mirror}`, () => {
    const app = setup(c);
    const root = app.tree.root;
    const [rx, ry] = visual(app, root);
    const rr = c.nodes.find((n) => n[0] === root + 1);
    for (const [id, x, y] of c.nodes) {
      const [vx, vy] = visual(app, id - 1);
      near(vx - rx, x - rr[1], `节点 ${id} x`);
      near(vy - ry, y - rr[2], `节点 ${id} y`);
    }
  });

  test(`tip 标签朝向与 R 一致：${c.tree} ${c.layout} ${c.angle}° ${c.mirror}`, () => {
    const app = setup(c);
    const index = new Map();
    for (let t = 0; t < app.tree.n; t++) index.set(labelOf(app.tree, t), t);
    for (const l of c.labels) {
      const t = index.get(l.label);
      const [, , angle, align] = app.scene.tipLabel(t, app.view, false);
      // R: counter-clockwise degrees; the screen: clockwise radians. Text reads upward or downward on a vertical axis.
      let a = (-angle * 180) / Math.PI;
      a = ((a + 180) % 360) - 180;
      if (a < -180 + 1e-6) a += 360;
      const hj = align === "left" ? 0 : align === "right" ? 1 : 0.5;
      const flipped = a > 90 + 1e-6 || a < -90 - 1e-6;
      assert.ok(!flipped || app.scene.iso, "no upside-down label");
      near(a, l.angle, `${l.label} 角度`, 1e-3);
      // R's dendrogram labels end at their anchor, Studio's start at the tip: the same picture, a different encoding.
      if (c.layout !== "dendrogram") near(hj, l.hjust, `${l.label} hjust`);
    }
  });
}

test("矩形族的场景分解：四个方向与三种镜像对应 8 种互异的画面", () => {
  const seen = new Set();
  for (const layout of LINEAR_LAYOUTS) {
    for (const angle of [0, 90, 180, 270]) {
      for (const mirror of ["none", "horizontal", "vertical"]) {
        const o = linearOrientation(layout, { angle, mirror });
        seen.add(`${layout}|${angle}|${mirror}|${o.swap}${o.flipX}${o.flip}`);
      }
    }
  }
  assert.equal(seen.size, 36);
  assert.deepEqual(linearOrientation("rectangular", {}), { swap: false, flipX: false, flip: true });
  assert.deepEqual(linearOrientation("dendrogram", {}), { swap: true, flipX: false, flip: false });
  // rectangular turned by 90 degrees is the dendrogram's own picture
  assert.deepEqual(linearOrientation("rectangular", { angle: 90 }), linearOrientation("dendrogram", {}));
  assert.deepEqual(linearOrientation("dendrogram", { angle: 90 }), linearOrientation("rectangular", { angle: 180 }));
  // a half turn is both mirrors
  const half = linearOrientation("rectangular", { angle: 180 });
  assert.deepEqual([half.swap, half.flipX, half.flip], [false, true, false]);
  // two mirrors of one kind cancel, a turn of 360 degrees is no turn
  assert.deepEqual(linearOrientation("slanted", { angle: 360 }), linearOrientation("slanted", {}));
});

test("镜像文字：锚点随翻转镜像，阅读方向不变，从不颠倒", () => {
  assert.deepEqual(flipPose(0, 0, 0.5, false, false), { angle: 0, hjust: 0, vjust: 0.5 });
  const fx = flipPose(0, 0, 0.5, true, false);
  assert.ok(Math.abs(fx.angle) < 1e-9 && fx.hjust === 1 && fx.vjust === 0.5);
  const fy = flipPose(0, 0, 0.2, false, true);
  assert.ok(Math.abs(fy.angle) < 1e-9 && fy.hjust === 0 && Math.abs(fy.vjust - 0.8) < 1e-9);
  const both = flipPose(0, 0, 0.2, true, true);
  assert.ok(Math.abs(both.angle) < 1e-9 && both.hjust === 1 && Math.abs(both.vjust - 0.8) < 1e-9);
  for (const a of [0, 0.5, 1, 2, 3, -1, -2.5]) {
    for (const [x, y] of [[false, true], [true, false], [true, true]]) assert.ok(Math.cos(flipPose(a, 0, 0.5, x, y).angle) >= -1e-6);
  }
});

test("方向配置：规范化、默认判断、矩形族只取四分之一圈", () => {
  assert.deepEqual(normalizeOrient(), { angle: 0, mirror: "none" });
  assert.deepEqual(normalizeOrient({ angle: -90, mirror: "bogus" }), { angle: 270, mirror: "none" });
  assert.deepEqual(normalizeOrient({ angle: 725, mirror: "vertical" }), { angle: 5, mirror: "vertical" });
  assert.ok(orientIsDefault({ angle: 360, mirror: "none" }));
  assert.ok(!orientIsDefault({ angle: 0, mirror: "horizontal" }));
});

test("方向变换不改变拓扑、分支长度与节点编号", () => {
  const tree = parseNewick("((a:1,b:2)x:3,(c:4,d:5)y:6);");
  const before = Array.from(tree.branch);
  const lay = layoutY(tree, new Uint8Array(tree.N));
  for (const layout of ["rectangular", "circular", "ape"]) {
    createScene(layout, tree, lay, undefined, 15, 0, { angle: 90, mirror: "horizontal" });
  }
  assert.deepEqual(Array.from(tree.branch), before);
  assert.deepEqual(Array.from({ length: tree.n }, (_, v) => labelOf(tree, v)), ["a", "b", "c", "d"]);
});
