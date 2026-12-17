import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { parseNewick, refreshDepths, branchLengthsFor } from "../src/model.js";
import { parseTree, importedMeta } from "../src/treeimport.js";
import { layoutY } from "../src/layout.js";
import { createScene } from "../src/scene.js";
import { scaleGridGeometry } from "../src/scalegrid.js";
import { resolveTimeAxis, resolveTimeSpec, timeTreeDetected } from "../src/timeaxis.js";
import { defaultParams } from "../src/layers.js";
import { generateR } from "../src/rcode.js";

const here = dirname(fileURLToPath(import.meta.url));
const nex = readFileSync(join(here, "..", "data", "ref-timetree.nex"), "utf8");
const cases = JSON.parse(readFileSync(join(here, "fixtures", "timegrid.json"), "utf8"));
const near = (a, b, msg, tol = 1e-5) => assert.ok(Math.abs(a - b) <= tol * Math.max(1, Math.abs(b)), `${msg}: ${a} 对 ${b}`);

function timeApp(layout, { withMeta = true } = {}) {
  const { tree } = parseTree(nex);
  const meta = withMeta ? importedMeta(tree) : null;
  const lay = layoutY(tree, new Uint8Array(tree.N));
  return { tree, lay, meta, scene: createScene(layout, tree, lay), branchMode: { mode: "tree", value: null } };
}
const params = (st) => ({ ...defaultParams("scale_grid"), time: st.time ?? "auto", reference: st.reference ?? null, reverse: !!st.reverse, unit: st.unit ?? null, position: st.position ?? null });

for (const c of cases) {
  test(`时间坐标的参考网格与 R 一致：${c.layout} ${JSON.stringify(c.setting)}`, () => {
    const app = timeApp(c.layout);
    const g = scaleGridGeometry(app, params(c.setting));
    assert.equal(resolveTimeAxis(app, params(c.setting)).mode, c.mode);
    assert.deepEqual(g.labels.map((l) => l.text), c.labels.map((l) => l.text));
    assert.equal(!!g.unit, !!c.unit);
    if (c.unit) assert.equal(g.unit.text, c.unit.text);
    const polar = !["rectangular", "slanted", "dendrogram"].includes(c.layout);
    if (polar) {
      const radii = c.radii ?? [];
      assert.equal(g.paths.length, radii.length);
      g.paths.forEach((p, i) => near(Math.hypot(p[0], p[1]), radii[i], "半径"));
      g.labels.forEach((l, i) => {
        near(l.x, c.labels[i].x, "标签 x");
        near(l.y, -c.labels[i].y, "标签 y");
      });
    } else {
      assert.equal(g.lines.length, c.lines.length);
      g.lines.forEach((l, i) => {
        const r = c.lines[i];
        if (c.layout === "dendrogram") near(l[1], c.depth - r[1], "距离");
        else near(l[0], r[0], "距离");
      });
    }
  });
}

test("反转刻度只改变标签：同一位置上的值互为镜像，节点坐标不变", () => {
  const app = timeApp("rectangular");
  const before = Float32Array.from(app.tree.x);
  const depth = app.tree.maxX[app.tree.root];
  const fwd = resolveTimeAxis(app, { time: "branch" });
  const rev = resolveTimeAxis(app, { time: "branch", reverse: true });
  for (const d of [0, depth / 3, depth]) near(fwd.toValue(d) + rev.toValue(d), depth, "镜像");
  assert.deepEqual(rev.toValue(0), depth);
  assert.deepEqual(rev.toValue(depth), 0);
  const a = scaleGridGeometry(app, { ...defaultParams("scale_grid"), time: "branch" });
  const b = scaleGridGeometry(app, { ...defaultParams("scale_grid"), time: "branch", reverse: true });
  b.lines.forEach((l, i) => near(l[0], rev.toDepth(Number(b.labels[i].text)), "刻度位置与标签值一致"));
  a.lines.forEach((l, i) => near(l[0], Number(a.labels[i].text), "正向刻度位置即分支长度"));
  assert.deepEqual(Array.from(app.tree.x), Array.from(before));
});

