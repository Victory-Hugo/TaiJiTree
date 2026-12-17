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
