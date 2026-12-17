import { chromium } from "playwright-core";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import assert from "node:assert/strict";
import { installHelpers } from "./layerhelp.mjs";
import { generate } from "../tools/trees.mjs";
import { openProps } from "./propshelp.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const shots = join(root, "screenshots");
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
const page = await browser.newPage({ viewport: { width: 1300, height: 900 }, locale: "zh-CN" });
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));
page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
await page.goto((pathToFileURL(join(root, "index.html")).href + "?legacyFixture"));
await page.waitForFunction(() => window.taijitree?.tree);
await openProps(page);
await installHelpers(page);
await page.evaluate((t) => window.taijitree.load(t), generate("random", 300, 5));

const settled = () => page.waitForFunction(() => !window.taijitree.ticking);
const view = () => page.evaluate(() => ({ ...window.taijitree.view }));
const pick = (lo, hi, skip = -1) =>
  page.evaluate(([l, h, s]) => {
    const t = window.taijitree.tree;
    for (let v = t.n + 1; v < t.N; v++) if (v !== s && t.tipCount[v] >= l && t.tipCount[v] <= h) return v;
    return -1;
  }, [lo, hi, skip]);

/* RGBA of the WebGL canvas at CSS px (x, y), read from the same frame */
const pixelAt = (points) =>
  page.evaluate((pts) => {
    const a = window.taijitree;
    a.renderNow(true);
    const { g } = window.tt.composite();
    const dpr = a.canvas.width / a.view.w;
    return pts.map(([x, y]) => Array.from(g.getImageData(Math.round(x * dpr), Math.round(y * dpr), 1, 1).data));
  }, points);
const screenOf = (v, dx = 0, dy = 0) =>
  page.evaluate(([id, ox, oy]) => {
    const a = window.taijitree;
    const [x, y] = a.scene.point(id);
    return [(x - a.view.cx) * a.view.sx + a.view.w / 2 + ox, a.view.screenY(y) + oy];
  }, [v, dx, dy]);
const zoomOn = (v, fx) =>
  page.evaluate(([id, f]) => {
    const a = window.taijitree;
    const [x, y] = a.scene.point(id);
    a.cancelMotion();
    a.fit();
    a.view.zoomAt(a.view.w / 2, a.view.h / 2, f, f);
    a.view.cx = x + 1;
    a.view.cy = y;
    a.renderNow(true);
  }, [v, fx]);

const nodeA = await pick(30, 60);
const nodeB = await pick(8, 20, nodeA);
assert.ok(nodeA > 0 && nodeB > 0);

// 1. After collapsing, the MRCA dot is kept and drawn above the triangle; it stays after repeated collapse, expand and selection
await page.evaluate(() => window.tt.style("nodePoints", { on: true, size: 4 }));
for (let round = 0; round < 3; round++) {
  await page.evaluate((v) => window.taijitree.toggleCollapse(v), nodeA);
  await settled();
  await zoomOn(nodeA, 6);
  const has = await page.evaluate((v) => {
    const a = window.taijitree;
    const [x, y] = a.scene.point(v);
    const g = window.tt.groups().find((g) => g.owner === window.tt.layer("nodePoints").id);
    for (let i = 0; i < g.count; i++) if (g.pos[i * 2] === Math.fround(x) && g.pos[i * 2 + 1] === Math.fround(y)) return true;
    return false;
  }, nodeA);
  assert.ok(has, `第 ${round + 1} 次折叠后 MRCA 应在点图层中`);
  const [px, py] = await screenOf(nodeA);
  const [dot] = await pixelAt([[px, py]]);
  assert.ok(dot[0] < 40 && dot[1] < 40 && dot[2] < 40, `折叠后 MRCA 圆点应为黑色并位于三角形之上 ${dot}`);
  await page.evaluate((v) => window.taijitree.select(v), nodeA);
  await settled();
  const [selDot] = await pixelAt([[px, py]]);
  assert.ok(selDot[2] > selDot[0] || selDot[0] < 40, "选中后节点仍可见");
  await page.evaluate((v) => window.taijitree.toggleCollapse(v), nodeA);
  await settled();
  await page.evaluate(() => window.taijitree.select(-1));
}
await page.evaluate(() => window.tt.style("nodePoints", { on: false }));

