import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { parseNewick, labelOf } from "../src/model.js";
import { layoutY } from "../src/layout.js";
import { createScene, LAYOUTS } from "../src/scene.js";
import { placeNodes, RADIAL_KINDS } from "../src/radial.js";
import { BRANCH_BIT, ID_MASK } from "../src/geometry.js";
import { types, build, makeView, seeded, ancestors } from "./helpers.mjs";

const data = join(dirname(fileURLToPath(import.meta.url)), "..", "data");
const RADIAL = RADIAL_KINDS;

for (const name of ["random", "multifurcating", "left", "balanced"]) {
  for (const kind of RADIAL) {
    const csv = join(data, `layout-${kind}-${name}.csv`);
    test(`${kind} 坐标与 R tree_to_layout 一致：${name}`, { skip: !existsSync(csv) }, () => {
      const tree = parseNewick(readFileSync(join(data, `ref-${name}.nwk`), "utf8"));
      const lay = layoutY(tree, new Uint8Array(tree.N));
      const c = placeNodes(kind, tree, lay);
      const rows = readFileSync(csv, "utf8").trim().split("\n").slice(1);
      assert.equal(rows.length, tree.N);
      for (const line of rows) {
        const f = line.split(",");
        const v = Number(f[0]) - 1;
        assert.ok(Math.abs(Number(f[1]) - c.x[v]) < 1e-4, `x ${v}`);
        assert.ok(Math.abs(-Number(f[2]) - c.y[v]) < 1e-4, `y ${v}`);
      }
    });
  }
}

for (const name of ["random", "multifurcating"]) {
  const csv = join(data, `layout-fan30-${name}.csv`);
  test(`fan 开口角 30° 与 R tree_to_layout 一致：${name}`, { skip: !existsSync(csv) }, () => {
    const tree = parseNewick(readFileSync(join(data, `ref-${name}.nwk`), "utf8"));
    const lay = layoutY(tree, new Uint8Array(tree.N));
    const scene = createScene("fan", tree, lay, undefined, 30);
    const c = placeNodes("fan", tree, lay, 30);
    const rows = readFileSync(csv, "utf8").trim().split("\n").slice(1);
    for (const line of rows) {
      const f = line.split(",");
      const v = Number(f[0]) - 1;
      assert.ok(Math.abs(Number(f[1]) - c.x[v]) < 1e-4, `x ${v}`);
      assert.ok(Math.abs(-Number(f[2]) - c.y[v]) < 1e-4, `y ${v}`);
    }
    assert.ok(scene.geom);
  });
}

for (const name of ["random", "multifurcating", "left", "balanced"]) {
  for (const kind of ["slanted", "dendrogram"]) {
    const csv = join(data, `layout-${kind}-${name}.csv`);
    test(`${kind} 坐标与 R tree_to_layout 一致：${name}`, { skip: !existsSync(csv) }, () => {
      const tree = parseNewick(readFileSync(join(data, `ref-${name}.nwk`), "utf8"));
      const lay = layoutY(tree, new Uint8Array(tree.N));
      const rmax = tree.maxX[tree.root];
      for (const line of readFileSync(csv, "utf8").trim().split("\n").slice(1)) {
        const f = line.split(",");
        const v = Number(f[0]) - 1;
        const [x, y] = kind === "slanted" ? [tree.x[v], lay.y[v] + 1] : [lay.y[v] + 1, rmax - tree.x[v]];
        assert.ok(Math.abs(Number(f[1]) - x) < 1e-3, `x ${v}`);
        assert.ok(Math.abs(Number(f[2]) - y) < 1e-3, `y ${v}`);
      }
    });
  }
}

const snapshot = (tree) => ["parent", "branch", "x", "tipCount", "firstChild", "nextSibling"].map((k) => Array.from(tree[k]).join(","));

test("切换布局不改变树拓扑与分支长度", () => {
  const { tree, collapsed } = build("random", 500, 3);
  const before = snapshot(tree);
  for (const name of LAYOUTS) {
    const lay = layoutY(tree, collapsed);
    createScene(name, tree, lay);
    assert.deepEqual(snapshot(tree), before);
  }
});

function drawn(tree, lay, scene) {
  const g = scene.geom;
  const out = new Set();
  for (let i = 0; i < g.count; i++) out.add(g.ids[i * 2] & ID_MASK);
  return out;
}

