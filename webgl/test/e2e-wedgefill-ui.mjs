// The node window and the fill of collapsed clades in Studio: size and placement of the window in every layout, zoom and window size,
// both languages and themes; the three fill modes through the controls; undo / redo, expand and collapse again, nested collapse, saved configuration.
import { chromium } from "playwright-core";
import { existsSync, mkdtempSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import assert from "node:assert/strict";
import { openProps } from "./propshelp.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const dir = mkdtempSync(join(tmpdir(), "tt-wedgeui-"));
const exe = ["1217", "1208"].map((v) => join(homedir(), `.cache/ms-playwright/chromium_headless_shell-${v}/chrome-headless-shell-linux64/chrome-headless-shell`)).find(existsSync);

const clade = (name, n) => `(${Array.from({ length: n }, (_, i) => `${name}${i + 1}:1`).join(",")})${name}:1`;
const inner = `(${clade("P", 6)},${clade("Q", 4)})PQ:1`;
const newick = `(${clade("A", 12)},${clade("B", 9)},${inner},(d1:1,d2:1)D:1,e1:2)root;`;
const labels = [...newick.matchAll(/[(,]([a-zA-Z]\d+)(?=:)/g)].map((m) => m[1]);
const names = ["A", "B", "P", "Q", "PQ", "D", "root"];
writeFileSync(join(dir, "meta.csv"), ["label,grp,val", ...[...labels, ...names].map((l, i) => `${l},${i % 6 === 5 ? "NA" : ["a", "b", "c"][i % 3]},${i}`)].join("\n"));

const browser = await chromium.launch({ executablePath: process.env.CHROME || exe, args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
const errors = [];
const frames = (page) => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));

async function open(width, height, { locale = "en", dark = false } = {}) {
  const page = await browser.newPage({ viewport: { width, height }, locale, colorScheme: dark ? "dark" : "light" });
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.goto(pathToFileURL(join(root, "index.html")).href + "?legacyFixture");
  await page.waitForFunction(() => window.taijitree?.tree);
  await page.evaluate((t) => window.taijitree.load(t), newick);
  await page.setInputFiles("#dvImportFile", join(dir, "meta.csv"));
  await page.waitForFunction(() => window.taijitree.extraData.has("t1"));
  await page.evaluate(() => {
    const a = window.taijitree;
    window.nodeOf = (label) => { const t = a.tree; for (let v = 0; v < t.N; v++) if (t.labelText.slice(t.labelOff[v], t.labelOff[v + 1]) === label) return v; return -1; };
    a.setColorBy("branch", { data: "t1", field: "grp", palette: null, naColor: null });
    a.toggleCollapse(window.nodeOf("A"));
    a.toggleCollapse(window.nodeOf("B"));
  });
  await frames(page);
  return page;
}

const box = (page, sel) => page.evaluate((s) => { const r = document.querySelector(s).getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height, r: r.right, b: r.bottom }; }, sel);

// ---- the window: size, groups and placement ----
const page = await open(1300, 900);
const A = await page.evaluate(() => window.nodeOf("A"));
await page.evaluate((v) => window.taijitree.select(v), A);
await page.waitForSelector("#props:not([hidden])");
let p = await box(page, "#props");
assert.ok(p.w <= 250, `弹窗宽度 ${p.w}`);
assert.ok(p.h <= 470, `折叠节点的默认高度 ${p.h}`);
assert.deepEqual(await page.$$eval("#props .sec-head", (b) => b.map((x) => [x.dataset.sec, x.getAttribute("aria-expanded")])), [["info", "true"], ["actions", "false"], ["colors", "true"], ["anno", "false"]], "信息展开，折叠节点自动展开颜色");
assert.equal(await page.isVisible("#propsCollapse"), true);
assert.equal(await page.isVisible("#propsHighlight"), false);
await page.evaluate(() => window.taijitree.select(window.taijitree.tree.n + 3));
await frames(page);
await page.click('#props .sec-head[data-sec="colors"]');
const plain = (await box(page, "#props")).h;
assert.ok(plain <= 400, `未折叠节点的默认高度 ${plain}`);
await page.click('#props .sec-head[data-sec="colors"]');
await page.evaluate((v) => window.taijitree.select(v), A);
await frames(page);
await page.click('#props .sec-head[data-sec="anno"]');
assert.equal(await page.isVisible("#propsHighlight"), true);
await page.click('#props .sec-head[data-sec="anno"]');
assert.equal(await page.isVisible("#propsHighlight"), false);

const stage = await box(page, "#stage");
// Put the node at fractions of the stage by panning; the window must open to the lower right, or flip to the left / above, and never cover the node.
async function place(fx, fy) {
  await page.evaluate(({ fx, fy }) => {
    const a = window.taijitree;
    a.select(window.nodeOf("A"));
    const [x, y] = a.scene.point(a.selected);
    const v = a.view;
    const sx = v.screenX(x);
    const sy = v.screenY(y);
    v.pan(fx * v.w - sx, fy * v.h - sy);
    a.renderNow(true);
  }, { fx, fy });
  await frames(page);
  return page.evaluate(() => {
    const a = window.taijitree;
    const s = document.getElementById("stage").getBoundingClientRect();
    const r = document.getElementById("props").getBoundingClientRect();
    const [x, y] = a.scene.point(a.selected);
    return { px: s.left + a.view.screenX(x), py: s.top + a.view.screenY(y), left: r.left, top: r.top, right: r.right, bottom: r.bottom, s: { l: s.left, t: s.top, r: s.right, b: s.bottom } };
  });
}
const covers = (q) => q.px >= q.left - 4 && q.px <= q.right + 4 && q.py >= q.top - 4 && q.py <= q.bottom + 4;
const inside = (q) => q.left >= q.s.l - 0.5 && q.right <= q.s.r + 0.5 && q.top >= q.s.t - 0.5 && q.bottom <= q.s.b + 0.5;
let q = await place(0.2, 0.15);
assert.ok(q.left > q.px && q.top > q.py, "默认出现在节点右下方");
assert.ok(inside(q) && !covers(q));
q = await place(0.85, 0.15);
assert.ok(q.right < q.px && q.top > q.py, "右侧空间不足时向左弹出");
assert.ok(inside(q) && !covers(q));
q = await place(0.2, 0.85);
assert.ok(q.left > q.px && q.bottom < q.py, "下方空间不足时向上弹出");
assert.ok(inside(q) && !covers(q));
q = await place(0.9, 0.9);
assert.ok(q.right < q.px && q.bottom < q.py, "右下都不足时向左上弹出");
assert.ok(inside(q) && !covers(q));

// Zoom, pan, layout switch and window size keep it inside the stage and off the node.
for (const layout of ["rectangular", "slanted", "dendrogram", "fan", "circular", "inward_circular", "radial", "ape"]) {
  await page.evaluate((l) => window.taijitree.setLayout(l), layout);
  await frames(page);
  q = await place(0.5, 0.4);
  assert.ok(inside(q) && !covers(q), `${layout}: 弹窗在画布内且不遮挡节点`);
  await page.evaluate(() => { const v = window.taijitree.view; v.zoomAt(v.w / 2, v.h / 2, 1.6, 1.6); window.taijitree.renderNow(true); });
  await frames(page);
  q = await page.evaluate(() => {
    const a = window.taijitree;
    const s = document.getElementById("stage").getBoundingClientRect();
    const r = document.getElementById("props").getBoundingClientRect();
    return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, s: { l: s.left, t: s.top, r: s.right, b: s.bottom } };
  });
  assert.ok(inside(q), `${layout}: 缩放后弹窗仍在画布内`);
}
await page.evaluate(() => window.taijitree.setLayout("rectangular"));
for (const [w, h] of [[360, 640], [720, 560], [1000, 420]]) {
  await page.setViewportSize({ width: w, height: h });
  await frames(page);
  await page.evaluate(() => { window.taijitree.resize(); window.taijitree.fit(); });
  await frames(page);
  q = await place(0.5, 0.5);
  assert.ok(inside(q), `${w}x${h}: 弹窗在画布内 ${JSON.stringify(q)}`);
  p = await box(page, "#props");
  const overflow = await page.evaluate(() => { const el = document.getElementById("props"); return [...el.querySelectorAll("h3, .sec-head, .field-row, .btn")].filter((e) => e.scrollWidth > e.clientWidth + 1).map((e) => e.id || e.className); });
  assert.deepEqual(overflow, [], `${w}x${h}: 弹窗内无横向溢出`);
}
await page.setViewportSize({ width: 1300, height: 900 });
await frames(page);

