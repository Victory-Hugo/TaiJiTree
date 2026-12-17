import { chromium } from "playwright-core";
import { existsSync, mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import assert from "node:assert/strict";
import { generate } from "../tools/trees.mjs";
import { openGroups } from "./gui.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const shots = join(root, "screenshots");
mkdirSync(shots, { recursive: true });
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
const page = await browser.newPage({ locale: "en-US", viewport: { width: 1300, height: 800 } });
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));
page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
await page.goto((pathToFileURL(join(root, "index.html")).href + "?legacyFixture"));
await page.waitForFunction(() => window.taijitree?.tree);
await openGroups(page, "collapse");
await page.evaluate((t) => window.taijitree.load(t), generate("random", 3000, 21));
await page.evaluate(() => (window.taijitree.tree.__marker = true));

const px = (v) =>
  page.evaluate((id) => {
    const a = window.taijitree;
    const [x, y] = a.scene.point(id);
    const r = a.canvas.getBoundingClientRect();
    return { x: r.left + (x - a.view.cx) * a.view.sx + a.view.w / 2, y: r.top + a.view.screenY(y) };
  }, v);
const state = () =>
  page.evaluate(() => {
    const a = window.taijitree;
    return { selected: a.selected, collapsed: a.collapsed.reduce((s, c) => s + c, 0), marker: a.tree.__marker === true, layout: a.layout, rows: a.lay.rows };
  });
const ink = () =>
  page.evaluate(() => {
    const c = document.createElement("canvas");
    const g = window.taijitree.canvas;
    c.width = g.width;
    c.height = g.height;
    const ctx = c.getContext("2d");
    window.taijitree.renderNow(true);
    ctx.drawImage(g, 0, 0);
    const d = ctx.getImageData(0, 0, c.width, c.height).data;
    let n = 0;
    for (let i = 0; i < d.length; i += 4) if (d[i] < 200 || d[i + 1] < 200) n++;
    return n;
  });

const target = await page.evaluate(() => {
  const a = window.taijitree;
  for (let v = a.tree.n; v < a.tree.N; v++) if (a.tree.tipCount[v] > 20 && a.tree.tipCount[v] < 60) return v;
});

for (const layout of ["rectangular", "fan", "circular", "ape", "radial", "inward_circular", "slanted", "dendrogram"]) {
  await page.locator(`#layoutMode button[data-value="${layout}"]`).click();
  assert.equal(await page.evaluate(() => window.taijitree.layout), layout);
  assert.equal(await page.locator(`#layoutMode button[data-value="${layout}"]`).getAttribute("aria-pressed"), "true");
  await page.waitForTimeout(100);
  assert.ok((await ink()) > 2000, `${layout} 画面为空`);
  await page.screenshot({ path: join(shots, `layout-${layout}.png`) });

  const before = await state();
  assert.equal(before.marker, true);
  assert.equal(before.collapsed, layout === "rectangular" ? 0 : before.collapsed);

  // Click to select, highlight path, property panel
  await page.evaluate((v) => {
    const a = window.taijitree;
    a.view.zoomAt(a.view.w / 2, a.view.h / 2, 3, 3);
    const [x, y] = a.scene.point(v);
    a.view.cx = x;
    a.view.cy = y;
    a.renderNow(true);
  }, target);
  const p = await px(target);
  await page.mouse.click(p.x, p.y);
  assert.equal((await state()).selected, target, `${layout} 点击应选中节点`);
  await page.waitForSelector("#props:not([hidden])");
  await page.screenshot({ path: join(shots, `layout-${layout}-selected.png`) });

  // Double-click to collapse, double-click again to expand
  await page.mouse.dblclick(p.x, p.y);
  const folded = await state();
  assert.equal(folded.collapsed, 1, `${layout} 双击应折叠`);
  assert.ok(folded.rows <= before.rows);
  const q = await px(target);
  assert.ok(Math.hypot(q.x - p.x, q.y - p.y) < 40, `${layout} 折叠后应保持锚点位置`);
  await page.screenshot({ path: join(shots, `layout-${layout}-collapsed.png`) });

  // Wheel pan and zoom
  const c0 = await page.evaluate(() => ({ ...window.taijitree.view }));
  await page.mouse.move(650, 400);
  await page.mouse.wheel(0, 120);
  await page.waitForFunction(() => !window.taijitree.ticking);
  const c1 = await page.evaluate(() => ({ ...window.taijitree.view }));
  assert.notEqual(c1.sy, c0.sy);
  await page.mouse.wheel(0, -300);
  await page.waitForFunction(() => !window.taijitree.ticking);
  const c2 = await page.evaluate(() => ({ ...window.taijitree.view }));
  const rowScale = layout === "dendrogram" ? "sx" : "sy";
  assert.ok(c2[rowScale] > c1[rowScale]);
  if (!["rectangular", "slanted", "dendrogram"].includes(layout)) assert.ok(Math.abs(c2.sx - c2.sy) < 1e-9 * c2.sx, `${layout} 缩放应等比`);
  assert.ok((await ink()) > 500, `${layout} 缩放后画面为空`);

  // Drag to pan
  await page.mouse.move(650, 400);
  await page.mouse.down();
  await page.mouse.move(700, 430, { steps: 5 });
  await page.mouse.up();
  const c3 = await page.evaluate(() => ({ ...window.taijitree.view }));
  assert.ok(c3.cx !== c2.cx || c3.cy !== c2.cy);

  // Expand and return to the whole view
  await page.locator("#expand").click();
  assert.equal((await state()).collapsed, 0);
  await page.locator("#fit").click();
  await page.waitForTimeout(100);
  assert.ok((await ink()) > 2000);
}

// Collapse and selection are kept after switching layouts
await page.evaluate((v) => {
  const a = window.taijitree;
  a.toggleCollapse(v);
  a.select(v);
}, target);
const keep = await state();
for (const layout of ["circular", "fan", "ape", "radial", "inward_circular", "slanted", "dendrogram", "rectangular"]) {
  await page.locator(`#layoutMode button[data-value="${layout}"]`).click();
  const s = await state();
  assert.equal(s.selected, keep.selected);
  assert.equal(s.collapsed, keep.collapsed);
  assert.equal(s.marker, true);
}
assert.equal(errors.length, 0, errors.join("\n"));
await browser.close();
console.log("布局 e2e 通过：全部布局的切换、缩放、平移、点击、高亮、折叠展开与状态保持");