for (const type of types) {
  for (const name of RADIAL) {
    test(`${name}/${type}：每个可见非根节点有分支线，折叠后隐藏节点无几何`, () => {
      const { tree, collapsed } = build(type, 400, 5);
      const rnd = seeded(9);
      for (let v = tree.n; v < tree.N; v++) if (v !== tree.root && rnd() < 0.08) collapsed[v] = 1;
      const lay = layoutY(tree, collapsed);
      const scene = createScene(name, tree, lay);
      const ids = drawn(tree, lay, scene);
      for (let v = 0; v < tree.N; v++) {
        if (lay.hidden[v]) assert.ok(!ids.has(v), `隐藏节点 ${v} 不应有几何`);
        else if (v !== tree.root) assert.ok(ids.has(v), `节点 ${v} 缺少分支`);
      }
      for (let v = 0; v < tree.N; v++) if (!lay.hidden[v]) assert.ok(Number.isFinite(scene.coords.x[v]) && Number.isFinite(scene.coords.y[v]));
      assert.ok(scene.wedgeNodes.length === collapsed.reduce((s, c, i) => s + (c && !lay.hidden[i] ? 1 : 0), 0));
    });
  }
}

test("径向分支线端点落在父子节点坐标上", () => {
  const { tree, collapsed } = build("random", 300, 8);
  const lay = layoutY(tree, collapsed);
  for (const name of ["circular", "fan", "ape"]) {
    const scene = createScene(name, tree, lay);
    const g = scene.geom;
    const c = scene.coords;
    const seen = new Set();
    for (let i = 0; i < g.count; i++) {
      const v = g.ids[i * 2] & ID_MASK;
      const [x0, y0, x1, y1] = g.seg.subarray(i * 4, i * 4 + 4);
      const p = tree.parent[v];
      if (p < 0 || seen.has(v)) continue;
      const toChild = Math.hypot(x1 - c.x[v], y1 - c.y[v]) < 1e-3 && (name === "ape" ? Math.hypot(x0 - c.x[p], y0 - c.y[p]) < 1e-3 : true);
      if (toChild) seen.add(v);
    }
    for (let v = 0; v < tree.N; v++) if (v !== tree.root) assert.ok(seen.has(v), `${name} 节点 ${v}`);
  }
});

test("带枝标记的线段恰为每个非根节点的父 -> 子枝，起点在父端（全部布局）", () => {
  const { tree, collapsed } = build("random", 300, 8);
  const lay = layoutY(tree, collapsed);
  for (const name of LAYOUTS) {
    const scene = createScene(name, tree, lay);
    const { seg, ids, count, swap } = scene.geom;
    const c = scene.coords;
    const pt = (v) => (swap ? [c.y[v], c.x[v]] : [c.x[v], c.y[v]]);
    const flagged = new Map();
    for (let i = 0; i < count; i++) {
      assert.equal(ids[i * 2], ids[i * 2 + 1]);
      if (!(ids[i * 2] & BRANCH_BIT)) continue;
      const v = ids[i * 2] & ID_MASK;
      assert.ok(!flagged.has(v), `${name} 节点 ${v} 有多条带标记线段`);
      flagged.set(v, i);
    }
    for (let v = 0; v < tree.N; v++) {
      if (v === tree.root) {
        assert.ok(!flagged.has(v));
        continue;
      }
      const i = flagged.get(v);
      assert.ok(i !== undefined, `${name} 节点 ${v} 缺少枝`);
      const [x0, y0, x1, y1] = seg.subarray(i * 4, i * 4 + 4);
      const [cx, cy] = pt(v);
      const p = tree.parent[v];
      const [px, py] = pt(p);
      assert.ok(Math.hypot(x1 - cx, y1 - cy) < 1e-3, `${name} 节点 ${v} 终点不在子节点`);
      // Elbow: depth of the parent and row of the child; slanted / unrooted: the parent; circular family: parent radius and child angle.
      const parentEnd =
        name === "rectangular" || name === "dendrogram"
          ? Math.abs(x0 - px) < 1e-3 && Math.abs(y0 - cy) < 1e-3
          : ["slanted", "ape", "radial"].includes(name)
            ? Math.hypot(x0 - px, y0 - py) < 1e-3
            : Math.abs(Math.hypot(x0, y0) - Math.hypot(px, py)) < 1e-3 && (Math.hypot(x0, y0) < 1e-6 || Math.cos(Math.atan2(y0, x0) - Math.atan2(cy, cx)) > 1 - 1e-6);
      assert.ok(parentEnd, `${name} 节点 ${v} 起点不在父端`);
    }
  }
});

