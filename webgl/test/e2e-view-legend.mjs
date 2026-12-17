// Interaction regressions: a newly dropped tree is fitted to the canvas (project restore keeps the saved view), legends stay
// inside the canvas whatever the history of drags and position changes, and wheel zoom keeps the pointer fixed and scales both axes alike.
import { chromium } from "playwright-core";
import { existsSync, mkdtempSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import assert from "node:assert/strict";
import { generate } from "../tools/trees.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const exe = ["chromium_headless_shell-1217/chrome-headless-shell-linux64/chrome-headless-shell", "chromium_headless_shell-1208/chrome-headless-shell-linux64/chrome-headless-shell"].map((p) => join(homedir(), ".cache/ms-playwright", p)).find(existsSync);
const browser = await chromium.launch({ executablePath: process.env.CHROME || exe, args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
const page = await browser.newPage({ viewport: { width: 1360, height: 900 }, locale: "zh-CN", acceptDownloads: true });
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));
page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
await page.goto(pathToFileURL(join(root, "index.html")).href + "?legacyFixture");
await page.waitForFunction(() => window.taijitree?.layers?.some((l) => l.type === "extra_point"), null, { timeout: 60000 });
const dir = mkdtempSync(join(tmpdir(), "tt-view-"));
const settled = () => page.waitForFunction(() => !window.taijitree.ticking);
const viewOf = () => page.evaluate(() => ({ ...window.taijitree.view }));
const near = (a, b, tol = 1e-9, msg = "") => assert.ok(Math.abs(a - b) <= tol * Math.max(1, Math.abs(a), Math.abs(b)), `${msg} ${a} vs ${b}`);

// A tree dropped on a workspace that has one asks first; the current tree is discarded.
const dropText = async (name, text) => {
  const replaces = await page.evaluate(() => !!window.taijitree.tree);
  await page.evaluate(
    ([n, t]) => {
      const dt = new DataTransfer();
      dt.items.add(new File([t], n));
      window.dispatchEvent(new DragEvent("dragenter", { dataTransfer: dt, bubbles: true, cancelable: true }));
      window.dispatchEvent(new DragEvent("drop", { dataTransfer: dt, bubbles: true, cancelable: true }));
    },
    [name, text]
  );
  if (!replaces) return;
  await page.waitForSelector("#projectDlg:not([hidden])");
  await page.click("#projectDlgDiscard");
};

// ---- 1. A dropped tree is fitted, also after a tree with outer tracks and for very different branch-length scales ----
assert.ok(await page.evaluate(() => window.taijitree.extraOuter > 0), "start tree has outer tracks");
const trees = [
  ["tiny.nwk", "((a:1e-6,b:2e-6):1e-6,(c:1e-6,d:3e-6):2e-6);"],
  ["huge.nwk", "((a:1e5,b:2e5):1e5,(c:1e5,d:3e5):2e5);"],
  ["random.nwk", generate("random", 3000, 3)],
  ["ultra.nwk", generate("balanced", 2000, 4)],
];
for (const [name, text] of trees) {
  await page.evaluate(() => window.taijitree.setLayout("rectangular"));
  await dropText(name, text);
  await page.waitForFunction((n) => window.taijitree.source?.name === n && window.taijitree.tree, name);
  await settled();
  const got = await viewOf();
  await page.evaluate(() => window.taijitree.fit());
  const fitted = await viewOf();
  for (const k of ["cx", "cy", "sx", "sy"]) near(got[k], fitted[k], 1e-9, `${name} ${k}`);
  const box = await page.evaluate(() => {
    const a = window.taijitree;
    const t = a.tree;
    return { x0: a.view.screenX(0), x1: a.view.screenX(t.maxX[t.root]), w: a.view.w };
  });
  assert.ok(box.x0 >= 0 && box.x1 <= box.w && box.x1 - box.x0 > box.w * 0.4, `${name} fills the canvas: ${JSON.stringify(box)}`);
}

// Ordinary interaction never refits: pan, wheel and a layer change keep the user's view.
await page.mouse.move(600, 400);
await page.mouse.wheel(0, -300);
await settled();
const zoomed = await viewOf();
await page.evaluate(() => window.taijitree.addLayer("node_points", {}));
await settled();
const afterLayer = await viewOf();
for (const k of ["cx", "cy", "sx", "sy"]) near(zoomed[k], afterLayer[k], 1e-12, `layer change keeps ${k}`);

// ---- 2. Project restore keeps the saved view ----
await page.click("#exportMenu");
const [download] = await Promise.all([page.waitForEvent("download"), page.click("#exportProject")]);
const projectFile = join(dir, "v.taijitree.gz");
await download.saveAs(projectFile);
const saved = await viewOf();
const savedN = await page.evaluate(() => window.taijitree.tree.N);
await dropText("other.nwk", generate("random", 300, 9));
await page.waitForFunction(() => window.taijitree.source?.name === "other.nwk");
await settled();
await page.click("#importMenu");
await page.click("#importProject");
await page.setInputFiles("#projectFile", projectFile);
await page.waitForSelector("#projectDlg:not([hidden])");
await page.click("#projectDlgDiscard");
await page.waitForFunction((n) => window.taijitree.tree?.N === n, savedN);
await page.waitForTimeout(400);
const restored = await viewOf();
for (const k of ["cx", "cy", "sx", "sy"]) near(restored[k], saved[k], 1e-6, `restored ${k}`);

// ---- 3. Wheel zoom ----
await page.evaluate(() => window.taijitree.loadRandom(2000, 2));
await page.evaluate(() => window.taijitree.fit());
await settled();
const wheel = async (x, y, d, mods = {}) => {
  await page.mouse.move(x, y);
  if (mods.shift) await page.keyboard.down("Shift");
  await page.mouse.wheel(0, d);
  if (mods.shift) await page.keyboard.up("Shift");
  await settled();
};
const rect = await page.evaluate(() => {
  const r = window.taijitree.canvas.getBoundingClientRect();
  return { x: r.left, y: r.top };
});
for (const [px, py] of [[300, 200], [500, 450]]) {
  const before = await viewOf();
  const world = await page.evaluate(([x, y]) => window.taijitree.view.toWorld(x, y), [px, py]);
  await wheel(rect.x + px, rect.y + py, -240);
  const mid = await viewOf();
  near(mid.sx / before.sx, mid.sy / before.sy, 1e-9, "same factor on both axes");
  assert.ok(mid.sx > before.sx * 1.05);
  const at = await page.evaluate(([x, y]) => window.taijitree.view.toWorld(x, y), [px, py]);
  near(at.x, world.x, 1e-9, "pointer stays on the same x");
  near(at.y, world.y, 1e-9, "pointer stays on the same y");
  await wheel(rect.x + px, rect.y + py, 240);
  const back = await viewOf();
  for (const k of ["sx", "sy", "cx", "cy"]) near(back[k], before[k], 1e-6, `zoom in/out restores ${k}`);
}
// A series of steps keeps the aspect ratio of the fitted view exactly.
const start = await viewOf();
for (let i = 0; i < 8; i++) await wheel(rect.x + 420, rect.y + 260, i % 3 === 0 ? 120 : -200);
const end = await viewOf();
near(end.sx / start.sx, end.sy / start.sy, 1e-9, "aspect preserved over a series");

// ---- 4. Legends: drag, switch positions, resize, pan / zoom ----
await page.evaluate(() => {
  const a = window.taijitree;
  const items = (n) => Array.from({ length: n }, (_, i) => ({ label: `Clade ${i}`, rgba: [90, 120, 160, 255] }));
  a.mapLegends = [
    { kind: "discrete", field: "group", title: "Group", items: items(8) },
    { kind: "discrete", field: "region", title: "Region", items: items(5) },
    { kind: "continuous", field: "rate", title: "Rate", ramp: Array.from({ length: 10 }, () => [90, 120, 160, 255]), lo: 0, hi: 1 },
  ];
  a.refreshLegends();
  a.fit();
});
await settled();
const legendBox = () =>
  page.evaluate(() => {
    const a = window.taijitree;
    const f = a.view.frame();
    const b = a.legendLayout().box;
    return { x: b.x, y: b.y, w: b.w, h: b.h, W: f.w, H: f.h };
  });
const inside = (b, msg) => {
  assert.ok(b.x >= -1e-6 && b.y >= -1e-6 && b.x + b.w <= b.W + 1e-6 && b.y + b.h <= b.H + 1e-6, `${msg} ${JSON.stringify(b)}`);
};
const dragLegend = async (dx, dy) => {
  const b = await legendBox();
  const sx = rect.x + b.x + 6 + (await page.evaluate(() => window.taijitree.view.frame().x));
  const sy = rect.y + b.y + 6 + (await page.evaluate(() => window.taijitree.view.frame().y));
  await page.mouse.move(sx, sy);
  await page.mouse.down();
  await page.mouse.move(sx + dx, sy + dy, { steps: 6 });
  await page.mouse.up();
};
const positions = { right: (b) => b.x + b.w >= b.W - 20, left: (b) => b.x <= 20, top: (b) => b.y <= 20, bottom: (b) => b.y + b.h >= b.H - 20 };
const initial = await page.evaluate(() => window.taijitree.legend.position);
assert.equal(initial, "right");
const anchored = {};
for (const p of Object.keys(positions)) {
  await page.evaluate((pos) => window.taijitree.setLegend({ position: pos }), p);
  anchored[p] = await legendBox();
}
await page.evaluate(() => window.taijitree.setLegend({ position: "right" }));
for (const [dx, dy] of [[-400, -300], [700, 500], [-90, 800], [3000, -3000]]) {
  await dragLegend(dx, dy);
  inside(await legendBox(), `after drag ${dx},${dy}`);
}
for (const p of ["left", "right", "top", "bottom", "left", "bottom"]) {
  await dragLegend(-250, 180);
  inside(await legendBox(), "dragged");
  await page.evaluate((pos) => window.taijitree.setLegend({ position: pos }), p);
  const b = await legendBox();
  inside(b, `position ${p}`);
  assert.ok(positions[p](b), `${p} anchored: ${JSON.stringify(b)}`);
  for (const k of ["x", "y"]) near(b[k], anchored[p][k], 1e-9, `${p} ${k} equals the undragged position`);
}
// Dragged against an edge, the legend follows the pointer back immediately.
await page.evaluate(() => window.taijitree.setLegend({ position: "right" }));
await dragLegend(-300, 0);
const mid = await legendBox();
await dragLegend(5000, 0);
await dragLegend(-40, 0);
const edge = await legendBox();
near(edge.x, mid.W - mid.w - 40, 1e-6, "no dead zone after dragging into the edge");
// Pan and zoom of the tree do not move the legend.
const still = await legendBox();
await page.mouse.move(rect.x + 400, rect.y + 300);
await page.mouse.wheel(0, -400);
await page.evaluate(() => window.taijitree.view.pan(120, -60));
await settled();
assert.deepEqual(await legendBox(), still);
// Resizing the window and folding the side panel keep the legend inside the canvas.
await page.evaluate(() => window.taijitree.setLegend({ position: "right" }));
await dragLegend(-100, 100);
for (const size of [{ width: 900, height: 600 }, { width: 700, height: 420 }, { width: 1360, height: 900 }]) {
  await page.setViewportSize(size);
  await page.waitForTimeout(250);
  inside(await legendBox(), `viewport ${size.width}x${size.height}`);
}
await page.click("#togglePanel");
await page.waitForTimeout(400);
inside(await legendBox(), "panel closed");
await page.click("#togglePanel");
await page.waitForTimeout(400);
// A legend longer than the canvas scrolls on the wheel instead of being cut off.
const long = await page.evaluate(() => {
  const a = window.taijitree;
  a.mapLegends = [{ kind: "discrete", field: "long", title: "Long", items: Array.from({ length: 1500 }, (_, i) => ({ label: `Lineage ${i}`, rgba: [90, 120, 160, 255] })) }];
  // A legend this long is hidden by default (crowded); it is switched on to test scrolling.
  a.setLegend({ position: "right", relative: null, shown: ["long"] });
  a.refreshLegends();
  const lay = a.legendLayout();
  return { overflow: lay.overflow, box: lay.box, W: a.view.frame().w, H: a.view.frame().h };
});
assert.ok(long.overflow[0] > 0 || long.overflow[1] > 0, "long legend overflows");
const lb = await legendBox();
inside(lb, "long legend");
const scrolled = await page.evaluate(() => window.taijitree.legendScroll.slice());
const f = await page.evaluate(() => window.taijitree.view.frame());
await page.mouse.move(rect.x + f.x + lb.x + 20, rect.y + f.y + lb.y + 20);
const viewBefore = await viewOf();
await page.mouse.wheel(0, 240);
await page.waitForTimeout(100);
const viewAfter = await viewOf();
if (long.overflow.some((v) => v > 0)) {
  assert.notDeepEqual(await page.evaluate(() => window.taijitree.legendScroll.slice()), scrolled, "legend scrolled");
  assert.deepEqual(viewAfter, viewBefore, "tree view untouched while the legend scrolls");
}

assert.deepEqual(errors, []);
await browser.close();
console.log("view-legend e2e ok");