// ---- fill modes through the controls ----
async function fresh(width = 1300, height = 900, opts) {
  const pg = await open(width, height, opts);
  await pg.evaluate(() => window.taijitree.select(window.nodeOf("A")));
  await pg.waitForSelector("#props:not([hidden])");
  return pg;
}
const state = async (pg, label = "A") => { await frames(pg); return pg.evaluate((label) => {
  const a = window.taijitree;
  const v = window.nodeOf(label);
  const p = a.wedgePiecesOf(v);
  return { mode: a.wedgeFillMode(v), pieces: p ? p.colors.map((c, i) => ({ c: c.slice(0, 3), n: p.counts[i] })) : null, style: a.wedgeStyles.get(v) ?? null, legends: a.legends.map((l) => l.title) };
}, label); };
const setColor = (pg, id, value) => pg.evaluate(({ id, value }) => { const el = document.getElementById(id); el.value = value; el.dispatchEvent(new Event("input", { bubbles: true })); el.dispatchEvent(new Event("change", { bubbles: true })); }, { id, value });

let g = await fresh();
const auto = await state(g);
assert.equal(auto.mode, "auto");
assert.equal(auto.pieces.reduce((s, x) => s + x.n, 0), 12, "自动继承：全部 tip 计入");
assert.ok(auto.pieces.length >= 2, "分类映射的 tip 颜色保留各自比例");
assert.equal(await g.inputValue("#propsWedgeMode"), "auto");
assert.equal(await g.isVisible("#propsWedgeFill"), false);

