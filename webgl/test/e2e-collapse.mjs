import { chromium } from "playwright-core";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import assert from "node:assert/strict";
import { generate } from "../tools/trees.mjs";
import { openGroups } from "./gui.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const exe = [
  "chromium_headless_shell-1217/chrome-headless-shell-linux64/chrome-headless-shell",
  "chromium_headless_shell-1208/chrome-headless-shell-linux64/chrome-headless-shell",
]
  .map((p) => join(homedir(), ".cache/ms-playwright", p))
  .find(existsSync);

const browser = await chromium.launch({
  executablePath: process.env.CHROME || exe,
  args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"],
});
const page = await browser.newPage({ viewport: { width: 1300, height: 800 } });
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));
page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
await page.goto((pathToFileURL(join(root, "index.html")).href + "?legacyFixture"));
await page.waitForFunction(() => window.taijitree?.tree);
await openGroups(page, "collapse");
await page.evaluate((t) => window.taijitree.load(t), generate("random", 3000, 21));

const state = () =>
  page.evaluate(() => {
    const a = window.taijitree;
    const t = a.tree;
    let h = 2166136261;
    for (const arr of [t.parent, t.branch, t.nodeId ?? new Int32Array(0), t.tipCount, t.x]) {
      const u = new Uint8Array(arr.buffer, arr.byteOffset, arr.byteLength);
      for (let i = 0; i < u.length; i++) h = Math.imul(h ^ u[i], 16777619) >>> 0;
    }
    return { rows: a.lay.rows, collapsed: a.collapsed.reduce((s, c) => s + c, 0), wedges: a.wedgeNodes.length, topology: h, frames: a.frames };
  });

const nodePos = (v) =>
  page.evaluate((id) => {
    const a = window.taijitree;
    const r = a.canvas.getBoundingClientRect();
    return {
      x: r.left + (a.tree.x[id] - a.view.cx) * a.view.sx + a.view.w / 2,
      y: r.top + a.view.screenY(a.lay.y[id]),
    };
  }, v);

const pickInternal = (lo, hi) =>
  page.evaluate(([l, h]) => {
    const t = window.taijitree.tree;
    for (let v = t.n + 1; v < t.N; v++) if (t.tipCount[v] >= l && t.tipCount[v] <= h) return v;
    return -1;
  }, [lo, hi]);

const viewOf = () => page.evaluate(() => ({ cy: window.taijitree.view.cy, cx: window.taijitree.view.cx, sy: window.taijitree.view.sy, sx: window.taijitree.view.sx }));
const settled = () => page.waitForFunction(() => !window.taijitree.ticking);
await page.mouse.move(600, 400);
const v0 = await viewOf();
const anchor = await page.evaluate(() => {
  const v = window.taijitree.view;
  const r = document.getElementById("gl").getBoundingClientRect();
  return v.toWorld(600 - r.left, 400 - r.top);
});
await page.mouse.wheel(0, -200);
await settled();
const vUp = await viewOf();
assert.ok(vUp.sy > v0.sy && vUp.sx > v0.sx, "滚轮向上应放大");
const held = await page.evaluate(([x, y]) => {
  const v = window.taijitree.view;
  const r = document.getElementById("gl").getBoundingClientRect();
  const p = v.toWorld(600 - r.left, 400 - r.top);
  return Math.hypot((p.x - x) * v.sx, (p.y - y) * v.sy);
}, [anchor.x, anchor.y]);
assert.ok(held < 0.5, "缩放应锚定鼠标位置");
await page.mouse.wheel(0, 200);
await settled();
const vDown = await viewOf();
assert.ok(Math.abs(vDown.sy / v0.sy - 1) < 1e-6 && Math.abs(vDown.cy - v0.cy) < 1e-6, "滚轮反向应还原");
await page.mouse.wheel(0, 200);
await settled();
assert.ok((await viewOf()).sy < v0.sy, "滚轮向下应缩小");
await page.evaluate(() => window.taijitree.fit());

const base = await state();
assert.equal(base.collapsed, 0);

const v1 = await pickInternal(30, 120);
assert.ok(v1 > 0);
let pos = await nodePos(v1);
await page.mouse.click(pos.x, pos.y);
assert.equal(await page.evaluate(() => window.taijitree.selected), v1, "单击应选中目标节点");

