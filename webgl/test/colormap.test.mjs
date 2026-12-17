import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { makeLayer, treeLayer } from "../src/layers.js";
import { parseNewick } from "../src/model.js";
import { layoutY } from "../src/layout.js";
import { computeMappings } from "../src/mapping.js";
import { PALETTES } from "../src/palettes.js";
import { paletteColors, downsampleEvenly, rampColors, discreteColors, hexRgba } from "../src/colormap.js";
import { buildMeta, guessKey, tableFromText } from "../src/meta.js";

const fx = JSON.parse(readFileSync(new URL("./fixtures/mapping.json", import.meta.url), "utf8"));
const hex = (a, o) => "#" + [0, 1, 2].map((k) => a[o + k].toString(16).padStart(2, "0")).join("").toUpperCase();
const asArray = (x) => (Array.isArray(x) ? x : [x]);

function metaFromFixture(tree) {
  const columns = new Map();
  for (const [name, values] of Object.entries(fx.data)) {
    if (name === "node") continue;
    const v = asArray(values);
    if (typeof v.find((x) => x !== null) === "number") {
      columns.set(name, { kind: "num", num: Float64Array.from(v, (x) => (x === null ? NaN : x)) });
    } else columns.set(name, { kind: "cat", str: v.map((x) => x ?? null) });
  }
  return { columns };
}

test("映射结果与 R 端 ggplot 色标一致（连续 / 分类 / 色板 / NA）", () => {
  const tree = parseNewick(fx.newick);
  const meta = metaFromFixture(tree);
  fx.cases.forEach((c, i) => {
    const spec = { field: c.spec.field, palette: c.spec.palette ?? null, naColor: c.spec.na_color ?? null };
    const palette = Array.isArray(spec.palette) ? spec.palette : spec.palette;
    const points = makeLayer("tip_points", { colorBy: { ...spec, palette } });
    const app = { tree, meta, branchSpec: null, layers: [treeLayer(), points] };
    const { colors } = computeMappings(app);
    const rgba = colors[points.id];
    asArray(c.tips).forEach((id, k) => {
      const got = hex(rgba, (id - 1) * 4);
      const want = asArray(c.colors)[k];
      const d = [1, 3, 5].map((o) => Math.abs(parseInt(got.slice(o, o + 2), 16) - parseInt(want.slice(o, o + 2), 16)));
      assert.ok(Math.max(...d) <= 2, `case ${i} ${JSON.stringify(c.spec)} tip ${id}: ${got} vs ${want}`);
    });
  });
});