test("0 到 160000 的刻度反向显示为 160000 到 0，位置不动", () => {
  const tree = parseNewick("((a:40000,b:160000):0,(c:80000,d:120000):0);");
  const lay = layoutY(tree, new Uint8Array(tree.N));
  const scene = createScene("rectangular", tree, lay);
  const app = { tree, lay, scene, branchMode: { mode: "tree" }, meta: null };
  const st = { ...defaultParams("scale_grid"), time: "branch" };
  const fwd = scaleGridGeometry(app, st);
  const rev = scaleGridGeometry(app, { ...st, reverse: true });
  assert.deepEqual(fwd.labels.map((l) => l.text), ["0", "40000", "80000", "120000", "160000"]);
  const leftToRight = (g) => g.labels.map((l, i) => [g.lines[i][0], l.text]).sort((p, q) => p[0] - q[0]).map((p) => p[1]);
  assert.deepEqual(leftToRight(fwd), ["0", "40000", "80000", "120000", "160000"]);
  assert.deepEqual(leftToRight(rev), ["160000", "120000", "80000", "40000", "0"]);
  assert.deepEqual(rev.lines.map((l) => l[0]).sort((x, y) => x - y), fwd.lines.map((l) => l[0]).sort((x, y) => x - y));
});

test("年代类型：绝对年代以最深端点为参考，异时采样树按最深端点计", () => {
  const app = timeApp("rectangular");
  const depth = app.tree.maxX[app.tree.root];
  const cal = resolveTimeAxis(app, { time: "calendar", reference: 2020 });
  near(cal.toValue(depth), 2020, "最深端点");
  near(cal.toValue(0), 2020 - depth, "根");
  near(cal.toDepth(2020), depth, "反查");
  const age = resolveTimeAxis(app, { time: "age", reference: 100 });
  near(age.toValue(depth), 100, "最深端点");
  near(age.toValue(0), 100 + depth, "根");
  const tips = Array.from({ length: app.tree.n }, (_, v) => app.tree.x[v]);
  assert.ok(tips.some((x) => x < depth - 1e-3), "存在较浅的端点（非超度量）");
  assert.ok(tips.every((x) => cal.toValue(x) <= 2020 + 1e-6));
});

test("只有可靠的时间元数据才自动识别为时间树", () => {
  assert.equal(timeTreeDetected(timeApp("rectangular")), true);
  assert.equal(timeTreeDetected(timeApp("rectangular", { withMeta: false })), false);
  const plain = { ...timeApp("rectangular", { withMeta: false }) };
  assert.equal(resolveTimeAxis(plain, { time: "auto" }).mode, "branch");
  assert.equal(resolveTimeAxis(plain, { time: "auto", reference: 3 }).error, "time.errNoMetadata");
  assert.equal(resolveTimeAxis(plain, { time: "calendar" }).error, "time.errReference");
  assert.equal(resolveTimeAxis(plain, { time: "branch", reference: 3 }).error, "time.errBranchReference");
  // height inconsistent with branch lengths: not taken as a time tree.
  const app = timeApp("rectangular");
  app.meta.columns.get("height").num.fill(5);
  assert.equal(timeTreeDetected(app), false);
  // Branch lengths are not the tree's own: not taken as time.
  const timed = timeApp("rectangular");
  timed.branchMode = { mode: "none", value: null };
  assert.equal(timeTreeDetected(timed), false);
  assert.equal(resolveTimeAxis(timed, { time: "age" }).error, "time.errNotNative");
  assert.equal(scaleGridGeometry(timed, { ...defaultParams("scale_grid"), time: "age" }), null);
});

test("无法解析的时间坐标不写入 R 代码，可解析的写出全部参数", () => {
  const cfg = (st, extra = {}) => ({ source: { kind: "newick", name: "t.nwk", newick: "(a:1,b:1);", ladderize: false }, layout: "rectangular", openAngle: 15, collapse: { nodes: [], shape: "max", style: {}, height: { rel: 1 } }, branchLength: { mode: "tree", value: null }, layers: [{ id: "g", type: "scale_grid", visible: true, params: { ...defaultParams("scale_grid"), ...st } }], ...extra });
  const ok = generateR(cfg({ time: "calendar", reference: 2020, reverse: true, unit: "yr" }));
  assert.match(ok.code, /add_scale_grid\(.*time = "calendar", reference = 2020, reverse = TRUE, unit = "yr"(, to_bottom = FALSE)?\)/);
  assert.deepEqual(ok.notes, []);
  assert.deepEqual(generateR(cfg({ time: "calendar" })).notes, ["scaleGrid"]);
  assert.deepEqual(generateR(cfg({ time: "age" }, { branchLength: { mode: "none", value: null } })).notes, ["scaleGrid"]);
  assert.deepEqual(generateR(cfg({ time: "auto", reference: 1 }, { timeTree: false })).notes, ["scaleGrid"]);
  assert.deepEqual(generateR(cfg({ time: "auto", reference: 1 }, { timeTree: true })).notes, []);
  assert.equal(resolveTimeSpec({ time: "auto" }, { native: true, detected: false, depth: 1 }).mode, "branch");
});