// 2. Antialiasing of the triangle hypotenuse: continuous intermediate gray levels appear near it, not only fill colour and white
await page.evaluate((v) => window.taijitree.toggleCollapse(v), nodeA);
await settled();
await zoomOn(nodeA, 2);
const edgeLevels = await page.evaluate((v) => {
  const a = window.taijitree;
  a.renderNow(true);
  const { canvas: c, g } = window.tt.composite();
  const t = a.scene.wedgePolygon(v, a.wedgeMode);
  const dpr = a.canvas.width / a.view.w;
  const X = (x) => ((x - a.view.cx) * a.view.sx + a.view.w / 2) * dpr;
  const Y = (y) => a.view.screenY(y) * dpr;
  const x0 = Math.round(X(t[0]) + 4);
  const x1 = Math.min(Math.round(X(t[2]) - 4), c.width - 2);
  const seen = new Set();
  for (let x = x0; x < x1; x++) {
    const f = (x - X(t[0])) / (X(t[2]) - X(t[0]));
    const yEdge = Y(t[1]) + (Y(t[3]) - Y(t[1])) * f;
    for (let y = Math.floor(yEdge) - 3; y <= Math.ceil(yEdge) + 3; y++) {
      const d = g.getImageData(x, y, 1, 1).data;
      seen.add(d[0] + "," + d[1] + "," + d[2]);
    }
  }
  return seen.size;
}, nodeA);
assert.ok(edgeLevels >= 12, `斜边应有平滑的中间灰阶（${edgeLevels}）`);
await page.screenshot({ path: join(shots, "interaction-wedge-aa.png"), clip: { x: 0, y: 0, width: 1300, height: 900 } });

// 3. Opacity semantics: 0 fully transparent, 0.5 translucent, 1 opaque; fill and border are independent
const fillRgb = [70, 130, 180];
for (const collapsed of [true, false]) {
  await page.evaluate(([v, c]) => {
    const a = window.taijitree;
    if (!!a.collapsed[v] !== c) a.toggleCollapse(v);
    for (const l of a.layers.filter((l) => l.type === "highlight")) a.removeLayer(l.id);
  }, [nodeA, collapsed]);
  await settled();
  await zoomOn(nodeA, 1);
  await page.evaluate((v) => window.taijitree.select(-1), nodeA);
  const probeOf = () =>
    page.evaluate(() => {
      const a = window.taijitree;
      const t = window.tt.draws().find((d) => !d.lines).verts;
      const x = (t[0] + t[2] + t[4]) / 3;
      const y = (t[1] + t[3] + t[5]) / 3;
      return [(x - a.view.cx) * a.view.sx + a.view.w / 2, a.view.screenY(y)];
    });
  for (const alpha of [0, 0.5, 1]) {
    await page.evaluate(([v, al]) => {
      const a = window.taijitree;
      const h = a.layerAt(v, "highlight");
      if (h) a.setLayerParams(h.id, { alpha: al });
      else a.addHighlight(v, { alpha: al });
    }, [nodeA, alpha]);
    const [c] = await pixelAt([await probeOf()]);
    const want = fillRgb.map((f) => Math.round(alpha * f + (1 - alpha) * 255));
    assert.ok(c.slice(0, 3).every((x, i) => Math.abs(x - want[i]) <= 2), `${collapsed ? "折叠" : "展开"} 不透明度 ${alpha}: ${c} 应为 ${want}`);
  }
  // Opacity 0 + border: the border is still visible, the fill is not
  await page.evaluate((v) => {
    const a = window.taijitree;
    a.setLayerParams(a.layerAt(v, "highlight").id, { alpha: 0, border: "#112233", borderRgba: [17, 34, 51, 255], linewidth: 0.8 });
  }, nodeA);
  const [inner] = await pixelAt([await probeOf()]);
  assert.ok(inner.slice(0, 3).every((x) => x >= 253), `不透明度 0 时填充不可见 ${inner}`);
  const borderInk = await page.evaluate(() => {
    const a = window.taijitree;
    const d = window.tt.draws().find((d) => d.lines);
    return d && d.width;
  });
  assert.ok(borderInk > 2, `边框宽度应按 px 传入渲染 ${borderInk}`);
}
await page.evaluate(() => {
  const a = window.taijitree;
  for (const l of a.layers.filter((l) => l.type === "highlight")) a.removeLayer(l.id);
});

