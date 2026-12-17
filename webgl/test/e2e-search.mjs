import { chromium } from "playwright-core";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import assert from "node:assert/strict";
import { installHelpers } from "./layerhelp.mjs";
import { generate } from "../tools/trees.mjs";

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
await installHelpers(page);

const newick = generate("random", 400, 5).replace("t7:", "t7dup:").replace(/\bt8:/, "t7dup:");
await page.evaluate((t) => window.taijitree.load(t), newick);
const settled = () => page.waitForFunction(() => !window.taijitree.ticking);
const input = page.locator("#searchInput");
const state = () =>
  page.evaluate(() => {
    const a = window.taijitree;
    const v = a.highlightNode();
    let screen = null;
    if (v >= 0) {
      const [x, y] = a.scene.point(v);
      screen = [(x - a.view.cx) * a.view.sx + a.view.w / 2, a.view.screenY(y)];
    }
    return { v, screen, w: a.view.w, h: a.view.h, cur: a.search.cur, hits: a.search.hits.length, spacing: a.scene.spacing(a.view), hidden: v >= 0 ? a.lay.hidden[v] : null };
  });
const overlayHas = (rgb) =>
  page.evaluate((c) => {
    const a = window.taijitree;
    a.renderNow(true);
    const o = a.overlay;
    const d = o.getContext("2d").getImageData(0, 0, o.width, o.height).data;
    for (let i = 0; i < d.length; i += 4) if (Math.abs(d[i] - c[0]) < 6 && Math.abs(d[i + 1] - c[1]) < 6 && Math.abs(d[i + 2] - c[2]) < 6 && d[i + 3] > 200) return true;
    return false;
  }, rgb);
const MAGENTA = [230, 0, 122];

// 1. Typing shows a suggestion list and count, Enter locates and selects
await input.fill("t12");
await page.waitForSelector("#searchList:not([hidden]) [role=option]");
const n12 = await page.locator("#searchList [role=option]").count();
assert.ok(n12 > 1, "部分匹配应有多个结果");
assert.match(await page.locator("#searchCount").innerText(), /个匹配/);
await input.press("Enter");
await settled();
let s = await state();
assert.ok(s.v >= 0 && s.v < 400);
assert.equal(await page.evaluate((v) => window.taijitree.tree.labelText.slice(window.taijitree.tree.labelOff[v], window.taijitree.tree.labelOff[v + 1]), s.v), "t12", "精确匹配排在首位");
assert.ok(Math.abs(s.screen[0] - s.w / 2) < 1 && Math.abs(s.screen[1] - s.h / 2) < 1, `居中 ${s.screen}`);
assert.ok(s.spacing >= 15.5, `tip 间距 ${s.spacing}`);
assert.ok(await overlayHas(MAGENTA), "目标标记");
assert.match(await page.locator("#searchCount").innerText(), /第 1 \/ \d+ 个/);
await page.screenshot({ path: join(shots, "search-zh.png") });

// 2. Several results jump one by one: Enter, next, previous cycle
const labelAt = (i) => page.evaluate((k) => { const a = window.taijitree; const t = a.search.hits[k]; return a.tree.labelText.slice(a.tree.labelOff[t], a.tree.labelOff[t + 1]); }, i);
await page.click("#searchNext");
await settled();
assert.equal((await state()).cur, 1);
await page.click("#searchPrev");
await page.click("#searchPrev");
await settled();
assert.equal((await state()).cur, n12 - 1, "上一个应循环到末尾");
await input.focus();
await input.press("Enter");
await settled();
assert.equal((await state()).cur, 0, "Enter 在末尾后循环");
await input.press("Shift+Enter");
await settled();
assert.equal((await state()).cur, n12 - 1);

// 3. Keyboard selection and mouse click in the list
await input.press("ArrowDown");
await input.press("ArrowDown");
await page.waitForSelector("#searchList:not([hidden])");
await input.press("Enter");
await settled();
assert.equal((await state()).cur, 1);
assert.ok(await page.locator("#searchList").isHidden());
await input.fill("t3");
await page.waitForSelector("#searchList:not([hidden]) [role=option]");
await page.locator("#searchList [role=option]").nth(2).click();
await settled();
assert.equal((await state()).cur, 2);

// 4. Duplicate IDs: each node has its own result
await input.fill("t7dup");
await page.waitForFunction(() => window.taijitree.search.hits.length === 2);
const ids = await page.locator("#searchList [role=option] .mono").allInnerTexts();
assert.equal(new Set(ids).size, 2);

// 5. No result
await input.fill("zzz-not-there");
await page.waitForFunction(() => window.taijitree.search.query === "zzz-not-there");
assert.equal(await page.locator("#searchCount").innerText(), "没有匹配的样本");
assert.ok(await page.locator("#searchNext").isDisabled());
const before = await state();
await input.press("Enter");
assert.equal((await state()).v, before.v, "无结果时 Enter 不改变选中");

// 6. Search does not modify tree, annotations or styles
const snapshotOf = () =>
  page.evaluate(() => {
    const a = window.taijitree;
    return JSON.stringify([Array.from(a.tree.parent), Array.from(a.tree.branch), a.tree.labelText, a.layers.map((l) => [l.id, l.type, l.visible, l.params.colorRgba]), a.branchColor]);
  });
const treeBefore = await snapshotOf();

