import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { controlPoints, curvePoints } from "../src/xspline.js";

const cases = JSON.parse(readFileSync(new URL("./fixtures/xspline.json", import.meta.url), "utf8"));
const arr = (x) => (Array.isArray(x) ? x : [x]);

function distanceToPolyline(px, py, line) {
  let best = Infinity;
  for (let i = 0; i + 3 < line.length; i += 2) {
    const [ax, ay, bx, by] = [line[i], line[i + 1], line[i + 2], line[i + 3]];
    const dx = bx - ax;
    const dy = by - ay;
    const len2 = dx * dx + dy * dy;
    const t = len2 > 0 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len2)) : 0;
    best = Math.min(best, Math.hypot(px - (ax + t * dx), py - (ay + t * dy)));
  }
  return best;
}

test("控制点与 grid::calcControlPoints 一致", () => {
  for (const c of cases) {
    const [cx, cy] = controlPoints(c.x1, c.y1, c.x2, c.y2, c.curvature, c.ncp);
    arr(c.cx).forEach((v, i) => assert.ok(Math.abs(cx[i] - v) < 1e-9, `cx ${i}: ${cx[i]} vs ${v}`));
    arr(c.cy).forEach((v, i) => assert.ok(Math.abs(cy[i] - v) < 1e-9, `cy ${i}: ${cy[i]} vs ${v}`));
  }
});

test("X 样条曲线与 grid 的 xsplinePoints 一致（R 的每个采样点都落在曲线上）", () => {
  for (const c of cases) {
    const line = curvePoints(c.x1, c.y1, c.x2, c.y2, c.curvature, c.ncp, 200);
    const px = arr(c.px);
    const py = arr(c.py);
    const chord = Math.hypot(c.x2 - c.x1, c.y2 - c.y1);
    let worst = 0;
    for (let i = 0; i < px.length; i++) worst = Math.max(worst, distanceToPolyline(px[i], py[i], line));
    assert.ok(worst < chord * 2e-3, `曲线偏差 ${worst} 对弦长 ${chord}（curvature ${c.curvature}, ncp ${c.ncp}）`);
    assert.ok(Math.hypot(px[0] - line[0], py[0] - line[1]) < 1e-6 && Math.hypot(px.at(-1) - line.at(-2), py.at(-1) - line.at(-1)) < 1e-6, "端点一致");
  }
});

test("曲率为 0 时为直线", () => {
  assert.deepEqual(curvePoints(0, 0, 1, 2, 0), [0, 0, 1, 2]);
});