// 4. Wheel: up zooms in, down zooms out, anchored at the mouse position; dragging pans; scrolling a popup does not zoom
await page.evaluate(() => {
  const a = window.taijitree;
  a.expandAll();
  a.cancelMotion();
  a.fit();
});
await settled();
await page.mouse.move(700, 380);
const w0 = await view();
const anchorWorld = await page.evaluate(() => {
  const r = document.getElementById("gl").getBoundingClientRect();
  return window.taijitree.view.toWorld(700 - r.left, 380 - r.top);
});
await page.mouse.wheel(0, -120);
await settled();
const w1 = await view();
assert.ok(w1.sx > w0.sx && w1.sy > w0.sy, "滚轮向上应放大");
const heldAfter = await page.evaluate(([x, y]) => {
  const r = document.getElementById("gl").getBoundingClientRect();
  const p = window.taijitree.view.toWorld(700 - r.left, 380 - r.top);
  return Math.hypot((p.x - x) * window.taijitree.view.sx, (p.y - y) * window.taijitree.view.sy);
}, [anchorWorld.x, anchorWorld.y]);
assert.ok(heldAfter < 0.5, `缩放中心应锚定鼠标位置（偏移 ${heldAfter}px）`);
await page.mouse.wheel(0, 120);
await settled();
const w2 = await view();
assert.ok(w2.sx < w1.sx && Math.abs(w2.sx / w0.sx - 1) < 1e-6, "滚轮向下应缩小并可还原");

// Continuous wheel: targets accumulate without waiting for the previous animation
const before = await view();
const factors = await page.evaluate(() => {
  const c = document.getElementById("gl");
  const r = c.getBoundingClientRect();
  let product = 1;
  for (let i = 0; i < 12; i++) {
    const dy = -60;
    product *= Math.exp(-dy * 0.0015);
    c.dispatchEvent(new WheelEvent("wheel", { deltaY: dy, clientX: r.left + 500, clientY: r.top + 300, bubbles: true, cancelable: true }));
  }
  return product;
});
await settled();
const after = await view();
assert.ok(Math.abs(after.sy / before.sy / factors - 1) < 1e-9, `连续滚轮应累计缩放 ${after.sy / before.sy} vs ${factors}`);

// Left-button drag pans; right button does not pan
await page.evaluate(() => window.taijitree.fit());
await settled();
const p0 = await view();
await page.mouse.move(600, 400);
await page.mouse.down({ button: "right" });
await page.mouse.move(680, 440, { steps: 4 });
await page.mouse.up({ button: "right" });
const pRight = await view();
assert.equal(pRight.cx, p0.cx, "右键拖动不应平移");
await page.mouse.move(600, 400);
await page.mouse.down();
await page.mouse.move(680, 440, { steps: 4 });
await page.mouse.up();
const pLeft = await view();
assert.ok(pLeft.cx < p0.cx && pLeft.cy < p0.cy + 1e6 && pLeft.cx !== p0.cx, "左键拖动应平移");