// Fixed colour.
await g.selectOption("#propsWedgeMode", "fixed");
await frames(g);
let s = await state(g);
assert.equal(s.mode, "fixed");
assert.equal(s.pieces, null);
await setColor(g, "propsWedgeFill", "#123456");
s = await state(g);
assert.equal(s.style.fill, "#123456");
assert.equal(await g.isVisible("#propsWedgeFill"), true);

// Data mapping: categorical composition from the tips, then a summary of a number, then the node itself.
await g.selectOption("#propsWedgeMode", "mapped");
await frames(g);
s = await state(g);
assert.equal(s.mode, "mapped");
assert.equal(s.style.fill, undefined, "数据映射取代固定颜色");
assert.ok(s.legends.includes(s.style.fillBy.field), "映射颜色有自己的图例");
assert.equal(await g.inputValue("#propsWedgeData"), "t1", "数据映射显示所读的数据表");
assert.equal(s.style.fillBy.data, "t1");
await g.selectOption("#propsWedgeBy", "val");
await frames(g);
s = await state(g);
assert.equal(s.style.fillBy.field, "val");
assert.equal(s.style.fillBy.summary, "mean");
assert.equal(s.pieces.length, 1);
assert.equal(await g.isVisible("#propsWedgeSummaryRow"), true);
const meanColor = s.pieces[0].c;
await g.selectOption("#propsWedgeSummary", "max");
s = await state(g);
assert.equal(s.style.fillBy.summary, "max");
await g.selectOption("#propsWedgeFrom", "node");
s = await state(g);
assert.equal(s.style.fillBy.from, "node");
await frames(g);
assert.equal(await g.isVisible("#propsWedgeSummaryRow"), false);
assert.equal(s.style.fillBy.summary, undefined);
await g.selectOption("#propsWedgeBy", "grp");
await g.selectOption("#propsWedgeFrom", "tips");
await g.selectOption("#propsWedgePalette", "okabeito");
await setColor(g, "propsWedgeNa", "#445566");
s = await state(g);
assert.equal(s.style.fillBy.palette, "okabeito");
assert.equal(s.style.fillBy.naColor, "#445566");
assert.ok(s.pieces.length >= 2);

// History: every control change is one step.
const mapped = await state(g);
await g.click("#editUndo");
let u = await state(g);
assert.equal(u.style.fillBy.naColor, null, "撤销缺失色");
await g.click("#editRedo");
assert.deepEqual((await state(g)).style, mapped.style);

// Saved configuration restores the fill.
const cfg = await g.evaluate(() => JSON.parse(JSON.stringify(window.taijitree.exportConfig())));
assert.equal(cfg.wedgeColors.length, 1);
assert.equal(cfg.wedgeColors[0].fillBy.field, "grp");
await g.evaluate(() => { const a = window.taijitree; a.setWedgeColors(window.nodeOf("A"), { fillBy: null }, { record: false }); });
assert.equal((await state(g)).mode, "auto");
await g.evaluate((c) => window.taijitree.importConfig(c), cfg);
await frames(g);
assert.deepEqual((await state(g)).style, mapped.style, "恢复配置后映射一致");
assert.deepEqual((await state(g)).pieces, mapped.pieces);