// 7. In all layouts locating, centring and markers are visible, and a marker remains when labels are hidden
const layouts = ["rectangular", "slanted", "dendrogram", "fan", "circular", "inward_circular", "ape", "radial"];
for (const layout of layouts) {
  await page.evaluate((l) => window.taijitree.setLayout(l), layout);
  await settled();
  for (const labelsOn of [true, false]) {
    await page.evaluate((on) => window.tt.style("tipLabels", { on }), labelsOn);
    await input.fill("t250");
    await page.waitForFunction(() => window.taijitree.search.query === "t250" && window.taijitree.search.hits.length > 0);
    await input.press("Enter");
    await settled();
    s = await state();
    assert.ok(Math.abs(s.screen[0] - s.w / 2) < 1 && Math.abs(s.screen[1] - s.h / 2) < 1, `${layout} 居中 ${s.screen}`);
    assert.ok(await overlayHas(MAGENTA), `${layout} labels=${labelsOn} 目标标记`);
    assert.equal(await page.evaluate(() => window.taijitree.renderer.glError()), 0);
  }
}
await page.evaluate(() => window.tt.style("tipLabels", { on: true }));
assert.equal(await snapshotOf(), treeBefore, "搜索不应改变树、注释或样式");

// 8. Target inside a collapsed clade: necessary ancestors expand automatically, unrelated collapses are kept
await page.evaluate(() => window.taijitree.setLayout("rectangular"));
await settled();
const prep = await page.evaluate(() => {
  const a = window.taijitree;
  const t = a.tree;
  const target = a.search.hits.length ? a.search.hits[0] : 0;
  const chain = [];
  for (let u = t.parent[target]; u >= 0; u = t.parent[u]) if (u !== t.root) chain.push(u);
  const outer = chain[chain.length - 1];
  const inner = chain[0];
  let other = -1;
  for (let v = t.n; v < t.N; v++) if (v !== t.root && !chain.includes(v) && t.tipCount[v] >= 3 && t.tipCount[v] < 30 && (t.tipLo[v] >= t.tipLo[outer] + t.tipCount[outer] || t.tipLo[v] + t.tipCount[v] <= t.tipLo[outer])) { other = v; break; }
  a.toggleCollapse(other);
  a.toggleCollapse(inner);
  a.toggleCollapse(outer);
  return { target, inner, outer, other, hidden: a.lay.hidden[target], chain };
});
await settled();
assert.ok(prep.other > 0);
assert.equal(prep.hidden, 1);
await input.fill(await labelAt(0));
await page.waitForFunction(() => window.taijitree.search.hits.length > 0);
await input.press("Enter");
await settled();
const after = await page.evaluate((p) => {
  const a = window.taijitree;
  return { hidden: a.lay.hidden[p.target], outer: a.collapsed[p.outer], inner: a.collapsed[p.inner], other: a.collapsed[p.other], sel: a.highlightNode(), target: p.target };
}, prep);
assert.equal(after.hidden, 0, "目标应可见");
assert.equal(after.outer + after.inner, 0, "祖先已展开");
assert.equal(after.other, 1, "无关折叠保持不变");
assert.equal(after.sel, after.target);
assert.equal(await page.evaluate(() => window.taijitree.selected), -1, "搜索不改变用户选中");
assert.ok(await page.locator("#props").isHidden(), "搜索不弹出节点卡片");
s = await state();
assert.ok(Math.abs(s.screen[0] - s.w / 2) < 1 && Math.abs(s.screen[1] - s.h / 2) < 1, "展开后居中");
assert.ok(await overlayHas(MAGENTA));

// 9. The user can keep panning and zooming during the locate animation; exported PNG contains no marker
await input.fill("t100");
await page.waitForFunction(() => window.taijitree.search.query === "t100");
await input.press("Enter");
await page.evaluate(() => window.taijitree.view.pan(40, 40));
await page.evaluate(() => (window.taijitree.anim = null));
const cx = (await page.evaluate(() => window.taijitree.view.cx));
await page.waitForTimeout(600);
assert.equal(await page.evaluate(() => window.taijitree.view.cx), cx, "手动平移后动画不再覆盖");
const exported = await page.evaluate(() => {
  const a = window.taijitree;
  const c = a.snapshot(1);
  const d = c.getContext("2d").getImageData(0, 0, c.width, c.height).data;
  for (let i = 0; i < d.length; i += 4) if (d[i] === 230 && d[i + 1] === 0 && d[i + 2] === 122) return true;
  return false;
});
assert.equal(exported, false, "PNG 导出不含搜索标记");

// 10. Esc clears input, marker and results; reset after changing the tree
await input.focus();
await input.press("Escape");
assert.equal(await input.inputValue(), "");
assert.equal(await page.evaluate(() => window.taijitree.search.hits.length), 0);
assert.equal(await page.locator("#searchCount").innerText(), "");
await input.fill("t5");
await page.waitForFunction(() => window.taijitree.search.hits.length > 0);
await page.evaluate((t) => window.taijitree.load(t), generate("random", 50, 9));
await page.waitForFunction(() => window.taijitree.search.hits.length === 0);
assert.equal(await input.inputValue(), "");

// 11. Switching between Chinese and English
await page.locator('#lang button[data-lang="en"]').click();
assert.equal(await input.getAttribute("placeholder"), "Search tip ID");
await input.fill("t1");
await page.waitForFunction(() => window.taijitree.search.hits.length > 0);
assert.match(await page.locator("#searchCount").innerText(), /matches/);
await page.screenshot({ path: join(shots, "search-en.png") });

assert.deepEqual(errors, [], errors.join("\n"));
await browser.close();
console.log("搜索 e2e 通过：建议列表、Enter/Esc、多结果导航、重复 ID、无结果、8 种布局定位居中、隐藏标签、折叠祖先展开、导出不含标记、中英文");