// Scrolling inside a popup does not zoom the canvas
await page.evaluate((v) => window.taijitree.select(v), nodeB);
await page.waitForSelector("#props:not([hidden])");
await page.evaluate(() => window.taijitree.addHighlight(window.taijitree.selected));
await settled();
const box = await page.locator("#props .props-body").boundingBox();
const s0 = await view();
await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
await page.mouse.wheel(0, 300);
await page.mouse.wheel(0, -300);
await settled();
assert.deepEqual(await view(), s0, "浮窗滚动不应缩放画布");

// 5. Animation: repeated collapse / expand clicks and interruptions end in the correct state
const structure = () =>
  page.evaluate(() => {
    const a = window.taijitree;
    return { collapsed: Array.from(a.collapsed).join(""), rows: a.lay.rows, N: a.tree.N, parent: Array.from(a.tree.parent).join(","), branch: Array.from(a.tree.branch).join(",") };
  });
const base = await structure();
// Slow frames skip the animation (software rendering under load can be slow), so the measured frame time is reset
// before each click; the clicks run in one task, each interrupting the animation the previous one started.
const running = await page.evaluate((v) => {
  const a = window.taijitree;
  a.select(-1);
  const seen = [];
  for (let i = 0; i < 4; i++) {
    a.frameMs = 0;
    a.toggleCollapse(v);
    seen.push(a.ticking && !!a.ghost);
  }
  return seen;
}, nodeA);
assert.deepEqual(running, [true, true, true, true], "折叠动画应在进行，并被下一次点击打断");
await settled();
const idle = await page.evaluate(() => {
  const a = window.taijitree;
  return { ghost: a.ghost, grow: a.grow, fade: a.fade, anim: a.anim };
});
assert.deepEqual(idle, { ghost: null, grow: null, fade: null, anim: null }, "动画结束后状态清空");
assert.deepEqual(await structure(), base, "连续折叠展开后拓扑、分支长度、行布局与原始一致");
const hit = await page.evaluate((v) => {
  const a = window.taijitree;
  a.toggleCollapse(v);
  a.cancelMotion();
  const [x, y] = a.scene.point(v);
  const px = (x - a.view.cx) * a.view.sx + a.view.w / 2;
  const py = a.view.screenY(y);
  return a.pickAt(px, py);
}, nodeA);
assert.equal(hit, nodeA, "折叠后 MRCA 的点击命中保持正确");
await page.evaluate((v) => window.taijitree.toggleCollapse(v), nodeA);
await settled();

// Collapse transition: the first frame still shows the picture before collapsing, the end shows the collapsed result
await page.evaluate(() => {
  const a = window.taijitree;
  a.cancelMotion();
  a.fit();
});
await settled();
const cross = await page.evaluate(
  async (v) => {
    const a = window.taijitree;
    const t = a.tree.tipLo[v] + 1;
    const [x, y] = a.scene.point(t);
    const px = (x - a.view.cx) * a.view.sx + a.view.w / 2 - 3;
    const py = a.view.screenY(y);
    const read = () => {
      a.renderNow(true);
      const { g } = window.tt.composite();
      return g.getImageData(Math.round(px), Math.round(py), 1, 1).data[0];
    };
    read();
    const old = read();
    a.toggleCollapse(v);
    const first = read();
    while (a.ticking) await new Promise((r) => requestAnimationFrame(r));
    const end = read();
    a.toggleCollapse(v);
    while (a.ticking) await new Promise((r) => requestAnimationFrame(r));
    return { old, first, end };
  },
  nodeA
);
assert.ok(cross.old < 120 && cross.first < cross.end - 40 && cross.end > cross.old + 60, `折叠过渡应从旧画面渐变到新画面 ${JSON.stringify(cross)}`);

// Collapsing in the middle of zooming causes no corruption
await page.mouse.move(700, 380);
await page.mouse.wheel(0, -200);
await page.evaluate((v) => window.taijitree.toggleCollapse(v), nodeA);
await settled();
assert.equal((await structure()).collapsed.includes("1"), true);
await page.evaluate((v) => window.taijitree.toggleCollapse(v), nodeA);
await settled();
assert.deepEqual(await structure(), base);