test("色板表无空项，颜色均为十六进制", () => {
  for (const kind of Object.values(PALETTES)) {
    for (const colors of Object.values(kind)) {
      assert.ok(colors.length >= 2);
      for (const c of colors) assert.match(c, /^#[0-9A-F]{6}$/i);
    }
  }
});

test("均匀抽样与色带插值", () => {
  assert.deepEqual(downsampleEvenly(["a", "b", "c", "d", "e", "f"], 3), ["a", "c", "f"]);
  assert.deepEqual(rampColors(["#000000", "#FFFFFF"], 3).map((c) => c[0]), [0, 128, 255]);
  assert.equal(paletteColors("viridis", null), PALETTES.continuous.viridis);
  assert.deepEqual(paletteColors(["#111111", "#222222"], null), ["#111111", "#222222"]);
});

test("元数据：分隔符、引号、键猜测与类型识别", () => {
  const tree = parseNewick("((a:1,b:1):1,(c:1,d:1):1);");
  const table = tableFromText('name,dnds,grp\na,0.5,"x,y"\nb,1.5,z\nc,NA,z\nzz,2,q\n', "m.csv");
  const key = guessKey(tree, table);
  assert.deepEqual(key, { treeBy: "label", dataBy: "name" });
  const { meta } = buildMeta(tree, table, key);
  assert.equal(meta.key, "name");
  assert.equal(meta.matched, 3);
  assert.equal(meta.columns.get("dnds").kind, "num");
  assert.ok(Number.isNaN(meta.columns.get("dnds").num[2]));
  assert.equal(meta.columns.get("grp").kind, "cat");
  assert.equal(meta.columns.get("grp").str[0], "x,y");
  assert.throws(() => guessKey(tree, tableFromText("name,v\nq1,1\nq2,2\n", "m.csv")), { code: "noKey" });
  const dup = buildMeta(tree, tableFromText("name,v\na,1\na,2\n", "m.csv"), { treeBy: "label", dataBy: "name" });
  assert.equal(dup.meta, null);
  assert.deepEqual(dup.report.duplicates, { count: 1, examples: ["a"] });
  const tsv = tableFromText("id\tv\na\t1\nd\t2\n", "m.tsv");
  assert.equal(guessKey(tree, tsv).dataBy, "id");
});

test("同一字段连续图层共用色标范围（分支覆盖全部节点，tip 点仅 tip）", () => {
  const tree = parseNewick("((a:1,b:1):1,(c:1,d:1):1);");
  const num = new Float64Array(tree.N).fill(NaN);
  for (let v = 0; v < tree.n; v++) num[v] = v;
  num[tree.root] = 100;
  const meta = { columns: new Map([["x", { kind: "num", num }]]) };
  const spec = { field: "x", palette: null, naColor: null };
  const points = makeLayer("tip_points", { colorBy: spec });
  const layers = [treeLayer(), points];
  const both = computeMappings({ tree, meta, branchSpec: spec, layers });
  const only = computeMappings({ tree, meta, branchSpec: null, layers });
  assert.equal(both.legends.length, 1);
  assert.equal(both.legends[0].hi, 100);
  assert.equal(only.legends[0].hi, tree.n - 1);
  assert.notDeepEqual(both.colors[points.id].subarray(8, 12), only.colors[points.id].subarray(8, 12));
});

test("沿枝渐变与 R 的 continuous = TRUE 逐段一致（插值、色板、NA、多种布局）", async () => {
  const { GRADIENT_STEPS, gradientStepColor } = await import("../src/colormap.js");
  const g = JSON.parse(readFileSync(new URL("./fixtures/gradient.json", import.meta.url), "utf8"));
  const tree = parseNewick(g.newick);
  const num = new Float64Array(tree.N).fill(NaN);
  for (const row of g.data) if (row.val != null) num[row.node - 1] = row.val;
  const meta = { columns: new Map([["val", { kind: "num", num }]]) };
  const toHex = (c) => "#" + c.slice(0, 3).map((b) => b.toString(16).padStart(2, "0")).join("").toUpperCase();
  for (const c of g.cases) {
    const spec = { field: "val", palette: c.palette ?? null, naColor: c.na_color ?? null, continuous: true };
    const collapsed = new Uint8Array(tree.N);
    if (c.collapse) collapsed[c.collapse - 1] = 1;
    const lay = layoutY(tree, collapsed);
    const app = { tree, lay, meta, branchSpec: spec, layers: [treeLayer()] };
    const { gradient } = computeMappings(app);
    assert.ok(gradient, c.layout);
    let checked = 0;
    for (const [id, colors] of Object.entries(c.colors)) {
      const v = Number(id) - 1;
      assert.equal(colors.length, GRADIENT_STEPS);
      for (let k = 0; k < GRADIENT_STEPS; k++) {
        const got = toHex(gradientStepColor(gradient, v, k));
        const want = colors[k];
        const d = [1, 3, 5].map((o) => Math.abs(parseInt(got.slice(o, o + 2), 16) - parseInt(want.slice(o, o + 2), 16)));
        assert.ok(Math.max(...d) <= 2, `${c.layout} node ${id} step ${k}: ${got} vs ${want}`);
        checked++;
      }
    }
    const visible = lay.hidden.reduce((n, h) => n + (h ? 0 : 1), 0);
    assert.equal(checked, (visible - 1) * GRADIENT_STEPS, c.layout);
  }
  const off = { tree, meta, branchSpec: { field: "val", palette: null, naColor: null, continuous: false }, layers: [treeLayer()] };
  assert.equal(computeMappings(off).gradient, null);
});

test("关闭的图层不参与色标：中间关闭时分支与节点点仍共用一个图例", () => {
  const tree = parseNewick("((a:1,b:1):1,(c:1,d:1):1);");
  const col = () => ({ kind: "num", num: Float64Array.from({ length: tree.N }, (_, i) => i) });
  const meta = { columns: new Map([["x", col()], ["y", col()]]) };
  const by = (field) => ({ field, palette: null, naColor: null });
  const tip = (visible) => makeLayer("tip_points", { colorBy: by("y") }, { visible });
  const node = makeLayer("node_points", { colorBy: by("x") });
  const keys = (visible) => {
    const layers = [treeLayer(), tip(visible), node];
    const name = (k) => (k === "branch" ? k : layers.find((l) => l.id === k).type);
    return computeMappings({ tree, meta, branchSpec: by("x"), layers }, false, false).legends.map((l) => l.keys.map(name).join("+"));
  };
  assert.deepEqual(keys(false), ["branch+node_points"]);
  assert.deepEqual(keys(true), ["branch", "tip_points", "node_points"]);
});

test("MetBrewer 与 lisa 色板完整内置，名称不与其他色板重复", () => {
  assert.equal(Object.keys(PALETTES.metbrewer).length, 56);
  assert.equal(Object.keys(PALETTES.lisa).length, 128);
  const names = Object.values(PALETTES).flatMap((k) => Object.keys(k));
  assert.equal(new Set(names).size, names.length);
  assert.equal(paletteColors("VanGogh1", null), PALETTES.metbrewer.VanGogh1);
  assert.equal(paletteColors("lisa::PabloPicasso", null), PALETTES.lisa.PabloPicasso);
  assert.equal(paletteColors("metbrewer::PabloPicasso", "fb"), "fb");
});

test("色盘容量不足时离散变量插值扩展，连续变量可用任意内置色板", () => {
  const cap = PALETTES.lisa.PabloPicasso.length;
  const out = discreteColors("PabloPicasso", cap + 4);
  assert.equal(out.length, cap + 4);
  assert.deepEqual(out[0].slice(0, 3), hexRgba(PALETTES.lisa.PabloPicasso[0]).slice(0, 3));
  assert.equal(discreteColors("VanGogh1", 3).length, 3);
  assert.equal(rampColors(paletteColors("Hokusai1", null), 256).length, 256);
});