const f0 = (await state()).frames;
await page.locator("#propsCollapse").click();
let s = await state();
assert.ok(s.frames > f0, "按钮折叠应在同一次操作内重绘");
assert.equal(s.collapsed, 1);
assert.equal(s.wedges, 1);
assert.equal(s.rows, base.rows, "默认折叠保留原行数");
assert.equal(s.topology, base.topology, "折叠不应改变拓扑、节点号和分支长度");

await page.fill("#collapseH", "0.2");
await page.locator("#collapseH").dispatchEvent("change");
s = await state();
assert.ok(s.rows < base.rows, "折叠高度比例应压缩占用行数");
await page.fill("#collapseH", "1");
await page.locator("#collapseH").dispatchEvent("change");
assert.equal((await state()).rows, base.rows);

await page.locator("#propsCollapse").click();
s = await state();
assert.equal(s.collapsed, 0);
assert.equal(s.rows, base.rows);

pos = await nodePos(v1);
await page.mouse.dblclick(pos.x, pos.y);
s = await state();
assert.equal(s.collapsed, 1, "双击应折叠");
assert.equal(s.wedges, 1);
const wedgePos = await page.evaluate((v) => {
  const a = window.taijitree;
  const r = a.canvas.getBoundingClientRect();
  const px = (wx) => r.left + (wx - a.view.cx) * a.view.sx + a.view.w / 2;
  const py = (wy) => r.top + a.view.screenY(wy);
  return { x: px(a.tree.x[v] + 0.8 * (a.tree.maxX[v] - a.tree.x[v])), y: py(a.lay.y[v]) };
}, v1);
await page.mouse.dblclick(wedgePos.x, wedgePos.y);
s = await state();
assert.equal(s.collapsed, 0, "双击楔形内部应展开");
assert.equal(s.topology, base.topology);

await page.fill("#collapseH", "0.2");
await page.locator("#collapseH").dispatchEvent("change");
await page.fill("#smallN", "25");
await page.locator("#collapseSmall").click();
s = await state();
assert.ok(s.collapsed > 20 && s.wedges === s.collapsed, `批量折叠 ${s.collapsed}`);
assert.ok(s.rows < base.rows / 2);
const batchRows = s.rows;
await page.locator("#expand").click();
s = await state();
assert.equal(s.collapsed, 0);
assert.equal(s.rows, base.rows);
assert.equal(s.topology, base.topology);
await page.fill("#collapseH", "1");
await page.locator("#collapseH").dispatchEvent("change");

const nested = await page.evaluate(() => {
  const a = window.taijitree;
  const t = a.tree;
  const pickOuter = () => {
    for (let v = t.n + 1; v < t.N; v++) if (t.tipCount[v] >= 200 && t.tipCount[v] <= 600) return v;
  };
  const outer = pickOuter();
  const inner = t.firstChild[outer] >= t.n ? t.firstChild[outer] : t.nextSibling[t.firstChild[outer]];
  const innerKid = t.firstChild[inner];
  a.setCollapseHeight({ rel: 0 });
  const before = Array.from(a.lay.y);
  a.toggleCollapse(inner);
  const innerRows = a.lay.rows;
  a.toggleCollapse(outer);
  const outerRows = a.lay.rows;
  const visibleWedges = a.wedgeNodes.length;
  a.toggleCollapse(outer);
  const stillInner = a.collapsed[inner] === 1 && a.lay.hidden[innerKid] === 1 && a.lay.rows === innerRows;
  a.expandAll();
  a.setCollapseHeight({ rel: 1 });
  const restored = Array.from(a.lay.y).every((y, i) => y === before[i]);
  return { innerRows, outerRows, visibleWedges, stillInner, restored };
});
assert.ok(nested.outerRows < nested.innerRows);
assert.equal(nested.visibleWedges, 1, "外层折叠后只显示外层楔形");
assert.ok(nested.stillInner, "展开外层后内层保持折叠");
assert.ok(nested.restored, "全部展开后坐标应复原");

const bigV = await page.evaluate(() => {
  const t = window.taijitree.tree;
  let best = -1;
  for (let v = t.n + 1; v < t.N; v++) if (t.tipCount[v] > 150 && t.tipCount[v] < 900 && (best < 0 || t.tipCount[v] > t.tipCount[best])) best = v;
  window.taijitree.collapsed[best] = 1;
  window.taijitree.rebuild();
  return best;
});