// 6. prefers-reduced-motion: no animation is created
await page.emulateMedia({ reducedMotion: "reduce" });
await page.evaluate(() => window.taijitree.fit());
await settled();
const r0 = await view();
const r1 = await page.evaluate(() => {
  const c = document.getElementById("gl");
  const r = c.getBoundingClientRect();
  c.dispatchEvent(new WheelEvent("wheel", { deltaY: -100, clientX: r.left + 400, clientY: r.top + 300, bubbles: true, cancelable: true }));
  const a = window.taijitree;
  const immediate = a.view.sx;
  a.toggleCollapse(a.tree.n + 3);
  return { immediate, ticking: a.ticking, anim: a.anim, ghost: a.ghost };
});
assert.ok(r1.immediate > r0.sx && !r1.anim && !r1.ghost, "减少动态效果时缩放与折叠即时生效");
await page.emulateMedia({ reducedMotion: "no-preference" });
await page.evaluate(() => window.taijitree.expandAll());
await settled();

// 7. Detailed highlight settings are on the left; switching node and collapse keep the layer parameters.
await page.evaluate(() => {
  const a = window.taijitree;
  for (const l of a.layers.filter((l) => l.type === "highlight")) a.removeLayer(l.id);
  a.cancelMotion(); a.fit();
});
await settled();
await page.evaluate((v) => window.taijitree.select(v), nodeA);
await page.waitForSelector("#props:not([hidden])");
assert.equal(await page.locator("#propsHlParams").count(), 0);
await page.click("#propsHighlight");
await page.waitForSelector("#highlightMore-fill");
const editNumber = async (id, value) => {
  await page.fill(id, value);
  await page.locator(id).dispatchEvent("change");
};
await editNumber("#highlightMore-alpha", "0");
await page.check("#highlightMore-border-on");
await page.fill("#highlightMore-border", "#cc3344");
await editNumber("#highlightMore-linewidth", "1");
await page.fill("#highlightMore-fill", "#224466");
const cur = () => page.evaluate((v) => {
  const h = window.taijitree.layerAt(v, "highlight")?.params;
  return h && { alpha: h.alpha, fill: h.fill, border: h.border, linewidth: h.linewidth };
}, nodeA);
const expected = {alpha:0, fill:"#224466", border:"#CC3344", linewidth:1};
assert.deepEqual(await cur(), expected);
await page.uncheck("#highlightMore-border-on");
assert.deepEqual(await cur(), {...expected, border:null});
await page.check("#highlightMore-border-on");
assert.deepEqual(await cur(), expected);
await page.evaluate((v) => window.taijitree.select(v), nodeB);
await page.evaluate((v) => window.taijitree.select(v), nodeA);
assert.deepEqual(await cur(), expected);
await page.click("#propsCollapse"); await settled();
assert.deepEqual(await cur(), expected);
await page.click("#propsCollapse"); await settled();
assert.deepEqual(await cur(), expected);
await page.locator("#props").screenshot({ path: join(shots, "interaction-popover-zh.png") });
await page.click("#propsHlRemove");
await page.waitForFunction(() => !window.tt.highlights().length);
assert.ok(!(await cur()));
await page.locator('#lang button[data-lang="en"]').click();
await page.locator("#props").screenshot({ path: join(shots, "interaction-popover-en.png") });

assert.equal(await page.evaluate(() => window.taijitree.renderer.glError()), 0);
assert.deepEqual(errors, [], errors.join("\n"));
await browser.close();
console.log("交互 e2e 通过：折叠三角形抗锯齿、MRCA 圆点、不透明度 0/0.5/1、滚轮缩放锚定与连续输入、拖动平移、浮窗滚动、折叠展开动画与中断、减少动态效果、局部高亮浮窗状态");