// The R code carries the mapping.
await g.waitForFunction(() => /okabeito/.test(document.getElementById("codeText").textContent));
let code = await g.textContent("#codeText");
assert.match(code, /collapse_fill_by = list\(NULL|collapse_fill_by = list\(/, code);
assert.match(code, /okabeito/);
await g.selectOption("#propsWedgeMode", "fixed");
await setColor(g, "propsWedgeFill", "#abcdef");
await g.waitForFunction(() => /ABCDEF/.test(document.getElementById("codeText").textContent));
code = await g.textContent("#codeText");
assert.match(code, /collapse_fill_color = c\("#ABCDEF", NA\)/);
assert.doesNotMatch(code, /collapse_fill_by/);

// Back to inherited: the colours of the tips again; clearing is one undo step too.
await g.selectOption("#propsWedgeMode", "auto");
assert.deepEqual((await state(g)).pieces, auto.pieces, "恢复自动继承");
assert.equal((await state(g)).style, null);
await g.waitForFunction(() => !/collapse_fill/.test(document.getElementById("codeText").textContent));
await g.click("#editUndo");
assert.equal((await state(g)).mode, "fixed");
await g.click("#editRedo");
assert.equal((await state(g)).mode, "auto");

// The colours of the tips follow a change of the branch colours, and expanding and collapsing again keeps the fill.
await g.evaluate(() => window.taijitree.setColorBy("branch", { data: "t1", field: "val", palette: "viridis", naColor: null }));
await frames(g);
s = await state(g);
assert.ok(s.pieces.length > 1, "连续映射的 tip 各有颜色");
const before = JSON.stringify(s.pieces);
await g.evaluate(() => { const a = window.taijitree; a.toggleCollapse(window.nodeOf("A")); a.toggleCollapse(window.nodeOf("A")); });
await frames(g);
assert.equal(JSON.stringify((await state(g)).pieces), before, "展开后再次折叠，颜色一致");
await g.evaluate(() => window.taijitree.setBranchColor(null));

// Nested collapse: the outer clade is filled from all its tips and the inner one returns when it is expanded.
await g.evaluate(() => { const a = window.taijitree; a.setColorBy("branch", { data: "t1", field: "grp", palette: null, naColor: null }); a.toggleCollapse(window.nodeOf("P")); a.toggleCollapse(window.nodeOf("Q")); });
const inner2 = await state(g, "P");
assert.equal(inner2.pieces.reduce((x, y) => x + y.n, 0), 6);
await g.evaluate(() => { const a = window.taijitree; a.toggleCollapse(window.nodeOf("P")); a.toggleCollapse(window.nodeOf("Q")); a.toggleCollapse(window.nodeOf("PQ")); });
const outer = await state(g, "PQ");
assert.equal(outer.pieces.reduce((x, y) => x + y.n, 0), 10, "外层折叠包含内层全部 tip");
await g.evaluate(() => window.taijitree.toggleCollapse(window.nodeOf("PQ")));
assert.equal((await state(g, "PQ")).pieces, null, "展开后不再是折叠支系");
await g.close();

// ---- languages, themes and window sizes: no overflow, the controls are all there ----
for (const [w, h, locale, dark] of [[1300, 800, "zh-CN", false], [1300, 800, "en", true], [420, 760, "zh-CN", true], [760, 640, "en", false]]) {
  const tag = `${w}x${h}/${locale}/${dark ? "dark" : "light"}`;
  const pg = await fresh(w, h, { locale, dark });
  await pg.evaluate(() => { document.documentElement.dataset.theme = ""; });
  await openProps(pg);
  await pg.selectOption("#propsWedgeMode", "mapped");
  await frames(pg);
  const check = await pg.evaluate(() => {
    const el = document.getElementById("props");
    const r = el.getBoundingClientRect();
    const st = document.getElementById("stage").getBoundingClientRect();
    const labels = [...document.querySelectorAll("#propsWedgeMapOpts [data-i18n]")].map((e) => e.textContent.trim());
    return { overflow: [...el.querySelectorAll("h3, .sec-head, .field-row, .btn")].filter((e) => e.scrollWidth > e.clientWidth + 1).map((e) => e.id || e.className), inside: r.left >= st.left - 0.5 && r.right <= st.right + 0.5 && r.top >= st.top - 0.5 && r.bottom <= st.bottom + 0.5, labels, lang: document.body.lang || document.documentElement.lang, scrolls: el.querySelector(".props-body").scrollHeight >= el.querySelector(".props-body").clientHeight };
  });
  assert.deepEqual(check.overflow, [], `${tag}: 无横向溢出`);
  assert.ok(check.inside, `${tag}: 弹窗在画布内`);
  assert.ok(check.labels.every(Boolean), `${tag}: 控件文案齐全 ${check.labels}`);
  const zh = locale.startsWith("zh");
  assert.equal(/[一-鿿]/.test(check.labels.join("")), zh, `${tag}: 文案语言 ${check.labels}`);
  await pg.close();
}
assert.deepEqual(errors, [], errors.join("\n"));
console.log("ok 弹窗尺寸与定位、折叠填充三种模式、撤销重做、配置恢复、R 代码、嵌套折叠、双语与明暗主题");
await browser.close();
