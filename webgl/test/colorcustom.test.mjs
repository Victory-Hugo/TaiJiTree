import test from "node:test";
import assert from "node:assert/strict";
import { discreteColors, hexRgba, isLevelPalette, legendOf, mapColumn, levelsOf, scopeStats } from "../src/colormap.js";
import { insertStop, levelPaletteOf, matchLevels, startPalette, validHex } from "../src/palettecustom.js";

const col = { kind: "cat", str: ["Han", "Tibetan", "Yi", "Han", null, "Other"] };
const stats = scopeStats(col, [[0, 6]]);
const hex = (a, o) => "#" + [0, 1, 2].map((k) => a[o + k].toString(16).padStart(2, "0")).join("").toUpperCase();

test("逐类别色板：显式颜色优先，其余类别保持默认色板的位置颜色", () => {
  const levels = levelsOf(col, stats);
  assert.deepEqual(levels, ["Han", "Other", "Tibetan", "Yi"]);
  const base = discreteColors(null, 4);
  const cols = discreteColors({ Han: "#E64B35", Yi: "#00A087" }, 4, levels);
  assert.deepEqual(cols[0], hexRgba("#E64B35"));
  assert.deepEqual(cols[3], hexRgba("#00A087"));
  assert.deepEqual(cols[1], base[1]);
  assert.deepEqual(cols[2], base[2]);
  assert.equal(isLevelPalette({}), true);
  assert.equal(isLevelPalette(["#000000"]), false);
  assert.equal(isLevelPalette("viridis"), false);
});

test("类别颜色按类别名而不是排列位置绑定；新增类别不改变已有映射", () => {
  const palette = { Han: "#E64B35", Yi: "#00A087" };
  const a = mapColumn(col, { palette }, stats, 6);
  assert.equal(hex(a, 0), "#E64B35");
  assert.equal(hex(a, 3 * 4), "#E64B35");
  assert.equal(hex(a, 2 * 4), "#00A087");
  const more = { kind: "cat", str: ["Han", "Tibetan", "Yi", "Han", null, "Other", "Aaa"] };
  const b = mapColumn(more, { palette }, scopeStats(more, [[0, 7]]), 7);
  assert.equal(hex(b, 0), "#E64B35");
  assert.equal(hex(b, 2 * 4), "#00A087");
});

test("缺失值使用单独颜色；图例反映实际渲染颜色", () => {
  const spec = { field: "g", palette: { Tibetan: "#4DBBD5" }, naColor: "#8491B4" };
  const out = mapColumn(col, spec, stats, 6);
  assert.equal(hex(out, 4 * 4), "#8491B4");
  const lg = legendOf(col, spec, stats);
  const item = lg.items.find((i) => i.label === "Tibetan");
  assert.equal(hex(item.rgba, 0), "#4DBBD5");
  assert.equal(hex(out, 1 * 4), "#4DBBD5");
});

test("类别名 __proto__ / constructor 与同名类别按普通字符串处理", () => {
  const c = { kind: "cat", str: ["__proto__", "constructor", "toString"] };
  const palette = JSON.parse('{"__proto__": "#112233", "constructor": "#445566"}');
  const out = mapColumn(c, { palette }, scopeStats(c, [[0, 3]]), 3);
  assert.equal(hex(out, 0), "#112233");
  assert.equal(hex(out, 4), "#445566");
  assert.deepEqual(out.slice(8, 11), Uint8Array.from(discreteColors(null, 3)[2].slice(0, 3)));
});

test("编辑器起点：新建用默认色板，编辑保留当前色板；已固定的颜色不丢失", () => {
  const levels = ["a", "b", "c"].map((label) => ({ label }));
  const fresh = startPalette("new", "discrete", "okabeito", levels);
  assert.equal(fresh.a, hex(discreteColors(null, 3)[0], 0));
  const edit = startPalette("edit", "discrete", "okabeito", levels);
  assert.deepEqual({ ...edit }, { ...levelPaletteOf("okabeito", levels) });
  assert.notDeepEqual({ ...edit }, { ...fresh });
  const kept = startPalette("edit", "discrete", { a: "#123456", gone: "#ABCDEF" }, levels);
  assert.equal(kept.a, "#123456");
  assert.equal(kept.gone, "#ABCDEF");
  assert.equal(kept.b, hex(discreteColors(null, 3)[1], 0));
  const grad = startPalette("edit", "continuous", ["#000000", "#ffffff"], []);
  assert.deepEqual(grad, ["#000000", "#FFFFFF"]);
  assert.equal(startPalette("new", "continuous", ["#000000", "#ffffff"], []).length, 8);
});

test("渐变控制点插入取相邻颜色中点；HEX 校验与类别搜索", () => {
  assert.deepEqual(insertStop(["#000000", "#FFFFFF"], 0), ["#000000", "#808080", "#FFFFFF"]);
  assert.deepEqual(insertStop(["#000000", "#FFFFFF"], 1), ["#000000", "#FFFFFF", "#FFFFFF"]);
  assert.equal(validHex(" e64b35 "), "#E64B35");
  assert.equal(validHex("#abc"), "#AABBCC");
  assert.equal(validHex("12zz"), null);
  assert.equal(validHex("#12345"), null);
  const ls = ["Han", "Hui", "Yi"].map((label) => ({ label }));
  assert.deepEqual(matchLevels(ls, "h").map((l) => l.label), ["Han", "Hui"]);
  assert.equal(matchLevels(ls, "").length, 3);
});