test("节点选择与暴力最近邻一致（各布局、含折叠）", () => {
  const { tree, collapsed } = build("random", 2000, 2);
  const rnd = seeded(4);
  for (let v = tree.n; v < tree.N; v++) if (v !== tree.root && rnd() < 0.03) collapsed[v] = 1;
  const lay = layoutY(tree, collapsed);
  for (const name of LAYOUTS) {
    const scene = createScene(name, tree, lay);
    const [x0, y0, x1, y1] = scene.geom.box ?? [0, 0, tree.maxX[tree.root], lay.rows];
    const s = Math.min(900 / (x1 - x0), 700 / (y1 - y0));
    const view = makeView(900, 700, s, s, (x0 + x1) / 2, (y0 + y1) / 2);
    for (let k = 0; k < 150; k++) {
      const px = rnd() * 900;
      const py = rnd() * 700;
      const got = scene.pick(view, px, py, 12);
      let best = -1;
      let bestD = 144;
      for (let v = 0; v < tree.N; v++) {
        if (lay.hidden[v]) continue;
        const dx = (scene.coords.x[v] - view.cx) * view.sx + 450 - px;
        const dy = (scene.coords.y[v] - view.cy) * view.sy + 350 - py;
        const d = dx * dx + dy * dy;
        if (d < bestD) {
          bestD = d;
          best = v;
        }
      }
      if (best < 0) assert.equal(got, -1);
      else {
        const dg = Math.hypot((scene.coords.x[got] - view.cx) * view.sx + 450 - px, (scene.coords.y[got] - view.cy) * view.sy + 350 - py);
        assert.ok(Math.abs(dg * dg - bestD) < 1e-3, `${name} 点 (${px},${py})`);
      }
    }
    for (let v = 0; v < tree.N; v += 7) {
      if (lay.hidden[v]) continue;
      const px = (scene.coords.x[v] - view.cx) * view.sx + 450;
      const py = (scene.coords.y[v] - view.cy) * view.sy + 350;
      assert.equal(scene.pick(view, px, py, 12) >= 0, true);
    }
  }
});

test("高亮范围与路径：子树区间、祖先连线端点（各布局）", () => {
  const { tree, collapsed } = build("random", 600, 6);
  const lay = layoutY(tree, collapsed);
  for (const name of LAYOUTS) {
    const scene = createScene(name, tree, lay);
    for (const v of [0, 10, tree.n, tree.n + 5, tree.N - 1]) {
      const h = scene.highlight(v);
      if (v < tree.n) assert.deepEqual(h.ranges, [v, v + 1, 0, 0]);
      else {
        assert.equal(h.ranges[1] - h.ranges[0], tree.tipCount[v]);
        assert.equal(h.ranges[2], v);
      }
      const path = h.path;
      assert.equal(path.length % 4, 0);
      const ends = new Set();
      for (let i = 0; i < path.length; i += 4) ends.add(`${path[i].toFixed(3)},${path[i + 1].toFixed(3)}`).add(`${path[i + 2].toFixed(3)},${path[i + 3].toFixed(3)}`);
      if (v === tree.root) {
        assert.equal(path.length, 0);
        continue;
      }
      for (const u of [v, ...ancestors(tree, v)]) {
        const key = `${scene.coords.x[u].toFixed(3)},${scene.coords.y[u].toFixed(3)}`;
        assert.ok(ends.has(key), `${name}: 路径缺少节点 ${u}`);
      }
    }
  }
});

test("折叠楔形：命中测试、顶点与标签（各布局）", () => {
  const { tree, collapsed } = build("balanced", 256, 1);
  const target = tree.firstChild[tree.root];
  collapsed[target] = 1;
  const lay = layoutY(tree, collapsed);
  for (const name of LAYOUTS) {
    const scene = createScene(name, tree, lay);
    assert.deepEqual(Array.from(scene.wedgeNodes), [target]);
    const [x0, y0, x1, y1] = scene.geom.box ?? [0, 0, tree.maxX[tree.root], lay.rows];
    const s = Math.min(900 / (x1 - x0), 700 / (y1 - y0));
    const view = makeView(900, 700, s, s, (x0 + x1) / 2, (y0 + y1) / 2);
    for (const mode of ["max", "min", "mixed"]) {
      const w = scene.wedgeVertices(view, 0, mode);
      assert.equal(w.count, 1);
      const t = w.fill;
      const cx = (t[0] + t[2] + t[4]) / 3;
      const cy = (t[1] + t[3] + t[5]) / 3;
      const px = (cx - view.cx) * view.sx + 450;
      const py = (cy - view.cy) * view.sy + 350;
      assert.equal(scene.wedgeHit(view, px, py, mode), target, `${name}/${mode}`);
    }
    assert.equal(scene.wedgeHit(view, 5, 5, "max"), -1);
  }
});

