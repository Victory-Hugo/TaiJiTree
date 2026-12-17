import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { parseNewick } from "../src/model.js";
import { layoutY } from "../src/layout.js";
import { createScene } from "../src/scene.js";
import { linkPaths, LINK_DEFAULTS } from "../src/links.js";

const data = join(dirname(fileURLToPath(import.meta.url)), "..", "data");
const file = join(data, "links-random.json");

// R layout-table coordinates to world coordinates (rows from 1, polar y up; the dendrogram's axes swap).
const toWorld = (layout, rmax) => {
  if (layout === "rectangular" || layout === "slanted") return (x, y) => [x, y - 1];
  if (layout === "dendrogram") return (x, y) => [x - 1, rmax - y];
  return (x, y) => [x, -y];
};
const arr = (x) => (Array.isArray(x) ? x : [x]);

function distance(px, py, line) {
  let best = Infinity;
  for (let i = 0; i + 3 < line.length; i += 2) {
    const dx = line[i + 2] - line[i];
    const dy = line[i + 3] - line[i + 1];
    const len2 = dx * dx + dy * dy;
    const t = len2 > 0 ? Math.max(0, Math.min(1, ((px - line[i]) * dx + (py - line[i + 1]) * dy) / len2)) : 0;
    best = Math.min(best, Math.hypot(px - (line[i] + t * dx), py - (line[i + 1] + t * dy)));
  }
  return best;
}

test("连线曲线与 R 中 geom_curve 在面板真实尺寸下的曲线一致（8 种布局、曲率正负、控制点数、弯向）", { skip: !existsSync(file) }, () => {
  const tree = parseNewick(readFileSync(join(data, "ref-random.nwk"), "utf8"));
  const lay = layoutY(tree, new Uint8Array(tree.N));
  const rmax = tree.maxX[tree.root];
  const scenes = {};
  let checked = 0;
  for (const rec of JSON.parse(readFileSync(file, "utf8"))) {
    const scene = (scenes[rec.layout] ??= createScene(rec.layout, tree, lay, undefined, 15));
    const world = toWorld(rec.layout, rmax);
    const pairs = rec.pairs.map((p) => arr(p).map((id) => id - 1));
    const paths = linkPaths(scene, tree, lay, { ...LINK_DEFAULTS, curve: rec.curve, smooth: rec.smooth, direction: rec.direction, pairs });
    assert.equal(paths.length, pairs.length);
    for (const c of rec.curves) {
      const [fx, fy] = world(c.from, c.fromY);
      const mine = paths.find((p) => Math.abs(p[0] - fx) < 1e-5 && Math.abs(p[1] - fy) < 1e-5 && Math.abs(p.at(-2) - world(c.to, c.toY)[0]) < 1e-5);
      assert.ok(mine, `${rec.layout}: 找不到起点 (${fx}, ${fy}) 的连线`);
      const chord = Math.hypot(...world(c.to, c.toY).map((v, i) => v - [fx, fy][i]));
      const xs = arr(c.x);
      const ys = arr(c.y);
      let worst = 0;
      for (let i = 0; i < xs.length; i++) {
        const [wx, wy] = world(xs[i], ys[i]);
        worst = Math.max(worst, distance(wx, wy, mine));
      }
      assert.ok(worst < chord * 3e-3, `${rec.layout} curve ${rec.curve} smooth ${rec.smooth} ${rec.direction}: 偏差 ${worst} 对弦长 ${chord}`);
      checked++;
    }
  }
  assert.ok(checked >= 150, `共比对 ${checked} 条曲线`);
});