const gaps = [];
for (const factor of [0.12, 0.6, 1, 4, 12]) {
  await page.waitForFunction(() => !window.taijitree.ticking);
  await page.evaluate(([v, f]) => {
    const a = window.taijitree;
    a.fit();
    a.view.zoomAt(a.view.w / 2, a.view.h / 2, f ** 0.5, f);
    a.view.cx = a.tree.x[v] + 1;
    a.view.cy = a.lay.y[v];
    a.renderNow(true);
  }, [bigV, factor]);
  const png = (await page.locator("#gl").screenshot()).toString("base64");
  const probe = await page.evaluate(
    async ([b64, v]) => {
      const a = window.taijitree;
      const img = await createImageBitmap(await (await fetch(`data:image/png;base64,${b64}`)).blob());
      const c = new OffscreenCanvas(img.width, img.height);
      const ctx = c.getContext("2d");
      ctx.drawImage(img, 0, 0);
      const px = Math.round((a.tree.x[v] - a.view.cx) * a.view.sx + a.view.w / 2);
      const py = Math.round(a.view.screenY(a.lay.y[v]));
      const dark = (x, y) => {
        for (let dy = -1; dy <= 1; dy++) {
          const d = ctx.getImageData(x, y + dy, 1, 1).data;
          if (d[0] < 235 || d[1] < 235 || d[2] < 235) return true;
        }
        return false;
      };
      const row = [];
      for (let x = px - 8; x <= px + 10; x++) row.push(dark(x, py));
      const bx = Math.round((a.tree.maxX[v] - a.view.cx) * a.view.sx + a.view.w / 2);
      const inView = bx + 4 < img.width;
      return {
        sy: a.view.sy,
        row,
        inside: px > 8 && px < img.width - 12 && py > 2 && py < img.height - 2,
        lengthOk: !inView || (dark(bx - 2, py) && !dark(bx + 3, py)),
      };
    },
    [png, bigV]
  );
  gaps.push(probe);
  assert.ok(probe.inside, "目标节点应在视口内");
  assert.ok(probe.lengthOk, `缩放 ${factor}：楔形右缘应与子树最长 tip 对齐`);
  assert.ok(probe.row.every(Boolean), `缩放 ${factor}（sy=${probe.sy.toFixed(3)}）折叠图形与节点之间出现间隙：${probe.row.map(Number).join("")}`);
}

await page.addStyleTag({ content: "pre { display: none }" });
const extent = async (lod) => {
  await page.evaluate(([l]) => {
    const a = window.taijitree;
    a.opts = { cull: true, lod: l };
    a.expandAll();
    a.fit();
    a.renderNow(true);
  }, [lod]);
  const png = (await page.locator("#gl").screenshot()).toString("base64");
  return page.evaluate(async ([b64]) => {
    const a = window.taijitree;
    const img = await createImageBitmap(await (await fetch(`data:image/png;base64,${b64}`)).blob());
    const c = new OffscreenCanvas(img.width, img.height);
    const ctx = c.getContext("2d");
    ctx.drawImage(img, 0, 0);
    const data = ctx.getImageData(0, 0, img.width, img.height).data;
    let right = 0;
    for (let y = 0; y < img.height; y++) {
      for (let x = img.width - 1; x > right; x--) {
        const i = (y * img.width + x) * 4;
        if (data[i] < 200 && data[i + 1] < 200 && data[i + 2] < 200) {
          right = x;
          break;
        }
      }
    }
    return { right, expected: (a.tree.maxX[a.tree.root] - a.view.cx) * a.view.sx + a.view.w / 2, lod: a.opts.lod, lodLevel: Math.max(0, Math.floor(-Math.log2(a.view.sy)) - 1) };
  }, [png]);
};
await page.evaluate((t) => window.taijitree.load(t), generate("random", 10000, 3));
const off = await extent(false);
const on = await extent(true);
assert.ok(on.lodLevel > 0, "该规模下 LOD 应生效");
assert.ok(Math.abs(off.right - off.expected) <= 2, `关闭 LOD 时最右端应对齐最长 tip：${off.right} 对 ${off.expected}`);
assert.ok(Math.abs(on.right - on.expected) <= 2, `开启 LOD 时最右端也应对齐最长 tip：${on.right} 对 ${on.expected}`);

const glError = await page.evaluate(() => window.taijitree.renderer.glError());
assert.equal(glError, 0);
assert.deepEqual(errors, []);
await browser.close();
console.log(`折叠 e2e 通过：按钮、双击、楔形内双击、批量折叠 ${batchRows} 行、嵌套折叠、${gaps.length} 个缩放级别无间隙`);