test("LOD：缩小时省略小子树，延伸线保留（径向布局）", () => {
  const { tree, collapsed } = build("random", 3000, 11);
  const lay = layoutY(tree, collapsed);
  for (const name of ["circular", "fan"]) {
    const g = createScene(name, tree, lay).geom;
    assert.ok(g.ghost.count > 0);
    assert.equal(g.levels, 20);
    assert.equal(g.iso, true);
  }
  assert.equal(createScene("ape", tree, lay).geom.ghost.count, 0);
});

test("tip 标签：各径向布局随角度旋转，可见范围内不偏向任一侧", () => {
  const { tree, collapsed } = build("random", 150, 5);
  const lay = layoutY(tree, collapsed);
  for (const name of RADIAL) {
    const scene = createScene(name, tree, lay);
    const [x0, y0, x1, y1] = scene.geom.box;
    const s = Math.min(1000 / (x1 - x0), 800 / (y1 - y0));
    const view = makeView(1000, 800, s, s, (x0 + x1) / 2, (y0 + y1) / 2);
    const tips = scene.tipsInView(view, 400);
    assert.equal(tips.length, tree.n, `${name} 应返回视野内全部 tip`);
    const upper = tips.filter((t) => scene.coords.y[t] < view.cy).length;
    assert.ok(upper > 0 && upper < tips.length, `${name} 上下两侧都应有标签`);
    for (const t of tips) {
      const [, , angle, align, flipped] = scene.tipLabel(t, view);
      const a = scene.coords.phi?.[t];
      assert.ok(Number.isFinite(angle));
      assert.equal(flipped, Math.cos(a) < -1e-6);
      // Labels of inward circular layouts face the centre, alignment is opposite to outward layouts.
      assert.equal(align, (Math.cos(a) < -1e-6) !== (name === "inward_circular") ? "right" : "left");
      assert.ok(Math.abs(Math.cos(angle - a) - (Math.cos(a) < -1e-6 ? -1 : 1)) < 1e-4);
    }
  }
});

for (const name of ["random", "multifurcating"]) {
  for (const kind of LAYOUTS) {
    const csv = join(data, kind === "rectangular" ? `ref-${name}.csv` : `layout-${kind}-${name}.csv`);
    test(`屏幕方向与 R 图一致（x 向右、y 向上）：${kind} ${name}`, { skip: !existsSync(csv) }, () => {
      const tree = parseNewick(readFileSync(join(data, `ref-${name}.nwk`), "utf8"));
      const lay = layoutY(tree, new Uint8Array(tree.N));
      const scene = createScene(kind, tree, lay);
      const view = makeView(900, 700, 1, 1, 0, 0);
      scene.fit(view);
      view.flip = !!scene.flipY;
      const rows = readFileSync(csv, "utf8").trim().split("\n").slice(1).map((line) => {
        const f = line.split(",");
        const v = Number(f[0]) - 1;
        return { rx: Number(f[kind === "rectangular" ? 2 : 1]), ry: Number(f[kind === "rectangular" ? 3 : 2]), sx: (scene.coords.x[v] - view.cx) * view.sx + view.w / 2, sy: view.screenY(scene.coords.y[v]) };
      });
      const monotone = (key, screen, sign) => {
        const sorted = [...rows].sort((a, b) => a[key] - b[key]);
        for (let i = 1; i < sorted.length; i++) {
          if (sorted[i][key] - sorted[i - 1][key] < 1e-6) continue;
          assert.ok(sign * (sorted[i][screen] - sorted[i - 1][screen]) > 0, `${key} ${sorted[i - 1][key]} → ${sorted[i][key]}`);
        }
      };
      monotone("rx", "sx", 1);
      monotone("ry", "sy", -1);
    });
  }
}
