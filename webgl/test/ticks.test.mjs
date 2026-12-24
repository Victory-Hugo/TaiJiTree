import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { axisTicks } from "../src/ticks.js";

const cases = JSON.parse(readFileSync(new URL("./fixtures/ticks.json", import.meta.url), "utf8"));
const first = (x) => (Array.isArray(x) ? x : [x]);

test("坐标轴刻度与标签与 ggplot2 一致（60 个随机范围）", () => {
  for (const c of cases) {
    const lo = first(c.lo)[0];
    const hi = first(c.hi)[0];
    const got = axisTicks(lo, hi);
    const breaks = first(c.breaks);
    assert.equal(got.breaks.length, breaks.length, `范围 ${lo}..${hi}`);
    got.breaks.forEach((b, i) => assert.ok(Math.abs(b - breaks[i]) <= 1e-9 * Math.max(1, Math.abs(breaks[i])), `刻度 ${b} 对 ${breaks[i]}（${lo}..${hi}）`));
    assert.deepEqual(got.labels, first(c.labels), `标签（${lo}..${hi}）`);
  }
});

test("坐标轴标签按可用长度减少刻度，取值与 R 的 extra_breaks() 一致", async () => {
  const { fitTicks } = await import("../src/ticks.js");
  const need = 2.057299;
  assert.deepEqual(fitTicks(0, 99, Infinity, need).breaks, [0, 25, 50, 75]);
  assert.deepEqual(fitTicks(0, 99, 8.4, need).breaks, [0, 25, 50, 75]);
  assert.deepEqual(fitTicks(0, 99, 4, need).breaks, [0, 75]);
  assert.deepEqual(fitTicks(0, 99, 2, need).breaks, [0]);
  for (const room of [Infinity, 8.4, 6, 4, 2]) {
    const { breaks } = fitTicks(0, 99, room, need);
    for (let i = 1; i < breaks.length; i++) assert.ok(((breaks[i] - breaks[i - 1]) / 99) * room >= need);
  }
});
